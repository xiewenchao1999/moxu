import { describe, expect, it } from "vitest";
import {
  findUnlinkedMentions,
  type MentionEntity,
  type MentionSource,
} from "../src/domain/mentions";

function chapter(path: string, title: string, body: string): MentionSource {
  return { path, title, body };
}

function entity(path: string, title: string, aliases: string[] = [], kind = "character"): MentionEntity {
  return { path, title, aliases, kind };
}

describe("未链接提及", () => {
  it("报告实体标题在正文中出现但未加双链的位置", () => {
    const groups = findUnlinkedMentions(
      [chapter("书/正文/第一章.md", "第一章", "林澈推门而入。")],
      [entity("书/人物/林澈.md", "林澈")],
    );

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      entityPath: "书/人物/林澈.md",
      entityTitle: "林澈",
      entityKind: "character",
      total: 1,
    });
    expect(groups[0].chapters).toHaveLength(1);
    expect(groups[0].chapters[0]).toMatchObject({ path: "书/正文/第一章.md", chapterTitle: "第一章", count: 1 });
    expect(groups[0].chapters[0].occurrences[0]).toMatchObject({ line: 1, column: 1, match: "林澈" });
  });

  it("把别名命中归并到同一实体", () => {
    const groups = findUnlinkedMentions(
      [chapter("书/正文/第一章.md", "第一章", "阿澈看了一眼林澈。")],
      [entity("书/人物/林澈.md", "林澈", ["阿澈"])],
    );

    expect(groups).toHaveLength(1);
    expect(groups[0].total).toBe(2);
    expect(groups[0].chapters[0].occurrences.map((item) => [item.column, item.match])).toEqual([
      [1, "阿澈"],
      [7, "林澈"],
    ]);
  });

  it("已有 wikilink 的整段不计数，包括带别名的显示文本", () => {
    const groups = findUnlinkedMentions(
      [
        chapter("书/正文/第一章.md", "第一章", "她看着[[林澈|她]]，没有出声。"),
        chapter("书/正文/第二章.md", "第二章", "[[林澈]]走进院子。"),
      ],
      [entity("书/人物/林澈.md", "林澈")],
    );

    expect(groups).toEqual([]);
  });

  it("跳过围栏代码块、行内代码、%% 注释与 HTML 注释", () => {
    const body = [
      "正文开始。",
      "```",
      "林澈在代码块里。",
      "```",
      "行内 `林澈` 也跳过。",
      "%% 林澈在注释里 %%",
      "<!-- 林澈在 HTML 注释里 -->",
      "结尾没有名字。",
    ].join("\n");

    const groups = findUnlinkedMentions([chapter("书/正文/第一章.md", "第一章", body)], [entity("书/人物/林澈.md", "林澈")]);
    expect(groups).toEqual([]);
  });

  it("跳过 markdown 链接的文本与地址", () => {
    const body = "她想起[林澈](https://example.com/林澈)的旧事。";
    const groups = findUnlinkedMentions([chapter("书/正文/第一章.md", "第一章", body)], [entity("书/人物/林澈.md", "林澈")]);
    expect(groups).toEqual([]);
  });

  it("跳过裸 URL 中的名字", () => {
    const body = "详见 https://example.com/林澈 这一页。";
    const groups = findUnlinkedMentions([chapter("书/正文/第一章.md", "第一章", body)], [entity("书/人物/林澈.md", "林澈")]);
    expect(groups).toEqual([]);
  });

  it("默认忽略单字名，可通过 minLength 放开", () => {
    const chapters = [chapter("书/正文/第一章.md", "第一章", "澈来了。")];
    const entities = [entity("书/人物/澈.md", "澈")];

    expect(findUnlinkedMentions(chapters, entities)).toEqual([]);

    const groups = findUnlinkedMentions(chapters, entities, { minLength: 1 });
    expect(groups).toHaveLength(1);
    expect(groups[0].total).toBe(1);
    expect(groups[0].chapters[0].occurrences[0]).toMatchObject({ column: 1, match: "澈" });
  });

  it("同名对应多个实体时整体跳过该名称，独有名称仍统计", () => {
    const entities = [
      entity("书/人物/甲.md", "阿照", ["照儿"]),
      entity("书/人物/乙.md", "阿照", ["小照"]),
    ];
    const groups = findUnlinkedMentions(
      [chapter("书/正文/第一章.md", "第一章", "阿照、照儿和小照都在。")],
      entities,
    );

    expect(groups).toHaveLength(2);
    expect(groups.map((group) => group.entityPath).sort((a, b) => a.localeCompare(b, "zh-CN")))
      .toEqual(["书/人物/甲.md", "书/人物/乙.md"]);
    const matches = groups.flatMap((group) => group.chapters[0].occurrences.map((item) => item.match));
    expect(matches.sort()).toEqual(["小照", "照儿"].sort());
    expect(matches).not.toContain("阿照");
  });

  it("同一实体内重叠名称只计一次，并优先更长名称", () => {
    const groups = findUnlinkedMentions(
      [chapter("书/正文/第一章.md", "第一章", "他握着林澈的剑。")],
      [entity("书/人物/林澈.md", "林澈", ["林澈的剑"])],
    );

    expect(groups).toHaveLength(1);
    expect(groups[0].total).toBe(1);
    expect(groups[0].chapters[0].occurrences).toHaveLength(1);
    expect(groups[0].chapters[0].occurrences[0].match).toBe("林澈的剑");
  });

  it("按章节聚合次数并保持输入章节顺序，同时按 total 与标题排序", () => {
    const chapters = [
      chapter("书/正文/第一章.md", "第一章", "林澈推门。"),
      chapter("书/正文/第二章.md", "第二章", "林澈看着阿照，阿照笑了，林澈也笑。"),
    ];
    const groups = findUnlinkedMentions(chapters, [
      entity("书/人物/林澈.md", "林澈", [], "character"),
      entity("书/人物/阿照.md", "阿照", [], "character"),
    ]);

    expect(groups.map((group) => [group.entityTitle, group.total])).toEqual([
      ["林澈", 3],
      ["阿照", 2],
    ]);
    expect(groups[0].chapters.map((item) => [item.path, item.count])).toEqual([
      ["书/正文/第一章.md", 1],
      ["书/正文/第二章.md", 2],
    ]);
    expect(groups[1].chapters[0].count).toBe(2);
  });

  it("total 相同时按标题中文排序", () => {
    const groups = findUnlinkedMentions(
      [chapter("书/正文/第一章.md", "第一章", "白石与阿照同来。")],
      [entity("书/人物/白石.md", "白石"), entity("书/人物/阿照.md", "阿照")],
    );

    expect(groups.map((group) => group.entityTitle)).toEqual(["阿照", "白石"]);
  });

  it("YAML 区域被遮蔽，行号仍相对原文件计数", () => {
    const body = "---\ntitle: 第一章\nstatus: draft\n---\n\n林澈来了。";
    const groups = findUnlinkedMentions(
      [chapter("书/正文/第一章.md", "第一章", body)],
      [
        entity("书/人物/林澈.md", "林澈"),
        entity("书/模板/草稿.md", "draft"),
        entity("书/章节/第一章.md", "第一章"),
      ],
    );

    expect(groups).toHaveLength(1);
    expect(groups[0].entityPath).toBe("书/人物/林澈.md");
    expect(groups[0].chapters[0].occurrences[0]).toMatchObject({ line: 6, column: 1, match: "林澈" });
  });

  it("摘录不超过 30 个码点且包含上下文", () => {
    const body = `${"甲".repeat(40)}林澈${"乙".repeat(40)}`;
    const groups = findUnlinkedMentions([chapter("书/正文/第一章.md", "第一章", body)], [entity("书/人物/林澈.md", "林澈")]);

    const occurrence = groups[0].chapters[0].occurrences[0];
    expect([...occurrence.snippet].length).toBeLessThanOrEqual(30);
    expect(occurrence.snippet).toContain("林澈");
    expect(occurrence.column).toBe(41);
  });
});
