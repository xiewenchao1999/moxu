import { describe, expect, it } from "vitest";
import { assertExportable, compileManuscript, safeFileName, uniquePath } from "../src/domain/export";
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

  it("sanitizes file names and avoids overwriting existing exports", () => {
    expect(safeFileName('a/b:*?"<>| c')).toBe("a-b- c");
    const exists = new Set(["exports/雾港.md"]);
    expect(uniquePath("exports", "雾港", ".md", (p) => exists.has(p))).toBe("exports/雾港-2.md");
  });
});
