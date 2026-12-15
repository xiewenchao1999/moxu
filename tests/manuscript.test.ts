import { describe, expect, it } from "vitest";
import { countWords, extractBody, naturalCompare, sortChapters } from "../src/domain/manuscript";
import type { ChapterRecord } from "../src/domain/types";

function chapter(path: string, order?: number): ChapterRecord {
  return {
    path,
    title: path.split("/").pop()!.replace(".md", ""),
    order,
    status: "draft",
    characters: [],
    links: [],
    wordCount: 0,
    body: "",
    mtime: 0,
    size: 0,
  };
}

describe("word counting", () => {
  it("counts Chinese characters and Latin words, excluding metadata and notes", () => {
    const raw = `---\ntitle: 不计入\n---\n# 本章标题\n\n她推开门，说了两句话。Hello world!\n\n%%作者批注：不计入%%\n\n<!-- 也不计入 -->\n\n\`\`\`js\nconst ignored = true;\n\`\`\`\n`;
    expect(countWords(raw)).toBe(11);
  });

  it("supports visible character counting with punctuation and markdown removed", () => {
    expect(countWords("你好，世界！\n\n**走吧**。", "characters")).toBe(6);
  });

  it("uses link labels rather than hidden destinations and excludes embeds", () => {
    expect(countWords("[[林澈|她]]看向[[灯塔#顶层]]。![[图片.png]]")).toBe(5);
  });
});

describe("chapter ordering", () => {
  it("uses natural filename order when order is absent", () => {
    const paths = ["正文/第10章.md", "正文/第2章.md", "正文/第1章.md"].map((p) => chapter(p));
    expect(sortChapters(paths).map((c) => c.title)).toEqual(["第1章", "第2章", "第10章"]);
    expect(naturalCompare("a2", "a10")).toBeLessThan(0);
  });

  it("uses order only when every chapter has a unique finite number", () => {
    const chapters = [chapter("a", 30), chapter("b", 10), chapter("c", 20)];
    expect(sortChapters(chapters).map((c) => c.path)).toEqual(["b", "c", "a"]);
    const duplicate = [chapter("a", 10), chapter("b", 10), chapter("c")];
    expect(sortChapters(duplicate).map((c) => c.path)).toEqual(["a", "b", "c"]);
  });

  it("sorts chapters without YAML by natural title order, including Chinese numerals", () => {
    const paths = [
      "零属性旧稿/第二章-续.md",
      "零属性旧稿/第一章 没有YAML.md",
      "零属性旧稿/第十章.md",
      "零属性旧稿/第十一章.md",
    ].map((p) => chapter(p));
    expect(sortChapters(paths).map((c) => c.path)).toEqual([
      "零属性旧稿/第一章 没有YAML.md",
      "零属性旧稿/第二章-续.md",
      "零属性旧稿/第十章.md",
      "零属性旧稿/第十一章.md",
    ]);
    // 有 order 时仍以 order 为准，自然序只做同 order 的稳定回退。
    expect(naturalCompare("第一章 没有YAML.md", "第二章-续.md")).toBeLessThan(0);
    expect(naturalCompare("第二章.md", "第10章.md")).toBeLessThan(0);
    expect(naturalCompare("第1章.md", "第一章.md")).toBe(0);
  });
});

describe("extractBody", () => {
  it("removes frontmatter, comments, block ids and converts internal links", () => {
    const raw = `---\norder: 10\n---\n# 第一章\n\n[[林澈|她]]打开[[旧信]]。%%隐藏批注%%\n\n![[照片.png]]\n\n段落。 ^block1\n`;
    const body = extractBody(raw);
    expect(body).not.toContain("order:");
    expect(body).not.toContain("隐藏批注");
    expect(body).not.toContain("block1");
    expect(body).toContain("她打开旧信");
    expect(body).not.toContain("![[");
  });
});
