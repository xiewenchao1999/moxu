// @vitest-environment happy-dom
/**
 * v0.4.21 两项 UI 可达性：
 * 1. 169px 窄栏章节选择命中区 ≥24px、鼠标/键盘可达、无页面横溢；
 * 2. 密度分段与相邻操作 :focus-visible 计算样式非 none、主题变量环、不被裁切。
 * 真实布局/计算样式由本机 Chromium 量测；无浏览器时相关用例跳过并保留静态/行为断言。
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { get as httpGet } from "node:http";
import WebSocket from "ws";
import { MoxuView } from "../src/ui/view";
import { defaultVocabulary } from "../src/knowledge/vocabulary";
import type MoxuPlugin from "../main";
import type { ArcRecord, ChapterRecord, EntityRecord, ForeshadowRecord, ProjectRecord } from "../src/domain/types";
import type { VaultSnapshot } from "../src/vault/repository";

vi.mock("obsidian", async (importOriginal) => {
  const actual = await importOriginal<typeof import("obsidian")>();
  return { ...actual, Notice: vi.fn() };
});

beforeAll(() => {
  const win = new Window();
  for (const key of [
    "document", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLButtonElement",
    "HTMLSelectElement", "HTMLOptionElement", "HTMLDetailsElement", "Event", "MouseEvent", "KeyboardEvent",
    "InputEvent", "Node", "requestAnimationFrame", "window", "MutationObserver",
  ] as const) Object.assign(globalThis, { [key]: win[key as keyof Window] });
  (globalThis as { CSS?: { escape(value: string): string } }).CSS = { escape: (v) => v.replace(/["\\]/g, "\\$&") };
  const proto = win.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.empty = function (this: HTMLElement) { this.replaceChildren(); };
  proto.addClass = function (this: HTMLElement, ...names: string[]) { this.classList.add(...names); };
  proto.removeClass = function (this: HTMLElement, ...names: string[]) { this.classList.remove(...names); };
  proto.toggleClass = function (this: HTMLElement, name: string, force?: boolean) { this.classList.toggle(name, force); };
  proto.setText = function (this: HTMLElement, text: string) { this.textContent = text; };
  proto.createDiv = function (this: HTMLElement, options?: Options) { return make(this, "div", options); };
  proto.createSpan = function (this: HTMLElement, options?: Options) { return make(this, "span", options); };
  proto.createEl = function (this: HTMLElement, tag: string, options?: Options) { return make(this, tag, options); };
  proto.scrollIntoView = function () {};
  interface Options { cls?: string; text?: string; value?: string; attr?: Record<string, string> }
  function make(parent: HTMLElement, tag: string, options?: Options) {
    const el = parent.ownerDocument.createElement(tag);
    if (options?.cls) el.className = options.cls;
    if (options?.text !== undefined) el.textContent = options.text;
    if (options?.value !== undefined && "value" in el) (el as HTMLInputElement).value = options.value;
    for (const [key, value] of Object.entries(options?.attr ?? {})) {
      if (value !== undefined && value !== null) el.setAttribute(key, value);
    }
    parent.append(el);
    if (tag === "option" && options?.attr && "selected" in options.attr) (el as HTMLOptionElement).selected = true;
    return el;
  }
});

beforeEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const PROJECT: ProjectRecord = { path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "可达性回归", dailyGoal: 1000 };
function chapter(index: number): ChapterRecord {
  const id = String(index).padStart(2, "0");
  return {
    path: `书/正文/第${id}章.md`, title: `第${id}章`, order: index, status: "draft",
    characters: [index === 1 ? "书/人物/林澈.md" : "书/人物/阿照.md"],
    links: [], linkedPaths: [], unresolvedLinks: [], wordCount: 100 + index,
    body: `---\ntype: chapter\n---\n## 第一节\n正文 ${index}\n## 第二节\n正文 ${index}`, mtime: index, size: 100,
    contentSha256: `content-${id}`, metadataSha256: `meta-${id}`,
    plannedWordCount: 1000, summary: `摘要 ${index}`, outline: `章纲 ${index}`,
    goal: "目标", conflict: "阻力", outcome: "结果",
  };
}
const ENTITIES: EntityRecord[] = [
  { path: "书/人物/林澈.md", title: "林澈", kind: "character", aliases: [], mtime: 1, links: [], state: "决定查阅旧册", desire: "查明真相", fear: "失去同伴" },
  { path: "书/人物/阿照.md", title: "阿照", kind: "character", aliases: [], mtime: 2, links: [], state: "守住渡口" },
  { path: "书/地点/灯塔.md", title: "灯塔", kind: "location", aliases: [], mtime: 3, links: [], summary: "旧印所在" },
];
const THREADS: ForeshadowRecord[] = [
  { path: "书/伏笔/旧印.md", title: "旧印", status: "open", links: [], mtime: 1, planted: "书/正文/第01章.md", summary: "灯塔下的旧印" },
];
const ARCS: ArcRecord[] = [{ path: "书/卷弧/第一卷.md", title: "第一卷", status: "open", links: [], mtime: 1 }];
function snapshot(): VaultSnapshot {
  return {
    project: PROJECT, chapters: [chapter(1), chapter(2), chapter(3)], entities: ENTITIES,
    threads: THREADS, arcs: ARCS, changes: [], invalid: [],
  };
}

function viewHarness(options: { sidebar?: boolean; width: number; tab?: "write" | "plan" | "bible" | "threads" | "project" }) {
  const sidebar = !!options.sidebar;
  const leafRoot = sidebar ? { sidebar: true } : {};
  const leaf = { getRoot: () => leafRoot };
  const workspace = {
    rootSplit: {}, on: vi.fn(() => ({})), getActiveFile: () => null, getMostRecentLeaf: () => undefined,
    activeLeaf: leaf, setActiveLeaf: vi.fn(), getLeavesOfType: () => [], revealLeaf: vi.fn(async () => undefined),
  };
  const app = { workspace, vault: { on: vi.fn(() => ({})), getMarkdownFiles: () => [] } };
  const plugin = {
    app, snapshot: snapshot(), currentProject: PROJECT, projects: [PROJECT],
    settings: { overdueThreshold: 8, viewPrefs: { listDensity: "standard", showSessionGoal: true, sidebarTab: "write" }, templates: {}, followActiveNote: true },
    pluginData: { isBlocked: false }, reviewReceiptData: {}, knowledgeVocabulary: defaultVocabulary(),
    proofreadIgnores: new Set<string>(), sensitiveIgnored: new Set<string>(),
    repo: { displayTitle: (p: string) => p.split("/").pop()?.replace(/\.md$/i, "") ?? p },
    todayWords: () => 0, sessionWriting: () => 128, recentWriting: () => [], todayStats: {},
    onProjectChanged: vi.fn(() => () => undefined), onWordsChanged: vi.fn(() => () => undefined),
    reloadSnapshot: vi.fn(async () => snapshot()), setViewPrefs: vi.fn(async () => undefined),
    openChapter: vi.fn(async () => true), reportError: vi.fn(), freshScan: {},
    templatePreview: () => ({ empty: true, fields: [], ignoredKeys: [] }),
    averageRecordedWriting: () => ({ average: 0, recordedDays: 0 }), writingStreakDays: () => 0,
    sessionWritingSpeed: () => ({ words: 0, elapsedMinutes: 0, wordsPerMinute: 0 }),
  } as unknown as MoxuPlugin;
  const view = new MoxuView(leaf as never, plugin);
  const content = document.createElement("main");
  content.className = sidebar ? "moxu-view moxu-view-sidebar" : "moxu-view";
  document.body.append(content);
  Object.defineProperty(content, "clientWidth", { configurable: true, get: () => options.width });
  Object.assign(view, {
    contentEl: content, app, leaf, tab: options.tab ?? "write", tabTouched: true, closed: false,
    companionTab: "write", confirmedChapterPath: "书/正文/第01章.md",
    bibleKind: "", bibleSubview: "cards", threadSubview: "foreshadow", threadView: "list",
  });
  (view as unknown as { isSidebarView: () => boolean }).isSidebarView = () => sidebar;
  (view as unknown as { contentWidth: () => number }).contentWidth = () => options.width;
  view.render();
  return { view, content, plugin, app };
}

const CSS = readFileSync(resolve(process.cwd(), "styles.css"), "utf8");
const THEMES = {
  dark: {
    "--background-primary": "rgb(28,28,28)", "--background-primary-alt": "rgb(35,35,35)",
    "--background-secondary": "rgb(40,40,40)", "--background-secondary-alt": "rgb(46,46,46)",
    "--background-modifier-border": "rgb(51,51,51)", "--background-modifier-border-hover": "rgb(70,70,70)",
    "--background-modifier-border-focus": "rgb(85,85,85)", "--background-modifier-hover": "rgba(255,255,255,.07)",
    "--background-modifier-box-shadow": "rgba(0,0,0,.5)",
    "--text-normal": "rgb(220,221,222)", "--text-muted": "rgb(179,179,179)", "--text-faint": "rgb(102,102,102)",
    "--text-accent": "rgb(139,108,239)", "--text-accent-hover": "rgb(168,130,255)",
    "--text-warning": "rgb(233,151,63)", "--text-success": "rgb(111,207,151)",
    "--color-orange": "rgb(233,151,63)", "--color-green": "rgb(68,207,110)",
    "--color-red": "rgb(214,84,78)", "--color-blue": "rgb(79,143,214)",
    "--interactive-accent": "rgb(139,108,239)", "--font-interface": "sans-serif", "--font-text": "sans-serif",
    "--font-ui-small": "13px", "--font-ui-smaller": "12px", "--radius-s": "4px", "--radius-m": "9px", "--radius-l": "14px",
  },
  light: {
    "--background-primary": "rgb(255,255,255)", "--background-primary-alt": "rgb(250,250,250)",
    "--background-secondary": "rgb(246,246,246)", "--background-secondary-alt": "rgb(239,239,239)",
    "--background-modifier-border": "rgb(228,228,228)", "--background-modifier-border-hover": "rgb(200,200,200)",
    "--background-modifier-border-focus": "rgb(189,189,189)", "--background-modifier-hover": "rgba(0,0,0,.06)",
    "--background-modifier-box-shadow": "rgba(0,0,0,.15)",
    "--text-normal": "rgb(34,34,34)", "--text-muted": "rgb(92,92,92)", "--text-faint": "rgb(171,171,171)",
    "--text-accent": "rgb(139,108,239)", "--text-accent-hover": "rgb(120,75,220)",
    "--text-warning": "rgb(236,117,0)", "--text-success": "rgb(47,125,50)",
    "--color-orange": "rgb(236,117,0)", "--color-green": "rgb(8,185,78)",
    "--color-red": "rgb(214,84,78)", "--color-blue": "rgb(79,143,214)",
    "--interactive-accent": "rgb(139,108,239)", "--font-interface": "sans-serif", "--font-text": "sans-serif",
    "--font-ui-small": "13px", "--font-ui-smaller": "12px", "--radius-s": "4px", "--radius-m": "9px", "--radius-l": "14px",
  },
} as const;

function parseRgb(value: string): [number, number, number] {
  const rgb = /rgba?\(([^)]+)\)/.exec(value);
  if (rgb) {
    const parts = rgb[1].split(/[ ,/]+/).map(Number);
    return [parts[0], parts[1], parts[2]];
  }
  const srgb = /color\(srgb\s+([^)]+)\)/.exec(value);
  if (srgb) {
    const parts = srgb[1].split(/[ ,/]+/).map(Number);
    return [Math.round(parts[0] * 255), Math.round(parts[1] * 255), Math.round(parts[2] * 255)];
  }
  return [0, 0, 0];
}
function sameRgb(a: string, b: string): boolean {
  const x = parseRgb(a);
  const y = parseRgb(b);
  return Math.abs(x[0] - y[0]) <= 2 && Math.abs(x[1] - y[1]) <= 2 && Math.abs(x[2] - y[2]) <= 2;
}
function contrastRatio(foreground: string, background: readonly number[]): number {
  const fg = parseRgb(foreground);
  const lum = (rgb: readonly number[]) => {
    const channel = (raw: number) => {
      const x = raw / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
  };
  const a = lum(fg);
  const b = lum(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const BROWSER = [process.env.CHROME_BIN, "/opt/google/chrome/chrome", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"]
  .filter((path): path is string => Boolean(path)).find((path) => existsSync(path));
const browserIt = BROWSER ? it : it.skip;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Cdp {
  send<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
  evaluate<T = unknown>(expression: string): Promise<T>;
  close(): void;
}
async function httpJson<T>(port: number, path: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = httpGet({ host: "127.0.0.1", port, path }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { body += chunk; });
      response.on("end", () => { try { resolve(JSON.parse(body) as T); } catch (error) { reject(error); } });
    });
    request.on("error", reject);
    request.setTimeout(800, () => request.destroy());
  });
}
async function launchChrome(htmlFile: string, port: number): Promise<{ child: ChildProcess; cdp: Cdp }> {
  const profile = join(tmpdir(), `moxu-v0421-profile-${process.pid}-${Date.now()}`);
  mkdirSync(profile, { recursive: true });
  const child = spawn(BROWSER!, [
    "--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu",
    "--force-color-profile=srgb", "--font-render-hinting=none",
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--window-size=1920,1080",
    "--no-first-run", "--no-default-browser-check", `file://${htmlFile}`,
  ], { stdio: "ignore" });
  let wsUrl = "";
  for (let i = 0; i < 80 && !wsUrl; i++) {
    try {
      const pages = await httpJson<Array<{ type: string; webSocketDebuggerUrl: string }>>(port, "/json/list");
      wsUrl = pages.find((item) => item.type === "page")?.webSocketDebuggerUrl ?? "";
    } catch { /* Chrome 尚未监听。 */ }
    if (!wsUrl) await sleep(100);
  }
  if (!wsUrl) {
    child.kill("SIGTERM");
    throw new Error("无法连接临时 Chrome CDP");
  }
  const socket = new WebSocket(wsUrl);
  await new Promise<void>((resolve, reject) => { socket.once("open", () => resolve()); socket.once("error", reject); });
  let nextId = 1;
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  socket.on("message", (data) => {
    const message = JSON.parse(String(data)) as { id?: number; result?: unknown; error?: { message: string } };
    if (!message.id) return;
    const handler = pending.get(message.id);
    if (!handler) return;
    pending.delete(message.id);
    if (message.error) handler.reject(new Error(message.error.message));
    else handler.resolve(message.result);
  });
  const cdp: Cdp = {
    send<T = unknown>(method: string, params: Record<string, unknown> = {}) {
      const id = nextId++;
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP 超时：${method}`)); }, 8000);
        pending.set(id, {
          resolve: (value) => { clearTimeout(timer); resolve(value as T); },
          reject: (error) => { clearTimeout(timer); reject(error); },
        });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    async evaluate<T = unknown>(expression: string) {
      const result = await cdp.send<{ result: { value?: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>(
        "Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true },
      );
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value as T;
    },
    close() { socket.close(); },
  };
  await cdp.send("Runtime.enable");
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  await cdp.send("Page.enable");
  let ready = false;
  for (let i = 0; i < 80 && !ready; i++) {
    try { ready = await cdp.evaluate<boolean>("document.readyState === 'complete' && !!window.__themes"); } catch { /* 导航未提交。 */ }
    if (!ready) await sleep(100);
  }
  if (!ready) {
    child.kill("SIGTERM");
    throw new Error("v0421 测试页未就绪");
  }
  return { child, cdp };
}
async function stopChrome(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  child.kill("SIGTERM");
  await Promise.race([exited, sleep(2000)]);
  if (child.exitCode === null) child.kill("SIGKILL");
}

function probeHtml(payload: unknown): string {
  return `<!doctype html><html><head><style id="theme-vars"></style><style>
    *{box-sizing:border-box}html,body{margin:0;padding:0}body{background:var(--background-primary)}
    select,button,input{background-color:var(--background-primary);color:var(--text-normal)}
    #host{overflow:hidden;background:var(--background-secondary)}
    #host .moxu-view{height:100%}
  </style><style id="moxu-css">${CSS}</style></head><body><div id="host"></div><script>
    window.__payload = ${JSON.stringify(payload).replace(/</g, "\\u003c")};
    window.__themes = ${JSON.stringify(THEMES)};
    window.__applyTheme = (name) => {
      const vars = window.__themes[name];
      document.documentElement.className = 'theme-' + name;
      document.body.className = 'theme-' + name;
      document.getElementById('theme-vars').textContent = ':root{' + Object.entries(vars).map(([k, v]) => k + ':' + v).join(';') + '}';
    };
    window.__mount = (key, width, height) => {
      const host = document.getElementById('host');
      host.style.width = width + 'px';
      host.style.height = height + 'px';
      host.innerHTML = window.__payload.pages[key];
      host.querySelectorAll('.moxu-toolbar-menu').forEach((item) => { item.open = true; });
      return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    };
    window.__bg = (el) => {
      let node = el;
      while (node && node !== document.documentElement) {
        const match = /rgba?\\(([^)]+)\\)/.exec(getComputedStyle(node).backgroundColor);
        if (match) {
          const parts = match[1].split(/[ ,/]+/).map(Number);
          const alpha = parts.length > 3 ? parts[3] : 1;
          if (alpha >= 0.99) return parts.slice(0, 3);
        }
        node = node.parentElement;
      }
      return [255, 255, 255];
    };
    window.__clipCheck = (el) => {
      const s = getComputedStyle(el), r = el.getBoundingClientRect();
      const ow = parseFloat(s.outlineWidth) || 0, oo = parseFloat(s.outlineOffset) || 0;
      const spread = ow + oo;
      const ring = { left: r.left - spread, right: r.right + spread, top: r.top - spread, bottom: r.bottom + spread };
      let node = el.parentElement;
      while (node && node !== document.documentElement) {
        const cs = getComputedStyle(node);
        if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
          const nr = node.getBoundingClientRect();
          if (cs.overflowX !== 'visible' && (ring.left < nr.left - 1 || ring.right > nr.right + 1)) {
            return { clipped: true, by: String(node.className), axis: 'x', ring, box: { left: nr.left, right: nr.right } };
          }
          if (cs.overflowY !== 'visible' && (ring.top < nr.top - 1 || ring.bottom > nr.bottom + 1)) {
            return { clipped: true, by: String(node.className), axis: 'y', ring, box: { top: nr.top, bottom: nr.bottom } };
          }
        }
        node = node.parentElement;
      }
      return { clipped: false, ring };
    };
  </script></body></html>`;
}

const DENSITY_SELECTORS = ["dense", "standard", "comfy"].map((id) => `.moxu-density [data-density="${id}"]`);
const ADJACENT_SELECTORS: Record<string, string[]> = {
  plan: [
    ".moxu-plan-tools .moxu-search",
    ".moxu-plan-tools [data-moxu-batch-toggle]",
    ".moxu-plan-tools .mod-cta",
    ".moxu-plan-tools .moxu-toolbar-menu > summary",
  ],
  bible: [
    ".moxu-bible-tools .moxu-button",
    ".moxu-bible-controls .moxu-bible-search",
    ".moxu-bible-controls .moxu-select",
    ".moxu-bible-controls .moxu-segmented .moxu-segment[tabindex='0']",
  ],
  threads: [
    ".moxu-toolbar .moxu-segmented .moxu-segment[tabindex='0']",
    ".moxu-toolbar .moxu-select",
    ".moxu-toolbar .mod-cta",
  ],
  project: [
    ".moxu-toolbar .moxu-button",
  ],
};

describe("V0421-CSS-CONTRACT：窄栏命中区与分段焦点环样式契约", () => {
  it("分段/密度焦点环只在 :focus-visible 显示，使用高对比主题混合而非低对比 focus 令牌", () => {
    const start = CSS.indexOf(".moxu-view .moxu-segment:focus-visible {");
    expect(start, "缺少 .moxu-view .moxu-segment:focus-visible 规则").toBeGreaterThanOrEqual(0);
    const open = CSS.indexOf("{", start);
    const body = CSS.slice(open + 1, CSS.indexOf("}", open));
    expect(body).toContain("outline: 2px solid var(--moxu-ring-color");
    expect(body).toContain("box-shadow: inset var(--moxu-ring)");
    expect(body).not.toMatch(/outline:\s*none/);
    expect(CSS).not.toMatch(/\.moxu-segment:focus-visible\s*\{\s*outline:\s*none/);
    expect(CSS).not.toMatch(/\.moxu-view \.moxu-segment:focus\s*(,|\{)/);
    expect(CSS).toContain("--moxu-focus-ring-color: color-mix(in srgb, var(--text-accent, var(--interactive-accent, var(--text-normal, var(--text-muted, Highlight)))) 50%, var(--text-normal, var(--text-muted, Highlight)));");
    expect(CSS).toContain("--moxu-ring: 0 0 0 2px var(--moxu-focus-ring-color);");
    expect(CSS).toContain("--moxu-ring-color: var(--moxu-focus-ring-color);");
    expect(CSS).not.toMatch(/--moxu-ring(?:-color)?:\s*[^;]*--background-modifier-border-focus/);
  });

  it("窄栏顶行允许局部换行、选择器最小 24px，且不隐藏密度/不改行高变量", () => {
    expect(CSS).toMatch(/\.moxu-view \.moxu-write-hero \.moxu-write-top\s*\{[^}]*flex-wrap:\s*wrap/);
    const selectRule = /\.moxu-view \.moxu-write-hero \.moxu-write-top \.moxu-chapter-select\s*\{([^}]*)\}/.exec(CSS)?.[1] ?? "";
    expect(selectRule).toMatch(/min-width:\s*24px/);
    expect(selectRule).toMatch(/flex:\s*1 1 50px/);
    expect(CSS).toMatch(/\.moxu-view \.moxu-write-hero \.moxu-write-top \.moxu-icon-button,\s*\.moxu-view \.moxu-write-hero \.moxu-write-top \.moxu-status\s*\{[^}]*flex:\s*0 0 auto/);
    expect(CSS).toContain("--moxu-row-height");
    expect(CSS).not.toMatch(/\.moxu-density\s*\{\s*display:\s*none/);
  });
});

describe("V0421-SIDEBAR-SELECT：真实 DOM 命中与键盘触发", () => {
  it("169px 侧栏选择器可聚焦、Enter/Space 不被拦截，change 触发章节导航", async () => {
    const h = viewHarness({ sidebar: true, width: 169, tab: "write" });
    const select = h.content.querySelector<HTMLSelectElement>(".moxu-chapter-select")!;
    expect(select).toBeTruthy();
    expect(select.tabIndex).toBeGreaterThanOrEqual(0);
    expect(select.disabled).toBe(false);
    expect(select.getAttribute("title")).toContain("第01章");
    expect(select.getAttribute("aria-label")).toContain("切换章节");
    select.focus();
    expect(document.activeElement).toBe(select);
    for (const key of ["Enter", " "]) {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      select.dispatchEvent(event);
      expect(event.defaultPrevented, `${key} 不应被拦截`).toBe(false);
      expect(document.activeElement).toBe(select);
    }
    const target = "书/正文/第02章.md";
    select.value = target;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();
    await Promise.resolve();
    expect(h.plugin.openChapter).toHaveBeenCalledWith(target);
    expect(h.content.querySelector<HTMLElement>(".moxu-page")?.dataset.density).toBe("standard");
  });
});

interface FocusMeasure {
  selector: string;
  missing?: boolean;
  disabled?: boolean;
  outlineStyle?: string;
  outlineWidth?: string;
  outlineColor?: string;
  outlineOffset?: string;
  boxShadow?: string;
  clip?: { clipped: boolean; by?: string; axis?: string };
}

interface GeometryResult {
  root: { clientWidth: number; scrollWidth: number };
  main: { clientWidth: number; scrollWidth: number; left: number; right: number };
  select: { width: number; height: number; visible: boolean } | null;
  clippedControls: Array<{ tag: string; cls: string; text: string; left: number; right: number }>;
  controlsTotal: number;
  docOverflow: number;
  topChildren: Array<{ cls: string; left: number; right: number; top: number; bottom: number; width: number; height: number }>;
}

describe("V0421-CHROMIUM：169px 命中区与 700/380 焦点环矩阵", () => {
  browserIt("169px 侧栏与主视图章节选择 rect ≥24px、鼠标/键盘命中、无横溢（明暗两主题）", async () => {
    const pages: Record<string, string> = {
      "sidebar:169": viewHarness({ sidebar: true, width: 169, tab: "write" }).content.outerHTML,
      "sidebar:320": viewHarness({ sidebar: true, width: 320, tab: "write" }).content.outerHTML,
      "main:169": viewHarness({ sidebar: false, width: 169, tab: "write" }).content.outerHTML,
    };
    const dir = join(tmpdir(), `moxu-v0421-geom-${process.pid}-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    const htmlFile = join(dir, "geometry.html");
    writeFileSync(htmlFile, probeHtml({ pages }));
    const { child, cdp } = await launchChrome(htmlFile, 19431);
    const problems: string[] = [];
    try {
      const cases: Array<{ key: string; width: number; height: number; label: string }> = [
        { key: "sidebar:169", width: 169, height: 472, label: "sidebar-169" },
        { key: "sidebar:320", width: 320, height: 800, label: "sidebar-320" },
        { key: "main:169", width: 169, height: 472, label: "main-169" },
      ];
      for (const theme of ["dark", "light"] as const) {
        for (const item of cases) {
          await cdp.evaluate(`window.__applyTheme(${JSON.stringify(theme)})`);
          await cdp.evaluate(`window.__mount(${JSON.stringify(item.key)}, ${item.width}, ${item.height})`);
          const geometry = await cdp.evaluate<GeometryResult>(`(() => {
            const host = document.getElementById('host');
            const root = host.querySelector('.moxu-view');
            const main = root.querySelector('.moxu-main');
            const select = root.querySelector('.moxu-chapter-select');
            const sr = select.getBoundingClientRect();
            const mr = main.getBoundingClientRect();
            const style = getComputedStyle(select);
            const visible = sr.width > 0 && sr.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
            const controls = [...root.querySelectorAll('button,select,input,a[href],[tabindex="0"]')]
              .filter((el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden'; })
              .map((el) => { const r = el.getBoundingClientRect(); return { tag: el.tagName, cls: typeof el.className === 'string' ? el.className : '', text: (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 30), left: r.left, right: r.right }; });
            const top = root.querySelector('.moxu-write-top');
            const topChildren = top ? [...top.children].filter((el) => el.getBoundingClientRect().width > 0).map((el) => { const r = el.getBoundingClientRect(); return { cls: String(el.className), left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; }) : [];
            return {
              root: { clientWidth: root.clientWidth, scrollWidth: root.scrollWidth },
              main: { clientWidth: main.clientWidth, scrollWidth: main.scrollWidth, left: mr.left, right: mr.right },
              select: { width: sr.width, height: sr.height, visible },
              clippedControls: controls.filter((c) => c.left < mr.left - 1 || c.right > mr.right + 1),
              controlsTotal: controls.length,
              docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
              topChildren,
            };
          })()`);
          const tag = `${theme}/${item.label}`;
          if (!geometry.select?.visible) problems.push(`${tag}: 章节选择不可见`);
          if ((geometry.select?.width ?? 0) < 24 || (geometry.select?.height ?? 0) < 24) {
            problems.push(`${tag}: 章节选择 rect ${geometry.select?.width?.toFixed(1)}×${geometry.select?.height?.toFixed(1)} < 24`);
          }
          if (geometry.root.scrollWidth > geometry.root.clientWidth + 1) {
            problems.push(`${tag}: root 横溢 ${geometry.root.clientWidth}→${geometry.root.scrollWidth}`);
          }
          if (geometry.main.scrollWidth > geometry.main.clientWidth + 1) {
            problems.push(`${tag}: main 横溢 ${geometry.main.clientWidth}→${geometry.main.scrollWidth}`);
          }
          if (geometry.docOverflow > 1) problems.push(`${tag}: 文档横溢 ${geometry.docOverflow}px`);
          if (geometry.clippedControls.length) {
            problems.push(`${tag}: 控件越界 ${JSON.stringify(geometry.clippedControls.slice(0, 4))}`);
          }
          if (geometry.controlsTotal < 8) problems.push(`${tag}: 可交互控件过少 ${geometry.controlsTotal}`);

          // 鼠标命中：滚动到选择器后中心点 elementFromPoint 必须命中 select，点击后 select 持焦。
          const hit = await cdp.evaluate<{ x: number; y: number; hit: string; isSelect: boolean }>(`(() => {
            const select = document.querySelector('#host .moxu-chapter-select');
            select.scrollIntoView({ block: 'center', inline: 'nearest' });
            const r = select.getBoundingClientRect();
            const x = r.left + r.width / 2, y = r.top + r.height / 2;
            const top = document.elementFromPoint(x, y);
            return { x, y, hit: top ? top.tagName : 'NONE', isSelect: top === select };
          })()`);
          if (!hit.isSelect) problems.push(`${tag}: 鼠标中心命中 ${hit.hit} 而非章节选择`);
          await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: hit.x, y: hit.y });
          await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: hit.x, y: hit.y, button: "left", buttons: 1, clickCount: 1 });
          await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: hit.x, y: hit.y, button: "left", buttons: 0, clickCount: 1 });
          const mouseActive = await cdp.evaluate<string>("document.activeElement?.className || document.activeElement?.tagName || 'NONE'");
          if (!String(mouseActive).includes("moxu-chapter-select")) problems.push(`${tag}: 鼠标点击后 activeElement=${mouseActive}`);

          // 键盘路径：真实 Tab 序列必须到达 select；Enter/Space 不被拦截；离开后到相邻控件而非 BODY。
          await cdp.evaluate(`(() => {
            document.activeElement?.blur?.();
            const select = document.querySelector('#host .moxu-chapter-select');
            window.__selectKeys = [];
            select.addEventListener('keydown', (event) => window.__selectKeys.push({ key: event.key, prevented: event.defaultPrevented }));
          })()`);
          let found = false;
          let sequence: string[] = [];
          for (let i = 0; i < 80; i++) {
            await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
            await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
            const active = await cdp.evaluate<{ cls: string; tag: string }>(`(() => { const el = document.activeElement; return { cls: typeof el?.className === 'string' ? el.className : '', tag: el?.tagName || 'NONE' }; })()`);
            sequence.push(`${active.tag}.${active.cls}`);
            if (active.cls.includes("moxu-chapter-select")) { found = true; break; }
          }
          if (!found) problems.push(`${tag}: Tab 序列未到达章节选择（${sequence.slice(0, 12).join(" → ")}）`);
          if (found) {
            for (const key of ["Enter", " "]) {
              await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key, code: key === " " ? "Space" : key, windowsVirtualKeyCode: key === " " ? 32 : 13, nativeVirtualKeyCode: key === " " ? 32 : 13 });
              await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key, code: key === " " ? "Space" : key, windowsVirtualKeyCode: key === " " ? 32 : 13, nativeVirtualKeyCode: key === " " ? 32 : 13 });
            }
            const keyState = await cdp.evaluate<{ active: string; keys: Array<{ key: string; prevented: boolean }> }>(`(() => ({ active: document.activeElement?.className || document.activeElement?.tagName || 'NONE', keys: window.__selectKeys || [] }))()`);
            if (!String(keyState.active).includes("moxu-chapter-select")) problems.push(`${tag}: Enter/Space 后失焦 ${keyState.active}`);
            for (const key of keyState.keys) {
              if (key.prevented) problems.push(`${tag}: ${key.key} 被 preventDefault`);
            }
            if (!keyState.keys.some((k) => k.key === "Enter") || !keyState.keys.some((k) => k.key === " ")) {
              problems.push(`${tag}: 未收到 Enter/Space keydown（${JSON.stringify(keyState.keys)}）`);
            }
            // 从 select 继续 Tab，应落到顶行相邻控件而不是 BODY。
            await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
            await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
            const nextActive = await cdp.evaluate<{ tag: string; cls: string; inMain: boolean }>(`(() => { const el = document.activeElement; const main = document.querySelector('#host .moxu-main'); return { tag: el?.tagName || 'NONE', cls: typeof el?.className === 'string' ? el.className : '', inMain: !!el && main.contains(el) && el !== main }; })()`);
            if (nextActive.tag === "BODY" || nextActive.tag === "NONE" || !nextActive.inMain) {
              problems.push(`${tag}: select 之后 Tab 落点异常 ${JSON.stringify(nextActive)}`);
            }
          }
        }
      }
    } finally {
      cdp.close();
      await stopChrome(child);
    }
    expect(problems, problems.join("\n")).toEqual([]);
  }, 90000);

  browserIt("700/380 × 明暗 × 四页：密度三档与相邻操作 focus-visible 非 none 且不裁切", async () => {
    const pages: Record<string, string> = {};
    for (const width of [700, 380] as const) {
      for (const tab of ["plan", "bible", "threads", "project"] as const) {
        pages[`${tab}:${width}`] = viewHarness({ sidebar: false, width, tab }).content.outerHTML;
      }
    }
    const dir = join(tmpdir(), `moxu-v0421-focus-${process.pid}-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    const htmlFile = join(dir, "focus.html");
    writeFileSync(htmlFile, probeHtml({ pages }));
    const { child, cdp } = await launchChrome(htmlFile, 19432);
    const problems: string[] = [];
    try {
      for (const theme of ["dark", "light"] as const) {
        const oldFocusToken = THEMES[theme]["--background-modifier-border-focus"].replace(/\s+/g, "");
        for (const width of [700, 380] as const) {
          for (const tab of ["plan", "bible", "threads", "project"] as const) {
            const tag = `${theme}/${width}/${tab}`;
            await cdp.evaluate(`window.__applyTheme(${JSON.stringify(theme)})`);
            await cdp.evaluate(`window.__mount(${JSON.stringify(`${tab}:${width}`)}, ${width}, ${width === 700 ? 900 : 800})`);
            const adjacent = ADJACENT_SELECTORS[tab];
            const targets = [...DENSITY_SELECTORS, ...adjacent];
            // 1) 强制 :focus-visible 计算样式与裁切检查。
            const { root } = await cdp.send<{ root: { nodeId: number } }>("DOM.getDocument");
            for (const selector of targets) {
              const { nodeId } = await cdp.send<{ nodeId: number }>("DOM.querySelector", { nodeId: root.nodeId, selector });
              if (!nodeId) { problems.push(`${tag}: 缺少目标 ${selector}`); continue; }
              await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["focus", "focus-visible"] });
              const measured = await cdp.evaluate<FocusMeasure & { disabled: boolean; bg: number[] }>(`(() => {
                const el = document.querySelector(${JSON.stringify(selector)});
                if (!el) return { selector: ${JSON.stringify(selector)}, missing: true };
                const s = getComputedStyle(el);
                return { selector: ${JSON.stringify(selector)}, disabled: !!el.disabled, outlineStyle: s.outlineStyle, outlineWidth: s.outlineWidth, outlineColor: s.outlineColor, outlineOffset: s.outlineOffset, boxShadow: s.boxShadow, clip: window.__clipCheck(el), bg: window.__bg(el) };
              })()`);
              await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
              if (measured.missing) { problems.push(`${tag}: 目标消失 ${selector}`); continue; }
              if (measured.disabled) {
                if (selector.includes('data-density="dense"') && width === 380) continue;
                problems.push(`${tag}: 目标不应禁用 ${selector}`);
                continue;
              }
              if (measured.outlineStyle === "none" || !measured.outlineStyle) {
                problems.push(`${tag}: ${selector} outline-style=${measured.outlineStyle}`);
              }
              if (parseFloat(measured.outlineWidth || "0") < 2) {
                problems.push(`${tag}: ${selector} outline-width=${measured.outlineWidth}`);
              }
              if (sameRgb(String(measured.outlineColor), oldFocusToken)) {
                problems.push(`${tag}: ${selector} 仍使用低对比 focus 令牌 ${measured.outlineColor}`);
              }
              const ratio = contrastRatio(String(measured.outlineColor), measured.bg ?? [255, 255, 255]);
              if (ratio < 3) {
                problems.push(`${tag}: ${selector} 焦点环对比度 ${ratio.toFixed(2)} < 3（${measured.outlineColor} on rgb(${(measured.bg ?? []).join(",")})）`);
              }
              if (selector.includes(".moxu-density") && !String(measured.boxShadow).includes("inset")) {
                problems.push(`${tag}: ${selector} 缺少 inset 焦点环 box-shadow=${measured.boxShadow}`);
              }
              if (measured.clip?.clipped) {
                problems.push(`${tag}: ${selector} 焦点环被 ${measured.clip.by} 裁切（${measured.clip.axis}）`);
              }
            }

            // 2) 真实键盘 Tab 序列：密度按钮与相邻操作必须被 Tab 到达且显示环；密度按钮再按 Enter 保持焦点与环。
            const enabledDensity = await cdp.evaluate<string[]>(`(() => [...document.querySelectorAll('.moxu-density [data-density]')].filter((b) => !b.disabled).map((b) => '.moxu-density [data-density="' + b.dataset.density + '"]'))()`);
            const required = [...enabledDensity, ...adjacent];
            await cdp.evaluate(`(() => { document.activeElement?.blur?.(); window.__targets = ${JSON.stringify(required)}; window.__seen = new Set(); })()`);
            let reachedAll = false;
            for (let i = 0; i < 80; i++) {
              await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
              await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
              const active = await cdp.evaluate<{ tag: string; matched: string[]; outlineStyle: string; outlineWidth: string; outlineColor: string; bg: number[]; fv: boolean; clip: { clipped: boolean; by?: string } }>(`(() => {
                const el = document.activeElement;
                if (!el || el === document.body || el === document.documentElement) return { tag: el?.tagName || 'NONE', matched: [], outlineStyle: 'none', outlineWidth: '0px', outlineColor: '', bg: [255,255,255], fv: false, clip: { clipped: false } };
                for (const sel of window.__targets) if (el.matches(sel)) window.__seen.add(sel);
                const s = getComputedStyle(el);
                return { tag: el.tagName, matched: window.__targets.filter((sel) => el.matches(sel)), outlineStyle: s.outlineStyle, outlineWidth: s.outlineWidth, outlineColor: s.outlineColor, bg: window.__bg(el), fv: el.matches(':focus-visible'), clip: window.__clipCheck(el) };
              })()`);
              if (active.tag === "BODY" || active.tag === "NONE") break;
              for (const matched of active.matched) {
                if (active.outlineStyle === "none") problems.push(`${tag}: Tab 聚焦 ${matched} outline-style=none`);
                if (parseFloat(active.outlineWidth) < 2) problems.push(`${tag}: Tab 聚焦 ${matched} outline-width=${active.outlineWidth}`);
                if (!active.fv) problems.push(`${tag}: Tab 聚焦 ${matched} 未匹配 :focus-visible`);
                if (contrastRatio(active.outlineColor, active.bg) < 3) problems.push(`${tag}: Tab 聚焦 ${matched} 焦点环对比度不足 ${active.outlineColor} on rgb(${active.bg.join(",")})`);
                if (active.clip.clipped) problems.push(`${tag}: Tab 聚焦 ${matched} 焦点环被 ${active.clip.by} 裁切`);
                if (matched.includes(".moxu-density")) {
                  await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
                  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
                  const afterEnter = await cdp.evaluate<{ still: boolean; outlineStyle: string; outlineColor: string; bg: number[]; fv: boolean }>(`(() => { const el = document.activeElement; const s = getComputedStyle(el); return { still: el?.matches(${JSON.stringify(matched)}) ?? false, outlineStyle: s.outlineStyle, outlineColor: s.outlineColor, bg: window.__bg(el), fv: el?.matches(':focus-visible') ?? false }; })()`);
                  if (!afterEnter.still || afterEnter.outlineStyle === "none" || !afterEnter.fv || contrastRatio(afterEnter.outlineColor, afterEnter.bg) < 3) {
                    problems.push(`${tag}: Enter 后 ${matched} 焦点/焦点环异常 ${JSON.stringify(afterEnter)}`);
                  }
                }
              }
              const seen = await cdp.evaluate<string[]>("[...window.__seen]");
              if (required.every((selector) => seen.includes(selector))) { reachedAll = true; break; }
            }
            if (!reachedAll) {
              const seen = await cdp.evaluate<string[]>("[...window.__seen]");
              const missing = required.filter((selector) => !seen.includes(selector));
              problems.push(`${tag}: Tab 序列未到达 ${missing.join(", ")}`);
            }

            // 3) 真实鼠标点击密度按钮：命中、持焦，但 :focus-visible 不匹配时不得显示焦点环。
            for (const selector of enabledDensity) {
              const point = await cdp.evaluate<{ x: number; y: number; hit: boolean }>(`(() => {
                const el = document.querySelector(${JSON.stringify(selector)});
                el.scrollIntoView({ block: 'center', inline: 'nearest' });
                const r = el.getBoundingClientRect();
                const x = r.left + r.width / 2, y = r.top + r.height / 2;
                return { x, y, hit: document.elementFromPoint(x, y) === el };
              })()`);
              if (!point.hit) problems.push(`${tag}: 鼠标未命中 ${selector}`);
              await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
              await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", buttons: 1, clickCount: 1 });
              await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", buttons: 0, clickCount: 1 });
              const afterMouse = await cdp.evaluate<{ active: boolean; outlineStyle: string; fv: boolean }>(`(() => {
                const el = document.querySelector(${JSON.stringify(selector)});
                const s = getComputedStyle(el);
                return { active: document.activeElement === el, outlineStyle: s.outlineStyle, fv: el.matches(':focus-visible') };
              })()`);
              if (!afterMouse.active) problems.push(`${tag}: 鼠标点击后 ${selector} 未持焦`);
              if (afterMouse.fv) problems.push(`${tag}: 鼠标路径 ${selector} 不应匹配 :focus-visible`);
              if (afterMouse.outlineStyle !== "none") problems.push(`${tag}: 鼠标路径 ${selector} 误显焦点环 outline-style=${afterMouse.outlineStyle}`);
            }
          }
        }
      }
    } finally {
      cdp.close();
      await stopChrome(child);
    }
    expect(problems, problems.join("\n")).toEqual([]);
  }, 120000);
});
