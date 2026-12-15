/**
 * 只读扫描的共用文本工具（v0.3 新增：FR-12 正文检索、FR-24 敏感词）。
 *
 * 约定：所有遮蔽都用等长空格替换并保留换行，遮蔽后的偏移、行号与列号仍对应
 * 原文。本模块不读写文件，也不依赖 Obsidian 运行时。
 */

export interface ScannedBody {
  /** 去掉文件开头 YAML 后的正文（未遮蔽）。 */
  body: string;
  /** YAML 区域占用的行数；正文第一行的行号 = yamlLines + 1。 */
  yamlLines: number;
}

export interface SnippetResult {
  /** 1-based 行号（相对原始文件，YAML 行也计入）。 */
  line: number;
  /** 1-based 列号（按 Unicode 码点计）。 */
  column: number;
  /** 命中片段，总长不超过 max 个码点。 */
  snippet: string;
  /** snippet 内命中文本的起始偏移（按码点），供界面高亮。 */
  matchStart: number;
}

const FENCE_OPEN = /^[ \t]{0,3}(`{3,}|~{3,})/;
const FENCE_CLOSE = /^[ \t]{0,3}(`{3,}|~{3,})[ \t\r]*$/;

/** 去掉 BOM，并把文件开头的 YAML 区域与正文分开；YAML 不闭合时按无 YAML 处理。 */
export function splitLeadingYaml(raw: string): ScannedBody {
  const text = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
  const opening = /^---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!opening) return { body: text, yamlLines: 0 };
  const rest = text.slice(opening[0].length);
  const closing = /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m.exec(rest);
  if (!closing || closing.index === undefined) return { body: text, yamlLines: 0 };
  const contentStart = opening[0].length + closing.index + closing[0].length;
  let yamlLines = 0;
  for (const char of text.slice(0, contentStart)) {
    if (char === "\n") yamlLines += 1;
  }
  return { body: text.slice(contentStart), yamlLines };
}

/** 整行替换为空格，保留换行与行尾的 \\r。 */
function blankLine(line: string): string {
  return line.replace(/[^\r]/g, " ");
}

/**
 * 遮蔽围栏代码块（``` / ~~~）及其内容；未闭合时遮蔽到文末。
 * 行数、换行与字符长度保持不变。
 */
export function maskFencedCode(text: string): string {
  const lines = text.split("\n");
  let fence: { marker: string; length: number } | null = null;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!fence) {
      const open = FENCE_OPEN.exec(line);
      if (!open) continue;
      fence = { marker: open[1][0], length: open[1].length };
      lines[index] = blankLine(line);
      continue;
    }
    lines[index] = blankLine(line);
    const close = FENCE_CLOSE.exec(line);
    if (close && close[1][0] === fence.marker && close[1].length >= fence.length) fence = null;
  }
  return lines.join("\n");
}

/** 遮蔽行内代码（反引号成对出现）。 */
export function maskInlineCode(text: string): string {
  return text.replace(/(`{1,3})[^`\n]*?\1/g, (match) => blankLine(match));
}

/** 遮蔽 Obsidian 注释、HTML 注释；未闭合的 %% 注释遮蔽到文末。 */
export function maskComments(text: string): string {
  return text
    .replace(/%%[\s\S]*?%%/g, (match) => blankLine(match))
    .replace(/%%[\s\S]*$/g, (match) => blankLine(match))
    .replace(/<!--[\s\S]*?-->/g, (match) => blankLine(match));
}

/** 每行起始偏移；换行符按 \n 计，\r 留在行尾。 */
export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === "\n") starts.push(index + 1);
  }
  return starts;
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

/** UTF-16 偏移换算成码点下标。 */
function codePointLength(text: string): number {
  return Array.from(text).length;
}

/** 区间 [from, to) 内的码点数；不建数组，长行上不会为每个命中复制整行。 */
function codePointCount(text: string, from: number, to: number): number {
  let count = 0;
  for (let index = from; index < to; index += 1) {
    const code = text.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff && index + 1 < to) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) index += 1;
    }
    count += 1;
  }
  return count;
}

/** 低位代理项：以它为起点切窗口会把一个字符劈开，需要回退/前进一格。 */
function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/**
 * 以命中处为中心截取单行片段。
 *
 * @param text 原文（用于展示）
 * @param starts 原文的 lineStarts
 * @param index 命中起点的 UTF-16 偏移
 * @param length 命中长度的 UTF-16 长度
 */
export function snippetAt(
  text: string,
  starts: readonly number[],
  index: number,
  length: number,
  options: { lead?: number; trail?: number; max?: number } = {},
): SnippetResult {
  const lead = Math.max(0, options.lead ?? 12);
  const trail = Math.max(0, options.trail ?? 12);
  const max = Math.max(1, options.max ?? 48);
  const lineIndex = lastIndexAtOrBefore(starts, index);
  const lineStart = starts[lineIndex];
  const lineEnd = lineIndex + 1 < starts.length ? starts[lineIndex + 1] - 1 : text.length;
  // D-41：只截命中附近的窗口，不再为每个命中把整行 Array.from 一遍——
  // “一章一行 / 一个长段落”的正文里，旧写法是 O(行宽 × 命中数)，实测可达秒级。
  const startPoint = codePointCount(text, lineStart, index);
  let matchPoints = Math.max(1, codePointLength(text.slice(index, index + length)));
  if (matchPoints > max) matchPoints = max;

  const buffer = lead + trail + max + 4;
  let windowFrom = Math.max(lineStart, index - buffer);
  if (windowFrom > lineStart && isLowSurrogate(text.charCodeAt(windowFrom))) windowFrom -= 1;
  let windowTo = Math.min(lineEnd, index + Math.max(length, 1) + buffer);
  if (windowTo < lineEnd && isLowSurrogate(text.charCodeAt(windowTo))) windowTo += 1;
  if (windowTo === lineEnd && windowTo > windowFrom && text.charCodeAt(windowTo - 1) === 13) windowTo -= 1;
  const points = Array.from(text.slice(windowFrom, windowTo));
  const matchStart = codePointCount(text, windowFrom, index);

  let before = Math.min(lead, startPoint, matchStart);
  let after = Math.min(trail, points.length - matchStart - matchPoints);
  if (before < 0) before = 0;
  if (after < 0) after = 0;
  let excess = before + matchPoints + after - max;
  while (excess > 0 && after > 0) {
    after -= 1;
    excess -= 1;
  }
  while (excess > 0 && before > 0) {
    before -= 1;
    excess -= 1;
  }
  const from = matchStart - before;
  const to = Math.min(points.length, matchStart + matchPoints + after);
  return {
    line: lineIndex + 1,
    column: startPoint + 1,
    snippet: points.slice(from, to).join(""),
    matchStart: before,
  };
}

/** 行内容指纹（32 位 FNV-1a，base36），只用于忽略键锚点，不承担安全用途。 */
export function lineFingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

/** 取指定行（0-based）去掉行尾 \\r 的原样文本；越界返回空串。 */
export function lineTextAt(text: string, starts: readonly number[], lineIndex: number): string {
  if (lineIndex < 0 || lineIndex >= starts.length) return "";
  const start = starts[lineIndex];
  const end = lineIndex + 1 < starts.length ? starts[lineIndex + 1] - 1 : text.length;
  return text.slice(start, end).replace(/\r$/, "");
}
