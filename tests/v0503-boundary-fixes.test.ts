// @vitest-environment happy-dom
/**
 * v0.5.3 边界缺陷修复（DR-V0502-01~06）：
 * - Hero 元信息行真实 24px 命中区，负外边距移除后不与相邻控件重叠；
 * - 300 侧栏长全书数字下紧凑统计重排，全书与今日完整可读；
 * - 169/240 极窄紧凑统计与侧栏 Hero 链接不裁切、不重叠；
 * - 紧凑今日焦点环 offset 0（M51 0–2px）且 300/240 四边不被裁切。
 * 样式合同 + 真实 DOM 几何；Chromium 无浏览器时相关用例跳过。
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
  proto.createDiv = function (this: HTMLElement, options?: CreateOptions) { return make(this, "div", options); };
  proto.createSpan = function (this: HTMLElement, options?: CreateOptions) { return make(this, "span", options); };
  proto.createEl = function (this: HTMLElement, tag: string, options?: CreateOptions) { return make(this, tag, options); };
  proto.scrollIntoView = function () {};
  interface CreateOptions { cls?: string; text?: string; value?: string; attr?: Record<string, string> }
  function make(parent: HTMLElement, tag: string, options?: CreateOptions) {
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

const PROJECT: ProjectRecord = {
  path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "雾港",
  dailyGoal: 500, wordTarget: 5000, deadline: "2026-12-20",
};
const ARCS: ArcRecord[] = [{ path: "书/卷弧/第一卷.md", title: "第一卷", status: "open", links: [], mtime: 1, order: 1 }];
const ENTITIES: EntityRecord[] = [
  { path: "书/人物/林澈.md", title: "林澈", kind: "character", aliases: [], mtime: 1, links: [], state: "守住渡口" },
];
const THREADS: ForeshadowRecord[] = [
  { path: "书/伏笔/旧印.md", title: "旧印", status: "open", links: [], mtime: 1, planted: "书/正文/第01章.md" },
];

function chapter(index: number, patch: Partial<ChapterRecord> = {}): ChapterRecord {
  return {
    path: `书/正文/第${String(index).padStart(2, "0")}章.md`, title: `第${index}章`, order: index * 10,
    status: "draft", characters: [], links: [], linkedPaths: [], unresolvedLinks: [],
    wordCount: index === 1 ? 259 : 100,
    body: `---\ntype: chapter\n---\n## 第一节\n正文 ${index}`, mtime: index, size: 100,
    contentSha256: `content-${index}`, metadataSha256: `meta-${index}`,
    plannedWordCount: 800, summary: `摘要 ${index}`, ...patch,
  };
}

function viewHarness(options: {
  width: number;
  sidebar?: boolean;
  chapters?: ChapterRecord[];
  project?: ProjectRecord;
  todayWords?: number;
  sessionWords?: number;
}) {
  const sidebar = !!options.sidebar;
  const project = options.project ?? PROJECT;
  const chapters = options.chapters ?? [chapter(1, { plannedWordCount: undefined }), chapter(2), chapter(3)];
  const snapshot: VaultSnapshot = {
    project, chapters, arcs: ARCS, entities: ENTITIES, threads: THREADS, changes: [], invalid: [],
  };
  const leafRoot = sidebar ? { sidebar: true } : {};
  const leaf = { getRoot: () => leafRoot };
  const workspace = {
    rootSplit: {}, on: vi.fn(() => ({})), getActiveFile: () => null, getMostRecentLeaf: () => undefined,
    activeLeaf: leaf, setActiveLeaf: vi.fn(), getLeavesOfType: () => [], revealLeaf: vi.fn(async () => undefined),
  };
  const app = { workspace, vault: { on: vi.fn(() => ({})), getMarkdownFiles: () => [] } };
  const plugin = {
    app, snapshot, currentProject: project, projects: [project],
    settings: { overdueThreshold: 8, viewPrefs: { listDensity: "standard", showSessionGoal: true, sidebarTab: "write" }, templates: {}, followActiveNote: true },
    pluginData: { isBlocked: false }, reviewReceiptData: {}, knowledgeVocabulary: defaultVocabulary(),
    proofreadIgnores: new Set<string>(), sensitiveIgnored: new Set<string>(),
    repo: { displayTitle: (p: string) => p.split("/").pop()?.replace(/\.md$/i, "") ?? p },
    todayWords: () => options.todayWords ?? 0, sessionWriting: () => options.sessionWords ?? 0,
    recentWriting: () => [], todayStats: {},
    onProjectChanged: vi.fn(() => () => undefined), onWordsChanged: vi.fn(() => () => undefined),
    reloadSnapshot: vi.fn(async () => snapshot), setViewPrefs: vi.fn(async () => undefined),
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
    contentEl: content, app, leaf, tab: "write", tabTouched: true, closed: false,
    companionTab: "write", confirmedChapterPath: chapters[0].path,
    bibleKind: "", bibleSubview: "cards", threadSubview: "foreshadow", threadView: "list",
  });
  (view as unknown as { isSidebarView: () => boolean }).isSidebarView = () => sidebar;
  (view as unknown as { contentWidth: () => number }).contentWidth = () => options.width;
  view.render();
  return content;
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
      return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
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
          if (cs.overflowX !== 'visible' && (ring.left < nr.left - 0.5 || ring.right > nr.right + 0.5)) {
            return { clipped: true, by: String(node.className), axis: 'x', ring, box: { left: nr.left, right: nr.right } };
          }
          if (cs.overflowY !== 'visible' && (ring.top < nr.top - 0.5 || ring.bottom > nr.bottom + 0.5)) {
            return { clipped: true, by: String(node.className), axis: 'y', ring, box: { top: nr.top, bottom: nr.bottom } };
          }
        }
        node = node.parentElement;
      }
      return { clipped: false, ring };
    };
  </script></body></html>`;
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
  const profile = join(tmpdir(), `moxu-v0503-profile-${process.pid}-${Date.now()}`);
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
    throw new Error("v0503 测试页未就绪");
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

interface Rect { x: number; y: number; w: number; h: number; right: number; bottom: number }
interface HeroProbe {
  heroH: number;
  meta: Rect;
  link: Rect;
  linkOverflow: string;
  linkTextOverflow: string;
  linkLineHeight: string;
  hitCenter: string;
  hitTopInside: string;
  hitBottomInside: string;
  selectHitBottom: string;
  actionHitTop: string;
  overlaps: Array<{ with: string; w: number; h: number }>;
  metaClip: string;
}
interface CompactProbe {
  headerH: number;
  compact: Rect;
  compactScroll: [number, number];
  book: Rect;
  value: Rect & { scrollW: number; clientW: number; text: string };
  bar: (Rect & { display: string }) | null;
  sep: (Rect & { display: string }) | null;
  today: Rect & { scrollW: number; clientW: number; display: string; textOverflow: string };
  clippedRight: number;
  rootOverflow: number;
  ringOffset: string;
  ringWidth: string;
  ringClip: { clipped: boolean; by?: string; axis?: string };
  todayText: string;
  bookText: string;
  visibleTodayCount: number;
  linkRect?: Rect;
  sessionRect?: Rect;
  linkSessionOverlap: { w: number; h: number } | null;
  linkHitRight: string;
  sessionHit: string;
  linkStyles: { overflow: string; textOverflow: string; textAlign: string; scrollW: number; clientW: number } | null;
  sessionTextX: number | null;
}

const RECT_FN = `const rr=(e)=>{if(!e) return null; const r=e.getBoundingClientRect(); return {x:+r.x.toFixed(2),y:+r.y.toFixed(2),w:+r.width.toFixed(2),h:+r.height.toFixed(2),right:+r.right.toFixed(2),bottom:+r.bottom.toFixed(2)};};`;

describe("v0.5.3 样式合同", () => {
  it("DR-V0502-01/05：Hero 元信息行 24px，链接盒无负外边距并可在自身盒省略", () => {
    const metaRule = /\.moxu-view \.moxu-write-hero \.moxu-write-meta\s*\{([^}]*)\}/.exec(CSS)?.[1] ?? "";
    expect(metaRule).toContain("min-height: 24px");
    const linkRule = /\.moxu-view \.moxu-write-hero \.moxu-write-meta \.moxu-link,\s*\.moxu-view \.moxu-write-hero \.moxu-write-meta button\s*\{([^}]*)\}/.exec(CSS)?.[1] ?? "";
    expect(linkRule).toContain("height: 24px");
    expect(linkRule).toContain("min-height: 24px");
    expect(linkRule).toContain("min-width: 24px");
    expect(linkRule).toContain("margin: 0");
    expect(linkRule).not.toContain("-4px");
    expect(linkRule).toContain("overflow: hidden");
    expect(linkRule).toContain("text-overflow: ellipsis");
    expect(CSS).not.toMatch(/\.moxu-write-meta[^{]*\{[^}]*margin:\s*-4px 0/);
  });

  it("DR-V0502-02：侧栏 meta 用等量内边距/负外边距外扩 clip 盒且保持横向 clip", () => {
    const sidebarMeta = /\.moxu-view\.moxu-view-sidebar \.moxu-write-hero \.moxu-write-meta\s*\{([^}]*)\}/.exec(CSS)?.[1] ?? "";
    expect(sidebarMeta).toMatch(/margin:\s*0 -4px/);
    expect(sidebarMeta).toMatch(/padding:\s*0 4px/);
    expect(sidebarMeta).toMatch(/overflow-x:\s*clip/);
    expect(sidebarMeta).toMatch(/overflow-y:\s*visible/);
  });

  it("DR-V0502-03/04/05/06：v0.5.3 规则存在且紧凑今日焦点环 offset 为 0", () => {
    const v0503 = CSS.slice(CSS.indexOf("v0.5.3 边界修复"));
    // v0.5.4 统一断点到 ≤360：主区隐藏进度条/分隔符与侧栏两行几何同阈值。
    expect(v0503).toContain("@container moxu (max-width: 360px)");
    expect(v0503).not.toContain("@container moxu (max-width: 320px)");
    expect(v0503).not.toContain("@container moxu (max-width: 340px)");
    expect(v0503).toContain("flex-wrap: wrap");
    expect(v0503).toContain("row-gap: 2px");
    expect(CSS).not.toContain("outline-offset: -1px");
    expect(CSS).toMatch(/\.moxu-view \.moxu-compact-stats \.moxu-today-text:focus-visible\s*\{\s*outline-offset:\s*0;/);
  });
});

describe("v0.5.3 Hero 命中区与焦点环（Chromium 真实布局）", () => {
  browserIt("DR-V0502-01/02/05：Hero 链接 24×24 且不重叠相邻控件；侧栏焦点环完整可见", async () => {
    const unsetChapters = [chapter(1, { plannedWordCount: undefined, wordCount: 109 }), chapter(2), chapter(3)];
    const pages: Record<string, string> = {
      "main:980": viewHarness({ width: 980, chapters: unsetChapters, sessionWords: 31 }).outerHTML,
      "main:700": viewHarness({ width: 700, chapters: unsetChapters, sessionWords: 31 }).outerHTML,
      "main:380": viewHarness({ width: 380, chapters: unsetChapters, sessionWords: 31 }).outerHTML,
      "sidebar:300": viewHarness({ width: 300, sidebar: true, chapters: unsetChapters, sessionWords: 31 }).outerHTML,
      "sidebar:240": viewHarness({ width: 240, sidebar: true, chapters: unsetChapters, sessionWords: 31 }).outerHTML,
      "sidebar:169": viewHarness({ width: 169, sidebar: true, chapters: unsetChapters, sessionWords: 31 }).outerHTML,
    };
    const dir = join(tmpdir(), `moxu-v0503-hero-${process.pid}-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    const htmlFile = join(dir, "hero.html");
    writeFileSync(htmlFile, probeHtml({ pages }));
    const { child, cdp } = await launchChrome(htmlFile, 19441);
    const problems: string[] = [];
    try {
      const cases: Array<{ key: string; width: number; height: number; maxHero?: number }> = [
        { key: "main:980", width: 980, height: 900, maxHero: 96 },
        { key: "main:700", width: 700, height: 900, maxHero: 96 },
        { key: "main:380", width: 380, height: 900 },
        { key: "sidebar:300", width: 300, height: 800, maxHero: 76 },
        { key: "sidebar:240", width: 240, height: 800, maxHero: 76 },
        { key: "sidebar:169", width: 169, height: 800 },
      ];
      for (const theme of ["dark", "light"] as const) {
        for (const item of cases) {
          const tag = `${theme}/${item.key}`;
          await cdp.evaluate(`window.__applyTheme(${JSON.stringify(theme)})`);
          await cdp.evaluate(`window.__mount(${JSON.stringify(item.key)}, ${item.width}, ${item.height})`);
          const probe = await cdp.evaluate<HeroProbe>(`(() => {
            ${RECT_FN}
            const root = document.querySelector('#host .moxu-view');
            const hero = root.querySelector('.moxu-write-hero');
            const meta = root.querySelector('.moxu-write-meta');
            const link = meta.querySelector('.moxu-link, button');
            const top = root.querySelector('.moxu-write-top');
            const actions = root.querySelector('.moxu-write-actions');
            const lr = rr(link), mr = rr(meta);
            const inter=(a,b)=>{const x1=Math.max(a.x,b.x),y1=Math.max(a.y,b.y),x2=Math.min(a.right,b.right),y2=Math.min(a.bottom,b.bottom);return {w:Math.max(0,+(x2-x1).toFixed(2)),h:Math.max(0,+(y2-y1).toFixed(2))};};
            const overlaps=[];
            for (const el of [top, ...top.querySelectorAll('button,select'), ...actions.querySelectorAll('button')]) {
              const r=rr(el); const o=inter(lr,r); if(o.w>0.01&&o.h>0.01) overlaps.push({with:(el.getAttribute('aria-label')||el.className||el.tagName)+'', ...o});
            }
            const hitAt=(x,y)=>{const e=document.elementFromPoint(x,y); return e ? (e===link||link.contains(e)?'link':(e.closest('.moxu-primary')?'action':e.closest('.moxu-chapter-select')?'select':e.tagName+'.'+(typeof e.className==='string'?e.className:''))) : 'NONE';};
            const cx=lr.x+lr.w/2;
            const select=top.querySelector('.moxu-chapter-select');
            const sr=rr(select);
            const action=actions.querySelector('button');
            const ar=rr(action);
            const st=getComputedStyle(link); const ms=getComputedStyle(meta);
            return {
              heroH:+hero.getBoundingClientRect().height.toFixed(2),
              meta:mr, link:lr, linkOverflow:st.overflow, linkTextOverflow:st.textOverflow, linkLineHeight:st.lineHeight,
              hitCenter:hitAt(cx, lr.y+lr.h/2), hitTopInside:hitAt(cx, lr.y+1), hitBottomInside:hitAt(cx, lr.bottom-1),
              selectHitBottom:hitAt(sr.x+sr.w/2, sr.bottom-1), actionHitTop:hitAt(ar.x+ar.w/2, ar.y+1),
              overlaps, metaClip:ms.overflowX+' '+ms.overflowY,
            };
          })()`);
          if (probe.link.w < 24 - 0.01 || probe.link.h < 24 - 0.01) problems.push(`${tag}: 链接盒 ${probe.link.w}×${probe.link.h} < 24×24`);
          if (probe.linkOverflow !== "hidden" || probe.linkTextOverflow !== "ellipsis") problems.push(`${tag}: 链接省略未生效 ${probe.linkOverflow}/${probe.linkTextOverflow}`);
          if (probe.overlaps.length) problems.push(`${tag}: 链接与相邻控件重叠 ${JSON.stringify(probe.overlaps)}`);
          if (probe.hitCenter !== "link") problems.push(`${tag}: 链接中心命中 ${probe.hitCenter}`);
          if (probe.hitTopInside !== "link" || probe.hitBottomInside !== "link") problems.push(`${tag}: 链接上下内沿命中 ${probe.hitTopInside}/${probe.hitBottomInside}`);
          if (probe.selectHitBottom !== "select") problems.push(`${tag}: 章节下拉底边命中 ${probe.selectHitBottom}`);
          if (probe.actionHitTop !== "action") problems.push(`${tag}: 主动作上沿命中 ${probe.actionHitTop}`);
          if (item.maxHero !== undefined && probe.heroH > item.maxHero + 0.5) problems.push(`${tag}: Hero 高 ${probe.heroH} > ${item.maxHero}`);
          if (probe.meta.h < 24 - 0.01) problems.push(`${tag}: meta 行高 ${probe.meta.h} < 24`);

          // 焦点环：强制 focus-visible 后检查链接四边不被祖先裁切。
          const { root } = await cdp.send<{ root: { nodeId: number } }>("DOM.getDocument");
          const { nodeId } = await cdp.send<{ nodeId: number }>("DOM.querySelector", { nodeId: root.nodeId, selector: "#host .moxu-write-meta .moxu-link" });
          if (nodeId) {
            await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["focus", "focus-visible"] });
          }
          const focus = await cdp.evaluate<{ outlineOffset: string; outlineWidth: string; clip: { clipped: boolean; by?: string; axis?: string; ring?: unknown; box?: unknown }; rootOverflow: number }>(`(() => {
            const root = document.querySelector('#host .moxu-view');
            const link = root.querySelector('.moxu-write-meta .moxu-link');
            const s = getComputedStyle(link);
            return { outlineOffset: s.outlineOffset, outlineWidth: s.outlineWidth, clip: window.__clipCheck(link), rootOverflow: root.scrollWidth - root.clientWidth };
          })()`);
          if (nodeId) await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
          if (focus.outlineWidth !== "2px" || focus.outlineOffset !== "1px") problems.push(`${tag}: 链接焦点环 ${focus.outlineWidth}/${focus.outlineOffset}`);
          if (focus.clip.clipped) problems.push(`${tag}: 链接焦点环被裁 ${JSON.stringify(focus.clip)}`);
          if (focus.rootOverflow > 1) problems.push(`${tag}: 根横向溢出 ${focus.rootOverflow}`);

          if (item.key.startsWith("sidebar:") && item.key !== "sidebar:169") {
            const linkSession = await cdp.evaluate<{ link: Rect; session: Rect; gap: number; sessionTextX: number }>(`(() => {
              ${RECT_FN}
              const root = document.querySelector('#host .moxu-view');
              const meta = root.querySelector('.moxu-write-meta');
              const link = meta.querySelector('.moxu-link');
              const session = meta.querySelector('.moxu-write-session');
              const textNode = [...session.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim()) || session.firstChild;
              const range = document.createRange(); range.selectNodeContents(session.querySelector('span') || session);
              const b = range.getBoundingClientRect();
              return { link: rr(link), session: rr(session), gap: +(rr(session).x - rr(link).right).toFixed(2), sessionTextX: +b.x.toFixed(2) };
            })()`);
            if (linkSession.gap < -0.01) problems.push(`${tag}: 链接与本次盒重叠 gap=${linkSession.gap}`);
            if (linkSession.sessionTextX < linkSession.link.right - 0.01) problems.push(`${tag}: 本次文字伸入链接盒 ${JSON.stringify(linkSession)}`);
          }
          if (process.env.V0503_DEBUG) console.log(tag, JSON.stringify(probe));
        }
      }
    } finally {
      cdp.close();
      await stopChrome(child);
    }
    expect(problems, problems.join("\n")).toEqual([]);
  }, 120000);
});

describe("v0.5.3 紧凑统计与链接边界（Chromium 真实布局）", () => {
  browserIt("DR-V0502-03/04/05/06：300 长数字完整、169/240 今日与链接可见、焦点环不裁切", async () => {
    const longProject: ProjectRecord = { ...PROJECT, dailyGoal: 1000, wordTarget: 2000000, deadline: undefined } as ProjectRecord;
    const longChapters = [
      chapter(1, { wordCount: 1499955, plannedWordCount: 800 }),
      chapter(2, { wordCount: 0 }),
      chapter(3, { wordCount: 0 }),
    ];
    const normalChapters = [chapter(1, { plannedWordCount: undefined, wordCount: 140 }), chapter(2), chapter(3)];
    const pages: Record<string, string> = {
      // 长数字：300 侧栏、380/700 主区
      "long-sidebar:300": viewHarness({ width: 300, sidebar: true, project: longProject, chapters: longChapters, todayWords: 40, sessionWords: 31 }).outerHTML,
      "long-main:380": viewHarness({ width: 380, project: longProject, chapters: longChapters, todayWords: 40, sessionWords: 31 }).outerHTML,
      "long-main:700": viewHarness({ width: 700, project: longProject, chapters: longChapters, todayWords: 40, sessionWords: 31 }).outerHTML,
      // 样例数字：169/240/380/700 主区与 169/240/300 侧栏
      "normal-main:169": viewHarness({ width: 169, chapters: normalChapters, todayWords: 0 }).outerHTML,
      "normal-main:240": viewHarness({ width: 240, chapters: normalChapters, todayWords: 0 }).outerHTML,
      "normal-main:380": viewHarness({ width: 380, chapters: normalChapters, todayWords: 0 }).outerHTML,
      "normal-main:700": viewHarness({ width: 700, chapters: normalChapters, todayWords: 0 }).outerHTML,
      "normal-sidebar:169": viewHarness({ width: 169, sidebar: true, chapters: normalChapters, todayWords: 0, sessionWords: 31 }).outerHTML,
      "normal-sidebar:240": viewHarness({ width: 240, sidebar: true, chapters: normalChapters, todayWords: 0, sessionWords: 31 }).outerHTML,
      "normal-sidebar:300": viewHarness({ width: 300, sidebar: true, chapters: normalChapters, todayWords: 0, sessionWords: 31 }).outerHTML,
      "wide-main:701": viewHarness({ width: 701, chapters: normalChapters, todayWords: 0 }).outerHTML,
      "wide-main:980": viewHarness({ width: 980, chapters: normalChapters, todayWords: 0 }).outerHTML,
    };
    const dir = join(tmpdir(), `moxu-v0503-compact-${process.pid}-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    const htmlFile = join(dir, "compact.html");
    writeFileSync(htmlFile, probeHtml({ pages }));
    const { child, cdp } = await launchChrome(htmlFile, 19442);
    const problems: string[] = [];
    try {
      const cases: Array<{ key: string; width: number; height: number; kind: "long" | "normal"; sidebar: boolean }> = [
        { key: "long-sidebar:300", width: 300, height: 800, kind: "long", sidebar: true },
        { key: "long-main:380", width: 380, height: 800, kind: "long", sidebar: false },
        { key: "long-main:700", width: 700, height: 800, kind: "long", sidebar: false },
        { key: "normal-main:169", width: 169, height: 800, kind: "normal", sidebar: false },
        { key: "normal-main:240", width: 240, height: 800, kind: "normal", sidebar: false },
        { key: "normal-main:380", width: 380, height: 800, kind: "normal", sidebar: false },
        { key: "normal-main:700", width: 700, height: 800, kind: "normal", sidebar: false },
        { key: "normal-sidebar:169", width: 169, height: 800, kind: "normal", sidebar: true },
        { key: "normal-sidebar:240", width: 240, height: 800, kind: "normal", sidebar: true },
        { key: "normal-sidebar:300", width: 300, height: 800, kind: "normal", sidebar: true },
      ];
      for (const theme of ["dark", "light"] as const) {
        for (const wide of ["wide-main:701", "wide-main:980"] as const) {
          await cdp.evaluate(`window.__applyTheme(${JSON.stringify(theme)})`);
          await cdp.evaluate(`window.__mount(${JSON.stringify(wide)}, ${wide.endsWith("701") ? 701 : 980}, 800)`);
          const result = await cdp.evaluate<{ headerH: number; compactDisplay: string; wideToday: number }>(`(() => {
            const root = document.querySelector('#host .moxu-view');
            const header = root.querySelector('.moxu-header');
            const compact = header.querySelector('.moxu-compact-stats');
            return { headerH: +header.getBoundingClientRect().height.toFixed(2), compactDisplay: getComputedStyle(compact).display, wideToday: (root.querySelector('.moxu-header-today')?.textContent || '').includes('今日') ? 1 : 0 };
          })()`);
          if (Math.abs(result.headerH - 44) > 0.5) problems.push(`${theme}/${wide}: 页头高 ${result.headerH} ≠ 44`);
          if (result.compactDisplay !== "none") problems.push(`${theme}/${wide}: 宽版紧凑统计未隐藏`);
          if (result.wideToday !== 1) problems.push(`${theme}/${wide}: 宽版今日缺失`);
        }
        for (const item of cases) {
          const tag = `${theme}/${item.key}`;
          await cdp.evaluate(`window.__applyTheme(${JSON.stringify(theme)})`);
          await cdp.evaluate(`window.__mount(${JSON.stringify(item.key)}, ${item.width}, ${item.height})`);
          const probe = await cdp.evaluate<CompactProbe>(`(() => {
            ${RECT_FN}
            const root = document.querySelector('#host .moxu-view');
            const header = root.querySelector('.moxu-header');
            const compact = header.querySelector('.moxu-compact-stats');
            const book = compact.querySelector('.moxu-compact-book');
            const val = book.querySelector('.moxu-stat-value');
            const bar = compact.querySelector('.moxu-compact-book-progress');
            const sep = compact.querySelector('.moxu-compact-sep');
            const today = compact.querySelector('.moxu-today-text');
            const cr = rr(compact), tr = rr(today);
            const display = (e) => e ? getComputedStyle(e).display : 'none';
            const barRect = bar && display(bar) !== 'none' ? rr(bar) : null;
            const sepRect = sep && display(sep) !== 'none' ? rr(sep) : null;
            const clippedRight = Math.max(
              barRect ? barRect.right - cr.right : 0,
              sepRect ? sepRect.right - cr.right : 0,
              tr.right - cr.right,
            );
            const meta = root.querySelector('.moxu-write-meta');
            const link = meta?.querySelector('.moxu-link');
            const session = meta?.querySelector('.moxu-write-session');
            const lr = rr(link), sr = rr(session);
            const inter=(a,b)=>{if(!a||!b) return null; const x1=Math.max(a.x,b.x),y1=Math.max(a.y,b.y),x2=Math.min(a.right,b.right),y2=Math.min(a.bottom,b.bottom); const w=+(x2-x1).toFixed(2), h=+(y2-y1).toFixed(2); return w>0.01&&h>0.01?{w,h}:null;};
            const hitAt=(x,y)=>{const e=document.elementFromPoint(x,y); if(!e) return 'NONE'; if(link&&(e===link||link.contains(e))) return 'link'; if(session&&(e===session||session.contains(e))) return 'session'; return e.tagName;};
            const ts = getComputedStyle(today);
            const ls = link ? getComputedStyle(link) : null;
            let sessionTextX = null;
            if (session) {
              const span = session.querySelector('span') || session;
              const range = document.createRange(); range.selectNodeContents(span);
              const b = range.getBoundingClientRect();
              if (b.width > 0) sessionTextX = +b.x.toFixed(2);
            }
            const headerText = header.innerText.replace(/\\s+/g, ' ').trim();
            const visibleTodayCount = (headerText.match(/今日/g) || []).length;
            return {
              headerH:+header.getBoundingClientRect().height.toFixed(2), compact:cr, compactScroll:[compact.scrollWidth,compact.clientWidth],
              book:rr(book), value:{...rr(val), scrollW:val.scrollWidth, clientW:val.clientWidth, text:val.textContent.trim()},
              bar:barRect, sep:sepRect,
              today:{...tr, scrollW:today.scrollWidth, clientW:today.clientWidth, display:ts.display, textOverflow:ts.textOverflow},
              clippedRight:+Math.max(0,clippedRight).toFixed(2), rootOverflow:root.scrollWidth-root.clientWidth,
              ringOffset:ts.outlineOffset, ringWidth:ts.outlineWidth, ringClip:{clipped:false}, todayText:today.textContent.trim(), bookText:book.innerText.replace(/\\s+/g,' ').trim(),
              visibleTodayCount,
              linkRect:lr, sessionRect:sr, linkSessionOverlap:inter(lr,sr),
              linkHitRight: lr ? hitAt(lr.right-2, lr.y+lr.h/2) : '',
              sessionHit: sr ? hitAt(sr.x+Math.min(12,sr.w/2), sr.y+sr.h/2) : '',
              linkStyles: link && ls ? { overflow: ls.overflow, textOverflow: ls.textOverflow, textAlign: ls.textAlign, scrollW: link.scrollWidth, clientW: link.clientWidth } : null,
              sessionTextX,
            };
          })()`);

          if (probe.rootOverflow > 1) problems.push(`${tag}: 根横向溢出 ${probe.rootOverflow}`);
          if (probe.compactScroll[0] > probe.compactScroll[1] + 1) problems.push(`${tag}: compact 横向溢出 ${probe.compactScroll}`);
          if (probe.today.w <= 0 || probe.today.h <= 0 || probe.today.display === "none") problems.push(`${tag}: 今日不可见 ${JSON.stringify(probe.today)}`);
          if (probe.today.clientW / Math.max(1, probe.today.scrollW) <= 0.5) problems.push(`${tag}: 今日可见比例过低 ${probe.today.clientW}/${probe.today.scrollW}`);
          if (probe.clippedRight > 0.5) problems.push(`${tag}: 紧凑行内容右裁 ${probe.clippedRight}px`);
          if (probe.visibleTodayCount !== 1) problems.push(`${tag}: 页头可见今日 ${probe.visibleTodayCount} 处 ≠ 1`);

          if (item.kind === "long") {
            if (!probe.bookText.includes("1,499,955 / 2,000,000 字")) problems.push(`${tag}: 全书关键计数缺失 ${probe.bookText}`);
            if (probe.todayText !== "今日 40/1000") problems.push(`${tag}: 今日文案缺失 ${probe.todayText}`);
            if (probe.value.scrollW > probe.value.clientW + 1) problems.push(`${tag}: 全书数值截断 ${probe.value.scrollW}/${probe.value.clientW}`);
            if (probe.today.scrollW > probe.today.clientW + 1) problems.push(`${tag}: 今日截断 ${probe.today.scrollW}/${probe.today.clientW}`);
            if (item.sidebar) {
              // 300 侧栏长数字重排为两行（全书一行、今日一行），今日完整可见
              if (probe.today.y <= probe.book.y + 0.5) problems.push(`${tag}: 今日未换行到独立行 y=${probe.today.y}/${probe.book.y}`);
              if (probe.headerH < 56) problems.push(`${tag}: 侧栏页头高度异常 ${probe.headerH}`);
            } else {
              if (Math.abs(probe.headerH - 56) > 0.5) problems.push(`${tag}: 主区页头高 ${probe.headerH} ≠ 56`);
            }
          }

          if (item.kind === "normal" && !item.sidebar) {
            if (Math.abs(probe.headerH - 56) > 0.5) problems.push(`${tag}: 主区页头高 ${probe.headerH} ≠ 56`);
          }

          if (item.key === "normal-main:380" || item.key === "normal-main:700") {
            if (!probe.bar || Math.abs(probe.bar.w - 48) > 0.5 || Math.abs(probe.bar.h - 3) > 0.5) problems.push(`${tag}: 全书进度条异常 ${JSON.stringify(probe.bar)}`);
            if (!probe.sep) problems.push(`${tag}: 分隔符缺失`);
            if (probe.today.scrollW > probe.today.clientW + 1) problems.push(`${tag}: 今日截断 ${probe.today.scrollW}/${probe.today.clientW}`);
          }

          if (item.sidebar && item.key !== "long-sidebar:300") {
            if (probe.linkSessionOverlap) problems.push(`${tag}: 链接与本次重叠 ${JSON.stringify(probe.linkSessionOverlap)}`);
            if (probe.linkRect && probe.sessionRect && probe.linkHitRight !== "link") problems.push(`${tag}: 链接右缘命中 ${probe.linkHitRight}`);
            if (probe.sessionRect && probe.sessionHit !== "session") problems.push(`${tag}: 本次文字命中 ${probe.sessionHit}`);
            if (probe.linkRect && (probe.linkRect.w < 24 || probe.linkRect.h < 24)) problems.push(`${tag}: 链接盒 ${probe.linkRect.w}×${probe.linkRect.h} < 24`);
            if (!probe.linkStyles || probe.linkStyles.overflow !== "hidden" || probe.linkStyles.textOverflow !== "ellipsis" || probe.linkStyles.textAlign !== "left") {
              problems.push(`${tag}: 链接省略样式异常 ${JSON.stringify(probe.linkStyles)}`);
            }
            if ((item.key === "normal-sidebar:169" || item.key === "normal-sidebar:240")) {
              if (probe.linkStyles && probe.linkStyles.scrollW <= probe.linkStyles.clientW) problems.push(`${tag}: 链接未发生盒内省略 ${JSON.stringify(probe.linkStyles)}`);
            } else if (probe.linkStyles && probe.linkStyles.scrollW > probe.linkStyles.clientW + 1) {
              problems.push(`${tag}: 300 侧栏链接不应省略 ${JSON.stringify(probe.linkStyles)}`);
            }
            if (probe.linkRect && probe.sessionTextX !== null && probe.sessionTextX < probe.linkRect.right - 0.01) {
              problems.push(`${tag}: 本次文本伸入链接盒 ${probe.sessionTextX} < ${probe.linkRect.right}`);
            }
          }

          // 紧凑今日焦点环：强制 focus-visible，检查 offset 与裁切。
          const { root } = await cdp.send<{ root: { nodeId: number } }>("DOM.getDocument");
          const { nodeId } = await cdp.send<{ nodeId: number }>("DOM.querySelector", { nodeId: root.nodeId, selector: "#host .moxu-compact-stats .moxu-today-text" });
          if (nodeId) await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["focus", "focus-visible"] });
          const ring = await cdp.evaluate<{ outlineOffset: string; outlineWidth: string; clipped: { clipped: boolean; by?: string; axis?: string }; todayVisible: boolean }>(`(() => {
            const root = document.querySelector('#host .moxu-view');
            const today = root.querySelector('.moxu-compact-stats .moxu-today-text');
            const s = getComputedStyle(today);
            const r = today.getBoundingClientRect();
            return { outlineOffset: s.outlineOffset, outlineWidth: s.outlineWidth, clipped: window.__clipCheck(today), todayVisible: r.width > 0 };
          })()`);
          if (nodeId) await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
          if (ring.outlineWidth !== "2px") problems.push(`${tag}: 今日焦点环宽 ${ring.outlineWidth}`);
          const offsetPx = parseFloat(ring.outlineOffset);
          if (!(offsetPx >= 0 && offsetPx <= 2)) problems.push(`${tag}: 今日焦点环 offset=${ring.outlineOffset} 超出 0–2px`);
          if (ring.clipped.clipped) problems.push(`${tag}: 今日焦点环被裁 ${JSON.stringify(ring.clipped)}`);
          if (!ring.todayVisible) problems.push(`${tag}: 今日盒不可见`);

          // 记录几何摘要便于定位（失败时输出）。
          if (process.env.V0503_DEBUG) {
            console.log(tag, JSON.stringify(probe));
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
