import { describe, expect, it } from "vitest";
import { buildReferenceIndex } from "../src/domain/reference-index";
import { searchChanges } from "../src/domain/change-search";
import {
  createReviewReceipt,
  evaluateReviewReceipt,
  hashReviewBody,
  type ReviewNote,
} from "../src/domain/review-fingerprint";
import { scanSensitiveWords } from "../src/domain/sensitive";
import { pageStableScanItems } from "../src/domain/scan-result-page";
import type { ChapterRecord, EntityRecord } from "../src/domain/types";
import type { ChangeRecord } from "../src/domain/changes";

/** 不经过 UI 的 v0.4 主链：引用 → 变化 → 回执 → 最新正文扫描 → 末条。 */
describe("v0.4 领域端到端主链", () => {
  it("从显式引用定位变化，回执发现双变化，重扫后完整到达最后一条", () => {
    const entity: EntityRecord = { path: "书/人物/林澈.md", title: "林澈", kind: "character", aliases: [], mtime: 1, links: [] };
    const chapter: ChapterRecord = {
      path: "书/正文/第一章.md", title: "第一章", status: "draft", characters: [entity.path],
      links: [], wordCount: 10, body: "---\ntype: chapter\n---\n旧正文。", mtime: 1, size: 20,
    };
    const change: ChangeRecord = {
      path: "书/变化/决定.md", title: "决定", status: "actual", chapter: chapter.path,
      characters: [entity.path], choice: "交出旧册", after: "沉默", prior: [], links: [], mtime: 1,
    };

    const index = buildReferenceIndex({ chapters: [chapter], changes: [change], entities: [entity] });
    expect(index.entriesFor(entity.path).map((entry) => entry.path)).toEqual([chapter.path, change.path]);
    const found = searchChanges([change], [chapter], [entity], { query: "旧册" });
    expect(found[0].change.path).toBe(change.path);

    const note = change as ReviewNote;
    const receipt = createReviewReceipt({
      kind: "change-actual", note, mode: "fields-and-body", reviewedAt: "2026-12-15T00:00:00.000Z",
      bodySources: [{ path: chapter.path, bodySha256: hashReviewBody(chapter.body)! }],
    });
    expect(evaluateReviewReceipt({
      kind: "change-actual", notePath: change.path, note, receipt, sources: [{ path: chapter.path, raw: chapter.body }],
    }).status).toBe("current");

    const changed: ChangeRecord = { ...change, after: "说出真相" };
    const changedChapter = { ...chapter, body: "---\ntype: chapter\n---\n新正文。" };
    const stale = evaluateReviewReceipt({
      kind: "change-actual", notePath: change.path, note: changed, receipt,
      sources: [{ path: chapter.path, raw: changedChapter.body }],
    });
    expect(stale.fieldsChanged).toBe(true);
    expect(stale.bodyChanged).toBe(true);

    const latest = changedChapter.body;
    const hits = scanSensitiveWords([{ path: chapter.path, title: chapter.title, body: latest }], ["正文"], { maxHits: 1 });
    // 换一个有 201 个命中的词表，验证重扫结果不是旧快照且游标能到末条。
    const manyBody = `---\ntype: chapter\n---\n${"敏感".repeat(201)}`;
    const freshHits = scanSensitiveWords([{ path: chapter.path, title: chapter.title, body: manyBody }], ["敏感"], { maxHits: 1000 });
    const page = pageStableScanItems(freshHits.hits, {
      scanVersion: "fresh", keyOf: (hit) => hit.key, limit: 200,
    });
    expect(page.remaining).toBe(1);
    const last = pageStableScanItems(freshHits.hits, {
      scanVersion: "fresh", keyOf: (hit) => hit.key, after: page.nextCursor, limit: 200,
    });
    expect([...page.items, ...last.items]).toHaveLength(201);
    expect(new Set([...page.items, ...last.items].map((hit) => hit.key)).size).toBe(201);
    expect(hits.total).toBe(1);
  });
});
