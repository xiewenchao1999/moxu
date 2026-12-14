import { describe, expect, it } from "vitest";
import { filterMentionsByChapter, findUnlinkedMentions } from "../src/domain/mentions";
import { filterProofreadIssues, proofreadChapters } from "../src/domain/proofread";

describe("FR-05 增补：提及聚合与仅本章", () => {
  it("同一实体跨章节聚合为实体→章节→次数，别名归并；仅本章重算 total", () => {
    const groups = findUnlinkedMentions([
      { path: "第1章.md", title: "第1章", body: "林澈来了" },
      { path: "第2章.md", title: "第2章", body: "阿澈走了，林澈还在" },
      { path: "第3章.md", title: "第3章", body: "[[林澈|她]] 林澈" },
    ], [{ path: "人物/林澈.md", title: "林澈", aliases: ["阿澈"] }]);
    expect(groups).toHaveLength(1);
    expect(groups[0].total).toBe(4);
    expect(groups[0].chapters.map((chapter) => [chapter.chapterTitle, chapter.count])).toEqual([
      ["第1章", 1], ["第2章", 2], ["第3章", 1],
    ]);

    const onlySecond = filterMentionsByChapter(groups, "第2章.md");
    expect(onlySecond).toHaveLength(1);
    expect(onlySecond[0].total).toBe(2);
    expect(onlySecond[0].chapters).toHaveLength(1);
    expect(filterMentionsByChapter(groups)).toEqual([]);
  });
});

describe("FR-04 增补：校对筛选", () => {
  it("只看本章与只看未忽略同时生效，无活动章返回空列表", () => {
    const issues = proofreadChapters([
      { path: "第1章.md", title: "第1章", body: "他说,好。" },
      { path: "第2章.md", title: "第2章", body: "她说,不。" },
    ]);
    expect(issues).toHaveLength(2);
    expect(filterProofreadIssues(issues, { onlyCurrentChapter: true, currentChapterPath: "第2章.md" })
      .map((issue) => issue.path)).toEqual(["第2章.md"]);
    expect(filterProofreadIssues(issues, { onlyCurrentChapter: true })).toEqual([]);

    const ignored = new Set([issues[0].key]);
    expect(filterProofreadIssues(issues, { ignored, onlyUnignored: true })).toHaveLength(1);
    expect(filterProofreadIssues(issues, { ignored: new Set(), onlyUnignored: true })).toHaveLength(2);
  });
});
