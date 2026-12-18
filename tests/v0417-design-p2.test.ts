// @vitest-environment happy-dom
/** v0.4.15 设计验收三项 P2：C8 动态密度、长摘要倒挂、I5 错误区键盘可达。 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import MoxuPlugin from "../main";
import { MoxuView } from "../src/ui/view";
import { BatchConfirmModal } from "../src/ui/modals";
import { defaultVocabulary } from "../src/knowledge/vocabulary";
import type { BatchPlan, BatchWriteResult } from "../src/domain/batch";
import type { ArcRecord, ChapterRecord, EntityRecord, ForeshadowRecord, ProjectRecord } from "../src/domain/types";
import type { VaultSnapshot } from "../src/vault/repository";

const modalHost = vi.hoisted(() => {
  class DomModal {
    app: unknown;
    containerEl: HTMLElement;
    modalEl: HTMLElement;
    contentEl: HTMLElement;
    titleEl: HTMLElement;
    scope = {};
    onHistoryBack?: () => void;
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
    open() { if (!this.isOpen) { this.isOpen = true; this.onOpen(); } }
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
  return { ...actual, Modal: modalHost.DomModal, Notice: vi.fn() };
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
  proto.scrollIntoView = function () {};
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
  path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "设计 P2", dailyGoal: 1000,
};

function chapter(index: number): ChapterRecord {
  const id = String(index).padStart(2, "0");
  return {
    path: `书/正文/第${id}章.md`, title: `第${id}章`, order: index * 10, status: "draft",
    characters: [], links: [], linkedPaths: [], unresolvedLinks: [], wordCount: 100,
    body: `---\ntype: chapter\n---\n正文 ${index}`, mtime: index, size: 100,
    contentSha256: `content-${id}`, metadataSha256: `meta-${id}`,
    plannedWordCount: 1000, summary: "摘要", outline: "章纲",
  };
}

const longText = "这是一段很长的摘要。".repeat(80);
const ENTITIES: EntityRecord[] = [
  { path: "书/地点/灯塔.md", title: "灯塔", kind: "location", aliases: [], mtime: 1, links: [], summary: longText },
];
const THREADS: ForeshadowRecord[] = [
  { path: "书/伏笔/旧印.md", title: "旧印", status: "open", links: [], mtime: 1, summary: longText },
];
const ARCS: ArcRecord[] = [{ path: "书/卷弧/第一卷.md", title: "第一卷", status: "open", links: [], mtime: 1 }];

function snapshot(): VaultSnapshot {
  return {
    project: PROJECT, chapters: [chapter(1), chapter(2)], entities: ENTITIES, threads: THREADS,
    arcs: ARCS,
    changes: [{
      path: "书/变化/变化.md", title: "长摘要变化", chapter: chapter(1).path,
      characters: [], prior: [], after: longText, pressure: "", choice: "", consequence: "",
      status: "planned", mtime: 1, links: [],
    }],
    invalid: [],
  };
}

function viewHarness(initialWidth = 1200) {
  let width = initialWidth;
  const rootSplit = {};
  const leaf = { getRoot: () => rootSplit };
  const workspace = {
    rootSplit, on: vi.fn(() => ({})), getActiveFile: () => null,
    getMostRecentLeaf: () => undefined, activeLeaf: leaf,
  };
  const app = { workspace, vault: { on: vi.fn(() => ({})), getMarkdownFiles: () => [] } };
  const plugin = {
    app, snapshot: snapshot(), currentProject: PROJECT, projects: [PROJECT],
    settings: {
      overdueThreshold: 8,
      viewPrefs: { listDensity: "dense", showSessionGoal: true, sidebarTab: "write" },
      templates: {}, followActiveNote: true,
    },
    pluginData: { isBlocked: false }, reviewReceiptData: {}, knowledgeVocabulary: defaultVocabulary(),
    proofreadIgnores: new Set<string>(), sensitiveIgnored: new Set<string>(),
    repo: { displayTitle: (path: string) => path },
    todayWords: () => 0, sessionWriting: () => 0, recentWriting: () => [], todayStats: {},
    onProjectChanged: vi.fn(() => () => undefined), onWordsChanged: vi.fn(() => () => undefined),
    reloadSnapshot: vi.fn(async () => snapshot()), setViewPrefs: vi.fn(async () => undefined),
    openChapter: vi.fn(async () => true), reportError: vi.fn(), freshScan: {},
    templatePreview: () => ({ empty: true, fields: [], ignoredKeys: [] }),
    averageRecordedWriting: () => ({ average: 0, recordedDays: 0 }),
    writingStreakDays: () => 0, sessionWritingSpeed: () => ({ words: 0, elapsedMinutes: 0, wordsPerMinute: 0 }),
  } as unknown as MoxuPlugin;
  const view = new MoxuView(leaf as never, plugin);
  const content = document.createElement("main");
  content.className = "moxu-view";
  document.body.append(content);
  Object.defineProperty(content, "clientWidth", { configurable: true, get: () => width });
  Object.assign(view, {
    contentEl: content, app, leaf, tab: "plan", tabTouched: true, closed: false,
    density: "dense", renderedDensity: "dense", threadSubview: "foreshadow", threadView: "list",
  });
  (view as unknown as { isSidebarView: () => boolean }).isSidebarView = () => false;
  (view as unknown as { contentWidth: () => number }).contentWidth = () => width;
  view.render();
  return {
    view, content, plugin,
    setWidth(next: number) {
      width = next;
      (view as unknown as { syncWidth: () => void }).syncWidth();
    },
    renderTab(tab: "plan" | "bible" | "threads" | "project") {
      Object.assign(view, { tab, bibleKind: "", threadSubview: "foreshadow", threadView: "list" });
      view.render();
    },
    state() {
      return view as unknown as {
        density: string; renderedDensity: string; tab: string;
      };
    },
  };
}

function densityState(content: HTMLElement) {
  const page = content.querySelector<HTMLElement>(".moxu-page")!;
  const button = (id: string) => content.querySelector<HTMLButtonElement>(`.moxu-density [data-density="${id}"]`)!;
  return {
    pageDensity: page?.dataset.density,
    rowHeight: page?.style.getPropertyValue("--moxu-row-height").trim(),
    denseDisabled: button("dense")?.disabled,
    denseAria: button("dense")?.getAttribute("aria-disabled"),
    standardDisabled: button("standard")?.disabled,
    comfyDisabled: button("comfy")?.disabled,
    standardPressed: button("standard")?.getAttribute("aria-pressed"),
    comfyPressed: button("comfy")?.getAttribute("aria-pressed"),
  };
}

describe("V0415-C8-RESIZE：同一页不重绘也即时更新密度", () => {
  it.each(["plan", "bible", "threads", "project"] as const)("%s：1200→380→700 保留 DOM/焦点，430/431 边界正确", (tab) => {
    const h = viewHarness(1200);
    h.state().density = "dense";
    h.renderTab(tab);
    const originalPage = h.content.querySelector(".moxu-page")!;
    const dense = h.content.querySelector<HTMLButtonElement>('.moxu-density [data-density="dense"]')!;
    dense.focus();
    expect(densityState(h.content)).toMatchObject({ pageDensity: "dense", rowHeight: "32px", denseDisabled: false });

    h.setWidth(380);
    expect(h.content.querySelector(".moxu-page"), "不得整页重绘").toBe(originalPage);
    expect(densityState(h.content)).toMatchObject({
      pageDensity: "standard", rowHeight: "44px", denseDisabled: true, denseAria: "true",
      standardDisabled: false, comfyDisabled: false, standardPressed: "true",
    });
    expect(h.state().density, "用户偏好仍为 dense").toBe("dense");
    expect(document.activeElement, "焦点从即将禁用的紧凑移到标准，不落 BODY").toBe(
      h.content.querySelector<HTMLButtonElement>('.moxu-density [data-density="standard"]'),
    );

    const comfy = h.content.querySelector<HTMLButtonElement>('.moxu-density [data-density="comfy"]')!;
    comfy.click();
    h.setWidth(360);
    expect(densityState(h.content)).toMatchObject({ pageDensity: "comfy", rowHeight: "56px", denseDisabled: true });
    h.setWidth(430);
    expect(densityState(h.content)).toMatchObject({ pageDensity: "comfy", rowHeight: "56px", denseDisabled: true });
    h.setWidth(431);
    expect(densityState(h.content)).toMatchObject({ pageDensity: "comfy", rowHeight: "56px", denseDisabled: false, denseAria: null });
    h.setWidth(700);
    expect(densityState(h.content)).toMatchObject({ pageDensity: "comfy", rowHeight: "56px", denseDisabled: false });

    // 恢复 dense 偏好必须由用户显式选择；render() 会重建按钮，必须重新获取当前节点。
    h.content.querySelector<HTMLButtonElement>('.moxu-density [data-density="dense"]')!.click();
    h.setWidth(380);
    expect(densityState(h.content).pageDensity).toBe("standard");
    h.setWidth(700);
    expect(densityState(h.content)).toMatchObject({ pageDensity: "dense", rowHeight: "32px", denseDisabled: false });
    expect(h.content.scrollWidth <= h.content.clientWidth + 1, "测试宿主无横向溢出").toBe(true);
  });

  it("宽度观察器复用现有 ResizeObserver，不依赖切页 render", async () => {
    const observers: FakeObserver[] = [];
    const original = globalThis.ResizeObserver;
    let observed: Element | undefined;
    class FakeObserver {
      constructor(private cb: ResizeObserverCallback) { observers.push(this); }
      observe(target: Element) { observed = target; }
      disconnect() {}
      trigger(width: number) {
        this.cb([{ contentRect: { width } } as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
    }
    (globalThis as unknown as { ResizeObserver: typeof ResizeObserver }).ResizeObserver = FakeObserver as never;
    try {
      const h = viewHarness(1200);
      h.state().density = "dense";
      await h.view.onOpen();
      expect(observers.length).toBeGreaterThan(0);
      expect(observed).toBe(h.content);
      // 宿主完成布局后 clientWidth 已变为 380；只触发回调，不调用 setWidth/setTab/render。
      Object.defineProperty(h.content, "clientWidth", { configurable: true, get: () => 380 });
      observers.at(-1)!.trigger(380);
      expect(densityState(h.content).denseDisabled).toBe(true);
      h.view.onClose();
    } finally {
      globalThis.ResizeObserver = original;
    }
  });
});

describe("V0415-C8-LONG-TEXT：standard/comfy 同为两行，不出现宽松更矮", () => {
  it("三类长摘要共享两行截断，dense 仍一行；不限制展开详情", () => {
    const css = readFileSync(resolve(process.cwd(), "styles.css"), "utf8");
    for (const density of ["standard", "comfy"]) {
      for (const suffix of [
        ".moxu-entity-card > p",
        ".moxu-thread-summary",
        ".moxu-change-detail p",
      ]) {
        const selector = `.moxu-view .moxu-page[data-density="${density}"] ${suffix}`;
        const start = css.indexOf(selector);
        expect(start, `缺少选择器 ${selector}`).toBeGreaterThanOrEqual(0);
        const open = css.indexOf("{", start);
        const close = css.indexOf("}", open);
        const body = css.slice(open + 1, close);
        expect(body, `选择器必须有两行声明 ${selector}`).toContain("-webkit-line-clamp: 2");
        expect(body).toContain("overflow: hidden");
      }
    }
    // 不能把详情区所有段落都裁掉：只针对变化详情摘要的既有直接段落。
    expect(css).not.toMatch(/\.moxu-entity-card-detail[\s\S]{0,160}line-clamp:\s*2/);
  });

  it("真实 DOM 中三档代表样本的摘要计算样式/行数语义一致，项目页保留既有行高", () => {
    const h = viewHarness(1200);
    for (const tab of ["bible", "threads"] as const) {
      for (const density of ["dense", "standard", "comfy"] as const) {
        h.renderTab(tab);
        const state = h.state();
        state.density = density;
        state.renderedDensity = density;
        h.view.render();
        if (tab === "bible") {
          const group = h.content.querySelector<HTMLDetailsElement>(".moxu-bible-group");
          if (group && !group.open) { group.open = true; group.dispatchEvent(new Event("toggle")); }
        }
        const summary = h.content.querySelector<HTMLElement>(
          tab === "bible" ? ".moxu-entity-card > p" : ".moxu-thread-summary",
        )!;
        expect(summary.textContent).toContain("很长的摘要");
        // happy-dom 不加载 styles.css；隐藏/截断由 CSS 契约断言，这里确认数据节点随档位保留。
        expect(summary.isConnected).toBe(true);
        expect(h.content.querySelector(".moxu-page")?.getAttribute("data-density")).toBe(density);
      }
    }
    h.renderTab("project");
    for (const [density, height] of [["dense", "32px"], ["standard", "44px"], ["comfy", "56px"]] as const) {
      h.state().density = density;
      h.view.render();
      expect(h.content.querySelector<HTMLElement>(".moxu-page")?.style.getPropertyValue("--moxu-row-height").trim()).toBe(height);
    }
  });
});

function batchPlan(count: number): BatchPlan {
  const rows = Array.from({ length: count }, (_, index) => ({
    path: `书/正文/第${index + 1}章.md`, title: `第${index + 1}章`, field: "status" as const,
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
  failed: [{ path: "书/正文/第03章.md", title: "第3章", reason: "注入失败" }],
  rollbackFailures: [],
};

function tabFocusables(modal: HTMLElement): HTMLElement[] {
  return [...modal.querySelectorAll<HTMLElement>([
    "button:not([disabled])", "input:not([disabled])", "select:not([disabled])",
    "textarea:not([disabled])", "a[href]", "summary", "[tabindex]:not([tabindex='-1'])",
  ].join(","))].filter((el) => el.isConnected && el.style.display !== "none"
    && !el.closest("[hidden], [inert]") && el.getAttribute("aria-hidden") !== "true");
}

/** happy-dom 不执行浏览器原生 Tab 移动；这里只模拟“未被焦点陷阱拦截时”的默认顺序。 */
function pressTab(modal: HTMLElement, shift = false): void {
  const before = new KeyboardEvent("keydown", {
    key: "Tab", bubbles: true, cancelable: true, shiftKey: shift,
  });
  window.dispatchEvent(before);
  if (before.defaultPrevented) return;
  const items = tabFocusables(modal);
  const active = document.activeElement as HTMLElement;
  const index = items.indexOf(active);
  const next = shift
    ? items[(index - 1 + items.length) % items.length]
    : items[(index + 1) % items.length];
  next?.focus();
}

describe.each([9, 20, 50])("V0415-I5-TAB：%i 行失败错误区进入真实焦点循环", (count) => {
  it("错误区 tabindex=0，Tab/Shift+Tab 顺序为表格→错误区→取消→确认，焦点不落 BODY", async () => {
    const modal = new BatchConfirmModal({} as never, batchPlan(count), async () => failureResult);
    modal.open();
    const error = modal.contentEl.querySelector<HTMLElement>(".moxu-batch-error")!;
    const table = modal.contentEl.querySelector<HTMLElement>(".moxu-batch-table-wrap")!;
    const cancel = [...modal.contentEl.querySelectorAll("button")].find((b) => b.textContent === "取消")!;
    const confirm = [...modal.contentEl.querySelectorAll("button")].find((b) => b.textContent === "确认写入")!;
    confirm.click();
    await vi.waitFor(() => expect(error.textContent).toContain("注入失败"));
    expect(error.getAttribute("role")).toBe("alert");
    expect(error.tabIndex).toBe(0);
    cancel.focus();
    expect(document.activeElement).toBe(cancel);

    // DOM 顺序为错误区 → 表格 → 取消 → 确认；首尾由焦点陷阱循环。
    pressTab(modal.modalEl);
    expect(document.activeElement).toBe(confirm);
    pressTab(modal.modalEl);
    expect(document.activeElement).toBe(error);
    pressTab(modal.modalEl);
    expect(document.activeElement).toBe(table);
    pressTab(modal.modalEl);
    expect(document.activeElement).toBe(cancel);
    pressTab(modal.modalEl, true);
    expect(document.activeElement).toBe(table);
    pressTab(modal.modalEl, true);
    expect(document.activeElement).toBe(error);
    expect(document.activeElement?.tagName).not.toBe("BODY");
    modal.close();
  });
});

describe("V0415-I5-TAB：错误区隐藏时不占首个 Tab 停靠点", () => {
  it("未失败时顺序为表格→取消→确认，隐藏错误区不参与首尾循环", () => {
    const modal = new BatchConfirmModal({} as never, batchPlan(9), async () => failureResult);
    modal.open();
    const error = modal.contentEl.querySelector<HTMLElement>(".moxu-batch-error")!;
    const table = modal.contentEl.querySelector<HTMLElement>(".moxu-batch-table-wrap")!;
    const cancel = [...modal.contentEl.querySelectorAll("button")].find((b) => b.textContent === "取消")!;
    const confirm = [...modal.contentEl.querySelectorAll("button")].find((b) => b.textContent === "确认写入")!;
    expect(error.style.display).toBe("none");
    confirm.focus();
    pressTab(modal.modalEl);
    expect(document.activeElement).toBe(table);
    pressTab(modal.modalEl, true);
    expect(document.activeElement).toBe(confirm);
    pressTab(modal.modalEl, true);
    expect(document.activeElement).toBe(cancel);
    modal.close();
  });
});

describe("V0415-I5-TAB：失败重试成功后错误区隐藏且不残留 Tab 停靠点", () => {
  it("失败→重试成功→关闭，写入只执行两次；隐藏错误区不进入选择器", async () => {
    let attempts = 0;
    const modal = new BatchConfirmModal({} as never, batchPlan(9), async () => {
      attempts += 1;
      return attempts === 1 ? failureResult : { updated: 9, failed: [] };
    });
    modal.open();
    const error = modal.contentEl.querySelector<HTMLElement>(".moxu-batch-error")!;
    const confirm = [...modal.contentEl.querySelectorAll("button")].find((b) => b.textContent === "确认写入")!;
    confirm.click();
    await vi.waitFor(() => expect(error.style.display).not.toBe("none"));
    expect(error.tabIndex).toBe(0);
    confirm.click();
    await vi.waitFor(() => expect(modal.modalEl.isConnected).toBe(false));
    expect(attempts).toBe(2);
    expect(error.isConnected).toBe(false);
  });
});
