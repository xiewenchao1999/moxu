import { afterEach, describe, expect, it, vi } from "vitest";
import { Notice } from "obsidian";
import { MoxuView } from "../src/ui/view";
import { planReorder } from "../src/domain/continuity";
import type { ChapterRecord } from "../src/domain/types";

vi.mock("obsidian", async (importOriginal) => {
  const actual = await importOriginal<typeof import("obsidian")>();
  return { ...actual, Notice: vi.fn() };
});
import {
  TOOL_TABS,
  closeDecision,
  companionBack,
  companionPage,
  chapterBoundaryMessage,
  chapterNavigationTarget,
  revealAndActivateLeaf,
  resolveDisplayChapter,
  resolveReorderDropFromChapters,
  companionTabSelection,
  filterOutlineChapters,
  findChangedChapters,
  heatmapKeyboardTarget,
  isCompanionTab,
  isConcurrentModificationMessage,
  isImeComposing,
  isToolTab,
  planChapterDrop,
  primaryNavigation,
  resolveCompanionTab,
  resolveOutlineChapterPath,
  resolveReorderDrop,
  resolveToolTab,
  selectionDraft,
  legacyRoute,
  densityRowHeight,
  effectiveDensity,
  resolveDensity,
  toggleSelection,
  selectRange,
  selectAllVisible,
  batchSelectionSummary,
  type OutlineSearchable,
} from "../src/ui/interaction-model";

interface TestChapter extends OutlineSearchable {
  id: string;
}

function chapter(overrides: Partial<TestChapter> = {}): TestChapter {
  return {
    id: "chapter-1",
    path: "chapters/001.md",
    title: "第一章",
    ...overrides,
  };
}

describe("chapter navigation", () => {
  const chapters = [
    { path: "书/正文/第1章.md", title: "第1章" },
    { path: "书/正文/第2章.md", title: "第2章" },
    { path: "书/正文/第10章.md", title: "第10章" },
  ];

  it("uses path identity rather than object identity or array position", () => {
    const clone = { ...chapters[1] };
    expect(chapters.indexOf(clone)).toBe(-1);
    expect(chapterNavigationTarget(chapters, clone.path, "previous").target?.path).toBe(chapters[0].path);
    expect(chapterNavigationTarget(chapters, clone.path, "next").target?.path).toBe(chapters[2].path);
  });

  it("reports first, last, single-chapter, empty and stale-path boundaries", () => {
    expect(chapterNavigationTarget(chapters, chapters[0].path, "previous").boundary).toBe("first");
    expect(chapterBoundaryMessage("first")).toBe("已经是第一章。");
    expect(chapterNavigationTarget(chapters, chapters[2].path, "next").boundary).toBe("last");
    expect(chapterBoundaryMessage("last")).toBe("已经是最后一章。");
    expect(chapterNavigationTarget([chapters[0]], chapters[0].path, "previous").boundary).toBe("first");
    expect(chapterNavigationTarget([chapters[0]], chapters[0].path, "next").boundary).toBe("last");
    expect(chapterNavigationTarget([], undefined, "next").boundary).toBe("empty");
    expect(chapterNavigationTarget(chapters, "deleted.md", "next").boundary).toBe("missing");
    expect(chapterNavigationTarget(chapters, undefined, "next").boundary).toBe("missing");
    const afterDelete = chapters.filter((chapter) => chapter.path !== chapters[1].path);
    expect(chapterNavigationTarget(afterDelete, chapters[1].path, "next")).toMatchObject({ index: -1, boundary: "missing" });
    const deletedNeighbour = chapters.filter((chapter) => chapter.path !== chapters[1].path);
    expect(chapterNavigationTarget(deletedNeighbour, chapters[0].path, "next", chapters[1].path).boundary).toBe("target-missing");
    expect(chapterNavigationTarget(deletedNeighbour, chapters[0].path, "next").target?.path).toBe(chapters[2].path);
    expect(chapterNavigationTarget([chapters[0]], chapters[0].path, "next").boundary).toBe("last");
    expect(chapterBoundaryMessage("missing")).toContain("重新选择");
  });

  it("keeps an explicit selection when activeFile belongs to a hidden old leaf", () => {
    expect(resolveDisplayChapter(chapters, chapters[1].path, chapters[2].path)?.path).toBe(chapters[2].path);
    expect(resolveDisplayChapter(chapters, chapters[1].path, undefined)?.path).toBe(chapters[1].path);
    expect(resolveDisplayChapter(chapters, "书/设定/人物.md", undefined)?.path).toBe(chapters[0].path);
    expect(resolveDisplayChapter([], undefined, undefined)).toBeUndefined();
  });

  it("activates the revealed leaf so stacked tabs cannot leave activeFile stale", async () => {
    const target = { path: "第1章" };
    const events: string[] = [];
    const workspace = {
      revealLeaf: async (leaf: unknown) => {
        expect(leaf).toBe(target);
        events.push("reveal");
      },
      setActiveLeaf: (leaf: unknown, params: { focus: boolean }) => {
        expect(leaf).toBe(target);
        expect(params).toEqual({ focus: true });
        events.push("activate");
      },
    };
    await revealAndActivateLeaf(workspace, target);
    expect(events).toEqual(["reveal", "activate"]);
  });
});

describe("chapter navigation controller", () => {
  const paths = ["书/正文/a.md", "书/正文/b.md", "书/正文/c.md"];

  function harness(openChapter: (path: string) => Promise<boolean> = async () => true) {
    const notices: string[] = [];
    vi.mocked(Notice).mockImplementation((message) => {
      notices.push(String(message));
      return {} as Notice;
    });
    const render = vi.fn();
    const reportError = vi.fn();
    const listeners = new Set<(reason?: "project-switch") => void>();
    const plugin = {
      currentProject: { path: "书/书.md" },
      snapshot: { chapters: paths.map((path) => ({ path })) },
      openChapter,
      reportError,
      onProjectChanged: (listener: (reason?: "project-switch") => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      onWordsChanged: () => () => undefined,
      emitProjectSwitch: () => listeners.forEach((listener) => listener("project-switch")),
    };
    const view = Object.create(MoxuView.prototype) as MoxuView;
    Object.assign(view, {
      plugin,
      app: {
        workspace: { getActiveFile: () => null, rootSplit: {}, on: () => ({}) },
        vault: { on: () => ({}) },
      },
      leaf: { getRoot: () => ({}) },
      contentEl: { addClass() {}, toggleClass() {}, clientWidth: 0 },
      focusChapterPath: paths[0],
      confirmedChapterPath: paths[0],
      pendingNavigations: 0,
      navigationQueue: Promise.resolve(),
      navigationGeneration: 0,
      projectGeneration: 0,
      closed: false,
      render,
    });
    const state = view as unknown as { focusChapterPath?: string; navigationQueue: Promise<void> };
    const navigate = (path: string) => (view as unknown as { navigateToChapter(path: string): void }).navigateToChapter(path);
    const flush = async () => {
      await state.navigationQueue;
      await Promise.resolve();
    };
    return { view, state, plugin, notices, render, reportError, navigate, flush };
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function direction(h: ReturnType<typeof harness>, direction: "previous" | "next", current: string, target?: string) {
    (h.view as unknown as {
      navigateChapterDirection(direction: "previous" | "next", current: string, target?: string): void;
    }).navigateChapterDirection(direction, current, target);
  }

  it("reports first/last boundaries and advances from the latest queued focus", async () => {
    const openChapter = vi.fn(async () => true);
    const h = harness(openChapter);
    h.state.focusChapterPath = undefined;
    direction(h, "previous", paths[0]);
    direction(h, "next", paths[2]);
    expect(h.notices).toEqual(["已经是第一章。", "已经是最后一章。"]);
    h.state.focusChapterPath = paths[1];
    direction(h, "next", paths[0], paths[1]);
    await h.flush();
    await h.flush();
    expect(h.plugin.openChapter).toHaveBeenCalledWith(paths[2]);
  });

  it("reports a deleted rendered neighbour instead of silently retargeting", () => {
    const openChapter = vi.fn(async () => true);
    const h = harness(openChapter);
    h.plugin.snapshot.chapters = [{ path: paths[0] }, { path: paths[2] }];
    direction(h, "next", paths[0], paths[1]);
    expect(h.notices.join("\n")).toContain("目标章节已改名、删除");
    expect(h.plugin.openChapter).not.toHaveBeenCalled();
    expect(h.state.focusChapterPath).toBe(paths[0]);
  });

  it("rejects a direct stale destination before calling the opener", async () => {
    const openChapter = vi.fn(async () => true);
    const h = harness(openChapter);
    h.navigate("书/正文/已删除.md");
    await h.flush();
    expect(openChapter).not.toHaveBeenCalled();
    expect(h.notices.join("\n")).toContain("已不在最新章节列表");
    expect(h.state.focusChapterPath).toBe(paths[0]);
  });

  it("restores the current path when the opener cannot find the file", async () => {
    const h = harness(async () => false);
    h.navigate(paths[1]);
    await h.flush();
    await h.flush();
    expect(h.state.focusChapterPath).toBe(paths[0]);
    expect(h.render).toHaveBeenCalled();
  });

  it("keeps the actual activated chapter when reveal fails after opening", async () => {
    const h = harness(async () => { throw new Error("reveal failed"); });
    h.view.app.workspace.getActiveFile = () => ({ path: paths[1] }) as never;
    h.navigate(paths[1]);
    await h.flush();
    await h.flush();
    expect(h.state.focusChapterPath).toBe(paths[1]);
    expect(h.reportError).toHaveBeenCalledOnce();
  });

  it("rolls back a failed latest click to the last successfully opened chapter", async () => {
    let rejectSecond!: (error: Error) => void;
    let markSecondStarted!: () => void;
    const secondStarted = new Promise<void>((resolve) => { markSecondStarted = resolve; });
    const h = harness(async (path) => {
      if (path === paths[2]) {
        markSecondStarted();
        return new Promise<boolean>((_resolve, reject) => { rejectSecond = reject; });
      }
      return true;
    });
    h.navigate(paths[1]);
    await h.flush();
    h.navigate(paths[2]);
    await secondStarted;
    rejectSecond(new Error("third open failed"));
    await h.flush();
    await h.flush();
    expect(h.state.focusChapterPath).toBe(paths[1]);
    expect((h.view as unknown as { confirmedChapterPath?: string }).confirmedChapterPath).toBe(paths[1]);
  });

  it("releases every completed navigation even when a newer click superseded it", async () => {
    let resolveFirst!: (opened: boolean) => void;
    let markFirstStarted!: () => void;
    const firstStarted = new Promise<void>((resolve) => { markFirstStarted = resolve; });
    const first = new Promise<boolean>((resolve) => { resolveFirst = resolve; });
    let calls = 0;
    const h = harness(async () => {
      calls++;
      if (calls === 1) {
        markFirstStarted();
        return first;
      }
      return true;
    });
    h.navigate(paths[1]);
    await firstStarted;
    h.navigate(paths[2]);
    resolveFirst(true);
    await h.flush();
    await h.flush();
    expect((h.view as unknown as { pendingNavigations: number }).pendingNavigations).toBe(0);
    const openEvent = (path: string) => (h.view as unknown as { onChapterFileOpen(file: { path: string }): void })
      .onChapterFileOpen({ path });
    Object.assign(h.view, { tab: "write", companionTab: "write", isSidebarView: () => true });
    openEvent(paths[1]);
    expect(h.state.focusChapterPath).toBe(paths[1]);
  });

  it("releases exactly one reservation when completion rendering throws", async () => {
    let resolveOpen!: (opened: boolean) => void;
    const opening = new Promise<boolean>((resolve) => { resolveOpen = resolve; });
    const h = harness(async () => opening);
    const render = h.render as ReturnType<typeof vi.fn>;
    let throwOnce = false;
    render.mockImplementation(() => {
      if (throwOnce) {
        throwOnce = false;
        throw new Error("render failed");
      }
    });
    h.navigate(paths[1]);
    throwOnce = true;
    resolveOpen(true);
    await h.flush();
    await h.flush();
    expect((h.view as unknown as { pendingNavigations: number }).pendingNavigations).toBe(0);
    expect(h.state.focusChapterPath).toBe(paths[1]);
  });

  it("ignores an intermediate file-open while a newer queued target exists", () => {
    const h = harness();
    const openEvent = (path: string) => (view as unknown as { onChapterFileOpen(file: { path: string }): void })
      .onChapterFileOpen({ path });
    const view = h.view;
    Object.assign(view, {
      tab: "write",
      companionTab: "write",
      isSidebarView: () => true,
      markActiveChapter: vi.fn(),
    });
    h.state.focusChapterPath = paths[2];
    (view as unknown as { pendingNavigations: number }).pendingNavigations = 2;
    openEvent(paths[1]);
    expect(h.state.focusChapterPath).toBe(paths[2]);
    (view as unknown as { pendingNavigations: number }).pendingNavigations = 0;
    openEvent(paths[1]);
    expect(h.state.focusChapterPath).toBe(paths[1]);
  });

  it("invalidates an in-flight result when the project switches", async () => {
    let resolveOpen!: (opened: boolean) => void;
    const opening = new Promise<boolean>((resolve) => { resolveOpen = resolve; });
    const h = harness(async () => opening);
    (h.view as unknown as { refresh: () => Promise<void> }).refresh = vi.fn(async () => undefined);
    const onOpen = (h.view as unknown as { onOpen(): Promise<void> }).onOpen;
    await onOpen.call(h.view);
    h.navigate(paths[1]);
    h.plugin.currentProject = { path: "另一作品/书.md" };
    h.plugin.emitProjectSwitch();
    resolveOpen(true);
    await h.flush();
    expect(h.state.focusChapterPath).toBeUndefined();
    expect((h.view as unknown as { confirmedChapterPath?: string }).confirmedChapterPath).toBeUndefined();
    expect((h.view as unknown as { pendingNavigations: number }).pendingNavigations).toBe(0);
  });

  it("ignores a late open failure after the view was closed", async () => {
    let rejectOpen!: (error: Error) => void;
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    const opening = new Promise<boolean>((_resolve, reject) => { rejectOpen = reject; });
    const h = harness(async () => { markStarted(); return opening; });
    Object.assign(h.view, {
      unregisterWords: vi.fn(),
      refreshTimer: undefined,
      resizeObserver: undefined,
    });
    h.navigate(paths[1]);
    await started;
    await (h.view as unknown as { onClose(): Promise<void> }).onClose();
    h.render.mockClear();
    rejectOpen(new Error("late open failure"));
    await h.flush();
    await h.flush();
    expect(h.reportError).not.toHaveBeenCalled();
    expect(h.render).not.toHaveBeenCalled();
  });

  it("does not let a stale failure restore focus after a newer click", async () => {
    let rejectFirst!: (error: Error) => void;
    let markFirstStarted!: () => void;
    const firstStarted = new Promise<void>((resolve) => { markFirstStarted = resolve; });
    const first = new Promise<boolean>((_resolve, reject) => { rejectFirst = reject; });
    const opened: string[] = [];
    const h = harness(async (path) => {
      opened.push(path);
      if (path === paths[1]) {
        markFirstStarted();
        return first;
      }
      return true;
    });
    h.navigate(paths[1]);
    await firstStarted;
    h.navigate(paths[2]);
    rejectFirst(new Error("open failed"));
    await h.flush();
    await h.flush();
    expect(h.state.focusChapterPath).toBe(paths[2]);
    expect(opened).toEqual([paths[1], paths[2]]);
    expect(h.reportError).not.toHaveBeenCalled();
  });
});

describe("interaction navigation", () => {
  it("defines the five main pages in order", () => {
    expect(TOOL_TABS).toEqual(["write", "plan", "bible", "threads", "project"]);
  });

  it("recognizes only valid tool tabs", () => {
    for (const tab of TOOL_TABS) {
      expect(isToolTab(tab)).toBe(true);
    }

    for (const value of ["lookup", "more", "chapters", "outline", "knowledge", "unknown", "", " write ", null, undefined]) {
      expect(isToolTab(value)).toBe(false);
    }
  });

  it("recognizes only valid companion tabs", () => {
    for (const tab of ["write", "lookup", "more"] as const) {
      expect(isCompanionTab(tab)).toBe(true);
    }

    for (const value of ["chapters", "outline", "checks", "plan", "", null, undefined]) {
      expect(isCompanionTab(value)).toBe(false);
    }
  });

  it("keeps every main tool available when the sidebar only exposes more", () => {
    const main = primaryNavigation("main");
    expect(main).toEqual([...TOOL_TABS]);
    expect(main).not.toBe(TOOL_TABS);
    for (const tab of TOOL_TABS) {
      expect(main).toContain(tab);
    }

    expect(primaryNavigation("sidebar")).toEqual(["write", "lookup", "more"]);
  });

  it("renders a selected companion tool instead of its parent more grid", () => {
    expect(companionPage("more", "knowledge")).toBe("knowledge");
    expect(companionPage("more")).toBe("more");
    expect(companionPage("write", "knowledge")).toBe("write");
    expect(companionPage("lookup", "knowledge")).toBe("lookup");
    expect(companionPage("write")).toBe("write");
  });

  it("exits a drill-down through primary tabs or the explicit back action", () => {
    expect(companionTabSelection("more")).toEqual({ tab: "more", tool: undefined });
    expect(companionTabSelection("write")).toEqual({ tab: "write", tool: undefined });
    expect(companionTabSelection("lookup")).toEqual({ tab: "lookup", tool: undefined });
    expect(companionBack("more", "knowledge")).toEqual({ tab: "more", tool: undefined });
    expect(companionBack("more")).toEqual({ tab: "more", tool: undefined });
  });

  it("resolves tool tabs with defaults and explicit fallbacks", () => {
    expect(resolveToolTab("bible")).toBe("bible");
    expect(resolveToolTab(null)).toBe("plan");
    expect(resolveToolTab(undefined)).toBe("plan");
    expect(resolveToolTab("lookup")).toBe("plan");
    expect(resolveToolTab("invalid", "threads")).toBe("threads");
    expect(resolveToolTab("more", "bible")).toBe("bible");
  });

  it("resolves companion tabs with defaults and explicit fallbacks", () => {
    expect(resolveCompanionTab("lookup")).toBe("lookup");
    expect(resolveCompanionTab(null)).toBe("write");
    expect(resolveCompanionTab("chapters")).toBe("write");
    expect(resolveCompanionTab(undefined, "more")).toBe("more");
    expect(resolveCompanionTab("invalid", "lookup")).toBe("lookup");
  });
});

describe("resolveOutlineChapterPath", () => {
  const chapters = [
    { path: "chapters/001.md" },
    { path: "chapters/002.md" },
    { path: "chapters/003.md" },
  ];

  it("prefers a valid requested path over the active path", () => {
    expect(resolveOutlineChapterPath("chapters/003.md", "chapters/002.md", chapters)).toBe(
      "chapters/003.md",
    );
  });

  it("falls back to the active path when the requested path is stale or invalid", () => {
    expect(resolveOutlineChapterPath("chapters/deleted.md", "chapters/002.md", chapters)).toBe(
      "chapters/002.md",
    );
    expect(resolveOutlineChapterPath(undefined, "chapters/002.md", chapters)).toBe(
      "chapters/002.md",
    );
    expect(resolveOutlineChapterPath("chapters/002.md", "chapters/003.md", chapters)).toBe(
      "chapters/002.md",
    );
  });

  it("falls back to the first chapter when both requested and active paths are invalid", () => {
    expect(resolveOutlineChapterPath("missing.md", "also-missing.md", chapters)).toBe(
      "chapters/001.md",
    );
    expect(resolveOutlineChapterPath(undefined, undefined, chapters)).toBe("chapters/001.md");
  });

  it("returns undefined for an empty chapter list", () => {
    expect(resolveOutlineChapterPath("requested.md", "active.md", [])).toBeUndefined();
  });
});

describe("filterOutlineChapters", () => {
  const searchCases: Array<{ field: keyof OutlineSearchable; value: string; query: string }> = [
    { field: "title", value: "The Hidden Letter", query: "  LETTER  " },
    { field: "outline", value: "She follows the SIGNAL", query: " signal " },
    { field: "summary", value: "A quiet ARRIVAL changes everything", query: "ARRIVAL" },
    { field: "goal", value: "Find the lost KEY", query: " lost key " },
    { field: "conflict", value: "Trust becomes IMPOSSIBLE", query: "impossible" },
    { field: "outcome", value: "The bridge is BURNED", query: " burned " },
    { field: "hook", value: "A stranger knows her NAME", query: "NAME" },
  ];

  it.each(searchCases)("matches $field case-insensitively after trimming the query", ({
    field,
    value,
    query,
  }) => {
    const target = chapter({ id: "target", [field]: value });
    const other = chapter({ id: "other", title: " unrelated " });

    expect(filterOutlineChapters([other, target], query)).toEqual([target]);
  });

  it("does not search the arc or path as outline text", () => {
    const target = chapter({ arc: "arc-secret", path: "path-secret.md" });

    expect(filterOutlineChapters([target], "arc-secret")).toEqual([]);
    expect(filterOutlineChapters([target], "path-secret")).toEqual([]);
  });

  it("treats a blank query as no text filtering", () => {
    const chapters = [chapter({ id: "one" }), chapter({ id: "two", title: "另一章" })];

    expect(filterOutlineChapters(chapters, "   ")).toEqual(chapters);
  });

  it("includes every arc for undefined and empty arc filters", () => {
    const none = chapter({ id: "none", arc: undefined });
    const empty = chapter({ id: "empty", arc: "" });
    const normal = chapter({ id: "normal", arc: "arc/a" });
    const chapters = [none, empty, normal];

    expect(filterOutlineChapters(chapters, "")).toEqual(chapters);
    expect(filterOutlineChapters(chapters, "", undefined)).toEqual(chapters);
    expect(filterOutlineChapters(chapters, "", "")).toEqual(chapters);
  });

  it("filters chapters without an arc using __none__", () => {
    const none = chapter({ id: "none", arc: undefined });
    const empty = chapter({ id: "empty", arc: "" });
    const normal = chapter({ id: "normal", arc: "arc/a" });

    expect(filterOutlineChapters([none, empty, normal], "", "__none__")).toEqual([none, empty]);
  });

  it("filters missing and ambiguous arc references using __missing__", () => {
    const missing = chapter({ id: "missing", arc: "missing:deleted-arc" });
    const emptyReference = chapter({ id: "empty-reference", arc: "missing:" });
    const ambiguous = chapter({ id: "ambiguous", arc: "ambiguous:same-name" });
    const normal = chapter({ id: "normal", arc: "arc/a" });
    const malformed = chapter({ id: "malformed", arc: "missing-without-colon" });

    expect(
      filterOutlineChapters([missing, emptyReference, ambiguous, normal, malformed], "", "__missing__"),
    ).toEqual([missing, emptyReference, ambiguous]);
  });

  it("matches a normal arc path exactly rather than by prefix", () => {
    const exact = chapter({ id: "exact", arc: "arc/a" });
    const child = chapter({ id: "child", arc: "arc/a/sub" });
    const other = chapter({ id: "other", arc: "arc/b" });

    expect(filterOutlineChapters([exact, child, other], "", "arc/a")).toEqual([exact]);
  });

  it("combines query and arc filters without modifying the input", () => {
    const matching = chapter({
      id: "matching",
      title: "雾港来信",
      summary: "她在夜里读到 SIGNAL",
      arc: "arc/a",
    });
    const wrongArc = chapter({ id: "wrong-arc", title: "SIGNAL", arc: "arc/b" });
    const wrongText = chapter({ id: "wrong-text", title: "其他", arc: "arc/a" });
    const chapters = [matching, wrongArc, wrongText];
    const snapshot = chapters.map((item) => ({ ...item }));

    const result = filterOutlineChapters(chapters, " signal ", "arc/a");

    expect(result).toEqual([matching]);
    expect(result).not.toBe(chapters);
    expect(chapters).toEqual(snapshot);
  });
});

describe("closeDecision", () => {
  it.each([
    { dirty: false, saving: false, expected: "allow" },
    { dirty: true, saving: false, expected: "confirm" },
    { dirty: false, saving: true, expected: "block" },
    { dirty: true, saving: true, expected: "block" },
  ] as const)("returns $expected for dirty=$dirty and saving=$saving", ({
    dirty,
    saving,
    expected,
  }) => {
    expect(closeDecision(dirty, saving)).toBe(expected);
  });
});

describe("isImeComposing", () => {
  it("checks the exact isComposing flag", () => {
    expect(isImeComposing({ isComposing: true })).toBe(true);
    expect(isImeComposing({ isComposing: false })).toBe(false);
    expect(isImeComposing({})).toBe(false);
    expect(isImeComposing({ isComposing: true, key: "Enter" })).toBe(true);
  });
});

describe("selectionDraft", () => {
  it("returns null for null, undefined, and blank selections", () => {
    expect(selectionDraft(null)).toBeNull();
    expect(selectionDraft(undefined)).toBeNull();
    expect(selectionDraft("")).toBeNull();
    expect(selectionDraft(" \t\r\n  ")).toBeNull();
  });

  it("preserves multiline evidence exactly while deriving a clean first non-empty line", () => {
    const selection = "\r\n  第一章\t雾港   夜灯  \n第二段 原文\n  第三段\n";
    const draft = selectionDraft(selection);

    expect(draft).not.toBeNull();
    expect(draft?.evidence).toBe(selection);
    expect(draft?.suggestedName).toBe("第一章 雾港 夜灯");
  });

  it("trims the first line and limits the suggested name to 80 characters without an ellipsis", () => {
    const firstLine = "  " + "字".repeat(90) + "  ";
    const selection = `${firstLine}\n第二行不应出现`;
    const draft = selectionDraft(selection);

    expect(draft?.evidence).toBe(selection);
    expect(draft?.suggestedName).toBe("字".repeat(80));
    expect(draft?.suggestedName).toHaveLength(80);
    expect(draft?.suggestedName.endsWith("…")).toBe(false);
  });
});

describe("isConcurrentModificationMessage", () => {
  it.each([
    "《第一章》在读取后被修改。请刷新工作台，再执行操作。",
    "《第二章》已在外部修改；为避免覆盖，已取消编号写入。",
    "读取期间文件发生变化；为避免把旧内容用于写入保护，已要求重新刷新。",
  ])("recognizes %s", (message) => {
    expect(isConcurrentModificationMessage(message)).toBe(true);
  });

  it("does not classify unrelated errors as concurrent modifications", () => {
    expect(isConcurrentModificationMessage("文件不存在")).toBe(false);
    expect(isConcurrentModificationMessage("保存成功")).toBe(false);
    expect(isConcurrentModificationMessage("")).toBe(false);
  });
});

describe("planChapterDrop", () => {
  const chapters = [{ path: "a" }, { path: "b" }, { path: "c" }];

  it("moves the last chapter before the first", () => {
    expect(planChapterDrop(chapters, "c", "a", "before")).toEqual({
      orderedPaths: ["c", "a", "b"], fromIndex: 2, toIndex: 0,
    });
  });

  it("moves the first chapter after the last", () => {
    expect(planChapterDrop(chapters, "a", "c", "after")).toEqual({
      orderedPaths: ["b", "c", "a"], fromIndex: 0, toIndex: 2,
    });
  });

  it("inserts in the intended direction when dragging downwards", () => {
    expect(planChapterDrop(chapters, "a", "b", "after")?.orderedPaths).toEqual(["b", "a", "c"]);
  });

  it("returns undefined for a no-op or unknown target", () => {
    expect(planChapterDrop(chapters, "b", "b", "before")).toBeUndefined();
    expect(planChapterDrop(chapters, "b", "c", "before")).toBeUndefined();
    expect(planChapterDrop(chapters, "x", "a", "before")).toBeUndefined();
  });

  it("never mutates the input order", () => {
    const input = [...chapters];
    planChapterDrop(input, "c", "a", "before");
    expect(input.map((item) => item.path)).toEqual(["a", "b", "c"]);
  });
});

describe("findChangedChapters", () => {
  const expected = new Map([
    ["a", { mtime: 1, size: 10, contentSha256: "ha" }],
    ["b", { mtime: 2, size: 20, contentSha256: "hb" }],
  ]);

  it("returns an empty list when the preview versions still match", () => {
    expect(findChangedChapters(expected, [
      { path: "a", mtime: 1, size: 10, contentSha256: "ha" },
      { path: "b", mtime: 2, size: 20, contentSha256: "hb" },
    ])).toEqual([]);
  });

  it("detects content, mtime and deletion changes", () => {
    expect(findChangedChapters(expected, [
      { path: "a", mtime: 1, size: 10, contentSha256: "changed" },
      { path: "b", mtime: 3, size: 20, contentSha256: "hb" },
    ])).toEqual(["a", "b"]);
    expect(findChangedChapters(expected, [
      { path: "a", mtime: 1, size: 10, contentSha256: "ha" },
    ])).toEqual(["b"]);
  });
});

describe("resolveReorderDrop（D1 拖拽版本基线）", () => {
  const current = [
    { path: "a", mtime: 1_000, size: 10, contentSha256: "ha" },
    { path: "b", mtime: 1_000, size: 20, contentSha256: "hb" },
    { path: "c", mtime: 1_000, size: 30, contentSha256: "hc" },
  ];

  it("用落点时的磁盘快照建基线：外部改稿后的下一次拖拽不再误报", () => {
    // 拖拽开始于 2_000；磁盘上的 mtime 都早于拖拽开始，说明改稿发生在拖拽之前。
    const result = resolveReorderDrop({
      current, draggedPath: "c", targetPath: "a", edge: "before", modifiedSince: 2_000,
    });
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.plan.orderedPaths).toEqual(["c", "a", "b"]);
    expect(result.versions.get("a")).toEqual({ mtime: 1_000, size: 10, contentSha256: "ha" });
    expect(result.versions.size).toBe(3);
  });

  it("保留 FR-01 验收 4：拖拽期间被外部修改的章节仍中止", () => {
    const modified = current.map((item) => item.path === "b" ? { ...item, mtime: 2_500 } : item);
    const result = resolveReorderDrop({
      current: modified, draggedPath: "c", targetPath: "a", edge: "before", modifiedSince: 2_000,
    });
    expect(result).toEqual({ status: "changed", changed: ["b"] });
  });

  it("拖拽期间新增的章节同样按“文件已变化”处理", () => {
    const withNew = [...current, { path: "d", mtime: 2_600, size: 5, contentSha256: "hd" }];
    expect(resolveReorderDrop({
      current: withNew, draggedPath: "a", targetPath: "c", edge: "after", modifiedSince: 2_000,
    })).toEqual({ status: "changed", changed: ["d"] });
  });

  it("不传 modifiedSince 时只做落点计算（纯快照基线）", () => {
    const result = resolveReorderDrop({ current, draggedPath: "a", targetPath: "b", edge: "after" });
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.plan.orderedPaths).toEqual(["b", "a", "c"]);
  });

  it("落点已失效（顺序未变或目标不存在）时返回 unavailable", () => {
    expect(resolveReorderDrop({ current, draggedPath: "b", targetPath: "c", edge: "before" }))
      .toEqual({ status: "unavailable" });
    expect(resolveReorderDrop({ current, draggedPath: "x", targetPath: "a", edge: "before" }))
      .toEqual({ status: "unavailable" });
  });
});

describe("resolveReorderDropFromChapters（N1 扫描顺序≠显示顺序）", () => {
  /** 只构造排序与落点需要字段；mtime 走基线校验。 */
  function chapter(path: string, title: string, order: number): ChapterRecord {
    return {
      path,
      title,
      order,
      status: "draft",
      characters: [],
      links: [],
      wordCount: 0,
      body: "",
      mtime: 1_000,
      size: 10,
      contentSha256: `h-${path}`,
      frontmatter: {},
    } as unknown as ChapterRecord;
  }

  it("3 章：snapshot.chapters 是读取完成顺序时，落点按显示顺序计算", () => {
    // 磁盘 order：雨夜 10 / 空白 20 / 潮声 40；快照数组是 Promise.all 完成顺序（乱序）。
    const scanOrder = [
      chapter("空白的一页.md", "第2章 空白的一页", 20),
      chapter("潮声之外.md", "第3章 潮声之外", 40),
      chapter("雨夜归港.md", "第1章 雨夜归港", 10),
    ];
    const result = resolveReorderDropFromChapters({
      chapters: scanOrder,
      draggedPath: "潮声之外.md",
      targetPath: "雨夜归港.md",
      edge: "before",
      modifiedSince: 2_000,
    });
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    // 期望按显示顺序落点：潮声 → 雨夜 → 空白（不是扫描顺序 空白 → 潮声 → 雨夜）
    expect(result.plan.orderedPaths).toEqual(["潮声之外.md", "雨夜归港.md", "空白的一页.md"]);
    expect(result.plan.orderedPaths).not.toEqual(scanOrder.map((item) => item.path));

    const reorder = planReorder(scanOrder, result.plan.orderedPaths);
    expect(reorder.updates).toEqual([
      { path: "潮声之外.md", from: 40, to: 10 },
      { path: "雨夜归港.md", from: 10, to: 20 },
      { path: "空白的一页.md", from: 20, to: 30 },
    ]);
    expect(result.versions.size).toBe(3);
  });

  it("8 章：乱序快照只改必要的 3 条 order，不再影响整本", () => {
    const display = Array.from({ length: 8 }, (_, index) => chapter(
      `ch${index + 1}.md`,
      `第${index + 1}章`,
      (index + 1) * 10,
    ));
    // 快照数组逆序，模拟读取完成顺序
    const scanOrder = [...display].reverse();

    const result = resolveReorderDropFromChapters({
      chapters: scanOrder,
      draggedPath: "ch3.md",
      targetPath: "ch1.md",
      edge: "before",
      modifiedSince: 2_000,
    });
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.plan.orderedPaths).toEqual([
      "ch3.md", "ch1.md", "ch2.md", "ch4.md", "ch5.md", "ch6.md", "ch7.md", "ch8.md",
    ]);

    const reorder = planReorder(scanOrder, result.plan.orderedPaths);
    // 移动 1 章只动前 3 条；带 N1 缺陷时会变成 8 条
    expect(reorder.updates.length).toBe(3);
    expect(reorder.unchanged).toBe(5);
    expect(reorder.updates).toEqual([
      { path: "ch3.md", from: 30, to: 10 },
      { path: "ch1.md", from: 10, to: 20 },
      { path: "ch2.md", from: 20, to: 30 },
    ]);
  });

  it("保持 D1 行为：数组乱序时，拖拽期间改稿仍中止", () => {
    const scanOrder = [
      chapter("b.md", "第2章", 20),
      chapter("a.md", "第1章", 10),
    ];
    scanOrder[0].mtime = 2_500;
    expect(resolveReorderDropFromChapters({
      chapters: scanOrder,
      draggedPath: "a.md",
      targetPath: "b.md",
      edge: "after",
      modifiedSince: 2_000,
    })).toEqual({ status: "changed", changed: ["b.md"] });
  });

  it("保持 D1 行为：拖拽前就发生的改稿不误报", () => {
    const scanOrder = [
      chapter("b.md", "第2章", 20),
      chapter("a.md", "第1章", 10),
    ];
    scanOrder[0].mtime = 1_500;
    expect(resolveReorderDropFromChapters({
      chapters: scanOrder,
      draggedPath: "a.md",
      targetPath: "b.md",
      edge: "before",
      modifiedSince: 2_000,
    }).status).toBe("unavailable"); // a 已在 b 之前，落点无变化
    expect(resolveReorderDropFromChapters({
      chapters: scanOrder,
      draggedPath: "b.md",
      targetPath: "a.md",
      edge: "before",
      modifiedSince: 2_000,
    }).status).toBe("ok");
  });
});

describe("v0.3 五页 IA 与视图状态", () => {
  it("旧 8 页签逐条映射到新 IA，且不产生第二个一级页", () => {
    expect(legacyRoute("write")).toEqual({ tab: "write" });
    expect(legacyRoute("chapters")).toEqual({ tab: "plan" });
    expect(legacyRoute("outline")).toEqual({ tab: "plan", openDetail: true });
    expect(legacyRoute("changes")).toEqual({ tab: "threads", threadSubview: "changes" });
    expect(legacyRoute("threads")).toEqual({ tab: "threads", threadSubview: "foreshadow" });
    expect(legacyRoute("checks")).toEqual({ tab: "threads", threadSubview: "checks" });
    expect(legacyRoute("bible")).toEqual({ tab: "bible", bibleSubview: "cards" });
    expect(legacyRoute("knowledge")).toEqual({ tab: "project", projectAdvanced: true });
    expect(legacyRoute("unknown")).toBeUndefined();
    expect(legacyRoute(null)).toBeUndefined();
  });

  it("密度三档对应 32/44/56，≤430 强制标准档", () => {
    expect(densityRowHeight("dense")).toBe(32);
    expect(densityRowHeight("standard")).toBe(44);
    expect(densityRowHeight("comfy")).toBe(56);
    expect(effectiveDensity("dense", 380)).toBe("standard");
    expect(effectiveDensity("dense", 900)).toBe("dense");
    expect(resolveDensity("comfy")).toBe("comfy");
    expect(resolveDensity("invalid")).toBe("standard");
  });

  it("多选支持 Ctrl 切换、Shift 连选与全选筛选结果", () => {
    expect(toggleSelection(["a"], "b")).toEqual(["a", "b"]);
    expect(toggleSelection(["a", "b"], "a")).toEqual(["b"]);
    expect(selectRange(["a", "b", "c", "d"], ["a"], "b", "d")).toEqual(["a", "b", "c", "d"]);
    expect(selectRange(["a", "b", "c"], [], "c", "a")).toEqual(["a", "b", "c"]);
    expect(selectRange(["a", "b"], [], "x", "b")).toEqual(["b"]);
    expect(selectAllVisible(["a"], ["a", "b", "c"])).toEqual(["a", "b", "c"]);
    expect(batchSelectionSummary(5, true)).toBe("已选 5 章（已筛选，仅影响已选 5 章）");
    expect(batchSelectionSummary(5, false)).toBe("已选 5 章");
  });

  it("热力图方向键：←→ 逐天、↑↓ 按当前列数、Home/End 行首尾", () => {
    // 7 天档：单行，↑↓ 无动作（钳在 0 与末尾）。
    expect(heatmapKeyboardTarget("ArrowLeft", 0, 7, 7)).toBe(0);
    expect(heatmapKeyboardTarget("ArrowRight", 6, 7, 7)).toBe(6);
    expect(heatmapKeyboardTarget("ArrowUp", 3, 7, 7)).toBe(3);
    expect(heatmapKeyboardTarget("ArrowDown", 3, 7, 7)).toBe(3);
    // 30 天宽版 6 列：↓ 跨 6 天，↑ 回上一行。
    expect(heatmapKeyboardTarget("ArrowDown", 1, 6, 30)).toBe(7);
    expect(heatmapKeyboardTarget("ArrowUp", 7, 6, 30)).toBe(1);
    // ≤700 为 10 列：↓ 步长 10，末行再 ↓ 不动。
    expect(heatmapKeyboardTarget("ArrowDown", 4, 10, 30)).toBe(14);
    expect(heatmapKeyboardTarget("ArrowDown", 24, 10, 30)).toBe(24);
    // Home/End 落在当前行首尾。
    expect(heatmapKeyboardTarget("Home", 13, 6, 30)).toBe(12);
    expect(heatmapKeyboardTarget("End", 13, 6, 30)).toBe(17);
    expect(heatmapKeyboardTarget("End", 26, 6, 30)).toBe(29);
    // Enter/Space 无动作，由调用方保留默认行为。
    expect(heatmapKeyboardTarget("Enter", 3, 6, 30)).toBeUndefined();
    expect(heatmapKeyboardTarget(" ", 3, 6, 30)).toBeUndefined();
    expect(heatmapKeyboardTarget("ArrowRight", 0, 6, 0)).toBeUndefined();
  });
});
