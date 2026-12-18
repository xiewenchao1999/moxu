// @vitest-environment happy-dom
/** I5 提交接焦、dense 伏笔摘要、430 焦点迁移与 v0.4.20 密度选择回焦回归。 */
import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import MoxuPlugin from "../main";
import { MoxuView } from "../src/ui/view";
import { BatchConfirmModal } from "../src/ui/modals";
import { defaultVocabulary } from "../src/knowledge/vocabulary";
import type { BatchPlan, BatchWriteResult } from "../src/domain/batch";
import type { ChapterRecord, ForeshadowRecord, ProjectRecord } from "../src/domain/types";
import type { Density } from "../src/ui/interaction-model";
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
      this.modalEl.tabIndex = -1;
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

vi.mock("obsidian", async (original) => ({
  ...(await original<typeof import("obsidian")>()),
  Modal: modalHost.DomModal,
  Notice: vi.fn(),
}));

beforeAll(() => {
  const win = new Window();
  for (const key of [
    "document", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLButtonElement",
    "HTMLSelectElement", "Event", "MouseEvent", "KeyboardEvent", "InputEvent", "Node",
    "requestAnimationFrame", "window", "MutationObserver",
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
  interface Options { cls?: string; text?: string; attr?: Record<string, string> }
  function make(parent: HTMLElement, tag: string, options?: Options) {
    const el = parent.ownerDocument.createElement(tag);
    if (options?.cls) el.className = options.cls;
    if (options?.text !== undefined) el.textContent = options.text;
    for (const [key, value] of Object.entries(options?.attr ?? {})) el.setAttribute(key, value);
    parent.append(el);
    return el;
  }
});

beforeEach(() => {
  document.body.replaceChildren();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const PROJECT: ProjectRecord = { path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "终验 P2", dailyGoal: 1000 };
function chapter(i: number): ChapterRecord {
  const id = String(i).padStart(2, "0");
  return {
    path: `书/正文/第${id}章.md`, title: `第${id}章`, order: i * 10, status: "draft",
    characters: [], links: [], linkedPaths: [], unresolvedLinks: [], wordCount: 100,
    body: `---\norder: ${i * 10}\n---`, mtime: i, size: 100,
    contentSha256: `c${id}`, metadataSha256: `m${id}`, summary: "摘要", outline: "章纲",
  };
}
const longSummary = "伏笔很长的摘要。".repeat(60);
function makeSnapshot(): VaultSnapshot {
  return {
    project: PROJECT, chapters: [chapter(1), chapter(2)],
    entities: [], arcs: [], changes: [], invalid: [],
    threads: [{ path: "书/伏笔/旧印.md", title: "旧印", status: "open", links: [], mtime: 1, summary: longSummary } as ForeshadowRecord],
  };
}

function viewHarness() {
  let width = 700;
  const leaf = { getRoot: () => ({}) };
  const workspace = { rootSplit: {}, on: vi.fn(() => ({})), getActiveFile: () => null, getMostRecentLeaf: () => undefined, activeLeaf: leaf };
  const app = { workspace, vault: { on: vi.fn(() => ({})), getMarkdownFiles: () => [] } };
  const plugin = {
    app, snapshot: makeSnapshot(), currentProject: PROJECT, projects: [PROJECT],
    settings: { overdueThreshold: 8, viewPrefs: { listDensity: "dense", showSessionGoal: true, sidebarTab: "write" }, templates: {}, followActiveNote: true },
    pluginData: { isBlocked: false }, reviewReceiptData: {}, knowledgeVocabulary: defaultVocabulary(),
    proofreadIgnores: new Set(), sensitiveIgnored: new Set(), repo: { displayTitle: (p: string) => p },
    todayWords: () => 0, sessionWriting: () => 0, recentWriting: () => [], todayStats: {},
    onProjectChanged: vi.fn(() => () => undefined), onWordsChanged: vi.fn(() => () => undefined),
    reloadSnapshot: vi.fn(async () => makeSnapshot()), setViewPrefs: vi.fn(async () => undefined),
    openChapter: vi.fn(async () => true), reportError: vi.fn(), freshScan: {},
    templatePreview: () => ({ empty: true, fields: [], ignoredKeys: [] }),
    averageRecordedWriting: () => ({ average: 0, recordedDays: 0 }), writingStreakDays: () => 0,
    sessionWritingSpeed: () => ({ words: 0, elapsedMinutes: 0, wordsPerMinute: 0 }),
  } as unknown as MoxuPlugin;
  const view = new MoxuView(leaf as never, plugin);
  const content = document.createElement("main");
  content.className = "moxu-view";
  document.body.append(content);
  Object.defineProperty(content, "clientWidth", { configurable: true, get: () => width });
  Object.assign(view, {
    contentEl: content, app, leaf, tab: "threads", tabTouched: true, closed: false,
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
    render(tab: "plan" | "bible" | "threads" | "project") {
      Object.assign(view, { tab, bibleKind: "", threadSubview: "foreshadow", threadView: "list" });
      view.render();
    },
  };
}

function plan(count: number): BatchPlan {
  const rows = Array.from({ length: count }, (_, i) => ({
    path: `书/正文/第${i + 1}章.md`, title: `第${i + 1}章`, field: "status" as const,
    from: "draft", to: "final", fromLabel: "初稿", toLabel: "定稿", changed: true,
  }));
  return {
    ok: true, field: "status", value: "final", rows,
    updates: rows.map((r) => ({ path: r.path, value: r.to })), unchanged: 0,
    errors: [], filtered: false, summary: `${count} 章`,
  };
}
type ActiveSnapshot = { at: number; tag: string; text: string; inModal: boolean; visible: boolean; disabled: boolean };

/** 模拟 Chrome：禁用当前持焦按钮会使其立即失焦到 BODY。 */
function installChromeDisabledBlur(ok: HTMLButtonElement): void {
  const nativeFocus = ok.focus.bind(ok);
  vi.spyOn(ok, "focus").mockImplementation((options?: FocusOptions) => nativeFocus(options));
  const originalDisabled = Object.getOwnPropertyDescriptor(HTMLButtonElement.prototype, "disabled")!;
  vi.spyOn(ok, "disabled", "set").mockImplementation((value: boolean) => {
    originalDisabled.set!.call(ok, value);
    if (value && document.activeElement === ok) ok.blur();
  });
}

function activeAt(at: number): ActiveSnapshot {
  const active = document.activeElement as HTMLElement | null;
  const rect = active?.getBoundingClientRect();
  return {
    at,
    tag: active?.tagName ?? "NONE",
    text: active?.textContent?.trim().slice(0, 24) ?? "",
    inModal: !!active?.closest(".moxu-batch-confirm-modal"),
    visible: !!active?.isConnected && active !== document.body && rect!.width >= 0 && rect!.height >= 0,
    disabled: active instanceof HTMLButtonElement && active.disabled,
  };
}

describe.each([9, 20, 50])("V0417-I5-SAVING-FOCUS-BODY：%i 行", (count) => {
  it.each(["pointer", "enter"] as const)("%s 首次与失败重试在 0/5/30/120/800ms 均保持 Modal 内有效焦点", async (mode) => {
    let attempts = 0;
    let rejectWrite!: (error: Error) => void;
    const pendingWrites: Array<{ reject: (error: Error) => void }> = [];
    const modal = new BatchConfirmModal({} as never, plan(count), () => {
      attempts += 1;
      return new Promise<BatchWriteResult>((_resolve, reject) => {
        rejectWrite = reject;
        pendingWrites.push({ reject });
      });
    });
    modal.open();
    await vi.advanceTimersByTimeAsync(850);
    const buttons = [...modal.contentEl.querySelectorAll("button")];
    const cancel = buttons.find((b) => b.textContent === "取消")!;
    const ok = buttons.find((b) => b.textContent === "确认写入")!;
    const error = modal.contentEl.querySelector<HTMLElement>(".moxu-batch-error")!;

    installChromeDisabledBlur(ok);
    const buttonOrder = [...modal.contentEl.querySelectorAll(".modal-button-container button")]
      .map((button) => button.textContent?.trim());
    expect(buttonOrder).toEqual(["取消", "确认写入"]);
    expect(modal.contentEl.querySelectorAll(".moxu-batch-table tbody tr")).toHaveLength(count);

    const activate = async () => {
      ok.focus();
      if (mode === "pointer") ok.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      else {
        ok.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        // happy-dom 不执行按钮的原生 Enter 激活；仅在未取消时模拟浏览器 click。
        ok.click();
      }
      await Promise.resolve();
    };
    const sampleWhilePending = async () => {
      const samples: ActiveSnapshot[] = [];
      let elapsed = 0;
      for (const at of [0, 5, 30, 120, 800]) {
        if (at > elapsed) {
          await vi.advanceTimersByTimeAsync(at - elapsed);
          elapsed = at;
        }
        samples.push(activeAt(at));
      }
      return samples;
    };

    await activate();
    const first = await sampleWhilePending();
    expect(first.every((s) => s.inModal && !s.disabled && s.tag !== "BODY"), JSON.stringify(first)).toBe(true);
    expect(first.at(-1)?.text).toBe("取消");
    rejectWrite(new Error("首次慢写入失败"));
    await vi.waitFor(() => expect(error.style.display).not.toBe("none"));
    await vi.advanceTimersByTimeAsync(850);
    expect(document.activeElement).toBe(cancel);

    // 失败后真实鼠标/Enter 重试：先让 ok 重新持焦，再走同一激活路径。
    await activate();
    const retry = await sampleWhilePending();
    expect(retry.every((s) => s.inModal && !s.disabled && s.tag !== "BODY"), JSON.stringify(retry)).toBe(true);
    expect(retry.at(-1)?.text).toBe("取消");
    rejectWrite(new Error("重试慢写入失败"));
    await vi.waitFor(() => expect(error.textContent).toContain("重试慢写入失败"));
    expect(attempts).toBe(2);
    expect(document.activeElement).toBe(cancel);
    expect([...modal.contentEl.querySelectorAll(".modal-button-container button")]
      .map((button) => button.textContent?.trim())).toEqual(buttonOrder);
    expect(modal.contentEl.querySelectorAll(".moxu-batch-table tbody tr")).toHaveLength(count);
    modal.close();
  });

  it("慢写入成功返回后关闭并回到有效触发入口，等待期焦点保持取消", async () => {
    const trigger = document.createElement("button");
    trigger.textContent = "多选";
    document.body.append(trigger);
    const modal = new BatchConfirmModal({} as never, plan(count), async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 800));
      return { updated: count, failed: [] };
    }, { triggerElement: trigger });
    modal.open();
    const ok = [...modal.contentEl.querySelectorAll("button")].find((b) => b.textContent === "确认写入")!;
    installChromeDisabledBlur(ok);
    ok.focus();
    ok.click();
    await vi.advanceTimersByTimeAsync(120);
    expect(document.activeElement?.textContent?.trim()).toBe("取消");
    await vi.advanceTimersByTimeAsync(680);
    await vi.waitFor(() => expect(modal.modalEl.isConnected).toBe(false));
    expect(document.activeElement).toBe(trigger);
  });
});

describe("V0417-C8-DENSE-THREAD-SUMMARY：dense 保留一行，其他 meta 继续隐藏", () => {
  it("列表与看板选择器均从隐藏组移出并进入单行规则；standard/comfy 保持两行", () => {
    const css = readFileSync(resolve(process.cwd(), "styles.css"), "utf8");
    const denseSummary = ".moxu-view .moxu-page[data-density=\"dense\"] .moxu-thread-summary";
    const start = css.indexOf(denseSummary);
    expect(start).toBeGreaterThanOrEqual(0);
    const open = css.indexOf("{", start);
    const body = css.slice(open + 1, css.indexOf("}", open));
    expect(body).toContain("-webkit-line-clamp: 1");
    expect(body).toContain("display: -webkit-box");
    const hiddenGroupStart = css.indexOf('.moxu-view .moxu-page[data-density="dense"] .moxu-change-source');
    const hiddenGroupEnd = css.indexOf("}", hiddenGroupStart);
    const hiddenGroup = css.slice(hiddenGroupStart, hiddenGroupEnd);
    expect(hiddenGroup).not.toContain(".moxu-thread-summary");
    expect(hiddenGroup).toContain(".moxu-thread-card-meta");
    expect(hiddenGroup).toContain(".moxu-thread-chain");
    for (const density of ["standard", "comfy"]) {
      const selector = `.moxu-view .moxu-page[data-density="${density}"] .moxu-thread-summary`;
      const at = css.indexOf(selector);
      const b = css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
      expect(b).toContain("-webkit-line-clamp: 2");
    }
  });

  it.each([
    ["pointer", "dark"], ["pointer", "light"], ["keyboard", "dark"], ["keyboard", "light"],
  ] as const)("四页 %s/%s 真实持焦前置：先迁焦再禁用 dense，700→380→430→431→700 不落 BODY", (mode, theme) => {
    document.body.classList.toggle("theme-dark", theme === "dark");
    document.body.classList.toggle("theme-light", theme === "light");
    const h = viewHarness();
    for (const tab of ["plan", "bible", "threads", "project"] as const) {
      h.render(tab);
      const page = h.content.querySelector(".moxu-page")!;
      const dense = h.content.querySelector<HTMLButtonElement>('.moxu-density [data-density="dense"]')!;
      const standard = h.content.querySelector<HTMLButtonElement>('.moxu-density [data-density="standard"]')!;
      const events: string[] = [];
      const originalDisabled = Object.getOwnPropertyDescriptor(HTMLButtonElement.prototype, "disabled")!;
      // Chromium/Obsidian：禁用当前持焦按钮会立即失焦到 BODY。旧顺序因此无法在禁用后认出 dense。
      vi.spyOn(dense, "disabled", "set").mockImplementation((value: boolean) => {
        originalDisabled.set!.call(dense, value);
        if (value) {
          events.push("disable-dense");
          if (document.activeElement === dense) {
            dense.blur();
            // happy-dom 的 blur 不一定改变 activeElement；显式补齐 Chromium 的 BODY 落点。
            document.body.tabIndex = -1;
            document.body.focus();
          }
        }
      });
      const nativeStandardFocus = standard.focus.bind(standard);
      vi.spyOn(standard, "focus").mockImplementation((options?: FocusOptions) => {
        events.push("focus-standard");
        nativeStandardFocus(options);
      });

      if (mode === "pointer") {
        dense.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
        dense.focus();
      } else {
        dense.focus();
        // happy-dom 不执行 Enter 的原生 click；这里只建立键盘持焦前置，避免点击 dense 自身触发无关重绘。
        dense.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      }
      expect(document.activeElement, `${tab}/${mode} resize 前必须真实持焦`).toBe(dense);
      h.setWidth(380);
      expect(h.content.querySelector(".moxu-page")).toBe(page);
      expect(page.getAttribute("data-density")).toBe("standard");
      expect((page as HTMLElement).style.getPropertyValue("--moxu-row-height").trim()).toBe("44px");
      expect(dense.disabled).toBe(true);
      expect(document.activeElement, `${tab}/${mode} 380 焦点`).toBe(standard);
      expect(events.slice(0, 2), "必须先迁焦再禁用，不能先 blur 后补救").toEqual(["focus-standard", "disable-dense"]);
      h.setWidth(430);
      expect(dense.disabled).toBe(true);
      expect(document.activeElement).toBe(standard);
      h.setWidth(431);
      expect(dense.disabled).toBe(false);
      expect(document.activeElement).toBe(standard);
      h.setWidth(700);
      expect(h.content.querySelector(".moxu-page")).toBe(page);
      expect(page.getAttribute("data-density")).toBe("dense");
      expect((page as HTMLElement).style.getPropertyValue("--moxu-row-height").trim()).toBe("32px");
      expect(document.activeElement).toBe(standard);
    }
  });

  it("搜索框等其他控件持焦时，跨 430 不抢焦", () => {
    const h = viewHarness();
    h.render("threads");
    const other = h.content.querySelector<HTMLElement>("input[type='search'], .moxu-tab")!;
    expect(other).toBeTruthy();
    other.focus();
    expect(document.activeElement).toBe(other);
    h.setWidth(380);
    expect(document.activeElement).toBe(other);
    h.setWidth(700);
    expect(document.activeElement).toBe(other);
  });
});

/** 浏览器移除持焦节点后焦点落 BODY；happy-dom 本身仍可能保留已断开节点，需要显式补齐。 */
function installBodyFocusOnDisconnect(): void {
  const originalReplaceChildren = HTMLElement.prototype.replaceChildren;
  vi.spyOn(HTMLElement.prototype, "replaceChildren").mockImplementation(function (
    this: HTMLElement,
    ...nodes: Array<Node | string>
  ) {
    const active = document.activeElement;
    const losesFocus = active instanceof HTMLElement && active !== document.body
      && active !== document.documentElement && this.contains(active);
    const result = originalReplaceChildren.apply(this, nodes);
    if (losesFocus && !active.isConnected) {
      active.blur();
      document.body.tabIndex = -1;
      document.body.focus();
    }
    return result;
  });
}

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])", "input:not([disabled])", "select:not([disabled])",
  "textarea:not([disabled])", "a[href]", "[tabindex]:not([tabindex='-1'])",
].join(",");

function tabStops(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)]
    .filter((element) => !element.hasAttribute("hidden") && !element.closest("[hidden], [inert]")
      && element.tabIndex >= 0);
}

/** happy-dom 不执行原生 Tab；未被拦截时按 DOM 顺序移动到相邻 tab stop。 */
function pressTab(root: HTMLElement, shift = false): HTMLElement {
  const event = new KeyboardEvent("keydown", { key: "Tab", shiftKey: shift, bubbles: true, cancelable: true });
  document.activeElement?.dispatchEvent(event);
  if (!event.defaultPrevented) {
    const stops = tabStops(root);
    const index = stops.indexOf(document.activeElement as HTMLElement);
    const next = stops.length ? stops[(index + (shift ? -1 : 1) + stops.length) % stops.length]! : undefined;
    next?.focus();
    return next!;
  }
  return document.activeElement as HTMLElement;
}

describe("V0419-C8-DENSITY-SELECTION-FOCUS-BODY：选择后新同档按钮持续持焦", () => {
  it.each([
    ["plan", "dark", 700, "mouse"], ["plan", "dark", 700, "enter"],
    ["plan", "dark", 380, "mouse"], ["plan", "dark", 380, "enter"],
    ["plan", "light", 700, "mouse"], ["plan", "light", 700, "enter"],
    ["plan", "light", 380, "mouse"], ["plan", "light", 380, "enter"],
    ["bible", "dark", 700, "mouse"], ["bible", "dark", 700, "enter"],
    ["bible", "dark", 380, "mouse"], ["bible", "dark", 380, "enter"],
    ["bible", "light", 700, "mouse"], ["bible", "light", 700, "enter"],
    ["bible", "light", 380, "mouse"], ["bible", "light", 380, "enter"],
    ["threads", "dark", 700, "mouse"], ["threads", "dark", 700, "enter"],
    ["threads", "dark", 380, "mouse"], ["threads", "dark", 380, "enter"],
    ["threads", "light", 700, "mouse"], ["threads", "light", 700, "enter"],
    ["threads", "light", 380, "mouse"], ["threads", "light", 380, "enter"],
    ["project", "dark", 700, "mouse"], ["project", "dark", 700, "enter"],
    ["project", "dark", 380, "mouse"], ["project", "dark", 380, "enter"],
    ["project", "light", 700, "mouse"], ["project", "light", 700, "enter"],
    ["project", "light", 380, "mouse"], ["project", "light", 380, "enter"],
  ] as const)("%s/%s/%ipx/%s：0/30/120/800ms 不落 BODY，Tab/Shift+Tab 相邻顺序合理", async (tab, theme, width, mode) => {
    document.body.classList.toggle("theme-dark", theme === "dark");
    document.body.classList.toggle("theme-light", theme === "light");
    const h = viewHarness();
    Object.defineProperty(h.content, "clientWidth", { configurable: true, get: () => width });
    (h.view as unknown as { contentWidth: () => number }).contentWidth = () => width;
    h.render(tab);
    const from = width <= 430 ? "standard" : "dense";
    const to = width <= 430 ? "comfy" : "standard";
    (h.view as unknown as { density: Density }).density = from;
    h.render(tab);
    installBodyFocusOnDisconnect();

    const menu = h.content.querySelector<HTMLDetailsElement>(".moxu-toolbar-menu");
    if (menu) menu.open = true;
    const before = h.content.querySelector<HTMLButtonElement>(`.moxu-density [data-density="${to}"]`)!;
    expect(before.disabled).toBe(false);
    before.focus();
    expect(document.activeElement).toBe(before);
    before.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    if (mode === "mouse") {
      before.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
      before.click();
    } else {
      before.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      // happy-dom 不执行按钮的原生 Enter 激活；只模拟浏览器随后产生的 click。
      before.click();
    }
    const after = h.content.querySelector<HTMLButtonElement>(`.moxu-density [data-density="${to}"]`)!;
    expect(after).toBeTruthy();
    expect(after).not.toBe(before);
    expect(after.getAttribute("aria-pressed")).toBe("true");
    expect(h.content.querySelector<HTMLElement>(".moxu-page")?.dataset.density).toBe(to);

    let elapsed = 0;
    for (const delay of [0, 30, 120, 800]) {
      if (delay > elapsed) {
        await vi.advanceTimersByTimeAsync(delay - elapsed);
        elapsed = delay;
      }
      expect(document.activeElement, `${tab}/${theme}/${width}/${mode} ${delay}ms`).toBe(after);
      expect(document.activeElement?.tagName).not.toBe("BODY");
    }

    const stops = tabStops(h.content);
    const index = stops.indexOf(after);
    expect(index).toBeGreaterThanOrEqual(0);
    const at = (offset: number) => stops[(index + offset + stops.length) % stops.length];
    const forward1 = pressTab(h.content);
    expect(forward1).toBe(at(1));
    const forward2 = pressTab(h.content);
    expect(forward2).toBe(at(2));
    const backward1 = pressTab(h.content, true);
    expect(backward1).toBe(forward1);
    const backward2 = pressTab(h.content, true);
    expect(backward2).toBe(after);
    for (const current of [forward1, forward2, backward1, backward2]) {
      expect(current.tagName).not.toBe("BODY");
      expect(current.isConnected).toBe(true);
    }
    expect(h.plugin.setViewPrefs).toHaveBeenCalledWith({ listDensity: to });
    expect(h.content.querySelectorAll(".moxu-density")).toHaveLength(1);
  });

  it("搜索框持焦时程序化选择密度，由既有输入恢复接焦，不抢回密度组", () => {
    const h = viewHarness();
    h.render("plan");
    installBodyFocusOnDisconnect();
    const search = h.content.querySelector<HTMLInputElement>(".moxu-search")!;
    search.focus();
    expect(document.activeElement).toBe(search);
    // 程序化 click 不改变当前焦点，用于验证 hadFocus=false 时不无条件抢回密度组。
    h.content.querySelector<HTMLButtonElement>('.moxu-density [data-density="comfy"]')!
      .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    const nextSearch = h.content.querySelector<HTMLInputElement>(".moxu-search")!;
    expect(nextSearch).not.toBe(search);
    expect(h.content.querySelector<HTMLElement>(".moxu-page")?.dataset.density).toBe("comfy");
    expect(document.activeElement).toBe(nextSearch);
  });

  it("搜索框输入重绘后仍由既有搜索恢复逻辑接焦", async () => {
    const h = viewHarness();
    h.render("plan");
    const search = h.content.querySelector<HTMLInputElement>(".moxu-search")!;
    search.focus();
    search.dispatchEvent(new InputEvent("input", { bubbles: true, data: "第", inputType: "insertText" }));
    const next = h.content.querySelector<HTMLInputElement>(".moxu-search")!;
    await Promise.resolve();
    expect(document.activeElement).toBe(next);
    expect(next).not.toBe(search);
  });
});
