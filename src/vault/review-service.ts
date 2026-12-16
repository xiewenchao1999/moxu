/**
 * FR-27 应用服务：确认前读取最新原文并复检，再持久化回执。
 * 不写任何 Markdown/YAML；跨文件竞态无法承诺原子一致，下一次状态计算会显示差异。
 */

import {
  canonicalReviewFields,
  createReviewReceipt,
  hashReviewFields,
  hasReviewableContent,
  reviewBodyFromRaw,
  type ReviewKind,
  type ReviewMode,
  type ReviewNote,
  type ReviewReceipt,
  type ReviewReceipts,
} from "../domain/review-fingerprint";
import { sha256Hex } from "../knowledge/sha256";
import { metadataPrefix, parseFrontmatter } from "../domain/frontmatter";
import type { NovelRepository } from "./repository";
import type { ReviewReceiptStore } from "./review-receipt-store";

/** 确认前原文/字段/来源发生变化；与 data.json 写入失败分开提示。 */
export class ReviewContentConflictError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ReviewContentConflictError";
  }
}

export interface ConfirmReviewInput {
  projectPath: string;
  kind: ReviewKind;
  notePath: string;
  /** 调用方刚展示给作者的字段哈希；必填，且必须是当前算法的 SHA-256。 */
  expectedFieldsHash: string;
  mode: ReviewMode;
  /** fields-and-body 时使用的唯一来源章；必须全部可读且边界明确。 */
  sourcePaths?: readonly string[];
  reviewedAt?: string;
}

export interface ReviewServiceHost {
  repo: Pick<NovelRepository, "readLatestNote">;
  receiptStore: ReviewReceiptStore;
  setReceipts(receipts: ReviewReceipts): void;
}

const SHA256_PATTERN = /^sha256:[0-9a-f]{64}$/;
const RELATION_FIELDS = new Set(["chapter", "characters", "prior"]);

function sameJsonValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function ownField(fm: Record<string, unknown> | undefined, field: string): boolean {
  return !!fm && Object.prototype.hasOwnProperty.call(fm, field);
}

/** 取与当前指纹算法相同的输入来源；关系始终优先使用原始 YAML。 */
function canonicalFieldValue(kind: ReviewKind, field: string, value: unknown): unknown {
  const probe = { path: "", [field]: value, frontmatter: {} } as ReviewNote;
  return canonicalReviewFields(kind, probe)[field];
}

/** 关系列表允许无序/等价写法，但 origins 必须确实来自最新 YAML 的原始项。 */
function relationOriginsMatch(field: string, note: ReviewNote, latestRaw: unknown): boolean {
  const origins = note.relationOrigins?.[field];
  if (!origins) return true;
  const rawValues = Array.isArray(latestRaw) ? latestRaw : [latestRaw];
  if (!rawValues.every((value) => typeof value === "string" || value === null || value === undefined)) return false;
  const expected = rawValues.filter((value): value is string => typeof value === "string").map((value) => value.trim()).sort();
  const actual = origins.map((origin) => origin.raw.trim()).sort();
  return sameJsonValue(actual, expected);
}

function verifiedLatestNote(kind: ReviewKind, submitted: ReviewNote, latestFrontmatter: Record<string, unknown>): ReviewNote {
  const submittedFields = canonicalReviewFields(kind, submitted);
  const verified: ReviewNote = { ...submitted, frontmatter: latestFrontmatter };
  const mismatched: string[] = [];
  for (const field of Object.keys(submittedFields)) {
    const latestValue = ownField(latestFrontmatter, field) ? latestFrontmatter[field] : undefined;
    // 后续签发只使用最新 YAML 值，避免旧记录字段与新 frontmatter 混用。
    (verified as unknown as Record<string, unknown>)[field] = latestValue;
    if (RELATION_FIELDS.has(field) && !relationOriginsMatch(field, submitted, latestValue)) {
      mismatched.push(`${field} 的链接来源`);
    }
  }
  const latestFields = canonicalReviewFields(kind, verified);
  for (const field of Object.keys(submittedFields)) {
    if (!sameJsonValue(submittedFields[field], latestFields[field])) mismatched.push(field);
    // 即使记录标量被伪造成新值，只要调用方同时携带旧 frontmatter，也不能静默混用。
    if (ownField(submitted.frontmatter, field)) {
      const submittedRaw = canonicalFieldValue(kind, field, submitted.frontmatter![field]);
      const latestRaw = canonicalFieldValue(kind, field, ownField(latestFrontmatter, field) ? latestFrontmatter[field] : undefined);
      if (!sameJsonValue(submittedRaw, latestRaw)) mismatched.push(`${field} 的 YAML 原值`);
    }
  }
  if (mismatched.length) {
    throw new ReviewContentConflictError(`复核字段与最新 YAML 不一致（${[...new Set(mismatched)].join("、")}），请重新扫描后再标记。`);
  }
  return verified;
}

export class ReviewService {
  constructor(private host: ReviewServiceHost) {}

  /**
   * note 必须来自调用方刚刚完成的原文扫描；本方法再次读取目标用于存在性、
   * ctime 与读取期间变化检查。expectedFieldsHash 防止旧表单草稿被签发。
   */
  async confirmParsed(input: ConfirmReviewInput & {
    note: ReviewNote & { contentSha256?: string };
    expectedBodyHashes?: ReadonlyMap<string, string>;
  }): Promise<ReviewReceipt> {
    if (input.note.path !== input.notePath) {
      throw new ReviewContentConflictError(`复核路径不一致：notePath=${input.notePath}，note.path=${input.note.path}；已拒绝签发。`);
    }
    if (!input.expectedFieldsHash || !SHA256_PATTERN.test(input.expectedFieldsHash)) {
      throw new ReviewContentConflictError("expectedFieldsHash 字段缺失或格式无效；必须基于当前展示字段完成同版预检后才能签发。");
    }
    if (input.mode !== "fields-only" && input.mode !== "fields-and-body") {
      throw new ReviewContentConflictError(`不支持的复核模式：${String(input.mode)}`);
    }
    if (input.kind !== "chapter-summary" && input.kind !== "entity-state" && input.kind !== "change-actual") {
      throw new ReviewContentConflictError(`不支持的复核对象类型：${String(input.kind)}`);
    }

    let latestTarget: { raw: string; fileCreatedTime?: number; mtime: number } | undefined;
    try {
      latestTarget = await this.host.repo.readLatestNote(input.notePath);
    } catch (error) {
      throw new ReviewContentConflictError(`被复核笔记读取失败：${input.notePath}；${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
    if (!latestTarget) throw new ReviewContentConflictError(`被复核笔记不存在或不可读：${input.notePath}`);

    // 不信任调用方 note.parseError：metadata cache 的旧标量不能证明最新原文可解析。
    let latestFrontmatter: Record<string, unknown> | null;
    try {
      latestFrontmatter = parseFrontmatter(latestTarget.raw);
    } catch (error) {
      throw new ReviewContentConflictError(`被复核笔记的 YAML/属性解析失败：${input.notePath}；${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
    if (latestFrontmatter === null) latestFrontmatter = {};

    // fields-only 只要求 YAML 元数据区与界面版本一致，不能因无关正文保存而中止；
    // fields-and-body 的来源正文在下方另行重读、比对 expectedBodyHashes。
    const recordedMetadataHash = input.note.metadataSha256?.replace(/^sha256:/, "");
    const recordedRawHash = input.note.contentSha256?.replace(/^sha256:/, "");
    let sameTargetVersion = false;
    if (recordedMetadataHash) {
      try {
        sameTargetVersion = recordedMetadataHash === sha256Hex(metadataPrefix(latestTarget.raw));
      } catch {
        sameTargetVersion = false;
      }
    } else if (recordedRawHash) {
      sameTargetVersion = recordedRawHash === sha256Hex(latestTarget.raw);
    }
    if (!sameTargetVersion) {
      throw new ReviewContentConflictError("被复核笔记缺少可验证的最新属性版本，或 YAML 在扫描后已变化；请刷新后重试。");
    }

    const submittedFieldsHash = hashReviewFields(input.kind, input.note);
    if (input.expectedFieldsHash !== submittedFieldsHash) {
      throw new ReviewContentConflictError("复核字段在确认前已变化，请重新打开最新内容后再标记。");
    }
    const verifiedNote = verifiedLatestNote(input.kind, input.note, latestFrontmatter);
    const currentFieldsHash = hashReviewFields(input.kind, verifiedNote);
    if (input.expectedFieldsHash !== currentFieldsHash) {
      throw new ReviewContentConflictError("复核字段与最新 YAML 的指纹不一致，请重新扫描后再标记。");
    }
    if (input.kind === "change-actual" && verifiedNote.status !== "actual") {
      throw new ReviewContentConflictError("最新 YAML 不是 actual；planned 变化不能签发 actual 复核回执。");
    }
    if (!hasReviewableContent(input.kind, verifiedNote)) {
      throw new ReviewContentConflictError("最新 YAML 缺少可复核的实际内容，不能签发回执。");
    }

    const bodySources: Array<{ path: string; bodySha256: string }> = [];
    if (input.mode === "fields-and-body") {
      if (!input.sourcePaths?.length) throw new Error("来源章缺失或不唯一，不能按正文复核。");
      for (const path of [...new Set(input.sourcePaths)]) {
        let source: { raw: string } | undefined;
        try {
          source = await this.host.repo.readLatestNote(path);
        } catch (error) {
          throw new ReviewContentConflictError(`来源章读取失败：${path}；${error instanceof Error ? error.message : String(error)}`, { cause: error });
        }
        if (!source) throw new ReviewContentConflictError(`来源章不可用：${path}`);
        const body = reviewBodyFromRaw(source.raw);
        if (!body.ok) throw new ReviewContentConflictError(`来源章 YAML 或正文边界无法安全解析：${path}；${body.reason}`, { cause: body.reason });
        const bodySha256 = `sha256:${sha256Hex(body.body)}`;
        const expected = input.expectedBodyHashes?.get(path);
        if (!expected || expected.replace(/^sha256:/, "") !== bodySha256.replace(/^sha256:/, "")) {
          throw new ReviewContentConflictError("来源正文缺少同版预检哈希或在确认前已变化，请重新扫描后再复核。");
        }
        bodySources.push({ path, bodySha256 });
      }
    }

    const receipt = createReviewReceipt({
      kind: input.kind,
      note: verifiedNote,
      mode: input.mode,
      reviewedAt: input.reviewedAt,
      fileCreatedTime: latestTarget.fileCreatedTime,
      bodySources,
    });
    const receipts = await this.host.receiptStore.save(input.projectPath, input.notePath, receipt);
    this.host.setReceipts(receipts);
    return receipt;
  }
}
