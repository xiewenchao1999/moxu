import { parseFrontmatter, splitDocument } from "./frontmatter";
import type { ChapterRecord } from "./types";

export function naturalCompare(a: string, b: string): number {
  const ax = a.split(/(\d+(?:\.\d+)?)/g).filter(Boolean);
  const bx = b.split(/(\d+(?:\.\d+)?)/g).filter(Boolean);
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

function normalizeProse(body: string): string {
  return stripAuthorCallouts(body)
    .replace(/^\s*\^[a-zA-Z0-9-]+\s*$/gm, "")
    .replace(/[ \t]+\^[a-zA-Z0-9-]+\s*$/gm, "")
    .replace(/%%[\s\S]*?%%/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/!\[\[[^\]]+\]\]/g, "")
    .replace(/\[\[([^\]]+)\]\]/g, (_match, target: string) => {
      const [destination, alias] = target.split("|");
      if (alias !== undefined) return alias;
      return destination.split("#")[0].split("/").pop() ?? destination;
    })
    .replace(/\[([^\]]+)\]\((?:[^)]+)\)/g, "$1")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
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
