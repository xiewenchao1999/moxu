import { connect,sleep } from './cdp.mjs';
import { mdSnapshot,mdDiff,dataSnapshot,dataDiff,VAULT } from './vault-hash-v0415-format.mjs';
import { writeFileSync } from 'node:fs';
process.env.MOXU_CDP_LOG='/trae/shared/agv2_66ee9636ad1d683be58f5692a396b735129f688b/moxu-req-v2/build-v0.4.17/evidence-final/logs/cdp-commands.jsonl';
const c=await connect();
const OUT='/trae/shared/agv2_66ee9636ad1d683be58f5692a396b735129f688b/moxu-req-v2/build-v0.4.17/evidence-final/runtime/D04-real-v0414.json';
const result={schema:'moxu-v0415-d04-real/v1',startedAt:new Date().toISOString(),cases:[]};
const ev=(e,l)=>c.eval(e,l);
const wait=(e,t=15000)=>c.waitFor(e,t,100);
const V=`(() => app.workspace.getLeavesOfType('moxu-writing-view').filter(l=>l.getRoot()===app.workspace.rootSplit).map(l=>l.view).filter(v=>v&&v.contentEl&&v.contentEl.clientWidth>0&&v.contentEl.querySelector('.moxu-tab')).sort((a,b)=>b.contentEl.clientWidth-a.contentEl.clientWidth)[0])()`;
const save=()=>writeFileSync(OUT,JSON.stringify(result,null,2));
const chapter='雾港/正文/第1章 雨夜归港.md';
const change='雾港/变化/林澈决定查阅旧册.md';
const person='雾港/人物/林澈.md';
async function activate(){await ev(`(async()=>{await app.commands.executeCommandById('moxu-writing:open-moxu');await new Promise(r=>setTimeout(r,500));return true})()`,'activate');}
async function state(label){
 return ev(`(() => {const v=${V};if(!v)return{missing:true,label:${JSON.stringify(label)}};const ck=v.checks;const root=v.contentEl;const sections=[...root.querySelectorAll('.moxu-checks-section')];const mention=sections.find(s=>s.querySelector('summary')?.textContent.startsWith('提及'));const count=mention?.querySelector('.moxu-checks-count-line')?.textContent??null;const rows=[...(mention?.querySelectorAll('.moxu-mention-occurrence')??[])];const active=document.activeElement;const r=active?.getBoundingClientRect();return{label:${JSON.stringify(label)},at:new Date().toISOString(),tab:v.tab,sub:v.threadSubview,activeFile:app.workspace.getActiveFile()?.path,currentChapter:ck?.currentChapterPath??v.currentChapter?.()?.path??null,focusChapter:v.focusChapterPath??null,confirmedChapter:v.confirmedChapterPath??null,sourceChapterPath:ck?.sourceChapterPath??null,onlyChapter:ck?.onlyChapter??null,scope:ck?.session?.coverage?.scope??(ck?.onlyChapter?'current-chapter':'project'),entityFilter:ck?.entityFilter??null,contextKey:ck?.contextKey?.()??null,chapterChips:[...root.querySelectorAll('.moxu-filter-chip,.moxu-chip')].map(x=>x.textContent.trim()).filter(t=>/章|实体/.test(t)),coverage:root.querySelector('.moxu-scan-coverage')?.innerText??null,scanNotice:ck?.scanNotice??null,countLine:count,mentionRows:rows.length,rowText:rows.map(x=>x.innerText.replace(/\\s+/g,' ').trim().slice(0,400)),empty:mention?.innerText??null,reference:v.selectedBiblePath?{entity:v.selectedBiblePath,state:v.referenceStates?.get(v.selectedBiblePath)??null,r:[...root.querySelectorAll('.moxu-reference-title')].map(x=>x.parentElement?.innerText).find(t=>t?.includes('R='))??null,entries:root.querySelectorAll('.moxu-reference-entry').length}:null,scroll:root.querySelector('.moxu-main')?.scrollTop??null,tabScroll:v.tabScroll?Object.fromEntries(v.tabScroll):null,active:{tag:active?.tagName,text:(active?.getAttribute?.('aria-label')||active?.textContent||'').replace(/\\s+/g,' ').trim().slice(0,180),cls:typeof active?.className==='string'?active.className:'',returnFocus:active?.dataset?.returnFocus??null,connected:active?.isConnected,rect:r?{x:r.x,y:r.y,width:r.width,height:r.height}:null},width:root.clientWidth,height:root.clientHeight};})()`, `D04 state ${label}`);
}
try{
 await activate();
 // 活动文件保持变化笔记；全局当前章由视图/插件现有上下文固定为第1章。
 await ev(`(async()=>{await app.workspace.openLinkText(${JSON.stringify(change)},'',false);await new Promise(r=>setTimeout(r,450));await app.commands.executeCommandById('moxu-writing:open-moxu');await new Promise(r=>setTimeout(r,500));const p=app.plugins.plugins['moxu-writing'];await p.reloadSnapshot(true);const v=${V};v.tab='bible';v.bibleKind='character';v.bibleSubview='master';v.bibleFilter='林澈';v.selectedBiblePath=${JSON.stringify(person)};v.focusChapterPath=${JSON.stringify(chapter)};v.confirmedChapterPath=${JSON.stringify(chapter)};v.referenceStates.set(${JSON.stringify(person)},{open:true,type:'all',reason:'all',shown:50,coverageOpen:false});v.render();return true})()`,'prepare ordinary person entry');
 await sleep(600);
 result.before=await state('before-entry');
 result.beforeHash=mdSnapshot();result.beforeData=dataSnapshot();
 const hasEntry=await ev(`(() => {const v=${V};const b=[...v.contentEl.querySelectorAll('.moxu-reference-mention-entry')].find(x=>x.offsetParent);return !!b})()`,'entry exists');
 if(!hasEntry)throw new Error('找不到普通人物“在核对中查看未链接名称”入口');
 await c.click(`(() => {const v=${V};return [...v.contentEl.querySelectorAll('.moxu-reference-mention-entry')].find(x=>x.offsetParent)})()`,'ordinary person mention entry');
 await sleep(500);result.afterEntry=await state('after-entry');await c.screenshot('/trae/shared/agv2_66ee9636ad1d683be58f5692a396b735129f688b/moxu-req-v2/build-v0.4.17/evidence-final/screenshots/D04-v0414-after-entry.png');
 const scan=await ev(`(() => {const v=${V};const b=[...v.contentEl.querySelectorAll('.moxu-scan-actions button')].find(x=>x.offsetParent&&x.textContent.includes('重新扫描'));if(!b)return false;b.click();return true})()`,'scan');
 if(!scan)throw new Error('无扫描按钮');
 await wait(`(() => {const v=${V};const s=v?.checks?.session;return s&&!v.checks.scanning&&['complete','partial'].includes(s.coverage?.status)})()`,20000);
 await sleep(700);result.afterScan=await state('after-scan');await c.screenshot('/trae/shared/agv2_66ee9636ad1d683be58f5692a396b735129f688b/moxu-req-v2/build-v0.4.17/evidence-final/screenshots/D04-v0414-after-scan.png');
 // 返回设定页签，记录引用现场与焦点。
 await c.click(`(() => {const v=${V};return [...v.contentEl.querySelectorAll('.moxu-tab')].find(b=>b.dataset.tab==='bible')})()`,'return bible');
 const samples=[];const start=Date.now();
 for(const d of [0,30,120,800]){const w=d-(Date.now()-start);if(w>0)await sleep(w);samples.push(await state(`return-${d}`));}
 result.returnSamples=samples;
 result.afterHash=mdSnapshot();result.afterData=dataSnapshot();result.mdDiff=mdDiff(result.beforeHash,result.afterHash);result.dataDiff=dataDiff(result.beforeData,result.afterData);
 result.counts=Object.fromEntries(['T','V','L'].map(k=>[k,Number((result.afterScan.countLine?.match(new RegExp(k+'=(\\d+)'))||[])[1])]));
 result.remaining=Number((result.afterScan.countLine?.match(/剩余\s*(\d+)\s*条/)||[])[1]);
 result.scopePass=result.afterScan.sourceChapterPath==null&&result.afterScan.onlyChapter===false&&result.afterScan.contextKey?.includes('"scope":"project"')&&result.afterScan.contextKey?.includes('"chapter":""')&&!result.afterScan.chapterChips.some(x=>x.includes('第'));
 const coverage=result.afterScan.coverage||'';
 const completed=Number((coverage.match(/已完成\s*(\d+)\/(\d+)\s*章/)||[])[1]);
 const declared=Number((coverage.match(/已完成\s*(\d+)\/(\d+)\s*章/)||[])[2]);
 result.completedChapters=completed;result.declaredChapters=declared;
 result.complete=coverage.includes('覆盖完整')&&completed>0&&completed===declared;
 result.countPass=result.counts.T===7&&result.counts.V===1&&result.counts.L===1&&result.remaining===0&&result.afterScan.mentionRows===1;
 result.returnPass=result.returnSamples.every(s=>s.active?.returnFocus?.includes('reference-mention-entry'))&&result.returnSamples.at(-1)?.reference?.entries===5;
 result.zeroWrite=result.mdDiff.zeroDiff&&result.dataDiff.addedAnyPaths.length===0;
 result.passed=result.scopePass&&result.complete&&result.countPass&&result.returnPass&&result.zeroWrite;
}catch(e){result.error=String(e.stack||e);result.passed=false;}finally{result.finishedAt=new Date().toISOString();save();console.log(JSON.stringify({passed:result.passed,error:result.error,before:{file:result.before?.activeFile,current:result.before?.currentChapter},entry:{source:result.afterEntry?.sourceChapterPath,only:result.afterEntry?.onlyChapter,chips:result.afterEntry?.chapterChips,context:result.afterEntry?.contextKey},scan:result.afterScan?{count:result.afterScan.countLine,coverage:result.afterScan.coverage,rows:result.afterScan.mentionRows,context:result.afterScan.contextKey}:null,counts:result.counts,remaining:result.remaining,scope:result.scopePass,countPass:result.countPass,ret:result.returnPass,diff:result.mdDiff?.changed},null,2));c.close();}
