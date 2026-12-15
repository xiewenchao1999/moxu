/**
 * FR-26：变化记录的字面字段检索。
 * 不搜索自由正文、未知 YAML 或 prior；多个词按 AND，每词可落在不同字段。
 */

import { plainTitle } from "./manuscript";
import type { ChangeRecord } from "./changes";
import type { ChapterRecord, EntityRecord } from "./types";

export type ChangeSearchField =
  | "title"
  | "pressure"
  | "options"
  | "plan"
  | "choice"
  | "inaction"
  | "action"
  | "consequence"
  | "cost"
  | "after"
  | "evidence"
  | "chapterTitle"
  | "characterName";

export const CHANGE_SEARCH_TEXT_FIELDS: readonly ChangeSearchField[] = [
  "title", "pressure", "options", "plan", "choice", "inaction", "action",
  "consequence", "cost", "after", "evidence", "chapterTitle", "characterName",
];

export interface ChangeSearchMatch {
  field: ChangeSearchField;
  /** 字段中文标签，供结果行标明命中位置。 */
  label: string;
  /** 命中的字面片段；来源章/人物名标记为元数据。 */
  snippet: string;
  metadata: boolean;
}

export interface ChangeSearchResult {
  change: ChangeRecord;
  matches: ChangeSearchMatch[];
}

export interface ChangeSearchOptions {
  query?: string;
  characterPath?: string;
  status?: "planned" | "actual" | "all" | string;
  chapterPath?: string;
  /** 选定具体字段后，所有词都必须同时落在该字段；缺省为可跨字段 AND。 */
  field?: ChangeSearchField;
}

export interface ChangeSearchPage {
  items: ChangeSearchResult[];
  /** 筛选后的总记录数，不是当前页长度。 */
  total: number;
  offset: number;
  limit: number;
  hasMore: boolean;
  nextOffset?: number;
}

const FIELD_LABELS: Record<ChangeSearchField, string> = {
  title: "标题",
  pressure: "压力",
  options: "选项",
  plan: "计划",
  choice: "选择",
  inaction: "不行动",
  action: "行动",
  consequence: "后果",
  cost: "代价",
  after: "之后",
  evidence: "证据",
  chapterTitle: "来源章",
  characterName: "人物",
};

function normalizeQuery(query: string): string[] {
  return query.normalize("NFC").trim().toLocaleLowerCase("zh-CN").split(/\s+/u).filter(Boolean);
}

function normalizeText(value: string): string {
  return value.normalize("NFC").toLocaleLowerCase("zh-CN");
}

function snippetAround(text: string, rawQuery: string, max = 72): string {
  const index = normalizeText(text).indexOf(normalizeText(rawQuery));
  if (index < 0) return text.trim().slice(0, max);
  const start = Math.max(0, index - 18);
  const end = Math.min(text.length, index + rawQuery.length + 30);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
}

function pathMatches(reference: string | undefined, path: string): boolean {
  if (!reference) return false;
  const clean = (value: string) => value
    .replace(/^missing:/, "")
    .replace(/^ambiguous:/, "")
    .replace(/^\[\[|\]\]$/g, "")
    .split("|")[0].split("#")[0]
    .replace(/\.md$/i, "");
  const a = clean(reference);
  const b = clean(path);
  return a === b || a === b.replace(/\.md$/i, "") || (!a.includes("/") && a === b.split("/").pop()?.replace(/\.md$/i, ""));
}

function valuesFor(
  change: ChangeRecord,
  chaptersByPath: ReadonlyMap<string, ChapterRecord>,
  entitiesByPath: ReadonlyMap<string, EntityRecord>,
): Array<{ field: ChangeSearchField; value: string; metadata: boolean }> {
  const values: Array<{ field: ChangeSearchField; value: string; metadata: boolean }> = [];
  for (const field of CHANGE_SEARCH_TEXT_FIELDS) {
    if (field === "chapterTitle" || field === "characterName") continue;
    const value = change[field];
    if (typeof value === "string" && value.trim()) values.push({ field, value, metadata: false });
  }
  const chapterResolved = change.relationOrigins?.chapter?.find((origin) => origin.resolved)?.resolved
    ?? (change.chapter && !change.chapter.startsWith("missing:") && !change.chapter.startsWith("ambiguous:")
      ? change.chapter
      : undefined);
  const chapter = chapterResolved ? chaptersByPath.get(chapterResolved) : undefined;
  if (chapter) {
    values.push({ field: "chapterTitle", value: chapter.title, metadata: true });
  } else if (change.chapter && !change.chapter.startsWith("missing:") && !change.chapter.startsWith("ambiguous:")) {
    // 快照缺少章记录时，路径 basename 仍是当前已登记的来源元数据；不读取正文。
    values.push({ field: "chapterTitle", value: plainTitle(change.chapter), metadata: true });
  }
  const characterRefs = change.relationOrigins?.characters?.length
    ? change.relationOrigins.characters.map((origin) => origin.resolved ?? origin.raw)
    : change.characters;
  for (const reference of characterRefs) {
    const entity = entitiesByPath.get(reference);
    values.push({
      field: "characterName",
      value: entity?.title ?? plainTitle(reference.replace(/^missing:|^ambiguous:/, "")),
      metadata: true,
    });
  }
  return values;
}

/** 执行筛选与 AND 检索；空查询不创建命中片段，由调用方恢复原列表。 */
export function searchChanges(
  changes: readonly ChangeRecord[],
  chapters: readonly ChapterRecord[] = [],
  entities: readonly EntityRecord[] = [],
  options: ChangeSearchOptions = {},
): ChangeSearchResult[] {
  const terms = normalizeQuery(options.query ?? "");
  const chaptersByPath = new Map(chapters.map((chapter) => [chapter.path, chapter]));
  const entitiesByPath = new Map(entities.map((entity) => [entity.path, entity]));
  const results: ChangeSearchResult[] = [];
  const preserveInputOrder = terms.length === 0;

  for (const change of changes) {
    if (options.characterPath && !change.characters.some((value) => pathMatches(value, options.characterPath!))) continue;
    if (options.chapterPath && !pathMatches(change.chapter, options.chapterPath)) continue;
    if (options.status && options.status !== "all" && change.status !== options.status) continue;

    const fields = valuesFor(change, chaptersByPath, entitiesByPath);
    if (!terms.length) {
      results.push({ change, matches: [] });
      continue;
    }
    const scopedFields = options.field ? fields.filter((item) => item.field === options.field) : fields;
    const searchable = scopedFields.map((item) => ({ ...item, normalized: normalizeText(item.value) }));
    const matchedTermsByField = new Map<ChangeSearchField, Set<string>>();
    let allTermsMatch = true;
    for (const term of terms) {
      const hits = searchable.filter((item) => item.normalized.includes(term));
      if (!hits.length) {
        allTermsMatch = false;
        break;
      }
      for (const hit of hits) {
        const termsForField = matchedTermsByField.get(hit.field) ?? new Set<string>();
        termsForField.add(term);
        matchedTermsByField.set(hit.field, termsForField);
      }
    }
    if (!allTermsMatch) continue;

    const matches: ChangeSearchMatch[] = [];
    for (const field of CHANGE_SEARCH_TEXT_FIELDS) {
      const matchedTerms = matchedTermsByField.get(field);
      if (!matchedTerms?.size) continue;
      const source = fields.find((item) => item.field === field);
      if (!source) continue;
      matches.push({
        field,
        label: FIELD_LABELS[field],
        snippet: snippetAround(source.value, [...matchedTerms][0]),
        metadata: source.metadata,
      });
    }
    results.push({ change, matches });
  }

  if (preserveInputOrder) return results;
  return results.sort((a, b) =>
    b.change.mtime - a.change.mtime
    || a.change.title.localeCompare(b.change.title, "zh-CN")
    || a.change.path.localeCompare(b.change.path));
}

/** 稳定偏移分页只用于已排序的筛选结果；下一页仍需使用同一次快照/查询。 */
export function paginateChangeResults(
  results: readonly ChangeSearchResult[],
  offset = 0,
  limit = 200,
): ChangeSearchPage {
  const safeOffset = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0;
  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : 200;
  const items = results.slice(safeOffset, safeOffset + safeLimit);
  const nextOffset = safeOffset + items.length;
  const hasMore = nextOffset < results.length;
  return {
    items,
    total: results.length,
    offset: safeOffset,
    limit: safeLimit,
    hasMore,
    nextOffset: hasMore ? nextOffset : undefined,
  };
}
