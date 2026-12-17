// v0.4.15 终验共享运行时工具：仅驱动隔离 Obsidian，不修改产品源码。
import { writeFileSync, appendFileSync } from 'node:fs';
import { connect, sleep } from './cdp.mjs';
export { sleep } from './cdp.mjs';

export const ROOT = '/tmp/moxu-v0420-final';
export const OUT = '/trae/shared/agv2_66ee9636ad1d683be58f5692a396b735129f688b/moxu-req-v2/build-v0.4.20/evidence-final';
export const CHAPTER = '雾港/正文/第1章 雨夜归港.md';
export const OTHER = '雾港/变化/林澈决定查阅旧册.md';
export const cdpLog = `${OUT}/logs/cdp-commands.jsonl`;
process.env.MOXU_CDP_LOG = cdpLog;

export async function open() {
  const c = await connect();
  c.ev = (expression, label = expression) => c.eval(expression, label);
  return c;
}

export async function saveJson(name, value) {
  writeFileSync(`${OUT}/runtime/${name}`, JSON.stringify(value, null, 2));
}

export async function shot(c, name) {
  await c.screenshot(`${OUT}/screenshots/${name}.png`);
}

export const V_EXPR = `(() => app.workspace.getLeavesOfType('moxu-writing-view')
  .filter(l => l.getRoot() === app.workspace.rootSplit)
  .map(l => l.view).filter(v => v?.contentEl?.clientWidth > 100 && v.contentEl.querySelector('.moxu-tab'))
  .sort((a,b) => b.contentEl.clientWidth-a.contentEl.clientWidth)[0])()`;

export const SIDEBAR_V_EXPR = `(() => app.workspace.getLeavesOfType('moxu-writing-view')
  .map(l => l.view).filter(v => v?.isSidebarView?.() && v.contentEl.clientWidth > 0)
  .sort((a,b)=>b.contentEl.clientWidth-a.contentEl.clientWidth)[0])()`;

export function rectExpr(el) {
  return `(() => { const r=${el}?.getBoundingClientRect(); return r ? {x:r.x,y:r.y,top:r.top,right:r.right,bottom:r.bottom,left:r.left,width:r.width,height:r.height} : null; })()`;
}

export async function actualInstalled(c) {
  return c.ev(`(async()=>{
    const p=app.plugins.plugins['moxu-writing'];
    const adapter=app.vault.adapter;
    const base=app.vault.configDir+'/plugins/moxu-writing/';
    const read=async n=>{const b=await adapter.readBinary(base+n);const h=await crypto.subtle.digest('SHA-256',b);return [...new Uint8Array(h)].map(x=>x.toString(16).padStart(2,'0')).join('')};
    return {version:p?.manifest.version, dir:p?.manifest.dir, main:await read('main.js'),styles:await read('styles.css'),manifest:await read('manifest.json'),vault:app.vault.getName(),files:app.vault.getMarkdownFiles().length};
  })()`,'read installed SHA-256');
}

export async function closeModals(c) {
  await c.ev(`(() => { document.querySelectorAll('.modal-container .modal').forEach(m=>{const b=m.querySelector('.modal-close-button');b?.click();}); return document.querySelectorAll('.modal-container .modal').length; })()`,'close all modals');
  await sleep(400);
}

export async function setTheme(c, theme) {
  await c.ev(`(async()=>{app.vault.setConfig('theme',${JSON.stringify(theme)});await new Promise(r=>setTimeout(r,350));return {theme:app.vault.getConfig('theme'),dark:document.body.classList.contains('theme-dark')};})()`,'set theme');
}

export async function setViewport(c, width, height) {
  const result = await c.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await sleep(450);
  const size = await c.ev(`({w:innerWidth,h:innerHeight,outerW:outerWidth,outerH:outerHeight})`,'viewport');
  return { requested: {width,height}, ...size };
}

export async function clearViewport(c) {
  await c.send('Emulation.clearDeviceMetricsOverride');
  await sleep(400);
}

export async function realClick(c, expression, label) {
  const point = await c.ev(`(() => {
    const el=(${expression}); if(!el) return null;
    el.scrollIntoView({block:'nearest',inline:'nearest'});
    const r=el.getBoundingClientRect(); const x=r.left+r.width/2,y=r.top+r.height/2;
    const hit=document.elementFromPoint(x,y);
    return {x,y,width:r.width,height:r.height,disabled:!!el.disabled,text:(el.textContent||el.getAttribute('aria-label')||'').trim().slice(0,100),hit:hit?.tagName+'.'+String(hit?.className).slice(0,100)};
  })()`, `locate ${label}`);
  if (!point || point.width <= 0 || point.height <= 0) throw new Error(`不可点击 ${label}: ${JSON.stringify(point)}`);
  if (point.disabled) throw new Error(`控件被禁用 ${label}`);
  await c.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:point.x,y:point.y});
  await c.send('Input.dispatchMouseEvent',{type:'mousePressed',x:point.x,y:point.y,button:'left',buttons:1,clickCount:1});
  await c.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x,y:point.y,button:'left',buttons:0,clickCount:1});
  appendFileSync(cdpLog, JSON.stringify({at:new Date().toISOString(),realClick:label,point})+'\n');
  await sleep(80);
  return point;
}

export async function key(c, key, code = key, modifiers = 0) {
  const map={Escape:27,Enter:13,Tab:9,Space:32};
  const vk=map[key] ?? key.toUpperCase().charCodeAt(0);
  const type = key === 'Enter' ? 'keyDown' : 'keyDown';
  await c.send('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk,modifiers});
  if (key === 'Enter') await c.send('Input.dispatchKeyEvent',{type:'char',text:'\r',unmodifiedText:'\r',key,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk,modifiers});
  await c.send('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk,modifiers});
  await sleep(80);
}

export async function activeState(c) {
  return c.ev(`(() => {const a=document.activeElement;const r=a?.getBoundingClientRect?.();return {tag:a?.tagName??null,cls:typeof a?.className==='string'?a.className:String(a?.className?.baseVal??''),text:(a?.getAttribute?.('aria-label')||a?.textContent||'').replace(/\\s+/g,' ').trim().slice(0,160),connected:!!a?.isConnected,insideMarkdown:!!a?.closest?.('.markdown-source-view'),insideMoxu:!!a?.closest?.('.moxu-view'),insideModal:!!a?.closest?.('.modal-container'),rect:r?{top:r.top,bottom:r.bottom,left:r.left,right:r.right,width:r.width,height:r.height}:null};})()`,'active state');
}

export function assert(condition, message, failures) {
  if (!condition) failures.push(message);
}
