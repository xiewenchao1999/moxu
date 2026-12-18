// 场景 2：输入与保存（按键到画面更新、自动保存防抖、落盘耗时、外部修改后重载）
// 用法：node scenario2.mjs <vaultName> <expectedChapters>
import { readFileSync, writeFileSync, statSync, existsSync } from "node:fs";
import { connect, sleep, stats, saveJson, ensureWorkbench, heapAndDom, VIEW_EXPR, envInfo } from "./perf-lib.mjs";

const vaultName = process.argv[2] || "vault-200";
const expectedChapters = Number(process.argv[3] || 200);
const VAULT_DIR = `/tmp/moxu-perf/fixtures/${vaultName}`;
const OUT = `/tmp/moxu-perf/results/${vaultName}`;
const log = (msg) => console.log(`[scenario2 ${new Date().toISOString().slice(11, 19)}] ${msg}`);
const RESULT = { at: new Date().toISOString(), vaultName, expectedChapters, env: envInfo(), notes: [] };

async function waitForFile(predicate, timeoutMs = 8000, interval = 2) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { if (await predicate()) return Date.now(); } catch {}
    await sleep(interval);
  }
  return null;
}

const c = await connect();
try {
  await ensureWorkbench(c);
  const WRAP_REFRESH = `(()=>{
    if(!window.__perfRefreshLog) window.__perfRefreshLog=[];
    const wrap=()=>{
      for(const l of app.workspace.getLeavesOfType('moxu-writing-view')){
        const v=l.view;
        if(!v || v.__perfRefreshWrapped) continue;
        v.__perfRefreshWrapped=true;
        const orig=v.refresh.bind(v);
        v.refresh=async function(render=true){ const t0=performance.now(); const r=await orig(render); window.__perfRefreshLog.push({at:Date.now(), ms:+(performance.now()-t0).toFixed(2), render}); return r; };
      }
      return true;
    };
    window.__wrapMoxuRefresh=wrap; wrap();
    return app.workspace.getLeavesOfType('moxu-writing-view').length;
  })()`;
  log(`refresh wrapper views=${await c.eval(WRAP_REFRESH)}`);
  const meta = await c.eval(`(async()=>{
    const p=app.plugins.plugins['moxu-writing'];
    const chapters=[...p.snapshot.chapters].sort((a,b)=>(a.order??0)-(b.order??0));
    return {first:chapters[0].path, last:chapters[chapters.length-1].path, mid:chapters[49].path, count:chapters.length};
  })()`);
  RESULT.targets = meta;
  const originalFirstRaw = readFileSync(`${VAULT_DIR}/${meta.first}`, "utf8");
  log(`targets ${JSON.stringify(meta)}`);

  // 打开第一章编辑
  await c.eval(`(async()=>{
    const p=app.plugins.plugins['moxu-writing'];
    await p.openChapter(${JSON.stringify(meta.first)});
    await new Promise(r=>setTimeout(r,900));
    const leaf=app.workspace.getLeavesOfType('markdown').find(l=>l.view.file?.path===${JSON.stringify(meta.first)} && l.view.contentEl?.clientWidth>0) || app.workspace.getLeavesOfType('markdown').find(l=>l.view.file?.path===${JSON.stringify(meta.first)});
    const ed=leaf?.view?.editor;
    if(!ed) return {error:'no editor for chapter'};
    ed.focus();
    ed.setCursor({line:ed.lastLine(), ch:ed.getLine(ed.lastLine()).length});
    return {opened:true, leaf:!!leaf, line:ed.lastLine(), focused:document.activeElement?.className, width:leaf.view.contentEl.clientWidth};
  })()`).then((r) => log(`editor ${JSON.stringify(r)}`));

  // 安装按键→画面追踪器（只在页面内监听，不改插件代码）
  const INSTALL_TRACKER = `(()=>{
    if (window.__typeTrackInstalled) return {already:true};
    window.__typeTrackInstalled = true;
    window.__typeSamples = [];
    const findContent=()=>document.querySelector('.cm-content');
    let active=null;
    const finish=(sample)=>{ sample.totalMs=+(sample.paintAt-sample.startAt).toFixed(2); window.__typeSamples.push(sample); active=null; };
    const schedule=()=>{
      if(!active || active.frameScheduled) return;
      active.frameScheduled=true;
      requestAnimationFrame(()=>{ if(!active) return; active.paintAt=performance.now(); finish({...active}); });
    };
    document.addEventListener('keydown',(e)=>{
      if(!e.target?.closest?.('.cm-content')) return;
      if(active) { active.overlapped=true; active.paintAt=performance.now(); finish({...active}); }
      active={key:e.key, code:e.code, startAt:performance.now(), keydownAt:performance.now(), source:'keydown'};
    },true);
    document.addEventListener('beforeinput',(e)=>{
      if(!e.target?.closest?.('.cm-content')) return;
      if(!active) active={key:e.data??'', startAt:performance.now(), source:'beforeinput'};
      active.beforeinputAt=performance.now();
    },true);
    document.addEventListener('input',(e)=>{
      if(!e.target?.closest?.('.cm-content')) return;
      if(!active) active={key:e.data??'', startAt:performance.now(), source:'input'};
      active.inputAt=performance.now();
      schedule();
    },true);
    const mo=new MutationObserver(()=>{ if(active){ active.mutationAt=performance.now(); schedule(); } });
    const attach=()=>{ const el=findContent(); if(el && !el.__typingObserved){ el.__typingObserved=true; mo.observe(el,{childList:true,subtree:true,characterData:true}); } };
    attach();
    window.__typeAttach=attach;
    return {installed:true};
  })()`;
  log(`tracker ${JSON.stringify(await c.eval(INSTALL_TRACKER))}`);

  // 1) 按键到画面更新 p50/p95：6 轮（1 预热 + 5 有效），每轮 24 字，字符间隔 80ms
  const typingText = "雨落在旧码头的石阶上她听见远处的船笛声又低头看了看手里的信";
  const chars = [...typingText];
  const typingReps = [];
  for (let rep = 0; rep < 6; rep++) {
    await c.eval(`(async()=>{
      const leaf=app.workspace.getLeavesOfType('markdown').find(l=>l.view.file?.path===${JSON.stringify(meta.first)});
      const ed=leaf?.view?.editor;
      ed?.focus();
      ed?.setCursor({line:ed.lastLine(), ch:ed.getLine(ed.lastLine()).length});
      window.__typeSamples=[];
      window.__typeAttach?.();
      await new Promise(r=>requestAnimationFrame(r));
      return true;
    })()`);
    for (const ch of chars) {
      await c.send("Input.dispatchKeyEvent", { type: "keyDown", key: ch, code: "KeyA", text: ch, unmodifiedText: ch, windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
      await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: ch, code: "KeyA", windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
      await sleep(75);
    }
    await sleep(250);
    const samples = await c.eval(`window.__typeSamples.map(s=>({key:s.key,source:s.source,totalMs:s.totalMs,overlapped:!!s.overlapped,inputDelay:s.inputAt&&s.startAt?+(s.inputAt-s.startAt).toFixed(2):null,inputToFrame:s.paintAt&&s.inputAt?+(s.paintAt-s.inputAt).toFixed(2):null}))`);
    typingReps.push({ rep, warmup: rep === 0, n: samples.length, samples });
    log(`typing rep ${rep} n=${samples.length} p50=${stats(samples.map((s) => s.totalMs)).p50} p95=${stats(samples.map((s) => s.totalMs)).p95}`);
  }
  const allTyping = typingReps.filter((r) => !r.warmup).flatMap((r) => r.samples);
  RESULT.typing = {
    definition: "CDP dispatchKeyEvent 文本键：页面 keydown→输入后下一 rAF 时间戳；每键间隔 75ms，排除预热轮",
    charCountPerRep: chars.length,
    reps: typingReps.map((r) => ({ rep: r.rep, warmup: r.warmup, n: r.n, timing: stats(r.samples.map((s) => s.totalMs)) })),
    overall: stats(allTyping.map((s) => s.totalMs)),
    inputDelay: stats(allTyping.map((s) => s.inputDelay).filter((x) => typeof x === "number")),
    inputToFrame: stats(allTyping.map((s) => s.inputToFrame).filter((x) => typeof x === "number")),
    rawCount: allTyping.length,
  };
  log(`typing overall p50=${RESULT.typing.overall.p50} p95=${RESULT.typing.overall.p95} n=${RESULT.typing.overall.n}`);

  // 2) 自动保存防抖 / 落盘耗时 / 插件刷新与历史落盘
  const targetFile = `${VAULT_DIR}/${meta.first}`;
  const dataJsonPath = `${VAULT_DIR}/.obsidian/plugins/moxu-writing/data.json`;
  await c.eval(`(async()=>{
    if(!window.__vaultModifyHook){
      window.__vaultModifyHook=true;
      window.__modifyLog=[];
      app.vault.on('modify',(f)=>{ window.__modifyLog.push({path:f.path, at:Date.now(), perf:performance.now()}); });
    }
    window.__inputLog=[];
    document.addEventListener('input',(e)=>{ if(e.target?.closest?.('.cm-content')) window.__inputLog.push(Date.now()); },true);
    window.__wrapMoxuRefresh?.();
    return true;
  })()`);

  const autosaveSamples = [];
  for (let rep = 0; rep < 5; rep++) {
    await sleep(2600); // 等上一轮自动保存稳定
    const sentinel = `【保存延迟样本${rep + 1}】`;
    await c.eval(`(async()=>{
      const leaf=app.workspace.getLeavesOfType('markdown').find(l=>l.view.file?.path===${JSON.stringify(meta.first)});
      const ed=leaf?.view?.editor; ed?.focus(); ed?.setCursor({line:ed.lastLine(), ch:ed.getLine(ed.lastLine()).length});
      window.__inputLog=[]; window.__modifyLog=[]; window.__perfRefreshLog=[];
      await new Promise(r=>requestAnimationFrame(r));
      return true;
    })()`);
    const dataBefore = existsSync(dataJsonPath) ? readFileSync(dataJsonPath, "utf8") : "";
    const beforeRaw = readFileSync(targetFile, "utf8");
    await c.send("Input.insertText", { text: sentinel });
    const tInsert = Date.now();
    // 等待文件出现哨兵
    const fsFound = await waitForFile(() => readFileSync(targetFile, "utf8").includes(sentinel), 9000, 2);
    // 等待插件历史 data.json 变化（最多 4s）
    let dataChangedAt = null;
    const dataDeadline = Date.now() + 4200;
    while (Date.now() < dataDeadline) {
      const now = existsSync(dataJsonPath) ? readFileSync(dataJsonPath, "utf8") : "";
      if (now !== dataBefore) { dataChangedAt = Date.now(); break; }
      await sleep(10);
    }
    await sleep(250);
    const page = await c.eval(`(()=>{
      const inputTimes=window.__inputLog;
      const lastInput=inputTimes.length?inputTimes.at(-1):null;
      const mods=window.__modifyLog.filter(m=>m.path===${JSON.stringify(meta.first)});
      const firstMod=mods[0]??null;
      const refreshes=window.__perfRefreshLog??[];
      const snap=app.plugins.plugins['moxu-writing'].snapshot?.chapters?.find(c=>c.path===${JSON.stringify(meta.first)});
      return {lastInput, firstMod, refreshes, fileStatMtime:app.vault.getFileByPath(${JSON.stringify(meta.first)})?.stat?.mtime, snapshotHasSentinel:!!snap?.body?.includes(${JSON.stringify(sentinel)}), snapshotWordCount:snap?.wordCount};
    })()`);
    const afterRaw = readFileSync(targetFile, "utf8");
    const sample = {
      rep: rep + 1,
      sentinel,
      insertedChars: sentinel.length,
      fileGrew: afterRaw.length - beforeRaw.length,
      tInsert,
      fsFoundAt: fsFound,
      totalToDiskMs: fsFound ? fsFound - tInsert : null,
      lastInputAt: page.lastInput,
      modifyEventAt: page.firstMod?.at ?? null,
      debounceToModifyMs: page.firstMod && page.lastInput ? page.firstMod.at - page.lastInput : null,
      modifyToFsMs: fsFound && page.firstMod ? fsFound - page.firstMod.at : null,
      refreshCount: page.refreshes.length,
      refreshAfterModifyMs: page.firstMod && page.refreshes[0] ? page.refreshes[0].at - page.firstMod.at : null,
      refreshDurationMs: page.refreshes[0]?.ms ?? null,
      snapshotUpdated: page.snapshotHasSentinel,
      dataJsonChangedAt: dataChangedAt,
      dataJsonLagFromLastInputMs: dataChangedAt && page.lastInput ? dataChangedAt - page.lastInput : null,
      dataJsonLagFromModifyMs: dataChangedAt && page.firstMod ? dataChangedAt - page.firstMod.at : null,
    };
    autosaveSamples.push(sample);
    log(`autosave #${rep + 1}: debounce=${sample.debounceToModifyMs} modify→fs=${sample.modifyToFsMs} total=${sample.totalToDiskMs} refresh=${sample.refreshAfterModifyMs}/${sample.refreshDurationMs} dataLag=${sample.dataJsonLagFromLastInputMs}`);
  }
  RESULT.autosave = {
    definition: "最后输入事件(页面 Date.now)→vault modify 事件；modify→磁盘内容可见(2ms 轮询)；插件 view.refresh 完成；data.json 写入(lag)",
    samples: autosaveSamples,
    debounceToModify: stats(autosaveSamples.map((s) => s.debounceToModifyMs).filter((x) => typeof x === "number")),
    modifyToDisk: stats(autosaveSamples.map((s) => s.modifyToFsMs).filter((x) => typeof x === "number")),
    totalToDisk: stats(autosaveSamples.map((s) => s.totalToDiskMs).filter((x) => typeof x === "number")),
    refreshAfterModify: stats(autosaveSamples.map((s) => s.refreshAfterModifyMs).filter((x) => typeof x === "number")),
    refreshDuration: stats(autosaveSamples.map((s) => s.refreshDurationMs).filter((x) => typeof x === "number")),
    dataJsonLagFromLastInput: stats(autosaveSamples.map((s) => s.dataJsonLagFromLastInputMs).filter((x) => typeof x === "number")),
  };

  // 3) 外部修改后重载：直接改写第 50 章文件，测量 modify 事件、快照更新、view.refresh
  await sleep(1200);
  const extFile = `${VAULT_DIR}/${meta.mid}`;
  const extOriginal = readFileSync(extFile, "utf8");
  await c.eval(`(async()=>{
    const p=app.plugins.plugins['moxu-writing'];
    await p.openChapter(${JSON.stringify(meta.mid)});
    await new Promise(r=>setTimeout(r,800));
    if(!window.__extPoller){
      window.__extPoller=true;
      window.__snapshotWatch=null;
      setInterval(()=>{
        const w=window.__snapshotWatch; if(!w || w.done) return;
        const p=app.plugins.plugins['moxu-writing'];
        const c=p?.snapshot?.chapters?.find(x=>x.path===w.path);
        if(c && typeof c.body==='string' && c.body.includes(w.marker)){ w.snapshotAt=Date.now(); w.done=true; w.wordCount=c.wordCount; }
      },5);
    }
    return true;
  })()`);
  const extSamples = [];
  for (let rep = 0; rep < 5; rep++) {
    const marker = `外部修改性能样本${String(rep + 1).padStart(2, "0")}`;
    // 先确保回到原始状态并等待快照清掉旧标记
    writeFileSync(extFile, extOriginal, "utf8");
    await sleep(900);
    await c.eval(`(()=>{ window.__modifyLog=[]; window.__perfRefreshLog=[]; return true; })()`);
    await c.eval(`(()=>{ window.__snapshotWatch={path:${JSON.stringify(meta.mid)}, marker:${JSON.stringify(marker)}, startedAt:Date.now(), done:false}; return true; })()`);
    const writeAt = Date.now();
    writeFileSync(extFile, extOriginal + `\n\n${marker}。\n`, "utf8");
    const doneAt = await waitForFile(async () => c.eval(`!!(window.__snapshotWatch && window.__snapshotWatch.done)`), 6000, 10);
    await sleep(120);
    const page = await c.eval(`(()=>{
      const mods=window.__modifyLog.filter(m=>m.path===${JSON.stringify(meta.mid)});
      const w=window.__snapshotWatch;
      const contentNow=[...document.querySelectorAll('.cm-content')].map(e=>e.textContent).join('')||'';
      return {firstMod:mods[0]??null, allModCount:mods.length, snapshotAt:w.snapshotAt, snapshotWordCount:w.wordCount, refreshes:window.__perfRefreshLog??[], editorHasMarker:contentNow.includes(${JSON.stringify(marker)})};
    })()`);
    const sample = {
      rep: rep + 1,
      marker,
      writeAt,
      modifyEventMs: page.firstMod ? page.firstMod.at - writeAt : null,
      snapshotUpdatedMs: page.snapshotAt ? page.snapshotAt - writeAt : null,
      refreshAtMs: page.refreshes[0] ? page.refreshes[0].at - writeAt : null,
      refreshDurationMs: page.refreshes[0]?.ms ?? null,
      refreshRender: page.refreshes[0]?.render ?? null,
      snapshotWordCount: page.snapshotWordCount,
      editorHasMarker: page.editorHasMarker,
      modifyEvents: page.allModCount,
    };
    extSamples.push(sample);
    log(`external #${rep + 1}: modify=${sample.modifyEventMs} snapshot=${sample.snapshotUpdatedMs} refresh=${sample.refreshAtMs}/${sample.refreshDurationMs} editor=${sample.editorHasMarker}`);
  }
  // 恢复第 50 章原文并确认
  writeFileSync(extFile, extOriginal, "utf8");
  await sleep(1200);
  RESULT.externalModify = {
    definition: "Node 直接写盘时间→Obsidian vault modify 事件 / plugin.snapshot 包含新标记(5ms 轮询) / view.refresh 完成",
    target: meta.mid,
    samples: extSamples,
    modifyEvent: stats(extSamples.map((s) => s.modifyEventMs).filter((x) => typeof x === "number")),
    snapshotUpdated: stats(extSamples.map((s) => s.snapshotUpdatedMs).filter((x) => typeof x === "number")),
    refreshAt: stats(extSamples.map((s) => s.refreshAtMs).filter((x) => typeof x === "number")),
    refreshDuration: stats(extSamples.map((s) => s.refreshDurationMs).filter((x) => typeof x === "number")),
  };

  // 恢复第 1 章原文，保持夹具除 mtime 外与生成时一致
  writeFileSync(targetFile, originalFirstRaw, "utf8");
  await sleep(1200);
  RESULT.restoredFiles = [meta.first, meta.mid];
  RESULT.endHeapDom = await heapAndDom(c);
  saveJson(`${OUT}/scenario2.json`, RESULT);
  log(`saved ${OUT}/scenario2.json`);
} finally {
  c.close();
}
