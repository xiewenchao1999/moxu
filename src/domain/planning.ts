import { sortChapters } from "./manuscript";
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
export const PROJECT_SUBFOLDERS = ["正文", "人物", "地点", "世界观", "伏笔", "变化", "卷弧", "导出", "附件"] as const;

/** Vault-level capture and shared knowledge folders for a fresh vault. */
export const KNOWLEDGE_BASE_FOLDERS = ["00-收件箱", "素材", "参考文献", "附件"] as const;

/**
 * Rank existing folders as chapter-folder candidates for a project folder.
 * Export folders and empty folders never win; direct children rank first.
 */
export function rankChapterFolders(candidates: readonly FolderCandidate[], projectFolder: string): FolderCandidate[] {
  const root = projectFolder.replace(/^\/+|\/+$/g, "");
  const exportFolder = root ? `${root}/导出` : "导出";
  const direct = (path: string) => root !== "" && path.startsWith(`${root}/`) && !path.slice(root.length + 1).includes("/");
  return candidates
    .filter((candidate) => candidate.markdownCount > 0
      && candidate.path !== exportFolder
      && !candidate.path.startsWith(`${exportFolder}/`))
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
