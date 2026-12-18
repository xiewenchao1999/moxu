// 性能基线共享工具：统计、CSV、CDP 页面辅助。
import { writeFileSync, mkdirSync, appendFileSync } from "node:fs";
import { dirname } from "node:path";
import os from "node:os";
import { connect, sleep, saveJson } from "./cdp.mjs";
export { connect, sleep, saveJson };

export function stats(samples) {
  const clean = samples.filter((n) => typeof n === "number" && Number.isFinite(n));
  if (!clean.length) return { n: 0 };
  const s = [...clean].sort((a, b) => a - b);
  const at = (p) => s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))];
  const round = (v) => Number(v.toFixed(3));
  return {
    n: s.length,
    min: round(s[0]),
    p50: round(at(0.5)),
    p95: round(at(0.95)),
    max: round(s[s.length - 1]),
    mean: round(s.reduce((a, b) => a + b, 0) / s.length),
    samples: s.map(round),
  };
}

export function writeArtifact(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2));
  return path;
}

export function appendCsv(path, row, header) {
  mkdirSync(dirname(path), { recursive: true });
  if (header) writeFileSync(path, header.join(",") + "\n");
  const line = header
    ? header.map((key) => {
        const v = row?.[key];
        if (v === undefined || v === null) return "";
        const str = typeof v === "object" ? JSON.stringify(v) : String(v);
        return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
      }).join(",")
    : Object.values(row).map((v) => (v === undefined || v === null ? "" : String(v))).join(",");
  appendFileSync(path, line + "\n");
}

export async function cdpConnect() {
  return connect();
}

export const VIEW_EXPR = `(() => app.workspace.getLeavesOfType('moxu-writing-view')
  .map(l => l.view)
  .filter(v => v?.contentEl?.clientWidth > 0 && v.contentEl.querySelector('.moxu-tab'))
  .sort((a, b) => b.contentEl.clientWidth - a.contentEl.clientWidth)[0])()`;

export async function ensureWorkbench(c, log) {
  const state = await c.eval(`(async()=>{
    const existing = ${VIEW_EXPR};
    if (!existing) {
      app.commands.executeCommandById('moxu-writing:open-moxu');
      await new Promise(r=>setTimeout(r,700));
    }
    for (let i=0;i<80;i++){
      const v=${VIEW_EXPR};
      if (v && v.contentEl.querySelector('.moxu-page')) {
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        return {opened:true, tab:v.tab, width:v.contentEl.clientWidth, height:v.contentEl.clientHeight, tabs:[...v.contentEl.querySelectorAll('.moxu-tab')].map(b=>b.dataset.tab)};
      }
      await new Promise(r=>setTimeout(r,50));
    }
    return {opened:false};
  })()`, { log });
  if (!state?.opened) throw new Error("workbench not opened");
  return state;
}

export async function heapAndDom(c, log) {
  const heap = await c.send("Runtime.getHeapUsage");
  let dom = null;
  try { dom = await c.send("Memory.getDOMCounters"); } catch {}
  const page = await c.eval(`(()=>{
    const v=${VIEW_EXPR};
    const mem = performance.memory ? {usedJSHeapSize:performance.memory.usedJSHeapSize,totalJSHeapSize:performance.memory.totalJSHeapSize,jsHeapSizeLimit:performance.memory.jsHeapSizeLimit} : null;
    return {docNodes:document.getElementsByTagName('*').length, viewNodes:v?v.contentEl.getElementsByTagName('*').length:null, mem};
  })()`, { log });
  return {
    cdpHeapUsed: heap.usedSize,
    cdpHeapTotal: heap.totalSize,
    cdpDom: dom,
    docNodes: page.docNodes,
    viewNodes: page.viewNodes,
    performanceMemory: page.mem,
  };
}

export async function collectGarbage(c) {
  try { await c.send("HeapProfiler.collectGarbage"); } catch {}
}

export function envInfo() {
  return {
    node: process.version,
    platform: `${os.platform()} ${os.release()} ${os.arch()}`,
    cpus: os.cpus().map((c) => c.model).slice(0, 1),
    cpuCount: os.cpus().length,
    totalMemBytes: os.totalmem(),
    measuredAt: new Date().toISOString(),
  };
}
