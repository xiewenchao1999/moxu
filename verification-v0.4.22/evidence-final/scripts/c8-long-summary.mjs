// C8 长摘要：真实 MD/YAML 临时长文本 -> reloadSnapshot -> 同一节点切密度；明暗各一轮，结束恢复原文件。
import { connect, saveJson, shot, sleep, V_EXPR, setTheme, assert } from "./cdp.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { VAULT } from "./cdp.mjs";

const c = await connect();
const result = { schema: "moxu-v0417-c8-long-summary-real/v1", startedAt: new Date().toISOString(), samples: [], failures: [], restored: [] };
const long = "长摘要连续文本用于验证两行截断与高度单调，包含人物林澈、地点灯塔、伏笔旧印以及足够的换行机会。".repeat(24);
const targets = [
  { key: "entity-card", tab: "bible", path: "雾港/地点/灯塔.md", field: "summary", selector: ".moxu-entity-card > p", setup: "location" },
  { key: "thread-summary", tab: "threads", path: "雾港/伏笔/值守日期.md", field: "summary", selector: ".moxu-thread-summary", setup: "thread" },
  { key: "change-detail", tab: "threads", path: "雾港/变化/林澈决定查阅旧册.md", field: "after", selector: ".moxu-change-detail p", setup: "change" },
];
const originals = new Map();

function setYamlScalar(text, field, value) {
  const match = text.match(/^---\n([\s\S]*?)\n---/);
  if (!match) throw new Error("无 YAML frontmatter");
  const yaml = match[1];
  const re = new RegExp(`^${field}:.*$`, "m");
  if (!re.test(yaml)) throw new Error(`缺字段 ${field}`);
  const escaped = JSON.stringify(value);
  const nextYaml = yaml.replace(re, `${field}: ${escaped}`);
  return text.replace(match[0], `---\n${nextYaml}\n---`);
}

async function setupView(target) {
  await c.eval(`(async()=>{
    const v=${V_EXPR};v.tab=${JSON.stringify(target.tab)};v.tabTouched=true;v.planDetailOpen=false;
    if(${JSON.stringify(target.setup)}==='location'){v.bibleSubview='cards';v.bibleKind='location';v.outlineQuery='';}
    if(${JSON.stringify(target.setup)}==='thread'){v.threadSubview='foreshadow';v.threadView='list';v.threadFilter='all';}
    if(${JSON.stringify(target.setup)}==='change'){v.threadSubview='changes';v.changeQuery='';v.changeField='';v.changeStatus='all';v.changeCharacter=undefined;v.changeShown=50;}
    if(${JSON.stringify(target.setup)}==='write'){v.companionTab='write';v.focusChapterPath=${JSON.stringify(target.path)};}
    v.render();await new Promise(r=>setTimeout(r,500));return true;
  })()`, `准备 ${target.key} 页面`);
  await sleep(500);
}

async function chooseDensity(density) {
  // 点击会重建 DOM；每次重新查询，不保留旧节点引用。
  const clicked = await c.eval(`(()=>{const v=${V_EXPR};const b=[...v.contentEl.querySelectorAll('.moxu-density [data-density="${density}"]')].find(x=>x.getBoundingClientRect().width>0&&!x.disabled);if(!b)return false;b.click();return true})()`, `选择 ${density}`);
  if (!clicked) throw new Error(`密度按钮不可用 ${density}`);
  await sleep(500);
}

async function measure(target, density, theme) {
  return c.eval(`(()=>{
    const v=${V_EXPR};const root=v.contentEl;
    const nodes=[...root.querySelectorAll(${JSON.stringify(target.selector)})].filter(e=>{
      if(${JSON.stringify(target.key)}==='entity-card')return e.closest('.moxu-entity-card')?.querySelector('.moxu-entity-title')?.textContent?.includes('灯塔');
      if(${JSON.stringify(target.key)}==='change-detail')return e.closest('.moxu-change-card')?.dataset.changePath===${JSON.stringify(target.path)} && e.previousElementSibling?.textContent==='之后';
      if(${JSON.stringify(target.key)}==='thread-summary')return e.closest('[data-path]')?.dataset.path===${JSON.stringify(target.path)} || e.closest('.moxu-thread')?.innerText?.includes('晚了三年');
      return true;
    });
    const visible=nodes.filter(e=>{const r=e.getBoundingClientRect(),cs=getComputedStyle(e);return r.width>0&&r.height>0&&cs.display!=='none'&&cs.visibility!=='hidden'});
    const el=visible[0]??nodes[0];
    if(!el)return {missing:true,count:nodes.length,tab:v.tab,density:v.renderedDensity};
    const card=el.closest('.moxu-entity-card,.moxu-change-card,.moxu-thread,.moxu-panel');
    const r=el.getBoundingClientRect(),cr=card?.getBoundingClientRect(),cs=getComputedStyle(el);
    const lh=parseFloat(cs.lineHeight)||0;
    const range=document.createRange();range.selectNodeContents(el);const rects=[...range.getClientRects()].filter(x=>x.width>0&&x.height>0);
    const lines=lh?Math.round(r.height/lh):null;
    return {key:${JSON.stringify(target.key)},theme:${JSON.stringify(theme)},density:${JSON.stringify(density)},actualDensity:v.renderedDensity,tab:v.tab,count:nodes.length,visibleCount:visible.length,
      width:root.clientWidth,textLength:el.textContent.length,textPrefix:el.textContent.slice(0,50),rect:{top:r.top,bottom:r.bottom,left:r.left,right:r.right,width:r.width,height:r.height},height:r.height,clientHeight:el.clientHeight,scrollHeight:el.scrollHeight,
      lineHeight:cs.lineHeight,fontSize:cs.fontSize,display:cs.display,overflow:cs.overflow,webkitBoxOrient:cs.webkitBoxOrient,webkitLineClamp:cs.webkitLineClamp,lineClamp:cs.lineClamp,whiteSpace:cs.whiteSpace,
      estimatedLines:lines,rangeRects:rects.length,cardHeight:cr?.height??null,cardClass:card?.className??null,
      expandedDetail:!!el.closest('.moxu-entity-card-detail'),overflowDoc:document.documentElement.scrollWidth>innerWidth};
  })()`, `测量 ${target.key} ${density} ${theme}`);
}

try {
  await c.eval(`(async()=>{app.workspace.leftSplit?.collapse?.();app.workspace.rightSplit?.collapse?.();const v=${V_EXPR};v.tabTouched=true;return true})()`, "准备长摘要");
  await c.send("Emulation.setDeviceMetricsOverride", { width: 1244, height: 1000, deviceScaleFactor: 1, mobile: false }); await sleep(600);
  for (const target of targets) {
    const abs = `${VAULT}/${target.path}`;
    const original = readFileSync(abs, "utf8"); originals.set(abs, original);
    writeFileSync(abs, setYamlScalar(original, target.field, long), "utf8");
    result.restored.push(target.path);
  }
  await c.eval(`(async()=>{const p=app.plugins.plugins['moxu-writing'];await p.reloadSnapshot(true);await new Promise(r=>setTimeout(r,700));return true})()`, "重新加载真实快照");
  for (const theme of ["obsidian", "moonstone"]) {
    await setTheme(c, theme);
    for (const target of targets) {
      await setupView(target);
      for (const density of ["dense", "standard", "comfy"]) {
        await chooseDensity(density);
        const sample = await measure(target, density, theme);
        result.samples.push(sample);
        if (sample.missing) result.failures.push(`${theme}/${target.key}/${density}: 缺摘要节点（tab=${sample.tab}）`);
        else {
          if (sample.actualDensity !== density) result.failures.push(`${theme}/${target.key}/${density}: actual=${sample.actualDensity}`);
          if (density === "dense") {
            if (sample.display === "none" || sample.height <= 0) result.failures.push(`${theme}/${target.key}/dense: 摘要被隐藏而非单行 display=${sample.display}`);
            else if (sample.webkitLineClamp !== "1" && sample.lineClamp !== "1") result.failures.push(`${theme}/${target.key}/dense: line-clamp=${sample.webkitLineClamp}/${sample.lineClamp}`);
          } else {
            if (sample.webkitLineClamp !== "2" && sample.lineClamp !== "2") result.failures.push(`${theme}/${target.key}/${density}: 非两行 clamp=${sample.webkitLineClamp}/${sample.lineClamp}`);
            if (sample.estimatedLines > 2.2) result.failures.push(`${theme}/${target.key}/${density}: estimated lines=${sample.estimatedLines}, height=${sample.height}`);
          }
          if (sample.overflowDoc) result.failures.push(`${theme}/${target.key}/${density}: 文档横向溢出`);
        }
      }
      const trio = result.samples.filter(s => s.theme === theme && s.key === target.key && !s.missing);
      const by = Object.fromEntries(trio.map(s => [s.density, s]));
      if (by.dense && by.standard && by.comfy) {
        if (!(by.dense.height <= by.standard.height + 0.6 && by.standard.height <= by.comfy.height + 0.6)) result.failures.push(`${theme}/${target.key}: 高度非单调 dense=${by.dense.height} standard=${by.standard.height} comfy=${by.comfy.height}`);
        if (!(by.standard.height <= by.comfy.height + 0.6)) result.failures.push(`${theme}/${target.key}: comfy 比 standard 矮`);
      }
      await shot(c, `c8-long-${theme}-${target.key}-comfy`);
    }
  }
  result.passed = result.failures.length === 0;
} catch (e) { result.error=String(e.stack||e);result.passed=false;result.failures.push(result.error);await shot(c,"c8-long-ERROR"); }
finally {
  for (const [abs, original] of originals) { try { writeFileSync(abs, original, "utf8"); } catch (e) { result.restoreErrors = [...(result.restoreErrors||[]), String(e)]; } }
  try { await c.eval(`(async()=>{await app.plugins.plugins['moxu-writing'].reloadSnapshot(true);return true})()`, "恢复后刷新"); } catch {}
  result.finishedAt=new Date().toISOString();saveJson("c8-long-summary-real.json",result);
  console.log(JSON.stringify({passed:result.passed,failures:result.failures.slice(0,40),count:result.failures.length,samples:result.samples.map(s=>({key:s.key,theme:s.theme,d:s.density,h:s.height,lines:s.estimatedLines,clamp:s.webkitLineClamp,display:s.display,missing:s.missing,card:s.cardHeight}))},null,2));
  c.close();
}
