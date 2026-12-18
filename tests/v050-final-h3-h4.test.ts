// @vitest-environment happy-dom
/**
 * v0.5 W3：H3 增量刷新事件/去抖/回退/Keyed 局部更新，H4 冷启动壳先水合与 CLS 几何契约。
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Notice, TFile } from "obsidian";
import MoxuPlugin from "../main";
import { MoxuView } from "../src/ui/view";
import { FreshScanCoordinator } from "../src/vault/fresh-scan";
import { SnapshotGate } from "../src/vault/snapshot-gate";
import { defaultVocabulary } from "../src/knowledge/vocabulary";
import type { SnapshotFileChange, VaultSnapshot } from "../src/vault/repository";
import type { ArcRecord, ChapterRecord, EntityRecord, ProjectRecord } from "../src/domain/types";
import type { ChangeRecord } from "../src/domain/changes";

vi.mock("obsidian", async (importOriginal) => {
  const actual = await importOriginal<typeof import("obsidian")>();
  return { ...actual, Notice: vi.fn() };
});

beforeAll(() => {
  const win = new Window();
  for (const key of [
    "document", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLButtonElement",
    "HTMLSelectElement", "HTMLOptionElement", "HTMLDetailsElement", "Event", "MouseEvent",
    "KeyboardEvent", "InputEvent", "Node", "requestAnimationFrame", "window",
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
  vi.mocked(Notice).mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

const PROJECT: ProjectRecord = {
  path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "测试书",
  dailyGoal: 1000, wordTarget: 500000, deadline: "2027-12-20",
};

function chapter(index: number, patch: Partial<ChapterRecord> = {}): ChapterRecord {
  const id = String(index).padStart(3, "0");
  return {
    path: `书/正文/第${id}章.md`, title: `第${id}章`, order: index * 10, status: "draft",
    characters: [], links: [], linkedPaths: [], unresolvedLinks: [], wordCount: 1000,
    body: `---\ntype: chapter\norder: ${index * 10}\n---\n第${index}章。`,
    mtime: index, size: 1000, contentSha256: `content-${id}`, metadataSha256: `meta-${id}`,
    outline: `章纲 ${index}`, plannedWordCount: 2000,
    ...patch,
  };
}

function arcs(): ArcRecord[] {
  return [{ path: "书/卷弧/第一卷.md", title: "第一卷", status: "open", links: [], mtime: 1, order: 1 }];
}

function makeSnapshot(total = 4, patch: Partial<VaultSnapshot> = {}): VaultSnapshot {
  const arcList = arcs();
  return {
    project: PROJECT,
    chapters: Array.from({ length: total }, (_, index) =>
      chapter(index + 1, { arc: arcList[0].path })),
    arcs: arcList,
    entities: [],
    threads: [],
    changes: [],
    invalid: [],
    ...patch,
  };
}

function tfile(path: string): TFile {
  const file = new TFile();
  file.path = path;
  file.basename = path.split("/").pop()!.replace(/\.md$/i, "");
  return file;
}

interface HarnessOptions {
  snapshot?: VaultSnapshot;
  tab?: "plan" | "write" | "bible" | "threads" | "project";
  activeFilePath?: string;
  hydrating?: boolean;
  hydrationStatus?: "idle" | "hydrating" | "ready" | "error";
  hydrationError?: string;
  settings?: Record<string, unknown>;
  projection?: Record<string, unknown>;
  withHydrationMethods?: boolean;
}

function viewHarness(options: HarnessOptions = {}) {
  const snap = options.snapshot ?? makeSnapshot();
  const width = 1200;
  const activePath = options.activeFilePath;
  const vaultHandlers = new Map<string, (...args: unknown[]) => void>();
  const workspaceHandlers = new Map<string, (...args: unknown[]) => void>();
  const projectListeners = new Set<(reason?: "project-switch") => void>();
  const leaf = { getRoot: () => ({}) };
  const workspace = {
    rootSplit: {}, activeLeaf: leaf,
    on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
      workspaceHandlers.set(event, handler);
      return {};
    }),
    getActiveFile: () => (activePath ? { path: activePath } : null),
    getMostRecentLeaf: () => undefined,
    setActiveLeaf: vi.fn(),
    getLeavesOfType: () => [],
    revealLeaf: vi.fn(async () => undefined),
  };
  const app = {
    workspace,
    vault: {
      on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
        vaultHandlers.set(event, handler);
        return {};
      }),
      getMarkdownFiles: () => (options.snapshot ? options.snapshot.chapters : []).map((item) => ({ path: item.path })),
      getFileByPath: (path: string) => (path ? { path } : null),
      cachedRead: vi.fn(async () => ""),
    },
  };
  let hydrationStatus = options.hydrationStatus
    ?? (options.hydrating ? "hydrating" : snap ? "ready" : "ready");
  let hydrationError = options.hydrationError;
  const hydrationWaiters: Array<() => void> = [];
  interface IncrementalMockOutcome {
    snapshot?: VaultSnapshot;
    mode?: "incremental" | "full";
    fallbackReason?: string;
    stale?: boolean;
    unchanged?: boolean;
  }
  const refreshSnapshotFromChanges = vi.fn(async (_changes: unknown): Promise<IncrementalMockOutcome> => ({
    snapshot: plugin.snapshot,
    mode: "incremental",
    unchanged: true,
  }));
  const respondIncremental = (next: VaultSnapshot, outcome: Partial<IncrementalMockOutcome> = {}) => {
    refreshSnapshotFromChanges.mockImplementationOnce(async () => {
      plugin.snapshot = next;
      plugin.currentProject = next.project;
      plugin.projects = [next.project];
      return { snapshot: next, mode: "incremental", unchanged: false, ...outcome };
    });
  };
  const reloadSnapshot = vi.fn(async () => plugin.snapshot);
  const plugin = {
    app,
    snapshot: options.snapshot === undefined
      ? (options.hydrating ? undefined : snap)
      : options.snapshot,
    currentProject: options.hydrating ? undefined : snap.project,
    projects: options.hydrating ? [] : [snap.project],
    settings: {
      overdueThreshold: 8,
      viewPrefs: { listDensity: "standard", showSessionGoal: true, sidebarTab: "write" },
      templates: {}, followActiveNote: true, countMode: "mixed",
      activeProject: "书/书.md",
      ...(options.settings ?? {}),
    },
    pluginData: { isBlocked: false }, reviewReceiptData: {}, knowledgeVocabulary: defaultVocabulary(),
    proofreadIgnores: new Set<string>(), sensitiveIgnored: new Set<string>(),
    repo: { displayTitle: (path: string) => path.split("/").pop()?.replace(/\.md$/i, "") ?? path },
    todayWords: () => 0, sessionWriting: () => 0, recentWriting: () => [], todayStats: {},
    onProjectChanged: vi.fn((listener: (reason?: "project-switch") => void) => {
      projectListeners.add(listener);
      return () => projectListeners.delete(listener);
    }),
    onWordsChanged: vi.fn(() => () => undefined),
    reloadSnapshot,
    refreshSnapshotFromChanges,
    setViewPrefs: vi.fn(async () => undefined),
    openChapter: vi.fn(async () => true), openNote: vi.fn(async () => undefined),
    editProject: vi.fn(async () => undefined), editChapterProperties: vi.fn(), openOutline: vi.fn(async () => undefined),
    editChange: vi.fn(), editThread: vi.fn(), editEntity: vi.fn(), createChange: vi.fn(),
    reportError: vi.fn(), freshScan: new FreshScanCoordinator({ loadSnapshot: async () => snap }),
    templatePreview: () => ({ empty: true, fields: [], ignoredKeys: [] }),
    averageRecordedWriting: () => ({ average: 0, recordedDays: 0 }),
    writingStreakDays: () => 0,
    sessionWritingSpeed: () => ({ words: 0, elapsedMinutes: 0, wordsPerMinute: 0 }),
    ...(options.projection ?? {}),
  } as unknown as MoxuPlugin;
  if (options.withHydrationMethods || options.hydrating) {
    Object.assign(plugin as unknown as Record<string, unknown>, {
      getHydrationStatus: () => hydrationStatus,
      isHydrating: () => hydrationStatus === "hydrating" || hydrationStatus === "idle",
      getHydrationError: () => hydrationError,
      hydrationProjectHint: () => ({ path: "书/书.md", title: "测试书" }),
      waitForHydration: () => hydrationStatus === "hydrating" || hydrationStatus === "idle"
        ? new Promise<void>((resolve) => { hydrationWaiters.push(resolve); })
        : Promise.resolve(),
      initializeProjects: vi.fn(async () => undefined),
    });
  }
  const view = new MoxuView(leaf as never, plugin);
  const content = document.createElement("main");
  content.className = "moxu-view";
  document.body.append(content);
  Object.defineProperty(content, "clientWidth", { configurable: true, get: () => width });
  Object.assign(view, {
    contentEl: content, app, leaf,
    tab: options.tab ?? "plan",
    tabTouched: true,
    closed: false,
    companionTab: "write",
    confirmedChapterPath: snap.chapters[0]?.path,
    bibleSubview: "cards", bibleKind: "", threadSubview: "foreshadow", threadView: "board",
  });
  (view as unknown as { isSidebarView: () => boolean }).isSidebarView = () => false;
  (view as unknown as { contentWidth: () => number }).contentWidth = () => width;
  const setHydration = (status: "ready" | "error", nextSnapshot?: VaultSnapshot, error?: string) => {
    hydrationStatus = status;
    hydrationError = error;
    if (nextSnapshot) {
      plugin.snapshot = nextSnapshot;
      plugin.currentProject = nextSnapshot.project;
      plugin.projects = [nextSnapshot.project];
    }
    projectListeners.forEach((listener) => listener());
    hydrationWaiters.splice(0).forEach((resolve) => resolve());
  };
  return {
    view, content, plugin, snap, vaultHandlers, workspaceHandlers, refreshSnapshotFromChanges, reloadSnapshot,
    setHydration, projectListeners, respondIncremental,
  };
}

function keyEvent(handlers: Map<string, (...args: unknown[]) => void>, event: string, ...args: unknown[]) {
  const handler = handlers.get(event);
  expect(handler, `缺少 ${event} 监听`).toBeTruthy();
  handler!(...args);
}

async function flushDebounce(ms = 350) {
  await vi.advanceTimersByTimeAsync(ms);
  await Promise.resolve();
  await Promise.resolve();
}

async function openReady(h: ReturnType<typeof viewHarness>) {
  const opening = h.view.onOpen();
  await opening;
}

describe("H3 事件收集、去抖与回退提示", () => {
  it("350ms 去抖收集 modify/create/delete/rename 的 path/oldPath/kind，只调用增量刷新不调用 reloadSnapshot", async () => {
    vi.useFakeTimers();
    const h = viewHarness();
    await openReady(h);
    h.reloadSnapshot.mockClear();
    h.refreshSnapshotFromChanges.mockClear();
    const first = h.snap.chapters[0].path;
    const second = h.snap.chapters[1].path;
    const created = "书/正文/新章.md";
    const renamedFrom = "书/正文/旧名.md";
    const renamedTo = "书/正文/新名.md";
    keyEvent(h.vaultHandlers, "modify", tfile(first));
    keyEvent(h.vaultHandlers, "modify", tfile(first));
    keyEvent(h.vaultHandlers, "create", tfile(created));
    keyEvent(h.vaultHandlers, "delete", tfile(second));
    keyEvent(h.vaultHandlers, "rename", tfile(renamedTo), renamedFrom);
    keyEvent(h.vaultHandlers, "modify", tfile("项目外/无关.md"));
    await vi.advanceTimersByTimeAsync(349);
    expect(h.refreshSnapshotFromChanges).not.toHaveBeenCalled();
    await flushDebounce(1);
    expect(h.refreshSnapshotFromChanges).toHaveBeenCalledTimes(1);
    const changes = h.refreshSnapshotFromChanges.mock.calls[0]?.[0] as Array<{ path?: string; oldPath?: string; kind?: string }>;
    expect(changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: first, kind: "modify" }),
      expect.objectContaining({ path: created, kind: "create" }),
      expect.objectContaining({ path: second, kind: "delete" }),
      expect.objectContaining({ path: renamedTo, oldPath: renamedFrom, kind: "rename" }),
    ]));
    expect(changes).toHaveLength(4);
    expect(changes.some((change) => change.path === "项目外/无关.md")).toBe(false);
    expect(h.reloadSnapshot).not.toHaveBeenCalled();
  });

  it("刷新失败回退只发一条含 fallbackReason 的提示，并继续更新快照", async () => {
    vi.useFakeTimers();
    const h = viewHarness();
    await openReady(h);
    const renderSpy = vi.spyOn(h.view, "render");
    const nextChapter = { ...h.snap.chapters[0], title: "回退后的标题", wordCount: 1800, contentSha256: "content-001-v2" };
    const next: VaultSnapshot = {
      ...h.snap,
      chapters: h.snap.chapters.map((item, index) => index === 0 ? nextChapter : item),
    };
    h.respondIncremental(next, {
      mode: "full",
      fallbackReason: "vault-signature-mismatch",
    });
    keyEvent(h.vaultHandlers, "modify", tfile(nextChapter.path));
    await flushDebounce();
    expect(vi.mocked(Notice)).toHaveBeenCalledTimes(1);
    const message = String(vi.mocked(Notice).mock.calls[0][0]);
    expect(message).toContain("vault-signature-mismatch");
    expect(h.plugin.snapshot?.chapters[0].title).toBe("回退后的标题");
    expect(renderSpy).not.toHaveBeenCalled();
    expect(h.content.querySelector(".moxu-plan-item[data-path='书/正文/第001章.md']")?.textContent).toContain("回退后的标题");
  });

  it("main.refreshSnapshotFromChanges 调用 repo.refreshSnapshotFiles 并透传 fallbackReason", async () => {
    const snap = makeSnapshot();
    const next: VaultSnapshot = {
      ...snap,
      chapters: snap.chapters.map((item, index) => index === 0 ? { ...item, title: "改" } : item),
    };
    const project = snap.project;
    const plugin = Object.create(MoxuPlugin.prototype) as MoxuPlugin;
    const refreshSnapshotFiles = vi.fn(async () => ({
      snapshot: next,
      mode: "full" as const,
      refreshedPaths: [],
      reusedPaths: 0,
      unchanged: false,
      fallbackReason: "read-error",
    }));
    const findProjects = vi.fn(async () => [project]);
    Object.assign(plugin as unknown as Record<string, unknown>, {
      currentProject: project,
      snapshot: snap,
      projects: [project],
      repo: { refreshSnapshotFiles, findProjects },
      snapshotGate: new SnapshotGate(),
      wordTracker: { update: vi.fn() },
      notifyProjectChanged: vi.fn(),
    });
    const changes = [{ path: snap.chapters[0].path, kind: "modify" as const }];
    const outcome = await plugin.refreshSnapshotFromChanges(changes);
    expect(findProjects).not.toHaveBeenCalled();
    expect(refreshSnapshotFiles).toHaveBeenCalledWith(project, changes, {});
    expect(outcome.fallbackReason).toBe("read-error");
    expect(outcome.snapshot).toBe(next);
    expect(plugin.snapshot).toBe(next);
  });
});

describe("H3 keyed 局部更新与草稿/滚动/焦点/选中保持", () => {
  it("单章修改只更新受影响行：保留壳、工具栏、未变行节点、滚动、焦点与选中态", async () => {
    vi.useFakeTimers();
    const snap = makeSnapshot(5);
    const h = viewHarness({ snapshot: snap, tab: "plan" });
    // 选中第 2 章详情、多选第 3 章。
    Object.assign(h.view as unknown as Record<string, unknown>, {
      outlineChapterPath: snap.chapters[1].path,
      planDetailOpen: true,
      multiSelect: true,
      selectedPaths: new Set([snap.chapters[2].path]),
    });
    await openReady(h);
    const shell = h.content.querySelector<HTMLElement>(".moxu-shell")!;
    const page = h.content.querySelector<HTMLElement>(".moxu-page")!;
    const toolbar = h.content.querySelector<HTMLElement>(".moxu-plan-tools")!;
    const list = h.content.querySelector<HTMLElement>(".moxu-plan-items[data-list='plan-chapters']")!;
    const row0 = h.content.querySelector<HTMLElement>(`.moxu-plan-item[data-path="${snap.chapters[0].path}"]`)!;
    const row1 = h.content.querySelector<HTMLElement>(`.moxu-plan-item[data-path="${snap.chapters[1].path}"]`)!;
    const row2 = h.content.querySelector<HTMLElement>(`.moxu-plan-item[data-path="${snap.chapters[2].path}"]`)!;
    const focusButton = row2.querySelector<HTMLButtonElement>(".moxu-plan-item-title")!;
    focusButton.focus();
    const scroller = h.content.querySelector<HTMLElement>(".moxu-main")!;
    scroller.scrollTop = 88;
    expect(row2.querySelector<HTMLInputElement>("input[type='checkbox']")!.checked).toBe(true);
    const renderSpy = vi.spyOn(h.view, "render");

    const nextChapter = {
      ...snap.chapters[1],
      title: "第二章 改稿",
      wordCount: 2400,
      outline: "新的章纲",
      contentSha256: "content-002-v2",
    };
    const next: VaultSnapshot = {
      ...snap,
      chapters: snap.chapters.map((item, index) => index === 1 ? nextChapter : item),
    };
    h.respondIncremental(next);
    keyEvent(h.vaultHandlers, "modify", tfile(nextChapter.path));
    await flushDebounce();

    expect(renderSpy).not.toHaveBeenCalled();
    expect(h.content.querySelector(".moxu-shell")).toBe(shell);
    expect(h.content.querySelector(".moxu-page")).toBe(page);
    expect(h.content.querySelector(".moxu-plan-tools")).toBe(toolbar);
    expect(h.content.querySelector(".moxu-plan-items[data-list='plan-chapters']")).toBe(list);
    expect(h.content.querySelector(`.moxu-plan-item[data-path="${snap.chapters[0].path}"]`)).toBe(row0);
    expect(h.content.querySelector(`.moxu-plan-item[data-path="${snap.chapters[2].path}"]`)).toBe(row2);
    expect(h.content.querySelector(`.moxu-plan-item[data-path="${nextChapter.path}"]`)?.textContent).toContain("第二章 改稿");
    expect(row1.isConnected).toBe(false);
    expect(scroller.scrollTop).toBe(88);
    expect(document.activeElement).toBe(focusButton);
    expect((h.view as unknown as { outlineChapterPath?: string }).outlineChapterPath).toBe(snap.chapters[1].path);
    expect((h.view as unknown as { selectedPaths: Set<string> }).selectedPaths.has(snap.chapters[2].path)).toBe(true);
    expect(h.content.querySelector<HTMLInputElement>(`.moxu-plan-item[data-path="${snap.chapters[2].path}"] input[type='checkbox']`)?.checked).toBe(true);
    expect(h.content.querySelector(".moxu-header")?.textContent).toContain("6,400");
  });

  it("行内章纲草稿期间外部修改只更新快照与页头，不重建内容区/不丢草稿", async () => {
    vi.useFakeTimers();
    const snap = makeSnapshot(3);
    const h = viewHarness({ snapshot: snap, tab: "plan" });
    await openReady(h);
    const page = h.content.querySelector<HTMLElement>(".moxu-page")!;
    const draft = document.createElement("textarea");
    draft.className = "moxu-textarea";
    draft.value = "未保存的章纲草稿";
    page.append(draft);
    Object.assign(h.view as unknown as Record<string, unknown>, {
      inlineEditingPath: snap.chapters[0].path,
      outlineDraftGuard: () => false,
    });
    const renderSpy = vi.spyOn(h.view, "render");
    const nextChapter = { ...snap.chapters[0], title: "外部改名", wordCount: 3300, contentSha256: "content-001-v3" };
    const next: VaultSnapshot = {
      ...snap,
      chapters: snap.chapters.map((item, index) => index === 0 ? nextChapter : item),
    };
    h.respondIncremental(next);
    keyEvent(h.vaultHandlers, "modify", tfile(nextChapter.path));
    await flushDebounce();
    expect(renderSpy).not.toHaveBeenCalled();
    expect(h.content.querySelector(".moxu-page")).toBe(page);
    expect(draft.isConnected).toBe(true);
    expect(draft.value).toBe("未保存的章纲草稿");
    expect(h.plugin.snapshot?.chapters[0].title).toBe("外部改名");
    expect(h.view.canLeaveCurrentChapter()).toBe(false);
    expect(h.content.querySelector(".moxu-header")?.textContent).toContain("5,300");
  });

  it("设定页单人物修改 keyed 更新行与详情，保留未变行节点与壳", async () => {
    vi.useFakeTimers();
    const snap = makeSnapshot(3, {
      entities: [
        { path: "书/人物/林澈.md", title: "林澈", kind: "character", aliases: [], mtime: 1, links: [], summary: "旧说明", state: "旧状态" },
        { path: "书/人物/老周.md", title: "老周", kind: "character", aliases: [], mtime: 2, links: [], summary: "灯塔看守", state: "守渡口" },
      ],
    });
    const h = viewHarness({ snapshot: snap, tab: "bible" });
    await openReady(h);
    const shell = h.content.querySelector(".moxu-shell");
    const list = h.content.querySelector(".moxu-bible-list");
    const rowOther = h.content.querySelector<HTMLElement>('.moxu-bible-row[data-path="书/人物/老周.md"]')!;
    expect(h.content.querySelector(".moxu-bible-detail")?.textContent).toContain("旧说明");
    const renderSpy = vi.spyOn(h.view, "render");
    const nextEntity = { ...snap.entities[0], summary: "新说明", state: "新状态", mtime: 9 };
    const next: VaultSnapshot = {
      ...snap,
      entities: snap.entities.map((item, index) => index === 0 ? nextEntity : item),
    };
    h.respondIncremental(next);
    keyEvent(h.vaultHandlers, "modify", tfile(nextEntity.path));
    await flushDebounce();
    expect(renderSpy).not.toHaveBeenCalled();
    expect(h.content.querySelector(".moxu-shell")).toBe(shell);
    expect(h.content.querySelector(".moxu-bible-list")).toBe(list);
    expect(h.content.querySelector('.moxu-bible-row[data-path="书/人物/老周.md"]')).toBe(rowOther);
    expect(h.content.querySelector(".moxu-bible-detail")?.textContent).toContain("新说明");
    expect(h.content.querySelector(".moxu-bible-detail")?.textContent).toContain("新状态");
  });

  it("变化页单条变化更新保留筛选控件、输入焦点与未变卡片节点", async () => {
    vi.useFakeTimers();
    const snap = makeSnapshot(3, {
      changes: [
        {
          path: "书/变化/a.md", title: "变化 A", status: "planned", chapter: "书/正文/第001章.md",
          characters: [], choice: "选择", plan: "计划", prior: [], links: [], mtime: 1,
        },
        {
          path: "书/变化/b.md", title: "变化 B", status: "planned", chapter: "书/正文/第002章.md",
          characters: [], choice: "选择", plan: "计划", prior: [], links: [], mtime: 2,
        },
      ],
    });
    const h = viewHarness({ snapshot: snap, tab: "threads" });
    Object.assign(h.view as unknown as Record<string, unknown>, { threadSubview: "changes" });
    await openReady(h);
    const query = h.content.querySelector<HTMLInputElement>(".moxu-change-query input")!;
    query.focus();
    const cardA = h.content.querySelector<HTMLElement>(".moxu-change-card[data-change-path='书/变化/a.md']")!;
    const cardB = h.content.querySelector<HTMLElement>(".moxu-change-card[data-change-path='书/变化/b.md']")!;
    const renderSpy = vi.spyOn(h.view, "render");
    const nextChange = { ...snap.changes[0], title: "变化 A 改写", plan: "新的计划" };
    const next: VaultSnapshot = {
      ...snap,
      changes: snap.changes.map((item, index) => index === 0 ? nextChange : item),
    };
    h.respondIncremental(next);
    keyEvent(h.vaultHandlers, "modify", tfile("书/变化/a.md"));
    await flushDebounce();
    expect(renderSpy).not.toHaveBeenCalled();
    expect(h.content.querySelector(".moxu-change-query input")).toBe(query);
    expect(document.activeElement).toBe(query);
    expect(h.content.querySelector(".moxu-change-card[data-change-path='书/变化/b.md']")).toBe(cardB);
    expect(cardA.isConnected).toBe(false);
    expect(h.content.querySelector(".moxu-change-card[data-change-path='书/变化/a.md']")?.textContent).toContain("变化 A 改写");
  });
});

describe("H4 冷启动壳先水合、骨架几何与 CLS 契约", () => {
  it("冷启动首帧同步渲染固定壳/页签/侧栏骨架：aria-busy、无假空态、无整页 spinner", async () => {
    const h = viewHarness({
      hydrating: true,
      hydrationStatus: "hydrating",
      withHydrationMethods: true,
      activeFilePath: undefined,
    });
    const start = performance.now();
    const opening = h.view.onOpen();
    const shellElapsed = performance.now() - start;
    const shell = h.content.querySelector<HTMLElement>(".moxu-shell")!;
    expect(shell).toBeTruthy();
    expect(shell.getAttribute("data-shell-status")).toBe("hydrating");
    expect(shell.getAttribute("data-status")).toBe("hydrating");
    expect(shell.getAttribute("aria-busy")).toBe("true");
    expect(h.content.getAttribute("aria-busy")).toBe("true");
    expect(shell.querySelector("header.moxu-header")).toBeTruthy();
    expect(shell.querySelector("nav.moxu-tabs")).toBeTruthy();
    expect(shell.querySelector("main.moxu-main")).toBeTruthy();
    expect(shell.querySelector("footer.moxu-footer")).toBeTruthy();
    expect(shell.querySelector(".moxu-skeleton-stat")).toBeTruthy();
    expect(shell.querySelector(".moxu-welcome")).toBeNull();
    expect(shell.querySelector(".moxu-empty")).toBeNull();
    expect(shell.textContent).toContain("正在读取作品数据…");
    expect(shell.textContent).not.toContain("未设目标");
    expect(shell.textContent).not.toContain("0 章");
    expect(shell.textContent).not.toContain("0 字");
    expect(shell.textContent).not.toContain("0 作品");
    expect(shellElapsed).toBeLessThan(250);
    // 骨架只出现在数据区，行高/数量固定，静态无扫光。
    const skeleton = shell.querySelector<HTMLElement>(".moxu-skeleton-list")!;
    expect(shell.querySelectorAll(".moxu-skeleton-row").length).toBe(10);
    expect(skeleton.style.getPropertyValue("--moxu-skeleton-row-height")).toBe("44px");
    expect(shell.querySelectorAll(".moxu-header .moxu-skeleton-row, .moxu-tabs .moxu-skeleton-row, .moxu-footer .moxu-skeleton-row").length).toBe(0);
    // 保护监听在快照完成前已注册：vault 事件四个入口都存在。
    expect(h.vaultHandlers.has("modify")).toBe(true);
    expect(h.vaultHandlers.has("create")).toBe(true);
    expect(h.vaultHandlers.has("delete")).toBe(true);
    expect(h.vaultHandlers.has("rename")).toBe(true);
    Object.assign(h.view as unknown as Record<string, unknown>, { outlineDraftGuard: () => false });
    expect(h.view.canLeaveCurrentChapter()).toBe(false);
    Object.assign(h.view as unknown as Record<string, unknown>, { outlineDraftGuard: undefined });

    const snap = makeSnapshot(3);
    h.setHydration("ready", snap, undefined);
    await opening;
    await Promise.resolve();
    const readyShell = h.content.querySelector<HTMLElement>(".moxu-shell")!;
    expect(readyShell.getAttribute("data-shell-status")).toBe("ready");
    expect(readyShell.getAttribute("data-status")).toBe("ready");
    expect(readyShell.getAttribute("aria-busy")).toBeNull();
    expect(h.content.getAttribute("aria-busy")).toBeNull();
    expect(h.content.querySelector(".moxu-skeleton")).toBeNull();
    expect(h.content.querySelector(".moxu-welcome")).toBeNull();
    const rows = [...h.content.querySelectorAll<HTMLElement>(".moxu-plan-item")];
    expect(rows.length).toBeGreaterThan(0);
    // 几何契约：骨架行高与最终虚拟行高一致；壳四段顺序一致。
    const list = h.content.querySelector<HTMLElement>("[data-list='plan-chapters']")!;
    expect(list.dataset.virtualRowHeight).toBe("44px");
    expect([...readyShell.children].filter((node) => ["HEADER", "NAV", "MAIN", "FOOTER"].includes(node.tagName)).map((node) => node.tagName))
      .toEqual(["HEADER", "NAV", "MAIN", "FOOTER"]);
    expect(h.content.querySelector(".moxu-header")?.textContent).toContain("3,000");
  });

  it("冷启动完成：骨架区焦点落到首个可交互项不落 BODY；有活动章先水合写作页而非规划页", async () => {
    const snap = makeSnapshot(3);
    const h = viewHarness({
      hydrating: true,
      hydrationStatus: "hydrating",
      withHydrationMethods: true,
      activeFilePath: snap.chapters[1].path,
      settings: { viewPrefs: { listDensity: "dense", showSessionGoal: true, sidebarTab: "write" } },
    });
    (h.view as unknown as { tabTouched: boolean }).tabTouched = false;
    const opening = h.view.onOpen();
    const skeleton = h.content.querySelector<HTMLElement>(".moxu-skeleton-list")!;
    expect(skeleton.style.getPropertyValue("--moxu-skeleton-row-height")).toBe("32px");
    skeleton.focus();
    h.setHydration("ready", snap, undefined);
    await opening;
    await Promise.resolve();
    expect((h.view as unknown as { tab: string }).tab).toBe("write");
    expect(h.content.querySelector(".moxu-write")).toBeTruthy();
    expect(h.content.querySelector(".moxu-plan-workspace")).toBeNull();
    const active = document.activeElement as HTMLElement | null;
    expect(active).not.toBe(document.body);
    expect(active?.isConnected).toBe(true);
  });

  it("快照失败进入明确错误/重试态；CSS 具备静态骨架与稳定滚动条槽", () => {
    const h = viewHarness({
      hydrating: true,
      hydrationStatus: "error",
      hydrationError: "磁盘读取失败",
      withHydrationMethods: true,
    });
    h.view.render();
    expect(h.content.dataset.status).toBe("error");
    expect(h.content.textContent).toContain("暂时无法读取作品");
    expect(h.content.textContent).toContain("磁盘读取失败");
    const retry = [...h.content.querySelectorAll("button")].find((item) => item.textContent === "重新读取");
    expect(retry).toBeTruthy();
    const css = readFileSync(resolve(process.cwd(), "styles.css"), "utf8");
    expect(css).toContain("--moxu-skeleton:");
    expect(css).toContain(".moxu-skeleton-row");
    expect(css).toContain("height: var(--moxu-skeleton-row-height, 44px)");
    expect(css).toContain("width: 120px");
    expect(css).toContain("scrollbar-gutter: stable");
    expect(css).not.toContain("moxu-skeleton-shimmer");
    expect(css).not.toContain("gradient");
    expect(css).not.toContain("theme-dark");
  });
});

describe("v0.5.1 V050-01 冷启动恢复：同步注册与 onOpen 不阻塞水合", () => {
  it("onload 同步 registerView，设置读取不挡在视图注册前；重活只在布局就绪后启动", () => {
    const main = readFileSync(resolve(process.cwd(), "main.ts"), "utf8");
    const start = main.indexOf("override onload(): void");
    expect(start).toBeGreaterThan(-1);
    const end = main.indexOf("override onunload()", start);
    const body = main.slice(start, end);
    const registerAt = body.indexOf("this.registerView(VIEW_TYPE_MOXU");
    const settingsAt = body.indexOf("this.loadSettings()");
    const layoutAt = body.indexOf("onLayoutReady");
    expect(registerAt).toBeGreaterThan(-1);
    expect(settingsAt).toBeGreaterThan(-1);
    expect(registerAt).toBeLessThan(settingsAt);
    expect(body).not.toContain("await this.loadSettings()");
    expect(layoutAt).toBeGreaterThan(registerAt);
    expect(body.slice(layoutAt)).toContain("await this.initializeProjects()");
  });

  it("水合中 onOpen 立即返回并保持水合壳；水合完成后原位更新为 ready", async () => {
    const h = viewHarness({
      hydrating: true,
      hydrationStatus: "hydrating",
      withHydrationMethods: true,
      activeFilePath: undefined,
    });
    const opening = h.view.onOpen();
    let resolved = false;
    void opening.then(() => { resolved = true; });
    await Promise.resolve();
    await Promise.resolve();
    expect(resolved).toBe(true);
    expect(h.content.querySelector(".moxu-shell[data-shell-status='hydrating']")).toBeTruthy();
    expect(h.content.querySelector(".moxu-header .moxu-compact-stats")).toBeTruthy();
    const snap = makeSnapshot(3);
    h.setHydration("ready", snap);
    await opening;
    await Promise.resolve();
    expect(h.content.querySelector(".moxu-shell[data-shell-status='ready']")).toBeTruthy();
    expect(h.content.querySelector(".moxu-skeleton")).toBeNull();
  });
});

describe("v0.5.1 V050-02 多视图增量刷新", () => {
  it("主插件串行合并并发增量调用，后到批次等待前批完成且均不返回 stale", async () => {
    const snap = makeSnapshot(3);
    const next: VaultSnapshot = {
      ...snap,
      chapters: snap.chapters.map((item, index) => index === 0 ? { ...item, title: "并发更新", wordCount: 1600 } : item),
    };
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const refreshSnapshotFiles = vi.fn(async () => {
      if (refreshSnapshotFiles.mock.calls.length === 1) {
        await gate;
        return {
          snapshot: next, mode: "incremental" as const, refreshedPaths: [next.chapters[0].path],
          reusedPaths: 2, unchanged: false,
        };
      }
      return {
        snapshot: plugin.snapshot, mode: "incremental" as const,
        refreshedPaths: [next.chapters[0].path], reusedPaths: 2, unchanged: true,
      };
    });
    const plugin = Object.create(MoxuPlugin.prototype) as MoxuPlugin;
    Object.assign(plugin as unknown as Record<string, unknown>, {
      currentProject: snap.project,
      snapshot: snap,
      projects: [snap.project],
      repo: { refreshSnapshotFiles, findProjects: vi.fn(async () => [snap.project]) },
      snapshotGate: new SnapshotGate(),
      incrementalQueue: undefined,
      wordTracker: { update: vi.fn() },
      notifyProjectChanged: vi.fn(),
    });
    const changes = [{ path: snap.chapters[0].path, kind: "modify" as const }];
    const first = plugin.refreshSnapshotFromChanges(changes);
    await vi.waitFor(() => expect(refreshSnapshotFiles).toHaveBeenCalledTimes(1));
    const second = plugin.refreshSnapshotFromChanges(changes);
    await Promise.resolve();
    await Promise.resolve();
    expect(refreshSnapshotFiles).toHaveBeenCalledTimes(1);
    release();
    const [one, two] = await Promise.all([first, second]);
    expect(refreshSnapshotFiles).toHaveBeenCalledTimes(2);
    expect(one.stale).toBeUndefined();
    expect(two.stale).toBeUndefined();
    expect(one.snapshot).toBe(next);
    expect(two.snapshot).toBe(next);
    expect(plugin.snapshot).toBe(next);
  });

  it("stale 且快照已推进时按本视图最后渲染基线补齐，不丢变更、不整页重绘", async () => {
    vi.useFakeTimers();
    const snap = makeSnapshot(4);
    const h = viewHarness({ snapshot: snap, tab: "plan" });
    await openReady(h);
    const shell = h.content.querySelector(".moxu-shell");
    const page = h.content.querySelector(".moxu-page");
    const rowUnchanged = h.content.querySelector<HTMLElement>(`.moxu-plan-item[data-path="${snap.chapters[2].path}"]`)!;
    const scroller = h.content.querySelector<HTMLElement>(".moxu-main")!;
    scroller.scrollTop = 64;
    const renderSpy = vi.spyOn(h.view, "render");
    const nextChapter = { ...snap.chapters[0], title: "双视图刷新标题", wordCount: 1900, contentSha256: "content-001-v9" };
    const next: VaultSnapshot = {
      ...snap,
      chapters: snap.chapters.map((item, index) => index === 0 ? nextChapter : item),
    };
    h.respondIncremental(next, { stale: true });
    keyEvent(h.vaultHandlers, "modify", tfile(nextChapter.path));
    await flushDebounce();
    expect(renderSpy).not.toHaveBeenCalled();
    expect(h.content.querySelector(".moxu-shell")).toBe(shell);
    expect(h.content.querySelector(".moxu-page")).toBe(page);
    expect(h.content.querySelector(`.moxu-plan-item[data-path="${snap.chapters[2].path}"]`)).toBe(rowUnchanged);
    expect(h.content.querySelector(`.moxu-plan-item[data-path="${nextChapter.path}"]`)?.textContent).toContain("双视图刷新标题");
    expect(scroller.scrollTop).toBe(64);
    expect(h.content.querySelector(".moxu-header")?.textContent).toContain("4,900");
  });

  it("stale 且快照尚未推进时回填变更并重试，不静默丢弃", async () => {
    vi.useFakeTimers();
    const snap = makeSnapshot(3);
    const h = viewHarness({ snapshot: snap, tab: "plan" });
    await openReady(h);
    const shell = h.content.querySelector(".moxu-shell");
    const renderSpy = vi.spyOn(h.view, "render");
    h.refreshSnapshotFromChanges.mockImplementationOnce(async () => ({ stale: true }));
    const nextChapter = { ...snap.chapters[0], title: "重试后标题", wordCount: 2200, contentSha256: "content-001-v10" };
    const next: VaultSnapshot = {
      ...snap,
      chapters: snap.chapters.map((item, index) => index === 0 ? nextChapter : item),
    };
    h.respondIncremental(next);
    keyEvent(h.vaultHandlers, "modify", tfile(nextChapter.path));
    await flushDebounce();
    expect(h.refreshSnapshotFromChanges).toHaveBeenCalledTimes(1);
    expect(h.content.querySelector(`.moxu-plan-item[data-path="${nextChapter.path}"]`)?.textContent).not.toContain("重试后标题");
    await vi.advanceTimersByTimeAsync(60);
    await Promise.resolve();
    await Promise.resolve();
    expect(h.refreshSnapshotFromChanges).toHaveBeenCalledTimes(2);
    expect(renderSpy).not.toHaveBeenCalled();
    expect(h.content.querySelector(".moxu-shell")).toBe(shell);
    expect(h.content.querySelector(`.moxu-plan-item[data-path="${nextChapter.path}"]`)?.textContent).toContain("重试后标题");
    expect(h.content.querySelector(".moxu-header")?.textContent).toContain("4,200");
  });

  it("引用面板复核目标只保留只读状态所需字段，不再逐行计算正文哈希", () => {
    const chapters = makeSnapshot(2).chapters.map((item) => ({ ...item, summary: "成稿摘要" }));
    const change: ChangeRecord = {
      path: "书/变化/决定.md", title: "决定", status: "actual", chapter: chapters[0].path,
      characters: [], choice: "选择", plan: "计划", prior: [], links: [], mtime: 3,
    };
    const snap: VaultSnapshot = { ...makeSnapshot(2), chapters, changes: [change] };
    const h = viewHarness({ snapshot: snap, tab: "bible" });
    const entity: EntityRecord = {
      path: "书/人物/林澈.md", title: "林澈", kind: "character", aliases: [], mtime: 1, links: [],
    };
    const context = (h.view as unknown as {
      referenceContext(entity: EntityRecord): {
        actions: { reviewForEntry(entry: { recordType: "chapter" | "change"; path: string; title: string }): { host: unknown; target: Record<string, unknown> } | undefined };
      };
    }).referenceContext(entity);
    const chapterReview = context.actions.reviewForEntry({ recordType: "chapter", path: chapters[0].path, title: chapters[0].title });
    expect(chapterReview?.target.kind).toBe("chapter-summary");
    expect(chapterReview?.target.note).toBe(chapters[0]);
    expect(chapterReview?.target.expectedBodyHashes).toBeUndefined();
    expect(chapterReview?.target.sourcePath).toBeUndefined();
    const changeReview = context.actions.reviewForEntry({ recordType: "change", path: change.path, title: change.title });
    expect(changeReview?.target.kind).toBe("change-actual");
    expect(changeReview?.target.note).toBe(change);
    expect(changeReview?.target.expectedBodyHashes).toBeUndefined();
  });

  it("双视图同批作品索引回退全量只发 1 条含 fallbackReason 的 Notice，两侧均更新", async () => {
    vi.useFakeTimers();
    const snap = makeSnapshot(3);
    const h = viewHarness({ snapshot: snap, tab: "plan" });
    Object.assign(h.plugin as unknown as Record<string, unknown>, {
      claimFallbackNotice: MoxuPlugin.prototype.claimFallbackNotice,
      fallbackNotice: undefined,
    });
    await openReady(h);
    const content2 = document.createElement("main");
    content2.className = "moxu-view";
    document.body.append(content2);
    Object.defineProperty(content2, "clientWidth", { configurable: true, get: () => 300 });
    const view2 = new MoxuView({ getRoot: () => ({}) } as never, h.plugin);
    Object.assign(view2, {
      contentEl: content2, app: h.view.app, leaf: h.view.leaf,
      tab: "write", tabTouched: true, closed: false,
      companionTab: "write", confirmedChapterPath: snap.chapters[0].path,
      bibleSubview: "cards", bibleKind: "", threadSubview: "foreshadow", threadView: "board",
    });
    (view2 as unknown as { isSidebarView: () => boolean }).isSidebarView = () => true;
    (view2 as unknown as { contentWidth: () => number }).contentWidth = () => 300;
    await view2.onOpen();

    const next: VaultSnapshot = {
      ...snap,
      project: { ...snap.project, wordTarget: 600000, deadline: "2028-01-01" },
    };
    h.refreshSnapshotFromChanges.mockImplementation(async () => {
      h.plugin.snapshot = next;
      h.plugin.currentProject = next.project;
      h.plugin.projects = [next.project];
      return { snapshot: next, mode: "full" as const, unchanged: false, fallbackReason: "project-index-changed" };
    });
    (h.view as unknown as { collectFileChange(change: SnapshotFileChange): void })
      .collectFileChange({ path: snap.project.path, kind: "modify" });
    await vi.advanceTimersByTimeAsync(340);
    (view2 as unknown as { collectFileChange(change: SnapshotFileChange): void })
      .collectFileChange({ path: snap.project.path, kind: "modify" });
    await vi.advanceTimersByTimeAsync(10);
    await Promise.resolve();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(340);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(h.refreshSnapshotFromChanges).toHaveBeenCalledTimes(2);
    expect(vi.mocked(Notice)).toHaveBeenCalledTimes(1);
    const message = String(vi.mocked(Notice).mock.calls[0][0]);
    expect(message).toContain("project-index-changed");
    expect(message).toContain("作品索引发生变化");
    expect(h.content.querySelector(".moxu-header")?.textContent).toContain("600,000");
    expect(content2.querySelector(".moxu-header")?.textContent).toContain("600,000");
    await vi.advanceTimersByTimeAsync(2000);
    expect(vi.mocked(Notice)).toHaveBeenCalledTimes(1);
    expect(h.refreshSnapshotFromChanges).toHaveBeenCalledTimes(2);
  });

  it("主区与伴随侧栏同时存在时，两侧各自按自己的渲染基线补齐更新", async () => {
    vi.useFakeTimers();
    const snap = makeSnapshot(3);
    const h = viewHarness({ snapshot: snap, tab: "plan" });
    await openReady(h);
    const content2 = document.createElement("main");
    content2.className = "moxu-view";
    document.body.append(content2);
    Object.defineProperty(content2, "clientWidth", { configurable: true, get: () => 300 });
    const view2 = new MoxuView({ getRoot: () => ({}) } as never, h.plugin);
    Object.assign(view2, {
      contentEl: content2, app: h.view.app, leaf: h.view.leaf,
      tab: "write", tabTouched: true, closed: false,
      companionTab: "write", confirmedChapterPath: snap.chapters[0].path,
      bibleSubview: "cards", bibleKind: "", threadSubview: "foreshadow", threadView: "board",
    });
    (view2 as unknown as { isSidebarView: () => boolean }).isSidebarView = () => true;
    (view2 as unknown as { contentWidth: () => number }).contentWidth = () => 300;
    await view2.onOpen();
    const shell1 = h.content.querySelector(".moxu-shell");
    const shell2 = content2.querySelector(".moxu-shell");
    const renderSpy1 = vi.spyOn(h.view, "render");
    const renderSpy2 = vi.spyOn(view2, "render");
    const nextChapter = { ...snap.chapters[0], title: "双视图共享更新", wordCount: 1700, contentSha256: "content-001-v11" };
    const next: VaultSnapshot = {
      ...snap,
      chapters: snap.chapters.map((item, index) => index === 0 ? nextChapter : item),
    };
    h.respondIncremental(next);
    (h.view as unknown as { collectFileChange(change: SnapshotFileChange): void }).collectFileChange({ path: nextChapter.path, kind: "modify" });
    await vi.advanceTimersByTimeAsync(340);
    (view2 as unknown as { collectFileChange(change: SnapshotFileChange): void }).collectFileChange({ path: nextChapter.path, kind: "modify" });
    await vi.advanceTimersByTimeAsync(10);
    await Promise.resolve();
    await Promise.resolve();
    expect(h.content.querySelector(".moxu-header")?.textContent).toContain("3,700");
    expect(content2.querySelector(".moxu-header")?.textContent).not.toContain("3,700");
    await vi.advanceTimersByTimeAsync(340);
    await Promise.resolve();
    await Promise.resolve();
    expect(content2.querySelector(".moxu-header")?.textContent).toContain("3,700");
    expect(h.refreshSnapshotFromChanges).toHaveBeenCalledTimes(2);
    expect(renderSpy1).not.toHaveBeenCalled();
    expect(renderSpy2).not.toHaveBeenCalled();
    expect(h.content.querySelector(".moxu-shell")).toBe(shell1);
    expect(content2.querySelector(".moxu-shell")).toBe(shell2);
    expect(h.content.querySelector(`.moxu-plan-item[data-path="${nextChapter.path}"]`)?.textContent).toContain("双视图共享更新");
  });
});
