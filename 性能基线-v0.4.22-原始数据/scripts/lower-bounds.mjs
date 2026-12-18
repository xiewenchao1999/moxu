// 物理下限参考微基准（Node 同机、OS 文件缓存热态）：不含 Obsidian/Electron/UI/DOM。
// 用法：node lower-bounds.mjs
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, relative } from "node:path";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { saveJson, stats } from "./perf-lib.mjs";

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".obsidian") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.name.endsWith(".md")) out.push(full);
  }
  return out.sort();
}

function bench(fn, warmup = 2, reps = 7) {
  for (let i = 0; i < warmup; i++) fn();
  const samples = [];
  for (let i = 0; i < reps; i++) {
    const t0 = performance.now();
    fn();
    samples.push(Number((performance.now() - t0).toFixed(3)));
  }
  return stats(samples);
}

const result = { at: new Date().toISOString(), node: process.version, fixtures: {} };
for (const vault of ["vault-200", "vault-500"]) {
  const dir = `/tmp/moxu-perf/fixtures/${vault}`;
  const files = walk(dir);
  const texts = files.map((f) => readFileSync(f, "utf8"));
  const bytes = texts.reduce((sum, t) => sum + Buffer.byteLength(t, "utf8"), 0);
  const manifestHash = createHash("sha256");
  for (const f of files) {
    manifestHash.update(relative(dir, f));
    manifestHash.update("\0");
    manifestHash.update(readFileSync(f));
    manifestHash.update("\0");
  }
  const benchResult = {
    markdownFiles: files.length,
    utf8Bytes: bytes,
    fixtureManifestSha256: manifestHash.digest("hex"),
    readAllSyncMs: bench(() => { for (const f of files) readFileSync(f, "utf8"); }),
    sha256AllSyncMs: bench(() => {
      const h = createHash("sha256");
      for (const t of texts) h.update(t, "utf8");
      h.digest("hex");
    }),
    hanRegexCountSyncMs: bench(() => {
      let n = 0;
      for (const t of texts) n += (t.match(/\p{Script=Han}/gu) ?? []).length;
      return n;
    }),
    singleFileWriteReadMs: bench(() => {
      const p = `/tmp/moxu-perf/lower-bound-write.tmp`;
      writeFileSync(p, "x".repeat(4000), "utf8");
      readFileSync(p, "utf8");
    }),
    note: "Node 22 同步读盘/哈希/正则；用于量级下限参考，不代表 Obsidian Electron 实际开销。",
  };
  result.fixtures[vault] = benchResult;
  console.log(vault, JSON.stringify({ files: benchResult.markdownFiles, bytes: benchResult.utf8Bytes, manifest: benchResult.fixtureManifestSha256.slice(0,16), readP50: benchResult.readAllSyncMs.p50, shaP50: benchResult.sha256AllSyncMs.p50, hanP50: benchResult.hanRegexCountSyncMs.p50, writeRead: benchResult.singleFileWriteReadMs.p50 }));
}
mkdirSync(`/tmp/moxu-perf/results`, { recursive: true });
saveJson(`/tmp/moxu-perf/results/lower-bounds.json`, result);
