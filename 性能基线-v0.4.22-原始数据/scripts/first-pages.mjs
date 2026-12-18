// 补充：五个页签在“全新工作台实例”中的首次渲染（1 次预热 + 5 次有效重复）
// 用法：node first-pages.mjs <vaultName>
import { connect, sleep, stats, saveJson, heapAndDom } from "./perf-lib.mjs";
const vaultName = process.argv[2] || "vault-500";
const OUT = `/tmp/moxu-perf/results/${vaultName}`;
const log = (m) => console.log(`[first-pages ${new Date().toISOString().slice(11, 19)}] ${m}`);
const c = await connect();
try {
  const reps = [];
  for (let rep = 0; rep < 6; rep++) {
    const r = await c.eval(`(async()=>{
      app.workspace.detachLeavesOfType('moxu-writing-view');
      await new Promise(r=>setTimeout(r,80));
      const t0=performance.now();
      app.commands.executeCommandById('moxu-writing:open-moxu');
      let v=null;
      while(performance.now()-t0<15000){
        v=app.workspace.getLeavesOfType('moxu-writing-view').map(l=>l.view).find(x=>x.contentEl?.querySelector('.moxu-page'));
        if(v) break;
        await new Promise(r=>setTimeout(r,8));
      }
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const tOpen=performance.now()-t0;
      const out={openMs:+tOpen.toFixed(2), plan:null, pages:{}};
      const panelId=document.querySelector('.moxu-page')?.id;
      out.plan={paintMs:+tOpen.toFixed(2), panelId, viewNodes:v?.contentEl?.getElementsByTagName('*').length};
      for(const id of ['write','bible','threads','project']){
        const btn=document.querySelector('.moxu-tab[data-tab="'+id+'"]');
        const s=performance.now();
        btn.click();
        const h=performance.now()-s;
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        const e=performance.now();
        out.pages[id]={paintMs:+(e-s).toFixed(2), handlerMs:+h.toFixed(2), panelId:document.querySelector('.moxu-page')?.id, viewNodes:v?.contentEl?.getElementsByTagName('*').length};
      }
      return out;
    })()`);
    reps.push({ rep, warmup: rep === 0, ...r });
    log(`rep ${rep}${rep === 0 ? "(warmup)" : ""} open=${r.openMs} write=${r.pages.write?.paintMs} bible=${r.pages.bible?.paintMs} threads=${r.pages.threads?.paintMs} project=${r.pages.project?.paintMs}`);
  }
  const valid = reps.filter((r) => !r.warmup);
  const perPage = {
    plan: stats(valid.map((r) => r.plan.paintMs)),
    write: stats(valid.map((r) => r.pages.write.paintMs)),
    bible: stats(valid.map((r) => r.pages.bible.paintMs)),
    threads: stats(valid.map((r) => r.pages.threads.paintMs)),
    project: stats(valid.map((r) => r.pages.project.paintMs)),
  };
  const result = {
    note: "每次重复先 detachLeavesOfType('moxu-writing-view') 再执行 open-moxu，获得全新视图实例；plan 为打开即渲染的首次耗时，其余四页为首次点击切换耗时（双 rAF 代理）。",
    warmup: 1,
    reps: 5,
    perPage,
    raw: reps,
  };
  saveJson(`${OUT}/first-pages.json`, result);
  log(`saved ${OUT}/first-pages.json p50=${JSON.stringify(Object.fromEntries(Object.entries(perPage).map(([k, v]) => [k, v.p50])))}`);
} finally { c.close(); }
