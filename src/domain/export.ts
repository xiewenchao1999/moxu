import { extractBody } from "./manuscript";
import type { ChapterRecord, VaultIssue } from "./types";

export function assertExportable(chapters: ChapterRecord[], invalid: VaultIssue[]): void {
  const unreadable = chapters.filter((chapter) => chapter.readError);
  if (unreadable.length || invalid.length) {
    const names = [...unreadable.map((c) => c.title), ...invalid.map((i) => i.path)].join("、");
    throw new Error(`以下章节无法安全读取/解析，已阻止导出，请先修复：${names}`);
  }
  // `outlined` is a planning state, not proof that prose is absent. Only an
  // actual zero-word chapter blocks export; a drafted scene may keep the
  // outlined status until the writer changes it manually.
  const empty = chapters.filter((chapter) => chapter.wordCount === 0);
  if (empty.length) {
    throw new Error(`以下章节没有可导出的正文（可能只有标题、章纲或作者备注），已阻止导出：${empty.map((c) => c.title).join("、")}`);
  }
}

export interface ExportOptions {
  bookTitle: string;
  insertBookTitle: boolean;
}

function chapterHeading(chapter: ChapterRecord, body: string): { heading: string; body: string } {
  const firstHeading = /^#[\t ]+(.+?)[\t ]*#*\s*(?:\n|$)/.exec(body);
  if (firstHeading) {
    return { heading: `## ${firstHeading[1].trim()}`, body: body.slice(firstHeading[0].length).trim() };
  }
  return { heading: `## ${chapter.title}`, body };
}

export function compileManuscript(chapters: ChapterRecord[], options: ExportOptions): string {
  const parts: string[] = [];
  if (options.insertBookTitle && options.bookTitle.trim()) {
    parts.push(`# ${options.bookTitle.trim()}`);
  }

  for (const chapter of chapters) {
    const rawBody = chapter.body || "";
    const clean = extractBody(rawBody);
    const { heading, body } = chapterHeading(chapter, clean);
    parts.push(`${heading}\n\n${body}`.trim());
  }
  return parts.join("\n\n") + "\n";
}

export function safeFileName(name: string): string {
  return name
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/[\u0000-\u001f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "")
    .slice(0, 120) || "未命名";
}

export function uniquePath(folder: string, base: string, extension: string, exists: (path: string) => boolean): string {
  const prefix = folder ? `${folder.replace(/\/$/, "")}/` : "";
  let candidate = `${prefix}${base}${extension}`;
  let index = 2;
  while (exists(candidate)) {
    candidate = `${prefix}${base}-${index}${extension}`;
    index++;
  }
  return candidate;
}
