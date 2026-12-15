import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * v0.3.10 收敛回归：D-07（退出条残留）、D-06（Header 58→56）、F-01（561–711 工具条折行）。
 * 与 v039 相同，测试环境为 node，按源码与样式文本断言，像素与行为由实机复验承担。
 */
const CSS = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const VIEW = readFileSync(new URL("../src/ui/view.ts", import.meta.url), "utf8");
const MAIN = readFileSync(new URL("../main.ts", import.meta.url), "utf8");

const normalize = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
const N = normalize(CSS);
const NV = normalize(VIEW);
const NM = normalize(MAIN);

describe("D-07：退出写作模式后退出条不重建", () => {
  it("先清 plugin.writingMode，再让视图重渲染", () => {
    const start = NM.indexOf("const exit = () => {");
    expect(start).toBeGreaterThan(-1);
    const body = NM.slice(start, NM.indexOf("};", start));
    expect(body.indexOf("this.writingMode = undefined")).toBeGreaterThan(-1);
    expect(body.indexOf("this.writingMode = undefined")).toBeLessThan(body.indexOf("view.leaveWritingMode()"));
  });

  it("leaveWritingMode 渲染后再兜底移除退出条", () => {
    const start = NV.indexOf("public leaveWritingMode(): void");
    expect(start).toBeGreaterThan(-1);
    const body = NV.slice(start, NV.indexOf("public focusExitBar", start));
    expect(body.indexOf("this.render();")).toBeGreaterThan(-1);
    expect(body.lastIndexOf("this.removeWritingModeBars();")).toBeGreaterThan(body.indexOf("this.render();"));
  });
});

describe("D-06：≥701 第一行子控件压到 28 以内", () => {
  it("写作模式按钮 28、图标与下拉 26", () => {
    expect(N).toContain(".moxu-view .moxu-title-row .moxu-button { height: 28px; min-height: 28px; }");
    expect(N).toContain(".moxu-view .moxu-title-row .moxu-icon-button { height: 26px; min-height: 26px; }");
    expect(N).toContain(".moxu-view .moxu-title-row .moxu-project-select { height: 26px; min-height: 26px; }");
  });

  it("56 的两行口径未回退", () => {
    expect(N).toContain(".moxu-view .moxu-title-row { min-height: 28px; }");
    expect(N).toContain(".moxu-view .moxu-goal-row { padding: 0 0 4px; line-height: 16px; }");
  });
});

describe("F-01：规划工具条单行（v0.3.11 起阈值 701）", () => {
  it("≥701 nowrap，搜索先收缩；≤700 保持折行", () => {
    expect(N).toContain("@container moxu (min-width: 701px) { .moxu-view .moxu-plan-tools { flex-wrap: nowrap; }");
    expect(N).toContain(".moxu-view .moxu-plan-tools > :not(.moxu-search) { flex-shrink: 0; }");
    expect(N).not.toContain("@container moxu (min-width: 561px) { .moxu-view .moxu-plan-tools { flex-wrap: nowrap; }");
    expect(N).not.toContain(".moxu-view .moxu-plan-tools { flex-wrap: wrap; }");
    expect(N).toContain(".moxu-view .moxu-plan-tools > .moxu-search { flex: 0 1 280px; width: 280px; max-width: 280px; min-width: 128px; }");
  });
});
