import { describe, expect, it } from "vitest";
import { linkTarget, normalizeStringList, toWikilink } from "../src/domain/properties";

describe("frontmatter value adaptation", () => {
  it("accepts arrays, comma-separated values and multiple wikilinks", () => {
    expect(normalizeStringList(["[[林澈]]", "阿照"])).toEqual(["[[林澈]]", "阿照"]);
    expect(normalizeStringList("林澈，阿照")).toEqual(["林澈", "阿照"]);
    expect(normalizeStringList("[[林澈]]、[[阿照]]")).toEqual(["[[林澈]]", "[[阿照]]"]);
    expect(normalizeStringList(null)).toEqual([]);
  });

  it("extracts note targets without aliases, headings or folders", () => {
    expect(linkTarget("[[人物/林澈#外貌|阿澈]]")).toBe("林澈");
    expect(linkTarget("正文/第一章.md")).toBe("第一章");
    expect(linkTarget("  [[旧信]]  ")).toBe("旧信");
  });

  it("serializes entity values as exactly one wikilink", () => {
    expect(toWikilink("林澈")).toBe("[[林澈]]");
    expect(toWikilink("[[林澈|阿澈]]")).toBe("[[林澈|阿澈]]");
    expect(toWikilink("")).toBe("");
    expect(toWikilink("小说/正文/第一章", "第一章")).toBe("[[小说/正文/第一章|第一章]]");
  });
});
