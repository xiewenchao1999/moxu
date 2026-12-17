// @vitest-environment happy-dom
/** V0415-C10-REORDER-CLOSE：两层重排确认、失败重试、关闭与迟到异步回调。 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { Notice } from "obsidian";
import MoxuPlugin from "../main";
import { ReorderModal } from "../src/ui/modals";
import type { ChapterRecord, ProjectRecord } from "../src/domain/types";
import type { VaultSnapshot } from "../src/vault/repository";
import type { NovelRepository } from "../src/vault/repository";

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
    open() {
      if (this.isOpen) return;
      this.isOpen = true;
      this.onOpen();
    }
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
  vi.mocked(Notice).mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const PROJECT: ProjectRecord = {
  path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "C10 关闭回归", dailyGoal: 1000,
};

function chapter(index: number): ChapterRecord {
  const id = String(index).padStart(2, "0");
  return {
    path: `书/正文/第${id}章.md`, title: `第${id}章`, order: index * 10, status: "draft",
    characters: [], links: [], linkedPaths: [], unresolvedLinks: [], wordCount: 100,
    body: `---\ntype: chapter\norder: ${index * 10}\n---\n正文 ${index}`,
    mtime: index, size: 100, contentSha256: `content-${id}`, metadataSha256: `meta-${id}`,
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

function modalByTitle(title: string): HTMLElement {
  const modal = [...document.querySelectorAll<HTMLElement>(".modal-container .modal")]
    .find((item) => item.querySelector(".modal-title")?.textContent?.trim() === title);
  if (!modal) throw new Error(`找不到 Modal：${title}；当前标题=${[...document.querySelectorAll(".modal-title")].map((x) => x.textContent).join("|")}`);
  return modal;
}

function optionalModalByTitle(title: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>(".modal-container .modal")]
    .find((item) => item.querySelector(".modal-title")?.textContent?.trim() === title);
}

async function flushAsync(turns = 12): Promise<void> {
  for (let index = 0; index < turns; index += 1) {
    await Promise.resolve();
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function externalTrigger(): HTMLButtonElement {
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "moxu-reorder-trigger";
  trigger.textContent = "整理顺序（安全模式）";
  document.body.append(trigger);
  trigger.focus();
  return trigger;
}

async function moveFirstChapterDown(reorder: HTMLElement): Promise<void> {
  const row = [...reorder.querySelectorAll<HTMLElement>(".moxu-reorder-row")]
    .find((item) => item.textContent?.includes("第01章"));
  if (!row) throw new Error("找不到第01章行");
  const down = exactButton(row, "下移");
  down.click();
  await flushAsync(2);
}

function reorderError(reorder: HTMLElement): HTMLElement {
  const error = reorder.querySelector<HTMLElement>(".moxu-reorder-error");
  if (!error) throw new Error("找不到重排错误区");
  return error;
}

describe("V0415-C10 ReorderModal 单异步边界", () => {
  it("成功后先释放 saving，再关闭；隐藏按钮的迟到点击不会重复提交", async () => {
    const trigger = externalTrigger();
    const onSave = vi.fn(async () => true);
    const modal = new ReorderModal({} as never, [chapter(1), chapter(2)], onSave);
    modal.open();
    const reorder = modal.modalEl;
    const preview = exactButton(reorder, "预览并写入 order");
    preview.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await flushAsync();
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(reorder.isConnected).toBe(false);
    // close 前必须已恢复提交状态；节点虽脱离 DOM，仍可直接检查引用。
    expect(preview.disabled).toBe(false);
    preview.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await flushAsync();
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(trigger);
  });

  it("失败保留可见错误、恢复按钮；再次提交成功后关闭并返回入口", async () => {
    const trigger = externalTrigger();
    const onSave = vi.fn()
      .mockRejectedValueOnce(new Error("写入失败：EIO"))
      .mockResolvedValueOnce(true);
    const modal = new ReorderModal({} as never, [chapter(1), chapter(2)], onSave);
    modal.open();
    const reorder = modal.modalEl;
    await moveFirstChapterDown(reorder);
    const preview = exactButton(reorder, "预览并写入 order");
    preview.click();
    await vi.waitFor(() => expect(preview.disabled).toBe(false));
    expect(reorderError(reorder).textContent).toContain("EIO");
    expect(Notice).toHaveBeenCalledWith("写入失败：EIO", 9000);
    expect(reorder.isConnected).toBe(true);

    preview.click();
    await vi.waitFor(() => expect(reorder.isConnected).toBe(false));
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(trigger);
  });

  it("双击提交只调用一次 onSave，成功后不产生第二轮", async () => {
    let resolveSave!: (value: boolean) => void;
    const pending = new Promise<boolean>((resolve) => { resolveSave = resolve; });
    const onSave = vi.fn(() => pending);
    const modal = new ReorderModal({} as never, [chapter(1), chapter(2)], onSave);
    modal.open();
    const preview = exactButton(modal.modalEl, "预览并写入 order");
    const event = () => new MouseEvent("click", { bubbles: true, cancelable: true });
    preview.dispatchEvent(event());
    preview.dispatchEvent(event());
    preview.dispatchEvent(event());
    await flushAsync(3);
    expect(onSave).toHaveBeenCalledTimes(1);
    resolveSave(true);
    await vi.waitFor(() => expect(modal.modalEl.isConnected).toBe(false));
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("慢写入中请求关闭不会被 saving 吞掉；迟到成功不重开、不改已关闭节点", async () => {
    let resolveSave!: (value: boolean) => void;
    const pending = new Promise<boolean>((resolve) => { resolveSave = resolve; });
    const onSave = vi.fn(() => pending);
    const modal = new ReorderModal({} as never, [chapter(1), chapter(2)], onSave);
    modal.open();
    const reorder = modal.modalEl;
    await moveFirstChapterDown(reorder);
    exactButton(reorder, "预览并写入 order").click();
    await flushAsync(3);
    expect(onSave).toHaveBeenCalledTimes(1);
    exactButton(reorder, "取消").click();
    await flushAsync(2);
    const discard = [...reorder.querySelectorAll("button")]
      .find((button) => button.textContent?.trim() === "放弃修改并关闭");
    expect(discard, "慢写入中的关闭请求也必须给出可执行出口").toBeTruthy();
    discard!.click();
    await flushAsync(2);
    expect(reorder.isConnected).toBe(false);
    const closeCount = document.querySelectorAll(".moxu-reorder-list").length;
    resolveSave(true);
    await flushAsync();
    expect(document.querySelectorAll(".moxu-reorder-list").length).toBe(closeCount);
    expect(document.querySelector(".moxu-close-confirm")).toBeNull();
  });

  it.each(["cancel", "x", "esc", "backdrop"] as const)("失败后可用 %s 关闭并回到触发按钮", async (method) => {
    const trigger = externalTrigger();
    const onSave = vi.fn().mockRejectedValue(new Error("可重试错误"));
    const modal = new ReorderModal({} as never, [chapter(1), chapter(2)], onSave);
    modal.open();
    const reorder = modal.modalEl;
    await moveFirstChapterDown(reorder);
    const preview = exactButton(reorder, "预览并写入 order");
    preview.click();
    await vi.waitFor(() => expect(preview.disabled).toBe(false));
    expect(reorder.querySelector(".moxu-reorder-error")?.textContent).toContain("可重试错误");

    if (method === "cancel") {
      exactButton(reorder, "取消").click();
    } else if (method === "x") {
      const x = document.createElement("div");
      x.className = "modal-header-button";
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.classList.add("lucide-x");
      x.append(svg);
      reorder.prepend(x);
      x.click();
    } else if (method === "esc") {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    } else {
      const bg = document.createElement("div");
      bg.className = "modal-bg";
      modal.containerEl.prepend(bg);
      bg.click();
    }
    await flushAsync(2);
    // 有顺序改动时仍保留既有“放弃草稿”确认；第二次明确放弃必须真正关闭。
    if (reorder.isConnected) {
      const discard = [...reorder.querySelectorAll("button")]
        .find((button) => button.textContent?.trim() === "放弃修改并关闭");
      expect(discard, `${method} 未给出关闭出口`).toBeTruthy();
      discard!.click();
    }
    await vi.waitFor(() => expect(reorder.isConnected).toBe(false));
    expect(document.activeElement).toBe(trigger);
  });
});

interface HarnessOptions {
  write?: (path: string, order: number) => Promise<void> | void;
}

function pluginHarness(options: HarnessOptions = {}) {
  const chapters = [chapter(1), chapter(2), chapter(3)];
  const currentSnapshot = snapshot(chapters);
  const writes: Array<{ path: string; order: number }> = [];
  const preflights: string[] = [];
  const updateOrder = vi.fn(async (path: string, order: number) => {
    await options.write?.(path, order);
    writes.push({ path, order });
  });
  const preflightVersion = vi.fn(async (path: string) => { preflights.push(path); });
  const repo = { updateOrder, preflightVersion } as unknown as NovelRepository;
  const plugin = Object.create(MoxuPlugin.prototype) as MoxuPlugin;
  Object.assign(plugin as unknown as Record<string, unknown>, {
    app: {},
    currentProject: PROJECT,
    snapshot: currentSnapshot,
    repo,
    reloadSnapshot: vi.fn(async () => currentSnapshot),
    notifyProjectChanged: vi.fn(),
  });
  return { plugin, writes, preflights, updateOrder, preflightVersion };
}

async function openConfirmation(plugin: MoxuPlugin): Promise<{ reorder: HTMLElement; preview: HTMLButtonElement; trigger: HTMLButtonElement }> {
  const trigger = externalTrigger();
  await plugin.openReorder();
  const reorder = modalByTitle("整理章节顺序");
  await moveFirstChapterDown(reorder);
  const preview = exactButton(reorder, "预览并写入 order");
  preview.click();
  await vi.waitFor(() => expect(optionalModalByTitle("确认写入章节编号")).toBeTruthy());
  return { reorder, preview, trigger };
}

describe("V0415-C10 openReorder 真实两层链路", () => {
  it("确认成功后第二层与第一层都关闭，order 正确且入口恢复焦点", async () => {
    const h = pluginHarness();
    const { preview, trigger } = await openConfirmation(h.plugin);
    const confirm = modalByTitle("确认写入章节编号");
    exactButton(confirm, "确认写入").click();
    await vi.waitFor(() => expect(optionalModalByTitle("整理章节顺序")).toBeUndefined());
    expect(optionalModalByTitle("确认写入章节编号")).toBeUndefined();
    expect(h.writes).toEqual([
      { path: chapter(2).path, order: 10 },
      { path: chapter(1).path, order: 20 },
    ]);
    expect(h.preflights).toHaveLength(2);
    expect(h.plugin.reloadSnapshot).toHaveBeenCalledTimes(1);
    expect((h.plugin as unknown as { notifyProjectChanged: ReturnType<typeof vi.fn> }).notifyProjectChanged).toHaveBeenCalledTimes(1);
    expect(preview.disabled).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it("第二层失败保留原因并可重试；已成功章节不会用旧版本重复预检或写入", async () => {
    let failFirstRemaining = true;
    const h = pluginHarness({
      write: async (path) => {
        // 第一轮：第02章成功后，第01章失败。重试只应处理第01章。
        if (path === chapter(1).path && failFirstRemaining) {
          failFirstRemaining = false;
          throw new Error("第01章暂时写入失败");
        }
      },
    });
    const { reorder } = await openConfirmation(h.plugin);
    let confirm = modalByTitle("确认写入章节编号");
    const confirmOk = exactButton(confirm, "确认写入");
    confirmOk.click();
    await vi.waitFor(() => expect(confirmOk.disabled).toBe(false));
    expect(confirm.querySelector(".moxu-confirm-error")?.textContent).toContain("第01章暂时写入失败");
    expect(optionalModalByTitle("确认写入章节编号")).toBe(confirm);
    expect(reorder.isConnected).toBe(true);
    expect(exactButton(confirm, "确认写入").disabled).toBe(false);
    const firstAttemptWrites = h.writes.length;
    expect(firstAttemptWrites).toBe(1);
    expect(h.writes[0].path).toBe(chapter(2).path);

    exactButton(confirm, "确认写入").click();
    await vi.waitFor(() => expect(optionalModalByTitle("整理章节顺序")).toBeUndefined());
    expect(h.writes.map((item) => item.path)).toEqual([chapter(2).path, chapter(1).path]);
    expect(h.preflights).toEqual([chapter(2).path, chapter(1).path, chapter(1).path]);
  });

  it("失败后取消第二层，第一层恢复提交能力；再取消可关闭并回到入口", async () => {
    const h = pluginHarness({ write: async () => { throw new Error("只读文件"); } });
    const { reorder, preview, trigger } = await openConfirmation(h.plugin);
    const confirm = modalByTitle("确认写入章节编号");
    const confirmOk = exactButton(confirm, "确认写入");
    confirmOk.click();
    await vi.waitFor(() => expect(confirmOk.disabled).toBe(false));
    expect(confirm.querySelector(".moxu-confirm-error")?.textContent).toContain("只读文件");
    exactButton(confirm, "取消").click();
    await vi.waitFor(() => expect(optionalModalByTitle("确认写入章节编号")).toBeUndefined());
    expect(reorder.isConnected).toBe(true);
    await vi.waitFor(() => expect(preview.disabled).toBe(false));
    exactButton(reorder, "取消").click();
    await flushAsync(2);
    const discard = [...reorder.querySelectorAll("button")]
      .find((button) => button.textContent?.trim() === "放弃修改并关闭");
    expect(discard).toBeTruthy();
    discard!.click();
    await vi.waitFor(() => expect(reorder.isConnected).toBe(false));
    expect(document.activeElement).toBe(trigger);
  });

  it("确认按钮双击不重复执行；慢写入中 X/Esc 可关闭第二层，结果返回后底层收敛", async () => {
    let releaseWrite!: () => void;
    const gate = new Promise<void>((resolve) => { releaseWrite = resolve; });
    const h = pluginHarness({
      write: async (path) => {
        if (path === chapter(2).path) await gate;
      },
    });
    const { reorder, preview } = await openConfirmation(h.plugin);
    const confirm = modalByTitle("确认写入章节编号");
    const ok = exactButton(confirm, "确认写入");
    ok.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    ok.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(h.updateOrder).toHaveBeenCalledTimes(1));
    expect(h.preflightVersion).toHaveBeenCalledTimes(2);

    const x = document.createElement("div");
    x.className = "modal-close-button";
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.classList.add("lucide-x");
    x.append(svg);
    confirm.prepend(x);
    x.click();
    await vi.waitFor(() => expect(confirm.isConnected).toBe(false));
    expect(reorder.isConnected).toBe(true);
    expect(preview.disabled).toBe(true);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    releaseWrite();
    await vi.waitFor(() => expect(optionalModalByTitle("整理章节顺序")).toBeUndefined());
    expect(optionalModalByTitle("确认写入章节编号")).toBeUndefined();
    expect(h.updateOrder).toHaveBeenCalledTimes(2);
  });

  it.each(["cancel", "x", "esc", "backdrop"] as const)("第二层失败后可用 %s 关闭并回到可重试的第一层", async (method) => {
    const h = pluginHarness({ write: async () => { throw new Error(`失败-${method}`); } });
    const { reorder, preview } = await openConfirmation(h.plugin);
    let confirm = modalByTitle("确认写入章节编号");
    const ok = exactButton(confirm, "确认写入");
    ok.click();
    await vi.waitFor(() => expect(ok.disabled).toBe(false));

    if (method === "cancel") {
      exactButton(confirm, "取消").click();
    } else if (method === "x") {
      const x = document.createElement("div");
      x.className = "modal-close-button";
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.classList.add("lucide-x");
      x.append(svg);
      confirm.prepend(x);
      x.click();
    } else if (method === "esc") {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    } else {
      const bg = document.createElement("div");
      bg.className = "modal-bg";
      confirm.parentElement!.prepend(bg);
      bg.click();
    }
    await vi.waitFor(() => expect(optionalModalByTitle("确认写入章节编号")).toBeUndefined());
    expect(reorder.isConnected).toBe(true);
    await vi.waitFor(() => expect(preview.disabled).toBe(false));

    // 同一预览可重新打开确认框；不自动重试，避免关闭动作意外触发第二次写入。
    preview.click();
    await vi.waitFor(() => expect(optionalModalByTitle("确认写入章节编号")).toBeTruthy());
    confirm = modalByTitle("确认写入章节编号");
    expect(h.updateOrder).toHaveBeenCalledTimes(1);
    expect(exactButton(confirm, "确认写入").disabled).toBe(false);
  });

  it("慢写入中关闭第二层后最终失败，错误回到第一层并允许重试", async () => {
    let releaseWrite!: () => void;
    const gate = new Promise<void>((resolve) => { releaseWrite = resolve; });
    let fail = true;
    const h = pluginHarness({
      write: async (path) => {
        if (path === chapter(2).path && fail) {
          await gate;
          fail = false;
          throw new Error("关闭后写入失败-EIO");
        }
      },
    });
    const { reorder, preview } = await openConfirmation(h.plugin);
    const confirm = modalByTitle("确认写入章节编号");
    const ok = exactButton(confirm, "确认写入");
    ok.click();
    await vi.waitFor(() => expect(h.updateOrder).toHaveBeenCalledTimes(1));
    exactButton(confirm, "取消").click();
    await vi.waitFor(() => expect(confirm.isConnected).toBe(false));
    expect(preview.disabled).toBe(true);
    releaseWrite();
    await vi.waitFor(() => expect(reorderError(reorder).textContent).toContain("关闭后写入失败-EIO"));
    await vi.waitFor(() => expect(preview.disabled).toBe(false));
    expect(reorder.isConnected).toBe(true);
    expect(optionalModalByTitle("确认写入章节编号")).toBeUndefined();
  });

  it("order 全部写入后刷新失败，取消确认再重试只补刷新而不重复写入", async () => {
    const h = pluginHarness();
    const reload = h.plugin.reloadSnapshot as ReturnType<typeof vi.fn>;
    reload.mockRejectedValueOnce(new Error("快照刷新暂时失败"));
    const { reorder, preview } = await openConfirmation(h.plugin);
    let confirm = modalByTitle("确认写入章节编号");
    const ok = exactButton(confirm, "确认写入");
    ok.click();
    await vi.waitFor(() => expect(ok.disabled).toBe(false));
    expect(confirm.querySelector(".moxu-confirm-error")?.textContent).toContain("快照刷新暂时失败");
    expect(h.writes).toHaveLength(2);

    exactButton(confirm, "取消").click();
    await vi.waitFor(() => expect(optionalModalByTitle("确认写入章节编号")).toBeUndefined());
    await vi.waitFor(() => expect(preview.disabled).toBe(false));
    preview.click();
    await vi.waitFor(() => expect(reorder.isConnected).toBe(false));
    expect(h.writes).toHaveLength(2);
    expect(h.preflights).toHaveLength(2);
    expect(reload).toHaveBeenCalledTimes(2);
    expect(optionalModalByTitle("确认写入章节编号")).toBeUndefined();
  });

  it("部分写入成功后改动预览顺序会停止重试，避免已完成路径按新位置误排", async () => {
    let failOnce = true;
    const h = pluginHarness({
      write: async (path) => {
        if (path === chapter(1).path && failOnce) {
          failOnce = false;
          throw new Error("首轮失败");
        }
      },
    });
    const { reorder, preview } = await openConfirmation(h.plugin);
    const confirm = modalByTitle("确认写入章节编号");
    const ok = exactButton(confirm, "确认写入");
    ok.click();
    await vi.waitFor(() => expect(ok.disabled).toBe(false));
    exactButton(confirm, "取消").click();
    await vi.waitFor(() => expect(optionalModalByTitle("确认写入章节编号")).toBeUndefined());
    await vi.waitFor(() => expect(preview.disabled).toBe(false));

    // 把第03章上移后再预览；已完成的第02章位置发生变化，不能沿用旧完成集合。
    const row = [...reorder.querySelectorAll<HTMLElement>(".moxu-reorder-row")]
      .find((item) => item.textContent?.includes("第03章"))!;
    exactButton(row, "上移").click();
    await flushAsync(2);
    preview.click();
    await vi.waitFor(() => expect(reorderError(reorder).textContent).toContain("预览顺序又发生变化"));
    expect(optionalModalByTitle("确认写入章节编号")).toBeUndefined();
    expect(h.writes.map((item) => item.path)).toEqual([chapter(2).path]);
  });
});
