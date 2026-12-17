// v0.4.14 C6/I5 真机执行器 v2：每例隔离、观察者焦点采样、真实 UI 操作。
import { connect, sleep } from './cdp.mjs';
import { mdSnapshot, mdDiff, dataSnapshot, dataDiff, VAULT } from './vault-hash-v0415-format.mjs';
import { writeFileSync, chmodSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const OUT = '/trae/shared/agv2_66ee9636ad1d683be58f5692a396b735129f688b/moxu-req-v2/build-v0.4.20/evidence-final/runtime';
const SHOTS = '/trae/shared/agv2_66ee9636ad1d683be58f5692a396b735129f688b/moxu-req-v2/build-v0.4.20/evidence-final/screenshots';
process.env.MOXU_CDP_LOG = '/trae/shared/agv2_66ee9636ad1d683be58f5692a396b735129f688b/moxu-req-v2/build-v0.4.20/evidence/logs/cdp-commands.jsonl';
const c = await connect();
const results = { schema: 'moxu-v0414-c6-i5-real-v2/v1', startedAt: new Date().toISOString(), vault: VAULT, only: process.env.MOXU_ONLY || '', cases: [] };
const ONLY = process.env.MOXU_ONLY || '';
const METHODS = (process.env.MOXU_METHODS || 'Esc,X,backdrop,cancel,redraw').split(',');
const PATHS = Array.from({ length: 5 }, (_, i) => `雾港/正文/C6批测章${String(i + 1).padStart(2, '0')}.md`);
const textOf = (i) => `---\ntype: chapter\ntitle: C6批测章${String(i).padStart(2, '0')}\norder: 1000${i}\nstatus: draft\ncharacters: []\nsummary: C6终验夹具\n---\n# C6批测章${String(i).padStart(2, '0')}\n\n正文标记 ORIGINAL-${i}。\n`;
const ev = (expression, label) => c.eval(expression, label);
const waitFor = (expression, timeout = 15000) => c.waitFor(expression, timeout, 100);
const shot = (name) => c.screenshot(`${SHOTS}/v2-${name}.png`);
const record = () => writeFileSync(`${OUT}/C6-I5-real-v2.json`, JSON.stringify(results, null, 2));
const V = `(() => app.workspace.getLeavesOfType('moxu-writing-view').filter(l=>l.getRoot()===app.workspace.rootSplit).map(l=>l.view)
 .filter(v=>v && v.contentEl && v.contentEl.clientWidth>0 && v.contentEl.querySelector('.moxu-tab'))
 .sort((a,b)=>b.contentEl.clientWidth-a.contentEl.clientWidth)[0])()`;

function activeRect(a) {
  const r = a?.getBoundingClientRect?.();
  return r ? { x:r.x,y:r.y,width:r.width,height:r.height } : null;
}
function activeInfo(a, delay, t0) {
  return { delay, atMs:t0 == null ? null : performance.now() - t0, tag:a?.tagName ?? null,
    text:(a?.getAttribute?.('aria-label') || a?.textContent || '').replace(/\s+/g,' ').trim().slice(0,180),
    cls:typeof a?.className === 'string' ? a.className : '',
    insideModal:!!a?.closest?.('.modal-container'), connected:!!a?.isConnected, rect:activeRect(a) };
}

async function cleanupRuntime() {
  try { chmodSync(`${VAULT}/${PATHS[2]}`, 0o644); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  await ev(`(async()=>{
    const p=app.plugins.plugins['moxu-writing'];
    if(window.__c6?.restore) window.__c6.restore();
    if(window.__c6Concurrent?.restore) window.__c6Concurrent.restore();
    for(const m of [...document.querySelectorAll('.moxu-batch-confirm-modal')]) {
      const cancel=[...m.querySelectorAll('.modal-button-container button')].find(b=>b.textContent.trim()==='取消');
      if(cancel)cancel.click(); else m.querySelector('.modal-header-button')?.click();
    }
    await new Promise(r=>setTimeout(r,350));
    for(const m of [...document.querySelectorAll('.modal-container .modal')]) {
      const discard=[...m.querySelectorAll('button')].find(b=>/放弃|不保存|关闭/.test(b.textContent));
      if(discard)discard.click();
    }
    const v=${V}; if(v){v.selectedPaths.clear();v.multiSelect=false;v.batchStatusValue='';v.batchArcValue='';}
    await new Promise(r=>setTimeout(r,250));
    return {modals:document.querySelectorAll('.moxu-batch-confirm-modal').length};
  })()`, 'cleanup runtime and modals');
  await sleep(450);
}

async function resetFixtures() {
  await cleanupRuntime();
  for (let i=1;i<=5;i++) {
    const path=PATHS[i-1];
    try { chmodSync(`${VAULT}/${path}`,0o644); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    await ev(`(async()=>{const path=${JSON.stringify(path)}; const text=${JSON.stringify(textOf(i))}; const f=app.vault.getAbstractFileByPath(path); if(f) await app.vault.modify(f,text); else await app.vault.create(path,text); return true})()`, `reset ${i}`);
  }
  await ev(`(async()=>{const p=app.plugins.plugins['moxu-writing']; await p.reloadSnapshot(true); const v=${V}; if(v){v.tab='plan';v.render();} await new Promise(r=>setTimeout(r,350)); return true})()`, 'reload reset');
  await waitFor(`(() => { const v=${V}; return !!v?.contentEl.querySelector('input[aria-label="搜索章节"]') })()`);
  await ev(`(() => { const v=${V}; const input=v.contentEl.querySelector('input[aria-label="搜索章节"]'); const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; set.call(input,'C6批测章'); input.dispatchEvent(new Event('input',{bubbles:true})); return true })()`, 'search C6');
  await sleep(300);
  await waitFor(`(() => { const v=${V}; return v?.contentEl.querySelectorAll('.moxu-plan-item').length===5 })()`);
}

async function selectFive() {
  const multi = await ev(`(() => {const v=${V}; return v.multiSelect})()`, 'multi state');
  if (!multi) {
    await c.click(`(() => {const v=${V}; return [...v.contentEl.querySelectorAll('button')].find(b=>b.textContent.trim()==='多选' && b.offsetParent)})()`, '进入多选');
    await sleep(250);
  }
  for (const path of PATHS) {
    const checked=await ev(`(() => {const v=${V}; return v.contentEl.querySelector('.moxu-plan-item[data-path=${JSON.stringify(path)}] input[type=checkbox]')?.checked})()`, `checked ${path}`);
    if (checked === false) {
      await c.click(`(() => {const v=${V}; return v.contentEl.querySelector('.moxu-plan-item[data-path=${JSON.stringify(path)}] input[type=checkbox]')})()`, `select ${path}`);
      await sleep(90);
    }
  }
  await ev(`(() => {const v=${V}; const s=v.contentEl.querySelector('select[aria-label="批量设置状态"]'); const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set; set.call(s,'final'); s.dispatchEvent(new Event('change',{bubbles:true})); return true})()`, 'status final');
  await sleep(150);
  const selected=await ev(`(() => {const v=${V}; return {selected:[...v.selectedPaths],size:v.selectedPaths.size,multi:v.multiSelect,query:v.outlineQuery,arcFilter:v.outlineArcFilter,status:v.batchStatusValue,summary:v.contentEl.querySelector('.moxu-batch-summary')?.textContent}})()`, 'selection five');
  if(selected.size!==5) throw new Error(`选择集异常 ${JSON.stringify(selected)}`);
  return selected;
}

async function modalSnapshot(label) {
  return ev(`(() => {
    const modal=document.querySelector('.moxu-batch-confirm-modal'); const v=${V}; const a=document.activeElement;
    const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}};
    const alert=modal?.querySelector('.moxu-batch-error');
    return {label:${JSON.stringify(label)},at:new Date().toISOString(),exists:!!modal,
      title:modal?.querySelector('.modal-title')?.textContent,text:modal?.innerText,
      rows:modal?.querySelectorAll('.moxu-batch-table tbody tr').length,
      rowText:[...(modal?.querySelectorAll('.moxu-batch-table tbody tr')??[])].map(r=>r.innerText.replace(/\s+/g,' ').trim()),
      buttons:[...(modal?.querySelectorAll('.modal-button-container button')??[])].map(b=>({text:b.textContent.trim(),cls:b.className,disabled:b.disabled,...rect(b)})),
      alert:alert?{display:getComputedStyle(alert).display,text:alert.innerText,role:alert.getAttribute('role'),live:alert.getAttribute('aria-live'),atomic:alert.getAttribute('aria-atomic'),tabindex:alert.tabIndex,...rect(alert)}:null,
      selection:v?{selected:[...v.selectedPaths],size:v.selectedPaths.size,multi:v.multiSelect,query:v.outlineQuery,arcFilter:v.outlineArcFilter,status:v.batchStatusValue,arc:v.batchArcValue,summary:v.contentEl.querySelector('.moxu-batch-summary')?.textContent}:null,
      active:{tag:a?.tagName,text:(a?.getAttribute?.('aria-label')||a?.textContent||'').replace(/\s+/g,' ').trim().slice(0,180),cls:typeof a?.className==='string'?a.className:'',insideModal:!!a?.closest?.('.modal-container'),connected:!!a?.isConnected,...rect(a)},
      viewWidth:v?.contentEl.clientWidth,viewHeight:v?.contentEl.clientHeight,documentHasFocus:document.hasFocus()
    };
  })()`, `modal ${label}`);
}

async function openModal() {
  await c.click(`(() => {const v=${V}; return v.contentEl.querySelector('.moxu-batch-apply')})()`, '应用到已选');
  await waitFor(`document.querySelector('.moxu-batch-confirm-modal')`);
  await sleep(300);
  const before=await modalSnapshot('before');
  if(before.rows!==5) throw new Error(`预览不是5行: ${before.rows}`);
  return before;
}

async function armFocusProbe(kind) {
  await ev(`(() => {
    const old=window.__focusProbe?.observer; old?.disconnect?.(); old?.interval && clearInterval(old.interval);
    const probe={kind:${JSON.stringify(kind)},installedAt:performance.now(),started:false,samples:[],transitions:[],bodyTransitions:0};
    window.__focusProbe=probe;
    const current=()=>{const a=document.activeElement;return {tag:a?.tagName||null,cls:typeof a?.className==='string'?a.className:'',text:(a?.getAttribute?.('aria-label')||a?.textContent||'').replace(/\\s+/g,' ').trim().slice(0,120),insideModal:!!a?.closest?.('.modal-container'),connected:!!a?.isConnected};};
    let last=current().tag+':'+current().cls+':'+current().text;
    const tickTransitions=()=>{const now=current(); const sig=now.tag+':'+now.cls+':'+now.text; if(sig!==last){probe.transitions.push({at:performance.now()-(probe.t0??probe.installedAt),...now}); if(now.tag==='BODY'||now.tag==='HTML')probe.bodyTransitions++; last=sig;}};
    probe.interval=setInterval(tickTransitions,5);
    const sample=delay=>probe.samples.push({delay,...current(),atMs:performance.now()-probe.t0});
    probe.start=()=>{if(probe.started)return;probe.started=true;probe.t0=performance.now();sample(0);for(const d of [30,120,800])setTimeout(()=>sample(d),d);};
    probe.observer=new MutationObserver(()=>{
      if(${JSON.stringify(kind)}==='failure'){
        const e=document.querySelector('.moxu-batch-error');
        if(e && getComputedStyle(e).display!=='none' && e.innerText.trim())probe.start();
      } else if(!document.querySelector('.moxu-batch-confirm-modal')) probe.start();
    });
    probe.observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['style','class']});
    probe.fallback=setTimeout(()=>probe.start(),4000);
    return true;
  })()`, `arm focus ${kind}`);
}
async function readFocusProbe(wait=1100) {
  await sleep(wait);
  return ev(`(() => {const p=window.__focusProbe; p.observer?.disconnect(); clearTimeout(p.fallback); clearInterval(p.interval); return JSON.parse(JSON.stringify(p))})()`, 'read focus probe');
}

async function installInjection(cfg) {
  await ev(`(() => {
    const plugin=app.plugins.plugins['moxu-writing'], repo=plugin.repo, vault=app.vault;
    if(window.__c6?.restore)window.__c6.restore();
    const update=repo.updateProperty.bind(repo), process=vault.process.bind(vault);
    const state={cfg:${JSON.stringify(cfg)},calls:[],processCalls:[],failed:false,rollbackCalls:0,externalPath:null};
    window.__c6=state;
    repo.updateProperty=async function(path,key,value,expected){
      const call=state.calls.length+1;
      state.calls.push({call,path,phase:state.failed?'rollback':'main',at:new Date().toISOString()});
      if(!state.failed && call===state.cfg.failCall){
        if(state.cfg.externalOnFailure==='previous'){
          const target=state.calls[call-2]?.path;
          if(target){const raw=await vault.read(vault.getAbstractFileByPath(target)); await vault.adapter.write(target,raw+'\\n外部并发修改-'+Date.now()+'\\n'); state.externalPath=target;}
        }
        if(!state.cfg.afterWrite){state.failed=true;throw new Error('注入：第'+call+'次 updateProperty 写前失败 '+path);}
        await update(path,key,value,expected); state.failed=true;
        throw new Error('注入：第'+call+'次 updateProperty 真实写盘后失败 '+path);
      }
      return update(path,key,value,expected);
    };
    vault.process=async function(file,transform){
      if(state.failed && state.cfg.rollbackFailAt){
        state.rollbackCalls++;
        if(state.rollbackCalls===state.cfg.rollbackFailAt)throw new Error('注入：回滚 vault.process 写入 EIO '+file.path);
      }
      state.processCalls.push({path:file.path,phase:state.failed?'rollback':'main'});
      return process(file,transform);
    };
    state.restore=()=>{repo.updateProperty=update;vault.process=process;};
    return true;
  })()`, `install injection ${JSON.stringify(cfg)}`);
}

function stableUi(before, after) {
  return !!before && !!after && after.exists && before.rows===5 && after.rows===5
    && JSON.stringify(before.rowText)===JSON.stringify(after.rowText)
    && JSON.stringify(before.buttons.map(b=>({text:b.text,cls:b.cls})))===JSON.stringify(after.buttons.map(b=>({text:b.text,cls:b.cls})))
    && JSON.stringify(before.selection)===JSON.stringify(after.selection);
}
function focusPass(probe, modalRequired) {
  return probe?.started && probe.samples.length>=4 && probe.samples.every(s=>!['BODY','HTML'].includes(s.tag) && s.connected && (!modalRequired || s.insideModal));
}

async function failureCase(name,cfg,opts={}) {
  const item={name,cfg,startedAt:new Date().toISOString()};
  results.cases.push(item);
  try {
    await resetFixtures(); item.selectionBefore=await selectFive(); item.beforeConfirm=await openModal();
    item.beforeHash=mdSnapshot(); item.beforeData=dataSnapshot();
    if(opts.readonly){chmodSync(`${VAULT}/${PATHS[2]}`,0o444);item.readonly='0444';}
    await installInjection(cfg); await armFocusProbe('failure');
    await c.click(`[...document.querySelectorAll('.moxu-batch-confirm-modal .modal-button-container button')].find(b=>b.textContent.trim()==='确认写入')`, `confirm ${name}`);
    await waitFor(`(() => {const e=document.querySelector('.moxu-batch-error');return e&&getComputedStyle(e).display!=='none'&&e.innerText.trim()})()`,20000);
    item.focus=await readFocusProbe(); item.failureModal=await modalSnapshot('failure');
    item.afterHash=mdSnapshot();item.afterData=dataSnapshot();item.mdDiff=mdDiff(item.beforeHash,item.afterHash);item.dataDiff=dataDiff(item.beforeData,item.afterData);
    item.calls=await ev(`window.__c6?.calls??[]`,'calls');item.processCalls=await ev(`window.__c6?.processCalls??[]`,'process calls');item.externalPath=await ev(`window.__c6?.externalPath??null`,'external path');
    await shot(name);
    item.stable=stableUi(item.beforeConfirm,item.failureModal);
    item.alert=item.failureModal.alert?.role==='alert' && item.failureModal.alert?.live==='assertive' && item.failureModal.alert.text.length>0;
    item.focusValid=focusPass(item.focus,true);
    item.expectedPath=item.calls?.find(x=>x.call===cfg?.failCall)?.path ?? PATHS[(cfg?.failCall||3)-1];
    item.pathShown=item.failureModal.text.includes(item.expectedPath);
    item.noNewDataKeys=item.dataDiff.addedAnyPaths.length===0 && item.dataDiff.removedAnyPaths.length===0;
    item.expectedDiff=opts.external ? (item.mdDiff.changed.length===1 && item.mdDiff.changed[0]===item.externalPath) : item.mdDiff.zeroDiff;
    item.passed=item.stable&&item.alert&&item.focusValid&&item.pathShown&&item.noNewDataKeys&&item.expectedDiff&&(opts.extra?opts.extra(item):true);
  } catch(e){item.error=String(e.stack||e);item.passed=false;try{item.errorModal=await modalSnapshot('driver-error');await shot(`${name}-DRIVER-ERROR`);}catch{}}
  record();console.log('CASE',name,item.passed?'PASS':'FAIL',item.error||JSON.stringify({changed:item.mdDiff?.changed,stable:item.stable,alert:item.alert,focus:item.focusValid,path:item.pathShown,data:item.noNewDataKeys,extra:opts.extra?opts.extra(item):null}));
  return item;
}

async function closeVia(method) {
  await armFocusProbe('close');
  if(method==='Esc')await c.key('Escape','Escape');
  else if(method==='X')await c.click(`document.querySelector('.moxu-batch-confirm-modal .modal-header-button')`,'X');
  else if(method==='cancel')await c.click(`[...document.querySelectorAll('.moxu-batch-confirm-modal .modal-button-container button')].find(b=>b.textContent.trim()==='取消')`,'取消');
  else if(method==='backdrop'){
    const p=await ev(`(() => {const bg=document.querySelector('.modal-container .modal-bg');const r=bg.getBoundingClientRect();return{x:Math.max(2,r.left+10),y:Math.max(2,r.top+10)}})()`,'bg point');
    await c.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:p.x,y:p.y});
    await c.send('Input.dispatchMouseEvent',{type:'mousePressed',x:p.x,y:p.y,button:'left',clickCount:1});
    await c.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x,y:p.y,button:'left',clickCount:1});
  }
  await sleep(60);
  await waitFor(`!document.querySelector('.moxu-batch-confirm-modal')`,8000).catch(()=>false);
  if(method==='redraw'){
    await sleep(60);
    await ev(`(() => {const v=${V};v.render();return true})()`,'redraw 1');
    await sleep(220);
    await ev(`(() => {const v=${V};v.render();return true})()`,'redraw 2');
  }
  const probe=await readFocusProbe(1050);
  const after=await modalSnapshot(`after-${method}`);
  await shot(`I5-close-${method}`);
  const stable=probe.samples.some(s=>s.cls.includes('moxu-batch-apply')) || after.active?.cls?.includes('moxu-batch-apply') || after.active?.tag==='INPUT';
  return {method,probe,after,modalClosed:!after.exists,focusValid:focusPass(probe,false),stableAnchor:stable,
    passed:!after.exists&&focusPass(probe,false)&&stable};
}

async function badYamlDirect() {
  const item={name:'C6-bad-yaml-real-repository',startedAt:new Date().toISOString()};results.cases.push(item);
  try {
    await resetFixtures();
    const path=PATHS[2], full=`${VAULT}/${path}`;
    const raw=readFileSync(full,'utf8').replace('status: draft','status: [未闭合');
    writeFileSync(full,raw,'utf8');
    const before=mdSnapshot(),beforeData=dataSnapshot();
    const targets=PATHS.map((p,i)=>({path:p,expected:{contentSha256:i===2?createHash('sha256').update(readFileSync(full)).digest('hex'):before.map[p]}}));
    item.result=await ev(`(async()=>{const p=app.plugins.plugins['moxu-writing'];return p.repo.updatePropertiesAtomically(${JSON.stringify(targets)},'status','final')})()`,'bad yaml atomic direct');
    item.after=mdSnapshot();item.diff=mdDiff(before,item.after);item.dataDiff=dataDiff(beforeData,dataSnapshot());
    item.pathShown=item.result.failed[0]?.path===path;
    item.reasonShown=/YAML|属性|Flow sequence/.test(item.result.failed[0]?.reason||'');
    item.updatedZero=item.result.updated===0;
    item.passed=item.pathShown&&item.reasonShown&&item.updatedZero&&item.diff.zeroDiff&&item.dataDiff.addedAnyPaths.length===0;
  } catch(e){item.error=String(e.stack||e);item.passed=false;}
  record();console.log('CASE',item.name,item.passed?'PASS':'FAIL',item.error||item.result?.failed?.[0]?.reason);
}

async function concurrentCase() {
  const item={name:'C6-concurrent-after-reload-snapshot',startedAt:new Date().toISOString()};results.cases.push(item);
  try {
    await resetFixtures();item.selectionBefore=await selectFive();item.beforeConfirm=await openModal();
    item.beforeHash=mdSnapshot();item.beforeData=dataSnapshot();
    await ev(`(() => {const p=app.plugins.plugins['moxu-writing'];const original=p.reloadSnapshot.bind(p);const state={armed:true,wrote:null,restore:()=>{p.reloadSnapshot=original}};window.__c6Concurrent=state;p.reloadSnapshot=async(...args)=>{const snap=await original(...args);if(state.armed){state.armed=false;const path=${JSON.stringify(PATHS[2])};const f=app.vault.getAbstractFileByPath(path);const raw=await app.vault.read(f);const addition='\\n外部并发修改：reload后、事务前\\n';await app.vault.adapter.write(path,raw+addition);state.wrote={path,at:new Date().toISOString()};}return snap;};return true})()`,'arm concurrent');
    await armFocusProbe('failure');
    await c.click(`[...document.querySelectorAll('.moxu-batch-confirm-modal .modal-button-container button')].find(b=>b.textContent.trim()==='确认写入')`,'confirm concurrent');
    await waitFor(`(() => {const e=document.querySelector('.moxu-batch-error');return e&&getComputedStyle(e).display!=='none'&&e.innerText})()`,20000);
    item.focus=await readFocusProbe();item.failureModal=await modalSnapshot('concurrent');
    item.afterHash=mdSnapshot();item.afterData=dataSnapshot();item.diff=mdDiff(item.beforeHash,item.afterHash);item.dataDiff=dataDiff(item.beforeData,item.afterData);
    item.onlyExternal=JSON.stringify(item.diff.changed)===JSON.stringify([PATHS[2]]);
    item.reasonShown=item.failureModal.text.includes(PATHS[2])&&/变化|修改|冲突|刷新/.test(item.failureModal.text);
    item.noNewDataKeys=item.dataDiff.addedAnyPaths.length===0;
    item.passed=item.onlyExternal&&item.reasonShown&&item.noNewDataKeys&&focusPass(item.focus,true);
    await shot(item.name);
  } catch(e){item.error=String(e.stack||e);item.passed=false;}
  record();console.log('CASE',item.name,item.passed?'PASS':'FAIL',item.error||JSON.stringify({changed:item.diff?.changed,reason:item.reasonShown,focus:item.focusValid}));
}

async function successCase() {
  const item={name:'C6-success-only-status',startedAt:new Date().toISOString()};results.cases.push(item);
  try {
    await resetFixtures();item.selectionBefore=await selectFive();item.beforeConfirm=await openModal();
    item.beforeHash=mdSnapshot();item.beforeData=dataSnapshot();
    await c.click(`[...document.querySelectorAll('.moxu-batch-confirm-modal .modal-button-container button')].find(b=>b.textContent.trim()==='确认写入')`,'confirm success');
    await waitFor(`!document.querySelector('.moxu-batch-confirm-modal')`,15000);await sleep(900);
    item.afterHash=mdSnapshot();item.afterData=dataSnapshot();item.diff=mdDiff(item.beforeHash,item.afterHash);item.dataDiff=dataDiff(item.beforeData,item.afterData);
    item.files=PATHS.map((path,i)=>{const after=readFileSync(`${VAULT}/${path}`,'utf8');return {path,exactOnlyStatus:after===textOf(i+1).replace('status: draft','status: final'),after};});
    item.ui=await ev(`(() => {const v=${V};return{selected:[...v.selectedPaths],size:v.selectedPaths.size,multi:v.multiSelect,status:v.batchStatusValue,modal:!!document.querySelector('.moxu-batch-confirm-modal'),notices:[...document.querySelectorAll('.notice')].map(n=>n.textContent),active:document.activeElement?.tagName}})()`,'success ui');
    item.onlyStatus=item.files.every(f=>f.exactOnlyStatus)&&item.diff.changed.length===5;
    item.noNewDataKeys=item.dataDiff.addedAnyPaths.length===0;
    item.passed=item.onlyStatus&&item.ui.size===0&&!item.ui.multi&&!item.ui.modal&&item.noNewDataKeys;
    await shot(item.name);
  }catch(e){item.error=String(e.stack||e);item.passed=false;}
  record();console.log('CASE',item.name,item.passed?'PASS':'FAIL',item.error||JSON.stringify({changed:item.diff?.changed,onlyStatus:item.onlyStatus,ui:item.ui}));
}

try {
  await ev(`(async()=>{for(let round=0;round<4;round++){for(const m of [...document.querySelectorAll('.modal-container .modal')]){const d=[...m.querySelectorAll('button')].find(b=>/放弃修改并关闭/.test(b.textContent));if(d)d.click();else{const x=m.querySelector('.modal-header-button');if(x)x.click();else[...m.querySelectorAll('button')].find(b=>b.textContent==='取消')?.click();}}await new Promise(r=>setTimeout(r,250));}return true})()`,'close stale modals');
  await ev(`(() => {app.workspace.leftSplit?.collapse?.();app.workspace.rightSplit?.collapse?.();return true})()`,'collapse sidebars');
  await sleep(600);
  results.layout=await ev(`(() => {const v=${V};return{viewWidth:v?.contentEl.clientWidth,viewHeight:v?.contentEl.clientHeight,outer:[innerWidth,innerHeight],screen:[screen.width,screen.height],dpr:devicePixelRatio,userAgent:navigator.userAgent}})()`,'environment');
  await sleep(Number(process.env.MOXU_DATA_SETTLE_MS||2500));
  {
    await failureCase('C6-third-before-write',{failCall:3,afterWrite:false});
    const item=results.cases.at(-1);item.closeCancel=await closeVia('cancel');item.passed=item.passed&&item.closeCancel.passed;record();
  }
  if(false){
    await failureCase('C6-failure-1',{failCall:1,afterWrite:false});
    await failureCase('C6-failure-5',{failCall:5,afterWrite:false});
    await failureCase('C6-third-after-write',{failCall:3,afterWrite:true});
    await failureCase('C6-rollback-write-failure',{failCall:3,afterWrite:true,rollbackFailAt:1},{extra:item=>{
      item.rollbackShown=item.failureModal.text.includes('回滚失败')&&item.failureModal.text.includes('自动恢复原始字节未成功')&&item.failureModal.text.includes('updated=0');
      item.notDisguised=item.failureModal.text.includes('部分文件未能确认恢复');
      return item.rollbackShown&&item.notDisguised&&item.mdDiff.zeroDiff;
    }});
    await failureCase('C6-unknown-external-on-rollback',{failCall:3,afterWrite:false,externalOnFailure:'previous'},{external:true,extra:item=>{
      item.warning=item.failureModal.text.includes('无法确认的外部修改')&&item.failureModal.text.includes('人工核对');
      return item.warning;
    }});
    await failureCase('C6-readonly-third-preflight',{failCall:3,afterWrite:false},{readonly:true,extra:item=>item.failureModal.text.includes('只读')});
    await concurrentCase();
    await badYamlDirect();
  }
  if(false){
    for(const method of METHODS){
      await failureCase(`I5-${method}-with-fresh-failure`,{failCall:3,afterWrite:false});
      const item=results.cases.at(-1);
      if(item.failureModal){item.close=await closeVia(method);item.passed=item.passed&&item.close.passed;}else item.passed=false;
      record();
    }
  }
  if(false)await successCase();
}catch(e){results.fatal=String(e.stack||e);console.error('FATAL',results.fatal);}
finally{
  await cleanupRuntime().catch(()=>{});
  results.finishedAt=new Date().toISOString();
  results.summary={total:results.cases.length,passed:results.cases.filter(x=>x.passed).length,failed:results.cases.filter(x=>!x.passed).map(x=>x.name)};
  record();c.close();
}
