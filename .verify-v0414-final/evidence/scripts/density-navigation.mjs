// C8 + A4/C9 规划/线索往返 + K5 页签证据。
import { connect,sleep } from './cdp.mjs';
import { mdSnapshot,mdDiff,dataSnapshot,dataDiff,VAULT } from './vault-hash.mjs';
import { writeFileSync } from 'node:fs';
const c=await connect();
const OUT='/tmp/moxu-v0414-final/evidence/runtime', SHOTS='/tmp/moxu-v0414-final/evidence/screenshots';
const result={schema:'moxu-v0414-density-navigation/v1',startedAt:new Date().toISOString(),cases:[]};
const ev=(e,l)=>c.eval(e,l);
const wait=(e,t=12000)=>c.waitFor(e,t,100);
const V=`(() => [...app.workspace.getLeavesOfType('moxu-writing-view')].map(l=>l.view).filter(v=>v&&v.contentEl&&v.contentEl.clientWidth>0&&v.contentEl.querySelector('.moxu-tab')).sort((a,b)=>b.contentEl.clientWidth-a.contentEl.clientWidth)[0])()`;
const save=()=>writeFileSync(`${OUT}/C8-A4-C9-real.json`,JSON.stringify(result,null,2));

async function activate(){await ev(`(async()=>{await app.commands.executeCommandById('moxu-writing:open-moxu');await new Promise(r=>setTimeout(r,500));return true})()`,'activate');}
async function tab(name){await activate();await c.click(`(() => {const v=${V};return [...v.contentEl.querySelectorAll('.moxu-tab')].find(b=>b.dataset.tab===${JSON.stringify(name)}&&b.offsetParent)})()`,`tab ${name}`);await sleep(450);}
async function setDensity(id){
 await tab('plan');
 const exists=await ev(`(() => {const v=${V};return !!v.contentEl.querySelector('[data-density=${JSON.stringify(id)}]')})()`,'density exists');
 if(!exists)return {clicked:false,reason:'density control hidden'};
 await c.click(`(() => {const v=${V};return v.contentEl.querySelector('[data-density=${JSON.stringify(id)}]')})()`,`density ${id}`);
 await sleep(650);
 return {clicked:true};
}
async function measureDensity(id,phase){
 return ev(`(() => {const v=${V};const root=v.contentEl;const rows=[...root.querySelectorAll('.moxu-plan-item')].filter(r=>r.getBoundingClientRect().height>0);const row=rows[0];const cs=row?getComputedStyle(row):null;const r=row?.getBoundingClientRect();const main=root.querySelector('.moxu-main');return {requested:${JSON.stringify(id)},phase:${JSON.stringify(phase)},at:new Date().toISOString(),width:root.clientWidth,height:root.clientHeight,effectiveDensity:v.density,pref:app.plugins.plugins['moxu-writing'].settings?.viewPrefs?.listDensity,rowCount:rows.length,row:row?{height:r.height,width:r.width,clientHeight:row.clientHeight,offsetHeight:row.offsetHeight,minHeight:cs.minHeight,paddingTop:cs.paddingTop,paddingBottom:cs.paddingBottom,boxSizing:cs.boxSizing,cssVar:row.style.getPropertyValue('--moxu-row-height')||root.querySelector('.moxu-plan-list,.moxu-plan-items')?.style.getPropertyValue('--moxu-row-height'),aria:row.getAttribute('aria-label')}:null,main:{scrollTop:main?.scrollTop,clientWidth:main?.clientWidth,scrollWidth:main?.scrollWidth},docOverflow:document.documentElement.scrollWidth-document.documentElement.clientWidth};})()`,`measure density ${id} ${phase}`);
}

async function c8(){
 const item={name:'C8-density-32-44-56-and-persistence',startedAt:new Date().toISOString(),samples:[]};result.cases.push(item);
 const beforeHash=mdSnapshot(),beforeData=dataSnapshot();item.beforeData=beforeData;
 try{
  await activate();await ev(`(() => {app.workspace.leftSplit?.collapse?.();app.workspace.rightSplit?.collapse?.();return true})()`,'collapse');await sleep(400);
  item.beforeHash=beforeHash;
  for(const id of ['dense','standard','comfy']){
   const click=await setDensity(id);const m=await measureDensity(id,'after-click');item.samples.push(m);
   await c.screenshot(`${SHOTS}/C8-${id}.png`);
   // 切到设定、线索、作品，再回规划，验证保持。
   for(const t of ['bible','threads','project','plan'])await tab(t);
   const back=await measureDensity(id,'after-roundtrip');item.samples.push(back);
   await c.screenshot(`${SHOTS}/C8-${id}-return-plan.png`);
   m.click=click;back.click=click;
  }
  item.afterHash=mdSnapshot();item.afterData=dataSnapshot();item.mdDiff=mdDiff(beforeHash,item.afterHash);item.dataDiff=dataDiff(beforeData,item.afterData);
  const expected={dense:32,standard:44,comfy:56};
  item.width=item.samples[0]?.width;
  item.standardPass=item.samples.filter(s=>s.requested==='standard').every(s=>Math.abs(s.row.height-44)<=1);
  item.comfyPass=item.samples.filter(s=>s.requested==='comfy').every(s=>Math.abs(s.row.height-56)<=1);
  item.densePass=item.width>430?item.samples.filter(s=>s.requested==='dense').every(s=>Math.abs(s.row.height-32)<=1):null;
  item.persistencePass=['dense','standard','comfy'].every(id=>{const a=item.samples.filter(s=>s.requested===id);return a.length===2&&a[0].effectiveDensity===a[1].effectiveDensity&&Math.abs(a[0].row.height-a[1].row.height)<=1;});
  item.noMdWrite=item.mdDiff.zeroDiff;
  item.passed=item.standardPass&&item.comfyPass&&item.persistencePass&&item.noMdWrite&&item.densePass!==false;
  item.limitation=item.densePass===null?'当前实际面板≤430，dense 按既有响应式规则映射 standard，不能把32px记为通过；需>430补测。':'三档均在>430实测；只代表规划行与三页切换，不外推所有列表。';
 }catch(e){item.error=String(e.stack||e);item.passed=false;}
 save();console.log('C8',item.passed?'PASS':'FAIL',item.error||JSON.stringify({width:item.width,dense:item.densePass,std:item.standardPass,comfy:item.comfyPass,persist:item.persistencePass,md:item.noMdWrite}));
}

async function navigationRoundtrip(kind){
 const item={name:`${kind}-A4-C9-roundtrip`,startedAt:new Date().toISOString()};result.cases.push(item);
 try{
  await activate();
  if(kind==='plan'){
   await tab('plan');
   await ev(`(() => {const v=${V};v.outlineQuery='';v.outlineArcFilter='';v.planDetailOpen=true;v.outlineChapterPath='雾港/正文/第1章 雨夜归港.md';v.render();const m=v.contentEl.querySelector('.moxu-main');if(m)m.scrollTop=220;return true})()`,'prepare plan detail/filter/scroll');
   await sleep(400);
   item.before=await ev(`(() => {const v=${V};const m=v.contentEl.querySelector('.moxu-main');return{tab:v.tab,query:v.outlineQuery,arc:v.outlineArcFilter,selected:v.outlineChapterPath,detail:v.planDetailOpen,scroll:m?.scrollTop,text:v.contentEl.querySelector('.moxu-plan-detail')?.innerText.slice(0,500),rows:v.contentEl.querySelectorAll('.moxu-plan-item').length};})()`,'plan before');
   await tab('bible');await tab('plan');
   item.after=await ev(`(() => {const v=${V};const m=v.contentEl.querySelector('.moxu-main');return{tab:v.tab,query:v.outlineQuery,arc:v.outlineArcFilter,selected:v.outlineChapterPath,detail:v.planDetailOpen,scroll:m?.scrollTop,text:v.contentEl.querySelector('.moxu-plan-detail')?.innerText.slice(0,500),rows:v.contentEl.querySelectorAll('.moxu-plan-item').length};})()`,'plan after');
   item.preserved=item.after.query===item.before.query&&item.after.arc===item.before.arc&&item.after.selected===item.before.selected&&item.after.detail===item.before.detail&&!!item.after.text&&Math.abs((item.after.scroll||0)-(item.before.scroll||0))<=2;
  }else{
   await tab('threads');
   await ev(`(() => {const v=${V};v.threadSubview='board';v.changeQuery='';v.changeStatus='';v.render();return true})()`,'threads board');
   await sleep(400);
   item.before=await ev(`(() => {const v=${V};const m=v.contentEl.querySelector('.moxu-main');return{tab:v.tab,sub:v.threadSubview,query:v.changeQuery,status:v.changeStatus,selected:v.selectedThreadPath??null,scroll:m?.scrollTop,cards:[...v.contentEl.querySelectorAll('[data-thread-path],.moxu-thread-card')].map(e=>e.dataset.threadPath||e.textContent.trim().slice(0,40)).slice(0,30),text:v.contentEl.innerText.slice(0,500)};})()`,'threads before');
   // 看板→列表→看板，再切页返回，记录子视图是否保持。
   const listButton=await ev(`(() => {const v=${V};return [...v.contentEl.querySelectorAll('button')].find(b=>/列表/.test(b.textContent)&&b.offsetParent)?.textContent.trim()??null})()`,'list button');
   item.listButton=listButton;
   if(listButton)await c.click(`(() => {const v=${V};return [...v.contentEl.querySelectorAll('button')].find(b=>/列表/.test(b.textContent)&&b.offsetParent)})()`,'switch list');
   await sleep(350);
   item.list=await ev(`(() => {const v=${V};return{sub:v.threadSubview,text:v.contentEl.innerText.slice(0,300)}})()`,'thread list');
   const boardButton=await ev(`(() => {const v=${V};return [...v.contentEl.querySelectorAll('button')].find(b=>/看板/.test(b.textContent)&&b.offsetParent)})()`,'board exists');
   if(boardButton){await c.click(`(() => {const v=${V};return [...v.contentEl.querySelectorAll('button')].find(b=>/看板/.test(b.textContent)&&b.offsetParent)})()`,'switch board');await sleep(350);}
   await tab('bible');await tab('threads');
   item.after=await ev(`(() => {const v=${V};const m=v.contentEl.querySelector('.moxu-main');return{tab:v.tab,sub:v.threadSubview,query:v.changeQuery,status:v.changeStatus,selected:v.selectedThreadPath??null,scroll:m?.scrollTop,cards:[...v.contentEl.querySelectorAll('[data-thread-path],.moxu-thread-card')].map(e=>e.dataset.threadPath||e.textContent.trim().slice(0,40)).slice(0,30),text:v.contentEl.innerText.slice(0,500)};})()`,'threads after');
   item.preserved=item.after.query===item.before.query&&item.after.status===item.before.status&&item.after.sub===item.before.sub&&JSON.stringify(item.after.cards)===JSON.stringify(item.before.cards);
  }
  await c.screenshot(`${SHOTS}/${kind}-A4-C9-after.png`);
 }catch(e){item.error=String(e.stack||e);item.passed=false;}
 save();console.log('NAV',kind,item.passed?'PASS':'FAIL',item.error||JSON.stringify({before:item.before,after:item.after,preserved:item.preserved}));
}

try{await c8();await navigationRoundtrip('plan');await navigationRoundtrip('threads');}catch(e){result.fatal=String(e.stack||e);}finally{result.finishedAt=new Date().toISOString();save();c.close();}
