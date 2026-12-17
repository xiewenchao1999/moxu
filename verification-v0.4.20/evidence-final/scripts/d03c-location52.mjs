import { connect,sleep } from './cdp.mjs';
import { mdSnapshot,mdDiff,dataSnapshot,dataDiff,VAULT } from './vault-hash-v0415-format.mjs';
import { writeFileSync,readFileSync,readdirSync } from 'node:fs';
import { join,relative } from 'node:path';
import { createHash } from 'node:crypto';
process.env.MOXU_CDP_LOG='/trae/shared/agv2_66ee9636ad1d683be58f5692a396b735129f688b/moxu-req-v2/build-v0.4.20/evidence-final/logs/cdp-commands.jsonl';
const c=await connect();
const OUT='/trae/shared/agv2_66ee9636ad1d683be58f5692a396b735129f688b/moxu-req-v2/build-v0.4.20/evidence-final/runtime/D03-C-location-R52-v0414.json';
const result={schema:'moxu-v0415-d03c-location52/v1',startedAt:new Date().toISOString(),fixturePrefix:'地点终验52'};
const ev=(e,l)=>c.eval(e,l);
const wait=(e,t=20000)=>c.waitFor(e,t,120);
const V=`(() => app.workspace.getLeavesOfType('moxu-writing-view').filter(l=>l.getRoot()===app.workspace.rootSplit).map(l=>l.view).filter(v=>v&&v.contentEl&&v.contentEl.clientWidth>0&&v.contentEl.querySelector('.moxu-tab')).sort((a,b)=>b.contentEl.clientWidth-a.contentEl.clientWidth)[0])()`;
const save=()=>writeFileSync(OUT,JSON.stringify(result,null,2));
const paths=Array.from({length:51},(_,i)=>`雾港/正文/地点终验52${String(i+1).padStart(2,'0')}.md`);
async function activate(){await ev(`(async()=>{await app.commands.executeCommandById('moxu-writing:open-moxu');await new Promise(r=>setTimeout(r,450));return true})()`,'activate');}
async function refState(label){return ev(`(() => {const v=${V};const root=v.contentEl;const mount=[...root.querySelectorAll('.moxu-reference-mount')].find(p=>p.querySelector('.moxu-reference-section'));const sc=root.querySelector('.moxu-main');const entries=[...(mount?.querySelectorAll('.moxu-reference-entry')??[])];const active=document.activeElement;return{label:${JSON.stringify(label)},at:new Date().toISOString(),tab:v.tab,sub:v.threadSubview,kind:v.bibleKind,filter:v.bibleFilter,entity:v.selectedBiblePath,expanded:[...v.expandedEntityCards],referenceState:v.referenceStates.get(v.selectedBiblePath)??null,rText:mount?.querySelector('.moxu-reference-title')?.parentElement?.innerText??null,type:mount?.querySelector('.moxu-reference-type .is-active')?.dataset.referenceType??null,reason:mount?.querySelector('.moxu-reference-reason')?.value??null,shown:v.referenceStates.get(v.selectedBiblePath)?.shown??null,domEntries:entries.length,keys:entries.map(e=>e.dataset.referenceKey||e.getAttribute('data-reference-key')||e.id||e.innerText.replace(/\\s+/g,' ').slice(0,180)),first:entries[0]?.innerText.replace(/\\s+/g,' ').slice(0,220)??null,last:entries.at(-1)?.innerText.replace(/\\s+/g,' ').slice(0,220)??null,pager:mount?.querySelector('.moxu-reference-pager')?.innerText??null,scrollTop:sc?.scrollTop??null,tabScroll:v.tabScroll?Object.fromEntries(v.tabScroll):null,active:{tag:active?.tagName,text:(active?.getAttribute?.('aria-label')||active?.textContent||'').replace(/\\s+/g,' ').trim().slice(0,180),returnFocus:active?.dataset?.returnFocus??null,connected:active?.isConnected},width:root.clientWidth};})()`,`ref ${label}`);}
try{
 await activate();
 result.beforeHash=mdSnapshot();result.beforeData=dataSnapshot();
 result.created=await ev(`(async()=>{const paths=[];for(let i=1;i<=51;i++){const id=String(i).padStart(2,'0');const path='雾港/正文/地点终验52'+id+'.md';const text='---\\ntype: chapter\\ntitle: 地点终验52'+id+'\\norder: 5000'+id+'\\nstatus: draft\\ncharacters: []\\nlocation: "[[灯塔]]"\\nsummary: D03-C终验\\n---\\n# 地点终验52'+id+'\\n\\n非人物显式 location 引用。\\n';const old=app.vault.getAbstractFileByPath(path);if(old)await app.vault.modify(old,text);else await app.vault.create(path,text);paths.push(path);}const p=app.plugins.plugins['moxu-writing'];await p.reloadSnapshot(true);await new Promise(r=>setTimeout(r,700));return paths})()`,'create 51 location refs');
 await sleep(800);
 result.afterFixtureHash=mdSnapshot();
 await ev(`(async()=>{const v=${V};v.tab='bible';v.bibleKind='location';v.bibleSubview='cards';v.bibleFilter='灯塔';v.selectedBiblePath='雾港/地点/灯塔.md';v.expandedEntityCards.add(v.selectedBiblePath);v.referenceStates.set(v.selectedBiblePath,{open:true,type:'chapter',reason:'location',shown:50,coverageOpen:false});v.render();return true})()`,'prepare lighthouse');await sleep(650);
 result.beforeMore=await refState('before-more');
 const more=await ev(`(() => {const v=${V};const b=[...v.contentEl.querySelectorAll('.moxu-reference-pager button')].find(x=>x.offsetParent&&/继续显示|加载更多|更多/.test(x.textContent));if(!b)return{found:false,buttons:[...v.contentEl.querySelectorAll('.moxu-reference-pager button')].map(b=>b.textContent)};b.click();return{found:true,text:b.textContent}})()`,'load more');
 result.moreButton=more;
 await sleep(700);result.afterMore=await refState('after-more');
 // 设置非零滚动，聚焦真实提及入口。
 await ev(`(() => {const v=${V};const sc=v.contentEl.querySelector('.moxu-main');if(sc&&sc.scrollHeight>sc.clientHeight){sc.scrollTop=315;sc.dispatchEvent(new Event('scroll',{bubbles:true}));}const b=[...v.contentEl.querySelectorAll('.moxu-reference-mention-entry')].find(x=>x.offsetParent);b?.scrollIntoView({block:'center'});return{scroll:sc?.scrollTop,found:!!b}})()`,'scroll and mention entry');await sleep(400);
 result.beforeEntry=await refState('before-entry');
 await c.click(`(() => {const v=${V};return [...v.contentEl.querySelectorAll('.moxu-reference-mention-entry')].find(x=>x.offsetParent)})()`,'lighthouse mention entry');await sleep(550);
 result.afterEntry=await refState('after-entry');
 await c.click(`(() => {const v=${V};return [...v.contentEl.querySelectorAll('.moxu-tab')].find(b=>b.dataset.tab==='bible')})()`,'return bible');
 const samples=[];const start=Date.now();
 for(const d of [0,30,120,800]){const w=d-(Date.now()-start);if(w>0)await sleep(w);samples.push(await refState(`return-${d}`));}
 result.returnSamples=samples;
 result.afterHash=mdSnapshot();result.afterData=dataSnapshot();result.mdDiff=mdDiff(result.afterFixtureHash,result.afterHash);result.dataDiff=dataDiff(result.beforeData,result.afterData);
 const unique=new Set(result.afterMore.keys);
 result.r52=/R=52/.test(result.afterMore.rText||'')||/52\s*条/.test(result.afterMore.rText||'');
 result.batch52=result.beforeMore.domEntries===50&&result.afterMore.domEntries===52&&unique.size===52&&result.afterMore.shown===100;
 result.orderPreserved=JSON.stringify(result.beforeEntry.keys)===JSON.stringify(result.returnSamples.at(-1).keys);
 result.returnPreserved=result.returnSamples.at(-1).domEntries===52&&result.returnSamples.at(-1).referenceState?.shown===100&&result.returnSamples.at(-1).reason==='location'&&result.returnSamples.at(-1).type==='chapter';
 result.focusPreserved=result.returnSamples.every(s=>s.active.returnFocus?.includes('reference-mention-entry'));
 result.scroll=result.beforeEntry.scrollTop;
 result.zeroWrite=result.mdDiff.zeroDiff;
 result.passed=result.r52&&result.batch52&&result.orderPreserved&&result.returnPreserved&&result.focusPreserved&&result.zeroWrite;
 await c.screenshot('/trae/shared/agv2_66ee9636ad1d683be58f5692a396b735129f688b/moxu-req-v2/build-v0.4.20/evidence-final/screenshots/D03-C-R52-v0414.png');
}catch(e){result.error=String(e.stack||e);result.passed=false;}
finally{
 // 无论成功失败都删除明确前缀的51个夹具，并重载。
 try{
  result.deleted=await ev(`(async()=>{const deleted=[];for(const path of ${JSON.stringify(paths)}){const f=app.vault.getAbstractFileByPath(path);if(f){await app.vault.delete(f);deleted.push(path);}}await app.plugins.plugins['moxu-writing'].reloadSnapshot(true);return deleted})()`,'delete D03 fixtures');
  await sleep(500);result.finalHash=mdSnapshot();result.finalDiffFromOriginal=mdDiff(result.beforeHash,result.finalHash);
 }catch(e){result.cleanupError=String(e.stack||e);}
 result.finishedAt=new Date().toISOString();save();console.log(JSON.stringify({passed:result.passed,error:result.error,more:result.moreButton,before:{r:result.beforeMore?.rText,dom:result.beforeMore?.domEntries,shown:result.beforeMore?.shown},after:{r:result.afterMore?.rText,dom:result.afterMore?.domEntries,shown:result.afterMore?.shown,unique:new Set(result.afterMore?.keys||[]).size},flags:{r52:result.r52,batch:result.batch52,order:result.orderPreserved,ret:result.returnPreserved,focus:result.focusPreserved,zero:result.zeroWrite},scroll:result.scroll,mdDiff:result.mdDiff,deleted:result.deleted?.length,finalDiff:result.finalDiffFromOriginal},null,2));c.close();
}
