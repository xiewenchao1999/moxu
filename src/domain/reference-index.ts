/**
 * FR-26：章节/变化到实体的只读显式引用反向索引。
 *
 * 只收录章节 pov/characters/location、正文已解析 wikilink 和变化 characters。
 * 裸名、伏笔/卷/其他设定反向链接、prior 下游传递均不在这里推断。
 */

import type { ChangeRecord } from "./changes";
import type { ChapterRecord, EntityRecord, ForeshadowRecord, ArcRecord } from "./types";
import { splitDocument } from "./frontmatter";
import { maskComments, maskFencedCode, maskInlineCode } from "./text-scan";
import type { VaultSnapshot } from "../vault/repository";
import { fingerprintFullSource } from "./content-fingerprint";
import { signatureJson } from "./signature";

export type ReferenceReason = "pov" | "characters" | "location" | "body-link" | "change-character";

export interface ReferenceLocation {
  reason: ReferenceReason;
  /** 正文链接所在行；属性能定位时也使用原文件行号（若调用方提供）。 */
  line?: number;
}

export interface ReferenceEntry {
  recordType: "chapter" | "change";
  path: string;
  title: string;
  reasons: ReferenceReason[];
  locations: ReferenceLocation[];
  /** 变化记录解析到的来源章；无法解析时保留原值供界面说明。 */
  chapterPath?: string;
  chapterTitle?: string;
  chapterOrder?: number;
  /** 变化自身的原始 chapter 值（missing:/ambiguous: 等）。 */
  chapterReference?: string;
}

export type ReferenceFailureReason = "read-error" | "parse-error";

export interface ReferenceIncompleteRecord {
  path: string;
  title?: string;
  recordType: "chapter" | "change" | "entity" | "thread" | "arc" | "unknown";
  reason: ReferenceFailureReason;
  message: string;
}

export interface ReferenceLinkIssue {
  path: string;
  name: string;
  kind: "ambiguous" | "unresolved";
}

export interface ReferenceCoverage {
  /** 成功纳入索引的章节/变化记录数。 */
  includedRecords: number;
  /** 只统计应扫描但读取或 YAML 解析失败的记录。 */
  incompleteRecords: ReferenceIncompleteRecord[];
  /** 未识别旧笔记，单独展示，不计入 incompleteRecords。 */
  unrecognizedNotes: number;
  /** 首版主动不索引的来源类型/文件，不计入 incompleteRecords。 */
  outOfScope: {
    sourceTypes: string[];
    files: number;
  };
  linkIssues: ReferenceLinkIssue[];
}

export interface BuildReferenceIndexInput {
  chapters: readonly ChapterRecord[];
  changes: readonly ChangeRecord[];
  entities?: readonly EntityRecord[];
  coverage?: Partial<Pick<ReferenceCoverage, "unrecognizedNotes" | "outOfScope" | "linkIssues">> & {
    incompleteRecords?: readonly ReferenceIncompleteRecord[];
  };
}

export interface ReferenceIndex {
  entriesFor(entityPath: string): ReferenceEntry[];
  allEntries(): ReferenceEntry[];
  coverage: ReferenceCoverage;
}

function normalizePath(value: string): string {
  return value
    .trim()
    .replace(/^\[\[|\]\]$/g, "")
    .split("|")[0]
    .split("#")[0]
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\.md$/i, "");
}

function isUnresolved(value: string): boolean {
  return value.startsWith("missing:") || value.startsWith("ambiguous:");
}

function rawReference(value: string): string {
  const prefix = value.startsWith("missing:") ? "missing:" : value.startsWith("ambiguous:") ? "ambiguous:" : "";
  return prefix + normalizePath(value.slice(prefix.length));
}

function relationValues(record: {
  relationOrigins?: Record<string, Array<{ raw: string; resolved?: string }>>;
}, field: string, fallback: readonly string[]): string[] {
  const origins = record.relationOrigins?.[field];
  // 有安全来源映射时，Obsidian 的解析结果优先；原始短链/别名不再猜测一次。
  if (origins?.length) {
    return origins.map((origin) => origin.resolved ?? rawReference(origin.raw));
  }
  return [...fallback];
}

function compareEntries(a: ReferenceEntry, b: ReferenceEntry): number {
  if (a.recordType !== b.recordType) return a.recordType === "chapter" ? -1 : 1;
  if (a.recordType === "chapter" && b.recordType === "chapter") {
    const aKnown = typeof a.chapterOrder === "number" && Number.isFinite(a.chapterOrder);
    const bKnown = typeof b.chapterOrder === "number" && Number.isFinite(b.chapterOrder);
    if (aKnown !== bKnown) return aKnown ? -1 : 1;
    if (aKnown && bKnown && a.chapterOrder !== b.chapterOrder) return a.chapterOrder! - b.chapterOrder!;
  }
  return a.title.localeCompare(b.title, "zh-CN") || a.path.localeCompare(b.path);
}

interface EntityNames {
  byPath: Map<string, string>;
  shortOwners: Map<string, Set<string>>;
}

function buildEntityNames(entities: readonly EntityRecord[] | undefined): EntityNames {
  const byPath = new Map<string, string>();
  const shortOwners = new Map<string, Set<string>>();
  for (const entity of entities ?? []) {
    if (byPath.has(normalizePath(entity.path))) continue;
    byPath.set(normalizePath(entity.path), entity.path);
    // aliases 在扫描记录中保留原始名称；linkTarget 会进一步去掉链接/锚点。
    const names = [entity.path.split("/").pop()?.replace(/\.md$/i, "") ?? entity.path, ...(entity.aliases ?? [])];
    for (const name of new Set(names.map(normalizePath).filter(Boolean))) {
      const owners = shortOwners.get(name) ?? new Set<string>();
      owners.add(entity.path);
      shortOwners.set(name, owners);
    }
  }
  return { byPath, shortOwners };
}

function entityPathsForReference(reference: string, names: EntityNames): string[] {
  if (!reference || isUnresolved(reference)) return [];
  const normalized = normalizePath(reference);
  if (!normalized) return [];
  const resolved = names.byPath.get(normalized);
  if (resolved) return [resolved];
  if (normalized.includes("/")) return [];
  const owners = names.shortOwners.get(normalized);
  // 短名只有在当前作品实体清单中唯一时才作为确定性匹配；Obsidian 全库歧义
  // 已由 repository 标成 ambiguous:，此处绝不把同名候选归并到任一实体。
  return owners?.size === 1 ? [...owners] : [];
}

function addReason(entry: ReferenceEntry, reason: ReferenceReason, line?: number): void {
  if (!entry.reasons.includes(reason)) entry.reasons.push(reason);
  if (line === undefined) {
    if (!entry.locations.some((item) => item.reason === reason)) entry.locations.push({ reason });
    return;
  }
  if (!entry.locations.some((item) => item.reason === reason && item.line === line)) {
    entry.locations.push({ reason, line });
  }
}

const WIKILINK = /(?<!!)\[\[([^\]]+)\]\]/g;

function bodyLinkLinesByEntity(chapter: ChapterRecord, names: EntityNames): Map<string, number[]> {
  const ambiguous = new Set(chapter.ambiguousLinks ?? []);
  const result = new Map<string, number[]>();
  if (!chapter.body) return result;
  let body = chapter.body;
  let yamlLineOffset = 0;
  try {
    const doc = splitDocument(chapter.body);
    if (doc.frontmatter !== null) {
      yamlLineOffset = chapter.body.slice(0, doc.contentStart).split(/\r?\n/).length - 1;
      body = doc.body;
    }
  } catch {
    // 无效 YAML 已进入未完成清单；不能可靠区分正文边界时不猜正文链接。
    return result;
  }
  const masked = maskComments(maskInlineCode(maskFencedCode(body)));
  const lines = masked.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    for (const match of line.matchAll(WIKILINK)) {
      const destination = match[1].split("|")[0].split("#")[0].trim();
      if (!destination.includes("/") && ambiguous.has(destination.replace(/\.md$/i, ""))) continue;
      for (const entityPath of entityPathsForReference(destination, names)) {
        const locations = result.get(entityPath) ?? [];
        const originalLine = index + 1 + yamlLineOffset;
        if (locations.at(-1) !== originalLine) locations.push(originalLine);
        result.set(entityPath, locations);
      }
    }
  }
  return result;
}

interface ReferenceContribution {
  entityPath: string;
  key: string;
  entry: ReferenceEntry;
}

function createContributionCollector() {
  const drafts = new Map<string, { entityPath: string; key: string; entry: ReferenceEntry }>();
  const entryFor = (
    entityPath: string,
    key: string,
    base: Omit<ReferenceEntry, "reasons" | "locations">,
  ): ReferenceEntry => {
    const cacheKey = `${entityPath}\u0000${key}`;
    let draft = drafts.get(cacheKey);
    if (!draft) {
      draft = { entityPath, key, entry: { ...base, reasons: [], locations: [] } };
      drafts.set(cacheKey, draft);
    }
    return draft.entry;
  };
  const finish = (): ReferenceContribution[] => [...drafts.values()];
  return { entryFor, finish };
}

function chapterContributions(chapter: ChapterRecord, names: EntityNames): ReferenceContribution[] {
  if (chapter.readError || chapter.parseError) return [];
  const { entryFor, finish } = createContributionCollector();
  const relations: Array<{ reason: ReferenceReason; field: string; values: string[] }> = [
    { reason: "pov", field: "pov", values: chapter.pov ? [chapter.pov] : [] },
    { reason: "characters", field: "characters", values: chapter.characters },
    { reason: "location", field: "location", values: chapter.location ? [chapter.location] : [] },
  ];
  const key = `chapter\0${chapter.path}`;
  const base: Omit<ReferenceEntry, "reasons" | "locations"> = {
    recordType: "chapter",
    path: chapter.path,
    title: chapter.title,
    chapterPath: chapter.path,
    chapterTitle: chapter.title,
    chapterOrder: chapter.order,
  };
  for (const relation of relations) {
    const values = relationValues(chapter, relation.field, relation.values);
    for (const value of values) {
      for (const entityPath of entityPathsForReference(value, names)) {
        if (entityPath !== chapter.path) addReason(entryFor(entityPath, key, base), relation.reason);
      }
    }
  }
  const bodyLines = bodyLinkLinesByEntity(chapter, names);
  const linkedEntityPaths = new Set<string>();
  for (const linkedPath of chapter.linkedPaths ?? []) {
    for (const entityPath of entityPathsForReference(linkedPath, names)) linkedEntityPaths.add(entityPath);
  }
  for (const entityPath of new Set([...bodyLines.keys(), ...linkedEntityPaths])) {
    if (entityPath === chapter.path) continue;
    const entry = entryFor(entityPath, key, base);
    addReason(entry, "body-link");
    for (const line of bodyLines.get(entityPath) ?? []) addReason(entry, "body-link", line);
  }
  return finish();
}

function changeContributions(
  change: ChangeRecord,
  chapter: ChapterRecord | undefined,
  names: EntityNames,
): ReferenceContribution[] {
  if (change.readError || change.parseError) return [];
  const { entryFor, finish } = createContributionCollector();
  const chapterReference = change.chapter;
  const base: Omit<ReferenceEntry, "reasons" | "locations"> = {
    recordType: "change",
    path: change.path,
    title: change.title,
    chapterPath: chapter?.path,
    chapterTitle: chapter?.title,
    chapterOrder: chapter?.order,
    chapterReference,
  };
  const characters = relationValues(change, "characters", change.characters);
  for (const value of characters) {
    for (const entityPath of entityPathsForReference(value, names)) {
      if (entityPath === change.path) continue;
      addReason(entryFor(entityPath, `change\0${change.path}`, base), "change-character");
    }
  }
  return finish();
}

interface ReferenceIndexState {
  byEntity: Map<string, Map<string, ReferenceEntry>>;
  allCache?: Map<string, ReferenceEntry>;
}

function mergeReasons(target: ReferenceEntry, source: ReferenceEntry): void {
  for (const reason of source.reasons) addReason(target, reason);
  for (const location of source.locations) addReason(target, location.reason, location.line);
}

function applyContribution(state: ReferenceIndexState, contribution: ReferenceContribution): void {
  let records = state.byEntity.get(contribution.entityPath);
  if (!records) {
    records = new Map();
    state.byEntity.set(contribution.entityPath, records);
  }
  const existing = records.get(contribution.key);
  if (!existing) {
    records.set(contribution.key, contribution.entry);
  } else if (existing !== contribution.entry) {
    mergeReasons(existing, contribution.entry);
  }
  state.allCache = undefined;
}

function removeContribution(state: ReferenceIndexState, contribution: ReferenceContribution): void {
  const records = state.byEntity.get(contribution.entityPath);
  if (!records) return;
  const existing = records.get(contribution.key);
  if (existing === contribution.entry) {
    records.delete(contribution.key);
    if (!records.size) state.byEntity.delete(contribution.entityPath);
    state.allCache = undefined;
  }
}

function makeReferenceIndex(state: ReferenceIndexState, coverage: ReferenceCoverage): ReferenceIndex {
  return {
    entriesFor(entityPath) {
      return [...(state.byEntity.get(entityPath)?.values() ?? [])].sort(compareEntries);
    },
    allEntries() {
      if (!state.allCache) {
        const all = new Map<string, ReferenceEntry>();
        for (const records of state.byEntity.values()) {
          for (const [key, entry] of records) all.set(key, entry);
        }
        state.allCache = all;
      }
      return [...state.allCache.values()].sort(compareEntries);
    },
    coverage,
  };
}

function coverageFromInput(input: BuildReferenceIndexInput): ReferenceCoverage {
  const incompleteRecords = [...(input.coverage?.incompleteRecords ?? [])];
  const usable = (record: ChapterRecord | ChangeRecord) => !record.readError && !record.parseError;
  return {
    includedRecords: input.chapters.filter(usable).length + input.changes.filter(usable).length,
    incompleteRecords,
    unrecognizedNotes: input.coverage?.unrecognizedNotes ?? 0,
    outOfScope: input.coverage?.outOfScope ?? {
      sourceTypes: ["foreshadow", "arc", "other-entity-references", "change-body-wikilink", "prior-downstream"],
      files: 0,
    },
    linkIssues: [...(input.coverage?.linkIssues ?? [])],
  };
}

/** 建立一次反向索引；后续打开任意实体均为 O(该实体的引用记录数)。 */
export function buildReferenceIndex(input: BuildReferenceIndexInput): ReferenceIndex {
  const names = buildEntityNames(input.entities);
  const chaptersByPath = new Map(input.chapters.map((chapter) => [chapter.path, chapter]));
  const state: ReferenceIndexState = { byEntity: new Map() };
  for (const chapter of input.chapters) {
    for (const contribution of chapterContributions(chapter, names)) applyContribution(state, contribution);
  }
  for (const change of input.changes) {
    const chapter = change.chapter ? chaptersByPath.get(change.chapter) : undefined;
    for (const contribution of changeContributions(change, chapter, names)) applyContribution(state, contribution);
  }
  return makeReferenceIndex(state, coverageFromInput(input));
}

type ScannedRecord = ChapterRecord | ChangeRecord | EntityRecord | ForeshadowRecord | ArcRecord;

function incompleteFrom(record: ScannedRecord, recordType: ReferenceIncompleteRecord["recordType"]): ReferenceIncompleteRecord[] {
  const result: ReferenceIncompleteRecord[] = [];
  if (record.readError) {
    result.push({ path: record.path, title: record.title, recordType, reason: "read-error", message: record.readError });
  }
  if (record.parseError) {
    result.push({ path: record.path, title: record.title, recordType, reason: "parse-error", message: record.parseError });
  }
  return result;
}

/**
 * 从当前快照汇总应扫描记录的失败。未识别旧笔记与范围外文件由存储扫描层
 * 另行计数；没有这些计数时保持 0，而不是猜测整个 vault 的文件集合。
 */
export function referenceCoverageFromSnapshot(
  snapshot: Pick<VaultSnapshot, "chapters" | "changes" | "entities" | "threads" | "arcs">,
  extra: Partial<Pick<ReferenceCoverage, "unrecognizedNotes" | "outOfScope" | "linkIssues">> = {},
): ReferenceCoverage {
  const incomplete = [
    ...snapshot.chapters.flatMap((record) => incompleteFrom(record, "chapter")),
    ...snapshot.changes.flatMap((record) => incompleteFrom(record, "change")),
    ...snapshot.entities.flatMap((record) => incompleteFrom(record, "entity")),
    ...snapshot.threads.flatMap((record) => incompleteFrom(record, "thread")),
    ...snapshot.arcs.flatMap((record) => incompleteFrom(record, "arc")),
  ];
  const automaticLinkIssues: ReferenceLinkIssue[] = [];
  for (const chapter of snapshot.chapters) {
    for (const name of chapter.ambiguousLinks ?? []) automaticLinkIssues.push({ path: chapter.path, name, kind: "ambiguous" });
    for (const name of chapter.unresolvedLinks ?? []) automaticLinkIssues.push({ path: chapter.path, name, kind: "unresolved" });
    for (const reference of [chapter.pov, chapter.location, ...chapter.characters]) {
      if (!reference?.startsWith("ambiguous:") && !reference?.startsWith("missing:")) continue;
      automaticLinkIssues.push({
        path: chapter.path,
        name: reference.slice(reference.startsWith("ambiguous:") ? 10 : 8),
        kind: reference.startsWith("ambiguous:") ? "ambiguous" : "unresolved",
      });
    }
  }
  for (const change of snapshot.changes) {
    for (const reference of [change.chapter, ...change.characters, ...change.prior]) {
      if (!reference?.startsWith("ambiguous:") && !reference?.startsWith("missing:")) continue;
      automaticLinkIssues.push({
        path: change.path,
        name: reference.slice(reference.startsWith("ambiguous:") ? 10 : 8),
        kind: reference.startsWith("ambiguous:") ? "ambiguous" : "unresolved",
      });
    }
  }
  const linkIssueKeys = new Set<string>();
  const linkIssues = [...(extra.linkIssues ?? []), ...automaticLinkIssues].filter((issue) => {
    const key = `${issue.path}\0${issue.name}\0${issue.kind}`;
    if (linkIssueKeys.has(key)) return false;
    linkIssueKeys.add(key);
    return true;
  });
  const usable = (record: ChapterRecord | ChangeRecord) => !record.readError && !record.parseError;
  return {
    includedRecords: snapshot.chapters.filter(usable).length + snapshot.changes.filter(usable).length,
    incompleteRecords: incomplete,
    unrecognizedNotes: extra.unrecognizedNotes ?? 0,
    outOfScope: extra.outOfScope ?? { sourceTypes: [], files: 0 },
    linkIssues,
  };
}

export interface ReferenceIndexCacheStats {
  hits: number;
  misses: number;
  rebuiltRecords: number;
  reusedRecords: number;
  indexHits: number;
  indexMisses: number;
}

interface CachedContribution {
  fingerprint: string;
  contextFingerprint: string;
  contributions: ReferenceContribution[];
}

interface CachedIndexSnapshot {
  namesFingerprint: string;
  chapterRecords: Map<string, CachedContribution>;
  changeRecords: Map<string, CachedContribution>;
  changeSignature: string;
  diffable: boolean;
  state: ReferenceIndexState;
  coverageKey: string;
  coverage: ReferenceCoverage;
  index: ReferenceIndex;
}

let cachedIndexSnapshot: CachedIndexSnapshot | undefined;
let referenceStats: ReferenceIndexCacheStats = {
  hits: 0, misses: 0, rebuiltRecords: 0, reusedRecords: 0, indexHits: 0, indexMisses: 0,
};

export function referenceIndexCacheStats(): ReferenceIndexCacheStats {
  return { ...referenceStats };
}

export function resetReferenceIndexCache(): void {
  cachedIndexSnapshot = undefined;
  referenceStats = { hits: 0, misses: 0, rebuiltRecords: 0, reusedRecords: 0, indexHits: 0, indexMisses: 0 };
}

function entityNamesFingerprint(entities: readonly EntityRecord[] | undefined): string {
  const parts: unknown[] = [entities?.length ?? 0];
  for (const entity of entities ?? []) parts.push(entity.path, entity.aliases ?? null);
  return signatureJson(parts);
}

function chapterFingerprint(chapter: ChapterRecord): string {
  return signatureJson([
    chapter.path,
    chapter.title,
    chapter.order ?? null,
    chapter.pov ?? null,
    chapter.characters ?? null,
    chapter.location ?? null,
    chapter.links ?? null,
    chapter.linkedPaths ?? null,
    chapter.ambiguousLinks ?? null,
    chapter.readError ?? null,
    chapter.parseError ?? null,
    chapter.relationOrigins ?? null,
    chapter.body?.length ?? null,
    fingerprintFullSource(chapter),
  ]);
}

function changeSignatureFields(change: ChangeRecord, chapter: ChapterRecord | undefined): unknown[] {
  return [
    change.path,
    change.title,
    change.status,
    change.chapter ?? null,
    change.characters ?? null,
    change.prior ?? null,
    change.readError ?? null,
    change.parseError ?? null,
    change.relationOrigins ?? null,
    chapter ? [chapter.path, chapter.title, chapter.order ?? null] : null,
  ];
}

function changeFingerprint(change: ChangeRecord, chapter: ChapterRecord | undefined): string {
  return signatureJson(changeSignatureFields(change, chapter));
}

function coverageFingerprint(coverage: ReferenceCoverage): string {
  return signatureJson(coverage);
}

function hasDuplicatePaths(records: readonly { path: string }[]): boolean {
  const seen = new Set<string>();
  for (const record of records) {
    if (seen.has(record.path)) return true;
    seen.add(record.path);
  }
  return false;
}

function buildFreshState(
  chapterContributionsList: readonly ReferenceContribution[][],
  changeContributionsList: readonly ReferenceContribution[][],
): ReferenceIndexState {
  const state: ReferenceIndexState = { byEntity: new Map() };
  for (const contributions of chapterContributionsList) {
    for (const contribution of contributions) applyContribution(state, contribution);
  }
  for (const contributions of changeContributionsList) {
    for (const contribution of contributions) applyContribution(state, contribution);
  }
  return state;
}

/**
 * 从快照构建引用反向索引，按内容指纹缓存每条章节/变化记录的贡献。
 * 单文件变化只重算并增删受影响记录的贡献，不重建全量索引；全部未变直接复用索引对象。
 */
export function buildReferenceIndexFromSnapshot(
  snapshot: Pick<VaultSnapshot, "chapters" | "changes" | "entities" | "threads" | "arcs">,
  extra: Parameters<typeof referenceCoverageFromSnapshot>[1] = {},
): ReferenceIndex {
  const names = buildEntityNames(snapshot.entities);
  const namesFingerprint = entityNamesFingerprint(snapshot.entities);
  const coverage = referenceCoverageFromSnapshot(snapshot, extra);
  const coverageKey = coverageFingerprint(coverage);
  const chaptersByPath = new Map(snapshot.chapters.map((chapter) => [chapter.path, chapter]));
  const previous = cachedIndexSnapshot;
  const hasDuplicates = hasDuplicatePaths(snapshot.chapters) || hasDuplicatePaths(snapshot.changes);
  const canDiff = !hasDuplicates
    && previous
    && previous.diffable
    && previous.namesFingerprint === namesFingerprint;

  const nextChapterRecords = new Map<string, CachedContribution>();
  const chapterContributionsList: ReferenceContribution[][] = [];
  for (const chapter of snapshot.chapters) {
    const cacheKey = chapter.path;
    const fingerprint = chapterFingerprint(chapter);
    const old = previous?.namesFingerprint === namesFingerprint ? previous.chapterRecords.get(cacheKey) : undefined;
    let contributions: ReferenceContribution[];
    if (old && old.fingerprint === fingerprint && old.contextFingerprint === namesFingerprint) {
      contributions = old.contributions;
      referenceStats.hits += 1;
      referenceStats.reusedRecords += 1;
    } else {
      contributions = chapterContributions(chapter, names);
      referenceStats.misses += 1;
      referenceStats.rebuiltRecords += 1;
    }
    nextChapterRecords.set(cacheKey, { fingerprint, contextFingerprint: namesFingerprint, contributions });
    chapterContributionsList.push(contributions);
  }

  // 变化列表先做一次整批签名：绝大多数单章正文修改不会改动变化记录或来源章标题，
  // 可直接复用整批变化贡献，避免 1250×逐条 JSON 序列化。
  const changeParts: unknown[] = [];
  for (const change of snapshot.changes) {
    const chapter = change.chapter ? chaptersByPath.get(change.chapter) : undefined;
    changeParts.push(changeSignatureFields(change, chapter));
  }
  const changeSignature = signatureJson(changeParts);
  let nextChangeRecords: Map<string, CachedContribution>;
  let changeContributionsList: ReferenceContribution[][];
  const reuseAllChanges = previous
    && previous.namesFingerprint === namesFingerprint
    && previous.changeSignature === changeSignature;
  if (reuseAllChanges) {
    nextChangeRecords = previous.changeRecords;
    changeContributionsList = [...nextChangeRecords.values()].map((record) => record.contributions);
    referenceStats.hits += snapshot.changes.length;
    referenceStats.reusedRecords += snapshot.changes.length;
  } else {
    nextChangeRecords = new Map<string, CachedContribution>();
    changeContributionsList = [];
    for (const change of snapshot.changes) {
      const cacheKey = change.path;
      const chapter = change.chapter ? chaptersByPath.get(change.chapter) : undefined;
      const fingerprint = changeFingerprint(change, chapter);
      const old = previous?.namesFingerprint === namesFingerprint ? previous.changeRecords.get(cacheKey) : undefined;
      let contributions: ReferenceContribution[];
      if (old && old.fingerprint === fingerprint && old.contextFingerprint === namesFingerprint) {
        contributions = old.contributions;
        referenceStats.hits += 1;
        referenceStats.reusedRecords += 1;
      } else {
        contributions = changeContributions(change, chapter, names);
        referenceStats.misses += 1;
        referenceStats.rebuiltRecords += 1;
      }
      nextChangeRecords.set(cacheKey, { fingerprint, contextFingerprint: namesFingerprint, contributions });
      changeContributionsList.push(contributions);
    }
  }

  if (!canDiff) {
    const state = buildFreshState(chapterContributionsList, changeContributionsList);
    const index = makeReferenceIndex(state, coverage);
    cachedIndexSnapshot = {
      namesFingerprint,
      chapterRecords: nextChapterRecords,
      changeRecords: nextChangeRecords,
      changeSignature,
      diffable: !hasDuplicates,
      state,
      coverageKey,
      coverage,
      index,
    };
    referenceStats.indexMisses += 1;
    return index;
  }

  const previousState = previous.state;
  let recordsChanged = false;
  // 章节新增/删除/内容变化：只更新受影响记录的贡献
  for (const [cacheKey, oldRecord] of previous.chapterRecords) {
    if (!nextChapterRecords.has(cacheKey)) {
      for (const contribution of oldRecord.contributions) removeContribution(previousState, contribution);
      recordsChanged = true;
    }
  }
  for (const [cacheKey, nextRecord] of nextChapterRecords) {
    const oldRecord = previous.chapterRecords.get(cacheKey);
    if (oldRecord === nextRecord || (oldRecord && oldRecord.fingerprint === nextRecord.fingerprint && oldRecord.contextFingerprint === nextRecord.contextFingerprint)) {
      continue;
    }
    if (oldRecord) for (const contribution of oldRecord.contributions) removeContribution(previousState, contribution);
    for (const contribution of nextRecord.contributions) applyContribution(previousState, contribution);
    recordsChanged = true;
  }
  for (const [cacheKey, oldRecord] of previous.changeRecords) {
    if (!nextChangeRecords.has(cacheKey)) {
      for (const contribution of oldRecord.contributions) removeContribution(previousState, contribution);
      recordsChanged = true;
    }
  }
  for (const [cacheKey, nextRecord] of nextChangeRecords) {
    const oldRecord = previous.changeRecords.get(cacheKey);
    if (oldRecord === nextRecord || (oldRecord && oldRecord.fingerprint === nextRecord.fingerprint && oldRecord.contextFingerprint === nextRecord.contextFingerprint)) {
      continue;
    }
    if (oldRecord) for (const contribution of oldRecord.contributions) removeContribution(previousState, contribution);
    for (const contribution of nextRecord.contributions) applyContribution(previousState, contribution);
    recordsChanged = true;
  }

  if (!recordsChanged && previous.coverageKey === coverageKey) {
    referenceStats.indexHits += 1;
    // 更新记录快照映射（新对象但内容相同），保持后续差分可用
    cachedIndexSnapshot = {
      ...previous,
      chapterRecords: nextChapterRecords,
      changeRecords: nextChangeRecords,
      changeSignature,
    };
    return previous.index;
  }
  const index = recordsChanged ? makeReferenceIndex(previousState, coverage) : makeReferenceIndex(previousState, coverage);
  cachedIndexSnapshot = {
    namesFingerprint,
    chapterRecords: nextChapterRecords,
    changeRecords: nextChangeRecords,
    changeSignature,
    diffable: true,
    state: previousState,
    coverageKey,
    coverage,
    index,
  };
  referenceStats.indexMisses += 1;
  return index;
}
export interface ReferenceFileScope {
  projectPath: string;
  projectFolder: string;
  chapterFolder: string;
  /** 当前 vault 的全部 Markdown 路径（含项目索引、知识库与无关笔记）。 */
  allMarkdownPaths: readonly string[];
  /** 扫描后未进入任何已知类型的项目内旧笔记/未知类型。 */
  unrecognizedPaths?: readonly string[];
}

function inside(path: string, folder: string): boolean {
  const root = folder.replace(/^\/+|\/+$/g, "");
  return root === "" || path.startsWith(`${root}/`);
}

/**
 * 按路径对当前 vault 文件做一次且仅一次的覆盖分类。
 * 只有项目 folder/chapterFolder 内、排除索引/_moxu/附件后的未知旧笔记计入
 * unrecognized；其他 vault 文件均为主动范围外，不计入失败 N。
 */
export function classifyReferenceFiles(
  snapshot: Pick<VaultSnapshot, "chapters" | "changes" | "entities" | "threads" | "arcs">,
  scope: ReferenceFileScope,
): { unrecognizedNotes: number; outOfScopeFiles: number; unrecognizedPaths: string[] } {
  const known = new Set([
    ...snapshot.chapters.map((record) => record.path),
    ...snapshot.changes.map((record) => record.path),
    ...snapshot.entities.map((record) => record.path),
    ...snapshot.threads.map((record) => record.path),
    ...snapshot.arcs.map((record) => record.path),
  ]);
  const unrecognized = new Set(scope.unrecognizedPaths ?? []);
  let outOfScopeFiles = 0;
  const unrecognizedPaths = new Set<string>();
  for (const path of new Set(scope.allMarkdownPaths)) {
    if (path === scope.projectPath || known.has(path)) continue;
    const inProject = inside(path, scope.projectFolder) || inside(path, scope.chapterFolder);
    const derived = path === "_moxu" || path.startsWith("_moxu/") || path.includes("/_moxu/");
    const attachment = /(^|\/)附件\//.test(path);
    if (inProject && !derived && !attachment && (unrecognized.size === 0 || unrecognized.has(path))) {
      unrecognizedPaths.add(path);
    } else {
      outOfScopeFiles += 1;
    }
  }
  return { unrecognizedNotes: unrecognizedPaths.size, outOfScopeFiles, unrecognizedPaths: [...unrecognizedPaths].sort() };
}
