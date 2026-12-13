export type ToolTab = "write" | "chapters" | "outline" | "changes" | "bible" | "threads" | "knowledge" | "checks";

export type CompanionTab = "write" | "lookup" | "more";

export const TOOL_TABS: readonly ToolTab[] = [
  "chapters",
  "write",
  "outline",
  "changes",
  "bible",
  "threads",
  "knowledge",
  "checks",
];

const TOOL_TAB_SET = new Set<string>(TOOL_TABS);
const COMPANION_TAB_SET = new Set<string>(["write", "lookup", "more"]);

const OUTLINE_SEARCH_FIELDS = [
  "title",
  "outline",
  "summary",
  "goal",
  "conflict",
  "outcome",
  "hook",
] as const;

export interface OutlineSearchable {
  path: string;
  title: string;
  outline?: string;
  summary?: string;
  goal?: string;
  conflict?: string;
  outcome?: string;
  hook?: string;
  arc?: string;
}

export function isToolTab(value: string | null | undefined): value is ToolTab {
  return value != null && TOOL_TAB_SET.has(value);
}

export function isCompanionTab(value: string | null | undefined): value is CompanionTab {
  return value != null && COMPANION_TAB_SET.has(value);
}

export type CompanionPage = "write" | "lookup" | "more" | ToolTab;

export function companionPage(tab: CompanionTab, tool?: ToolTab): CompanionPage {
  if (tab === "lookup") return "lookup";
  // A selected tool is a drill-down from "more"; it must take precedence over
  // the parent tab, otherwise every tool click renders the tool grid again.
  if (tab === "more" && tool) return tool;
  return tab;
}

export function companionTabSelection(tab: CompanionTab): {
  tab: CompanionTab;
  tool?: ToolTab;
} {
  // Every primary tab, including "more", exits a tool drill-down. This makes
  // the visible "更多" tab a reliable return path as well as the back link.
  return { tab, tool: undefined };
}

export function companionBack(currentTab: CompanionTab, currentTool?: ToolTab): {
  tab: CompanionTab;
  tool?: ToolTab;
} {
  return currentTool ? { tab: "more", tool: undefined } : { tab: currentTab, tool: currentTool };
}

export function primaryNavigation(mode: "main" | "sidebar"): Array<ToolTab | "lookup" | "more"> {
  if (mode === "main") {
    return [...TOOL_TABS];
  }
  return ["write", "lookup", "more"];
}

export function resolveToolTab(value: string | null | undefined, fallback: ToolTab = "chapters"): ToolTab {
  return isToolTab(value) ? value : fallback;
}

export function resolveCompanionTab(
  value: string | null | undefined,
  fallback: CompanionTab = "write",
): CompanionTab {
  return isCompanionTab(value) ? value : fallback;
}

function hasChapterPath(
  chapters: readonly { path: string }[],
  path: string | undefined,
): path is string {
  return path !== undefined && chapters.some((chapter) => chapter.path === path);
}

export interface ChapterNavigationChapter {
  path: string;
  title: string;
}

export type ChapterBoundary = "first" | "last" | "missing" | "target-missing" | "empty" | null;

export function resolveDisplayChapter<T extends ChapterNavigationChapter>(
  chapters: readonly T[],
  activePath: string | undefined,
  focusPath: string | undefined,
): T | undefined {
  return chapters.find((chapter) => chapter.path === focusPath)
    ?? chapters.find((chapter) => chapter.path === activePath)
    ?? chapters[0];
}

export function resolveChapterIndex(
  chapters: readonly ChapterNavigationChapter[],
  path: string | undefined,
): number {
  return path ? chapters.findIndex((chapter) => chapter.path === path) : -1;
}

/** Resolve neighbours by stable path at click time, never by object identity. */
export function chapterNavigationTarget(
  chapters: readonly ChapterNavigationChapter[],
  currentPath: string | undefined,
  direction: "previous" | "next",
  renderedTargetPath?: string,
): { index: number; target?: ChapterNavigationChapter; boundary: ChapterBoundary } {
  if (chapters.length === 0) return { index: -1, boundary: "empty" };
  const index = resolveChapterIndex(chapters, currentPath);
  if (index < 0) return { index: -1, boundary: "missing" };
  if (renderedTargetPath && !chapters.some((chapter) => chapter.path === renderedTargetPath)) {
    return { index, boundary: "target-missing" };
  }
  const targetIndex = direction === "previous" ? index - 1 : index + 1;
  if (targetIndex < 0) return { index, boundary: "first" };
  if (targetIndex >= chapters.length) return { index, boundary: "last" };
  return { index, target: chapters[targetIndex], boundary: null };
}

export type RevealableLeaf = object;

export interface ChapterWorkspace {
  revealLeaf(leaf: RevealableLeaf): Promise<void>;
  setActiveLeaf(leaf: RevealableLeaf, params: { focus: boolean }): void;
}

/** revealLeaf only changes the visible tab in stacked tab groups. */
export async function revealAndActivateLeaf(
  workspace: ChapterWorkspace,
  leaf: RevealableLeaf,
): Promise<void> {
  await workspace.revealLeaf(leaf);
  workspace.setActiveLeaf(leaf, { focus: true });
}

export function chapterBoundaryMessage(boundary: ChapterBoundary): string | undefined {
  if (boundary === "first") return "已经是第一章。";
  if (boundary === "last") return "已经是最后一章。";
  if (boundary === "empty") return "当前作品还没有可切换的章节。";
  if (boundary === "missing") return "当前章节已不在最新章节列表中，请从章节下拉重新选择。";
  if (boundary === "target-missing") return "目标章节已改名、删除或不在当前作品中；请刷新章节列表后重试。";
  return undefined;
}

export function resolveOutlineChapterPath(
  requested: string | undefined,
  activePath: string | undefined,
  chapters: readonly { path: string }[],
): string | undefined {
  if (hasChapterPath(chapters, requested)) {
    return requested;
  }
  if (hasChapterPath(chapters, activePath)) {
    return activePath;
  }
  return chapters[0]?.path;
}

function matchesArc(chapter: OutlineSearchable, arcPath: string | undefined): boolean {
  if (arcPath === undefined || arcPath === "") {
    return true;
  }
  if (arcPath === "__none__") {
    return !chapter.arc;
  }
  if (arcPath === "__missing__") {
    return chapter.arc?.startsWith("missing:") === true || chapter.arc?.startsWith("ambiguous:") === true;
  }
  return chapter.arc === arcPath;
}

export function filterOutlineChapters<T extends OutlineSearchable>(
  chapters: readonly T[],
  query: string,
  arcPath?: string,
): T[] {
  const needle = query.trim().toLowerCase();

  return chapters.filter((chapter) => {
    if (!matchesArc(chapter, arcPath)) {
      return false;
    }
    if (needle === "") {
      return true;
    }
    return OUTLINE_SEARCH_FIELDS.some((field) => {
      const value = chapter[field];
      return typeof value === "string" && value.toLowerCase().includes(needle);
    });
  });
}

export function closeDecision(dirty: boolean, saving: boolean): "allow" | "confirm" | "block" {
  if (saving) {
    return "block";
  }
  return dirty ? "confirm" : "allow";
}

export function isImeComposing(event: { isComposing?: boolean } | KeyboardEvent): boolean {
  return event.isComposing === true;
}

export function selectionDraft(
  selection: string | null | undefined,
): { evidence: string; suggestedName: string } | null {
  if (selection == null || selection.trim() === "") {
    return null;
  }

  const firstLine = selection
    .split(/\r\n|[\n\r\u2028\u2029]/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);

  if (firstLine === undefined) {
    return null;
  }

  return {
    evidence: selection,
    suggestedName: firstLine.replace(/\s+/g, " ").slice(0, 80),
  };
}

export function isConcurrentModificationMessage(message: string): boolean {
  return /在读取后被修改|已在外部修改|读取期间文件发生变化|SHA-256 不一致/.test(message);
}
