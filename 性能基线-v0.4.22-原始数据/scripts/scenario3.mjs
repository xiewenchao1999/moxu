// 场景 3：启动与渲染（页签切换 + DOM 节点 + JS 堆占用与增长）
// 依赖：已打开 vault 的 Obsidian（冷启动数据由 cold-start.mjs 采集）
// 用法：node scenario3.mjs <vaultName> <expectedChapters>
import { connect, sleep, stats, saveJson, ensureWorkbench, heapAndDom, collectGarbage, VIEW_EXPR, envInfo } from "./perf-lib.mjs";

const vaultName = process.argv[2] || "vault-200";
const expectedChapters = Number(process.argv[3] || 200);
const OUT = `/tmp/moxu-perf/results/${vaultName}`;
const log = (msg) => console.log(`[scenario3 ${new Date().toISOString().slice(11, 19)}] ${msg}`);
const RESULT = { at: new Date().toISOString(), vaultName, expectedChapters, env: envInfo() };

const c = await connect();
try {
  await ensureWorkbench(c);
  const timeline = [];
  const snap = async (label) => {
    const h = await heapAndDom(c);
    const point = { label, at: new Date().toISOString(), ...h };
    timeline.push(point);
    log(`${label}: heapUsed=${(h.cdpHeapUsed / 1048576).toFixed(2)}MiB heapTotal=${(h.cdpHeapTotal / 1048576).toFixed(2)}MiB docNodes=${h.docNodes} viewNodes=${h.viewNodes}`);
    return point;
  };
  await collectGarbage(c);
  await sleep(150);
  await snap("after-workbench-open-gc");
  const heapBaseline = await c.send("Runtime.getHeapUsage");

  // 每个页签 DOM 节点数 + 截图 + 页签切换（5 轮，用于补充场景 3 的渲染样本）
  const pageIds = ["write", "plan", "bible", "threads", "project"];
  const pageDom = {};
  const pageSwitchSamples = { warmup: 2, reps: 5, samples: {} };
  for (const id of pageIds) pageSwitchSamples.samples[id] = [];
  for (let rep = 0; rep < 2 + 5; rep++) {
    for (const id of pageIds) {
      const r = await c.eval(`(async()=>{
        const btn=document.querySelector('.moxu-tab[data-tab="${id}"]');
        if(!btn) return {error:'no tab'};
        const t0=performance.now();
        btn.click();
        const t1=performance.now();
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        const t2=performance.now();
        const v=${VIEW_EXPR};
        return {handlerMs:+(t1-t0).toFixed(2), paintMs:+(t2-t0).toFixed(2), panelId:document.querySelector('.moxu-page')?.id, docNodes:document.getElementsByTagName('*').length, viewNodes:v?.contentEl?.getElementsByTagName('*').length};
      })()`);
      if (rep >= 2) pageSwitchSamples.samples[id].push(r);
      if (rep === 2) {
        pageDom[id] = { panelId: r.panelId, docNodes: r.docNodes, viewNodes: r.viewNodes };
        await c.screenshot(`${OUT}/screenshots/page-${vaultName}-${id}.png`);
      }
    }
  }
  RESULT.pageDom = pageDom;
  RESULT.pageSwitch = {
    definition: "真实 .moxu-tab 点击：同步 handler 耗时 + 两帧 rAF 的点击到绘制代理时间",
    warmup: 2,
    perPage: Object.fromEntries(pageIds.map((id) => [id, { paint: stats(pageSwitchSamples.samples[id].map((x) => x.paintMs)), handler: stats(pageSwitchSamples.samples[id].map((x) => x.handlerMs)) }])),
    raw: pageSwitchSamples,
  };
  log(`page switch warm p50 ${JSON.stringify(Object.fromEntries(pageIds.map((id) => [id, RESULT.pageSwitch.perPage[id].paint.p50])))}`);

  // 10 轮五页切换，观察堆增长
  const heapDuringCycles = [];
  for (let cycle = 1; cycle <= 10; cycle++) {
    for (const id of pageIds) {
      await c.eval(`(async()=>{ document.querySelector('.moxu-tab[data-tab="${id}"]')?.click(); await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))); return true; })()`);
    }
    const h = await c.send("Runtime.getHeapUsage");
    heapDuringCycles.push({ cycle, used: h.usedSize, total: h.totalSize });
  }
  RESULT.heapDuringCycles = heapDuringCycles;
  await snap("after-10-page-cycles-raw");
  await collectGarbage(c);
  await sleep(150);
  await snap("after-10-page-cycles-gc");
  const heapAfterCyclesGc = await c.send("Runtime.getHeapUsage");

  // 回到写作页并打开第一章，连续输入 500 字（模拟编辑）观察堆增长
  await c.eval(`(async()=>{
    const p=app.plugins.plugins['moxu-writing'];
    await p.openChapter(p.snapshot.chapters[0].path);
    await new Promise(r=>setTimeout(r,700));
    const leaf=app.workspace.getLeavesOfType('markdown').find(l=>l.view.file?.path===p.snapshot.chapters[0].path);
    const ed=leaf?.view?.editor; ed?.focus(); ed?.setCursor({line:ed.lastLine(), ch:ed.getLine(ed.lastLine()).length});
    return !!ed;
  })()`);
  const textBlock = "潮水退去之后石阶上留下一层薄薄的白霜她把灯举过肩头听见铁门后面传来轻微的响动".repeat(20);
  for (let i = 0; i < textBlock.length; i += 250) {
    await c.send("Input.insertText", { text: textBlock.slice(i, i + 250) });
    await sleep(80);
  }
  await sleep(2200);
  await snap("after-typing-500-chars-raw");
  await collectGarbage(c);
  await sleep(150);
  await snap("after-typing-500-chars-gc");
  const afterTyping = await c.send("Runtime.getHeapUsage");
  RESULT.heapAfterTyping = afterTyping;

  // 重新打开工作台后再做 10 轮页签切换，记录增长
  await ensureWorkbench(c);
  const heapDuringCycles2 = [];
  for (let cycle = 1; cycle <= 10; cycle++) {
    for (const id of pageIds) {
      await c.eval(`(async()=>{ const t=document.querySelector('.moxu-tab[data-tab="${id}"]'); if(t){ t.click(); await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))); } return true; })()`);
    }
    const h = await c.send("Runtime.getHeapUsage");
    heapDuringCycles2.push({ cycle, used: h.usedSize, total: h.totalSize });
  }
  RESULT.heapDuringCycles2 = heapDuringCycles2;
  await snap("after-second-10-page-cycles-raw");
  await collectGarbage(c);
  await sleep(150);
  await snap("after-second-10-page-cycles-gc");
  const heapAfterSecondGc = await c.send("Runtime.getHeapUsage");

  // 5 次插件内快照重载，观察堆是否持续增长
  const reloadHeap = [];
  for (let i = 0; i < 5; i++) {
    await c.eval(`(async()=>{ await app.plugins.plugins['moxu-writing'].reloadSnapshot(false); return true; })()`);
    const h = await c.send("Runtime.getHeapUsage");
    reloadHeap.push({ i: i + 1, used: h.usedSize, total: h.totalSize });
  }
  RESULT.heapReload = reloadHeap;
  await collectGarbage(c);
  await sleep(200);
  const afterGc = await c.send("Runtime.getHeapUsage");
  RESULT.heapAfterGc = afterGc;
  timeline.push({ label: "after-gc", at: new Date().toISOString(), cdpHeapUsed: afterGc.usedSize, cdpHeapTotal: afterGc.totalSize });
  log(`after GC heapUsed=${(afterGc.usedSize / 1048576).toFixed(2)}MiB (before GC ${(reloadHeap.at(-1).used / 1048576).toFixed(2)}MiB)`);

  RESULT.timeline = timeline;
  RESULT.growth = {
    baselineGcUsedBytes: heapBaseline.usedSize,
    afterCyclesGcUsedBytes: heapAfterCyclesGc.usedSize,
    afterTypingGcUsedBytes: afterTyping.usedSize,
    afterSecondCyclesGcUsedBytes: heapAfterSecondGc.usedSize,
    retainedDeltaBaselineToEndBytes: heapAfterSecondGc.usedSize - heapBaseline.usedSize,
    retainedDeltaBaselineToCyclesBytes: heapAfterCyclesGc.usedSize - heapBaseline.usedSize,
    retainedDeltaCyclesToTypingBytes: afterTyping.usedSize - heapAfterCyclesGc.usedSize,
    retainedDeltaTypingToSecondCyclesBytes: heapAfterSecondGc.usedSize - afterTyping.usedSize,
    cyclesUsedSizeSeries: heapDuringCycles.map((x) => x.used),
    cycles2UsedSizeSeries: heapDuringCycles2.map((x) => x.used),
    reloadSeries: reloadHeap.map((x) => x.used),
  };
  saveJson(`${OUT}/scenario3.json`, RESULT);
  log(`saved ${OUT}/scenario3.json`);
} finally {
  c.close();
}
