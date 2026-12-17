// v0.4.20 侧栏窄宽诊断：实际拖动右/左 split，记录 169px 附近 .moxu-main 溢出子节点与可达性。
import { execFileSync } from "node:child_process";
import { connect, saveJson, sleep, V_EXPR, SIDEBAR_V_EXPR, setTheme } from "./cdp.mjs";
const c=await connect();
const WID=process.env.MOXU_MAIN_WINDOW||execFileSync("xdotool",["search","--onlyvisible","--name","moxu-v0420-vault - Obsidian"],{env:{...process.env,DISPLAY:":99"},encoding:"utf8"}).trim().split("\n")[0];
const activate=()=>{try{execFileSync("xdotool",["windowactivate","--sync",WID],{env:{...process.env,DISPLAY:":99"},stdio:"ignore"});}catch{}};
const out={startedAt:new Date().toISOString(),rows:[],failures:[],notes:[]};

async function inspect(label,theme){
 return c.eval(`(()=>{
  const s=${SIDEBAR_V_EXPR};if(!s)return{missing:true,label:${JSON.stringify(label)}};
  const root=s.contentEl,main=root.querySelector('.moxu-main');
  const rect=e=>{const r=e?.getBoundingClientRect();return r?{x:Math.round(r.x*10)/10,y:Math.round(r.y*10)/10,w:Math.round(r.width*10)/10,h:Math.round(r.height*10)/10,right:Math.round(r.right*10)/10}:null};
  const all=[...root.querySelectorAll('*')];
  const overflow=all.map(e=>{const r=e.getBoundingClientRect();return{tag:e.tagName,cls:typeof e.className==='string'?e.className.slice(0,160):'',text:(e.getAttribute('aria-label')||e.textContent||'').trim().replace(/\\s+/g,' ').slice(0,80),clientWidth:e.clientWidth,scrollWidth:e.scrollWidth,rect:rect(e),overflowX:getComputedStyle(e).overflowX,minWidth:getComputedStyle(e).minWidth,whiteSpace:getComputedStyle(e).whiteSpace,flexWrap:getComputedStyle(e).flexWrap}}).filter(x=>x.rect?.w>0&&(x.scrollWidth>x.clientWidth+2||x.rect.right>(main?.getBoundingClientRect().right??0)+2)).sort((a,b)=>(b.rect.right-a.rect.right)||(b.scrollWidth-b.clientWidth)-(a.scrollWidth-a.clientWidth)).slice(0,35);
  const controls=[...root.querySelectorAll('button,input,select,a,[tabindex="0"]')].filter(e=>{const r=e.getBoundingClientRect(),cs=getComputedStyle(e),mr=main?.getBoundingClientRect();return r.width>0&&r.height>0&&cs.visibility!=='hidden'}).map(e=>{const r=e.getBoundingClientRect(),mr=main?.getBoundingClientRect();return{tag:e.tagName,text:(e.getAttribute('aria-label')||e.textContent||'').trim().replace(/\\s+/g,' ').slice(0,50),rect:rect(e),rightClipped:!!mr&&r.right>mr.right+2,leftClipped:!!mr&&r.left<mr.left-2}});
  return{label:${JSON.stringify(label)},theme:${JSON.stringify(theme)},width:root.clientWidth,root:{clientWidth:root.clientWidth,scrollWidth:root.scrollWidth,rect:rect(root)},main:main?{clientWidth:main.clientWidth,scrollWidth:main.scrollWidth,rect:rect(main),overflowX:getComputedStyle(main).overflowX}:null,tab:s.tab,controlsClipped:controls.filter(x=>x.rightClipped||x.leftClipped).slice(0,30),controlsTotal:controls.length,overflow};
 })()`,"sidebar overflow inspect");
}

try{
 await c.send("Emulation.clearDeviceMetricsOverride");await sleep(300);activate();
 await c.eval(`(async()=>{app.workspace.leftSplit?.collapse?.();app.workspace.rightSplit?.collapse?.();await app.plugins.plugins['moxu-writing'].openCompanion(false);const s=${SIDEBAR_V_EXPR};s.tab='write';s.tabTouched=true;s.render();return true})()`,"open sidebar write");
 await sleep(700);
 // 尝试通过 workspace split 的公开内部尺寸把侧栏压到约 169px；若 API 不存在则保留实际宽度并报告。
 const resize=await c.eval(`(()=>{const leaves=app.workspace.getLeavesOfType('moxu-writing-view');const side=leaves.find(l=>l.view?.isSidebarView?.());let root=side?.parent;const chain=[];for(let i=0;root&&i<8;i++){chain.push({cls:root.containerEl?.className,width:root.containerEl?.clientWidth,hasSetSize:typeof root.setSize==='function',hasSetDimension:typeof root.setDimension==='function'});root=root.parent;}return chain;})()`,"inspect sidebar split");
 out.resizeChain=resize;
 for(const theme of ["obsidian","moonstone"]){
  await setTheme(c,theme);
  // 先记录当前窄栏，再逐层尝试把含侧栏的 split 设为 169。
  const attempted=await c.eval(`(()=>{const side=${SIDEBAR_V_EXPR};let leaf=app.workspace.getLeavesOfType('moxu-writing-view').find(l=>l.view===side);let node=leaf?.parent;const attempts=[];for(let i=0;node&&i<5;i++){try{if(typeof node.setSize==='function'){node.setSize(169);attempts.push('setSize:'+i);}if(typeof node.setDimension==='function'){node.setDimension({width:169,height:node.containerEl?.clientHeight});attempts.push('setDimension:'+i);}}catch(e){attempts.push('error:'+i+':'+e.message)}node=node.parent;}return attempts;})()`,"try sidebar 169");
  await sleep(700);
  const row=await inspect(`${theme}-after-resize`,theme);row.attempted=attempted;out.rows.push(row);
  await c.screenshot(`/trae/shared/agv2_66ee9636ad1d683be58f5692a396b735129f688b/moxu-req-v2/build-v0.4.20/evidence-final/screenshots/sidebar-overflow-${theme}-v0420.png`);
  console.log(theme,{width:row.width,main:row.main,clipped:row.controlsClipped?.length,overflow:row.overflow?.slice(0,5).map(x=>({tag:x.tag,cls:x.cls,right:x.rect?.right,sw:x.scrollWidth,cw:x.clientWidth}))});
 }
 out.passed=true; // 诊断脚本不以发现溢出为执行失败；产品结论由报告按具体裁切/可达性判定。
}catch(e){out.error=String(e.stack||e);out.passed=false;}
finally{out.finishedAt=new Date().toISOString();await saveJson("sidebar-overflow-v0420.json",out);c.close();}
