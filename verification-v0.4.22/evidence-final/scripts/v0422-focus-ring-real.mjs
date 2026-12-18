// v0.4.22 真实 Obsidian 1.15.1：默认/Minimal/Baseline 明暗 × 四页 × 700/380 焦点环与鼠标误显。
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
const out = { schema: "moxu-v0422-focus-ring-real/v1", startedAt: new Date().toISOString(), cases: [], failures: [], notes: [] };
const beforeMd = mdSnapshot();
const beforeKeys = dataJsonKeys().paths;
const themes = [
  { key: "default-dark", cssTheme: "", mode: "obsidian" },
  { key: "default-light", cssTheme: "", mode: "moonstone" },
  { key: "minimal-dark", cssTheme: "Minimal", mode: "obsidian" },
  { key: "minimal-light", cssTheme: "Minimal", mode: "moonstone" },
  { key: "baseline-dark", cssTheme: "Baseline", mode: "obsidian" },
  { key: "baseline-light", cssTheme: "Baseline", mode: "moonstone" },
];
const tabs = ["plan", "bible", "threads", "project"];
const widths = [700, 380];

const pressTab = async (shift = false) => {
  const mod = shift ? 8 : 0;
  await c.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9, modifiers: mod });
  await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9, modifiers: mod });
  await sleep(90);
};
const pressEnter = async () => {
  await c.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await c.send("Input.dispatchKeyEvent", { type: "char", text: "\r", unmodifiedText: "\r", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await sleep(350);
};
const mouseClick = async (x, y) => {
  await c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await c.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
  await c.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
  await sleep(300);
};
const styleExpr = (targetExpr) => `(()=>{
  const v=${V_EXPR}, root=v.contentEl, el=${targetExpr};
  if(!el) return null;
  const cs=getComputedStyle(el), r=el.getBoundingClientRect();
  const rect=e=>{const b=e?.getBoundingClientRect();return b?{x:+b.x.toFixed(2),y:+b.y.toFixed(2),w:+b.width.toFixed(2),h:+b.height.toFixed(2),right:+b.right.toFixed(2),bottom:+b.bottom.toFixed(2)}:null};
  const probe=document.createElement('span');probe.style.color='var(--moxu-ring-color, #3b82f6)';probe.style.display='none';root.appendChild(probe);const tokenColor=getComputedStyle(probe).color;probe.remove();
  let bg='rgba(0, 0, 0, 0)',p=el;while(p){const b=getComputedStyle(p).backgroundColor;if(b&&b!=='rgba(0, 0, 0, 0)'&&b!=='transparent'){bg=b;break;}p=p.parentElement;}
  const clips=[];p=el.parentElement;while(p&&p!==document.documentElement){const s=getComputedStyle(p);if(['hidden','auto','scroll','clip'].includes(s.overflowX)||['hidden','auto','scroll','clip'].includes(s.overflowY)){const b=p.getBoundingClientRect();clips.push({cls:String(p.className).slice(0,80),overflowX:s.overflowX,overflowY:s.overflowY,rect:rect(p)});}p=p.parentElement;}
  const clipped=clips.some(c=>r.right>c.rect.right+1||r.x<c.rect.x-1||r.bottom>c.rect.bottom+1||r.y<c.rect.y-1);
  const group=el.closest('.moxu-segmented');
  const groupButtons=group?[...group.querySelectorAll('.moxu-segment')].map(b=>({d:b.dataset.density??null,text:(b.textContent||'').trim(),rect:rect(b),visible:b.getBoundingClientRect().width>0&&b.getBoundingClientRect().height>0,disabled:b.disabled,pressed:b.getAttribute('aria-pressed')})):[];
  const groupRect=group?rect(group):null;
  const groupAllVisible=groupButtons.every(b=>b.visible&&b.rect.x>=groupRect.x-1&&b.rect.right<=groupRect.right+1&&b.rect.y>=groupRect.y-1&&b.rect.bottom<=groupRect.bottom+1);
  const rs=getComputedStyle(root), bs=getComputedStyle(document.body);
  return {tag:el.tagName,cls:String(el.className).slice(0,100),text:(el.textContent||'').trim().slice(0,40),density:el.dataset.density??null,rect:rect(el),
    active:{tag:document.activeElement?.tagName,cls:String(document.activeElement?.className).slice(0,80),density:document.activeElement?.dataset?.density??null,isTarget:document.activeElement===el,hasFocus:document.hasFocus()},
    matchesFocusVisible:el.matches(':focus-visible'),matchesFocus:el.matches(':focus'),disabled:!!el.disabled,pressed:el.getAttribute('aria-pressed'),
    outlineStyle:cs.outlineStyle,outlineWidth:cs.outlineWidth,outlineColor:cs.outlineColor,outlineOffset:cs.outlineOffset,boxShadow:cs.boxShadow,
    tokenColor,oldFocusToken:rs.getPropertyValue('--background-modifier-border-focus'),textAccent:rs.getPropertyValue('--text-accent'),textNormal:rs.getPropertyValue('--text-normal'),
    theme:app.customCss.theme||'default',cssTheme:app.vault.getConfig('cssTheme'),bodyDark:document.body.classList.contains('theme-dark'),bg,
    groupRect,groupButtons,groupAllVisible,clips,clipped};
})()`;

async function applyTheme(t) {
  await c.eval(`(async()=>{app.customCss.setTheme(${JSON.stringify(t.cssTheme)});app.vault.setConfig('theme',${JSON.stringify(t.mode)});await new Promise(r=>setTimeout(r,1200));return {theme:app.customCss.theme||'default',cssTheme:app.vault.getConfig('cssTheme'),dark:document.body.classList.contains('theme-dark')}})()`, `theme ${t.key}`);
  await sleep(300);
}
async function resetView(tab, width) {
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
    v.density='standard'; v.renderedDensity='standard'; v.render();
    await new Promise(r=>setTimeout(r,600)); return {w:v.contentEl.clientWidth};
  })()`, `reset ${tab}/${width}`);
  xd("windowsize", WID, String(width + 44), "800"); activate(); await sleep(550);
  return c.eval(`(${V_EXPR})?.contentEl?.clientWidth`, "view width");
}
async function tabToTarget(selector, index = 0) {
  const info = await c.eval(`(()=>{const v=${V_EXPR},root=v.contentEl;const els=[...root.querySelectorAll('button,select,input,textarea,a[href],summary,[tabindex]')].filter(e=>{const r=e.getBoundingClientRect(),cs=getComputedStyle(e);return r.width>0&&r.height>0&&cs.visibility!=='hidden'&&cs.display!=='none'&&e.tabIndex>=0&&!e.disabled;});const targets=[...root.querySelectorAll(${JSON.stringify(selector)})].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&!e.disabled;});const target=targets[${index}];const ti=els.indexOf(target);const prev=ti>0?els[ti-1]:null;if(prev)prev.focus();else document.body.focus();return {target:!!target,prev:prev?{tag:prev.tagName,cls:String(prev.className).slice(0,60)}:null,ti};})()`, "locate previous focusable");
  await pressTab();
  return info;
}

try {
  closeSettings();
  await c.eval(`app.plugins.plugins['moxu-writing'].settings.autoOpenCompanion=false`, "disable auto companion");
  for (const t of themes) {
    await applyTheme(t);
    for (const tab of tabs) {
      for (const width of widths) {
        const label = `${t.key}/${tab}/${width}`;
        const actualWidth = await resetView(tab, width);
        const row = { label, themeKey: t.key, cssTheme: t.cssTheme, mode: t.mode, tab, width, actualWidth, density: [], mouse: {}, failures: [] };
        const groupInfo = await c.eval(`(()=>{const v=${V_EXPR},root=v.contentEl;const g=root.querySelector('.moxu-density');if(!g)return null;const r=g.getBoundingClientRect();return{rect:{x:r.x,y:r.y,w:r.width,h:r.height},buttons:[...g.querySelectorAll('.moxu-segment')].map(b=>{const br=b.getBoundingClientRect();return{d:b.dataset.density,text:b.textContent,pressed:b.getAttribute('aria-pressed'),disabled:b.disabled,rect:{x:br.x,y:br.y,w:br.width,h:br.height},visible:br.width>0&&br.height>0}})}})()`, "density group");
        row.densityGroup = groupInfo;
        if (!groupInfo) { row.failures.push("missing density group"); out.failures.push(`${label}: missing density group`); out.cases.push(row); continue; }
        for (const b of groupInfo.buttons) if (!b.visible) row.failures.push(`density ${b.d} not visible`);
        const densityButtons = await c.eval(`(()=>{const v=${V_EXPR};return [...v.contentEl.querySelectorAll('.moxu-density .moxu-segment')].map((b,i)=>({i,d:b.dataset.density,disabled:b.disabled,visible:b.getBoundingClientRect().width>0}))})()`, "density buttons");
        for (const b of densityButtons) {
          if (b.disabled || !b.visible) continue;
          const enabledIndex = densityButtons.filter(x => !x.disabled && x.visible).findIndex(x => x.i === b.i);
          await tabToTarget('.moxu-density .moxu-segment:not(:disabled)', enabledIndex);
          const st = await c.eval(styleExpr(`root.querySelectorAll('.moxu-density .moxu-segment:not(:disabled)')[${enabledIndex}]`), `tab density ${b.d}`);
          const entry = { mode: "tab", ...st };
          if (st && st.active.isTarget) {
            await pressEnter();
            const after = await c.eval(styleExpr(`root.querySelectorAll('.moxu-density .moxu-segment:not(:disabled)')[${enabledIndex}]`), `after enter ${b.d}`);
            entry.afterEnter = after;
          }
          row.density.push(entry);
          const ringOk = st && st.outlineStyle !== "none" && st.outlineWidth === "2px" && st.outlineColor === st.tokenColor && st.outlineOffset === "-2px" && !st.clipped;
          if (!ringOk) row.failures.push(`tab density ${b.d} ring ${JSON.stringify({style:st?.outlineStyle,width:st?.outlineWidth,color:st?.outlineColor,token:st?.tokenColor,offset:st?.outlineOffset,clipped:st?.clipped,active:st?.active})}`);
          if (st && st.active.isTarget !== true) row.failures.push(`tab density ${b.d} not focused ${JSON.stringify(st.active)}`);
          if (entry.afterEnter && (entry.afterEnter.outlineStyle === "none" || entry.afterEnter.outlineWidth !== "2px" || entry.afterEnter.outlineColor !== entry.afterEnter.tokenColor || !entry.afterEnter.matchesFocusVisible || !entry.afterEnter.active.isTarget)) row.failures.push(`enter density ${b.d} ring ${JSON.stringify({style:entry.afterEnter.outlineStyle,width:entry.afterEnter.outlineWidth,color:entry.afterEnter.outlineColor,fv:entry.afterEnter.matchesFocusVisible,active:entry.afterEnter.active})}`);
          await c.eval(`(()=>{const v=${V_EXPR};v.density='standard';v.renderedDensity='standard';v.render();return true})()`, "restore standard");
          await sleep(250);
        }
        // 鼠标点击密度标准：应不误显（matchesFocusVisible=false 且 outline none）
        const stdPt = await c.eval(`(()=>{const v=${V_EXPR};const b=v.contentEl.querySelector('.moxu-density [data-density="standard"]');if(!b)return null;const r=b.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`, "standard point");
        if (!stdPt) { row.failures.push("mouse missing density standard"); out.failures.push(`${label}: ${row.failures.join("; ")}`); out.cases.push(row); continue; }
        await mouseClick(stdPt.x, stdPt.y);
        const mouseSt = await c.eval(styleExpr(`root.querySelector('.moxu-density [data-density="standard"]')`), "mouse density standard");
        row.mouse = { point: stdPt, afterClick: mouseSt };
        if (!mouseSt || mouseSt.matchesFocusVisible || mouseSt.outlineStyle !== "none") {
          row.failures.push(`mouse density ring shown ${JSON.stringify({fv:mouseSt?.matchesFocusVisible,outline:mouseSt?.outlineStyle,width:mouseSt?.outlineWidth,active:mouseSt?.active})}`);
        }
        // 鼠标点击相邻激活分段（若存在）：应落新按钮且不误显
        const adjSeg = await c.eval(`(()=>{const v=${V_EXPR};const b=[...v.contentEl.querySelectorAll('.moxu-segment[tabindex="0"]')].find(x=>!x.closest('.moxu-density')&&!x.closest('details:not([open])')&&x.offsetParent);if(!b)return null;const r=b.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2,text:(b.textContent||'').trim()}})()`, "adjacent active segment");
        if (adjSeg) {
          await mouseClick(adjSeg.x, adjSeg.y);
          const adjSt = await c.eval(styleExpr(`document.activeElement`), "mouse adjacent segment");
          row.mouse.adjacentSegment = { point: adjSeg, afterClick: adjSt };
          if (!adjSt || ["BODY","HTML"].includes(adjSt.active.tag) || adjSt.matchesFocusVisible || adjSt.outlineStyle !== "none") {
            row.failures.push(`mouse adjacent segment ${adjSeg.text} ${JSON.stringify({active:adjSt?.active,fv:adjSt?.matchesFocusVisible,outline:adjSt?.outlineStyle})}`);
          }
        }
        // 点击空白清除
        const blank = await c.eval(`(()=>{const v=${V_EXPR},root=v.contentEl,main=root.querySelector('.moxu-main')||root;const r=main.getBoundingClientRect();for(let y=r.bottom-8;y>r.top+20;y-=25){for(let x=r.left+8;x<r.right-8;x+=25){const e=document.elementFromPoint(x,y);if(e&&(e===main||e===root||!e.closest('button,select,input,textarea,a,summary,[tabindex]')))return{x,y};}}return{x:r.left+5,y:r.bottom-5};})()`, "blank point");
        await mouseClick(blank.x, blank.y);
        const clearSt = await c.eval(styleExpr(`root.querySelector('.moxu-density [data-density="standard"]')`), "after blank click");
        row.mouse.afterBlank = clearSt && { point: blank, outlineStyle: clearSt.outlineStyle, outlineWidth: clearSt.outlineWidth, active: clearSt.active };
        if (row.failures.length) out.failures.push(`${label}: ${row.failures.join("; ")}`);
        out.cases.push(row);
        await saveJson("v0422-focus-ring-real.json", out);
        console.log(label, `w=${actualWidth}`, `density=${row.density.length}`, `failures=${row.failures.length}`);
      }
    }
  }
  out.afterMd = mdSnapshot(); out.mdDiff = mdDiff(beforeMd, out.afterMd); out.afterKeys = dataJsonKeys().paths; out.newDataKeys = out.afterKeys.filter(p => !beforeKeys.includes(p));
  if (!out.mdDiff.zeroDiff) out.failures.push(`MD diff ${JSON.stringify(out.mdDiff)}`);
  if (out.newDataKeys.length) out.failures.push(`new data keys ${out.newDataKeys.join(",")}`);
  out.passed = out.failures.length === 0;
} catch (e) { out.error = String(e.stack || e); out.failures.push(out.error); out.passed = false; }
finally {
  out.finishedAt = new Date().toISOString();
  await saveJson("v0422-focus-ring-real.json", out);
  console.log(JSON.stringify({ passed: out.passed, cases: out.cases.length, failures: out.failures.length, failureSamples: out.failures.slice(0, 10), mdZero: out.mdDiff?.zeroDiff, newKeys: out.newDataKeys, error: out.error }, null, 2));
  c.close();
}
