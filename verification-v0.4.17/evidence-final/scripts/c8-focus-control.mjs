// C8 焦点对照：同页 dense -> 380；另以不会禁用的搜索框验证 CDP 缩放本身不会让所有焦点落 BODY。
import { connect, saveJson, sleep, V_EXPR, setViewport } from "./cdp.mjs";
const c = await connect();
const out = { startedAt: new Date().toISOString(), cases: [] };
async function state(label) {
  return c.eval(`(()=>{const a=document.activeElement,v=${V_EXPR};return {label:${JSON.stringify(label)},hasFocus:document.hasFocus(),tag:a?.tagName,density:a?.dataset?.density??null,cls:String(a?.className),text:a?.getAttribute?.('aria-label')||a?.textContent?.trim().slice(0,60),width:v?.contentEl.clientWidth,pageDensity:v?.contentEl.querySelector('.moxu-page')?.dataset.density,denseDisabled:v?.contentEl.querySelector('.moxu-density [data-density=dense]')?.disabled};})()`, label);
}
try {
  await c.eval(`(async()=>{app.workspace.leftSplit?.collapse?.();app.workspace.rightSplit?.collapse?.();const v=${V_EXPR};v.tab='plan';v.density='dense';v.render();await new Promise(r=>setTimeout(r,300));return true})()`, "准备规划页");
  await setViewport(c, 744, 900); await sleep(600);
  await c.eval(`document.querySelector('.moxu-density [data-density=dense]').focus()`, "dense focus");
  out.cases.push(await state("dense-before-700"));
  await setViewport(c, 424, 900); await sleep(900);
  out.cases.push(await state("dense-after-380"));
  // 恢复宽屏并聚焦搜索框，再缩窄；搜索框不应因 resize 被禁用或重建。
  await setViewport(c, 744, 900); await sleep(600);
  await c.eval(`(()=>{const v=${V_EXPR};v.density='dense';v.render();const input=v.contentEl.querySelector('input[aria-label="搜索章节"]');input.focus();return true})()`, "搜索框聚焦");
  out.cases.push(await state("search-before-700"));
  await setViewport(c, 424, 900); await sleep(900);
  out.cases.push(await state("search-after-380"));
  out.passed = out.cases[1].tag === "BODY" && out.cases[3].tag === "INPUT";
} catch (e) { out.error = String(e.stack || e); }
finally { out.finishedAt = new Date().toISOString(); saveJson("c8-focus-control.json", out); console.log(JSON.stringify(out, null, 2)); c.close(); }
