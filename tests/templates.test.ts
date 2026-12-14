import { describe, expect, it } from "vitest";
import { normalizeTemplates, previewTemplate } from "../src/domain/templates";

describe("FR-16 模板归一化", () => {
  it("只保留五类非空字符串，删除后恢复默认", () => {
    expect(normalizeTemplates(null)).toEqual({});
    expect(normalizeTemplates({
      chapter: "  status: draft  ",
      character: "",
      location: 42,
      rule: "rule: 允许",
      foreshadow: "status: open",
      extra: "ignored",
    })).toEqual({
      chapter: "status: draft",
      rule: "rule: 允许",
      foreshadow: "status: open",
    });
  });
});

describe("FR-16 模板预览", () => {
  it("只允许 schema 内字段，并按 schema 顺序生成预览", () => {
    const preview = previewTemplate("chapter", [
      "status: draft",
      "pov: \"[[人物/林澈]]\"",
      "plannedWordCount: 3000",
      "outline: 她去码头",
    ].join("\n"));
    expect(preview.empty).toBe(false);
    expect(preview.fields.map((field) => field.key)).toEqual([
      "status", "pov", "plannedWordCount", "outline",
    ]);
    expect(preview.fields.map((field) => field.display)).toEqual([
      "draft", "[[人物/林澈]]", "3000", "她去码头",
    ]);
    expect(preview.ignoredKeys).toEqual([]);
  });

  it("未知字段与复杂结构被忽略并列出，type/title 由新建流程管理而静默忽略", () => {
    const preview = previewTemplate("chapter", [
      "type: project",
      "title: 错的标题",
      "status: draft",
      "foo: bar",
      "nested:",
      "  a: 1",
    ].join("\n"));
    expect(preview.values).toEqual({ status: "draft" });
    expect(preview.ignoredKeys.sort()).toEqual(["foo", "nested"].sort());
  });

  it("空模板等于默认 schema，不产生空字段", () => {
    const preview = previewTemplate("character", "   ");
    expect(preview.empty).toBe(true);
    expect(preview.fields).toEqual([]);
    expect(preview.values).toEqual({});
  });

  it("空值不进入 values，避免空字段垃圾", () => {
    const preview = previewTemplate("chapter", "status: \"\"\ncharacters: []\noutline: 保留");
    expect(preview.values).toEqual({ outline: "保留" });
    expect(preview.fields.map((field) => field.key)).toEqual(["outline"]);
  });

  it("列表字段保留原生数组", () => {
    const preview = previewTemplate("chapter", "characters:\n  - \"[[林澈]]\"\n  - \"[[老周]]\"");
    expect(preview.values.characters).toEqual(["[[林澈]]", "[[老周]]"]);
    expect(preview.fields[0].display).toBe("[[林澈]]、[[老周]]");
  });

  it("完整 frontmatter 文本同样可用；非法 YAML 返回 error 而不是抛错", () => {
    expect(previewTemplate("chapter", "---\nstatus: final\n---\n").values).toEqual({ status: "final" });
    const broken = previewTemplate("chapter", "status: [未闭合");
    expect(broken.error).toContain("模板不是有效的 YAML");
    expect(broken.values).toEqual({});
  });
});
