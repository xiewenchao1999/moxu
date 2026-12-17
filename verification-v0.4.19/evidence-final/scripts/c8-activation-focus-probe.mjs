import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {connect,sleep,V_EXPR,setViewport,setTheme} from '/trae/shared/agv2_66ee9636ad1d683be58f5692a396b735129f688b/moxu-req-v2/build-v0.4.19/evidence-final/scripts/cdp.mjs';
const c=await connect();
const WID='41943044';
const activate=()=>{try{execFileSync('xdotool',['windowactivate','--sync',WID],{env:{...process.env,DISPLAY:':99'},stdio:'ignore'});}catch(e){console.log('activate error',e.message)}};
const snap=phase=>c.eval(`(()=>{const a=document.activeElement,v=${V_EXPR};return{phase:${JSON.stringify('')},at:Math.round(performance.now()),hasFocus:document.hasFocus(),width:v?.contentEl?.clientWidth,tab:v?.tab,density:v?.density,rendered:v?.renderedDensity,active:{tag:a?.tagName,density:a?.dataset?.density??null,cls:typeof a?.className==='string'?a.className:'',text:(a?.textContent||'').trim().slice(0,30),connected:!!a?.isConnected}}})()`.replace('phase:""',`phase:${JSON.stringify(phase)}`),'activation focus sample');
const out={startedAt:new Date().toISOString(),cases:[]};
async function prepare(tab,theme,width,from){
 await setTheme(c,theme); await setViewport(c,width===380?380:1244,900); await sleep(300); activate();
 await c.eval(`(()=>{const v=${V_EXPR};v.tab=${JSON.stringify(tab)};v.tabTouched=true;if(v.tab==='bible'){v.bibleSubview='cards';v.bibleKind='character';}if(v.tab==='threads'){v.threadSubview='foreshadow';v.threadView='board';}v.density=${JSON.stringify(from)};v.renderedDensity=${JSON.stringify(from)};v.render();return true})()`,'prepare activation');
 await sleep(400); activate(); await sleep(150);
}
async function point(id){return c.eval(`(()=>{const v=${V_EXPR},b=[...v.contentEl.querySelectorAll('.moxu-density [data-density="${id}"]')].find(x=>x.getBoundingClientRect().width>0),r=b.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2,disabled:b.disabled,rect:{x:r.x,y:r.y,width:r.width,height:r.height},hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.outerHTML.slice(0,160)}})()`,'target point');}
const cases=[
 {label:'plan-700-dense-to-standard-mouse',tab:'plan',theme:'obsidian',width:700,from:'dense',to:'standard',mode:'mouse'},
 {label:'plan-380-standard-to-comfy-mouse',tab:'plan',theme:'obsidian',width:380,from:'standard',to:'comfy',mode:'mouse'},
 {label:'threads-700-standard-to-dense-enter',tab:'threads',theme:'moonstone',width:700,from:'standard',to:'dense',mode:'enter'},
 {label:'bible-380-standard-to-comfy-enter',tab:'bible',theme:'obsidian',width:380,from:'standard',to:'comfy',mode:'enter'},
 {label:'plan-700-dense-to-standard-mouse-repeat',tab:'plan',theme:'obsidian',width:700,from:'dense',to:'standard',mode:'mouse'}
];
for(const tc of cases){
 await prepare(tc.tab,tc.theme,tc.width,tc.from);
 const p=await point(tc.to);
 const item={...tc,point:p,samples:[]};
 if(tc.mode==='mouse'){
  await c.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:p.x,y:p.y});
  await c.send('Input.dispatchMouseEvent',{type:'mousePressed',x:p.x,y:p.y,button:'left',buttons:1,clickCount:1});
  item.samples.push(await snap('after-mousedown-before-release'));
  await c.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x,y:p.y,button:'left',buttons:0,clickCount:1});
  item.samples.push(await snap('after-release-0ms'));
 }else{
  await c.eval(`(()=>{const v=${V_EXPR};const b=[...v.contentEl.querySelectorAll('.moxu-density [data-density="${tc.to}"]')].find(x=>x.getBoundingClientRect().width>0);b.focus({preventScroll:true});return true})()`,'focus before Enter');
  item.samples.push(await snap('before-enter'));
  await c.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});
  await c.send('Input.dispatchKeyEvent',{type:'char',text:'\r',unmodifiedText:'\r',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});
  await c.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});
  item.samples.push(await snap('after-enter-0ms'));
 }
 for(const ms of [30,120,800]){await sleep(ms===30?30:ms===120?90:680);item.samples.push(await snap(`after-${ms}ms`));}
 out.cases.push(item);
 console.log(tc.label,JSON.stringify(item.samples.map(s=>({phase:s.phase,has:s.hasFocus,w:s.width,d:s.density,r:s.rendered,a:s.active.tag,ad:s.active.density}))));
}
out.finishedAt=new Date().toISOString();
writeFileSync('/tmp/c8-activation-focus-probe.json',JSON.stringify(out,null,2));
c.close();
