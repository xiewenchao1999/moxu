// @vitest-environment happy-dom

import { beforeAll, describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { MoxuView } from "../src/ui/view";
import {
  defaultReferenceState,
  renderReferencePanel,
  type ReferenceActions,
} from "../src/ui/reference-ui";
import { renderReviewRow, type ReviewHost, type ReviewTarget } from "../src/ui/review-ui";
import { ReviewContentConflictError } from "../src/vault/review-service";
import type { VaultSnapshot } from "../src/vault/repository";
import type { ChapterRecord, EntityRecord } from "../src/domain/types";
import type { ChangeRecord } from "../src/domain/changes";
import type { App } from "obsidian";

beforeAll(() => {
  const window = new Window();
  for (const key of [
    "document", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLSelectElement",
    "KeyboardEvent", "Event", "Node", "MouseEvent", "requestAnimationFrame", "window",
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
    for (const [key, value] of Object.entries(options?.attr ?? {})) {
      if (key === "type" && tag === "input") (el as HTMLInputElement).type = value;
      else el.setAttribute(key, value);
    }
    this.append(el);
    return el;
  };
});

function chapter(path: string, title: string, order: number | undefined, body = "正文"): ChapterRecord {
  return {
    path, title, order, status: "draft", characters: [], links: [], linkedPaths: [],
    body: `---\ntype: chapter\n---\n${body}`, wordCount: body.length, mtime: 1, size: body.length,
    contentSha256: `sha-${path}`,
  };
}

function person(): EntityRecord {
  return {
    path: "书/人物/林澈.md", title: "林澈", kind: "character", aliases: [], mtime: 1, links: [],
    state: "保持沉默", desire: "查明旧册", fear: "失去同伴",
  };
}

function project() {
  return { path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "测试书", dailyGoal: 1000 };
}

function snapshot(chapters: ChapterRecord[], entities: EntityRecord[] = [], changes: ChangeRecord[] = []): VaultSnapshot {
  return { project: project(), chapters, entities, threads: [], arcs: [], changes, invalid: [] };
}

function actions(): ReferenceActions {
  return {
    openChapter: vi.fn(), openChapterProperty: vi.fn(), openChapterLine: vi.fn(), editChange: vi.fn(),
    openNote: vi.fn(), filterChangesByCharacter: vi.fn(), searchChangesByName: vi.fn(),
    showUnlinkedMentions: vi.fn(), showStructure: vi.fn(), reviewForEntry: () => undefined,
  };
}

function renderReferences(host: HTMLElement, snap: VaultSnapshot, state = defaultReferenceState(true)) {
  renderReferencePanel(host, {
    snapshot: snap, project: snap.project, entity: snap.entities[0], actions: actions(), allMarkdownPaths: [],
  }, state);
  return state;
}

function button(root: ParentNode, text: string): HTMLButtonElement {
  const found = [...root.querySelectorAll("button")].find((item) => item.textContent === text);
  if (!found) throw new Error(`找不到按钮：${text}`);
  return found;
}

function tab(view: MoxuView, id: string): HTMLButtonElement {
  const found = view.contentEl.querySelector<HTMLButtonElement>(`[role="tab"][data-tab="${id}"]`);
  if (!found) throw new Error(`找不到页签：${id}`);
  return found;
}

async function press(element: HTMLElement, key: string) {
  element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  await Promise.resolve();
  await Promise.resolve();
}

/** 完整页签条 + 真实设定页；其他一级页只替换正文，聚焦测试不依赖其内部实现。 */
function tabHarness(snap: VaultSnapshot) {
  const view = Object.create(MoxuView.prototype) as MoxuView;
  const plugin = {
    snapshot: snap, currentProject: snap.project, projects: [snap.project],
    reviewReceiptData: {}, pluginData: { isBlocked: false }, settings: { viewPrefs: {} },
    repo: { displayTitle: (path: string) => path },
    todayWords: () => 0, sessionWriting: () => 0, recentWriting: () => [],
    openNote: vi.fn(), editEntity: vi.fn(), createChange: vi.fn(),
  };
  Object.assign(view, {
    plugin, contentEl: document.createElement("div"), app: {
      workspace: {
        rootSplit: {}, getMostRecentLeaf: () => undefined, getActiveFile: () => undefined,
      },
      vault: { getMarkdownFiles: () => [], cachedRead: vi.fn() },
    },
    leaf: { getRoot: () => ({}) },
    referenceStates: new Map(), referenceOpenRequested: new Set(),
    selectedBiblePath: snap.entities[0]?.path, bibleSort: "appearance", bibleFilter: "",
    changeCharacter: undefined, tab: "plan", tabTouched: true,
    tabScroll: new Map(), checks: {},
  });
  const privateView = view as unknown as {
    latestChapters(): ChapterRecord[];
    contentWidth(): number;
    reviewHost(): unknown;
    reviewTarget(): unknown;
    renderPlan(parent: HTMLElement): void;
    renderWrite(parent: HTMLElement): void;
    renderThreads(parent: HTMLElement): void;
    renderProject(parent: HTMLElement): void;
    isSidebarView(): boolean;
  };
  privateView.latestChapters = () => snap.chapters;
  privateView.contentWidth = () => 1600;
  privateView.reviewHost = () => ({ projectPath: snap.project.path, receipts: {}, dataBlocked: false });
  privateView.reviewTarget = () => ({ kind: "entity-state", path: snap.entities[0].path, note: snap.entities[0] });
  privateView.renderPlan = (parent) => { parent.createEl("p", { text: "规划占位" }); };
  privateView.renderWrite = (parent) => { parent.createEl("p", { text: "写作占位" }); };
  privateView.renderThreads = (parent) => { parent.createEl("p", { text: "线索占位" }); };
  privateView.renderProject = (parent) => { parent.createEl("p", { text: "作品占位" }); };
  privateView.isSidebarView = () => false;
  view.contentEl.classList.add("moxu-view");
  document.body.append(view.contentEl);
  view.render();
  return view;
}

describe("V041-D01：复核内容冲突后的真实弹窗状态", () => {
  it("冲突后保持禁用和“请先重新读取”，再次派发 click 也不会重试旧表单；非冲突错误仍可重试", async () => {
    const note = person();
    const target: ReviewTarget = { kind: "entity-state", path: note.path, title: note.title, note };
    const confirm = vi.fn(async () => { throw new ReviewContentConflictError("YAML 已变化"); });
    const reloadLatest = vi.fn(async () => undefined);
    const host: ReviewHost = {
      app: {} as App, receipts: {}, dataBlocked: false,
      evaluate: async () => ({ visible: true, status: "none", emptyContent: false, fieldsChanged: false, bodyChanged: false, sourceUnavailable: false, identityMismatch: false, unsupportedVersion: false, reasons: [] }),
      confirm, reloadLatest, requestRender: vi.fn(), openNote: vi.fn(),
    };
    const rowHost = document.createElement("div");
    document.body.append(rowHost);
    const row = renderReviewRow(rowHost, host, target)!;
    button(row, "标记已复核").click();
    const modal = document.querySelector(".moxu-review-modal")!.closest(".modal") ?? document.querySelector(".moxu-review-modal")!.parentElement!;
    const submit = [...modal.querySelectorAll("button")].find((item) => item.textContent === "确认已复核")!;
    submit.click();
    await vi.waitFor(() => expect(submit.textContent).toBe("请先重新读取"));

    expect(submit.disabled).toBe(true);
    expect(modal.textContent).toContain("本次没有保存");
    expect(modal.textContent).toContain("重新读取最新内容");
    submit.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await Promise.resolve();
    expect(confirm).toHaveBeenCalledTimes(1);

    button(modal, "重新读取最新内容").click();
    expect(reloadLatest).toHaveBeenCalledTimes(1);
  });

  it("写入失败等非冲突错误仍恢复“重试保存”，与冲突路径区分", async () => {
    const note = person();
    const target: ReviewTarget = { kind: "entity-state", path: note.path, title: note.title, note };
    const host: ReviewHost = {
      app: {} as App, receipts: {}, dataBlocked: false,
      evaluate: async () => ({ visible: true, status: "none", emptyContent: false, fieldsChanged: false, bodyChanged: false, sourceUnavailable: false, identityMismatch: false, unsupportedVersion: false, reasons: [] }),
      confirm: vi.fn(async () => { throw new Error("data.json 写入失败"); }),
      reloadLatest: vi.fn(), requestRender: vi.fn(), openNote: vi.fn(),
    };
    const rowHost = document.createElement("div");
    document.body.append(rowHost);
    renderReviewRow(rowHost, host, target);
    button(rowHost, "标记已复核").click();
    const submit = button(document.body, "确认已复核");
    submit.click();
    await vi.waitFor(() => expect(submit.textContent).toBe("重试保存"));
    expect(submit.disabled).toBe(false);
  });
});

describe("V041-D02 + DR-v041-02：引用重绘前后的真实焦点", () => {
  it("首次展开不抢页签焦点；完整 MoxuView 中 Right/Home/End 始终切换活动页签", async () => {
    const first = chapter("书/正文/一.md", "一", 1, "[[林澈]]");
    const view = tabHarness(snapshot([first], [person()]));
    tab(view, "plan").focus();
    await press(tab(view, "plan"), "ArrowRight");
    expect(tab(view, "bible").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tab(view, "bible"));

    const details = view.contentEl.querySelector<HTMLDetailsElement>(".moxu-reference-section")!;
    details.open = true;
    // 模拟浏览器在页签重绘并恢复焦点后才派发首次 toggle。
    details.dispatchEvent(new Event("toggle"));
    await Promise.resolve();
    expect(view.contentEl.querySelector(".moxu-reference-body")).toBeTruthy();
    expect(document.activeElement).toBe(tab(view, "bible"));

    await press(document.activeElement as HTMLElement, "ArrowRight");
    expect(tab(view, "threads").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tab(view, "threads"));
    await press(document.activeElement as HTMLElement, "Home");
    expect(tab(view, "write").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tab(view, "write"));
    await press(document.activeElement as HTMLElement, "End");
    expect(tab(view, "project").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tab(view, "project"));
  });

  it("键盘聚焦 summary 展开后焦点留在新 summary；后台 toggle 不抢任何焦点", () => {
    const first = chapter("书/正文/一.md", "一", 1, "[[林澈]]");
    const host = document.createElement("div");
    document.body.append(host);
    renderReferences(host, snapshot([first], [person()]), defaultReferenceState(false));
    let details = host.querySelector<HTMLDetailsElement>(".moxu-reference-section")!;
    let summary = details.querySelector("summary")!;
    summary.focus();
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
    summary = host.querySelector(".moxu-reference-section > summary")!;
    expect(document.activeElement).toBe(summary);

    const outside = document.createElement("button");
    document.body.append(outside);
    outside.focus();
    details = host.querySelector<HTMLDetailsElement>(".moxu-reference-section")!;
    details.open = false;
    details.dispatchEvent(new Event("toggle"));
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
    expect(document.activeElement).toBe(outside);
  });

  it("类型按钮和原因下拉重绘后恢复对应控件；无结果时清除筛选后落到结果标题，任何路径不落 BODY", () => {
    const first = chapter("书/正文/一.md", "一", 1, "[[林澈]]");
    const host = document.createElement("div");
    document.body.append(host);
    const state = renderReferences(host, snapshot([first], [person()]));

    const chapterFilter = host.querySelector<HTMLButtonElement>('[data-reference-type="chapter"]')!;
    chapterFilter.focus();
    chapterFilter.click();
    expect(document.activeElement).toBe(host.querySelector('[data-reference-type="chapter"]'));
    expect(document.activeElement?.tagName).not.toBe("BODY");

    const reason = host.querySelector<HTMLSelectElement>(".moxu-reference-reason")!;
    reason.value = "location";
    reason.dispatchEvent(new Event("change", { bubbles: true }));
    expect(host.querySelector(".moxu-reference-empty")?.textContent).toContain("当前筛选没有显式引用");
    expect(document.activeElement).toBe(host.querySelector(".moxu-reference-reason"));
    expect(document.activeElement?.tagName).not.toBe("BODY");

    const clear = host.querySelector<HTMLButtonElement>(".moxu-reference-clear")!;
    clear.focus();
    clear.click();
    expect(document.activeElement).toBe(host.querySelector(".moxu-reference-result-title") ?? host.querySelector(".moxu-reference-coverage"));
    expect(document.activeElement?.tagName).not.toBe("BODY");
    expect(state.type).toBe("all");
    expect(state.reason).toBe("all");

    reason.value = "location";
    reason.dispatchEvent(new Event("change", { bubbles: true }));
    const clearWithoutFocus = host.querySelector<HTMLButtonElement>(".moxu-reference-clear")!;
    clearWithoutFocus.click();
    expect(document.activeElement).toBe(host.querySelector(".moxu-reference-result-title") ?? host.querySelector(".moxu-reference-coverage"));
    expect(document.activeElement?.tagName).not.toBe("BODY");
  });
});

describe("DR-v041-01：异常 order 统一置后", () => {
  it("2、10×2、20 显示为 2、20、10甲、10乙；缺失/非有限同样未知，变化来源章同口径", () => {
    const chapters = [
      chapter("书/正文/2.md", "2", 2, "[[林澈]]"),
      chapter("书/正文/10a.md", "10甲", 10, "[[林澈]]"),
      chapter("书/正文/10b.md", "10乙", 10, "[[林澈]]"),
      chapter("书/正文/20.md", "20", 20, "[[林澈]]"),
      chapter("书/正文/missing.md", "缺失", undefined, "[[林澈]]"),
      chapter("书/正文/nan.md", "非有限", Number.NaN, "[[林澈]]"),
    ];
    const changes: ChangeRecord[] = [
      ...chapters.slice(0, 4).map((source, index) => ({
        path: `书/变化/${index}.md`, title: `变化${source.title}`, status: "planned" as const,
        chapter: source.path, characters: [person().path], prior: [], links: [], mtime: index + 1,
      })),
      {
        path: "书/变化/未解析.md", title: "无来源", status: "planned" as const,
        chapter: "missing:未知章", characters: [person().path], prior: [], links: [], mtime: 9,
      },
    ];
    const host = document.createElement("div");
    document.body.append(host);
    renderReferences(host, snapshot(chapters, [person()], changes));

    const chapterTitles = [...host.querySelectorAll(".moxu-reference-group")]
      .find((group) => group.querySelector("h4")?.textContent?.startsWith("章节"))!
      .querySelectorAll(".moxu-reference-entry-title");
    expect([...chapterTitles].map((item) => item.textContent)).toEqual(["2", "20", "10甲", "10乙", "非有限", "缺失"]);
    expect(host.textContent).not.toContain("undefined");
    const unknownRows = [...host.querySelectorAll(".moxu-reference-entry")].filter((row) => row.textContent?.includes("10甲") || row.textContent?.includes("10乙"));
    expect(unknownRows.length).toBe(4);
    for (const row of unknownRows) expect(row.textContent).toContain("顺序未知");

    const changeRows = [...host.querySelectorAll(".moxu-reference-group")]
      .find((group) => group.querySelector("h4")?.textContent?.startsWith("变化"))!
      .querySelectorAll(".moxu-reference-entry");
    const changeSources = [...changeRows].map((row) => row.querySelector(".moxu-reference-source")?.textContent);
    expect(changeSources).toHaveLength(5);
    expect([...changeRows].at(-1)?.textContent).toContain("来源章未解析");
    expect(changeSources.every((text) => !text?.includes("第 10 章"))).toBe(true);
    expect(changeSources.filter((text) => text?.includes("顺序未知"))).toHaveLength(2);
    expect(changeSources.filter((text) => text?.includes("第 02 章"))).toHaveLength(1);
    expect(changeSources.filter((text) => text?.includes("第 20 章"))).toHaveLength(1);
  });
});

describe("DR-v041-03/04：窄屏计数与弱分隔线源码/DOM 回归", () => {
  it("真实引用 summary 保留计数；≤560 只对引用区恢复 display，其他 count 仍隐藏", () => {
    const css = readFileSync(resolve(process.cwd(), "styles.css"), "utf8");
    const narrow = css.slice(css.indexOf("@container moxu (max-width: 560px) {"), css.indexOf("@container moxu (max-width: 560px) {") + 30000);
    expect(narrow).toContain(":is(.moxu-view, .modal) .moxu-count {\n  display: none;\n}");
    expect(narrow).toMatch(/\.moxu-reference-section \.moxu-count\s*\{[^}]*display:\s*inline-block/);
    expect(css).not.toContain("--moxu-border-quiet");
    expect(css).toContain("--moxu-line-quiet: var(--background-modifier-border)");
    expect(css).toMatch(/\.moxu-kv-review \.moxu-review-row\s*\{[^}]*margin:\s*8px 0 6px;/);
    expect(css).not.toMatch(/\.moxu-kv-review \.moxu-review-row\s*\{[^}]*border-top:\s*0/);
    expect(css).not.toMatch(/\.moxu-kv-review \.moxu-review-row\s*\{[^}]*padding-top:\s*0/);

    const first = chapter("书/正文/一.md", "一", 1, "[[林澈]]");
    const host = document.createElement("div");
    document.body.append(host);
    renderReferences(host, snapshot([first], [person()]), defaultReferenceState(false));
    const count = host.querySelector(".moxu-reference-section > summary .moxu-count")!;
    expect(count.textContent).toBe("1 条记录");
    expect(count.isConnected).toBe(true);
  });
});
