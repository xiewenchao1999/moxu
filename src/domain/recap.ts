/**
 * FR-23 前情提要：只读聚合章节标题、成稿摘要与计划/实际字数。
 *
 * 红线：
 * - 不生成新文本、不按标题猜剧情，摘要缺失时明确返回“无摘要”；
 * - 章节 order 缺失或重复时拒绝聚合，提示先修复，不按文件名猜顺序；
 * - 不写任何文件。
 */

import { sortChapters } from "./manuscript";
import type { ChapterRecord } from "./types";

export type RecapScope = "recent" | "arc" | "book";

export interface RecapOptions {
  /** 默认“最近 10 章”。 */
  scope?: RecapScope;
  /** 最近范围条数，默认 10。 */
  recentCount?: number;
  /** 时点：只聚合本章之前的章节（不含本章与之后）。 */
  currentChapterPath?: string;
  /** 本卷范围的目标卷路径；缺省时取当前章所属卷。 */
  arcPath?: string;
}

export interface RecapEntry {
  path: string;
  title: string;
  /** 全书顺序中的 1-based 位置，用于“第 N 章”。 */
  index: number;
  order: number;
  summary?: string;
  hasSummary: boolean;
  plannedWordCount?: number;
  wordCount: number;
}

export interface RecapResult {
  ok: boolean;
  scope: RecapScope;
  entries: RecapEntry[];
  totalChapters: number;
  totalWords: number;
  totalPlannedWords: number;
  /** 顺序缺失/重复等需要先修复的问题。 */
  warning?: string;
  /** 范围本身为空时的说明（不等于错误）。 */
  emptyReason?: string;
}

/** 只检查显式 order：缺失、非数字、重复都视为不可靠。 */
function orderProblem(chapters: readonly ChapterRecord[]): string | undefined {
  if (!chapters.length) return undefined;
  const missing = chapters.some((chapter) => typeof chapter.order !== "number" || !Number.isFinite(chapter.order));
  if (missing) return "有章节缺少 order";
  const seen = new Map<number, number>();
  for (const chapter of chapters) {
    const order = chapter.order as number;
    seen.set(order, (seen.get(order) ?? 0) + 1);
  }
  const duplicates = [...seen.entries()].filter(([, count]) => count > 1).map(([order]) => order);
  return duplicates.length ? `order ${duplicates.join("、")} 重复` : undefined;
}

function resolveScope(options: RecapOptions): RecapScope {
  if (options.scope === "arc" || options.scope === "book") return options.scope;
  return "recent";
}

/**
 * 聚合前情提要。
 *
 * `currentChapterPath` 提供时按“本章开始时”的时点截断：本章与之后章节都不出现。
 */
export function buildRecap(chapters: readonly ChapterRecord[], options: RecapOptions = {}): RecapResult {
  const scope = resolveScope(options);
  const base: RecapResult = {
    ok: true,
    scope,
    entries: [],
    totalChapters: 0,
    totalWords: 0,
    totalPlannedWords: 0,
  };
  if (!chapters.length) return { ...base, emptyReason: "当前作品还没有章节。" };

  const problem = orderProblem(chapters);
  if (problem) {
    return {
      ...base,
      ok: false,
      warning: `章节顺序未修复：${problem}。前情提要需要可靠的章节顺序，请先到核对页整理 order。`,
    };
  }

  const ordered = sortChapters([...chapters]);
  const indexByPath = new Map(ordered.map((chapter, index) => [chapter.path, index]));
  const anchorIndex = options.currentChapterPath ? indexByPath.get(options.currentChapterPath) : undefined;
  if (options.currentChapterPath && anchorIndex === undefined) {
    return { ...base, ok: false, warning: "当前章节不在作品范围内，请刷新工作台后重试。" };
  }
  const cutoff = anchorIndex ?? ordered.length;
  let eligible = ordered.slice(0, cutoff);

  if (scope === "arc") {
    const anchor = anchorIndex === undefined ? undefined : ordered[anchorIndex];
    const target = options.arcPath ?? anchor?.arc;
    if (!target || target.startsWith("missing:") || target.startsWith("ambiguous:")) {
      return { ...base, emptyReason: "当前章未分卷或卷链接尚未解析，无法按本卷聚合。" };
    }
    eligible = eligible.filter((chapter) => chapter.arc === target);
  } else if (scope === "recent") {
    const count = Number.isFinite(options.recentCount) ? Math.max(0, Math.floor(options.recentCount as number)) : 10;
    eligible = count === 0 ? [] : eligible.slice(-count);
  }

  if (!eligible.length) {
    return {
      ...base,
      emptyReason: scope === "recent" ? "本章之前还没有章节。" : "该范围内还没有章节。",
    };
  }

  const entries: RecapEntry[] = eligible.map((chapter) => {
    const summary = chapter.summary?.trim();
    return {
      path: chapter.path,
      title: chapter.title,
      index: (indexByPath.get(chapter.path) ?? 0) + 1,
      order: chapter.order as number,
      summary: summary || undefined,
      hasSummary: !!summary,
      plannedWordCount: typeof chapter.plannedWordCount === "number"
        && Number.isFinite(chapter.plannedWordCount)
        && chapter.plannedWordCount > 0
        ? Math.round(chapter.plannedWordCount)
        : undefined,
      wordCount: Number.isFinite(chapter.wordCount) && chapter.wordCount > 0 ? Math.round(chapter.wordCount) : 0,
    };
  });

  return {
    ...base,
    entries,
    totalChapters: entries.length,
    totalWords: entries.reduce((sum, entry) => sum + entry.wordCount, 0),
    totalPlannedWords: entries.reduce((sum, entry) => sum + (entry.plannedWordCount ?? 0), 0),
  };
}

/**
 * 复制为纯文本：与屏幕一致，包含章节序号、标题、字数与摘要。
 * 缺失摘要固定写“无摘要”，不做任何推断。
 */
export function formatRecapPlainText(result: RecapResult): string {
  return result.entries.map((entry) => {
    const words = entry.plannedWordCount !== undefined
      ? `${entry.wordCount}/${entry.plannedWordCount} 字`
      : `${entry.wordCount} 字，未设计划`;
    return `第 ${entry.index} 章 ${entry.title}（${words}）\n${entry.hasSummary ? entry.summary : "无摘要"}`;
  }).join("\n\n");
}
