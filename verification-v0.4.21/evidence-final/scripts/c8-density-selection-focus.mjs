// v0.4.19 补充缺陷：真实鼠标/Enter 选择密度后，整页 render 是否把焦点落在 BODY。
// 与 c8-focus-matrix-v0419.mjs 的“跨 430 前重新聚焦 dense”不同，本脚本专门测主动选择密度后的持续焦点。
import { execFileSync } from "node:child_process";
import { connect, saveJson, sleep, V_EXPR, setTheme, assert } from "./cdp.mjs";
import { mdSnapshot, mdDiff, dataJsonKeys } from "./vault-hash.mjs";

const c = await connect();
const WID = process.env.MOXU_MAIN_WINDOW || execFileSync("xdotool", ["search", "--onlyvisible", "--name", "moxu-v0421-vault - Obsidian"], { env: { ...process.env, DISPLAY: ":99" }, encoding: "utf8" }).trim().split("\n")[0];
const activate = () => { try { execFileSync("xdotool", ["windowactivate", "--sync", WID], { env: { ...process.env, DISPLAY: ":99" }, stdio: "ignore" }); } catch {} };
const tabs = ["plan", "bible", "threads", "project"];
const themes = ["obsidian", "moonstone"];
const widths = [700, 380];
const modes = ["mouse", "enter"];
const result = {
  schema: "moxu-v0419-c8-density-selection-focus/v1",
  startedAt: new Date().toISOString(),
  defectId: "V0419-C8-DENSITY-SELECTION-FOCUS-BODY",
  severity: "P2",
  severityBasis: "build-v0.4.8/需求收口裁定.md：实测焦点丢失至少按 P2 起步；最终级别可由需求书面复核，不得由测试自行降级。",
  cases: [], failures: [], bodyCases: [], notes: [],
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
    const v=${V_EXPR}, a=document.activeElement;
    return {
      phase: ${JSON.stringify("")}, at: Math.round(performance.now()), hasFocus: document.hasFocus(),
      width: v?.contentEl?.clientWidth, tab: v?.tab, density: v?.density, renderedDensity: v?.renderedDensity,
      active: { tag: a?.tagName, density: a?.dataset?.density ?? null, cls: typeof a?.className === "string" ? a.className : "", text: (a?.textContent || "").trim().slice(0,40), connected: !!a?.isConnected }
    };
  })()`.replace('phase: ""', `phase: ${JSON.stringify(phase)}`), "密度选择后焦点样本");
}
async function prepare(theme, tab, targetWidth, fromDensity) {
  await setTheme(c, theme);
  await c.send("Emulation.clearDeviceMetricsOverride");
  await sleep(250);
  activate();
  await c.eval(`(async () => {
    app.workspace.leftSplit?.collapse?.(); app.workspace.rightSplit?.collapse?.();
    let leaf=app.workspace.getLeavesOfType('moxu-writing-view').find(l=>l.getRoot()===app.workspace.rootSplit&&l.view.contentEl.clientWidth>100);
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

try {
  result.installed = await c.eval("app.plugins.plugins['moxu-writing'].manifest.version", "核对版本");
  for (const theme of themes) {
    for (const tab of tabs) {
      for (const targetWidth of widths) {
        for (const mode of modes) {
          // 700：dense→standard；380：standard→comfy。两种选择都会触发既有 render。
          const from = targetWidth <= 430 ? "standard" : "dense";
          const to = targetWidth <= 430 ? "comfy" : "standard";
          const label = `${theme}/${tab}/${targetWidth}/${mode}/${from}-to-${to}`;
          const actualWidth = await prepare(theme, tab, targetWidth, from);
          const point = await targetPoint(to);
          const item = { label, theme, tab, requestedWidth: targetWidth, actualWidth, mode, from, to, point, samples: [] };
          if (!point || point.disabled || point.hit !== "BUTTON") {
            item.invalidReason = `目标不可点击：${JSON.stringify(point)}`;
            result.cases.push(item); result.failures.push(`${label}: ${item.invalidReason}`);
            console.log(label, "INVALID", JSON.stringify(point));
            continue;
          }
          if (mode === "mouse") {
            await c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
            await c.send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", buttons: 1, clickCount: 1 });
            item.samples.push(await snap("after-mousedown-before-release"));
            await c.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", buttons: 0, clickCount: 1 });
            item.samples.push(await snap("after-release-0ms"));
          } else {
            await c.eval(`(() => { const v=${V_EXPR}; const b=[...v.contentEl.querySelectorAll('.moxu-density [data-density="${to}"]')].find(x=>x.getBoundingClientRect().width>0); b.focus({preventScroll:true}); return true; })()`, "Enter 前聚焦目标");
            item.samples.push(await snap("before-enter"));
            await c.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
            await c.send("Input.dispatchKeyEvent", { type: "char", text: "\r", unmodifiedText: "\r", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
            await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
            item.samples.push(await snap("after-enter-0ms"));
          }
          for (const ms of [30, 120, 800]) {
            await sleep(ms === 30 ? 30 : ms === 120 ? 90 : 680);
            item.samples.push(await snap(`after-${ms}ms`));
          }
          // 记录从 BODY 按一次 Tab 的去向，证明键盘能否自行回到文档，不把它当成焦点未丢失。
          await c.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
          await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
          await sleep(80);
          item.samples.push(await snap("after-recovery-tab"));
          // mousedown 位于 click/render 之前，密度仍是旧值；密度应用只检查 release/Enter 之后的样本。
          const post = item.samples.filter(s => ["after-release-0ms", "after-enter-0ms", "after-30ms", "after-120ms", "after-800ms"].includes(s.phase));
          item.beforeValid = item.samples[0]?.hasFocus && item.samples[0]?.active?.density === to;
          item.bodyAt = post.filter(s => s.active.tag === "BODY" || s.active.tag === "HTML").map(s => s.phase);
          item.hasFocusAll = post.every(s => s.hasFocus);
          item.densityApplied = post.every(s => s.density === to && s.renderedDensity === to);
          if (!item.beforeValid) result.failures.push(`${label}: 前置目标未持焦 ${JSON.stringify(item.samples[0]?.active)}`);
          if (item.bodyAt.length) {
            result.bodyCases.push(label);
            result.failures.push(`${label}: 选择后 ${item.bodyAt.join(",")} 落 BODY/HTML；hasFocus=${item.hasFocusAll}`);
          }
          if (!item.densityApplied) result.failures.push(`${label}: 密度未正确应用`);
          result.cases.push(item);
          await saveJson("c8-density-selection-focus.json", result);
          console.log(label, item.bodyAt.length ? `BODY ${item.bodyAt.join(",")}` : "NO_BODY", `tab=${item.samples.at(-1)?.active?.tag}/${item.samples.at(-1)?.active?.density}`);
        }
      }
    }
  }
  result.afterMd = mdSnapshot();
  result.mdDiff = mdDiff(beforeMd, result.afterMd);
  result.afterDataKeys = dataJsonKeys().paths;
  result.newDataKeys = result.afterDataKeys.filter(p => !beforeDataKeys.includes(p));
  assert(result.mdDiff.zeroDiff, "密度选择改写 MD", result.failures);
  assert(result.newDataKeys.length === 0, `新增 data.json 键：${result.newDataKeys.join(",")}`, result.failures);
  result.originalDensity = originalDensity;
  result.passed = result.failures.length === 0;
  result.confirmedOpenP2 = result.bodyCases.length > 0;
} catch (error) {
  result.error = String(error.stack || error);
  result.failures.push(result.error);
  result.passed = false;
} finally {
  // 恢复测试前的既有密度偏好值；这是 data.json 既有键，不是新增事务状态。
  try {
    await c.eval(`(async () => { const p=app.plugins.plugins['moxu-writing']; await p.setViewPrefs({listDensity:${JSON.stringify(originalDensity)}}); const v=${V_EXPR}; if (v) { v.density=${JSON.stringify(originalDensity)}; v.renderedDensity=${JSON.stringify(originalDensity)}; v.render(); } return true; })()`, "恢复原密度偏好");
  } catch (error) { result.restoreError = String(error); }
  result.finishedAt = new Date().toISOString();
  await saveJson("c8-density-selection-focus.json", result);
  console.log(JSON.stringify({ passed: result.passed, confirmedOpenP2: result.confirmedOpenP2, cases: result.cases.length, bodyCases: result.bodyCases.length, failureCount: result.failures.length, mdZero: result.mdDiff?.zeroDiff, newDataKeys: result.newDataKeys, error: result.error, restoreError: result.restoreError }, null, 2));
  c.close();
}
