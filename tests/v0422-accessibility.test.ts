// @vitest-environment happy-dom
/**
 * v0.4.22 三项 P2：
 * 1. 鼠标点击 density/分段不得误显 :focus-visible 焦点环；
 * 2. 焦点环使用高对比主题混合色，不再使用低对比 focus 令牌，并对缺省变量回退；
 * 3. 分段页签点击/Enter/方向键触发重绘后焦点回到当前激活页签，不落 BODY。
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
  document.body.className = "";
  vi.useRealTimers();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const PROJECT: ProjectRecord = { path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "分段回归", dailyGoal: 1000 };
function chapter(index: number): ChapterRecord {
  const id = String(index).padStart(2, "0");
  return {
    path: `书/正文/第${id}章.md`, title: `第${id}章`, order: index, status: "draft",
    characters: ["书/人物/林澈.md"], links: [], linkedPaths: [], unresolvedLinks: [], wordCount: 100 + index,
    body: `---\ntype: chapter\n---\n## 第一节\n正文 ${index}`, mtime: index, size: 100,
    contentSha256: `content-${id}`, metadataSha256: `meta-${id}`, plannedWordCount: 1000,
    summary: `摘要 ${index}`, outline: `章纲 ${index}`, goal: "目标", conflict: "阻力", outcome: "结果",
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
  return { project: PROJECT, chapters: [chapter(1), chapter(2), chapter(3)], entities: ENTITIES, threads: THREADS, arcs: ARCS, changes: [], invalid: [] };
}

function viewHarness(options: { tab: "write" | "plan" | "bible" | "threads" | "project"; width?: number; sidebar?: boolean }) {
  const width = options.width ?? 700;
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
  Object.defineProperty(content, "clientWidth", { configurable: true, get: () => width });
  Object.assign(view, {
    contentEl: content, app, leaf, tab: options.tab, tabTouched: true, closed: false,
    companionTab: "write", confirmedChapterPath: "书/正文/第01章.md",
    bibleSubview: "cards", bibleKind: "character", threadSubview: "foreshadow", threadView: "board",
  });
  (view as unknown as { isSidebarView: () => boolean }).isSidebarView = () => sidebar;
  (view as unknown as { contentWidth: () => number }).contentWidth = () => width;
  view.render();
  return { view, content, plugin, app };
}

function activeElementInfo() {
  const el = document.activeElement as HTMLElement | null;
  return {
    tag: el?.tagName ?? "NONE",
    cls: typeof el?.className === "string" ? el.className : "",
    text: el?.textContent?.trim().replace(/\s+/g, " ").slice(0, 40) ?? "",
    subview: el?.getAttribute?.("data-subview") ?? null,
    threadView: el?.getAttribute?.("data-thread-view") ?? null,
  };
}

async function pressArrowRight(target: HTMLElement): Promise<void> {
  target.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
  await Promise.resolve();
  await Promise.resolve();
}

/** happy-dom 不执行原生 Enter 激活；按浏览器顺序在未取消时补发 click。 */
async function activateWithEnter(target: HTMLElement): Promise<void> {
  const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  if (!event.defaultPrevented) target.click();
  await Promise.resolve();
  await Promise.resolve();
}

describe("V0421-SEGMENT-ENTER-FOCUS-BODY：分段页签点击/Enter/方向键重绘后不落 BODY", () => {
  it.each([
    ["dark", "bible", "active"], ["dark", "bible", "inactive"],
    ["dark", "threads", "active"], ["dark", "threads", "inactive"],
    ["light", "bible", "active"], ["light", "bible", "inactive"],
    ["light", "threads", "active"], ["light", "threads", "inactive"],
  ] as const)("%s/%s/%s：Enter 激活重绘后回到当前激活页签", async (theme, tab, target) => {
    document.body.className = `theme-${theme}`;
    const h = viewHarness({ tab });
    const active = h.content.querySelector<HTMLButtonElement>('.moxu-segmented [data-subview][tabindex="0"]')!;
    expect(active).toBeTruthy();
    active.focus();
    expect(document.activeElement).toBe(active);
    if (target === "inactive") {
      await pressArrowRight(active);
      const moved = activeElementInfo();
      expect(moved.tag, "方向键切换后应持焦新页签").toBe("BUTTON");
      expect(moved.cls).toContain("moxu-segment");
      expect(moved.cls).toContain("is-active");
    }
    const current = document.activeElement as HTMLButtonElement;
    expect(current.tagName).toBe("BUTTON");
    const beforeSub = current.getAttribute("data-subview");
    await activateWithEnter(current);
    const after = activeElementInfo();
    expect(after.tag, `${theme}/${tab}/${target} Enter 后不得落 BODY`).toBe("BUTTON");
    expect(after.cls).toContain("moxu-segment");
    expect(after.cls).toContain("is-active");
    expect(after.subview).toBe(beforeSub);
    const state = h.view as unknown as { bibleSubview: string; threadSubview: string };
    expect(tab === "bible" ? state.bibleSubview : state.threadSubview).toBe(beforeSub);
  });

  it.each([
    ["dark", 700], ["dark", 380], ["light", 700], ["light", 380],
  ] as const)("threads/%s/%i：伏笔→变化→核对 连续方向键切换，焦点留在激活页签且工具栏保留", async (theme, width) => {
    document.body.className = `theme-${theme}`;
    const h = viewHarness({ tab: "threads", width });
    const foreshadow = h.content.querySelector<HTMLButtonElement>('.moxu-toolbar [data-subview="foreshadow"]')!;
    foreshadow.focus();
    await pressArrowRight(foreshadow);
    expect(activeElementInfo().subview, "第一步应到变化").toBe("changes");
    const changes = document.activeElement as HTMLButtonElement;
    await pressArrowRight(changes);
    const after = activeElementInfo();
    expect(after.tag, "第二步到核对后不得落 BODY").toBe("BUTTON");
    expect(after.subview).toBe("checks");
    expect(after.cls).toContain("is-active");
    expect((h.view as unknown as { threadSubview: string }).threadSubview).toBe("checks");
    expect(h.content.querySelector(".moxu-toolbar"), "核对视图应保留工具栏").toBeTruthy();
    expect(h.content.querySelector('.moxu-toolbar [data-subview="checks"]'), "核对页签应仍在 DOM").toBeTruthy();
    expect(h.content.querySelector(".moxu-checks-v4"), "核对内容应渲染").toBeTruthy();
  });

  it("鼠标点击/Enter 切换圣经子视图与伏笔看板/列表：焦点落在新激活按钮", async () => {
    const h = viewHarness({ tab: "bible" });
    const cards = h.content.querySelector<HTMLButtonElement>('.moxu-segmented [data-subview="cards"]')!;
    cards.focus();
    const cast = h.content.querySelector<HTMLButtonElement>('.moxu-segmented [data-subview="cast"]')!;
    cast.focus(); // 模拟真实鼠标按下先聚焦被点击按钮
    cast.click();
    await Promise.resolve();
    expect(activeElementInfo()).toMatchObject({ tag: "BUTTON", subview: "cast" });
    expect(activeElementInfo().cls).toContain("is-active");

    const t = viewHarness({ tab: "threads" });
    const list = t.content.querySelector<HTMLButtonElement>('.moxu-toolbar [data-thread-view="list"]')!;
    list.focus();
    list.click();
    await Promise.resolve();
    expect(activeElementInfo()).toMatchObject({ tag: "BUTTON", threadView: "list" });
    expect(activeElementInfo().cls).toContain("is-active");
    const listNow = document.activeElement as HTMLButtonElement;
    await activateWithEnter(listNow);
    expect(activeElementInfo()).toMatchObject({ tag: "BUTTON", threadView: "list" });
    const boardNow = t.content.querySelector<HTMLButtonElement>('.moxu-toolbar [data-thread-view="board"]')!;
    boardNow.focus();
    boardNow.click();
    await Promise.resolve();
    expect(activeElementInfo()).toMatchObject({ tag: "BUTTON", threadView: "board" });
  });
});

const CSS = readFileSync(resolve(process.cwd(), "styles.css"), "utf8");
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
  const profile = join(tmpdir(), `moxu-v0422-profile-${process.pid}-${Date.now()}`);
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
  if (!wsUrl) { child.kill("SIGTERM"); throw new Error("无法连接临时 Chrome CDP"); }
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
  if (!ready) { child.kill("SIGTERM"); throw new Error("v0422 测试页未就绪"); }
  return { child, cdp };
}
async function stopChrome(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  child.kill("SIGTERM");
  await Promise.race([exited, sleep(2000)]);
  if (child.exitCode === null) child.kill("SIGKILL");
}

function parseColor(value: string): [number, number, number] {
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
function sameColor(a: string, b: string): boolean {
  const x = parseColor(a);
  const y = parseColor(b);
  return Math.abs(x[0] - y[0]) <= 2 && Math.abs(x[1] - y[1]) <= 2 && Math.abs(x[2] - y[2]) <= 2;
}
function contrastRatio(foreground: string, background: readonly number[]): number {
  const fg = parseColor(foreground);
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

/**
 * 主题令牌：
 * - obsidian-* 使用 v0.4.21 实机证据里的真实默认主题取值（按钮底 28/40、246/255，
 *   旧 focus 令牌 #555/#bdbdbd，text-normal #dcddde/#222，强调色 hsl(254,80%,68%)）。
 * - minimal/baseline 为代表性调色板；真实宿主取色仍需测试工程师在 Obsidian 中复核。
 */
const THEMES: Record<string, Record<string, string>> = {
  "obsidian-dark": {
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
  "obsidian-light": {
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
  "minimal-dark": {
    "--background-primary": "rgb(24,24,24)", "--background-primary-alt": "rgb(28,28,28)",
    "--background-secondary": "rgb(32,32,32)", "--background-secondary-alt": "rgb(38,38,38)",
    "--background-modifier-border": "rgb(56,56,56)", "--background-modifier-border-hover": "rgb(80,80,80)",
    "--background-modifier-border-focus": "rgb(90,90,90)", "--background-modifier-hover": "rgba(255,255,255,.07)",
    "--text-normal": "rgb(230,230,230)", "--text-muted": "rgb(180,180,180)", "--text-faint": "rgb(110,110,110)",
    "--text-accent": "rgb(120,160,255)", "--interactive-accent": "rgb(120,160,255)",
    "--font-interface": "sans-serif", "--font-text": "sans-serif", "--font-ui-small": "13px", "--font-ui-smaller": "12px",
  },
  "minimal-light": {
    "--background-primary": "rgb(255,255,255)", "--background-primary-alt": "rgb(252,252,252)",
    "--background-secondary": "rgb(248,248,248)", "--background-secondary-alt": "rgb(242,242,242)",
    "--background-modifier-border": "rgb(224,224,224)", "--background-modifier-border-hover": "rgb(200,200,200)",
    "--background-modifier-border-focus": "rgb(190,190,190)", "--background-modifier-hover": "rgba(0,0,0,.06)",
    "--text-normal": "rgb(40,40,40)", "--text-muted": "rgb(96,96,96)", "--text-faint": "rgb(160,160,160)",
    "--text-accent": "rgb(70,110,230)", "--interactive-accent": "rgb(70,110,230)",
    "--font-interface": "sans-serif", "--font-text": "sans-serif", "--font-ui-small": "13px", "--font-ui-smaller": "12px",
  },
  "baseline-dark": {
    "--background-primary": "rgb(30,30,30)", "--background-primary-alt": "rgb(34,34,34)",
    "--background-secondary": "rgb(38,38,38)", "--background-secondary-alt": "rgb(44,44,44)",
    "--background-modifier-border": "rgb(58,58,58)", "--background-modifier-border-hover": "rgb(84,84,84)",
    "--background-modifier-border-focus": "rgb(80,80,80)", "--background-modifier-hover": "rgba(255,255,255,.07)",
    "--text-normal": "rgb(225,225,225)", "--text-muted": "rgb(176,176,176)", "--text-faint": "rgb(108,108,108)",
    "--text-accent": "rgb(150,120,250)", "--interactive-accent": "rgb(150,120,250)",
    "--font-interface": "sans-serif", "--font-text": "sans-serif", "--font-ui-small": "13px", "--font-ui-smaller": "12px",
  },
  "baseline-light": {
    "--background-primary": "rgb(250,250,250)", "--background-primary-alt": "rgb(246,246,246)",
    "--background-secondary": "rgb(242,242,242)", "--background-secondary-alt": "rgb(236,236,236)",
    "--background-modifier-border": "rgb(220,220,220)", "--background-modifier-border-hover": "rgb(196,196,196)",
    "--background-modifier-border-focus": "rgb(180,180,180)", "--background-modifier-hover": "rgba(0,0,0,.06)",
    "--text-normal": "rgb(32,32,32)", "--text-muted": "rgb(90,90,90)", "--text-faint": "rgb(158,158,158)",
    "--text-accent": "rgb(120,90,230)", "--interactive-accent": "rgb(120,90,230)",
    "--font-interface": "sans-serif", "--font-text": "sans-serif", "--font-ui-small": "13px", "--font-ui-smaller": "12px",
  },
  "worst-dark": {
    "--background-primary": "rgb(28,28,28)", "--background-secondary": "rgb(40,40,40)",
    "--background-modifier-border": "rgb(51,51,51)", "--background-modifier-border-focus": "rgb(85,85,85)",
    "--text-normal": "rgb(220,221,222)", "--text-muted": "rgb(179,179,179)", "--text-faint": "rgb(102,102,102)",
    "--text-accent": "rgb(40,40,40)", "--interactive-accent": "rgb(40,40,40)",
    "--font-interface": "sans-serif", "--font-text": "sans-serif", "--font-ui-small": "13px", "--font-ui-smaller": "12px",
  },
  "worst-light": {
    "--background-primary": "rgb(255,255,255)", "--background-secondary": "rgb(246,246,246)",
    "--background-modifier-border": "rgb(228,228,228)", "--background-modifier-border-focus": "rgb(189,189,189)",
    "--text-normal": "rgb(34,34,34)", "--text-muted": "rgb(92,92,92)", "--text-faint": "rgb(171,171,171)",
    "--text-accent": "rgb(246,246,246)", "--interactive-accent": "rgb(246,246,246)",
    "--font-interface": "sans-serif", "--font-text": "sans-serif", "--font-ui-small": "13px", "--font-ui-smaller": "12px",
  },
  "fallback-dark": {
    "--background-primary": "rgb(28,28,28)", "--background-secondary": "rgb(40,40,40)",
    "--background-modifier-border": "rgb(51,51,51)", "--text-muted": "rgb(179,179,179)", "--text-faint": "rgb(102,102,102)",
    "--font-interface": "sans-serif", "--font-text": "sans-serif", "--font-ui-small": "13px", "--font-ui-smaller": "12px",
  },
  "fallback-light": {
    "--background-primary": "rgb(255,255,255)", "--background-secondary": "rgb(246,246,246)",
    "--background-modifier-border": "rgb(228,228,228)", "--text-muted": "rgb(92,92,92)", "--text-faint": "rgb(171,171,171)",
    "--font-interface": "sans-serif", "--font-text": "sans-serif", "--font-ui-small": "13px", "--font-ui-smaller": "12px",
  },
};

function probeHtml(payload: unknown): string {
  return `<!doctype html><html><head><style id="theme-vars"></style><style>
    *{box-sizing:border-box}html,body{margin:0;padding:0}body{background:var(--background-primary)}
    select,button,input{background-color:var(--background-primary);color:var(--text-normal)}
    #host{overflow:hidden;background:var(--background-secondary)}
    #host .moxu-view{height:100%}
  </style><style id="moxu-css">${CSS}</style></head><body><div id="host"></div><script>
    window.__payload = ${JSON.stringify(payload).replace(/</g, "\\u003c")};
    window.__themes = ${JSON.stringify(THEMES).replace(/</g, "\\u003c")};
    window.__applyTheme = (name) => {
      const vars = window.__themes[name] || {};
      document.documentElement.className = 'theme-' + (name.includes('light') ? 'light' : 'dark');
      document.body.className = 'theme-' + (name.includes('light') ? 'light' : 'dark');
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
          if (cs.overflowX !== 'visible' && (ring.left < nr.left - 1 || ring.right > nr.right + 1)) return { clipped: true, by: String(node.className), axis: 'x' };
          if (cs.overflowY !== 'visible' && (ring.top < nr.top - 1 || ring.bottom > nr.bottom + 1)) return { clipped: true, by: String(node.className), axis: 'y' };
        }
        node = node.parentElement;
      }
      return { clipped: false };
    };
  </script></body></html>`;
}

interface RingMeasurement {
  selector: string;
  outlineStyle: string;
  outlineWidth: string;
  outlineColor: string;
  outlineOffset: string;
  boxShadow: string;
  bg: number[];
  clip: { clipped: boolean; by?: string };
}

async function measureFocus(cdp: Cdp, selector: string, force = true): Promise<RingMeasurement> {
  const { root } = await cdp.send<{ root: { nodeId: number } }>("DOM.getDocument");
  if (force) {
    const { nodeId } = await cdp.send<{ nodeId: number }>("DOM.querySelector", { nodeId: root.nodeId, selector });
    await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["focus", "focus-visible"] });
  }
  const measured = await cdp.evaluate<RingMeasurement>(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error('missing ${selector.replace(/'/g, "\\'")}');
    const s = getComputedStyle(el);
    return { selector: ${JSON.stringify(selector)}, outlineStyle: s.outlineStyle, outlineWidth: s.outlineWidth, outlineColor: s.outlineColor, outlineOffset: s.outlineOffset, boxShadow: s.boxShadow, bg: window.__bg(el), clip: window.__clipCheck(el) };
  })()`);
  if (force) {
    const { nodeId } = await cdp.send<{ nodeId: number }>("DOM.querySelector", { nodeId: root.nodeId, selector });
    await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
  }
  return measured;
}

describe("V0422-CHROMIUM：鼠标不误显、密度/分段高对比焦点环与主题矩阵", () => {
  browserIt("obsidian 默认明暗 × 700/380 × 四页：真实鼠标点击密度按钮 16 组均不误显焦点环", async () => {
    const pages: Record<string, string> = {};
    for (const width of [700, 380] as const) {
      for (const tab of ["plan", "bible", "threads", "project"] as const) {
        pages[`${tab}:${width}`] = viewHarness({ tab, width }).content.outerHTML;
      }
    }
    const dir = join(tmpdir(), `moxu-v0422-mouse-${process.pid}-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    const htmlFile = join(dir, "mouse.html");
    writeFileSync(htmlFile, probeHtml({ pages }));
    const { child, cdp } = await launchChrome(htmlFile, 19441);
    const problems: string[] = [];
    let groups = 0;
    try {
      for (const theme of ["obsidian-dark", "obsidian-light"]) {
        for (const width of [700, 380] as const) {
          for (const tab of ["plan", "bible", "threads", "project"] as const) {
            const tag = `${theme}/${tab}/${width}`;
            await cdp.evaluate(`window.__applyTheme(${JSON.stringify(theme)})`);
            await cdp.evaluate(`window.__mount(${JSON.stringify(`${tab}:${width}`)}, ${width}, ${width === 700 ? 900 : 800})`);
            const selector = '.moxu-density [data-density="standard"]';
            const point = await cdp.evaluate<{ x: number; y: number; hit: boolean }>(`(() => {
              const el = document.querySelector(${JSON.stringify(selector)});
              el.scrollIntoView({ block: 'center', inline: 'nearest' });
              const r = el.getBoundingClientRect();
              const x = r.left + r.width / 2, y = r.top + r.height / 2;
              return { x, y, hit: document.elementFromPoint(x, y) === el };
            })()`);
            if (!point.hit) problems.push(`${tag}: 鼠标未命中密度按钮`);
            await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
            await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", buttons: 1, clickCount: 1 });
            await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", buttons: 0, clickCount: 1 });
            const after = await cdp.evaluate<{ active: boolean; fv: boolean; focus: boolean; outlineStyle: string; outlineWidth: string }>(`(() => {
              const el = document.querySelector(${JSON.stringify(selector)});
              const s = getComputedStyle(el);
              return { active: document.activeElement === el, fv: el.matches(':focus-visible'), focus: el.matches(':focus'), outlineStyle: s.outlineStyle, outlineWidth: s.outlineWidth };
            })()`);
            groups += 1;
            if (!after.active) problems.push(`${tag}: 鼠标点击后未持焦`);
            if (after.fv) problems.push(`${tag}: 鼠标点击不应匹配 :focus-visible`);
            if (after.outlineStyle !== "none") problems.push(`${tag}: 鼠标误显焦点环 outline-style=${after.outlineStyle} width=${after.outlineWidth}`);
          }
        }
      }
    } finally {
      cdp.close();
      await stopChrome(child);
    }
    expect(groups, "应覆盖 16 组").toBe(16);
    expect(problems, problems.join("\n")).toEqual([]);
  }, 90000);

  browserIt("密度 40 组 + 相邻分段 28 组：高对比主题焦点环可见、不裁切、对比度 ≥3:1", async () => {
    const pages: Record<string, string> = {};
    for (const width of [700, 380] as const) {
      for (const tab of ["plan", "bible", "threads", "project"] as const) {
        pages[`${tab}:${width}`] = viewHarness({ tab, width }).content.outerHTML;
      }
    }
    const dir = join(tmpdir(), `moxu-v0422-ring-${process.pid}-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    const htmlFile = join(dir, "ring.html");
    writeFileSync(htmlFile, probeHtml({ pages }));
    const { child, cdp } = await launchChrome(htmlFile, 19442);
    const problems: string[] = [];
    let densityGroups = 0;
    let segmentGroups = 0;
    try {
      for (const theme of ["obsidian-dark", "obsidian-light"] as const) {
        const oldToken = theme === "obsidian-dark" ? "rgb(85,85,85)" : "rgb(189,189,189)";
        for (const width of [700, 380] as const) {
          for (const tab of ["plan", "bible", "threads", "project"] as const) {
            const tag = `${theme}/${tab}/${width}`;
            await cdp.evaluate(`window.__applyTheme(${JSON.stringify(theme)})`);
            await cdp.evaluate(`window.__mount(${JSON.stringify(`${tab}:${width}`)}, ${width}, ${width === 700 ? 900 : 800})`);
            const densityButtons = await cdp.evaluate<Array<{ id: string; disabled: boolean; visible: boolean }>>(`(() => [...document.querySelectorAll('.moxu-density [data-density]')].map((b) => ({ id: b.dataset.density, disabled: !!b.disabled, visible: b.getBoundingClientRect().width > 0 })))()`);
            for (const button of densityButtons) {
              if (button.disabled || !button.visible) continue;
              const selector = `.moxu-density [data-density="${button.id}"]`;
              const measured = await measureFocus(cdp, selector);
              densityGroups += 1;
              const ratio = contrastRatio(measured.outlineColor, measured.bg);
              if (measured.outlineStyle !== "solid" || measured.outlineWidth !== "2px" || measured.outlineOffset !== "-2px") problems.push(`${tag}/${button.id}: 焦点环样式异常 ${JSON.stringify(measured)}`);
              if (!measured.boxShadow.includes("inset")) problems.push(`${tag}/${button.id}: 缺少 inset 焦点环 ${measured.boxShadow}`);
              if (sameColor(measured.outlineColor, oldToken)) problems.push(`${tag}/${button.id}: 仍使用旧低对比令牌 ${measured.outlineColor}`);
              if (ratio < 3) problems.push(`${tag}/${button.id}: 对比度 ${ratio.toFixed(2)} < 3（${measured.outlineColor} on rgb(${measured.bg.join(",")})）`);
              if (measured.clip.clipped) problems.push(`${tag}/${button.id}: 焦点环被 ${measured.clip.by} 裁切`);
            }
            const segments = await cdp.evaluate<string[]>(`(() => {
              document.querySelectorAll('[data-v0422-target]').forEach((el) => el.removeAttribute('data-v0422-target'));
              const seen = [];
              for (const el of document.querySelectorAll('.moxu-segment')) {
                if (el.closest('.moxu-density')) continue;
                const r = el.getBoundingClientRect();
                const cs = getComputedStyle(el);
                if (r.width <= 0 || r.height <= 0 || cs.display === 'none' || cs.visibility === 'hidden') continue;
                if (el.closest('details:not([open])')) continue;
                const index = seen.length;
                el.setAttribute('data-v0422-target', String(index));
                const text = (el.textContent || '').trim().replace(/\s+/g, ' ');
                seen.push(JSON.stringify({ text, index }));
              }
              return seen;
            })()`);
            for (const raw of segments) {
              const seg = JSON.parse(raw) as { text: string; index: number };
              const selector = `[data-v0422-target="${seg.index}"]`;
              const measured = await measureFocus(cdp, selector);
              segmentGroups += 1;
              const ratio = contrastRatio(measured.outlineColor, measured.bg);
              if (measured.outlineStyle !== "solid" || measured.outlineWidth !== "2px" || measured.outlineOffset !== "-2px") problems.push(`${tag}/segment:${seg.text}: 焦点环样式异常 ${JSON.stringify(measured)}`);
              if (sameColor(measured.outlineColor, oldToken)) problems.push(`${tag}/segment:${seg.text}: 仍使用旧低对比令牌 ${measured.outlineColor}`);
              if (ratio < 3) problems.push(`${tag}/segment:${seg.text}: 对比度 ${ratio.toFixed(2)} < 3（${measured.outlineColor} on rgb(${measured.bg.join(",")})）`);
              if (measured.clip.clipped) problems.push(`${tag}/segment:${seg.text}: 焦点环被 ${measured.clip.by} 裁切`);
            }
          }
        }
      }
    } finally {
      cdp.close();
      await stopChrome(child);
    }
    expect(densityGroups, "密度按钮应覆盖 40 组").toBe(40);
    expect(segmentGroups, "相邻分段应覆盖 28 组").toBe(28);
    expect(problems, problems.join("\n")).toEqual([]);
  }, 120000);

  browserIt("默认/Minimal/Baseline 代表明暗、最坏低对比强调色与缺省变量回退：焦点环对比度均 ≥3:1", async () => {
    const pages: Record<string, string> = { "plan:700": viewHarness({ tab: "plan", width: 700 }).content.outerHTML };
    const dir = join(tmpdir(), `moxu-v0422-contrast-${process.pid}-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    const htmlFile = join(dir, "contrast.html");
    writeFileSync(htmlFile, probeHtml({ pages }));
    const { child, cdp } = await launchChrome(htmlFile, 19443);
    const problems: string[] = [];
    const measurements: Array<{ theme: string; color: string; bg: number[]; ratio: number }> = [];
    try {
      for (const theme of Object.keys(THEMES)) {
        await cdp.evaluate(`window.__applyTheme(${JSON.stringify(theme)})`);
        await cdp.evaluate(`window.__mount("plan:700", 700, 900)`);
        const measured = await measureFocus(cdp, '.moxu-density [data-density="standard"]');
        const ratio = contrastRatio(measured.outlineColor, measured.bg);
        measurements.push({ theme, color: measured.outlineColor, bg: measured.bg, ratio });
        if (measured.outlineStyle !== "solid" || measured.outlineWidth !== "2px") problems.push(`${theme}: 焦点环未生效 ${JSON.stringify(measured)}`);
        if (ratio < 3) problems.push(`${theme}: 对比度 ${ratio.toFixed(2)} < 3（${measured.outlineColor} on rgb(${measured.bg.join(",")})）`);
        if (theme === "obsidian-dark" || theme === "obsidian-light") {
          const old = theme === "obsidian-dark" ? "rgb(85,85,85)" : "rgb(189,189,189)";
          if (contrastRatio(old, measured.bg) >= 3) problems.push(`${theme}: 旧令牌对比度假设失效`);
          if (sameColor(measured.outlineColor, old)) problems.push(`${theme}: 仍等于旧 focus 令牌`);
        }
        if (theme.startsWith("fallback-") && measured.outlineStyle !== "solid") {
          problems.push(`${theme}: 缺省变量回退焦点环未生效，实际 ${JSON.stringify(measured)}`);
        }
      }
    } finally {
      cdp.close();
      await stopChrome(child);
    }
    console.log("V0422_CONTRAST", JSON.stringify(measurements));
    expect(problems, problems.join("\n")).toEqual([]);
  }, 90000);

  browserIt("重绘后脚本接焦：键盘 Enter 新按钮仍匹配 :focus-visible 并显示环，鼠标点击不显示", async () => {
    const dir = join(tmpdir(), `moxu-v0422-kbd-${process.pid}-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    const htmlFile = join(dir, "keyboard.html");
    writeFileSync(htmlFile, `<!doctype html><html><head><style id="theme-vars"></style><style>${CSS}</style><style>
      *{box-sizing:border-box}html,body{margin:0;padding:0}body{background:var(--background-primary)}
      #host{width:700px;height:300px;background:var(--background-secondary)}
    </style></head><body><div id="host"><div class="moxu-view" style="height:100%"><div class="moxu-main"><div class="moxu-page"><div class="moxu-segmented moxu-density" role="group" aria-label="列表密度"></div></div></div></div></div><script>
      const vars = ${JSON.stringify(THEMES["obsidian-dark"])};
      document.documentElement.className = 'theme-dark';
      document.body.className = 'theme-dark';
      document.getElementById('theme-vars').textContent = ':root{' + Object.entries(vars).map(([k, v]) => k + ':' + v).join(';') + '}';
      const group = document.querySelector('.moxu-density');
      const labels = { dense: '紧凑', standard: '标准', comfy: '宽松' };
      let active = 'standard';
      const paint = (id) => {
        active = id;
        group.innerHTML = ['dense', 'standard', 'comfy'].map((x) => '<button class="moxu-segment ' + (x === id ? 'is-active' : '') + '" data-density="' + x + '">' + labels[x] + '</button>').join('');
      };
      paint('standard');
      group.addEventListener('click', (event) => {
        const button = event.target.closest('[data-density]');
        if (!button) return;
        const hadFocus = document.activeElement === button;
        paint(button.dataset.density);
        if (hadFocus) group.querySelector('[data-density="' + button.dataset.density + '"]').focus({ preventScroll: true });
      });
      window.__themes = {};
    </script></body></html>`);
    const { child, cdp } = await launchChrome(htmlFile, 19444);
    const problems: string[] = [];
    try {
      // 真实 Tab 到标准按钮，按 Enter 触发重绘，检查新按钮 :focus-visible 与环。
      await cdp.evaluate("document.activeElement?.blur?.()");
      let focused = false;
      for (let i = 0; i < 10; i++) {
        await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
        const isTarget = await cdp.evaluate<boolean>("document.activeElement?.matches('.moxu-density [data-density=\"standard\"]') ?? false");
        if (isTarget) { focused = true; break; }
      }
      if (!focused) problems.push("Tab 未到达密度标准按钮");
      await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
      await cdp.send("Input.dispatchKeyEvent", { type: "char", text: "\r", unmodifiedText: "\r", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
      const afterEnter = await cdp.evaluate<{ active: boolean; fv: boolean; outlineStyle: string; outlineColor: string; bg: number[]; clip: { clipped: boolean } }>(`(() => {
        const el = document.activeElement;
        const s = getComputedStyle(el);
        const bg = (() => { let n = el; while (n && n !== document.documentElement) { const m = /rgba?\\(([^)]+)\\)/.exec(getComputedStyle(n).backgroundColor); if (m) { const p = m[1].split(/[ ,/]+/).map(Number); if ((p.length > 3 ? p[3] : 1) >= 0.99) return p.slice(0, 3); } n = n.parentElement; } return [255,255,255]; })();
        return { active: el?.matches('.moxu-density [data-density="standard"]') ?? false, fv: el?.matches(':focus-visible') ?? false, outlineStyle: s.outlineStyle, outlineColor: s.outlineColor, bg, clip: { clipped: false } };
      })()`);
      if (!afterEnter.active) problems.push("Enter 重绘后新按钮未持焦");
      if (!afterEnter.fv) problems.push("Enter 重绘后新按钮未匹配 :focus-visible");
      if (afterEnter.outlineStyle === "none") problems.push("Enter 重绘后新按钮无焦点环");
      if (contrastRatio(afterEnter.outlineColor, afterEnter.bg) < 3) problems.push(`Enter 后焦点环对比度不足 ${afterEnter.outlineColor}`);

      // 真实鼠标点击标准按钮触发同一重绘接焦，不得显示焦点环（先清除键盘焦点，模拟新一次鼠标操作）。
      await cdp.evaluate("document.activeElement?.blur?.()");
      const point = await cdp.evaluate<{ x: number; y: number }>(`(() => { const r = document.querySelector('.moxu-density [data-density="standard"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
      await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", buttons: 1, clickCount: 1 });
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", buttons: 0, clickCount: 1 });
      const afterMouse = await cdp.evaluate<{ active: boolean; fv: boolean; outlineStyle: string }>(`(() => { const el = document.activeElement; const s = getComputedStyle(el); return { active: el?.matches('.moxu-density [data-density="standard"]') ?? false, fv: el?.matches(':focus-visible') ?? false, outlineStyle: s.outlineStyle }; })()`);
      if (!afterMouse.active) problems.push("鼠标重绘后新按钮未持焦");
      if (afterMouse.fv) problems.push("鼠标重绘后不应匹配 :focus-visible");
      if (afterMouse.outlineStyle !== "none") problems.push(`鼠标重绘后误显焦点环 ${afterMouse.outlineStyle}`);
    } finally {
      cdp.close();
      await stopChrome(child);
    }
    expect(problems, problems.join("\n")).toEqual([]);
  }, 90000);
});
