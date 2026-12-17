// I5 真实 Obsidian：9/20/50 行 × 960×540/380×800；真实 Tab/Shift+Tab 与一次性失败注入。
import { connect, saveJson, shot, sleep, V_EXPR, setTheme, setViewport, assert } from "./cdp.mjs";

const c = await connect();
const result = { schema: "moxu-v0417-i5-keyboard-real/v1", startedAt: new Date().toISOString(), cases: [], hiddenCase: null, retryCase: null, failures: [] };
const prefix = "I5键盘终验";
let original;
let currentSize = [960, 540];

async function fixtures() {
  return c.eval(`(async()=>{
    const p=app.plugins.plugins['moxu-writing'],folder='雾港/正文',paths=[];
    for(let i=1;i<=50;i++){
      const id=String(i).padStart(2,'0'),path=folder+'/${prefix}'+id+'.md';paths.push(path);
      const text='---\\ntype: chapter\\ntitle: ${prefix}'+id+'\\norder: 930'+id+'\\nstatus: draft\\ncharacters: []\\nsummary: I5 键盘夹具 '+id+'\\n---\\n# ${prefix}'+id+'\\n\\nORIGINAL-I5-'+id+'\\n';
      const f=app.vault.getAbstractFileByPath(path);if(f)await app.vault.modify(f,text);else await app.vault.create(path,text);
    }
    await p.reloadSnapshot(true);await new Promise(r=>setTimeout(r,600));return {paths,chapters:p.snapshot.chapters.length};
  })()`, "创建/重置 50 个 I5 临时章");
}

async function cleanupModals() {
  await c.eval(`(()=>{document.querySelectorAll('.moxu-batch-confirm-modal').forEach(m=>{const b=[...m.querySelectorAll('.modal-button-container button')].find(x=>x.textContent.trim()==='取消');b?.click()});return true})()`, "取消残留批量 Modal");
  await sleep(400);
  await c.eval(`(()=>{document.querySelectorAll('.modal-container .modal').forEach(m=>{const b=[...m.querySelectorAll('button')].find(x=>/放弃|不保存|关闭/.test(x.textContent));b?.click()});return true})()`, "处理可能的草稿确认");
  await sleep(350);
}

async function openModal(count, { fail = true } = {}) {
  await cleanupModals();
  const selected = await c.eval(`(async()=>{
    const p=app.plugins.plugins['moxu-writing'],v=${V_EXPR};
    v.tab='plan';v.multiSelect=true;v.outlineQuery='';v.outlineArcFilter='';v.planDetailOpen=false;
    v.selectedPaths=new Set(p.snapshot.chapters.filter(ch=>ch.title?.startsWith(${JSON.stringify(prefix)})).slice(0,${count}).map(ch=>ch.path));
    v.batchStatusValue='final';v.batchArcValue='';v.render();await new Promise(r=>setTimeout(r,250));return v.selectedPaths.size;
  })()`, `选择 ${count} 行`);
  if (selected !== count) throw new Error(`选择集 ${selected} != ${count}`);
  await c.click(`(()=>{const v=${V_EXPR};return [...v.contentEl.querySelectorAll('.moxu-batch-apply')].find(b=>b.getBoundingClientRect().width>0)})()`, "打开批量确认");
  await c.waitFor(`document.querySelector('.moxu-batch-confirm-modal')`, 10000);
  await sleep(350);
  if (fail) {
    await c.click(`[...document.querySelectorAll('.moxu-batch-confirm-modal .modal-button-container button')].find(b=>b.textContent.trim()==='确认写入')`, "确认并注入失败");
    await c.waitFor(`(()=>{const e=document.querySelector('.moxu-batch-error');return e&&getComputedStyle(e).display!=='none'&&e.innerText.includes('注入失败')})()`, 15000);
    await sleep(1000);
  }
}

async function snapshot(label) {
  return c.eval(`(()=>{
    const modal=[...document.querySelectorAll('.modal-container .modal')].find(m=>m.classList.contains('moxu-batch-confirm-modal'));
    const q=s=>modal?.querySelector(s);const e=q('.moxu-batch-error'),w=q('.moxu-batch-table-wrap'),buttons=[...(modal?.querySelectorAll('.modal-button-container button')??[])];
    const cancel=buttons.find(b=>b.textContent.trim()==='取消'),ok=buttons.find(b=>b.textContent.trim()==='确认写入'),a=document.activeElement;
    const rect=el=>{const r=el?.getBoundingClientRect();return r?{x:r.x,y:r.y,top:r.top,right:r.right,bottom:r.bottom,left:r.left,width:r.width,height:r.height}:null};
    const visible=el=>{if(!el)return false;const r=rect(el),cs=getComputedStyle(el);return !!r&&r.width>0&&r.height>0&&cs.display!=='none'&&cs.visibility!=='hidden'&&r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth};
    const intersection=(x,y)=>{if(!x||!y)return 0;return Math.max(0,Math.min(x.right,y.right)-Math.max(x.left,y.left))*Math.max(0,Math.min(x.bottom,y.bottom)-Math.max(x.top,y.top))};
    const er=rect(e),cr=rect(cancel),or=rect(ok),mr=rect(modal);
    return {label:${JSON.stringify(label)},viewport:{w:innerWidth,h:innerHeight},rows:modal?.querySelectorAll('tbody tr').length??0,
      error:{exists:!!e,tabIndex:e?.tabIndex,display:e?getComputedStyle(e).display:null,role:e?.getAttribute('role'),live:e?.getAttribute('aria-live'),rect:er,visible:visible(e),text:e?.innerText.slice(0,260),outline:e?getComputedStyle(e).outline:null},
      table:{tabIndex:w?.tabIndex,rect:rect(w),visible:visible(w),scrollTop:w?.scrollTop,scrollHeight:w?.scrollHeight,clientHeight:w?.clientHeight},
      cancel:{rect:cr,visible:visible(cancel),disabled:cancel?.disabled},ok:{rect:or,visible:visible(ok),disabled:ok?.disabled},
      modal:{rect:mr,inViewport:!!mr&&mr.top>=0&&mr.bottom<=innerHeight+1&&mr.left>=0&&mr.right<=innerWidth+1},
      buttonBar:rect(q('.modal-button-container')),
      active:{tag:a?.tagName,cls:typeof a?.className==='string'?a.className:'',text:(a?.getAttribute?.('aria-label')||a?.textContent||'').replace(/\\s+/g,' ').trim().slice(0,100),tabIndex:a?.tabIndex??null,isError:a===e,isTable:a===w,isCancel:a===cancel,isOk:a===ok,inModal:!!a?.closest?.('.moxu-batch-confirm-modal'),connected:!!a?.isConnected,rect:rect(a),visible:visible(a)},
      order:[...(modal?.querySelectorAll('button:not([disabled]),[tabindex]:not([tabindex="-1"])')??[])].filter(x=>x.style.display!=='none').map(x=>({tag:x.tagName,cls:String(x.className).slice(0,80),text:x.textContent.trim().slice(0,40),tabIndex:x.tabIndex})),
      docOverflow:document.documentElement.scrollWidth>innerWidth,focusRing:a?{outline:getComputedStyle(a).outline,boxShadow:getComputedStyle(a).boxShadow}:null,
      visibility:{errorCancel:intersection(er,cr),modalViewport:mr?intersection(mr,{left:0,top:0,right:innerWidth,bottom:innerHeight,width:innerWidth,height:innerHeight}):0}
    };
  })()`, `I5 snapshot ${label}`);
}

function validateGeometry(s, count, w, h) {
  if (!s.modal) { result.failures.push(`${w}x${h}/${count}/${s.label}: 无 Modal`); return; }
  if (s.rows !== count) result.failures.push(`${w}x${h}/${count}/${s.label}: rows=${s.rows}`);
  if (!s.modal.inViewport) result.failures.push(`${w}x${h}/${count}/${s.label}: Modal 超出视口 ${JSON.stringify(s.modal.rect)}`);
  if (!s.cancel.visible || !s.ok.visible) result.failures.push(`${w}x${h}/${count}/${s.label}: 底部按钮不可见`);
  if (s.error.exists && s.error.display !== "none" && !s.error.visible) result.failures.push(`${w}x${h}/${count}/${s.label}: 错误区不可见`);
  if (s.docOverflow) result.failures.push(`${w}x${h}/${count}/${s.label}: 文档横向溢出`);
}

async function keyAndRecord(key, modifiers, label, expectedViewport) {
  await c.send("Emulation.setDeviceMetricsOverride", { width: expectedViewport?.[0] ?? currentSize[0], height: expectedViewport?.[1] ?? currentSize[1], deviceScaleFactor: 1, mobile: false });
  await c.key(key, key, modifiers);
  await sleep(180);
  return snapshot(label);
}

try {
  result.installed = await c.eval(`app.plugins.plugins['moxu-writing'].manifest.version`, "版本");
  await setTheme(c, "obsidian");
  result.fixtures = await fixtures();
  original = await c.eval(`(()=>{const p=app.plugins.plugins['moxu-writing'];p.__v0417OriginalBatch=p.batchUpdateChapters;p.batchUpdateChapters=async function(paths){const target=paths[Math.min(2,paths.length-1)];return {updated:0,failed:[{path:target,title:'第3行',reason:'I5 注入失败：第 3 次写入失败；'+target}],rollbackFailures:[]}};return true})()`, "安装一次性可控失败注入");
  for (const [w, h] of [[960, 540], [380, 800]]) {
    await setViewport(c, w, h);
    currentSize = [w, h];
    for (const count of [9, 20, 50]) {
      await openModal(count);
      const item = { w, h, count, sequence: [], focusSamples: [] };
      // 记录失败后的自动焦点策略；随后显式聚焦取消，从同一 anchor 发送完整键序列。
      item.afterFailure = await snapshot("afterFailure"); validateGeometry(item.afterFailure, count, w, h);
      for (const delay of [0, 30, 120, 800]) { await sleep(delay); const f = await snapshot(`focus-${delay}`); item.focusSamples.push({ delay, active: f.active }); }
      await c.eval(`(()=>{const b=[...document.querySelectorAll('.moxu-batch-confirm-modal .modal-button-container button')].find(x=>x.textContent.trim()==='取消');b?.focus({preventScroll:true});return true})()`, "统一键盘起点：取消");
      item.keyboardStart = await snapshot("keyboard-start-cancel");
      if (!item.keyboardStart.active.isCancel) result.failures.push(`${w}/${count}: 无法聚焦取消`);
      if (item.afterFailure.error.tabIndex !== 0) result.failures.push(`${w}/${count}: error tabindex=${item.afterFailure.error.tabIndex}`);
      await shot(c, `i5-${w}x${h}-${count}-failure`);
      // 从取消开始：Shift+Tab -> 表格 -> 错误区 -> Shift+Tab 循环到确认。
      let s = await keyAndRecord("Tab", 8, "cancel-shift-tab"); item.sequence.push(s); validateGeometry(s, count, w, h); if (s.viewport.w !== w || s.viewport.h !== h) result.failures.push(`${w}/${count}/${s.label}: 视口漂移 ${s.viewport.w}x${s.viewport.h}`);
      if (!s.active.isTable) result.failures.push(`${w}/${count}: 取消 Shift+Tab 未到表格: ${s.active.tag}/${s.active.cls}`);
      s = await keyAndRecord("Tab", 8, "table-shift-tab"); item.sequence.push(s); validateGeometry(s, count, w, h); if (s.viewport.w !== w || s.viewport.h !== h) result.failures.push(`${w}/${count}/${s.label}: 视口漂移 ${s.viewport.w}x${s.viewport.h}`);
      if (!s.active.isError) result.failures.push(`${w}/${count}: 表格 Shift+Tab 未到错误区: ${s.active.tag}/${s.active.cls}`);
      await shot(c, `i5-${w}x${h}-${count}-error-focus`);
      s = await keyAndRecord("Tab", 8, "error-shift-tab-wrap"); item.sequence.push(s); validateGeometry(s, count, w, h); if (s.viewport.w !== w || s.viewport.h !== h) result.failures.push(`${w}/${count}/${s.label}: 视口漂移 ${s.viewport.w}x${s.viewport.h}`);
      if (!s.active.isOk) result.failures.push(`${w}/${count}: 错误区 Shift+Tab 未循环到确认: ${s.active.tag}/${s.active.text}`);
      // 正向：确认 -> 错误区 -> 表格 -> 取消。
      s = await keyAndRecord("Tab", 0, "ok-tab-error"); item.sequence.push(s); validateGeometry(s, count, w, h); if (s.viewport.w !== w || s.viewport.h !== h) result.failures.push(`${w}/${count}/${s.label}: 视口漂移 ${s.viewport.w}x${s.viewport.h}`);
      if (!s.active.isError) result.failures.push(`${w}/${count}: 确认 Tab 未到错误区: ${s.active.tag}/${s.active.cls}`);
      s = await keyAndRecord("Tab", 0, "error-tab-table"); item.sequence.push(s); validateGeometry(s, count, w, h); if (s.viewport.w !== w || s.viewport.h !== h) result.failures.push(`${w}/${count}/${s.label}: 视口漂移 ${s.viewport.w}x${s.viewport.h}`);
      if (!s.active.isTable) result.failures.push(`${w}/${count}: 错误区 Tab 未到表格`);
      s = await keyAndRecord("Tab", 0, "table-tab-cancel"); item.sequence.push(s); validateGeometry(s, count, w, h); if (s.viewport.w !== w || s.viewport.h !== h) result.failures.push(`${w}/${count}/${s.label}: 视口漂移 ${s.viewport.w}x${s.viewport.h}`);
      if (!s.active.isCancel) result.failures.push(`${w}/${count}: 表格 Tab 未到取消`);
      for (const x of item.sequence) if (["BODY", "HTML"].includes(x.active.tag) || !x.active.connected) result.failures.push(`${w}/${count}/${x.label}: 焦点落 BODY/ disconnected`);
      result.cases.push(item);
      console.log(`I5 ${w}x${h}/${count}`, item.sequence.map(x => `${x.label}:${x.active.isError ? "error" : x.active.isTable ? "table" : x.active.isCancel ? "cancel" : x.active.isOk ? "ok" : x.active.tag}`).join(" -> "));
      await c.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await c.key("Escape", "Escape"); await sleep(500);
      // 若有脏草稿确认则放弃；本例未编辑不应出现。
      await c.eval(`(()=>{const m=[...document.querySelectorAll('.modal-container .modal')].find(x=>x.innerText.includes('放弃尚未保存'));[...(m?.querySelectorAll('button')??[])].find(b=>/放弃|不保存/.test(b.textContent))?.click();return true})()`, "关闭可能的确认");
      await c.waitFor(`!document.querySelector('.moxu-batch-confirm-modal')`, 8000).catch(()=>false);
    }
  }
  // 隐藏错误区：未失败时从确认 Shift+Tab 应到取消，而不是隐藏 alert。
  await setViewport(c, 960, 540); await openModal(9, { fail: false });
  let hidden = { initial: await snapshot("hidden-initial") };
  await c.eval(`document.querySelector('.moxu-batch-confirm-modal .modal-button-container button:not(.mod-cta)')?.focus()`, "聚焦取消");
  hidden.shift1 = await keyAndRecord("Tab", 8, "hidden-ok-shift-cancel");
  hidden.shift2 = await keyAndRecord("Tab", 8, "hidden-cancel-shift-table");
  hidden.tabWrap = await keyAndRecord("Tab", 0, "hidden-table-tab-cancel");
  if (hidden.initial.error.display !== "none") result.failures.push("隐藏用例初始错误区可见");
  if (!hidden.shift1.active.isTable || !hidden.shift2.active.isOk || !hidden.tabWrap.active.isTable) result.failures.push(`隐藏错误区进入 Tab 循环: ${hidden.shift1.active.tag}/${hidden.shift2.active.tag}/${hidden.tabWrap.active.tag}`);
  result.hiddenCase = hidden;
  await c.key("Escape", "Escape"); await sleep(500);
  // 失败 -> 重试成功：注入改为成功；验证错误区随 Modal 关闭、焦点回触发按钮。
  await openModal(9, { fail: true });
  await c.eval(`(()=>{const p=app.plugins.plugins['moxu-writing'];p.batchUpdateChapters=async function(paths){return {updated:paths.length,failed:[],rollbackFailures:[]}};return true})()`, "重试改为成功");
  await c.click(`[...document.querySelectorAll('.moxu-batch-confirm-modal .modal-button-container button')].find(b=>b.textContent.trim()==='确认写入')`, "失败后重试确认");
  await c.waitFor(`!document.querySelector('.moxu-batch-confirm-modal')`, 15000); await sleep(1200);
  result.retryCase = await snapshot("retry-success-closed");
  result.retryCase.modalCount = await c.eval(`document.querySelectorAll('.moxu-batch-confirm-modal').length`, "Modal 残留");
  result.retryCase.triggerFocus = await c.eval(`(()=>{const a=document.activeElement;return {cls:String(a?.className),text:a?.textContent?.trim().slice(0,100),inView:!!a?.closest('.moxu-view'),body:a?.tagName==='BODY'}})()`, "重试成功焦点");
  if (result.retryCase.modalCount !== 0) result.failures.push("重试成功后 Modal 残留");
  if (result.retryCase.triggerFocus.body || !result.retryCase.triggerFocus.inView) result.failures.push(`重试成功焦点未回视图: ${JSON.stringify(result.retryCase.triggerFocus)}`);
  result.passed = result.failures.length === 0;
} catch (error) {
  result.error = String(error.stack || error); result.passed = false; result.failures.push(result.error);
  await shot(c, "i5-ERROR");
} finally {
  try {
    await c.eval(`(()=>{const p=app.plugins.plugins['moxu-writing'];if(p.__v0417OriginalBatch){p.batchUpdateChapters=p.__v0417OriginalBatch;delete p.__v0417OriginalBatch}return true})()`, "恢复批量写入");
    await cleanupModals();
  } catch (error) { result.restoreError = String(error); }
  result.finishedAt = new Date().toISOString(); saveJson("i5-keyboard-regression.json", result);
  console.log(JSON.stringify({ passed: result.passed, failures: result.failures.slice(0, 50), count: result.failures.length, cases: result.cases.length, hidden: result.hiddenCase && [result.hiddenCase.shift1?.active?.tag, result.hiddenCase.shift2?.active?.tag], retry: result.retryCase?.triggerFocus }, null, 2));
  c.close();
}
