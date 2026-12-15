import { describe, expect, it, vi } from "vitest";
import { ReviewService } from "../src/vault/review-service";
import { hashReviewBody, hashReviewFields, type ReviewNote } from "../src/domain/review-fingerprint";
import { sha256Hex } from "../src/knowledge/sha256";
import { metadataPrefix } from "../src/domain/frontmatter";

const raw = "---\ntype: change\nstatus: actual\nchoice: 交出旧册\n---\n备注";
const note: ReviewNote & { contentSha256: string } = {
  path: "书/变化/决定.md", status: "actual", choice: "交出旧册",
  frontmatter: { status: "actual", choice: "交出旧册" },
  contentSha256: sha256Hex(raw),
};
const chapterRaw = "---\ntype: chapter\n---\n正文";

function harness(options: { targetRaw?: string; sourceRaw?: string } = {}) {
  const targetRaw = options.targetRaw ?? raw;
  const sourceRaw = options.sourceRaw ?? chapterRaw;
  const readLatestNote = vi.fn(async (path: string) => path === note.path
    ? { raw: targetRaw, fileCreatedTime: 10, mtime: 1 }
    : { raw: sourceRaw, fileCreatedTime: 20, mtime: 1 });
  const save = vi.fn(async (_project: string, _note: string, receipt: unknown) => ({ 书: { items: { [note.path]: receipt } } }));
  const setReceipts = vi.fn();
  const service = new ReviewService({
    repo: { readLatestNote },
    receiptStore: { save } as never,
    setReceipts,
  });
  return { service, readLatestNote, save, setReceipts };
}

const base = {
  projectPath: "书/书.md", kind: "change-actual" as const, notePath: note.path,
  note, expectedFieldsHash: hashReviewFields("change-actual", note), reviewedAt: "2026-12-15T00:00:00.000Z",
};

describe("FR-27 确认前复检", () => {
  it("字段+正文同版才签发；只保存哈希、ctime、模式和时间", async () => {
    const h = harness();
    const receipt = await h.service.confirmParsed({
      ...base, mode: "fields-and-body", sourcePaths: ["书/正文/一.md"],
      expectedBodyHashes: new Map([["书/正文/一.md", hashReviewBody(chapterRaw)!]]),
    });
    expect(receipt).toMatchObject({
      kind: "change-actual", mode: "fields-and-body", fileCreatedTime: 10,
      reviewedAt: "2026-12-15T00:00:00.000Z",
      bodySources: [{ path: "书/正文/一.md", bodySha256: hashReviewBody(chapterRaw) }],
    });
    expect(JSON.stringify(receipt)).not.toContain("交出旧册");
    expect(JSON.stringify(receipt)).not.toContain("第二段正文");
    expect(h.save).toHaveBeenCalledOnce();
    expect(h.setReceipts).toHaveBeenCalledOnce();
  });

  it("目标原文哈希不一致时拒绝签发，旧回执不被覆盖", async () => {
    const h = harness({ targetRaw: raw.replace("旧册", "新册") });
    await expect(h.service.confirmParsed({ ...base, mode: "fields-only" })).rejects.toThrow(/已变化/);
    expect(h.save).not.toHaveBeenCalled();
  });

  it("fields-only 不因无关正文新保存而中止：元数据哈希一致即可签发", async () => {
    const metadataNote = { ...note, metadataSha256: sha256Hex(metadataPrefix(raw)) };
    const changedBody = raw.replace("备注", "正文已继续写作");
    const h = harness({ targetRaw: changedBody });
    await h.service.confirmParsed({
      ...base,
      note: metadataNote,
      expectedFieldsHash: hashReviewFields("change-actual", metadataNote),
      mode: "fields-only",
    });
    expect(h.save).toHaveBeenCalledOnce();
  });

  it("字段预检哈希不一致时拒绝，即使 contentSha256 恰好来自同一旧对象也不签发", async () => {
    const h = harness();
    await expect(h.service.confirmParsed({
      ...base, expectedFieldsHash: "sha256:0000000000000000000000000000000000000000000000000000000000000000",
      mode: "fields-only",
    })).rejects.toThrow(/字段在确认前已变化/);
    expect(h.save).not.toHaveBeenCalled();
  });

  it("来源正文变化或缺少同版正文哈希时拒绝，不降级为正文已验证", async () => {
    const changed = harness({ sourceRaw: chapterRaw.replace("正文", "新正文") });
    await expect(changed.service.confirmParsed({
      ...base, mode: "fields-and-body", sourcePaths: ["书/正文/一.md"],
      expectedBodyHashes: new Map([["书/正文/一.md", hashReviewBody(chapterRaw)!]]),
    })).rejects.toThrow(/来源正文/);
    expect(changed.save).not.toHaveBeenCalled();

    const missing = harness();
    await expect(missing.service.confirmParsed({ ...base, mode: "fields-and-body", sourcePaths: ["书/正文/一.md"] }))
      .rejects.toThrow(/同版预检哈希/);
    expect(missing.save).not.toHaveBeenCalled();
  });
});
