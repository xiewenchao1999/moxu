/**
 * FR-28：当前章已开启规则的统一执行入口。
 * 与 UI 的 200 条渲染批次分离：limit 是领域计算批次，返回稳定游标；
 * 调用方继续 advance 直到 exhausted，才能把规则标为完成。
 */

import { proofreadChapter, type ProofreadIssue, type ProofreadRuleId } from "./proofread";
import { scanFrequencyPage, type FrequencyIssue } from "./text-frequency";
import { scanSensitiveWords, type SensitiveHit } from "./sensitive";
import { findUnlinkedMentions, type MentionDiagnostics, type MentionEntity, type MentionOptions } from "./mentions";
import type { ChapterRecord, EntityRecord } from "./types";
import { isProofreadIssueIgnored } from "./proofread";
import { isFrequencyIssueIgnored } from "./text-frequency";
import { isSensitiveHitIgnored } from "./sensitive";

export type CurrentCheckRule = "proofread" | "frequency" | "mentions" | "sensitive";

export interface CurrentChapterCheckOptions {
  enabled: ReadonlySet<CurrentCheckRule>;
  proofreadRules?: ProofreadRuleId[];
  minFrequencyCount?: number;
  /** 高频词/重复短语子开关；缺省两者都计算，保持领域旧调用行为。 */
  frequencyRules?: readonly import("./text-frequency").FrequencyRuleId[];
  sensitiveWords?: readonly string[];
  mentionEntities?: readonly MentionEntity[];
  mentionMinLength?: number;
  /** 每规则单批计算上限，默认 200；不是 UI 渲染上限。 */
  limit?: number;
  /** 各规则上一页最后稳定键/偏移；首次不传。 */
  after?: Partial<Record<CurrentCheckRule, string>>;
  frequencyOffset?: number;
  sensitiveOffset?: number;
  ignoredProofread?: ReadonlySet<string>;
  ignoredFrequency?: ReadonlySet<string>;
  ignoredSensitive?: ReadonlySet<string>;
  /** true 时从可显示结果中隐藏已忽略项；原始 total 仍保留。 */
  onlyUnignored?: boolean;
}

export interface RuleBatch<T> {
  items: T[];
  /** 应用当前忽略筛选后的总数。 */
  total: number;
  /** 未应用忽略筛选的原始命中总数。 */
  unfilteredTotal: number;
  hasMore: boolean;
  next?: string;
  error?: string;
}

function startAfterKey<T>(items: readonly T[], after: string | undefined, keyOf: (item: T) => string): number {
  if (!after) return 0;
  const index = items.findIndex((item) => keyOf(item) === after);
  if (index < 0) throw new Error("继续扫描的游标已失效或正文已变化，请重新扫描当前章。");
  return index + 1;
}

export interface CurrentChapterCheckResult {
  path: string;
  proofread?: RuleBatch<ProofreadIssue>;
  frequency?: RuleBatch<FrequencyIssue>;
  mentions?: RuleBatch<import("./scan-session").FlatMention>;
  sensitive?: RuleBatch<SensitiveHit>;
  mentionDiagnostics?: MentionDiagnostics;
  /** 供覆盖模型使用；只有 hasMore=false 的规则才算 exhausted。 */
  exhaustedRules: CurrentCheckRule[];
  failures: Array<{ rule: CurrentCheckRule; message: string }>;
}

export function currentChapterChecks(
  chapter: ChapterRecord,
  entities: readonly EntityRecord[],
  options: CurrentChapterCheckOptions,
): CurrentChapterCheckResult {
  const limit = options.limit ?? 200;
  const result: CurrentChapterCheckResult = { path: chapter.path, exhaustedRules: [], failures: [] };
  if (chapter.readError || chapter.parseError) {
    const reason = chapter.readError ?? chapter.parseError ?? "章节不可读";
    for (const rule of options.enabled) result.failures.push({ rule, message: reason });
    return result;
  }

  if (options.enabled.has("proofread")) {
    try {
      // 现有校对器一次返回全量；此处按稳定位置切批，并用 after 键定位。
      const all = proofreadChapter(chapter, { rules: options.proofreadRules });
      const ignored = options.onlyUnignored ? options.ignoredProofread : undefined;
      const start = startAfterKey(all, options.after?.proofread, (issue) => issue.key);
      const items: ProofreadIssue[] = [];
      let lastChecked = start - 1;
      for (let index = start; index < all.length; index += 1) {
        lastChecked = index;
        if (ignored && isProofreadIssueIgnored(all[index], ignored)) continue;
        items.push(all[index]);
        if (items.length >= limit) break;
      }
      const hasMore = lastChecked + 1 < all.length;
      result.proofread = {
        items, total: all.filter((issue) => !ignored || !isProofreadIssueIgnored(issue, ignored)).length,
        unfilteredTotal: all.length,
        hasMore,
        ...(hasMore ? { next: all[lastChecked].key } : {}),
      };
      if (!hasMore) result.exhaustedRules.push("proofread");
    } catch (error) {
      result.failures.push({ rule: "proofread", message: error instanceof Error ? error.message : String(error) });
    }
  }

  if (options.enabled.has("frequency")) {
    try {
      // 高频需要全章词频；先取全量稳定结果，再按原始位置游标过滤忽略项。
      const page = scanFrequencyPage(chapter, {
        minCount: options.minFrequencyCount,
        maxIssues: Number.MAX_SAFE_INTEGER,
        offset: 0,
        rules: options.frequencyRules,
      });
      const ignored = options.onlyUnignored ? options.ignoredFrequency : undefined;
      const start = startAfterKey(page.issues, options.after?.frequency, (issue) => issue.key);
      const items: FrequencyIssue[] = [];
      let lastChecked = start - 1;
      for (let index = start; index < page.issues.length; index += 1) {
        lastChecked = index;
        if (ignored && isFrequencyIssueIgnored(page.issues[index], ignored)) continue;
        items.push(page.issues[index]);
        if (items.length >= limit) break;
      }
      const hasMore = lastChecked + 1 < page.issues.length;
      result.frequency = {
        items,
        total: page.issues.filter((issue) => !ignored || !isFrequencyIssueIgnored(issue, ignored)).length,
        unfilteredTotal: page.issues.length,
        hasMore,
        ...(hasMore ? { next: page.issues[lastChecked].key } : {}),
      };
      if (!hasMore) result.exhaustedRules.push("frequency");
    } catch (error) {
      result.failures.push({ rule: "frequency", message: error instanceof Error ? error.message : String(error) });
    }
  }

  if (options.enabled.has("mentions")) {
    try {
      const diagnostics: MentionDiagnostics = { ambiguous: [], skippedShortNames: [] };
      const mentionOptions: MentionOptions = { minLength: options.mentionMinLength, diagnostics };
      const groups = findUnlinkedMentions(
        [{ path: chapter.path, title: chapter.title, body: chapter.body }],
        options.mentionEntities ?? entities, mentionOptions,
      );
      const all = groups.flatMap((group) => group.chapters.flatMap((source) => source.occurrences.map((occurrence) => ({
        key: `${group.entityPath}\0${chapter.path}\0${occurrence.line}\0${occurrence.column}\0${occurrence.match}`,
        entityPath: group.entityPath,
        entityTitle: group.entityTitle,
        path: chapter.path,
        chapterTitle: chapter.title,
        ...occurrence,
      }))));
      all.sort((a, b) => a.line - b.line || a.column - b.column || a.key.localeCompare(b.key));
      const start = startAfterKey(all, options.after?.mentions, (item) => item.key);
      const end = Math.min(all.length, start + limit);
      const items = all.slice(start, end);
      const hasMore = end < all.length;
      result.mentions = {
        items, total: all.length, unfilteredTotal: all.length, hasMore,
        ...(hasMore ? { next: items.at(-1)?.key } : {}),
      };
      result.mentionDiagnostics = diagnostics;
      if (!hasMore) result.exhaustedRules.push("mentions");
    } catch (error) {
      result.failures.push({ rule: "mentions", message: error instanceof Error ? error.message : String(error) });
    }
  }

  if (options.enabled.has("sensitive")) {
    try {
      const words = options.sensitiveWords ?? [];
      if (!words.length) {
        result.failures.push({ rule: "sensitive", message: "词表为空或未成功读取，敏感词未完成扫描。" });
      } else {
        // 一次取得全章稳定命中后按原始 key 推进；忽略只影响可见性。
        const page = scanSensitiveWords([chapter], words, { maxHits: Number.MAX_SAFE_INTEGER });
        const ignored = options.onlyUnignored ? options.ignoredSensitive : undefined;
        const start = startAfterKey(page.hits, options.after?.sensitive, (hit) => hit.key);
        const items: SensitiveHit[] = [];
        let lastChecked = start - 1;
        for (let index = start; index < page.hits.length; index += 1) {
          lastChecked = index;
          if (ignored && isSensitiveHitIgnored(page.hits[index], ignored)) continue;
          items.push(page.hits[index]);
          if (items.length >= limit) break;
        }
        const hasMore = lastChecked + 1 < page.hits.length;
        result.sensitive = {
          items,
          total: page.hits.filter((hit) => !ignored || !isSensitiveHitIgnored(hit, ignored)).length,
          unfilteredTotal: page.total,
          hasMore,
          ...(hasMore ? { next: page.hits[lastChecked].key } : {}),
        };
        if (!hasMore) result.exhaustedRules.push("sensitive");
      }
    } catch (error) {
      result.failures.push({ rule: "sensitive", message: error instanceof Error ? error.message : String(error) });
    }
  }

  return result;
}
