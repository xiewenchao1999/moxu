// @vitest-environment happy-dom
/** V0413-I5-FOCUS：真实规划视图、批量 Modal、失败原因与四时点焦点回归。 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Notice } from "obsidian";
import MoxuPlugin from "../main";
import { MoxuView } from "../src/ui/view";
import { BatchConfirmModal } from "../src/ui/modals";
import { NovelRepository } from "../src/vault/repository";
import { sha256Hex } from "../src/knowledge/sha256";
import { defaultVocabulary } from "../src/knowledge/vocabulary";
import type { BatchPlan, BatchWriteResult } from "../src/domain/batch";
import type { ChapterRecord, ProjectRecord } from "../src/domain/types";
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
    private closed = false;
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
    open() {
      this.isOpen = true;
      this.closed = false;
      this.onOpen();
    }
    close() {
      if (!this.isOpen || this.closed) return;
      this.closed = true;
      this.isOpen = false;
      this.onClose();
      this.containerEl.remove();
      if (document.activeElement === document.body) (document.activeElement as HTMLElement).blur?.();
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
  interface CreateOptions { cls?: string; text?: string; value?: string; attr?: Record<string, string> }
  function createEl(this: HTMLElement, tag: string, options?: CreateOptions) {
    const el = this.ownerDocument.createElement(tag);
    if (options?.cls) el.className = options.cls;
    if (options?.text !== undefined) el.textContent = options.text;
    if (options?.value !== undefined && "value" in el) (el as HTMLInputElement).value = options.value;
    for (const [key, value] of Object.entries(options?.attr ?? {})) el.setAttribute(key, value);
    this.append(el);
    if (tag === "option" && options?.attr && "selected" in options.attr) (el as HTMLOptionElement).selected = true;
    return el;
  }
});

beforeEach(() => {
  document.body.replaceChildren();
  vi.mocked(Notice).mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const PROJECT: ProjectRecord = {
  path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "I5 焦点", dailyGoal: 1000,
};

function chapter(index: number): ChapterRecord {
  const id = String(index).padStart(2, "0");
  const raw = `---\ntype: chapter\ntitle: 批测章${id}\norder: ${index}\nstatus: draft\n---\n正文 ${index}\n`;
  return {
    path: `书/正文/批测章${id}.md`,
    title: `批测章${id}`,
    order: index,
    status: "draft",
    characters: [], links: [], linkedPaths: [], unresolvedLinks: [],
    wordCount: 10, body: raw, mtime: index, size: raw.length,
    contentSha256: `content-${id}`, metadataSha256: `meta-${id}`,
  };
}

function snapshot(chapters: ChapterRecord[]): VaultSnapshot {
  return { project: PROJECT, chapters, entities: [], threads: [], arcs: [], changes: [], invalid: [] };
}

function exactButton(root: ParentNode, text: string): HTMLButtonElement {
  const button = [...root.querySelectorAll("button")].find((item) => item.textContent?.trim() === text);
  if (!button) throw new Error(`找不到按钮：${text}`);
  return button;
}

function flushTurns(turns = 8): Promise<void> {
  return (async () => {
    for (let index = 0; index < turns; index += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  })();
}

async function sampleFocus(started: number, expected: () => Element | null, label: string) {
  const samples: Array<{ delay: number; tag: string; text: string; modal: boolean }> = [];
  for (const delay of [0, 30, 120, 800]) {
    const remaining = delay - (Date.now() - started);
    if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
    const active = document.activeElement as HTMLElement | null;
    samples.push({
      delay,
      tag: active?.tagName ?? "NONE",
      text: active?.textContent?.trim().slice(0, 60) ?? "",
      modal: !!active?.closest(".modal-container"),
    });
    expect(active?.tagName, `${label} ${delay}ms 不得落 BODY`).not.toBe("BODY");
    expect(active?.tagName, `${label} ${delay}ms 不得丢失活动元素`).not.toBe("HTML");
    if (expected()) expect(active, `${label} ${delay}ms 应在指定操作上`).toBe(expected());
  }
  return samples;
}

interface ViewHarness {
  view: MoxuView;
  plugin: MoxuPlugin;
  content: HTMLElement;
  batch: () => HTMLElement;
  selectedPaths: () => string[];
  statusValue: () => string;
  apply: () => HTMLButtonElement;
  toggle: () => HTMLButtonElement;
}

function viewHarness(result: () => Promise<BatchWriteResult>): ViewHarness {
  const chapters = Array.from({ length: 5 }, (_, index) => chapter(index + 1));
  let current = snapshot(chapters);
  const leaf = { getRoot: () => ({}) };
  const app = {
    workspace: {
      activeLeaf: leaf,
      rootSplit: {},
      on: vi.fn(() => ({})),
      getActiveFile: () => null,
      getMostRecentLeaf: () => undefined,
    },
    vault: {
      on: vi.fn(() => ({})),
      getMarkdownFiles: () => current.chapters.map((item) => ({ path: item.path })),
      cachedRead: vi.fn(async () => ""),
    },
  };
  const plugin = {
    app,
    snapshot: current,
    currentProject: PROJECT,
    projects: [PROJECT],
    settings: {
      overdueThreshold: 8,
      viewPrefs: { listDensity: "standard", showSessionGoal: true },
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
    reloadSnapshot: vi.fn(async () => current),
    batchUpdateChapters: vi.fn(async () => {
      const next = await result();
      current = snapshot(current.chapters.map((item) => ({ ...item })));
      (plugin as unknown as { snapshot: VaultSnapshot }).snapshot = current;
      return next;
    }),
    openChapter: vi.fn(),
    reportError: vi.fn(),
    freshScan: {},
  } as unknown as MoxuPlugin;
  const view = new MoxuView(leaf as never, plugin);
  const content = document.createElement("main");
  content.className = "moxu-view";
  document.body.append(content);
  Object.defineProperty(content, "clientWidth", { configurable: true, get: () => 1600 });
  Object.assign(view, { contentEl: content, app, leaf, tab: "plan", tabTouched: true });
  (view as unknown as { isSidebarView: () => boolean }).isSidebarView = () => false;
  (view as unknown as { contentWidth: () => number }).contentWidth = () => 1600;
  view.render();
  const state = view as unknown as { selectedPaths: Set<string>; batchStatusValue: string };
  state.selectedPaths = new Set(chapters.map((item) => item.path));
  (view as unknown as { multiSelect: boolean }).multiSelect = true;
  (view as unknown as { outlineQuery: string }).outlineQuery = "批测章";
  view.render();
  return {
    view, plugin, content,
    batch: () => content.querySelector<HTMLElement>(".moxu-batch-bar")!,
    selectedPaths: () => [...state.selectedPaths],
    statusValue: () => content.querySelector<HTMLSelectElement>('select[aria-label="批量设置状态"]')?.value ?? "",
    apply: () => exactButton(content, "应用到已选"),
    toggle: () => exactButton(content, "退出多选"),
  };
}

interface RealBatchFile {
  path: string;
  basename: string;
  extension: string;
  raw: string;
  stat: { mtime: number; ctime: number; size: number };
}

/** 把视图夹具的 5 章接到真实仓库写入链；只在第 3 个公共 updateProperty 入口注入失败。 */
function attachRealThirdWriteFailure(h: ViewHarness) {
  const files: RealBatchFile[] = [];
  const byPath = new Map<string, RealBatchFile>();
  const snapshot = h.plugin.snapshot!;
  for (const chapter of snapshot.chapters) {
    const raw = chapter.body;
    const file: RealBatchFile = {
      path: chapter.path,
      basename: chapter.title,
      extension: "md",
      raw,
      stat: { mtime: chapter.mtime, ctime: 1, size: raw.length },
    };
    files.push(file);
    byPath.set(file.path, file);
    chapter.contentSha256 = sha256Hex(raw);
  }
  const vault = h.plugin.app.vault as unknown as Record<string, unknown>;
  Object.assign(vault, {
    getFileByPath: (path: string) => byPath.get(path),
    getAbstractFileByPath: (path: string) => byPath.get(path),
    getMarkdownFiles: () => files,
    read: async (file: RealBatchFile) => file.raw,
    readBinary: async (file: RealBatchFile) => new TextEncoder().encode(file.raw).buffer,
    process: async (file: RealBatchFile, transform: (raw: string) => string) => {
      const next = transform(file.raw);
      file.raw = next;
      file.stat.mtime += 1;
      file.stat.size = next.length;
      return next;
    },
    adapter: { getFullPath: (path: string) => path },
  });
  Object.assign(h.plugin.app, { metadataCache: { getFileCache: () => null, getFirstLinkpathDest: () => undefined } });
  const repo = new NovelRepository(h.plugin.app);
  const updateProperty = repo.updateProperty.bind(repo);
  let calls = 0;
  vi.spyOn(repo, "updateProperty").mockImplementation(async (...args) => {
    calls += 1;
    if (calls === 3) throw new Error("注入：第3个真实 updateProperty 目标失败");
    await updateProperty(...args);
  });
  Object.assign(h.plugin, {
    repo,
    requireProject: () => PROJECT,
    notifyProjectChanged: vi.fn(),
  });
  Object.assign(h.plugin, {
    batchUpdateChapters: MoxuPlugin.prototype.batchUpdateChapters.bind(h.plugin),
  });
  const before = new Map(files.map((file) => [file.path, sha256Hex(file.raw)]));
  return {
    files,
    changed: () => files.filter((file) => sha256Hex(file.raw) !== before.get(file.path)).map((file) => file.path),
  };
}

function failure(overrides: Partial<BatchWriteResult> = {}): BatchWriteResult {
  return {
    updated: 0,
    failed: [{
      path: "书/正文/批测章03.md",
      title: "批测章03",
      reason: "注入：第3个 updateProperty 目标失败；本批已停止并恢复全部已尝试文件的原始字节。",
    }],
    rollbackFailures: [],
    ...overrides,
  };
}

async function openFailedBatch(h: ViewHarness, result?: BatchWriteResult) {
  h.content.querySelector<HTMLSelectElement>('select[aria-label="批量设置状态"]')!.value = "final";
  h.content.querySelector<HTMLSelectElement>('select[aria-label="批量设置状态"]')!.dispatchEvent(new Event("change", { bubbles: true }));
  const apply = h.apply();
  apply.focus();
  const before = {
    summary: h.batch().querySelector(".moxu-batch-summary")?.textContent,
    rows: h.content.querySelectorAll(".moxu-plan-item").length,
    selection: h.selectedPaths(),
    buttons: [...h.batch().querySelectorAll("button")].map((button) => ({
      text: button.textContent,
      cls: button.className,
    })),
  };
  apply.click();
  await vi.waitFor(() => expect(document.querySelector(".modal-container .modal")).toBeTruthy());
  const modal = document.querySelector<HTMLElement>(".modal-container .modal")!;
  await vi.waitFor(() => expect(document.activeElement?.textContent?.trim()).toBe("确认写入"));
  const buttons = [...modal.querySelectorAll<HTMLButtonElement>(".modal-button-container button")];
  expect(buttons.map((button) => button.textContent?.trim())).toEqual(["取消", "确认写入"]);
  const geometry = buttons.map((button) => {
    const rect = button.getBoundingClientRect();
    return { text: button.textContent?.trim(), order: buttons.indexOf(button), width: rect.width, x: rect.x };
  });
  exactButton(modal, "确认写入").click();
  await vi.waitFor(() => {
    const alert = modal.querySelector('[role="alert"].moxu-batch-error');
    if (alert?.textContent?.includes("失败")) return;
    // 旧版会关闭弹窗并只发普通 Notice；等到关闭完成后让后续 alert 断言给出反证。
    if (!modal.isConnected && !document.querySelector(".modal-container .modal")) return;
    throw new Error("等待批量失败结果或旧版关闭");
  });
  await flushTurns();
  return { modal, buttons, geometry, before, result, triggerApply: apply };
}

describe("V0413-I5 批量写入失败：保留 Modal、alert 与选择", () => {
  it("第 3 个目标失败：原因/完整路径可见，30/120/800ms 焦点在取消，选择与批量条不丢", async () => {
    const h = viewHarness(async () => failure());
    const { modal, geometry, before } = await openFailedBatch(h);
    expect(modal.isConnected, "I5：失败后错误 Modal 不应直接关闭").toBe(true);
    const alert = modal.querySelector<HTMLElement>('[role="alert"]')!;
    expect(alert, "I5：失败原因必须有 role=alert 或等价可访问语义").toBeTruthy();
    expect(alert.getAttribute("aria-live")).toBe("assertive");
    expect(alert.tabIndex).toBe(-1);
    expect(alert.textContent).toContain("书/正文/批测章03.md");
    expect(alert.textContent).toContain("注入：第3个 updateProperty 目标失败");
    expect(alert.textContent).toContain("恢复全部已尝试文件");
    expect(alert.textContent).toContain("已确认成功 0 章");
    expect(modal.isConnected).toBe(true);
    expect(h.selectedPaths()).toEqual(before.selection);
    expect(h.content.querySelectorAll(".moxu-plan-item")).toHaveLength(5);
    expect(h.batch().querySelector(".moxu-batch-summary")?.textContent).toBe(before.summary);
    expect(h.statusValue()).toBe("final");
    expect([...h.batch().querySelectorAll("button")].map((button) => ({ text: button.textContent, cls: button.className })))
      .toEqual(before.buttons);
    expect(geometry.map((item) => item.text)).toEqual(["取消", "确认写入"]);
    // happy-dom 不实现布局，不能伪造真实宽度；只固定顺序与样式类，真机另测像素。
    expect(geometry[1].order).toBeGreaterThan(geometry[0].order);
    const cancel = exactButton(modal, "取消");
    expect(document.activeElement?.tagName, "失败后焦点不得落 BODY").not.toBe("BODY");
    const started = Date.now();
    await sampleFocus(started, () => cancel, "失败保留 Modal");
    expect(Notice).not.toHaveBeenCalled();
    expect(h.plugin.batchUpdateChapters).toHaveBeenCalledTimes(1);
  });

  it("端到端：真实插件事务第 3 次写入失败后，视图显示真实路径/原因且 5 章零差异", async () => {
    const h = viewHarness(async () => ({ updated: 0, failed: [] }));
    const real = attachRealThirdWriteFailure(h);
    const { modal } = await openFailedBatch(h);
    const alert = modal.querySelector<HTMLElement>('[role="alert"].moxu-batch-error')!;
    expect(alert.textContent).toContain("书/正文/批测章03.md");
    expect(alert.textContent).toContain("第3个真实 updateProperty 目标失败");
    expect(alert.textContent).toContain("恢复全部已尝试文件");
    expect(real.changed()).toEqual([]);
    expect(h.selectedPaths()).toHaveLength(5);
    expect(document.activeElement?.textContent?.trim()).toBe("取消");
  });

  it("回滚失败/未知外部修改：逐条显示路径与原因，允许人工关闭，不自动重试", async () => {
    const result = failure({
      failed: [{
        path: "书/正文/批测章03.md", title: "批测章03", reason: "第 3 次写入失败",
      }],
      rollbackFailures: [{
        path: "书/正文/批测章02.md",
        title: "批测章02",
        reason: "回滚失败：文件在本批写入后又出现无法确认的外部修改；为避免覆盖新内容，未自动恢复。",
      }],
    });
    const h = viewHarness(async () => result);
    const { modal } = await openFailedBatch(h, result);
    const alert = modal.querySelector<HTMLElement>('[role="alert"].moxu-batch-error')!;
    expect(alert.textContent).toContain("部分文件未能确认恢复");
    expect(alert.textContent).toContain("书/正文/批测章02.md");
    expect(alert.textContent).toContain("外部修改");
    expect(alert.textContent).toContain("请从备份/原文人工核对");
    expect(h.plugin.batchUpdateChapters).toHaveBeenCalledTimes(1);
    exactButton(modal, "取消").click();
    await vi.waitFor(() => expect(document.querySelector(".moxu-batch-confirm-modal")).toBeNull());
    expect(document.activeElement).toBe(h.apply());
    expect(h.selectedPaths()).toHaveLength(5);
  });

  it("只读/坏 YAML 等预检失败与异常拒绝都显示明确原因，不写成部分成功", async () => {
    for (const mode of ["readonly", "bad-yaml", "reject"] as const) {
      document.body.replaceChildren();
      const h = viewHarness(async () => {
        if (mode === "readonly") {
          return failure({
            failed: [{ path: "书/正文/批测章03.md", title: "批测章03", reason: "不可写或权限不足（EACCES）；整批未写入。" }],
          });
        }
        if (mode === "bad-yaml") {
          return failure({
            failed: [{ path: "书/正文/批测章03.md", title: "批测章03", reason: "YAML 解析失败：第 4 行存在未闭合标量；整批未写入。" }],
          });
        }
        throw new Error("刷新快照失败：无法读取最新状态");
      });
      const { modal } = await openFailedBatch(h);
      const text = modal.querySelector('[role="alert"].moxu-batch-error')?.textContent ?? "";
      if (mode === "readonly") expect(text).toMatch(/EACCES|权限/);
      if (mode === "bad-yaml") expect(text).toContain("YAML 解析失败");
      if (mode === "reject") expect(text).toContain("刷新快照失败");
      expect(text).not.toContain("已更新 5 章");
      expect(h.selectedPaths()).toHaveLength(5);
      exactButton(modal, "取消").click();
      await flushTurns();
    }
  });
});

describe("V0413-I5 Esc/关闭后焦点与稳定锚点", () => {
  it("失败后 Esc 关闭回新批量“应用到已选”，0/30/120/800ms 不落 BODY", async () => {
    const h = viewHarness(async () => failure());
    const { modal } = await openFailedBatch(h);
    const apply = h.apply();
    const started = Date.now();
    setTimeout(() => h.view.render(), 350);
    modal.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    // guardDraftClose 的 window 捕获监听优先于冒泡；直接发到 window 以还原宿主捕获链。
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(document.querySelector(".moxu-batch-confirm-modal")).toBeNull());
    await sampleFocus(started, () => h.content.querySelector(".moxu-batch-apply"), "Esc 关闭");
    expect(apply.isConnected).toBe(false);
    expect(h.selectedPaths()).toHaveLength(5);
    expect(h.statusValue()).toBe("final");
  });

  it("X/遮罩与取消共用关闭补焦；原触发节点断开时回新批量条，而不是旧节点/BODY", async () => {
    for (const closeMode of ["cancel", "x", "backdrop"] as const) {
      document.body.replaceChildren();
      const h = viewHarness(async () => failure());
      const { modal, triggerApply: oldApply } = await openFailedBatch(h);
      // 每次失败结果都会刷新底层视图；三个关闭入口都必须处理已断开的旧触发节点。
      expect(oldApply.isConnected).toBe(false);
      if (closeMode === "cancel") exactButton(modal, "取消").click();
      else if (closeMode === "x") {
        const close = document.createElement("button");
        close.className = "modal-close-button";
        modal.append(close);
        close.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      } else {
        const bg = document.createElement("div");
        bg.className = "modal-bg";
        modal.parentElement!.prepend(bg);
        bg.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      }
      await vi.waitFor(() => expect(document.querySelector(".moxu-batch-confirm-modal")).toBeNull());
      const currentApply = h.apply();
      expect(currentApply).not.toBe(oldApply);
      expect(currentApply.isConnected).toBe(true);
      await flushTurns();
      expect(document.activeElement).toBe(currentApply);
      expect(document.activeElement?.tagName).not.toBe("BODY");
    }
  });

  it("成功路径仍清空多选并关闭；未变化目标的提示路径不会误关失败现场", async () => {
    const h = viewHarness(async () => ({ updated: 5, failed: [] }));
    h.content.querySelector<HTMLSelectElement>('select[aria-label="批量设置状态"]')!.value = "final";
    h.apply().click();
    const modal = await vi.waitFor(() => {
      const found = document.querySelector<HTMLElement>(".modal-container .modal");
      if (!found) throw new Error("等待 Modal");
      return found;
    });
    exactButton(modal, "确认写入").click();
    await vi.waitFor(() => expect(document.querySelector(".modal-container .modal")).toBeNull());
    expect(h.selectedPaths()).toEqual([]);
    expect(h.content.querySelector(".moxu-batch-bar")).toBeNull();
  });
});

describe("V0413-I5 交付样式与 C6 边界", () => {
  it("错误区使用主题令牌、可滚动且不改变按钮容器顺序；批量条保持原有布局规则", () => {
    const css = readFileSync(resolve(process.cwd(), "styles.css"), "utf8");
    expect(css).toContain(".moxu-batch-error");
    expect(css).toMatch(/\.moxu-batch-error\s*\{[^}]*max-height:/);
    expect(css).toMatch(/\.moxu-batch-error\s*\{[^}]*overflow-y:\s*auto;/);
    expect(css).toMatch(/\.moxu-batch-error\s*\{[^}]*color:\s*var\(--text-error\)/);
    expect(css).toMatch(/\.moxu-view \.moxu-batch-bar\s*\{[^}]*display:\s*flex;/);
    expect(css).not.toContain(".moxu-batch-confirm-modal .modal-button-container { flex-direction: column-reverse; }");
    const view = readFileSync(resolve(process.cwd(), "src/ui/view.ts"), "utf8");
    expect(view).toContain("result.failed.length");
    expect(view).toContain("this.render()");
    const repo = readFileSync(resolve(process.cwd(), "src/vault/repository.ts"), "utf8");
    expect(repo).toContain("updatePropertiesAtomically");
    expect(repo).toContain("回滚失败：文件在本批写入后又出现无法确认的外部修改");
  });

  it("直接使用 BatchConfirmModal 时也支持稳定关闭锚点（不依赖完整 MoxuView）", async () => {
    const trigger = document.createElement("button");
    const replacement = document.createElement("button");
    document.body.append(trigger, replacement);
    const plan: BatchPlan = {
      ok: true, field: "status", value: "final", rows: [], updates: [], unchanged: 0,
      errors: [], filtered: false, summary: "将批量修改 0 章",
    };
    const modal = new BatchConfirmModal({} as never, plan, async () => failure(), {
      triggerElement: trigger,
      getReturnFocus: () => replacement,
    });
    modal.open();
    exactButton(modal.contentEl, "确认写入").click();
    await vi.waitFor(() => expect(modal.contentEl.querySelector(".moxu-batch-error")?.textContent).toContain("失败"));
    modal.close();
    expect(document.activeElement).toBe(replacement);
  });
});
