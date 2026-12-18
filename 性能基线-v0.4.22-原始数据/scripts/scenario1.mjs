// 场景 1：大库扫描与切页（真实 Obsidian 1.15.1 + CDP）
// 用法：node scenario1.mjs <vaultName> <expectedChapters>
import { connect, sleep, stats, saveJson, ensureWorkbench, heapAndDom, VIEW_EXPR, envInfo } from "./perf-lib.mjs";

const vaultName = process.argv[2] || "vault-200";
const expectedChapters = Number(process.argv[3] || 200);
const OUT = `/tmp/moxu-perf/results/${vaultName}`;
const log = (msg) => console.log(`[scenario1 ${new Date().toISOString().slice(11, 19)}] ${msg}`);
const PERF_LOG = {
  at: new Date().toISOString(),
  vaultName,
  expectedChapters,
  env: envInfo(),
  notes: [],
};

const c = await connect();
try {
  // 环境与夹具确认
  const env = await c.eval(`(async()=>{
    const p=app.plugins.plugins['moxu-writing'];
    const v=${VIEW_EXPR};
    if (!v) app.commands.executeCommandById('moxu-writing:open-moxu');
    await new Promise(r=>setTimeout(r,800));
    return {
      vault: app.vault.getName(),
      files: app.vault.getMarkdownFiles().length,
      project: p.currentProject?.path,
      chapters: p.snapshot?.chapters?.length,
      entities: p.snapshot?.entities?.length,
      changes: p.snapshot?.changes?.length,
      threads: p.snapshot?.threads?.length,
      arcs: p.snapshot?.arcs?.length,
      invalid: p.snapshot?.invalid?.length,
      words: p.snapshot?.chapters?.reduce((a,x)=>a+(x.wordCount||0),0),
      theme: document.body.className.includes('theme-dark') ? 'dark' : 'light',
      viewport: {w: innerWidth, h: innerHeight},
      windowTitle: document.title,
      pluginVersion: p.manifest.version,
    };
  })()`);
  PERF_LOG.environment = env;
  log(`env ${JSON.stringify(env)}`);

  const { ensureWorkbench: ew } = await import("./perf-lib.mjs");
  const wb = await ew(c);
  log(`workbench ${JSON.stringify(wb)}`);

  // 帧节奏基线（双 rAF 的物理参考）
  const frameBaseline = await c.eval(`(async()=>{
    const deltas=[]; let last=performance.now();
    for(let i=0;i<40;i++){ await new Promise(r=>requestAnimationFrame(r)); const t=performance.now(); deltas.push(t-last); last=t; }
    const s=[...deltas].sort((a,b)=>a-b);
    return {n:s.length,p50:+s[Math.floor(s.length*.5)].toFixed(2),p95:+s[Math.min(s.length-1,Math.ceil(s.length*.95)-1)].toFixed(2),max:+s.at(-1).toFixed(2)};
  })()`);
  PERF_LOG.frameBaseline = frameBaseline;
  log(`frame baseline ${JSON.stringify(frameBaseline)}`);

  // A. 插件启用（同进程热重载；含项目初始化与首次快照）
  const enableSamples = [];
  const enableWarmup = 2;
  for (let i = 0; i < enableWarmup + 5; i++) {
    const r = await c.eval(`(async()=>{
      await app.plugins.disablePluginAndSave('moxu-writing');
      await new Promise(r=>setTimeout(r,500));
      const t0=performance.now();
      await app.plugins.enablePluginAndSave('moxu-writing');
      const tLoad=performance.now()-t0;
      let ready=false, tReady=0;
      for(let i=0;i<600;i++){
        const p=app.plugins.plugins['moxu-writing'];
        if (p?.currentProject && p.snapshot?.chapters?.length===${expectedChapters}) { ready=true; tReady=performance.now()-t0; break; }
        await new Promise(r=>setTimeout(r,20));
      }
      return {tLoad:+tLoad.toFixed(2), tReady:+tReady.toFixed(2), ready, chapters:app.plugins.plugins['moxu-writing']?.snapshot?.chapters?.length??0};
    })()`);
    if (i >= enableWarmup) enableSamples.push(r);
  }
  PERF_LOG.pluginEnableInSession = { warmup: enableWarmup, samples: enableSamples, loadMs: stats(enableSamples.map((x) => x.tLoad)), readyMs: stats(enableSamples.map((x) => x.tReady)) };
  log(`plugin enable load p50=${PERF_LOG.pluginEnableInSession.loadMs.p50} ready p50=${PERF_LOG.pluginEnableInSession.readyMs.p50}`);
  // 重新打开工作台
  await c.eval(`(async()=>{ app.commands.executeCommandById('moxu-writing:open-moxu'); await new Promise(r=>setTimeout(r,900)); return true; })()`);
  await ensureWorkbench(c);

  // B. 项目快照扫描：热（cachedRead + 内容哈希缓存）与冷（freshReads=true，逐个 read）
  const snap = await c.eval(`(async()=>{
    const p=app.plugins.plugins['moxu-writing'];
    const warm=[], cold=[]; let info=null;
    const run=async(fresh)=>{ const t=performance.now(); const s=await p.reloadSnapshot(fresh); const ms=performance.now()-t; return {ms:+ms.toFixed(2), chapters:s?.chapters?.length, words:s?.chapters?.reduce((a,c)=>a+(c.wordCount||0),0), invalid:s?.invalid?.length}; };
    await run(false); await run(false);
    for(let i=0;i<7;i++) warm.push(await run(false));
    await run(true);
    for(let i=0;i<7;i++) cold.push(await run(true));
    return {warm, cold};
  })()`);
  PERF_LOG.snapshotScan = {
    warmup: 2,
    warm: { timing: stats(snap.warm.map((x) => x.ms)), chapters: snap.warm[0]?.chapters, words: snap.warm[0]?.words, invalid: snap.warm[0]?.invalid },
    cold: { timing: stats(snap.cold.map((x) => x.ms)), chapters: snap.cold[0]?.chapters, words: snap.cold[0]?.words, invalid: snap.cold[0]?.invalid },
  };
  log(`snapshot warm p50=${PERF_LOG.snapshotScan.warm.timing.p50} cold p50=${PERF_LOG.snapshotScan.cold.timing.p50}`);

  // C. 知识库全库扫描：cold / warm-reuse / warm-reclassify
  const kscan = await c.eval(`(async()=>{
    const p=app.plugins.plugins['moxu-writing'];
    const k=p.knowledge;
    const cfg=await k.loadConfiguration();
    const run=async(kind)=>{
      if(kind==='cold-clear'){ k.markdownCache.clear(); k.fileCache.clear(); k.analysisSignature=undefined; }
      if(kind==='warm-reclassify'){ k.analysisSignature=undefined; }
      const t=performance.now();
      const r=await k.scan(cfg.rules,cfg.vocabulary);
      const ms=performance.now()-t;
      return {ms:+ms.toFixed(2), notes:r.notes?.length, metrics:r.metrics, limits:r.limits};
    };
    const warmup = await run('warm');
    await run('warm');
    const warm=[]; for(let i=0;i<7;i++) warm.push(await run('warm'));
    const reclass=[]; for(let i=0;i<7;i++) reclass.push(await run('warm-reclassify'));
    const cold=[]; for(let i=0;i<7;i++) cold.push(await run('cold-clear'));
    return {warmup, warm, reclass, cold};
  })()`);
  PERF_LOG.knowledgeScan = {
    warmup: 1,
    warmReuse: { timing: stats(kscan.warm.map((x) => x.ms)), notes: kscan.warm[0]?.notes, metrics: kscan.warm[0]?.metrics },
    warmReclassify: { timing: stats(kscan.reclass.map((x) => x.ms)), notes: kscan.reclass[0]?.notes },
    coldFull: { timing: stats(kscan.cold.map((x) => x.ms)), notes: kscan.cold[0]?.notes, metrics: kscan.cold[0]?.metrics },
  };
  log(`knowledge cold p50=${PERF_LOG.knowledgeScan.coldFull.timing.p50} warmReuse p50=${PERF_LOG.knowledgeScan.warmReuse.timing.p50} warmReclass p50=${PERF_LOG.knowledgeScan.warmReclassify.timing.p50}`);

  // D. 五页切换：首次（每个页签本会话第一次）与热态（后续循环）
  const pageSamples = await c.eval(`(async()=>{
    const ids=['write','plan','bible','threads','project'];
    const out={first:{}, warm:{}, order:ids, cycles:7};
    for(const id of ids) out.warm[id]=[];
    const measure=async(id)=>{
      const btn=document.querySelector('.moxu-tab[data-tab="'+id+'"]');
      if(!btn) return {error:'no tab '+id};
      const t0=performance.now();
      btn.click();
      const t1=performance.now();
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const t2=performance.now();
      const panel=document.querySelector('.moxu-page');
      const v=${VIEW_EXPR};
      return {handlerMs:+(t1-t0).toFixed(2), paintMs:+(t2-t0).toFixed(2), panelId:panel?.id, viewNodes:v?.contentEl?.getElementsByTagName('*').length, textLen:panel?.textContent?.length};
    };
    for(let cycle=0; cycle<7; cycle++){
      for(const id of ids){
        const r=await measure(id);
        if(cycle===0) out.first[id]=r; else out.warm[id].push(r);
      }
    }
    return out;
  })()`);
  const pageSummary = { first: {}, warm: {} };
  for (const id of pageSamples.order) {
    const warmArr = pageSamples.warm[id] || [];
    pageSummary.first[id] = pageSamples.first[id];
    pageSummary.warm[id] = {
      timing: stats(warmArr.map((x) => x.paintMs)),
      handler: stats(warmArr.map((x) => x.handlerMs)),
      viewNodes: warmArr[0]?.viewNodes,
      textLen: warmArr[0]?.textLen,
      all: warmArr,
    };
  }
  PERF_LOG.pageSwitch = { ...pageSummary, raw: pageSamples };
  log(`page warm paint p50: ${JSON.stringify(Object.fromEntries(Object.entries(pageSummary.warm).map(([k, v]) => [k, v.timing.p50])))}`);

  // E. 核对：校对（全作品文本）与提及（全作品名称线索）
  const checksFn = `(async(opts)=>{
    const host=document.querySelector('.moxu-checks-host');
    const findBtn=(re)=>[...document.querySelectorAll('.moxu-main button')].find(b=>re.test((b.textContent||'').trim()) && !b.disabled && b.getBoundingClientRect().width>0);
    const setSwitch=(label,on)=>{
      const cb=document.querySelector('.moxu-main input[aria-label="'+label+'"]');
      if(!cb) return {error:'missing switch '+label};
      if(cb.checked!==on) cb.click();
      return {checked:cb.checked};
    };
    // 确保“仅本章”关闭（全作品）
    const scopeBtn=[...document.querySelectorAll('.moxu-main button')].find(b=>(b.textContent||'').trim()==='仅本章');
    if(scopeBtn && scopeBtn.getAttribute('aria-pressed')==='true'){ scopeBtn.click(); await new Promise(r=>setTimeout(r,150)); }
    const s1=setSwitch('基础校对开关', opts.text);
    await new Promise(r=>setTimeout(r,120));
    const s2=setSwitch('未链接提及开关', opts.mention);
    await new Promise(r=>setTimeout(r,180));
    const buttons=[...document.querySelectorAll('.moxu-main button')].filter(b=>/^重新扫描/.test((b.textContent||'').trim()) && !b.disabled && b.getBoundingClientRect().width>0);
    const btn=buttons[buttons.length-1];
    if(!btn) return {error:'no scan button', body:document.querySelector('.moxu-checks-host')?.textContent?.slice(0,300)};
    const t0=performance.now();
    btn.click();
    let ok=false, statusText='';
    const deadline=performance.now()+90000;
    while(performance.now()<deadline){
      await new Promise(r=>setTimeout(r,25));
      const st=document.querySelector('.moxu-coverage-status');
      const progress=document.querySelector('.moxu-scan-progress');
      const scanning=[...document.querySelectorAll('.moxu-scan-coverage')].some(e=>e.textContent.includes('正在核对'));
      statusText=st?.textContent?.trim()||'';
      if(!scanning && !progress && st && /覆盖完整|部分完成|扫描失败|扫描未完成/.test(statusText)){ ok=true; break; }
    }
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const t1=performance.now();
    const sections=[...document.querySelectorAll('.moxu-checks-section > summary')].map(s=>s.textContent.replace(/\\s+/g,' ').trim());
    return {ms:+(t1-t0).toFixed(2), ok, statusText, sections, coverage:document.querySelector('.moxu-scan-coverage')?.textContent?.replace(/\\s+/g,' ').trim().slice(0,300), switches:{s1,s2}};
  })`;
  const goChecks = async () => {
    await c.eval(`(async()=>{
      document.querySelector('.moxu-tab[data-tab="threads"]')?.click();
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      document.querySelector('.moxu-toolbar [data-subview="checks"]')?.click();
      await new Promise(r=>setTimeout(r,250));
      return !!document.querySelector('.moxu-checks-host');
    })()`);
  };
  await goChecks();
  // 预热一次（文本+提及全开）
  const checksWarm = await c.eval(`${checksFn}({text:true, mention:true})`);
  log(`checks warmup ok=${checksWarm.ok} ms=${checksWarm.ms} ${checksWarm.statusText || checksWarm.error}`);
  const proofSamples = [];
  for (let i = 0; i < 5; i++) {
    await goChecks();
    const r = await c.eval(`${checksFn}({text:true, mention:false})`);
    proofSamples.push(r);
    log(`proofread #${i + 1} ok=${r.ok} ms=${r.ms} status=${r.statusText}`);
  }
  const mentionSamples = [];
  for (let i = 0; i < 5; i++) {
    await goChecks();
    const r = await c.eval(`${checksFn}({text:false, mention:true})`);
    mentionSamples.push(r);
    log(`mentions #${i + 1} ok=${r.ok} ms=${r.ms} status=${r.statusText}`);
  }
  PERF_LOG.checks = {
    warmup: checksWarm,
    proofreadFull: { timing: stats(proofSamples.filter((x) => x.ok).map((x) => x.ms)), samples: proofSamples },
    mentionsFull: { timing: stats(mentionSamples.filter((x) => x.ok).map((x) => x.ms)), samples: mentionSamples },
  };

  // F. 显式引用（设定人物详情内的只读引用面板）：冷索引（新快照对象）与热索引（同快照复用）
  await c.eval(`(async()=>{ document.querySelector('.moxu-tab[data-tab="bible"]')?.click(); await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))); await new Promise(r=>setTimeout(r,200)); return !!document.querySelector('.moxu-bible-row'); })()`);
  const refCold = [];
  for (let i = 0; i < 5; i++) {
    const r = await c.eval(`(async()=>{
      const p=app.plugins.plugins['moxu-writing'];
      const v=${VIEW_EXPR};
      await p.reloadSnapshot(false);
      v.render();
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const rows=[...document.querySelectorAll('.moxu-bible-row')];
      const row=rows[${i} % Math.max(1,rows.length)];
      row?.click();
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const summary=document.querySelector('.moxu-reference-section > summary');
      if(!summary) return {error:'no reference summary'};
      const entity=document.querySelector('.moxu-detail-head h3')?.textContent;
      const mount=document.querySelector('.moxu-reference-mount');
      const t0=performance.now();
      let domMs=null;
      const mo=new MutationObserver(()=>{ if(domMs===null && document.querySelector('.moxu-reference-body')) domMs=performance.now()-t0; });
      mo.observe(mount,{childList:true,subtree:true});
      summary.click();
      let ok=false;
      for(let k=0;k<60;k++){
        await new Promise(r=>requestAnimationFrame(r));
        if(document.querySelector('.moxu-reference-body')){ ok=true; break; }
      }
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const t1=performance.now();
      mo.disconnect();
      return {ms:+(t1-t0).toFixed(2), domMs:domMs===null?null:+domMs.toFixed(2), ok, entity, count:document.querySelector('.moxu-reference-title + .moxu-count')?.textContent, bodyLen:document.querySelector('.moxu-reference-body')?.textContent?.length};
    })()`);
    refCold.push(r);
    log(`ref cold #${i + 1} ok=${r.ok} ms=${r.ms} entity=${r.entity} ${r.error || ""}`);
  }
  const refWarm = [];
  for (let i = 0; i < 5; i++) {
    const r = await c.eval(`(async()=>{
      const rows=[...document.querySelectorAll('.moxu-bible-row')];
      const row=rows[${i} % Math.max(1,rows.length)];
      row?.click();
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      // 若上次展开后处于打开状态，先折叠再重开，测量同快照命中索引的展开渲染。
      const sec=document.querySelector('.moxu-reference-section');
      if(sec?.open){ sec.querySelector('summary')?.click(); await new Promise(r=>requestAnimationFrame(r)); }
      const summary=document.querySelector('.moxu-reference-section > summary');
      if(!summary) return {error:'no reference summary'};
      const entity=document.querySelector('.moxu-detail-head h3')?.textContent;
      const mount=document.querySelector('.moxu-reference-mount');
      const t0=performance.now();
      let domMs=null;
      const mo=new MutationObserver(()=>{ if(domMs===null && document.querySelector('.moxu-reference-body')) domMs=performance.now()-t0; });
      mo.observe(mount,{childList:true,subtree:true});
      summary.click();
      let ok=false;
      for(let k=0;k<60;k++){
        await new Promise(r=>requestAnimationFrame(r));
        if(document.querySelector('.moxu-reference-body')){ ok=true; break; }
      }
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const t1=performance.now();
      mo.disconnect();
      return {ms:+(t1-t0).toFixed(2), domMs:domMs===null?null:+domMs.toFixed(2), ok, entity, count:document.querySelector('.moxu-reference-title + .moxu-count')?.textContent};
    })()`);
    refWarm.push(r);
    log(`ref warm #${i + 1} ok=${r.ok} ms=${r.ms} entity=${r.entity} ${r.error || ""}`);
  }
  PERF_LOG.references = {
    coldIndex: { timing: stats(refCold.filter((x) => x.ok).map((x) => x.ms)), samples: refCold },
    warmCachedIndex: { timing: stats(refWarm.filter((x) => x.ok).map((x) => x.ms)), samples: refWarm },
  };

  // G. 变化检索（250ms 防抖 + 列表重绘）：测量总响应与同步 render 耗时
  await c.eval(`(async()=>{
    document.querySelector('.moxu-tab[data-tab="threads"]')?.click();
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    document.querySelector('.moxu-toolbar [data-subview="changes"]')?.click();
    await new Promise(r=>setTimeout(r,300));
    return !!document.querySelector('.moxu-change-query input');
  })()`);
  const queries = ["变化", "人物01", "潮汐", "计划", "压力", "变化 计划"];
  const searchSamples = [];
  for (let cycle = 0; cycle < 2; cycle++) {
    for (const q of queries) {
      const r = await c.eval(`(async()=>{
        const v=${VIEW_EXPR};
        const origRender=v.render.bind(v);
        const renderMs=[];
        v.render=function(...a){ const t=performance.now(); const res=origRender(...a); renderMs.push(performance.now()-t); return res; };
        const input=document.querySelector('.moxu-change-query input');
        if(!input){ v.render=origRender; return {error:'no change search input'}; }
        // 清空并等待防抖完成
        input.value=''; input.dispatchEvent(new InputEvent('input',{bubbles:true,data:'',inputType:'deleteContentBackward'}));
        await new Promise(r=>setTimeout(r,360));
        const input2=document.querySelector('.moxu-change-query input');
        renderMs.length=0;
        const q=${JSON.stringify(q)};
        input2.focus();
        input2.value=q;
        const t0=performance.now();
        input2.dispatchEvent(new InputEvent('input',{bubbles:true,data:q,inputType:'insertText'}));
        const handlerMs=performance.now()-t0;
        let ok=false;
        const deadline=performance.now()+5000;
        while(performance.now()<deadline){
          await new Promise(r=>requestAnimationFrame(r));
          const main=document.querySelector('.moxu-main');
          if(main && main.textContent.includes('找到') && main.querySelector('.moxu-change-query input')?.value===q){ ok=true; break; }
        }
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        const t1=performance.now();
        v.render=origRender;
        const main=document.querySelector('.moxu-main');
        const countLine=[...document.querySelectorAll('.moxu-change-filters ~ *')].map(e=>e.textContent).find(t=>t.includes('找到'))?.slice(0,120);
        return {totalMs:+(t1-t0).toFixed(2), handlerMs:+handlerMs.toFixed(2), renderCount:renderMs.length, renderMs:renderMs.map(x=>+x.toFixed(2)), renderSumMs:+renderMs.reduce((a,b)=>a+b,0).toFixed(2), ok, query:q, text:main?.textContent?.slice(0,160)};
      })()`);
      searchSamples.push(r);
      log(`change-search "${q}" ok=${r.ok} total=${r.totalMs} render=${r.renderSumMs} ${r.error || ""}`);
    }
  }
  PERF_LOG.changeSearch = {
    debounceMs: 250,
    samples: searchSamples,
    totalTiming: stats(searchSamples.filter((x) => x.ok).map((x) => x.totalMs)),
    renderTiming: stats(searchSamples.filter((x) => x.ok).flatMap((x) => x.renderMs)),
  };

  // 结束时记录堆与 DOM
  PERF_LOG.endHeapDom = await heapAndDom(c);
  const path = `${OUT}/scenario1.json`;
  saveJson(path, PERF_LOG);
  log(`saved ${path}`);
} finally {
  c.close();
}
