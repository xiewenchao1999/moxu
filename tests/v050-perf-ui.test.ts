// @vitest-environment happy-dom
/**
 * v0.5 W2：H1 批扫描进度/一次渲染、H2 规划/作品虚拟化与交互回归、H5 设定/引用/变化缓存与虚拟化。
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { MoxuView } from "../src/ui/view";
import { ChecksController } from "../src/ui/checks-ui";
import { renderReferencePanel, defaultReferenceState, type ReferenceActions } from "../src/ui/reference-ui";
import { FreshScanCoordinator } from "../src/vault/fresh-scan";
import { defaultVocabulary } from "../src/knowledge/vocabulary";
import {
  referenceIndexCacheStats,
  resetReferenceIndexCache,
} from "../src/domain/reference-index";
import { pageProofread } from "../src/domain/scan-session";
import type MoxuPlugin from "../main";
import type { VaultSnapshot } from "../src/vault/repository";
import type { ArcRecord, ChapterRecord, EntityRecord, ProjectRecord } from "../src/domain/types";
import type { ChangeRecord } from "../src/domain/changes";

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
      if (key === "type" && el.tagName === "INPUT") (el as HTMLInputElement).type = value;
      else el.setAttribute(key, value);
    }
    parent.append(el);
    if (tag === "option" && options?.attr && "selected" in options.attr) (el as HTMLOptionElement).selected = true;
    return el;
  }
});

beforeEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

const PROJECT: ProjectRecord = {
  path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "性能夹具",
  dailyGoal: 1000, wordTarget: 500000, deadline: "2027-12-20",
};

function chapter(index: number, patch: Partial<ChapterRecord> = {}): ChapterRecord {
  const id = String(index).padStart(3, "0");
  return {
    path: `书/正文/第${id}章.md`, title: `第${id}章`, order: index * 10, status: "draft",
    characters: [], links: [], linkedPaths: [], unresolvedLinks: [], wordCount: 3000,
    body: `---\ntype: chapter\norder: ${index * 10}\n---\n第${index}章 正文。`,
    mtime: index, size: 3000, contentSha256: `content-${id}`, metadataSha256: `meta-${id}`,
    outline: `章纲 ${index}`, plannedWordCount: 3000,
    ...patch,
  };
}

function arcs(count: number): ArcRecord[] {
  return Array.from({ length: count }, (_, index) => ({
    path: `书/卷弧/第${index + 1}卷.md`, title: `第${index + 1}卷`, status: "open", links: [], mtime: index + 1, order: index + 1,
  }));
}

function chaptersFor(total: number, arcCount: number, arcList = arcs(arcCount)): ChapterRecord[] {
  return Array.from({ length: total }, (_, index) =>
    chapter(index + 1, { arc: arcList[index % arcList.length]?.path }));
}

function entitiesFor(characters: number, locations: number): EntityRecord[] {
  const list: EntityRecord[] = [];
  for (let index = 0; index < characters; index += 1) {
    list.push({
      path: `书/人物/人物${index + 1}.md`, title: `人物${index + 1}`, kind: "character",
      aliases: [], mtime: index + 1, links: [], summary: `人物${index + 1}说明`, state: "当前状态",
    });
  }
  for (let index = 0; index < locations; index += 1) {
    list.push({
      path: `书/地点/地点${index + 1}.md`, title: `地点${index + 1}`, kind: "location",
      aliases: [], mtime: index + 1, links: [], summary: "地点说明",
    });
  }
  return list;
}

function changesFor(count: number, chapters: ChapterRecord[], entities: EntityRecord[]): ChangeRecord[] {
  return Array.from({ length: count }, (_, index) => ({
    path: `书/变化/变化${String(index + 1).padStart(4, "0")}.md`,
    title: `变化${index + 1}`, status: index % 2 ? "actual" : "planned",
    chapter: chapters[index % chapters.length]?.path,
    characters: entities.length ? [entities[index % entities.length].path] : [],
    choice: index % 5 === 0 ? "她交出旧册" : "她继续等待",
    plan: "计划", after: `结果${index}`, evidence: `证据${index}`,
    prior: [], links: [], mtime: index + 1,
  }));
}

function makeSnapshot(overrides: Partial<VaultSnapshot> = {}): VaultSnapshot {
  return {
    project: PROJECT,
    chapters: overrides.chapters ?? chaptersFor(3, 1),
    arcs: overrides.arcs ?? arcs(1),
    entities: overrides.entities ?? [],
    threads: overrides.threads ?? [],
    changes: overrides.changes ?? [],
    invalid: overrides.invalid ?? [],
    ...overrides,
  };
}

function viewHarness(options: {
  tab: "plan" | "bible" | "threads" | "project" | "write";
  width?: number;
  snapshot?: VaultSnapshot;
  activePath?: string;
  threadSubview?: "foreshadow" | "changes" | "checks";
} = { tab: "plan" }) {
  const width = options.width ?? 1200;
  const snap = options.snapshot ?? makeSnapshot();
  const activePath = options.activePath;
  const leaf = { getRoot: () => ({}) };
  const workspace = {
    rootSplit: {}, on: vi.fn(() => ({})),
    getActiveFile: () => (activePath ? { path: activePath } : null),
    getMostRecentLeaf: () => undefined, activeLeaf: leaf, setActiveLeaf: vi.fn(),
    getLeavesOfType: () => [], revealLeaf: vi.fn(async () => undefined),
  };
  const app = {
    workspace,
    vault: {
      on: vi.fn(() => ({})),
      getMarkdownFiles: () => snap.chapters.map((item) => ({ path: item.path })),
      getFileByPath: (path: string) => (path ? { path } : null),
      cachedRead: vi.fn(async () => ""),
    },
  };
  const plugin = {
    app, snapshot: snap, currentProject: snap.project, projects: [snap.project],
    settings: {
      overdueThreshold: 8,
      viewPrefs: { listDensity: "standard", showSessionGoal: true, sidebarTab: "write" },
      templates: {}, followActiveNote: true, countMode: "mixed",
    },
    pluginData: { isBlocked: false }, reviewReceiptData: {}, knowledgeVocabulary: defaultVocabulary(),
    proofreadIgnores: new Set<string>(), sensitiveIgnored: new Set<string>(),
    repo: { displayTitle: (path: string) => path.split("/").pop()?.replace(/\.md$/i, "") ?? path },
    todayWords: () => 0, sessionWriting: () => 0, recentWriting: () => [], todayStats: {},
    onProjectChanged: vi.fn(() => () => undefined), onWordsChanged: vi.fn(() => () => undefined),
    reloadSnapshot: vi.fn(async () => snap), setViewPrefs: vi.fn(async () => undefined),
    openChapter: vi.fn(async () => true), openNote: vi.fn(async () => undefined),
    editProject: vi.fn(async () => undefined), editChapterProperties: vi.fn(), openOutline: vi.fn(async () => undefined),
    editChange: vi.fn(), editThread: vi.fn(), editEntity: vi.fn(), createChange: vi.fn(),
    reportError: vi.fn(), freshScan: {},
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
  Object.assign(view, {
    contentEl: content, app, leaf, tab: options.tab, tabTouched: true, closed: false,
    companionTab: "write", confirmedChapterPath: activePath ?? snap.chapters[0]?.path,
    bibleSubview: "cards", bibleKind: "", threadSubview: options.threadSubview ?? "foreshadow", threadView: "board",
  });
  (view as unknown as { isSidebarView: () => boolean }).isSidebarView = () => false;
  (view as unknown as { contentWidth: () => number }).contentWidth = () => width;
  view.render();
  return { view, content, plugin, snapshot: snap };
}

function scrollMain(content: HTMLElement, top: number) {
  const scroller = content.querySelector<HTMLElement>(".moxu-main")!;
  Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 600 });
  Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 20000 });
  scroller.scrollTop = top;
  scroller.dispatchEvent(new Event("scroll"));
}

async function flush(turns = 6) {
  for (let index = 0; index < turns; index += 1) await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function buttonByText(root: ParentNode, text: string): HTMLButtonElement | undefined {
  return [...root.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent?.trim() === text);
}

describe("H2 规划/作品虚拟化与交互回归", () => {
  it("规划 200/500 章只挂载可见行、单行 ≤15 节点、视图 DOM 达标，滚动 keyed 复用", () => {
    for (const [total, arcCount, rowLimit, domLimit] of [[200, 5, 48, 800], [500, 13, 56, 1500]] as const) {
      const arcList = arcs(arcCount);
      const chapters = chaptersFor(total, arcCount, arcList);
      const snap = makeSnapshot({ chapters, arcs: arcList });
      const h = viewHarness({ tab: "plan", snapshot: snap, activePath: chapters[0].path });
      const rows = [...h.content.querySelectorAll<HTMLElement>(".moxu-plan-item")];
      expect(rows.length, `${total} 章挂载行`).toBeGreaterThan(0);
      expect(rows.length, `${total} 章挂载行`).toBeLessThanOrEqual(rowLimit);
      for (const row of rows) {
        expect(row.querySelectorAll("*").length, `${total} 章单行 DOM`).toBeLessThanOrEqual(15);
      }
      expect(h.content.querySelectorAll("*").length, `${total} 章规划视图 DOM`).toBeLessThanOrEqual(domLimit);
      const beforePaths = rows.map((row) => row.dataset.path);
      const reuse = rows[Math.min(10, rows.length - 1)];
      const reusePath = reuse.dataset.path!;
      scrollMain(h.content, 400);
      const afterRows = [...h.content.querySelectorAll<HTMLElement>(".moxu-plan-item")];
      expect(afterRows.length).toBeLessThanOrEqual(rowLimit);
      expect(afterRows.map((row) => row.dataset.path)).not.toEqual(beforePaths);
      const reused = afterRows.find((row) => row.dataset.path === reusePath);
      expect(reused, `${total} 章滚动后重叠行复用同一节点`).toBe(reuse);
      expect(Number(afterRows[0].closest<HTMLElement>(".moxu-plan-items")?.dataset.virtualStart)).toBeGreaterThan(0);
    }
  });

  it("作品页默认只保留进度与 7 折叠 summary，视图 DOM ≤800/1,500；展开统计表仅挂载可见行", () => {
    for (const [total, arcCount, domLimit] of [[200, 5, 800], [500, 13, 1500]] as const) {
      const arcList = arcs(arcCount);
      const chapters = chaptersFor(total, arcCount, arcList);
      const snap = makeSnapshot({ chapters, arcs: arcList });
      const h = viewHarness({ tab: "project", snapshot: snap, activePath: chapters[0].path });
      expect(h.content.querySelectorAll(".moxu-project-section").length).toBe(7);
      expect(h.content.querySelectorAll("*").length, `${total} 章作品默认 DOM`).toBeLessThanOrEqual(domLimit);
      expect(h.content.querySelector(".moxu-stats-table")).toBeNull();
      const folds = [...h.content.querySelectorAll<HTMLDetailsElement>(".moxu-project-section")];
      const stats = folds.find((item) => item.querySelector("summary")?.textContent?.includes("统计"))!;
      stats.open = true;
      stats.dispatchEvent(new Event("toggle"));
      const tbody = stats.querySelector(".moxu-stats-table tbody")!;
      const mountedRows = [...tbody.querySelectorAll("tr:not([data-virtual-spacer])")];
      expect(mountedRows.length).toBeGreaterThan(0);
      expect(mountedRows.length).toBeLessThanOrEqual(24);
      expect(tbody.getAttribute("data-virtual-total")).toBe(String(total));
    }
  });

  it("规划多选、选中态、Alt 排序、拖拽预览、焦点回位与草稿保护均保留", async () => {
    const snap = makeSnapshot({ chapters: chaptersFor(5, 1) });
    const h = viewHarness({ tab: "plan", snapshot: snap, activePath: snap.chapters[0].path });
    // 选中态 + 焦点回位
    const first = h.content.querySelector<HTMLElement>(".moxu-plan-item")!;
    first.focus();
    first.click();
    expect(h.content.querySelector(".moxu-plan-detail")).toBeTruthy();
    expect(h.content.querySelector<HTMLElement>(".moxu-plan-item.is-selected")?.dataset.path).toBe(snap.chapters[0].path);
    expect((document.activeElement as HTMLElement)?.dataset.path).toBe(snap.chapters[0].path);
    // 多选 + Shift 连选
    buttonByText(h.content, "多选")!.click();
    const boxes = [...h.content.querySelectorAll<HTMLInputElement>(".moxu-plan-item .moxu-check")];
    expect(boxes.length).toBe(5);
    boxes[0].dispatchEvent(new Event("change"));
    h.content.querySelectorAll<HTMLElement>(".moxu-plan-item")[2].dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
    const selected = [...h.content.querySelectorAll<HTMLElement>(".moxu-plan-item")].filter((row) => row.querySelector<HTMLInputElement>(".moxu-check")?.checked);
    expect(selected.length).toBeGreaterThanOrEqual(2);
    expect(h.content.querySelector(".moxu-batch-bar")).toBeTruthy();
    buttonByText(h.content, "退出多选")!.click();
    // Alt+↓ 排序预览 + 焦点回位
    const rows = [...h.content.querySelectorAll<HTMLElement>(".moxu-plan-item")];
    rows[0].focus();
    rows[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true, cancelable: true }));
    await flush();
    expect((h.view as unknown as { reorderPreview?: unknown }).reorderPreview).toBeTruthy();
    expect(h.content.querySelector(".moxu-reorder-preview")?.textContent).toContain("第001章");
    expect((document.activeElement as HTMLElement)?.dataset.path).toBe(snap.chapters[0].path);
    buttonByText(h.content, "取消")!.click();
    // 拖拽落点仍生成预览
    const nextRows = [...h.content.querySelectorAll<HTMLElement>(".moxu-plan-item")];
    const dragData = new Map<string, string>();
    const dragStart = new Event("dragstart", { bubbles: true, cancelable: true });
    Object.defineProperty(dragStart, "dataTransfer", { value: { setData: (k: string, v: string) => dragData.set(k, v), getData: (k: string) => dragData.get(k) ?? "" } });
    nextRows[0].dispatchEvent(dragStart);
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: { getData: (k: string) => dragData.get(k) ?? "" } });
    Object.defineProperty(drop, "clientY", { value: 10 });
    nextRows[2].dispatchEvent(drop);
    await flush();
    expect((h.view as unknown as { reorderPreview?: unknown }).reorderPreview).toBeTruthy();
    // 草稿保护：守卫拒绝时 render 不重建页面
    buttonByText(h.content, "取消")!.click();
    const before = h.content.querySelector(".moxu-plan-item");
    (h.view as unknown as { outlineDraftGuard: () => boolean }).outlineDraftGuard = () => false;
    h.view.render();
    expect(h.content.querySelector(".moxu-plan-item")).toBe(before);
  });
});

describe("H5 设定/引用/变化缓存与虚拟化", () => {
  it("设定人物列表挂载 ≤24 行、200/500 章设定视图 DOM 达标，滚动 keyed 复用", () => {
    for (const [total, arcCount, chars, locations, domLimit] of [[200, 5, 61, 39, 800], [500, 13, 151, 99, 1200]] as const) {
      const arcList = arcs(arcCount);
      const chapters = chaptersFor(total, arcCount, arcList);
      const entities = entitiesFor(chars, locations);
      const snap = makeSnapshot({ chapters, arcs: arcList, entities });
      const h = viewHarness({ tab: "bible", snapshot: snap, activePath: chapters[0].path });
      const rows = [...h.content.querySelectorAll<HTMLElement>(".moxu-bible-row")];
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.length).toBeLessThanOrEqual(24);
      expect(h.content.querySelectorAll("*").length, `${total} 章设定视图 DOM`).toBeLessThanOrEqual(domLimit);
      const reuse = rows[Math.min(15, rows.length - 1)];
      const reusePath = reuse.dataset.path!;
      scrollMain(h.content, 500);
      const after = [...h.content.querySelectorAll<HTMLElement>(".moxu-bible-row")];
      expect(after.length).toBeLessThanOrEqual(24);
      expect(after.find((row) => row.dataset.path === reusePath)).toBe(reuse);
    }
  });

  it("变化检索保留 250ms 防抖，到点只 keyed 局部更新结果区；挂载卡 ≤20", () => {
    vi.useFakeTimers();
    const chapters = chaptersFor(5, 1);
    const entities = entitiesFor(2, 0);
    const changes = changesFor(500, chapters, entities);
    const snap = makeSnapshot({ chapters, entities, changes });
    const h = viewHarness({ tab: "threads", snapshot: snap, activePath: chapters[0].path, threadSubview: "changes" });
    expect(h.content.querySelectorAll(".moxu-change-card").length).toBeLessThanOrEqual(20);
    expect(h.content.querySelector(".moxu-change-list")?.getAttribute("data-virtual-total")).toBe("50");
    expect(h.content.querySelector(".moxu-change-pager")?.textContent).toContain("已显示 50 / 共 500 条");
    const headerBefore = h.content.querySelector(".moxu-header");
    const listBefore = h.content.querySelector(".moxu-change-list");
    const renderSpy = vi.spyOn(h.view, "render");
    const input = h.content.querySelector<HTMLInputElement>('input[aria-label="搜索人物变化"]')!;
    input.focus();
    input.value = "绝对不存在的词";
    input.dispatchEvent(new InputEvent("input", { bubbles: true, data: "词", inputType: "insertText" }));
    expect(h.content.querySelector(".moxu-change-card")).toBeTruthy();
    expect(renderSpy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(249);
    expect(h.content.querySelector(".moxu-change-card")).toBeTruthy();
    vi.advanceTimersByTime(1);
    expect(renderSpy).not.toHaveBeenCalled();
    expect(h.content.querySelectorAll(".moxu-change-card").length).toBe(0);
    expect(h.content.textContent).toContain("当前搜索与筛选没有人物变化");
    expect(h.content.querySelector(".moxu-header")).toBe(headerBefore);
    expect(h.content.querySelector(".moxu-change-list")).toBeNull();
    expect(listBefore?.isConnected).toBe(false);
    expect(h.content.querySelector<HTMLInputElement>('input[aria-label="搜索人物变化"]')).toBe(input);
    expect(document.activeElement).toBe(input);
  });

  it("引用面板使用内容指纹缓存；继续显示剩余按 key 追加且保留既有卡片节点", () => {
    resetReferenceIndexCache();
    const person: EntityRecord = { path: "书/人物/林澈.md", title: "林澈", kind: "character", aliases: [], mtime: 1, links: [] };
    const chapters = Array.from({ length: 60 }, (_, index) => ({
      ...chapter(index + 1),
      pov: person.path,
    }));
    const snap = makeSnapshot({ chapters, entities: [person] });
    const actions: ReferenceActions = {
      openChapter: vi.fn(), openChapterProperty: vi.fn(), openChapterLine: vi.fn(), editChange: vi.fn(),
      openNote: vi.fn(), filterChangesByCharacter: vi.fn(), searchChangesByName: vi.fn(),
      showUnlinkedMentions: vi.fn(), showStructure: vi.fn(), reviewForEntry: () => undefined,
    };
    const render = (host: HTMLElement, state = defaultReferenceState(true)) => {
      renderReferencePanel(host, { snapshot: snap, project: snap.project, entity: person, actions, allMarkdownPaths: [] }, state);
      return state;
    };
    const firstHost = document.createElement("div");
    document.body.append(firstHost);
    render(firstHost);
    expect(firstHost.querySelectorAll(".moxu-reference-entry")).toHaveLength(50);
    const afterFirst = referenceIndexCacheStats();
    // 新快照对象、相同内容：命中内容指纹缓存，不重建索引记录。
    const cloned: VaultSnapshot = {
      ...snap,
      chapters: snap.chapters.map((item) => ({ ...item })),
    };
    const secondHost = document.createElement("div");
    document.body.append(secondHost);
    renderReferencePanel(secondHost, { snapshot: cloned, project: cloned.project, entity: person, actions, allMarkdownPaths: [] }, defaultReferenceState(true));
    const afterSecond = referenceIndexCacheStats();
    expect(afterSecond.rebuiltRecords).toBe(afterFirst.rebuiltRecords);
    expect(afterSecond.hits).toBeGreaterThan(afterFirst.hits);
    expect(secondHost.querySelectorAll(".moxu-reference-entry")).toHaveLength(50);

    // keyed 追加：原首卡仍是同一节点，只追加后 10 条。
    const firstEntry = firstHost.querySelector<HTMLElement>(".moxu-reference-entry")!;
    const firstKey = firstEntry.dataset.referenceKey;
    buttonByText(firstHost, "继续显示剩余 10 条")!.click();
    expect(firstHost.querySelectorAll(".moxu-reference-entry")).toHaveLength(60);
    expect(firstHost.querySelector<HTMLElement>(".moxu-reference-entry")).toBe(firstEntry);
    expect(firstHost.querySelector<HTMLElement>(".moxu-reference-entry")?.dataset.referenceKey).toBe(firstKey);
    expect(firstHost.querySelector(".moxu-reference-pager")?.textContent).toContain("已显示 60 / 共 60 条");
  });
});

describe("H1 批扫描进度、一次渲染与 200 条分页", () => {
  function scanHarness(chapterCount: number, body = "第1章 正文。") {
    const snap = makeSnapshot({
      chapters: Array.from({ length: chapterCount }, (_, index) => chapter(index + 1, { body: `---\ntype: chapter\n---\n${body}` })),
      entities: [],
      changes: [],
    });
    const plugin = {
      snapshot: snap, currentProject: snap.project, proofreadIgnores: new Set<string>(), sensitiveIgnored: new Set<string>(),
      pluginData: { isBlocked: false }, settings: {}, freshScan: new FreshScanCoordinator({ loadSnapshot: async () => snap }),
      notifyProjectChanged: vi.fn(),
    } as unknown as MoxuPlugin;
    const controller = new ChecksController(plugin);
    const host = document.createElement("div");
    document.body.append(host);
    controller.render(host, snap, [], snap.chapters[0], {
      openChapter: vi.fn(), openNote: vi.fn(), editChange: vi.fn(), reloadIssues: () => [],
      goPlan: vi.fn(), requestViewRender: vi.fn(),
    });
    return { snap, plugin, controller, host };
  }

  it("全作品扫描按时间片只更新覆盖条，整页重绘 ≤3 次，结果接入 toScanSessionData", async () => {
    const h = scanHarness(120, "他快速的走过。".repeat(240));
    const internal = h.controller as unknown as {
      paint: () => void;
      updateScanProgressUI: () => void;
      session?: { scanData?: { proofread: unknown[] }; coverage: { status: string; completedChapterPaths: string[] } };
    };
    const paintSpy = vi.spyOn(internal, "paint");
    const progressSpy = vi.spyOn(internal, "updateScanProgressUI");
    buttonByText(h.host, "仅本章")!.click();
    paintSpy.mockClear();
    progressSpy.mockClear();
    [...h.host.querySelectorAll<HTMLButtonElement>(".moxu-scan-actions button")]
      .find((item) => item.textContent?.includes("重新扫描"))!.click();
    await vi.waitFor(() => expect(h.host.querySelector(".moxu-coverage-status")?.textContent).toContain("覆盖完整"), { timeout: 8000 });
    expect(paintSpy.mock.calls.length).toBeLessThanOrEqual(3);
    expect(progressSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(internal.session?.scanData).toBeTruthy();
    expect(internal.session?.coverage.completedChapterPaths).toHaveLength(120);
    expect(internal.session?.scanData?.proofread.length).toBeGreaterThanOrEqual(120);
    const page = pageProofread(internal.session!.scanData as never, { limit: 200 });
    expect(page.items.length).toBeLessThanOrEqual(200);
    expect(page.total).toBe(internal.session?.scanData?.proofread.length);
  });

  it("扫描中停止保留已完成章，继续只扫 pending，结果仍经 scanData 分页", async () => {
    const h = scanHarness(120, "他快速的走过。".repeat(240));
    buttonByText(h.host, "仅本章")!.click();
    [...h.host.querySelectorAll<HTMLButtonElement>(".moxu-scan-actions button")]
      .find((item) => item.textContent?.includes("重新扫描"))!.click();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    // 覆盖条内保留进度/停止，不出现全页 spinner。
    expect(h.host.querySelector<HTMLElement>(".moxu-scan-coverage .moxu-scan-progress")).toBeTruthy();
    const stop = [...h.host.querySelectorAll<HTMLButtonElement>(".moxu-scan-actions button")]
      .find((item) => item.textContent === "停止");
    expect(stop, "首片后仍有停止按钮").toBeTruthy();
    stop!.click();
    await flush(12);
    const internal = h.controller as unknown as {
      scanning: boolean;
      session?: { stopped: boolean; coverage: { status: string; completedChapterPaths: string[]; pendingChapterPaths: string[] }; scanData?: { proofread: unknown[] } };
    };
    expect(internal.scanning).toBe(false);
    expect(internal.session?.stopped).toBe(true);
    expect(internal.session?.coverage.status).toBe("partial");
    expect(internal.session?.coverage.completedChapterPaths.length).toBeGreaterThan(0);
    expect(internal.session?.coverage.pendingChapterPaths.length).toBeGreaterThan(0);
    expect(h.host.querySelector(".moxu-scan-progress")).toBeNull();
    buttonByText(h.host, "继续未完成章节")!.click();
    await vi.waitFor(() => expect(h.host.querySelector(".moxu-coverage-status")?.textContent).toContain("覆盖完整"), { timeout: 8000 });
    expect(internal.session?.stopped).toBe(false);
    expect(internal.session?.coverage.completedChapterPaths).toHaveLength(120);
    expect(internal.session?.coverage.pendingChapterPaths).toHaveLength(0);
    expect(internal.session?.scanData?.proofread.length).toBeGreaterThanOrEqual(120);
  });

  it("250 条命中经 session.scanData 分页：首批 200，继续显示后到达 250", async () => {
    const body = Array.from({ length: 250 }, () => "他快速的走过。").join("\n");
    const snap = makeSnapshot({ chapters: [chapter(1, { body: `---\ntype: chapter\n---\n${body}` })], entities: [], changes: [] });
    const plugin = {
      snapshot: snap, currentProject: snap.project, proofreadIgnores: new Set<string>(), sensitiveIgnored: new Set<string>(),
      pluginData: { isBlocked: false }, settings: {}, freshScan: new FreshScanCoordinator({ loadSnapshot: async () => snap }),
      notifyProjectChanged: vi.fn(),
    } as unknown as MoxuPlugin;
    const controller = new ChecksController(plugin);
    const host = document.createElement("div");
    document.body.append(host);
    controller.render(host, snap, [], snap.chapters[0], {
      openChapter: vi.fn(), openNote: vi.fn(), editChange: vi.fn(), reloadIssues: () => [],
      goPlan: vi.fn(), requestViewRender: vi.fn(),
    });
    buttonByText(host, "重新扫描")!.click();
    await vi.waitFor(() => expect(host.querySelector(".moxu-coverage-status")?.textContent).toContain("覆盖完整"), { timeout: 3000 });
    const textSection = () => {
      const details = [...host.querySelectorAll<HTMLDetailsElement>(".moxu-checks-section")]
        .find((item) => item.querySelector("summary")?.textContent?.startsWith("文本"))!;
      if (!details.open) { details.open = true; details.dispatchEvent(new Event("toggle")); }
      return details;
    };
    expect(textSection().querySelectorAll(".moxu-proof-issue")).toHaveLength(200);
    expect(textSection().textContent).toContain("剩余 50 条");
    [...textSection().querySelectorAll("button")].find((item) => item.textContent?.includes("继续显示剩余"))!.click();
    expect(textSection().querySelectorAll(".moxu-proof-issue")).toHaveLength(250);
    expect((controller as unknown as { session?: { scanData?: { proofread: unknown[] } } }).session?.scanData?.proofread).toHaveLength(250);
  });
});
