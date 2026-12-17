// C8 同一页连续 resize：真实 CDP 视口变化 -> Obsidian 布局 -> ResizeObserver；不调用 syncWidth/render。
import { connect, saveJson, shot, sleep, V_EXPR, setTheme, assert } from "./cdp.mjs";
import { mdSnapshot, mdDiff, dataSnapshot, dataJsonKeys } from "./vault-hash.mjs";

const c = await connect();
const result = { schema: "moxu-v0417-c8-dynamic-real/v1", startedAt: new Date().toISOString(), samples: [], transitions: [], failures: [], notes: [] };
const selectors = { plan: ".moxu-plan-item", bible: ".moxu-bible-row", threads: ".moxu-thread-card", project: ".moxu-project-arc-row" };
let beforeHash, beforeData;

async function prepare() {
  await c.eval(`(async()=>{
    app.workspace.leftSplit?.collapse?.(); app.workspace.rightSplit?.collapse?.();
    app.workspace.detachLeavesOfType('markdown');
    let leaf=app.workspace.getLeavesOfType('moxu-writing-view').find(l=>l.getRoot()===app.workspace.rootSplit);
    if(!leaf){leaf=app.workspace.getLeaf('tab');await leaf.setViewState({type:'moxu-writing-view',active:true});}
    await app.workspace.revealLeaf(leaf);
    const v=leaf.view;v.tabTouched=true;v.planDetailOpen=false;v.outlineQuery='';v.outlineArcFilter='';v.multiSelect=false;
    v.density='dense';v.renderedDensity='dense';v.densitySyncKey=undefined;v.render();
    return true;
  })()`, "准备唯一主区 Moxu 视图");
  await c.send("Emulation.clearDeviceMetricsOverride");
  await sleep(500);
  await c.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  await sleep(800);
  await c.eval(`(async()=>{const p=app.plugins.plugins['moxu-writing'];await p.setViewPrefs({listDensity:'dense'});return true})()`, "设置 dense 偏好");
}

async function setTab(tab) {
  await c.eval(`(()=>{const v=${V_EXPR};v.tab=${JSON.stringify(tab)};v.tabTouched=true;if(${JSON.stringify(tab)}==='bible'){v.bibleSubview='cards';v.bibleKind='character';}if(${JSON.stringify(tab)}==='threads'){v.threadSubview='foreshadow';v.threadView='board';}v.planDetailOpen=false;v.render();return true})()`, `切到 ${tab}`);
  await sleep(350);
}

async function viewWidth() { return c.eval(`(${V_EXPR})?.contentEl.clientWidth??0`, "读取主区宽度"); }
async function resizeForView(target) {
  let current = await viewWidth();
  for (let i = 0; i < 12 && current !== target; i++) {
    const iw = await c.eval("innerWidth", "innerWidth");
    const ih = await c.eval("innerHeight", "innerHeight");
    await c.send("Emulation.setDeviceMetricsOverride", { width: Math.max(320, Math.round(iw + target - current)), height: ih, deviceScaleFactor: 1, mobile: false });
    await sleep(550);
    current = await viewWidth();
  }
  return current;
}

async function measure(tab, phase, target, marker) {
  const s = await c.eval(`(()=>{
    const v=${V_EXPR},root=v.contentEl,page=root.querySelector('.moxu-page'),row=root.querySelector(${JSON.stringify(selectors[tab])});
    const rect=e=>{const r=e?.getBoundingClientRect();return r?{x:r.x,y:r.y,top:r.top,right:r.right,bottom:r.bottom,left:r.left,width:r.width,height:r.height}:null};
    const cs=e=>e?getComputedStyle(e):null;
    const buttons=[...root.querySelectorAll('.moxu-density [data-density]')].map(b=>({density:b.dataset.density,disabled:b.disabled,ariaDisabled:b.getAttribute('aria-disabled'),pressed:b.getAttribute('aria-pressed'),title:b.title,display:cs(b).display,visibility:cs(b).visibility,rect:rect(b)}));
    const a=document.activeElement;
    const main=root.querySelector('.moxu-main');
    return {tab:v.tab,phase:${JSON.stringify(phase)},target:${target},requestedMarker:${JSON.stringify(marker)},width:root.clientWidth,height:root.clientHeight,inner:{w:innerWidth,h:innerHeight},density:v.density,renderedDensity:v.renderedDensity,pageDensity:page?.dataset.density,varHeight:page?.style.getPropertyValue('--moxu-row-height'),
      samePage:page?.dataset.testMarker===${JSON.stringify(marker?.page??null)},sameRow:row?.dataset.testRow===${JSON.stringify(marker?.row??null)},
      pageMarker:page?.dataset.testMarker??null,rowMarker:row?.dataset.testRow??null,
      row:row?{height:rect(row)?.height,minHeight:cs(row).minHeight,paddingTop:cs(row).paddingTop,paddingBottom:cs(row).paddingBottom,dataDensity:row.dataset.density,rect:rect(row),text:row.innerText.replace(/\\s+/g,' ').slice(0,140)}:null,
      buttons,control:(()=>{const ctl=root.querySelector('.moxu-density');return {display:cs(ctl)?.display,visibility:cs(ctl)?.visibility,rect:rect(ctl)}})(),
      overflow:{rootDelta:root.scrollWidth-root.clientWidth,mainDelta:main?main.scrollWidth-main.clientWidth:null,docDelta:document.documentElement.scrollWidth-document.documentElement.clientWidth,rootScrollWidth:root.scrollWidth,rootClientWidth:root.clientWidth},
      active:{tag:a?.tagName,density:a?.dataset?.density??null,cls:typeof a?.className==='string'?a.className:'',text:(a?.getAttribute?.('aria-label')||a?.textContent||'').trim().slice(0,100),connected:!!a?.isConnected,inView:!!a?.closest?.('.moxu-view'),rect:rect(a)},
      selected:v.selectedPaths?[...v.selectedPaths]:[],scrollTop:root.querySelector('.moxu-main')?.scrollTop??null};
  })()`, `C8 measure ${tab} ${phase}`);
  result.samples.push(s);
  return s;
}

function check(s, expected, opts = {}) {
  const narrow = s.width <= 430;
  assert(s.tab === opts.tab, `${s.phase}: tab changed ${s.tab}`, result.failures);
  assert(s.pageDensity === expected && s.renderedDensity === expected, `${s.phase}: density ${s.pageDensity}/${s.renderedDensity}, expected ${expected}`, result.failures);
  assert(s.varHeight === ({ dense: "32px", standard: "44px", comfy: "56px" })[expected], `${s.phase}: var ${s.varHeight}`, result.failures);
  if (s.row?.height != null) assert(Math.abs(s.row.height - ({ dense: 32, standard: 44, comfy: 56 })[expected]) <= 0.75, `${s.phase}: row height ${s.row.height}, expected ${expected}`, result.failures);
  assert(s.control.display !== "none" && s.control.visibility !== "hidden" && s.control.rect?.width > 0, `${s.phase}: density control hidden`, result.failures);
  for (const b of s.buttons) {
    if (b.density === "dense") assert(b.disabled === narrow && b.ariaDisabled === (narrow ? "true" : null), `${s.phase}: dense disabled=${b.disabled} aria=${b.ariaDisabled} at width=${s.width}`, result.failures);
    else assert(!b.disabled, `${s.phase}: ${b.density} incorrectly disabled`, result.failures);
    assert(b.pressed === String(b.density === expected), `${s.phase}: ${b.density} pressed=${b.pressed} expected ${b.density === expected}`, result.failures);
  }
  assert(s.overflow.rootDelta <= 1 && (s.overflow.mainDelta == null || s.overflow.mainDelta <= 1), `${s.phase}: horizontal overflow ${JSON.stringify(s.overflow)}`, result.failures);
  if (!opts.allowBody) assert(!["BODY", "HTML"].includes(s.active.tag) && s.active.connected, `${s.phase}: active focus ${s.active.tag}`, result.failures);
  if (opts.same) assert(s.samePage && s.sameRow, `${s.phase}: DOM was recreated page=${s.samePage} row=${s.sameRow}`, result.failures);
  if (opts.focusDenseMoved) assert(s.active.density === "standard", `${s.phase}: dense focus did not move to standard: ${s.active.tag}/${s.active.density}`, result.failures);
}

try {
  result.installed = await c.eval(`app.plugins.plugins['moxu-writing'].manifest.version`, "版本");
  await prepare(); await setTheme(c, "obsidian");
  beforeHash = mdSnapshot(); beforeData = dataSnapshot(); result.beforeDataKeys = dataJsonKeys().paths;
  for (const tab of ["plan", "bible", "threads", "project"]) {
    await setTab(tab);
    const wide = await resizeForView(1200);
    await sleep(500);
    const marker = await c.eval(`(()=>{const v=${V_EXPR};const p=v.contentEl.querySelector('.moxu-page'),r=v.contentEl.querySelector(${JSON.stringify(selectors[tab])});p.dataset.testMarker='page-${tab}';if(r)r.dataset.testRow='row-${tab}';return {page:p.dataset.testMarker,row:r?.dataset.testRow??null};})()`, "标记同一 DOM 节点");
    let s = await measure(tab, "wide-dense-before", 1200, marker); check(s, "dense", { tab, allowBody: true });
    // 焦点在 dense 上，缩到 380 后应局部迁移 standard；全程不切页。
    await c.eval(`(()=>{const v=${V_EXPR};v.contentEl.querySelector('.moxu-density [data-density=dense]')?.focus();return {hasFocus:document.hasFocus(),active:document.activeElement?.dataset?.density};})()`, "聚焦 dense");
    const focused = await measure(tab, "wide-dense-focused", 1200, marker);
    assert(focused.active.density === "dense", `${tab}: 前置 dense 聚焦失败 ${JSON.stringify(focused.active)}`, result.failures);
    await resizeForView(700); await sleep(650);
    const at700 = await measure(tab, "700-dense-focused-before-shrink", 700, marker); check(at700, "dense", { tab, same: true });
    await resizeForView(380); await sleep(700);
    s = await measure(tab, "resize-700-to-380", 380, marker); check(s, "standard", { tab, same: true, focusDenseMoved: true });
    await shot(c, `c8-dynamic-${tab}-380-dense-pref-dark`);
    // 标准/宽松必须可真实操作；点击会按既有设计重绘，不属于“跨430不重绘”断言。
    await c.click(`(()=>{const v=${V_EXPR};return [...v.contentEl.querySelectorAll('.moxu-density [data-density=standard]')].find(b=>b.getBoundingClientRect().width>0)})()`, `${tab} 窄屏 standard`);
    await sleep(350); s = await measure(tab, "click-standard", 380, null); check(s, "standard", { tab });
    await c.click(`(()=>{const v=${V_EXPR};return [...v.contentEl.querySelectorAll('.moxu-density [data-density=comfy]')].find(b=>b.getBoundingClientRect().width>0)})()`, `${tab} 窄屏 comfy`);
    await sleep(350); s = await measure(tab, "click-comfy", 380, null); check(s, "comfy", { tab });
    await shot(c, `c8-dynamic-${tab}-380-comfy-dark`);
    // 重新选 dense 偏好只能在宽屏；回 700 后必须恢复三档并可操作。
    await resizeForView(700); await sleep(650);
    s = await measure(tab, "return-700-comfy", 700, null); check(s, "comfy", { tab });
    await c.click(`(()=>{const v=${V_EXPR};return [...v.contentEl.querySelectorAll('.moxu-density [data-density=dense]')].find(b=>b.getBoundingClientRect().width>0)})()`, `${tab} 恢复 dense`);
    await sleep(350); s = await measure(tab, "return-700-dense", 700, null); check(s, "dense", { tab });
    await resizeForView(380); await sleep(650);
    await resizeForView(700); await sleep(650);
    s = await measure(tab, "380-to-700-dense", 700, null); check(s, "dense", { tab });
    result.transitions.push({ tab, wide, finalWidth: s.width, passed: true });
  }
  // 430/431 边界：plan 同一实例、dense 偏好，431->430->431 连续往返。
  await setTab("plan");
  for (const target of [431, 430, 431, 360, 430, 431]) {
    await resizeForView(target); await sleep(650);
    const s = await measure("plan", `boundary-${target}`, target, null);
    check(s, target <= 430 ? "standard" : "dense", { tab: "plan" });
    await shot(c, `c8-boundary-${target}-plan-dark`);
  }
  result.afterHash = mdSnapshot(); result.afterData = dataSnapshot(); result.mdDiff = mdDiff(beforeHash, result.afterHash);
  result.dataChanged = beforeData !== result.afterData;
  result.afterDataKeys = dataJsonKeys().paths;
  result.newDataKeys = result.afterDataKeys.filter(p => !result.beforeDataKeys.includes(p));
  assert(result.mdDiff.zeroDiff, `MD diff ${JSON.stringify(result.mdDiff)}`, result.failures);
  result.passed = result.failures.length === 0;
} catch (error) {
  result.error = String(error.stack || error); result.passed = false; result.failures.push(result.error);
  await shot(c, "c8-dynamic-ERROR");
} finally {
  result.finishedAt = new Date().toISOString();
  saveJson("c8-dynamic-real.json", result);
  console.log(JSON.stringify({ passed: result.passed, failures: result.failures.slice(0, 40), count: result.failures.length, samples: result.samples.length, mdZero: result.mdDiff?.zeroDiff, newDataKeys: result.newDataKeys }, null, 2));
  c.close();
}
