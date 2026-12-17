import { connect, actualInstalled, V_EXPR, saveJson, shot } from "./cdp.mjs";
const c = await connect();
try {
  const installed = await actualInstalled(c);
  const appState = await c.eval(`(() => ({
    ready: app.workspace.layoutReady,
    pluginEnabled: !!app.plugins.plugins['moxu-writing'],
    leaves: app.workspace.getLeavesOfType('moxu-writing-view').map(l=>({width:l.view?.contentEl?.clientWidth,sidebar:l.view?.isSidebarView?.(),tab:l.view?.tab})),
    view: (()=>{const v=${V_EXPR};return v?{tab:v.tab,width:v.contentEl.clientWidth,height:v.contentEl.clientHeight,project:v.plugin?.currentProject?.title??null,chapters:v.plugin?.snapshot?.chapters?.length}:null})(),
    active: document.activeElement?.tagName,
    errors: window.__moxuErrors??null,
    viewport:{w:innerWidth,h:innerHeight,outerW:outerWidth,outerH:outerHeight}
  }))()`, "读取初始应用状态");
  saveJson("initial-probe.json", { installed, appState });
  console.log(JSON.stringify({ installed, appState }, null, 2));
  await shot(c, "00-initial");
} finally { c.close(); }
