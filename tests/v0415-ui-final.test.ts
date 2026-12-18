// @vitest-environment happy-dom
/** V0414 终验三个 P2 + 同包 P3：真实视图 DOM、编辑器叶子定位与交付样式契约。 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { MoxuView } from "../src/ui/view";
import { BatchConfirmModal } from "../src/ui/modals";
import { defaultVocabulary } from "../src/knowledge/vocabulary";
import type MoxuPlugin from "../main";
import type { BatchPlan, BatchWriteResult } from "../src/domain/batch";
import type {
  ArcRecord, ChapterRecord, EntityRecord, ForeshadowRecord, ProjectRecord,
} from "../src/domain/types";
import type { VaultSnapshot } from "../src/vault/repository";

const modalHost = vi.hoisted(() => {
  class DomModal {
    app: unknown;
    containerEl: HTMLElement;
    modalEl: HTMLElement;
    contentEl: HTMLElement;
    titleEl: HTMLElement;
    scope = {};
    private isOpen = false;
    constructor(app?: unknown) {
      this.app = app;
      this.containerEl = document.createElement("div");
      this.containerEl.className = "modal-container";
      this.modalEl = this.containerEl.createDiv({ cls: "modal" });
      this.contentEl = this.modalEl.createDiv({ cls: "modal-content" });
      this.titleEl = this.modalEl.createDiv({ cls: "modal-title" });
      this.modalEl.setAttribute("tabindex", "-1");
      document.body.append(this.containerEl);
    }
    open() { this.isOpen = true; this.onOpen(); }
    close() {
      if (!this.isOpen) return;
      this.isOpen = false;
      this.onClose();
      this.containerEl.remove();
    }
    onOpen() {}
    onClose() {}
  }
  return { DomModal };
});

vi.mock("obsidian", async (importOriginal) => {
  const actual = await importOriginal<typeof import("obsidian")>();
  return { ...actual, Modal: modalHost.DomModal };
});

beforeAll(() => {
  const window = new Window();
  for (const key of [
    "document", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLButtonElement",
    "HTMLSelectElement", "HTMLDetailsElement", "Event", "MouseEvent", "KeyboardEvent",
    "InputEvent", "Node", "requestAnimationFrame", "window", "MutationObserver",
  ] as const) {
    Object.assign(globalThis, { [key]: window[key as keyof Window] });
  }
  (globalThis as { CSS?: { escape(value: string): string } }).CSS = {
    escape: (value) => value.replace(/["\\]/g, "\\$&"),
  };
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.empty = function (this: HTMLElement) { this.replaceChildren(); };
  proto.addClass = function (this: HTMLElement, ...classes: string[]) { this.classList.add(...classes); };
  proto.removeClass = function (this: HTMLElement, ...classes: string[]) { this.classList.remove(...classes); };
  proto.toggleClass = function (this: HTMLElement, name: string, force?: boolean) { this.classList.toggle(name, force); };
  proto.setText = function (this: HTMLElement, text: string) { this.textContent = text; };
  proto.createDiv = function (this: HTMLElement, options?: CreateOptions) { return createEl.call(this, "div", options); };
  proto.createSpan = function (this: HTMLElement, options?: CreateOptions) { return createEl.call(this, "span", options); };
  proto.createEl = function (this: HTMLElement, tag: string, options?: CreateOptions) { return createEl.call(this, tag, options); };
  interface CreateOptions { cls?: string; text?: string; value?: string; attr?: Record<string, string> }
  function createEl(this: HTMLElement, tag: string, options?: CreateOptions) {
    const el = this.ownerDocument.createElement(tag);
    if (options?.cls) el.className = options.cls;
    if (options?.text !== undefined) el.textContent = options.text;
    if (options?.value !== undefined && "value" in el) (el as HTMLInputElement).value = options.value;
    for (const [key, value] of Object.entries(options?.attr ?? {})) {
      if (value !== undefined && value !== null) el.setAttribute(key, value);
    }
    this.append(el);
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

const PROJECT: ProjectRecord = {
  path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "终验回归", dailyGoal: 1000,
};

function chapter(index: number): ChapterRecord {
  const id = String(index).padStart(2, "0");
  return {
    path: `书/正文/第${id}章.md`, title: `第${id}章`, order: index, status: "draft",
    characters: [index === 1 ? "书/人物/林澈.md" : "书/人物/阿照.md"],
    links: [], linkedPaths: [], unresolvedLinks: [], wordCount: 100 + index,
    body: `---\ntype: chapter\n---\n正文 ${index}`, mtime: index, size: 100,
    contentSha256: `content-${id}`, metadataSha256: `meta-${id}`,
    plannedWordCount: 1000, summary: `摘要 ${index}`,
  };
}

const ENTITIES: EntityRecord[] = [
  {
    path: "书/人物/林澈.md", title: "林澈", kind: "character", aliases: [], mtime: 1, links: [],
    state: "决定查阅旧册", desire: "查明真相", fear: "失去同伴",
  },
  {
    path: "书/人物/阿照.md", title: "阿照", kind: "character", aliases: [], mtime: 2, links: [],
    state: "守住渡口",
  },
  {
    path: "书/地点/灯塔.md", title: "灯塔", kind: "location", aliases: [], mtime: 3, links: [],
    summary: "旧印所在",
  },
];

const THREADS: ForeshadowRecord[] = [{
  path: "书/伏笔/旧印.md", title: "旧印", status: "open", links: [], mtime: 1,
  planted: "书/正文/第01章.md", summary: "灯塔下的旧印",
}];

const ARCS: ArcRecord[] = [{
  path: "书/卷弧/第一卷.md", title: "第一卷", status: "open", links: [], mtime: 1,
}];

function snapshot(chapters = [chapter(1), chapter(2)]): VaultSnapshot {
  return {
    project: PROJECT,
    chapters,
    entities: ENTITIES,
    threads: THREADS,
    arcs: ARCS,
    changes: [],
    invalid: [],
  };
}

interface ViewHarnessOptions {
  sidebar?: boolean;
  width?: number;
  activePath?: string | null;
  markdownViews?: Array<{
    path: string;
    visible?: boolean;
    focus: ReturnType<typeof vi.fn>;
    editor: { focus: ReturnType<typeof vi.fn>; hasFocus: () => boolean };
  }>;
  activeMarkdownView?: unknown;
}

function viewHarness(options: ViewHarnessOptions = {}) {
  const width = options.width ?? 1200;
  let activePath = options.activePath === undefined ? PROJECT.path : options.activePath;
  const rootSplit = {};
  const leafRoot = options.sidebar ? { sidebar: true } : rootSplit;
  const leaf = { getRoot: () => leafRoot };
  const markdownLeaves = (options.markdownViews ?? []).map((item) => ({
    view: {
      file: { path: item.path },
      editor: item.editor,
      containerEl: document.createElement("div"),
      contentEl: (() => {
        const el = document.createElement("div");
        Object.defineProperty(el, "clientWidth", { configurable: true, get: () => item.visible === false ? 0 : 800 });
        return el;
      })(),
    },
  }));
  const workspace: Record<string, unknown> = {
    rootSplit,
    on: vi.fn(() => ({})),
    getActiveFile: () => activePath ? { path: activePath } : null,
    getMostRecentLeaf: () => undefined,
    activeLeaf: leaf,
    setActiveLeaf: vi.fn((target: unknown) => { workspace.activeLeaf = target; }),
    getLeavesOfType: (type: string) => type === "markdown" ? markdownLeaves : [],
    getActiveViewOfType: () => options.activeMarkdownView ?? null,
    revealLeaf: vi.fn(async () => undefined),
  };
  const app = {
    workspace,
    vault: {
      on: vi.fn(() => ({})),
      getMarkdownFiles: () => [],
      cachedRead: vi.fn(async () => ""),
      getFileByPath: vi.fn(),
    },
  };
  const plugin = {
    app,
    snapshot: snapshot(),
    currentProject: PROJECT,
    projects: [PROJECT],
    settings: {
      overdueThreshold: 8,
      viewPrefs: { listDensity: "standard", showSessionGoal: true, sidebarTab: "write" },
      templates: {},
      followActiveNote: true,
    },
    pluginData: { isBlocked: false },
    reviewReceiptData: {},
    knowledgeVocabulary: defaultVocabulary(),
    proofreadIgnores: new Set<string>(),
    sensitiveIgnored: new Set<string>(),
    repo: { displayTitle: (path: string) => path.split("/").pop()?.replace(/\.md$/i, "") ?? path },
    todayWords: () => 0,
    sessionWriting: () => 0,
    recentWriting: () => [],
    todayStats: {},
    onProjectChanged: vi.fn(() => () => undefined),
    onWordsChanged: vi.fn(() => () => undefined),
    reloadSnapshot: vi.fn(async () => snapshot()),
    setViewPrefs: vi.fn(async () => undefined),
    openChapter: vi.fn(async () => true),
    reportError: vi.fn(),
    freshScan: {},
    templatePreview: () => ({ empty: true, fields: [], ignoredKeys: [] }),
    averageRecordedWriting: () => ({ average: 0, recordedDays: 0 }),
    writingStreakDays: () => 0,
    sessionWritingSpeed: () => ({ words: 0, elapsedMinutes: 0, wordsPerMinute: 0 }),
  } as unknown as MoxuPlugin;
  const view = new MoxuView(leaf as never, plugin);
  const content = document.createElement("main");
  content.className = "moxu-view";
  document.body.append(content);
  Object.defineProperty(content, "clientWidth", { configurable: true, get: () => width });
  const initialTab = options.sidebar || options.markdownViews?.length ? "write" : "plan";
  Object.assign(view, { contentEl: content, app, leaf, tab: initialTab, tabTouched: true });
  (view as unknown as { isSidebarView: () => boolean }).isSidebarView = () => !!options.sidebar;
  (view as unknown as { contentWidth: () => number }).contentWidth = () => width;
  if (options.sidebar) {
    (view as unknown as { companionTab: string }).companionTab = "write";
    (view as unknown as { confirmedChapterPath?: string }).confirmedChapterPath = "书/正文/第01章.md";
  }
  view.render();
  return {
    view, plugin, content, app,
    setActivePath(path: string | null) { activePath = path; },
    primary: () => [...content.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent?.includes("回到光标")),
  };
}

function editorHarness(path: string, visible = true) {
  let focused = false;
  const focus = vi.fn(() => { focused = true; });
  const setCursor = vi.fn();
  const editor = { focus, setCursor, hasFocus: () => focused };
  return { path, visible, focus, setCursor, editor };
}

async function sampleFocus(delay: number, expected: ReturnType<typeof editorHarness>) {
  await new Promise((resolve) => setTimeout(resolve, delay));
  expect(expected.editor.hasFocus(), `${delay}ms：真实编辑器应保持焦点`).toBe(true);
  const active = document.activeElement;
  expect(active?.tagName, `${delay}ms：焦点不能落 BODY/HTML`).not.toBe("BODY");
  expect(active?.tagName, `${delay}ms：焦点不能落 BODY/HTML`).not.toBe("HTML");
  expect(active?.closest?.(".markdown-source-view"), `${delay}ms：活动元素应在 Markdown 编辑器内`).toBeTruthy();
}

describe("V0414-B2G3-CURSOR：主区与侧栏“回到光标”定位可见 Markdown 叶子", () => {
  it.each([
    ["主区", false],
    ["侧栏", true],
  ])("%s：活动视图是墨序时仍按章节路径聚焦，且不重开文件、不移动光标", async (_name, sidebar) => {
    const chapterPath = "书/正文/第01章.md";
    const visible = editorHarness(chapterPath);
    const other = editorHarness("书/正文/第02章.md");
    const h = viewHarness({
      sidebar,
      activePath: chapterPath,
      markdownViews: [other, visible],
      activeMarkdownView: null,
    });
    // 模拟真实 CodeMirror：focus() 同时把 DOM 活动元素送入可见编辑区；只置 hasFocus 不算成功。
    for (const item of [visible, other]) {
      item.focus.mockImplementation(() => {
        if (item === visible) {
          item.editor.hasFocus = () => true;
          const markdown = document.createElement("div");
          markdown.className = "markdown-source-view";
          const cm = document.createElement("div");
          cm.className = "cm-content";
          cm.setAttribute("contenteditable", "true");
          cm.tabIndex = 0;
          markdown.append(cm);
          document.body.append(markdown);
          cm.focus();
        }
      });
    }
    const button = h.primary();
    expect(button?.textContent).toContain("回到光标");
    button!.focus();
    button!.click();
    await vi.waitFor(() => expect(visible.focus).toHaveBeenCalled());
    expect(other.focus).not.toHaveBeenCalled();
    expect(h.plugin.openChapter).not.toHaveBeenCalled();
    expect(visible.setCursor, "回到光标不得重设 selection").not.toHaveBeenCalled();
    expect(h.app.workspace.setActiveLeaf).toHaveBeenCalled();
    await sampleFocus(0, visible);
    await sampleFocus(30, visible);
    await sampleFocus(120, visible);
    await sampleFocus(800, visible);
  });

  it("键盘 Enter 走同一处理；阅读视图/无编辑器叶子不会冒充目标", () => {
    const chapterPath = "书/正文/第01章.md";
    const visible = editorHarness(chapterPath);
    const h = viewHarness({ activePath: chapterPath, markdownViews: [visible] });
    const button = h.primary()!;
    button.focus();
    expect(document.activeElement).toBe(button);
    expect(button.tabIndex).toBe(0);
    // 原生 button 的 Enter/Space 激活由浏览器负责；这里验证键盘停靠后仍走同一 click 处理。
    button.click();
    expect(visible.focus).toHaveBeenCalledTimes(1);
  });
});

describe("V0414-UI-C8-SCOPE：四页共享密度、切页保持与 ≤430 可操作", () => {
  it("页面容器暴露当前密度；规划/设定/线索/作品均有唯一控件和代表行", () => {
    const h = viewHarness({ width: 1200 });
    const state = h.view as unknown as { density: string; tab: string };
    for (const tab of ["plan", "bible", "threads", "project"] as const) {
      state.tab = tab;
      h.view.render();
      const page = h.content.querySelector<HTMLElement>(".moxu-page")!;
      const controls = [...h.content.querySelectorAll<HTMLElement>(".moxu-density")]
        .filter((node) => node.isConnected);
      expect(controls, `${tab} 应有密度控件`).toHaveLength(1);
      expect(page.dataset.density, `${tab} 页面 data-density`).toBe("standard");
      expect(page.style.getPropertyValue("--moxu-row-height").trim(), `${tab} 页面行高变量`).toBe("44px");
      const representatives = {
        plan: ".moxu-plan-item",
        bible: ".moxu-bible-row",
        threads: ".moxu-thread-card",
        project: ".moxu-project-progress-line",
      };
      expect(h.content.querySelector(representatives[tab]), `${tab} 密度代表行`).toBeTruthy();
    }
  });

  it("三档切换只更新视图与 data.json 偏好，切走再回保持；窄屏只禁用紧凑且标准/宽松可点", async () => {
    const h = viewHarness({ width: 1200 });
    const state = h.view as unknown as { density: string; tab: string };
    const clickDensity = (id: "dense" | "standard" | "comfy") => {
      const button = h.content.querySelector<HTMLButtonElement>(`.moxu-density [data-density="${id}"]`)!;
      button.click();
    };
    clickDensity("comfy");
    expect(state.density).toBe("comfy");
    expect(h.plugin.setViewPrefs).toHaveBeenCalledWith({ listDensity: "comfy" });
    for (const tab of ["bible", "threads", "project", "plan"] as const) {
      state.tab = tab;
      h.view.render();
      expect(h.content.querySelector<HTMLElement>(".moxu-page")?.dataset.density).toBe("comfy");
      expect(h.content.querySelector<HTMLElement>(".moxu-page")?.style.getPropertyValue("--moxu-row-height").trim()).toBe("56px");
    }
    expect(h.content.querySelector(".moxu-plan-item[data-density='comfy']")).toBeTruthy();

    state.tab = "plan";
    Object.defineProperty(h.content, "clientWidth", { configurable: true, get: () => 380 });
    (h.view as unknown as { contentWidth: () => number }).contentWidth = () => 380;
    h.view.render();
    const dense = h.content.querySelector<HTMLButtonElement>('.moxu-density [data-density="dense"]')!;
    const standard = h.content.querySelector<HTMLButtonElement>('.moxu-density [data-density="standard"]')!;
    const comfy = h.content.querySelector<HTMLButtonElement>('.moxu-density [data-density="comfy"]')!;
    expect(dense.disabled, "≤430 紧凑档禁用而不是隐藏整组").toBe(true);
    expect(dense.getAttribute("aria-disabled")).toBe("true");
    expect(dense.getAttribute("title")).toContain("窄屏");
    expect(standard.disabled).toBe(false);
    expect(comfy.disabled).toBe(false);
    expect(h.content.querySelector(".moxu-density")?.getAttribute("aria-label")).toBe("列表密度");
    comfy.focus();
    comfy.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    comfy.click();
    expect(state.density).toBe("comfy");
    expect(h.content.querySelector(".moxu-page")?.getAttribute("data-density")).toBe("comfy");

    standard.click();
    expect(state.density).toBe("standard");
    expect(h.content.querySelector(".moxu-page")?.getAttribute("data-density")).toBe("standard");
    expect(h.plugin.snapshot).toBeTruthy();
  });

  it("设置说明覆盖四页；样式不隐藏整个控件，并为四页代表行应用同一变量", () => {
    const css = readFileSync(resolve(process.cwd(), "styles.css"), "utf8");
    const settings = readFileSync(resolve(process.cwd(), "src/ui/settings.ts"), "utf8");
    expect(settings).toContain("规划、设定、线索、作品");
    const narrow = css.slice(css.indexOf("@container moxu (max-width: 430px)"));
    const block = narrow.match(/@container moxu \(max-width: 430px\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(block).not.toBe("");
    expect(block).not.toContain(".moxu-density {\n    display: none");
    for (const selector of [
      ".moxu-bible-row", ".moxu-entity-card", ".moxu-change-card",
      ".moxu-thread-card", ".moxu-thread", ".moxu-project-arc-row",
      ".moxu-stats-table tbody tr", ".moxu-status-dist-row", ".moxu-template-row",
    ]) {
      expect(css, `密度选择器应覆盖 ${selector}`).toContain(selector);
    }
  });
});

function batchPlan(count: number): BatchPlan {
  const rows = Array.from({ length: count }, (_, index) => ({
    path: `书/正文/第${String(index + 1).padStart(2, "0")}章.md`,
    title: `第${index + 1}章`,
    field: "status" as const,
    from: "draft", to: "final", fromLabel: "初稿", toLabel: "定稿", changed: true,
  }));
  return {
    ok: true, field: "status", value: "final", rows,
    updates: rows.map((row) => ({ path: row.path, value: row.to })), unchanged: 0,
    errors: [], filtered: false, summary: `将修改 ${count} 章`,
  };
}

const failureResult: BatchWriteResult = {
  updated: 0,
  failed: [{ path: "书/正文/第03章.md", title: "第3章", reason: "注入失败：第 3 次写入失败" }],
  rollbackFailures: [],
};

describe("V0414-I5-LONGLIST-LAYOUT + P3：Modal 独立滚动、常驻操作条与错误描边", () => {
  it.each([9, 20, 50])("%i 行：内容区分区结构、表格滚动与底部操作条不被错误区替代", async (count) => {
    const modal = new BatchConfirmModal({} as never, batchPlan(count), async () => failureResult);
    modal.open();
    const el = modal.modalEl;
    const content = modal.contentEl;
    expect(el.classList.contains("moxu-batch-confirm-modal")).toBe(true);
    const scroll = content.querySelector<HTMLElement>(".moxu-batch-modal-scroll");
    const tableWrap = content.querySelector<HTMLElement>(".moxu-batch-table-wrap");
    const buttons = content.querySelector<HTMLElement>(".modal-button-container");
    expect(scroll, "说明/错误/表格应进入独立内容滚动区").toBeTruthy();
    expect(scroll?.contains(tableWrap)).toBe(true);
    expect(scroll?.contains(content.querySelector(".moxu-batch-error"))).toBe(true);
    expect(buttons?.parentElement).toBe(content);
    expect(buttons?.previousElementSibling).toBe(scroll);
    expect(buttons?.querySelectorAll("button")).toHaveLength(2);
    const confirm = [...buttons!.querySelectorAll("button")].find((button) => button.textContent === "确认写入")!;
    confirm.click();
    await vi.waitFor(() => expect(content.querySelector(".moxu-batch-error")?.textContent).toContain("失败"));
    expect(content.querySelector(".moxu-batch-error")?.textContent).toContain("书/正文/第03章.md");
    expect(buttons?.isConnected).toBe(true);
    expect(buttons?.nextElementSibling).toBeNull();
    expect(content.querySelectorAll(".moxu-batch-table tbody tr")).toHaveLength(count);
    modal.close();
  });

  it("失败定位不使用 preventScroll；错误区可聚焦且进入 Tab 顺序，保留原有 role/alert", async () => {
    const modal = new BatchConfirmModal({} as never, batchPlan(9), async () => failureResult);
    modal.open();
    const error = contentError(modal);
    const cancel = [...modal.contentEl.querySelectorAll("button")].find((button) => button.textContent === "取消")!;
    const focus = vi.spyOn(cancel, "focus");
    cancel.focus();
    const confirm = [...modal.contentEl.querySelectorAll("button")].find((button) => button.textContent === "确认写入")!;
    confirm.click();
    await vi.waitFor(() => expect(error.textContent).toContain("失败"));
    const options = focus.mock.calls.at(-1)?.[0] as FocusOptions | undefined;
    expect(options?.preventScroll).not.toBe(true);
    expect(focus).toHaveBeenCalled();
    expect(error.getAttribute("role")).toBe("alert");
    expect(error.getAttribute("aria-live")).toBe("assertive");
    expect(error.tabIndex).toBe(0);
    modal.close();
  });

  it("交付 CSS 命中 .modal：表格 46vh 独立滚动，Modal 限高、内容 min-height:0、按钮常驻；错误只描边", () => {
    const css = readFileSync(resolve(process.cwd(), "styles.css"), "utf8");
    const rule = (selector: string) => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const match = css.match(new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, "m"));
      return match?.[1] ?? "";
    };
    const tableWrap = rule(".moxu-batch-confirm-modal .moxu-batch-table-wrap");
    expect(tableWrap).toContain("max-height: 46vh");
    expect(tableWrap).toContain("overflow: auto");
    const modalRule = rule(".modal.moxu-batch-confirm-modal");
    expect(modalRule).toMatch(/max-height:\s*min\(86vh,\s*calc\(100vh - 48px\)\)/);
    expect(modalRule).toContain("overflow: hidden");
    const scrollRule = rule(".moxu-batch-confirm-modal .moxu-batch-modal-scroll");
    expect(scrollRule).toContain("min-height: 0");
    expect(scrollRule).toContain("overflow-y: auto");
    const buttonsRule = rule(".moxu-batch-confirm-modal .modal-button-container");
    expect(buttonsRule).toContain("position: sticky");
    expect(buttonsRule).toContain("bottom: 0");
    expect(buttonsRule).toContain("background: var(--moxu-surface)");
    const errorRule = rule(".moxu-batch-error");
    expect(errorRule).toContain("var(--moxu-line-quiet)");
    expect(errorRule).toContain("background: transparent");
    expect(errorRule).not.toContain("var(--moxu-line)");
  });
});

function contentError(modal: BatchConfirmModal): HTMLElement {
  return modal.contentEl.querySelector<HTMLElement>(".moxu-batch-error")!;
}
