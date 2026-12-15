import { describe, expect, it } from "vitest";
import { parseChapterHeadings, searchManuscript } from "../src/domain/search";
import type { ChapterRecord } from "../src/domain/types";

function ch(path: string, order: number | undefined, body: string, extra: Partial<ChapterRecord> = {}): ChapterRecord {
  return {
    path,
    title: path.replace(/\.md$/, ""),
    order,
    status: "draft",
    characters: [],
    links: [],
    wordCount: 0,
    body,
    mtime: 0,
    size: 0,
    ...extra,
  };
}

describe("FR-11 小节导航解析", () => {
  it("只识别 ## 与 ###，保持正文顺序并给出原文行号", () => {
    const raw = [
      "---",
      "title: 第一章",
      "---",
      "开头",
      "## 第一节",
      "正文",
      "### 一 · 小节点",
      "#### 四级标题不算",
      "# 一级标题不算",
      "##没有空格不算",
    ].join("\n");
    const result = parseChapterHeadings(raw);
    expect(result.total).toBe(2);
    expect(result.truncated).toBe(false);
    expect(result.headings.map((heading) => [heading.level, heading.text, heading.line])).toEqual([
      [2, "第一节", 5],
      [3, "一 · 小节点", 7],
    ]);
  });

  it("排除围栏代码块内的伪标题（反引号与波浪线）", () => {
    const raw = [
      "## 真标题",
      "```md",
      "## 代码里的假标题",
      "```",
      "~~~",
      "### 另一个假标题",
      "~~~",
      "### 真三级",
    ].join("\n");
    const result = parseChapterHeadings(raw);
    expect(result.headings.map((heading) => heading.text)).toEqual(["真标题", "真三级"]);
  });

  it("排除引用块内的伪标题，保留标题里的行内 Markdown 显示文本", () => {
    const raw = [
      "> ## 引用里的假标题",
      "## **第一**节 `code` [链接](https://example.com) [[人物/林澈|阿澈]]",
    ].join("\n");
    const result = parseChapterHeadings(raw);
    expect(result.headings).toHaveLength(1);
    expect(result.headings[0].text).toBe("第一节 code 链接 阿澈");
    expect(result.headings[0].raw).toContain("**第一**节");
  });

  it("默认最多 12 项，超出标记 truncated 并保留总数", () => {
    const raw = Array.from({ length: 15 }, (_, index) => `## 小节 ${index + 1}`).join("\n");
    const result = parseChapterHeadings(raw);
    expect(result.headings).toHaveLength(12);
    expect(result.total).toBe(15);
    expect(result.truncated).toBe(true);
    expect(parseChapterHeadings(raw, 20).truncated).toBe(false);
  });

  it("空章与只有空标题的行返回空列表，不报错", () => {
    expect(parseChapterHeadings("").headings).toEqual([]);
    expect(parseChapterHeadings("##   \n正文").headings).toEqual([]);
  });
});

describe("FR-12 正文检索", () => {
  it("中文按字面匹配，返回章节顺序、命中数与行号（含 YAML 偏移）", () => {
    const chapters = [
      ch("章节/02.md", 20, "---\ntitle: 二\n---\n她看见了灯光。\n灯光很暗。"),
      ch("章节/01.md", 10, "---\ntitle: 一\n---\n没有命中。"),
    ];
    const result = searchManuscript(chapters, "灯光");
    expect(result.totalMatches).toBe(2);
    expect(result.groups.map((group) => group.path)).toEqual(["章节/02.md"]);
    expect(result.groups[0].count).toBe(2);
    expect(result.groups[0].occurrences.map((item) => item.line)).toEqual([4, 5]);
    expect(result.groups[0].occurrences[0].snippet).toContain("灯光");
    expect(result.groups[0].occurrences[0].snippet.indexOf("灯光"))
      .toBe(result.groups[0].occurrences[0].matchStart);
  });

  it("英文默认不区分大小写，同时保留原文命中文本", () => {
    const chapters = [ch("01.md", 10, "The Moon rises. moon light.")];
    const result = searchManuscript(chapters, "moon");
    expect(result.totalMatches).toBe(2);
    expect(result.groups[0].occurrences.map((item) => item.match)).toEqual(["Moon", "moon"]);
  });

  it("排除围栏代码、行内代码、Obsidian 注释与 YAML 中的命中", () => {
    const raw = [
      "---",
      "summary: 灯光",
      "---",
      "正文灯光",
      "```",
      "灯光",
      "```",
      "`灯光`",
      "%% 灯光 %%",
      "<!-- 灯光 -->",
    ].join("\n");
    const result = searchManuscript([ch("01.md", 10, raw)], "灯光");
    expect(result.totalMatches).toBe(1);
    expect(result.groups[0].occurrences[0].line).toBe(4);
  });

  it("仅本章：只扫描指定章节；无活动章与章节不存在给出原因", () => {
    const chapters = [
      ch("01.md", 10, "灯光"),
      ch("02.md", 20, "灯光"),
    ];
    const scope = searchManuscript(chapters, "灯光", { scope: "chapter", chapterPath: "02.md" });
    expect(scope.totalMatches).toBe(1);
    expect(scope.groups.map((group) => group.path)).toEqual(["02.md"]);
    expect(searchManuscript(chapters, "灯光", { scope: "chapter" }).reason).toBe("no-chapter");
    expect(searchManuscript(chapters, "灯光", { scope: "chapter", chapterPath: "无.md" }).reason)
      .toBe("chapter-not-found");
  });

  it("空查询返回 empty-query，不扫描", () => {
    const result = searchManuscript([ch("01.md", 10, "灯光")], "   ");
    expect(result.reason).toBe("empty-query");
    expect(result.groups).toEqual([]);
    expect(result.totalMatches).toBe(0);
  });

  it("章节上限与单章片段上限生效，count 仍是完整命中数", () => {
    const many = Array.from({ length: 25 }, (_, index) => ch(`第${index + 1}章.md`, (index + 1) * 10, "灯光"));
    const limited = searchManuscript(many, "灯光", { limit: 20 });
    expect(limited.groups).toHaveLength(20);
    expect(limited.totalMatches).toBe(25);
    expect(limited.truncated).toBe(true);

    const dense = searchManuscript([ch("01.md", 10, "灯光灯光灯光")], "灯光", { occurrencesPerChapter: 2 });
    expect(dense.groups[0].count).toBe(3);
    expect(dense.groups[0].occurrences).toHaveLength(2);
    expect(dense.truncated).toBe(true);
  });

  it("正文组片段行总数按 20 封顶，跨章累计且保留真实总数", () => {
    // 25 章 × 3 处 = 75 处，片段行最多 20 条（需求裁定 R-03：不是 20 章 × 单章 3 条）。
    const many = Array.from({ length: 25 }, (_, index) => ch(`第${index + 1}章.md`, (index + 1) * 10, "灯光灯光灯光"));
    const result = searchManuscript(many, "灯光", { occurrencesPerChapter: 3 });
    const rows = result.groups.reduce((sum, group) => sum + group.occurrences.length, 0);
    expect(rows).toBe(20);
    expect(result.groups.map((group) => group.path)).toEqual([
      "第1章.md", "第2章.md", "第3章.md", "第4章.md", "第5章.md", "第6章.md", "第7章.md",
    ]);
    expect(result.groups.at(-1)?.occurrences).toHaveLength(2);
    expect(result.totalMatches).toBe(75);
    expect(result.truncated).toBe(true);
  });

  it("恰好 20 条片段不标记截断，第 21 条起截断并停止返回后续章节", () => {
    const exactly = Array.from({ length: 20 }, (_, index) => ch(`第${index + 1}章.md`, (index + 1) * 10, "灯光"));
    const exact = searchManuscript(exactly, "灯光");
    expect(exact.groups).toHaveLength(20);
    expect(exact.truncated).toBe(false);

    const overflow = [...exactly, ch("第21章.md", 210, "灯光")];
    const truncated = searchManuscript(overflow, "灯光");
    expect(truncated.groups).toHaveLength(20);
    expect(truncated.groups.reduce((sum, group) => sum + group.occurrences.length, 0)).toBe(20);
    expect(truncated.totalMatches).toBe(21);
    expect(truncated.truncated).toBe(true);

    const dense = searchManuscript([ch("01.md", 10, "灯光".repeat(21))], "灯光", { occurrencesPerChapter: 30 });
    expect(dense.groups[0].occurrences).toHaveLength(20);
    expect(dense.groups[0].count).toBe(21);
    expect(dense.totalMatches).toBe(21);
    expect(dense.truncated).toBe(true);
  });

  it("order 不完整时退回文件名自然排序，仍然稳定", () => {
    const chapters = [
      ch("第10章.md", undefined, "灯光"),
      ch("第2章.md", undefined, "灯光"),
      ch("第1章.md", undefined, "灯光"),
    ];
    const result = searchManuscript(chapters, "灯光");
    expect(result.groups.map((group) => group.path)).toEqual(["第1章.md", "第2章.md", "第10章.md"]);
  });

  it("只读：不修改传入章节正文", () => {
    const chapter = ch("01.md", 10, "灯光");
    const before = chapter.body;
    searchManuscript([chapter], "灯光");
    expect(chapter.body).toBe(before);
  });
});
