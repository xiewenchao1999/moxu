import { describe, expect, it } from "vitest";
import { buildRecap, formatRecapPlainText } from "../src/domain/recap";
import type { ChapterRecord } from "../src/domain/types";

function ch(path: string, order: number | undefined, extra: Partial<ChapterRecord> = {}): ChapterRecord {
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

function twelveChapters(): ChapterRecord[] {
  return Array.from({ length: 12 }, (_, index) => ch(`第${index + 1}章.md`, (index + 1) * 10, {
    summary: index % 3 === 0 ? `摘要${index + 1}` : undefined,
    wordCount: 1000 + index,
    plannedWordCount: index % 2 === 0 ? 2000 : undefined,
  }));
}

describe("FR-23 前情提要范围与时点", () => {
  it("最近 10 章：按 order 取本章之前最后 10 章，排除本章与之后", () => {
    const chapters = twelveChapters();
    const result = buildRecap(chapters, { currentChapterPath: "第12章.md" });
    expect(result.ok).toBe(true);
    expect(result.entries.map((entry) => entry.title)).toEqual([
      "第2章", "第3章", "第4章", "第5章", "第6章",
      "第7章", "第8章", "第9章", "第10章", "第11章",
    ]);
    expect(result.entries.at(-1)?.index).toBe(11);
    expect(result.totalChapters).toBe(10);
  });

  it("本卷：只取当前章所属卷，未分卷时返回空状态而不是报错", () => {
    const chapters = twelveChapters().map((chapter, index) => ({
      ...chapter,
      arc: index < 4 ? "卷/一.md" : index < 8 ? "卷/二.md" : undefined,
    }));
    const result = buildRecap(chapters, {
      scope: "arc",
      currentChapterPath: "第9章.md",
      arcPath: "卷/二.md",
    });
    expect(result.entries.map((entry) => entry.title)).toEqual(["第5章", "第6章", "第7章", "第8章"]);
    const empty = buildRecap(chapters, { scope: "arc", currentChapterPath: "第12章.md" });
    expect(empty.ok).toBe(true);
    expect(empty.entries).toEqual([]);
    expect(empty.emptyReason).toContain("未分卷");
  });

  it("全书：包含本章之前全部章节，不包含未来章", () => {
    const result = buildRecap(twelveChapters(), { scope: "book", currentChapterPath: "第5章.md" });
    expect(result.entries.map((entry) => entry.title)).toEqual(["第1章", "第2章", "第3章", "第4章"]);
    expect(result.totalWords).toBe(1000 + 1001 + 1002 + 1003);
    expect(result.totalPlannedWords).toBe(2000 + 2000);
  });

  it("未给 currentChapterPath 时按全书末尾取最近 N 章", () => {
    const result = buildRecap(twelveChapters(), { recentCount: 3 });
    expect(result.entries.map((entry) => entry.title)).toEqual(["第10章", "第11章", "第12章"]);
  });
});

describe("FR-23 顺序可靠性与摘要口径", () => {
  it("order 缺失时拒绝聚合并提示先修复", () => {
    const chapters = [ch("第1章.md", 10), ch("第2章.md", undefined)];
    const result = buildRecap(chapters, { scope: "book" });
    expect(result.ok).toBe(false);
    expect(result.entries).toEqual([]);
    expect(result.warning).toContain("缺少 order");
  });

  it("order 重复时拒绝聚合，不按文件名猜顺序", () => {
    const chapters = [ch("第1章.md", 10), ch("第2章.md", 10)];
    const result = buildRecap(chapters, { scope: "book" });
    expect(result.ok).toBe(false);
    expect(result.warning).toContain("重复");
  });

  it("摘要缺失固定标记 hasSummary=false，复制文本写“无摘要”", () => {
    const chapters = [ch("第1章.md", 10, { wordCount: 1200, plannedWordCount: 3000 })];
    const result = buildRecap(chapters, { scope: "book" });
    expect(result.entries[0].hasSummary).toBe(false);
    expect(result.entries[0].summary).toBeUndefined();
    expect(formatRecapPlainText(result)).toBe("第 1 章 第1章（1200/3000 字）\n无摘要");
  });

  it("复制文本与屏幕字段一致，未设目标时明确标注且不沿用旧术语", () => {
    const chapters = [ch("第1章.md", 10, { title: "出发", summary: "她离开码头。", wordCount: 900 })];
    const result = buildRecap(chapters, { scope: "book" });
    const text = formatRecapPlainText(result);
    expect(text).toBe("第 1 章 出发（900 字，未设目标）\n她离开码头。");
    // B4 / C11：复制文本与屏幕一致，不得再出现“未设计划”。
    expect(text).not.toContain("未设计划");
  });

  it("空作品返回空状态，不视为顺序错误", () => {
    const result = buildRecap([], { scope: "book" });
    expect(result.ok).toBe(true);
    expect(result.entries).toEqual([]);
    expect(result.emptyReason).toContain("还没有章节");
  });

  it("当前章不存在时拒绝聚合，避免用错误时点", () => {
    const result = buildRecap(twelveChapters(), { currentChapterPath: "不存在.md" });
    expect(result.ok).toBe(false);
    expect(result.warning).toContain("当前章节");
  });
});
