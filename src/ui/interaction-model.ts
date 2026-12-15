import { sortChapters } from "../domain/manuscript";
import type { ChapterRecord } from "../domain/types";

/**
 * v0.3 五页 IA：写作 / 规划 / 设定 / 线索 / 作品。
 *
 * 旧的 8 个页签不再作为一级导航出现，但能力全部保留在页内子视图与卡片里；
 * 旧路由只做一次跳转（见 legacyRoute），不保留第二套导航。
 */
export type ToolTab = "write" | "plan" | "bible" | "threads" | "project";
export type CompanionTab = "write" | "lookup" | "more";
/** 侧栏“更多”里可以就地打开的低频工具页。 */
export type CompanionTool = "knowledge";

export const TOOL_TABS: readonly ToolTab[] = ["write", "plan", "bible", "threads", "project"];

const TOOL_TAB_SET = new Set<string>(TOOL_TABS);
const COMPANION_TAB_SET = new Set<string>(["write", "lookup", "more"]);

/** 页内子视图：线索三视图、设定卡片/出场表、规划详情形态。 */
export type ThreadSubview = "foreshadow" | "changes" | "checks";
export type BibleSubview = "cards" | "cast";
export type Density = "dense" | "standard" | "comfy";

export const THREAD_SUBVIEWS: readonly ThreadSubview[] = ["foreshadow", "changes", "checks"];
export const BIBLE_SUBVIEWS: readonly BibleSubview[] = ["cards", "cast"];
export const DENSITIES: readonly Density[] = ["dense", "standard", "comfy"];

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

export type CompanionPage = "write" | "lookup" | "more" | CompanionTool;

export function companionPage(tab: CompanionTab, tool?: CompanionTool): CompanionPage {
  if (tab === "lookup") return "lookup";
  // A selected tool is a drill-down from "more"; it must take precedence over
  // the parent tab, otherwise every tool click renders the tool grid again.
  if (tab === "more" && tool) return tool;
  return tab;
}

export function companionTabSelection(tab: CompanionTab): {
  tab: CompanionTab;
  tool?: CompanionTool;
} {
  // Every primary tab, including "more", exits a tool drill-down. This makes
  // the visible "更多" tab a reliable return path as well as the back link.
  return { tab, tool: undefined };
}

export function companionBack(currentTab: CompanionTab, currentTool?: CompanionTool): {
  tab: CompanionTab;
  tool?: CompanionTool;
} {
  return currentTool ? { tab: "more", tool: undefined } : { tab: currentTab, tool: currentTool };
}

export function primaryNavigation(mode: "main" | "sidebar"): Array<ToolTab | "lookup" | "more"> {
  if (mode === "main") {
    return [...TOOL_TABS];
  }
  return ["write", "lookup", "more"];
}

export function resolveToolTab(value: string | null | undefined, fallback: ToolTab = "plan"): ToolTab {
  return isToolTab(value) ? value : fallback;
}

export type LegacyTab =
  | "write" | "chapters" | "outline" | "changes"
  | "threads" | "checks" | "bible" | "knowledge";

export interface LegacyRoute {
  tab: ToolTab;
  threadSubview?: ThreadSubview;
  bibleSubview?: BibleSubview;
  /** 作品页展开“高级”，滚动到知识库入口。 */
  projectAdvanced?: boolean;
  /** 规划页打开右详情并选中指定章。 */
  openDetail?: boolean;
}

/**
 * 旧 8 页签 → 新 5 页的一次性路由映射（UI设计-v3 §2.2.1）。
 * 只做跳转，不保留旧页签 UI，也不产生第二份可编辑列表。
 */
export function legacyRoute(legacy: string | null | undefined): LegacyRoute | undefined {
  switch (legacy) {
    case "write": return { tab: "write" };
    case "chapters": return { tab: "plan" };
    case "outline": return { tab: "plan", openDetail: true };
    case "changes": return { tab: "threads", threadSubview: "changes" };
    case "threads": return { tab: "threads", threadSubview: "foreshadow" };
    case "checks": return { tab: "threads", threadSubview: "checks" };
    case "bible": return { tab: "bible", bibleSubview: "cards" };
    case "knowledge": return { tab: "project", projectAdvanced: true };
    default: return undefined;
  }
}

/** 密度三档的行高（px），用于列表页与键盘/样式断言。 */
export function densityRowHeight(density: Density): number {
  if (density === "dense") return 32;
  if (density === "comfy") return 56;
  return 44;
}

/** ≤430 时紧凑档会丢失两行信息，按设计强制标准档。 */
export function effectiveDensity(density: Density, width: number): Density {
  return width > 0 && width <= 430 && density === "dense" ? "standard" : density;
}

export function isDensity(value: string | null | undefined): value is Density {
  return value != null && (DENSITIES as readonly string[]).includes(value);
}

export function resolveDensity(value: string | null | undefined, fallback: Density = "standard"): Density {
  return isDensity(value) ? value : fallback;
}

/** Ctrl/⌘ 点选：已选则移除，未选则加入。 */
export function toggleSelection(selected: readonly string[], path: string): string[] {
  return selected.includes(path)
    ? selected.filter((item) => item !== path)
    : [...selected, path];
}

/**
 * Shift 连选：在“当前筛选后的可见顺序”上取 from→to 的闭区间并合并。
 * 找不到任一端时退化为单选（不猜测范围）。
 */
export function selectRange(
  orderedPaths: readonly string[],
  selected: readonly string[],
  from: string,
  to: string,
): string[] {
  const start = orderedPaths.indexOf(from);
  const end = orderedPaths.indexOf(to);
  if (start < 0 || end < 0) return selected.includes(to) ? [...selected] : [...selected, to];
  const [lo, hi] = start <= end ? [start, end] : [end, start];
  const range = orderedPaths.slice(lo, hi + 1);
  return [...new Set([...selected, ...range])];
}

/** 全选当前筛选结果；已在集合中的项不重复。 */
export function selectAllVisible(selected: readonly string[], visiblePaths: readonly string[]): string[] {
  return [...new Set([...selected, ...visiblePaths])];
}

/** 批量确认条的范围文案（筛选时写明仅影响已选）。 */
export function batchSelectionSummary(count: number, filtered: boolean): string {
  return filtered
    ? `已选 ${count} 章（已筛选，仅影响已选 ${count} 章）`
    : `已选 ${count} 章`;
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

/**
 * F.2：热力图网格的方向键移动。
 *
 * 整张网格只有一个 Tab 停靠点，活动格用方向键走：←/→ 前后一天（跨行连续），
 * ↑/↓ 上/下一行且步长等于当前列数（7 天档 7；30 天宽版 6、≤700 为 10），
 * Home/End 到行首/行尾；返回 undefined 表示该键不处理（Enter/Space 无动作）。
 */
export function heatmapKeyboardTarget(
  key: string,
  current: number,
  columns: number,
  total: number,
): number | undefined {
  if (total <= 0) return undefined;
  const span = Math.max(1, columns);
  const from = Math.max(0, Math.min(total - 1, current));
  let next: number;
  switch (key) {
    case "ArrowLeft": next = from - 1; break;
    case "ArrowRight": next = from + 1; break;
    // ↑↓ 只在行间跳：首行再上、末行再下都留在原格（7 天档单行时因此无动作）。
    case "ArrowUp": next = from - span < 0 ? from : from - span; break;
    case "ArrowDown": next = from + span > total - 1 ? from : from + span; break;
    case "Home": next = from - (from % span); break;
    case "End": next = from - (from % span) + span - 1; break;
    default: return undefined;
  }
  return Math.max(0, Math.min(total - 1, next));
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

/** 拖拽落点：把 draggedPath 放到 targetPath 之前或之后。 */
export type ChapterDropEdge = "before" | "after";

export interface ChapterDropPlan {
  orderedPaths: string[];
  fromIndex: number;
  toIndex: number;
}

/** 拖拽预览时记录的章节版本；确认前用于发现外部修改。 */
export interface ChapterVersionSnapshot {
  mtime: number;
  size: number;
  contentSha256?: string;
}

/** 返回在预览后被外部修改或删除的章节路径；顺序与当前快照一致。 */
export function findChangedChapters(
  expected: ReadonlyMap<string, ChapterVersionSnapshot>,
  current: ReadonlyArray<{ path: string; mtime: number; size: number; contentSha256?: string }>,
): string[] {
  const changed: string[] = [];
  const byPath = new Map(current.map((chapter) => [chapter.path, chapter]));
  for (const [path, version] of expected) {
    const chapter = byPath.get(path);
    if (!chapter) {
      changed.push(path);
      continue;
    }
    if (chapter.mtime !== version.mtime || chapter.size !== version.size || chapter.contentSha256 !== version.contentSha256) {
      changed.push(path);
    }
  }
  return changed;
}

/** 从章节记录生成本次拖拽的版本基线（只保留对比所需字段）。 */
export function chapterVersionMap(
  chapters: ReadonlyArray<{ path: string; mtime: number; size: number; contentSha256?: string }>,
): Map<string, ChapterVersionSnapshot> {
  return new Map(chapters.map((chapter) => [chapter.path, {
    mtime: chapter.mtime,
    size: chapter.size,
    contentSha256: chapter.contentSha256,
  }]));
}

/**
 * 返回在 `since`（毫秒时间戳）之后被写入过的章节路径。
 * 用于发现「拖拽期间被外部修改」的章节，而不依赖可能过期的渲染快照。
 */
export function findChaptersModifiedSince(
  chapters: ReadonlyArray<{ path: string; mtime: number }>,
  since: number,
): string[] {
  return chapters.filter((chapter) => chapter.mtime > since).map((chapter) => chapter.path);
}

export type ReorderDropResolution =
  | { status: "ok"; plan: ChapterDropPlan; versions: Map<string, ChapterVersionSnapshot> }
  | { status: "changed"; changed: string[] }
  | { status: "unavailable" };

/**
 * 纯函数：把一次拖拽落点解析为可确认的预览数据。
 *
 * - `current` 必须是落点那一刻从磁盘读到的最新章节（修复 D1：版本基线不再取自过期渲染数据）。
 * - `modifiedSince` 是拖拽开始的毫秒时间戳，用于保留 FR-01 验收 4：拖拽期间被外部修改的章节仍中止。
 */
export function resolveReorderDrop(input: {
  current: ReadonlyArray<{ path: string; mtime: number; size: number; contentSha256?: string }>;
  draggedPath: string;
  targetPath: string;
  edge: ChapterDropEdge;
  modifiedSince?: number;
}): ReorderDropResolution {
  if (input.modifiedSince !== undefined) {
    const changed = findChaptersModifiedSince(input.current, input.modifiedSince);
    if (changed.length) return { status: "changed", changed };
  }
  const plan = planChapterDrop(input.current, input.draggedPath, input.targetPath, input.edge);
  if (!plan) return { status: "unavailable" };
  return { status: "ok", plan, versions: chapterVersionMap(input.current) };
}

/**
 * 落点解析（N1）：快照里的 `chapters` 是 `Promise.all` 的读取完成顺序，不是显示顺序。
 * 这里先按视图同一口径 `sortChapters` 排成显示顺序，再做落点计算与版本基线，
 * 避免按内部扫描顺序重排全书 order。
 */
export function resolveReorderDropFromChapters(input: {
  chapters: readonly ChapterRecord[];
  draggedPath: string;
  targetPath: string;
  edge: ChapterDropEdge;
  modifiedSince?: number;
}): ReorderDropResolution {
  return resolveReorderDrop({
    current: sortChapters([...input.chapters]),
    draggedPath: input.draggedPath,
    targetPath: input.targetPath,
    edge: input.edge,
    modifiedSince: input.modifiedSince,
  });
}

/**
 * 纯函数：把一次拖拽落点换算为完整章节顺序。
 * 找不到路径、拖到自己或不产生变化时返回 undefined。
 */
export function planChapterDrop(
  chapters: readonly { path: string }[],
  draggedPath: string,
  targetPath: string,
  edge: ChapterDropEdge,
): ChapterDropPlan | undefined {
  const paths = chapters.map((chapter) => chapter.path);
  const fromIndex = paths.indexOf(draggedPath);
  const targetIndex = paths.indexOf(targetPath);
  if (fromIndex < 0 || targetIndex < 0 || draggedPath === targetPath) return undefined;
  const next = [...paths];
  next.splice(fromIndex, 1);
  let insert = targetIndex + (edge === "after" ? 1 : 0);
  // 先移除再插入：落点在原位置之后时要向前补偿一位。
  if (fromIndex < insert) insert -= 1;
  insert = Math.max(0, Math.min(insert, next.length));
  next.splice(insert, 0, draggedPath);
  if (next.every((path, index) => path === paths[index])) return undefined;
  return { orderedPaths: next, fromIndex, toIndex: insert };
}
