// @vitest-environment happy-dom

import { beforeAll, describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { get as httpGet } from "node:http";
import WebSocket from "ws";
import { build } from "esbuild";
import { renderReviewRow, type ReviewHost, type ReviewTarget } from "../src/ui/review-ui";
import { ReviewContentConflictError } from "../src/vault/review-service";
import type { EntityRecord } from "../src/domain/types";
import type { App } from "obsidian";

beforeAll(() => {
  const window = new Window();
  for (const key of [
    "document", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLSelectElement",
    "KeyboardEvent", "Event", "Node", "MouseEvent", "requestAnimationFrame", "window",
  ] as const) {
    Object.assign(globalThis, { [key]: window[key as keyof Window] });
  }
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.empty = function (this: HTMLElement) { this.replaceChildren(); };
  proto.addClass = function (this: HTMLElement, ...classes: string[]) { this.classList.add(...classes); };
  proto.removeClass = function (this: HTMLElement, ...classes: string[]) { this.classList.remove(...classes); };
  proto.toggleClass = function (this: HTMLElement, name: string, force?: boolean) { this.classList.toggle(name, force); };
  proto.setText = function (this: HTMLElement, text: string) { this.textContent = text; };
  proto.createDiv = function (this: HTMLElement, options?: { cls?: string; text?: string; attr?: Record<string, string> }) {
    const el = this.ownerDocument.createElement("div");
    if (options?.cls) el.className = options.cls;
    if (options?.text) el.textContent = options.text;
    for (const [key, value] of Object.entries(options?.attr ?? {})) el.setAttribute(key, value);
    this.append(el);
    return el;
  };
  proto.createSpan = function (this: HTMLElement, options?: { cls?: string; text?: string; attr?: Record<string, string> }) {
    const el = this.ownerDocument.createElement("span");
    if (options?.cls) el.className = options.cls;
    if (options?.text) el.textContent = options.text;
    for (const [key, value] of Object.entries(options?.attr ?? {})) el.setAttribute(key, value);
    this.append(el);
    return el;
  };
  proto.createEl = function (this: HTMLElement, tag: string, options?: { cls?: string; text?: string; attr?: Record<string, string> }) {
    const el = this.ownerDocument.createElement(tag);
    if (options?.cls) el.className = options.cls;
    if (options?.text) el.textContent = options.text;
    for (const [key, value] of Object.entries(options?.attr ?? {})) {
      if (key === "type" && tag === "input") (el as HTMLInputElement).type = value;
      else el.setAttribute(key, value);
    }
    this.append(el);
    return el;
  };
});

function note(): EntityRecord {
  return {
    path: "书/人物/林澈.md", title: "林澈", kind: "character", aliases: [], mtime: 1, links: [],
    state: "保持沉默", desire: "查明旧册", fear: "失去同伴",
  };
}

function reviewHost(confirm: ReviewHost["confirm"]): ReviewHost {
  return {
    app: {} as App, receipts: {}, dataBlocked: false,
    evaluate: async () => ({
      visible: true, status: "none", emptyContent: false, fieldsChanged: false,
      bodyChanged: false, sourceUnavailable: false, identityMismatch: false, unsupportedVersion: false, reasons: [],
    }),
    confirm, reloadLatest: vi.fn(), requestRender: vi.fn(), openNote: vi.fn(),
  };
}

function findButton(root: ParentNode, text: string): HTMLButtonElement {
  const button = [...root.querySelectorAll("button")].find((item) => item.textContent?.trim() === text);
  if (!button) throw new Error(`找不到按钮：${text}`);
  return button;
}

/** happy-dom 不模拟禁用按钮失焦；这里验证事件接线，真实失焦由 Chromium/CDP 用例覆盖。 */
function pointerClick(button: HTMLButtonElement) {
  button.focus();
  expect(document.activeElement).toBe(button);
  const init = { bubbles: true, cancelable: true, button: 0, buttons: 1 };
  button.dispatchEvent(new MouseEvent("mouseover", init));
  button.dispatchEvent(new MouseEvent("mousedown", init));
  button.dispatchEvent(new MouseEvent("mouseup", { ...init, buttons: 0 }));
  button.dispatchEvent(new MouseEvent("click", { ...init, buttons: 0, detail: 1 }));
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function assertFocusAtSamples(expected: HTMLElement, modal: HTMLElement) {
  for (const ms of [0, 30, 120, 800]) {
    await wait(ms);
    expect(document.activeElement, `失败后 ${ms}ms`).toBe(expected);
    expect(document.activeElement?.tagName, `失败后 ${ms}ms`).not.toBe("BODY");
    expect(modal.contains(document.activeElement), `失败后 ${ms}ms`).toBe(true);
  }
}

describe("V042-D04：复核保存失败后的 DOM 焦点接线", () => {
  it("冲突后聚焦重读入口，非冲突失败后聚焦重试按钮，并覆盖 0/30/120/800ms", async () => {
    for (const conflict of [true, false]) {
      document.body.replaceChildren();
      const entity = note();
      const target: ReviewTarget = { kind: "entity-state", path: entity.path, title: entity.title, note: entity };
      const host = reviewHost(async () => {
        throw conflict ? new ReviewContentConflictError("YAML 已变化") : new Error("data.json 写入失败");
      });
      const rowHost = document.createElement("div");
      document.body.append(rowHost);
      const row = renderReviewRow(rowHost, host, target)!;
      findButton(row, "标记已复核").click();
      const modal = document.querySelector<HTMLElement>(".moxu-review-modal")!;
      const submit = findButton(modal, "确认已复核");
      pointerClick(submit);
      const expectedText = conflict ? "请先重新读取" : "重试保存";
      await vi.waitFor(() => expect(submit.textContent).toBe(expectedText));
      const expected = conflict ? findButton(modal, "重新读取最新内容") : submit;
      await assertFocusAtSamples(expected, modal);
      expect(submit.disabled).toBe(conflict);
    }
  });
});

const browserCandidates = [
  process.env.CHROME_BIN,
  "/opt/google/chrome/chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter((path): path is string => Boolean(path));
const browser = browserCandidates.find((path) => existsSync(path));
const browserIt = browser ? it : it.skip;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface CdpMessage { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: unknown }

class Cdp {
  private nextId = 1;
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private constructor(private socket: WebSocket) {
    socket.on("message", (data) => {
      const message = JSON.parse(String(data)) as CdpMessage;
      if (!message.id) return;
      const handler = this.pending.get(message.id);
      if (!handler) return;
      this.pending.delete(message.id);
      if (message.error) handler.reject(new Error(message.error.message));
      else handler.resolve(message.result);
    });
  }
  static async connect(url: string): Promise<Cdp> {
    const socket = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("error", (error) => reject(error));
    });
    return new Cdp(socket);
  }
  send<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP 超时：${method}`));
      }, 5000);
      this.pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value as T); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate<T = unknown>(expression: string): Promise<T> {
    const result = await this.send<{ result: { value?: T; description?: string }; exceptionDetails?: { text: string; exception?: { description?: string } } }>("Runtime.evaluate", {
      expression, awaitPromise: true, returnByValue: true,
    });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value as T;
  }
  close() { this.socket.close(); }
}

function httpJson<T>(port: number, path: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = httpGet({ host: "127.0.0.1", port, path }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { body += chunk; });
      response.on("end", () => {
        try { resolve(JSON.parse(body) as T); } catch (error) { reject(error); }
      });
    });
    request.on("error", reject);
    request.setTimeout(800, () => request.destroy());
  });
}

async function stopChrome(child: ChildProcess, profile: string, dir: string) {
  if (child.exitCode === null) {
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    child.kill("SIGTERM");
    await Promise.race([exited, sleep(2000)]);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
  await sleep(200);
  // Chrome 退出时可能仍在清理自己的 profile；临时目录删除失败不应掩盖断言结果。
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* /tmp 临时目录 */ }
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* /tmp 临时目录 */ }
}

async function launchChrome(profile: string, port: number, initialUrl: string): Promise<{ chrome: ChildProcess; cdp: Cdp }> {
  // 使用 spawn 而不是 spawnSync，以便通过 CDP 发送真实输入。
  const child = spawn(browser!, [
    "--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--hide-scrollbars",
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--window-size=1920,1080",
    "--no-first-run", "--no-default-browser-check", initialUrl,
  ], { stdio: "ignore" });
  let version: { webSocketDebuggerUrl?: string } | undefined;
  for (let i = 0; i < 60; i++) {
    try {
      version = await httpJson<{ webSocketDebuggerUrl?: string }>(port, "/json/version");
      if (version.webSocketDebuggerUrl) break;
    } catch { /* Chrome 尚未监听。 */ }
    await sleep(100);
  }
  if (!version?.webSocketDebuggerUrl) {
    child.kill("SIGTERM");
    throw new Error("无法连接临时 Chrome CDP");
  }
  // CDP 服务可用不代表初始页已离开 about:blank；等待本次 URL，避免在旧上下文执行内联函数。
  const expectedUrl = new URL(initialUrl).href;
  let page: { type: string; url: string; webSocketDebuggerUrl: string } | undefined;
  for (let i = 0; i < 60 && !page; i++) {
    try {
      const pages = await httpJson<Array<{ type: string; url: string; webSocketDebuggerUrl: string }>>(port, "/json/list");
      page = pages.find((item) => item.type === "page" && item.url === expectedUrl);
    } catch { /* /json/list 尚未就绪。 */ }
    if (!page) await sleep(100);
  }
  if (!page) {
    child.kill("SIGTERM");
    throw new Error(`临时 Chrome 目标页面未就绪：${expectedUrl}`);
  }
  const cdp = await Cdp.connect(page.webSocketDebuggerUrl);
  await cdp.send("Runtime.enable");
  return { chrome: child, cdp };
}

describe("V042-D04：真实 Chrome 指针与禁用失焦回归", () => {
  browserIt("先聚焦确认再真实点击：冲突/非冲突失败后 0/30/120/800ms 焦点均在弹窗有效按钮", async () => {
    if (!browser) return;
    const profile = mkdtempSync(join(tmpdir(), "moxu-v043-focus-profile-"));
    const dir = mkdtempSync(join(tmpdir(), "moxu-v043-focus-"));
    const outfile = join(dir, "review-bundle.js");
    await build({
      stdin: {
        contents: 'export { renderReviewRow } from "./src/ui/review-ui"; export { ReviewContentConflictError } from "./src/vault/review-service";',
        resolveDir: process.cwd(), sourcefile: "moxu-v043-focus-entry.ts", loader: "ts",
      },
      bundle: true, format: "iife", globalName: "MoxuReviewTest", platform: "browser", outfile,
      alias: { obsidian: resolve(process.cwd(), "tests/_obsidian-stub.ts") },
      logLevel: "silent",
    });
    const bundle = readFileSync(outfile, "utf8");
    const html = `<!doctype html><html><head><style>
      body{font-family:sans-serif;padding:20px}.modal{position:fixed;inset:80px auto auto 120px;width:520px;background:#fff;border:1px solid #999;padding:20px}.moxu-review-modal-actions{margin-top:20px}.moxu-banner button{margin-top:10px}
    </style></head><body><div id="host"></div><script>
      for (const proto of [HTMLElement.prototype]) {
        proto.empty=function(){this.replaceChildren()};
        proto.addClass=function(...classes){this.classList.add(...classes)};
        proto.removeClass=function(...classes){this.classList.remove(...classes)};
        proto.toggleClass=function(name,force){this.classList.toggle(name,force)};
        proto.setText=function(text){this.textContent=text};
        const create=function(tag,options){const el=document.createElement(tag);if(options?.cls)el.className=options.cls;if(options?.text)el.textContent=options.text;for(const [k,v] of Object.entries(options?.attr??{}))el.setAttribute(k,v);this.append(el);return el};
        proto.createDiv=function(options){return create.call(this,'div',options)};
        proto.createSpan=function(options){return create.call(this,'span',options)};
        proto.createEl=function(tag,options){return create.call(this,tag,options)};
      }
    </script><script>${bundle}</script><script>
      const note={path:'书/人物/林澈.md',title:'林澈',kind:'character',aliases:[],mtime:1,links:[],state:'保持沉默'};
      const evaluation={visible:true,status:'none',emptyContent:false,fieldsChanged:false,bodyChanged:false,sourceUnavailable:false,identityMismatch:false,unsupportedVersion:false,reasons:[]};
      window.openReview=(conflict)=>{document.body.replaceChildren();const host=document.createElement('div');document.body.append(host);const reviewHost={app:{},receipts:{},dataBlocked:false,evaluate:async()=>evaluation,confirm:async()=>{throw conflict?new MoxuReviewTest.ReviewContentConflictError('YAML 已变化'):new Error('写入失败')},reloadLatest:()=>{},requestRender:()=>{},openNote:()=>{}};MoxuReviewTest.renderReviewRow(host,reviewHost,{kind:'entity-state',path:note.path,title:note.title,note});[...host.querySelectorAll('button')].find(b=>b.textContent==='标记已复核').click();return true};
    </script></body></html>`;
    const htmlFile = join(dir, "focus.html");
    writeFileSync(htmlFile, html);
    const port = 19423;
    const { cdp, chrome } = await launchChrome(profile, port, `file://${htmlFile}`);
    try {
      let focusReady = false;
      for (let i = 0; i < 50 && !focusReady; i++) {
        try {
          focusReady = await cdp.evaluate<boolean>(
            `document.readyState === 'complete' && location.href === ${JSON.stringify(new URL(`file://${htmlFile}`).href)} && typeof window.openReview === 'function'`,
          );
        } catch { /* 内联 bundle/初始化脚本尚未执行。 */ }
        if (!focusReady) await sleep(100);
      }
      expect(focusReady, "焦点测试页与 openReview 初始化应就绪").toBe(true);
      for (const conflict of [true, false]) {
        await cdp.evaluate(`openReview(${conflict})`);
        const before = await cdp.evaluate<{ x: number; y: number; text: string }>(`(()=>{const b=[...document.querySelectorAll('.moxu-review-modal button')].find(x=>x.textContent==='确认已复核');b.focus();const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,text:document.activeElement?.textContent}})()`);
        expect(before.text).toBe("确认已复核");
        await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: before.x, y: before.y });
        await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: before.x, y: before.y, button: "left", buttons: 1, clickCount: 1 });
        await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: before.x, y: before.y, button: "left", buttons: 0, clickCount: 1 });
        const samples: Array<{ tag: string; text: string; inModal: boolean; disabled?: boolean }> = [];
        for (const ms of [0, 30, 120, 800]) {
          await sleep(ms);
          samples.push(await cdp.evaluate(`(()=>{const a=document.activeElement;return {tag:a?.tagName,text:a?.textContent?.trim(),inModal:!!a?.closest?.('.moxu-review-modal'),disabled:a?.disabled}})()`));
        }
        const expected = conflict ? "重新读取最新内容" : "重试保存";
        for (const [index, sample] of samples.entries()) {
          expect(sample.tag, `${conflict ? "冲突" : "非冲突"} ${[0, 30, 120, 800][index]}ms`).toBe("BUTTON");
          expect(sample.text).toBe(expected);
          expect(sample.inModal).toBe(true);
          expect(sample.disabled).toBe(false);
        }
      }
    } finally {
      cdp.close();
      await stopChrome(chrome, profile, dir);
    }
  }, 40000);
});

interface GridMeasurement { width: number; main: number; rail: number; gap: number; columns: string; overflow: number }
interface TextMeasurement { color: string; background: string; ratio: number }
interface StyleResult {
  theme: string;
  footer?: TextMeasurement;
  warningText?: TextMeasurement;
  link?: TextMeasurement;
  linkHover?: TextMeasurement;
  referenceCount?: TextMeasurement;
  tabCount?: TextMeasurement & { faint: string; ariaHidden: string | null; label: string | null };
  bible?: { width: number; height: number; longWidth: number; longClientWidth: number; longScrollWidth: number; display: string; overflow: string; textOverflow: string; whiteSpace: string; focusOutline: string; focusVisible: boolean; focus: boolean; focusRules: string[] };
  grid?: GridMeasurement;
  widths?: Record<string, GridMeasurement>;
}

describe("V042-D01/DR-v042-01/D02/D03：真实 Chromium 计算样式与网格", () => {
  it("DR-v042-01：只把引用 summary 计数改为 muted，主区页签 faint 与无障碍名称保留", () => {
    const css = readFileSync(resolve(process.cwd(), "styles.css"), "utf8");
    expect(css).toMatch(/\.moxu-reference-section > summary \.moxu-count\s*\{\s*color:\s*var\(--text-muted\);\s*\}/);
    expect(css).toMatch(/:is\(\.moxu-view, \.modal\) \.moxu-count\s*\{[^}]*color:\s*var\(--text-faint\)/);
    expect(css).toMatch(/:is\(\.moxu-view, \.modal\) \.moxu-tab\.is-active \.moxu-count\s*\{[^}]*color:\s*var\(--text-faint\)/);
    const view = readFileSync(resolve(process.cwd(), "src/ui/view.ts"), "utf8");
    expect(view).toMatch(/button\.createSpan\(\{ cls: "moxu-count", text: String\(count\), attr: \{ "aria-hidden": "true" \} \}\)/);
    expect(view).toMatch(/"aria-label": `\$\{meta\.label\}\$\{count !== undefined \? `，\$\{count\}` : ""\}`/);
  });

  browserIt("默认明暗 + 真实 Minimal/Baseline CSS 抽检；链接真实 hover；24px 名称与 320/360 右栏", async () => {
    if (!browser) return;
    const minimalPath = process.env.MOXU_MINIMAL_CSS || "/tmp/obsidian-minimal-theme.css";
    const baselinePath = process.env.MOXU_BASELINE_CSS || "/tmp/obsidian-baseline-theme.css";
    const minimal = existsSync(minimalPath) ? readFileSync(minimalPath, "utf8") : "";
    const baseline = existsSync(baselinePath) ? readFileSync(baselinePath, "utf8") : "";
    const profile = mkdtempSync(join(tmpdir(), "moxu-v043-style-profile-"));
    const dir = mkdtempSync(join(tmpdir(), "moxu-v043-style-"));
    const htmlFile = join(dir, "style.html");
    const css = readFileSync(resolve(process.cwd(), "styles.css"), "utf8");
    const defaultVars = {
      light: {
        "--background-primary": "rgb(255,255,255)", "--background-secondary": "rgb(246,246,246)",
        "--background-modifier-border": "rgb(220,220,220)", "--background-modifier-hover": "rgba(0,0,0,.06)",
        "--text-normal": "rgb(34,34,34)", "--text-muted": "rgb(92,92,92)", "--text-faint": "rgb(171,171,171)",
        "--text-accent": "rgb(138,92,245)", "--text-accent-hover": "rgb(120,75,220)", "--text-warning": "rgb(236,117,0)",
        "--color-orange": "rgb(236,117,0)", "--interactive-accent": "rgb(138,92,245)", "--background-modifier-border-focus": "rgb(138,92,245)",
      },
      dark: {
        "--background-primary": "rgb(30,30,30)", "--background-secondary": "rgb(40,40,40)",
        "--background-modifier-border": "rgb(60,60,60)", "--background-modifier-hover": "rgba(255,255,255,.07)",
        "--text-normal": "rgb(218,218,218)", "--text-muted": "rgb(179,179,179)", "--text-faint": "rgb(102,102,102)",
        "--text-accent": "rgb(168,130,255)", "--text-accent-hover": "rgb(168,130,255)", "--text-warning": "rgb(233,151,63)",
        "--color-orange": "rgb(233,151,63)", "--interactive-accent": "rgb(138,92,245)", "--background-modifier-border-focus": "rgb(155,115,255)",
      },
    };
    const html = `<!doctype html><html><head><style id="theme-vars"></style><style id="theme-css"></style><style id="moxu-css"></style></head><body><pre id="result">pending</pre><script>
      const defaultVars = ${JSON.stringify(defaultVars)};
      const hostLight = {
        "--background-primary": "var(--color-base-00)", "--background-primary-alt": "var(--color-base-10)", "--background-secondary": "var(--color-base-20)", "--background-secondary-alt": "var(--color-base-00)",
        "--text-normal": "var(--color-base-100)", "--text-muted": "var(--color-base-70)", "--text-faint": "var(--color-base-50)", "--text-accent": "var(--color-accent)", "--text-accent-hover": "var(--color-accent-2)", "--text-warning": "var(--color-orange)",
        "--background-modifier-border": "var(--color-base-30)", "--background-modifier-border-focus": "var(--color-base-40)", "--background-modifier-border-hover": "var(--color-base-35)",
        "--color-accent": "hsl(var(--accent-h),var(--accent-s),var(--accent-l))", "--color-accent-2": "hsl(var(--accent-h),var(--accent-s),calc(var(--accent-l) - 8%))",
        "--accent-h": "258", "--accent-s": "88%", "--accent-l": "66%", "--mono-100": "black", "--mono-0": "white",
      };
      const hostDark = { ...hostLight, "--text-muted": "var(--color-base-70)" };
      const themes = {
        "default-light": { vars: defaultVars.light, theme: "light", preset: "", css: "" },
        "default-dark": { vars: defaultVars.dark, theme: "dark", preset: "", css: "" },
        ...(${JSON.stringify(minimal)} ? { "minimal-light": { theme: "light", preset: "minimal-default-light", css: ${JSON.stringify(minimal)} }, "minimal-dark": { theme: "dark", preset: "minimal-default-dark", css: ${JSON.stringify(minimal)} } } : {}),
        ...(${JSON.stringify(baseline)} ? { "baseline-light": { theme: "light", preset: "baseline-light", vars: hostLight, css: ${JSON.stringify(baseline)} }, "baseline-dark": { theme: "dark", preset: "baseline-dark", vars: hostDark, css: ${JSON.stringify(baseline)} } } : {}),
      };
      ${'' /* 颜色与布局函数在 CDP 求值中执行。 */}
      window.__themes = themes;
    </script></body></html>`;
    writeFileSync(htmlFile, html);
    const port = 19424;
    const { cdp, chrome } = await launchChrome(profile, port, `file://${htmlFile}`);
    try {
      await vi.waitFor(async () => {
        const ready = await cdp.evaluate<boolean>(`document.readyState === 'complete' && !!document.getElementById('moxu-css')`).catch(() => false);
        expect(ready).toBe(true);
      }, { timeout: 5000 });
      await cdp.evaluate(`document.getElementById('moxu-css').textContent = ${JSON.stringify(css)}`);
      const results: StyleResult[] = [];
      const themeNames = await cdp.evaluate<string[]>(`Object.keys(window.__themes)`);
      for (const theme of themeNames) {
        await cdp.evaluate(`(()=>{const t=window.__themes[${JSON.stringify(theme)}];document.documentElement.className='theme-'+t.theme+' '+t.preset;document.body.className='theme-'+t.theme+' '+t.preset;document.getElementById('theme-vars').textContent=t.vars?':root{'+Object.entries(t.vars).map(([k,v])=>k+':'+v).join(';')+'}':'';document.getElementById('theme-css').textContent=t.css;document.getElementById('view')?.remove();const view=document.createElement('div');view.id='view';view.className='moxu-view';view.style.width='1876px';view.innerHTML='<div class="moxu-header"><span class="moxu-goal-warning" id="warning">落后 6 天</span></div><main class="moxu-main"><div class="moxu-page"><button class="moxu-tab" id="tab" role="tab" aria-label="设定，5"><span class="moxu-tab-label">设定</span><span class="moxu-count" id="tab-count" aria-hidden="true">5</span></button><button class="moxu-link" id="link">打开笔记</button><div class="moxu-bible-workspace"><div class="moxu-bible-list"><div class="moxu-bible-row"><button class="moxu-bible-name" id="bible-a">阿照</button><button class="moxu-bible-name" id="bible-long">这是一个非常非常长的人物名字用于验证省略和收缩行为</button><div class="moxu-bible-row-meta"><span>当前状态</span></div></div></div><div class="moxu-bible-detail"><button class="moxu-link" id="detail-link">打开笔记</button><button class="moxu-link" id="hover-link">编辑要点</button><details class="moxu-reference-section" open><summary><span class="moxu-reference-title">显式引用</span><span class="moxu-count" id="ref-count">5 条记录</span></summary><div class="moxu-reference-body">引用内容</div></details></div></div><div class="moxu-write-grid" id="grid"><section class="moxu-write-main" id="main">正文</section><aside class="moxu-write-rail" id="rail">右栏</aside></div></div></main><footer class="moxu-footer" id="footer"><span>只提醒，不自动改稿</span><button class="moxu-link">作品设置</button></footer>';document.body.append(view);return true})()`);
        const rect = await cdp.evaluate<{ x: number; y: number }>(`(()=>{const r=document.querySelector('#hover-link').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
        await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: rect.x, y: rect.y });
        await sleep(80);
        const hovered = await cdp.evaluate<boolean>(`document.querySelector('#hover-link').matches(':hover')`);
        expect(hovered, `${theme} 链接应处于真实 hover 状态`).toBe(true);
        await cdp.send("DOM.enable");
        const { root } = await cdp.send<{ root: { nodeId: number } }>("DOM.getDocument");
        const { nodeId } = await cdp.send<{ nodeId: number }>("DOM.querySelector", { nodeId: root.nodeId, selector: "#bible-a" });
        await cdp.send("CSS.enable");
        await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["focus", "focus-visible"] });
        const measured = await cdp.evaluate<StyleResult>(`(()=>{
          const view=document.querySelector('#view');
          function parseColor(value){const canvas=document.createElement('canvas');canvas.width=1;canvas.height=1;const c=canvas.getContext('2d',{willReadFrequently:true});c.clearRect(0,0,1,1);c.fillStyle='#000';c.fillStyle=value;c.fillRect(0,0,1,1);const [r,g,b,a]=c.getImageData(0,0,1,1).data;return {r,g,b,a:a/255}}
          function lum({r,g,b}){const f=x=>{x/=255;return x<=.04045?x/12.92:Math.pow((x+.055)/1.055,2.4)};return .2126*f(r)+.7152*f(g)+.0722*f(b)}
          function ratio(a,b){const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)}
          function background(el){let node=el;while(node&&node!==view.parentElement){const c=parseColor(getComputedStyle(node).backgroundColor);if(c.a>.99)return c;node=node.parentElement}return parseColor(getComputedStyle(view).backgroundColor)}
          function text(el){const bg=background(el);return {color:getComputedStyle(el).color,background:'rgb('+bg.r+', '+bg.g+', '+bg.b+')',ratio:+ratio(parseColor(getComputedStyle(el).color),bg).toFixed(3)}}
          function grid(){const g=document.querySelector('#grid'),m=document.querySelector('#main'),r=document.querySelector('#rail'),s=getComputedStyle(g),main=document.querySelector('.moxu-main');return {width:g.getBoundingClientRect().width,main:m.getBoundingClientRect().width,rail:r.getBoundingClientRect().width,gap:parseFloat(s.columnGap),columns:s.gridTemplateColumns,overflow:main.scrollWidth-main.clientWidth}}
          const short=document.querySelector('#bible-a'),long=document.querySelector('#bible-long'),bs=getComputedStyle(short),br=short.getBoundingClientRect();
          const focusOutline=getComputedStyle(short).outlineStyle;
          const focusRules=[];for(const sheet of document.styleSheets){let rules;try{rules=sheet.cssRules}catch{continue}for(const rule of rules){if(!rule.selectorText||!rule.style?.outline)continue;try{if(short.matches(rule.selectorText))focusRules.push(rule.selectorText+' => '+rule.style.outline)}catch{}}}
          const result={theme:${JSON.stringify(theme)},footer:text(document.querySelector('#footer > span')),warningText:text(document.querySelector('#warning')),link:text(document.querySelector('#detail-link')),linkHover:text(document.querySelector('#hover-link')),referenceCount:text(document.querySelector('#ref-count')),tabCount:{...text(document.querySelector('#tab-count')),faint:getComputedStyle(view).getPropertyValue('--text-faint').trim(),ariaHidden:document.querySelector('#tab-count').getAttribute('aria-hidden'),label:document.querySelector('#tab').getAttribute('aria-label')},bible:{width:br.width,height:br.height,longWidth:long.getBoundingClientRect().width,longClientWidth:long.clientWidth,longScrollWidth:long.scrollWidth,display:bs.display,overflow:bs.overflow,textOverflow:bs.textOverflow,whiteSpace:bs.whiteSpace,focusOutline,focusVisible:short.matches(':focus-visible'),focus:short.matches(':focus'),focusRules},grid:grid(),widths:{}};
          for(const width of [1600,1301,1300,1100,901,900,701,700]){view.style.width=width+'px';result.widths[width]=grid()}
          return result;
        })()`);
        results.push(measured);
      }

      writeFileSync("/tmp/moxu-v043-style-measurements.json", JSON.stringify(results, null, 2));
      for (const result of results) {
        const label = `${result.theme}: ${JSON.stringify(result)}`;
        expect(result.footer!.ratio, label).toBeGreaterThanOrEqual(4.5);
        expect(result.referenceCount!.ratio, label).toBeGreaterThanOrEqual(4.5);
        expect(result.warningText!.ratio, label).toBeGreaterThanOrEqual(4.5);
        expect(result.link!.ratio, label).toBeGreaterThanOrEqual(4.5);
        expect(result.linkHover!.ratio, label).toBeGreaterThanOrEqual(4.5);
        expect(result.tabCount!.ariaHidden).toBe("true");
        expect(result.tabCount!.label).toMatch(/设定，5/);
        expect(result.tabCount!.color, label).not.toBe(result.referenceCount!.color);
        expect(result.bible!.width, label).toBeGreaterThanOrEqual(24);
        expect(result.bible!.height, label).toBeGreaterThanOrEqual(24);
        expect(result.bible!.longWidth, label).toBeGreaterThanOrEqual(24);
        expect(result.bible!.longClientWidth, label).toBeLessThan(result.bible!.longScrollWidth);
        expect(result.bible!.display, label).toBe("block");
        expect(result.bible!.overflow).toBe("hidden");
        expect(result.bible!.textOverflow).toBe("ellipsis");
        expect(result.bible!.whiteSpace).toBe("nowrap");
        expect(result.bible!.focusVisible, label).toBe(true);
        expect(result.bible!.focusOutline, label).not.toBe("none");
        expect(result.grid!.width, label).toBeCloseTo(1440, 0);
        expect(result.grid!.rail, label).toBeCloseTo(360, 0);
        expect(result.grid!.main, label).toBeCloseTo(1064, 0);
        expect(result.grid!.gap).toBe(16);
        expect(result.grid!.overflow, label).toBe(0);
        expect(result.widths![1600].rail).toBeCloseTo(360, 0);
        expect(result.widths![1301].rail).toBeCloseTo(360, 0);
        for (const width of [1300, 1100, 901]) {
          const grid = result.widths![width];
          expect(grid.rail, `${result.theme}@${width}`).toBeCloseTo(320, 0);
          expect(grid.gap).toBe(16);
          expect(grid.main, `${result.theme}@${width}`).toBeCloseTo(grid.width - 336, 0);
          expect(grid.overflow).toBe(0);
        }
        for (const width of [900, 701, 700]) {
          const grid = result.widths![width];
          expect(grid.columns.split(" ").length, `${result.theme}@${width} 应单列：${grid.columns}`).toBe(1);
          expect(grid.overflow).toBe(0);
        }
      }
    } finally {
      cdp.close();
      await stopChrome(chrome, profile, dir);
    }
  }, 60000);
});
