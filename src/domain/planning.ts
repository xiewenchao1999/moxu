import { sortChapters } from "./manuscript";
import { dateKey } from "./writing-history";
import type { ArcRecord, ChapterRecord, EntityRecord, ProjectRecord } from "./types";

export interface ArcGroup {
  arc: ArcRecord;
  chapters: ChapterRecord[];
  missing?: string;
}

export interface FolderCandidate {
  path: string;
  markdownCount: number;
}

/** Folders a new project gets in one step, so later notes never need mkdir. */
export const PROJECT_SUBFOLDERS = ["正文", "人物", "地点", "世界观", "伏笔", "变化", "卷弧", "附件"] as const;

/** Vault-level capture and shared knowledge folders for a fresh vault. */
export const KNOWLEDGE_BASE_FOLDERS = ["00-收件箱", "素材", "参考文献", "附件"] as const;

/**
 * Rank existing folders as chapter-folder candidates for a project folder.
 * Empty folders never win; direct children rank first.
 */
export function rankChapterFolders(candidates: readonly FolderCandidate[], projectFolder: string): FolderCandidate[] {
  const root = projectFolder.replace(/^\/+|\/+$/g, "");
  const direct = (path: string) => root !== "" && path.startsWith(`${root}/`) && !path.slice(root.length + 1).includes("/");
  return candidates
    .filter((candidate) => candidate.markdownCount > 0)
    .map((candidate) => ({ ...candidate, score: (direct(candidate.path) ? 100000 : 0) + candidate.markdownCount }))
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path, "zh-CN"))
    .map(({ path, markdownCount }) => ({ path, markdownCount }));
}

/** Next order value for a new chapter: after the highest known order. */
export function nextChapterOrder(chapters: readonly { order?: number }[]): number {
  const max = Math.max(0, ...chapters.map((chapter) => chapter.order ?? 0));
  return Math.max(max + 10, (chapters.length + 1) * 10);
}

/**
 * Values for an inline outline save. Returns {} when nothing changed, so an
 * untouched paragraph never rewrites YAML. An empty chapter that receives its
 * first outline without an explicit status becomes "outlined".
 */
export function outlineSaveValues(
  chapter: { outline?: string; summary?: string; wordCount?: number; frontmatter?: Record<string, unknown> },
  text: string,
): Record<string, unknown> {
  const outline = text.trim();
  if (outline === (chapter.outline ?? "").trim()) return {};
  const values: Record<string, unknown> = { outline: outline || null };
  const rawStatus = chapter.frontmatter?.status;
  if (outline && !chapter.summary && (chapter.wordCount ?? 0) === 0 && !rawStatus) values.status = "outlined";
  return values;
}

export function arcProgress(chapters: ChapterRecord[], arcs: ArcRecord[]): ArcGroup[] {
  const sorted = sortChapters(chapters);
  const groups: ArcGroup[] = [...arcs]
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((arc) => ({ arc, chapters: [] }));
  const unassigned: ArcGroup = {
    arc: { path: "", title: "未分卷", status: "planned", links: [], mtime: 0 },
    chapters: [],
  };

  for (const chapter of sorted) {
    if (!chapter.arc) {
      unassigned.chapters.push(chapter);
      continue;
    }
    if (chapter.arc.startsWith("missing:") || chapter.arc.startsWith("ambiguous:")) {
      unassigned.chapters.push(chapter);
      unassigned.missing = chapter.arc.slice(chapter.arc.startsWith("ambiguous:") ? "ambiguous:".length : "missing:".length);
      continue;
    }
    const group = groups.find((item) => item.arc.path === chapter.arc);
    if (group) group.chapters.push(chapter);
    else {
      unassigned.chapters.push(chapter);
      unassigned.missing ??= chapter.arc;
    }
  }
  if (unassigned.chapters.length || !groups.length) groups.push(unassigned);
  return groups;
}

/** FR-02 增补：按卷汇总实际/计划字数；未设目标的章不计入计划分母。 */
export interface ArcWordSubtotal {
  /** 未分卷时为 undefined。 */
  arcPath?: string;
  arcTitle: string;
  actual: number;
  planned: number;
  chapterCount: number;
  unplannedChapters: number;
}

export function arcWordSubtotals(
  chapters: readonly ChapterRecord[],
  arcs: readonly ArcRecord[],
): ArcWordSubtotal[] {
  return arcProgress([...chapters], [...arcs]).map((group) => {
    let actual = 0;
    let planned = 0;
    let unplannedChapters = 0;
    for (const chapter of group.chapters) {
      if (Number.isFinite(chapter.wordCount) && chapter.wordCount > 0) actual += Math.round(chapter.wordCount);
      if (typeof chapter.plannedWordCount === "number"
        && Number.isFinite(chapter.plannedWordCount)
        && chapter.plannedWordCount > 0) {
        planned += Math.round(chapter.plannedWordCount);
      } else {
        unplannedChapters += 1;
      }
    }
    return {
      arcPath: group.arc.path || undefined,
      arcTitle: group.arc.title,
      actual,
      planned,
      chapterCount: group.chapters.length,
      unplannedChapters,
    };
  });
}

export function planningContext(
  chapter: ChapterRecord,
  chapters: ChapterRecord[],
  entities: EntityRecord[],
  arcs: ArcRecord[],
) {
  const ordered = sortChapters(chapters);
  const index = ordered.findIndex((item) => item.path === chapter.path);
  const previousChapter = index > 0 ? ordered[index - 1] : undefined;
  const previous = previousChapter ? {
    path: previousChapter.path,
    title: previousChapter.title,
    summary: previousChapter.summary,
  } : undefined;
  const pov = entities.find((entity) => entity.path === chapter.pov || entity.title === chapter.pov);
  const related = [...new Set(chapter.characters)]
    .filter((path) => path !== chapter.pov)
    .map((path) => entities.find((entity) => entity.path === path || entity.title === path))
    .filter((entity): entity is EntityRecord => !!entity)
    .slice(0, 4);
  const arc = arcs.find((item) => item.path === chapter.arc);
  const linkedPaths = new Set(chapter.linkedPaths ?? []);
  const rules = entities.filter((entity) => entity.kind === "rule" && linkedPaths.has(entity.path)).slice(0, 4);
  return { previous, pov, related, arc, rules, futureIncluded: false };
}

export function planningCompletion(chapter: ChapterRecord) {
  return {
    hasOutline: !!(chapter.outline || chapter.goal || chapter.conflict || chapter.hook),
    hasActualSummary: !!chapter.summary,
    hasProse: chapter.wordCount > 0,
  };
}

/** 单章“实际 / 计划”进度；未设目标时 hasTarget=false，界面不应显示 0/0。 */
export interface WordProgress {
  hasTarget: boolean;
  actual: number;
  planned: number;
  percent: number;
  remaining: number;
  exceeded: number;
}

export function wordProgress(actual: number, planned?: number): WordProgress {
  const safeActual = Number.isFinite(actual) && actual > 0 ? Math.round(actual) : 0;
  const hasTarget = typeof planned === "number" && Number.isFinite(planned) && planned > 0;
  const target = hasTarget ? Math.round(planned) : 0;
  return {
    hasTarget,
    actual: safeActual,
    planned: target,
    percent: hasTarget ? Math.min(100, Math.round((safeActual / target) * 100)) : 0,
    remaining: hasTarget ? Math.max(0, target - safeActual) : 0,
    exceeded: hasTarget ? Math.max(0, safeActual - target) : 0,
  };
}

/** 全书进度与每日配额；全部由章节与作品索引推导，不写回任何笔记。 */
export interface ProjectProgress {
  actual: number;
  planned: number;
  unplannedChapters: number;
  wordTarget?: number;
  /** 距离全书目标还差多少字；未设目标时为 undefined。 */
  targetRemaining?: number;
  targetExceeded?: number;
  deadline?: string;
  /** 距离截止日的整天数；今天截止按 1 天计算，已过期为 0。 */
  daysLeft?: number;
  overdueDays?: number;
  /** 每日需写字数，向上取整到百位；无目标、无截止或已写完时为 0/undefined。 */
  dailyQuota?: number;
}

function dateOnlyMs(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  const date = new Date(ms);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return undefined;
  return ms;
}

export function projectProgress(
  chapters: ReadonlyArray<{ wordCount: number; plannedWordCount?: number }>,
  project: { wordTarget?: number; deadline?: string },
  today = dateKey(new Date()),
): ProjectProgress {
  let actual = 0;
  let planned = 0;
  let plannedCount = 0;
  for (const chapter of chapters) {
    if (Number.isFinite(chapter.wordCount) && chapter.wordCount > 0) actual += Math.round(chapter.wordCount);
    if (typeof chapter.plannedWordCount === "number" && Number.isFinite(chapter.plannedWordCount) && chapter.plannedWordCount > 0) {
      planned += Math.round(chapter.plannedWordCount);
      plannedCount++;
    }
  }
  const wordTarget = typeof project.wordTarget === "number" && Number.isFinite(project.wordTarget) && project.wordTarget > 0
    ? Math.round(project.wordTarget)
    : undefined;
  const progress: ProjectProgress = {
    actual,
    planned,
    unplannedChapters: Math.max(0, chapters.length - plannedCount),
  };
  if (wordTarget !== undefined) {
    progress.wordTarget = wordTarget;
    progress.targetRemaining = Math.max(0, wordTarget - actual);
    progress.targetExceeded = Math.max(0, actual - wordTarget);
    if (project.deadline) progress.deadline = project.deadline;
    const todayMs = dateOnlyMs(today);
    const deadlineMs = dateOnlyMs(project.deadline);
    if (todayMs !== undefined && deadlineMs !== undefined) {
      if (deadlineMs >= todayMs) {
        progress.daysLeft = Math.max(1, Math.round((deadlineMs - todayMs) / 86400000));
      } else {
        progress.daysLeft = 0;
        progress.overdueDays = Math.max(1, Math.round((todayMs - deadlineMs) / 86400000));
      }
      if (progress.targetRemaining > 0 && progress.daysLeft > 0) {
        progress.dailyQuota = Math.ceil(progress.targetRemaining / progress.daysLeft / 100) * 100;
      } else {
        progress.dailyQuota = 0;
      }
    }
  }
  return progress;
}

/** Apply a premise save without making a slow background save change projects. */
export function applyPremiseSave(
  projects: ProjectRecord[],
  current: ProjectRecord | undefined,
  path: string,
  premise: string,
) {
  return {
    projects: projects.map((project) => project.path === path ? { ...project, premise } : project),
    currentProject: current?.path === path ? { ...current, premise } : current,
    shouldReload: current?.path === path,
  };
}
