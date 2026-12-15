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

/** 建立一次反向索引；后续打开任意实体均为 O(该实体的引用记录数)。 */
export function buildReferenceIndex(input: BuildReferenceIndexInput): ReferenceIndex {
  const names = buildEntityNames(input.entities);
  const byEntity = new Map<string, Map<string, ReferenceEntry>>();
  const chaptersByPath = new Map(input.chapters.map((chapter) => [chapter.path, chapter]));
  const all = new Map<string, ReferenceEntry>();

  const entryFor = (entityPath: string, key: string, base: Omit<ReferenceEntry, "reasons" | "locations">) => {
    let records = byEntity.get(entityPath);
    if (!records) {
      records = new Map();
      byEntity.set(entityPath, records);
    }
    let entry = records.get(key);
    if (!entry) {
      entry = { ...base, reasons: [], locations: [] };
      records.set(key, entry);
    }
    return entry;
  };

  for (const chapter of input.chapters) {
    if (chapter.readError || chapter.parseError) continue;
    const relations: Array<{ reason: ReferenceReason; field: string; values: string[] }> = [
      { reason: "pov", field: "pov", values: chapter.pov ? [chapter.pov] : [] },
      { reason: "characters", field: "characters", values: chapter.characters },
      { reason: "location", field: "location", values: chapter.location ? [chapter.location] : [] },
    ];
    const key = `chapter\0${chapter.path}`;
    const base = {
      recordType: "chapter" as const,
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
  }

  for (const change of input.changes) {
    if (change.readError || change.parseError) continue;
    const chapterReference = change.chapter;
    const chapter = chapterReference ? chaptersByPath.get(chapterReference) : undefined;
    const base = {
      recordType: "change" as const,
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
  }

  for (const records of byEntity.values()) {
    for (const [key, entry] of records) all.set(key, entry);
  }
  const incompleteRecords = [...(input.coverage?.incompleteRecords ?? [])];
  const usable = (record: ChapterRecord | ChangeRecord) => !record.readError && !record.parseError;
  const coverage: ReferenceCoverage = {
    includedRecords: input.chapters.filter(usable).length + input.changes.filter(usable).length,
    incompleteRecords,
    unrecognizedNotes: input.coverage?.unrecognizedNotes ?? 0,
    outOfScope: input.coverage?.outOfScope ?? {
      sourceTypes: ["foreshadow", "arc", "other-entity-references", "change-body-wikilink", "prior-downstream"],
      files: 0,
    },
    linkIssues: [...(input.coverage?.linkIssues ?? [])],
  };

  return {
    entriesFor(entityPath) {
      return [...(byEntity.get(entityPath)?.values() ?? [])].sort(compareEntries);
    },
    allEntries() {
      return [...all.values()].sort(compareEntries);
    },
    coverage,
  };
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

export function buildReferenceIndexFromSnapshot(
  snapshot: Pick<VaultSnapshot, "chapters" | "changes" | "entities" | "threads" | "arcs">,
  extra: Parameters<typeof referenceCoverageFromSnapshot>[1] = {},
): ReferenceIndex {
  return buildReferenceIndex({
    chapters: snapshot.chapters,
    changes: snapshot.changes,
    entities: snapshot.entities,
    coverage: referenceCoverageFromSnapshot(snapshot, extra),
  });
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
