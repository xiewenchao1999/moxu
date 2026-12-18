// v0.4.21 真实 Obsidian 1.15.1：169px 侧栏/主视图章节选择几何与鼠标/Tab/Enter/Space。
import { execFileSync } from "node:child_process";
import { connect, saveJson, sleep, V_EXPR, SIDEBAR_V_EXPR, setTheme } from "./cdp.mjs";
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
const winPos = () => c.eval(`({x:screenX,y:screenY,inner:[innerWidth,innerHeight],outer:[outerWidth,outerHeight],dpr:devicePixelRatio})`, "window position");
const out = { schema: "moxu-v0421-sidebar-real/v1", startedAt: new Date().toISOString(), cases: [], dragAttempt: null, failures: [], notes: [] };
const beforeMd = mdSnapshot();
const beforeKeys = dataJsonKeys().paths;
const originalChapter = "雾港/正文/第1章 雨夜归港.md";

const getRect = (e) => { const r = e?.getBoundingClientRect?.(); return r ? { x:+r.x.toFixed(2), y:+r.y.toFixed(2), w:+r.width.toFixed(2), h:+r.height.toFixed(2), right:+r.right.toFixed(2), bottom:+r.bottom.toFixed(2) } : null; };

async function resetWorkspace() {
  await c.eval(`(async()=>{
    for(let i=0;i<5;i++){const ms=[...document.querySelectorAll('.modal-container .modal')];if(!ms.length)break;for(const m of ms){const b=[...m.querySelectorAll('button')].find(b=>/放弃|不保存/.test(b.textContent));if(b)b.click();else m.querySelector('.modal-header-button')?.click();}await new Promise(r=>setTimeout(r,250));}
    const p=app.plugins.plugins['moxu-writing']; if(!p) return {ok:false};
    const root=app.workspace.rootSplit;
    while(root.children.length>1){root.children[root.children.length-1].detach?.();}
    if(root.children[0])root.children[0].containerEl.style.flex='';
    for(const l of app.workspace.getLeavesOfType('markdown')){if(l.getRoot()===root)l.detach();}
    let leaf=app.workspace.getLeavesOfType('moxu-writing-view').find(l=>l.getRoot()===root);
    if(!leaf){leaf=app.workspace.getLeaf('tab');await leaf.setViewState({type:'moxu-writing-view',active:true});}
    app.workspace.leftSplit?.collapse?.(); app.workspace.rightSplit?.collapse?.();
    await app.workspace.revealLeaf(leaf); app.workspace.setActiveLeaf(leaf,{focus:true});
    await new Promise(r=>setTimeout(r,400));
    return {ok:true,width:leaf.view.contentEl.clientWidth};
  })()`, "reset workspace");
}

async function openSidebar169(theme) {
  await setTheme(c, theme);
  await c.eval(`(async()=>{await app.plugins.plugins['moxu-writing'].openCompanion(false);await new Promise(r=>setTimeout(r,500));const s=app.workspace.rightSplit;s.setSize(169);const v=${SIDEBAR_V_EXPR};if(!v)return {ok:false};v.tab='write';v.tabTouched=true;v.render();await new Promise(r=>setTimeout(r,600));return {ok:true,size:s.size,width:v.contentEl.clientWidth};})()`, "open sidebar 169");
  await sleep(300);
}

async function measureSidebar(label, theme) {
  return c.eval(`(()=>{
    const v=${SIDEBAR_V_EXPR}, root=v.contentEl, main=root.querySelector('.moxu-main');
    const rect=e=>{const b=e?.getBoundingClientRect();return b?{x:+b.x.toFixed(2),y:+b.y.toFixed(2),w:+b.width.toFixed(2),h:+b.height.toFixed(2),right:+b.right.toFixed(2),bottom:+b.bottom.toFixed(2)}:null};
    const visible=e=>{const r=e.getBoundingClientRect(),cs=getComputedStyle(e);return r.width>0&&r.height>0&&cs.visibility!=='hidden'&&cs.display!=='none'};
    const controls=[...root.querySelectorAll('button,select,input,textarea,a,[tabindex="0"]')].filter(visible).map(e=>({tag:e.tagName,cls:String(e.className).slice(0,80),aria:e.getAttribute('aria-label'),text:(e.textContent||'').trim().replace(/\\s+/g,' ').slice(0,40),rect:rect(e),disabled:!!e.disabled}));
    const mr=main?.getBoundingClientRect(), rr=root.getBoundingClientRect();
    // 只判断横向越界；main 是纵向滚动容器，下方内容超出视口是正常滚动，不算裁切。
    const clipped=controls.filter(x=>x.rect && (x.rect.right>(mr?.right??rr.right)+1 || x.rect.x<(mr?.left??rr.left)-1));
    const sel=root.querySelector('.moxu-chapter-select'), top=root.querySelector('.moxu-write-top'), nav=root.querySelector('.moxu-chapter-nav'), more=root.querySelector('.moxu-write-top > .moxu-icon-button'), status=root.querySelector('.moxu-write-top .moxu-status'), hero=root.querySelector('.moxu-write-hero');
    return {label:${JSON.stringify(label)},theme:${JSON.stringify(theme)},tab:v.tab,viewWidth:root.clientWidth,
      root:{client:root.clientWidth,scroll:root.scrollWidth,rect:rect(root)},
      main:main?{client:main.clientWidth,scroll:main.scrollWidth,rect:rect(main)}:null,
      select:sel?{rect:rect(sel),value:sel.value,title:sel.title,aria:sel.getAttribute('aria-label'),minWidth:getComputedStyle(sel).minWidth,flex:getComputedStyle(sel).flex,options:[...sel.options].map(o=>({value:o.value,text:o.textContent}))}:null,
      nav:rect(nav),more:rect(more),status:rect(status),hero:rect(hero),
      topChildren:top?[...top.children].map(e=>({tag:e.tagName,cls:String(e.className).slice(0,60),rect:rect(e),display:getComputedStyle(e).display})):[],
      doc:{client:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,bodyClient:document.body.clientWidth,bodyScroll:document.body.scrollWidth},
      controlsTotal:controls.length,controlsClipped:clipped,
      active:{tag:document.activeElement?.tagName,cls:String(document.activeElement?.className).slice(0,80),hasFocus:document.hasFocus()},
      rowHeightToken:getComputedStyle(root).getPropertyValue('--moxu-row-height'),densityButtons:[...root.querySelectorAll('.moxu-density .moxu-segment')].map(b=>({d:b.dataset.density,rect:rect(b),pressed:b.getAttribute('aria-pressed'),disabled:b.disabled}))
    };
  })()`, `measure ${label}`);
}

async function measureMain169(label, theme) {
  // 使用根分屏把 moxu 主视图压到 169px；另一侧保留临时 markdown 叶，结束后恢复。
  await c.eval(`(async()=>{
    app.workspace.rightSplit?.collapse?.();
    const root=app.workspace.rootSplit;
    if(root.children.length<2){const leaf=app.workspace.getLeaf('split','vertical');await leaf.setViewState({type:'markdown',state:{file:'雾港/雾港.md'}});await new Promise(r=>setTimeout(r,500));}
    const moxu=app.workspace.getLeavesOfType('moxu-writing-view').find(l=>l.getRoot()===root);
    const ch=root.children.find(ch=>ch.getLeavesOfType?.('moxu-writing-view')?.length || ch.containerEl.querySelector('.moxu-tab'));
    if(ch){ch.containerEl.style.flex='0 0 169px';}
    const v=moxu.view;v.tab='write';v.tabTouched=true;v.render();await app.workspace.revealLeaf(moxu);app.workspace.setActiveLeaf(moxu,{focus:true});await new Promise(r=>setTimeout(r,700));
    return {viewWidth:v.contentEl.clientWidth,children:root.children.map(c=>c.containerEl.clientWidth)};
  })()`, "main view 169 setup");
  await sleep(250);
  const m = await c.eval(`(()=>{
    const v=${V_EXPR}, root=v.contentEl, main=root.querySelector('.moxu-main');
    const rect=e=>{const b=e?.getBoundingClientRect();return b?{x:+b.x.toFixed(2),y:+b.y.toFixed(2),w:+b.width.toFixed(2),h:+b.height.toFixed(2),right:+b.right.toFixed(2),bottom:+b.bottom.toFixed(2)}:null};
    const visible=e=>{const r=e.getBoundingClientRect(),cs=getComputedStyle(e);return r.width>0&&r.height>0&&cs.visibility!=='hidden'&&cs.display!=='none'};
    const controls=[...root.querySelectorAll('button,select,input,textarea,a,[tabindex="0"]')].filter(visible).map(e=>({tag:e.tagName,cls:String(e.className).slice(0,80),aria:e.getAttribute('aria-label'),rect:rect(e)}));
    const mr=main?.getBoundingClientRect(), rr=root.getBoundingClientRect();
    // 只判断横向越界；main 是纵向滚动容器，下方内容超出视口是正常滚动，不算裁切。
    const clipped=controls.filter(x=>x.rect&&(x.rect.right>(mr?.right??rr.right)+1||x.rect.x<(mr?.left??rr.left)-1));
    const sel=root.querySelector('.moxu-chapter-select'),nav=root.querySelector('.moxu-chapter-nav'),more=root.querySelector('.moxu-write-top > .moxu-icon-button'),hero=root.querySelector('.moxu-write-hero'),top=root.querySelector('.moxu-write-top');
    return {label:${JSON.stringify(label)},theme:${JSON.stringify(theme)},tab:v.tab,viewWidth:root.clientWidth,root:{client:root.clientWidth,scroll:root.scrollWidth,rect:rect(root)},main:main?{client:main.clientWidth,scroll:main.scrollWidth,rect:rect(main)}:null,select:sel?{rect:rect(sel),value:sel.value,title:sel.title,aria:sel.getAttribute('aria-label'),minWidth:getComputedStyle(sel).minWidth}:null,nav:rect(nav),more:rect(more),hero:rect(hero),topChildren:top?[...top.children].map(e=>({tag:e.tagName,cls:String(e.className).slice(0,60),rect:rect(e),display:getComputedStyle(e).display})):[],doc:{client:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,bodyClient:document.body.clientWidth,bodyScroll:document.body.scrollWidth},controlsTotal:controls.length,controlsClipped:clipped,active:{tag:document.activeElement?.tagName,cls:String(document.activeElement?.className).slice(0,80),hasFocus:document.hasFocus()}};
  })()`, `measure main ${label}`);
  return m;
}

async function focusSelect(which) {
  return c.eval(`(()=>{const v=${which==='sidebar'?SIDEBAR_V_EXPR:V_EXPR};const s=v.contentEl.querySelector('.moxu-chapter-select');s.focus();return {tag:document.activeElement?.tagName,cls:String(document.activeElement?.className),value:s.value};})()`, `focus select ${which}`);
}
async function selectState(which) {
  return c.eval(`(()=>{const v=${which==='sidebar'?SIDEBAR_V_EXPR:V_EXPR};const s=v.contentEl.querySelector('.moxu-chapter-select');return {value:s.value,active:{tag:document.activeElement?.tagName,cls:String(document.activeElement?.className).slice(0,80),hasFocus:document.hasFocus()},activeFile:app.workspace.getActiveFile()?.path,confirmed:v.confirmedChapterPath,selectRect:(()=>{const r=s.getBoundingClientRect();return{x:+r.x.toFixed(2),y:+r.y.toFixed(2),w:+r.width.toFixed(2),h:+r.height.toFixed(2)}})()}})()`, `select state ${which}`);
}
async function nativeClickInner(px, py) {
  const p = await winPos();
  const sx = Math.round(p.x + px), sy = Math.round(p.y + py);
  activate(); await sleep(150);
  xd("mousemove", "--sync", String(sx), String(sy)); xd("click", "1");
  return { sx, sy };
}

async function runInteractions(which, label) {
  const res = { which, label, mouse: {}, tab: {}, enter: {}, space: {} };
  const before = await selectState(which);
  // 1) 原生鼠标点击：打开弹层后 Escape，验证焦点稳定且不落 BODY
  const pt = await c.eval(`(()=>{const v=${which==='sidebar'?SIDEBAR_V_EXPR:V_EXPR};const s=v.contentEl.querySelector('.moxu-chapter-select');const r=s.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`, "select center");
  res.mouse.click = await nativeClickInner(pt.x, pt.y);
  await sleep(450);
  res.mouse.afterClick = await selectState(which);
  xd("key", "Escape"); await sleep(350);
  res.mouse.afterEscape = await selectState(which);
  if (res.mouse.afterClick.active.tag !== "SELECT" || res.mouse.afterClick.active.hasFocus !== true) out.failures.push(`${label}: 鼠标点击后未持焦 ${JSON.stringify(res.mouse.afterClick.active)}`);
  if (["BODY","HTML"].includes(res.mouse.afterEscape.active.tag)) out.failures.push(`${label}: 鼠标关闭弹层后落 BODY`);

  // 2) Tab 到选择器：从 nav 的第一个按钮开始真实 Tab。
  res.tab.steps = [];
  await c.eval(`(()=>{const v=${which==='sidebar'?SIDEBAR_V_EXPR:V_EXPR};const b=v.contentEl.querySelector('.moxu-chapter-nav button,.moxu-chapter-nav [tabindex="0"]');if(b)b.focus();return {focused:document.activeElement?.getAttribute('aria-label')||document.activeElement?.className};})()`, "focus nav before tab");
  for (let i=0;i<8;i++) {
    await c.send("Input.dispatchKeyEvent", { type:"keyDown", key:"Tab", code:"Tab", windowsVirtualKeyCode:9, nativeVirtualKeyCode:9 });
    await c.send("Input.dispatchKeyEvent", { type:"keyUp", key:"Tab", code:"Tab", windowsVirtualKeyCode:9, nativeVirtualKeyCode:9 });
    await sleep(90);
    const st = await c.eval(`(()=>{const a=document.activeElement;const v=${which==='sidebar'?SIDEBAR_V_EXPR:V_EXPR};const s=v.contentEl.querySelector('.moxu-chapter-select');return{tag:a?.tagName,cls:String(a?.className).slice(0,80),aria:a?.getAttribute('aria-label'),isSelect:a===s,hasFocus:document.hasFocus()}})()`, `tab step ${i}`);
    res.tab.steps.push(st);
    if (st.isSelect) break;
  }
  res.tab.reached = res.tab.steps.some(s=>s.isSelect);
  if (!res.tab.reached) out.failures.push(`${label}: 真实 Tab 未到章节选择器 ${JSON.stringify(res.tab.steps)}`);

  // 3) Space 选择下一章，再恢复。
  await focusSelect(which); await sleep(150);
  xd("key", "space"); await sleep(450);
  res.space.open = await selectState(which);
  xd("key", "Down"); await sleep(250);
  xd("key", "Return"); await sleep(1100);
  res.space.afterSelect = await selectState(which);
  res.space.changed = res.space.afterSelect.value !== before.value;
  if (!res.space.changed) out.failures.push(`${label}: Space 后选择章节未变化`);
  if (["BODY","HTML"].includes(res.space.afterSelect.active.tag)) out.failures.push(`${label}: Space 选择后落 BODY`);
  await c.eval(`(async()=>{const v=${which==='sidebar'?SIDEBAR_V_EXPR:V_EXPR};await v.plugin.openChapter(${JSON.stringify(originalChapter)});await new Promise(r=>setTimeout(r,700));return true})()`, "restore chapter after space");
  await sleep(300);
  // 恢复主视图/侧栏视图渲染，防止打开章节替换主叶。
  await c.eval(`(async()=>{const v=${which==='sidebar'?SIDEBAR_V_EXPR:V_EXPR};if(v){v.tab='write';v.render();}return true})()`, "rerender after restore");

  // 4) Enter 选择下一章，再恢复。
  await focusSelect(which); await sleep(150);
  xd("key", "Return"); await sleep(450);
  res.enter.open = await selectState(which);
  xd("key", "Down"); await sleep(250);
  xd("key", "Return"); await sleep(1100);
  res.enter.afterSelect = await selectState(which);
  res.enter.changed = res.enter.afterSelect.value !== before.value;
  if (!res.enter.changed) out.failures.push(`${label}: Enter 后选择章节未变化`);
  if (["BODY","HTML"].includes(res.enter.afterSelect.active.tag)) out.failures.push(`${label}: Enter 选择后落 BODY`);
  await c.eval(`(async()=>{const v=${which==='sidebar'?SIDEBAR_V_EXPR:V_EXPR};await v.plugin.openChapter(${JSON.stringify(originalChapter)});await new Promise(r=>setTimeout(r,700));if(v){v.tab='write';v.render();}return true})()`, "restore chapter after enter");
  await sleep(300);
  return res;
}

try {
  closeSettings();
  activate();
  await c.eval(`app.plugins.plugins['moxu-writing'].settings.autoOpenCompanion=false`, "disable auto companion");
  await resetWorkspace();
  xd("windowsize", WID, "1024", "800"); activate(); await sleep(500);
  await c.eval(`(async()=>{app.workspace.rightSplit?.collapse?.();app.workspace.leftSplit?.collapse?.();await new Promise(r=>setTimeout(r,300));return true})()`, "baseline layout");
  await c.eval(`(async()=>{await app.plugins.plugins['moxu-writing'].openCompanion(false);await new Promise(r=>setTimeout(r,600));return true})()`, "open sidebar for drag");
  // 真实 X11 拖拽：尝试从 300 拖到 169，记录 Obsidian 实际最小值。
  const drag = await c.eval(`(()=>{const s=app.workspace.rightSplit;const h=s.containerEl.querySelector('.workspace-leaf-resize-handle');const b=h.getBoundingClientRect();return{size:s.size,width:s.containerEl.clientWidth,win:{x:screenX,y:screenY},handle:{x:b.x,y:b.y,w:b.width,h:b.height}}})()`, "drag start");
  activate(); await sleep(250);
  const sx = drag.win.x + drag.handle.x + drag.handle.w / 2, sy = drag.win.y + 400, tx = drag.win.x + 1024 - 169 + 1.5;
  xd("mousemove", "--sync", String(Math.round(sx)), String(Math.round(sy))); xd("mousedown", "1");
  for (let i=1;i<=10;i++){ xd("mousemove", "--sync", String(Math.round(sx+(tx-sx)*i/10)), String(Math.round(sy))); await sleep(45); }
  xd("mouseup", "1"); await sleep(700);
  out.dragAttempt = { ...drag, target:169, actual: await c.eval(`({size:app.workspace.rightSplit.size,width:app.workspace.rightSplit.containerEl.clientWidth})`, "drag result") };
  if (out.dragAttempt.actual.width !== 169) out.notes.push(`真实 X11 拖拽被 Obsidian 钳制在 ${out.dragAttempt.actual.width}px；169px 使用同一真实 Obsidian 的 rightSplit.setSize(169) 复验（宿主最小宽度限制，非插件样式）。`);

  for (const theme of ["obsidian","moonstone"]) {
    await openSidebar169(theme);
    const m = await measureSidebar(`sidebar-169-${theme}`, theme);
    const inter = await runInteractions("sidebar", `sidebar-169-${theme}`);
    const row = { ...m, interactions: inter };
    out.cases.push(row);
    const fail = [];
    if (m.root.client !== 169 || m.root.scroll > 169) fail.push(`root ${m.root.client}/${m.root.scroll}`);
    if (!m.main || m.main.client !== 159 || m.main.scroll > 159) fail.push(`main ${JSON.stringify(m.main)}`);
    if (!m.select || m.select.rect.w < 24 || m.select.rect.h < 24) fail.push(`select ${JSON.stringify(m.select?.rect)}`);
    if (!m.nav || m.nav.w < 24 || m.nav.h < 24) fail.push(`nav ${JSON.stringify(m.nav)}`);
    if (!m.more || m.more.w < 24 || m.more.h < 24) fail.push(`more ${JSON.stringify(m.more)}`);
    if (m.controlsClipped.length) fail.push(`controlsClipped ${JSON.stringify(m.controlsClipped)}`);
    if (m.doc.scroll > m.doc.client || m.doc.bodyScroll > m.doc.bodyClient) fail.push(`doc overflow ${JSON.stringify(m.doc)}`);
    if (fail.length) out.failures.push(`sidebar-169-${theme}: ${fail.join("; ")}`);
  }

  // 主视图 169：只做几何 + 鼠标点击/Escape + Tab，不改章节。
  for (const theme of ["obsidian","moonstone"]) {
    await setTheme(c, theme);
    const m = await measureMain169(`main-169-${theme}`, theme);
    // mouse click select + Escape
    const pt = await c.eval(`(()=>{const v=${V_EXPR};const s=v.contentEl.querySelector('.moxu-chapter-select');const r=s.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`, "main select center");
    const click = await nativeClickInner(pt.x, pt.y); await sleep(400);
    const afterClick = await selectState("main");
    xd("key", "Escape"); await sleep(300);
    const afterEsc = await selectState("main");
    // Tab to select
    await c.eval(`(()=>{const v=${V_EXPR};const b=v.contentEl.querySelector('.moxu-chapter-nav button,.moxu-chapter-nav [tabindex="0"]');if(b)b.focus();return true})()`, "main focus nav");
    const tabSteps=[];
    for(let i=0;i<8;i++){await c.send("Input.dispatchKeyEvent",{type:"keyDown",key:"Tab",code:"Tab",windowsVirtualKeyCode:9,nativeVirtualKeyCode:9});await c.send("Input.dispatchKeyEvent",{type:"keyUp",key:"Tab",code:"Tab",windowsVirtualKeyCode:9,nativeVirtualKeyCode:9});await sleep(90);const st=await c.eval(`(()=>{const a=document.activeElement;const s=${V_EXPR}.contentEl.querySelector('.moxu-chapter-select');return{tag:a?.tagName,cls:String(a?.className).slice(0,80),isSelect:a===s,hasFocus:document.hasFocus()}})()`, `main tab ${i}`);tabSteps.push(st);if(st.isSelect)break;}
    const row={...m,interactions:{mouse:{click,afterClick,afterEscape:afterEsc},tab:{steps:tabSteps,reached:tabSteps.some(s=>s.isSelect)}}};
    out.cases.push(row);
    const fail=[];
    if (m.root.client!==169||m.root.scroll>170) fail.push(`root ${m.root.client}/${m.root.scroll}`);
    if (!m.main||m.main.client!==159||m.main.scroll>159) fail.push(`main ${JSON.stringify(m.main)}`);
    if (!m.select||m.select.rect.w<24||m.select.rect.h<24) fail.push(`select ${JSON.stringify(m.select?.rect)}`);
    if (!m.nav||m.nav.w<24||m.nav.h<24) fail.push(`nav ${JSON.stringify(m.nav)}`);
    if (!m.more||m.more.w<24||m.more.h<24) fail.push(`more ${JSON.stringify(m.more)}`);
    if (m.controlsClipped.length) fail.push(`controlsClipped ${JSON.stringify(m.controlsClipped)}`);
    if (m.doc.scroll>m.doc.client||m.doc.bodyScroll>m.doc.bodyClient) fail.push(`doc overflow ${JSON.stringify(m.doc)}`);
    if (afterClick.active.tag!=="SELECT"||!afterClick.active.hasFocus) fail.push(`mouse ${JSON.stringify(afterClick.active)}`);
    if (!row.interactions.tab.reached) fail.push(`tab ${JSON.stringify(tabSteps)}`);
    if (fail.length) out.failures.push(`main-169-${theme}: ${fail.join("; ")}`);
  }

  out.afterMd=mdSnapshot(); out.mdDiff=mdDiff(beforeMd,out.afterMd); out.afterKeys=dataJsonKeys().paths; out.newDataKeys=out.afterKeys.filter(p=>!beforeKeys.includes(p));
  if(!out.mdDiff.zeroDiff) out.failures.push(`MD diff ${JSON.stringify(out.mdDiff)}`);
  if(out.newDataKeys.length) out.failures.push(`new data keys ${out.newDataKeys.join(",")}`);
  out.passed=out.failures.length===0;
} catch(e) { out.error=String(e.stack||e); out.failures.push(out.error); out.passed=false; }
finally {
  try { await resetWorkspace(); } catch {}
  out.finishedAt=new Date().toISOString();
  await saveJson("v0421-sidebar-real.json", out);
  console.log(JSON.stringify({passed:out.passed,cases:out.cases.length,failures:out.failures,drag:out.dragAttempt?.actual,notes:out.notes,mdZero:out.mdDiff?.zeroDiff,newKeys:out.newDataKeys,error:out.error},null,2));
  c.close();
}
