/**
 * 本地中文校对（报告式）：只提示、不自动改写。
 *
 * 流程：先剥离文件开头的 YAML，只扫描正文；再用等长空格遮蔽代码块、行内代码、
 * %% 注释 %%、HTML 注释、wikilink、markdown 链接与裸 URL，保证行号与列号仍对应
 * 原文；最后按 5 条启发式规则收集问题，是否忽略由 UI 层根据 key 决定。
 */

export type ProofreadRuleId =
  | "mixed-punctuation"
  | "repeated-punctuation"
  | "space-punctuation"
  | "repeated-word"
  | "de-suspect";

export interface ProofreadRule {
  id: ProofreadRuleId;
  label: string;
  hint: string;
  severity: "info";
}

export const PROOFREAD_RULES: readonly ProofreadRule[] = [
  {
    id: "mixed-punctuation",
    label: "中英标点混用",
    hint: "中文句内建议使用全角标点",
    severity: "info",
  },
  {
    id: "repeated-punctuation",
    label: "连续标点",
    hint: "同一句读重复堆叠，建议只保留一个",
    severity: "info",
  },
  {
    id: "space-punctuation",
    label: "中文与半角符号空格",
    hint: "中文与半角符号之间建议统一间距",
    severity: "info",
  },
  {
    id: "repeated-word",
    label: "重复词",
    hint: "疑似重复的词，请确认是否为有意叠用",
    severity: "info",
  },
  {
    id: "de-suspect",
    label: "的/地/得",
    hint: "疑似“的、地、得”误用，请人工确认",
    severity: "info",
  },
];

export interface ProofreadSource {
  path: string;
  title: string;
  body: string;
}

export interface ProofreadIssue {
  /**
   * 稳定忽略键：章节 + 规则 + 匹配文本 + 行内容指纹（必要时追加相邻行上下文）。
   *
   * 只在同规则同文本、且所在行与上下文都无法区分时才退化为无法锚定，
   * 因此删除或新增更早的同文本命中不会让已忽略项漂移到别的行。
   */
  key: string;
  /** v0.2 旧忽略键（路径\0规则\0匹配文本\0出现序号）；只用于兼容 data.json 中的历史记录。 */
  legacyKey: string;
  /**
   * true 表示该处无法跨扫描唯一锚定（完全相同的重复块）。
   * 按需求裁定 fail-safe：忽略对该处无效，绝不隐藏未忽略的命中。
   */
  ambiguous: boolean;
  rule: ProofreadRuleId;
  ruleLabel: string;
  path: string;
  chapterTitle: string;
  /** 1-based 行号（相对原始文件，YAML 行也计入）。 */
  line: number;
  /** 1-based 列号。 */
  column: number;
  /** 匹配片段及上下文，总长 <= 24 个字符（按 Unicode 码点计）。 */
  snippet: string;
  /** snippet 内匹配文本的起始偏移（按码点），供 UI 高亮。 */
  matchStart: number;
  /** 匹配到的文本。 */
  match: string;
}

export interface ProofreadOptions {
  rules?: ProofreadRuleId[];
}

/** 汉字范围：CJK 基本区与扩展 A。 */
const HANZI = "\\u3400-\\u4dbf\\u4e00-\\u9fff";
const HANZI_CLASS = `[${HANZI}]`;
const HANZI_RUN = new RegExp(`${HANZI_CLASS}+`, "g");

/** 空格类规则限定的半角符号集合。 */
const SYMBOL_CLASS = "[()\\[\\]{}<>%$#@&*+=|\\\\/\"'~^]";

/** 中英标点混用：汉字两侧紧邻同一个 ASCII 句读。 */
const MIXED_PUNCTUATION_RE = new RegExp(`(?<=${HANZI_CLASS})[,.:;?!](?=${HANZI_CLASS})`, "g");

/** 连续标点：重复句读，或省略号后紧跟句读。 */
const REPEATED_PUNCTUATION_RE =
  /(?:！{2}|!{2}|？{2}|\?{2}|，{2}|,{2}|。{2}|…{2,}[。，、；：！？,.;:!?]|\.{6,}[。，、；：！？,.;:!?])/g;

/** 汉字与半角符号紧邻，或两者之间插入 2 个以上空格。 */
const SPACE_PUNCTUATION_RE = new RegExp(
  `${HANZI_CLASS}${SYMBOL_CLASS}`
  + `|${SYMBOL_CLASS}${HANZI_CLASS}`
  + `|${HANZI_CLASS}[ \\t]{2,}${SYMBOL_CLASS}`
  + `|${SYMBOL_CLASS}[ \\t]{2,}${HANZI_CLASS}`,
  "g",
);

/** 允许叠用的常见词，避免把正常叠词报成重复。 */
const REPEATED_WORD_WHITELIST: ReadonlySet<string> = new Set([
  "常常", "渐渐", "慢慢", "仅仅", "刚刚", "明明", "天天", "处处", "人人", "个个",
  "看看", "试试", "想想", "说说", "白白", "匆匆", "纷纷", "默默", "悄悄", "轻轻",
  "深深", "远远", "高高", "大大", "小小", "好好", "久久", "缓缓", "微微", "层层",
  "步步",
]);

/** “地”误写为“的”：状语词 + 的 + 汉字。 */
const DE_ADVERBS = ["很", "非常", "十分", "快速", "缓慢", "轻轻", "慢慢", "悄悄", "默默",
  "认真", "仔细", "高兴", "难过", "愤怒", "平静", "小心"];
/** “得”误写为“的”：动词 + 的 + 程度词。 */
const DE_VERBS = ["跑", "走", "说", "做", "写", "看", "唱", "跳", "飞"];
const DE_DEGREES = ["很", "太", "非常", "真", "特别", "不"];

const DE_ADVERB_RE = new RegExp(`(?:${DE_ADVERBS.join("|")})的${HANZI_CLASS}`, "g");
const DE_COMPLEMENT_RE = new RegExp(`(?:${DE_VERBS.join("|")})的(?:${DE_DEGREES.join("|")})`, "g");

const RULE_ORDER = new Map<ProofreadRuleId, number>(
  PROOFREAD_RULES.map((rule, index) => [rule.id, index]),
);
const RULE_LABELS = new Map<ProofreadRuleId, string>(
  PROOFREAD_RULES.map((rule) => [rule.id, rule.label]),
);

const EMPTY = "";

/** 把 [start, end) 码点区间替换为空格，保留换行，保证行号列号不漂移。 */
function maskCodePoints(chars: string[], start: number, end: number): void {
  for (let i = Math.max(0, start); i < end && i < chars.length; i += 1) {
    if (chars[i] !== "\n" && chars[i] !== "\r") chars[i] = " ";
  }
}

/** UTF-16 偏移换算成码点下标。 */
function codePointIndex(text: string, offset: number): number {
  return Array.from(text.slice(0, offset)).length;
}

/** 命中区间整体遮蔽；每码点替换成一个空格，码点总数不变。 */
function maskPattern(text: string, pattern: RegExp): string {
  const chars = Array.from(text);
  let masked = false;
  for (const match of text.matchAll(pattern)) {
    const start = codePointIndex(text, match.index ?? 0);
    maskCodePoints(chars, start, start + Array.from(match[0]).length);
    masked = true;
  }
  return masked ? chars.join(EMPTY) : text;
}

const FENCE_OPEN = /^[ \t]*(`{3,}|~{3,})/;
const FENCE_CLOSE = /^[ \t]*(`{3,}|~{3,})[ \t\r]*$/;

/** 按行扫描围栏代码块并整体遮蔽（未闭合则遮蔽到文末）。 */
function maskFencedCode(text: string): string {
  const chars = Array.from(text);
  let fence: { marker: string; length: number } | null = null;
  let lineStart = 0;
  while (lineStart < chars.length) {
    let lineEnd = lineStart;
    while (lineEnd < chars.length && chars[lineEnd] !== "\n") lineEnd += 1;
    const line = chars.slice(lineStart, lineEnd).join(EMPTY);
    if (!fence) {
      const open = FENCE_OPEN.exec(line);
      if (open) {
        fence = { marker: open[1][0], length: open[1].length };
        maskCodePoints(chars, lineStart, lineEnd);
      }
    } else {
      maskCodePoints(chars, lineStart, lineEnd);
      const close = FENCE_CLOSE.exec(line);
      if (close && close[1][0] === fence.marker && close[1].length >= fence.length) fence = null;
    }
    lineStart = lineEnd + 1;
  }
  return chars.join(EMPTY);
}

/** 需要遮蔽的语法区域；顺序会影响嵌套处理，代码块已在前面单独遮蔽。 */
const MASK_PATTERNS: readonly RegExp[] = [
  /(`{1,3})[^`\n]*?\1/g,
  /%%[\s\S]*?%%/g,
  /%%[\s\S]*$/g,
  /<!--[\s\S]*?-->/g,
  /!?\[\[[^\]\n]*\]\]/g,
  /!?\[[^\]\n]*\]\([^)\n]*\)/g,
  /(?:https?:\/\/|ftp:\/\/|www\.)[^\s<>()\[\]"'，。；：！？、）】]+/g,
];

/** 扫描用文本：忽略区全部变成空格，换行原样保留。 */
function maskIgnored(text: string): string {
  let masked = maskFencedCode(text);
  for (const pattern of MASK_PATTERNS) masked = maskPattern(masked, pattern);
  return masked;
}

/** 文件开头 YAML 的行数；YAML 不闭合时按无 YAML 处理。 */
function splitLeadingYaml(raw: string): { body: string; yamlLines: number } {
  const text = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
  const opening = /^---[ \t]*(?:\r?\n)/.exec(text);
  if (!opening) return { body: text, yamlLines: 0 };

  const rest = text.slice(opening[0].length);
  const closing = /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m.exec(rest);
  if (!closing || closing.index === undefined) return { body: text, yamlLines: 0 };

  const contentStart = opening[0].length + closing.index + closing[0].length;
  const head = text.slice(0, contentStart);
  let yamlLines = 0;
  for (const char of head) if (char === "\n") yamlLines += 1;
  return { body: text.slice(contentStart), yamlLines };
}

interface RuleMatch {
  /** 遮蔽文本中的 UTF-16 起点。 */
  start: number;
  match: string;
}

function regexMatches(pattern: RegExp, text: string): RuleMatch[] {
  const found: RuleMatch[] = [];
  for (const match of text.matchAll(pattern)) {
    found.push({ start: match.index ?? 0, match: match[0] });
  }
  return found;
}

/** 连续汉字串中长度 2–4 的词元紧接重复一次。 */
function repeatedWordMatches(text: string): RuleMatch[] {
  const found: RuleMatch[] = [];
  for (const runMatch of text.matchAll(HANZI_RUN)) {
    const run = Array.from(runMatch[0]);
    // 汉字都落在 BMP，码点下标与 UTF-16 下标一致。
    const runStart = runMatch.index ?? 0;
    let i = 0;
    while (i < run.length) {
      let tokenLength = 0;
      for (let length = 2; length <= 4; length += 1) {
        if (i + length * 2 > run.length) break;
        const token = run.slice(i, i + length).join(EMPTY);
        const repeated = run.slice(i + length, i + length * 2).join(EMPTY);
        if (token !== repeated || REPEATED_WORD_WHITELIST.has(token)) continue;
        tokenLength = length;
        break;
      }
      if (tokenLength > 0) {
        found.push({
          start: runStart + i,
          match: run.slice(i, i + tokenLength * 2).join(EMPTY),
        });
        i += tokenLength * 2;
      } else {
        i += 1;
      }
    }
  }
  return found;
}

/** 两条“的/地/得”启发式，按位置合并。 */
function deSuspectMatches(text: string): RuleMatch[] {
  const found = [...regexMatches(DE_ADVERB_RE, text), ...regexMatches(DE_COMPLEMENT_RE, text)];
  found.sort((a, b) => a.start - b.start);
  return found;
}

function collectMatches(rule: ProofreadRuleId, text: string): RuleMatch[] {
  switch (rule) {
    case "mixed-punctuation":
      return regexMatches(MIXED_PUNCTUATION_RE, text);
    case "repeated-punctuation":
      return regexMatches(REPEATED_PUNCTUATION_RE, text);
    case "space-punctuation":
      return regexMatches(SPACE_PUNCTUATION_RE, text);
    case "repeated-word":
      return repeatedWordMatches(text);
    case "de-suspect":
      return deSuspectMatches(text);
    default:
      return [];
  }
}

const SNIPPET_MAX = 24;
const SNIPPET_PADDING = 10;

/** 匹配前后各取约 10 个码点，总长不超过 24。 */
function buildSnippet(
  chars: readonly string[],
  matchStart: number,
  matchLength: number,
): { snippet: string; matchStart: number } {
  if (matchLength > SNIPPET_MAX) {
    return { snippet: chars.slice(matchStart, matchStart + SNIPPET_MAX).join(EMPTY), matchStart: 0 };
  }
  let before = Math.min(SNIPPET_PADDING, matchStart);
  let after = Math.min(SNIPPET_PADDING, chars.length - (matchStart + matchLength));
  let excess = before + after + matchLength - SNIPPET_MAX;
  while (excess > 0 && after > 0) {
    after -= 1;
    excess -= 1;
  }
  while (excess > 0 && before > 0) {
    before -= 1;
    excess -= 1;
  }
  return {
    snippet: chars.slice(matchStart - before, matchStart + matchLength + after).join(EMPTY),
    matchStart: before,
  };
}

/** 在升序数组里找最后一个 <= target 的下标。 */
function lastIndexAtOrBefore(values: readonly number[], target: number): number {
  let low = 0;
  let high = values.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (values[mid] <= target) low = mid;
    else high = mid - 1;
  }
  return low;
}

/**
 * 行内容指纹（32 位 FNV-1a，base36）。只作为忽略键锚点，不承担安全用途。
 * 用内容而不是行号，是为了让上方插入或删除其他行时锚点保持稳定。
 */
function lineFingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

/** 旧版（v0.2）忽略键：同规则同文本按出现序号计数。仅供读取历史记录。 */
export function legacyProofreadKey(
  chapterPath: string,
  rule: ProofreadRuleId,
  match: string,
  occurrence: number,
): string {
  return `${chapterPath}\u0000${rule}\u0000${match}\u0000${occurrence}`;
}

/** 是否已忽略：同时接受新键与 data.json 中遗留的旧键；无法唯一锚定的命中一律不隐藏。 */
export function isProofreadIssueIgnored(
  issue: Pick<ProofreadIssue, "key" | "legacyKey" | "ambiguous">,
  ignoredKeys: ReadonlySet<string>,
): boolean {
  if (issue.ambiguous) return false;
  return ignoredKeys.has(issue.key) || ignoredKeys.has(issue.legacyKey);
}

function resolveRules(options?: ProofreadOptions): ProofreadRuleId[] {
  const requested = options?.rules;
  if (!requested) return PROOFREAD_RULES.map((rule) => rule.id);
  return PROOFREAD_RULES.filter((rule) => requested.includes(rule.id)).map((rule) => rule.id);
}

export function proofreadChapter(
  chapter: ProofreadSource,
  options?: ProofreadOptions,
): ProofreadIssue[] {
  const rules = resolveRules(options);
  if (rules.length === 0) return [];

  const { body, yamlLines } = splitLeadingYaml(chapter.body);
  if (body.length === 0) return [];

  const masked = maskIgnored(body);
  const chars = Array.from(masked);
  // 码点 -> UTF-16 起点，用于把正则偏移换算成码点下标。
  const codePointStarts: number[] = [];
  let offset = 0;
  for (const char of chars) {
    codePointStarts.push(offset);
    offset += char.length;
  }
  // 每行起点（UTF-16），行号与列号都基于遮蔽文本，长度与原文一致。
  const lineStarts: number[] = [0];
  for (let i = 0; i < masked.length; i += 1) {
    if (masked[i] === "\n") lineStarts.push(i + 1);
  }
  const toCodePoint = (u16: number): number => lastIndexAtOrBefore(codePointStarts, u16);

  // 行内容指纹按行缓存：同一行可能命中多个规则，只计算一次。
  const lineFingerprints = new Map<number, string>();
  const fingerprintAt = (lineIndex: number): string => {
    if (lineIndex < 0 || lineIndex >= lineStarts.length) return "";
    const cached = lineFingerprints.get(lineIndex);
    if (cached !== undefined) return cached;
    const start = lineStarts[lineIndex];
    const end = lineIndex + 1 < lineStarts.length ? lineStarts[lineIndex + 1] - 1 : masked.length;
    // 用原文而不是遮蔽文本：原文更贴近作者看到的那一行。
    const fingerprint = lineFingerprint(body.slice(start, Math.max(start, end)).replace(/\r$/, "").trim());
    lineFingerprints.set(lineIndex, fingerprint);
    return fingerprint;
  };

  interface PendingIssue {
    rule: ProofreadRuleId;
    match: string;
    lineIndex: number;
    column: number;
    snippet: { snippet: string; matchStart: number };
    /** 旧键专用的“同规则同文本第 n 次出现”。 */
    legacyOccurrence: number;
  }

  // 第一轮：只收集位置信息，先统计锚点在文件内是否唯一。
  const pending: PendingIssue[] = [];
  for (const rule of PROOFREAD_RULES) {
    if (!rules.includes(rule.id)) continue;
    const occurrences = new Map<string, number>();
    for (const found of collectMatches(rule.id, masked)) {
      const occurrence = occurrences.get(found.match) ?? 0;
      occurrences.set(found.match, occurrence + 1);

      const cpStart = toCodePoint(found.start);
      const lineIndex = lastIndexAtOrBefore(lineStarts, found.start);
      pending.push({
        rule: rule.id,
        match: found.match,
        lineIndex,
        column: cpStart - toCodePoint(lineStarts[lineIndex]) + 1,
        snippet: buildSnippet(chars, cpStart, Array.from(found.match).length),
        legacyOccurrence: occurrence,
      });
    }
  }

  // 一级锚点：行内容 + 列；二级：再加相邻两行指纹；仍重复则无法唯一区分。
  const baseOf = (item: PendingIssue) =>
    `${item.rule}\u0000${item.match}\u0000${fingerprintAt(item.lineIndex)}\u0000${item.column}`;
  const contextOf = (item: PendingIssue) =>
    `${baseOf(item)}\u0000${fingerprintAt(item.lineIndex - 1)}\u0000${fingerprintAt(item.lineIndex + 1)}`;
  const baseCounts = new Map<string, number>();
  const contextCounts = new Map<string, number>();
  for (const item of pending) {
    const base = baseOf(item);
    baseCounts.set(base, (baseCounts.get(base) ?? 0) + 1);
    const context = contextOf(item);
    contextCounts.set(context, (contextCounts.get(context) ?? 0) + 1);
  }

  // 第二轮：按锚点唯一性生成忽略键。
  const ambiguousSeen = new Map<string, number>();
  const issues: ProofreadIssue[] = pending.map((item) => {
    const base = baseOf(item);
    const context = contextOf(item);
    const lineFp = fingerprintAt(item.lineIndex);
    let key: string;
    let ambiguous = false;
    if (baseCounts.get(base) === 1) {
      key = `${chapter.path}\u0000${item.rule}\u0000${item.match}\u0000a${lineFp}:${item.column}`;
    } else if (contextCounts.get(context) === 1) {
      key = `${chapter.path}\u0000${item.rule}\u0000${item.match}\u0000c${lineFp}:${item.column}`
        + `:${fingerprintAt(item.lineIndex - 1)}:${fingerprintAt(item.lineIndex + 1)}`;
    } else {
      // 完全相同的重复块：宁可让忽略失效，也不隐藏任何未忽略的命中。
      ambiguous = true;
      const seen = ambiguousSeen.get(context) ?? 0;
      ambiguousSeen.set(context, seen + 1);
      key = `${chapter.path}\u0000${item.rule}\u0000${item.match}\u0000!ambiguous:${item.lineIndex + 1}:${item.column}:${seen}`;
    }
    return {
      key,
      legacyKey: legacyProofreadKey(chapter.path, item.rule, item.match, item.legacyOccurrence),
      ambiguous,
      rule: item.rule,
      ruleLabel: RULE_LABELS.get(item.rule) ?? item.rule,
      path: chapter.path,
      chapterTitle: chapter.title,
      line: item.lineIndex + 1 + yamlLines,
      column: item.column,
      snippet: item.snippet.snippet,
      matchStart: item.snippet.matchStart,
      match: item.match,
    };
  });

  issues.sort((a, b) => a.line - b.line
    || a.column - b.column
    || (RULE_ORDER.get(a.rule) ?? 0) - (RULE_ORDER.get(b.rule) ?? 0));
  return issues;
}

/** 按输入章节顺序拼接；不做去重，忽略逻辑属于 UI 层。 */
export function proofreadChapters(
  chapters: readonly ProofreadSource[],
  options?: ProofreadOptions,
): ProofreadIssue[] {
  const issues: ProofreadIssue[] = [];
  for (const chapter of chapters) issues.push(...proofreadChapter(chapter, options));
  return issues;
}

export interface ProofreadFilterOptions {
  ignored?: ReadonlySet<string>;
  /** true 时隐藏已忽略项。 */
  onlyUnignored?: boolean;
  /** true 时只保留当前章。 */
  onlyCurrentChapter?: boolean;
  currentChapterPath?: string;
}

/** FR-04 增补：“只看本章 / 只看未忽略”筛选；无活动章时返回空列表。 */
export function filterProofreadIssues(
  issues: readonly ProofreadIssue[],
  options: ProofreadFilterOptions = {},
): ProofreadIssue[] {
  if (options.onlyCurrentChapter && !options.currentChapterPath) return [];
  return issues.filter((issue) => {
    if (options.onlyCurrentChapter && issue.path !== options.currentChapterPath) return false;
    if (options.onlyUnignored && options.ignored && isProofreadIssueIgnored(issue, options.ignored)) return false;
    return true;
  });
}
