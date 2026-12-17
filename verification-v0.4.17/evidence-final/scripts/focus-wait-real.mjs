// I5 写入等待期焦点：真实鼠标/Enter，慢写入 1200ms；采样 0/5/30/120/800/1300ms。
import { connect,saveJson,sleep,V_EXPR,setViewport } from "./cdp.mjs";
const c=await connect();const out={startedAt:new Date().toISOString(),cases:[],failures:[]};
const prefix='I5等待焦点';
async function setupFixtures(){await c.eval(`(async()=>{const p=app.plugins.plugins['moxu-writing'];for(let i=1;i<=9;i++){const path='雾港/正文/${prefix}'+String(i).padStart(2,'0')+'.md';const text='---\\ntype: chapter\\ntitle: ${prefix}'+String(i).padStart(2,'0')+'\\norder: 990'+i+'\\nstatus: draft\\ncharacters: []\\n---\\n# ${prefix}'+i+'\\n';const f=app.vault.getAbstractFileByPath(path);if(f)await app.vault.modify(f,text);else await app.vault.create(path,text);}await p.reloadSnapshot(true);return true})()`,"fixtures");await sleep(500)}
async function openModal(){
 await c.eval(`(async()=>{document.querySelectorAll('.moxu-batch-confirm-modal').forEach(m=>[...m.querySelectorAll('button')].find(b=>b.textContent==='取消')?.click());await new Promise(r=>setTimeout(r,300));const p=app.plugins.plugins['moxu-writing'],v=${V_EXPR};v.tab='plan';v.multiSelect=true;v.outlineQuery='';v.outlineArcFilter='';v.selectedPaths=new Set(p.snapshot.chapters.filter(x=>x.title?.startsWith('${prefix}')).map(x=>x.path));v.batchStatusValue='final';v.render();await new Promise(r=>setTimeout(r,300));return v.selectedPaths.size})()`,"select 9");
 await c.click(`(()=>{const v=${V_EXPR};return [...v.contentEl.querySelectorAll('.moxu-batch-apply')].find(b=>b.getBoundingClientRect().width>0)})()`,"apply");await c.waitFor(`document.querySelector('.moxu-batch-confirm-modal')`,10000);await sleep(400);
}
async function sampleAt(start){const a=await c.eval(`(()=>{const a=document.activeElement,m=document.querySelector('.moxu-batch-confirm-modal'),ok=[...(m?.querySelectorAll('button')??[])].find(b=>b.textContent.trim()==='确认写入'),cancel=[...(m?.querySelectorAll('button')??[])].find(b=>b.textContent.trim()==='取消');return{tag:a?.tagName,cls:String(a?.className),text:(a?.getAttribute('aria-label')||a?.textContent||'').trim().slice(0,60),inModal:!!a?.closest?.('.moxu-batch-confirm-modal'),connected:!!a?.isConnected,okDisabled:ok?.disabled,cancelDisabled:cancel?.disabled,errorVisible:!!m&&getComputedStyle(m.querySelector('.moxu-batch-error')).display!=='none'}})()`,"sample focus");return{at:Math.round(performance.now?0:Date.now()-start),...a,wallAt:Date.now()-start};}
async function runCase(label,inputMode,failFirst){
 await c.eval(`(async()=>{const p=app.plugins.plugins['moxu-writing'];if(!p.__waitOrig)p.__waitOrig=p.batchUpdateChapters;p.batchUpdateChapters=async function(paths){await new Promise(r=>setTimeout(r,1200));const shouldFail=${JSON.stringify(failFirst)}&&!window.__waitFailed;if(shouldFail){window.__waitFailed=true;return{updated:0,failed:[{path:paths[2],title:'第3行',reason:'慢写入失败注入'}],rollbackFailures:[]}}return{updated:paths.length,failed:[],rollbackFailures:[]}};window.__waitFailed=false;return true})()`,"install slow");
 await openModal();
 if(failFirst){
  // 第一次失败用真实鼠标，等待错误出现；随后重试。
  await clickConfirm();await c.waitFor(`document.querySelector('.moxu-batch-error')?.style.display!=='none'`,10000);await sleep(1000);
 }
 const start=Date.now();const samples=[];
 if(inputMode==='mouse')await clickConfirm(false);else{await c.eval(`[...document.querySelectorAll('.moxu-batch-confirm-modal button')].find(b=>b.textContent.trim()==='确认写入')?.focus()`,"focus ok");await c.key('Enter','Enter');}
 for(const delay of [0,5,30,120,800,1300]){const target=start+delay;const wait=target-Date.now();if(wait>0)await sleep(wait);samples.push(await sampleAt(start));}
 const item={label,inputMode,failFirst,samples,final:await c.eval(`(()=>({modals:document.querySelectorAll('.moxu-batch-confirm-modal').length,error:document.querySelector('.moxu-batch-error')?.innerText.slice(0,200),active:{tag:document.activeElement.tagName,text:document.activeElement.textContent?.trim().slice(0,50)}}))()`,"final")};
 out.cases.push(item);
 const during=samples.filter(s=>s.at<=800);
 if(during.some(s=>['BODY','HTML'].includes(s.tag)||!s.connected))out.failures.push(`${label}: 写入等待期焦点落 BODY/ disconnected ${JSON.stringify(during)}`);
 await saveJson('i5-focus-wait-real.json',out);
 // 关闭失败 Modal；成功会自动关闭。
 await c.eval(`[...document.querySelectorAll('.moxu-batch-confirm-modal button')].find(b=>b.textContent.trim()==='取消')?.click()`,"cancel");await sleep(500);
}
async function clickConfirm(log=true){const expr=`[...document.querySelectorAll('.moxu-batch-confirm-modal .modal-button-container button')].find(b=>b.textContent.trim()==='确认写入')`;if(log)await c.click(expr,"confirm");else{const p=await c.eval(`(()=>{const b=(${expr});const r=b.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2,disabled:b.disabled}})()`,"confirm point");if(p.disabled)throw new Error('confirm disabled');await c.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:p.x,y:p.y});await c.send('Input.dispatchMouseEvent',{type:'mousePressed',x:p.x,y:p.y,button:'left',buttons:1,clickCount:1});await c.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x,y:p.y,button:'left',buttons:0,clickCount:1});}}
try{
 await setViewport(c,960,540);await setupFixtures();
 await runCase('first-mouse-success','mouse',false);
 await runCase('retry-mouse-fail-then-success','mouse',true);
 await runCase('first-enter-success','keyboard',false);
 out.passed=out.failures.length===0;
}catch(e){out.error=String(e.stack||e);out.failures.push(out.error)}
finally{try{await c.eval(`(async()=>{const p=app.plugins.plugins['moxu-writing'];if(p.__waitOrig){p.batchUpdateChapters=p.__waitOrig;delete p.__waitOrig;}for(const f of app.vault.getMarkdownFiles().filter(f=>f.basename.startsWith('${prefix}')))await app.vault.delete(f);await p.reloadSnapshot(true);return true})()`,"restore/cleanup")}catch{}out.finishedAt=new Date().toISOString();saveJson('i5-focus-wait-real.json',out);console.log(JSON.stringify({passed:out.passed,failures:out.failures,cases:out.cases.map(x=>({label:x.label,seq:x.samples.map(s=>`${s.at}:${s.tag}:${s.text}`),final:x.final}))},null,2));c.close()}
