import { describe, expect, it } from "vitest";
import {
  createMentionBatchScanner,
  createProofreadBatchScanner,
  stableBatchScanVersion,
} from "../src/domain/scan-batch";
import { proofreadChapters, type ProofreadRuleId } from "../src/domain/proofread";
import { findUnlinkedMentions, type MentionDiagnostics, type MentionEntity } from "../src/domain/mentions";
import { decodeScanCursor, encodeScanCursor } from "../src/domain/scan-result-page";
import { pageMentions, pageProofread } from "../src/domain/scan-session";

const RULES: ProofreadRuleId[] = ["mixed-punctuation", "repeated-punctuation", "space-punctuation", "repeated-word", "de-suspect"];

function chapters(count = 7) {
  return Array.from({ length: count }, (_, index) => ({
    path: `书/正文/第${index + 1}章.md`,
    title: `第${index + 1}章`,
    body: `---\ntype: chapter\norder: ${(index + 1) * 10}\n---\n`
      + `第${index + 1}章，他快速的走过，说:好的。`
      + (index % 3 === 0 ? "林澈和阿澈在码头。" : "她慢慢走回屋。"),
  }));
}

const entities: MentionEntity[] = [
  { path: "书/人物/林澈.md", title: "林澈", aliases: ["阿澈"], kind: "character" },
  { path: "书/人物/阿照.md", title: "阿照", aliases: [], kind: "character" },
  { path: "书/人物/旧档/林澈.md", title: "旧档林澈", aliases: ["阿澈"], kind: "character" },
  { path: "书/人物/小.md", title: "小", aliases: [], kind: "character" },
];

describe("H1 校对批次扫描", () => {
  it("分章批次累计结果与完整 proofreadChapters 完全一致，可暂停继续", () => {
    const sources = chapters();
    const full = proofreadChapters(sources, { rules: RULES });
    const scanner = createProofreadBatchScanner(sources, { rules: RULES, maxChapters: 2 });
    const batches = [];
    while (!scanner.done) batches.push(scanner.nextBatch());
    expect(batches.map((batch) => batch.processedChapterPaths.length)).toEqual([2, 2, 2, 1]);
    expect(batches.map((batch) => batch.completedChapters)).toEqual([2, 4, 6, 7]);
    expect(batches.map((batch) => batch.remainingChapters)).toEqual([5, 3, 1, 0]);
    expect(batches.at(-1)?.exhausted).toBe(true);
    expect(batches.at(-1)?.nextCursor).toBeUndefined();
    expect(batches.every((batch) => batch.exhausted === false)).toBe(false);
    expect(scanner.items).toEqual(full);
    expect(batches.flatMap((batch) => batch.items)).toEqual(full);
    expect(batches.at(-1)?.accumulated).toEqual(full);
    expect(scanner.done).toBe(true);
    const empty = scanner.nextBatch();
    expect(empty.items).toEqual([]);
    expect(empty.exhausted).toBe(true);
    expect(empty.processedChapterPaths).toEqual([]);
  });

  it("稳定游标可解码、版本一致；时间片批次至少推进一章", () => {
    const sources = chapters(4);
    const scanner = createProofreadBatchScanner(sources, { rules: RULES, maxChapters: 100, maxDurationMs: 0.000001 });
    const first = scanner.nextBatch();
    expect(first.processedChapterPaths).toHaveLength(1);
    expect(first.nextCursor).toBe(scanner.cursor);
    const decoded = decodeScanCursor(first.nextCursor!);
    expect(decoded).toEqual({ scanVersion: scanner.scanVersion, lastKey: sources[0].path });
    const second = scanner.nextBatch();
    expect(second.processedChapterPaths).toEqual([sources[1].path]);
    expect(second.completedChapters).toBe(2);
    // 相同内容的新扫描器得到同一版本与同一游标编码
    expect(createProofreadBatchScanner(sources, { rules: RULES }).scanVersion).toBe(scanner.scanVersion);
    expect(stableBatchScanVersion(sources)).toBe(scanner.scanVersion);
    expect(encodeScanCursor({ scanVersion: scanner.scanVersion, lastKey: sources[0].path })).toBe(first.nextCursor);
  });

  it("从游标新建扫描器继续不重算已完成章节，累计结果与完整扫描一致", () => {
    const sources = chapters(6);
    const full = proofreadChapters(sources, { rules: RULES });
    const firstScanner = createProofreadBatchScanner(sources, { rules: RULES, maxChapters: 2 });
    const first = firstScanner.nextBatch();
    const resumed = createProofreadBatchScanner(sources, {
      rules: RULES,
      maxChapters: 2,
      after: first.nextCursor,
      initialItems: firstScanner.items,
    });
    expect(resumed.completedChapters).toBe(2);
    expect(resumed.done).toBe(false);
    const processed: string[] = [...first.processedChapterPaths];
    while (!resumed.done) {
      const batch = resumed.nextBatch();
      processed.push(...batch.processedChapterPaths);
    }
    // 前两章只由第一次批次处理，不在续扫中重复出现
    expect(processed).toEqual(sources.map((chapter) => chapter.path));
    expect(new Set(processed).size).toBe(sources.length);
    expect(resumed.items).toEqual(full);
  });

  it("正文变化使旧游标失效；扫描中途被改也会拒绝继续", () => {
    const sources = chapters(4).map((chapter) => ({ ...chapter }));
    const scanner = createProofreadBatchScanner(sources, { rules: RULES, maxChapters: 1 });
    const first = scanner.nextBatch();
    const original = sources[1].body;
    sources[1].body = `${original}\n新增内容。`;
    expect(() => scanner.nextBatch()).toThrow(/正文已变化/);

    const mutatedSnapshot = chapters(4);
    const versionBefore = stableBatchScanVersion(mutatedSnapshot);
    const validCursor = encodeScanCursor({ scanVersion: versionBefore, lastKey: mutatedSnapshot[0].path });
    mutatedSnapshot[0].body += "\n改";
    expect(() => createProofreadBatchScanner(mutatedSnapshot, { rules: RULES, after: validCursor }))
      .toThrow(/游标已过期或损坏/);
    expect(() => createProofreadBatchScanner(chapters(4), { rules: RULES, after: "v1:bad:bad" }))
      .toThrow(/游标已过期或损坏/);
    expect(() => createProofreadBatchScanner(chapters(4), {
      rules: RULES,
      after: encodeScanCursor({ scanVersion: versionBefore, lastKey: "不存在.md" }),
    })).toThrow(/游标对应的章节已不存在/);
    expect(first.nextCursor).toBeDefined();
  });

  it("空章节列表立即完成；toScanSessionData 可接入既有稳定分页", () => {
    const empty = createProofreadBatchScanner([], { rules: RULES });
    expect(empty.done).toBe(true);
    expect(empty.nextBatch().exhausted).toBe(true);

    const sources = chapters(5);
    const scanner = createProofreadBatchScanner(sources, { rules: RULES });
    while (!scanner.done) scanner.nextBatch();
    const page = pageProofread(scanner.toScanSessionData(), { limit: 2 });
    expect(page.items).toHaveLength(2);
    expect(page.total).toBe(scanner.items.length);
    expect(page.exhausted).toBe(false);
  });
});

describe("H1 提及批次扫描", () => {
  it("分章批次累计分组与完整 findUnlinkedMentions 一致，诊断不丢失", () => {
    const sources = chapters(9);
    const diagnostics: MentionDiagnostics = { ambiguous: [], skippedShortNames: [] };
    const full = findUnlinkedMentions(sources, entities, { diagnostics });
    const scanner = createMentionBatchScanner(sources, entities, { maxChapters: 2, diagnostics: { ambiguous: [], skippedShortNames: [] } });
    const batches = [];
    while (!scanner.done) batches.push(scanner.nextBatch({ maxChapters: 2 }));
    expect(batches.map((batch) => batch.processedChapterPaths.length)).toEqual([2, 2, 2, 2, 1]);
    expect(batches.at(-1)?.exhausted).toBe(true);
    expect(scanner.groups).toEqual(full);
    expect(batches.at(-1)?.accumulated).toEqual(full);
    expect(batches.flatMap((batch) => batch.items).length).toBeGreaterThan(0);
    expect(scanner.diagnostics).toEqual(diagnostics);
    expect(scanner.diagnostics.ambiguous.map((item) => item.name)).toContain("阿澈");
    expect(scanner.diagnostics.skippedShortNames).toContain("小");
  });

  it("游标继续不重算前批章节；累计结果与全量一致", () => {
    const sources = chapters(6);
    const full = findUnlinkedMentions(sources, entities);
    const firstScanner = createMentionBatchScanner(sources, entities, { maxChapters: 2 });
    const first = firstScanner.nextBatch();
    expect(first.processedChapterPaths).toEqual(sources.slice(0, 2).map((chapter) => chapter.path));
    const resumed = createMentionBatchScanner(sources, entities, {
      maxChapters: 2,
      after: first.nextCursor,
      initialGroups: firstScanner.groups,
    });
    const processed: string[] = [...first.processedChapterPaths];
    while (!resumed.done) {
      const batch = resumed.nextBatch();
      processed.push(...batch.processedChapterPaths);
    }
    expect(processed).toEqual(sources.map((chapter) => chapter.path));
    expect(new Set(processed).size).toBe(sources.length);
    expect(resumed.groups).toEqual(full);
  });

  it("时间片批次推进、内容变化拒绝继续、空列表立即完成", () => {
    const sources = chapters(3).map((chapter) => ({ ...chapter }));
    const scanner = createMentionBatchScanner(sources, entities, { maxChapters: 100, maxDurationMs: 0.000001 });
    const first = scanner.nextBatch();
    expect(first.processedChapterPaths).toHaveLength(1);
    expect(first.nextCursor).toBe(scanner.cursor);
    sources[1].body += "\n林澈又出现了。";
    expect(() => scanner.nextBatch()).toThrow(/正文已变化/);

    const empty = createMentionBatchScanner([], entities);
    expect(empty.done).toBe(true);
    const result = empty.nextBatch();
    expect(result.exhausted).toBe(true);
    expect(result.items).toEqual([]);
    expect(result.accumulated).toEqual([]);

    // 既有 pageMentions 分页可复用批次会话数据
    const small = createMentionBatchScanner(chapters(3), entities, { maxChapters: 1 });
    while (!small.done) small.nextBatch();
    const data = small.toScanSessionData();
    const page = pageMentions(data, { limit: 50 });
    expect(page.items.length).toBeGreaterThan(0);
    expect(data.scanVersion).toBe(small.scanVersion);
  });

  it("无实体验证：章节只计一次，不把未完成误报为命中", () => {
    const sources = chapters(2);
    const scanner = createMentionBatchScanner(sources, [], { maxChapters: 1 });
    const first = scanner.nextBatch();
    expect(first.items).toEqual([]);
    expect(first.completedChapters).toBe(1);
    expect(first.remainingChapters).toBe(1);
    expect(first.exhausted).toBe(false);
    const second = scanner.nextBatch();
    expect(second.items).toEqual([]);
    expect(second.exhausted).toBe(true);
    expect(scanner.groups).toEqual([]);
  });
});
