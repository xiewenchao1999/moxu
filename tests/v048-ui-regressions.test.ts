// @vitest-environment happy-dom
/**
 * V047-D01/D03/D04/D05：v0.4.8 最终候选的真实 DOM 回归。
 * 浏览器布局与 Obsidian 宿主时序另由定点实机脚本复验；这里不替代真实宿主证据。
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import MoxuPlugin from "../main";
import { MoxuView } from "../src/ui/view";
import { PropertyCenterModal } from "../src/ui/property-modal";
import { renderReviewRow, renderReviewStatus, type ReviewHost, type ReviewTarget } from "../src/ui/review-ui";
import { defaultReferenceState, renderReferencePanel, type ReferenceActions } from "../src/ui/reference-ui";
import { createReviewReceipt, type ReviewNote } from "../src/domain/review-fingerprint";
import { findWritingTriggerReplacement, writingTriggerIdentity } from "../src/ui/focus";
import type { VaultSnapshot } from "../src/vault/repository";
import type { ChapterRecord, EntityRecord } from "../src/domain/types";
import type { ChangeRecord } from "../src/domain/changes";

beforeAll(() => {
  const window = new Window();
  for (const key of [
    "document", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLButtonElement",
    "HTMLSelectElement", "HTMLDetailsElement", "Event", "MouseEvent", "KeyboardEvent", "InputEvent",
    "Node", "requestAnimationFrame", "window",
  ] as const) {
    Object.assign(globalThis, { [key]: window[key as keyof Window] });
  }
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.empty = function (this: HTMLElement) { this.replaceChildren(); };
  proto.addClass = function (this: HTMLElement, ...classes: string[]) { this.classList.add(...classes); };
  proto.removeClass = function (this: HTMLElement, ...classes: string[]) { this.classList.remove(...classes); };
  proto.toggleClass = function (this: HTMLElement, name: string, force?: boolean) { this.classList.toggle(name, force); };
  proto.setText = function (this: HTMLElement, text: string) { this.textContent = text; };
  proto.createDiv = function (this: HTMLElement, options?: CreateOptions) { return createEl.call(this, "div", options); };
  proto.createSpan = function (this: HTMLElement, options?: CreateOptions) { return createEl.call(this, "span", options); };
  proto.createEl = function (this: HTMLElement, tag: string, options?: CreateOptions) { return createEl.call(this, tag, options); };

  interface CreateOptions {
    cls?: string;
    text?: string;
    value?: string;
    attr?: Record<string, string>;
  }

  function createEl(this: HTMLElement, tag: string, options?: CreateOptions) {
    const el = this.ownerDocument.createElement(tag);
    if (options?.cls) el.className = options.cls;
    if (options?.text !== undefined) el.textContent = options.text;
    if (options?.value !== undefined && "value" in el) (el as HTMLInputElement).value = options.value;
    for (const [key, value] of Object.entries(options?.attr ?? {})) {
      if (key === "type" && (tag === "input" || tag === "textarea")) el.setAttribute(key, value);
      else el.setAttribute(key, value);
    }
    this.append(el);
    if (tag === "option" && options?.attr && "selected" in options.attr) {
      (el as HTMLOptionElement).selected = true;
    }
    return el;
  }
});

beforeEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/**
 * 仓库的 Obsidian 运行时桩只提供空 Setting；这里用真实 DOM 实现其链式控件，
 * 仅用于驱动 PropertyCenterModal，不断言 Obsidian 原生 Setting 的内部行为。
 */
const { DomSetting } = vi.hoisted(() => {
class DomSetting {
  settingEl: HTMLElement;
  controlEl: HTMLElement;
  nameEl: HTMLElement;
  constructor(container: HTMLElement) {
    this.settingEl = container.createDiv({ cls: "setting-item" });
    this.nameEl = this.settingEl.createDiv({ cls: "setting-item-info" })
      .createDiv({ cls: "setting-item-name" });
    this.controlEl = this.settingEl.createDiv({ cls: "setting-item-control" });
  }
  setName(name: string) { this.nameEl.textContent = name; return this; }
  setDesc(_desc: string) { return this; }
  addText(callback: (text: { inputEl: HTMLInputElement; setValue(value: string): unknown; setPlaceholder(value: string): unknown; onChange(fn: (value: string) => void): unknown }) => void) {
    const input = this.controlEl.createEl("input", { attr: { type: "text" } });
    const api = {
      inputEl: input,
      setValue(value: string) { input.value = value; return this; },
      setPlaceholder(value: string) { input.placeholder = value; return this; },
      onChange(fn: (value: string) => void) { input.addEventListener("change", () => fn(input.value)); return this; },
    };
    callback(api);
    return this;
  }
  addTextArea(callback: (text: { inputEl: HTMLTextAreaElement; setValue(value: string): unknown; onChange(fn: (value: string) => void): unknown }) => void) {
    const input = this.controlEl.createEl("textarea");
    const api = {
      inputEl: input,
      setValue(value: string) { input.value = value; return this; },
      onChange(fn: (value: string) => void) { input.addEventListener("change", () => fn(input.value)); return this; },
    };
    callback(api);
    return this;
  }
  addDropdown(callback: (dropdown: {
    selectEl: HTMLSelectElement;
    addOption(value: string, label: string): unknown;
    setValue(value: string): unknown;
    onChange(fn: (value: string) => void): unknown;
  }) => void) {
    const select = this.controlEl.createEl("select");
    const api = {
      selectEl: select,
      addOption(value: string, label: string) {
        const option = select.createEl("option", { text: label, attr: { value } });
        option.value = value;
        return this;
      },
      setValue(value: string) { select.value = value; return this; },
      onChange(fn: (value: string) => void) { select.addEventListener("change", () => fn(select.value)); return this; },
    };
    callback(api);
    return this;
  }
  addToggle(callback: (toggle: { toggleEl: HTMLInputElement; setValue(value: boolean): unknown; onChange(fn: (value: boolean) => void): unknown }) => void) {
    const input = this.controlEl.createEl("input", { attr: { type: "checkbox" } });
    const api = {
      toggleEl: input,
      setValue(value: boolean) { input.checked = value; return this; },
      onChange(fn: (value: boolean) => void) { input.addEventListener("change", () => fn(input.checked)); return this; },
    };
    callback(api);
    return this;
  }
  addExtraButton(_callback: unknown) { return this; }
}
return { DomSetting };
});

vi.mock("obsidian", async (importOriginal) => {
  const actual = await importOriginal<typeof import("obsidian")>();
  return { ...actual, Setting: DomSetting };
});

const PROJECT = { path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "回归书", dailyGoal: 1000 };

function chapter(path: string, title: string, order = 1): ChapterRecord {
  return {
    path, title, order, status: "draft", characters: [], links: [], linkedPaths: [],
    wordCount: 10, body: `---\ntype: chapter\n---\n${title}`, mtime: 1, size: 30,
    contentSha256: `content-${path}`, metadataSha256: `metadata-${path}`,
  };
}

function change(index: number, patch: Partial<ChangeRecord> = {}): ChangeRecord {
  const id = String(index).padStart(3, "0");
  return {
    path: `书/变化/${id}.md`, title: `变化${id}`, status: "planned", plan: "共同计划",
    characters: [], prior: [], links: [], mtime: index, ...patch,
  };
}

function snapshot(chapters: ChapterRecord[], changes: ChangeRecord[] = [], entities: EntityRecord[] = []): VaultSnapshot {
  return { project: PROJECT, chapters, changes, entities, threads: [], arcs: [], invalid: [] };
}

function changeHarness(snap: VaultSnapshot, scrollTop = 4200) {
  const root = document.createElement("div");
  const scroller = document.createElement("main");
  scroller.className = "moxu-main";
  scroller.style.minHeight = "500px";
  const host = document.createElement("div");
  scroller.append(host);
  root.append(scroller);
  document.body.append(root);
  Object.defineProperty(scroller, "scrollTop", { configurable: true, writable: true, value: scrollTop });

  const view = Object.create(MoxuView.prototype) as Record<string, any>;
  Object.assign(view, {
    plugin: {
      snapshot: snap,
      currentProject: snap.project,
      repo: { displayTitle: (path: string) => path.split("/").pop()?.replace(/\.md$/i, "") ?? path },
      editChange: vi.fn(), openNote: vi.fn(), openChapter: vi.fn(),
    },
    contentEl: root,
    changeQuery: "",
    changeField: "",
    changeStatus: "all",
    changeCharacter: undefined,
    changeShown: 150,
    changeSearchReturn: undefined,
    changeSearchSession: false,
    pendingChangeScroll: undefined,
    tabScroll: new Map([["main:threads", scrollTop]]),
    tab: "threads",
    latestChapters: () => snap.chapters,
    scrollKey: () => "main:threads",
    render: vi.fn(() => paint()),
    navigateToChapter: vi.fn(),
    reviewHost: () => ({ projectPath: undefined, receipts: {}, dataBlocked: false }),
    reviewTarget: () => ({ kind: "change-actual", path: "", title: "", note: { status: "actual" } }),
  });
  const paint = () => {
    host.replaceChildren();
    (MoxuView.prototype as unknown as {
      renderChangesBody(parent: HTMLElement, chapters: ChapterRecord[]): void;
    }).renderChangesBody.call(view, host, snap.chapters);
  };
  paint();
  return { view, root, scroller, host, paint };
}

function exactButton(root: ParentNode, text: string): HTMLButtonElement {
  const found = [...root.querySelectorAll("button")].find((item) => item.textContent?.trim() === text);
  if (!found) throw new Error(`找不到按钮：${text}`);
  return found;
}

async function nextFrame() {
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

describe("V047-D01：清空变化检索恢复展开批次、筛选与滚动锚点", () => {
  it("150 条/4200px 现场经真实输入与清空按钮恢复；结果变化时不套用旧位置", async () => {
    const many = Array.from({ length: 500 }, (_, index) => change(index));
    const snap = snapshot([], many);
    const h = changeHarness(snap, 4200);
    expect(h.host.querySelectorAll(".moxu-change-card").length).toBeLessThanOrEqual(20);
    expect(h.host.querySelector(".moxu-change-list")?.getAttribute("data-virtual-total")).toBe("150");
    expect(Number(h.host.querySelector(".moxu-change-list")?.getAttribute("data-virtual-start"))).toBeGreaterThan(0);
    expect(h.view.changeShown).toBe(150);

    const input = h.host.querySelector<HTMLInputElement>('input[aria-label="搜索人物变化"]')!;
    input.value = "绝对不存在的词";
    input.dispatchEvent(new InputEvent("input", { bubbles: true, data: "词", inputType: "insertText" }));
    h.view.render();
    h.view.changeShown = 50;
    h.paint();
    expect(h.host.querySelectorAll(".moxu-change-card")).toHaveLength(0);
    expect(h.host.textContent).toContain("找到 0 条人物变化");

    exactButton(h.host, "清除查询与筛选").click();
    expect(h.view.changeQuery).toBe("");
    expect(h.view.changeShown).toBe(150);
    expect(h.host.querySelectorAll(".moxu-change-card").length).toBeLessThanOrEqual(20);
    expect(h.host.querySelector(".moxu-change-list")?.getAttribute("data-virtual-total")).toBe("150");
    await nextFrame();
    expect(h.scroller.scrollTop).toBe(4200);
    expect(h.view.tabScroll.get("main:threads")).toBe(4200);
    expect(h.host.querySelectorAll(".moxu-change-list")).toHaveLength(1);
    expect(h.host.querySelectorAll(".moxu-change-card input, .moxu-change-card textarea")).toHaveLength(0);

    // 数据顺序/数量失效：保留安全顶部，不跳错批次。
    h.view.changeQuery = "另一个不存在的词";
    h.view.changeSearchReturn = undefined;
    h.view.changeSearchSession = false;
    h.view.rememberChangeSearchReturn();
    many.splice(0, 1);
    h.view.render();
    h.view.changeShown = 50;
    h.paint();
    exactButton(h.host, "清除查询与筛选").click();
    expect(h.view.pendingChangeScroll).toBeUndefined();
    expect(h.view.changeSearchReturn).toBeUndefined();
    expect(h.view.changeShown).toBe(50);
    expect(h.scroller.scrollTop).toBe(0);
  });
});

describe("V047-D01 引用面板：清除筛选恢复原批次、筛选与滚动", () => {
  it("原 100 条/100px 现场在字段筛选为 0 后恢复，数据失效时回顶部", async () => {
    const person: EntityRecord = {
      path: "书/人物/林澈.md", title: "林澈", kind: "character", aliases: [], mtime: 1, links: [],
    };
    const chapters = Array.from({ length: 100 }, (_, index) => ({
      ...chapter(`书/正文/${String(index).padStart(3, "0")}.md`, `章${index}`, index + 1),
      pov: person.path,
    }));
    const snap = snapshot(chapters, [], [person]);
    const state = defaultReferenceState(true);
    state.shown = 100;
    const scroller = document.createElement("main");
    scroller.className = "moxu-main";
    Object.defineProperty(scroller, "scrollTop", { configurable: true, writable: true, value: 100 });
    const host = document.createElement("div");
    scroller.append(host); document.body.append(scroller);
    const openChapterProperty = vi.fn();
    const actions: ReferenceActions = {
      openChapter: vi.fn(), openChapterProperty, openChapterLine: vi.fn(), editChange: vi.fn(),
      openNote: vi.fn(), filterChangesByCharacter: vi.fn(), searchChangesByName: vi.fn(),
      showUnlinkedMentions: vi.fn(), showStructure: vi.fn(), reviewForEntry: () => undefined,
    };
    const render = () => renderReferencePanel(host, {
      snapshot: snap, project: PROJECT, entity: person, actions, allMarkdownPaths: [],
    }, state);
    render();
    expect(host.querySelectorAll(".moxu-reference-entry")).toHaveLength(100);
    const reason = host.querySelector<HTMLSelectElement>(".moxu-reference-reason")!;
    reason.value = "location";
    reason.dispatchEvent(new Event("change", { bubbles: true }));
    expect(host.querySelector(".moxu-reference-result-title")?.textContent).toContain("当前筛选没有显式引用");
    exactButton(host, "清除筛选").click();
    expect(state.type).toBe("all");
    expect(state.reason).toBe("all");
    expect(state.shown).toBe(100);
    await nextFrame();
    expect(scroller.scrollTop).toBe(100);
    expect(host.querySelectorAll(".moxu-reference-entry")).toHaveLength(100);

    const fieldButton = [...host.querySelectorAll("button")].find((button) => button.textContent?.trim() === "pov 字段")!;
    fieldButton.click();
    expect(openChapterProperty).toHaveBeenCalledWith(chapters[0].path, "pov", fieldButton);
  });
});

describe("V047-D04：pov/characters/location 字段入口焦点与关闭返回", () => {
  const target = (): any => ({
    path: "书/正文/一章.md",
    title: "一章",
    kind: "chapter",
    values: { type: "chapter", title: "一章", pov: "书/人物/林澈.md", characters: ["书/人物/林澈.md"], location: "书/地点/灯塔.md" },
    originalValues: { type: "chapter", title: "一章", pov: "书/人物/林澈.md", characters: ["书/人物/林澈.md"], location: "书/地点/灯塔.md" },
  });

  function openModal(focusKey: string, trigger?: HTMLElement) {
    if (trigger) { document.body.append(trigger); trigger.focus(); }
    const modal = new PropertyCenterModal({} as never, {
      target: target(), focusKey, triggerElement: trigger, onSave: vi.fn(async () => undefined),
      candidates: () => [
        { value: "书/人物/林澈.md", label: "林澈" },
        { value: "书/地点/灯塔.md", label: "灯塔" },
      ],
    });
    modal.open();
    return modal;
  }

  it.each([
    ["pov", "添加视角"],
    ["characters", "添加在场"],
    ["location", "添加本章地点"],
  ] as const)("%s 聚焦可编辑输入，Tab 顺序不被弹窗结构改变，关闭返回触发入口", async (field, aria) => {
    const trigger = document.createElement("button");
    trigger.textContent = `${field} 字段`;
    const modal = openModal(field, trigger);
    await vi.waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe(aria));
    const input = document.activeElement as HTMLInputElement;
    const row = input.closest<HTMLElement>(".moxu-property-field")!;
    expect(row.dataset.propertyKey).toBe(field);
    expect(row.querySelector(".setting-item-name")?.textContent).toContain(field === "pov" ? "视角" : field === "characters" ? "在场" : "本章地点");

    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    expect(row.contains(document.activeElement) || document.activeElement?.tagName !== "BODY").toBe(true);
    modal.close();
    expect(document.activeElement).toBe(trigger);
  });

  it("只读目标字段回落到带 tabindex 与可见焦点环的字段容器", async () => {
    const modal = openModal("title");
    // title 本身可编辑；改用高级只读 type 验证同一兜底分支。
    modal.close();
    const readOnlyTarget = { ...target(), kind: "project", values: { ...target().values, folder: "书" }, originalValues: { ...target().originalValues, folder: "书" } };
    const trigger = document.createElement("button");
    document.body.append(trigger); trigger.focus();
    const readOnly = new PropertyCenterModal({} as never, { target: readOnlyTarget, focusKey: "type", onSave: vi.fn() });
    readOnly.open();
    (readOnly as any).showAdvanced = true;
    (readOnly as any).render();
    await vi.waitFor(() => {
      const row = document.querySelector<HTMLElement>('.moxu-property-field[data-property-key="type"]');
      expect(row?.classList.contains("moxu-property-field-focus")).toBe(true);
      expect(document.activeElement).toBe(row);
    });
    readOnly.close();
    expect(document.activeElement).toBe(trigger);
  });
});

describe("V047-D05：写作入口语义在重绘后仍可恢复", () => {
  it("原按钮失效时按写作模式入口找回新按钮；命令面板入口不返回旧节点", () => {
    const container = document.createElement("div");
    const old = document.createElement("button");
    old.className = "moxu-writing-button";
    old.setAttribute("aria-label", "写作模式");
    document.body.append(old);
    const replacement = old.cloneNode(true) as HTMLButtonElement;
    container.append(replacement);
    const identity = writingTriggerIdentity(old)!;
    old.remove();
    expect(identity).toBeDefined();
    expect(findWritingTriggerReplacement(container, identity)).toBe(replacement);

    const prompt = document.createElement("div");
    prompt.className = "prompt";
    const command = document.createElement("input");
    prompt.append(command);
    expect(writingTriggerIdentity(command)).toBeUndefined();
  });

  it("进入写作后宿主在每个采样点把焦点清空，0/30/120/300/800ms 均补回退出条", () => {
    const plugin = Object.create(MoxuPlugin.prototype) as Record<string, any>;
    const button = document.createElement("button");
    const scope = document.createElement("div");
    scope.append(button); document.body.append(scope);
    plugin.writingMode = { exit: vi.fn() };
    const timers = new Map<number, () => void>();
    vi.spyOn(window, "setTimeout").mockImplementation(((callback: TimerHandler, delay?: number) => {
      timers.set(Number(delay ?? 0), callback as () => void);
      return 0;
    }) as typeof window.setTimeout);
    plugin.reassertWritingFocus(() => plugin.writingMode ? button : null, scope);
    for (const ms of [0, 30, 120, 300, 800]) {
      (document.activeElement as HTMLElement | null)?.blur?.();
      document.body.focus();
      timers.get(ms)!();
      expect(document.activeElement, `${ms}ms`).toBe(button);
      expect(document.activeElement?.tagName).not.toBe("BODY");
    }
  });

  it("退出后每个采样点落 BODY 都回到有效主视图目标，且不再重建退出条", () => {
    const plugin = Object.create(MoxuPlugin.prototype) as Record<string, any>;
    const hero = document.createElement("button");
    hero.className = "mod-cta moxu-primary";
    const actions = document.createElement("div");
    actions.className = "moxu-write-actions";
    const heroWrap = document.createElement("div");
    heroWrap.className = "moxu-write-hero";
    heroWrap.append(actions); actions.append(hero);
    const content = document.createElement("div");
    content.append(heroWrap); document.body.append(content);
    const view = { contentEl: content } as unknown as MoxuView;
    plugin.writingMode = undefined;
    const timers = new Map<number, () => void>();
    vi.spyOn(window, "setTimeout").mockImplementation(((callback: TimerHandler, delay?: number) => {
      timers.set(Number(delay ?? 0), callback as () => void);
      return 0;
    }) as typeof window.setTimeout);
    plugin.restoreFocusAfterWritingMode(view, undefined);
    for (const ms of [0, 30, 120, 300, 800]) {
      (document.activeElement as HTMLElement | null)?.blur?.();
      document.body.focus();
      timers.get(ms)!();
      expect(document.activeElement, `${ms}ms`).toBe(hero);
      expect(document.querySelectorAll(".moxu-exit-bar")).toHaveLength(0);
    }
  });

  it("没有串行化或放宽默认并行测试配置", () => {
    const config = readFileSync(resolve(process.cwd(), "vitest.config.ts"), "utf8");
    expect(config).not.toContain("no-file-parallelism");
    expect(config).not.toContain("fileParallelism: false");
  });
});

describe("V047-D03 联调：坏 YAML 不显示当前版本已复核，合法回执主链不变", () => {
  function reviewHost(note: ReviewNote & EntityRecord, receipt?: ReturnType<typeof createReviewReceipt>): ReviewHost {
    return {
      app: {} as never, projectPath: PROJECT.path,
      receipts: receipt ? { [PROJECT.path]: { items: { [note.path]: receipt } } } : {},
      dataBlocked: false,
      evaluate: vi.fn(async (target) => {
        const { evaluateReviewReceipt } = await import("../src/domain/review-fingerprint");
        return evaluateReviewReceipt({
          kind: "entity-state", notePath: target.path, note: target.note, receipt,
          targetAvailable: !(note.readError || note.parseError),
          currentFileCreatedTime: note.fileCreatedTime,
        });
      }),
      confirm: vi.fn(), reloadLatest: vi.fn(), requestRender: vi.fn(), openNote: vi.fn(),
    };
  }

  it("旧 current 回执遇到 parseError 也优先显示目标不可用，且只有打开原笔记动作", () => {
    const good: ReviewNote & EntityRecord = {
      path: "书/人物/林澈.md", title: "林澈", kind: "character", aliases: [], mtime: 1, links: [],
      state: "保持沉默", status: "active", fileCreatedTime: 10,
    };
    const receipt = createReviewReceipt({ kind: "entity-state", note: good, mode: "fields-only", fileCreatedTime: 10 });
    const bad = { ...good, parseError: "YAML parse error" };
    const host = reviewHost(bad, receipt);
    const target: ReviewTarget = { kind: "entity-state", path: bad.path, title: bad.title, note: bad };
    const rowHost = document.createElement("div");
    const row = renderReviewRow(rowHost, host, target)!;
    expect(row.textContent).toContain("这条记录暂时无法读取，不能确认当前版本");
    expect(row.textContent).not.toContain("当前版本已复核");
    expect([...row.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["打开原笔记"]);

    const compactHost = document.createElement("div");
    const compact = renderReviewStatus(compactHost, host, target)!;
    expect(compact.textContent).not.toContain("当前版本已复核");
    expect(compact.classList.contains("is-warning")).toBe(true);
  });

  it("合法 actual→planned→actual 与 current 显示保持原领域语义", async () => {
    const source = chapter("书/正文/一.md", "一章");
    const actual: ChangeRecord = {
      ...change(1), path: "书/变化/决定.md", title: "决定", status: "actual",
      chapter: source.path, choice: "交出旧册",
    };
    const { hashReviewBody, evaluateReviewReceipt } = await import("../src/domain/review-fingerprint");
    const receipt = createReviewReceipt({
      kind: "change-actual", note: actual, mode: "fields-and-body", reviewedAt: "2026-12-16T00:00:00.000Z",
      bodySources: [{ path: source.path, bodySha256: hashReviewBody(source.body)! }],
    });
    const planned = { ...actual, status: "planned" } as ReviewNote;
    expect(evaluateReviewReceipt({ kind: "change-actual", notePath: actual.path, note: planned, receipt }).visible).toBe(false);
    const restored = evaluateReviewReceipt({
      kind: "change-actual", notePath: actual.path, note: actual, receipt,
      sources: [{ path: source.path, raw: source.body }],
    });
    expect(restored.status).toBe("current");
    expect(restored.receipt?.reviewedAt).toBe("2026-12-16T00:00:00.000Z");
  });
});
