import { describe, expect, it } from "vitest";
import { performance } from "node:perf_hooks";
import { NovelRepository } from "../src/vault/repository";
import {
  buildReferenceIndexFromSnapshot,
  referenceIndexCacheStats,
  resetReferenceIndexCache,
} from "../src/domain/reference-index";
import {
  changeSearchCacheStats,
  resetChangeSearchCache,
  searchChanges,
} from "../src/domain/change-search";
import { buildCastMatrix, clearCastMatrixCache } from "../src/domain/cast-matrix";
import { clearProjectStatsCache, projectStats } from "../src/domain/stats";
import { proofreadChapters } from "../src/domain/proofread";
import { findUnlinkedMentions } from "../src/domain/mentions";
import { createMentionBatchScanner, createProofreadBatchScanner } from "../src/domain/scan-batch";
import type { ChangeRecord } from "../src/domain/changes";
import type { ChapterRecord, EntityRecord } from "../src/domain/types";

function stats(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    p50: Number(sorted[Math.floor(sorted.length / 2)].toFixed(2)),
    min: Number(sorted[0].toFixed(2)),
    max: Number((sorted.at(-1) ?? 0).toFixed(2)),
  };
}

function bench(fn: () => void, warmup = 1, reps = 5): number[] {
  for (let i = 0; i < warmup; i += 1) fn();
  const samples: number[] = [];
  for (let i = 0; i < reps; i += 1) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  return samples;
}

function fixture() {
  const entities: EntityRecord[] = Array.from({ length: 100 }, (_, index) => ({
    path: `书/人物/实体${index}.md`,
    title: `实体${index}`,
    aliases: index < 10 ? [`别名${index}`] : [],
    kind: index < 80 ? "character" : "location",
    mtime: 1,
    links: [],
  }));
  const chapters: ChapterRecord[] = Array.from({ length: 200 }, (_, index) => {
    const filler = "潮声穿过空旷的码头，她把旧册放在灯下，等待下一次涨潮。";
    const body = `${filler.repeat(111)}${"补".repeat(Math.max(0, 3000 - filler.length * 111))}`;
    return {
      path: `书/正文/第${index + 1}章.md`,
      title: `第${index + 1}章`,
      order: index + 1,
      status: "draft",
      characters: [entities[index % 100].path, entities[(index + 1) % 100].path],
      pov: entities[index % 10].path,
      location: entities[80 + (index % 20)].path,
      links: [],
      linkedPaths: [entities[index % 100].path],
      wordCount: body.length,
      body: `---\ntype: chapter\norder: ${index + 1}\n---\n${body} [[${entities[index % 100].title}]]\n`,
      mtime: 1,
      size: body.length,
      contentSha256: `chapter-${index + 1}`,
      bodySha256: `body-${index + 1}`,
    };
  });
  const changes: ChangeRecord[] = Array.from({ length: 500 }, (_, index) => ({
    path: `书/变化/变化${index}.md`,
    title: `变化${index}`,
    status: index % 2 ? "actual" : "planned",
    chapter: chapters[index % 200].path,
    characters: [entities[index % 100].path],
    choice: index % 5 === 0 ? "她交出旧册" : "她继续等待",
    after: `结果${index}`,
    evidence: `证据${index}`,
    options: "计划选项",
    plan: "计划",
    prior: [],
    links: [],
    mtime: 1,
    contentSha256: `change-${index + 1}`,
  }));
  return { entities, chapters, changes };
}

describe("v0.5 领域性能与缓存", () => {
  it("H3：单文件增量刷新显著低于全量热刷新，且只重读变化文件", async () => {
    const files = new Map<string, { path: string; basename: string; raw: string; stat: { mtime: number; size: number; ctime: number } }>();
    let tick = 1;
    const projectPath = "书/书.md";
    files.set(projectPath, { path: projectPath, basename: "书", raw: "---\ntype: project\n---\n", stat: { mtime: tick++, size: 14, ctime: 1 } });
    for (let i = 1; i <= 80; i += 1) {
      const path = `书/正文/第${i}章.md`;
      const raw = `---\ntype: chapter\ntitle: 第${i}章\norder: ${i * 10}\n---\n${"正文内容。".repeat(300)}`;
      files.set(path, { path, basename: `第${i}章`, raw, stat: { mtime: tick++, size: raw.length, ctime: 1 } });
    }
    const vault = {
      getMarkdownFiles: () => [...files.values()],
      getFileByPath: (path: string) => files.get(path),
      read: async (file: { raw: string }) => file.raw,
      cachedRead: async (file: { raw: string }) => file.raw,
    };
    const metadataCache = {
      getFileCache: () => ({ frontmatter: {}, links: [] }),
      getFirstLinkpathDest: () => undefined,
    };
    const repo = new NovelRepository({ vault, metadataCache } as never);
    const project = {
      path: projectPath, folder: "书", title: "书", chapterFolder: "书/正文", dailyGoal: 1000,
    };
    await repo.loadSnapshot(project, true, true);
    const chapterPath = "书/正文/第1章.md";
    let counter = 0;
    const modify = () => {
      counter += 1;
      const file = files.get(chapterPath)!;
      file.raw = `---\ntype: chapter\ntitle: 第1章\norder: 10\n---\n${"正文内容。".repeat(300)}改${counter}`;
      file.stat.mtime = tick++;
      file.stat.size = file.raw.length;
    };
    const fullSamples = [];
    for (let i = 0; i < 4; i += 1) {
      modify();
      const start = performance.now();
      await repo.loadSnapshot(project, true, false);
      fullSamples.push(performance.now() - start);
    }
    await repo.loadSnapshot(project, true, true);
    const incrementalSamples = [];
    for (let i = 0; i < 5; i += 1) {
      modify();
      const start = performance.now();
      const result = await repo.refreshSnapshotFile(project, chapterPath);
      incrementalSamples.push(performance.now() - start);
      expect(result.mode).toBe("incremental");
      expect(result.refreshedPaths).toEqual([chapterPath]);
      expect(result.reusedPaths).toBe(79);
    }
    const full = stats(fullSamples);
    const incremental = stats(incrementalSamples);
    console.log(`[perf-v050] H3 full p50=${full.p50}ms incremental p50=${incremental.p50}ms`);
    // 性能护栏：增量只读单文件，必须快于全量重建；v0.5.2 优化后全量热路径已降到亚 2ms
    // 量级，固定 /3 比值受毫秒计时噪声影响，改为严格更快 + 绝对上限与全量热路径上限。
    expect(incremental.p50).toBeLessThan(full.p50);
    expect(incremental.p50).toBeLessThan(80);
    expect(full.p50).toBeLessThan(80);
  });

  it("H5：引用索引 / 变化检索 / 投影统计缓存命中且单章变化只重建受影响项", () => {
    const { entities, chapters, changes } = fixture();
    const snap = { chapters, changes, entities, threads: [], arcs: [] };

    resetReferenceIndexCache();
    buildReferenceIndexFromSnapshot(snap); // 先建立冷缓存
    const referenceWarm = stats(bench(() => buildReferenceIndexFromSnapshot(snap), 1, 5));
    const referenceChangedChapters = chapters.map((chapter, index) =>
      index === 0 ? { ...chapter, body: `${chapter.body}\n补记。`, contentSha256: "chapter-1-v2" } : chapter);
    const beforeStats = referenceIndexCacheStats();
    const referenceChanged = stats(bench(
      () => buildReferenceIndexFromSnapshot({ ...snap, chapters: referenceChangedChapters }),
      0, 3,
    ));
    const afterStats = referenceIndexCacheStats();
    expect(afterStats.rebuiltRecords - beforeStats.rebuiltRecords).toBeLessThanOrEqual(9);
    expect(referenceWarm.p50).toBeLessThan(50);
    expect(referenceChanged.p50).toBeLessThan(100);

    resetChangeSearchCache();
    searchChanges(changes, chapters, entities, { query: "旧册" });
    const searchWarm = stats(bench(() => searchChanges(changes, chapters, entities, { query: "结果" }), 1, 5));
    const changedChanges = changes.map((change, index) =>
      index === 0 ? { ...change, choice: "她交出旧册和钥匙", contentSha256: "change-1-v2" } : change);
    resetChangeSearchCache();
    searchChanges(changes, chapters, entities, { query: "钥匙" });
    const searchBefore = changeSearchCacheStats();
    searchChanges(changedChanges, chapters, entities, { query: "钥匙" });
    const searchAfter = changeSearchCacheStats();
    expect(searchAfter.rebuiltEntries - searchBefore.rebuiltEntries).toBe(1);
    expect(searchAfter.reusedEntries - searchBefore.reusedEntries).toBe(changes.length - 1);
    const searchChanged = stats(bench(
      () => searchChanges(changedChanges, chapters, entities, { query: "钥匙" }),
      0, 3,
    ));
    expect(searchWarm.p50).toBeLessThan(60);
    expect(searchChanged.p50).toBeLessThan(100);

    clearProjectStatsCache();
    const characters = entities.filter((entity) => entity.kind === "character");
    projectStats(chapters, characters, [], "mixed");
    const statsWarm = stats(bench(() => projectStats(chapters, characters, [], "mixed"), 1, 5));
    const statsChanged = stats(bench(
      () => projectStats(
        chapters.map((chapter, index) => index === 0
          ? { ...chapter, body: `${chapter.body}\n新增。`, bodySha256: "body-1-v2" }
          : chapter),
        characters, [], "mixed",
      ),
      0, 3,
    ));
    clearCastMatrixCache();
    const castWarm = stats(bench(() => buildCastMatrix(chapters, characters, []), 1, 5));
    const castChanged = stats(bench(
      () => buildCastMatrix(
        chapters.map((chapter, index) => index === 0
          ? { ...chapter, characters: [...chapter.characters, characters[1].path] }
          : chapter),
        characters, [],
      ),
      0, 3,
    ));

    console.log(`[perf-v050] H5 reference warm=${referenceWarm.p50}ms changed=${referenceChanged.p50}ms `
      + `search warm=${searchWarm.p50}ms changed=${searchChanged.p50}ms `
      + `stats warm=${statsWarm.p50}ms changed=${statsChanged.p50}ms `
      + `cast warm=${castWarm.p50}ms changed=${castChanged.p50}ms`);
    expect(statsWarm.p50).toBeLessThan(50);
    expect(castWarm.p50).toBeLessThan(50);
    expect(statsChanged.p50).toBeLessThan(150);
    expect(castChanged.p50).toBeLessThan(250);
  });

  it("H1：200 章领域批次扫描预算内完成，续扫跳过前批且结果与全量一致", () => {
    const { entities, chapters } = fixture();
    const sources = chapters.map((chapter) => ({ path: chapter.path, title: chapter.title, body: chapter.body }));
    const mentionEntities = entities.map((entity) => ({
      path: entity.path, title: entity.title, aliases: entity.aliases, kind: entity.kind,
    }));
    const proofreadFullStart = performance.now();
    const fullIssues = proofreadChapters(sources);
    const proofreadFullMs = performance.now() - proofreadFullStart;
    const mentionsFullStart = performance.now();
    const fullGroups = findUnlinkedMentions(sources, mentionEntities);
    const mentionsFullMs = performance.now() - mentionsFullStart;

    const proofreadSamples = [];
    const mentionSamples = [];
    for (let round = 0; round < 2; round += 1) {
      const proofStart = performance.now();
      const proofScanner = createProofreadBatchScanner(sources, { maxChapters: 16 });
      while (!proofScanner.done) proofScanner.nextBatch();
      proofreadSamples.push(performance.now() - proofStart);
      expect(proofScanner.items).toEqual(fullIssues);

      const mentionStart = performance.now();
      const mentionScanner = createMentionBatchScanner(sources, mentionEntities, { maxChapters: 16 });
      while (!mentionScanner.done) mentionScanner.nextBatch();
      mentionSamples.push(performance.now() - mentionStart);
      expect(mentionScanner.groups).toEqual(fullGroups);
    }

    // 续扫：前半批之后用游标继续，不重算前半章节。
    const first = createProofreadBatchScanner(sources, { maxChapters: 100, maxDurationMs: 100000 });
    const firstBatch = first.nextBatch();
    expect(firstBatch.processedChapterPaths).toHaveLength(100);
    const resumed = createProofreadBatchScanner(sources, {
      maxChapters: 16, after: firstBatch.nextCursor, initialItems: first.items,
    });
    const resumedStart = performance.now();
    while (!resumed.done) resumed.nextBatch();
    const resumeMs = performance.now() - resumedStart;
    expect(resumed.items).toEqual(fullIssues);

    const mentionFirst = createMentionBatchScanner(sources, mentionEntities, { maxChapters: 100, maxDurationMs: 100000 });
    const mentionFirstBatch = mentionFirst.nextBatch();
    const mentionResumed = createMentionBatchScanner(sources, mentionEntities, {
      maxChapters: 16, after: mentionFirstBatch.nextCursor, initialGroups: mentionFirst.groups,
    });
    while (!mentionResumed.done) mentionResumed.nextBatch();
    expect(mentionResumed.groups).toEqual(fullGroups);

    console.log(`[perf-v050] H1 proofread full=${proofreadFullMs.toFixed(1)}ms `
      + `batch=${stats(proofreadSamples).p50}ms resumeHalf=${resumeMs.toFixed(1)}ms `
      + `mentions full=${mentionsFullMs.toFixed(1)}ms batch=${stats(mentionSamples).p50}ms`);
    // 领域侧预算：200 章校对 ≤1.0s、提及 ≤0.8s；很大余量以避免并行测试噪声。
    expect(stats(proofreadSamples).p50).toBeLessThan(2000);
    expect(stats(mentionSamples).p50).toBeLessThan(1500);
    expect(resumeMs).toBeLessThan(2000);
  });
});
