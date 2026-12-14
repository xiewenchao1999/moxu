import { describe, expect, it } from "vitest";
import { arcWordSubtotals } from "../src/domain/planning";
import type { ArcRecord, ChapterRecord } from "../src/domain/types";

function ch(path: string, order: number, extra: Partial<ChapterRecord> = {}): ChapterRecord {
  return {
    path,
    title: path.replace(/\.md$/, ""),
    order,
    status: "draft",
    characters: [],
    links: [],
    wordCount: 0,
    body: "",
    mtime: 0,
    size: 0,
    ...extra,
  };
}

const arcs: ArcRecord[] = [
  { path: "卷/一.md", title: "第一卷", order: 10, status: "draft", links: [], mtime: 0 },
  { path: "卷/二.md", title: "第二卷", order: 20, status: "draft", links: [], mtime: 0 },
];

describe("FR-02 增补：按卷小计", () => {
  it("实际/计划分别汇总，未设目标的章不计入计划分母并单独计数", () => {
    const subtotals = arcWordSubtotals([
      ch("第1章.md", 10, { arc: "卷/一.md", wordCount: 1000, plannedWordCount: 2000 }),
      ch("第2章.md", 20, { arc: "卷/一.md", wordCount: 500 }),
      ch("第3章.md", 30, { arc: "卷/二.md" }),
      ch("第4章.md", 40, { wordCount: 300, plannedWordCount: 100 }),
    ], arcs);
    expect(subtotals).toEqual([
      { arcPath: "卷/一.md", arcTitle: "第一卷", actual: 1500, planned: 2000, chapterCount: 2, unplannedChapters: 1 },
      { arcPath: "卷/二.md", arcTitle: "第二卷", actual: 0, planned: 0, chapterCount: 1, unplannedChapters: 1 },
      { arcPath: undefined, arcTitle: "未分卷", actual: 300, planned: 100, chapterCount: 1, unplannedChapters: 0 },
    ]);
  });

  it("空作品只有已有卷的空小计，不报错", () => {
    const subtotals = arcWordSubtotals([], arcs);
    expect(subtotals.map((item) => [item.arcTitle, item.chapterCount])).toEqual([
      ["第一卷", 0], ["第二卷", 0],
    ]);
  });

  it("不修改传入章节与卷", () => {
    const chapter = ch("第1章.md", 10, { arc: "卷/一.md", wordCount: 10 });
    arcWordSubtotals([chapter], arcs);
    expect(chapter.wordCount).toBe(10);
    expect(arcs).toHaveLength(2);
  });
});
