import { describe, expect, it, vi } from "vitest";
import { PluginDataStore, PluginDataUnavailableError } from "../src/vault/plugin-data-store";
import { ReviewReceiptStore } from "../src/vault/review-receipt-store";
import { createReviewReceipt, type ReviewNote } from "../src/domain/review-fingerprint";

const note: ReviewNote = { path: "书/人物/林澈.md", state: "在港内", status: "active" };
const receipt = createReviewReceipt({ kind: "entity-state", note, mode: "fields-only", reviewedAt: "2026-12-15T00:00:00.000Z" });

function harness(initial: unknown, options: { raw?: string; failParse?: boolean; failRead?: boolean } = {}) {
  let data = initial;
  let raw = options.raw ?? JSON.stringify(initial);
  const saveData = vi.fn(async (next: unknown) => {
    data = next;
    raw = JSON.stringify(next);
  });
  const writeRaw = (next: string) => { raw = next; data = JSON.parse(next) as unknown; };
  const loadData = vi.fn(async () => {
    if (options.failRead) throw new Error("permission denied");
    if (options.failParse) throw new SyntaxError("Unexpected token");
    return data;
  });
  const plugin = {
    loadData,
    saveData,
    manifest: { dir: ".obsidian/plugins/moxu-writing" },
    app: {
      vault: {
        adapter: {
          exists: vi.fn(async () => true),
          read: vi.fn(async () => {
            if (options.failRead) throw new Error("permission denied");
            return raw;
          }),
        },
      },
    },
  };
  return { plugin, store: new PluginDataStore(plugin), saveData, getData: () => data, getRaw: () => raw, writeRaw };
}

describe("FR-27 data.json 安全保存", () => {
  it("单条坏回执被隔离，保存新回执时保留其他设置、历史、忽略、未知字段和坏项以外的数据", async () => {
    const initial = {
      overdueThreshold: 8,
      writingHistory: { 书: {} },
      proofreadIgnores: ["p\0r\0m\0a1"],
      sensitiveIgnored: ["s1"],
      unknownTopLevel: { keep: true },
      reviewReceipts: {
        书: { items: { "old.md": { broken: true } } },
        其他书: { items: {} },
      },
    };
    const h = harness(initial);
    const reviews = new ReviewReceiptStore(h.store);
    const loaded = await reviews.load();
    expect(loaded.书.items).toEqual({});
    await reviews.save("书", note.path, receipt);
    const saved = h.getData() as Record<string, unknown>;
    expect(saved).toMatchObject({
      overdueThreshold: 8,
      writingHistory: { 书: {} },
      proofreadIgnores: ["p\0r\0m\0a1"],
      sensitiveIgnored: ["s1"],
      unknownTopLevel: { keep: true },
      reviewReceipts: { 其他书: { items: {} } },
    });
    const savedReceipts = saved.reviewReceipts as Record<string, { items: Record<string, unknown> }>;
    expect(savedReceipts.书.items[note.path]).toEqual(receipt);
  });

  it("整体 JSON 损坏时读取进入禁写，修改设置/回执均不调用 saveData，原字节不变", async () => {
    const h = harness(null, { raw: "{broken", failParse: true });
    await expect(h.store.read()).rejects.toBeInstanceOf(PluginDataUnavailableError);
    expect(h.store.isBlocked).toBe(true);
    await expect(h.store.update((draft) => { draft.overdueThreshold = 12; })).rejects.toThrow();
    expect(h.saveData).not.toHaveBeenCalled();
    expect(h.getRaw()).toBe("{broken");
  });

  it("修复并成功重读后解除禁写", async () => {
    const h = harness({ overdueThreshold: 8 }, { raw: "{broken", failParse: true });
    await expect(h.store.read()).rejects.toThrow();
    h.writeRaw(JSON.stringify({ overdueThreshold: 8 }));
    await h.store.reload();
    expect(h.store.isBlocked).toBe(false);
    await h.store.update((draft) => { draft.overdueThreshold = 12; });
    expect(h.saveData).toHaveBeenCalledOnce();
  });

  it("并发两次更新都重读最新对象并串行合并，不覆盖另一项", async () => {
    const h = harness({ settings: { a: 1 }, reviewReceipts: {} });
    await Promise.all([
      h.store.update((draft) => { (draft.settings as Record<string, number>).a = 2; }),
      h.store.update((draft) => { (draft.settings as Record<string, number>).b = 3; }),
      new ReviewReceiptStore(h.store).save("书", note.path, receipt),
    ]);
    const saved = h.getData() as { settings: Record<string, number>; reviewReceipts: Record<string, unknown> };
    expect(saved.settings).toEqual({ a: 2, b: 3 });
    expect(saved.reviewReceipts.书).toBeDefined();
    expect(h.saveData).toHaveBeenCalledTimes(3);
  });

  it("清除当前作品只删目标项目，清除全部只删 reviewReceipts", async () => {
    const initial = {
      keep: 1,
      reviewReceipts: { 书: { items: { a: receipt } }, 其他: { items: { b: receipt } } },
    };
    const h = harness(initial);
    const reviews = new ReviewReceiptStore(h.store);
    await reviews.clearProject("书");
    expect((h.getData() as typeof initial).reviewReceipts).toEqual({ 其他: { items: { b: receipt } } });
    await reviews.clearAll();
    expect(h.getData()).toEqual({ keep: 1 });
  });
});
