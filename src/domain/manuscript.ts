import { parseFrontmatter, splitDocument } from "./frontmatter";
import type { ChapterRecord } from "./types";

const CHINESE_DIGITS: Record<string, number> = {
  〇: 0, 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4,
  五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};
const CHINESE_UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };
const CHAPTER_NUMERAL = new RegExp(`第([〇零一二三四五六七八九十百千两]+)(?=[章回节卷部篇])`, "g");

/** 解析「一」「十一」「二十」「一百零一」等章节序号写法；非法组合返回 undefined。 */
function chineseNumber(token: string): number | undefined {
  let total = 0;
  let current = 0;
  let matched = false;
  for (const char of token) {
    if (Object.hasOwn(CHINESE_DIGITS, char)) {
      current = CHINESE_DIGITS[char];
      matched = true;
    } else if (Object.hasOwn(CHINESE_UNITS, char)) {
      total += (current || 1) * CHINESE_UNITS[char];
      current = 0;
      matched = true;
    } else {
      return undefined;
    }
  }
  return matched ? total + current : undefined;
}

/**
 * 排序键：把「第一章」「第二十章」归一为「第1章」「第20章」，
 * 使无 YAML 章节与有 order 章节共用同一套自然序，
 * 避免纯拼音序把「第二章」排到「第一章」之前（需求裁定 D-26）。
 */
function naturalKey(text: string): string {
  return text.replace(CHAPTER_NUMERAL, (whole, token: string) => {
    const value = chineseNumber(token);
    return value === undefined ? whole : `第${value}`;
  });
}

export function naturalCompare(a: string, b: string): number {
  const ax = naturalKey(a).split(/(\d+(?:\.\d+)?)/g).filter(Boolean);
  const bx = naturalKey(b).split(/(\d+(?:\.\d+)?)/g).filter(Boolean);
  for (let i = 0; i < Math.max(ax.length, bx.length); i++) {
    if (ax[i] === undefined) return -1;
    if (bx[i] === undefined) return 1;
    const an = /^\d+(?:\.\d+)?$/.test(ax[i]);
    const bn = /^\d+(?:\.\d+)?$/.test(bx[i]);
    if (an && bn) {
      const diff = Number(ax[i]) - Number(bx[i]);
      if (diff !== 0) return diff;
    } else {
      const diff = ax[i].localeCompare(bx[i], "zh-Hans-CN", { sensitivity: "base", numeric: true });
      if (diff !== 0) return diff;
    }
  }
  return 0;
}

export function compareChapters(a: ChapterRecord, b: ChapterRecord): number {
  return naturalCompare(a.path, b.path);
}

export function hasCompleteOrder(chapters: ChapterRecord[]): boolean {
  if (chapters.length === 0) return false;
  const values = chapters.map((c) => c.order);
  if (values.some((n) => typeof n !== "number" || !Number.isFinite(n))) return false;
  return new Set(values).size === values.length;
}

export function sortChapters(chapters: ChapterRecord[]): ChapterRecord[] {
  const copy = [...chapters];
  if (hasCompleteOrder(copy)) {
    return copy.sort((a, b) => (a.order! - b.order!) || compareChapters(a, b));
  }
  return copy.sort(compareChapters);
}

/** Return prose without its YAML region, preserving all Markdown syntax.
 * An opening `---` may be a horizontal rule or prose, not YAML. Preserve the
 * entire text unless the metadata parses as a safe key/value map. */
export function manuscriptBody(raw: string): string {
  try {
    const candidate = splitDocument(raw);
    if (candidate.frontmatter !== null) {
      parseFrontmatter(raw);
      return candidate.body;
    }
  } catch {
    // Preserve an ambiguous opening horizontal rule and unparsed source.
  }
  return raw;
}

/** Remove scaffolding from prose while retaining ordinary Markdown. */
export function extractBody(raw: string): string {
  return normalizeProse(manuscriptBody(raw));
}

function stripAuthorCallouts(body: string): string {
  // 只有出现作者 callout 标记或 CRLF 时才需要逐行处理；普通正文直接返回，避免逐行 split/join。
  if (!body.includes(">") && !body.includes("\r")) return body;
  const lines = body.split(/\r?\n/);
  let authorBlock = false;
  return lines.filter((line) => {
    const quote = /^\s{0,3}>/;
    if (quote.test(line)) {
      const header = /^\s{0,3}>\s*\[\!([^\]]+)\][ \t]*(.*)$/i.exec(line);
      if (header) {
        const type = header[1].trim().toLowerCase();
        const title = header[2].trim();
        const explicit = /author|writing|draft|outline|todo|fixme|danger|example|bug|failure|warning|作者|写作|备忘|大纲|待办|修订|构思|批注|备注/i.test(type)
          || (/note|tip|question|abstract|info/i.test(type) && /作者|写作|备忘|大纲|待办|修订|批注|备注|author|writing|outline|todo/i.test(title));
        authorBlock = explicit;
        return !authorBlock;
      }
      return !authorBlock;
    }
    if (authorBlock) {
      if (!line.trim()) {
        authorBlock = false;
        return true;
      }
      // A block-level structure can terminate a block quote without a blank
      // line in CommonMark. Never consume such manuscript content.
      if (/^\s{0,3}(?:#{1,6}[ \t]|```|~~~|(?:[-*+]|\d+[.)])[ \t]|(?:---|\*\*\*|___)\s*$)/.test(line)) {
        authorBlock = false;
        return true;
      }
      return false;
    }
    return true;
  }).join("\n");
}

const EMBEDDED_MEDIA_EXTENSIONS = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp", "tif", "tiff", "ico",
  "mp3", "wav", "m4a", "ogg", "flac", "mp4", "webm", "mov", "mkv", "pdf",
]);

export function maskNonProseExamples(body: string): string {
  if (
    !body.includes("```") && !body.includes("~~~") && !body.includes("`")
    && !body.includes("%%") && !body.includes("<!--")
  ) return body;
  return body
    .replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, (match) => " ".repeat(match.length))
    .replace(/`[^`\n]+`/g, (match) => " ".repeat(match.length))
    .replace(/%%[\s\S]*?%%/g, (match) => " ".repeat(match.length))
    .replace(/<!--[\s\S]*?-->/g, (match) => " ".repeat(match.length));
}

export interface NoteEmbed {
  target: string;
  media: boolean;
}

export function proseEmbeds(raw: string): NoteEmbed[] {
  const body = maskNonProseExamples(manuscriptBody(raw));
  const embeds = new Map<string, NoteEmbed>();
  for (const match of body.matchAll(/!\[\[([^\]]+)\]\]/g)) {
    const target = match[1].split("|")[0].trim();
    if (!target) continue;
    const destination = target.split("#")[0].trim();
    const extension = destination.split(".").pop()?.toLowerCase() ?? "";
    embeds.set(target, { target, media: EMBEDDED_MEDIA_EXTENSIONS.has(extension) });
  }
  return [...embeds.values()];
}

export function unsafeNoteEmbeds(raw: string): string[] {
  return proseEmbeds(raw).filter((embed) => !embed.media).map((embed) => embed.target);
}

function stripMarkdownImages(body: string): string {
  const hasImages = body.includes("![");
  const hasReferenceLinks = body.includes("][");
  if (!hasImages && !hasReferenceLinks) return body;
  const protectedRanges: Array<[number, number]> = [];
  for (const match of body.matchAll(/```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`|%%[\s\S]*?%%|<!--[\s\S]*?-->/g)) {
    if (match.index !== undefined) protectedRanges.push([match.index, match.index + match[0].length]);
  }
  const isProtected = (index: number) => protectedRanges.some(([start, end]) => index >= start && index < end);
  const removedImageReferences = new Set<string>();
  let output = "";
  if (hasImages) {
    for (let i = 0; i < body.length; i++) {
      if (isProtected(i) || body[i] !== "!" || body[i + 1] !== "[") { output += body[i]; continue; }
      const labelEnd = body.indexOf("]", i + 2);
      if (labelEnd < 0) { output += body[i]; continue; }
      let end = -1;
      if (body[labelEnd + 1] === "(") {
        let depth = 1;
        let angle = false;
        for (let j = labelEnd + 2; j < body.length; j++) {
          const char = body[j];
          if (char === "<") angle = true;
          else if (char === ">") angle = false;
          else if (!angle && char === "(") depth++;
          else if (!angle && char === ")" && --depth === 0) { end = j + 1; break; }
        }
      } else if (body[labelEnd + 1] === "[") {
        const refEnd = body.indexOf("]", labelEnd + 2);
        if (refEnd >= 0) {
          end = refEnd + 1;
          removedImageReferences.add(body.slice(labelEnd + 2, refEnd).trim().toLowerCase());
        }
      }
      if (end < 0) { output += body[i]; continue; }
      i = end - 1;
    }
  } else {
    output = body;
  }
  output = output.replace(/(?<!!)\[([^\]]+)\]\[[^\]]*\]/g, "$1");
  if (!removedImageReferences.size) return output;
  // Remove only definitions consumed by removed reference images. Ordinary
  // reference-link definitions stay valid after the conversion above.
  return output.replace(/^\s{0,3}\[([^\]]+)\]:[^\n]*(?:\n(?:[ \t]+[^\n]*))?/gm, (definition, id: string) =>
    removedImageReferences.has(id.trim().toLowerCase()) ? "" : definition);
}

function normalizeProse(body: string): string {
  const code: string[] = [];
  const unprotected = stripAuthorCallouts(body);
  let marker = "\uE000MOXUCODE";
  const hasCode = unprotected.includes("```") || unprotected.includes("~~~") || unprotected.includes("`");
  const tokenFor = (index: number) => `${marker}${index}\uE001`;
  let protectedBody = unprotected;
  if (hasCode) {
    while (unprotected.includes(marker)) marker += "X";
    protectedBody = unprotected.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`/g, (match) => {
      const token = tokenFor(code.length);
      code.push(match);
      return token;
    });
  }
  let output = stripMarkdownImages(protectedBody);
  if (output.includes("^")) {
    output = output
      .replace(/^\s*\^[a-zA-Z0-9-]+\s*$/gm, "")
      .replace(/[ \t]+\^[a-zA-Z0-9-]+\s*$/gm, "");
  }
  if (output.includes("%%")) output = output.replace(/%%[\s\S]*?%%/g, "");
  if (output.includes("<!--")) output = output.replace(/<!--[\s\S]*?-->/g, "");
  if (output.includes("![[")) {
    output = output.replace(/!\[\[[^\]]+\]\]/g, (embed) => {
      const destination = embed.slice(3, -2).split("|")[0].split("#")[0].trim();
      const extension = destination.split(".").pop()?.toLowerCase() ?? "";
      return EMBEDDED_MEDIA_EXTENSIONS.has(extension) ? "" : embed;
    });
  }
  if (output.includes("[[")) {
    output = output.replace(/\[\[([^\]]+)\]\]/g, (_match, target: string) => {
      const [destination, alias] = target.split("|");
      if (alias !== undefined) return alias;
      return destination.split("#")[0].split("/").pop() ?? destination;
    });
  }
  if (output.includes("](")) output = output.replace(/(?<!!)\[([^\]]+)\]\((?:[^)]+)\)/g, "$1");
  if (output.includes("\r")) output = output.replace(/\r\n?/g, "\n");
  if (output.includes(" \n") || output.includes("\t\n")) output = output.replace(/[ \t]+\n/g, "\n");
  if (output.includes("\n\n\n")) output = output.replace(/\n{3,}/g, "\n\n");
  output = output.trim();
  for (let i = 0; i < code.length; i++) output = output.replace(tokenFor(i), () => code[i]);
  return output.replace(/\r\n?/g, "\n");
}

function narrativeSourceFromManuscript(body: string): string {
  let source = normalizeProse(body);
  if (source.includes("#")) source = source.replace(/^#{1,6}[ \t]+.*$/gm, "");
  if (source.includes("```")) source = source.replace(/```[\s\S]*?```/g, "");
  if (source.includes("~~~")) source = source.replace(/~~~[\s\S]*?~~~/g, "");
  if (source.includes("`")) source = source.replace(/`[^`\n]+`/g, "");
  if (source.includes(">")) source = source.replace(/^>+\s?/gm, "");
  return source;
}

/** 连续匹配 + 按 Unicode 码点计数：与逐字符 match(...).length 结果一致，减少数组分配。 */
function countUnicodeRuns(source: string, pattern: RegExp): number {
  const runs = source.match(pattern);
  if (!runs) return 0;
  let total = 0;
  for (const run of runs) {
    for (let i = 0; i < run.length; i += 1) {
      const code = run.charCodeAt(i);
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < run.length) i += 1;
      total += 1;
    }
  }
  return total;
}

const HAN_RUN_PATTERN = /\p{Script=Han}+/gu;
const LETTER_OR_NUMBER_RUN_PATTERN = /[\p{Letter}\p{Number}]+/gu;
const LATIN_WORD_PATTERN = /[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g;
const HAS_LATIN_WORD = /[A-Za-z0-9]/;

/**
 * 对已经过 manuscriptBody 处理的正文计数；供快照读取在已完成 YAML 校验后
 * 复用同一份正文，避免为统计字数重复切分/解析原文。输出与 countWords 一致。
 */
export function countWordsFromManuscript(body: string, mode: "mixed" | "characters" = "mixed"): number {
  const source = narrativeSourceFromManuscript(body);
  if (mode === "characters") {
    return countUnicodeRuns(source, LETTER_OR_NUMBER_RUN_PATTERN);
  }
  const han = countUnicodeRuns(source, HAN_RUN_PATTERN);
  const latin = HAS_LATIN_WORD.test(source) ? source.match(LATIN_WORD_PATTERN)?.length ?? 0 : 0;
  return han + latin;
}

export function countWords(raw: string, mode: "mixed" | "characters" = "mixed"): number {
  return countWordsFromManuscript(manuscriptBody(raw), mode);
}

export function wikilinkTarget(rawTarget: string): string {
  const target = rawTarget.split("|")[0].trim();
  return target.split("#")[0].split("/").pop()?.trim() ?? "";
}

export function extractWikilinks(raw: string): string[] {
  const links = new Set<string>();
  const pattern = /!?\[\[([^\]]+)\]\]/g;
  for (const match of raw.matchAll(pattern)) {
    if (match[0].startsWith("!")) continue;
    const target = wikilinkTarget(match[1]);
    if (target) links.add(target);
  }
  return [...links];
}

export function plainTitle(path: string): string {
  return path.split("/").pop()?.replace(/\.md$/i, "") ?? path;
}
