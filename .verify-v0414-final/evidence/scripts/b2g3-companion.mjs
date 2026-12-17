import { connect,sleep } from './cdp.mjs';
import { writeFileSync } from 'node:fs';
const c=await connect();
const OUT='/tmp/moxu-v0414-final/evidence/runtime/B2-G3-companion-real.json';
const result={schema:'moxu-v0414-b2g3-companion/v1',startedAt:new Date().toISOString(),cases:[]};
const ev=(e,l)=>c.eval(e,l);
const chapter='雾港/正文/第1章 雨夜归港.md';
const other='雾港/变化/林澈决定查阅旧册.md';
const save=()=>writeFileSync(OUT,JSON.stringify(result,null,2));
async function openNote(path){
 await ev(`(async()=>{await app.workspace.openLinkText(${JSON.stringify(path)},'',false);await new Promise(r=>setTimeout(r,500));await app.plugins.plugins['moxu-writing'].openCompanion(false);await new Promise(r=>setTimeout(r,600));const leaves=app.workspace.getLeavesOfType('moxu-writing-view');const v=leaves.map(l=>l.view).filter(v=>v.isSidebarView?.()&&v.contentEl.clientWidth>0).sort((a,b)=>b.contentEl.clientWidth-a.contentEl.clientWidth)[0];if(v){v.tab='write';v.render();}return true})()`,'open note + companion');
 await sleep(500);
}
async function state(label){
 return ev(`(() => {
  const leaves=app.workspace.getLeavesOfType('moxu-writing-view');
  const v=leaves.map(l=>l.view).filter(v=>v.isSidebarView?.()&&v.contentEl.clientWidth>0).sort((a,b)=>b.contentEl.clientWidth-a.contentEl.clientWidth)[0];
  const mdLeaves=app.workspace.getLeavesOfType('markdown'); const md=mdLeaves.find(l=>l.view?.file?.path===app.workspace.getActiveFile()?.path&&l.view?.editor)||mdLeaves.find(l=>l.view?.editor&&l.view.contentEl.clientWidth>0);
  const ed=md?.view?.editor; const a=document.activeElement; let sel=null;
  try{const p=ed?.getCursor?.();sel={cursor:p,anchor:ed?.getCursor?.('anchor'),head:ed?.getCursor?.('head'),cm:ed?.cm?.state?.selection?.main?{anchor:ed.cm.state.selection.main.anchor,head:ed.cm.state.selection.main.head}:null};}catch(e){sel={error:String(e)}}
  const r=a?.getBoundingClientRect();
  return {label:${JSON.stringify(label)},activeFile:app.workspace.getActiveFile()?.path,activeLeafType:app.workspace.activeLeaf?.view?.getViewType?.(),documentHasFocus:document.hasFocus(),
   companion:v?{width:v.contentEl.clientWidth,height:v.contentEl.clientHeight,tab:v.tab,buttons:[...v.contentEl.querySelectorAll('button')].filter(b=>b.offsetParent).map(b=>({text:b.textContent.trim(),cls:b.className})).filter(b=>/打开正文|回到光标/.test(b.text))}:null,
   markdown:md?{path:md.view.file?.path,width:md.view.contentEl.clientWidth,visible:md.view.contentEl.clientWidth>0,editorHasFocus:ed?.hasFocus?.()??null}:null,
   active:{tag:a?.tagName,cls:typeof a?.className==='string'?a.className:'',text:(a?.getAttribute?.('aria-label')||a?.textContent||'').replace(/\\s+/g,' ').trim().slice(0,120),insideMarkdown:!!a?.closest?.('.markdown-source-view'),insideMoxu:!!a?.closest?.('.moxu-view'),isContentEditable:a?.isContentEditable,rect:r?{x:r.x,y:r.y,width:r.width,height:r.height}:null},selection:sel};
 })()`, `state ${label}`);
}
async function clickCta(){
 const point=await ev(`(() => {const vs=app.workspace.getLeavesOfType('moxu-writing-view').map(l=>l.view).filter(v=>v.isSidebarView?.()&&v.contentEl.clientWidth>0);const v=vs.sort((a,b)=>b.contentEl.clientWidth-a.contentEl.clientWidth)[0];const b=[...v.contentEl.querySelectorAll('button')].find(b=>/打开正文|回到光标/.test(b.textContent)&&b.offsetParent);if(!b)return null;b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2,text:b.textContent.trim()}})()`,'locate companion CTA');
 if(!point)throw new Error('no companion CTA');
 await c.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:point.x,y:point.y});await c.send('Input.dispatchMouseEvent',{type:'mousePressed',x:point.x,y:point.y,button:'left',clickCount:1});await c.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x,y:point.y,button:'left',clickCount:1});
 return point;
}
try{
 for(let cycle=1;cycle<=2;cycle++){
  await openNote(other);const nonbody=await state(`cycle${cycle}-nonbody`);
  const p1=await clickCta();await sleep(700);await ev(`(async()=>{await app.plugins.plugins['moxu-writing'].openCompanion(false);return true})()`,'reveal companion without stealing editor focus');await sleep(500);
  const body=await state(`cycle${cycle}-body-after-open`);
  // 在真实 Markdown 编辑器中放置光标并聚焦，再点击侧栏 CTA。
  await ev(`(() => {const md=app.workspace.getLeavesOfType('markdown').find(l=>l.view?.file?.path===${JSON.stringify(chapter)}&&l.view?.editor);const ed=md?.view?.editor;if(ed){ed.focus();ed.setCursor({line:Math.min(18,ed.lineCount()-1),ch:3});}return !!ed})()`,'place cursor');
  await sleep(300);const before=await state(`cycle${cycle}-body-before-return`);
  const p2=await clickCta();const samples=[];const start=Date.now();
  for(const d of [0,30,120,800]){const wait=d-(Date.now()-start);if(wait>0)await sleep(wait);samples.push(await state(`return-${d}`));}
  await c.screenshot(`/tmp/moxu-v0414-final/evidence/screenshots/B2-G3-companion-${cycle}.png`);
  result.cases.push({cycle,nonbody,openPoint:p1,body,before,returnPoint:p2,samples});
 }
 result.openPass=result.cases.every(x=>x.nonbody.companion?.buttons.some(b=>b.text.includes('打开正文'))&&x.body.activeFile===chapter&&x.body.companion?.buttons.some(b=>b.text.includes('回到光标')));
 result.focusPass=result.cases.every(x=>x.samples.every(s=>!['BODY','HTML'].includes(s.active.tag))&&x.samples.at(-1).markdown?.editorHasFocus&&x.samples.at(-1).active.insideMarkdown);
 result.cursorPass=result.cases.every(x=>x.samples.at(-1).selection?.cm?.anchor>0);
 result.passed=result.openPass&&result.focusPass&&result.cursorPass;
}catch(e){result.error=String(e.stack||e);result.passed=false;}finally{result.finishedAt=new Date().toISOString();save();console.log(JSON.stringify({passed:result.passed,open:result.openPass,focus:result.focusPass,cursor:result.cursorPass,error:result.error,cases:result.cases.map(x=>({nonbody:x.nonbody?.companion,buttons:x.body?.companion,before:{file:x.before?.activeFile,ed:x.before?.markdown},last:{file:x.samples?.at(-1)?.activeFile,active:x.samples?.at(-1)?.active,md:x.samples?.at(-1)?.markdown,sel:x.samples?.at(-1)?.selection}}))},null,2));c.close();}
