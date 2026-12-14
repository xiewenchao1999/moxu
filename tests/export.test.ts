import { describe, expect, it } from "vitest";
import { assertExportable, buildExportPreview, compileManuscript, safeFileName, uniquePath } from "../src/domain/export";
import type { ChapterRecord } from "../src/domain/types";

function chapter(title: string, body: string): ChapterRecord {
  return {
    path: `正文/${title}.md`, title, order: 10, status: "final", characters: [],
    links: [], wordCount: 3, body, mtime: 0, size: body.length,
  };
}

describe("manuscript export", () => {
  it("is deterministic and contains no properties, comments or hidden ids", () => {
    const chapters = [
      chapter("第一章", `---\norder: 10\nstatus: final\n---\n# 第一章\n\n她[[林澈|推开门]]。%%备忘%% ^id1\n`),
      chapter("第二章", `---\norder: 20\n---\n他走进[[灯塔]]。\n`),
    ];
    const first = compileManuscript(chapters, { bookTitle: "雾港", insertBookTitle: true });
    const second = compileManuscript(chapters, { bookTitle: "雾港", insertBookTitle: true });
    expect(first).toBe(second);
    expect(first).toMatch(/^# 雾港\n\n## 第一章\n\n她推开门。\n\n## 第二章\n\n他走进灯塔。/);
    expect(first).not.toContain("order:");
    expect(first).not.toContain("%%");
    expect(first).not.toContain("^id1");
  });

  it("does not duplicate an existing chapter h1 and normalizes line endings", () => {
    const result = compileManuscript([
      chapter("第一章", "# 第一章\r\n\r\n正文\r\n"),
    ], { bookTitle: "雾港", insertBookTitle: false });
    expect(result.match(/# 第一章/g)).toHaveLength(1);
    expect(result).toContain("正文\n");
  });

  it("never drops prose when an opening horizontal rule has no closing frontmatter", () => {
    const raw = `---\n这不是合法元数据，而是正文开场。\n\n后续正文不能消失。\n`;
    const result = compileManuscript([chapter("异常稿", raw)], { bookTitle: "书", insertBookTitle: false });
    expect(result).toContain("这不是合法元数据");
    expect(result).toContain("后续正文不能消失");
  });

  it("preserves prose between ambiguous horizontal rules", () => {
    const raw = `---\n开场正文，不是 YAML。\n\n---\n后续正文必须保留。\n`;
    const result = compileManuscript([chapter("水平线", raw)], { bookTitle: "书", insertBookTitle: false });
    expect(result).toContain("开场正文");
    expect(result).toContain("后续正文必须保留");
  });

  it("blocks export when any chapter could not be read safely", () => {
    const good = chapter("好稿", "正文");
    const bad = { ...chapter("坏稿", ""), readError: "read failed" };
    expect(() => assertExportable([good, bad], [])).toThrow(/坏稿/);
    expect(() => assertExportable([good], [{ path: "坏稿.md", message: "bad yaml" }])).toThrow(/坏稿.md/);
    expect(() => assertExportable([good], [])).not.toThrow();
    expect(() => assertExportable([{ ...chapter("空稿", "---\nstatus: draft\n---\n# 空稿\n"), wordCount: 0 }], [])).toThrow(/空稿/);
    expect(() => assertExportable([{ ...chapter("已有正文但未改状态", "正文"), status: "outlined" }], [])).not.toThrow();
    expect(() => assertExportable([{ ...chapter("空章纲", ""), status: "outlined", wordCount: 0 }], [])).toThrow(/空章纲/);
  });

  it("strips explicitly author-only callouts but keeps in-story quotes", () => {
    const raw = `> [!note] 作者备忘\n> 不要提前解释旧印。\n>\n> 第二行备注\n\n> [!danger] 作者大纲\n> 内部结局\n这是懒续行，也应删除。\n\n这是正常正文，必须保留。\n\n> [!quote] 信件原文\n> 今夜灯塔无灯。\n`;
    const result = compileManuscript([chapter("批注", raw)], { bookTitle: "书", insertBookTitle: false });
    expect(result).not.toContain("不要提前解释");
    expect(result).not.toContain("内部结局");
    expect(result).not.toContain("懒续行");
    expect(result).toContain("这是正常正文，必须保留");
    expect(result).toContain("今夜灯塔无灯");
  });

  it("ends an author callout at a heading without requiring a blank line", () => {
    const raw = `> [!todo] 待办\n> 删除这段作者备注\n## 第一节\n这是必须保留的正文。\n\n- 列表项也保留\n`;
    const result = compileManuscript([chapter("无空行", raw)], { bookTitle: "书", insertBookTitle: false });
    expect(result).not.toContain("删除这段作者备注");
    expect(result).toContain("第一节");
    expect(result).toContain("这是必须保留的正文");
    expect(result).toContain("列表项也保留");
  });

  it("removes confirmed media and Markdown images without leaving syntax debris", () => {
    const result = compileManuscript([
      chapter("图片", "她推门。![[照片.png|封面]] ![封面](cover.png) ![[地图.jpg]] 后续正文。"),
    ], { bookTitle: "书", insertBookTitle: false });
    expect(result).toMatch(/她推门。\s+后续正文。/);
    expect(result).not.toContain("![");
    expect(result).not.toContain("cover.png");
  });

  it("blocks unknown note embeds instead of silently dropping transcluded prose", () => {
    const embedded = chapter("片段", "正文前。\n\n![[另一章#场景]]\n\n正文后。");
    expect(() => assertExportable([embedded], [])).toThrow(/无法确认的笔记\/片段嵌入.*片段.*另一章#场景/);
    expect(() => compileManuscript([embedded], { bookTitle: "书", insertBookTitle: false })).not.toThrow();
  });

  it("blocks missing media only when the production attachment resolver is supplied", () => {
    const missing = chapter("缺图", "正文前。\n\n![[不存在的照片.png]]\n\n正文后。");
    const resolver = (_source: string, target: string) => target !== "不存在的照片.png";
    expect(() => assertExportable([missing], [], resolver)).toThrow(/找不到实际附件.*缺图.*不存在的照片\.png/);
    expect(() => assertExportable([missing], [])).not.toThrow(/找不到实际附件/);
    const present = chapter("有图", "正文。![[照片.png]]");
    expect(() => assertExportable([present], [], resolver)).not.toThrow();
  });

  it("does not treat media examples in code as missing attachments", () => {
    const example = chapter("代码", "```md\n![[不存在的示例.png]]\n```\n正文。");
    const resolver = () => false;
    expect(() => assertExportable([example], [], resolver)).not.toThrow();
  });

  it("ignores embed examples in code and comments but blocks a real transclusion", () => {
    const examples = chapter("示例", "```md\n![[片段.md]]\n```\n`![[行内.md]]`\n%% ![[批注.md]] %%\n<!-- ![[HTML.md]] -->\n正文仍在。");
    expect(() => assertExportable([examples], [])).not.toThrow();
    const result = compileManuscript([examples], { bookTitle: "书", insertBookTitle: false });
    expect(result).toContain("```md");
    expect(result).toContain("片段.md");
    expect(result).toContain("正文仍在");
    const real = chapter("真实嵌入", "正文\n\n![[另一章#场景]]");
    expect(() => assertExportable([real], [])).toThrow(/另一章#场景/);
  });

  it("removes nested-parenthesis and reference-style Markdown images", () => {
    const result = compileManuscript([
      chapter("图片", "前。![封面](cover(1).png) 中。![封面][cover] 后。\n\n[cover]: cover.png \"封面\"\n"),
    ], { bookTitle: "书", insertBookTitle: false });
    expect(result).toContain("前。 中。 后。");
    expect(result).not.toContain("cover");
    expect(result).not.toContain("![");
  });

  it("preserves image syntax inside code while cleaning prose images", () => {
    const raw = "```md\n![封面](cover.png)\n```\n`![行内](inline.png)`\n正文 ![外图](outside.png)";
    const result = compileManuscript([chapter("代码图片", raw)], { bookTitle: "书", insertBookTitle: false });
    expect(result).toContain("![封面](cover.png)");
    expect(result).toContain("`![行内](inline.png)`");
    expect(result).toContain("正文");
    expect(result).not.toContain("outside.png");
  });

  it("preserves every link syntax verbatim inside fenced and inline code", () => {
    const raw = "```md\n![[图.png|封面]]\n[文档](https://example.com)\n[[甲/规则]]\n```\n行内 `![[图.png]]` 与 `[[甲/规则]]`。\n后文。";
    const result = compileManuscript([chapter("代码链接", raw)], { bookTitle: "书", insertBookTitle: false });
    expect(result).toContain("![[图.png|封面]]");
    expect(result).toContain("[文档](https://example.com)");
    expect(result).toContain("[[甲/规则]]");
    expect(result).toContain("`![[图.png]]`");
    expect(result).toContain("`[[甲/规则]]`");
    expect(result).toContain("后文。");
  });

  it("restores code containing replacement patterns and placeholder-like text verbatim", () => {
    const raw = "```js\nconst x = \"$&\";\nconst token = \"\uE000MOXUCODE0\uE001\";\n```\n正文。";
    const result = compileManuscript([chapter("特殊字符", raw)], { bookTitle: "书", insertBookTitle: false });
    expect(result).toContain('const x = "$&";');
    expect(result).toContain('const token = "\uE000MOXUCODE0\uE001";');
    expect(result).not.toContain("MOXUCODE0\uE001\n\n");
  });

  it("keeps ordinary reference-link definitions and removes only image definitions", () => {
    const raw = "参见[文档][site]和![图片][img]。\n\n[site]: https://example.com/docs\n[img]: image.png";
    const result = compileManuscript([chapter("引用", raw)], { bookTitle: "书", insertBookTitle: false });
    expect(result).toContain("参见文档和。");
    expect(result).toContain("[site]: https://example.com/docs");
    expect(result).not.toContain("[img]: image.png");
  });

  it("does not reject code or list prose merely because narrative word count excludes code", () => {
    const code = { ...chapter("代码", "```js\nconst value = 1;\n```\n"), wordCount: 0 };
    const list = { ...chapter("列表", "- 第一项\n- 第二项\n"), wordCount: 0 };
    expect(() => assertExportable([code, list], [])).not.toThrow();
    expect(compileManuscript([code], { bookTitle: "书", insertBookTitle: false })).toContain("const value = 1;");
    const titleOnly = { ...chapter("空", "# 空\n"), wordCount: 0 };
    expect(() => assertExportable([titleOnly], [])).toThrow(/没有可导出的正文/);
  });

  it("sanitizes file names and avoids overwriting existing exports", () => {
    expect(safeFileName('a/b:*?"<>| c')).toBe("a-b- c");
    const exists = new Set(["exports/雾港.md"]);
    expect(uniquePath("exports", "雾港", ".md", (p) => exists.has(p))).toBe("exports/雾港-2.md");
  });
});

describe("export preview", () => {
  it("matches the chapter list and total words, and shows only three samples", () => {
    const chapters = [
      { ...chapter("第一章", "---\ntype: chapter\n---\n# 第一章\n\n第一段正文。\n"), wordCount: 1200 },
      { ...chapter("第二章", "# 第二章\n\n第二段正文。\n"), wordCount: 800 },
      { ...chapter("第三章", "# 第三章\n\n第三段正文。\n"), wordCount: 650 },
      { ...chapter("第四章", "# 第四章\n\n第四段正文。\n"), wordCount: 400 },
    ];
    const preview = buildExportPreview(chapters);
    expect(preview.chapters.map((item) => [item.title, item.wordCount])).toEqual([
      ["第一章", 1200], ["第二章", 800], ["第三章", 650], ["第四章", 400],
    ]);
    expect(preview.totalWords).toBe(3050);
    expect(preview.samples).toHaveLength(3);
    expect(preview.samples[0].text).toContain("第一段正文");
    expect(preview.samples[0].text).not.toContain("type: chapter");
  });

  it("truncates samples at 200 characters and marks the cut", () => {
    const preview = buildExportPreview([chapter("长章", "字".repeat(500))], { sampleCount: 1, sampleLength: 200 });
    expect(preview.samples[0].text).toHaveLength(201);
    expect(preview.samples[0].text.endsWith("…")).toBe(true);
  });

  it("is empty-safe and respects zero samples", () => {
    expect(buildExportPreview([])).toEqual({ chapters: [], totalWords: 0, samples: [] });
    const noSamples = buildExportPreview([chapter("第一章", "正文")], { sampleCount: 0 });
    expect(noSamples.samples).toEqual([]);
    expect(noSamples.totalWords).toBe(3);
  });
});
