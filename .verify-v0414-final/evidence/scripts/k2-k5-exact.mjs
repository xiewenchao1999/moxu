import { connect,sleep } from './cdp.mjs';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const c=await connect();
const OUT='/tmp/moxu-v0414-final/evidence/runtime/K2-K5-exact.json';
const result={schema:'moxu-v0414-k2-k5-exact/v1',startedAt:new Date().toISOString(),offsetObserved:44,probes:[]};
const ev=(e,l)=>c.eval(e,l);
const WID=execFileSync('xdotool',['search','--name','vault - Obsidian 1.15.1'],{encoding:'utf8'}).trim().split('\n')[0];
const xdot=(...a)=>execFileSync('xdotool',a,{encoding:'utf8'}).trim();
const wmctrl=(...a)=>execFileSync('wmctrl',a,{encoding:'utf8'}).trim();
const save=()=>writeFileSync(OUT,JSON.stringify(result,null,2));
async function activate(){await ev(`(async()=>{await app.commands.executeCommandById('moxu-writing:open-moxu');await new Promise(r=>setTimeout(r,350));return true})()`,'activate');}
async function resize(outer){
 wmctrl('-i','-r',WID,'-b','remove,maximized_vert,maximized_horz');await sleep(250);
 xdot('windowsize',WID,String(outer),'900');xdot('windowmove',WID,'0','0');xdot('windowactivate','--sync',WID);await sleep(650);await activate();
}
async function measure(pair,direction,outer){
 const data=await ev(`(() => {const v=[...document.querySelectorAll('.moxu-view')].filter(x=>x.clientWidth>0&&x.querySelector('.moxu-tab')).sort((a,b)=>b.clientWidth-a.clientWidth)[0];if(!v)return{missing:true};const main=v.querySelector('.moxu-main');const tabs=[...v.querySelectorAll('.moxu-tabs:not(.is-companion-tabs) > [data-tab]')].map(b=>{const label=b.querySelector('.moxu-tab-label'),icon=b.querySelector('.moxu-icon'),count=b.querySelector('.moxu-count');const cs=e=>e?getComputedStyle(e):null;const rect=e=>{const r=e?.getBoundingClientRect();return r?{x:r.x,y:r.y,width:r.width,height:r.height}:null};return{tab:b.dataset.tab,text:b.textContent.trim(),aria:b.getAttribute('aria-label'),title:b.title,selected:b.getAttribute('aria-selected'),tabIndex:b.tabIndex,labelDisplay:cs(label)?.display??null,labelText:label?.textContent??null,labelRect:rect(label),iconDisplay:cs(icon)?.display??null,iconRect:rect(icon),countDisplay:cs(count)?.display??null,countText:count?.textContent??null,countRect:rect(count),buttonRect:rect(b),buttonScrollWidth:b.scrollWidth,buttonClientWidth:b.clientWidth};});return{width:v.clientWidth,height:v.clientHeight,outer:[innerWidth,innerHeight],activeTab:v.querySelector('.moxu-tab.is-active')?.dataset.tab,query:v.outlineQuery,arcFilter:v.outlineArcFilter,multi:v.multiSelect,mainScroll:main?.scrollTop,docOverflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,tabs,structure:tabs.map(t=>[t.tab,t.labelDisplay,t.iconDisplay,t.countDisplay,t.aria,t.title])};})()`,'measure exact');
 const g=Object.fromEntries(xdot('getwindowgeometry','--shell',WID).split('\n').filter(Boolean).map(l=>l.split('=')));
 const row={pair,direction,requestedOuter:outer,actualViewWidth:data.width,window:g,...data};result.probes.push(row);save();
 console.log(pair,direction,outer,'=>',data.width,data.tabs?.map(t=>`${t.tab}:${t.labelDisplay}/${t.iconDisplay}/${t.countDisplay}`).join(' '));
 return row;
}
try{
 await ev(`app.vault.setConfig('theme','obsidian')`,'theme');
 await ev(`(() => {app.workspace.leftSplit?.collapse?.();app.workspace.rightSplit?.collapse?.();return true})()`,'collapse');
 const pairs=[{pair:'700↔701',a:744,b:745,targets:[700,701]},{pair:'560↔561',a:604,b:605,targets:[560,561]},{pair:'430↔431',a:474,b:475,targets:[430,431]},{pair:'360↔361',a:403,b:404,targets:[360,361]}];
 for(const p of pairs){
  const seq=[['forward',p.a,p.targets[0]],['forward',p.b,p.targets[1]],['reverse',p.a,p.targets[0]],['reverse',p.b,p.targets[1]]];
  for(const [dir,outer,target] of seq){const row=await resize(outer).then(()=>measure(p.pair,dir,outer));row.expectedTarget=target;row.hit=Math.abs(row.actualViewWidth-target)<=1;save();}
 }
 result.k2=pairs.map(p=>{const rows=result.probes.filter(x=>x.pair===p.pair);const forward=rows.filter(x=>x.direction==='forward'),reverse=rows.filter(x=>x.direction==='reverse');const signatures=rows.map(x=>JSON.stringify(x.structure));return{pair:p.pair,allHit:rows.every(x=>x.hit),forwardBoth:forward.length===2&&forward.every(x=>x.hit),reverseBoth:reverse.length===2&&reverse.every(x=>x.hit),structureChangedAtLeastOnce:new Set(signatures).size>1,statePreserved:rows.every(x=>x.query===''&&x.arcFilter===''&&x.activeTab==='plan'),widths:rows.map(x=>x.actualViewWidth)};});
 result.k5=[['>=701',w=>w>=701],['561-700',w=>w>=561&&w<=700],['431-560',w=>w>=431&&w<=560],['361-430',w=>w>=361&&w<=430],['<=360',w=>w>0&&w<=360]].map(([range,fn])=>{const rows=result.probes.filter(x=>fn(x.actualViewWidth));return{range,covered:rows.length>0,widths:[...new Set(rows.map(x=>x.actualViewWidth))],sampleCount:rows.length,ariaTitlePresent:rows.every(x=>x.tabs.every(t=>t.aria&&t.title)),note:'实际DOM与accessible name原始记录；视觉完整验收由UI。'};});
}catch(e){result.fatal=String(e.stack||e);console.error(e);}finally{result.finishedAt=new Date().toISOString();save();c.close();}
