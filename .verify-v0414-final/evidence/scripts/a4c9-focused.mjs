import { connect,sleep } from './cdp.mjs';
import { writeFileSync } from 'node:fs';
const c=await connect();
const ONLY=process.env.MOXU_A4C9_ONLY||'all';
const OUT=`/tmp/moxu-v0414-final/evidence/runtime/A4-C9-${ONLY}.json`;
const result={schema:'moxu-v0414-a4c9-focused/v1',startedAt:new Date().toISOString(),cases:[]};
const ev=(e,l)=>c.eval(e,l);
const V=`(() => [...app.workspace.getLeavesOfType('moxu-writing-view')].map(l=>l.view).filter(v=>v&&v.contentEl&&v.contentEl.clientWidth>0&&v.contentEl.querySelector('.moxu-tab')).sort((a,b)=>b.contentEl.clientWidth-a.contentEl.clientWidth)[0])()`;
const save=()=>writeFileSync(OUT,JSON.stringify(result,null,2));
async function activate(){await ev(`(async()=>{await app.commands.executeCommandById('moxu-writing:open-moxu');await new Promise(r=>setTimeout(r,450));return true})()`,'activate');}
async function mainTab(tab){await activate();await c.click(`(() => {const v=${V};return [...v.contentEl.querySelectorAll('.moxu-tab')].find(b=>b.dataset.tab===${JSON.stringify(tab)}&&b.offsetParent)})()`,'main tab');await sleep(450);
 const actual=await ev(`(() => {const v=${V};return{tab:v?.tab,modals:[...document.querySelectorAll('.modal-container')].map(m=>m.innerText.slice(0,300))}})()`,'verify main tab');
 if(actual.tab!==tab)throw new Error(`页签未切换 ${tab}: ${JSON.stringify(actual)}`);
}
async function state(label){return ev(`(() => {const v=${V};const root=v.contentEl;const candidates=[...root.querySelectorAll('.moxu-main,.moxu-page,.moxu-thread-board,.moxu-thread-list')].map(e=>({cls:e.className,scrollTop:e.scrollTop,scrollHeight:e.scrollHeight,clientHeight:e.clientHeight,scrollWidth:e.scrollWidth,clientWidth:e.clientWidth}));const scrollable=candidates.find(x=>x.scrollHeight>x.clientHeight+1);return{label:${JSON.stringify(label)},tab:v.tab,sub:v.threadSubview,threadView:v.threadView,threadFilter:v.threadFilter,changeQuery:v.changeQuery,changeStatus:v.changeStatus,selectedThread:v.selectedThreadPath??null,planQuery:v.outlineQuery,planArc:v.outlineArcFilter,selectedChapter:v.outlineChapterPath,planDetail:v.planDetailOpen,tabScroll:Object.fromEntries(v.tabScroll??[]),candidates,scrollable:scrollable??null,cards:[...root.querySelectorAll('.moxu-thread-card')].map(e=>({path:e.dataset.path??e.getAttribute('data-path')??null,text:e.innerText.replace(/\\s+/g,' ').trim().slice(0,120)})),changes:[...root.querySelectorAll('.moxu-change-card')].map(e=>e.dataset.changePath),text:root.innerText.slice(0,900),active:{tag:document.activeElement?.tagName,text:document.activeElement?.textContent?.trim().slice(0,100)}};})()`, `state ${label}`);}
async function setScroll(top){return ev(`(() => {const v=${V};const els=[...v.contentEl.querySelectorAll('.moxu-main,.moxu-page')];const el=els.find(e=>e.scrollHeight>e.clientHeight+1);if(!el)return{set:false,reason:'no scrollable container',candidates:els.map(e=>({cls:e.className,sh:e.scrollHeight,ch:e.clientHeight}))};el.scrollTop=${JSON.stringify(top)};el.dispatchEvent(new Event('scroll',{bubbles:true}));return{set:true,cls:el.className,scrollTop:el.scrollTop};})()`,'set scroll');}
try{
 // 规划：查询 + 卷筛选 + 选中/详情 + 切走返回。
 if(ONLY==='all'||ONLY==='plan'){
 await mainTab('plan');
 await ev(`(() => {const v=${V};v.outlineQuery='';v.outlineArcFilter='雾港/卷弧/第一卷 潮起.md';v.planDetailOpen=true;v.outlineChapterPath='雾港/正文/第1章 雨夜归港.md';v.render();return true})()`,'plan state');await sleep(350);
 const ps=await setScroll(180);const pBefore=await state('plan-before');pBefore.scrollSet=ps;
 await mainTab('bible');await mainTab('plan');const pAfter=await state('plan-after');
 result.cases.push({id:'A4-C9-plan-representative',before:pBefore,after:pAfter,
  pass:pAfter.planQuery===pBefore.planQuery&&pAfter.planArc===pBefore.planArc&&pAfter.selectedChapter===pBefore.selectedChapter&&pAfter.planDetail===pBefore.planDetail&&!!pAfter.text.includes('雨夜归港')&&(!ps.set||Math.abs((pAfter.scrollable?.scrollTop??0)-(pBefore.scrollable?.scrollTop??0))<=2),
  scrollVerified:!!ps.set&&(pBefore.scrollable?.scrollTop??0)>0&&Math.abs((pAfter.scrollable?.scrollTop??0)-(pBefore.scrollable?.scrollTop??0))<=2});
 }
 // 线索：伏笔子视图 + 筛选 + 看板/列表 + 切走返回。
 if(ONLY==='all'||ONLY==='threads'){
 await mainTab('threads');
 let hasSub=await ev(`!!${V}?.contentEl.querySelector('[data-subview="foreshadow"]')`,'has foreshadow subview');
 if(!hasSub){
   // D04 进入核对后会隐藏子视图切换；重载插件恢复默认伏笔入口，不修改笔记。
   await ev(`(async()=>{const p=app.plugins.plugins['moxu-writing'];await app.plugins.disablePlugin('moxu-writing');await app.plugins.enablePlugin('moxu-writing');await new Promise(r=>setTimeout(r,900));await app.commands.executeCommandById('moxu-writing:open-moxu');return true})()`,'reload plugin for default thread subview');
   await sleep(900);await mainTab('threads');
   hasSub=await ev(`!!${V}?.contentEl.querySelector('[data-subview="foreshadow"]')`,'has sub after reload');
 }
 if(!hasSub)throw new Error('伏笔子视图入口不可见');
 await c.click(`(() => {const v=${V};return v.contentEl.querySelector('[data-subview="foreshadow"]')})()`,'foreshadow subview');await sleep(350);
 await ev(`(() => {const v=${V};v.threadFilter='all';v.threadView='board';v.render();return true})()`,'thread initial');await sleep(300);
 const ts=await setScroll(160);const tBefore=await state('thread-board-before');tBefore.scrollSet=ts;
 await c.click(`(() => {const v=${V};return [...v.contentEl.querySelectorAll('.moxu-toolbar button')].find(b=>b.textContent.trim()==='列表')})()`,'thread list');await sleep(350);
 const tList=await state('thread-list');
 await c.click(`(() => {const v=${V};return [...v.contentEl.querySelectorAll('.moxu-toolbar button')].find(b=>b.textContent.trim()==='看板')})()`,'thread board');await sleep(350);
 await mainTab('bible');await mainTab('threads');
 const tAfter=await state('thread-after');
 result.cases.push({id:'C9-thread-board-list-roundtrip',before:tBefore,list:tList,after:tAfter,
  pass:tList.threadView==='list'&&tAfter.threadSubview==='foreshadow'&&tAfter.threadView==='board'&&tAfter.threadFilter===tBefore.threadFilter&&JSON.stringify(tAfter.cards)===JSON.stringify(tBefore.cards)&&(!ts.set||Math.abs((tAfter.scrollable?.scrollTop??0)-(tBefore.scrollable?.scrollTop??0))<=2),
  scrollVerified:!!ts.set&&(tBefore.scrollable?.scrollTop??0)>0&&Math.abs((tAfter.scrollable?.scrollTop??0)-(tBefore.scrollable?.scrollTop??0))<=2});
 // 变化子视图：查询/状态 + 选中卡 + 切走返回（A4线索代表的另一种形态）。
 await c.click(`(() => {const v=${V};return v.contentEl.querySelector('[data-subview="changes"]')})()`,'changes subview');await sleep(350);
 await ev(`(() => {const v=${V};v.changeQuery='旧册';v.changeStatus='actual';v.render();return true})()`,'change filters');await sleep(350);
 const cBefore=await state('changes-before');await mainTab('bible');await mainTab('threads');const cAfter=await state('changes-after');
 result.cases.push({id:'A4-thread-changes-filter-return',before:cBefore,after:cAfter,pass:cAfter.sub==='changes'&&cAfter.changeQuery===cBefore.changeQuery&&cAfter.changeStatus===cBefore.changeStatus&&JSON.stringify(cAfter.changes)===JSON.stringify(cBefore.changes)});
 }
}catch(e){result.error=String(e.stack||e);}finally{result.finishedAt=new Date().toISOString();save();console.log(JSON.stringify(result.cases.map(x=>({id:x.id,pass:x.pass,scrollVerified:x.scrollVerified,before:{tab:x.before?.tab,sub:x.before?.sub,view:x.before?.threadView,filter:x.before?.threadFilter,q:x.before?.changeQuery,status:x.before?.changeStatus,scroll:x.before?.scrollable,cards:x.before?.cards?.length,changes:x.before?.changes?.length},after:{tab:x.after?.tab,sub:x.after?.sub,view:x.after?.threadView,filter:x.after?.threadFilter,q:x.after?.changeQuery,status:x.after?.changeStatus,scroll:x.after?.scrollable,cards:x.after?.cards?.length,changes:x.after?.changes?.length}})),null,2));c.close();}
