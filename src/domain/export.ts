import { extractBody, proseEmbeds, unsafeNoteEmbeds } from "./manuscript";
import type { ChapterRecord, VaultIssue } from "./types";

export type EmbedResolver = (sourcePath: string, target: string) => boolean;

export function assertExportable(chapters: ChapterRecord[], invalid: VaultIssue[], resolveEmbed?: EmbedResolver): void {
  const unreadable = chapters.filter((chapter) => chapter.readError);
  if (unreadable.length || invalid.length) {
    const names = [...unreadable.map((c) => c.title), ...invalid.map((i) => i.path)].join("、");
    throw new Error(`以下章节无法安全读取/解析，已阻止导出，请先修复：${names}`);
  }
  const embeddedNotes = chapters.flatMap((chapter) => {
    const embeds = unsafeNoteEmbeds(chapter.body ?? "");
    return embeds.length ? [`${chapter.title}（${embeds.join("、")}）`] : [];
  });
  if (embeddedNotes.length) {
    throw new Error(`以下章节含无法确认的笔记/片段嵌入；为避免静默丢失正文，已阻止导出。请改为普通引用或先展开嵌入：${embeddedNotes.join("；")}`);
  }
  const missingMedia = resolveEmbed ? chapters.flatMap((chapter) => {
    const missing = proseEmbeds(chapter.body ?? "")
      .filter((embed) => embed.media && !resolveEmbed(chapter.path, embed.target))
      .map((embed) => embed.target);
    return missing.length ? [`${chapter.title}（${missing.join("、")}）`] : [];
  }) : [];
  if (missingMedia.length) {
    throw new Error(`以下章节的图片/媒体嵌入找不到实际附件；为避免导出后静默缺图，已阻止导出。请恢复附件、修正链接，或先移除该嵌入：${missingMedia.join("；")}`);
  }
  // `outlined` is only a status. Emptiness is based on the actual cleaned
  // export payload, so code/list prose is not mistaken for an empty chapter.
  const empty = chapters.filter((chapter) => !exportChapterBody(chapter));
  if (empty.length) {
    throw new Error(`以下章节没有可导出的正文（可能只有标题、章纲或作者备注），已阻止导出：${empty.map((c) => c.title).join("、")}`);
  }
}

function exportChapterBody(chapter: ChapterRecord): string {
  const clean = extractBody(chapter.body ?? "");
  return chapterHeading(chapter, clean).body.trim();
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
    const { heading, body } = chapterHeading(chapter, extractBody(chapter.body ?? ""));
    if (!body.trim()) throw new Error(`《${chapter.title}》清理后没有可导出的正文；已停止生成，未创建导出文件。`);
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

export interface ExportPreviewChapter {
  path: string;
  title: string;
  /** 与章节列表同一口径的当前字数，供预览核对，不重新计算不同口径。 */
  wordCount: number;
}

export interface ExportPreviewSample {
  title: string;
  /** 清理后的正文前 N 字；保留换行，不渲染 Markdown。 */
  text: string;
}

export interface ExportPreview {
  chapters: ExportPreviewChapter[];
  totalWords: number;
  samples: ExportPreviewSample[];
}

/** 导出前只读摘要：章节清单、合计字数与前几章片段。 */
export function buildExportPreview(
  chapters: ReadonlyArray<ChapterRecord>,
  options: { sampleCount?: number; sampleLength?: number } = {},
): ExportPreview {
  const sampleCount = Math.max(0, options.sampleCount ?? 3);
  const sampleLength = Math.max(0, options.sampleLength ?? 200);
  const list = chapters.map((chapter) => ({
    path: chapter.path,
    title: chapter.title,
    wordCount: Math.max(0, Math.round(chapter.wordCount || 0)),
  }));
  const samples = chapters.slice(0, sampleCount).map((chapter) => {
    const cleaned = extractBody(chapter.body ?? "").replace(/\n{3,}/g, "\n\n").trim();
    return {
      title: chapter.title,
      text: cleaned.length > sampleLength ? `${cleaned.slice(0, sampleLength)}…` : cleaned,
    };
  });
  return {
    chapters: list,
    totalWords: list.reduce((sum, chapter) => sum + chapter.wordCount, 0),
    samples,
  };
}
