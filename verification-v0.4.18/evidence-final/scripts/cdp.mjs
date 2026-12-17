// v0.4.17 终验 CDP 驱动：仅连接隔离 Obsidian，所有表达式写入 JSONL 审计日志。
import { appendFileSync, writeFileSync } from "node:fs";

export const OUT = "/trae/shared/agv2_66ee9636ad1d683be58f5692a396b735129f688b/moxu-req-v2/build-v0.4.18/evidence-final";
export const VAULT = "/tmp/moxu-v0418-vault";
export const cdpLog = `${OUT}/logs/cdp-commands.jsonl`;

export class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
  }
  async open() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", (event) => {
      const msg = JSON.parse(event.data);
      if (!msg.id) return;
      const item = this.pending.get(msg.id);
      if (!item) return;
      this.pending.delete(msg.id);
      if (msg.error) item.reject(new Error(JSON.stringify(msg.error)));
      else item.resolve(msg.result);
    });
    await this.send("Runtime.enable");
    await this.send("Page.enable");
    await this.send("Page.bringToFront").catch(() => undefined);
    return this;
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression, label = expression) {
    const started = Date.now();
    const result = await this.send("Runtime.evaluate", {
      expression, awaitPromise: true, returnByValue: true, userGesture: true,
    });
    appendFileSync(cdpLog, JSON.stringify({ at: new Date().toISOString(), label, expression, ms: Date.now() - started, result }) + "\n");
    if (result.exceptionDetails) throw new Error(`eval failed: ${JSON.stringify(result.exceptionDetails)}\n${expression}`);
    return result.result?.value;
  }
  async waitFor(expression, timeout = 15000, interval = 100) {
    const deadline = Date.now() + timeout;
    let last;
    while (Date.now() < deadline) {
      last = await this.eval(expression, `waitFor: ${expression.slice(0, 180)}`);
      if (last) return last;
      await sleep(interval);
    }
    throw new Error(`waitFor timeout: ${expression}; last=${JSON.stringify(last)}`);
  }
  async click(expression, label = expression, options = {}) {
    const point = await this.eval(`(() => {
      const el = (${expression}); if (!el) return null;
      ${options.disableAutoScroll ? "" : "el.scrollIntoView({block:'center',inline:'nearest'});"}
      const r = el.getBoundingClientRect(); const x=r.left+r.width/2, y=r.top+r.height/2;
      const hit=document.elementFromPoint(x,y);
      return {x,y,width:r.width,height:r.height,disabled:!!el.disabled,tag:el.tagName,text:(el.textContent||el.getAttribute('aria-label')||'').trim().slice(0,160),hit:hit?hit.tagName+'.'+String(hit.className).slice(0,100):null};
    })()`, `locate click: ${label}`);
    if (!point || point.width <= 0 || point.height <= 0) throw new Error(`click target not visible: ${label} ${JSON.stringify(point)}`);
    if (point.disabled && !options.allowDisabled) throw new Error(`click target disabled: ${label}`);
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", buttons: 1, clickCount: options.clickCount ?? 1 });
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", buttons: 0, clickCount: options.clickCount ?? 1 });
    appendFileSync(cdpLog, JSON.stringify({ at: new Date().toISOString(), realClick: label, point }) + "\n");
    await sleep(options.wait ?? 100);
    return point;
  }
  async key(key, code = key, modifiers = 0) {
    const map = { Escape: 27, Enter: 13, Tab: 9, Space: 32, ArrowLeft: 37, ArrowRight: 39 };
    const vk = map[key] ?? key.toUpperCase().charCodeAt(0);
    const params = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
    await this.send("Input.dispatchKeyEvent", { type: "keyDown", ...params });
    if (key === "Enter" || key === "Space") await this.send("Input.dispatchKeyEvent", { type: "char", text: key === "Enter" ? "\r" : " ", unmodifiedText: key === "Enter" ? "\r" : " ", ...params });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...params });
    await sleep(100);
  }
  async screenshot(path) {
    const result = await this.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    writeFileSync(path, Buffer.from(result.data, "base64"));
    return path;
  }
  close() { this.ws.close(); }
}

export async function connect(pageIndex) {
  const port = process.env.MOXU_CDP_PORT || "9333";
  const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const pages = list.filter((item) => item.type === "page");
  if (!pages.length) throw new Error("no CDP page");
  const page = pageIndex === undefined ? pages.find((item) => item.url.startsWith("app://obsidian.md/")) ?? pages[0] : pages[pageIndex];
  const cdp = await new CDP(page.webSocketDebuggerUrl).open();
  cdp.pageInfo = page;
  return cdp;
}

export function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
export function saveJson(name, value) { writeFileSync(`${OUT}/runtime/${name}`, JSON.stringify(value, null, 2)); }
export async function shot(c, name) { await c.screenshot(`${OUT}/screenshots/${name}.png`); }

export const V_EXPR = `(() => app.workspace.getLeavesOfType('moxu-writing-view')
  .filter(l => l.getRoot() === app.workspace.rootSplit)
  .map(l => l.view).filter(v => v?.contentEl?.clientWidth > 0 && v.contentEl.querySelector('.moxu-tab'))
  .sort((a,b) => b.contentEl.clientWidth-a.contentEl.clientWidth)[0])()`;
export const SIDEBAR_V_EXPR = `(() => app.workspace.getLeavesOfType('moxu-writing-view')
  .map(l => l.view).filter(v => v?.isSidebarView?.() && v.contentEl.clientWidth > 0)
  .sort((a,b)=>b.contentEl.clientWidth-a.contentEl.clientWidth)[0])()`;

export async function actualInstalled(c) {
  return c.eval(`(async()=>{
    const p=app.plugins.plugins['moxu-writing'];
    const adapter=app.vault.adapter, base=app.vault.configDir+'/plugins/moxu-writing/';
    const read=async n=>{const b=await adapter.readBinary(base+n);const h=await crypto.subtle.digest('SHA-256',b);return [...new Uint8Array(h)].map(x=>x.toString(16).padStart(2,'0')).join('')};
    return {version:p?.manifest.version,dir:p?.manifest.dir,main:await read('main.js'),styles:await read('styles.css'),manifest:await read('manifest.json'),vault:app.vault.getName(),path:app.vault.adapter.basePath,files:app.vault.getMarkdownFiles().length};
  })()`, "核对实际安装版本与 SHA");
}

export async function setTheme(c, theme) {
  return c.eval(`(async()=>{app.vault.setConfig('theme',${JSON.stringify(theme)});await new Promise(r=>setTimeout(r,400));return {theme:app.vault.getConfig('theme'),dark:document.body.classList.contains('theme-dark')};})()`, "切换明暗主题");
}
export async function setViewport(c, width, height) {
  await c.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await sleep(500);
  return c.eval(`({w:innerWidth,h:innerHeight,outerW:outerWidth,outerH:outerHeight})`, "读取 CDP 视口");
}
export async function clearViewport(c) {
  await c.send("Emulation.clearDeviceMetricsOverride");
  await sleep(500);
}
export function assert(condition, message, failures) { if (!condition) failures.push(message); }
