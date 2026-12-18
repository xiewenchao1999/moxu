/**
 * FR-17 轻量统计：每章字数、对话占比、预计阅读时长、状态分布与选区字数。
 *
 * 全部只读派生：不写 YAML、不落盘、不引图表库。对话与字数统计复用 v0.2 的
 * 字数口径（`countWords`），避免两套数字。
 */

import { countWords, maskNonProseExamples } from "./manuscript";
import {
  buildCastMatrix,
  castAppearanceDistribution,
  type CastCharacter,
  type CastDistributionRow,
} from "./cast-matrix";
import type { ArcRecord, ChapterRecord } from "./types";
import { FingerprintBuilder, fingerprintProse } from "./content-fingerprint";

export interface StatsChapter {
  path: string;
  title: string;
  body: string;
  wordCount?: number;
  plannedWordCount?: number;
  status?: string;
}

export interface ChapterStats {
  path: string;
  title: string;
  wordCount: number;
  plannedWordCount?: number;
  /** 实际 - 计划；未设目标时为 undefined。 */
  difference?: number;
  dialogueWordCount: number;
  /** 0–1，引号内字数 ÷ 总字数；总字数为 0 时为 0。 */
  dialogueRatio: number;
  /** 字数 ÷ 300，四舍五入到分钟。 */
  readingMinutes: number;
  status: string;
}

export interface StatusCount {
  status: string;
  label: string;
  count: number;
}

export interface ProjectStats {
  chapters: ChapterStats[];
  totalWords: number;
  totalPlannedWords: number;
  totalDialogueWords: number;
  dialogueRatio: number;
  readingMinutes: number;
  statusDistribution: StatusCount[];
  /** 与 FR-13 出场表同源。 */
  castDistribution: CastDistributionRow[];
}

const STATUS_ORDER = ["outlined", "draft", "revising", "final", "archived"] as const;
const STATUS_LABELS: Record<string, string> = {
  outlined: "章纲",
  draft: "初稿",
  revising: "修订中",
  final: "已定稿",
  archived: "已归档",
};

/** 阅读速度固定 300 字/分钟；调整口径需同步改文档与验收。 */
export const READING_WORDS_PER_MINUTE = 300;

/** 统计对话字数时识别的成对引号；按出现顺序消费，避免嵌套重复计数。 */
const QUOTE_PATTERN = /“([\s\S]*?)”|「([\s\S]*?)」|『([\s\S]*?)』|"([^"\n]*?)"/g;

/** 引号内字数；代码块、行内代码与注释中的引号不计入。 */
export function dialogueWordCount(body: string, mode: "mixed" | "characters" = "mixed"): number {
  const prose = maskNonProseExamples(body);
  let total = 0;
  for (const match of prose.matchAll(QUOTE_PATTERN)) {
    const inner = match[1] ?? match[2] ?? match[3] ?? match[4] ?? "";
    if (inner) total += countWords(inner, mode);
  }
  return total;
}

export function readingMinutes(words: number, wordsPerMinute = READING_WORDS_PER_MINUTE): number {
  if (!(words > 0) || !(wordsPerMinute > 0)) return 0;
  return Math.round(words / wordsPerMinute);
}

/** 单章统计；正文为空时退回已有的 wordCount，保证扫描裁剪后数字不丢。 */
export function chapterStats(chapter: StatsChapter, mode: "mixed" | "characters" = "mixed"): ChapterStats {
  const counted = chapter.body ? countWords(chapter.body, mode) : 0;
  const wordCount = Number.isFinite(chapter.wordCount) && (chapter.wordCount as number) >= 0
    ? Math.round(chapter.wordCount as number)
    : counted;
  const planned = typeof chapter.plannedWordCount === "number"
    && Number.isFinite(chapter.plannedWordCount)
    && chapter.plannedWordCount > 0
    ? Math.round(chapter.plannedWordCount)
    : undefined;
  const dialogue = dialogueWordCount(chapter.body, mode);
  return {
    path: chapter.path,
    title: chapter.title,
    wordCount,
    plannedWordCount: planned,
    difference: planned !== undefined ? wordCount - planned : undefined,
    dialogueWordCount: dialogue,
    dialogueRatio: wordCount > 0 ? Math.min(1, dialogue / wordCount) : 0,
    readingMinutes: readingMinutes(wordCount),
    status: chapter.status ?? "draft",
  };
}

/** 状态分布：已知状态按固定顺序，未知旧值追加在后，计数之和等于章节数。 */
export function statusDistribution(chapters: readonly { status?: string }[]): StatusCount[] {
  const counts = new Map<string, number>();
  for (const chapter of chapters) {
    const status = chapter.status?.trim() || "draft";
    counts.set(status, (counts.get(status) ?? 0) + 1);
  }
  const result: StatusCount[] = [];
  for (const status of STATUS_ORDER) {
    const count = counts.get(status) ?? 0;
    if (count) result.push({ status, label: STATUS_LABELS[status], count });
    counts.delete(status);
  }
  for (const [status, count] of [...counts.entries()].sort(([a], [b]) => a.localeCompare(b, "zh-CN"))) {
    result.push({ status, label: STATUS_LABELS[status] ?? status, count });
  }
  return result;
}

interface CachedChapterStats {
  fingerprint: string;
  stats: ChapterStats;
}

let chapterStatsCache = new Map<string, CachedChapterStats>();
let lastProjectStats: { key: string; stats: ProjectStats } | undefined;

export function clearProjectStatsCache(): void {
  chapterStatsCache = new Map();
  lastProjectStats = undefined;
}

function statsChapterFingerprint(chapter: ChapterRecord, mode: "mixed" | "characters"): string {
  const builder = new FingerprintBuilder();
  builder
    .add(chapter.path)
    .add(chapter.title)
    .add(chapter.wordCount ?? null)
    .add(chapter.plannedWordCount ?? null)
    .add(chapter.status ?? null)
    .add(chapter.body?.length ?? null)
    .add(mode)
    .add(fingerprintProse(chapter));
  return builder.digest();
}

function projectStatsKey(
  chapterFingerprints: readonly string[],
  characters: readonly CastCharacter[],
  arcs: readonly ArcRecord[],
  mode: "mixed" | "characters",
): string {
  const builder = new FingerprintBuilder();
  builder.add(mode).add(chapterFingerprints);
  for (const character of characters) builder.add(character.path).add(character.title).add(character.aliases ?? []);
  for (const arc of arcs) builder.add(arc.path).add(arc.title).add(arc.order ?? null);
  return builder.digest();
}

/**
 * 作品统计：全部由章节投影派生，人物分布与 FR-13 同源。
 * 章节统计按内容指纹逐章复用；单章修改只重算该章，输入不变直接复用上次结果。
 */
export function projectStats(
  chapters: readonly ChapterRecord[],
  characters: readonly CastCharacter[] = [],
  arcs: readonly ArcRecord[] = [],
  mode: "mixed" | "characters" = "mixed",
): ProjectStats {
  const nextChapterCache = new Map<string, CachedChapterStats>();
  const fingerprints: string[] = [];
  const occurrences = new Map<string, number>();
  const rows: ChapterStats[] = [];
  for (const chapter of chapters) {
    const occurrence = occurrences.get(chapter.path) ?? 0;
    occurrences.set(chapter.path, occurrence + 1);
    const cacheKey = `${chapter.path}#${occurrence}`;
    const fingerprint = statsChapterFingerprint(chapter, mode);
    fingerprints.push(`${cacheKey}:${fingerprint}`);
    const cached = chapterStatsCache.get(cacheKey);
    let row: ChapterStats;
    if (cached && cached.fingerprint === fingerprint) {
      row = cached.stats;
    } else {
      row = chapterStats(chapter, mode);
    }
    nextChapterCache.set(cacheKey, { fingerprint, stats: row });
    rows.push(row);
  }
  chapterStatsCache = nextChapterCache;
  const key = projectStatsKey(fingerprints, characters, arcs, mode);
  if (lastProjectStats?.key === key) return lastProjectStats.stats;
  const totalWords = rows.reduce((sum, row) => sum + row.wordCount, 0);
  const totalDialogueWords = rows.reduce((sum, row) => sum + row.dialogueWordCount, 0);
  const stats: ProjectStats = {
    chapters: rows,
    totalWords,
    totalPlannedWords: rows.reduce((sum, row) => sum + (row.plannedWordCount ?? 0), 0),
    totalDialogueWords,
    dialogueRatio: totalWords > 0 ? totalDialogueWords / totalWords : 0,
    readingMinutes: readingMinutes(totalWords),
    statusDistribution: statusDistribution(chapters),
    castDistribution: castAppearanceDistribution(buildCastMatrix(chapters, characters, arcs)),
  };
  lastProjectStats = { key, stats };
  return stats;
}

/** 编辑器选区字数；空选区返回 0。 */
export function selectionWordCount(text: string, mode: "mixed" | "characters" = "mixed"): number {
  return text ? countWords(text, mode) : 0;
}
