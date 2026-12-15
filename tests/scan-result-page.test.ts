import { describe, expect, it } from "vitest";
import { pageStableScanItems, summarizeScanCoverage } from "../src/domain/scan-result-page";
import { scanFrequencyPage, type FrequencyIssue } from "../src/domain/text-frequency";
import { scanSensitiveWords, type SensitiveHit } from "../src/domain/sensitive";
import { findUnlinkedMentions, type MentionDiagnostics } from "../src/domain/mentions";
import { chapterRawVersion, flattenMentions, pageMentions, staleChapterPaths, type ScanSessionData } from "../src/domain/scan-session";
import { isProofreadIssueIgnored, type ProofreadIssue } from "../src/domain/proofread";

function items(count: number) {
  return Array.from({ length: count }, (_, index) => ({ key: `k${index}`, index }));
}

function pageAll(count: number, ignored: ReadonlySet<string>) {
  const all = items(count);
  const pages: string[] = [];
  let after: string | undefined;
  let remaining = count;
  for (let round = 0; round < 20; round += 1) {
    const page = pageStableScanItems(all, {
      scanVersion: "s1", keyOf: (item) => item.key, after, limit: 200,
      filter: (item) => !ignored.has(item.key),
    });
    pages.push(...page.items.map((item) => item.key));
    remaining = page.remaining;
    if (!page.nextCursor) {
      expect(page.exhausted).toBe(true);
      return { pages, remaining };
    }
    after = page.nextCursor;
  }
  throw new Error("分页未结束");
}

describe("FR-28 稳定游标与三态覆盖", () => {
  it("250 条：首批 200、剩余 50，继续后恰好 250 个不同结果", () => {
    const all = items(250);
    const first = pageStableScanItems(all, { scanVersion: "s", keyOf: (item) => item.key, limit: 200 });
    expect([first.total, first.filteredTotal, first.returned, first.remaining]).toEqual([250, 250, 200, 50]);
    expect(first.nextCursor).toBeDefined();
    const second = pageStableScanItems(all, {
      scanVersion: "s", keyOf: (item) => item.key, after: first.nextCursor, limit: 200,
    });
    const keys = [...first.items, ...second.items].map((item) => item.key);
    expect(keys).toHaveLength(250);
    expect(new Set(keys).size).toBe(250);
    expect(second.remaining).toBe(0);
    expect(second.nextCursor).toBeUndefined();
  });

  it("整批、+1、空页与过期扫描版本均有明确结果", () => {
    const exactly = pageStableScanItems(items(200), { scanVersion: "s", keyOf: (i) => i.key, limit: 200 });
    expect(exactly.nextCursor).toBeUndefined();
    const plusOne = pageStableScanItems(items(201), { scanVersion: "s", keyOf: (i) => i.key, limit: 200 });
    expect(plusOne.remaining).toBe(1);
    const empty = pageStableScanItems<{ key: string; index: number }>([], { scanVersion: "s", keyOf: (i) => i.key });
    expect(empty.items).toEqual([]);
    expect(empty.exhausted).toBe(true);
    expect(() => pageStableScanItems(items(2), { scanVersion: "other", keyOf: (i) => i.key, after: exactly.nextCursor })).not.toThrow();
    expect(() => pageStableScanItems(items(201), {
      scanVersion: "new", keyOf: (i) => i.key, after: plusOne.nextCursor,
    })).toThrow(/游标已过期/);
  });

  it("跨页忽略：未加载页中的项也能从独立集合恢复，游标不跳过后续", () => {
    const ignored = new Set<string>();
    const first = pageAll(250, ignored);
    expect(first.pages).toHaveLength(250);
    // 忽略位于第二页的 k220 后，从第一页游标继续仍应到达其余所有项。
    ignored.add("k220");
    const afterFirst = pageStableScanItems(items(250), {
      scanVersion: "s1", keyOf: (item) => item.key, limit: 200,
    });
    const second = pageStableScanItems(items(250), {
      scanVersion: "s1", keyOf: (item) => item.key, after: afterFirst.nextCursor,
      filter: (item) => !ignored.has(item.key), limit: 200,
    });
    expect(second.items.some((item) => item.key === "k220")).toBe(false);
    expect(second.items).toHaveLength(49);
    ignored.delete("k220");
    const restored = pageStableScanItems(items(250), {
      scanVersion: "s1", keyOf: (item) => item.key, after: afterFirst.nextCursor,
      filter: (item) => !ignored.has(item.key), limit: 200,
    });
    expect(restored.items).toHaveLength(50);
    expect(restored.items.some((item) => item.key === "k220")).toBe(true);
  });

  it("complete/partial/failed：仅本章不等于全作品完成；失败章不计 0 命中", () => {
    const rules = ["proofread", "mentions"];
    const complete = summarizeScanCoverage({
      scope: "current-chapter", chapters: [{ path: "c1", status: "complete", completedRules: rules, exhaustedRules: rules }],
      enabledRules: rules, projectChapterPaths: ["c1"],
    });
    expect(complete.status).toBe("complete");
    expect(complete.statusByScope.project).toBe("complete");

    const onlyChapter = summarizeScanCoverage({
      scope: "current-chapter", chapters: [{ path: "c1", status: "complete", completedRules: rules }],
      enabledRules: rules, projectChapterPaths: ["c1", "c2"],
    });
    expect(onlyChapter.status).toBe("complete");
    expect(onlyChapter.statusByScope.project).toBe("partial");

    const partial = summarizeScanCoverage({
      scope: "project",
      chapters: [
        { path: "c1", status: "complete", completedRules: ["proofread"] },
        { path: "c2", status: "pending", completedRules: [] },
      ],
      enabledRules: rules,
    });
    expect(partial.status).toBe("partial");
    expect(partial.pendingChapterPaths).toContain("c2");
    expect(partial.pendingRules.find((item) => item.path === "c2")?.rules).toEqual(rules);
    expect(partial.pendingRules.find((item) => item.path === "c1")?.rules).toEqual(["mentions"]);

    const failed = summarizeScanCoverage({ scope: "project", chapters: [], enabledRules: rules, fatal: true });
    expect(failed.status).toBe("failed");
    const readFailure = summarizeScanCoverage({
      scope: "project", chapters: [{ path: "bad", status: "failed", completedRules: [] }], enabledRules: rules,
      failures: [{ path: "bad", code: "read-error", message: "denied", retryable: true }],
    });
    expect(readFailure.status).toBe("failed");
    const batchFailure = summarizeScanCoverage({
      scope: "current-chapter",
      chapters: [{ path: "c1", status: "complete", completedRules: rules, exhaustedRules: rules }],
      enabledRules: rules,
      failures: [{ path: "c1", rule: "mentions", code: "batch-error", message: "下一批失败", retryable: true }],
    });
    expect(batchFailure.status).toBe("partial");
    expect(batchFailure.incompleteBatches).toHaveLength(1);
  });

  it("扫描后仅正文哈希变化的章进入待重扫，YAML 元数据变化不在此列", () => {
    const before = [{ path: "c1", rawSha256: "a" }, { path: "c2", rawSha256: "b" }];
    expect(staleChapterPaths(before, [{ path: "c1", rawSha256: "a2" }, { path: "c2", rawSha256: "b" }])).toEqual(["c1"]);
    expect(staleChapterPaths(before, [{ path: "c1", rawSha256: "a" }, { path: "c2", rawSha256: "b" }])).toEqual([]);

    const rawBefore = { path: "c.md", body: "---\nsummary: 旧\n---\n正文不变。" } as const;
    const yamlChanged = { ...rawBefore, body: "---\nsummary: 新\n---\n正文不变。" };
    const bodyChanged = { ...rawBefore, body: "---\nsummary: 旧\n---\n正文已变。" };
    expect(staleChapterPaths([chapterRawVersion(rawBefore)], [chapterRawVersion(yamlChanged)])).toEqual([]);
    expect(staleChapterPaths([chapterRawVersion(rawBefore)], [chapterRawVersion(bodyChanged)])).toEqual(["c.md"]);
  });
});

describe("FR-28 各规则真实总数与后续批次", () => {
  it("高频超过旧上限 20 后可取得第 21 条及之后，total 不是截断数组长度", () => {
    // 每个“对不起对不起”都会形成一个重复短语；用不同行避免锚点歧义。
    const body = Array.from({ length: 35 }, () => "他说对不起对不起。").join("\n");
    const source = { path: "c.md", title: "章", body };
    const first = scanFrequencyPage(source, { maxIssues: 20 });
    expect(first.total).toBeGreaterThan(20);
    expect(first.issues).toHaveLength(20);
    expect(first.hasMore).toBe(true);
    const second = scanFrequencyPage(source, { maxIssues: 20, offset: first.nextOffset });
    expect(second.issues.length).toBeGreaterThan(0);
    expect(second.issues[0].key).not.toBe(first.issues[0].key);
    const allKeys = new Set([...first.issues, ...second.issues].map((item: FrequencyIssue) => item.key));
    expect(allKeys.size).toBe(40);
  });

  it("敏感词超过 1000 后 total、nextOffset 与实际可达末条一致", () => {
    const body = Array.from({ length: 1105 }, () => "血红").join("。");
    const source = { path: "c.md", title: "章", body };
    const first = scanSensitiveWords([source], ["血红"], { maxHits: 1000 });
    expect(first.total).toBe(1105);
    expect(first.hits).toHaveLength(1000);
    expect(first.hasMore).toBe(true);
    const second = scanSensitiveWords([source], ["血红"], { maxHits: 1000, offset: first.nextOffset });
    expect(second.hits).toHaveLength(105);
    expect(second.hasMore).toBe(false);
    const keys = [...first.hits, ...second.hits].map((hit: SensitiveHit) => hit.key);
    expect(new Set(keys).size).toBe(1105);
  });

  it("同一章 3 处、跨 2 章共 5 处提及全部展开；歧义名称不归任一实体", () => {
    const entities = [
      { path: "a.md", title: "林澈", aliases: ["阿澈"] },
      { path: "b.md", title: "林澈", aliases: [] },
      { path: "c.md", title: "阿照", aliases: [] },
    ];
    const chapters = [
      { path: "1.md", title: "一", body: "林澈与阿照。林澈。阿照。" },
      { path: "2.md", title: "二", body: "林澈与阿照。" },
    ];
    const diagnostics: MentionDiagnostics = { ambiguous: [], skippedShortNames: [] };
    const groups = findUnlinkedMentions(chapters, entities, { diagnostics });
    expect(diagnostics.ambiguous).toHaveLength(1);
    expect(diagnostics.ambiguous[0]).toMatchObject({ name: "林澈", candidatePaths: ["a.md", "b.md"] });
    // “林澈”被两个实体共享而整体跳过；阿照唯一，共 3 处。
    expect(groups).toHaveLength(1);
    expect(groups[0].entityPath).toBe("c.md");
    expect(groups[0].total).toBe(3);
    expect(flattenMentions(groups)).toHaveLength(3);
    expect(groups.some((group) => group.entityPath === "a.md" || group.entityPath === "b.md")).toBe(false);

    const uniqueEntities = [entities[0], entities[2]];
    const uniqueGroups = findUnlinkedMentions(chapters, uniqueEntities);
    const flat = flattenMentions(uniqueGroups);
    const lin = flat.filter((row) => row.entityPath === "a.md");
    expect(lin).toHaveLength(3);
    expect(lin.filter((row) => row.path === "1.md")).toHaveLength(2);
    expect(lin.every((row) => row.line >= 1 && row.column >= 1)).toBe(true);
  });

  it("提及游标不读取任何忽略集合；proofread 忽略仍兼容新旧键", () => {
    const groups = findUnlinkedMentions(
      [{ path: "1.md", title: "一", body: "阿照阿照阿照" }],
      [{ path: "c.md", title: "阿照" }],
    );
    const data: ScanSessionData = {
      scanVersion: "s", chapters: [], proofread: [], frequency: [], sensitive: [], mentions: groups,
    };
    const page = pageMentions(data, { limit: 2 });
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).toBeDefined();
    expect("ignored" in page.items[0]).toBe(false);

    const issue = {
      key: "new", legacyKey: "old", ambiguous: false,
    } as ProofreadIssue;
    expect(isProofreadIssueIgnored(issue, new Set(["new"]))).toBe(true);
    expect(isProofreadIssueIgnored(issue, new Set(["old"]))).toBe(true);
    expect(isProofreadIssueIgnored({ ...issue, ambiguous: true }, new Set(["new"]))).toBe(false);
  });
});
