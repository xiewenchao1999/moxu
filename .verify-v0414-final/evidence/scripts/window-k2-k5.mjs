// 真实 X11 窗口 + Obsidian 明暗 + K2/K5 容器断点测量。
import { connect,sleep } from './cdp.mjs';
import { execFileSync } from 'node:child_process';
import { writeFileSync,mkdirSync } from 'node:fs';
const c=await connect();
const OUT='/tmp/moxu-v0414-final/evidence/runtime';
const SHOTS='/tmp/moxu-v0414-final/evidence/screenshots/window-matrix';mkdirSync(SHOTS,{recursive:true});
const result={schema:'moxu-v0414-window-k2-k5/v1',startedAt:new Date().toISOString(),screen:[1364,1024],rows:[],breakpoints:[],uncovered:['OS Snap','2560x1440','280-315','six-theme-full-page','complete-sidebar-writing-modal-popout-cartesian','F11 Fullscreen API','frame-by-frame flicker proof']};
const ev=(e,l)=>c.eval(e,l);
const save=()=>writeFileSync(`${OUT}/window-k2-k5.json`,JSON.stringify(result,null,2));
const WID=execFileSync('xdotool',['search','--name','vault - Obsidian 1.15.1'],{encoding:'utf8'}).trim().split('\n')[0];
const xdot=(...a)=>execFileSync('xdotool',a,{encoding:'utf8'}).trim();
const wmctrl=(...a)=>execFileSync('wmctrl',a,{encoding:'utf8'}).trim();
function geometry(){const o=Object.fromEntries(xdot('getwindowgeometry','--shell',WID).split('\n').filter(Boolean).map(l=>{const[k,v]=l.split('=');return[k,/^\d+$/.test(v)?Number(v):v]}));return o;}
async function activate(){await ev(`(async()=>{await app.commands.executeCommandById('moxu-writing:open-moxu');await new Promise(r=>setTimeout(r,350));return true})()`,'activate');}
async function theme(t){await ev(`(async()=>{app.vault.setConfig('theme',${JSON.stringify(t)});await new Promise(r=>setTimeout(r,450));return app.vault.getConfig('theme')})()`,'theme');await sleep(450);}
async function tab(name){await activate();await c.click(`(() => {const v=[...document.querySelectorAll('.moxu-view')].filter(x=>x.clientWidth>0&&x.querySelector('.moxu-tab')).sort((a,b)=>b.clientWidth-a.clientWidth)[0];return [...v.querySelectorAll('.moxu-tab')].find(b=>b.dataset.tab===${JSON.stringify(name)}&&b.offsetParent)})()`,'tab');await sleep(350);}
async function measure(id,state,themeName,tabName){
 const row=await ev(`(() => {const all=[...document.querySelectorAll('.moxu-view')].filter(v=>v.clientWidth>0&&v.querySelector('.moxu-tab'));const v=all.sort((a,b)=>b.clientWidth-a.clientWidth)[0];if(!v)return{id:${JSON.stringify(id)},error:'no visible view'};const main=v.querySelector('.moxu-main'),page=v.querySelector('.moxu-page'),tabs=v.querySelector('.moxu-tabs');const r=v.getBoundingClientRect();const tabsInfo=[...v.querySelectorAll('.moxu-tabs:not(.is-companion-tabs) > .moxu-tab, .moxu-tabs:not(.is-companion-tabs) > [role=tab]')].filter(b=>b.dataset.tab).map(b=>{const cs=getComputedStyle(b),label=b.querySelector('.moxu-tab-label'),icon=b.querySelector('.moxu-icon'),count=b.querySelector('.moxu-count'),lr=label?.getBoundingClientRect(),ir=icon?.getBoundingClientRect(),cr=count?.getBoundingClientRect();return{tab:b.dataset.tab,text:b.textContent.trim(),aria:b.getAttribute('aria-label'),title:b.title,selected:b.getAttribute('aria-selected'),tabIndex:b.tabIndex,label:label?{text:label.textContent,display:getComputedStyle(label).display,width:lr?.width,height:lr?.height,fontSize:getComputedStyle(label).fontSize}:null,icon:icon?{display:getComputedStyle(icon).display,width:ir?.width,height:ir?.height}:null,count:count?{text:count.textContent,display:getComputedStyle(count).display,width:cr?.width,height:cr?.height}:null,buttonWidth:b.getBoundingClientRect().width,overflow:b.scrollWidth>b.clientWidth};});return{id:${JSON.stringify(id)},state:${JSON.stringify(state)},theme:${JSON.stringify(themeName)},requestedTab:${JSON.stringify(tabName)},at:new Date().toISOString(),outer:{inner:[innerWidth,innerHeight],screen:[screen.width,screen.height],dpr:devicePixelRatio},view:{w:v.clientWidth,h:v.clientHeight,rect:[r.x,r.y,r.width,r.height]},doc:{scrollWidth:document.documentElement.scrollWidth,clientWidth:document.documentElement.clientWidth},main:{scrollWidth:main?.scrollWidth,clientWidth:main?.clientWidth,scrollTop:main?.scrollTop},page:{scrollWidth:page?.scrollWidth,clientWidth:page?.clientWidth},tabs:{scrollWidth:tabs?.scrollWidth,clientWidth:tabs?.clientWidth,height:tabs?.getBoundingClientRect().height},activeTab:v.querySelector('.moxu-tab.is-active')?.dataset.tab,tabsInfo};})()`,'measure');
 row.window=geometry();result.rows.push(row);save();
 await c.screenshot(`${SHOTS}/${id}-${tabName}-${themeName}.png`).catch(()=>{});
 console.log(id,tabName,themeName,'view',row.view?.w,row.view?.h,'outer',row.window?.WIDTH,row.window?.HEIGHT,'overflow',row.doc?row.doc.scrollWidth-row.doc.clientWidth:null);
 return row;
}
async function resize(state,w,h,max=false){
 wmctrl('-i','-r',WID,'-b','remove,maximized_vert,maximized_horz');await sleep(350);
 xdot('windowsize',WID,String(w),String(h));xdot('windowmove',WID,'0','0');xdot('windowactivate','--sync',WID);await sleep(800);
 if(max){xdot('key','--window',WID,'alt+F10');await sleep(800);} 
 await activate();
}
async function setSidebars(collapse){await ev(`(() => {if(${JSON.stringify(collapse)}){app.workspace.leftSplit?.collapse?.();app.workspace.rightSplit?.collapse?.();}else{app.workspace.leftSplit?.expand?.();app.workspace.rightSplit?.expand?.();}return true})()`,'sidebars');await sleep(600);}

try{
 result.initial=geometry();
 await setSidebars(true);
 // 初始/最大/半屏/四分之一，明暗五页（初始只规划，其他五页）。
 const states=[
  {id:'S0-initial',state:'initial',w:1364,h:962,max:false,tabs:['write','plan','bible','threads','project']},
  {id:'S3-max',state:'maximized',w:1364,h:962,max:true,tabs:['write','plan','bible','threads','project']},
  {id:'S1-half',state:'half-left',w:682,h:962,max:false,tabs:['write','plan','bible','threads','project']},
  {id:'S2-quarter',state:'quarter',w:682,h:512,max:false,tabs:['write','plan','bible','threads','project']},
  {id:'W1100',state:'width',w:1100,h:900,max:false,tabs:['plan']},
  {id:'W700',state:'width',w:700,h:900,max:false,tabs:['plan']},
  {id:'W380',state:'width',w:380,h:800,max:false,tabs:['plan']},
 ];
 for(const s of states){
  await resize(s.state,s.w,s.h,s.max);
  for(const th of ['obsidian','moonstone']){
   await theme(th);
   for(const t of s.tabs){await tab(t);await measure(`${s.id}-${th}`,s.state,th,t);}
  }
 }
 // K2/K5：通过外窗宽度做两向跨越；若面板宽没有落在目标点，记录实际值，不注入CSS。
 const widths=[701,700,561,560,431,430,361,360];
 for(const w of widths){
  await resize('breakpoint',w,900,false);await theme('obsidian');await tab('plan');
  const row=await measure(`K-${w}`,'breakpoint','obsidian','plan');
  result.breakpoints.push({requestedOuterWidth:w,actualViewWidth:row.view?.w,tabsInfo:row.tabsInfo,window:row.window,at:row.at});
 }
 // 反向顺序再测一次。
 for(const w of [360,361,430,431,560,561,700,701]){
  await resize('breakpoint-reverse',w,900,false);await tab('plan');
  const row=await measure(`K-rev-${w}`,'breakpoint-reverse','obsidian','plan');
  result.breakpoints.push({requestedOuterWidth:w,direction:'reverse',actualViewWidth:row.view?.w,tabsInfo:row.tabsInfo,window:row.window,at:row.at});
 }
 // S1/S2同宽同结构比较。
 const s1=result.rows.find(r=>r.id==='S1-half-obsidian-plan');
 const s2=result.rows.find(r=>r.id==='S2-quarter-obsidian-plan');
 result.s1s2={sameViewWidth:s1?.view?.w===s2?.view?.w,s1:s1?.view,s2:s2?.view,sameTabStructure:JSON.stringify(s1?.tabsInfo?.map(x=>({tab:x.tab,label:x.label?.display,icon:x.icon?.display,count:x.count?.display})))===JSON.stringify(s2?.tabsInfo?.map(x=>({tab:x.tab,label:x.label?.display,icon:x.icon?.display,count:x.count?.display})))};
 // 按实际面板宽评价 K5；无法达到的档位记为未验证。
 const groups=[['>=701',w=>w>=701],['561-700',w=>w>=561&&w<=700],['431-560',w=>w>=431&&w<=560],['361-430',w=>w>=361&&w<=430],['<=360',w=>w>0&&w<=360]];
 result.k5=groups.map(([range,pred])=>{const samples=result.breakpoints.filter(x=>pred(x.actualViewWidth||0));return{range,sampleCount:samples.length,widths:[...new Set(samples.map(x=>x.actualViewWidth))],covered:samples.length>0,note:samples.length?'只证明实际到达的宽度与当前DOM；完整视觉验收由UI判定。':'未到达该面板档，不得记为通过。'};});
 result.k2={note:'两向原始结构签名均保存；只有实际跨过目标面板断点且前后状态完整才可由测试记为执行完成。',pairs:['700↔701','560↔561','430↔431','360↔361'],breakpointCount:result.breakpoints.length};
}catch(e){result.fatal=String(e.stack||e);console.error('FATAL',result.fatal);}finally{result.finishedAt=new Date().toISOString();save();c.close();}
