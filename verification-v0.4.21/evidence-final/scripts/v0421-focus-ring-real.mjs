// v0.4.21 真实 Obsidian 1.15.1：density/分段焦点环 700/380 × 明暗 × 四页，Tab/Enter/鼠标。
import { execFileSync } from "node:child_process";
import { connect, saveJson, sleep, V_EXPR, setTheme } from "./cdp.mjs";
import { mdSnapshot, mdDiff, dataJsonKeys } from "./vault-hash.mjs";

const c = await connect();
const env = { ...process.env, DISPLAY: ":99" };
const xd = (...a) => execFileSync("xdotool", a, { env, encoding: "utf8" }).trim();
const WID = xd("search", "--onlyvisible", "--name", "moxu-v0421-vault - Obsidian").split("\n")[0];
const activate = () => { try { xd("windowactivate", "--sync", WID); } catch {} };
const closeSettings = () => { try { const ids = xd("search", "--onlyvisible", "--name", "设置 - .*Obsidian").split("\n").filter(Boolean); for (const id of ids) xd("windowclose", id); } catch {} };
const out = { schema: "moxu-v0421-focus-ring-real/v1", startedAt: new Date().toISOString(), cases: [], failures: [], notes: [], mouseRingObservations: [] };
const beforeMd = mdSnapshot();
const beforeKeys = dataJsonKeys().paths;
const tabs = ["plan", "bible", "threads", "project"];
const themes = ["obsidian", "moonstone"];
const widths = [700, 380];

const pressTab = async (shift=false) => {
  const mod = shift ? 8 : 0;
  await c.send("Input.dispatchKeyEvent", { type:"keyDown", key:"Tab", code:"Tab", windowsVirtualKeyCode:9, nativeVirtualKeyCode:9, modifiers:mod });
  await c.send("Input.dispatchKeyEvent", { type:"keyUp", key:"Tab", code:"Tab", windowsVirtualKeyCode:9, nativeVirtualKeyCode:9, modifiers:mod });
  await sleep(90);
};
const pressEnter = async () => {
  await c.send("Input.dispatchKeyEvent", { type:"keyDown", key:"Enter", code:"Enter", windowsVirtualKeyCode:13, nativeVirtualKeyCode:13 });
  await c.send("Input.dispatchKeyEvent", { type:"char", text:"\r", unmodifiedText:"\r", key:"Enter", code:"Enter", windowsVirtualKeyCode:13, nativeVirtualKeyCode:13 });
  await c.send("Input.dispatchKeyEvent", { type:"keyUp", key:"Enter", code:"Enter", windowsVirtualKeyCode:13, nativeVirtualKeyCode:13 });
  await sleep(350);
};
const mouseClick = async (x, y) => {
  await c.send("Input.dispatchMouseEvent", { type:"mouseMoved", x, y });
  await c.send("Input.dispatchMouseEvent", { type:"mousePressed", x, y, button:"left", buttons:1, clickCount:1 });
  await c.send("Input.dispatchMouseEvent", { type:"mouseReleased", x, y, button:"left", buttons:0, clickCount:1 });
  await sleep(300);
};
const styleExpr = (targetExpr) => `(()=>{
  const v=${V_EXPR}, root=v.contentEl, el=${targetExpr};
  if(!el) return null;
  const cs=getComputedStyle(el), r=el.getBoundingClientRect();
  const rect=e=>{const b=e?.getBoundingClientRect();return b?{x:+b.x.toFixed(2),y:+b.y.toFixed(2),w:+b.width.toFixed(2),h:+b.height.toFixed(2),right:+b.right.toFixed(2),bottom:+b.bottom.toFixed(2)}:null};
  // 解析主题 focus 令牌为实际颜色
  let tokenColor=''; const probe=document.createElement('span'); probe.style.color='var(--moxu-ring-color, var(--background-modifier-border-focus))'; probe.style.display='none'; root.appendChild(probe); tokenColor=getComputedStyle(probe).color; probe.remove();
  // 有效背景（向上找非透明背景）
  let bg='rgba(0, 0, 0, 0)', p=el; while(p){const b=getComputedStyle(p).backgroundColor; if(b && b!=='rgba(0, 0, 0, 0)' && b!=='transparent'){bg=b;break;} p=p.parentElement;}
  // 横向/纵向裁切祖先
  const clips=[]; p=el.parentElement; while(p && p!==document.documentElement){const s=getComputedStyle(p); if(['hidden','auto','scroll','clip'].includes(s.overflowX)||['hidden','auto','scroll','clip'].includes(s.overflowY)){const b=p.getBoundingClientRect();clips.push({cls:String(p.className).slice(0,80),overflowX:s.overflowX,overflowY:s.overflowY,rect:rect(p)});} p=p.parentElement;}
  const clipped=clips.some(c=>r.right>c.rect.right+1||r.x<c.rect.x-1||r.bottom>c.rect.bottom+1||r.y<c.rect.y-1);
  const group=el.closest('.moxu-segmented');
  const groupButtons=group?[...group.querySelectorAll('.moxu-segment')].map(b=>({d:b.dataset.density??null,text:(b.textContent||'').trim(),rect:rect(b),visible:b.getBoundingClientRect().width>0&&b.getBoundingClientRect().height>0,disabled:b.disabled,pressed:b.getAttribute('aria-pressed')})):[];
  const groupRect=group?rect(group):null;
  const groupAllVisible=groupButtons.every(b=>b.visible&&b.rect.x>=groupRect.x-1&&b.rect.right<=groupRect.right+1&&b.rect.y>=groupRect.y-1&&b.rect.bottom<=groupRect.bottom+1);
  return {tag:el.tagName,cls:String(el.className).slice(0,100),text:(el.textContent||'').trim().slice(0,40),density:el.dataset.density??null,rect:rect(el),
    active:{tag:document.activeElement?.tagName,cls:String(document.activeElement?.className).slice(0,80),density:document.activeElement?.dataset?.density??null,isTarget:document.activeElement===el,hasFocus:document.hasFocus()},
    matchesFocusVisible:el.matches(':focus-visible'),matchesFocus:el.matches(':focus'),disabled:!!el.disabled,pressed:el.getAttribute('aria-pressed'),
    outlineStyle:cs.outlineStyle,outlineWidth:cs.outlineWidth,outlineColor:cs.outlineColor,outlineOffset:cs.outlineOffset,boxShadow:cs.boxShadow,
    tokenColor,bg,groupRect,groupButtons,groupAllVisible,clips,clipped};
})()`;

async function resetView(theme, width, tab) {
  await setTheme(c, theme);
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
  })()`, `reset ${theme}/${width}/${tab}`);
  // 实际窗口调整到 700/380 内容宽（左侧 ribbon 44px）；关闭侧栏。
  xd("windowsize", WID, String(width + 44), "800"); activate(); await sleep(550);
  const actual = await c.eval(`(${V_EXPR})?.contentEl?.clientWidth`, "view width");
  return actual;
}

async function focusableList() {
  return c.eval(`(()=>{const v=${V_EXPR},root=v.contentEl;const els=[...root.querySelectorAll('button,select,input,textarea,a[href],summary,[tabindex]')].filter(e=>{const r=e.getBoundingClientRect(),cs=getComputedStyle(e);return r.width>0&&r.height>0&&cs.visibility!=='hidden'&&cs.display!=='none'&&e.tabIndex>=0&&!e.disabled;});return els.map((e,i)=>({i,tag:e.tagName,cls:String(e.className).slice(0,80),text:(e.textContent||'').trim().replace(/\\s+/g,' ').slice(0,40),density:e.dataset.density??null,isDensity:!!e.closest('.moxu-density'),isSegment:e.classList.contains('moxu-segment')}));})()`, "focusable list");
}
async function tabToTarget(targetSelector, targetIndex=0) {
  // 找到目标在焦点序列中的前一个元素并真实 Tab；若目标是首个则从 body 开始 Tab。
  const info = await c.eval(`(()=>{const v=${V_EXPR},root=v.contentEl;const els=[...root.querySelectorAll('button,select,input,textarea,a[href],summary,[tabindex]')].filter(e=>{const r=e.getBoundingClientRect(),cs=getComputedStyle(e);return r.width>0&&r.height>0&&cs.visibility!=='hidden'&&cs.display!=='none'&&e.tabIndex>=0&&!e.disabled;});const targets=[...root.querySelectorAll(${JSON.stringify(targetSelector)})].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&!e.disabled;});const target=targets[${targetIndex}];const ti=els.indexOf(target);const prev=ti>0?els[ti-1]:null;if(prev)prev.focus();else document.body.focus();return {target:!!target,prev:prev?{tag:prev.tagName,cls:String(prev.className).slice(0,60)}:null,ti};})()`, "locate previous focusable");
  await pressTab();
  return info;
}
async function arrowToSegment(targetText) {
  // tablist 的 roving tabindex：从同组当前 tabindex=0 的页签开始真实方向键移动到目标。
  const info = await c.eval(`(()=>{const v=${V_EXPR},root=v.contentEl;const target=[...root.querySelectorAll('.moxu-segmented:not(.moxu-density) .moxu-segment')].find(b=>(b.textContent||'').trim()===${JSON.stringify(targetText)}&&!b.closest('details:not([open])'));if(!target)return null;const group=target.closest('.moxu-segmented');const active=group?.querySelector('.moxu-segment[tabindex="0"]')||group?.querySelector('.moxu-segment');if(active)active.focus();return {group:!!group,active:active?.textContent?.trim(),target:target.textContent.trim()};})()`, "arrow start");
  for (let i=0;i<12;i++) {
    const cur=await c.eval(`(()=>{const a=document.activeElement;return {isTarget:a?.classList?.contains('moxu-segment')&&(a?.textContent||'').trim()===${JSON.stringify(targetText)}&&!a?.closest?.('.moxu-density'),text:a?.textContent?.trim(),tag:a?.tagName}})()`, "arrow check");
    if (cur.isTarget) return { steps:i, ...cur };
    await c.send("Input.dispatchKeyEvent", { type:"keyDown", key:"ArrowRight", code:"ArrowRight", windowsVirtualKeyCode:39, nativeVirtualKeyCode:39 });
    await c.send("Input.dispatchKeyEvent", { type:"keyUp", key:"ArrowRight", code:"ArrowRight", windowsVirtualKeyCode:39, nativeVirtualKeyCode:39 });
    await sleep(110);
  }
  return { steps:12, ...(await c.eval(`(()=>{const a=document.activeElement;return {isTarget:false,text:a?.textContent?.trim(),tag:a?.tagName}})()`, "arrow end")), info };
}

try {
  closeSettings();
  await c.eval(`app.plugins.plugins['moxu-writing'].settings.autoOpenCompanion=false`, "disable auto companion");
  for (const theme of themes) {
    for (const tab of tabs) {
      for (const width of widths) {
        const label = `${theme}/${tab}/${width}`;
        const actualWidth = await resetView(theme, width, tab);
        const row = { label, theme, tab, width, actualWidth, density: [], adjacentSegments: [], mouse: {}, failures: [] };
        // 密度组可见性/布局
        const groupInfo = await c.eval(`(()=>{const v=${V_EXPR},root=v.contentEl;const g=root.querySelector('.moxu-density');if(!g)return null;const r=g.getBoundingClientRect();return{rect:{x:r.x,y:r.y,w:r.width,h:r.height},buttons:[...g.querySelectorAll('.moxu-segment')].map(b=>{const br=b.getBoundingClientRect();return{d:b.dataset.density,text:b.textContent,pressed:b.getAttribute('aria-pressed'),disabled:b.disabled,rect:{x:br.x,y:br.y,w:br.width,h:br.height},visible:br.width>0&&br.height>0}})}})()`, "density group");
        row.densityGroup = groupInfo;
        if (!groupInfo) { row.failures.push("missing density group"); out.failures.push(`${label}: missing density group`); out.cases.push(row); continue; }
        for (const b of groupInfo.buttons) {
          if (!b.visible) row.failures.push(`density ${b.d} not visible`);
        }
        // 键盘 Tab 到每个可用密度按钮
        const densityButtons = await c.eval(`(()=>{const v=${V_EXPR};return [...v.contentEl.querySelectorAll('.moxu-density .moxu-segment')].map((b,i)=>({i,d:b.dataset.density,disabled:b.disabled,visible:b.getBoundingClientRect().width>0}))})()`, "density buttons");
        for (const b of densityButtons) {
          if (b.disabled || !b.visible) continue;
          // 使用目标自身索引在启用目标列表中的位置
          const enabledIndex = densityButtons.filter(x=>!x.disabled&&x.visible).findIndex(x=>x.i===b.i);
          await tabToTarget('.moxu-density .moxu-segment:not(:disabled)', enabledIndex);
          const st = await c.eval(styleExpr(`root.querySelectorAll('.moxu-density .moxu-segment:not(:disabled)')[${enabledIndex}]`), `tab density ${b.d}`);
          const entry = { mode:"tab", ...st };
          // Enter 激活当前密度按钮
          if (st && st.active.isTarget) {
            await pressEnter();
            const after = await c.eval(styleExpr(`root.querySelectorAll('.moxu-density .moxu-segment:not(:disabled)')[${enabledIndex}]`), `after enter ${b.d}`);
            entry.afterEnter = after;
          }
          row.density.push(entry);
          const ringOk = st && st.outlineStyle !== "none" && st.outlineWidth === "2px" && st.outlineColor === st.tokenColor && st.outlineOffset === "-2px" && !st.clipped;
          if (!ringOk) row.failures.push(`tab density ${b.d} ring ${JSON.stringify({style:st?.outlineStyle,width:st?.outlineWidth,color:st?.outlineColor,token:st?.tokenColor,offset:st?.outlineOffset,clipped:st?.clipped,active:st?.active})}`);
          if (st && st.active.isTarget !== true) row.failures.push(`tab density ${b.d} not focused ${JSON.stringify(st.active)}`);
          if (entry.afterEnter && (entry.afterEnter.outlineStyle === "none" || entry.afterEnter.outlineWidth !== "2px" || entry.afterEnter.outlineColor !== entry.afterEnter.tokenColor)) row.failures.push(`enter density ${b.d} ring ${JSON.stringify({style:entry.afterEnter.outlineStyle,width:entry.afterEnter.outlineWidth,color:entry.afterEnter.outlineColor})}`);
          // 恢复 standard，避免影响下一档；重新 render 后继续
          await c.eval(`(()=>{const v=${V_EXPR};v.density='standard';v.renderedDensity='standard';v.render();return true})()`, "restore standard");
          await sleep(250);
        }
        // 相邻分段按钮：所有非 density 的 .moxu-segment
        const segs = await c.eval(`(()=>{const v=${V_EXPR};const all=[...v.contentEl.querySelectorAll('.moxu-segment')].filter(b=>!b.closest('.moxu-density'));return all.map(b=>{const r=b.getBoundingClientRect();const inClosedDetails=!!b.closest('details:not([open])');const visible=!inClosedDetails&&r.width>0&&r.height>0&&(!b.checkVisibility||b.checkVisibility({checkVisibilityCSS:true}));return{text:(b.textContent||'').trim(),disabled:b.disabled,visible,inClosedDetails,role:b.getAttribute('role'),tabIndex:b.tabIndex,group:b.closest('.moxu-segmented')?.className};});})()`, "adjacent segments");
        const visibleSegs = segs.filter(s=>s.visible&&!s.disabled);
        for (let k=0;k<visibleSegs.length;k++) {
          const seg = visibleSegs[k];
          // 每个分段前恢复该页默认子视图，避免前一次切换导致后续目标消失。
          await c.eval(`(async()=>{const v=${V_EXPR};v.tab=${JSON.stringify(tab)};v.tabTouched=true;if(v.tab==='bible'){v.bibleSubview='cards';v.bibleKind='character';}if(v.tab==='threads'){v.threadSubview='foreshadow';v.threadView='board';}v.density='standard';v.renderedDensity='standard';v.render();await new Promise(r=>setTimeout(r,350));return true})()`, `reset before segment ${k}`);
          let mode = "tab";
          if (seg.tabIndex < 0) {
            mode = "arrow";
            await arrowToSegment(seg.text);
            const st = await c.eval(styleExpr(`document.activeElement`), `arrow segment ${k}`);
            row.adjacentSegments.push({mode, expectedText:seg.text, ...st});
            if (!st) { row.failures.push(`arrow segment ${seg.text} no active style`); continue; }
            const ringOk = st.outlineStyle !== "none" && st.outlineWidth === "2px" && st.outlineColor === st.tokenColor && st.outlineOffset === "-2px" && !st.clipped;
            if (!ringOk) row.failures.push(`arrow segment ${st.text} ring ${JSON.stringify({style:st.outlineStyle,width:st.outlineWidth,color:st.outlineColor,token:st.tokenColor,offset:st.outlineOffset,clipped:st.clipped,active:st.active})}`);
            if (!st.active.isTarget || st.text !== seg.text) row.failures.push(`arrow segment ${seg.text} not focused ${JSON.stringify(st.active)} actual=${st.text}`);
            if (!st.groupAllVisible) row.failures.push(`segment group not all visible ${JSON.stringify(st.groupButtons)}`);
          } else {
            // 每次重新标记，避免前一次激活/重绘丢失标记。
            const tagged = await c.eval(`(()=>{const v=${V_EXPR},root=v.contentEl;document.querySelectorAll('[data-v0421-target]').forEach(e=>e.removeAttribute('data-v0421-target'));const b=[...root.querySelectorAll('.moxu-segment')].find(x=>!x.closest('.moxu-density')&&(x.textContent||'').trim()===${JSON.stringify(seg.text)}&&!x.closest('details:not([open])')&&x.getBoundingClientRect().width>0);if(!b)return false;b.setAttribute('data-v0421-target','1');return true;})()`, `tag segment ${k}`);
            if (!tagged) { row.failures.push(`tab segment ${seg.text} missing after render`); continue; }
            await tabToTarget(`[data-v0421-target]`, 0);
            const st = await c.eval(styleExpr(`root.querySelector('[data-v0421-target]')`), `tab segment ${k}`);
            row.adjacentSegments.push({mode, expectedText:seg.text, ...st});
            if (!st) { row.failures.push(`tab segment ${seg.text} no style`); continue; }
            const ringOk = st.outlineStyle !== "none" && st.outlineWidth === "2px" && st.outlineColor === st.tokenColor && st.outlineOffset === "-2px" && !st.clipped;
            if (!ringOk) row.failures.push(`tab segment ${st.text} ring ${JSON.stringify({style:st.outlineStyle,width:st.outlineWidth,color:st.outlineColor,token:st.tokenColor,offset:st.outlineOffset,clipped:st.clipped,active:st.active})}`);
            if (!st.active.isTarget) row.failures.push(`tab segment ${st.text} not focused ${JSON.stringify(st.active)}`);
            if (!st.groupAllVisible) row.failures.push(`segment group not all visible ${JSON.stringify(st.groupButtons)}`);
          }
        }
        // 分段方向键可能切换子视图；鼠标测试前恢复该页默认子视图和密度，保证密度控件存在。
        await c.eval(`(async()=>{const v=${V_EXPR};v.tab=${JSON.stringify(tab)};v.tabTouched=true;if(v.tab==='bible'){v.bibleSubview='cards';v.bibleKind='character';}if(v.tab==='threads'){v.threadSubview='foreshadow';v.threadView='board';}v.density='standard';v.renderedDensity='standard';v.render();await new Promise(r=>setTimeout(r,500));return true})()`, "restore before mouse");
        // 鼠标点击密度按钮：记录是否误显焦点环（用户口径：鼠标点击不误显）
        const stdPt = await c.eval(`(()=>{const v=${V_EXPR};const b=v.contentEl.querySelector('.moxu-density [data-density="standard"]');if(!b)return null;const r=b.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`, "standard point");
        if (!stdPt) { row.failures.push("mouse test missing density standard"); out.failures.push(`${label}: ${row.failures.join("; ")}`); out.cases.push(row); continue; }
        await mouseClick(stdPt.x, stdPt.y);
        const mouseSt = await c.eval(styleExpr(`root.querySelector('.moxu-density [data-density="standard"]')`), "mouse density standard");
        row.mouse = { point:stdPt, afterClick:mouseSt };
        const mouseRingShown = mouseSt && mouseSt.outlineStyle !== "none";
        if (mouseRingShown) {
          out.mouseRingObservations.push({label, target:"density-standard", focusVisible:mouseSt.matchesFocusVisible, focus:mouseSt.matchesFocus, outlineStyle:mouseSt.outlineStyle, outlineWidth:mouseSt.outlineWidth, outlineColor:mouseSt.outlineColor});
        }
        // 鼠标点击相邻分段按钮（选当前激活的，避免改变视图）：记录是否也误显焦点环
        const adjSeg = await c.eval(`(()=>{const v=${V_EXPR};const b=[...v.contentEl.querySelectorAll('.moxu-segment[tabindex="0"]')].find(x=>!x.closest('.moxu-density')&&x.offsetParent);if(!b)return null;const r=b.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2,text:(b.textContent||'').trim(),cls:String(b.className).slice(0,60)}})()`, "adjacent active segment");
        if (adjSeg) {
          await mouseClick(adjSeg.x, adjSeg.y);
          const adjSt = await c.eval(styleExpr(`root.querySelector('.moxu-segment[tabindex="0"]:not(.moxu-density .moxu-segment)')`), "mouse adjacent segment");
          row.mouse.adjacentSegment = { point:adjSeg, afterClick:adjSt };
          if (adjSt && adjSt.outlineStyle !== "none") {
            out.mouseRingObservations.push({label, target:"adjacent-segment", text:adjSeg.text, focusVisible:adjSt.matchesFocusVisible, focus:adjSt.matchesFocus, outlineStyle:adjSt.outlineStyle, outlineWidth:adjSt.outlineWidth, outlineColor:adjSt.outlineColor});
          }
        }
        // 点击空白清除焦点，确认环消失
        const blank = await c.eval(`(()=>{const v=${V_EXPR},root=v.contentEl,main=root.querySelector('.moxu-main')||root;const r=main.getBoundingClientRect();for(let y=r.bottom-8;y>r.top+20;y-=25){for(let x=r.left+8;x<r.right-8;x+=25){const e=document.elementFromPoint(x,y);if(e&&(e===main||e===root||!e.closest('button,select,input,textarea,a,summary,[tabindex]')))return{x,y};}}return{x:r.left+5,y:r.bottom-5};})()`, "blank point");
        await mouseClick(blank.x, blank.y);
        const clearSt = await c.eval(styleExpr(`root.querySelector('.moxu-density [data-density="standard"]')`), "after blank click");
        row.mouse.afterBlank = clearSt && {point:blank, outlineStyle:clearSt.outlineStyle, outlineWidth:clearSt.outlineWidth, active:clearSt.active};
        if (row.failures.length) out.failures.push(`${label}: ${row.failures.join("; ")}`);
        out.cases.push(row);
        await saveJson("v0421-focus-ring-real.json", out);
        console.log(label, `w=${actualWidth}`, `density=${row.density.length}`, `segs=${row.adjacentSegments.length}`, `mouseRing=${mouseRingShown}`, `failures=${row.failures.length}`);
      }
    }
  }
  out.afterMd=mdSnapshot(); out.mdDiff=mdDiff(beforeMd,out.afterMd); out.afterKeys=dataJsonKeys().paths; out.newDataKeys=out.afterKeys.filter(p=>!beforeKeys.includes(p));
  if(!out.mdDiff.zeroDiff) out.failures.push(`MD diff ${JSON.stringify(out.mdDiff)}`);
  if(out.newDataKeys.length) out.failures.push(`new data keys ${out.newDataKeys.join(",")}`);
  // 鼠标误显按用户必关口径单列，不混入布局/键盘环失败
  out.mouseRingPass = out.mouseRingObservations.length===0;
  out.passed = out.failures.length===0 && out.mouseRingPass;
} catch(e) { out.error=String(e.stack||e); out.failures.push(out.error); out.passed=false; }
finally {
  out.finishedAt=new Date().toISOString();
  await saveJson("v0421-focus-ring-real.json", out);
  console.log(JSON.stringify({passed:out.passed,failures:out.failures.length,mouseRingObservations:out.mouseRingObservations.length,cases:out.cases.length,mdZero:out.mdDiff?.zeroDiff,newKeys:out.newDataKeys,error:out.error},null,2));
  c.close();
}
