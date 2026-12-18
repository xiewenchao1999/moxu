// @vitest-environment node

import { beforeAll, describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { get as httpGet } from "node:http";
import WebSocket from "ws";
import type { App } from "obsidian";
import type MoxuPlugin from "../main";
import type { ChapterRecord, EntityRecord } from "../src/domain/types";
import type { ChangeRecord } from "../src/domain/changes";
import type { VaultSnapshot } from "../src/vault/repository";
import { createReviewReceipt, type ReviewKind, type ReviewNote } from "../src/domain/review-fingerprint";
import { renderReviewRow, type ReviewHost, type ReviewTarget } from "../src/ui/review-ui";
import { renderReferencePanel, defaultReferenceState, type ReferenceActions } from "../src/ui/reference-ui";
import { ChecksController } from "../src/ui/checks-ui";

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
const artifactDir = process.env.MOXU_V045_ARTIFACT_DIR
  ? resolve(process.env.MOXU_V045_ARTIFACT_DIR)
  : resolve(process.cwd(), "test-results/v045");

const successRule = "color: color-mix(in srgb, var(--moxu-color-success, var(--text-success)) 35%, var(--text-normal));";
const oldSuccessRule = "color: var(--moxu-color-success, var(--text-success));";
const targetSelectors = {
  "review-main": ".moxu-review-status.is-current .moxu-review-main",
  "review-compact": ".moxu-review-compact.is-current",
  "coverage-complete": ".moxu-coverage-status.is-complete",
} as const;

beforeAll(() => {
  const window = new Window();
  for (const key of [
    "document", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLSelectElement",
    "Event", "Node", "MouseEvent", "requestAnimationFrame", "window",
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
    for (const [key, value] of Object.entries(options?.attr ?? {})) el.setAttribute(key, value);
    this.append(el);
    return el;
  };
});

interface Fixture {
  standard: Record<keyof typeof targetSelectors, string>;
  contexts: Record<"chapter" | "entity" | "change" | "reference" | "coverage", string>;
  selectedEntity: string;
}

function reviewHost(projectPath: string, receipts: ReviewHost["receipts"]): ReviewHost {
  return {
    app: {} as App,
    projectPath,
    receipts,
    dataBlocked: false,
    evaluate: vi.fn(async () => {
      throw new Error("fields-only 回执不应触发异步正文复核");
    }),
    confirm: vi.fn(),
    reloadLatest: vi.fn(),
    requestRender: vi.fn(),
    openNote: vi.fn(),
  };
}

function target(kind: ReviewKind, note: ReviewNote): ReviewTarget {
  return { kind, path: note.path, title: note.title ?? note.path, note };
}

/** 直接调用现有 UI 渲染函数，保留真实类名、嵌套与状态文案。 */
function buildFixture(): Fixture {
  const project = { path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "测试书", dailyGoal: 1000 };
  const entity: EntityRecord = {
    path: "书/人物/林澈.md", title: "林澈", kind: "character", aliases: [], mtime: 1, links: [],
    state: "保持沉默", desire: "查明旧册",
  };
  const chapter: ChapterRecord = {
    path: "书/正文/第一章.md", title: "第一章", order: 1, status: "draft",
    characters: [entity.path], links: [], body: "林澈交出了旧册。", summary: "林澈交出旧册",
    wordCount: 8, mtime: 1, size: 8, contentSha256: "chapter-hash",
  };
  const change: ChangeRecord = {
    path: "书/变化/交出旧册.md", title: "交出旧册", status: "actual", chapter: chapter.path,
    characters: [entity.path], choice: "交出旧册", prior: [], links: [], mtime: 1, contentSha256: "change-hash",
  };
  const receipt = (kind: ReviewKind, note: ReviewNote) => createReviewReceipt({
    kind, note, mode: "fields-only", reviewedAt: "2026-12-16T08:00:00.000Z",
  });
  const receipts: ReviewHost["receipts"] = {
    [project.path]: {
      items: {
        [chapter.path]: receipt("chapter-summary", chapter),
        [entity.path]: receipt("entity-state", entity),
        [change.path]: receipt("change-actual", change),
      },
    },
  };
  const host = reviewHost(project.path, receipts);
  const snap: VaultSnapshot = {
    project, chapters: [chapter], entities: [entity], threads: [], arcs: [], changes: [change], invalid: [],
  };

  const chapterCard = document.createElement("section");
  chapterCard.className = "moxu-panel";
  chapterCard.createEl("h3", { text: "成稿摘要" });
  chapterCard.createEl("p", { cls: "moxu-summary-text", text: chapter.summary! });
  renderReviewRow(chapterCard, host, target("chapter-summary", chapter));

  const entityCard = document.createElement("section");
  entityCard.className = "moxu-panel";
  const detail = entityCard.createDiv({ cls: "moxu-ref-detail" });
  const list = detail.createDiv({ cls: "moxu-kv moxu-entity-fields-v4" });
  list.createSpan({ cls: "moxu-kv-label", text: "最新状态（可能晚于本章）" });
  list.createEl("p", { cls: "moxu-kv-value", text: entity.state! });
  const reviewCell = list.createDiv({ cls: "moxu-kv-review" });
  reviewCell.style.gridColumn = "2";
  renderReviewRow(reviewCell, host, target("entity-state", entity));

  const changeCard = document.createElement("article");
  changeCard.className = "moxu-change-card change-actual";
  changeCard.createEl("h3", { cls: "moxu-change-title", text: change.title });
  changeCard.createEl("p", { text: change.choice! });
  renderReviewRow(changeCard, host, target("change-actual", change));

  const referenceHost = document.createElement("div");
  const actions: ReferenceActions = {
    openChapter: vi.fn(), openChapterProperty: vi.fn(), openChapterLine: vi.fn(), editChange: vi.fn(),
    openNote: vi.fn(), filterChangesByCharacter: vi.fn(), searchChangesByName: vi.fn(),
    showUnlinkedMentions: vi.fn(), showStructure: vi.fn(),
    reviewForEntry: (entry) => {
      if (entry.recordType === "chapter") {
        return { host, target: target("chapter-summary", chapter) };
      }
      if (entry.recordType === "change") {
        return { host, target: target("change-actual", change) };
      }
      return undefined;
    },
  };
  renderReferencePanel(referenceHost, {
    snapshot: snap, project, entity, actions, allMarkdownPaths: [],
  }, defaultReferenceState(true));
  const compact = referenceHost.querySelector<HTMLElement>(".moxu-review-compact.is-current");
  if (!compact) throw new Error("完整引用面板未生成当前复核回执");
  const referenceEntry = compact.closest<HTMLElement>(".moxu-reference-entry");
  if (!referenceEntry) throw new Error("引用复核行缺少真实引用卡片容器");

  // 覆盖条由 ChecksController 的真实 renderCoverage 生成；只提供已完成会话数据，不启动扫描。
  const checksHost = document.createElement("div");
  const controller = new ChecksController({} as MoxuPlugin);
  const internals = controller as unknown as {
    onlyChapter: boolean;
    context: unknown;
    session: unknown;
    renderCoverage(parent: HTMLElement): void;
  };
  internals.onlyChapter = false;
  internals.context = {
    parent: checksHost, snapshot: snap, issues: [], currentChapter: chapter, plugin: {},
    openChapter: vi.fn(), openNote: vi.fn(), editChange: vi.fn(), reloadIssues: () => [],
    goPlan: vi.fn(), requestViewRender: vi.fn(),
  };
  internals.session = {
    stopped: false,
    scannedAt: "2026-12-16T08:00:00.000Z",
    chapters: new Map(),
    coverage: {
      status: "complete",
      completedChapterPaths: [chapter.path],
      pendingChapterPaths: [],
      failedChapterPaths: [],
      incompleteBatches: [],
      failures: [],
    },
  };
  internals.renderCoverage(checksHost);
  const coverageBar = checksHost.querySelector<HTMLElement>(".moxu-scan-coverage");
  if (!coverageBar) throw new Error("未生成真实覆盖条");
  const coverage = coverageBar.querySelector<HTMLElement>(".moxu-coverage-status.is-complete");
  if (!coverage) throw new Error("未生成覆盖完整状态");

  const reviewMain = chapterCard.querySelector<HTMLElement>(".moxu-review-status.is-current .moxu-review-main")!;
  reviewMain.dataset.successProbe = "review-main";
  compact.dataset.successProbe = "review-compact";
  coverage.dataset.successProbe = "coverage-complete";

  const selectedDetail = entityCard.cloneNode(true) as HTMLElement;
  selectedDetail.classList.remove("moxu-panel");
  const selectedEntity = `<div class="moxu-bible-list"><div class="moxu-bible-row is-selected"><div class="moxu-bible-detail">${selectedDetail.outerHTML}</div></div></div>`;

  return {
    standard: {
      "review-main": reviewMain.closest<HTMLElement>(".moxu-review-row")!.outerHTML,
      "review-compact": compact.outerHTML,
      "coverage-complete": coverageBar.outerHTML,
    },
    contexts: {
      chapter: chapterCard.outerHTML,
      entity: entityCard.outerHTML,
      change: changeCard.outerHTML,
      reference: referenceEntry.outerHTML,
      coverage: coverageBar.outerHTML,
    },
    selectedEntity,
  };
}

interface TextMeasurement {
  color: string;
  background: string;
  backgroundSource: string;
  ratio: number;
  text: string;
}

interface ThemeResult {
  theme: string;
  standard: Record<string, TextMeasurement>;
  contexts: Record<string, TextMeasurement>;
  hoverChange: TextMeasurement;
  selectedEntity: TextMeasurement;
  selectedTranslucent: TextMeasurement;
  modal: Record<string, TextMeasurement>;
  legacyUnchanged: boolean;
  legacy: Record<string, string>;
}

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
      }, 8000);
      this.pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value as T); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate<T = unknown>(expression: string): Promise<T> {
    const result = await this.send<{
      result: { value?: T; description?: string };
      exceptionDetails?: { text: string; exception?: { description?: string } };
    }>("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    }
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

async function launchChrome(profile: string, port: number, initialUrl: string): Promise<{ chrome: ChildProcess; cdp: Cdp }> {
  const child = spawn(browser!, [
    "--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--hide-scrollbars",
    "--force-color-profile=srgb", "--font-render-hinting=none",
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--window-size=1600,1000",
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
  const pages = await httpJson<Array<{ type: string; webSocketDebuggerUrl: string }>>(port, "/json/list");
  const page = pages.find((item) => item.type === "page")!;
  const cdp = await Cdp.connect(page.webSocketDebuggerUrl);
  await cdp.send("Runtime.enable");
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  await cdp.send("Page.enable");
  return { chrome: child, cdp };
}

async function stopChrome(child: ChildProcess) {
  if (child.exitCode === null) {
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    child.kill("SIGTERM");
    await Promise.race([exited, sleep(2000)]);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
}

const defaultVars = {
  light: {
    "--background-primary": "rgb(255,255,255)", "--background-primary-alt": "rgb(250,250,250)",
    "--background-secondary": "rgb(246,246,246)", "--background-secondary-alt": "rgb(239,239,239)",
    "--background-modifier-border": "rgb(228,228,228)", "--background-modifier-border-focus": "rgb(138,92,245)",
    "--background-modifier-hover": "rgba(0,0,0,.06)",
    "--text-normal": "rgb(34,34,34)", "--text-muted": "rgb(92,92,92)", "--text-faint": "rgb(171,171,171)",
    "--text-accent": "rgb(138,92,245)", "--text-accent-hover": "rgb(120,75,220)",
    "--text-warning": "rgb(236,117,0)", "--text-success": "rgb(47,125,50)",
    "--color-orange": "rgb(236,117,0)", "--color-green": "rgb(8,185,78)",
    "--interactive-accent": "rgb(138,92,245)", "--font-interface": "sans-serif", "--font-ui-small": "13px",
  },
  dark: {
    "--background-primary": "rgb(30,30,30)", "--background-primary-alt": "rgb(35,35,35)",
    "--background-secondary": "rgb(40,40,40)", "--background-secondary-alt": "rgb(46,46,46)",
    "--background-modifier-border": "rgb(51,51,51)", "--background-modifier-border-focus": "rgb(155,115,255)",
    "--background-modifier-hover": "rgba(255,255,255,.07)",
    "--text-normal": "rgb(218,218,218)", "--text-muted": "rgb(179,179,179)", "--text-faint": "rgb(102,102,102)",
    "--text-accent": "rgb(168,130,255)", "--text-accent-hover": "rgb(168,130,255)",
    "--text-warning": "rgb(233,151,63)", "--text-success": "rgb(111,207,151)",
    "--color-orange": "rgb(233,151,63)", "--color-green": "rgb(68,207,110)",
    "--interactive-accent": "rgb(138,92,245)", "--font-interface": "sans-serif", "--font-ui-small": "13px",
  },
};

const hostLight = {
  "--background-primary": "var(--color-base-00)", "--background-primary-alt": "var(--color-base-05)",
  "--background-secondary": "var(--color-base-20)", "--background-secondary-alt": "var(--color-base-25)",
  "--text-normal": "var(--color-base-100)", "--text-muted": "var(--color-base-70)", "--text-faint": "var(--color-base-50)",
  "--text-accent": "var(--color-accent)", "--text-accent-hover": "var(--color-accent-2)",
  "--text-warning": "var(--color-orange)", "--text-success": "var(--color-green)",
  "--background-modifier-border": "var(--color-base-30)", "--background-modifier-border-focus": "var(--color-base-40)",
  "--color-accent": "hsl(var(--accent-h),var(--accent-s),var(--accent-l))",
  "--color-accent-2": "hsl(var(--accent-h),var(--accent-s),calc(var(--accent-l) - 8%))",
  "--accent-h": "258", "--accent-s": "88%", "--accent-l": "66%",
  "--font-interface": "sans-serif", "--font-ui-small": "13px",
};

describe("DR-v044-S01：v0.4.5 success 最小样式契约", () => {
  it("仅三条指定规则使用 35% 混合，保留全局 success 令牌与状态文案来源", () => {
    const css = readFileSync(resolve(process.cwd(), "styles.css"), "utf8");
    expect(css.split(successRule)).toHaveLength(4);
    for (const selector of Object.values(targetSelectors)) {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const rule = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(css);
      expect(rule?.[1], selector).toContain(successRule);
      expect(rule?.[1], selector).not.toMatch(/font-size|font-weight|padding|margin|display|opacity/);
    }
    expect(css).toContain("--moxu-color-success: var(--color-green, var(--text-success, var(--color-accent)));");
    expect(css).toContain(".moxu-change-card.change-actual");
    expect(css).toContain(".moxu-thread.thread-paid");
    expect(css).toContain(".moxu-outline-badges .is-ready");

    const review = readFileSync(resolve(process.cwd(), "src/ui/review-ui.ts"), "utf8");
    expect(review).toContain('"当前版本已复核"');
    expect(review).toContain("`复核：${labels.join(\"；\") || \"无回执\"}`");
    const checks = readFileSync(resolve(process.cwd(), "src/ui/checks-ui.ts"), "utf8");
    expect(checks).toContain('status === "complete" ? "覆盖完整"');
  });
});

describe("DR-v044-S01：真实 DOM / Chromium 六主题对比度与旧状态不变", () => {
  browserIt("三条选择器主/次背景、真实上下文、hover 与 Modal 均 ≥4.5；旧 success 计算色不变", async () => {
    if (!browser) return;
    const minimalPath = process.env.MOXU_MINIMAL_CSS || "/tmp/obsidian-minimal-theme.css";
    const baselinePath = process.env.MOXU_BASELINE_CSS || "/tmp/obsidian-baseline-theme.css";
    const minimal = existsSync(minimalPath) ? readFileSync(minimalPath, "utf8") : "";
    const baseline = existsSync(baselinePath) ? readFileSync(baselinePath, "utf8") : "";
    if (process.env.MOXU_REQUIRE_ALL_THEMES === "1") {
      expect(minimal, `需要 Minimal CSS：${minimalPath}`).not.toBe("");
      expect(baseline, `需要 Baseline CSS：${baselinePath}`).not.toBe("");
    }

    mkdirSync(artifactDir, { recursive: true });
    const fixture = buildFixture();
    const css = readFileSync(resolve(process.cwd(), "styles.css"), "utf8");
    const oldCss = css.split(successRule).join(oldSuccessRule);
    expect(oldCss).not.toBe(css);
    const profile = mkdtempSync(join(tmpdir(), "moxu-v045-profile-"));
    const dir = mkdtempSync(join(tmpdir(), "moxu-v045-"));
    const htmlFile = join(dir, "success.html");
    const html = `<!doctype html><html><head><meta charset="utf-8"><style id="theme-vars"></style><style id="theme-css"></style><style>
      *{box-sizing:border-box;transition:none!important;animation:none!important}
      html,body{margin:0;padding:0}body{background:var(--background-primary)}
      #probe-host{width:1400px}.moxu-main{min-height:0}.probe-secondary{padding:12px 0}
      .probe-case{margin:0 0 12px}.modal-container{position:static}.modal{display:block;width:760px;max-width:none}
      #legacy-probe{position:fixed;left:-10000px;top:0}
    </style><style id="moxu-css"></style></head><body><pre id="ready">pending</pre><script>
      const defaultVars = ${JSON.stringify(defaultVars)};
      const hostLight = ${JSON.stringify(hostLight)};
      const themes = {
        "default-light": { vars: defaultVars.light, theme: "light", preset: "", css: "" },
        "default-dark": { vars: defaultVars.dark, theme: "dark", preset: "", css: "" },
        ...(${JSON.stringify(minimal)} ? { "minimal-light": { theme: "light", preset: "minimal-default-light", css: ${JSON.stringify(minimal)} }, "minimal-dark": { theme: "dark", preset: "minimal-default-dark", css: ${JSON.stringify(minimal)} } } : {}),
        ...(${JSON.stringify(baseline)} ? { "baseline-light": { theme: "light", preset: "baseline-light", vars: hostLight, css: ${JSON.stringify(baseline)} }, "baseline-dark": { theme: "dark", preset: "baseline-dark", vars: hostLight, css: ${JSON.stringify(baseline)} } } : {}),
      };
      window.__themes = themes;
      window.__fixture = ${JSON.stringify(fixture)};
      window.__oldCss = ${JSON.stringify(oldCss)};
      document.getElementById('moxu-css').textContent = ${JSON.stringify(css)};
      document.getElementById('ready').textContent = 'ready';
    </script></body></html>`;
    writeFileSync(htmlFile, html, "utf8");

    const port = 19455;
    const { chrome, cdp } = await launchChrome(profile, port, `file://${htmlFile}`);
    try {
      let ready = false;
      for (let i = 0; i < 50 && !ready; i++) {
        try {
          ready = await cdp.evaluate<boolean>(`document.readyState === 'complete' && document.characterSet === 'UTF-8' && location.href === ${JSON.stringify(new URL(`file://${htmlFile}`).href)} && document.getElementById('ready')?.textContent === 'ready' && !!window.__themes && !!window.__fixture`);
        } catch { /* file:// 页面导航尚未提交。 */ }
        if (!ready) await sleep(100);
      }
      expect(ready, "测量页与真实 DOM 夹具应就绪").toBe(true);
      const themeNames = await cdp.evaluate<string[]>(`Object.keys(window.__themes)`);
      if (process.env.MOXU_REQUIRE_ALL_THEMES === "1") expect(themeNames).toHaveLength(6);
      const results: ThemeResult[] = [];

      for (const theme of themeNames) {
        await cdp.evaluate(`(()=>{
          const t=window.__themes[${JSON.stringify(theme)}];
          document.documentElement.className='theme-'+t.theme+' '+t.preset;
          document.body.className='theme-'+t.theme+' '+t.preset;
          document.getElementById('theme-vars').textContent=t.vars?':root{'+Object.entries(t.vars).map(([k,v])=>k+':'+v).join(';')+'}':'';
          document.getElementById('theme-css').textContent=t.css;
          document.getElementById('probe-host')?.remove();
          document.querySelector('.modal-container')?.remove();
          const host=document.createElement('div');host.id='probe-host';host.className='moxu-view';
          host.innerHTML='<div class="moxu-main"><div class="moxu-page">'+
            '<section class="moxu-panel" data-surface="primary"></section>'+
            '<section class="probe-secondary" data-surface="secondary"></section>'+
            '<section class="moxu-panel" data-surface="contexts"></section>'+
            '<section class="moxu-panel" data-surface="hover"></section>'+
            '<section class="moxu-panel" data-surface="selected"></section>'+
          '</div></div>';
          document.body.append(host);
          const modalContainer=document.createElement('div');modalContainer.className='modal-container';
          modalContainer.innerHTML='<div class="modal moxu-review-modal"><div class="modal-content" data-surface="modal"></div></div>';
          document.body.append(modalContainer);
          for(const surface of ['primary','secondary','modal']){
            const root=document.querySelector('[data-surface="'+surface+'"]');
            for(const markup of Object.values(window.__fixture.standard)){
              const wrap=document.createElement('div');wrap.className='probe-case';wrap.innerHTML=markup;root.append(wrap);
            }
          }
          const contexts=document.querySelector('[data-surface="contexts"]');
          for(const [key,markup] of Object.entries(window.__fixture.contexts)){
            const wrap=document.createElement('div');wrap.className='probe-case';wrap.dataset.context=key;wrap.innerHTML=markup;contexts.append(wrap);
          }
          const hover=document.querySelector('[data-surface="hover"]');
          const list=document.createElement('div');list.className='moxu-change-list';list.innerHTML=window.__fixture.contexts.change;hover.append(list);
          document.querySelector('[data-surface="selected"]').innerHTML=window.__fixture.selectedEntity;
          const translucent=document.createElement('div');translucent.dataset.surface='selected-translucent';
          const selectedChange=document.createElement('article');
          selectedChange.className='moxu-change-card change-actual is-selected';
          selectedChange.style.background='color-mix(in srgb, var(--text-accent) 8%, transparent)';
          selectedChange.innerHTML=window.__fixture.contexts.change;
          translucent.append(selectedChange);
          document.querySelector('.moxu-page').append(translucent);

          const legacy=document.createElement('div');legacy.id='legacy-probe';
          legacy.innerHTML='<span class="status-final" data-legacy="status-final">定稿</span>'+
            '<span class="status-paid" data-legacy="status-paid">已兑现</span>'+
            '<span class="moxu-change-kind is-actual" data-legacy="change-actual">actual</span>'+
            '<article class="moxu-change-card change-actual" data-legacy-border="change-actual"></article>'+
            '<div class="moxu-thread thread-paid" data-legacy-border="thread-paid"></div>'+
            '<div class="moxu-thread-card thread-paid" data-legacy-border="thread-card-paid"></div>'+
            '<span class="moxu-outline-badges"><span class="is-ready" data-legacy="outline-ready">就绪</span></span>'+
            '<span class="moxu-status-dot status-final" data-legacy-bg="status-dot-final"></span>';
          document.body.append(legacy);
          return true;
        })()`);

        const { root } = await cdp.send<{ root: { nodeId: number } }>("DOM.getDocument");
        const { nodeId } = await cdp.send<{ nodeId: number }>("DOM.querySelector", {
          nodeId: root.nodeId, selector: '[data-surface="hover"] .moxu-change-card',
        });
        expect(nodeId, `${theme} 应有真实 change hover 卡片`).toBeGreaterThan(0);
        await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover"] });

        const measured = await cdp.evaluate<Omit<ThemeResult, "theme">>(`(()=>{
          function parseColor(value){
            const canvas=document.createElement('canvas');canvas.width=1;canvas.height=1;
            const c=canvas.getContext('2d',{willReadFrequently:true});c.clearRect(0,0,1,1);c.fillStyle='#000';c.fillStyle=value;c.fillRect(0,0,1,1);
            const [r,g,b,a]=c.getImageData(0,0,1,1).data;return {r,g,b,a:a/255};
          }
          function lum({r,g,b}){const f=x=>{x/=255;return x<=.04045?x/12.92:Math.pow((x+.055)/1.055,2.4)};return .2126*f(r)+.7152*f(g)+.0722*f(b)}
          function ratio(a,b){const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)}
          function over(fg,bg){return {r:Math.round(fg.r*fg.a+bg.r*(1-fg.a)),g:Math.round(fg.g*fg.a+bg.g*(1-fg.a)),b:Math.round(fg.b*fg.a+bg.b*(1-fg.a)),a:1}}
          function background(el){
            const layers=[];let node=el,source='';
            while(node&&node!==document.documentElement){
              const style=getComputedStyle(node),color=parseColor(style.backgroundColor);
              if(color.a>0){layers.push(color);if(!source)source=node.className&&typeof node.className==='string'?node.className:node.tagName.toLowerCase()}
              if(color.a>=.999)break;
              node=node.parentElement;
            }
            let bg={r:255,g:255,b:255,a:1};
            for(let i=layers.length-1;i>=0;i--)bg=over(layers[i],bg);
            return {bg,source};
          }
          function text(el){
            if(!el)throw new Error('找不到测量节点');
            const {bg,source}=background(el),style=getComputedStyle(el),fg=parseColor(style.color),solid=over(fg,bg);
            return {color:style.color,background:'rgb('+bg.r+', '+bg.g+', '+bg.b+')',backgroundSource:source,ratio:+ratio(solid,bg).toFixed(4),text:el.textContent.trim()};
          }
          function standard(surface){
            const root=document.querySelector('[data-surface="'+surface+'"]'),out={};
            for(const key of Object.keys(window.__fixture.standard))out[key]=text(root.querySelector('[data-success-probe="'+key+'"]'));
            return out;
          }
          const contexts={};
          const contextSelectors={chapter:'.moxu-review-main',entity:'.moxu-review-main',change:'.moxu-review-main',reference:'.moxu-review-compact',coverage:'.moxu-coverage-status'};
          for(const [key,selector] of Object.entries(contextSelectors)){
            contexts[key]=text(document.querySelector('[data-context="'+key+'"] '+selector));
          }
          const hoverCard=document.querySelector('[data-surface="hover"] .moxu-change-card');
          const hoverChange=text(hoverCard.querySelector('.moxu-review-main'));
          const selectedEntity=text(document.querySelector('[data-surface="selected"] .moxu-review-main'));
          const selectedTranslucent=text(document.querySelector('[data-surface="selected-translucent"] .moxu-review-main'));
          const modal=standard('modal');
          function legacy(){
            const out={};
            for(const el of document.querySelectorAll('[data-legacy]'))out[el.dataset.legacy]=getComputedStyle(el).color;
            for(const el of document.querySelectorAll('[data-legacy-border]'))out['border:'+el.dataset.legacyBorder]=getComputedStyle(el).borderLeftColor;
            for(const el of document.querySelectorAll('[data-legacy-bg]'))out['background:'+el.dataset.legacyBg]=getComputedStyle(el).backgroundColor;
            const view=document.getElementById('probe-host'),style=getComputedStyle(view);
            out['token:moxu-success']=style.getPropertyValue('--moxu-color-success').trim();
            out['token:text-success']=style.getPropertyValue('--text-success').trim();
            return out;
          }
          const legacyNow=legacy();
          const style=document.getElementById('moxu-css');
          style.textContent=window.__oldCss;void document.body.offsetHeight;
          const legacyOld=legacy();
          style.textContent=${JSON.stringify(css)};void document.body.offsetHeight;
          return {standard:{...standard('primary'),...Object.fromEntries(Object.entries(standard('secondary')).map(([k,v])=>[k+':secondary',v]))},contexts,hoverChange,selectedEntity,selectedTranslucent,modal,legacy:legacyNow,legacyUnchanged:JSON.stringify(legacyNow)===JSON.stringify(legacyOld)};
        })()`);
        results.push({ theme, ...measured });
      }

      writeFileSync(resolve(artifactDir, "chromium-v045-measurements.json"), JSON.stringify(results, null, 2));
      const expectedText: Record<string, string> = {
        "review-main": "当前版本已复核",
        "review-compact": "复核：当前版本已复核",
        "coverage-complete": "覆盖完整",
      };
      for (const result of results) {
        expect(result.legacyUnchanged, `${result.theme} 旧 success 规则或全局变量不应改变`).toBe(true);
        for (const [key, measurement] of Object.entries(result.standard)) {
          const selectorKey = key.replace(/:secondary$/, "") as keyof typeof expectedText;
          expect(measurement.ratio, `${result.theme} ${key} ${JSON.stringify(measurement)}`).toBeGreaterThanOrEqual(4.5);
          expect(measurement.text, `${result.theme} ${key} 必须保留文字原因`).toContain(expectedText[selectorKey]);
        }
        for (const [key, measurement] of Object.entries(result.contexts)) {
          expect(measurement.ratio, `${result.theme} context ${key} ${JSON.stringify(measurement)}`).toBeGreaterThanOrEqual(4.5);
          expect(measurement.text.length, `${result.theme} ${key} 不能只靠颜色`).toBeGreaterThanOrEqual(4);
        }
        expect(result.hoverChange.ratio, `${result.theme} actual hover ${JSON.stringify(result.hoverChange)}`).toBeGreaterThanOrEqual(4.5);
        expect(result.selectedEntity.ratio, `${result.theme} selected entity ${JSON.stringify(result.selectedEntity)}`).toBeGreaterThanOrEqual(4.5);
        expect(result.selectedTranslucent.ratio, `${result.theme} translucent selected ${JSON.stringify(result.selectedTranslucent)}`).toBeGreaterThanOrEqual(4.5);
        expect(result.selectedTranslucent.background, `${result.theme} 半透明选中背景应已合成`).not.toBe(result.selectedEntity.background);
        for (const [key, measurement] of Object.entries(result.modal)) {
          expect(measurement.ratio, `${result.theme} modal ${key} ${JSON.stringify(measurement)}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    } finally {
      cdp.close();
      await stopChrome(chrome);
    }
  }, 90000);
});
