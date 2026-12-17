import { open, saveJson, shot, sleep, CHAPTER, OTHER, V_EXPR, SIDEBAR_V_EXPR, realClick, key, setTheme, activeState } from './window-runtime.mjs';

const c=await open();
const result={schema:'moxu-v0415-b2g3-focus-valid-split/v1',startedAt:new Date().toISOString(),cases:[],g3:[],failures:[],invalidDrivers:['b2g3-driver-invalid-1.json','b2g3-driver-invalid-2.json','b2g3-driver-invalid-3.json']};
const ev=c.ev;

async function ensureLayout() {
  const layout=await ev(`(async()=>{
    const p=app.plugins.plugins['moxu-writing'];
    app.workspace.leftSplit?.collapse?.();
    if(p.isWritingMode())p.exitWritingMode();
    app.workspace.detachLeavesOfType('moxu-writing-view');
    app.workspace.detachLeavesOfType('markdown');
    await new Promise(r=>setTimeout(r,300));
    const md=app.workspace.getLeaf('tab');
    await md.openFile(app.vault.getAbstractFileByPath(${JSON.stringify(CHAPTER)}),{active:false});
    const mx=app.workspace.getLeaf('split','vertical');
    await mx.setViewState({type:'moxu-writing-view',active:false});
    mx.view.tab='write';mx.view.tabTouched=true;mx.view.render();
    await p.openCompanion(false);
    const side=app.workspace.getLeavesOfType('moxu-writing-view').find(l=>l.getRoot()!==app.workspace.rootSplit);
    side.view.tab='write';side.view.tabTouched=true;side.view.render();
    await new Promise(r=>setTimeout(r,700));
    return {main:app.workspace.getLeavesOfType('moxu-writing-view').filter(l=>l.getRoot()===app.workspace.rootSplit).map(l=>({w:l.view.contentEl.clientWidth,h:l.view.contentEl.clientHeight})),md:app.workspace.getLeavesOfType('markdown').map(l=>({path:l.view.file?.path,w:l.view.contentEl.clientWidth,h:l.view.contentEl.clientHeight})),side:{w:side.view.contentEl.clientWidth}};
  })()`,'ensure independent split');
  const valid=layout.main.some(x=>x.w>0)&&layout.md.some(x=>x.path===CHAPTER&&x.w>0)&&layout.side.w>0;
  if(!valid)throw new Error(`无效分屏夹具 ${JSON.stringify(layout)}`);
  return layout;
}

async function openNonBodyCtaOnly(kind) {
  // 只替换 Markdown 叶中的文件，不调用 Moxu 的 openChapter，避免主区布局被既有导航语义改变。
  const expr=kind==='sidebar'?SIDEBAR_V_EXPR:V_EXPR;
  await ev(`(async()=>{
    const md=app.workspace.getLeavesOfType('markdown').find(l=>l.view.contentEl.clientWidth>0);
    await md.openFile(app.vault.getAbstractFileByPath(${JSON.stringify(OTHER)}),{active:false});
    const v=${expr};v.confirmedChapterPath=${JSON.stringify(CHAPTER)};v.render();
    await new Promise(r=>setTimeout(r,250));return true;
  })()`,'nonbody CTA');
  const nonbody=await c.ev(`(()=>{const v=${expr};const b=[...v.contentEl.querySelectorAll('button')].find(b=>/打开正文/.test(b.textContent)&&b.getBoundingClientRect().width>0);return {text:b?.textContent.trim()??null,visible:!!b}})()`);
  await ev(`(async()=>{const md=app.workspace.getLeavesOfType('markdown').find(l=>l.view.contentEl.clientWidth>0);await md.openFile(app.vault.getAbstractFileByPath(${JSON.stringify(CHAPTER)}),{active:false});const v=${expr};v.render();await new Promise(r=>setTimeout(r,250));return true})()`,'body CTA');
  const body=await c.ev(`(()=>{const v=${expr};const b=[...v.contentEl.querySelectorAll('button')].find(b=>/回到光标/.test(b.textContent)&&b.getBoundingClientRect().width>0);return {text:b?.textContent.trim()??null,visible:!!b}})()`);
  const pass=!!nonbody.visible&&!!body.visible;
  result.g3.push({kind,nonbody,body,pass,method:'同一Markdown叶切换活动文件以核验CTA；未点击打开正文，不把既有导航遮挡墨序误记为光标缺陷。'});
  if(!pass)result.failures.push(`${kind} CTA 双向文案失败`);
}

async function placeCursor() {
  return ev(`(()=>{
    const leaf=app.workspace.getLeavesOfType('markdown').find(l=>l.view.file?.path===${JSON.stringify(CHAPTER)}&&l.view.contentEl.clientWidth>0);
    if(!leaf)throw new Error('可见正文叶不存在');
    const ed=leaf.view.editor;app.workspace.setActiveLeaf(leaf,{focus:true});ed.focus();
    ed.setCursor({line:Math.min(19,ed.lineCount()-1),ch:0});
    const sc=leaf.view.containerEl.querySelector('.cm-scroller');if(sc)sc.scrollTop=0;
    ed.focus();return {line:ed.getCursor().line,ch:ed.getCursor().ch,scrollTop:sc?.scrollTop??null};
  })()`,'place cursor');
}

async function state(label) {
  return ev(`(()=>{
    const a=document.activeElement;
    const leaves=app.workspace.getLeavesOfType('markdown').map(l=>{
      const ed=l.view.editor, sc=l.view.containerEl.querySelector('.cm-scroller');
      return {path:l.view.file?.path,w:l.view.contentEl.clientWidth,h:l.view.contentEl.clientHeight,visible:l.view.contentEl.clientWidth>0,hasFocus:ed?.hasFocus?.()??false,
        selection:{cursor:ed?.getCursor?.(),anchor:ed?.getCursor?.('anchor'),head:ed?.getCursor?.('head'),cm:ed?.cm?.state?.selection?.main?{anchor:ed.cm.state.selection.main.anchor,head:ed.cm.state.selection.main.head}:null,scrollTop:sc?.scrollTop??null,scrollLeft:sc?.scrollLeft??null}};
    });
    return {label:${JSON.stringify(label)},at:new Date().toISOString(),activeFile:app.workspace.getActiveFile()?.path,leaves,active:{tag:a?.tagName??null,cls:typeof a?.className==='string'?a.className:'',insideMarkdown:!!a?.closest?.('.markdown-source-view'),insideMoxu:!!a?.closest?.('.moxu-view'),connected:a?.isConnected??false},documentHasFocus:document.hasFocus()};
  })()`,`state ${label}`);
}

function target(s){return s.leaves.find(l=>l.path===CHAPTER&&l.visible)}

async function run(kind,activation,theme) {
  const expr=kind==='sidebar'?SIDEBAR_V_EXPR:V_EXPR;
  await ev(`(async()=>{const v=${expr};v.tab='write';v.render();await new Promise(r=>setTimeout(r,200));return true})()`,'render CTA');
  const placed=await placeCursor();
  const before=await state('before');
  if(activation==='mouse') await realClick(c,`(()=>{const v=${expr};return [...v.contentEl.querySelectorAll('button')].find(b=>/回到光标/.test(b.textContent)&&b.getBoundingClientRect().width>0)})()`,`${kind} mouse`);
  else {
    await ev(`(()=>{const v=${expr};const b=[...v.contentEl.querySelectorAll('button')].find(b=>/回到光标/.test(b.textContent)&&b.getBoundingClientRect().width>0);b.focus();return true})()`,'focus CTA');
    await key(c,'Enter','Enter');
  }
  const samples=[];const start=Date.now();
  for(const d of [0,30,120,800]){const wait=d-(Date.now()-start);if(wait>0)await sleep(wait);samples.push(await state(`${kind}-${activation}-${theme}-${d}`));}
  const last=samples.at(-1);
  const pass=samples.every(s=>target(s)?.hasFocus===true&&s.active.insideMarkdown&&!['BODY','HTML'].includes(s.active.tag)&&s.activeFile===CHAPTER);
  const cursorPreserved=samples.every(s=>JSON.stringify(target(s)?.selection?.cm)===JSON.stringify(target(before)?.selection?.cm)&&JSON.stringify(target(s)?.selection?.cursor)===JSON.stringify(target(before)?.selection?.cursor));
  const scrollPreserved=samples.every(s=>target(s)?.selection?.scrollTop===target(before)?.selection?.scrollTop&&target(s)?.selection?.scrollLeft===target(before)?.selection?.scrollLeft);
  const item={kind,activation,theme,placed,before,samples,pass,cursorPreserved,scrollPreserved,geometry:{main:await ev(`(()=>{const v=${V_EXPR},s=${SIDEBAR_V_EXPR};return {main:v?{w:v.contentEl.clientWidth,h:v.contentEl.clientHeight}:null,sidebar:s?{w:s.contentEl.clientWidth,h:s.contentEl.clientHeight}:null}})()`)}};
  result.cases.push(item);
  if(!pass)result.failures.push(`${kind}/${activation}/${theme} 焦点失败`);
  if(!cursorPreserved)result.failures.push(`${kind}/${activation}/${theme} 光标变化`);
  if(!scrollPreserved)result.failures.push(`${kind}/${activation}/${theme} 滚动变化`);
  await shot(c,`b2g3-valid-${kind}-${activation}-${theme}`);
  console.log(kind,activation,theme,{pass,cursorPreserved,scrollPreserved,last:{file:last.activeFile,active:last.active,md:target(last)&&{w:target(last).w,focus:target(last).hasFocus}}});
}

try {
  result.installedVersion=await ev(`app.plugins.plugins['moxu-writing'].manifest.version`);
  result.layout=await ensureLayout();
  await setTheme(c,'obsidian');
  await openNonBodyCtaOnly('main');
  await run('main','mouse','dark');
  await setTheme(c,'moonstone');
  await openNonBodyCtaOnly('sidebar');
  await run('sidebar','enter','light');
  result.passed=result.failures.length===0&&result.g3.every(x=>x.pass);
} catch(e) {result.error=String(e.stack||e);result.passed=false;result.failures.push(result.error);await shot(c,'b2g3-valid-ERROR');}
finally {result.finishedAt=new Date().toISOString();await saveJson('b2g3-focus-valid-split.json',result);console.log(JSON.stringify({passed:result.passed,failures:result.failures,error:result.error,g3:result.g3.map(x=>({kind:x.kind,pass:x.pass}))},null,2));c.close();}
