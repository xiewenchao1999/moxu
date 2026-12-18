// v0.4.19 C8：四页×明暗×focus/Enter，有效窗口焦点下连续 700→380→430→431→700。
import { execFileSync } from "node:child_process";
import { connect,saveJson,sleep,V_EXPR,setViewport,setTheme } from "./cdp.mjs";
const c=await connect();
const out={schema:"moxu-v0419-c8-focus-matrix/v1",startedAt:new Date().toISOString(),cases:[],failures:[],invalid:[]};
const tabs=["plan","bible","threads","project"];
const WID=process.env.MOXU_MAIN_WINDOW||execFileSync("xdotool",["search","--onlyvisible","--name","moxu-v0422-vault - Obsidian"],{env:{...process.env,DISPLAY:":99"},encoding:"utf8"}).trim().split("\n")[0];
const activate=()=>{try{execFileSync("xdotool",["windowactivate","--sync",WID],{env:{...process.env,DISPLAY:":99"},stdio:"ignore"});}catch{}};
async function width(){return c.eval(`(${V_EXPR})?.contentEl.clientWidth??0`,"width");}
async function resize(target){for(let i=0;i<12;i++){const w=await width();if(w===target)return w;const iw=await c.eval("innerWidth","iw"),ih=await c.eval("innerHeight","ih");await c.send("Emulation.setDeviceMetricsOverride",{width:Math.max(320,iw+target-w),height:ih,deviceScaleFactor:1,mobile:false});await sleep(600);}return width();}
async function snap(tab,theme,mode,phase,marker){return c.eval(`(()=>{const v=${V_EXPR},root=v.contentEl,p=root.querySelector('.moxu-page'),a=document.activeElement;const btn=id=>root.querySelector('.moxu-density [data-density="'+id+'"]');const r=e=>{const x=e?.getBoundingClientRect();return x?{width:x.width,height:x.height,top:x.top,bottom:x.bottom}:null};return{tab:v.tab,theme:${JSON.stringify(theme)},mode:${JSON.stringify(mode)},phase:${JSON.stringify(phase)},width:root.clientWidth,hasFocus:document.hasFocus(),pageDensity:p?.dataset.density,varHeight:p?.style.getPropertyValue('--moxu-row-height'),samePage:p?.dataset.marker===${JSON.stringify(marker)},active:{tag:a?.tagName,density:a?.dataset?.density??null,text:a?.textContent?.trim().slice(0,40),connected:a?.isConnected},buttons:['dense','standard','comfy'].map(id=>({id,disabled:btn(id)?.disabled,aria:btn(id)?.getAttribute('aria-disabled'),pressed:btn(id)?.getAttribute('aria-pressed'),rect:r(btn(id))})),overflow:{root:root.scrollWidth-root.clientWidth,main:(()=>{const m=root.querySelector('.moxu-main');return m?m.scrollWidth-m.clientWidth:0})()}};})()`,"snap");}
try{
 await c.send("Emulation.clearDeviceMetricsOverride");await sleep(300);activate();
 await c.eval(`(async()=>{app.workspace.leftSplit?.collapse?.();app.workspace.rightSplit?.collapse?.();app.workspace.detachLeavesOfType('markdown');let leaf=app.workspace.getLeavesOfType('moxu-writing-view').find(l=>l.getRoot()===app.workspace.rootSplit&&l.view.contentEl.clientWidth>100);if(!leaf){leaf=app.workspace.getLeaf('tab');await leaf.setViewState({type:'moxu-writing-view',active:true});}await app.workspace.revealLeaf(leaf);return true})()`,"prepare");
 const only=process.env.C8_ONLY_LABEL?process.env.C8_ONLY_LABEL.split(","):null;
 for(const theme of (process.env.C8_ONLY_THEME?[process.env.C8_ONLY_THEME]:["obsidian","moonstone"])){
  await setTheme(c,theme);
  for(const tab of tabs){
   for(const mode of (process.env.C8_ONLY_MODE?[process.env.C8_ONLY_MODE]:["focus","enter"])){
    if(only&&!only.includes(`${theme}/${tab}/${mode}`))continue;
    const label=`${theme}/${tab}/${mode}`;
    await setViewport(c,1244,900);await sleep(450);activate();
    await c.eval(`(()=>{const v=${V_EXPR};v.tab=${JSON.stringify(tab)};v.tabTouched=true;if(v.tab==='bible'){v.bibleSubview='cards';v.bibleKind='character';}if(v.tab==='threads'){v.threadSubview='foreshadow';v.threadView='board';}v.density='dense';v.render();const p=v.contentEl.querySelector('.moxu-page');p.dataset.marker=${JSON.stringify(label)};return true})()`,"render");await sleep(350);
    await resize(700);await sleep(450);activate();
    const denseExpr=`(()=>{const v=${V_EXPR};return [...v.contentEl.querySelectorAll('.moxu-density [data-density=dense]')].find(b=>b.getBoundingClientRect().width>0)})()`;
    // focus 模式只聚焦，不点击（点击当前 dense 会重绘）；Enter 模式用真实键盘激活，随后重新聚焦当前 dense 以建立等价前置。
    await c.eval(`(${denseExpr})?.focus({preventScroll:true})`,"focus dense");
    if(mode==="enter"){await c.key("Enter","Enter");await sleep(350);await c.eval(`(${denseExpr})?.focus({preventScroll:true})`,"refocus dense after Enter");}
    // Enter 选择密度会按既有设计 render；DOM 保留断言必须以激活后的当前 page 为基线。
    await c.eval(`(()=>{const p=(${V_EXPR}).contentEl.querySelector('.moxu-page');if(p)p.dataset.marker=${JSON.stringify(label)};return true})()`,"reset marker after activation");
    await sleep(120);
    const before=await snap(tab,theme,mode,"before-700",label);
    const item={label,wid:WID,before,sequence:[]};
    if(before.active.density!=="dense"||!before.hasFocus){item.invalidReason="前置dense持焦或document.hasFocus不成立";out.invalid.push(item);out.cases.push(item);console.log(label,"INVALID",before.active,before.hasFocus);continue;}
    for(const target of [700,380,430,431,700]){
     await resize(target);const phase=target===700&&item.sequence.length?"700-return":String(target);
     const s=await snap(tab,theme,mode,phase,label);item.sequence.push(s);
     if(!s.hasFocus)out.failures.push(`${label}/${phase}: document.hasFocus=false`);
     if(target<=430){
      if(s.pageDensity!=="standard"||s.varHeight!=="44px"||s.active.density!=="standard"||!s.samePage||s.overflow.root>1)out.failures.push(`${label}/${phase}: ${JSON.stringify({d:s.pageDensity,v:s.varHeight,a:s.active,same:s.samePage,of:s.overflow})}`);
     }else{
      if(s.pageDensity!=="dense"||s.varHeight!=="32px"||s.buttons[0].disabled!==false||!s.samePage||["BODY","HTML"].includes(s.active.tag)||s.overflow.root>1)out.failures.push(`${label}/${phase}: ${JSON.stringify({d:s.pageDensity,v:s.varHeight,a:s.active,same:s.samePage,dis:s.buttons[0].disabled,of:s.overflow})}`);
     }
    }
    await c.screenshot(`/trae/shared/agv2_66ee9636ad1d683be58f5692a396b735129f688b/moxu-req-v2/build-v0.4.22/evidence-final/screenshots/c8-${theme}-${tab}-${mode}-380.png`).catch(()=>{});
    out.cases.push(item);await saveJson("c8-focus-matrix-v0422.json",out);
    console.log(label,"DONE",item.sequence.map(x=>`${x.phase}:${x.width}/${x.pageDensity}/${x.active.density||x.active.tag}`).join(" -> "));
   }
  }
 }
 out.passed=out.failures.length===0&&out.invalid.length===0;
}catch(e){out.error=String(e.stack||e);out.failures.push(out.error);out.passed=false}
finally{out.finishedAt=new Date().toISOString();await saveJson("c8-focus-matrix-v0422.json",out);console.log(JSON.stringify({passed:out.passed,failures:out.failures.slice(0,30),failureCount:out.failures.length,invalid:out.invalid.length,cases:out.cases.length,error:out.error},null,2));c.close()}
