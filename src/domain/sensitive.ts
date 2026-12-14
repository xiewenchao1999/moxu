/**
 * FR-24 敏感词/平台禁用词自查：只报告，不替换。
 *
 * 词表是作者自有的普通文本文件：一行一词，`#` 开头为注释，UTF-8。
 * 本模块只做解析、匹配、上下文截取与忽略过滤，不读写文件、不联网。
 */

import {
  lineFingerprint,
  lineStarts,
  lineTextAt,
  maskComments,
  snippetAt,
  splitLeadingYaml,
} from "./text-scan";

/** 单行词条长度上限，避免异常文件把内存撑爆。 */
const MAX_WORD_LENGTH = 200;
/** 单次扫描返回的命中上限，防止极端词表（如“的”）产生海量条目。 */
const DEFAULT_MAX_HITS = 1000;
/** data.json 中忽略记录的上限。 */
const MAX_IGNORED = 5000;

export interface SensitiveWordList {
  /** 去重后的词条，保持文件中的先后顺序。 */
  words: string[];
  /** 非空、非注释的行数。 */
  entryLines: number;
  commentLines: number;
  blankLines: number;
  /** 重复词条的行数。 */
  duplicateLines: number;
  /** 过长或不可用的行数。 */
  invalidLines: number;
}

/** 解析一行一词的词表；不展开简繁、大小写或正则。 */
export function parseSensitiveWordList(text: string): SensitiveWordList {
  const source = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const lines = source.split(/\r?\n/);
  // 文件末尾的换行不单独算一行空白，否则统计会被行尾格式影响。
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  const seen = new Set<string>();
  const words: string[] = [];
  let entryLines = 0;
  let commentLines = 0;
  let blankLines = 0;
  let duplicateLines = 0;
  let invalidLines = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      blankLines += 1;
      continue;
    }
    if (trimmed.startsWith("#")) {
      commentLines += 1;
      continue;
    }
    entryLines += 1;
    if (trimmed.length > MAX_WORD_LENGTH) {
      invalidLines += 1;
      continue;
    }
    if (seen.has(trimmed)) {
      duplicateLines += 1;
      continue;
    }
    seen.add(trimmed);
    words.push(trimmed);
  }
  return { words, entryLines, commentLines, blankLines, duplicateLines, invalidLines };
}

export interface SensitiveSource {
  path: string;
  title: string;
  body: string;
}

export interface SensitiveHit {
  /** 稳定忽略键：章节 + 词 + 行内容指纹 + 列 + 同位置序号。 */
  key: string;
  path: string;
  chapterTitle: string;
  word: string;
  /** 1-based 行号，相对原始文件。 */
  line: number;
  /** 1-based 列号，按码点计。 */
  column: number;
  snippet: string;
  matchStart: number;
}

export interface SensitiveScanOptions {
  /** 返回命中上限，默认 1000；total 仍统计全部。 */
  maxHits?: number;
}

export interface SensitiveScanResult {
  hits: SensitiveHit[];
  /** 全部命中数（不受 maxHits 影响）。 */
  total: number;
  truncated: boolean;
}

interface RawMatch {
  word: string;
  start: number;
  end: number;
}

/**
 * 扫描当前作品的正文。YAML 区域、Obsidian 注释与 HTML 注释不参与匹配，
 * 其余文字（包括代码块）按字面匹配。
 */
export function scanSensitiveWords(
  chapters: readonly SensitiveSource[],
  words: readonly string[],
  options: SensitiveScanOptions = {},
): SensitiveScanResult {
  const vocabulary = [...new Set(words.map((word) => word.trim()).filter(Boolean))]
    .filter((word) => word.length <= MAX_WORD_LENGTH);
  const maxHits = Number.isFinite(options.maxHits) && (options.maxHits as number) > 0
    ? Math.floor(options.maxHits as number)
    : DEFAULT_MAX_HITS;
  if (!vocabulary.length) return { hits: [], total: 0, truncated: false };

  const hits: SensitiveHit[] = [];
  let total = 0;
  for (const chapter of chapters) {
    const { body, yamlLines } = splitLeadingYaml(chapter.body);
    const masked = maskComments(body);
    const starts = lineStarts(body);
    const matches: RawMatch[] = [];
    for (const word of vocabulary) {
      let from = 0;
      while (from <= masked.length - word.length) {
        const at = masked.indexOf(word, from);
        if (at < 0) break;
        matches.push({ word, start: at, end: at + word.length });
        from = at + Math.max(1, word.length);
      }
    }
    if (!matches.length) continue;
    // 同一位置命中多个词时只保留最长的一个，避免“血”和“血红”重复报。
    matches.sort((a, b) => a.start - b.start || b.end - a.end);
    const accepted: RawMatch[] = [];
    let lastEnd = -1;
    for (const match of matches) {
      if (match.start < lastEnd) continue;
      accepted.push(match);
      lastEnd = match.end;
    }
    accepted.sort((a, b) => a.start - b.start);

    const occurrence = new Map<string, number>();
    for (const match of accepted) {
      total += 1;
      if (hits.length >= maxHits) continue;
      const snippet = snippetAt(body, starts, match.start, match.word.length, { lead: 10, trail: 10, max: 32 });
      const lineContent = lineTextAt(body, starts, snippet.line - 1).trim();
      const fingerprint = lineFingerprint(lineContent);
      const anchor = `${match.word}\u0000${fingerprint}\u0000${snippet.column}`;
      const nth = occurrence.get(anchor) ?? 0;
      occurrence.set(anchor, nth + 1);
      hits.push({
        key: `${chapter.path}\u0000${match.word}\u0000${fingerprint}\u0000${snippet.column}\u0000${nth}`,
        path: chapter.path,
        chapterTitle: chapter.title,
        word: match.word,
        line: snippet.line + yamlLines,
        column: snippet.column,
        snippet: snippet.snippet,
        matchStart: snippet.matchStart,
      });
    }
  }
  return { hits, total, truncated: total > hits.length };
}

/** 忽略键只接受非空字符串；去重并限量，避免 data.json 无限增长。 */
export function normalizeSensitiveIgnored(saved: unknown): string[] {
  if (!Array.isArray(saved)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of saved) {
    if (typeof value !== "string") continue;
    const key = value.trim();
    if (!key || key.length > 500 || seen.has(key)) continue;
    seen.add(key);
    result.push(key);
    if (result.length >= MAX_IGNORED) break;
  }
  return result;
}

/** 词表路径偏好：只接受 vault 内的 .txt / .md，且不放 _moxu 派生目录。 */
export function normalizeSensitiveListPath(saved: unknown): string | undefined {
  if (typeof saved !== "string") return undefined;
  const raw = saved.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!raw || raw.split("/").includes("..") || /^[A-Za-z]:/.test(raw)) return undefined;
  if (raw === "_moxu" || raw.startsWith("_moxu/")) return undefined;
  if (!/\.(txt|md)$/i.test(raw)) return undefined;
  return raw;
}

/** 忽略记录是否命中该条命中项。 */
export function isSensitiveHitIgnored(hit: Pick<SensitiveHit, "key">, ignored: ReadonlySet<string>): boolean {
  return ignored.has(hit.key);
}

export interface SensitiveFilterOptions {
  ignored?: ReadonlySet<string>;
  /** true 时隐藏已忽略项。 */
  onlyUnignored?: boolean;
  /** true 时只保留当前章。 */
  onlyCurrentChapter?: boolean;
  currentChapterPath?: string;
}

/** 核对页的“只看未忽略 / 只看本章”筛选；两个开关互不影响。 */
export function filterSensitiveHits(
  hits: readonly SensitiveHit[],
  options: SensitiveFilterOptions = {},
): SensitiveHit[] {
  if (options.onlyCurrentChapter && !options.currentChapterPath) return [];
  return hits.filter((hit) => {
    if (options.onlyCurrentChapter && hit.path !== options.currentChapterPath) return false;
    if (options.onlyUnignored && options.ignored && isSensitiveHitIgnored(hit, options.ignored)) return false;
    return true;
  });
}
