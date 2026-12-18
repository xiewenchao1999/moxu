// v0.4.22 真实 Obsidian：相邻分段 Enter/方向键/鼠标焦点与核对视图工具栏/分段保留。
import { execFileSync } from "node:child_process";
import { connect, saveJson, sleep, V_EXPR } from "./cdp.mjs";
import { mdSnapshot, mdDiff, dataJsonKeys } from "./vault-hash.mjs";

const c = await connect();
const env = { ...process.env, DISPLAY: ":99" };
const xd = (...a) => execFileSync("xdotool", a, { env, encoding: "utf8" }).trim();
const WID = (() => {
  const ids = xd("search", "--onlyvisible", "--name", "moxu-v0422-vault - Obsidian").split("\n").filter(Boolean);
  for (const id of ids) { try { const name = xd("getwindowname", id); if (!name.startsWith("设置")) return id; } catch {} }
  return ids[0];
})();
const activate = () => { try { xd("windowactivate", "--sync", WID); } catch {} };
const closeSettings = () => { try { const ids = xd("search", "--onlyvisible", "--name", "设置 - .*Obsidian").split("\n").filter(Boolean); for (const id of ids) xd("windowclose", id); } catch {} };
const out = { schema: "moxu-v0422-segment-focus-real/v1", startedAt: new Date().toISOString(), enterCases: [], arrowCases: [], mouseCases: [], failures: [] };
const beforeMd = mdSnapshot();
const beforeKeys = dataJsonKeys().paths;

const pressTab = async (shift = false) => {
  const mod = shift ? 8 : 0;
  await c.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9, modifiers: mod });
  await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9, modifiers: mod });
  await sleep(80);
};
const pressKey = async (key, vk, mod = 0, wait = 350) => {
  await c.send("Input.dispatchKeyEvent", { type: "keyDown", key, code: key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mod });
  if (key === "Enter") await c.send("Input.dispatchKeyEvent", { type: "char", text: "\r", unmodifiedText: "\r", key, code: key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await c.send("Input.dispatchKeyEvent", { type: "keyUp", key, code: key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mod });
  await sleep(wait);
};
const mouseClick = async (x, y) => {
  await c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await c.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
  await c.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
  await sleep(350);
};
const stateExpr = `(()=>{const v=${V_EXPR},root=v.contentEl,a=document.activeElement,cs=a?getComputedStyle(a):null;const segs=[...root.querySelectorAll('.moxu-toolbar .moxu-segmented [data-subview], .moxu-bible-controls .moxu-segmented [data-subview], .moxu-toolbar [data-thread-view]')].filter(b=>b.getBoundingClientRect().width>0).map(b=>({text:(b.textContent||'').trim(),active:b.classList.contains('is-active'),tabindex:b.getAttribute('tabindex'),fv:b.matches(':focus-visible'),outline:getComputedStyle(b).outlineStyle}));return{active:{tag:a?.tagName,cls:String(a?.className).slice(0,80),text:(a?.textContent||'').trim().slice(0,30),fv:a?.matches(':focus-visible'),focus:a?.matches(':focus'),outline:cs?.outlineStyle,w:cs?.outlineWidth,c:cs?.outlineColor,offset:cs?.outlineOffset},bibleSub:v.bibleSubview,threadSub:v.threadSubview,threadView:v.threadView,hasFocus:document.hasFocus(),toolbar:!!root.querySelector('.moxu-toolbar'),checksHost:!!root.querySelector('.moxu-checks-host'),segs,modal:document.querySelectorAll('.modal-container .modal').length}})()`;

async function setTheme(mode) {
  await c.eval(`(async()=>{app.customCss.setTheme('');app.vault.setConfig('theme',${JSON.stringify(mode)});await new Promise(r=>setTimeout(r,900));return {cssTheme:app.vault.getConfig('cssTheme'),dark:document.body.classList.contains('theme-dark')}})()`, `theme ${mode}`);
  await sleep(250);
}
async function reset(tab, width = 700) {
  await c.eval(`(async()=>{
    app.workspace.rightSplit?.collapse?.(); app.workspace.leftSplit?.collapse?.();
    const root=app.workspace.rootSplit; while(root.children.length>1)root.children[root.children.length-1].detach?.(); if(root.children[0])root.children[0].containerEl.style.flex='';
    for(const l of app.workspace.getLeavesOfType('markdown')){if(l.getRoot()===root)l.detach();}
    let leaf=app.workspace.getLeavesOfType('moxu-writing-view').find(l=>l.getRoot()===root);
    if(!leaf){leaf=app.workspace.getLeaf('tab');await leaf.setViewState({type:'moxu-writing-view',active:true});}
    await app.workspace.revealLeaf(leaf); app.workspace.setActiveLeaf(leaf,{focus:true});
    const v=leaf.view; v.tab=${JSON.stringify(tab)}; v.tabTouched=true;
    if(v.tab==='bible'){v.bibleSubview='cards';v.bibleKind='character';}
    if(v.tab==='threads'){v.threadSubview='foreshadow';v.threadView='board';}
    v.render(); await new Promise(r=>setTimeout(r,500)); return {w:v.contentEl.clientWidth};
  })()`, `reset ${tab}/${width}`);
  xd("windowsize", WID, String(width + 44), "800"); activate(); await sleep(500);
}
async function focusActiveTab() {
  await c.eval(`(()=>{const v=${V_EXPR};const t=v.contentEl.querySelector('.moxu-segmented [role="tab"][tabindex="0"], .moxu-segmented [tabindex="0"].moxu-segment:not([data-density])');if(t)t.focus();return t?.textContent?.trim();})()`, "focus active tab");
  await sleep(120);
}
async function tabToActiveTab() {
  const info = await c.eval(`(()=>{const v=${V_EXPR},root=v.contentEl;const els=[...root.querySelectorAll('button,select,input,textarea,a[href],summary,[tabindex]')].filter(e=>{const r=e.getBoundingClientRect(),cs=getComputedStyle(e);return r.width>0&&r.height>0&&cs.visibility!=='hidden'&&cs.display!=='none'&&e.tabIndex>=0&&!e.disabled;});const t=[...root.querySelectorAll('.moxu-segmented [role="tab"][tabindex="0"]')].find(b=>!b.closest('.moxu-density'));const i=els.indexOf(t);if(i>0)els[i-1].focus();else document.body.focus();return {ti:i,text:t?.textContent?.trim()};})()`, "prev active tab");
  await pressTab();
  return info;
}

try {
  closeSettings();
  await c.eval(`app.plugins.plugins['moxu-writing'].settings.autoOpenCompanion=false`, "disable auto companion");
  // 8 组 Enter：2 主题 × bible/threads × 激活页签 / 方向键后的页签
  for (const mode of ["obsidian", "moonstone"]) {
    await setTheme(mode);
    for (const tab of ["bible", "threads"]) {
      // active tab via real Tab + Enter
      await reset(tab);
      await tabToActiveTab();
      const before = await c.eval(stateExpr, "before active enter");
      await pressKey("Enter", 13, 0, 450);
      const after = await c.eval(stateExpr, "after active enter");
      const row = { label: `${mode}/${tab}/active-tab`, before, after, pass: before.active.fv && before.active.outline === "solid" && after.active.tag === "BUTTON" && after.active.text === before.active.text && after.active.fv && after.active.outline === "solid" };
      if (!row.pass) out.failures.push(`${row.label}: before=${JSON.stringify(before.active)} after=${JSON.stringify(after.active)}`);
      out.enterCases.push(row);
      // inactive tab via ArrowRight + Enter
      await reset(tab);
      await focusActiveTab();
      await pressKey("ArrowRight", 39, 0, 350);
      const before2 = await c.eval(stateExpr, "before arrow enter");
      await pressKey("Enter", 13, 0, 450);
      const after2 = await c.eval(stateExpr, "after arrow enter");
      const row2 = { label: `${mode}/${tab}/inactive-tab-arrow`, before: before2, after: after2, pass: before2.active.tag === "BUTTON" && before2.active.fv && before2.active.outline === "solid" && after2.active.tag === "BUTTON" && after2.active.text === before2.active.text && after2.active.fv && after2.active.outline === "solid" };
      if (!row2.pass) out.failures.push(`${row2.label}: before=${JSON.stringify(before2.active)} after=${JSON.stringify(after2.active)}`);
      out.enterCases.push(row2);
    }
  }
  // 4 组 threads 伏笔→变化→核对方向键：2 主题 × 700/380
  for (const mode of ["obsidian", "moonstone"]) {
    await setTheme(mode);
    for (const width of [700, 380]) {
      await reset("threads", width);
      await focusActiveTab();
      await pressKey("ArrowRight", 39, 0, 350);
      const step1 = await c.eval(stateExpr, "after arrow 1");
      await pressKey("ArrowRight", 39, 0, 450);
      const step2 = await c.eval(stateExpr, "after arrow 2 checks");
      const segTexts = step2.segs.map(s => s.text);
      const hasThree = ["伏笔2", "变化3", "核对3"].every(t => segTexts.includes(t));
      const pass = step1.active.tag === "BUTTON" && step1.active.text.startsWith("变化") && step2.active.tag === "BUTTON" && step2.active.text.startsWith("核对") && step2.active.fv && step2.active.outline === "solid" && step2.toolbar && step2.checksHost && hasThree && step2.threadSub === "checks";
      const row = { label: `${mode}/threads/700->${width}/arrow-to-checks`, width, step1, step2, hasThree, pass };
      if (!pass) out.failures.push(`${row.label}: step1=${JSON.stringify(step1.active)} step2=${JSON.stringify(step2.active)} toolbar=${step2.toolbar} checksHost=${step2.checksHost} segs=${JSON.stringify(segTexts)} sub=${step2.threadSub}`);
      out.arrowCases.push(row);
    }
  }
  // 鼠标点击焦点：bible 出场表、threads 核对3，明暗各一次
  for (const mode of ["obsidian", "moonstone"]) {
    await setTheme(mode);
    for (const [tab, targetText] of [["bible", "出场表"], ["threads", "核对3"]]) {
      await reset(tab);
      const pt = await c.eval(`(()=>{const v=${V_EXPR};const b=[...v.contentEl.querySelectorAll('.moxu-segmented [role="tab"], .moxu-segmented .moxu-segment')].find(x=>(x.textContent||'').trim()===${JSON.stringify(targetText)}&&!x.closest('.moxu-density')&&!x.closest('details:not([open])'));if(!b)return null;const r=b.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`, `mouse target ${targetText}`);
      if (!pt) { out.failures.push(`${mode}/${tab}/mouse ${targetText}: missing`); continue; }
      await mouseClick(pt.x, pt.y);
      const after = await c.eval(stateExpr, "after mouse segment");
      const pass = after.active.tag === "BUTTON" && after.active.text === targetText && !after.active.fv && after.active.outline === "none" && (tab !== "threads" || (after.toolbar && after.checksHost && ["伏笔2", "变化3", "核对3"].every(t => after.segs.map(s => s.text).includes(t))));
      const row = { label: `${mode}/${tab}/mouse/${targetText}`, point: pt, after, pass };
      if (!pass) out.failures.push(`${row.label}: active=${JSON.stringify(after.active)} toolbar=${after.toolbar} checksHost=${after.checksHost} segs=${JSON.stringify(after.segs.map(s => s.text))}`);
      out.mouseCases.push(row);
    }
  }
  out.afterMd = mdSnapshot(); out.mdDiff = mdDiff(beforeMd, out.afterMd); out.afterKeys = dataJsonKeys().paths; out.newDataKeys = out.afterKeys.filter(p => !beforeKeys.includes(p));
  if (!out.mdDiff.zeroDiff) out.failures.push(`MD diff ${JSON.stringify(out.mdDiff)}`);
  if (out.newDataKeys.length) out.failures.push(`new data keys ${out.newDataKeys.join(",")}`);
  out.passed = out.failures.length === 0;
} catch (e) { out.error = String(e.stack || e); out.failures.push(out.error); out.passed = false; }
finally {
  out.finishedAt = new Date().toISOString();
  await saveJson("v0422-segment-focus-real.json", out);
  console.log(JSON.stringify({ passed: out.passed, enter: out.enterCases.map(x => ({ label: x.label, pass: x.pass, before: x.before?.active?.tag + '/' + x.before?.active?.text, after: x.after?.active?.tag + '/' + x.after?.active?.text })), arrow: out.arrowCases.map(x => ({ label: x.label, pass: x.pass, after: x.step2?.active?.tag + '/' + x.step2?.active?.text, toolbar: x.step2?.toolbar, checksHost: x.step2?.checksHost, segs: x.step2?.segs?.map(s => s.text) })), mouse: out.mouseCases.map(x => ({ label: x.label, pass: x.pass, after: x.after?.active?.tag + '/' + x.after?.active?.text, fv: x.after?.active?.fv, outline: x.after?.active?.outline })), failures: out.failures, mdZero: out.mdDiff?.zeroDiff, newKeys: out.newDataKeys, error: out.error }, null, 2));
  c.close();
}
