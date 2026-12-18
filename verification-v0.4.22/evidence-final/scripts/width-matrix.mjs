import { connect,saveJson,sleep,V_EXPR,setTheme } from "./cdp.mjs";
const c=await connect();const out={startedAt:new Date().toISOString(),rows:[],failures:[]};
try{
 await c.send("Emulation.clearDeviceMetricsOverride");await sleep(300);
 await c.eval(`(async()=>{app.workspace.leftSplit?.collapse?.();app.workspace.rightSplit?.collapse?.();app.workspace.detachLeavesOfType('markdown');let leaf=app.workspace.getLeavesOfType('moxu-writing-view').find(l=>l.getRoot()===app.workspace.rootSplit);if(!leaf){leaf=app.workspace.getLeaf('tab');await leaf.setViewState({type:'moxu-writing-view',active:true});}await app.workspace.revealLeaf(leaf);return true})()`,"唯一主区");
 for(const [w,h] of [[380,800],[700,900],[1100,900],[1600,1000]]){
  await c.send("Emulation.setDeviceMetricsOverride",{width:w,height:h,deviceScaleFactor:1,mobile:false});await sleep(650);
  for(const theme of ['obsidian','moonstone']){
   await setTheme(c,theme);
   for(const tab of ['plan','bible','threads','project','write']){
    await c.eval(`(()=>{const v=${V_EXPR};v.tab=${JSON.stringify(tab)};v.tabTouched=true;if(v.tab==='bible'){v.bibleSubview='cards';v.bibleKind='character';}if(v.tab==='threads'){v.threadSubview='foreshadow';v.threadView='board';}v.render();return true})()`,"render tab");await sleep(250);
    const row=await c.eval(`(()=>{const v=${V_EXPR},root=v.contentEl,main=root.querySelector('.moxu-main');const r=e=>{const x=e?.getBoundingClientRect();return x?{width:x.width,height:x.height,left:x.left,right:x.right}:null};return {requested:${w},theme:${JSON.stringify(theme)},tab:v.tab,inner:[innerWidth,innerHeight],view:{clientWidth:root.clientWidth,scrollWidth:root.scrollWidth,rect:r(root)},main:main?{clientWidth:main.clientWidth,scrollWidth:main.scrollWidth,rect:r(main)}:null,overflow:root.scrollWidth>root.clientWidth+1||(main&&main.scrollWidth>main.clientWidth+1),docOverflow:document.documentElement.scrollWidth>innerWidth+1,density:v.renderedDensity}})()`,"measure");
    out.rows.push(row);if(row.overflow||row.docOverflow)out.failures.push(`${w}/${theme}/${tab}: overflow ${JSON.stringify(row.view)}`);
   }
  }
 }
 out.passed=out.failures.length===0;
}catch(e){out.error=String(e.stack||e);out.passed=false}
finally{out.finishedAt=new Date().toISOString();saveJson("width-matrix.json",out);console.log(JSON.stringify({passed:out.passed,failures:out.failures,rows:out.rows.length,widths:[...new Set(out.rows.map(r=>r.view.clientWidth))]},null,2));c.close()}
