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

/** 向上取整到百位（配额口径）；非正数或非有限值返回 0。 */
export function ceil100(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.ceil(value / 100) * 100;
}

/**
 * 每日目标进度（裁定 A）：只依赖作品属性 dailyGoal 与今日字数。
 * dailyGoal<=0 或非法时返回 undefined，界面不应显示今日进度与任何除法结果。
 * 与截止日配额完全独立，不读取 wordTarget/deadline。
 */
export interface DailyGoalProgress {
  dailyGoal: number;
  todayWords: number;
  /** max(0, dailyGoal - todayWords)，仅用于计算。 */
  remaining: number;
  /** 今日是否达到或超过每日目标。 */
  met: boolean;
  /** 今日完成百分比，0–100 整数。 */
  percent: number;
}

export function dailyGoalProgress(dailyGoal: number, todayWords: number): DailyGoalProgress | undefined {
  if (!(dailyGoal > 0) || !Number.isFinite(dailyGoal)) return undefined;
  const today = Number.isFinite(todayWords) && todayWords > 0 ? todayWords : 0;
  return {
    dailyGoal,
    todayWords: today,
    remaining: Math.max(0, dailyGoal - today),
    met: today >= dailyGoal,
    percent: Math.min(100, Math.round((today / dailyGoal) * 100)),
  };
}

/**
 * 截止日配额（裁定 A）：ceil100(剩余目标 ÷ 剩余天数)。
 * 仅当剩余目标 > 0 且剩余天数 > 0（有效截止日且未逾期）时有效；否则返回 undefined。
 */
export function dailyQuotaFor(targetRemaining: number | undefined, daysLeft: number | undefined): number | undefined {
  if (typeof targetRemaining !== "number" || !Number.isFinite(targetRemaining) || targetRemaining <= 0) return undefined;
  if (typeof daysLeft !== "number" || !Number.isFinite(daysLeft) || daysLeft <= 0) return undefined;
  return ceil100(targetRemaining / daysLeft);
}

export type DailyQuotaStatus = "active" | "no-target" | "no-deadline" | "invalid-deadline" | "overdue" | "reached";

export interface ProjectDailyQuota {
  status: DailyQuotaStatus;
  /** 仅 status=active 时存在；不使用 0 充当“无效”。 */
  dailyQuota?: number;
  wordTarget?: number;
  targetRemaining?: number;
  targetExceeded?: number;
  deadline?: string;
  daysLeft?: number;
  overdueDays?: number;
}

interface ProjectQuotaCore {
  wordTarget?: number;
  targetRemaining?: number;
  targetExceeded?: number;
  deadline?: string;
  daysLeft?: number;
  overdueDays?: number;
  quota?: number;
  status: DailyQuotaStatus;
}

function evaluateProjectQuota(
  actual: number,
  project: { wordTarget?: number; deadline?: string; dailyGoal?: number },
  today: string,
): ProjectQuotaCore {
  if (typeof project.wordTarget !== "number" || !Number.isFinite(project.wordTarget) || project.wordTarget <= 0) {
    return { status: "no-target" };
  }
  const wordTarget = Math.round(project.wordTarget);
  const targetRemaining = Math.max(0, wordTarget - actual);
  const targetExceeded = Math.max(0, actual - wordTarget);
  const reached = targetRemaining <= 0;
  const core: ProjectQuotaCore = {
    wordTarget,
    targetRemaining,
    targetExceeded,
    status: reached ? "reached" : "no-deadline",
  };
  if (project.deadline) core.deadline = project.deadline;
  if (!project.deadline) return core;
  const todayMs = dateOnlyMs(today);
  const deadlineMs = dateOnlyMs(project.deadline);
  if (todayMs === undefined || deadlineMs === undefined) {
    if (!reached) core.status = "invalid-deadline";
    return core;
  }
  if (deadlineMs >= todayMs) {
    core.daysLeft = Math.max(1, Math.round((deadlineMs - todayMs) / 86400000));
    if (!reached) {
      const quota = dailyQuotaFor(targetRemaining, core.daysLeft);
      if (quota !== undefined) {
        core.quota = quota;
        core.status = "active";
      }
    }
  } else {
    core.daysLeft = 0;
    core.overdueDays = Math.max(1, Math.round((todayMs - deadlineMs) / 86400000));
    if (!reached) core.status = "overdue";
  }
  return core;
}

/**
 * 独立评估截止日配额：有全书目标、有效截止日、未逾期且仍有剩余时才 active。
 * 不读取 dailyGoal，避免与每日目标混用同一标签/口径。
 */
export function projectDailyQuota(
  chapters: ReadonlyArray<{ wordCount: number; plannedWordCount?: number }>,
  project: { wordTarget?: number; deadline?: string; dailyGoal?: number },
  today = dateKey(new Date()),
): ProjectDailyQuota {
  let actual = 0;
  for (const chapter of chapters) {
    if (Number.isFinite(chapter.wordCount) && chapter.wordCount > 0) actual += Math.round(chapter.wordCount);
  }
  const core = evaluateProjectQuota(actual, project, today);
  const result: ProjectDailyQuota = { status: core.status };
  if (core.wordTarget !== undefined) result.wordTarget = core.wordTarget;
  if (core.targetRemaining !== undefined) result.targetRemaining = core.targetRemaining;
  if (core.targetExceeded !== undefined) result.targetExceeded = core.targetExceeded;
  if (core.deadline !== undefined) result.deadline = core.deadline;
  if (core.daysLeft !== undefined) result.daysLeft = core.daysLeft;
  if (core.overdueDays !== undefined) result.overdueDays = core.overdueDays;
  if (core.quota !== undefined) result.dailyQuota = core.quota;
  return result;
}

export function projectProgress(
  chapters: ReadonlyArray<{ wordCount: number; plannedWordCount?: number }>,
  project: { wordTarget?: number; deadline?: string; dailyGoal?: number },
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
  const core = evaluateProjectQuota(actual, project, today);
  const progress: ProjectProgress = {
    actual,
    planned,
    unplannedChapters: Math.max(0, chapters.length - plannedCount),
  };
  if (core.wordTarget !== undefined) {
    progress.wordTarget = core.wordTarget;
    progress.targetRemaining = core.targetRemaining;
    progress.targetExceeded = core.targetExceeded;
    if (core.deadline !== undefined) progress.deadline = core.deadline;
    if (core.daysLeft !== undefined) progress.daysLeft = core.daysLeft;
    if (core.overdueDays !== undefined) progress.overdueDays = core.overdueDays;
    // 既有行为：有目标且日期可解析时，配额层保留 0 表示不可用；有效配额由 projectDailyQuota 独立给出。
    if (core.daysLeft !== undefined) {
      progress.dailyQuota = core.quota !== undefined ? core.quota : 0;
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
