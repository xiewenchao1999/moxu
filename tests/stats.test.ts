import { describe, expect, it } from "vitest";
import {
  chapterStats,
  dialogueWordCount,
  projectStats,
  readingMinutes,
  selectionWordCount,
  statusDistribution,
} from "../src/domain/stats";
import { buildCastMatrix } from "../src/domain/cast-matrix";
import type { ChapterRecord, EntityRecord } from "../src/domain/types";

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

function person(path: string, title: string): EntityRecord {
  return { path, title, kind: "character", aliases: [], links: [], mtime: 0 };
}

describe("FR-17 对话占比与阅读时长", () => {
  it("引号内字数按既有字数口径统计，无引号章节为 0", () => {
    const body = "她说：“今天下雨了。”他答：“知道。”";
    expect(dialogueWordCount(body)).toBe(7);
    expect(dialogueWordCount("没有对白。")).toBe(0);
  });

  it("代码与注释里的引号不计入", () => {
    const body = "正文“对白”\n`“代码”`\n%%“注释”%%";
    expect(dialogueWordCount(body)).toBe(2);
  });

  it("阅读时长 = 字数 ÷ 300，四舍五入到分钟", () => {
    expect(readingMinutes(900)).toBe(3);
    expect(readingMinutes(150)).toBe(1);
    expect(readingMinutes(149)).toBe(0);
    expect(readingMinutes(0)).toBe(0);
    expect(readingMinutes(-10)).toBe(0);
  });

  it("单章统计给出实际/计划差、对话占比与状态", () => {
    const stats = chapterStats({
      path: "第1章.md",
      title: "出发",
      body: "她说：“今天下雨了。”他答：“知道。”",
      plannedWordCount: 20,
      status: "revising",
    });
    expect(stats.wordCount).toBe(11);
    expect(stats.plannedWordCount).toBe(20);
    expect(stats.difference).toBe(-9);
    expect(stats.dialogueWordCount).toBe(7);
    expect(stats.dialogueRatio).toBeCloseTo(7 / 11);
    expect(stats.readingMinutes).toBe(0);
    expect(stats.status).toBe("revising");
  });

  it("正文为空时退回已有 wordCount，不影响统计表", () => {
    const stats = chapterStats({ path: "第1章.md", title: "一", body: "", wordCount: 1200 });
    expect(stats.wordCount).toBe(1200);
    expect(stats.dialogueRatio).toBe(0);
    expect(stats.readingMinutes).toBe(4);
  });

  it("字数口径异常时对话占比封顶为 100%，不出现超过 1 的进度条", () => {
    const stats = chapterStats({ path: "第1章.md", title: "一", body: "“今天下雨了。”", wordCount: 2 });
    expect(stats.dialogueRatio).toBe(1);
  });
});

describe("FR-17 状态分布与作品统计", () => {
  it("状态分布计数与章节 status 一致，已知状态固定顺序", () => {
    const distribution = statusDistribution([
      { status: "draft" }, { status: "final" }, { status: "draft" }, { status: "legacy" },
    ]);
    expect(distribution.map((item) => [item.status, item.count])).toEqual([
      ["draft", 2], ["final", 1], ["legacy", 1],
    ]);
    expect(distribution.reduce((sum, item) => sum + item.count, 0)).toBe(4);
  });

  it("空作品统计为空状态", () => {
    const stats = projectStats([], [], []);
    expect(stats.chapters).toEqual([]);
    expect(stats.totalWords).toBe(0);
    expect(stats.statusDistribution).toEqual([]);
    expect(stats.castDistribution).toEqual([]);
  });

  it("作品合计、对话占比与人物分布全部由章节派生", () => {
    const chapters = [
      ch("第1章.md", 10, {
        status: "final",
        wordCount: 11,
        body: "她说：“今天下雨了。”他答：“知道。”",
        characters: ["人物/林澈.md"],
      }),
      ch("第2章.md", 20, { status: "draft", wordCount: 900, body: "没有对白。" }),
    ];
    const characters = [person("人物/林澈.md", "林澈")];
    const stats = projectStats(chapters, characters);
    expect(stats.totalWords).toBe(911);
    expect(stats.totalDialogueWords).toBe(7);
    expect(stats.dialogueRatio).toBeCloseTo(7 / 911);
    expect(stats.readingMinutes).toBe(3);
    expect(stats.statusDistribution.map((item) => [item.status, item.count])).toEqual([
      ["draft", 1], ["final", 1],
    ]);
    const matrix = buildCastMatrix(chapters, characters);
    expect(stats.castDistribution[0].count).toBe(matrix.rows[0].appearanceCount);
  });

  it("选区字数：空选区为 0，中文按字数口径统计", () => {
    expect(selectionWordCount("")).toBe(0);
    expect(selectionWordCount("选中五百字")).toBe(5);
    expect(selectionWordCount("abc def")).toBe(2);
  });
});
