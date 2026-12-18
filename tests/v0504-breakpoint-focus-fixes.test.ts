// @vitest-environment happy-dom
/**
 * v0.5.4 收口修复（DR-V0503-01~04）：
 * - 断点统一到 ≤360：宽字夹具下侧栏 321–360 与主区 321–360 长数字无横向溢出、今日不硬裁；
 * - 侧栏换行布局隐藏分隔符，第二行以“今日”起头；
 * - 侧栏 ≤360 固定两行几何（页头 74px），hydrating 与 ready 同高同 mainTop；
 * - 侧栏 Hero 链接焦点环四边可见（像素抽样）且不被动作行主按钮遮挡，命中区保持 24px。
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
const LONG_PROJECT: ProjectRecord = { ...PROJECT, dailyGoal: 1000, wordTarget: 2000000, deadline: undefined };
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
  hydrating?: boolean;
}) {
  const sidebar = !!options.sidebar;
  const hydrating = !!options.hydrating;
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
    app,
    snapshot: hydrating ? undefined : snapshot,
    currentProject: hydrating ? undefined : project,
    projects: hydrating ? [] : [project],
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
    getHydrationStatus: () => (hydrating ? "hydrating" : "ready"),
    isHydrating: () => hydrating,
    getHydrationError: () => undefined,
    hydrationProjectHint: () => ({ path: "书/书.md", title: "雾港" }),
    waitForHydration: () => Promise.resolve(),
    initializeProjects: vi.fn(async () => undefined),
  } as unknown as MoxuPlugin;
  const view = new MoxuView(leaf as never, plugin);
  const content = document.createElement("main");
  content.className = sidebar ? "moxu-view moxu-view-sidebar" : "moxu-view";
  document.body.append(content);
  Object.defineProperty(content, "clientWidth", { configurable: true, get: () => options.width });
  Object.assign(view, {
    contentEl: content, app, leaf, tab: "write", tabTouched: true, closed: false,
    companionTab: "write", confirmedChapterPath: hydrating ? undefined : chapters[0].path,
    bibleKind: "", bibleSubview: "cards", threadSubview: "foreshadow", threadView: "list",
  });
  (view as unknown as { isSidebarView: () => boolean }).isSidebarView = () => sidebar;
  (view as unknown as { contentWidth: () => number }).contentWidth = () => options.width;
  view.render();
  return content;
}

function probeHtml(payload: unknown): string {
  return `<!doctype html><html><head><style id="theme-vars"></style><style id="wide-font"></style><style>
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
    // 宽字夹具：按 v0.5.2/v0.5.3 实机字宽标定（长全书值 164.05px、今日 77.67px、标签 24.02px），
    // 用字距补足默认 sans-serif 与实机中文字体的宽度差（实测长全书值≈164px、今日≈78px）。
    window.__applyFont = (wide) => {
      document.getElementById('wide-font').textContent = wide
        ? '#host .moxu-view .moxu-compact-stats .moxu-stat-value{letter-spacing:1.39px}'
          + '#host .moxu-view .moxu-compact-stats .moxu-today-text{letter-spacing:0.70px}'
        : '';
    };
    window.__mount = (key, width, height) => {
      const host = document.getElementById('host');
      host.style.width = width + 'px';
      host.style.height = height + 'px';
      host.innerHTML = window.__payload.pages[key];
      return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    };
    window.__ringPixels = (data, clip, scale, rect, ref) => {
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.src = 'data:image/png;base64,' + data;
        img.decode().then(() => {
          const canvas = document.createElement('canvas');
          canvas.width = img.width; canvas.height = img.height;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(img, 0, 0);
          const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          const close = (x, y) => {
            const cx = Math.round((x - clip.x) * scale), cy = Math.round((y - clip.y) * scale);
            if (cx < 0 || cy < 0 || cx >= canvas.width || cy >= canvas.height) return false;
            const i = (cy * canvas.width + cx) * 4;
            return Math.abs(px[i] - ref[0]) + Math.abs(px[i + 1] - ref[1]) + Math.abs(px[i + 2] - ref[2]) <= 60;
          };
          const count = (x0, x1, y0, y1) => {
            let hits = 0;
            for (let x = x0; x <= x1; x += 0.5) {
              for (let y = y0; y <= y1; y += 0.5) {
                if (close(x, y)) hits += 1;
              }
            }
            return hits;
          };
          const L = rect.x, T = rect.y, R = rect.right, B = rect.bottom;
          const cy = (T + B) / 2, cx = (L + R) / 2;
          const result = {
            left: count(L - 3, L - 0.5, T + 4, B - 4),
            right: count(R + 0.5, R + 3, T + 4, B - 4),
            top: count(L + 4, R - 4, T - 3, T - 0.5),
            bottom: count(L + 4, R - 4, B + 0.5, B + 3),
            centerLeft: close(L - 1.5, cy),
            centerRight: close(R + 1.5, cy),
            centerTop: close(cx, T - 1.5),
            centerBottom: close(cx, B + 1.5),
          };
          resolve(result);
        }).catch(reject);
      });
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
  const profile = join(tmpdir(), `moxu-v0504-profile-${process.pid}-${Date.now()}`);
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
    throw new Error("v0504 测试页未就绪");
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
const RECT_FN = `const rr=(e)=>{if(!e) return null; const r=e.getBoundingClientRect(); return {x:+r.x.toFixed(2),y:+r.y.toFixed(2),w:+r.width.toFixed(2),h:+r.height.toFixed(2),right:+r.right.toFixed(2),bottom:+r.bottom.toFixed(2)};};`;

describe("v0.5.4 样式合同", () => {
  it("DR-V0503-01/03/04：断点统一 ≤360、today-group 可收缩、侧栏两行固定几何且隐藏分隔符", () => {
    const v0504 = CSS.slice(CSS.indexOf("v0.5.3 边界修复"));
    expect(v0504).toContain("@container moxu (max-width: 360px)");
    expect(v0504).not.toContain("@container moxu (max-width: 320px)");
    expect(v0504).not.toContain("@container moxu (max-width: 340px)");
    const todayGroup = /\.moxu-view \.moxu-compact-stats \.moxu-compact-today-group\s*\{([^}]*)\}/.exec(CSS)?.[1] ?? "";
    expect(todayGroup).toContain("flex: 0 1 auto");
    expect(todayGroup).toContain("min-width: 0");
    const todayText = /\.moxu-view \.moxu-compact-stats \.moxu-today-text\s*\{([^}]*)\}/.exec(CSS)?.[1] ?? "";
    expect(todayText).toContain("min-width: 0");
    expect(todayText).toContain("text-overflow: ellipsis");
    // 侧栏 ≤360 固定两行几何：页头 74px，紧凑行 38px。
    expect(v0504).toMatch(/\.moxu-view\.moxu-view-sidebar \.moxu-header\s*\{[^}]*height:\s*74px;[^}]*min-height:\s*74px;[^}]*max-height:\s*74px;/);
    expect(v0504).toMatch(/\.moxu-view\.moxu-view-sidebar \.moxu-compact-stats\s*\{[^}]*flex:\s*0 0 38px;[^}]*height:\s*38px;/);
    expect(v0504).toMatch(/\.moxu-view\.moxu-view-sidebar \.moxu-compact-stats \.moxu-compact-sep\s*\{\s*display:\s*none;/);
  });

  it("DR-V0503-02：侧栏 meta 下内边距容纳焦点环，动作按钮保持 24px 命中区", () => {
    const sidebarMeta = /\.moxu-view\.moxu-view-sidebar \.moxu-write-hero \.moxu-write-meta\s*\{([^}]*)\}/.exec(CSS)?.[1] ?? "";
    expect(sidebarMeta).toContain("padding: 0 4px 3px");
    expect(sidebarMeta).toMatch(/overflow-x:\s*clip/);
    expect(sidebarMeta).toMatch(/overflow-y:\s*visible/);
    const sidebarActions = /\.moxu-view\.moxu-view-sidebar \.moxu-write-hero \.moxu-write-actions \.moxu-primary,\s*\.moxu-view\.moxu-view-sidebar \.moxu-write-hero \.moxu-write-actions \.moxu-button,\s*\.moxu-view\.moxu-view-sidebar \.moxu-write-hero \.moxu-write-actions \.moxu-icon-button\s*\{([^}]*)\}/.exec(CSS)?.[1] ?? "";
    expect(sidebarActions).toContain("height: 24px");
    expect(sidebarActions).toContain("min-height: 24px");
  });
});

const LONG_CHAPTERS = [
  chapter(1, { wordCount: 1499955, plannedWordCount: 800 }),
  chapter(2, { wordCount: 0 }),
  chapter(3, { wordCount: 0 }),
];
const NORMAL_CHAPTERS = [chapter(1, { plannedWordCount: undefined, wordCount: 140 }), chapter(2), chapter(3)];

describe("v0.5.4 宽字断点带（Chromium 真实布局）", () => {
  browserIt("DR-V0503-01/03：宽字长数字在侧栏/主区 321–360 无溢出、今日完整，分隔符隐藏", async () => {
    const widths = [321, 330, 341, 351, 360];
    const pages: Record<string, string> = {};
    for (const width of widths) {
      pages[`long-sidebar:${width}`] = viewHarness({ width, sidebar: true, project: LONG_PROJECT, chapters: LONG_CHAPTERS, todayWords: 40, sessionWords: 31 }).outerHTML;
      pages[`long-main:${width}`] = viewHarness({ width, project: LONG_PROJECT, chapters: LONG_CHAPTERS, todayWords: 40, sessionWords: 31 }).outerHTML;
    }
    pages["long-sidebar:361"] = viewHarness({ width: 361, sidebar: true, project: LONG_PROJECT, chapters: LONG_CHAPTERS, todayWords: 40, sessionWords: 31 }).outerHTML;
    pages["long-main:361"] = viewHarness({ width: 361, project: LONG_PROJECT, chapters: LONG_CHAPTERS, todayWords: 40, sessionWords: 31 }).outerHTML;
    pages["long-main:380"] = viewHarness({ width: 380, project: LONG_PROJECT, chapters: LONG_CHAPTERS, todayWords: 40, sessionWords: 31 }).outerHTML;
    pages["normal-sidebar:300"] = viewHarness({ width: 300, sidebar: true, chapters: NORMAL_CHAPTERS, todayWords: 0, sessionWords: 31 }).outerHTML;
    pages["normal-main:169"] = viewHarness({ width: 169, chapters: NORMAL_CHAPTERS, todayWords: 0 }).outerHTML;
    pages["normal-main:240"] = viewHarness({ width: 240, chapters: NORMAL_CHAPTERS, todayWords: 0 }).outerHTML;

    const dir = join(tmpdir(), `moxu-v0504-wide-${process.pid}-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    const htmlFile = join(dir, "wide.html");
    writeFileSync(htmlFile, probeHtml({ pages }));
    const { child, cdp } = await launchChrome(htmlFile, 19461);
    const problems: string[] = [];
    try {
      for (const theme of ["dark", "light"] as const) {
        await cdp.evaluate(`window.__applyTheme(${JSON.stringify(theme)})`);
        await cdp.evaluate("window.__applyFont(true)");
        for (const width of widths) {
          for (const sidebar of [true, false]) {
            const key = `long-${sidebar ? "sidebar" : "main"}:${width}`;
            const tag = `${theme}/${key}`;
            await cdp.evaluate(`window.__mount(${JSON.stringify(key)}, ${width}, 800)`);
            const probe = await cdp.evaluate<{
              headerH: number; compactScroll: [number, number]; compactH: number;
              book: Rect; value: Rect & { scrollW: number; clientW: number };
              bar: { display: string } | null; sep: { display: string } | null;
              today: Rect & { scrollW: number; clientW: number };
              clippedRight: number; rootOverflow: number; visibleTodayCount: number; todayText: string;
            }>(`(() => {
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
              const disp = (e) => e ? getComputedStyle(e).display : 'none';
              const clippedRight = Math.max(tr.right - cr.right, 0);
              const headerText = header.innerText.replace(/\\s+/g, ' ').trim();
              return {
                headerH:+header.getBoundingClientRect().height.toFixed(2), compactH:cr.h,
                compactScroll:[compact.scrollWidth,compact.clientWidth],
                book:rr(book), value:{...rr(val), scrollW:val.scrollWidth, clientW:val.clientWidth},
                bar: bar ? { display: disp(bar) } : null, sep: sep ? { display: disp(sep) } : null,
                today:{...tr, scrollW:today.scrollWidth, clientW:today.clientWidth},
                clippedRight:+clippedRight.toFixed(2), rootOverflow:root.scrollWidth-root.clientWidth,
                visibleTodayCount:(headerText.match(/今日/g)||[]).length,
                todayText:today.textContent.trim(),
              };
            })()`);
            if (probe.value.scrollW < 160) problems.push(`${tag}: 宽字夹具未生效 value.scrollW=${probe.value.scrollW}`);
            if (probe.today.scrollW < 77) problems.push(`${tag}: 宽字夹具今日未生效 today.scrollW=${probe.today.scrollW}`);
            if (probe.rootOverflow > 1) problems.push(`${tag}: 根横向溢出 ${probe.rootOverflow}`);
            if (probe.compactScroll[0] > probe.compactScroll[1] + 1) problems.push(`${tag}: compact 横向溢出 ${probe.compactScroll}`);
            if (probe.clippedRight > 0.5) problems.push(`${tag}: 今日右裁 ${probe.clippedRight}px`);
            if (probe.value.scrollW > probe.value.clientW + 1) problems.push(`${tag}: 全书数值截断 ${probe.value.scrollW}/${probe.value.clientW}`);
            if (probe.today.scrollW > probe.today.clientW + 1) problems.push(`${tag}: 今日截断 ${probe.today.scrollW}/${probe.today.clientW}`);
            if (probe.today.w <= 0 || probe.today.h <= 0) problems.push(`${tag}: 今日盒不可见`);
            if (probe.visibleTodayCount !== 1) problems.push(`${tag}: 页头今日 ${probe.visibleTodayCount} 处`);
            const sepHidden = !probe.sep || probe.sep.display === "none";
            const barHidden = !probe.bar || probe.bar.display === "none";
            if (!sepHidden) problems.push(`${tag}: 分隔符未隐藏`);
            if (sidebar) {
              if (Math.abs(probe.headerH - 74) > 0.5) problems.push(`${tag}: 侧栏页头 ${probe.headerH} ≠ 74`);
              if (Math.abs(probe.compactH - 38) > 0.5) problems.push(`${tag}: 侧栏紧凑行 ${probe.compactH} ≠ 38`);
              if (probe.todayText !== "今日 40/1000") problems.push(`${tag}: 今日文案 ${probe.todayText}`);
            } else {
              if (Math.abs(probe.headerH - 56) > 0.5) problems.push(`${tag}: 主区页头 ${probe.headerH} ≠ 56`);
              if (!barHidden) problems.push(`${tag}: 主区 ≤360 进度条未隐藏`);
              if (probe.todayText !== "今日 40/1000") problems.push(`${tag}: 今日文案 ${probe.todayText}`);
            }
            if (process.env.V0504_DEBUG) {
              console.log(tag, JSON.stringify({
                headerH: probe.headerH, compactH: probe.compactH, compactScroll: probe.compactScroll,
                value: `${probe.value.scrollW}/${probe.value.clientW}`, today: `${probe.today.scrollW}/${probe.today.clientW}`,
                clippedRight: probe.clippedRight, rootOverflow: probe.rootOverflow,
                sep: probe.sep?.display ?? "none", bar: probe.bar?.display ?? "none", todayText: probe.todayText,
              }));
            }
          }
        }
        // 361 边界：阈值外恢复单行/进度条与分隔符，长数字仍完整。
        for (const sidebar of [true, false]) {
          const key = `long-${sidebar ? "sidebar" : "main"}:361`;
          const tag = `${theme}/${key}`;
          await cdp.evaluate(`window.__mount(${JSON.stringify(key)}, 361, 800)`);
          const probe = await cdp.evaluate<{
            headerH: number; compactScroll: [number, number]; sep: { display: string } | null;
            bar: { display: string } | null; value: { scrollW: number; clientW: number };
            today: Rect & { scrollW: number; clientW: number }; clippedRight: number; rootOverflow: number;
          }>(`(() => {
            ${RECT_FN}
            const root = document.querySelector('#host .moxu-view');
            const header = root.querySelector('.moxu-header');
            const compact = header.querySelector('.moxu-compact-stats');
            const val = compact.querySelector('.moxu-stat-value');
            const bar = compact.querySelector('.moxu-compact-book-progress');
            const sep = compact.querySelector('.moxu-compact-sep');
            const today = compact.querySelector('.moxu-today-text');
            const cr = rr(compact), tr = rr(today);
            const disp = (e) => e ? getComputedStyle(e).display : 'none';
            return {
              headerH:+header.getBoundingClientRect().height.toFixed(2),
              compactScroll:[compact.scrollWidth,compact.clientWidth],
              sep: sep ? { display: disp(sep) } : null, bar: bar ? { display: disp(bar) } : null,
              value:{ scrollW:val.scrollWidth, clientW:val.clientWidth },
              today:{...tr, scrollW:today.scrollWidth, clientW:today.clientWidth},
              clippedRight:+Math.max(tr.right-cr.right,0).toFixed(2),
              rootOverflow:root.scrollWidth-root.clientWidth,
            };
          })()`);
          const expectHeader = sidebar ? 56 : 56;
          if (Math.abs(probe.headerH - expectHeader) > 0.5) problems.push(`${tag}: 页头 ${probe.headerH} ≠ 56`);
          if (probe.compactScroll[0] > probe.compactScroll[1] + 1) problems.push(`${tag}: compact 横向溢出 ${probe.compactScroll}`);
          if (probe.clippedRight > 0.5) problems.push(`${tag}: 今日右裁 ${probe.clippedRight}px`);
          if (probe.rootOverflow > 1) problems.push(`${tag}: 根横向溢出 ${probe.rootOverflow}`);
          if (probe.value.scrollW > probe.value.clientW + 1) problems.push(`${tag}: 全书数值截断`);
          if (probe.today.scrollW > probe.today.clientW + 1) problems.push(`${tag}: 今日截断`);
          if (!probe.bar || probe.bar.display === "none") problems.push(`${tag}: 361 进度条缺失`);
          if (!probe.sep || probe.sep.display === "none") problems.push(`${tag}: 361 分隔符缺失`);
        }
        // 380 主区保持进度条与分隔符；169/240 既有降级不回退。
        await cdp.evaluate("window.__applyFont(false)");
        await cdp.evaluate('window.__mount("long-main:380", 380, 800)');
        const wide = await cdp.evaluate<{ headerH: number; bar: { display: string } | null; sep: { display: string } | null; today: Rect & { scrollW: number; clientW: number } }>(`(() => {
          ${RECT_FN}
          const root = document.querySelector('#host .moxu-view');
          const header = root.querySelector('.moxu-header');
          const compact = header.querySelector('.moxu-compact-stats');
          const bar = compact.querySelector('.moxu-compact-book-progress');
          const sep = compact.querySelector('.moxu-compact-sep');
          const today = compact.querySelector('.moxu-today-text');
          const disp = (e) => e ? getComputedStyle(e).display : 'none';
          return { headerH:+header.getBoundingClientRect().height.toFixed(2), bar: bar ? { display: disp(bar) } : null, sep: sep ? { display: disp(sep) } : null, today:{...rr(today), scrollW:today.scrollWidth, clientW:today.clientWidth} };
        })()`);
        if (Math.abs(wide.headerH - 56) > 0.5) problems.push(`${theme}/long-main:380: 页头 ${wide.headerH} ≠ 56`);
        if (!wide.bar || wide.bar.display === "none") problems.push(`${theme}/long-main:380: 进度条缺失`);
        if (!wide.sep || wide.sep.display === "none") problems.push(`${theme}/long-main:380: 分隔符缺失`);
        if (wide.today.scrollW > wide.today.clientW + 1) problems.push(`${theme}/long-main:380: 今日截断`);

        for (const key of ["normal-sidebar:300", "normal-main:169", "normal-main:240"] as const) {
          const width = key.endsWith("300") ? 300 : key.endsWith("169") ? 169 : 240;
          await cdp.evaluate(`window.__mount(${JSON.stringify(key)}, ${width}, 800)`);
          const reg = await cdp.evaluate<{
            headerH: number; today: Rect & { scrollW: number; clientW: number };
            compactScroll: [number, number]; clippedRight: number; rootOverflow: number;
            link: Rect | null; linkStyles: { overflow: string; textOverflow: string } | null;
          }>(`(() => {
            ${RECT_FN}
            const root = document.querySelector('#host .moxu-view');
            const header = root.querySelector('.moxu-header');
            const compact = header.querySelector('.moxu-compact-stats');
            const today = compact.querySelector('.moxu-today-text');
            const link = root.querySelector('.moxu-write-meta .moxu-link');
            const cr = rr(compact), tr = rr(today);
            const ls = link ? getComputedStyle(link) : null;
            return {
              headerH:+header.getBoundingClientRect().height.toFixed(2),
              today:{...tr, scrollW:today.scrollWidth, clientW:today.clientWidth},
              compactScroll:[compact.scrollWidth,compact.clientWidth],
              clippedRight:+Math.max(tr.right-cr.right,0).toFixed(2), rootOverflow:root.scrollWidth-root.clientWidth,
              link:rr(link), linkStyles: ls ? { overflow: ls.overflow, textOverflow: ls.textOverflow } : null,
            };
          })()`);
          if (key === "normal-sidebar:300") {
            if (Math.abs(reg.headerH - 74) > 0.5) problems.push(`${theme}/${key}: 300 短数字最终口径应为 74px 页面高（当前 ${reg.headerH}）`);
          } else if (Math.abs(reg.headerH - 56) > 0.5) {
            problems.push(`${theme}/${key}: 主区页头 ${reg.headerH} ≠ 56`);
          }
          if (reg.today.w <= 0 || reg.today.clientW <= 0) problems.push(`${theme}/${key}: 今日不可见`);
          if (reg.clippedRight > 0.5) problems.push(`${theme}/${key}: 今日右裁 ${reg.clippedRight}`);
          if (reg.compactScroll[0] > reg.compactScroll[1] + 1) problems.push(`${theme}/${key}: compact 溢出 ${reg.compactScroll}`);
          if (reg.rootOverflow > 1) problems.push(`${theme}/${key}: 根横向溢出 ${reg.rootOverflow}`);
          if (key === "normal-sidebar:300") {
            if (!reg.link || reg.link.w < 24 || reg.link.h < 24) problems.push(`${theme}/${key}: 链接命中盒 <24×24`);
            if (!reg.linkStyles || reg.linkStyles.overflow !== "hidden" || reg.linkStyles.textOverflow !== "ellipsis") problems.push(`${theme}/${key}: 链接省略失效`);
          }
          if (process.env.V0504_DEBUG) console.log(`${theme}/${key}`, JSON.stringify(reg));
        }
      }
    } finally {
      cdp.close();
      await stopChrome(child);
    }
    expect(problems, problems.join("\n")).toEqual([]);
  }, 180000);
});

describe("v0.5.4 侧栏焦点环四边与遮挡（Chromium 真实布局）", () => {
  browserIt("DR-V0503-02：300/240/169 侧栏链接焦点环四边像素可见、不与动作行重叠、命中区 24px", async () => {
    const unsetChapters = [chapter(1, { plannedWordCount: undefined, wordCount: 109 }), chapter(2), chapter(3)];
    const pages: Record<string, string> = {
      "sidebar:300": viewHarness({ width: 300, sidebar: true, chapters: unsetChapters, sessionWords: 31 }).outerHTML,
      "sidebar:240": viewHarness({ width: 240, sidebar: true, chapters: unsetChapters, sessionWords: 31 }).outerHTML,
      "sidebar:169": viewHarness({ width: 169, sidebar: true, chapters: unsetChapters, sessionWords: 31 }).outerHTML,
    };
    const dir = join(tmpdir(), `moxu-v0504-ring-${process.pid}-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    const htmlFile = join(dir, "ring.html");
    writeFileSync(htmlFile, probeHtml({ pages }));
    const { child, cdp } = await launchChrome(htmlFile, 19462);
    const problems: string[] = [];
    try {
      for (const theme of ["dark", "light"] as const) {
        await cdp.evaluate(`window.__applyTheme(${JSON.stringify(theme)})`);
        await cdp.evaluate("window.__applyFont(false)");
        for (const width of [300, 240, 169] as const) {
          const key = `sidebar:${width}`;
          const tag = `${theme}/${key}`;
          await cdp.evaluate(`window.__mount(${JSON.stringify(key)}, ${width}, 800)`);
          const geo = await cdp.evaluate<{
            heroH: number; meta: Rect; link: Rect; actions: Rect;
            primary: Rect & { height: number }; outlineOffset: string; outlineWidth: string;
            outlineColor: string; clip: { clipped: boolean; by?: string };
          }>(`(() => {
            ${RECT_FN}
            const root = document.querySelector('#host .moxu-view');
            const hero = root.querySelector('.moxu-write-hero');
            const meta = root.querySelector('.moxu-write-meta');
            const link = meta.querySelector('.moxu-link');
            const actions = root.querySelector('.moxu-write-actions');
            const primary = actions.querySelector('.moxu-primary');
            const s = getComputedStyle(link);
            return {
              heroH:+hero.getBoundingClientRect().height.toFixed(2), meta:rr(meta), link:rr(link), actions:rr(actions),
              primary:{...rr(primary), height:+primary.getBoundingClientRect().height.toFixed(2)},
              outlineOffset:s.outlineOffset, outlineWidth:s.outlineWidth, outlineColor:s.outlineColor,
              clip:window.__clipCheck(link),
            };
          })()`);
          if (geo.link.w < 24 - 0.01 || geo.link.h < 24 - 0.01) problems.push(`${tag}: 链接盒 ${geo.link.w}×${geo.link.h} < 24×24`);
          if (geo.primary.height < 24 - 0.01) problems.push(`${tag}: 主按钮高度 ${geo.primary.height} < 24`);
          if (width >= 240 && geo.heroH > 76 + 0.5) problems.push(`${tag}: Hero 高 ${geo.heroH} > 76`);

          // 强制 focus-visible 后检查焦点环样式、遮挡几何并按像素抽样四边环色。
          const { root } = await cdp.send<{ root: { nodeId: number } }>("DOM.getDocument");
          const { nodeId } = await cdp.send<{ nodeId: number }>("DOM.querySelector", { nodeId: root.nodeId, selector: "#host .moxu-write-meta .moxu-link" });
          if (nodeId) await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["focus", "focus-visible"] });
          await cdp.evaluate("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
          const focused = await cdp.evaluate<{
            link: Rect; meta: Rect; actions: Rect; primary: Rect;
            outlineColor: string; outlineOffset: string; outlineWidth: string;
            clip: { clipped: boolean };
          }>(`(() => {
            ${RECT_FN}
            const root = document.querySelector('#host .moxu-view');
            const meta = root.querySelector('.moxu-write-meta');
            const link = meta.querySelector('.moxu-link');
            const actions = root.querySelector('.moxu-write-actions');
            const primary = actions.querySelector('.moxu-primary');
            const s = getComputedStyle(link);
            return {
              link:rr(link), meta:rr(meta), actions:rr(actions), primary:rr(primary),
              outlineColor:s.outlineColor, outlineOffset:s.outlineOffset, outlineWidth:s.outlineWidth,
              clip:window.__clipCheck(link),
            };
          })()`);
          if (focused.outlineWidth !== "2px" || focused.outlineOffset !== "1px") problems.push(`${tag}: 焦点环样式 ${focused.outlineWidth}/${focused.outlineOffset}`);
          if (focused.clip.clipped) problems.push(`${tag}: 焦点环被祖先裁切 ${JSON.stringify(focused.clip)}`);
          const ringBottom = focused.link.bottom + parseFloat(focused.outlineOffset) + parseFloat(focused.outlineWidth);
          if (ringBottom > focused.actions.y + 0.01) problems.push(`${tag}: 焦点环下边 ${ringBottom} 超出动作行顶边 ${focused.actions.y}`);
          if (ringBottom > focused.primary.y + 0.01) problems.push(`${tag}: 焦点环下边 ${ringBottom} 与主按钮 ${focused.primary.y} 重叠`);
          const clip = {
            x: Math.max(0, focused.link.x - 8), y: Math.max(0, focused.link.y - 8),
            width: focused.link.w + 16, height: focused.link.h + 16, scale: 2,
          };
          const shot = await cdp.send<{ data: string }>("Page.captureScreenshot", {
            format: "png", clip, fromSurface: true, captureBeyondViewport: true,
          });
          const parseColor = (value: string): number[] => {
            const srgb = /color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\)/.exec(value || "");
            if (srgb) return srgb.slice(1, 4).map((part) => Math.round(Number(part) * 255));
            const rgb = /rgb\((\d+),\s*(\d+),\s*(\d+)\)/.exec(value || "");
            if (rgb) return rgb.slice(1, 4).map(Number);
            throw new Error(`无法解析 outline 颜色：${value}`);
          };
          const ref = parseColor(focused.outlineColor);
          const pixels = await cdp.evaluate<Record<string, number | boolean>>(`(async () => {
            const rect = ${JSON.stringify(focused.link)};
            return window.__ringPixels(${JSON.stringify(shot.data)}, ${JSON.stringify(clip)}, 2, rect, ${JSON.stringify(ref)});
          })()`);
          if (nodeId) await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
          const rings = { left: Number(pixels.left), top: Number(pixels.top), right: Number(pixels.right), bottom: Number(pixels.bottom) };
          if (rings.left < 1) problems.push(`${tag}: 左焦点环像素缺失 ${JSON.stringify(rings)}`);
          if (rings.top < 1) problems.push(`${tag}: 上焦点环像素缺失 ${JSON.stringify(rings)}`);
          if (rings.right < 1) problems.push(`${tag}: 右焦点环像素缺失 ${JSON.stringify(rings)}`);
          if (rings.bottom < 1) problems.push(`${tag}: 下焦点环像素缺失（可能被按钮覆盖）${JSON.stringify(rings)}`);
          if (!pixels.centerBottom) problems.push(`${tag}: 下环中心采样非环色 ${JSON.stringify(pixels)}`);
          if (focused.clip.clipped) problems.push(`${tag}: 聚焦时焦点环被裁切`);
          if (process.env.V0504_DEBUG) console.log(tag, JSON.stringify({ geo, focused, rings, pixels }));
        }
      }
    } finally {
      cdp.close();
      await stopChrome(child);
    }
    expect(problems, problems.join("\n")).toEqual([]);
  }, 120000);
});

describe("v0.5.4 水合几何（Chromium 真实布局）", () => {
  browserIt("DR-V0503-04：侧栏 ≤360 水合与 ready 同高 74px 同 mainTop；主区 44/56 不变", async () => {
    const pages: Record<string, string> = {};
    for (const width of [300, 341, 351, 360]) {
      pages[`sidebar-hydrating:${width}`] = viewHarness({ width, sidebar: true, hydrating: true }).outerHTML;
      pages[`sidebar-long:${width}`] = viewHarness({ width, sidebar: true, project: LONG_PROJECT, chapters: LONG_CHAPTERS, todayWords: 40 }).outerHTML;
      pages[`sidebar-short:${width}`] = viewHarness({ width, sidebar: true, chapters: NORMAL_CHAPTERS, todayWords: 0 }).outerHTML;
    }
    pages["sidebar-hydrating:361"] = viewHarness({ width: 361, sidebar: true, hydrating: true }).outerHTML;
    pages["sidebar-long:361"] = viewHarness({ width: 361, sidebar: true, project: LONG_PROJECT, chapters: LONG_CHAPTERS, todayWords: 40 }).outerHTML;
    pages["main-hydrating:300"] = viewHarness({ width: 300, hydrating: true }).outerHTML;
    pages["main-long:300"] = viewHarness({ width: 300, project: LONG_PROJECT, chapters: LONG_CHAPTERS, todayWords: 40 }).outerHTML;
    pages["main-hydrating:980"] = viewHarness({ width: 980, hydrating: true }).outerHTML;
    pages["main-short:980"] = viewHarness({ width: 980, chapters: NORMAL_CHAPTERS, todayWords: 0 }).outerHTML;

    const dir = join(tmpdir(), `moxu-v0504-hydration-${process.pid}-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    const htmlFile = join(dir, "hydration.html");
    writeFileSync(htmlFile, probeHtml({ pages }));
    const { child, cdp } = await launchChrome(htmlFile, 19463);
    const problems: string[] = [];
    try {
      await cdp.evaluate('window.__applyTheme("dark")');
      await cdp.evaluate("window.__applyFont(false)");
      const measure = async (key: string, width: number, _sidebar: boolean) => {
        await cdp.evaluate(`window.__mount(${JSON.stringify(key)}, ${width}, 800)`);
        return cdp.evaluate<{ headerH: number; mainTop: number; shellStatus: string; compactH: number }>(`(() => {
          const root = document.querySelector('#host .moxu-view');
          const header = root.querySelector('.moxu-header');
          const main = root.querySelector('.moxu-main');
          const compact = header.querySelector('.moxu-compact-stats');
          const shell = root.querySelector('.moxu-shell');
          return {
            headerH:+header.getBoundingClientRect().height.toFixed(2),
            mainTop:+main.getBoundingClientRect().top.toFixed(2),
            shellStatus: shell?.getAttribute('data-shell-status') || '',
            compactH:+compact.getBoundingClientRect().height.toFixed(2),
          };
        })()`);
      };
      for (const width of [300, 341, 351, 360]) {
        const hydrating = await measure(`sidebar-hydrating:${width}`, width, true);
        const long = await measure(`sidebar-long:${width}`, width, true);
        const short = await measure(`sidebar-short:${width}`, width, true);
        if (hydrating.shellStatus !== "hydrating") problems.push(`sidebar:${width}: 水合壳状态异常 ${hydrating.shellStatus}`);
        if (long.shellStatus !== "ready" || short.shellStatus !== "ready") problems.push(`sidebar:${width}: ready 壳状态异常`);
        for (const [label, m] of [["hydrating", hydrating], ["long", long], ["short", short]] as const) {
          if (Math.abs(m.headerH - 74) > 0.5) problems.push(`sidebar:${width}/${label}: 页头 ${m.headerH} ≠ 74`);
          if (Math.abs(m.compactH - 38) > 0.5) problems.push(`sidebar:${width}/${label}: 紧凑行 ${m.compactH} ≠ 38`);
        }
        if (Math.abs(hydrating.mainTop - long.mainTop) > 0.5) problems.push(`sidebar:${width}: hydrating mainTop ${hydrating.mainTop} ≠ long ${long.mainTop}`);
        if (Math.abs(hydrating.mainTop - short.mainTop) > 0.5) problems.push(`sidebar:${width}: hydrating mainTop ${hydrating.mainTop} ≠ short ${short.mainTop}`);
      }
      const hyd361 = await measure("sidebar-hydrating:361", 361, true);
      const long361 = await measure("sidebar-long:361", 361, true);
      if (Math.abs(hyd361.headerH - 56) > 0.5 || Math.abs(long361.headerH - 56) > 0.5) problems.push(`sidebar:361: 页头应回退 56（hydrating ${hyd361.headerH}, ready ${long361.headerH}）`);
      if (Math.abs(hyd361.mainTop - long361.mainTop) > 0.5) problems.push(`sidebar:361: hydrating/ready mainTop 不一致`);

      const mh300 = await measure("main-hydrating:300", 300, false);
      const ml300 = await measure("main-long:300", 300, false);
      if (Math.abs(mh300.headerH - 56) > 0.5 || Math.abs(ml300.headerH - 56) > 0.5) problems.push(`main:300: 页头应 56（hydrating ${mh300.headerH}, ready ${ml300.headerH}）`);
      if (Math.abs(mh300.mainTop - ml300.mainTop) > 0.5) problems.push(`main:300: hydrating/ready mainTop 不一致 ${mh300.mainTop}/${ml300.mainTop}`);
      const mh980 = await measure("main-hydrating:980", 980, false);
      const ms980 = await measure("main-short:980", 980, false);
      if (Math.abs(mh980.headerH - 44) > 0.5 || Math.abs(ms980.headerH - 44) > 0.5) problems.push(`main:980: 页头应 44（hydrating ${mh980.headerH}, ready ${ms980.headerH}）`);
      if (Math.abs(mh980.mainTop - ms980.mainTop) > 0.5) problems.push(`main:980: hydrating/ready mainTop 不一致 ${mh980.mainTop}/${ms980.mainTop}`);
      if (process.env.V0504_DEBUG) {
        console.log(JSON.stringify({
          hydrating300: await measure("sidebar-hydrating:300", 300, true),
          long300: await measure("sidebar-long:300", 300, true),
          short300: await measure("sidebar-short:300", 300, true),
          sidebar361: [await measure("sidebar-hydrating:361", 361, true), await measure("sidebar-long:361", 361, true)],
          main300: [await measure("main-hydrating:300", 300, false), await measure("main-long:300", 300, false)],
          main980: [await measure("main-hydrating:980", 980, false), await measure("main-short:980", 980, false)],
        }));
      }
    } finally {
      cdp.close();
      await stopChrome(child);
    }
    expect(problems, problems.join("\n")).toEqual([]);
  }, 120000);
});
