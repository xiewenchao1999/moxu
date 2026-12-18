/**
 * H1 领域批次扫描：校对与提及共用“稳定游标 + 可暂停继续”的章节批次口径。
 *
 * - 章节版本指纹只由正文与标题内容决定，cursor 不依赖时间戳或数组下标；
 * - 暂停即停止调用 nextBatch，继续时从游标后一章开始，不重算已完成章节；
 * - 批次可由 maxChapters 或 maxDurationMs 任一触顶，至少处理一章避免停滞；
 * - 全部结果仍在内存，不写 YAML/data.json，也不改既有忽略/覆盖语义。
 */
import { sha256Hex } from "../knowledge/sha256";
import { FingerprintBuilder } from "./content-fingerprint";
import { decodeScanCursor, encodeScanCursor } from "./scan-result-page";
import type { ScanSessionData, ScanChapterVersion } from "./scan-session";
import { proofreadChapter, type ProofreadIssue, type ProofreadRuleId, type ProofreadSource } from "./proofread";
import {
  buildMentionGroups,
  buildMentionPlan,
  collectMentionMatchesForChapter,
  type MentionChapterCount,
  type MentionDiagnostics,
  type MentionEntity,
  type MentionGroup,
  type MentionOptions,
  type MentionSource,
  type MentionChapterMatch,
} from "./mentions";

export interface BatchChapterSource {
  path: string;
  title?: string;
  body: string;
  /** 仓库快照的完整原文哈希；有则优先用于版本指纹，避免重算正文。 */
  contentSha256?: string;
}

export interface ScanBatchPacing {
  /** 单批最多处理的章节数，默认 8。 */
  maxChapters?: number;
  /** 单批时间片（毫秒），默认 40；至少处理一章。 */
  maxDurationMs?: number;
  signal?: AbortSignal;
}

export interface ProofreadBatchOptions extends ScanBatchPacing {
  rules?: ProofreadRuleId[];
  /** 从已有稳定游标之后继续；游标与当前章节版本不一致时抛出。 */
  after?: string;
  /** 继续时应带入此前批次已取得的命中，保证累计结果与完整扫描一致。 */
  initialItems?: readonly ProofreadIssue[];
}

export interface ProofreadBatchResult {
  /** 本批新增校对命中。 */
  items: ProofreadIssue[];
  /** 截至本批累计命中（只读视图）。 */
  accumulated: readonly ProofreadIssue[];
  processedChapterPaths: string[];
  completedChapters: number;
  totalChapters: number;
  remainingChapters: number;
  nextCursor?: string;
  exhausted: boolean;
  scanVersion: string;
  elapsedMs: number;
}

export interface MentionBatchOptions extends ScanBatchPacing, MentionOptions {
  after?: string;
  /** 继续时应带入此前批次已得到的累计分组。 */
  initialGroups?: readonly MentionGroup[];
}

export interface MentionBatchResult {
  /** 本批处理章节产生的提及分组（按既有排序口径）。 */
  items: MentionGroup[];
  /** 截至本批的累计分组；完成时与 findUnlinkedMentions 全量输出一致。 */
  accumulated: MentionGroup[];
  diagnostics: MentionDiagnostics;
  processedChapterPaths: string[];
  completedChapters: number;
  totalChapters: number;
  remainingChapters: number;
  nextCursor?: string;
  exhausted: boolean;
  scanVersion: string;
  elapsedMs: number;
}

const DEFAULT_MAX_CHAPTERS = 8;
const DEFAULT_MAX_DURATION_MS = 40;
const CURSOR_STALE_MESSAGE = "扫描游标已过期或损坏，请重新扫描后再继续。";
const CHAPTER_CHANGED_MESSAGE = "扫描期间正文已变化，请重新扫描后再继续。";
const BATCH_CANCELLED_MESSAGE = "扫描批次已取消";

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function sourceTitle(source: BatchChapterSource): string {
  return source.title ?? source.path;
}

/** 单章内容版本：标题/正文原文（优先仓库完整哈希）共同决定；不读取磁盘。 */
export function batchChapterVersion(chapter: BatchChapterSource): string {
  if (chapter.contentSha256) return `c:${chapter.contentSha256}`;
  const builder = new FingerprintBuilder();
  builder.add(sourceTitle(chapter)).add(chapter.body);
  return `f:${builder.digest()}`;
}

interface StoredChapterVersion {
  fingerprint: string;
  title: string;
  body: string;
  contentSha256?: string;
}

function storeVersion(chapter: BatchChapterSource, fingerprint: string): StoredChapterVersion {
  return {
    fingerprint,
    title: sourceTitle(chapter),
    body: chapter.body,
    contentSha256: chapter.contentSha256,
  };
}

function isChapterUnchanged(chapter: BatchChapterSource, stored: StoredChapterVersion): boolean {
  // 常规继续扫描时对象/字符串引用未变，走快速比较；内容被替换时再计算指纹确认。
  if (sourceTitle(chapter) === stored.title
    && chapter.body === stored.body
    && chapter.contentSha256 === stored.contentSha256) {
    return true;
  }
  return batchChapterVersion(chapter) === stored.fingerprint;
}

/** 稳定扫描版本：只由章节列表顺序与内容版本决定，跨暂停/继续/重启保持一致。 */
export function stableBatchScanVersion(chapters: readonly BatchChapterSource[]): string {
  const lines = chapters.map((chapter, index) => `${index}:${chapter.path}:${batchChapterVersion(chapter)}`);
  return `batch:${sha256Hex(lines.join("\n"))}`;
}

function resolvePacing(options: ScanBatchPacing): { maxChapters: number; maxDurationMs: number; signal?: AbortSignal } {
  const maxChapters = typeof options.maxChapters === "number" && Number.isFinite(options.maxChapters) && options.maxChapters > 0
    ? Math.max(1, Math.floor(options.maxChapters))
    : DEFAULT_MAX_CHAPTERS;
  const maxDurationMs = typeof options.maxDurationMs === "number" && Number.isFinite(options.maxDurationMs) && options.maxDurationMs > 0
    ? options.maxDurationMs
    : DEFAULT_MAX_DURATION_MS;
  return { maxChapters, maxDurationMs, signal: options.signal };
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new DOMException(BATCH_CANCELLED_MESSAGE, "AbortError");
}

function resolveResume(
  after: string | undefined,
  scanVersion: string,
  chapters: readonly BatchChapterSource[],
): { index: number; lastKey?: string } {
  if (!after) return { index: 0 };
  const cursor = decodeScanCursor(after);
  if (!cursor || cursor.scanVersion !== scanVersion) throw new Error(CURSOR_STALE_MESSAGE);
  const index = chapters.findIndex((chapter) => chapter.path === cursor.lastKey);
  if (index < 0) throw new Error("游标对应的章节已不存在，请重新扫描后再继续。");
  return { index: index + 1, lastKey: cursor.lastKey };
}

function makeCursor(scanVersion: string, lastKey: string | undefined): string | undefined {
  return lastKey ? encodeScanCursor({ scanVersion, lastKey }) : undefined;
}

export class ProofreadBatchScanner {
  readonly scanVersion: string;
  readonly totalChapters: number;
  private readonly chapters: readonly BatchChapterSource[];
  private readonly options: ProofreadBatchOptions;
  private readonly storedVersions: StoredChapterVersion[];
  private readonly itemsList: ProofreadIssue[];
  private index: number;
  private lastKey?: string;

  constructor(chapters: readonly BatchChapterSource[], options: ProofreadBatchOptions = {}) {
    this.chapters = chapters;
    this.options = options;
    this.totalChapters = chapters.length;
    const fingerprints = chapters.map((chapter) => batchChapterVersion(chapter));
    this.storedVersions = chapters.map((chapter, index) => storeVersion(chapter, fingerprints[index]));
    this.scanVersion = `batch:${sha256Hex(fingerprints.map((fp, index) => `${index}:${chapters[index].path}:${fp}`).join("\n"))}`;
    const resume = resolveResume(options.after, this.scanVersion, chapters);
    this.index = resume.index;
    this.lastKey = resume.lastKey;
    this.itemsList = [...(options.initialItems ?? [])];
  }

  get done(): boolean {
    return this.index >= this.chapters.length;
  }

  /** 已累计命中（与完整 proofreadChapters 拼接顺序一致）。 */
  get items(): readonly ProofreadIssue[] {
    return this.itemsList;
  }

  /** 已完成（含游标之前）的章节数。 */
  get completedChapters(): number {
    return this.index;
  }

  /** 当前稳定游标；尚未处理任何章节时为 undefined。 */
  get cursor(): string | undefined {
    return makeCursor(this.scanVersion, this.lastKey);
  }

  nextBatch(pacing: ScanBatchPacing = {}): ProofreadBatchResult {
    const { maxChapters, maxDurationMs, signal } = resolvePacing({ ...this.options, ...pacing });
    throwIfAborted(signal);
    const batchStart = nowMs();
    const batchItems: ProofreadIssue[] = [];
    const processedChapterPaths: string[] = [];
    while (this.index < this.chapters.length) {
      if (processedChapterPaths.length > 0) {
        if (processedChapterPaths.length >= maxChapters) break;
        if (nowMs() - batchStart >= maxDurationMs) break;
      }
      throwIfAborted(signal);
      const chapter = this.chapters[this.index];
      if (!isChapterUnchanged(chapter, this.storedVersions[this.index])) {
        throw new Error(CHAPTER_CHANGED_MESSAGE);
      }
      const source: ProofreadSource = {
        path: chapter.path,
        title: sourceTitle(chapter),
        body: chapter.body,
      };
      const issues = proofreadChapter(source, { rules: this.options.rules });
      batchItems.push(...issues);
      this.itemsList.push(...issues);
      processedChapterPaths.push(chapter.path);
      this.lastKey = chapter.path;
      this.index += 1;
    }
    const exhausted = this.index >= this.chapters.length;
    return {
      items: batchItems,
      accumulated: this.itemsList,
      processedChapterPaths,
      completedChapters: this.index,
      totalChapters: this.totalChapters,
      remainingChapters: Math.max(0, this.totalChapters - this.index),
      ...(exhausted ? {} : { nextCursor: makeCursor(this.scanVersion, this.lastKey) }),
      exhausted,
      scanVersion: this.scanVersion,
      elapsedMs: Number((nowMs() - batchStart).toFixed(3)),
    };
  }

  /** 供既有 pageProofread 稳定分页复用的内存会话数据。 */
  toScanSessionData(): ScanSessionData {
    const versions: ScanChapterVersion[] = this.chapters.map((chapter, index) => ({
      path: chapter.path,
      rawSha256: this.storedVersions[index].fingerprint,
    }));
    return {
      scanVersion: this.scanVersion,
      chapters: versions,
      proofread: [...this.itemsList],
      frequency: [],
      sensitive: [],
      mentions: [],
    };
  }
}

export function createProofreadBatchScanner(
  chapters: readonly BatchChapterSource[],
  options: ProofreadBatchOptions = {},
): ProofreadBatchScanner {
  return new ProofreadBatchScanner(chapters, options);
}

export class MentionBatchScanner {
  readonly scanVersion: string;
  readonly totalChapters: number;
  private readonly chapters: readonly BatchChapterSource[];
  private readonly options: MentionBatchOptions;
  private readonly storedVersions: StoredChapterVersion[];
  private readonly plan: ReturnType<typeof buildMentionPlan>;
  private readonly chaptersByEntity = new Map<string, MentionChapterCount[]>();
  private readonly entityMeta = new Map<string, MentionEntity>();
  private index: number;
  private lastKey?: string;

  constructor(
    chapters: readonly BatchChapterSource[],
    entities: readonly MentionEntity[],
    options: MentionBatchOptions = {},
  ) {
    this.chapters = chapters;
    this.options = options;
    this.totalChapters = chapters.length;
    const fingerprints = chapters.map((chapter) => batchChapterVersion(chapter));
    this.storedVersions = chapters.map((chapter, index) => storeVersion(chapter, fingerprints[index]));
    this.scanVersion = `batch:${sha256Hex(fingerprints.map((fp, index) => `${index}:${chapters[index].path}:${fp}`).join("\n"))}`;
    // 名称归属/歧义/过短名称只计算一次，批次继续时不重算。
    this.plan = buildMentionPlan(entities, { minLength: options.minLength, diagnostics: options.diagnostics });
    const resume = resolveResume(options.after, this.scanVersion, chapters);
    this.index = resume.index;
    this.lastKey = resume.lastKey;
    for (const group of options.initialGroups ?? []) {
      this.entityMeta.set(group.entityPath, {
        path: group.entityPath,
        title: group.entityTitle,
        kind: group.entityKind as MentionEntity["kind"],
      });
      this.chaptersByEntity.set(group.entityPath, [...group.chapters]);
    }
  }

  get done(): boolean {
    return this.index >= this.chapters.length;
  }

  get completedChapters(): number {
    return this.index;
  }

  get diagnostics(): MentionDiagnostics {
    return this.plan.diagnostics;
  }

  /** 截至当前已处理章节的累计分组（按既有排序口径）。 */
  get groups(): MentionGroup[] {
    const groups: MentionGroup[] = [];
    for (const [entityPath, chapters] of this.chaptersByEntity) {
      if (!chapters.length) continue;
      const entity = this.entityMeta.get(entityPath);
      groups.push({
        entityPath,
        entityTitle: entity?.title ?? entityPath,
        entityKind: entity?.kind,
        total: chapters.reduce((sum, chapter) => sum + chapter.count, 0),
        chapters,
      });
    }
    return groups.sort((a, b) =>
      b.total - a.total
      || a.entityTitle.localeCompare(b.entityTitle, "zh-CN")
      || a.entityPath.localeCompare(b.entityPath));
  }

  get cursor(): string | undefined {
    return makeCursor(this.scanVersion, this.lastKey);
  }

  nextBatch(pacing: ScanBatchPacing = {}): MentionBatchResult {
    const { maxChapters, maxDurationMs, signal } = resolvePacing({ ...this.options, ...pacing });
    throwIfAborted(signal);
    const batchStart = nowMs();
    const batchMatches: MentionChapterMatch[] = [];
    const processedChapterPaths: string[] = [];
    while (this.index < this.chapters.length) {
      if (processedChapterPaths.length > 0) {
        if (processedChapterPaths.length >= maxChapters) break;
        if (nowMs() - batchStart >= maxDurationMs) break;
      }
      throwIfAborted(signal);
      const chapter = this.chapters[this.index];
      if (!isChapterUnchanged(chapter, this.storedVersions[this.index])) {
        throw new Error(CHAPTER_CHANGED_MESSAGE);
      }
      const source: MentionSource = {
        path: chapter.path,
        title: sourceTitle(chapter),
        body: chapter.body,
      };
      const matches = collectMentionMatchesForChapter(source, this.plan);
      for (const match of matches) {
        batchMatches.push(match);
        this.entityMeta.set(match.entity.path, match.entity);
        const list = this.chaptersByEntity.get(match.entity.path) ?? [];
        list.push(match.chapter);
        this.chaptersByEntity.set(match.entity.path, list);
      }
      processedChapterPaths.push(chapter.path);
      this.lastKey = chapter.path;
      this.index += 1;
    }
    const exhausted = this.index >= this.chapters.length;
    return {
      items: buildMentionGroups(batchMatches),
      accumulated: this.groups,
      diagnostics: this.plan.diagnostics,
      processedChapterPaths,
      completedChapters: this.index,
      totalChapters: this.totalChapters,
      remainingChapters: Math.max(0, this.totalChapters - this.index),
      ...(exhausted ? {} : { nextCursor: makeCursor(this.scanVersion, this.lastKey) }),
      exhausted,
      scanVersion: this.scanVersion,
      elapsedMs: Number((nowMs() - batchStart).toFixed(3)),
    };
  }

  /** 供既有 pageMentions 稳定分页复用的内存会话数据。 */
  toScanSessionData(): ScanSessionData {
    const versions: ScanChapterVersion[] = this.chapters.map((chapter, index) => ({
      path: chapter.path,
      rawSha256: this.storedVersions[index].fingerprint,
    }));
    return {
      scanVersion: this.scanVersion,
      chapters: versions,
      proofread: [],
      frequency: [],
      sensitive: [],
      mentions: this.groups,
    };
  }
}

export function createMentionBatchScanner(
  chapters: readonly BatchChapterSource[],
  entities: readonly MentionEntity[],
  options: MentionBatchOptions = {},
): MentionBatchScanner {
  return new MentionBatchScanner(chapters, entities, options);
}
