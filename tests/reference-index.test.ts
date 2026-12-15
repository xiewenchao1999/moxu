import { describe, expect, it } from "vitest";
import {
  buildReferenceIndex,
  buildReferenceIndexFromSnapshot,
  classifyReferenceFiles,
  referenceCoverageFromSnapshot,
} from "../src/domain/reference-index";
import { paginateChangeResults, searchChanges } from "../src/domain/change-search";
import type { ChapterRecord, EntityRecord } from "../src/domain/types";
import type { ChangeRecord } from "../src/domain/changes";

const entity: EntityRecord = {
  path: "书/人物/林澈.md", title: "林澈", kind: "character", aliases: ["阿澈"],
  mtime: 1, links: [],
};

function chapter(path: string, title: string, patch: Partial<ChapterRecord> = {}): ChapterRecord {
  return {
    path, title, status: "draft", characters: [], links: [], wordCount: 1,
    body: "", mtime: 1, size: 1, ...patch,
  };
}

function change(path: string, title: string, patch: Partial<ChangeRecord> = {}): ChangeRecord {
  return { path, title, status: "actual", characters: [], prior: [], links: [], mtime: 1, ...patch };
}

describe("FR-26 显式引用反向索引", () => {
  it("pov/characters/body-link/change-character 共四条；同章多原因按记录去重", () => {
    const chapters = [
      chapter("书/正文/1.md", "第一章", { characters: ["书/人物/林澈.md"] }),
      chapter("书/正文/2.md", "第二章", { pov: "书/人物/林澈.md", order: 2 }),
      chapter("书/正文/3.md", "第三章", {
        characters: ["书/人物/林澈.md"],
        linkedPaths: ["书/人物/林澈.md"],
        body: "---\ntype: chapter\n---\n她看见[[林澈]]站在码头。\n",
      }),
    ];
    const changes = [change("书/变化/决定.md", "决定", { characters: ["书/人物/林澈.md"], chapter: "书/正文/3.md" })];
    const index = buildReferenceIndex({ chapters, changes, entities: [entity] });
    const entries = index.entriesFor(entity.path);
    expect(entries).toHaveLength(4);
    expect(entries.find((entry) => entry.path.endsWith("1.md"))?.reasons).toEqual(["characters"]);
    expect(entries.find((entry) => entry.path.endsWith("2.md"))?.reasons).toEqual(["pov"]);
    const both = entries.find((entry) => entry.path.endsWith("3.md") && entry.recordType === "chapter")!;
    expect(both.reasons).toEqual(["characters", "body-link"]);
    expect(both.locations.filter((item) => item.reason === "body-link").some((item) => item.line === 4)).toBe(true);
    expect(entries.find((entry) => entry.recordType === "change")?.chapterTitle).toBe("第三章");
    expect(index.coverage.includedRecords).toBe(4);
  });

  it("裸名、别名裸名、重复链接、代码块链接、YAML 链接和自身均不增加计数", () => {
    const chapters = [
      chapter("书/正文/裸名.md", "裸名", { body: "林澈与阿澈走过。" }),
      chapter("书/正文/重复.md", "重复", {
        characters: ["书/人物/林澈.md", "书/人物/林澈.md"],
        body: "[[林澈]] [[林澈]]\n```\n[[林澈]]\n```\n",
      }),
      chapter("书/正文/属性.md", "属性", { body: "---\nsummary: '[[林澈]]'\n---\n正文\n" }),
    ];
    const index = buildReferenceIndex({ chapters, changes: [], entities: [entity] });
    expect(index.entriesFor(entity.path)).toHaveLength(1);
    expect(index.entriesFor(entity.path)[0].title).toBe("重复");
  });

  it("歧义与缺失关系不猜测；location 只归入地点，arc 不混入人物", () => {
    const ambiguous = chapter("书/正文/歧义.md", "歧义", {
      characters: ["ambiguous:林澈", "missing:新人"], arc: "书/卷/第一卷.md",
    });
    const location: EntityRecord = { ...entity, path: "书/地点/灯塔.md", title: "灯塔", kind: "location" };
    const atLocation = chapter("书/正文/地点.md", "地点", { location: location.path });
    const index = buildReferenceIndex({ chapters: [ambiguous, atLocation], changes: [], entities: [entity, location] });
    expect(index.entriesFor(entity.path)).toEqual([]);
    expect(index.entriesFor(location.path)).toHaveLength(1);
  });

  it("无 order 仍可索引，排序未知置后且不依赖 order 推断关系", () => {
    const chapters = [
      chapter("b.md", "B", { pov: entity.path }),
      chapter("a.md", "A", { pov: entity.path, order: 1 }),
    ];
    const entries = buildReferenceIndex({ chapters, changes: [], entities: [entity] }).entriesFor(entity.path);
    expect(entries.map((entry) => entry.title)).toEqual(["A", "B"]);
  });

  it("读取/解析失败计入应扫描未完成；未识别与范围外分别展示", () => {
    const snapshot = {
      chapters: [chapter("bad.md", "坏章", { readError: "denied" }), chapter("bad-yaml.md", "坏 YAML", { parseError: "invalid" })],
      changes: [change("bad-change.md", "坏变化", { parseError: "invalid" })],
      entities: [{ ...entity, parseError: "invalid" }],
      threads: [], arcs: [],
    };
    const coverage = referenceCoverageFromSnapshot(snapshot, { unrecognizedNotes: 3, outOfScope: { sourceTypes: ["foreshadow"], files: 8 } });
    expect(coverage.incompleteRecords).toHaveLength(4);
    expect(coverage.unrecognizedNotes).toBe(3);
    expect(coverage.outOfScope.files).toBe(8);
    const index = buildReferenceIndexFromSnapshot(snapshot);
    expect(index.coverage.incompleteRecords).toHaveLength(4);
    expect(index.coverage.includedRecords).toBe(0);
    expect(index.coverage.incompleteRecords).toHaveLength(4);
  });

  it("文件路径只分类一次：作品外 chapterFolder 纳入，_moxu/附件/无关笔记为范围外", () => {
    const snapshot = { chapters: [chapter("独立正文/第一章.md", "第一章")], changes: [], entities: [], threads: [], arcs: [] };
    const classified = classifyReferenceFiles(snapshot, {
      projectPath: "书/书.md", projectFolder: "书", chapterFolder: "独立正文",
      allMarkdownPaths: [
        "书/书.md", "书/旧稿.md", "独立正文/第一章.md", "_moxu/index.md",
        "书/附件/设定摘录.md", "其他/无关.md", "书/旧稿.md",
      ],
    });
    expect(classified.unrecognizedPaths).toEqual(["书/旧稿.md"]);
    expect(classified.unrecognizedNotes).toBe(1);
    expect(classified.outOfScopeFiles).toBe(3);
  });
});

describe("FR-26 变化字面检索", () => {
  const chapters = [chapter("书/正文/第一章.md", "潮声之外")];
  const entities = [entity];
  const changes = [
    change("c1.md", "交出旧册", {
      choice: "她交出旧册", after: "双方沉默", evidence: "码头证据", status: "actual",
      characters: [entity.path], chapter: chapters[0].path,
    }),
    change("c2.md", "隐藏信件", {
      choice: "她藏起信件", after: "无人知晓", status: "planned", characters: [],
    }),
    change("c3.md", "其他", { evidence: "潮声之外的线索", characters: [] }),
  ];

  it("覆盖 choice/after/evidence、来源章标题与人物名，并标明元数据命中", () => {
    expect(searchChanges(changes, chapters, entities, { query: "旧册" })[0].change.path).toBe("c1.md");
    const chapterHit = searchChanges(changes, chapters, entities, { query: "潮声之外" })
      .find((result) => result.change.path === "c1.md")!;
    expect(chapterHit.matches.some((match) => match.field === "chapterTitle" && match.metadata)).toBe(true);
    const characterHit = searchChanges(changes, chapters, entities, { query: "林澈" })[0];
    expect(characterHit.matches.some((match) => match.field === "characterName" && match.metadata)).toBe(true);
    expect(searchChanges(changes, chapters, entities, { query: "码头证据" })[0].matches[0].field).toBe("evidence");
  });

  it("多词 AND 可跨字段；与人物/状态筛选叠加；空查询不执行字面过滤", () => {
    const result = searchChanges(changes, chapters, entities, { query: "旧册 沉默", status: "actual", characterPath: entity.path });
    expect(result).toHaveLength(1);
    expect(result[0].change.path).toBe("c1.md");
    expect(searchChanges(changes, chapters, entities, { query: "旧册 不存在" })).toHaveLength(0);
    expect(searchChanges(changes, chapters, entities, { query: "   " })).toHaveLength(3);
    expect(searchChanges(changes, chapters, entities, { status: "planned" }).map((item) => item.change.path)).toEqual(["c2.md"]);
  });

  it("英文忽略大小写、中文按字面；不搜索 plan 之外的自由正文/未知字段", () => {
    const withEnglish = change("english.md", "Title", { choice: "Open The Door", frontmatter: { secret: "不可检索词" } });
    expect(searchChanges([withEnglish], [], [], { query: "open the" })).toHaveLength(1);
    expect(searchChanges([withEnglish], [], [], { query: "不可检索" })).toHaveLength(0);
    expect(searchChanges([{ ...withEnglish, body: "自由正文独词" } as ChangeRecord], [], [], { query: "自由正文独词" })).toHaveLength(0);
  });

  it("分页覆盖整批、+1、空页，偏移继续且无重复", () => {
    const many = Array.from({ length: 401 }, (_, index) => change(`c${index}.md`, `变化${index}`, { evidence: "共同词" }));
    const results = searchChanges(many, [], [], { query: "共同词" });
    const first = paginateChangeResults(results, 0, 200);
    const second = paginateChangeResults(results, first.nextOffset, 200);
    const third = paginateChangeResults(results, second.nextOffset, 200);
    expect([first.total, first.items.length, second.items.length, third.items.length]).toEqual([401, 200, 200, 1]);
    const paths = [...first.items, ...second.items, ...third.items].map((item) => item.change.path);
    expect(new Set(paths).size).toBe(401);
    expect(paginateChangeResults(results, 401, 200).items).toEqual([]);
    expect(paginateChangeResults(results, 401, 200).hasMore).toBe(false);
  });
});
