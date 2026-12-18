// 性能基线用 CDP 工具：只连接隔离 Obsidian，记录表达式与耗时。
import { appendFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export const DEFAULT_PORT = process.env.MOXU_CDP_PORT || "9333";
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
    return this;
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression, label = "eval", { log } = {}) {
    const started = Date.now();
    const result = await this.send("Runtime.evaluate", {
      expression, awaitPromise: true, returnByValue: true, userGesture: true,
    });
    if (log) appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), label, ms: Date.now() - started, expression: expression.slice(0, 2000), result }) + "\n");
    if (result.exceptionDetails) throw new Error(`eval failed: ${JSON.stringify(result.exceptionDetails)}\nexpr=${expression.slice(0,500)}`);
    return result.result?.value;
  }
  async screenshot(path) {
    const result = await this.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    writeFileSync(path, Buffer.from(result.data, "base64"));
    return path;
  }
  close() { this.ws.close(); }
}

export async function connect(port = DEFAULT_PORT) {
  const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = list.find((item) => item.type === "page" && item.url.startsWith("app://obsidian.md/")) ?? list.find((item) => item.type === "page");
  if (!page) throw new Error("no CDP page");
  const cdp = await new CDP(page.webSocketDebuggerUrl).open();
  cdp.pageInfo = page;
  return cdp;
}

export function saveJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2));
  return path;
}
