import { connect, sleep, actualInstalled, V_EXPR, saveJson } from "./cdp.mjs";
const c = await connect();
try {
  const trusted = await c.eval(`[...document.querySelectorAll('button')].some(b=>b.textContent.includes('信任仓库作者'))`, "检查信任对话框");
  if (trusted) await c.click(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('信任仓库作者'))`, "信任测试仓库并启用插件");
  await sleep(2500);
  const enabled = await c.eval(`(async()=>{ if(!app.plugins.plugins['moxu-writing']) await app.plugins.enablePluginAndSave('moxu-writing'); await new Promise(r=>setTimeout(r,1800)); return {enabled:!!app.plugins.plugins['moxu-writing'],commands:Object.keys(app.commands.commands).filter(x=>x.startsWith('moxu-writing')).length};})()`, "必要时启用墨序插件");
  await c.eval(`(async()=>{ app.commands.executeCommandById('moxu-writing:open-moxu'); await new Promise(r=>setTimeout(r,1800)); return true;})()`, "打开墨序工作台");
  const installed = await actualInstalled(c);
  const state = await c.eval(`(()=>{const v=${V_EXPR};return {enabled:!!app.plugins.plugins['moxu-writing'],view:v?{tab:v.tab,width:v.contentEl.clientWidth,height:v.contentEl.clientHeight,project:v.plugin?.currentProject?.title,chapters:v.plugin?.snapshot?.chapters?.length}:null,leaves:app.workspace.getLeavesOfType('moxu-writing-view').length}})()`, "读取插件与视图");
  saveJson("enabled-state.json", { enabled, installed, state });
  console.log(JSON.stringify({ enabled, installed, state }, null, 2));
} finally { c.close(); }
