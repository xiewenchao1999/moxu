// v0.4.20 终验：32 组真实鼠标/Enter 密度选择、四时点持焦、实际 Tab/Shift+Tab、布局与零写入。
import { execFileSync } from "node:child_process";
import { connect, saveJson, sleep, V_EXPR, setTheme } from "./cdp.mjs";
import { mdSnapshot, mdDiff, dataJsonKeys } from "./vault-hash.mjs";

const c = await connect();
const WID = process.env.MOXU_MAIN_WINDOW || execFileSync("xdotool", ["search", "--onlyvisible", "--name", "moxu-v0422-vault - Obsidian"], { env: { ...process.env, DISPLAY: ":99" }, encoding: "utf8" }).trim().split("\n")[0];
const activate = () => { try { execFileSync("xdotool", ["windowactivate", "--sync", WID], { env: { ...process.env, DISPLAY: ":99" }, stdio: "ignore" }); } catch {} };
const tabs = ["plan", "bible", "threads", "project"];
const themes = ["obsidian", "moonstone"];
const widths = [700, 380];
const modes = ["mouse", "enter"];
const selectors = { plan: ".moxu-plan-item", bible: ".moxu-bible-row", threads: ".moxu-thread-card", project: ".moxu-project-arc-row" };
const result = {
  schema: "moxu-v0420-c8-density-selection-focus/v1",
  startedAt: new Date().toISOString(),
  defectId: "V0419-C8-DENSITY-SELECTION-FOCUS-BODY",
  cases: [], failures: [], invalid: [], notes: [], otherControlFocus: [],
};
const beforeMd = mdSnapshot();
const beforeDataKeys = dataJsonKeys().paths;
const originalDensity = await c.eval("app.plugins.plugins['moxu-writing'].settings?.viewPrefs?.listDensity ?? 'standard'", "读取原始密度偏好");

async function viewWidth() { return c.eval(`(${V_EXPR})?.contentEl?.clientWidth ?? 0`, "读取主区宽度"); }
async function resize(target) {
  let current = await viewWidth();
  for (let i = 0; i < 14 && current !== target; i++) {
    const iw = await c.eval("innerWidth", "innerWidth");
    const ih = await c.eval("innerHeight", "innerHeight");
    await c.send("Emulation.setDeviceMetricsOverride", { width: Math.max(320, Math.round(iw + target - current)), height: ih, deviceScaleFactor: 1, mobile: false });
    await sleep(550);
    current = await viewWidth();
  }
  return current;
}
async function snap(phase) {
  return c.eval(`(() => {
    const v=${V_EXPR}, root=v?.contentEl, a=document.activeElement;
    if (a && a !== document.body && a !== document.documentElement) a.__moxuC8ProbeId ??= 'n' + Math.random().toString(36).slice(2);
    const row=root?.querySelector(${JSON.stringify("")});
    const r=e=>{const x=e?.getBoundingClientRect();return x?{width:x.width,height:x.height,top:x.top,bottom:x.bottom}:null};
    const main=root?.querySelector('.moxu-main');
    return {
      phase: ${JSON.stringify("")}, at: Math.round(performance.now()), hasFocus: document.hasFocus(),
      width: root?.clientWidth, tab: v?.tab, density: v?.density, renderedDensity: v?.renderedDensity,
      active: { nodeId:a?.__moxuC8ProbeId ?? null, tag:a?.tagName, density:a?.dataset?.density ?? null,
        cls:typeof a?.className==='string'?a.className:'', aria:a?.getAttribute?.('aria-label')??null,
        pressed:a?.getAttribute?.('aria-pressed')??null,
        outline:(()=>{const cs=a?getComputedStyle(a):null;return cs?{style:cs.outlineStyle,width:cs.outlineWidth,color:cs.outlineColor,boxShadow:cs.boxShadow.slice(0,120)}:null})(),
        text:(a?.textContent||'').trim().slice(0,40), connected:!!a?.isConnected, rect:r(a) },
      rowHeight:r(row)?.height ?? null,
      overflow:{root:root?root.scrollWidth-root.clientWidth:null,main:main?main.scrollWidth-main.clientWidth:null}
    };
  })()`.replace('querySelector("")', `querySelector(${JSON.stringify(selectors[currentTab])})`).replace('phase: ""', `phase: ${JSON.stringify(phase)}`), `C8 v0420 ${phase}`);
}
let currentTab = "plan";
async function prepare(theme, tab, targetWidth, fromDensity) {
  currentTab = tab;
  await setTheme(c, theme);
  await c.send("Emulation.clearDeviceMetricsOverride");
  await sleep(250);
  activate();
  await c.eval(`(async () => {
    app.workspace.leftSplit?.collapse?.(); app.workspace.rightSplit?.collapse?.();
    let leaf=app.workspace.getLeavesOfType('moxu-writing-view').find(l=>l.getRoot()===app.workspace.rootSplit&&l.view.contentEl.clientWidth>100&&l.view.contentEl.querySelector('.moxu-tab'));
    if (!leaf) { leaf=app.workspace.getLeaf('tab'); await leaf.setViewState({type:'moxu-writing-view',active:true}); }
    await app.workspace.revealLeaf(leaf);
    const v=leaf.view;
    v.tab=${JSON.stringify(tab)}; v.tabTouched=true;
    if (v.tab==='bible') { v.bibleSubview='cards'; v.bibleKind='character'; }
    if (v.tab==='threads') { v.threadSubview='foreshadow'; v.threadView='board'; }
    v.density=${JSON.stringify(fromDensity)}; v.renderedDensity=${JSON.stringify(fromDensity)};
    v.render();
    return true;
  })()`, `准备 ${theme}/${tab}`);
  await sleep(300);
  const actualWidth = await resize(targetWidth);
  activate();
  await sleep(150);
  return actualWidth;
}
async function targetPoint(toDensity) {
  return c.eval(`(() => {
    const v=${V_EXPR};
    const b=[...v.contentEl.querySelectorAll('.moxu-density [data-density="${toDensity}"]')].find(x=>x.getBoundingClientRect().width>0);
    if (!b) return null;
    b.scrollIntoView({block:'center',inline:'nearest'});
    const r=b.getBoundingClientRect();
    return { x:r.left+r.width/2, y:r.top+r.height/2, disabled:b.disabled, rect:{x:r.x,y:r.y,width:r.width,height:r.height}, hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.tagName };
  })()`, "定位密度按钮");
}
async function key(key, modifiers=0) {
  const vk = key === "Tab" ? 9 : key === "Enter" ? 13 : 0;
  await c.send("Input.dispatchKeyEvent", { type:"keyDown", key, code:key, windowsVirtualKeyCode:vk, nativeVirtualKeyCode:vk, modifiers });
  if (key === "Enter") await c.send("Input.dispatchKeyEvent", { type:"char", text:"\r", unmodifiedText:"\r", key, code:key, windowsVirtualKeyCode:vk, nativeVirtualKeyCode:vk, modifiers });
  await c.send("Input.dispatchKeyEvent", { type:"keyUp", key, code:key, windowsVirtualKeyCode:vk, nativeVirtualKeyCode:vk, modifiers });
  await sleep(120);
}
function validActive(s) {
  return s?.hasFocus && s?.active?.connected && !["BODY","HTML"].includes(s?.active?.tag);
}

try {
  result.installed = await c.eval("app.plugins.plugins['moxu-writing'].manifest.version", "核对版本");
  result.installedSha = await c.eval(`(async()=>{const a=app.vault.adapter,b=app.vault.configDir+'/plugins/moxu-writing/main.js';const buf=await a.readBinary(b),h=await crypto.subtle.digest('SHA-256',buf);return [...new Uint8Array(h)].map(x=>x.toString(16).padStart(2,'0')).join('')})()`,"读取 main.js SHA");
  for (const theme of themes) {
    for (const tab of tabs) {
      for (const targetWidth of widths) {
        for (const mode of modes) {
          const from = targetWidth <= 430 ? "standard" : "dense";
          const to = targetWidth <= 430 ? "comfy" : "standard";
          const expectedHeight = { dense:32, standard:44, comfy:56 };
          const label = `${theme}/${tab}/${targetWidth}/${mode}/${from}-to-${to}`;
          const actualWidth = await prepare(theme, tab, targetWidth, from);
          const beforeLayout = await snap("before-selection-layout");
          const point = await targetPoint(to);
          const item = { label, theme, tab, requestedWidth:targetWidth, actualWidth, mode, from, to, point, samples:[], tabPath:[], beforeLayout };
          if (!point || point.disabled || point.hit !== "BUTTON") {
            item.invalidReason = `目标不可点击：${JSON.stringify(point)}`;
            result.cases.push(item); result.invalid.push(label); result.failures.push(`${label}: ${item.invalidReason}`);
            console.log(label, "INVALID", JSON.stringify(point));
            continue;
          }
          if (mode === "mouse") {
            await c.send("Input.dispatchMouseEvent", { type:"mouseMoved", x:point.x, y:point.y });
            await c.send("Input.dispatchMouseEvent", { type:"mousePressed", x:point.x, y:point.y, button:"left", buttons:1, clickCount:1 });
            await c.send("Input.dispatchMouseEvent", { type:"mouseReleased", x:point.x, y:point.y, button:"left", buttons:0, clickCount:1 });
            item.samples.push(await snap("after-release-0ms"));
          } else {
            await c.eval(`(() => { const v=${V_EXPR}; const b=[...v.contentEl.querySelectorAll('.moxu-density [data-density="${to}"]')].find(x=>x.getBoundingClientRect().width>0); b.focus({preventScroll:true}); return true; })()`, "Enter 前聚焦目标");
            item.samples.push(await snap("before-enter"));
            await key("Enter");
            item.samples.push(await snap("after-enter-0ms"));
          }
          for (const ms of [30,120,800]) {
            await sleep(ms === 30 ? 30 : ms === 120 ? 90 : 680);
            item.samples.push(await snap(`after-${ms}ms`));
          }
          // 从恢复后的同档按钮真实 Tab 两次，再 Shift+Tab 两次。
          item.tabPath.push(await snap("tab-start"));
          await key("Tab"); item.tabPath.push(await snap("tab-forward-1"));
          await key("Tab"); item.tabPath.push(await snap("tab-forward-2"));
          await key("Tab",8); item.tabPath.push(await snap("tab-back-1"));
          await key("Tab",8); item.tabPath.push(await snap("tab-back-2"));

          const post = item.samples.filter(s => ["after-release-0ms","after-enter-0ms","after-30ms","after-120ms","after-800ms"].includes(s.phase));
          item.bodyAt = post.filter(s => ["BODY","HTML"].includes(s.active.tag)).map(s=>s.phase);
          item.hasFocusAll = post.every(s=>s.hasFocus);
          item.densityApplied = post.every(s=>s.density===to && s.renderedDensity===to);
          item.focusRestored = post.every(s=>validActive(s) && s.active.density===to);
          const start=item.tabPath[0], f1=item.tabPath[1], f2=item.tabPath[2], b1=item.tabPath[3], b2=item.tabPath[4];
          item.tabOrder = {
            allValid:item.tabPath.every(validActive),
            forward:[f1.active.tag,f1.active.density,f1.active.cls.slice(0,50)],
            backward:[b1.active.tag,b1.active.density,b1.active.cls.slice(0,50)],
            reverseMatches:b1.active.nodeId===f1.active.nodeId && b2.active.nodeId===start.active.nodeId,
            returnedToDensity:b2.active.density===to
          };
          item.layout = {
            beforeHeight:beforeLayout.rowHeight, afterHeight:post.at(-1)?.rowHeight,
            expectedBefore:expectedHeight[from], expectedAfter:expectedHeight[to],
            overflow:post.at(-1)?.overflow,
            width:post.at(-1)?.width
          };
          if (!item.focusRestored || item.bodyAt.length) result.failures.push(`${label}: 四时点焦点失败 body=${item.bodyAt.join(",")} active=${post.map(s=>`${s.phase}:${s.active.tag}/${s.active.density}`).join("|")}`);
          if (!item.densityApplied) result.failures.push(`${label}: 密度未正确应用`);
          if (!item.tabOrder.allValid || !item.tabOrder.reverseMatches || !item.tabOrder.returnedToDensity) result.failures.push(`${label}: Tab/Shift+Tab异常 ${JSON.stringify(item.tabOrder)}`);
          if (Math.abs(beforeLayout.rowHeight-expectedHeight[from])>0.75 || Math.abs(item.layout.afterHeight-expectedHeight[to])>0.75) result.failures.push(`${label}: 行高异常 ${JSON.stringify(item.layout)}`);
          if ((item.layout.overflow?.root??99)>1 || (item.layout.overflow?.main??99)>1) result.failures.push(`${label}: 横溢 ${JSON.stringify(item.layout.overflow)}`);
          result.cases.push(item);
          await saveJson("c8-density-selection-focus-v0422.json", result);
          console.log(label, item.focusRestored?"FOCUS_OK":"FOCUS_FAIL", item.tabOrder.allValid&&item.tabOrder.reverseMatches?"TAB_OK":"TAB_FAIL", `row=${beforeLayout.rowHeight}->${item.layout.afterHeight}`, `w=${item.layout.width}`, `body=${item.bodyAt.length}`);
        }
      }
    }
    // 每个主题结束后保存一张窄屏 Enter 代表截图。
    await c.screenshot(`${result.cases.at(-1)?.label.includes("moonstone")?"c8-v0420-moonstone":"c8-v0420-obsidian"}-selection-380.png`).catch(()=>{});
  }
  result.afterMd=mdSnapshot();
  result.mdDiff=mdDiff(beforeMd,result.afterMd);
  result.afterDataKeys=dataJsonKeys().paths;
  result.newDataKeys=result.afterDataKeys.filter(p=>!beforeDataKeys.includes(p));
  if(!result.mdDiff.zeroDiff)result.failures.push(`MD差异 ${JSON.stringify(result.mdDiff)}`);
  if(result.newDataKeys.length)result.failures.push(`新增data键 ${result.newDataKeys.join(",")}`);

  // 其他控件持焦时跨 430：优先各页可见搜索输入；验证不被密度迁焦逻辑抢焦。
  for (const tab of tabs) {
    const label=`other-control/${tab}/700-380-430-431-700`;
    await prepare("obsidian",tab,700,"standard");
    const found=await c.eval(`(()=>{const v=${V_EXPR};const candidates=[...v.contentEl.querySelectorAll('input:not([type=hidden]),textarea,button.moxu-toggle,button.moxu-icon-button,.moxu-segment[data-view],.moxu-tab')];const e=candidates.find(x=>{const r=x.getBoundingClientRect(),cs=getComputedStyle(x);return r.width>20&&r.height>0&&cs.visibility!=='hidden'&&!x.disabled&&!x.closest('.moxu-density');});if(!e)return null;e.focus({preventScroll:true});return{tag:e.tagName,cls:String(e.className),text:(e.textContent||e.getAttribute('aria-label')||'').trim().slice(0,40),connected:e.isConnected}})()`,"聚焦其他可见控件");
    if(!found){result.otherControlFocus.push({label,status:"N/A_NO_VISIBLE_INPUT"});continue;}
    const samples=[];
    for(const width of [700,380,430,431,700]){
      await resize(width);await sleep(350);samples.push(await snap(`other-${width}`));
    }
    const ok=samples.every(s=>validActive(s)&&s.active.cls===found.cls);
    result.otherControlFocus.push({label,found,samples,passed:ok});
    if(!ok)result.failures.push(`${label}: 其他控件焦点被抢或丢失 ${samples.map(s=>`${s.width}:${s.active.tag}/${s.active.cls}`).join("|")}`);
  }
  result.originalDensity=originalDensity;
  result.passed=result.failures.length===0&&result.invalid.length===0;
} catch(error) {
  result.error=String(error.stack||error);result.failures.push(result.error);result.passed=false;
} finally {
  try {
    await c.eval(`(async()=>{const p=app.plugins.plugins['moxu-writing'];await p.setViewPrefs({listDensity:${JSON.stringify(originalDensity)}});const v=${V_EXPR};if(v){v.density=${JSON.stringify(originalDensity)};v.renderedDensity=${JSON.stringify(originalDensity)};v.render();}return true})()`,"恢复原密度偏好");
  } catch(error){result.restoreError=String(error);}
  result.finishedAt=new Date().toISOString();
  await saveJson("c8-density-selection-focus-v0422.json",result);
  console.log(JSON.stringify({passed:result.passed,cases:result.cases.length,invalid:result.invalid.length,failureCount:result.failures.length,otherControl:result.otherControlFocus.map(x=>({tab:x.label,status:x.status,passed:x.passed})),mdZero:result.mdDiff?.zeroDiff,newDataKeys:result.newDataKeys,error:result.error,restoreError:result.restoreError},null,2));
  c.close();
}
