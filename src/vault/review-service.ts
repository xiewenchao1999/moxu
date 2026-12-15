/**
 * FR-27 应用服务：确认前读取最新原文并复检，再持久化回执。
 * 不写任何 Markdown/YAML；跨文件竞态无法承诺原子一致，下一次状态计算会显示差异。
 */

import {
  createReviewReceipt,
  hashReviewFields,
  reviewBodyFromRaw,
  type ReviewKind,
  type ReviewMode,
  type ReviewNote,
  type ReviewReceipt,
  type ReviewReceipts,
} from "../domain/review-fingerprint";
import { sha256Hex } from "../knowledge/sha256";
import type { NovelRepository } from "./repository";
import type { ReviewReceiptStore } from "./review-receipt-store";

export interface ConfirmReviewInput {
  projectPath: string;
  kind: ReviewKind;
  notePath: string;
  /** 调用方刚展示给作者的字段哈希；提供时，签发前必须仍一致。 */
  expectedFieldsHash?: string;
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
    const latestTarget = await this.host.repo.readLatestNote(input.notePath);
    if (!latestTarget) throw new Error("被复核笔记不存在或不可读，请刷新后重试。");
    const latestRawHash = sha256Hex(latestTarget.raw);
    const recordedRawHash = input.note.contentSha256?.replace(/^sha256:/, "");
    if (!recordedRawHash || recordedRawHash !== latestRawHash) {
      throw new Error("被复核笔记缺少可验证的最新原文哈希，或在扫描后已变化；请刷新后重试。");
    }
    const currentFieldsHash = hashReviewFields(input.kind, input.note);
    if (input.expectedFieldsHash && input.expectedFieldsHash !== currentFieldsHash) {
      throw new Error("复核字段在确认前已变化，请重新打开最新内容后再标记。");
    }

    const bodySources: Array<{ path: string; bodySha256: string }> = [];
    if (input.mode === "fields-and-body") {
      if (!input.sourcePaths?.length) throw new Error("来源章缺失或不唯一，不能按正文复核。");
      for (const path of [...new Set(input.sourcePaths)]) {
        const source = await this.host.repo.readLatestNote(path);
        if (!source) throw new Error(`来源章不可用：${path}`);
        const body = reviewBodyFromRaw(source.raw);
        if (!body.ok) throw new Error(`来源章 YAML 或正文边界无法安全解析：${path}`);
        const bodySha256 = `sha256:${sha256Hex(body.body)}`;
        const expected = input.expectedBodyHashes?.get(path);
        if (!expected || expected.replace(/^sha256:/, "") !== bodySha256.replace(/^sha256:/, "")) {
          throw new Error("来源正文缺少同版预检哈希或在确认前已变化，请重新扫描后再复核。");
        }
        bodySources.push({ path, bodySha256 });
      }
    }

    const receipt = createReviewReceipt({
      kind: input.kind,
      note: input.note,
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
