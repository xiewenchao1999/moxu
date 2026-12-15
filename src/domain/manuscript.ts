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
  const protectedRanges: Array<[number, number]> = [];
  for (const match of body.matchAll(/```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`|%%[\s\S]*?%%|<!--[\s\S]*?-->/g)) {
    if (match.index !== undefined) protectedRanges.push([match.index, match.index + match[0].length]);
  }
  const isProtected = (index: number) => protectedRanges.some(([start, end]) => index >= start && index < end);
  const removedImageReferences = new Set<string>();
  let output = "";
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
  output = output.replace(/(?<!!)\[([^\]]+)\]\[[^\]]*\]/g, "$1");
  // Remove only definitions consumed by removed reference images. Ordinary
  // reference-link definitions stay valid after the conversion above.
  return output.replace(/^\s{0,3}\[([^\]]+)\]:[^\n]*(?:\n(?:[ \t]+[^\n]*))?/gm, (definition, id: string) =>
    removedImageReferences.has(id.trim().toLowerCase()) ? "" : definition);
}

function normalizeProse(body: string): string {
  const code: string[] = [];
  const unprotected = stripAuthorCallouts(body);
  let marker = "\uE000MOXUCODE";
  while (unprotected.includes(marker)) marker += "X";
  const tokenFor = (index: number) => `${marker}${index}\uE001`;
  const protectedBody = unprotected.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`/g, (match) => {
    const token = tokenFor(code.length);
    code.push(match);
    return token;
  });
  let output = stripMarkdownImages(protectedBody)
    .replace(/^\s*\^[a-zA-Z0-9-]+\s*$/gm, "")
    .replace(/[ \t]+\^[a-zA-Z0-9-]+\s*$/gm, "")
    .replace(/%%[\s\S]*?%%/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/!\[\[[^\]]+\]\]/g, (embed) => {
      const destination = embed.slice(3, -2).split("|")[0].split("#")[0].trim();
      const extension = destination.split(".").pop()?.toLowerCase() ?? "";
      return EMBEDDED_MEDIA_EXTENSIONS.has(extension) ? "" : embed;
    })
    .replace(/\[\[([^\]]+)\]\]/g, (_match, target: string) => {
      const [destination, alias] = target.split("|");
      if (alias !== undefined) return alias;
      return destination.split("#")[0].split("/").pop() ?? destination;
    })
    .replace(/(?<!!)\[([^\]]+)\]\((?:[^)]+)\)/g, "$1")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  for (let i = 0; i < code.length; i++) output = output.replace(tokenFor(i), () => code[i]);
  return output.replace(/\r\n?/g, "\n");
}

function narrativeSource(raw: string): string {
  return extractBody(raw)
    .replace(/^#{1,6}[ \t]+.*$/gm, "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/~~~[\s\S]*?~~~/g, "")
    .replace(/`[^`\n]+`/g, "")
    .replace(/^>+\s?/gm, "");
}

export function countWords(raw: string, mode: "mixed" | "characters" = "mixed"): number {
  const source = narrativeSource(raw);
  if (mode === "characters") {
    return (source.match(/[\p{Letter}\p{Number}]/gu) ?? []).length;
  }
  const han = source.match(/\p{Script=Han}/gu)?.length ?? 0;
  const latin = source.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g)?.length ?? 0;
  return han + latin;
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
