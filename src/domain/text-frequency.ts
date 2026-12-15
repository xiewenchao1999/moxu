/**
 * FR-04 增补：高频词与重复短语（非 AI、按窗口统计），只报告不改写。
 *
 * 与既有校对规则的边界：
 * - 2 字叠词（如“很久很久”）仍由 proofread 的“重复词”规则负责；
 * - 本模块只处理“高频双字词”（默认 ≥8 次）与 3–6 字相邻重复短语；
 * - 与校对共用忽略记录与“只看本章 / 只看未忽略”筛选形状。
 */

import {
  lineFingerprint,
  lineStarts,
  lineTextAt,
  maskComments,
  maskFencedCode,
  maskInlineCode,
  snippetAt,
  splitLeadingYaml,
} from "./text-scan";

export type FrequencyRuleId = "high-frequency-word" | "repeated-phrase";

export interface FrequencyRule {
  id: FrequencyRuleId;
  label: string;
}

export const FREQUENCY_RULES: readonly FrequencyRule[] = [
  { id: "high-frequency-word", label: "高频词" },
  { id: "repeated-phrase", label: "重复短语" },
];

const RULE_LABELS = new Map<FrequencyRuleId, string>(FREQUENCY_RULES.map((rule) => [rule.id, rule.label]));
const RULE_ORDER = new Map<FrequencyRuleId, number>(FREQUENCY_RULES.map((rule, index) => [rule.id, index]));

/** 常见虚词/口头禅，避免把正常高频语法词报成问题。 */
const STOP_GRAMS: ReadonlySet<string> = new Set([
  "一个", "什么", "没有", "我们", "你们", "他们", "自己", "时候", "起来", "还是",
  "就是", "不是", "这个", "那个", "可以", "已经", "因为", "所以", "但是", "然后",
  "如果", "只是", "知道", "看着", "说道", "一样", "这样", "这里", "那里", "现在",
  "眼中", "心中", "有些", "似乎", "仿佛", "忽然", "终于", "于是", "而且", "以及",
  "时候", "地方", "东西", "事情", "问题", "感觉", "觉得", "看到", "听见", "出来",
]);

/** 3–6 字相邻重复短语的白名单，避免正常修辞被报。 */
const PHRASE_WHITELIST: ReadonlySet<string> = new Set([
  "哈哈哈", "呵呵呵", "嘿嘿嘿", "啪啪啪", "咚咚咚", "沙沙沙",
]);

export interface FrequencySource {
  path: string;
  title: string;
  body: string;
}

export interface FrequencyIssue {
  key: string;
  rule: FrequencyRuleId;
  ruleLabel: string;
  path: string;
  chapterTitle: string;
  /** 1-based 行号，相对原始文件。 */
  line: number;
  /** 1-based 列号，按码点计。 */
  column: number;
  snippet: string;
  matchStart: number;
  match: string;
  /** 高频词的出现次数；重复短语固定为 2。 */
  count: number;
}

export interface FrequencyOptions {
  /** 高频双字词最少出现次数，默认 8。 */
  minCount?: number;
  /** 最多返回条数，默认 20。 */
  maxIssues?: number;
  /** 只计算已开启的子规则；缺省保持两种规则都分析。 */
  rules?: readonly FrequencyRuleId[];
}

export interface FrequencyFilterOptions {
  ignored?: ReadonlySet<string>;
  onlyUnignored?: boolean;
  onlyCurrentChapter?: boolean;
  currentChapterPath?: string;
}

interface Found {
  rule: FrequencyRuleId;
  match: string;
  /** 遮蔽文本中的 UTF-16 起点。 */
  start: number;
  count: number;
}

/** 遮蔽正文中的代码与注释，保留偏移；YAML 单独剥离。 */
function maskForFrequency(body: string): string {
  return maskComments(maskInlineCode(maskFencedCode(body)));
}

/** 高频双字词：只在连续汉字串内统计，跨标点不拼词。 */
function highFrequencyMatches(text: string, minCount: number): Found[] {
  const counts = new Map<string, { count: number; start: number }>();
  for (const run of text.matchAll(/\p{Script=Han}+/gu)) {
    const value = run[0];
    const start = run.index ?? 0;
    for (let index = 0; index + 2 <= value.length; index += 1) {
      const gram = value.slice(index, index + 2);
      if (STOP_GRAMS.has(gram)) continue;
      const entry = counts.get(gram);
      if (entry) entry.count += 1;
      else counts.set(gram, { count: 1, start: start + index });
    }
  }
  return [...counts.entries()]
    .filter(([, entry]) => entry.count >= minCount)
    .map(([gram, entry]) => ({
      rule: "high-frequency-word" as const,
      match: gram,
      start: entry.start,
      count: entry.count,
    }));
}

/** 3–6 字相邻重复短语；2 字叠词留给既有“重复词”规则。 */
function repeatedPhraseMatches(text: string): Found[] {
  const found: Found[] = [];
  for (const run of text.matchAll(/\p{Script=Han}+/gu)) {
    const value = run[0];
    const runStart = run.index ?? 0;
    let index = 0;
    while (index < value.length) {
      let matched = 0;
      for (let length = 6; length >= 3; length -= 1) {
        if (index + length * 2 > value.length) continue;
        const token = value.slice(index, index + length);
        if (token !== value.slice(index + length, index + length * 2)) continue;
        if (PHRASE_WHITELIST.has(token)) continue;
        found.push({
          rule: "repeated-phrase",
          match: token + token,
          start: runStart + index,
          count: 2,
        });
        matched = length * 2;
        break;
      }
      index += matched || 1;
    }
  }
  return found;
}

function collectFrequencyIssues(source: FrequencySource, options: FrequencyOptions = {}): FrequencyIssue[] {
  const { body, yamlLines } = splitLeadingYaml(source.body);
  if (!body) return [];
  const masked = maskForFrequency(body);
  const minCount = Number.isFinite(options.minCount) && (options.minCount as number) > 1
    ? Math.floor(options.minCount as number)
    : 8;
  const enabledRules = new Set(options.rules ?? FREQUENCY_RULES.map((rule) => rule.id));
  const found = [
    ...(enabledRules.has("high-frequency-word") ? highFrequencyMatches(masked, minCount) : []),
    ...(enabledRules.has("repeated-phrase") ? repeatedPhraseMatches(masked) : []),
  ];
  if (!found.length) return [];

  const starts = lineStarts(body);
  const occurrence = new Map<string, number>();
  const issues: FrequencyIssue[] = found.map((item) => {
    const snippet = snippetAt(body, starts, item.start, item.match.length, { lead: 10, trail: 10, max: 24 });
    const lineContent = lineTextAt(body, starts, snippet.line - 1).trim();
    const anchor = `${item.rule}\u0000${item.match}\u0000${lineFingerprint(lineContent)}:${snippet.column}`;
    const nth = occurrence.get(anchor) ?? 0;
    occurrence.set(anchor, nth + 1);
    return {
      key: `${source.path}\u0000${anchor}\u0000${nth}`,
      rule: item.rule,
      ruleLabel: RULE_LABELS.get(item.rule) ?? item.rule,
      path: source.path,
      chapterTitle: source.title,
      line: snippet.line + yamlLines,
      column: snippet.column,
      snippet: snippet.snippet,
      matchStart: snippet.matchStart,
      match: item.match,
      count: item.count,
    };
  });
  issues.sort((a, b) =>
    a.line - b.line
    || a.column - b.column
    || (RULE_ORDER.get(a.rule) ?? 0) - (RULE_ORDER.get(b.rule) ?? 0));
  return issues;
}

/** 对单章做高频词/重复短语分析；默认仍只返回旧契约的前 20 条。 */
export function analyzeFrequency(source: FrequencySource, options: FrequencyOptions = {}): FrequencyIssue[] {
  const maxIssues = Number.isFinite(options.maxIssues) && (options.maxIssues as number) > 0
    ? Math.floor(options.maxIssues as number)
    : 20;
  return collectFrequencyIssues(source, options).slice(0, maxIssues);
}

export interface FrequencyPage extends SensitiveLikePage<FrequencyIssue> {}

interface SensitiveLikePage<T> {
  issues: T[];
  total: number;
  offset: number;
  nextOffset?: number;
  hasMore: boolean;
}

/**
 * 单章继续计算。高频统计本身需要全章词频，因此重扫一次精确原文后按稳定排序
 * 取 offset 后的一批；这不是对旧的 20 条截断数组做界面分页。
 */
export function scanFrequencyPage(
  source: FrequencySource,
  options: FrequencyOptions & { offset?: number } = {},
): FrequencyPage {
  const all = collectFrequencyIssues(source, options);
  const requestedOffset = Number.isFinite(options.offset) && (options.offset as number) > 0
    ? Math.floor(options.offset as number)
    : 0;
  const limit = Number.isFinite(options.maxIssues) && (options.maxIssues as number) > 0
    ? Math.floor(options.maxIssues as number)
    : 200;
  const issues = all.slice(requestedOffset, requestedOffset + limit);
  const nextOffset = requestedOffset + issues.length;
  const hasMore = nextOffset < all.length;
  return {
    issues,
    total: all.length,
    offset: requestedOffset,
    nextOffset: hasMore ? nextOffset : undefined,
    hasMore,
  };
}

/** 多章分析；保持输入章节顺序，与 proofreadChapters 一致。 */
export function analyzeFrequencyChapters(
  sources: readonly FrequencySource[],
  options: FrequencyOptions = {},
): FrequencyIssue[] {
  const issues: FrequencyIssue[] = [];
  for (const source of sources) issues.push(...analyzeFrequency(source, options));
  return issues;
}

export function isFrequencyIssueIgnored(
  issue: Pick<FrequencyIssue, "key">,
  ignored: ReadonlySet<string>,
): boolean {
  return ignored.has(issue.key);
}

/** “只看本章 / 只看未忽略”筛选；无活动章时返回空列表。 */
export function filterFrequencyIssues(
  issues: readonly FrequencyIssue[],
  options: FrequencyFilterOptions = {},
): FrequencyIssue[] {
  if (options.onlyCurrentChapter && !options.currentChapterPath) return [];
  return issues.filter((issue) => {
    if (options.onlyCurrentChapter && issue.path !== options.currentChapterPath) return false;
    if (options.onlyUnignored && options.ignored && isFrequencyIssueIgnored(issue, options.ignored)) return false;
    return true;
  });
}
