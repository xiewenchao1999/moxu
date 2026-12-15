/** FR-27 回执持久化：只写 data.json.reviewReceipts，不接触 Markdown。 */

import {
  normalizeReviewReceipts,
  type ReviewKind,
  type ReviewReceipt,
  type ReviewReceipts,
} from "../domain/review-fingerprint";
import { childObject, PluginDataContractError, type PluginDataObject, PluginDataStore } from "./plugin-data-store";

export class ReviewReceiptStore {
  constructor(private data: PluginDataStore) {}

  /** 从最新 data.json 读取并隔离坏项；整体不可读时抛错且不返回空对象冒充成功。 */
  async load(): Promise<ReviewReceipts> {
    const raw = await this.data.read();
    return normalizeReviewReceipts(raw.reviewReceipts);
  }

  /** 保存同一对象最新回执；其他项目、其他笔记与未知字段均保留。 */
  async save(projectPath: string, notePath: string, receipt: ReviewReceipt): Promise<ReviewReceipts> {
    return this.data.update((draft) => {
      const root = this.reviewRoot(draft, true)!;
      const project = childObject(root, projectPath, { label: "作品复核回执" })!;
      const items = childObject(project, "items", { label: "作品回执 items" })!;
      items[notePath] = receipt as unknown as PluginDataObject;
      return normalizeReviewReceipts(draft.reviewReceipts);
    });
  }

  /** 明确确认后清除当前作品；不自动 GC 无主路径。 */
  async clearProject(projectPath: string): Promise<ReviewReceipts> {
    return this.data.update((draft) => {
      const root = this.reviewRoot(draft, false);
      if (root) delete root[projectPath];
      return normalizeReviewReceipts(draft.reviewReceipts);
    });
  }

  /** 明确确认后清除全部作品；只删除 reviewReceipts，不影响其他顶层字段。 */
  async clearAll(): Promise<ReviewReceipts> {
    return this.data.update((draft) => {
      delete draft.reviewReceipts;
      return {};
    });
  }

  private reviewRoot(draft: PluginDataObject, create: boolean): PluginDataObject | undefined {
    const current = draft.reviewReceipts;
    if (current === undefined) {
      if (!create) return undefined;
      const root: PluginDataObject = {};
      draft.reviewReceipts = root;
      return root;
    }
    if (!current || typeof current !== "object" || Array.isArray(current)) {
      throw new PluginDataContractError("reviewReceipts 不是对象；为避免覆盖未知数据，已停止保存。");
    }
    return current as PluginDataObject;
  }
}

export function receiptKey(notePath: string, kind: ReviewKind): string {
  // items 以 notePath 为键；同一笔记三类 kind 当前互斥，但保留显式校验入口。
  return `${notePath}\u0000${kind}`;
}
