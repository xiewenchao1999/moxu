// @vitest-environment happy-dom

import { beforeAll, describe, expect, it } from "vitest";
import { Window } from "happy-dom";
import { buildReferenceIndexFromSnapshot } from "../src/domain/reference-index";
import { searchChanges } from "../src/domain/change-search";
import type { VaultSnapshot } from "../src/vault/repository";
import type { ChapterRecord, EntityRecord } from "../src/domain/types";
import type { ChangeRecord } from "../src/domain/changes";

beforeAll(() => {
  const window = new Window();
  Object.assign(globalThis, { document: window.document, HTMLElement: window.HTMLElement, Node: window.Node, Event: window.Event });
  const proto = window.HTMLElement.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
  proto.empty = function (this: HTMLElement) { this.replaceChildren(); };
});

const entity: EntityRecord = { path: "书/人物/林澈.md", title: "林澈", kind: "character", aliases: ["阿澈"], mtime: 1, links: [] };
const other: EntityRecord = { path: "书/地点/旧港.md", title: "旧港", kind: "location", aliases: [], mtime: 1, links: [] };
const chapters: ChapterRecord[] = [
  { path: "书/正文/一.md", title: "雨夜", order: 1, status: "draft", pov: entity.path, characters: [entity.path], location: other.path, links: [entity.path], linkedPaths: [entity.path], body: "---\ntype: chapter\n---\n[[林澈]]收起旧印。阿澈只作裸名。", wordCount: 20, mtime: 1, size: 50 },
  { path: "书/正文/二.md", title: "出港", order: 2, status: "draft", characters: [], links: [], body: "---\ntype: chapter\n---\n林澈没有显式链接。", wordCount: 10, mtime: 1, size: 30 },
];
const changes: ChangeRecord[] = [
  { path: "书/变化/a.md", title: "决定", status: "actual", chapter: chapters[0].path, characters: [entity.path], choice: "交出旧册", after: "沉默", evidence: " uniqueEvidence ", prior: [], links: [], mtime: 2 },
  { path: "书/变化/b.md", title: "计划", status: "planned", characters: [], plan: "等待", prior: [], links: [], mtime: 1 },
];

describe("FR-26 引用计数与变化检索集成口径", () => {
  it("同章 pov/characters/正文链接合并为一条；裸名与 location 不属于该人物", () => {
    const snap: VaultSnapshot = { project: { path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "书", dailyGoal: 1 }, chapters, entities: [entity, other], threads: [], arcs: [], changes, invalid: [] };
    const index = buildReferenceIndexFromSnapshot(snap);
    const entries = index.entriesFor(entity.path);
    expect(entries).toHaveLength(2);
    const first = entries.find((entry) => entry.path === chapters[0].path)!;
    expect(first.reasons).toEqual(expect.arrayContaining(["pov", "characters", "body-link"]));
    expect(entries.some((entry) => entry.path === chapters[1].path)).toBe(false);
    expect(index.entriesFor(other.path)[0].reasons).toContain("location");
    // M 的五类成功记录与 R 分离；N 只来自读取/解析失败。
    const failedSnap = { ...snap, entities: [...snap.entities, { ...other, path: "书/地点/坏.md", parseError: "bad yaml" }] };
    const withFailure = buildReferenceIndexFromSnapshot(failedSnap);
    expect(withFailure.coverage.incompleteRecords).toHaveLength(1);
    expect(entries).toHaveLength(2);
  });

  it("AND 可跨字段；选定字段后限制在该字段；人物关系筛选不冒充名称查询", () => {
    const all = searchChanges(changes, chapters, [entity], { query: "旧册 沉默" });
    expect(all).toHaveLength(1);
    const scoped = searchChanges(changes, chapters, [entity], { query: "旧册 沉默", field: "choice" });
    expect(scoped).toHaveLength(0);
    const relation = searchChanges(changes, chapters, [entity], { characterPath: entity.path });
    expect(relation.map((item) => item.change.path)).toEqual(["书/变化/a.md"]);
    const nameOnly = searchChanges(changes, chapters, [entity], { query: "林澈", characterPath: undefined });
    expect(nameOnly).toHaveLength(1); // 命中人物元数据，而不是把它当 characters 关系。
    const status = searchChanges(changes, chapters, [entity], { status: "planned" });
    expect(status).toHaveLength(1);
    expect(status[0].change.status).toBe("planned");
  });

  it("500 条以上结果分页稳定；空查询保留输入顺序", () => {
    const many: ChangeRecord[] = Array.from({ length: 501 }, (_, index) => ({
      ...changes[1], path: `书/变化/${String(index).padStart(3, "0")}.md`, title: `记录 ${index}`, plan: `唯一词${index}`, mtime: index,
    }));
    const found = searchChanges(many, [], [], { query: "唯一词" });
    expect(found).toHaveLength(501);
    const first = found.slice(0, 50);
    const last = found.slice(50);
    expect(new Set([...first, ...last].map((item) => item.change.path)).size).toBe(501);
    const empty = searchChanges(many, [], [], {});
    expect(empty[0].change.path).toBe(many[0].path);
  });
});
