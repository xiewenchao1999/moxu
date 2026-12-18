// 场景 4：压力与退化（长时编辑后内存、按键延迟与切页是否退化）
// 用法：node scenario4.mjs <vaultName> <expectedChapters>
import { readFileSync, writeFileSync } from "node:fs";
import { connect, sleep, stats, saveJson, ensureWorkbench, heapAndDom, collectGarbage, VIEW_EXPR, envInfo } from "./perf-lib.mjs";

const vaultName = process.argv[2] || "vault-500";
const expectedChapters = Number(process.argv[3] || 500);
const VAULT_DIR = `/tmp/moxu-perf/fixtures/${vaultName}`;
const OUT = `/tmp/moxu-perf/results/${vaultName}`;
const log = (msg) => console.log(`[scenario4 ${new Date().toISOString().slice(11, 19)}] ${msg}`);
const RESULT = { at: new Date().toISOString(), vaultName, expectedChapters, env: envInfo() };

const c = await connect();
try {
  await ensureWorkbench(c);
  const chapters = await c.eval(`(()=>{ const p=app.plugins.plugins['moxu-writing']; const cs=[...p.snapshot.chapters].sort((a,b)=>(a.order??0)-(b.order??0)); return {first:cs[0].path, total:cs.length}; })()`);
  RESULT.chapters = chapters;
  log(`chapters ${JSON.stringify(chapters)}`);

  const measurePageCycle = async () => {
    return await c.eval(`(async()=>{
      const ids=['write','plan','bible','threads','project'];
      const out={};
      for(const id of ids){
        const btn=document.querySelector('.moxu-tab[data-tab="'+id+'"]');
        const t0=performance.now();
        btn.click();
        const t1=performance.now();
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        const t2=performance.now();
        out[id]={handlerMs:+(t1-t0).toFixed(2), paintMs:+(t2-t0).toFixed(2)};
      }
      return out;
    })()`);
  };

  // 基线：预热 2 轮后记录 5 轮切页
  for (let i = 0; i < 2; i++) await measurePageCycle();
  const baseCycles = [];
  for (let i = 0; i < 5; i++) baseCycles.push(await measurePageCycle());
  const baselinePage = {};
  for (const id of ["write", "plan", "bible", "threads", "project"]) {
    baselinePage[id] = stats(baseCycles.map((x) => x[id].paintMs)).p50;
  }
  await collectGarbage(c);
  await sleep(150);
  const heapBase = await c.send("Runtime.getHeapUsage");
  let domBase = null;
  try { domBase = await c.send("Memory.getDOMCounters"); } catch {}
  const domNodesBase = await c.eval(`document.getElementsByTagName('*').length`);
  log(`baseline pages=${JSON.stringify(baselinePage)} heap=${(heapBase.usedSize / 1048576).toFixed(2)}MiB nodes=${domNodesBase} listeners=${domBase?.jsEventListeners}`);

  // 安装输入追踪器
  await c.eval(`(async()=>{
    const p=app.plugins.plugins['moxu-writing'];
    await p.openChapter(${JSON.stringify(chapters.first)});
    await new Promise(r=>setTimeout(r,700));
    const leaf=app.workspace.getLeavesOfType('markdown').find(l=>l.view.file?.path===${JSON.stringify(chapters.first)});
    const ed=leaf?.view?.editor; ed?.focus(); ed?.setCursor({line:ed.lastLine(), ch:ed.getLine(ed.lastLine()).length});
    if(!window.__degTracker){
      window.__degTracker=true; window.__typeSamples=[];
      let active=null;
      const finish=(s)=>{ s.totalMs=+(s.paintAt-s.startAt).toFixed(2); window.__typeSamples.push(s); active=null; };
      const schedule=()=>{ if(!active||active.frameScheduled) return; active.frameScheduled=true; requestAnimationFrame(()=>{ if(!active) return; active.paintAt=performance.now(); finish({...active}); }); };
      document.addEventListener('keydown',(e)=>{ if(!e.target?.closest?.('.cm-content')) return; if(active){ active.overlapped=true; active.paintAt=performance.now(); finish({...active}); } active={key:e.key,startAt:performance.now()}; },true);
      document.addEventListener('input',(e)=>{ if(!e.target?.closest?.('.cm-content')) return; if(!active) active={key:e.data??'',startAt:performance.now()}; active.inputAt=performance.now(); schedule(); },true);
    }
    window.__typeSamples=[];
    return !!ed;
  })()`);

  // 长时编辑：360 字，间隔 25ms（约 9 秒连续编辑）
  const text = "夜色压低了屋檐雨线斜斜掠过窗纸她把信折好塞进衣襟又回头望了一眼空荡荡的码头";
  const chars = [...text];
  const typed = [];
  for (let i = 0; i < 15; i++) typed.push(...chars);
  for (const ch of typed) {
    await c.send("Input.dispatchKeyEvent", { type: "keyDown", key: ch, code: "KeyA", text: ch, unmodifiedText: ch, windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
    await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: ch, code: "KeyA", windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
    await sleep(25);
  }
  await sleep(2400);
  const typeSamples = await c.eval(`window.__typeSamples.map(s=>({key:s.key,totalMs:s.totalMs,overlapped:!!s.overlapped}))`);
  const half = Math.floor(typeSamples.length / 2);
  const early = typeSamples.slice(0, half).map((s) => s.totalMs);
  const late = typeSamples.slice(half).map((s) => s.totalMs);
  RESULT.longTyping = {
    definition: "连续输入 360 键、间隔 25ms，记录每键 keydown→下一 rAF；比较前半与后半分布",
    keys: typeSamples.length,
    early: stats(early),
    late: stats(late),
    overall: stats(typeSamples.map((s) => s.totalMs)),
    overlaps: typeSamples.filter((s) => s.overlapped).length,
  };
  log(`long typing n=${typeSamples.length} early p50=${RESULT.longTyping.early.p50} p95=${RESULT.longTyping.early.p95} late p50=${RESULT.longTyping.late.p50} p95=${RESULT.longTyping.late.p95}`);

  // 编辑后：重新打开工作台，测堆、DOM、切页、快照与核对是否退化
  await ensureWorkbench(c);
  const domNodesAfter = await c.eval(`document.getElementsByTagName('*').length`);
  const heapAfterTypingRaw = await c.send("Runtime.getHeapUsage");
  await collectGarbage(c);
  await sleep(150);
  const heapAfterTypingGc = await c.send("Runtime.getHeapUsage");
  let domAfter = null;
  try { domAfter = await c.send("Memory.getDOMCounters"); } catch {}

  for (let i = 0; i < 2; i++) await measurePageCycle();
  const afterCycles = [];
  for (let i = 0; i < 5; i++) afterCycles.push(await measurePageCycle());
  const afterPage = {};
  for (const id of ["write", "plan", "bible", "threads", "project"]) {
    afterPage[id] = stats(afterCycles.map((x) => x[id].paintMs)).p50;
  }
  const snapAfter = await c.eval(`(async()=>{
    const p=app.plugins.plugins['moxu-writing'];
    const samples=[];
    for(let i=0;i<5;i++){ const t=performance.now(); await p.reloadSnapshot(false); samples.push(+(performance.now()-t).toFixed(2)); }
    return samples;
  })()`);
  RESULT.afterLongEdit = {
    heapBeforeGcBytes: heapAfterTypingRaw.usedSize,
    heapAfterGcBytes: heapAfterTypingGc.usedSize,
    heapBaselineGcBytes: heapBase.usedSize,
    retainedDeltaBytes: heapAfterTypingGc.usedSize - heapBase.usedSize,
    docNodesBefore: domNodesBase,
    docNodesAfter: domNodesAfter,
    docDomCountersBefore: domBase,
    docDomCountersAfter: domAfter,
    pageSwitchBefore: baselinePage,
    pageSwitchAfter: afterPage,
    pageSwitchAfterSamples: afterCycles,
    snapshotWarmAfter: stats(snapAfter),
  };
  await collectGarbage(c);
  await sleep(100);
  const heapFinal = await c.send("Runtime.getHeapUsage");
  RESULT.finalHeapAfterGc = heapFinal;
  log(`after edit: page=${JSON.stringify(afterPage)} heapGc=${(heapAfterTypingGc.usedSize / 1048576).toFixed(2)}MiB delta=${((heapAfterTypingGc.usedSize - heapBase.usedSize) / 1024).toFixed(1)}KiB nodes=${domNodesAfter} listeners=${domAfter?.jsEventListeners} snapP50=${RESULT.afterLongEdit.snapshotWarmAfter.p50}`);

  saveJson(`${OUT}/scenario4.json`, RESULT);
  log(`saved ${OUT}/scenario4.json`);
} finally {
  c.close();
}
