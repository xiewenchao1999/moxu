import {open,saveJson,shot,sleep,V_EXPR,SIDEBAR_V_EXPR,setTheme,clearViewport} from './window-runtime.mjs';
import {execFileSync} from 'node:child_process';
const c=await open();const result={schema:'moxu-v0415-window-matrix/v1',startedAt:new Date().toISOString(),rows:[],viewportRows:[],uncovered:['OS Snap','F11 Fullscreen API','2560x1440','280-315 main panel','six-theme-full-page','complete sidebar/writing/modal/popout cartesian','frame-by-frame flicker proof']};
const ev=c.ev;
const WID=process.env.MOXU_OBSIDIAN_WINDOW||execFileSync('xdotool',['search','--onlyvisible','--name','moxu-v0418-vault - Obsidian'],{encoding:'utf8'}).trim().split('\n')[0];
const xdot=(...a)=>execFileSync('xdotool',a,{encoding:'utf8'}).trim();
const wmctrl=(...a)=>execFileSync('wmctrl',a,{encoding:'utf8'}).trim();
async function outer(width,height,state){
 try{wmctrl('-i','-r',WID,'-b','remove,maximized_vert,maximized_horz');await sleep(250);xdot('windowsize',WID,String(width),String(height));xdot('windowmove',WID,'0','0');xdot('windowactivate','--sync',WID);await sleep(750);}catch(e){result.windowError=String(e)}
}
async function measure(state,widthLabel,theme,tab,sidebar=false){
 return ev(`(()=>{
  const v=${V_EXPR},s=${SIDEBAR_V_EXPR};const root=v?.contentEl,main=root?.querySelector('.moxu-main');
  const rect=e=>{const r=e?.getBoundingClientRect();return r?{x:r.x,y:r.y,width:r.width,height:r.height,top:r.top,bottom:r.bottom}:null};
  return {state:${JSON.stringify(state)},widthLabel:${JSON.stringify(widthLabel)},theme:${JSON.stringify(theme)},tab:${JSON.stringify(tab)},sidebar:${JSON.stringify(sidebar)},outer:[outerWidth,outerHeight],screen:[screen.width,screen.height],dpr:devicePixelRatio,
   view:root?{clientWidth:root.clientWidth,clientHeight:root.clientHeight,rect:rect(root),scrollWidth:root.scrollWidth}:null,
   main:main?{clientWidth:main.clientWidth,clientHeight:main.clientHeight,scrollWidth:main.scrollWidth,scrollHeight:main.scrollHeight,scrollTop:main.scrollTop}:null,
   sidebarView:s?{clientWidth:s.contentEl.clientWidth,clientHeight:s.contentEl.clientHeight}:null,
   activeTab:v?.tab,density:v?.density,renderedDensity:v?.renderedDensity,
   overflow:!!(root&&(root.scrollWidth>root.clientWidth||(main&&main.scrollWidth>main.clientWidth))),docOverflow:document.documentElement.scrollWidth>document.documentElement.clientWidth,
   writingMode:!!app.plugins.plugins['moxu-writing'].isWritingMode(),active:{tag:document.activeElement?.tagName,cls:typeof document.activeElement?.className==='string'?document.activeElement.className:''}};
 })()`,'window measure');
}
async function prepareTab(tab){await ev(`(async()=>{const v=${V_EXPR};if(!v)throw new Error('no main view');if(app.plugins.plugins['moxu-writing'].isWritingMode())app.plugins.plugins['moxu-writing'].exitWritingMode();v.tab=${JSON.stringify(tab)};v.tabTouched=true;v.render();await new Promise(r=>setTimeout(r,250));return true})()`,'tab');}
try{
 await clearViewport(c);await setTheme(c,'obsidian');
 for(const [state,w,h] of [['initial',1024,800],['maximized',1364,1024],['half-left',682,962],['quarter',682,512]]){
  await outer(w,h,state);
  if(state==='maximized'){try{wmctrl('-i','-r',WID,'-b','add,maximized_vert,maximized_horz');await sleep(700)}catch{}}
  for(const theme of ['obsidian','moonstone']){
   await setTheme(c,theme);
   for(const tab of ['plan','bible','threads','project','write']){
    await prepareTab(tab);const row=await measure(state,'os-window',theme,tab,false);result.rows.push(row);
    if(row.overflow||row.docOverflow)result.failures=[...(result.failures||[]),`${state}/${theme}/${tab} overflow`];
   }
   await shot(c,`window-${state}-${theme}-write`);
  }
 }
 // 侧栏代表：半屏与1/4屏，明暗、写作页。
 await outer(682,962,'half-left');
 for(const h of [962,512]){
  await outer(682,h,h===512?'quarter':'half-left');
  await ev(`(async()=>{await app.plugins.plugins['moxu-writing'].openCompanion(false);const s=${SIDEBAR_V_EXPR};s.tab='write';s.render();return true})()`,'open sidebar');await sleep(500);
  for(const theme of ['obsidian','moonstone']){await setTheme(c,theme);const row=await measure(h===512?'quarter':'half-left','os-window',theme,'write',true);result.rows.push(row);await shot(c,`window-sidebar-${h}-${theme}`);}
 }
 // CDP 视口宽度补充（不是 OS 窗口）。
 for(const [w,h] of [[380,800],[700,900],[1100,900],[1600,1000]]){
  await c.send('Emulation.setDeviceMetricsOverride',{width:w,height:h,deviceScaleFactor:1,mobile:false});await sleep(500);
  for(const theme of ['obsidian','moonstone']){await setTheme(c,theme);for(const tab of ['plan','threads']){await prepareTab(tab);const row=await measure('cdp-viewport',`${w}x${h}`,theme,tab,false);result.viewportRows.push(row);}await shot(c,`viewport-${w}x${h}-${theme}-plan`);}
 }
 result.passed=true;
}catch(e){result.error=String(e.stack||e);result.passed=false;await shot(c,'window-ERROR')}
finally{
 result.finishedAt=new Date().toISOString();result.summary={osRows:result.rows.length,viewportRows:result.viewportRows.length,overflow:[...result.rows,...result.viewportRows].filter(r=>r.overflow||r.docOverflow).map(r=>({state:r.state,theme:r.theme,tab:r.tab,view:r.view,overflow:r.overflow,doc:r.docOverflow})),actualStates:result.rows.reduce((a,r)=>{const k=`${r.state}:${r.outer[0]}x${r.outer[1]}:view${r.view?.clientWidth}x${r.view?.clientHeight}`;a[k]=(a[k]||0)+1;return a},{})};
 await saveJson('window-matrix.json',result);console.log(JSON.stringify(result.summary,null,2));c.close();
}
