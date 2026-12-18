/**
 * FR-13 人物×章节出场表与 FR-17 人物出场分布的同一份只读派生。
 *
 * 统计口径（与红线一致）：
 * - 只认章节 `characters`、`pov` 与正文已解析链接；
 * - 不推断正文中未链接的姓名，不把姓名子串当出场；
 * - order 缺失或重复时不猜“最后出场/缺席章数”，只给出提示。
 */

import { hasCompleteOrder, plainTitle, sortChapters } from "./manuscript";
import type { ArcRecord, ChapterRecord, EntityRecord } from "./types";
import { FingerprintBuilder } from "./content-fingerprint";

export type CastVia = "characters" | "pov" | "link";

export interface CastCell {
  chapterPath: string;
  appeared: boolean;
  via: CastVia[];
}

export interface CastArcCount {
  arcPath?: string;
  arcTitle: string;
  count: number;
}

export interface CastRow {
  characterPath: string;
  title: string;
  aliases: string[];
  appearanceCount: number;
  cells: CastCell[];
  /** 按卷汇总的出场章数，供 FR-17 分布表直接使用。 */
  arcCounts: CastArcCount[];
  /** order 不可靠时为 undefined，界面不显示猜测值。 */
  lastAppearance?: { path: string; title: string; index: number };
  absenceCount?: number;
}

export interface CastColumn {
  path: string;
  title: string;
  /** 全书顺序中的 1-based 位置。 */
  index: number;
  order?: number;
  arcPath?: string;
  arcTitle: string;
}

export interface CastArcGroup {
  arcPath?: string;
  arcTitle: string;
  chapterPaths: string[];
}

export interface CastMatrix {
  columns: CastColumn[];
  arcs: CastArcGroup[];
  rows: CastRow[];
  warnings: string[];
  orderReliable: boolean;
}

/** 参与统计的人物最少字段。 */
export type CastCharacter = Pick<EntityRecord, "path" | "title" | "aliases">;

function normalizeReference(value: string): string {
  return value.trim().replace(/\.md$/i, "");
}

function characterKeys(character: CastCharacter): Set<string> {
  const keys = new Set<string>();
  for (const value of [character.path, character.title, ...(character.aliases ?? [])]) {
    const key = normalizeReference(value ?? "");
    if (key) keys.add(key);
  }
  return keys;
}

/** 未解析/歧义短链不参与出场统计，避免把“可能的同名”算成事实。 */
function referencesCharacter(reference: string | undefined, keys: ReadonlySet<string>): boolean {
  if (!reference) return false;
  if (reference.startsWith("missing:") || reference.startsWith("ambiguous:")) return false;
  return keys.has(normalizeReference(reference));
}

function orderWarning(chapters: readonly ChapterRecord[]): string | undefined {
  if (chapters.length <= 1) return undefined;
  if (chapters.some((chapter) => typeof chapter.order !== "number" || !Number.isFinite(chapter.order))) {
    return "部分章节缺少 order，出场表的“最后出场/缺席章数”不可用；请先在核对页整理顺序。";
  }
  const counts = new Map<number, number>();
  for (const chapter of chapters) {
    const order = chapter.order as number;
    counts.set(order, (counts.get(order) ?? 0) + 1);
  }
  const duplicates = [...counts.entries()].filter(([, count]) => count > 1).map(([order]) => order);
  if (duplicates.length) {
    return `order ${duplicates.join("、")} 重复，出场表的“最后出场/缺席章数”不可用；请先在核对页整理顺序。`;
  }
  return undefined;
}

interface ArcBucket {
  arcPath?: string;
  arcTitle: string;
  order: number;
  chapters: ChapterRecord[];
}

/** 列按卷分组；未分卷与未解析卷链接都归入“未分卷”。 */
function groupColumns(
  chapters: readonly ChapterRecord[],
  arcs: readonly ArcRecord[],
): { columns: CastColumn[]; groups: CastArcGroup[]; warnings: string[] } {
  const arcByPath = new Map(arcs.map((arc) => [arc.path, arc]));
  const buckets = new Map<string, ArcBucket>();
  const warnings: string[] = [];
  let unassigned = 0;
  let unresolved = 0;

  for (const chapter of chapters) {
    const rawArc = chapter.arc;
    const broken = !!rawArc && (rawArc.startsWith("missing:") || rawArc.startsWith("ambiguous:"));
    if (broken) unresolved += 1;
    const key = rawArc && !broken ? rawArc : undefined;
    const bucketKey = key ?? "";
    let bucket = buckets.get(bucketKey);
    if (!bucket) {
      const record = key ? arcByPath.get(key) : undefined;
      bucket = {
        arcPath: key,
        arcTitle: key ? record?.title ?? plainTitle(key) : "未分卷",
        order: key ? record?.order ?? Number.MAX_SAFE_INTEGER - 1 : Number.MAX_SAFE_INTEGER,
        chapters: [],
      };
      buckets.set(bucketKey, bucket);
    }
    bucket.chapters.push(chapter);
    if (!key) unassigned += 1;
  }

  if (unassigned > 0) warnings.push(`有 ${unassigned} 章未分卷，已归入“未分卷”。`);
  if (unresolved > 0) warnings.push(`有 ${unresolved} 章的卷链接未解析，已归入“未分卷”；请修正 arc。`);

  const sortedBuckets = [...buckets.values()].sort((a, b) =>
    a.order - b.order
    || a.arcTitle.localeCompare(b.arcTitle, "zh-CN")
    || (a.arcPath ?? "").localeCompare(b.arcPath ?? ""));
  const bookIndex = new Map(chapters.map((chapter, index) => [chapter.path, index]));
  const columns: CastColumn[] = [];
  for (const bucket of sortedBuckets) {
    for (const chapter of bucket.chapters) {
      columns.push({
        path: chapter.path,
        title: chapter.title,
        index: (bookIndex.get(chapter.path) ?? 0) + 1,
        order: chapter.order,
        arcPath: bucket.arcPath,
        arcTitle: bucket.arcTitle,
      });
    }
  }
  const groups: CastArcGroup[] = sortedBuckets.map((bucket) => ({
    arcPath: bucket.arcPath,
    arcTitle: bucket.arcTitle,
    chapterPaths: bucket.chapters.map((chapter) => chapter.path),
  }));
  return { columns, groups, warnings };
}

let castMatrixCache: { key: string; matrix: CastMatrix } | undefined;

export function clearCastMatrixCache(): void {
  castMatrixCache = undefined;
}

function castMatrixKey(
  chapters: readonly ChapterRecord[],
  characters: readonly CastCharacter[],
  arcs: readonly ArcRecord[],
): string {
  const builder = new FingerprintBuilder();
  builder.add(chapters.length);
  for (const chapter of chapters) {
    builder
      .add(chapter.path)
      .add(chapter.title)
      .add(chapter.order ?? null)
      .add(chapter.arc ?? null)
      .add(chapter.characters ?? [])
      .add(chapter.pov ?? null)
      .add(chapter.linkedPaths ?? []);
  }
  builder.add(characters.length);
  for (const character of characters) {
    builder.add(character.path).add(character.title).add(character.aliases ?? []);
  }
  builder.add(arcs.length);
  for (const arc of arcs) {
    builder.add(arc.path).add(arc.title).add(arc.order ?? null);
  }
  return builder.digest();
}

/**
 * 构建人物×章节矩阵。行按出场章数降序、标题中文排序，保证每次渲染稳定。
 * 结果按输入内容指纹缓存；输入未变时直接复用上次矩阵对象。
 */
export function buildCastMatrix(
  chapters: readonly ChapterRecord[],
  characters: readonly CastCharacter[],
  arcs: readonly ArcRecord[] = [],
): CastMatrix {
  const key = castMatrixKey(chapters, characters, arcs);
  if (castMatrixCache?.key === key) return castMatrixCache.matrix;
  const matrix = computeCastMatrix(chapters, characters, arcs);
  castMatrixCache = { key, matrix };
  return matrix;
}

function computeCastMatrix(
  chapters: readonly ChapterRecord[],
  characters: readonly CastCharacter[],
  arcs: readonly ArcRecord[] = [],
): CastMatrix {
  const ordered = sortChapters([...chapters]);
  const reliable = chapters.length <= 1 ? true : hasCompleteOrder([...chapters]);
  const { columns, groups, warnings } = groupColumns(ordered, arcs);
  if (chapters.length > 1 && !reliable) {
    const warning = orderWarning(chapters);
    if (warning) warnings.unshift(warning);
  }
  const columnArc = new Map<string, string>();
  for (const group of groups) {
    for (const path of group.chapterPaths) columnArc.set(path, group.arcPath ?? "");
  }
  const chapterByPath = new Map(ordered.map((chapter) => [chapter.path, chapter]));

  const rows: CastRow[] = [];
  const seenPaths = new Set<string>();
  for (const character of characters) {
    if (seenPaths.has(character.path)) continue;
    seenPaths.add(character.path);
    const keys = characterKeys(character);
    const cells: CastCell[] = columns.map((column) => {
      const chapter = chapterByPath.get(column.path);
      const via: CastVia[] = [];
      if (!chapter) return { chapterPath: column.path, appeared: false, via };
      if (chapter.characters.some((reference) => referencesCharacter(reference, keys))) via.push("characters");
      if (referencesCharacter(chapter.pov, keys)) via.push("pov");
      if ((chapter.linkedPaths ?? []).some((path) => keys.has(normalizeReference(path)))) via.push("link");
      return { chapterPath: column.path, appeared: via.length > 0, via };
    });
    const appearanceCount = cells.filter((cell) => cell.appeared).length;
    const arcCounts: CastArcCount[] = groups.map((group) => ({
      arcPath: group.arcPath,
      arcTitle: group.arcTitle,
      count: cells.filter((cell) => cell.appeared && columnArc.get(cell.chapterPath) === (group.arcPath ?? "")).length,
    }));

    const row: CastRow = {
      characterPath: character.path,
      title: character.title,
      aliases: [...(character.aliases ?? [])],
      appearanceCount,
      cells,
      arcCounts,
    };
    if (reliable) {
      const lastIndex = cells.reduce((latest, cell, index) => cell.appeared ? index : latest, -1);
      if (lastIndex >= 0) {
        const last = columns[lastIndex];
        row.lastAppearance = { path: last.path, title: last.title, index: last.index };
      }
      row.absenceCount = Math.max(0, columns.length - appearanceCount);
    }
    rows.push(row);
  }

  rows.sort((a, b) =>
    b.appearanceCount - a.appearanceCount
    || a.title.localeCompare(b.title, "zh-CN")
    || a.characterPath.localeCompare(b.characterPath));

  return { columns, arcs: groups, rows, warnings, orderReliable: reliable };
}

export interface CastDistributionRow {
  characterPath: string;
  title: string;
  count: number;
  byArc: CastArcCount[];
  lastAppearanceTitle?: string;
  absenceCount?: number;
}

/** FR-17 人物出场分布：与 FR-13 同源，直接复用矩阵结果。 */
export function castAppearanceDistribution(matrix: CastMatrix): CastDistributionRow[] {
  return matrix.rows.map((row) => ({
    characterPath: row.characterPath,
    title: row.title,
    count: row.appearanceCount,
    byArc: row.arcCounts,
    lastAppearanceTitle: row.lastAppearance?.title,
    absenceCount: row.absenceCount,
  }));
}
