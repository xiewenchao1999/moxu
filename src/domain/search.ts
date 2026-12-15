/**
 * FR-11 小节导航与 FR-12 正文检索的只读纯函数。
 *
 * 两条硬约束：
 * 1. 不解析围栏代码块里的伪标题，也不把搜索结果算进代码；
 * 2. 不写文件、不建索引，所有结果只存在于内存。
 */

import { naturalCompare } from "./manuscript";
import {
  lineStarts,
  maskComments,
  maskFencedCode,
  maskInlineCode,
  snippetAt,
  splitLeadingYaml,
} from "./text-scan";

export interface ChapterHeading {
  level: 2 | 3;
  /** 去掉行内 Markdown 后的显示文本。 */
  text: string;
  /** 标题行的原始文本（不含 # 前缀）。 */
  raw: string;
  /** 1-based 行号，相对原始文件。 */
  line: number;
}

export interface HeadingParseResult {
  headings: ChapterHeading[];
  /** 去掉代码块后识别到的标题总数。 */
  total: number;
  /** 是否因 limit 截断。 */
  truncated: boolean;
}

/** 去掉行内 Markdown，保留作者看到的文字。 */
export function headingPlainText(raw: string): string {
  return raw
    .replace(/!\[\[([^\]]+)\]\]/g, "")
    .replace(/\[\[([^\]]+)\]\]/g, (_match, inner: string) => {
      const [target, alias] = inner.split("|");
      if (alias !== undefined) return alias;
      return target.split("#")[0].split("/").pop() ?? target;
    })
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(`+)([^`]*?)\1/g, "$2")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1$2")
    .replace(/(^|[^_])_([^_\n]+)_/g, "$1$2")
    .replace(/<[^>]+>/g, "")
    .trim();
}

/** 解析 `##` / `###` 标题；代码块内、引用块内的伪标题不计入。 */
export function parseChapterHeadings(raw: string, limit = 12): HeadingParseResult {
  const { body, yamlLines } = splitLeadingYaml(raw);
  const masked = maskFencedCode(body);
  const maskedLines = masked.split("\n");
  const bodyLines = body.split("\n");
  const headings: ChapterHeading[] = [];
  for (let index = 0; index < maskedLines.length; index += 1) {
    const match = /^ {0,3}(#{2,3})[ \t]+(.*)$/.exec(maskedLines[index]);
    if (!match) continue;
    const level = match[1].length === 2 ? 2 : 3;
    const rawText = bodyLines[index]
      .replace(/^ {0,3}#{2,3}[ \t]+/, "")
      .replace(/[ \t]+#+[ \t]*$/, "")
      .trim();
    if (!rawText) continue;
    headings.push({ level, text: headingPlainText(rawText), raw: rawText, line: yamlLines + index + 1 });
  }
  const safeLimit = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 12;
  return {
    headings: headings.slice(0, safeLimit),
    total: headings.length,
    truncated: headings.length > safeLimit,
  };
}

export interface SearchChapter {
  path: string;
  title: string;
  body: string;
  order?: number;
}

export interface SearchOccurrence {
  /** 1-based 行号，相对原始文件。 */
  line: number;
  /** 1-based 列号，按码点计。 */
  column: number;
  snippet: string;
  matchStart: number;
  match: string;
}

export interface ChapterSearchResult {
  path: string;
  title: string;
  /** 本章命中总数（不受片段上限影响）。 */
  count: number;
  /** 片段列表；最多 occurrencesPerChapter 条。 */
  occurrences: SearchOccurrence[];
}

export interface SearchResult {
  query: string;
  scope: "book" | "chapter";
  /** 全书命中总数（片段行总数，不受展示上限影响）。 */
  totalMatches: number;
  /** 有命中片段的章节；章节数与片段总数都受上限约束。 */
  groups: ChapterSearchResult[];
  /** 是否还有未返回的章节或片段。 */
  truncated: boolean;
  /** 查询为空、无活动章或章节不存在时给出原因，界面据此显示空状态。 */
  reason?: "empty-query" | "no-chapter" | "chapter-not-found";
}

export interface SearchOptions {
  scope?: "book" | "chapter";
  /** scope=chapter 时的当前章路径。 */
  chapterPath?: string;
  /** 返回的章节上限，默认 20。 */
  limit?: number;
  /** 单章保留的片段上限，默认 20。 */
  occurrencesPerChapter?: number;
  /**
   * 正文组片段行总上限，默认 20（需求裁定 R-03/C14）。
   * 按章节顺序累计，计满后仍继续扫描以统计 totalMatches，
   * 但不再返回新的片段行；20 是总上限，不是“20 章 × 单章 20 条”。
   */
  snippetLimit?: number;
}

/** 与仓库其他只读视图一致：order 完整时按 order，否则退回文件名自然排序。 */
function orderChapters<T extends SearchChapter>(chapters: readonly T[]): T[] {
  const copy = [...chapters];
  const complete = copy.length > 0
    && copy.every((chapter) => typeof chapter.order === "number" && Number.isFinite(chapter.order));
  if (complete) {
    return copy.sort((a, b) => (a.order! - b.order!) || naturalCompare(a.path, b.path));
  }
  return copy.sort((a, b) => naturalCompare(a.path, b.path));
}

/** 遮蔽正文中的 YAML、围栏代码、行内代码与注释，偏移保持不变。 */
function maskProse(body: string): string {
  return maskComments(maskInlineCode(maskFencedCode(body)));
}

interface Haystack {
  text: string;
  needle: string;
}

/** 中文按字面匹配；查询含拉丁字母时按小写匹配，长度不一致则退回精确匹配。 */
function matchText(text: string, query: string): Haystack {
  if (!/[A-Za-z]/.test(query)) return { text, needle: query };
  const loweredText = text.toLowerCase();
  const loweredQuery = query.toLowerCase();
  if (loweredText.length !== text.length || loweredQuery.length !== query.length) {
    return { text, needle: query };
  }
  return { text: loweredText, needle: loweredQuery };
}

/** 非重叠命中；中文按字面，英文大小写不敏感。只保留前 keep 个偏移，其余只计数。 */
function findOffsets(text: string, query: string, keep = Number.POSITIVE_INFINITY): { count: number; offsets: number[] } {
  const haystack = matchText(text, query);
  const offsets: number[] = [];
  let count = 0;
  let from = 0;
  while (from <= haystack.text.length - haystack.needle.length) {
    const at = haystack.text.indexOf(haystack.needle, from);
    if (at < 0) break;
    count += 1;
    if (offsets.length < keep) offsets.push(at);
    from = at + Math.max(1, haystack.needle.length);
  }
  return { count, offsets };
}

/** 检索当前作品正文；返回按章节顺序排列的分组结果。 */
export function searchManuscript(
  chapters: readonly SearchChapter[],
  query: string,
  options: SearchOptions = {},
): SearchResult {
  const scope = options.scope === "chapter" ? "chapter" : "book";
  const trimmed = query.trim();
  const base: SearchResult = { query: trimmed, scope, totalMatches: 0, groups: [], truncated: false };
  if (!trimmed) return { ...base, reason: "empty-query" };

  let scopeChapters: SearchChapter[];
  if (scope === "chapter") {
    if (!options.chapterPath) return { ...base, reason: "no-chapter" };
    const target = chapters.find((chapter) => chapter.path === options.chapterPath);
    if (!target) return { ...base, reason: "chapter-not-found" };
    scopeChapters = [target];
  } else {
    scopeChapters = orderChapters(chapters);
  }

  const limit = Number.isFinite(options.limit) && (options.limit as number) > 0
    ? Math.floor(options.limit as number)
    : 20;
  const perChapter = Number.isFinite(options.occurrencesPerChapter) && (options.occurrencesPerChapter as number) > 0
    ? Math.floor(options.occurrencesPerChapter as number)
    : 20;
  const snippetLimit = Number.isFinite(options.snippetLimit) && (options.snippetLimit as number) > 0
    ? Math.floor(options.snippetLimit as number)
    : 20;

  let totalMatches = 0;
  let emittedSnippets = 0;
  const allGroups: ChapterSearchResult[] = [];
  for (const chapter of scopeChapters) {
    // D-41：先做一次原始字面预筛——不含命中的章节不必遮蔽 YAML/代码，省掉整段正则。
    if (!chapter.body.includes(trimmed)) continue;
    const { body, yamlLines } = splitLeadingYaml(chapter.body);
    const masked = maskProse(body);
    // 片段行总数是组级硬上限：计满后仍继续统计 totalMatches，供组标题显示真实总数。
    const remaining = Math.max(0, snippetLimit - emittedSnippets);
    // 只需要保留要展示的偏移，命中上万的词不再为每章分配大数组（计数仍然精确）。
    const found = findOffsets(masked, trimmed, Math.min(perChapter, remaining));
    if (!found.count) continue;
    totalMatches += found.count;
    if (remaining === 0) continue;
    const starts = lineStarts(body);
    const occurrences = found.offsets.slice(0, Math.min(perChapter, remaining)).map((offset) => {
      const snippet = snippetAt(body, starts, offset, trimmed.length, { lead: 12, trail: 12, max: 48 });
      return {
        line: snippet.line + yamlLines,
        column: snippet.column,
        snippet: snippet.snippet,
        matchStart: snippet.matchStart,
        match: body.slice(offset, offset + trimmed.length),
      };
    });
    emittedSnippets += occurrences.length;
    allGroups.push({
      path: chapter.path,
      title: chapter.title,
      count: found.count,
      occurrences,
    });
  }

  const groups = allGroups.slice(0, limit);
  const truncated = groups.length < allGroups.length
    || groups.some((group) => group.count > group.occurrences.length)
    || emittedSnippets < totalMatches;
  return { ...base, totalMatches, groups, truncated };
}
