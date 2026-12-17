// v0.4.18 I5 慢写入/重试焦点矩阵：真实鼠标/Enter × 首次/重试 × 9/20/50 × 两视口 × 明暗。
import { connect, saveJson, sleep, V_EXPR, setViewport, setTheme } from "./cdp.mjs";
const c=await connect();
const out={schema:"moxu-v0418-i5-focus-matrix/v1",startedAt:new Date().toISOString(),cases:[],failures:[]};
const prefix="I5焦点矩阵";
let context={count:9,w:960,h:540,theme:"obsidian",mode:"mouse-first"};

async function fixtures(){await c.eval(`(async()=>{const p=app.plugins.plugins['moxu-writing'];for(let i=1;i<=50;i++){const id=String(i).padStart(2,'0'),path='雾港/正文/${prefix}'+id+'.md';const text='---\\ntype: chapter\\ntitle: ${prefix}'+id+'\\norder: 995'+id+'\\nstatus: draft\\ncharacters: []\\n---\\n# ${prefix}'+id+'\\n';const f=app.vault.getAbstractFileByPath(path);if(f)await app.vault.modify(f,text);else await app.vault.create(path,text);}await p.reloadSnapshot(true);return true})()`,"创建50夹具");await sleep(500)}

async function openModal(){
 await setViewport(c,context.w,context.h);
 const selected=await c.eval(`(async()=>{document.querySelectorAll('.moxu-batch-confirm-modal').forEach(m=>[...m.querySelectorAll('button')].find(b=>b.textContent==='取消')?.click());await new Promise(r=>setTimeout(r,250));app.workspace.leftSplit?.collapse?.();app.workspace.rightSplit?.collapse?.();let leaf=app.workspace.getLeavesOfType('moxu-writing-view').find(l=>l.getRoot()===app.workspace.rootSplit&&l.view?.contentEl?.clientWidth>100);if(!leaf){leaf=app.workspace.getLeaf('tab');await leaf.setViewState({type:'moxu-writing-view',active:true});}await app.workspace.revealLeaf(leaf);const p=app.plugins.plugins['moxu-writing'],v=leaf.view;v.tab='plan';v.multiSelect=true;v.outlineQuery='';v.outlineArcFilter='';v.planDetailOpen=false;v.selectedPaths=new Set(p.snapshot.chapters.filter(x=>x.title?.startsWith('${prefix}')).slice(0,${context.count}).map(x=>x.path));v.batchStatusValue='final';v.render();await new Promise(r=>setTimeout(r,300));return {size:v.selectedPaths.size,query:v.outlineQuery,status:v.batchStatusValue};})()`,"选择夹具");
 if(selected.size!==context.count)throw new Error(`选择集 ${selected.size}/${context.count}`);
 await c.click(`(()=>{const v=${V_EXPR};return [...v.contentEl.querySelectorAll('.moxu-batch-apply')].find(b=>b.getBoundingClientRect().width>0)})()`,"应用到已选");
 await c.waitFor(`document.querySelector('.moxu-batch-confirm-modal')`,10000);await sleep(400);
 const initial=await c.eval(`(()=>{const m=document.querySelector('.moxu-batch-confirm-modal'),v=${V_EXPR};return {rows:m.querySelectorAll('tbody tr').length,buttons:[...m.querySelectorAll('.modal-button-container button')].map(b=>b.textContent.trim()),selected:v.selectedPaths.size,query:v.outlineQuery,status:v.batchStatusValue,scope:m.innerText.includes('仅影响已选')||m.innerText.includes('只写入')}})()`,"初始矩阵状态");
 if(initial.rows!==context.count||initial.selected!==context.count||initial.buttons.join('|')!=='取消|确认写入'||!initial.scope)throw new Error(`Modal初始状态异常 ${JSON.stringify(initial)}`);
 return initial;
}

async function install(failFirst){await c.eval(`(()=>{const p=app.plugins.plugins['moxu-writing'];if(!p.__waitOrig)p.__waitOrig=p.batchUpdateChapters;window.__waitFailed=false;p.batchUpdateChapters=async function(paths){await new Promise(r=>setTimeout(r,1200));const fail=${failFirst}&&!window.__waitFailed;if(fail){window.__waitFailed=true;return{updated:0,failed:[{path:paths[Math.min(2,paths.length-1)],title:'第3行',reason:'慢写入失败注入'}],rollbackFailures:[]}}return{updated:paths.length,failed:[],rollbackFailures:[]}};return true})()`,"安装慢写入");}

async function confirm(mode){
 const expr=`[...document.querySelectorAll('.moxu-batch-confirm-modal .modal-button-container button')].find(b=>b.textContent.trim()==='确认写入')`;
 if(mode==="mouse")await c.click(expr,"真实鼠标确认",{wait:0});
 else{await c.eval(`(${expr})?.focus()`,"Enter前聚焦确认");await c.key("Enter","Enter");}
}

async function sample(start,phase){return c.eval(`(()=>{const a=document.activeElement,m=document.querySelector('.moxu-batch-confirm-modal'),ok=[...(m?.querySelectorAll('button')??[])].find(b=>b.textContent.trim()==='确认写入'),cancel=[...(m?.querySelectorAll('button')??[])].find(b=>b.textContent.trim()==='取消'),err=m?.querySelector('.moxu-batch-error');return{at:Date.now()-${start},phase:${JSON.stringify(phase)},tag:a?.tagName,cls:String(a?.className),text:(a?.getAttribute('aria-label')||a?.textContent||'').trim().slice(0,70),inModal:!!a?.closest?.('.moxu-batch-confirm-modal'),connected:!!a?.isConnected,isCancel:a===cancel,isOk:a===ok,isTable:a===m?.querySelector('.moxu-batch-table-wrap'),okDisabled:ok?.disabled,cancelDisabled:cancel?.disabled,errorVisible:!!err&&getComputedStyle(err).display!=='none',modalCount:document.querySelectorAll('.moxu-batch-confirm-modal').length};})()`,"焦点采样");}

async function runOne(mode,failFirst){
 const initial=await openModal();await install(failFirst);
 if(failFirst){await confirm("mouse");await c.waitFor(`document.querySelector('.moxu-batch-error')?.style.display!=='none'`,15000);await sleep(1000);}
 const start=Date.now(),samples=[];await confirm(mode);
 for(const delay of [0,5,30,120,800,1300]){const wait=start+delay-Date.now();if(wait>0)await sleep(wait);samples.push(await sample(start,`t${delay}`));}
 const final=await c.eval(`(async()=>{await new Promise(r=>setTimeout(r,300));const m=document.querySelector('.moxu-batch-confirm-modal'),a=document.activeElement,v=${V_EXPR};return{modalCount:document.querySelectorAll('.moxu-batch-confirm-modal').length,error:m?.querySelector('.moxu-batch-error')?.innerText.slice(0,240)??null,active:{tag:a?.tagName,cls:String(a?.className),text:a?.textContent?.trim().slice(0,60),inView:!!a?.closest?.('.moxu-view')},selected:v.selectedPaths.size,multi:v.multiSelect};})()`,"最终状态");
 const item={...context,mode,failFirst,initial,samples,final};out.cases.push(item);
 for(const s of samples.filter(x=>x.at<=850)){
  if(["BODY","HTML"].includes(s.tag)||!s.connected||!s.inModal)out.failures.push(`${context.theme}/${context.w}x${context.h}/${context.count}/${mode}/failFirst=${failFirst} t=${s.at}: ${s.tag}/${s.text} inModal=${s.inModal}`);
 }
 if(failFirst){if(final.modalCount!==1||!final.error||!final.active.inView)out.failures.push(`${context.label}: 失败返回 Modal/焦点异常`);await c.eval(`[...document.querySelectorAll('.moxu-batch-confirm-modal button')].find(b=>b.textContent.trim()==='取消')?.click()`,"取消失败框");await sleep(450);}
 else if(final.modalCount!==0)out.failures.push(`${context.label}: 成功后 Modal 残留`);
 await saveJson("i5-focus-matrix.json",out);
 console.log(`${context.theme} ${context.w}x${context.h} ${context.count} ${mode} retry=${failFirst}`,samples.map(s=>`${s.at}:${s.isCancel?"cancel":s.isOk?"ok":s.isTable?"table":s.tag}`).join(" "));
}

const existingPath=process.env.I5_MATRIX_RESUME;
if(existingPath){const prior=JSON.parse((await import('node:fs')).readFileSync(existingPath,'utf8'));out.cases=prior.cases||[];out.failures=prior.failures||[];out.resumedFrom=existingPath;}
try{
 await fixtures();
 const widths=process.env.I5_ONLY_WIDTH?[[Number(process.env.I5_ONLY_WIDTH),Number(process.env.I5_ONLY_HEIGHT)]]:[[960,540],[380,800]];
 for(const [w,h] of widths){
  for(const theme of (process.env.I5_ONLY_THEME?[process.env.I5_ONLY_THEME]:["obsidian","moonstone"])){
   await setViewport(c,w,h);await setTheme(c,theme);
   for(const count of [9,20,50]){
    context={count,w,h,theme,label:`${theme}/${w}x${h}/${count}`};
    await runOne("mouse",false);
    await runOne("mouse",true);
    await runOne("keyboard",false);
    await runOne("keyboard",true);
   }
  }
 }
 out.passed=out.failures.length===0;
}catch(e){out.error=String(e.stack||e);out.passed=false;out.failures.push(out.error)}
finally{
 try{await c.eval(`(async()=>{const p=app.plugins.plugins['moxu-writing'];if(p.__waitOrig){p.batchUpdateChapters=p.__waitOrig;delete p.__waitOrig;}document.querySelectorAll('.moxu-batch-confirm-modal').forEach(m=>[...m.querySelectorAll('button')].find(b=>b.textContent==='取消')?.click());for(const f of app.vault.getMarkdownFiles().filter(f=>f.basename.startsWith('${prefix}')))await app.vault.delete(f);await p.reloadSnapshot(true);return true})()`,"恢复并清理");}catch(e){out.cleanupError=String(e)}
 out.finishedAt=new Date().toISOString();await saveJson("i5-focus-matrix.json",out);
 console.log(JSON.stringify({passed:out.passed,failureCount:out.failures.length,failures:out.failures.slice(0,40),cases:out.cases.length,error:out.error},null,2));c.close();
}
