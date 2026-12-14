import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const CSS = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

/** 归一化空白，便于断言声明文本。 */
function normalize(text: string): string {
  return text.replace(/\s+/g, " ");
}

const NORMALIZED = normalize(CSS);

describe("预览条吸顶层级（D2）", () => {
  it("预览条吸顶且层级高于工具条", () => {
    const preview = /\.moxu-reorder-preview \{([^}]*)\}/.exec(NORMALIZED);
    expect(preview).not.toBeNull();
    const declarations = normalize(preview?.[1] ?? "");
    expect(declarations).toContain("position: sticky;");
    expect(declarations).toContain("top: 0;");
    expect(declarations).toContain("z-index: 3;");
  });

  it("工具条按 UI设计-v2 §3.3 使用 sticky top:0，不用负偏移", () => {
    const toolbar = /:is\(\.moxu-view, \.modal\) \.moxu-toolbar \{([^}]*)\}/.exec(NORMALIZED);
    expect(toolbar).not.toBeNull();
    const declarations = normalize(toolbar?.[1] ?? "");
    expect(declarations).toContain("position: sticky;");
    expect(declarations).toContain("top: 0;");
    expect(declarations).toContain("z-index: 2;");
    expect(CSS).not.toMatch(/\.moxu-toolbar \{[^}]*top: -/);
  });

  it("预览出现时工具条让位，避免两个吸顶条互相遮挡", () => {
    expect(NORMALIZED).toContain(
      ".moxu-page.is-reorder-pending > .moxu-toolbar { position: static; }",
    );
  });

  it("滚动容器不再有 padding-top，吸顶条能贴住顶部", () => {
    expect(NORMALIZED).toContain(".moxu-main { padding: 0 12px 12px;");
    expect(NORMALIZED).toContain(".moxu-main > .moxu-page { padding-top: 12px; }");
  });
});
