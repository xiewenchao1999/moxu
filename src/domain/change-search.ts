/**
 * FR-26：变化记录的字面字段检索。
 * 不搜索自由正文、未知 YAML 或 prior；多个词按 AND，每词可落在不同字段。
 */

import { plainTitle } from "./manuscript";
import type { ChangeRecord } from "./changes";
import type { ChapterRecord, EntityRecord } from "./types";
import { FingerprintBuilder } from "./content-fingerprint";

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

interface PreparedChangeField {
  field: ChangeSearchField;
  value: string;
  normalized: string;
  metadata: boolean;
}

interface PreparedChangeEntry {
  fingerprint: string;
  contextFingerprint: string;
  change: ChangeRecord;
  fields: PreparedChangeField[];
}

export interface ChangeSearchCacheStats {
  hits: number;
  misses: number;
  rebuiltEntries: number;
  reusedEntries: number;
}

let preparedChangeCache = new Map<string, PreparedChangeEntry>();
let changeSearchStats: ChangeSearchCacheStats = { hits: 0, misses: 0, rebuiltEntries: 0, reusedEntries: 0 };

export function changeSearchCacheStats(): ChangeSearchCacheStats {
  return { ...changeSearchStats };
}

export function resetChangeSearchCache(): void {
  preparedChangeCache = new Map();
  changeSearchStats = { hits: 0, misses: 0, rebuiltEntries: 0, reusedEntries: 0 };
}

function changeFingerprint(change: ChangeRecord): string {
  const builder = new FingerprintBuilder();
  for (const field of CHANGE_SEARCH_TEXT_FIELDS) {
    if (field === "chapterTitle" || field === "characterName") continue;
    builder.add(change[field] ?? null);
  }
  builder
    .add(change.path)
    .add(change.status)
    .add(change.chapter ?? null)
    .add(change.characters ?? [])
    .add(change.prior ?? [])
    .add(change.mtime)
    .add(change.relationOrigins ?? null);
  return builder.digest();
}

function changeContextFingerprint(
  change: ChangeRecord,
  chaptersByPath: ReadonlyMap<string, ChapterRecord>,
  entitiesByPath: ReadonlyMap<string, EntityRecord>,
): string {
  const builder = new FingerprintBuilder();
  const chapterResolved = change.relationOrigins?.chapter?.find((origin) => origin.resolved)?.resolved
    ?? (change.chapter && !change.chapter.startsWith("missing:") && !change.chapter.startsWith("ambiguous:")
      ? change.chapter
      : undefined);
  const chapter = chapterResolved ? chaptersByPath.get(chapterResolved) : undefined;
  if (chapter) {
    builder.add("chapter").add(chapter.title);
  } else if (change.chapter && !change.chapter.startsWith("missing:") && !change.chapter.startsWith("ambiguous:")) {
    builder.add("chapterPath").add(plainTitle(change.chapter));
  } else {
    builder.add("chapterNone");
  }
  const characterRefs = change.relationOrigins?.characters?.length
    ? change.relationOrigins.characters.map((origin) => origin.resolved ?? origin.raw)
    : change.characters;
  for (const reference of characterRefs) {
    const entity = entitiesByPath.get(reference);
    builder
      .add(reference)
      .add(entity?.title ?? plainTitle(reference.replace(/^missing:|^ambiguous:/, "")));
  }
  return builder.digest();
}

function prepareChangeEntries(
  changes: readonly ChangeRecord[],
  chapters: readonly ChapterRecord[],
  entities: readonly EntityRecord[],
): PreparedChangeEntry[] {
  const chaptersByPath = new Map(chapters.map((chapter) => [chapter.path, chapter]));
  const entitiesByPath = new Map(entities.map((entity) => [entity.path, entity]));
  const nextCache = new Map<string, PreparedChangeEntry>();
  const prepared: PreparedChangeEntry[] = [];
  const occurrences = new Map<string, number>();
  for (const change of changes) {
    const occurrence = occurrences.get(change.path) ?? 0;
    occurrences.set(change.path, occurrence + 1);
    const cacheKey = `${change.path}#${occurrence}`;
    const fingerprint = changeFingerprint(change);
    const contextFingerprint = changeContextFingerprint(change, chaptersByPath, entitiesByPath);
    const cached = preparedChangeCache.get(cacheKey);
    let fields: PreparedChangeField[];
    if (cached && cached.fingerprint === fingerprint && cached.contextFingerprint === contextFingerprint) {
      fields = cached.fields;
      changeSearchStats.hits += 1;
      changeSearchStats.reusedEntries += 1;
    } else {
      fields = valuesFor(change, chaptersByPath, entitiesByPath).map((item) => ({
        ...item,
        normalized: normalizeText(item.value),
      }));
      changeSearchStats.misses += 1;
      changeSearchStats.rebuiltEntries += 1;
    }
    const entry: PreparedChangeEntry = { fingerprint, contextFingerprint, change, fields };
    nextCache.set(cacheKey, entry);
    prepared.push(entry);
  }
  preparedChangeCache = nextCache;
  return prepared;
}

/** 执行筛选与 AND 检索；空查询不创建命中片段，由调用方恢复原列表。 */
export function searchChanges(
  changes: readonly ChangeRecord[],
  chapters: readonly ChapterRecord[] = [],
  entities: readonly EntityRecord[] = [],
  options: ChangeSearchOptions = {},
): ChangeSearchResult[] {
  const terms = normalizeQuery(options.query ?? "");
  const prepared = prepareChangeEntries(changes, chapters, entities);
  const results: ChangeSearchResult[] = [];
  const preserveInputOrder = terms.length === 0;

  for (const entry of prepared) {
    const change = entry.change;
    if (options.characterPath && !change.characters.some((value) => pathMatches(value, options.characterPath!))) continue;
    if (options.chapterPath && !pathMatches(change.chapter, options.chapterPath)) continue;
    if (options.status && options.status !== "all" && change.status !== options.status) continue;

    if (!terms.length) {
      results.push({ change, matches: [] });
      continue;
    }
    const scopedFields = options.field ? entry.fields.filter((item) => item.field === options.field) : entry.fields;
    const matchedTermsByField = new Map<ChangeSearchField, Set<string>>();
    let allTermsMatch = true;
    for (const term of terms) {
      let hasHit = false;
      for (const item of scopedFields) {
        if (!item.normalized.includes(term)) continue;
        hasHit = true;
        const termsForField = matchedTermsByField.get(item.field) ?? new Set<string>();
        termsForField.add(term);
        matchedTermsByField.set(item.field, termsForField);
      }
      if (!hasHit) {
        allTermsMatch = false;
        break;
      }
    }
    if (!allTermsMatch) continue;

    const matches: ChangeSearchMatch[] = [];
    for (const field of CHANGE_SEARCH_TEXT_FIELDS) {
      const matchedTerms = matchedTermsByField.get(field);
      if (!matchedTerms?.size) continue;
      const source = entry.fields.find((item) => item.field === field);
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
