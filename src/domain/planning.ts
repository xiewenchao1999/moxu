import { sortChapters } from "./manuscript";
import type { ArcRecord, ChapterRecord, EntityRecord, ProjectRecord } from "./types";

export interface ArcGroup {
  arc: ArcRecord;
  chapters: ChapterRecord[];
  missing?: string;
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
    if (chapter.arc.startsWith("missing:")) {
      unassigned.chapters.push(chapter);
      unassigned.missing = chapter.arc.slice("missing:".length);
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
  const linkedNames = new Set(chapter.links);
  const rules = entities.filter((entity) => entity.kind === "rule" && (linkedNames.has(entity.title) || linkedNames.has(entity.path))).slice(0, 4);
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
