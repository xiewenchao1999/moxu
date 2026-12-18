// @vitest-environment happy-dom
/** v0.4.10：S2 批次重绘焦点与复核/属性 Modal 键盘返回。 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type MoxuPlugin from "../main";
import { ChecksController } from "../src/ui/checks-ui";
import { FreshScanCoordinator } from "../src/vault/fresh-scan";
import { PropertyCenterModal } from "../src/ui/property-modal";
import { renderReviewRow, type ReviewHost, type ReviewTarget } from "../src/ui/review-ui";
import { ReviewContentConflictError } from "../src/vault/review-service";
import type { VaultSnapshot } from "../src/vault/repository";
import type { ChapterRecord, EntityRecord } from "../src/domain/types";
import type { App } from "obsidian";

const { DomSetting } = vi.hoisted(() => {
  class DomSetting {
    settingEl: HTMLElement;
    controlEl: HTMLElement;
    nameEl: HTMLElement;
    constructor(container: HTMLElement) {
      this.settingEl = container.createDiv({ cls: "setting-item" });
      this.nameEl = this.settingEl.createDiv({ cls: "setting-item-info" }).createDiv({ cls: "setting-item-name" });
      this.controlEl = this.settingEl.createDiv({ cls: "setting-item-control" });
    }
    setName(name: string) { this.nameEl.textContent = name; return this; }
    setDesc(_desc: string) { return this; }
    addText(callback: (api: unknown) => void) {
      const input = this.controlEl.createEl("input", { attr: { type: "text" } });
      callback({
        inputEl: input,
        setValue(value: string) { input.value = value; return this; },
        setPlaceholder() { return this; },
        onChange() { return this; },
      });
      return this;
    }
    addTextArea(callback: (api: unknown) => void) {
      const input = this.controlEl.createEl("textarea");
      callback({
        inputEl: input,
        setValue(value: string) { input.value = value; return this; },
        onChange() { return this; },
      });
      return this;
    }
    addDropdown(callback: (api: unknown) => void) {
      const select = this.controlEl.createEl("select");
      callback({
        selectEl: select,
        addOption() { return this; },
        setValue() { return this; },
        onChange() { return this; },
      });
      return this;
    }
    addToggle(callback: (api: unknown) => void) {
      const input = this.controlEl.createEl("input", { attr: { type: "checkbox" } });
      callback({
        toggleEl: input,
        setValue(value: boolean) { input.checked = value; return this; },
        onChange() { return this; },
      });
      return this;
    }
    addExtraButton() { return this; }
  }
  return { DomSetting };
});

vi.mock("obsidian", async (importOriginal) => {
  const actual = await importOriginal<typeof import("obsidian")>();
  return { ...actual, Setting: DomSetting };
});

beforeAll(() => {
  const window = new Window();
  for (const key of [
    "document", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLButtonElement",
    "HTMLSelectElement", "KeyboardEvent", "Event", "InputEvent", "Node", "MouseEvent",
    "requestAnimationFrame", "window", "CSS",
  ] as const) {
    Object.assign(globalThis, { [key]: window[key as keyof Window] });
  }
  (globalThis as { CSS?: { escape(value: string): string } }).CSS = { escape: (value) => value.replace(/["\\]/g, "\\$&") };
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.empty = function (this: HTMLElement) { this.replaceChildren(); };
  proto.addClass = function (this: HTMLElement, ...classes: string[]) { this.classList.add(...classes); };
  proto.removeClass = function (this: HTMLElement, ...classes: string[]) { this.classList.remove(...classes); };
  proto.toggleClass = function (this: HTMLElement, name: string, force?: boolean) { this.classList.toggle(name, force); };
  proto.setText = function (this: HTMLElement, text: string) { this.textContent = text; };
  proto.createDiv = function (this: HTMLElement, options?: CreateOptions) { return createEl.call(this, "div", options); };
  proto.createSpan = function (this: HTMLElement, options?: CreateOptions) { return createEl.call(this, "span", options); };
  proto.createEl = function (this: HTMLElement, tag: string, options?: CreateOptions) { return createEl.call(this, tag, options); };
  interface CreateOptions { cls?: string; text?: string; attr?: Record<string, string> }
  function createEl(this: HTMLElement, tag: string, options?: CreateOptions) {
    const el = this.ownerDocument.createElement(tag);
    if (options?.cls) el.className = options.cls;
    if (options?.text !== undefined) el.textContent = options.text;
    for (const [key, value] of Object.entries(options?.attr ?? {})) el.setAttribute(key, value);
    this.append(el);
    return el;
  }
});

beforeEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function exactButton(root: ParentNode, text: string): HTMLButtonElement {
  const button = [...root.querySelectorAll("button")].find((item) => item.textContent?.trim() === text);
  if (!button) throw new Error(`找不到按钮：${text}`);
  return button;
}

async function pressTab(target: HTMLElement, shift = false) {
  target.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: shift, bubbles: true, cancelable: true }));
  await Promise.resolve();
}

function reviewHost(confirm: ReviewHost["confirm"] = vi.fn(async () => undefined)): ReviewHost {
  return {
    app: {} as App,
    receipts: {},
    dataBlocked: false,
    evaluate: async () => ({
      visible: true, status: "none", emptyContent: false, fieldsChanged: false,
      bodyChanged: false, sourceUnavailable: false, identityMismatch: false,
      unsupportedVersion: false, reasons: [],
    }),
    confirm,
    reloadLatest: vi.fn(),
    requestRender: vi.fn(),
    openNote: vi.fn(),
  };
}

const reviewTarget = (): ReviewTarget => {
  const note: EntityRecord = {
    path: "书/人物/林澈.md", title: "林澈", kind: "character", aliases: [], mtime: 1,
    links: [], state: "保持沉默", desire: "查明旧册", fear: "失去同伴",
  };
  return { kind: "entity-state", path: note.path, title: note.title, note };
};

describe("v0.4.10 复核 Modal：焦点陷阱、Esc/关闭归还与失败落点", () => {
  it("首尾 Tab 循环；Esc 走宿主历史关闭并回原触发按钮，0/30/120/800ms 不落 BODY", async () => {
    const view = document.createElement("main");
    view.className = "moxu-view";
    const rowHost = view.createDiv();
    document.body.append(view);
    const host = reviewHost();
    const target = reviewTarget();
    const row = renderReviewRow(rowHost, host, target)!;
    const trigger = exactButton(row, "标记已复核");
    trigger.focus();
    trigger.click();
    const modal = document.querySelector<HTMLElement>(".moxu-review-modal")!;
    const cancel = exactButton(modal, "取消");
    const submit = exactButton(modal, "确认已复核");
    await vi.waitFor(() => expect(document.activeElement).toBe(submit));

    await pressTab(submit);
    expect(document.activeElement).toBe(cancel);
    await pressTab(cancel, true);
    expect(document.activeElement).toBe(submit);

    cancel.click();
    expect(document.querySelector(".moxu-review-modal")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    for (const delay of [0, 30, 120, 800]) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      expect(document.activeElement, `关闭后 ${delay}ms`).toBe(trigger);
      expect(document.activeElement?.tagName).not.toBe("BODY");
    }
  });

  it("trigger 在关闭前被重绘替换时，回到同一复核对象的新操作按钮", () => {
    const view = document.createElement("main");
    view.className = "moxu-view";
    const rowHost = view.createDiv();
    document.body.append(view);
    const host = reviewHost();
    const target = reviewTarget();
    const firstRow = renderReviewRow(rowHost, host, target)!;
    exactButton(firstRow, "标记已复核").click();
    const modal = document.querySelector<HTMLElement>(".moxu-review-modal")!;

    // 模拟保存/重读导致整页重绘：旧 trigger 与旧行均已断开。
    firstRow.remove();
    const replacementRow = renderReviewRow(rowHost, host, target)!;
    const replacementTrigger = exactButton(replacementRow, "标记已复核");
    exactButton(modal, "取消").click();
    expect(document.activeElement).toBe(replacementTrigger);
  });

  it("保存未决期间焦点先落到取消，不在禁用确认按钮后留 BODY", async () => {
    let rejectConfirm!: (error: Error) => void;
    const pending = new Promise<void>((_resolve, reject) => { rejectConfirm = reject; });
    const host = reviewHost(() => pending);
    const rowHost = document.createElement("div");
    document.body.append(rowHost);
    const row = renderReviewRow(rowHost, host, reviewTarget())!;
    exactButton(row, "标记已复核").click();
    const modal = document.querySelector<HTMLElement>(".moxu-review-modal")!;
    const submit = exactButton(modal, "确认已复核");
    const cancel = exactButton(modal, "取消");
    submit.click();
    expect(submit.disabled).toBe(true);
    expect(document.activeElement).toBe(cancel);
    rejectConfirm(new Error("写入失败"));
    await vi.waitFor(() => expect(submit.textContent).toBe("重试保存"));
    expect(document.activeElement).toBe(submit);
  });

  it("冲突聚焦重读、非冲突聚焦重试，且各采样点均在弹窗内", async () => {
    for (const conflict of [true, false]) {
      document.body.replaceChildren();
      const host = reviewHost(async () => {
        throw conflict ? new ReviewContentConflictError("YAML 已变化") : new Error("data.json 写入失败");
      });
      const rowHost = document.createElement("div");
      document.body.append(rowHost);
      const row = renderReviewRow(rowHost, host, reviewTarget())!;
      exactButton(row, "标记已复核").click();
      const modal = document.querySelector<HTMLElement>(".moxu-review-modal")!;
      const submit = exactButton(modal, "确认已复核");
      submit.click();
      await vi.waitFor(() => expect(submit.textContent).toBe(conflict ? "请先重新读取" : "重试保存"));
      const expected = conflict ? exactButton(modal, "重新读取最新内容") : submit;
      for (const delay of [0, 30, 120, 800]) {
        await new Promise((resolve) => setTimeout(resolve, delay));
        expect(document.activeElement, `${conflict ? "冲突" : "失败"} ${delay}ms`).toBe(expected);
        expect(document.activeElement?.tagName).not.toBe("BODY");
      }
    }
  });
});

describe("v0.4.10 属性 Modal：默认焦点、Tab 循环与关闭归还", () => {
  it("无 focusKey 时进入首个可编辑项，Shift+Tab/Tab 不逃出，close 后回 trigger", async () => {
    const trigger = document.createElement("button");
    document.body.append(trigger);
    trigger.focus();
    const target = {
      path: "书/正文/一章.md", title: "一章", kind: "chapter" as const,
      values: { type: "chapter", title: "一章", summary: "摘要" },
      originalValues: { type: "chapter", title: "一章", summary: "摘要" },
    };
    const modal = new PropertyCenterModal({} as never, {
      target, triggerElement: trigger, onSave: vi.fn(async () => undefined),
    });
    modal.open();
    await vi.waitFor(() => expect(document.activeElement?.tagName).toBe("INPUT"));
    const input = document.activeElement as HTMLInputElement;
    expect(input.closest(".moxu-property-modal")).toBeTruthy();

    const modalEl = document.querySelector<HTMLElement>(".moxu-property-modal")!;
    const buttons = [...modalEl.querySelectorAll<HTMLButtonElement>("button:not([disabled])")];
    const last = buttons[buttons.length - 1];
    last.focus();
    await pressTab(last);
    const first = [...modalEl.querySelectorAll<HTMLElement>("input:not([disabled]), button:not([disabled])")][0];
    expect(document.activeElement).toBe(first);
    await pressTab(first, true);
    expect(document.activeElement).toBe(last);

    modal.close();
    expect(document.activeElement).toBe(trigger);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(document.activeElement).toBe(trigger);
  });
});

function chapter(): ChapterRecord {
  const body = Array.from({ length: 250 }, () => "他快速的走过。").join("\n");
  return {
    path: "书/正文/第一章.md", title: "第一章", order: 1, status: "draft",
    characters: [], links: [], linkedPaths: [], wordCount: body.length, body,
    mtime: 1, size: body.length, contentSha256: "content", metadataSha256: "metadata",
  };
}

function scanHarness() {
  const current = chapter();
  const snap: VaultSnapshot = {
    project: { path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "测试书", dailyGoal: 1000 },
    chapters: [current], entities: [], threads: [], arcs: [], changes: [], invalid: [],
  };
  const plugin = {
    snapshot: snap, currentProject: snap.project,
    proofreadIgnores: new Set<string>(), sensitiveIgnored: new Set<string>(),
    pluginData: { isBlocked: false }, settings: {},
    freshScan: new FreshScanCoordinator({ loadSnapshot: async () => snap }),
    loadSensitiveList: async () => undefined,
  } as unknown as MoxuPlugin;
  const controller = new ChecksController(plugin);
  const host = document.createElement("div");
  const scroller = document.createElement("main");
  scroller.className = "moxu-main";
  scroller.append(host);
  document.body.append(scroller);
  Object.defineProperty(scroller, "scrollTop", { configurable: true, writable: true, value: 4200 });
  controller.render(host, snap, [], current, {
    openChapter: vi.fn(), openNote: vi.fn(), editChange: vi.fn(), reloadIssues: () => [],
    goPlan: vi.fn(), requestViewRender: vi.fn(),
  });
  return { controller, host, scroller };
}

describe("v0.4.10 已有响应式与 Modal 滚动契约", () => {
  it("保留 320+1fr、≤700 出场卡片、320/360 写作 rail，并只在两类 Modal 启用内容滚动", () => {
    const css = readFileSync(resolve(process.cwd(), "styles.css"), "utf8");
    const view = readFileSync(resolve(process.cwd(), "src/ui/view.ts"), "utf8");
    expect(css).toMatch(/\.moxu-bible-workspace\s*\{[^}]*grid-template-columns:\s*minmax\(0, 320px\) minmax\(0, 1fr\)/);
    expect(css).toMatch(/@container moxu \(max-width: 700px\)\s*\{[\s\S]*?\.moxu-cast-table-wrap\s*\{\s*display:\s*none;/);
    expect(css).toMatch(/@container moxu \(min-width: 901px\)\s*\{[\s\S]*?\.moxu-write-grid\s*\{[^}]*320px/);
    expect(css).toMatch(/@container moxu \(min-width: 1301px\)\s*\{[\s\S]*?\.moxu-write-grid\s*\{[^}]*360px/);
    expect(view).toContain('this.castNarrowWidth()');
    expect(css).toMatch(/\.modal\.moxu-review-modal,\s*\n\.modal\.moxu-property-modal\s*\{\s*\n\s*overflow:\s*hidden;/);
    expect(css).toMatch(/\.modal\.moxu-review-modal \.modal-content,\s*\n\.modal\.moxu-property-modal \.modal-content\s*\{[^}]*overflow-y:\s*auto;/);
    expect(css).toMatch(/\.moxu-review-modal-actions\s*\{[^}]*position:\s*sticky;/);
    expect(css).toMatch(/\.moxu-property-actions\s*\{[^}]*position:\s*sticky;/);
  });

  it("footer 左侧、链接及 hover/focus 都使用已验证的 90% muted + 10% normal", () => {
    const css = readFileSync(resolve(process.cwd(), "styles.css"), "utf8");
    expect(css).toContain(`:is(.moxu-view, .modal) .moxu-footer .moxu-link,
:is(.moxu-view, .modal) .moxu-footer .moxu-link:hover,
:is(.moxu-view, .modal) .moxu-footer .moxu-link:focus-visible {
  color: color-mix(in srgb, var(--text-muted) 90%, var(--text-normal));`);
  });
});

describe("v0.4.10 S2 批次后焦点", () => {
  it("继续显示剩余后焦点到“已显示全部”，滚动位置保持且不落 BODY", async () => {
    const h = scanHarness();
    exactButton(h.host, "重新扫描").click();
    for (let i = 0; i < 100; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (h.host.querySelector(".moxu-coverage-status.is-complete")) break;
    }
    const openText = () => {
      const found = [...h.host.querySelectorAll<HTMLElement>(".moxu-checks-section")]
        .find((item) => item.querySelector("summary")?.textContent?.startsWith("文本"))!;
      const details = found as HTMLDetailsElement;
      if (!details.open) { details.open = true; details.dispatchEvent(new Event("toggle")); }
      return found;
    };
    const section = openText();
    const more = exactButton(section, "继续显示剩余 50 条");
    more.focus();
    const before = h.scroller.scrollTop;
    more.click();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const nextSection = openText();
    const done = nextSection.querySelector<HTMLElement>(".moxu-checks-all-shown");
    expect(done).toBeTruthy();
    expect(document.activeElement).toBe(done);
    expect(document.activeElement?.tagName).not.toBe("BODY");
    expect(h.scroller.scrollTop).toBe(before);
  });
});
