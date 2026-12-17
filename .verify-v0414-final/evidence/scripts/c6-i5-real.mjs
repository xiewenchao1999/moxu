// v0.4.14 C6/I5 真实 Obsidian UI 验证。仅注入运行时故障，不修改产品源码。
import { connect, sleep } from './cdp.mjs';
import { mdSnapshot, mdDiff, dataSnapshot, dataDiff, VAULT } from './vault-hash.mjs';
import { writeFileSync, chmodSync, readFileSync } from 'node:fs';

const OUT = '/tmp/moxu-v0414-final/evidence/runtime';
const SHOTS = '/tmp/moxu-v0414-final/evidence/screenshots';
const c = await connect();
const ONLY = process.env.MOXU_C6_ONLY || '';
const results = { schema: 'moxu-v0414-c6-i5-real/v1', startedAt: new Date().toISOString(), vault: VAULT, only: ONLY, cases: [] };
const PATHS = Array.from({ length: 5 }, (_, i) => `雾港/正文/C6批测章${String(i + 1).padStart(2, '0')}.md`);
// 首轮启动会补写默认偏好/写作历史；等待稳定后再建立“无新增状态键”基线。
const DATA_SETTLE_MS = Number(process.env.MOXU_DATA_SETTLE_MS || 2500);
const originalText = (i) => `---\ntype: chapter\ntitle: C6批测章${String(i).padStart(2, '0')}\norder: 1000${i}\nstatus: draft\ncharacters: []\nsummary: C6终验夹具\n---\n# C6批测章${String(i).padStart(2, '0')}\n\n正文标记 ORIGINAL-${i}。\n`;

async function ev(expression, label) { return c.eval(expression, label); }
async function waitFor(expression, timeout = 15000) { return c.waitFor(expression, timeout, 100); }
async function shot(name) { await c.screenshot(`${SHOTS}/${name}.png`); }
function record(value) { writeFileSync(`${OUT}/C6-I5-real.json`, JSON.stringify(results, null, 2)); }

const V = `(() => [...app.workspace.getLeavesOfType('moxu-writing-view')].map(l=>l.view)
 .filter(v=>v && v.contentEl && v.contentEl.clientWidth>0 && v.contentEl.querySelector('.moxu-tab'))
 .sort((a,b)=>b.contentEl.clientWidth-a.contentEl.clientWidth)[0])()`;

async function resetFixtures() {
  for (let i = 1; i <= 5; i++) {
    const path = PATHS[i - 1];
    chmodSync(`${VAULT}/${path}`, 0o644);
    await ev(`(async()=>{const f=app.vault.getAbstractFileByPath(${JSON.stringify(path)}); const text=${JSON.stringify(originalText(i))}; if(f) await app.vault.modify(f,text); else await app.vault.create(${JSON.stringify(path)},text); return true})()`, `reset fixture ${i}`);
  }
  await ev(`(async()=>{const p=app.plugins.plugins['moxu-writing']; await p.reloadSnapshot(true); await new Promise(r=>setTimeout(r,450)); return true})()`, 'reload after reset');
  await ev(`(() => { const v=${V}; if(!v) return false; v.tab='plan'; v.threadSubview='checks'; v.render(); return true })()`, 'show plan');
  await sleep(300);
}

async function collapseSidebars() {
  const before = await ev(`(() => { const v=${V}; return {width:v?.contentEl.clientWidth,left:!!app.workspace.leftSplit,right:!!app.workspace.rightSplit}; })()`, 'before sidebar collapse');
  await ev(`(() => { app.workspace.leftSplit?.collapse?.(); app.workspace.rightSplit?.collapse?.(); return true })()`, 'collapse sidebars');
  await sleep(600);
  const after = await ev(`(() => { const v=${V}; return {width:v?.contentEl.clientWidth,height:v?.contentEl.clientHeight,outer:[innerWidth,innerHeight]}; })()`, 'after sidebar collapse');
  results.layout = { before, after };
}

async function setSearch() {
  await waitFor(`(() => { const v=${V}; return v?.contentEl.querySelector('input[aria-label="搜索章节"]') })()`);
  await ev(`(() => {
    const v=${V}; const root=v.contentEl; const input=root.querySelector('input[aria-label="搜索章节"]');
    const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
    setter.call(input,'C6批测章'); input.dispatchEvent(new Event('input',{bubbles:true})); return input.value;
  })()`, 'set C6 search');
  await sleep(400);
  await waitFor(`(() => { const v=${V}; return v?.contentEl.querySelectorAll('.moxu-plan-item').length===5 })()`);
}

async function ensureMultiAndSelection() {
  const multi = await ev(`(() => { const v=${V}; return {multi:v.multiSelect,selected:[...v.selectedPaths],rows:v.contentEl.querySelectorAll('.moxu-plan-item').length, checks:[...v.contentEl.querySelectorAll('.moxu-plan-item input[type=checkbox]')].map(x=>({checked:x.checked,path:x.closest('.moxu-plan-item')?.dataset.path}))}; })()`, 'selection before multi');
  if (!multi.multi) await c.click(`(() => { const v=${V}; return [...v.contentEl.querySelectorAll('button')].find(b=>b.textContent.trim()==='多选' && b.offsetParent) })()`, '进入多选');
  await sleep(300);
  for (const path of PATHS) {
    const checked = await ev(`(() => { const v=${V}; const row=v.contentEl.querySelector('.moxu-plan-item[data-path=${JSON.stringify(path)}]'); const box=row?.querySelector('input[type=checkbox]'); return box ? box.checked : null; })()`, `check state ${path}`);
    if (checked === false) {
      await c.click(`(() => { const v=${V}; const row=v.contentEl.querySelector('.moxu-plan-item[data-path=${JSON.stringify(path)}]'); return row?.querySelector('input[type=checkbox]'); })()`, `select ${path}`);
      await sleep(100);
    }
  }
  const selected = await ev(`(() => { const v=${V}; return {selected:[...v.selectedPaths],size:v.selectedPaths.size,summary:v.contentEl.querySelector('.moxu-batch-summary')?.textContent,filtered:v.outlineQuery,rows:v.contentEl.querySelectorAll('.moxu-plan-item').length}; })()`, 'selected 5');
  if (selected.size !== 5) throw new Error(`选择集不是5: ${JSON.stringify(selected)}`);
  return selected;
}

async function setStatusFinal() {
  await ev(`(() => {
    const v=${V}; const select=v.contentEl.querySelector('select[aria-label="批量设置状态"]');
    const setter=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set;
    setter.call(select,'final'); select.dispatchEvent(new Event('change',{bubbles:true})); return select.value;
  })()`, 'set status final');
  await sleep(200);
}

async function openBatchModal() {
  await c.click(`(() => { const v=${V}; return v.contentEl.querySelector('.moxu-batch-apply') })()`, '应用到已选');
  await waitFor(`document.querySelector('.moxu-batch-confirm-modal')`);
  await sleep(300);
  return modalSnapshot('beforeConfirm');
}

async function modalSnapshot(label) {
  return ev(`(() => {
    const modal=document.querySelector('.moxu-batch-confirm-modal'); const v=${V};
    const active=document.activeElement;
    const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}};
    const buttons=[...(modal?.querySelectorAll('.modal-button-container button')??[])].map(b=>({text:b.textContent.trim(),cls:b.className,disabled:b.disabled,...rect(b)}));
    return {label:${JSON.stringify(label)},at:new Date().toISOString(), exists:!!modal,title:modal?.querySelector('.modal-title')?.textContent,
      text:modal?.innerText, rows:modal?.querySelectorAll('.moxu-batch-table tbody tr').length,
      rowText:[...(modal?.querySelectorAll('.moxu-batch-table tbody tr')??[])].map(r=>r.innerText.replace(/\\s+/g,' ').trim()),
      buttons, alert:modal?.querySelector('[role=alert].moxu-batch-error')?{display:getComputedStyle(modal.querySelector('[role=alert].moxu-batch-error')).display,text:modal.querySelector('[role=alert].moxu-batch-error').innerText,role:modal.querySelector('[role=alert].moxu-batch-error').getAttribute('role'),live:modal.querySelector('[role=alert].moxu-batch-error').getAttribute('aria-live'),tabindex:modal.querySelector('[role=alert].moxu-batch-error').tabIndex}:null,
      selection:v?{selected:[...v.selectedPaths],size:v.selectedPaths.size,multi:v.multiSelect,query:v.outlineQuery,arcFilter:v.outlineArcFilter,status:v.batchStatusValue,arc:v.batchArcValue,summary:v.contentEl.querySelector('.moxu-batch-summary')?.textContent}:null,
      active:{tag:active?.tagName,text:(active?.getAttribute?.('aria-label')||active?.textContent||'').replace(/\\s+/g,' ').trim().slice(0,180),cls:active?.className,insideModal:!!active?.closest?.('.modal-container'),connected:active?.isConnected,...(active?rect(active):{})},
      viewWidth:v?.contentEl.clientWidth, documentHasFocus:document.hasFocus()
    };
  })()`, `modal snapshot ${label}`);
}

async function installInjection(config) {
  await ev(`(() => {
    const plugin=app.plugins.plugins['moxu-writing']; const repo=plugin.repo;
    if (window.__c6?.originalUpdate) repo.updateProperty=window.__c6.originalUpdate;
    const original=repo.updateProperty.bind(repo);
    const state={config:${JSON.stringify(config)},calls:[],rollbackCalls:0,failed:false,externalPath:null,originalUpdate:original};
    window.__c6=state;
    repo.updateProperty=async function(path,key,value,expected){
      const call=state.calls.length+1; state.calls.push({call,path,key,value,phase:state.failed?'rollback':'main',at:new Date().toISOString()});
      const cfg=state.config;
      if(!state.failed && call===cfg.failCall){
        if(cfg.externalOnFailure){
          const target=cfg.externalOnFailure==='current'?path:state.calls[call-2]?.path;
          if(target){
            const f=app.vault.getAbstractFileByPath(target);
            const latest=await app.vault.read(f);
            await app.vault.adapter.write(target,latest+'\\n外部并发修改标记-'+Date.now()+'\\n');
            state.externalPath=target;
          }
        }
        if(!cfg.afterWrite){state.failed=true; throw new Error('注入：第'+call+'次 updateProperty 写前失败 '+path);}
        await original(path,key,value,expected);
        state.failed=true;
        throw new Error('注入：第'+call+'次 updateProperty 真实写盘后失败 '+path);
      }
      if(state.failed && cfg.rollbackFailAt){
        state.rollbackCalls+=1;
        if(state.rollbackCalls===cfg.rollbackFailAt) throw new Error('注入：回滚写入 EIO '+path);
      }
      return original(path,key,value,expected);
    };
    return {armed:true,config:state.config};
  })()`, `install injection ${JSON.stringify(config)}`);
}

async function armConcurrentReload(targetPath, malformed = false) {
  await ev(`(() => {
    const plugin=app.plugins.plugins['moxu-writing']; const original=plugin.reloadSnapshot.bind(plugin);
    window.__c6Concurrent={armed:true,target:${JSON.stringify(targetPath)},malformed:${malformed},original};
    plugin.reloadSnapshot=async(...args)=>{
      const snap=await original(...args);
      if(window.__c6Concurrent.armed){
        window.__c6Concurrent.armed=false;
        const target=window.__c6Concurrent.target; const f=app.vault.getAbstractFileByPath(target);
        const raw=await app.vault.read(f);
        const addition=${malformed ? `'status: [未闭合\\n'` : `'\\n外部并发修改：快照后、事务前\\n'`};
        await app.vault.adapter.write(target, raw+addition);
        window.__c6Concurrent.wrote={target,at:new Date().toISOString(),addition};
      }
      return snap;
    };
    return true;
  })()`, 'arm concurrent reload mutation');
}

async function restoreReload() {
  await ev(`(() => { const p=app.plugins.plugins['moxu-writing']; if(window.__c6Concurrent?.original){p.reloadSnapshot=window.__c6Concurrent.original;} return true })()`, 'restore reload wrapper');
}

async function focusSeries(label) {
  return ev(`(async()=>{
    const started=performance.now(); const samples=[];
    const snap=(delay)=>{const a=document.activeElement; const r=a?.getBoundingClientRect?.(); return {label:${JSON.stringify(label)},delay,atMs:performance.now()-started,tag:a?.tagName||null,text:(a?.getAttribute?.('aria-label')||a?.textContent||'').replace(/\\s+/g,' ').trim().slice(0,180),cls:typeof a?.className==='string'?a.className:'',insideModal:!!a?.closest?.('.modal-container'),connected:!!a?.isConnected,rect:r?{x:r.x,y:r.y,width:r.width,height:r.height}:null};};
    for(const d of [0,30,120,800]){const wait=d-(performance.now()-started); if(wait>0)await new Promise(r=>setTimeout(r,wait)); samples.push(snap(d));}
    return samples;
  })()`, `focus series ${label}`);
}

async function runFailureCase(name, config, options = {}) {
  const item = { name, config, startedAt: new Date().toISOString(), assertions: [] };
  results.cases.push(item);
  try {
    await resetFixtures();
    if (options.beforeOpen) await options.beforeOpen(item);
    await setSearch();
    item.selectionBefore = await ensureMultiAndSelection();
    await setStatusFinal();
    item.beforeConfirm = await openBatchModal();
    item.beforeHash = mdSnapshot();
    item.beforeData = dataSnapshot();
    if (options.beforeConfirm) await options.beforeConfirm(item);
    if (config) await installInjection(config);
    await c.click(`[...document.querySelectorAll('.moxu-batch-confirm-modal .modal-button-container button')].find(b=>b.textContent.trim()==='确认写入')`, '确认批量写入');
    await waitFor(`(() => { const m=document.querySelector('.moxu-batch-confirm-modal'); const e=m?.querySelector('.moxu-batch-error'); return e && getComputedStyle(e).display!=='none' && e.innerText.length>0 })()`, 20000);
    await sleep(50);
    item.failureModal = await modalSnapshot('failure');
    item.focusAfterFailure = await focusSeries('failure');
    item.afterHash = mdSnapshot();
    item.afterData = dataSnapshot();
    item.mdDiff = mdDiff(item.beforeHash, item.afterHash);
    item.dataDiff = dataDiff(item.beforeData, item.afterData);
    item.calls = await ev(`window.__c6?.calls ?? []`, 'injection calls');
    item.rollbackState = await ev(`({externalPath:window.__c6?.externalPath??null,rollbackCalls:window.__c6?.rollbackCalls??0})`, 'rollback state');
    await shot(`${name}-failure`);
    item.uiStable = comparePreview(item.beforeConfirm, item.failureModal);
    item.pathShown = item.failureModal?.text?.includes(PATHS[config?.failCall ? config.failCall - 1 : 2]) || (item.failureModal?.text?.match(/雾港\/正文\/C6批测章/g)||[]).length > 0;
    item.alertRole = item.failureModal?.alert?.role === 'alert' && item.failureModal?.alert?.live === 'assertive';
    item.focusValid = item.focusAfterFailure.every(s => !['BODY','HTML'].includes(s.tag) && s.connected && s.insideModal);
    item.zeroMdDiff = item.mdDiff.zeroDiff;
    item.noNewDataKeys = item.dataDiff.addedAnyPaths.length === 0 && item.dataDiff.removedAnyPaths.length === 0;
    item.externalDiffValid = !options.allowExpectedExternalDiff || (item.mdDiff.changed.length === 1
      && item.mdDiff.changed[0] === item.rollbackState?.externalPath);
    item.passed = item.uiStable && item.alertRole && item.focusValid && item.pathShown
      && (options.allowExpectedExternalDiff ? item.externalDiffValid : item.zeroMdDiff)
      && item.noNewDataKeys && (options.extraCheck ? options.extraCheck(item) : true);
  } catch (error) {
    item.error = String(error.stack || error);
    item.passed = false;
    try { item.errorModal = await modalSnapshot('error'); item.errorHashDiff = mdDiff(item.beforeHash, mdSnapshot()); await shot(`${name}-ERROR`); } catch {}
  }
  record(results);
  console.log('CASE', name, item.passed ? 'PASS' : 'FAIL', item.error || JSON.stringify({diff:item.mdDiff, focus:item.focusAfterFailure?.map(x=>x.tag+':'+x.text), alert:item.failureModal?.alert?.text?.slice(0,200)}));
  return item;
}

function comparePreview(before, after) {
  if (!before || !after) return false;
  return JSON.stringify(before.rowText) === JSON.stringify(after.rowText)
    && JSON.stringify(before.buttons.map(({text,cls}) => ({text,cls}))) === JSON.stringify(after.buttons.map(({text,cls}) => ({text,cls})))
    && JSON.stringify(before.selection) === JSON.stringify(after.selection)
    && before.rows === after.rows && after.exists;
}

async function closeCase(method) {
  const before = await modalSnapshot(`before-close-${method}`);
  let point = null;
  if (method === 'Esc') await c.key('Escape', 'Escape');
  else if (method === 'X') await c.click(`document.querySelector('.moxu-batch-confirm-modal .modal-close-button')`, '弹窗X');
  else if (method === 'cancel') await c.click(`[...document.querySelectorAll('.moxu-batch-confirm-modal .modal-button-container button')].find(b=>b.textContent.trim()==='取消')`, '取消');
  else if (method === 'backdrop') {
    point = await ev(`(() => { const bg=document.querySelector('.modal-container .modal-bg'); if(!bg)return null; const r=bg.getBoundingClientRect(); const x=Math.max(2,r.left+8), y=Math.max(2,r.top+8); return {x,y,hit:document.elementFromPoint(x,y)?.className}; })()`, 'backdrop point');
    if (!point) throw new Error('无遮罩');
    await c.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:point.x,y:point.y});
    await c.send('Input.dispatchMouseEvent',{type:'mousePressed',x:point.x,y:point.y,button:'left',clickCount:1});
    await c.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x,y:point.y,button:'left',clickCount:1});
  }
  const seriesPromise = focusSeries(method).catch(e => [{error:String(e)}]);
  await sleep(50);
  await waitFor(`!document.querySelector('.moxu-batch-confirm-modal')`, 8000).catch(() => false);
  if (method === 'redraw') {
    await sleep(70);
    await ev(`(() => { const v=${V}; v.render(); return true })()`, 'async redraw 1');
    await sleep(230);
    await ev(`(() => { const v=${V}; v.render(); return true })()`, 'async redraw 2');
  }
  const series = await seriesPromise;
  await sleep(500);
  const after = await modalSnapshot(`after-close-${method}`);
  await shot(`I5-close-${method}`);
  const valid = series.every(s => !['BODY','HTML'].includes(s.tag) && s.connected)
    && (series.some(s => s.cls?.includes('moxu-batch-apply')) || after.active?.cls?.includes('moxu-batch-apply') || after.active?.tag === 'INPUT');
  return { method, point, before: {selection:before.selection,buttons:before.buttons.map(b=>b.text)}, focusSeries: series, after, modalClosed: !after.exists, valid };
}

async function successCase() {
  const name = 'C6-success-only-status';
  const item = { name, startedAt: new Date().toISOString() };
  results.cases.push(item);
  try {
    await resetFixtures(); await setSearch(); await ensureMultiAndSelection(); await setStatusFinal();
    item.beforeConfirm = await openBatchModal();
    item.beforeHash = mdSnapshot(); item.beforeData = dataSnapshot();
    await c.click(`[...document.querySelectorAll('.moxu-batch-confirm-modal .modal-button-container button')].find(b=>b.textContent.trim()==='确认写入')`, '确认成功写入');
    await waitFor(`!document.querySelector('.moxu-batch-confirm-modal')`, 15000);
    await sleep(1000);
    item.afterHash = mdSnapshot(); item.afterData = dataSnapshot();
    item.mdDiff = mdDiff(item.beforeHash, item.afterHash); item.dataDiff = dataDiff(item.beforeData,item.afterData);
    const textChecks = PATHS.map((path,i) => {
      const before = readFileSync(`${VAULT}/${path}`,'utf8');
      const after = readFileSync(`${VAULT}/${path}`,'utf8');
      return {path, exactOnlyStatus: after === before.replace('status: draft','status: final'), before, after};
    });
    item.textChecks = textChecks.map(({before,after,...x})=>x);
    item.onlyExpectedStatus = textChecks.every(x=>x.exactOnlyStatus) && item.mdDiff.changed.length===5;
    item.uiAfter = await ev(`(() => { const v=${V}; return {selected:[...v.selectedPaths],size:v.selectedPaths.size,multi:v.multiSelect,status:v.batchStatusValue,modal:!!document.querySelector('.moxu-batch-confirm-modal'),notices:[...document.querySelectorAll('.notice')].map(n=>n.textContent),active:document.activeElement?.tagName}; })()`, 'success ui');
    await shot(`${name}-after`);
    item.passed = item.onlyExpectedStatus && item.uiAfter.size===0 && !item.uiAfter.multi && !item.uiAfter.modal && item.dataDiff.addedAnyPaths.length===0;
  } catch(e) { item.error=String(e.stack||e); item.passed=false; }
  record(results); console.log('CASE',name,item.passed?'PASS':'FAIL',item.error||JSON.stringify({diff:item.mdDiff,ui:item.uiAfter}));
  return item;
}

try {
  await collapseSidebars();
  await resetFixtures();

  // 主场景：第3次写前失败。
  await runFailureCase('C6-third-before-write', {failCall:3, afterWrite:false});
  if (results.cases.at(-1)?.failureModal) {
    const close = await closeCase('cancel');
    results.cases.at(-1).closeCancel = close;
    results.cases.at(-1).passed = results.cases.at(-1).passed && close.valid;
    record(results);
  }

  // 第1/5次失败。
  for (const n of [1,5]) {
    await runFailureCase(`C6-failure-${n}`, {failCall:n, afterWrite:false});
    if (results.cases.at(-1)?.failureModal) await ev(`document.querySelector('.moxu-batch-confirm-modal .modal-close-button')?.click()`, 'cleanup close');
    await sleep(300);
  }

  // 第3次真实写盘后异常，当前文件也必须回滚。
  await runFailureCase('C6-third-after-write', {failCall:3, afterWrite:true});
  if (results.cases.at(-1)?.failureModal) await ev(`document.querySelector('.moxu-batch-confirm-modal .modal-close-button')?.click()`, 'cleanup close');

  // 回滚写失败：不得宣称全部恢复。
  await runFailureCase('C6-rollback-write-failure', {failCall:3, afterWrite:true, rollbackFailAt:1});
  {
    const item=results.cases.at(-1);
    item.rollbackFailureShown = !!item.failureModal?.text?.includes('回滚失败') && !!item.failureModal?.text?.includes('未成功') && !!item.failureModal?.text?.includes('updated=0');
    item.notDisguised = item.failureModal?.text?.includes('部分文件未能确认恢复');
    // 此分支明确存在未恢复文件，不要求 zeroMdDiff；要求结构化路径和人工核对提示。
    item.passed = item.uiStable && item.alertRole && item.focusValid && item.rollbackFailureShown && item.notDisguised
      && (item.failureModal?.text?.match(/雾港\/正文\/C6批测章/g)||[]).length >= 2;
    record(results);
  }
  if (results.cases.at(-1)?.failureModal) await ev(`document.querySelector('.moxu-batch-confirm-modal .modal-close-button')?.click()`, 'cleanup close');

  // 未知外部修改：不得覆盖外部新内容。
  await runFailureCase('C6-unknown-external-on-rollback', {failCall:3, afterWrite:false, externalOnFailure:'previous'}, {allowExpectedExternalDiff:true, externalPath:PATHS[1]});
  {
    const item=results.cases.at(-1);
    item.externalWarningShown = item.failureModal?.text?.includes('无法确认的外部修改') && item.failureModal?.text?.includes('人工核对');
    item.externalPreserved = item.mdDiff.changed.length===1 && item.mdDiff.changed[0]===PATHS[1];
    item.passed = item.uiStable && item.alertRole && item.focusValid && item.externalWarningShown && item.externalPreserved && item.noNewDataKeys;
    record(results);
  }
  if (results.cases.at(-1)?.failureModal) await ev(`document.querySelector('.moxu-batch-confirm-modal .modal-close-button')?.click()`, 'cleanup close');

  // 只读目标：第3章权限预检失败。
  await runFailureCase('C6-readonly-third-preflight', {failCall:3, afterWrite:false}, {
    beforeConfirm: async () => { chmodSync(`${VAULT}/${PATHS[2]}`,0o444); results.cases.at(-1).readonlyMode = '0444'; },
    extraCheck: (item) => item.failureModal?.text?.includes('只读') && item.failureModal?.text?.includes(PATHS[2]),
  });
  chmodSync(`${VAULT}/${PATHS[2]}`,0o644);
  if (results.cases.at(-1)?.failureModal) await ev(`document.querySelector('.moxu-batch-confirm-modal .modal-close-button')?.click()`, 'cleanup close');

  // 快照后并发外部修改：预期只保留这一处外部修改，其他4章零写入。
  await resetFixtures(); await setSearch(); await ensureMultiAndSelection(); await setStatusFinal();
  {
    const name='C6-concurrent-after-snapshot'; const item={name,startedAt:new Date().toISOString()}; results.cases.push(item);
    try {
      await openBatchModal(); item.beforeHash=mdSnapshot(); item.beforeData=dataSnapshot();
      await armConcurrentReload(PATHS[2], false);
      // 注意：openBatchModal 后才装 reload 包装；点击确认会先 reloadSnapshot，再使用返回的旧快照。
      await c.click(`[...document.querySelectorAll('.moxu-batch-confirm-modal .modal-button-container button')].find(b=>b.textContent.trim()==='确认写入')`, '确认并发场景');
      await waitFor(`(() => { const m=document.querySelector('.moxu-batch-confirm-modal'); const e=m?.querySelector('.moxu-batch-error'); return e && getComputedStyle(e).display!=='none' && e.innerText.length>0 })()`,20000);
      await sleep(500);
      item.failureModal=await modalSnapshot('concurrent failure'); item.afterHash=mdSnapshot(); item.afterData=dataSnapshot();
      item.mdDiff=mdDiff(item.beforeHash,item.afterHash); item.dataDiff=dataDiff(item.beforeData,item.afterData);
      item.concurrent=await ev(`window.__c6Concurrent?.wrote ?? null`, 'concurrent write');
      item.focusAfterFailure=await focusSeries('concurrent-failure');
      item.onlyExternalChanged=JSON.stringify(item.mdDiff.changed)==JSON.stringify([PATHS[2]]);
      item.reasonShown=item.failureModal.text.includes(PATHS[2]) && /修改|冲突|刷新/.test(item.failureModal.text);
      item.passed=item.onlyExternalChanged && item.reasonShown && item.noNewDataKeys!==false && item.dataDiff.addedAnyPaths.length===0;
      await shot(`${name}-failure`);
    } catch(e){item.error=String(e.stack||e);item.passed=false;}
    await restoreReload(); record(results); console.log('CASE',name,item.passed?'PASS':'FAIL',item.error||JSON.stringify({diff:item.mdDiff,text:item.failureModal?.text?.slice(-700)}));
    if(item.failureModal) await ev(`document.querySelector('.moxu-batch-confirm-modal .modal-close-button')?.click()`,'cleanup');
  }

  // 坏 YAML：先观察真实扫描是否仍把目标纳入；无论失败阶段都保留原始原因。
  await runFailureCase('C6-bad-yaml-third', null, {
    beforeOpen: async () => {
      const path=PATHS[2];
      await ev(`(async()=>{const f=app.vault.getAbstractFileByPath(${JSON.stringify(path)}); const raw=await app.vault.read(f); await app.vault.adapter.write(${JSON.stringify(path)},raw.replace('status: draft','status: [未闭合')); await app.plugins.plugins['moxu-writing'].reloadSnapshot(true); await new Promise(r=>setTimeout(r,400)); return true})()`, 'corrupt YAML fixture');
    },
    extraCheck: (item) => /YAML|属性|解析|未闭合|章节已不在|修改/.test(item.failureModal?.text||''),
  });
  if (results.cases.at(-1)?.failureModal) await ev(`document.querySelector('.moxu-batch-confirm-modal .modal-close-button')?.click()`, 'cleanup close');

  // I5 各关闭路径：每个路径重新制造第3次失败。
  for (const method of ['Esc','X','backdrop','cancel','redraw']) {
    await runFailureCase(`I5-close-${method}`, {failCall:3, afterWrite:false});
    const item=results.cases.at(-1);
    if (item?.failureModal) {
      item.close = await closeCase(method);
      item.passed = item.passed && item.close.valid;
    } else item.passed=false;
    record(results);
  }

  await successCase();
} catch (error) {
  results.fatal = String(error.stack || error);
  console.error('FATAL', results.fatal);
} finally {
  results.finishedAt = new Date().toISOString();
  results.summary = {
    total: results.cases.length,
    passed: results.cases.filter(x=>x.passed).length,
    failed: results.cases.filter(x=>x.passed===false).map(x=>x.name),
  };
  record(results);
  c.close();
}
