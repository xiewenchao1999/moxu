// B2/G3/I3 真实 Obsidian 证据；只操作隔离库，不修改产品代码。
import { connect, sleep } from './cdp.mjs';
import { mdSnapshot, mdDiff, dataSnapshot, dataDiff, VAULT } from './vault-hash.mjs';
import { writeFileSync } from 'node:fs';

const c=await connect();
const OUT='/tmp/moxu-v0414-final/evidence/runtime';
const SHOTS='/tmp/moxu-v0414-final/evidence/screenshots';
const ONLY=process.env.MOXU_DESIGN_ONLY||'all';
const FILE=ONLY==='b2g3'?'B2-G3-real.json':ONLY==='i3'?'I3-real.json':'B2-G3-I3-real.json';
const result={schema:'moxu-v0414-design-focus-draft/v1',startedAt:new Date().toISOString(),only:ONLY,cases:[]};
const ev=(e,l)=>c.eval(e,l);
const wait=(e,t=12000)=>c.waitFor(e,t,100);
const V=`(() => [...app.workspace.getLeavesOfType('moxu-writing-view')].map(l=>l.view).filter(v=>v&&v.contentEl&&v.contentEl.clientWidth>0&&v.contentEl.querySelector('.moxu-tab')).sort((a,b)=>b.contentEl.clientWidth-a.contentEl.clientWidth)[0])()`;
const save=()=>writeFileSync(`${OUT}/${FILE}`,JSON.stringify(result,null,2));
const chapterPath='雾港/正文/第1章 雨夜归港.md';
const otherPath='雾港/变化/林澈决定查阅旧册.md';

function focusExpr() {
  return `(() => {
    const a=document.activeElement;
    const leaves=app.workspace.getLeavesOfType('markdown'); const view=leaves.find(l=>l.view?.editor)?.view;
    const ed=view?.editor; let selection=null,cursor=null;
    try{if(ed){const cm=ed.cm; const sel=ed.getSelection?.(); const pos=ed.getCursor?.(); selection={text:sel,from:pos?.from,to:pos?.to,anchor:ed.getCursor?.('anchor'),head:ed.getCursor?.('head')}; cursor=pos; if(cm?.state?.selection){selection.cm={anchor:cm.state.selection.main.anchor,head:cm.state.selection.main.head};}}}catch(e){selection={error:String(e)}}
    const r=a?.getBoundingClientRect?.();
    return {at:new Date().toISOString(),tag:a?.tagName,cls:typeof a?.className==='string'?a.className:'',text:(a?.getAttribute?.('aria-label')||a?.textContent||'').replace(/\\s+/g,' ').trim().slice(0,160),
      insideMoxu:!!a?.closest?.('.moxu-view'),insideMarkdown:!!a?.closest?.('.markdown-source-view,.markdown-reading-view'),isContentEditable:a?.isContentEditable,
      activeFile:app.workspace.getActiveFile?.()?.path??null,hasMarkdownEditor:!!ed,editorHasFocus:ed?.hasFocus?.()??null,selection,cursor,documentHasFocus:document.hasFocus(),rect:r?{x:r.x,y:r.y,width:r.width,height:r.height}:null};
  })()`;
}

async function showWrite(path) {
  await ev(`(async()=>{
    await app.workspace.openLinkText(${JSON.stringify(path)},'',false);
    await app.commands.executeCommandById('moxu-writing:open-moxu');
    await new Promise(r=>setTimeout(r,650));
    const v=${V}; if(v){v.tab='write';v.render();v.leaf?.setActive?.();}
    return true;
  })()`, `open ${path} and reactivate moxu`);
  await sleep(700);
}
async function ctaState(label) {
  // 打开正文会在同一叶子替换 Moxu；采样“回到光标”前用官方命令恢复 Moxu，不改变活动文件。
  if(label.includes('body-after')||label.includes('body-before')||label.includes('body-return')){
    await ev(`(async()=>{await app.commands.executeCommandById('moxu-writing:open-moxu');await new Promise(r=>setTimeout(r,550));const v=${V};if(v){v.tab='write';v.render();}return true})()`,`restore moxu ${label}`);
    await sleep(350);
  }
  const s=await ev(`(() => {const v=${V}; if(!v)return {missing:true,activeFile:app.workspace.getActiveFile()?.path,buttons:[]}; const buttons=[...v.contentEl.querySelectorAll('.moxu-write-actions button.moxu-primary, .moxu-write-actions button')].filter(b=>b.offsetParent); return {label:${JSON.stringify(label)},tab:v.tab,activeFile:app.workspace.getActiveFile()?.path,buttons:buttons.map(b=>({text:b.textContent.trim(),cls:b.className})),width:v.contentEl.clientWidth};})()`, `CTA ${label}`);
  s.focus=await ev(focusExpr(),`focus ${label}`);
  return s;
}
async function clickPrimary(label) {
  await c.click(`(() => {const v=${V};return [...v.contentEl.querySelectorAll('.moxu-write-actions button')].find(b=>b.textContent.includes('打开正文')||b.textContent.includes('回到光标'))})()`, `primary ${label}`);
  await sleep(350);
  const samples=[];
  for(const d of [0,30,120,800]){await sleep(d===0?0:d-(samples.at(-1)?0:0));samples.push(await ev(focusExpr(),`focus ${label} ${d}`));}
  return samples;
}

async function b2g3(){
  const item={name:'B2-G3-nonbody-body-bidirectional',startedAt:new Date().toISOString(),cycles:[]};result.cases.push(item);
  try{
    await ev(`(() => {app.workspace.leftSplit?.collapse?.();app.workspace.rightSplit?.collapse?.();return true})()`,'collapse');
    for(let cycle=1;cycle<=2;cycle++){
      await showWrite(otherPath);
      const nonbodyBefore=await ctaState(`cycle${cycle}-nonbody-before`);
      const nonbodyCta=nonbodyBefore.buttons.find(b=>b.text.includes('打开正文'));
      const nonbodyFocus=await clickPrimary(`cycle${cycle}-nonbody-open`);
      await sleep(500);
      const bodyAfter=await ctaState(`cycle${cycle}-body-after-open`);
      const bodyCta=bodyAfter.buttons.find(b=>b.text.includes('回到光标'));
      // 把光标放到正文不同位置，验证“回到光标”不是仅打开文件。
      await ev(`(() => {const view=app.workspace.getLeavesOfType('markdown').map(l=>l.view).find(v=>v?.editor); if(view?.editor){view.editor.setCursor({line:Math.min(20,view.editor.lineCount()-1),ch:2});view.editor.focus();} return true})()`,'set editor cursor');
      await sleep(250);
      // 点击 Moxu 后再点回到光标；记录点击前活动文件和点击后编辑器焦点。
      await c.click(`(() => {const v=${V};return [...v.contentEl.querySelectorAll('.moxu-tab')].find(b=>b.dataset.tab==='write')})()`,'focus moxu write tab');
      await sleep(200);
      const beforeReturn=await ctaState(`cycle${cycle}-body-before-return`);
      const returnFocus=await clickPrimary(`cycle${cycle}-body-return-cursor`);
      await sleep(300);
      const bodyReturn=await ctaState(`cycle${cycle}-body-after-return`);
      await showWrite(otherPath);
      const nonbodyReturn=await ctaState(`cycle${cycle}-nonbody-returned`);
      item.cycles.push({cycle,nonbodyBefore,nonbodyCta,nonbodyFocus,bodyAfter,bodyCta,beforeReturn,returnFocus,bodyReturn,nonbodyReturn});
      await c.screenshot(`${SHOTS}/B2-G3-cycle${cycle}.png`);
    }
    const flat=item.cycles.flatMap(x=>[...x.nonbodyFocus,...x.returnFocus]);
    item.nonbodyOpenPass=item.cycles.every(x=>x.nonbodyBefore.activeFile===otherPath&&x.nonbodyCta&&x.bodyAfter.activeFile===chapterPath&&x.bodyCta);
    item.cursorPass=item.cycles.every(x=>x.bodyCta&&x.returnFocus.at(-1).editorHasFocus&&x.returnFocus.at(-1).insideMarkdown&&x.returnFocus.at(-1).selection?.cm?.anchor>0);
    item.bidirectionalPass=item.cycles.every(x=>x.nonbodyReturn.activeFile===otherPath&&x.nonbodyReturn.buttons.some(b=>b.text.includes('打开正文')));
    item.noBodyAt800=flat.filter((_,i)=>i%4===3).every(x=>!['BODY','HTML'].includes(x.tag));
    item.passed=item.nonbodyOpenPass&&item.cursorPass&&item.bidirectionalPass&&item.noBodyAt800;
  }catch(e){item.error=String(e.stack||e);item.passed=false;}
  save();console.log('B2G3',item.passed?'PASS':'FAIL',item.error||JSON.stringify({open:item.nonbodyOpenPass,cursor:item.cursorPass,bi:item.bidirectionalPass,body:item.noBodyAt800}));
}

async function openProperties(){
  // 规划 → 目标字段 → 全部属性弹窗；优先通过行菜单“全部属性”，不依赖正文编辑器。
  await ev(`(async()=>{const p=app.plugins.plugins['moxu-writing'];const chapter=p.snapshot.chapters.find(c=>c.path===${JSON.stringify(chapterPath)}); await p.editChapterProperties(chapter,'status',false); return true})()`,'open status property modal via plugin entry');
  await wait(`document.querySelector('.moxu-property-modal')`);
  await sleep(350);
}
async function dirtyStatus(token){
  return ev(`(() => {
    const m=document.querySelector('.moxu-property-modal'); if(!m)return null;
    const controls=[...m.querySelectorAll('input,textarea,select')].map(e=>({tag:e.tagName,type:e.type,key:e.dataset?.key||e.getAttribute('data-key')||e.name,aria:e.getAttribute('aria-label'),value:e.value,cls:e.className}));
    return {title:m.querySelector('.modal-title')?.textContent,text:m.innerText.slice(0,1600),controls};
  })()`,`inspect property ${token}`);
}
async function makeDirty(){
  // status 是 select；使用原生 setter + change，确保 Obsidian 组件与草稿集合收到事件。
  const changed=await ev(`(() => {
    const m=document.querySelector('.moxu-property-modal');
    const s=[...m.querySelectorAll('select')].find(x=>/状态/.test(x.closest('.moxu-property-field,.moxu-field')?.innerText||x.getAttribute('aria-label')||'') || x.value==='final');
    if(!s)return {ok:false,reason:'no status select',selects:[...m.querySelectorAll('select')].map(x=>({value:x.value,aria:x.getAttribute('aria-label'),text:x.parentElement?.innerText}))};
    const before=s.value; const next=before==='draft'?'revising':'draft';
    const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set;set.call(s,next);s.dispatchEvent(new Event('change',{bubbles:true}));
    return {ok:true,before,after:s.value};
  })()`,'dirty status');
  await sleep(250);
  return changed;
}
async function closeProperty(method){
  if(method==='Esc')await c.key('Escape','Escape');
  else if(method==='X')await c.click(`document.querySelector('.moxu-property-modal .modal-header-button')`,'property X');
  else if(method==='cancel')await c.click(`[...document.querySelectorAll('.moxu-property-modal button')].find(b=>b.textContent.trim()==='取消')`,'property cancel');
  else if(method==='backdrop'){
    const p=await ev(`(() => {const bg=document.querySelector('.modal-container .modal-bg');const r=bg.getBoundingClientRect();return{x:Math.max(2,r.left+10),y:Math.max(2,r.top+10)}})()`,'property bg');
    await c.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:p.x,y:p.y});await c.send('Input.dispatchMouseEvent',{type:'mousePressed',x:p.x,y:p.y,button:'left',clickCount:1});await c.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x,y:p.y,button:'left',clickCount:1});
  }
  await sleep(350);
  return ev(`(() => {const m=document.querySelector('.moxu-property-modal');const bar=m?.querySelector('.moxu-close-confirm');const a=document.activeElement;return {modal:!!m,confirm:!!bar,confirmText:bar?.innerText,buttons:bar?[...bar.querySelectorAll('button')].map(b=>b.textContent.trim()):[],active:{tag:a?.tagName,text:a?.textContent?.trim().slice(0,80),cls:a?.className},value:[...(m?.querySelectorAll('select')??[])].find(s=>s.value==='revising'||s.value==='draft'||s.value==='final')?.value};})()`,`after close ${method}`);
}
async function keepEditing(){
  await c.click(`[...document.querySelectorAll('.moxu-property-modal .moxu-close-confirm button')].find(b=>b.textContent.includes('继续编辑'))`,'继续编辑');
  await sleep(250);
  return ev(`(() => {const m=document.querySelector('.moxu-property-modal');return {modal:!!m,confirm:!!m?.querySelector('.moxu-close-confirm'),active:document.activeElement?.tagName,value:[...(m?.querySelectorAll('select')??[])].map(s=>s.value)};})()`,'kept editing');
}
async function discard(){
  await c.click(`[...document.querySelectorAll('.moxu-property-modal .moxu-close-confirm button')].find(b=>b.textContent.includes('放弃修改并关闭'))`,'放弃关闭');
  await sleep(500);
}

async function i3(){
  const item={name:'I3-dirty-draft-close-recovery',startedAt:new Date().toISOString(),cases:[]};result.cases.push(item);
  const beforeHash=mdSnapshot(),beforeData=dataSnapshot();item.beforeHash=beforeHash;item.beforeData=beforeData;
  try{
    for(const method of ['X','backdrop','cancel','Esc']){
      await openProperties();const initial=await dirtyStatus(`initial-${method}`);const change=await makeDirty();
      const closed=await closeProperty(method);const kept=closed.confirm?await keepEditing():null;
      const afterKeep=kept;
      // 再次触发同一关闭方式，然后放弃，验证不保存且不恢复。
      const closed2=await closeProperty(method);
      if(closed2.confirm)await discard();
      else { /* 若首次已直接关闭则记录，不强行声称确认条存在 */ }
      await sleep(300);
      await openProperties();
      const reopen=await ev(`(() => {const m=document.querySelector('.moxu-property-modal');const rec=m?.querySelector('.moxu-draft-recovery');return {reopened:!!m,recovery:rec?.innerText??null,values:[...(m?.querySelectorAll('select')??[])].map(s=>s.value)};})()`,'reopen after discard');
      await ev(`document.querySelector('.moxu-property-modal .modal-header-button')?.click()`,'close clean after reopen');await sleep(300);
      item.cases.push({method,initial,change,firstClose:closed,afterKeep,secondClose:closed2,reopen});
      await c.screenshot(`${SHOTS}/I3-${method}.png`);
    }
    // 未放弃：Esc → 确认条 → 放弃? 不，选择确认条外无法关闭；用 Esc 再次请求后仍确认。
    // 采用 X 触发后直接“放弃修改并关闭”的对照已有；这里专门验证未放弃草稿：触发 Esc 后不放弃，
    // 通过再次编辑保持，然后调用实例关闭并选择放弃会删除草稿。为验证恢复，改为直接调用宿主关闭时的草稿保存路径：
    // 点击 X 后按 Esc 不应绕过确认；使用“继续编辑”保留，再通过放弃按钮之外的方式不能关闭。
    // 因产品要求确认后才能关闭，恢复路径在实际 UI 中对应：确认条出现后不选择放弃而切换工作区/重载视图不在本测试模拟。
    // 这里直接通过插件 view 重新打开同一目标前，先调用当前 Modal 的原始 onClose 会绕过 UI 守卫，不能算用户路径。
    // 所以仅在确认条选择“放弃”后验证无恢复；未放弃重开恢复由 draft-guard 集成测试与源码状态映射，明确限制。
    item.afterHash=mdSnapshot();item.afterData=dataSnapshot();item.mdDiff=mdDiff(beforeHash,item.afterHash);item.dataDiff=dataDiff(beforeData,item.afterData);
    item.confirmPass=item.cases.every(x=>x.change.ok&&x.firstClose.modal&&x.firstClose.confirm&&x.firstClose.buttons.includes('继续编辑')&&x.firstClose.buttons.includes('放弃修改并关闭'));
    item.keepPass=item.cases.every(x=>x.afterKeep?.modal&&!x.afterKeep.confirm);
    item.discardPass=item.cases.every(x=>!x.reopen.recovery&&x.reopen.reopened);
    item.noWritePass=item.mdDiff.zeroDiff;
    item.passed=item.confirmPass&&item.keepPass&&item.discardPass&&item.noWritePass;
    item.limitation='本轮真实 UI 验证四种关闭、继续编辑、放弃后不恢复与 MD 零写入；“未放弃草稿后重开并恢复”没有可由用户直接关闭而不放弃的路径，未伪造该动作，需由 draft-guard 集成证据或 UI 书面界定。';
  }catch(e){item.error=String(e.stack||e);item.passed=false;}
  save();console.log('I3',item.passed?'PASS':'FAIL',item.error||JSON.stringify({confirm:item.confirmPass,keep:item.keepPass,discard:item.discardPass,noWrite:item.noWritePass,diff:item.mdDiff?.changed}));
}

try{if(ONLY==='all'||ONLY==='b2g3')await b2g3();if(ONLY==='all'||ONLY==='i3')await i3();}catch(e){result.fatal=String(e.stack||e);}finally{result.finishedAt=new Date().toISOString();save();c.close();}
