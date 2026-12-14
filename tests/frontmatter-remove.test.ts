import { describe, expect, it } from "vitest";
import { removeTopLevelProperties, splitDocument } from "../src/domain/frontmatter";

describe("移除未知旧字段（R-06）", () => {
  it("只删除指定顶层键，保留其它属性、注释与正文", () => {
    const raw = [
      "---",
      "type: chapter",
      "# 作者注释",
      "exportFolder: 旧导出",
      "nested:",
      "  a: 1",
      "status: draft",
      "---",
      "# 标题",
      "",
      "正文 exportFolder 不应被删。",
    ].join("\n");
    const next = removeTopLevelProperties(raw, ["exportFolder", "nested"]);
    expect(next).toBe([
      "---",
      "type: chapter",
      "# 作者注释",
      "status: draft",
      "---",
      "# 标题",
      "",
      "正文 exportFolder 不应被删。",
    ].join("\n"));
    expect(splitDocument(next).body).toContain("正文 exportFolder 不应被删。");
  });

  it("删除全部字段时保留正文并移除空 frontmatter", () => {
    const next = removeTopLevelProperties("---\r\nexportFolder: x\r\n---\r\n正文", ["exportFolder"]);
    expect(next).toBe("正文");
  });

  it("非法键与不存在键不改变原文", () => {
    const raw = "---\na: 1\n---\n";
    expect(removeTopLevelProperties(raw, ["a.b"])).toBe(raw);
    expect(removeTopLevelProperties(raw, ["missing"])).toBe(raw);
  });
});
