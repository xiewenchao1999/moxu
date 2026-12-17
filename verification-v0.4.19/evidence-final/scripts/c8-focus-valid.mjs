import { connect,saveJson,sleep,V_EXPR,setViewport } from "./cdp.mjs";
const c=await connect();const out={startedAt:new Date().toISOString(),cases:[],failures:[]};
const tabs=['plan','bible','threads','project'];
async function sample(tab,phase){return c.eval(`(()=>{const v=${V_EXPR},a=document.activeElement;return{tab:v.tab,phase:${JSON.stringify(phase)},width:v.contentEl.clientWidth,hasFocus:document.hasFocus(),pageDensity:v.contentEl.querySelector('.moxu-page')?.dataset.density,active:{tag:a?.tagName,density:a?.dataset?.density??null,text:a?.textContent?.trim().slice(0,40),connected:a?.isConnected},denseDisabled:v.contentEl.querySelector('.moxu-density [data-density=dense]')?.disabled}})()`,"sample")}
try{
 await c.send('Emulation.clearDeviceMetricsOverride');await sleep(300);
 await c.eval(`(async()=>{app.workspace.leftSplit?.collapse?.();app.workspace.rightSplit?.collapse?.();app.workspace.detachLeavesOfType('markdown');let leaf=app.workspace.getLeavesOfType('moxu-writing-view').find(l=>l.getRoot()===app.workspace.rootSplit&&l.view.contentEl.clientWidth>100);if(!leaf){leaf=app.workspace.getLeaf('tab');await leaf.setViewState({type:'moxu-writing-view',active:true});}await app.workspace.revealLeaf(leaf);return true})()`,"prepare");
 for(const tab of tabs){
  await setViewport(c,744,900);await sleep(600);
  await c.eval(`(()=>{const v=${V_EXPR};v.tab=${JSON.stringify(tab)};v.tabTouched=true;v.density='dense';v.render();return true})()`,"render");await sleep(400);
  const expr=`(()=>{const v=${V_EXPR};return [...v.contentEl.querySelectorAll('.moxu-density [data-density=dense]')].find(b=>b.getBoundingClientRect().width>0)})()`;
  await c.click(expr,"real dense click");await sleep(350);
  const before=await sample(tab,'before-700');
  await setViewport(c,424,900);
  const samples=[];for(const [delay,phase] of [[5,'after-5'],[30,'after-30'],[120,'after-120'],[800,'after-800']]){await sleep(delay);samples.push(await sample(tab,phase));}
  out.cases.push({tab,before,samples});
  if(before.active.density!=='dense')out.failures.push(`${tab}: 真实点击后 dense 未持焦 ${JSON.stringify(before)}`);
  if(samples.at(-1).active.tag==='BODY')out.failures.push(`${tab}: resize 后 BODY`);
  if(samples.at(-1).active.density!=='standard')out.failures.push(`${tab}: 未迁到 standard: ${samples.at(-1).active.tag}/${samples.at(-1).active.density}`);
  await c.screenshot(`/trae/shared/agv2_66ee9636ad1d683be58f5692a396b735129f688b/moxu-req-v2/build-v0.4.19/evidence-final/screenshots/c8-focus-valid-${tab}-380.png`);
 }
 out.passed=out.failures.length===0;
}catch(e){out.error=String(e.stack||e);out.failures.push(out.error)}
finally{out.finishedAt=new Date().toISOString();saveJson('c8-focus-valid.json',out);console.log(JSON.stringify({passed:out.passed,failures:out.failures,cases:out.cases.map(x=>({tab:x.tab,before:x.before.active,after:x.samples.map(s=>[s.phase,s.active.tag,s.active.density,s.hasFocus])}))},null,2));c.close()}
