import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {connect,sleep,V_EXPR,setViewport,setTheme} from '/trae/shared/agv2_66ee9636ad1d683be58f5692a396b735129f688b/moxu-req-v2/build-v0.4.19/evidence-final/scripts/cdp.mjs';
const c=await connect(); const WID='41943044';
const x=(args)=>execFileSync('xdotool',args,{env:{...process.env,DISPLAY:':99'},encoding:'utf8'}).trim();
const activate=()=>x(['windowactivate','--sync',WID]);
const snap=phase=>c.eval(`(()=>{const a=document.activeElement,v=${V_EXPR};return{phase:${JSON.stringify(phase)},hasFocus:document.hasFocus(),width:v?.contentEl?.clientWidth,density:v?.density,renderedDensity:v?.renderedDensity,screen:{x:screenX,y:screenY,outerW:outerWidth,outerH:outerHeight,innerW:innerWidth,innerH:innerHeight},active:{tag:a?.tagName,density:a?.dataset?.density??null,text:(a?.textContent||'').trim().slice(0,30),connected:!!a?.isConnected}}})()`.replace('phase:""',`phase:${JSON.stringify(phase)}`),'native sample');
async function prepare(tab,theme,target,from){
 await setTheme(c,theme); await c.send('Emulation.clearDeviceMetricsOverride'); await sleep(300); activate();
 await c.eval(`(()=>{const v=${V_EXPR};v.tab=${JSON.stringify(tab)};v.tabTouched=true;if(v.tab==='threads'){v.threadSubview='foreshadow';v.threadView='board';}v.density=${JSON.stringify(from)};v.renderedDensity=${JSON.stringify(from)};v.render();return true})()`,'prepare');
 await sleep(350);
 let w=await c.eval(`(${V_EXPR}).contentEl.clientWidth`);
 for(let i=0;i<12&&w!==target;i++){const iw=await c.eval('innerWidth'),ih=await c.eval('innerHeight');await c.send('Emulation.setDeviceMetricsOverride',{width:Math.max(320,iw+target-w),height:ih,deviceScaleFactor:1,mobile:false});await sleep(550);w=await c.eval(`(${V_EXPR}).contentEl.clientWidth`);}
 activate(); await sleep(200); return w;
}
async function rect(id){return c.eval(`(()=>{const v=${V_EXPR},b=[...v.contentEl.querySelectorAll('.moxu-density [data-density="${id}"]')].find(x=>x.getBoundingClientRect().width>0),r=b.getBoundingClientRect();return{left:r.left,top:r.top,width:r.width,height:r.height,disabled:b.disabled}})()`,'rect');}
const out={startedAt:new Date().toISOString(),cases:[]};
// 原生鼠标：坐标需加上窗口屏幕原点与顶部 chrome 高度。
{
 const tc={label:'plan/700/native-xdotool-mouse',tab:'plan',theme:'obsidian',target:700,from:'dense',to:'standard'};
 tc.actualWidth=await prepare(tc.tab,tc.theme,tc.target,tc.from); const r=await rect(tc.to); const s=await snap('before');
 const topChrome=s.screen.outerH-s.screen.innerH;
 const X=Math.round(s.screen.x+r.left+r.width/2),Y=Math.round(s.screen.y+topChrome+r.top+r.height/2);
 tc.input={X,Y,topChrome,rect:r,screen:s.screen};
 x(['mousemove','--sync',String(X),String(Y)]); x(['click','1']);
 tc.samples=[await snap('after-native-click-0ms')]; for(const [ms,label] of [[30,'after-30ms'],[90,'after-120ms'],[680,'after-800ms']]){await sleep(ms);tc.samples.push(await snap(label));}
 await c.screenshot('/trae/shared/agv2_66ee9636ad1d683be58f5692a396b735129f688b/moxu-req-v2/build-v0.4.19/evidence-final/screenshots/c8-density-selection-body-plan700-native.png');
 out.cases.push(tc); console.log(tc.label,JSON.stringify(tc.samples.map(s=>({p:s.phase,has:s.hasFocus,d:s.density,a:s.active.tag,ad:s.active.density}))));
}
// 原生 Enter：CDP 只负责把目标按钮聚焦，按键由 X11 发送。
{
 const tc={label:'threads/700/native-xdotool-enter',tab:'threads',theme:'moonstone',target:700,from:'standard',to:'dense'};
 tc.actualWidth=await prepare(tc.tab,tc.theme,tc.target,tc.from);
 await c.eval(`(()=>{const v=${V_EXPR};const b=[...v.contentEl.querySelectorAll('.moxu-density [data-density="${tc.to}"]')].find(x=>x.getBoundingClientRect().width>0);b.focus({preventScroll:true});return true})()`,'focus enter target');
 activate(); await sleep(150); tc.before=await snap('before-native-enter');
 x(['key','Return']);
 tc.samples=[await snap('after-native-enter-0ms')]; for(const [ms,label] of [[30,'after-30ms'],[90,'after-120ms'],[680,'after-800ms']]){await sleep(ms);tc.samples.push(await snap(label));}
 await c.screenshot('/trae/shared/agv2_66ee9636ad1d683be58f5692a396b735129f688b/moxu-req-v2/build-v0.4.19/evidence-final/screenshots/c8-density-selection-body-threads-enter-native.png');
 out.cases.push(tc); console.log(tc.label,JSON.stringify(tc.samples.map(s=>({p:s.phase,has:s.hasFocus,d:s.density,a:s.active.tag,ad:s.active.density}))));
}
out.finishedAt=new Date().toISOString();
writeFileSync('/trae/shared/agv2_66ee9636ad1d683be58f5692a396b735129f688b/moxu-req-v2/build-v0.4.19/evidence-final/runtime/c8-density-selection-native-probe.json',JSON.stringify(out,null,2));
c.close();
