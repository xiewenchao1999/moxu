import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const CSS = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

/** 取出一段 @media print 规则块（含嵌套花括号）；找不到返回空串。 */
function printBlocks(source: string): string[] {
  const blocks: string[] = [];
  const marker = "@media print";
  let index = source.indexOf(marker);
  while (index >= 0) {
    const open = source.indexOf("{", index);
    if (open < 0) break;
    let depth = 0;
    for (let cursor = open; cursor < source.length; cursor += 1) {
      const char = source[cursor];
      if (char === "{") depth += 1;
      else if (char === "}") {
        depth -= 1;
        if (depth === 0) {
          blocks.push(source.slice(open + 1, cursor));
          index = source.indexOf(marker, cursor);
          break;
        }
      }
    }
    if (depth !== 0) break;
  }
  return blocks;
}

/** 归一化空白，便于断言声明文本。 */
function normalize(text: string): string {
  return text.replace(/\s+/g, " ");
}

describe("打印分页（Q5 / FR-06）", () => {
  const blocks = printBlocks(CSS);
  const printCss = normalize(blocks.join("\n"));

  it("存在 @media print 规则块", () => {
    expect(blocks.length).toBeGreaterThan(0);
  });

  it("章节块容器按章分页，且首章不分页", () => {
    expect(printCss).toContain(
      ".moxu-export-preview-samples > .moxu-export-preview-sample { break-before: page; }",
    );
    expect(printCss).toContain(
      ".moxu-export-preview-samples > .moxu-export-preview-sample:first-of-type { break-before: auto; }",
    );
  });

  it("不再使用相邻兄弟选择器做分页，也不再注入页码", () => {
    expect(printCss).not.toContain(".moxu-export-preview-sample + .moxu-export-preview-sample");
    expect(printCss.toLowerCase()).not.toContain("counter(page");
  });

  it("打印时隐藏页签、工具栏、按钮等插件 UI，并保持 A4", () => {
    for (const selector of [
      ".moxu-view .moxu-header",
      ".moxu-view .moxu-tabs",
      ".moxu-view .moxu-toolbar",
      ".moxu-view .moxu-footer",
      ".moxu-view .moxu-writing-history",
    ]) {
      expect(printCss).toContain(selector);
    }
    expect(printCss).toContain("@page { size: A4;");
  });
});
