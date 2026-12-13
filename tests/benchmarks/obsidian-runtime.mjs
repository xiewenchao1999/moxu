import { spawnSync } from "node:child_process";
import { platform, release } from "node:os";

/**
 * Real Obsidian runtime benchmark, unlike knowledge-classification.mjs which
 * measures pure classification in Node.
 *
 * Usage:
 *   node tests/benchmarks/obsidian-runtime.mjs knowledge <vault> [project.md|-] [rounds] [--recompute|--cold-yaml]
 *   node tests/benchmarks/obsidian-runtime.mjs snapshot <vault> <project.md> [rounds]
 *
 * Requirements: Obsidian CLI on PATH, the vault already open, and moxu-writing
 * loaded. This script only calls scan/reload; it never writes note content.
 */
const [mode, vault, projectPath, roundsArg, ...flags] = process.argv.slice(2);
if (!mode || !vault || (mode === "snapshot" && !projectPath)) {
  console.error("usage: <knowledge|snapshot> <vault> [project.md] [rounds] [--recompute|--cold-yaml]");
  process.exit(2);
}
const rounds = Number(roundsArg) > 0 ? Number(roundsArg) : 11;
const cli = platform() === "win32" ? "obsidian.com" : "obsidian";

function evalInObsidian(expression) {
  const result = spawnSync(cli, ["vault=" + vault, "eval", "code=" + expression], {
    encoding: "utf8", maxBuffer: 32 * 1024 * 1024,
  });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || `obsidian exit ${result.status}`);
  const text = result.stdout.trim();
  const at = text.indexOf("=>");
  if (at < 0) throw new Error(`Unexpected obsidian output: ${text.slice(0, 500)}`);
  return JSON.parse(text.slice(at + 2).trim());
}

const stats = (samples) => {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    n: samples.length,
    p50: sorted[Math.floor(sorted.length * 0.5)],
    p95: sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)],
    max: sorted.at(-1),
    samples,
  };
};

const common = `const rounds=${rounds}; const stat=a=>{const s=[...a].sort((x,y)=>x-y);return {p50:s[Math.floor(s.length*.5)],p95:s[Math.min(s.length-1,Math.ceil(s.length*.95)-1)],max:s.at(-1),samples:a}};`;
let expression;
if (mode === "knowledge") {
  const reset = flags.includes("--cold-yaml")
    ? "k.markdownCache.clear();"
    : flags.includes("--recompute") ? "k.analysisSignature=undefined;" : "";
  expression = `(async()=>{${common}
    const p=app.plugins.plugins["moxu-writing"]; if(!p) throw new Error("moxu-writing not loaded");
    const k=p.knowledge; await k.scan();
    const samples=[];
    for(let i=0;i<rounds;i++){${reset} const t=performance.now(); const r=await k.scan(); samples.push(+(performance.now()-t).toFixed(2)); if(i===0) globalThis.__moxuBenchNotes=r.notes.length;}
    return {vault:app.vault.getName(),files:app.vault.getMarkdownFiles().length,notes:globalThis.__moxuBenchNotes,mode:${JSON.stringify(flags.join(","))},timing:stat(samples)};
  })()`;
} else if (mode === "snapshot") {
  expression = `(async()=>{${common}
    const p=app.plugins.plugins["moxu-writing"]; if(!p) throw new Error("moxu-writing not loaded");
    const projects=await p.repo.findProjects(); p.projects=projects;
    const project=projects.find(x=>x.path===${JSON.stringify(projectPath)}); if(!project) throw new Error("project not found");
    p.currentProject=project; await p.reloadSnapshot(false);
    const samples=[]; let chapters=0;
    for(let i=0;i<rounds;i++){const t=performance.now(); const s=await p.reloadSnapshot(false); samples.push(+(performance.now()-t).toFixed(2)); chapters=s.chapters.length;}
    return {vault:app.vault.getName(),project:project.path,chapters,timing:stat(samples)};
  })()`;
} else {
  console.error("mode must be knowledge or snapshot");
  process.exit(2);
}

const version = spawnSync(cli, ["version"], { encoding: "utf8" }).stdout.trim();
const payload = evalInObsidian(expression);
console.log(JSON.stringify({ environment: { obsidian: version, os: `${platform()} ${release()}`, node: process.version }, ...payload }, null, 2));
