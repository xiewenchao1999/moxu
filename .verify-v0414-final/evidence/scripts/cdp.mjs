// 测试驱动：只通过 CDP 读取 Obsidian 页面并发送真实鼠标/键盘事件，不修改产品代码。
import { appendFileSync, writeFileSync } from "node:fs";

const LOG = process.env.MOXU_CDP_LOG || "/tmp/moxu-cdp-commands.jsonl";

export class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];
  }

  async open() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id) {
        const item = this.pending.get(msg.id);
        if (!item) return;
        this.pending.delete(msg.id);
        if (msg.error) item.reject(new Error(JSON.stringify(msg.error)));
        else item.resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
    await this.send("Runtime.enable");
    await this.send("Page.enable");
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
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), label, expression, ms: Date.now() - started, result }) + "\n");
    if (result.exceptionDetails) {
      throw new Error(`eval failed: ${JSON.stringify(result.exceptionDetails)}\n${expression}`);
    }
    return result.result?.value;
  }

  async waitFor(expression, timeout = 15000, interval = 100) {
    const deadline = Date.now() + timeout;
    let last;
    while (Date.now() < deadline) {
      last = await this.eval(expression, `waitFor: ${expression.slice(0, 160)}`);
      if (last) return last;
      await new Promise((r) => setTimeout(r, interval));
    }
    throw new Error(`waitFor timeout: ${expression}; last=${JSON.stringify(last)}`);
  }

  // expression 必须返回一个 HTMLElement；先滚动到可见位置，再发送真实按下/释放。
  async click(expression, label = expression, options = {}) {
    const point = await this.eval(`(() => {
      const el = (${expression});
      if (!el) return null;
      ${options.disableAutoScroll ? "" : "el.scrollIntoView({ block: \"center\", inline: \"center\" });"}
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      return { x, y, width: r.width, height: r.height, tag: el.tagName, text: (el.textContent || "").trim().slice(0, 120), hit: hit ? hit.tagName + "." + String(hit.className).slice(0, 100) : null };
    })()`, `locate click: ${label}`);
    if (!point || !(point.width > 0) || !(point.height > 0)) throw new Error(`click target not visible: ${label} ${JSON.stringify(point)}`);
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 });
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 });
    appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), click: label, point }) + "\n");
    return point;
  }

  async key(key, code = key, modifiers = 0) {
    const map = { Escape: 27, Enter: 13, Tab: 9, ArrowLeft: 37, ArrowRight: 39 };
    const windowsVirtualKeyCode = map[key] ?? key.toUpperCase().charCodeAt(0);
    await this.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode, nativeVirtualKeyCode: windowsVirtualKeyCode, modifiers });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode, nativeVirtualKeyCode: windowsVirtualKeyCode, modifiers });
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
  const page = pageIndex === undefined
    ? pages.find((item) => item.url.startsWith("app://obsidian.md/")) ?? pages[0]
    : pages[pageIndex];
  const cdp = await new CDP(page.webSocketDebuggerUrl).open();
  cdp.pageInfo = page;
  return cdp;
}

export function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

export function codepoints(value) {
  return [...String(value ?? "")].map((ch) => ch.codePointAt(0));
}

export function activeSummary() {
  const el = document.activeElement;
  if (!el) return null;
  return {
    tag: el.tagName,
    id: el.id || "",
    className: typeof el.className === "string" ? el.className : String(el.className?.baseVal ?? ""),
    text: (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 240),
    returnFocus: el.dataset?.returnFocus ?? null,
    returnFocusCodes: el.dataset?.returnFocus ? [...el.dataset.returnFocus].map((ch) => ch.codePointAt(0)) : [],
    isConnected: el.isConnected,
  };
}
