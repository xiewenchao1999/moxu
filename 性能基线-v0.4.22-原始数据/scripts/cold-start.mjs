// 冷启动与首次渲染：真实 Obsidian 进程级冷启动（1 次预热 + 5 次有效重复）
// 用法：node cold-start.mjs <vaultName> <expectedChapters> <profileDir> <runDir>
import { spawn, execFileSync, execSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync, openSync } from "node:fs";
import { connect } from "./cdp.mjs";
import { stats, saveJson, envInfo } from "./perf-lib.mjs";

const vaultName = process.argv[2] || "vault-200";
const expectedChapters = Number(process.argv[3] || 200);
const profileDir = process.argv[4] || "/tmp/moxu-perf/profile-200";
const runDir = process.argv[5] || "/tmp/moxu-perf/run-200";
const VAULT_DIR = `/tmp/moxu-perf/fixtures/${vaultName}`;
const OUT = `/tmp/moxu-perf/results/${vaultName}`;
const CDP_PORT = 9333;
const APP_DIR = "/tmp/moxu-perf/squashfs-root";
const log = (msg) => console.log(`[cold ${new Date().toISOString().slice(11, 19)}] ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function killObsidian() {
  try { execFileSync("pkill", ["-x", "obsidian"], { stdio: "ignore" }); } catch {}
}
function waitPortClosed(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const tick = async () => {
      try {
        const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`, { signal: AbortSignal.timeout(300) });
        if (!res.ok) { if (Date.now() > deadline) resolve(false); else setTimeout(tick, 80); return; }
        if (Date.now() > deadline) resolve(false); else setTimeout(tick, 80);
      } catch { resolve(true); }
    };
    tick();
  });
}

async function waitCdpTarget(timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
      const page = list.find((x) => x.type === "page" && x.url.startsWith("app://obsidian.md/"));
      if (page) return page;
    } catch {}
    await sleep(40);
  }
  return null;
}

async function measureOne(rep, warmup) {
  const workspaceFile = `${VAULT_DIR}/.obsidian/workspace.json`;
  const workspaceMobile = `${VAULT_DIR}/.obsidian/workspace-mobile.json`;
  rmSync(workspaceFile, { force: true });
  rmSync(workspaceMobile, { force: true });
  killObsidian();
  await waitPortClosed();
  rmSync(`${runDir}/.obsidian-cli.sock`, { force: true });
  await sleep(350);
  const logFd = openSync(`/tmp/moxu-perf/obsidian-cold-${vaultName}-${rep}.log`, "w");
  const spawnAt = Date.now();
  const child = spawn(`${APP_DIR}/obsidian`, ["--no-sandbox", `--user-data-dir=${profileDir}`, `--remote-debugging-port=${CDP_PORT}`], {
    cwd: APP_DIR,
    env: { ...process.env, DISPLAY: ":99", XDG_RUNTIME_DIR: runDir },
    stdio: ["ignore", logFd, logFd],
    detached: true,
  });
  child.unref();
  const pageInfo = await waitCdpTarget();
  if (!pageInfo) {
    killObsidian();
    return { rep, warmup, error: "CDP target timeout" };
  }
  const tTarget = Date.now() - spawnAt;
  const c = await connect();
  const result = { rep, warmup, tTargetMs: tTarget, log: `/tmp/moxu-perf/obsidian-cold-${vaultName}-${rep}.log` };
  try {
    // 轮询页面里程碑
    let milestones = null;
    let tPluginMs = null;
    let tSnapshotMs = null;
    let pluginAt = null;
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      try {
        const m = await c.eval(`(()=>{
          const p=globalThis.app?.plugins?.plugins?.['moxu-writing'];
          return {
            at: Date.now(),
            perf: performance.now(),
            appPresent: !!globalThis.app,
            plugin: !!p,
            chapters: p?.snapshot?.chapters?.length ?? 0,
            project: p?.currentProject?.path ?? null,
            layoutReady: globalThis.app?.workspace?.layoutReady ?? null,
            title: document.title,
            pluginVersion: p?.manifest?.version ?? null,
          };
        })()`);
        milestones = m;
        if (m.plugin && tPluginMs === null) { tPluginMs = m.at - spawnAt; pluginAt = m; }
        if (m.plugin && m.project && m.chapters === expectedChapters) { tSnapshotMs = m.at - spawnAt; break; }
      } catch {}
      await sleep(20);
    }
    if (!milestones?.plugin) throw new Error("plugin not loaded in time");
    if (tPluginMs === null) tPluginMs = milestones.at - spawnAt;
    if (tSnapshotMs === null) tSnapshotMs = milestones.at - spawnAt;
    result.milestones = { ...milestones, pluginAt, tPluginMs, tSnapshotMs };
    // 首次工作台渲染：真实命令入口 → .moxu-page 出现并绘制两帧
    const firstRender = await c.eval(`(async()=>{
      const t0=performance.now();
      const d0=Date.now();
      app.commands.executeCommandById('moxu-writing:open-moxu');
      let ok=false;
      while(performance.now()-t0<15000){
        const v=app.workspace.getLeavesOfType('moxu-writing-view').map(l=>l.view).find(x=>x.contentEl?.querySelector('.moxu-page'));
        if(v){ ok=true; break; }
        await new Promise(r=>setTimeout(r,10));
      }
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      return {ok, ms:+(performance.now()-t0).toFixed(2), nodeMs:Date.now()-d0, pageId:document.querySelector('.moxu-page')?.id, tabs:[...document.querySelectorAll('.moxu-tab')].map(b=>b.dataset.tab), tabTexts:[...document.querySelectorAll('.moxu-tab')].map(b=>b.textContent.trim()), domNodes:document.getElementsByTagName('*').length};
    })()`);
    result.firstRender = firstRender;
    // DOM 节点 / 堆 / 渲染进程内存 / 窗口尺寸
    result.heap = await c.send("Runtime.getHeapUsage");
    try { result.domCounters = await c.send("Memory.getDOMCounters"); } catch {}
    result.pageStats = await c.eval(`(()=>{
      const v=app.workspace.getLeavesOfType('moxu-writing-view').map(l=>l.view).find(x=>x.contentEl?.clientWidth>0);
      return {docNodes:document.getElementsByTagName('*').length, viewNodes:v?v.contentEl.getElementsByTagName('*').length:null, innerWidth, innerHeight, outerWidth, outerHeight, screen:{w:screen.width,h:screen.height}, devicePixelRatio, theme:document.body.className.includes('theme-dark')?'dark':'light', title:document.title};
    })()`);
    try {
      const rssLines = execSync(`ps -eo rss,args | grep 'user-data-dir=${profileDir}' | grep -v grep || true`, { encoding: "utf8" }).trim().split("\n").filter(Boolean);
      result.processRssKb = rssLines.reduce((sum, line) => sum + Number(line.trim().split(/\s+/)[0] || 0), 0);
      result.processCount = rssLines.length;
      result.processRssLines = rssLines.length;
    } catch {}
    // 截图
    mkdirSync(`${OUT}/screenshots`, { recursive: true });
    await c.screenshot(`${OUT}/screenshots/cold-${vaultName}-rep${rep}.png`);
    result.screenshot = `screenshots/cold-${vaultName}-rep${rep}.png`;
  } catch (err) {
    result.error = String(err?.stack || err);
  } finally {
    c.close();
  }
  killObsidian();
  await waitPortClosed();
  return result;
}

killObsidian();
await waitPortClosed();
mkdirSync(`${OUT}/screenshots`, { recursive: true });

const runs = [];
// 1 次预热 + 5 次有效重复
for (let rep = 0; rep < 6; rep++) {
  const r = await measureOne(rep, rep === 0);
  runs.push(r);
  log(`rep ${rep}${rep === 0 ? "(warmup)" : ""} target=${r.tTargetMs}ms plugin=${r.milestones?.tPluginMs}ms snapshot=${r.milestones?.tSnapshotMs}ms firstRender=${r.firstRender?.ms}ms heap=${r.heap?.usedSize} nodes=${r.pageStats?.docNodes} ${r.error || ""}`);
  await sleep(700);
}
const valid = runs.filter((r) => !r.warmup && !r.error);
const summary = {
  at: new Date().toISOString(),
  vaultName,
  expectedChapters,
  env: envInfo(),
  appVersionFromTitle: valid[0]?.milestones?.title ?? null,
  runs,
  summary: {
    targetMs: stats(valid.map((r) => r.tTargetMs)),
    pluginLoadedMs: stats(valid.map((r) => r.milestones.tPluginMs)),
    snapshotReadyMs: stats(valid.map((r) => r.milestones.tSnapshotMs)),
    pluginProcessElapsed: stats(valid.map((r) => r.milestones.tSnapshotMs - r.tTargetMs)),
    firstRenderMs: stats(valid.map((r) => r.firstRender.ms)),
    renderNodeMs: stats(valid.map((r) => r.firstRender.nodeMs)),
    heapUsedBytes: stats(valid.map((r) => r.heap.usedSize)),
    heapTotalBytes: stats(valid.map((r) => r.heap.totalSize)),
    docNodes: stats(valid.map((r) => r.pageStats.docNodes)),
    viewNodes: stats(valid.map((r) => r.pageStats.viewNodes)),
    rssKb: stats(valid.map((r) => r.processRssKb).filter((x) => typeof x === "number")),
  },
  notes: [
    "每次冷启动前删除 vault/.obsidian/workspace.json，使布局从默认新标签页开始；插件随 community-plugins.json 自动加载。",
    "冷启动=新 Obsidian 进程（OS 文件缓存可能仍热）；tSnapshot 为插件已加载且当前作品快照含预期章节数的首次轮询时间。",
    "首次渲染=执行 moxu-writing:open-moxu 到 .moxu-page 出现并经过两帧 rAF。",
  ],
};
saveJson(`${OUT}/cold-start.json`, summary);
writeFileSync(`${OUT}/cold-start.log`, runs.map((r) => `rep=${r.rep} warmup=${r.warmup} target=${r.tTargetMs} plugin=${r.milestones?.tPluginMs} snapshot=${r.milestones?.tSnapshotMs} firstRender=${r.firstRender?.ms} error=${r.error || ""}`).join("\n"));
log(`saved ${OUT}/cold-start.json; valid=${valid.length}; pluginLoaded p50=${summary.summary.pluginLoadedMs.p50} snapshot p50=${summary.summary.snapshotReadyMs.p50} firstRender p50=${summary.summary.firstRenderMs.p50}`);
