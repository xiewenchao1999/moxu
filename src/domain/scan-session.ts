/**
 * FR-28：一次手动扫描的内存会话。
 *
 * 会话绑定扫描版本与各章最新正文哈希；继续加载只复用同一版本的派生结果。
 * 重扫/正文变化会使旧会话失效，绝不按 mtime/size 复用旧快照。
 */

import { sha256Hex } from "../knowledge/sha256";
import type { ChapterRecord } from "./types";
import { reviewBodyFromRaw } from "./review-fingerprint";
import type { ProofreadIssue, ProofreadRuleId } from "./proofread";
import type { FrequencyIssue } from "./text-frequency";
import type { SensitiveHit } from "./sensitive";
import type { MentionGroup } from "./mentions";
import { pageStableScanItems, type ScanPage } from "./scan-result-page";

export interface ScanChapterVersion {
  path: string;
  /** 精确正文（含 YAML 的原始 Markdown）哈希。 */
  rawSha256: string;
  mtime?: number;
}

export function chapterRawVersion(chapter: Pick<ChapterRecord, "path" | "body" | "bodySha256">): ScanChapterVersion {
  // 文本/提及/敏感词只依赖正文区。YAML 改动由结构/关系结果单独标记待重扫，
  // 不应把无关属性编辑误报为正文待重扫。无法解析边界时使用整文件哈希，
  // 让无效 YAML 保持“需重新读取/未完成”的保守状态。
  const parsed = reviewBodyFromRaw(chapter.body);
  const rawSha256 = parsed.ok ? `sha256:${sha256Hex(parsed.body)}` : `raw:${sha256Hex(chapter.body)}`;
  return { path: chapter.path, rawSha256 };
}

export function staleChapterPaths(
  expected: readonly ScanChapterVersion[],
  current: readonly ScanChapterVersion[],
): string[] {
  const currentByPath = new Map(current.map((chapter) => [chapter.path, chapter.rawSha256]));
  return expected
    .filter((chapter) => currentByPath.get(chapter.path) !== chapter.rawSha256)
    .map((chapter) => chapter.path);
}

export interface ScanSessionData {
  scanVersion: string;
  chapters: readonly ScanChapterVersion[];
  proofread: readonly ProofreadIssue[];
  frequency: readonly FrequencyIssue[];
  sensitive: readonly SensitiveHit[];
  mentions: readonly MentionGroup[];
}

export function scanVersionOf(chapters: readonly ScanChapterVersion[], scannedAt: string): string {
  const stable = chapters.map((chapter) => `${chapter.path}:${chapter.rawSha256}`).sort();
  return `scan:${sha256Hex(`${scannedAt}\n${stable.join("\n")}`)}`;
}

export interface StableQuery<T> {
  after?: string;
  limit?: number;
  filter?: (item: T) => boolean;
  rendered?: number;
}

export function pageProofread(
  data: ScanSessionData,
  query: StableQuery<ProofreadIssue> = {},
): ScanPage<ProofreadIssue> {
  return pageStableScanItems(data.proofread, {
    scanVersion: data.scanVersion,
    keyOf: (item) => item.key,
    ...query,
  });
}

export function pageFrequency(
  data: ScanSessionData,
  query: StableQuery<FrequencyIssue> = {},
): ScanPage<FrequencyIssue> {
  return pageStableScanItems(data.frequency, {
    scanVersion: data.scanVersion,
    keyOf: (item) => item.key,
    ...query,
  });
}

export function pageSensitive(
  data: ScanSessionData,
  query: StableQuery<SensitiveHit> = {},
): ScanPage<SensitiveHit> {
  return pageStableScanItems(data.sensitive, {
    scanVersion: data.scanVersion,
    keyOf: (item) => item.key,
    ...query,
  });
}

export interface FlatMention {
  key: string;
  entityPath: string;
  entityTitle: string;
  path: string;
  chapterTitle: string;
  line: number;
  column: number;
  snippet: string;
  match: string;
}

/** 提及逐处展开；没有忽略字段，也不读取任何 mentionIgnored。 */
export function flattenMentions(groups: readonly MentionGroup[]): FlatMention[] {
  const rows: FlatMention[] = [];
  for (const group of groups) {
    for (const chapter of group.chapters) {
      for (const occurrence of chapter.occurrences) {
        rows.push({
          key: `${group.entityPath}\u0000${chapter.path}\u0000${occurrence.line}\u0000${occurrence.column}\u0000${occurrence.match}`,
          entityPath: group.entityPath,
          entityTitle: group.entityTitle,
          path: chapter.path,
          chapterTitle: chapter.chapterTitle,
          line: occurrence.line,
          column: occurrence.column,
          snippet: occurrence.snippet,
          match: occurrence.match,
        });
      }
    }
  }
  return rows.sort((a, b) =>
    a.path.localeCompare(b.path)
    || a.line - b.line
    || a.column - b.column
    || a.entityPath.localeCompare(b.entityPath));
}

export function pageMentions(
  data: ScanSessionData,
  query: StableQuery<FlatMention> = {},
): ScanPage<FlatMention> {
  const rows = flattenMentions(data.mentions);
  return pageStableScanItems(rows, {
    scanVersion: data.scanVersion,
    keyOf: (item) => item.key,
    ...query,
  });
}

/** 结构结果若没有上限也可共用三态覆盖，但这里不改变既有 issue 推导。 */
export type EnabledProofreadRules = readonly ProofreadRuleId[];
