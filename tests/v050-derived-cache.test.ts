import { describe, expect, it } from "vitest";
import {
  buildReferenceIndex,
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
import { buildThreadBoard, clearThreadBoardCache } from "../src/domain/thread-board";
import { clearDerivedCaches } from "../src/domain/derived-cache";
import type { ChangeRecord } from "../src/domain/changes";
import type { ChapterRecord, EntityRecord, ForeshadowRecord } from "../src/domain/types";

function chapter(path: string, patch: Partial<ChapterRecord> = {}): ChapterRecord {
  return {
    path,
    title: path,
    order: 1,
    status: "draft",
    characters: [],
    links: [],
    wordCount: 100,
    body: `---\ntype: chapter\norder: 1\n---\n${path} 正文。\n`,
    mtime: 1,
    size: 10,
    ...patch,
  };
}

function entity(path: string, title: string, aliases: string[] = []): EntityRecord {
  return { path, title, aliases, kind: "character", mtime: 1, links: [] };
}

function change(path: string, patch: Partial<ChangeRecord> = {}): ChangeRecord {
  return {
    path,
    title: path,
    status: "actual",
    characters: [],
    prior: [],
    links: [],
    mtime: 1,
    ...patch,
  };
}

function snapshot(chapters: ChapterRecord[], changes: ChangeRecord[], entities: EntityRecord[], threads: ForeshadowRecord[] = []) {
  return { chapters, changes, entities, threads, arcs: [] };
}

describe("H5 引用索引内容指纹缓存", () => {
  it("相同快照直接复用索引对象，第二次调用不重建任何记录", () => {
    resetReferenceIndexCache();
    const entities = [entity("书/人物/林澈.md", "林澈")];
    const chapters = [chapter("书/正文/一.md", { characters: ["书/人物/林澈.md"], pov: "书/人物/林澈.md" })];
    const changes = [change("书/变化/决定.md", { characters: ["书/人物/林澈.md"], chapter: "书/正文/一.md" })];
    const snap = snapshot(chapters, changes, entities);

    const first = buildReferenceIndexFromSnapshot(snap);
    const afterFirst = referenceIndexCacheStats();
    expect(afterFirst.misses).toBe(chapters.length + changes.length);
    expect(afterFirst.indexMisses).toBe(1);

    const second = buildReferenceIndexFromSnapshot({ ...snap });
    const afterSecond = referenceIndexCacheStats();
    expect(second).toBe(first);
    expect(afterSecond.hits).toBe(afterFirst.hits + chapters.length + changes.length);
    expect(afterSecond.rebuiltRecords).toBe(afterFirst.rebuiltRecords);
    expect(afterSecond.indexHits).toBe(1);
  });

  it("单章内容变化只重建该章贡献，其余章节/变化贡献复用", () => {
    resetReferenceIndexCache();
    const entities = [entity("书/人物/林澈.md", "林澈"), entity("书/地点/码头.md", "码头")];
    const chapters = [
      chapter("书/正文/一.md", { body: "---\ntype: chapter\n---\n林澈 [[林澈]] 在码头。\n" }),
      chapter("书/正文/二.md", { body: "---\ntype: chapter\n---\n第二章没有链接。\n" }),
    ];
    const changes = [change("书/变化/决定.md", { characters: ["书/人物/林澈.md"], chapter: "书/正文/一.md" })];
    const snap = snapshot(chapters, changes, entities);
    const first = buildReferenceIndexFromSnapshot(snap);
    expect(first.entriesFor(entities[0].path)).toHaveLength(2);

    const resetBefore = referenceIndexCacheStats();
    const changedChapters = [
      { ...chapters[0], body: "---\ntype: chapter\n---\n第一章删掉了链接。\n" },
      chapters[1],
    ];
    const second = buildReferenceIndexFromSnapshot({ ...snap, chapters: changedChapters });
    const after = referenceIndexCacheStats();
    expect(second).not.toBe(first);
    expect(after.rebuiltRecords - resetBefore.rebuiltRecords).toBe(1);
    expect(after.reusedRecords - resetBefore.reusedRecords).toBe(chapters.length - 1 + changes.length);
    // 变化记录仍引用林澈；章节的显式老人物字段没有变化，但正文链接已移除。
    expect(second.entriesFor("书/地点/码头.md")).toHaveLength(0);
    expect(second.entriesFor("书/人物/林澈.md")).toHaveLength(1);

    // 内容不变但对象全部换新：按内容指纹命中同一索引对象。
    const sameContent = buildReferenceIndexFromSnapshot({
      ...snap,
      chapters: changedChapters.map((item) => ({ ...item })),
      changes: changes.map((item) => ({ ...item })),
      entities: entities.map((item) => ({ ...item })),
    });
    expect(sameContent).toBe(second);
  });

  it("同名歧义/实体别名变化会重建受影响索引，结果与纯函数一致", () => {
    resetReferenceIndexCache();
    const entities = [entity("书/人物/林澈.md", "林澈", ["阿澈"])];
    const chapters = [chapter("书/正文/一.md", { body: "---\ntype: chapter\n---\n[[林澈]]。\n" })];
    const changes = [change("书/变化/决定.md", { characters: ["书/人物/林澈.md"], choice: "交出信" })];
    const snap = snapshot(chapters, changes, entities);
    expect(buildReferenceIndexFromSnapshot(snap).entriesFor(entities[0].path)).toHaveLength(2);

    const renamedEntities = [entity("书/人物/林澈.md", "林澈", ["小澈"])];
    const cached = buildReferenceIndexFromSnapshot({ ...snap, entities: renamedEntities });
    const pure = buildReferenceIndex({ chapters, changes, entities: renamedEntities });
    expect(cached.entriesFor(entities[0].path)).toEqual(pure.entriesFor(entities[0].path));
    expect(cached.allEntries()).toEqual(pure.allEntries());
  });

  it("同名歧义实体加入后缓存索引不脏读，且与纯函数一致", () => {
    resetReferenceIndexCache();
    const entities = [entity("书/人物/林澈.md", "林澈")];
    const chapters = [chapter("书/正文/一.md", { body: "---\ntype: chapter\n---\n[[林澈]]。\n" })];
    const snap = snapshot(chapters, [], entities);
    expect(buildReferenceIndexFromSnapshot(snap).entriesFor(entities[0].path)).toHaveLength(1);
    const ambiguousEntities = [...entities, entity("书/人物/旧档/林澈.md", "林澈")];
    const cached = buildReferenceIndexFromSnapshot({ ...snap, entities: ambiguousEntities });
    const pure = buildReferenceIndex({ chapters, changes: [], entities: ambiguousEntities });
    expect(cached.entriesFor(entities[0].path)).toEqual([]);
    expect(cached.allEntries()).toEqual(pure.allEntries());
  });

  it("原地修改记录字段也会被内容指纹发现并重建（不只依赖对象身份）", () => {
    resetReferenceIndexCache();
    const entities = [entity("书/人物/林澈.md", "林澈")];
    const chapters = [chapter("书/正文/一.md", { characters: [] })];
    const changes = [change("c1.md", { choice: "旧内容" })];
    const snap = snapshot(chapters, changes, entities);
    const first = buildReferenceIndexFromSnapshot(snap);
    expect(first.entriesFor(entities[0].path)).toHaveLength(0);

    // 原地修改同一记录对象
    chapters[0].characters = ["书/人物/林澈.md"];
    const second = buildReferenceIndexFromSnapshot(snap);
    expect(second.entriesFor(entities[0].path)).toHaveLength(1);

    resetChangeSearchCache();
    searchChanges(changes, chapters, entities, { query: "旧内容" });
    expect(searchChanges(changes, chapters, entities, { query: "旧内容" })).toHaveLength(1);
    changes[0].choice = "新内容";
    expect(searchChanges(changes, chapters, entities, { query: "旧内容" })).toHaveLength(0);
    expect(searchChanges(changes, chapters, entities, { query: "新内容" })).toHaveLength(1);
  });

  it("删除重建后不脏读；覆盖信息变化会重建索引对象", () => {
    resetReferenceIndexCache();
    const entities = [entity("书/人物/林澈.md", "林澈")];
    const firstChapters = [chapter("书/正文/一.md", { characters: ["书/人物/林澈.md"] })];
    const snap = snapshot(firstChapters, [], entities);
    const withCoverage = buildReferenceIndexFromSnapshot(snap, {
      unrecognizedNotes: 2,
      outOfScope: { sourceTypes: [], files: 3 },
    });
    expect(withCoverage.coverage.unrecognizedNotes).toBe(2);

    const deleted = buildReferenceIndexFromSnapshot({ ...snap, chapters: [] });
    expect(deleted.entriesFor(entities[0].path)).toEqual([]);
    // 同路径重建新内容（标题/字段变化）不会复用删除前的贡献
    const rebuilt = buildReferenceIndexFromSnapshot({
      ...snap,
      chapters: [chapter("书/正文/一.md", { title: "重建章", characters: ["书/人物/林澈.md"] })],
    });
    expect(rebuilt.entriesFor(entities[0].path)[0].title).toBe("重建章");

    const coverageChanged = buildReferenceIndexFromSnapshot(snap, { unrecognizedNotes: 5 });
    expect(coverageChanged).not.toBe(withCoverage);
    expect(coverageChanged.coverage.unrecognizedNotes).toBe(5);
  });
});

describe("H5 变化检索内容指纹缓存", () => {
  it("重复查询复用已规范化字段，修改单条变化只重建该条", () => {
    resetChangeSearchCache();
    const entities = [entity("书/人物/林澈.md", "林澈")];
    const chapters = [chapter("书/正文/一.md", { title: "潮声之外" })];
    const changes = [
      change("c1.md", { title: "交出旧册", choice: "她交出旧册", chapter: chapters[0].path, characters: [entities[0].path] }),
      change("c2.md", { title: "隐藏信件", choice: "她藏起信件" }),
      change("c3.md", { title: "其他", evidence: "潮声之外的线索" }),
    ];

    expect(searchChanges(changes, chapters, entities, { query: "旧册" })[0].change.path).toBe("c1.md");
    const firstStats = changeSearchCacheStats();
    expect(firstStats.misses).toBe(3);
    expect(firstStats.rebuiltEntries).toBe(3);

    const second = searchChanges(changes, chapters, entities, { query: "潮声之外" });
    const secondStats = changeSearchCacheStats();
    expect(secondStats.hits).toBe(firstStats.hits + 3);
    expect(secondStats.rebuiltEntries).toBe(firstStats.rebuiltEntries);
    const chapterHit = second.find((result) => result.change.path === "c1.md")!;
    expect(chapterHit.matches.some((match) => match.field === "chapterTitle" && match.metadata)).toBe(true);

    // 修改一条变化内容
    const changed = [
      changes[0],
      { ...changes[1], choice: "她烧掉信件" },
      changes[2],
    ];
    const third = searchChanges(changed, chapters, entities, { query: "烧掉" });
    const thirdStats = changeSearchCacheStats();
    expect(third.map((result) => result.change.path)).toEqual(["c2.md"]);
    expect(thirdStats.rebuiltEntries - secondStats.rebuiltEntries).toBe(1);
    expect(thirdStats.reusedEntries - secondStats.reusedEntries).toBe(2);
  });

  it("来源章标题变化会使引用它的变化元数据命中重建；筛选与空查询语义不变", () => {
    resetChangeSearchCache();
    const entities = [entity("书/人物/林澈.md", "林澈")];
    const chapters = [chapter("书/正文/一.md", { title: "旧标题" })];
    const changes = [
      change("c1.md", { chapter: chapters[0].path, characters: [entities[0].path], status: "actual" }),
      change("c2.md", { chapter: chapters[0].path, status: "planned" }),
    ];
    const first = searchChanges(changes, chapters, entities, { query: "旧标题" });
    expect(first).toHaveLength(2);
    const renamed = [{ ...chapters[0], title: "新标题" }];
    const second = searchChanges(changes, renamed, entities, { query: "新标题" });
    expect(second).toHaveLength(2);
    expect(second.every((result) => result.matches.some((match) => match.field === "chapterTitle"))).toBe(true);
    expect(searchChanges(changes, renamed, entities, { query: "旧标题" })).toHaveLength(0);

    // 空查询恢复输入顺序且不执行字面过滤
    expect(searchChanges(changes, renamed, entities, {}).map((result) => result.change.path)).toEqual(["c1.md", "c2.md"]);
    expect(searchChanges(changes, renamed, entities, { status: "planned" }).map((result) => result.change.path)).toEqual(["c2.md"]);
    expect(searchChanges(changes, renamed, entities, { query: "无此词" })).toHaveLength(0);

    // 内容完全不变的新对象也按指纹命中
    const before = changeSearchCacheStats();
    searchChanges(changes.map((item) => ({ ...item })), renamed.map((item) => ({ ...item })), entities.map((item) => ({ ...item })), { query: "新标题" });
    const after = changeSearchCacheStats();
    expect(after.rebuiltEntries).toBe(before.rebuiltEntries);
    expect(after.hits).toBeGreaterThan(before.hits);
  });
});

describe("H5 设定/作品派生数据缓存", () => {
  it("cast 矩阵内容不变复用对象，单章变化重建", () => {
    clearCastMatrixCache();
    const characters = [entity("书/人物/林澈.md", "林澈", ["阿澈"]), entity("书/人物/阿照.md", "阿照")];
    const chapters = [
      chapter("书/正文/一.md", { order: 1, characters: ["书/人物/林澈.md"], pov: "书/人物/林澈.md" }),
      chapter("书/正文/二.md", { order: 2, characters: ["书/人物/阿照.md"] }),
    ];
    const first = buildCastMatrix(chapters, characters, []);
    expect(buildCastMatrix(chapters, characters, [])).toBe(first);
    expect(first.rows.find((row) => row.characterPath === "书/人物/林澈.md")?.appearanceCount).toBe(1);

    const changed = [chapters[0], { ...chapters[1], characters: ["书/人物/林澈.md", "书/人物/阿照.md"] }];
    const second = buildCastMatrix(changed, characters, []);
    expect(second).not.toBe(first);
    expect(second.rows.find((row) => row.characterPath === "书/人物/林澈.md")?.appearanceCount).toBe(2);
    // 同内容新对象按内容指纹命中
    expect(buildCastMatrix(changed.map((item) => ({ ...item })), characters.map((item) => ({ ...item })), [])).toBe(second);
  });

  it("projectStats 逐章复用统计，单章正文变化只重算该章并保持聚合一致", () => {
    clearProjectStatsCache();
    const characters = [entity("书/人物/林澈.md", "林澈")];
    const chapters = [
      chapter("书/正文/一.md", { title: "一", body: "---\ntype: chapter\n---\n她说：“你好。”\n", order: 1, characters: ["书/人物/林澈.md"] }),
      chapter("书/正文/二.md", { title: "二", body: "---\ntype: chapter\n---\n第二段普通正文。\n", order: 2 }),
    ];
    const first = projectStats(chapters, characters, [], "mixed");
    expect(projectStats(chapters, characters, [], "mixed")).toBe(first);
    expect(first.totalWords).toBeGreaterThan(0);
    const firstRow = first.chapters[0];

    const changed = [
      { ...chapters[0], body: "---\ntype: chapter\n---\n她说：“你好，再见。”新增对话。\n" },
      chapters[1],
    ];
    const second = projectStats(changed, characters, [], "mixed");
    expect(second).not.toBe(first);
    expect(second.chapters[1]).toBe(first.chapters[1]);
    expect(second.chapters[0]).not.toBe(firstRow);
    expect(second.totalWords).toBe(second.chapters.reduce((sum, row) => sum + row.wordCount, 0));

    // 内容未变的新对象复用同一结果
    expect(projectStats(changed.map((item) => ({ ...item })), characters.map((item) => ({ ...item })), [], "mixed")).toBe(second);
  });

  it("threadBoard 按内容指纹缓存，状态/日期/筛选变化会重建", () => {
    clearThreadBoardCache();
    const chapters = [chapter("书/正文/一.md", { title: "第一章" })];
    const threads: ForeshadowRecord[] = [
      { path: "书/伏笔/信.md", title: "信", status: "open", deadline: "2026-12-20", planted: "书/正文/一.md", links: [], mtime: 1 },
      { path: "书/伏笔/灯.md", title: "灯", status: "paid", planted: "书/正文/一.md", links: [], mtime: 1 },
    ];
    const first = buildThreadBoard(threads, chapters, "2026-12-18", "all");
    expect(buildThreadBoard(threads, chapters, "2026-12-18", "all")).toBe(first);
    expect(first.find((column) => column.status === "open")?.count).toBe(1);

    const paid = threads.map((thread, index) => index === 0 ? { ...thread, status: "paid" } : thread);
    const second = buildThreadBoard(paid, chapters, "2026-12-18", "all");
    expect(second).not.toBe(first);
    expect(second.find((column) => column.status === "open")?.count).toBe(0);
    expect(buildThreadBoard(paid, chapters, "2026-12-21", "overdue")).not.toBe(second);
  });

  it("clearDerivedCaches 后重建且不写任何持久数据", () => {
    clearDerivedCaches();
    expect(referenceIndexCacheStats().rebuiltRecords).toBe(0);
    expect(changeSearchCacheStats().rebuiltEntries).toBe(0);
    const characters = [entity("书/人物/林澈.md", "林澈")];
    const chapters = [chapter("书/正文/一.md", { characters: ["书/人物/林澈.md"], body: "---\ntype: chapter\n---\n[[林澈]]。\n" })];
    const snap = snapshot(chapters, [], characters);
    buildReferenceIndexFromSnapshot(snap);
    searchChanges([], chapters, characters, { query: "林澈" });
    buildCastMatrix(chapters, characters, []);
    projectStats(chapters, characters, [], "mixed");
    clearDerivedCaches();
    expect(referenceIndexCacheStats()).toEqual({
      hits: 0, misses: 0, rebuiltRecords: 0, reusedRecords: 0, indexHits: 0, indexMisses: 0,
    });
    expect(changeSearchCacheStats()).toEqual({ hits: 0, misses: 0, rebuiltEntries: 0, reusedEntries: 0 });
  });
});
