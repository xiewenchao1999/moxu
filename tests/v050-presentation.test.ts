// @vitest-environment happy-dom
/**
 * v0.5 W1：160 行处置映射、语义接线、默认态收敛、按需不预建、焦点与窄屏、原生质感样式契约。
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { MoxuView } from "../src/ui/view";
import { ChecksController } from "../src/ui/checks-ui";
import { FreshScanCoordinator } from "../src/vault/fresh-scan";
import { defaultVocabulary } from "../src/knowledge/vocabulary";
import {
  CHAPTER_FIELD_LABELS,
  CHAPTER_STATUS_LABELS,
  CHANGE_STATUS_LABELS,
  CHARACTER_FIELD_LABELS,
  ENTITY_KIND_LABELS,
  FORESHADOW_STATUS_LABELS,
} from "../src/domain/labels";
import { projectDailyQuota } from "../src/domain/planning";
import {
  DISPOSITION_ORDER,
  PURE_DISPLAY_DEFAULT_ROWS,
  PRESENTATION_ROWS,
  PRESENTATION_TOTAL,
  dispositionCounts,
  findPresentationRow,
} from "../src/ui/presentation-v050";
import type MoxuPlugin from "../main";
import type { VaultSnapshot } from "../src/vault/repository";
import type { ArcRecord, ChapterRecord, EntityRecord, ForeshadowRecord, ProjectRecord } from "../src/domain/types";
import type { ChangeRecord } from "../src/domain/changes";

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
      this.modalEl.tabIndex = -1;
      document.body.append(this.containerEl);
    }
    open() { if (!this.isOpen) { this.isOpen = true; this.onOpen(); } }
    close() { if (!this.isOpen) return; this.isOpen = false; this.onClose(); this.containerEl.remove(); }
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
    "HTMLSelectElement", "HTMLOptionElement", "HTMLDetailsElement", "Event", "MouseEvent",
    "KeyboardEvent", "InputEvent", "Node", "requestAnimationFrame", "window", "MutationObserver",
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
  interface Options { cls?: string; text?: string; value?: string; attr?: Record<string, string> }
  function make(parent: HTMLElement, tag: string, options?: Options) {
    const el = parent.ownerDocument.createElement(tag);
    if (options?.cls) el.className = options.cls;
    if (options?.text !== undefined) el.textContent = options.text;
    if (options?.value !== undefined && "value" in el) (el as HTMLInputElement).value = options.value;
    for (const [key, value] of Object.entries(options?.attr ?? {})) {
      if (value === undefined || value === null) continue;
      setAttr(el, key, value);
    }
    parent.append(el);
    if (tag === "option" && options?.attr && "selected" in options.attr) (el as HTMLOptionElement).selected = true;
    return el;
  }
  function setAttr(el: Element, key: string, value: string) {
    if (key === "type" && el.tagName === "INPUT") (el as HTMLInputElement).type = value;
    else el.setAttribute(key, value);
  }
});

beforeEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const PROJECT: ProjectRecord = {
  path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "雾港",
  dailyGoal: 500, wordTarget: 5000, deadline: "2026-12-20", premise: "谁想离开雾港，又被什么留下。",
};

function chapter(index: number, patch: Partial<ChapterRecord> = {}): ChapterRecord {
  return {
    path: `书/正文/第${String(index).padStart(2, "0")}章.md`,
    title: `第${index}章`,
    order: index * 10,
    status: index === 3 ? "final" : "draft",
    characters: [], links: [], linkedPaths: [], unresolvedLinks: [],
    wordCount: index === 1 ? 259 : 100,
    body: `---\ntype: chapter\n---\n## 第一节\n正文 ${index}`,
    mtime: index, size: 100,
    contentSha256: `content-${index}`, metadataSha256: `meta-${index}`,
    plannedWordCount: 800,
    summary: `摘要 ${index}`,
    outline: index === 2 ? undefined : `章纲 ${index}`,
    goal: "目标",
    conflict: "阻力",
    outcome: "结果与代价",
    information: "信息变化",
    hook: "章末牵引",
    ...patch,
  };
}

const ARCS: ArcRecord[] = [
  { path: "书/卷弧/第一卷.md", title: "第一卷", status: "open", links: [], mtime: 1, order: 1 },
  { path: "书/卷弧/第二卷.md", title: "第二卷", status: "open", links: [], mtime: 2, order: 2 },
];

const CHARACTERS: EntityRecord[] = [
  {
    path: "书/人物/林澈.md", title: "林澈", kind: "character", aliases: ["阿澈"], mtime: 1, links: [],
    summary: "码头修船匠", state: "决定查阅旧册", desire: "查明真相", fear: "失去同伴",
  },
  {
    path: "书/人物/老周.md", title: "老周", kind: "character", aliases: [], mtime: 2, links: [],
    summary: "灯塔看守", state: "守住渡口",
  },
];

const CHANGES: ChangeRecord[] = [
  {
    path: "书/变化/实.md", title: "林澈选择隐瞒", status: "actual",
    chapter: "书/正文/第01章.md", characters: ["书/人物/林澈.md"],
    pressure: "压力", choice: "实际选择", consequence: "直接后果", cost: "代价",
    after: "之后", prior: [], links: [], mtime: 1,
  },
  {
    path: "书/变化/计.md", title: "准备坦白", status: "planned",
    chapter: "书/正文/第01章.md", characters: [], plan: "准备坦白", prior: [], links: [], mtime: 2,
  },
];

function makeSnapshot(overrides: Partial<VaultSnapshot> = {}): VaultSnapshot {
  const chapters = overrides.chapters ?? [
    chapter(1, { arc: ARCS[0].path, characters: ["书/人物/林澈.md"], pov: "书/人物/林澈.md" }),
    chapter(2, { arc: ARCS[0].path }),
    chapter(3, { arc: ARCS[1].path }),
  ];
  return {
    project: PROJECT,
    chapters,
    arcs: overrides.arcs ?? ARCS,
    entities: overrides.entities ?? [
      ...CHARACTERS,
      { path: "书/地点/灯塔.md", title: "灯塔", kind: "location", aliases: [], mtime: 3, links: [], summary: "旧印所在" },
      { path: "书/世界观/雾.md", title: "雾", kind: "rule", aliases: [], mtime: 4, links: [], rule: "雾会吞没声音" },
    ],
    threads: overrides.threads ?? [
      { path: "书/伏笔/旧印.md", title: "旧印", status: "open", links: [], mtime: 1, planted: "书/正文/第01章.md", deadline: "第三卷" },
    ],
    changes: overrides.changes ?? CHANGES,
    invalid: overrides.invalid ?? [],
    ...overrides,
  };
}

function viewHarness(options: {
  tab: "write" | "plan" | "bible" | "threads" | "project";
  width?: number;
  sidebar?: boolean;
  snapshot?: VaultSnapshot;
  project?: ProjectRecord;
  activePath?: string;
  todayWords?: number;
  sessionWords?: number;
  recentWriting?: (path: string, days: number) => Array<{ date: string; words: number }>;
  writingMode?: boolean;
} = { tab: "write" }) {
  const width = options.width ?? 1200;
  const sidebar = !!options.sidebar;
  const project = options.project ?? PROJECT;
  const snap = options.snapshot ?? makeSnapshot({ project });
  const activePath = options.activePath;
  const leafRoot = sidebar ? { sidebar: true } : {};
  const leaf = { getRoot: () => leafRoot };
  const workspace = {
    rootSplit: {}, on: vi.fn(() => ({})),
    getActiveFile: () => (activePath ? { path: activePath } : null),
    getMostRecentLeaf: () => undefined, activeLeaf: leaf, setActiveLeaf: vi.fn(),
    getLeavesOfType: () => [], revealLeaf: vi.fn(async () => undefined),
  };
  const cachedRead = vi.fn(async () => "---\ntype: location\n---\n# 灯塔\n\n旧印藏在灯塔下的石缝里。");
  const app = {
    workspace,
    vault: {
      on: vi.fn(() => ({})),
      getMarkdownFiles: () => snap.chapters.map((item) => ({ path: item.path })),
      getFileByPath: (path: string) => (path ? { path } : null),
      cachedRead,
    },
  };
  const editProject = vi.fn(async () => undefined);
  const plugin = {
    app, snapshot: snap, currentProject: project, projects: [project],
    settings: {
      overdueThreshold: 8,
      viewPrefs: { listDensity: "standard", showSessionGoal: true, sidebarTab: "write" },
      templates: {}, followActiveNote: true, countMode: "mixed",
    },
    pluginData: { isBlocked: false }, reviewReceiptData: {}, knowledgeVocabulary: defaultVocabulary(),
    proofreadIgnores: new Set<string>(), sensitiveIgnored: new Set<string>(),
    repo: { displayTitle: (path: string) => path.split("/").pop()?.replace(/\.md$/i, "") ?? path },
    todayWords: () => options.todayWords ?? 0,
    sessionWriting: () => options.sessionWords ?? 0,
    recentWriting: options.recentWriting ?? (() => []),
    todayStats: {},
    onProjectChanged: vi.fn(() => () => undefined), onWordsChanged: vi.fn(() => () => undefined),
    reloadSnapshot: vi.fn(async () => snap), setViewPrefs: vi.fn(async () => undefined),
    openChapter: vi.fn(async () => true), openNote: vi.fn(async () => undefined),
    editProject, editChapterProperties: vi.fn(), openOutline: vi.fn(async () => undefined),
    createChange: vi.fn(), createFork: vi.fn(), reportError: vi.fn(), freshScan: {},
    templatePreview: () => ({ empty: true, fields: [], ignoredKeys: [] }),
    averageRecordedWriting: (path: string, days: number) => {
      const series = (options.recentWriting ?? (() => []))(path, days);
      const recorded = series.filter((item) => item.words > 0);
      return { average: recorded.length ? Math.round(recorded.reduce((sum, item) => sum + item.words, 0) / recorded.length) : 0, recordedDays: recorded.length };
    },
    writingStreakDays: () => 0,
    sessionWritingSpeed: () => ({ words: 0, elapsedMinutes: 0, wordsPerMinute: 0 }),
  } as unknown as MoxuPlugin;
  const view = new MoxuView(leaf as never, plugin);
  const content = document.createElement("main");
  content.className = sidebar ? "moxu-view moxu-view-sidebar" : "moxu-view";
  if (options.writingMode) content.classList.add("is-writing-mode");
  document.body.append(content);
  Object.defineProperty(content, "clientWidth", { configurable: true, get: () => width });
  Object.assign(view, {
    contentEl: content, app, leaf, tab: options.tab, tabTouched: true, closed: false,
    companionTab: "write", confirmedChapterPath: activePath ?? snap.chapters[0]?.path,
    bibleSubview: "cards", bibleKind: "", threadSubview: "foreshadow", threadView: "board",
  });
  (view as unknown as { isSidebarView: () => boolean }).isSidebarView = () => sidebar;
  (view as unknown as { contentWidth: () => number }).contentWidth = () => width;
  view.render();
  return { view, content, plugin, app, snapshot: snap, editProject, cachedRead };
}

function openDetails(details: HTMLDetailsElement) {
  if (details.open) return;
  details.open = true;
  details.dispatchEvent(new Event("toggle"));
}

function buttonByText(root: ParentNode, text: string): HTMLButtonElement | undefined {
  return [...root.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent?.trim() === text);
}

describe("v0.5 处置表 160 行与统一术语映射", () => {
  it("160 行完整、编号唯一、五类处置合计 49/38/49/21/3", () => {
    expect(PRESENTATION_ROWS).toHaveLength(PRESENTATION_TOTAL);
    expect(new Set(PRESENTATION_ROWS.map((row) => row.id)).size).toBe(160);
    expect(dispositionCounts()).toEqual({
      常驻: 49, 条件出现: 38, 按需展开: 49, 合并: 21, 移除: 3,
    });
    expect(DISPOSITION_ORDER).toHaveLength(5);
    const groupCounts: Record<string, number> = {};
    for (const row of PRESENTATION_ROWS) groupCounts[row.group] = (groupCounts[row.group] ?? 0) + 1;
    expect(groupCounts).toEqual({ G: 14, W: 27, P: 23, B: 19, T: 24, J: 15, S: 15, M: 15, ST: 8 });
    for (const id of PURE_DISPLAY_DEFAULT_ROWS) {
      expect(findPresentationRow(id)?.disposition, id).toBe("常驻");
    }
    expect(PURE_DISPLAY_DEFAULT_ROWS).toEqual(["G-02", "G-06", "W-05", "W-10", "W-22", "P-14"]);
  });

  it("裁定 E 术语表：唯一文案与禁用变体", () => {
    expect(CHAPTER_STATUS_LABELS).toEqual({ outlined: "章纲", draft: "初稿", revising: "修订中", final: "定稿", archived: "归档" });
    expect(CHANGE_STATUS_LABELS).toEqual({ actual: "成稿事实", planned: "计划中" });
    expect(FORESHADOW_STATUS_LABELS).toEqual({ open: "未兑现", paid: "已兑现", abandoned: "已放弃" });
    expect(ENTITY_KIND_LABELS).toEqual({
      character: "人物", background: "故事背景", location: "地点",
      faction: "势力", item: "物品", rule: "世界规则", entity: "其他设定",
    });
    expect(CHAPTER_FIELD_LABELS).toEqual({
      outline: "章纲", goal: "目标", conflict: "阻力", outcome: "结果与代价",
      information: "信息变化", hook: "章末牵引", summary: "成稿摘要",
    });
    expect(CHARACTER_FIELD_LABELS).toEqual({
      summary: "一句话说明", state: "当前状态", desire: "欲望", fear: "恐惧",
      flaw: "误判", boundary: "边界", voice: "语言",
    });
  });
});

describe("v0.5 全局壳、页签、页脚与页头降噪", () => {
  it("页头只保留作品 + 全书 + 今日；不渲染章数/本次 0/今日需写/还需/落后", () => {
    const h = viewHarness({ tab: "write" });
    const header = h.content.querySelector<HTMLElement>(".moxu-header")!;
    expect(header.textContent).toContain("全书");
    expect(header.textContent).toContain("459 / 5,000 字");
    expect(header.textContent).toContain("今日 0 / 500");
    expect(header.textContent).not.toContain("今日需写");
    expect(header.textContent).not.toContain("本次 0 字");
    expect(header.textContent).not.toContain("还需");
    expect(header.textContent).not.toContain("落后");
    expect(header.textContent).not.toContain("3 章");
    expect(h.content.querySelector(".moxu-goal-row")).toBeNull();
  });

  it("页签计数带单位与分母，核对问题数不进页签", () => {
    const h = viewHarness({ tab: "write" });
    const tabs = [...h.content.querySelectorAll<HTMLButtonElement>(".moxu-tabs .moxu-tab")];
    expect(tabs).toHaveLength(5);
    const plan = tabs.find((tab) => tab.dataset.tab === "plan")!;
    const bible = tabs.find((tab) => tab.dataset.tab === "bible")!;
    const threads = tabs.find((tab) => tab.dataset.tab === "threads")!;
    expect(plan.textContent).toContain("3 章");
    expect(plan.getAttribute("aria-label")).toContain("3 章");
    expect(bible.textContent).toContain("4 条");
    expect(threads.textContent).toContain("3 条");
    expect(threads.getAttribute("aria-label")).toContain("3 条");
  });

  it("页脚默认只有 26px 空条：无三句口径、无作品设置、无选区节点", () => {
    const h = viewHarness({ tab: "write" });
    const footer = h.content.querySelector<HTMLElement>(".moxu-footer")!;
    expect(footer.children).toHaveLength(0);
    expect(footer.textContent).toBe("");
    expect(footer.querySelector(".moxu-selection-count")).toBeNull();
    const selected = viewHarness({ tab: "write" });
    Object.assign(selected.view, { selectionWords: () => 12 });
    selected.view.render();
    expect(selected.content.querySelector(".moxu-footer .moxu-selection-count")?.textContent).toBe("选区 12 字");
  });

  it("作品设置入口收敛：工具栏/页头菜单/侧栏更多；页面无并排编辑目标与更多设置", () => {
    const h = viewHarness({ tab: "project" });
    expect(buttonByText(h.content, "作品设置")).toBeTruthy();
    expect(buttonByText(h.content, "编辑目标")).toBeUndefined();
    expect(h.content.textContent).not.toContain("更多设置");
    buttonByText(h.content, "作品设置")!.click();
    expect(h.editProject).toHaveBeenCalledTimes(1);
    const sidebar = viewHarness({ tab: "write", sidebar: true, width: 300 });
    sidebar.content.querySelector<HTMLButtonElement>('.moxu-companion-segmented [data-tab="more"]')!.click();
    const actionGroups = [...sidebar.content.querySelectorAll(".moxu-companion-actions")];
    const globalActions = actionGroups.at(-1)!;
    expect(globalActions.textContent).toContain("作品设置");
    expect(globalActions.textContent).not.toContain("在主区域打开完整工作台");
  });
});

describe("v0.5 写作页默认态与披露阶梯", () => {
  it("Hero 标题并入下拉，无独立 h2/卷/视角文本；单一进度条与单一可见百分比；本次=0 不渲染", () => {
    const active = "书/正文/第01章.md";
    const h = viewHarness({ tab: "write", activePath: active });
    const hero = h.content.querySelector<HTMLElement>(".moxu-write-hero")!;
    expect(hero.querySelector("h2")).toBeNull();
    const select = hero.querySelector<HTMLSelectElement>(".moxu-chapter-select")!;
    expect(select.value).toBe(active);
    expect(select.getAttribute("title")).toContain("第一卷");
    expect(select.getAttribute("title")).toContain("视角");
    expect(hero.textContent).not.toContain("第一卷");
    expect(hero.textContent).not.toContain("视角 林澈");
    expect(hero.querySelectorAll(".moxu-progress").length).toBe(1);
    expect(hero.textContent).not.toContain("本次 0 字");
    expect(hero.textContent).toContain("259 / 800 字");
  });

  it("复核 chip 合并后保留原动作：点击打开复核确认弹窗", () => {
    const h = viewHarness({ tab: "write", activePath: "书/正文/第01章.md" });
    const chip = h.content.querySelector<HTMLButtonElement>(".moxu-review-chip")!;
    expect(chip.tagName).toBe("BUTTON");
    expect(chip.getAttribute("aria-label")).toContain("复核状态");
    chip.click();
    const modal = document.querySelector<HTMLElement>(".modal-container .modal")!;
    expect(modal).toBeTruthy();
    expect(modal.textContent).toContain("复核");
    expect(modal.textContent).toContain("第1章");
  });

  it("前情提要首条合并后仍可跳章（保留原动作）", async () => {
    const h = viewHarness({ tab: "write", activePath: "书/正文/第03章.md" });
    const first = h.content.querySelector<HTMLButtonElement>(".moxu-recap-row .moxu-link")!;
    expect(first.textContent).toContain("第2章");
    first.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(h.plugin.openChapter).toHaveBeenCalledWith("书/正文/第02章.md");
  });

  it("本次>0 显示「本次 N 字」；无 summary 时复核 chip 给出指定文案", () => {
    const active = "书/正文/第01章.md";
    const snapshot = makeSnapshot({
      chapters: [chapter(1, { arc: ARCS[0].path, summary: undefined }), chapter(2, { arc: ARCS[0].path })],
    });
    const h = viewHarness({ tab: "write", activePath: active, snapshot, sessionWords: 123 });
    expect(h.content.querySelector(".moxu-write-hero")?.textContent).toContain("本次 123 字");
    const summaryCard = [...h.content.querySelectorAll<HTMLElement>(".moxu-panel")].find((node) => node.textContent?.includes("成稿摘要"))!;
    expect(summaryCard.querySelector(".moxu-review-chip")?.textContent).toBe("写成稿摘要后可记录复核");
    expect(summaryCard.querySelector(".moxu-review-row")).toBeNull();
    expect(summaryCard.textContent).not.toContain("尚未记录复核版本");
  });

  it("前情提要首条承载上一章；第一章只出现一条统一空态；无独立上一章卡", () => {
    const third = viewHarness({ tab: "write", activePath: "书/正文/第03章.md" });
    const firstRow = third.content.querySelector<HTMLElement>(".moxu-recap-row")!;
    expect(firstRow.textContent).toContain("第2章");
    expect(third.content.textContent).not.toContain("顺序前一章衔接");
    expect(third.content.querySelector(".moxu-previous-summary")).toBeNull();

    const first = viewHarness({ tab: "write", activePath: "书/正文/第01章.md" });
    expect(first.content.textContent).toContain("本章之前还没有章节。");
    expect(first.content.textContent).not.toContain("这是第一章。");
  });

  it("章纲 5 字段标签统一、仅显示有值项；地点与规则默认折叠且不预建内容", () => {
    const active = "书/正文/第01章.md";
    const snapshot = makeSnapshot({
      chapters: [{ ...chapter(1, { arc: ARCS[0].path }), characters: ["书/人物/林澈.md"], location: "书/地点/灯塔.md" }],
    });
    const h = viewHarness({ tab: "write", activePath: active, snapshot });
    const planCard = [...h.content.querySelectorAll<HTMLElement>(".moxu-panel")].find((node) => node.classList.contains("moxu-plan"))!;
    const labels = [...planCard.querySelectorAll(".moxu-plan-row > span")].map((span) => span.textContent);
    expect(labels).toEqual(["目标", "阻力", "结果与代价", "信息变化", "章末牵引"]);
    expect(planCard.textContent).not.toContain("冲突");
    expect(planCard.textContent).not.toContain("钩子");
    const world = h.content.querySelector<HTMLDetailsElement>(".moxu-world-card")!;
    expect(world.open).toBe(false);
    expect(world.querySelector(".moxu-ref")).toBeNull();
    expect(world.querySelector("summary")?.textContent).toContain("地点与规则");
    openDetails(world);
    expect(world.querySelector(".moxu-ref")).toBeTruthy();
  });

  it("本章伏笔/人物变化计数带单位、状态统一、默认各最多 8 条可展开", () => {
    const active = "书/正文/第01章.md";
    const threads: ForeshadowRecord[] = Array.from({ length: 10 }, (_, index) => ({
      path: `书/伏笔/${index}.md`, title: `伏笔${index}`, status: index === 0 ? "paid" : index === 1 ? "abandoned" : "open",
      links: [], mtime: index, planted: active,
    }));
    const changes: ChangeRecord[] = Array.from({ length: 10 }, (_, index) => ({
      path: `书/变化/${index}.md`, title: `变化${index}`, status: index % 2 ? "planned" : "actual",
      chapter: active, characters: [], prior: [], links: [], mtime: index,
    }));
    const snapshot = makeSnapshot({ chapters: [chapter(1, { arc: ARCS[0].path })], threads, changes });
    const h = viewHarness({ tab: "write", activePath: active, snapshot });
    const threadCard = [...h.content.querySelectorAll<HTMLElement>(".moxu-panel")].find((node) => node.textContent?.includes("本章伏笔"))!;
    expect(threadCard.querySelector("h3")?.textContent).toBe("本章伏笔 10");
    expect(threadCard.querySelectorAll(".moxu-thread-row")).toHaveLength(8);
    expect(threadCard.textContent).toContain("已兑现");
    expect(threadCard.textContent).toContain("已放弃");
    buttonByText(threadCard, "展开全部 10 条")!.click();
    const expanded = [...h.content.querySelectorAll<HTMLElement>(".moxu-panel")].find((node) => node.textContent?.includes("本章伏笔"))!;
    expect(expanded.querySelectorAll(".moxu-thread-row")).toHaveLength(10);

    const changeCard = [...h.content.querySelectorAll<HTMLElement>(".moxu-panel")].find((node) => node.textContent?.includes("本章人物变化"))!;
    expect(changeCard.querySelector("h3")?.textContent).toBe("本章人物变化 10");
    expect(changeCard.textContent).toContain("成稿事实");
    expect(changeCard.textContent).toContain("计划中");
    expect(changeCard.querySelectorAll(".moxu-change-row")).toHaveLength(8);
    expect(changeCard.textContent).toContain("查看全部人物变化");
  });

  it("写作模式保留左栏必需卡与折叠行，不依赖被隐藏的右栏", () => {
    const h = viewHarness({ tab: "write", activePath: "书/正文/第01章.md", writingMode: true });
    const main = h.content.querySelector(".moxu-write-main")!;
    expect(main.textContent).toContain("前情提要");
    expect(main.textContent).toContain("章纲");
    expect(main.textContent).toContain("成稿摘要");
    expect(main.querySelector(".moxu-world-card")).toBeTruthy();
    expect(main.textContent).toContain("本章伏笔");
    expect(main.textContent).toContain("本章人物变化");
    expect(h.content.querySelector(".moxu-aside")).toBeNull();
    expect(h.content.querySelector(".moxu-lookup")).toBeNull();
    expect(h.content.querySelector(".moxu-exit-bar")?.textContent).toContain("退出写作模式 · Esc");
  });
});

describe("v0.5 规划页默认只展开当前卷与行去重", () => {
  it("仅当前卷展开并构建行；其余卷只建 summary，折叠不丢筛选", () => {
    const h = viewHarness({ tab: "plan", activePath: "书/正文/第01章.md" });
    const groups = [...h.content.querySelectorAll<HTMLDetailsElement>(".moxu-plan-group")];
    expect(groups).toHaveLength(2);
    expect(groups[0].open).toBe(true);
    expect(groups[1].open).toBe(false);
    expect(groups[0].querySelectorAll(".moxu-plan-item")).toHaveLength(2);
    expect(groups[1].querySelectorAll(".moxu-plan-item")).toHaveLength(0);
    openDetails(groups[1]);
    expect(groups[1].querySelectorAll(".moxu-plan-item")).toHaveLength(1);
  });

  it("行内显示排序位置 1/2/3、无卷名/状态点/章纲存在点；缺章纲才出现文字标记", () => {
    const h = viewHarness({ tab: "plan", activePath: "书/正文/第01章.md" });
    const row = h.content.querySelector<HTMLElement>(".moxu-plan-item")!;
    expect(row.querySelector(".moxu-plan-item-order")?.textContent).toBe("1");
    expect(row.textContent).not.toContain("10");
    expect(row.textContent).not.toContain("第一卷");
    expect(row.querySelector(".moxu-status-dot")).toBeNull();
    expect(row.querySelector(".moxu-outline-dot")).toBeNull();
    expect(row.querySelector(".moxu-plan-missing-outline")).toBeNull();
    expect(row.querySelectorAll("button.moxu-status")).toHaveLength(1);
    expect(row.querySelectorAll(".moxu-goal")).toHaveLength(1);
    const secondRow = [...h.content.querySelectorAll<HTMLElement>(".moxu-plan-item")][1];
    expect(secondRow.querySelector(".moxu-plan-missing-outline")?.textContent).toBe("缺章纲");
  });

  it("1 卷不渲染卷筛选，≥2 卷才出现；故事前提默认折叠不预建", () => {
    const oneArc = viewHarness({ tab: "plan", snapshot: makeSnapshot({ arcs: [ARCS[0]] }) });
    expect(oneArc.content.querySelector('select[aria-label="按卷筛选"]')).toBeNull();
    const twoArcs = viewHarness({ tab: "plan" });
    expect(twoArcs.content.querySelector('select[aria-label="按卷筛选"]')).toBeTruthy();
    const premise = twoArcs.content.querySelector<HTMLDetailsElement>(".moxu-premise")!;
    expect(premise.open).toBe(false);
    expect(premise.querySelector(".moxu-fold-body")).toBeNull();
    openDetails(premise);
    expect(premise.textContent).toContain("编辑故事前提");
  });

  it("详情头部只留标题/章号/动作；7 字段标签统一；上一章摘要与关联信息默认折叠", () => {
    const h = viewHarness({ tab: "plan", activePath: "书/正文/第01章.md" });
    h.content.querySelector<HTMLElement>(".moxu-plan-item")!.click();
    const detail = h.content.querySelector<HTMLElement>(".moxu-plan-detail")!;
    expect(detail.querySelector(".moxu-detail-status")).toBeNull();
    expect(detail.querySelector(".moxu-detail-goal")).toBeNull();
    expect(detail.querySelector(".moxu-detail-head")?.textContent).toContain("第 1 章");
    const labels = [...detail.querySelectorAll(".moxu-detail-field > h4")].map((node) => node.textContent);
    expect(labels).toEqual(["章纲", "目标", "阻力", "结果与代价", "信息变化", "章末牵引", "成稿摘要"]);
    expect(detail.textContent).not.toContain("冲突");
    expect(detail.textContent).not.toContain("反转");
    expect(detail.textContent).not.toContain("钩子");
    const folds = [...detail.querySelectorAll<HTMLDetailsElement>(".moxu-fold")];
    expect(folds.every((item) => !item.open)).toBe(true);
  });
});

describe("v0.5 设定页人物详情、非人物分组与出场表", () => {
  it("类型 chips 只显示非空类型与全部 N，术语统一", () => {
    const h = viewHarness({ tab: "bible" });
    const chips = [...h.content.querySelectorAll<HTMLElement>(".moxu-chip-row .moxu-chip")].map((node) => node.textContent);
    expect(chips).toEqual(["全部 4", "人物 2", "地点 1", "世界规则 1"]);
    expect(chips.join(" ")).not.toContain("背景");
    expect(chips.join(" ")).not.toContain("其他");
  });

  it("人物行带单位；详情默认摘要/当前状态/复核 chip；更多要点/出场分布/引用默认折叠不预建", () => {
    const h = viewHarness({ tab: "bible" });
    const row = h.content.querySelector<HTMLElement>(".moxu-bible-row")!;
    expect(row.textContent).toContain("出场 1 章 · 人物变化 1 条");
    expect(row.querySelector(".moxu-count")).toBeNull();
    const detail = h.content.querySelector<HTMLElement>(".moxu-bible-detail")!;
    expect(detail.querySelector(".moxu-detail-status")).toBeNull();
    expect(detail.textContent).toContain("一句话说明");
    expect(detail.textContent).toContain("当前状态");
    expect(detail.querySelector(".moxu-review-chip")).toBeTruthy();
    const more = detail.querySelector<HTMLDetailsElement>(".moxu-character-more")!;
    expect(more.open).toBe(false);
    expect(more.querySelector(".moxu-fold-body")).toBeNull();
    const cast = detail.querySelector<HTMLDetailsElement>(".moxu-cast-distribution")!;
    expect(cast.open).toBe(false);
    expect(cast.querySelector("summary")?.textContent).toContain("全书 1 章");
    const references = detail.querySelector<HTMLDetailsElement>(".moxu-reference-section")!;
    expect(references.open).toBe(false);
    expect(references.querySelector("summary")?.textContent).toContain("显式引用");
    expect(references.querySelector("summary")?.textContent).toContain("按来源去重");
    expect(detail.querySelector(".moxu-reference-body")).toBeNull();
    openDetails(more);
    expect(more.textContent).toContain("欲望");
    expect(more.textContent).toContain("查明真相");
  });

  it("正文摘录默认不读取，点击才读 240 字并可收起", async () => {
    const h = viewHarness({ tab: "bible" });
    const excerpt = h.content.querySelector<HTMLElement>(".moxu-entity-excerpt")!;
    expect(h.cachedRead).not.toHaveBeenCalled();
    const button = excerpt.querySelector<HTMLButtonElement>("button")!;
    button.click();
    await vi.waitFor(() => expect(excerpt.querySelector(".moxu-excerpt")).toBeTruthy());
    expect(h.cachedRead).toHaveBeenCalledTimes(1);
    expect(excerpt.textContent).toContain("旧印藏在灯塔下");
    expect(button.getAttribute("aria-expanded")).toBe("true");
    button.click();
    expect(excerpt.querySelector(".moxu-excerpt")).toBeNull();
    expect(button.textContent).toBe("展开正文摘录");
  });

  it("非人物分组默认全部折叠且不建卡片；展开才构建卡片与详情", () => {
    const h = viewHarness({ tab: "bible" });
    const groups = [...h.content.querySelectorAll<HTMLDetailsElement>(".moxu-bible-group")];
    expect(groups).toHaveLength(2);
    for (const group of groups) {
      expect(group.open).toBe(false);
      expect(group.querySelector(".moxu-entity-card")).toBeNull();
    }
    expect(groups[0].querySelector("summary")?.textContent).toContain("地点 · 1");
    openDetails(groups[0]);
    const card = groups[0].querySelector<HTMLElement>(".moxu-entity-card")!;
    expect(card).toBeTruthy();
    const detail = card.querySelector<HTMLDetailsElement>(".moxu-entity-card-detail")!;
    expect(detail.open).toBe(false);
    expect(detail.querySelector(".moxu-fold-body")).toBeNull();
    openDetails(detail);
    expect(detail.textContent).toContain("一句话说明");
  });

  it("出场表图例收进「口径」提示；矩阵列头用位置 1/2/3", () => {
    const h = viewHarness({ tab: "bible" });
    const castTab = h.content.querySelector<HTMLButtonElement>('.moxu-segmented [data-subview="cast"]')!;
    castTab.click();
    const legend = h.content.querySelector<HTMLDetailsElement>(".moxu-cast-legend-hint")!;
    expect(legend.open).toBe(false);
    expect(legend.querySelector("summary")?.textContent).toBe("口径");
    const headers = [...h.content.querySelectorAll<HTMLElement>(".moxu-cast-head-index-row th")].map((node) => node.textContent);
    expect(headers).toEqual(["1", "2", "3"]);
  });
});

describe("v0.5 线索页看板、变化与核对默认态", () => {
  it("看板每列默认 ≤8 卡并提供查看全部；状态文案统一", () => {
    const threads: ForeshadowRecord[] = Array.from({ length: 10 }, (_, index) => ({
      path: `书/伏笔/${index}.md`, title: `旧印${index}`, status: index === 9 ? "paid" : "open",
      links: [], mtime: index, planted: "书/正文/第01章.md",
    }));
    const snapshot = makeSnapshot({ threads });
    const h = viewHarness({ tab: "threads", snapshot });
    const openColumn = h.content.querySelector<HTMLElement>(".moxu-thread-column.column-open")!;
    expect(openColumn.querySelectorAll(".moxu-thread-card")).toHaveLength(8);
    expect(openColumn.textContent).toContain("未兑现");
    expect(buttonByText(openColumn, "查看全部 9")).toBeTruthy();
    buttonByText(openColumn, "查看全部 9")!.click();
    const reopened = h.content.querySelector<HTMLElement>(".moxu-thread-column.column-open")!;
    expect(reopened.querySelectorAll(".moxu-thread-card")).toHaveLength(9);
  });

  it("人物变化卡默认只显核心字段，字段明细折叠；复核仅 actual 紧凑 chip；前因在检索态隐藏", () => {
    const h = viewHarness({ tab: "threads" });
    h.content.querySelector<HTMLButtonElement>('.moxu-toolbar [data-subview="changes"]')!.click();
    const cards = [...h.content.querySelectorAll<HTMLElement>(".moxu-change-card")];
    expect(cards).toHaveLength(2);
    const actual = cards.find((card) => card.textContent?.includes("林澈选择隐瞒"))!;
    expect(actual.querySelector(".moxu-change-fields")).toBeTruthy();
    expect(actual.querySelector(".moxu-change-detail")).toBeNull();
    openDetails(actual.querySelector<HTMLDetailsElement>(".moxu-change-fields")!);
    expect(actual.textContent).toContain("具体压力 / 处境");
    expect(actual.textContent).toContain("实际选择");
    expect(actual.querySelector(".moxu-review-chip")).toBeTruthy();
    expect(actual.querySelector(".moxu-review-row")).toBeNull();
    const planned = cards.find((card) => card.textContent?.includes("准备坦白"))!;
    expect(planned.querySelector(".moxu-review-chip")).toBeNull();
    expect(planned.textContent).toContain("计划中");

    const withPrior = viewHarness({
      tab: "threads",
      snapshot: makeSnapshot({
        changes: [{ ...CHANGES[0], prior: ["书/变化/计.md"] }],
      }),
    });
    withPrior.content.querySelector<HTMLButtonElement>('.moxu-toolbar [data-subview="changes"]')!.click();
    expect(withPrior.content.querySelector(".moxu-change-prior")?.textContent).toContain("显式前因");
    Object.assign(withPrior.view, { changeQuery: "隐瞒" });
    withPrior.view.render();
    expect(withPrior.content.querySelector(".moxu-change-prior")).toBeNull();
  });

  it("核对未扫描：只显示空态+范围控件，无覆盖行/敏感词分区；文本与提及默认折叠不预建；规则菜单保留开关", () => {
    const h = viewHarness({ tab: "threads" });
    h.content.querySelector<HTMLButtonElement>('.moxu-toolbar [data-subview="checks"]')!.click();
    const checks = h.content.querySelector(".moxu-checks-v4")!;
    expect(checks).toBeTruthy();
    expect(checks.querySelector(".moxu-scan-coverage")).toBeNull();
    expect(checks.querySelector(".moxu-scan-actions button")?.textContent).toBe("重新扫描");
    expect(checks.textContent).toContain("还没有本次核对结果");
    const sections = [...checks.querySelectorAll<HTMLDetailsElement>(".moxu-checks-section")];
    expect(sections.some((item) => item.querySelector("summary")?.textContent?.startsWith("敏感词"))).toBe(false);
    const text = sections.find((item) => item.querySelector("summary")?.textContent?.startsWith("文本"))!;
    const mentions = sections.find((item) => item.querySelector("summary")?.textContent?.startsWith("提及"))!;
    expect(text.open).toBe(false);
    expect(text.querySelector(".moxu-checks-section-body")).toBeNull();
    expect(text.querySelector("summary")?.textContent).toContain("总数尚不可知");
    expect(mentions.open).toBe(false);
    expect(mentions.querySelector(".moxu-checks-section-body")).toBeNull();
    const rules = checks.querySelector<HTMLDetailsElement>(".moxu-checks-rules-menu")!;
    openDetails(rules);
    expect(rules.querySelector('input[aria-label="敏感词自查开关"]')).toBeTruthy();
    expect(rules.querySelector('input[aria-label="基础校对开关"]')).toBeTruthy();
  });

  it("扫描后文本/提及默认折叠；提及分组默认折叠；展开才构建结果行", async () => {
    const snap = makeSnapshot({
      chapters: [chapter(1, { arc: ARCS[0].path, body: "---\ntype: chapter\n---\n他快速的走过。林澈在这里。" })],
      entities: CHARACTERS,
      changes: [],
    });
    const plugin = {
      snapshot: snap, currentProject: snap.project,
      proofreadIgnores: new Set<string>(), sensitiveIgnored: new Set<string>(),
      pluginData: { isBlocked: false }, settings: {},
      freshScan: new FreshScanCoordinator({ loadSnapshot: async () => snap }),
      notifyProjectChanged: vi.fn(),
    } as unknown as MoxuPlugin;
    const controller = new ChecksController(plugin);
    const host = document.createElement("div");
    document.body.append(host);
    controller.render(host, snap, [], snap.chapters[0], {
      openChapter: vi.fn(), openNote: vi.fn(), editChange: vi.fn(), reloadIssues: () => [],
      goPlan: vi.fn(), requestViewRender: vi.fn(),
    });
    [...host.querySelectorAll<HTMLButtonElement>(".moxu-scan-actions button")].find((item) => item.textContent === "重新扫描")!.click();
    await vi.waitFor(() => expect(host.querySelector(".moxu-coverage-status")?.textContent).toContain("覆盖完整"), { timeout: 3000 });
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0));
    const text = [...host.querySelectorAll<HTMLDetailsElement>(".moxu-checks-section")]
      .find((item) => item.querySelector("summary")?.textContent?.startsWith("文本"))!;
    expect(text.open).toBe(false);
    expect(text.querySelector(".moxu-proof-issue")).toBeNull();
    openDetails(text);
    expect(text.querySelector(".moxu-proof-issue")).toBeTruthy();

    const mentions = [...host.querySelectorAll<HTMLDetailsElement>(".moxu-checks-section")]
      .find((item) => item.querySelector("summary")?.textContent?.startsWith("提及"))!;
    expect(mentions.open).toBe(false);
    expect(mentions.querySelector(".moxu-mention-group")).toBeNull();
    openDetails(mentions);
    const group = mentions.querySelector<HTMLDetailsElement>(".moxu-mention-group")!;
    expect(group).toBeTruthy();
    expect(group.open).toBe(false);
    expect(group.querySelector(".moxu-mention-occurrence")).toBeNull();
    openDetails(group);
    expect(mentions.querySelector(".moxu-mention-occurrence")).toBeTruthy();
  });
});

describe("v0.5 作品页语义文案、去重与 7 个默认折叠区", () => {
  const chapters = [
    chapter(1, { arc: ARCS[0].path, wordCount: 259 }),
    chapter(2, { arc: ARCS[0].path, wordCount: 0 }),
    chapter(3, { arc: ARCS[1].path, wordCount: 0 }),
  ];
  const snapshot = makeSnapshot({ chapters });

  it("进度区去重：无页头重复数字对与第二条进度条；工具栏单一作品设置", () => {
    const h = viewHarness({ tab: "project", snapshot });
    const project = h.content.querySelector<HTMLElement>(".moxu-project")!;
    expect(project.textContent).not.toContain("全书实际");
    expect(project.textContent).not.toContain("全书目标");
    expect(project.textContent).not.toContain("今日 0");
    expect(project.textContent).not.toContain("本次 0 字");
    expect(project.querySelector(".moxu-project-progress")).toBeNull();
    expect(project.textContent).toContain("计划合计");
    expect(h.content.querySelectorAll(".moxu-toolbar > button").length).toBe(1);
    expect(buttonByText(h.content, "编辑目标")).toBeUndefined();
  });

  it("截止日配额三种文案：有截止折算 / 无截止仅还需 / 逾期不折算 / 达成与超出", () => {
    const expected = projectDailyQuota(chapters, PROJECT)!;
    const active = viewHarness({ tab: "project", snapshot });
    const remaining = active.content.querySelector<HTMLElement>(".moxu-project-remaining")!;
    expect(expected.status).toBe("active");
    expect(remaining.textContent).toBe(`还需 ${(expected.targetRemaining!).toLocaleString()} 字 · 按截止日折算约 ${expected.dailyQuota!.toLocaleString()} 字/天`);
    expect(active.content.querySelector(".moxu-project-remaining")?.getAttribute("title")).toContain("与每日目标无关");

    const noDeadlineProject = { ...PROJECT, deadline: undefined };
    const noDeadline = viewHarness({
      tab: "project", project: noDeadlineProject,
      snapshot: makeSnapshot({ chapters, project: noDeadlineProject }),
    });
    expect(noDeadline.content.querySelector(".moxu-project-remaining")?.textContent).toBe(`还需 4,741 字`);
    expect(noDeadline.content.querySelector(".moxu-project")?.textContent).not.toContain("按截止日折算");

    const overdueProject = { ...PROJECT, deadline: "2000-01-01" };
    const overdueQuota = projectDailyQuota(chapters, overdueProject)!;
    const overdue = viewHarness({
      tab: "project", project: overdueProject,
      snapshot: makeSnapshot({ chapters, project: overdueProject }),
    });
    expect(overdue.content.querySelector(".moxu-project-remaining")?.textContent)
      .toBe(`已逾期 ${overdueQuota.overdueDays} 天 · 还需 ${overdueQuota.targetRemaining!.toLocaleString()} 字`);
    expect(overdue.content.querySelector(".moxu-project")?.textContent).not.toContain("按截止日折算");

    const exceededChapters = [chapter(1, { arc: ARCS[0].path, wordCount: 6000 })];
    const exceeded = viewHarness({
      tab: "project", snapshot: makeSnapshot({ chapters: exceededChapters }),
    });
    expect(exceeded.content.querySelector(".moxu-project-remaining")?.textContent).toBe("已超出目标 1,000 字");
  });

  it("「近 6 天落后 N 天」接领域 behindDays 口径；无目标只给入口", () => {
    const behind = viewHarness({
      tab: "project", snapshot,
      recentWriting: () => Array.from({ length: 7 }, (_, index) => ({ date: `2026-12-${18 - index}`, words: 0 })),
    });
    const node = behind.content.querySelector<HTMLElement>(".moxu-project-behind")!;
    expect(node.textContent).toBe("近 6 天落后 6 天");
    expect(node.querySelector("span")?.getAttribute("title")).toContain("今日之前 6 个完整自然日");
    const notBehind = viewHarness({
      tab: "project", snapshot,
      recentWriting: (_, days) => Array.from({ length: days }, (_, index) => ({ date: `2026-12-${18 - index}`, words: 500 })),
    });
    expect(notBehind.content.querySelector(".moxu-project-behind")).toBeNull();

    const noTargetProject = { ...PROJECT, wordTarget: undefined, deadline: undefined };
    const noTarget = viewHarness({
      tab: "project", project: noTargetProject,
      snapshot: makeSnapshot({ chapters, project: noTargetProject }),
    });
    const unset = buttonByText(noTarget.content, "未设全书目标，点此填写")!;
    expect(unset).toBeTruthy();
    unset.click();
    expect(noTarget.editProject).toHaveBeenCalled();
  });

  it("7 个折叠 summary 默认折叠且不预建内容；展开才构建历史/统计/口径说明", () => {
    const h = viewHarness({ tab: "project", snapshot });
    const folds = [...h.content.querySelectorAll<HTMLDetailsElement>(".moxu-project-section")];
    expect(folds).toHaveLength(7);
    const summaryTexts = folds.map((item) => item.querySelector("summary")?.textContent ?? "");
    expect(summaryTexts[0]).toContain("按卷小计");
    expect(summaryTexts[1]).toContain("写作历史（最近 30 天）");
    expect(summaryTexts[1]).not.toContain("日均");
    expect(summaryTexts[2]).toContain("统计");
    expect(summaryTexts[3]).toContain("新建模板");
    expect(summaryTexts[4]).toContain("作品维护");
    expect(summaryTexts[5]).toContain("高级");
    expect(summaryTexts[6]).toContain("口径说明");
    for (const fold of folds) {
      expect(fold.open).toBe(false);
      expect(fold.querySelector(".moxu-fold-body")).toBeNull();
    }
    expect(h.content.querySelector(".moxu-heatmap")).toBeNull();
    expect(h.content.querySelector(".moxu-stats-table")).toBeNull();
    expect(h.content.querySelector(".moxu-template-row")).toBeNull();
    expect(h.content.querySelector(".moxu-cast-table")).toBeNull();

    openDetails(folds[1]);
    expect(folds[1].textContent).toContain("近 7 天有记录日均");
    expect(folds[1].textContent).toContain("近 14 天有记录日均");
    expect(folds[1].querySelector(".moxu-heatmap")).toBeTruthy();

    openDetails(folds[2]);
    expect([...folds[2].querySelectorAll(".moxu-stats-chips .moxu-chip")].map((node) => node.textContent)).toEqual([
      expect.stringContaining("对话占比"),
      expect.stringContaining("阅读时长"),
    ]);
    expect(folds[2].querySelector(".moxu-stats-cast-link")?.textContent).toBe("在设定·出场表查看");
    expect(folds[2].querySelector(".moxu-cast-table")).toBeNull();

    openDetails(folds[6]);
    expect(folds[6].textContent).toContain("跟随当前笔记");
    expect(buttonByText(folds[6], "插件设置")).toBeTruthy();
  });
});

describe("v0.5 侧栏与窄屏默认态", () => {
  it("侧栏头部无章数，前情/小节默认折叠且计数保留；空查询不渲染示例 chip 与说明段", () => {
    const h = viewHarness({ tab: "write", sidebar: true, width: 300, activePath: "书/正文/第03章.md" });
    const header = h.content.querySelector(".moxu-header")!;
    expect(header.textContent).toContain("今日 0/500");
    expect(header.textContent).not.toContain("3 章");
    const recap = h.content.querySelector<HTMLDetailsElement>(".moxu-recap.is-compact")!;
    expect(recap.open).toBe(false);
    expect(recap.querySelector(".moxu-count")?.textContent).toBe("2");
    const sections = h.content.querySelector<HTMLDetailsElement>(".moxu-sections-compact")!;
    expect(sections.open).toBe(false);
    expect(sections.querySelector(".moxu-count")?.textContent).toContain("节");
    expect(h.content.textContent).not.toContain("顺序前一章衔接");

    const lookup = h.content.querySelector<HTMLButtonElement>('.moxu-companion-segmented [data-tab="lookup"]')!;
    lookup.click();
    expect(h.content.querySelector(".moxu-lookup-examples")).toBeNull();
    expect(h.content.textContent).not.toContain("人名");
    expect(h.content.querySelector(".moxu-lookup-hint")).toBeNull();
    expect(h.content.querySelector(".moxu-lookup-scope")).toBeTruthy();
  });

  it("v0.5.2：≤700 紧凑行内联全书进度与唯一今日文本，无今日绝对定位条", () => {
    for (const [width, sidebar] of [[300, true], [380, false], [700, false]] as const) {
      const h = viewHarness({ tab: "write", width, sidebar, activePath: "书/正文/第01章.md" });
      const compact = h.content.querySelector<HTMLElement>(".moxu-header .moxu-compact-stats")!;
      expect(compact).toBeTruthy();
      const text = compact.textContent ?? "";
      expect(text).toContain("全书");
      expect(text).toContain("459 / 5,000 字");
      expect(text).toContain("今日 0/500");
      const bar = compact.querySelector<HTMLElement>(".moxu-compact-book-progress")!;
      expect(bar.getAttribute("role")).toBe("progressbar");
      expect(bar.getAttribute("aria-label")).toBe("全书目标进度");
      expect(compact.querySelector(".moxu-today-progress")).toBeNull();
      expect(compact.querySelector(".moxu-goal-compact")).toBeNull();
      const today = compact.querySelector<HTMLElement>(".moxu-today-text")!;
      expect(today.classList.contains("moxu-goal-today")).toBe(false);
      expect(today.getAttribute("tabindex")).toBe("0");
      expect(today.getAttribute("title")).toContain("本设备统计");
    }
  });

  it("v0.5.2：字数增量刷新后紧凑今日仍为无空格格式，标题行保持带空格格式", () => {
    const h = viewHarness({ tab: "write", width: 300, sidebar: true, activePath: "书/正文/第01章.md" });
    (h.view as unknown as { updateTodayWords(projectPath: string, words: number): void })
      .updateTodayWords("书/书.md", 100);
    const compactToday = h.content.querySelector<HTMLElement>(".moxu-compact-stats .moxu-today-text")!;
    expect(compactToday.textContent).toBe("今日 100/500");
    expect(compactToday.getAttribute("tabindex")).toBe("0");
    expect(compactToday.getAttribute("title")).toContain("本设备统计");
    const titleToday = h.content.querySelector<HTMLElement>(".moxu-header-today")!;
    expect(titleToday.textContent).toBe("今日 100 / 500");
  });

  it("380/700 宽下四页均渲染：关键操作有可访问名称，配置细节可键盘到达", () => {
    for (const width of [380, 700] as const) {
      for (const tab of ["plan", "bible", "threads", "project"] as const) {
        const h = viewHarness({ tab, width });
        const controls = [...h.content.querySelectorAll<HTMLElement>("button, select, input, summary")];
        const unnamed = controls.filter((control) => {
          const name = control.getAttribute("aria-label") || control.getAttribute("title") || control.textContent?.trim();
          return !name;
        });
        expect(unnamed.map((node) => node.outerHTML.slice(0, 80)), `${width}/${tab}`).toEqual([]);
        const menu = h.content.querySelector<HTMLDetailsElement>(".moxu-toolbar-menu")!;
        expect(menu).toBeTruthy();
        expect(menu.querySelector('summary')?.getAttribute("aria-label")).toBe("更多视图操作");
        expect(cssRule(`.moxu-density`)).toBeTruthy();
      }
    }
  });
});

function cssRule(selector: string): string {
  const css = CSS;
  const start = css.indexOf(selector);
  expect(start, `styles.css 缺少 ${selector}`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf("}", start) + 1);
}

const CSS = readFileSync(resolve(process.cwd(), "styles.css"), "utf8");

describe("v0.5 原生质感与降噪样式契约", () => {
  it("0 硬编码色值 / 0 渐变 / 0 明暗分支；内容卡无阴影；字号 ≤3 档", () => {
    expect(CSS).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(CSS).not.toMatch(/\brgba?\(|\bhsla?\(/);
    expect(CSS).not.toContain("gradient");
    expect(CSS).not.toContain("theme-dark");
    expect(CSS).not.toContain("theme-light");
    expect(CSS).not.toContain("box-shadow: var(--moxu-elev");
    expect(CSS).toContain("--moxu-fs-xs: 12px;");
    expect(CSS).toContain("--moxu-fs-sm: 12px;");
    expect(CSS).toContain("--moxu-fs-base: 13px;");
    expect(CSS).toContain("--moxu-fs-md: 13px;");
    expect(CSS).toContain("--moxu-fs-lg: 14px;");
    expect(CSS).not.toMatch(/font-size:\s*var\(--moxu-fs-(?:15|17|20|21|25|28)/);
    const weights = [...CSS.matchAll(/font-weight:\s*(\d+)/g)].map((match) => match[1]);
    expect(new Set(weights)).toEqual(new Set(["400", "500", "600"]));
  });

  it("折叠 summary 高 ≥32、复核 chip 命中 ≥24、焦点环可见、减少动效", () => {
    const fold = cssRule(".moxu-fold > summary,");
    expect(fold).toContain("min-height: 32px");
    const chip = cssRule(".moxu-review-chip {");
    expect(chip).toContain("min-height: 24px");
    expect(CSS).toContain("outline: 2px solid var(--moxu-ring-color");
    expect(CSS).toContain("prefers-reduced-motion: reduce");
  });
});
