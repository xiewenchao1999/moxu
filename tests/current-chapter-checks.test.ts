import { describe, expect, it } from "vitest";
import { currentChapterChecks } from "../src/domain/current-chapter-checks";
import type { ChapterRecord, EntityRecord } from "../src/domain/types";

function chapter(body: string): ChapterRecord {
  return {
    path: "书/正文/c.md", title: "当前章", status: "draft", characters: [], links: [],
    wordCount: body.length, body, mtime: 1, size: body.length,
  };
}

const noEntities: EntityRecord[] = [];

describe("FR-28 当前章规则执行器", () => {
  it("250 条文本结果按 200 条领域批次到达末条，游标不依赖可见数组下标", () => {
    const body = Array.from({ length: 250 }, (_, i) => `第${i}句，他想了想，快速的走过。`).join("\n");
    const first = currentChapterChecks(chapter(body), noEntities, { enabled: new Set(["proofread"]), limit: 200 });
    expect(first.proofread?.total).toBeGreaterThan(200);
    expect(first.proofread?.items).toHaveLength(200);
    expect(first.proofread?.hasMore).toBe(true);
    const second = currentChapterChecks(chapter(body), noEntities, {
      enabled: new Set(["proofread"]), limit: 200,
      after: { proofread: first.proofread!.next },
    });
    const keys = [...first.proofread!.items, ...second.proofread!.items].map((issue) => issue.key);
    expect(keys.length).toBe(first.proofread!.total);
    expect(new Set(keys).size).toBe(keys.length);
    expect(second.exhaustedRules).toContain("proofread");
  });

  it("忽略后续页一条后从原游标继续，不重复、不跳过；恢复后计数复原", () => {
    const body = Array.from({ length: 80 }, () => "他快速的走过。").join("\n");
    const allFirst = currentChapterChecks(chapter(body), noEntities, { enabled: new Set(["proofread"]), limit: 10000 });
    const ignorable = allFirst.proofread!.items.find((issue) => !issue.ambiguous)!;
    const ignoredKey = ignorable.key;
    const options = {
      enabled: new Set(["proofread" as const]), limit: 10, onlyUnignored: true,
      ignoredProofread: new Set([ignoredKey]),
    };
    const afterFirst = currentChapterChecks(chapter(body), noEntities, options);
    const second = currentChapterChecks(chapter(body), noEntities, {
      ...options, after: { proofread: afterFirst.proofread!.next },
    });
    expect(second.proofread?.items.some((issue) => issue.key === ignoredKey)).toBe(false);
    expect(second.proofread?.total).toBe(allFirst.proofread!.total - 1);
    const restored = currentChapterChecks(chapter(body), noEntities, {
      ...options, ignoredProofread: new Set(), after: { proofread: afterFirst.proofread!.next },
    });
    expect(restored.proofread?.total).toBe(allFirst.proofread!.total);
    expect(restored.proofread?.unfilteredTotal).toBe(allFirst.proofread!.total);
    const staleCursor = currentChapterChecks(chapter(body), noEntities, {
      ...options, after: { proofread: "not-a-current-key" },
    });
    expect(staleCursor.failures[0].message).toContain("游标已失效");
  });

  it("敏感词 1105 条可跨批取完；空词表与读取失败不标 exhausted", () => {
    const body = "血红".repeat(1105);
    const first = currentChapterChecks(chapter(body), noEntities, {
      enabled: new Set(["sensitive"]), sensitiveWords: ["血红"], limit: 1000,
    });
    expect(first.sensitive?.total).toBe(1105);
    expect(first.sensitive?.items).toHaveLength(1000);
    const second = currentChapterChecks(chapter(body), noEntities, {
      enabled: new Set(["sensitive"]), sensitiveWords: ["血红"], limit: 1000,
      after: { sensitive: first.sensitive!.next },
    });
    expect(second.sensitive?.items).toHaveLength(105);
    expect(second.exhaustedRules).toContain("sensitive");

    const empty = currentChapterChecks(chapter("正文"), noEntities, { enabled: new Set(["sensitive"]), sensitiveWords: [] });
    expect(empty.exhaustedRules).not.toContain("sensitive");
    expect(empty.failures[0].message).toContain("词表");

    const unreadable = currentChapterChecks({ ...chapter(""), readError: "denied" }, noEntities, { enabled: new Set(["mentions"]) });
    expect(unreadable.exhaustedRules).toHaveLength(0);
    expect(unreadable.failures[0].message).toBe("denied");
  });

  it("提及逐处返回且没有 ignore 选项或字段", () => {
    const entity: EntityRecord = { path: "e.md", title: "阿照", kind: "character", aliases: [], mtime: 1, links: [] };
    const result = currentChapterChecks(chapter("阿照。阿照。阿照。"), [entity], { enabled: new Set(["mentions"]) });
    expect(result.mentions?.total).toBe(3);
    expect(result.mentions?.items).toHaveLength(3);
    expect(result.mentions?.items.every((item) => !("ignored" in item))).toBe(true);
  });
});
