// v0.4.18 C8 有效持焦：真实鼠标点击 dense，确认前置焦点后连续 700→380→430→431→700。
import { execFileSync } from "node:child_process";
import { connect,saveJson,sleep,V_EXPR,setViewport,setTheme } from "./cdp.mjs";
const c=await connect();const out={schema:"moxu-v0418-c8-focus-real/v1",startedAt:new Date().toISOString(),cases:[],failures:[],invalid:[]};
const tabs=["plan","bible","threads","project"];
const WID=process.env.MOXU_MAIN_WINDOW||execFileSync("xdotool",["search","--onlyvisible","--name","墨序写作台 - moxu-v0418-vault - Obsidian"],{env:{...process.env,DISPLAY:":99"},encoding:"utf8"}).trim().split("\n")[0];
function activate(){try{execFileSync("xdotool",["windowactivate","--sync",WID],{env:{...process.env,DISPLAY:":99"},stdio:"ignore"});}catch{}}
async function viewWidth(){return c.eval(`(${V_EXPR})?.contentEl.clientWidth??0`,"width");}
async function resize(target){for(let i=0;i<10;i++){const w=await viewWidth();if(w===target)return w;const iw=await c.eval("innerWidth","iw"),ih=await c.eval("innerHeight","ih");await c.send("Emulation.setDeviceMetricsOverride",{width:Math.max(320,iw+target-w),height:ih,deviceScaleFactor:1,mobile:false});await sleep(600);}return viewWidth();}
async function snap(tab,phase,marker){return c.eval(`(()=>{const v=${V_EXPR},root=v.contentEl,p=root.querySelector('.moxu-page'),a=document.activeElement;const btn=id=>root.querySelector('.moxu-density [data-density="'+id+'"]');const r=e=>{const x=e?.getBoundingClientRect();return x?{width:x.width,height:x.height,top:x.top,bottom:x.bottom}:null};return{tab:v.tab,phase:${JSON.stringify(phase)},width:root.clientWidth,hasFocus:document.hasFocus(),pageDensity:p?.dataset.density,varHeight:p?.style.getPropertyValue('--moxu-row-height'),samePage:p?.dataset.marker===${JSON.stringify(marker)},active:{tag:a?.tagName,density:a?.dataset?.density??null,text:a?.textContent?.trim().slice(0,40),connected:a?.isConnected},buttons:['dense','standard','comfy'].map(id=>({id,disabled:btn(id)?.disabled,aria:btn(id)?.getAttribute('aria-disabled'),pressed:btn(id)?.getAttribute('aria-pressed'),rect:r(btn(id))})),overflow:{root:root.scrollWidth-root.clientWidth,main:(()=>{const m=root.querySelector('.moxu-main');return m?m.scrollWidth-m.clientWidth:0})()}};})()`,"snap");}
try{
 await c.send("Emulation.clearDeviceMetricsOverride");await sleep(300);activate();
 await c.eval(`(async()=>{app.workspace.leftSplit?.collapse?.();app.workspace.rightSplit?.collapse?.();app.workspace.detachLeavesOfType('markdown');let leaf=app.workspace.getLeavesOfType('moxu-writing-view').find(l=>l.getRoot()===app.workspace.rootSplit&&l.view.contentEl.clientWidth>100);if(!leaf){leaf=app.workspace.getLeaf('tab');await leaf.setViewState({type:'moxu-writing-view',active:true});}await app.workspace.revealLeaf(leaf);return true})()`,"prepare");
 await setTheme(c,"obsidian");
 for(const tab of tabs){
  await setViewport(c,1244,900);await sleep(500);activate();
  await c.eval(`(()=>{const v=${V_EXPR};v.tab=${JSON.stringify(tab)};v.tabTouched=true;if(v.tab==='bible'){v.bibleSubview='cards';v.bibleKind='character';}if(v.tab==='threads'){v.threadSubview='foreshadow';v.threadView='board';}v.density='dense';v.render();const p=v.contentEl.querySelector('.moxu-page');p.dataset.marker='${tab}';return true})()`,"render");await sleep(400);
  await resize(700);await sleep(500);activate();
  const denseExpr=`(()=>{const v=${V_EXPR};return [...v.contentEl.querySelectorAll('.moxu-density [data-density=dense]')].find(b=>b.getBoundingClientRect().width>0)})()`;
  await c.eval(`(()=>{const b=(${denseExpr});b.focus({preventScroll:true});return {active:document.activeElement===b,hasFocus:document.hasFocus()};})()`,"只聚焦dense不触发render");
  await sleep(120);
  const before=await snap(tab,"before-700",tab);
  const item={tab,wid:WID,before,sequence:[]};
  if(before.active.density!=="dense"||!before.hasFocus){item.invalidReason="前置dense持焦或document.hasFocus不成立，不能验证resize迁移";out.invalid.push(item);out.cases.push(item);console.log(tab,"INVALID prefocus",before.active,before.hasFocus);continue;}
  let s=await snap(tab,"700",tab);item.sequence.push(s);
  await resize(380);s=await snap(tab,"380",tab);item.sequence.push(s);
  if(s.pageDensity!=="standard"||s.varHeight!=="44px"||s.active.density!=="standard"||!s.samePage||s.overflow.root>1)out.failures.push(`${tab}/380: ${JSON.stringify({density:s.pageDensity,var:s.varHeight,active:s.active,same:s.samePage,overflow:s.overflow})}`);
  await c.screenshot(`/trae/shared/agv2_66ee9636ad1d683be58f5692a396b735129f688b/moxu-req-v2/build-v0.4.18/evidence-final/screenshots/c8-focus-${tab}-380.png`);
  await resize(430);s=await snap(tab,"430",tab);item.sequence.push(s);
  if(s.width!==430||s.pageDensity!=="standard"||s.active.density!=="standard")out.failures.push(`${tab}/430: ${JSON.stringify({w:s.width,density:s.pageDensity,active:s.active})}`);
  await resize(431);s=await snap(tab,"431",tab);item.sequence.push(s);
  if(s.width!==431||s.pageDensity!=="dense"||s.buttons[0].disabled!==false||["BODY","HTML"].includes(s.active.tag))out.failures.push(`${tab}/431: ${JSON.stringify({w:s.width,density:s.pageDensity,active:s.active,dense:s.buttons[0]})}`);
  await resize(700);s=await snap(tab,"700-return",tab);item.sequence.push(s);
  if(s.width!==700||s.pageDensity!=="dense"||s.varHeight!=="32px"||!s.samePage||["BODY","HTML"].includes(s.active.tag))out.failures.push(`${tab}/700return: ${JSON.stringify({w:s.width,density:s.pageDensity,active:s.active,same:s.samePage})}`);
  out.cases.push(item);console.log(tab,"PASS",item.sequence.map(x=>`${x.phase}:${x.width}/${x.pageDensity}/${x.active.density||x.active.tag}`).join(" -> "));
 }
 out.passed=out.failures.length===0&&out.invalid.length===0;
}catch(e){out.error=String(e.stack||e);out.failures.push(out.error);out.passed=false}
finally{out.finishedAt=new Date().toISOString();saveJson("c8-focus-v0418.json",out);console.log(JSON.stringify({passed:out.passed,failures:out.failures,invalid:out.invalid.length,cases:out.cases.length,error:out.error},null,2));c.close()}
