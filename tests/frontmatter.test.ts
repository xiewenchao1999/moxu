import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { parseDocument } from "yaml";
import { isSimpleScalarFrontmatter, parseFrontmatter, parseFrontmatterForRead, splitDocument, updateOrderProperty, updateProperties, updateScalarProperty } from "../src/domain/frontmatter";

const legacy = `---
title: 第一章
tags: [旧稿, 连载]
characters:
  - "[[林澈]]"
summary: 雨夜归港
---
# 第一章

正文保持原样。

[[林澈]]推开门。
`;

describe("native read-only YAML fast path", () => {
  it.each([
    ["type: character\nsummary: 普通文本\norder: 10", true],
    ["# 注释\ntype: character\n", true],
    ["type: character # 行内注释\nalias: '甲'", true],
    ["type: character\naliases: [甲, 乙]", false],
    ["type: chapter\ncharacters: []\nrelations: {}", true],
    ["type: character\ncharacters:\n  - 甲", false],
    ["relations: { to: 甲 }", false],
    ["summary: |\n  多行正文", false],
    ["order: &n 10\ncopy: *n", false],
    ["? [a, b]\n: value", false],
    ["type: character\n  goal: x", false],
  ])("classifies only top-level scalar maps: %j", (yaml, expected) => {
    expect(isSimpleScalarFrontmatter(yaml)).toBe(expected);
  });

  it("uses native output for simple maps but never for complex YAML", () => {
    const native = vi.fn((yaml: string) => parseDocument(yaml).toJS());
    const simple = "---\ntype: character\norder: 10\n---\n正文";
    expect(parseFrontmatterForRead(simple, native)).toMatchObject({ type: "character", order: 10 });
    expect(native).toHaveBeenCalledTimes(1);

    native.mockClear();
    const complex = "---\ntype: character\ncharacters:\n  - 甲\n---\n正文";
    expect(parseFrontmatterForRead(complex, native)).toMatchObject({ type: "character", characters: ["甲"] });
    expect(native).not.toHaveBeenCalled();
  });

  it("falls back for duplicate keys, invalid YAML, unsafe keys and parser rejection", () => {
    const throwing = () => { throw new Error("native unavailable"); };
    for (const raw of [
      "---\ntype: character\ntype: material\n---\n正文",
      "---\ntype: [broken\n---\n正文",
      "---\n? [a, b]\n: value\n---\n正文",
    ]) {
      expect(() => parseFrontmatterForRead(raw, throwing)).toThrow();
      expect(() => parseFrontmatterForRead(raw, (yaml) => parseDocument(yaml).toJS())).toThrow();
    }
    const unsafe = "---\ntype: character\n---\n正文";
    expect(parseFrontmatterForRead(unsafe, () => JSON.parse('{"__proto__":{"polluted":true},"type":"x"}'))).toMatchObject({ type: "character" });
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });

  it("uses the audited result for non-JSON scalar values and parser disagreements", () => {
    const raw = "---\ntype: character\ncustom: 2026-12-12\n---\n正文";
    const expected = parseFrontmatter(raw);
    const date = new Date("2026-12-12");
    const actual = parseFrontmatterForRead(raw, () => ({ type: "character", custom: date }));
    expect(actual).toEqual(expected);
    expect(actual?.custom).toBe("2026-12-12");
  });
});

describe("updateOrderProperty", () => {
  it("adds order without changing any existing property or prose", () => {
    const result = updateOrderProperty(legacy, 10);
    const doc = parseDocument(result);
    expect(doc.get("title")).toBe("第一章");
    expect(doc.get("order")).toBe(10);
    expect(doc.get("summary")).toBe("雨夜归港");
    expect(result.slice(result.indexOf("---", 3) + 3)).toBe(
      legacy.slice(legacy.indexOf("---", 3) + 3),
    );
    expect(doc.toJS().characters).toEqual(["[[林澈]]"]);
  });

  it("replaces only a scalar top-level order and preserves its comment", () => {
    const raw = `---\norder: 99 # 手工编号\ntitle: 旧题\n---\n正文\n`;
    const result = updateOrderProperty(raw, 20);
    expect(result).toBe(`---\norder: 20 # 手工编号\ntitle: 旧题\n---\n正文\n`);
  });

  it("adds frontmatter to a note that has none", () => {
    const raw = "# 无题\n\n第一段。\n";
    const result = updateOrderProperty(raw, 10);
    expect(result).toBe(`---\norder: 10\n---\n${raw}`);
  });

  it("preserves BOM and CRLF", () => {
    const raw = `\uFEFF---\r\ntitle: 章\r\n---\r\n正文\r\n`;
    const result = updateOrderProperty(raw, 30);
    expect(result.startsWith("\uFEFF---\r\norder: 30\r\ntitle: 章")).toBe(true);
    expect(result.endsWith("---\r\n正文\r\n")).toBe(true);
  });

  it("refuses malformed YAML and non-scalar order instead of overwriting data", () => {
    expect(() => updateOrderProperty("---\ntitle: [broken\n---\n正文", 10)).toThrow(/YAML/);
    expect(() => updateOrderProperty("---\norder: [1, 2]\n---\n正文", 10)).toThrow(/order/);
    expect(() => updateOrderProperty("---\ntitle: 无结束标记\n正文", 10)).toThrow(/frontmatter/);
  });

  it("updates an optional scalar field and removes it without touching prose", () => {
    const raw = `---\ntitle: 第一章\nstatus: draft\n---\n正文\n`;
    expect(parseDocument(updateScalarProperty(raw, "status", "final")).toJS().status).toBe("final");
    const cleared = updateScalarProperty(raw, "summary", null);
    expect(parseDocument(cleared).toJS().summary).toBeUndefined();
    expect(cleared.endsWith("---\n正文\n")).toBe(true);
    expect(() => updateScalarProperty(raw, "__proto__", "x")).toThrow(/属性名/);
  });

  it("writes plain scalars without adding quotes, keeping native YAML style", () => {
    const raw = `---\ntitle: 第一章\nstatus: draft\n---\n正文\n`;
    const next = updateScalarProperty(raw, "status", "revising");
    expect(next).toBe(`---\ntitle: 第一章\nstatus: revising\n---\n正文\n`);
    expect(updateScalarProperty(raw, "summary", "新摘要")).toContain("summary: 新摘要");
    // 需要引号才能保持字符串语义的值仍由 YAML 自行加引号。
    const numeric = updateScalarProperty(raw, "status", "1");
    expect(parseDocument(numeric).toJS().status).toBe("1");
    expect(numeric).toContain('status: "1"');
  });

  it("D-22 写回复验：普通标量无引号，wikilink 保留必要引号且读回字符串", () => {
    const raw = `---\ntitle: 第一章\npov: "[[旧人物]]"\n---\n正文\n`;
    const plain = updateScalarProperty(raw, "summary", "雨夜归港");
    expect(plain).toContain("summary: 雨夜归港");
    expect(parseFrontmatter(plain)?.summary).toBe("雨夜归港");

    const linked = updateScalarProperty(raw, "pov", "[[林澈]]");
    expect(linked).toContain('pov: "[[林澈]]"');
    expect(parseFrontmatter(linked)?.pov).toBe("[[林澈]]");
    expect(linked.endsWith("---\n正文\n")).toBe(true);
  });

  it("sets link properties as quoted wikilinks and arrays as native YAML lists", () => {
    const raw = `---\ntitle: 第一章\n---\n正文\n`;
    const linked = updateScalarProperty(raw, "pov", "[[林澈]]");
    expect(parseDocument(linked).toJS().pov).toBe("[[林澈]]");
    const many = updateScalarProperty(raw, "characters", ["[[林澈]]", "[[阿照]]"]);
    expect(parseDocument(many).toJS().characters).toEqual(["[[林澈]]", "[[阿照]]"]);
  });

  it("replaces an entire existing list without leaving its old items", () => {
    const raw = `---\ntitle: 第一章\ncharacters:\n  - "[[旧人物]]"\n  - "[[旧路人]]"\nstatus: draft\n---\n正文\n`;
    const next = updateScalarProperty(raw, "characters", ["[[林澈]]"]);
    const fm = parseDocument(next).toJS();
    expect(fm.characters).toEqual(["[[林澈]]"]);
    expect(next).toContain("status: draft");
    expect(next).not.toContain("旧人物");
  });

  it("updates list properties while preserving CRLF", () => {
    const raw = `---\r\ntitle: 章\r\ncharacters: []\r\n---\r\n正文\r\n`;
    const next = updateScalarProperty(raw, "characters", ["[[林澈]]", "[[阿照]]"]);
    expect(next).toContain("characters:\r\n  -");
    expect(next.replace(/\r\n/g, "")).not.toContain("\n  -");
    expect(parseDocument(next).toJS().characters).toHaveLength(2);
  });

  it("preserves exact prose bytes through a zero-YAML migration", () => {
    const raw = "# 第一章 没有 YAML\r\n\r\n旧稿正文与 [[旧链接]]。\r\n\r\n%%批注%%\r\n";
    const proseHash = createHash("sha256").update(splitDocument(raw).body).digest("hex");
    const next = updateOrderProperty(raw, 10);
    expect(createHash("sha256").update(splitDocument(next).body).digest("hex")).toBe(proseHash);
    expect(next.endsWith(raw)).toBe(true);
  });

  it("replaces block scalars including blank lines without leaving content", () => {
    const raw = `---\ntitle: 第一章\nsummary: |\n  第一段\n\n  第二段\ngoal: 保留目标\n---\n正文\n`;
    const next = updateScalarProperty(raw, "summary", "新摘要");
    const fm = parseDocument(next).toJS();
    expect(fm.summary).toBe("新摘要");
    expect(fm.goal).toBe("保留目标");
    expect(next).not.toContain("第二段");
    expect(next.endsWith("---\n正文\n")).toBe(true);
  });

  it("accepts empty or comment-only YAML without discarding its comments", () => {
    const empty = `---\n---\n正文\n`;
    const next = updateScalarProperty(empty, "summary", "新摘要");
    expect(parseDocument(next).toJS().summary).toBe("新摘要");
    expect(next.endsWith("---\n正文\n")).toBe(true);

    const comments = `---\n# 我的写作备注\n---\n正文\n`;
    const updated = updateScalarProperty(comments, "summary", "新摘要");
    expect(updated).toContain("# 我的写作备注");
    expect(updated.endsWith("---\n正文\n")).toBe(true);
  });

  it("refuses to rewrite a multiline order or top-level null", () => {
    const folded = `---\norder: >\n  10\n  备注\ntitle: 章\n---\n正文\n`;
    expect(() => updateOrderProperty(folded, 20)).toThrow(/order/);
    const nullRoot = `---\nnull\n---\n正文\n`;
    expect(() => updateOrderProperty(nullRoot, 20)).toThrow(/顶层/);
  });

  it("refuses flow maps and complex keys instead of deleting later properties", () => {
    const flow = `---\n{title: 章, summary: old, goal: keep}\n---\n正文\n`;
    expect(() => updateScalarProperty(flow, "summary", "new")).toThrow(/flow/);
    const complex = `---\nsummary: old\n? [a, b]\n: value\ngoal: keep\n---\n正文\n`;
    expect(() => updateScalarProperty(complex, "summary", "new")).toThrow(/复杂键/);
  });

  it("preserves every standalone comment after a scalar, including trailing comments", () => {
    const raw = `---\nsummary: old # 行内说明\n# 备注一\n# 备注二\ngoal: keep\n---\n正文\n`;
    const next = updateScalarProperty(raw, "summary", "new");
    expect(next).toContain("# 行内说明");
    expect(next).toContain("# 备注一");
    expect(next).toContain("# 备注二");
    expect(next).toContain("goal: keep");
    expect(parseDocument(next).toJS().summary).toBe("new");

    const trailing = `---\ngoal: keep\nsummary: old\n# 尾部备注一\n# 尾部备注二\n---\n正文\n`;
    const cleared = updateScalarProperty(trailing, "summary", null);
    expect(cleared).toContain("# 尾部备注一");
    expect(cleared).toContain("# 尾部备注二");
    expect(cleared).toContain("goal: keep");
    expect(parseDocument(cleared).toJS().summary).toBeNull();
  });

  it("preserves comments after lists and block scalars", () => {
    const list = `---\ncharacters:\n  - 林澈\n  - 阿照\n# 人物备注\ngoal: keep\n---\n正文\n`;
    const next = updateScalarProperty(list, "characters", ["[[林澈]]"]);
    expect(next).toContain("# 人物备注");
    expect(next).toContain("goal: keep");
    expect(parseDocument(next).toJS().characters).toEqual(["[[林澈]]"]);

    const block = `---\nsummary: |\n  旧的多行摘要\n# 摘要备注\ngoal: keep\n---\n正文\n`;
    const replaced = updateScalarProperty(block, "summary", "新摘要");
    expect(replaced).toContain("# 摘要备注");
    expect(replaced).toContain("goal: keep");
    expect(parseDocument(replaced).toJS().summary).toBe("新摘要");
    expect(replaced).not.toContain("旧的多行摘要");
  });

  it("keeps inline comments when clearing and preserves indented keys", () => {
    const raw = `---\nsummary: old # 行内说明\ngoal: keep\n---\n正文\n`;
    const cleared = updateScalarProperty(raw, "summary", null);
    expect(cleared).toContain("summary: null # 行内说明");
    expect(cleared).toContain("goal: keep");
    expect(parseDocument(cleared).toJS().summary).toBeNull();

    const indented = `---\n  summary: old\n  goal: keep\n---\n正文\n`;
    const next = updateScalarProperty(indented, "summary", "new");
    expect(parseDocument(next).toJS()).toMatchObject({ summary: "new", goal: "keep" });
    expect(next).toContain("  goal: keep");
    const last = `---\n  summary: old\n---\n正文\n`;
    const removed = updateScalarProperty(last, "summary", null);
    expect(parseDocument(removed).toJS().summary).toBeNull();
    expect(removed).toMatch(/^---\n  summary: null\n---\n正文\n?$/);
  });

  it("inserts new properties before an explicit YAML document end marker", () => {
    const raw = `---\ntitle: 第一章\n...\n正文必须保留。\n`;
    const next = updateScalarProperty(raw, "summary", "新摘要");
    expect(next).toContain("summary:");
    expect(next.indexOf("summary:")).toBeLessThan(next.indexOf("..."));
    expect(next).toContain("正文必须保留。");
    expect(() => parseFrontmatter(next)).not.toThrow();
  });

  it("refuses anchors and aliases instead of leaving unresolved references", () => {
    const raw = `---\norder: &n 10\ncopy: *n\n---\n正文\n`;
    expect(() => updateOrderProperty(raw, 20)).toThrow(/锚点或别名/);
    expect(raw).toContain("&n 10");
  });

  it("updates several chapter fields in one atomic transformation", () => {
    const raw = `---\ntitle: 第一章\nsummary: 旧摘要\n---\n正文\n`;
    const next = updateProperties(raw, { summary: "新摘要", goal: "找到信", hook: null });
    const fm = parseDocument(next).toJS();
    expect(fm.summary).toBe("新摘要");
    expect(fm.goal).toBe("找到信");
    expect(fm.hook).toBeUndefined();
    expect(next.endsWith("---\n正文\n")).toBe(true);
  });
});
