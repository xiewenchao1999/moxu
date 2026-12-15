import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * v0.3.11 收敛回归：D-09（侧栏视图残留退出条）、D-08（561–700 工具条横向溢出）。
 * 测试环境为 node，按源码与样式文本断言；像素与行为由实机复验承担。
 */
const CSS = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const VIEW = readFileSync(new URL("../src/ui/view.ts", import.meta.url), "utf8");
const MAIN = readFileSync(new URL("../main.ts", import.meta.url), "utf8");

const normalize = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
const N = normalize(CSS);
const NV = normalize(VIEW);
const NM = normalize(MAIN);

describe("D-09：退出条只在写作模式宿主视图渲染", () => {
  it("创建条件改为 view-local 的 .is-writing-mode", () => {
    expect(NV).toContain('if (this.contentEl.classList.contains("is-writing-mode")) {');
    expect(NV).not.toContain("if (this.plugin.isWritingMode()) {");
  });

  it("清理覆盖全文档，而不只是发起视图", () => {
    expect(NV).toContain("private removeWritingModeBars(): void");
    expect(NV).toContain('document.querySelectorAll(".moxu-exit-bar").forEach((node) => node.remove());');
    const start = NV.indexOf("public leaveWritingMode(): void");
    const body = NV.slice(start, NV.indexOf("public focusExitBar", start));
    expect(body.indexOf("this.removeWritingModeBars();")).toBeGreaterThan(-1);
    expect(body.lastIndexOf("this.removeWritingModeBars();")).toBeGreaterThan(body.indexOf("this.render();"));
  });

  it("插件退出/卸载路径同样做全文档兜底", () => {
    const start = NM.indexOf("exitWritingMode(): void");
    expect(start).toBeGreaterThan(-1);
    const body = NM.slice(start, NM.indexOf("readerLeaves", start));
    expect(body).toContain('document.querySelectorAll(".moxu-exit-bar").forEach((node) => node.remove());');
  });
});

describe("D-08：561–700 回到折行，701 起单行且无横向溢出", () => {
  it("nowrap 只在 ≥701 生效", () => {
    expect(N).toContain("@container moxu (min-width: 701px) { .moxu-view .moxu-plan-tools { flex-wrap: nowrap; }");
    expect(N).not.toContain("@container moxu (min-width: 561px) { .moxu-view .moxu-plan-tools { flex-wrap: nowrap; }");
  });

  it("搜索下限 128、动作项不压缩的口径保留", () => {
    expect(N).toContain(".moxu-view .moxu-plan-tools > .moxu-search { flex: 0 1 280px; width: 280px; max-width: 280px; min-width: 128px; }");
    expect(N).toContain(".moxu-view .moxu-plan-tools > :not(.moxu-search) { flex-shrink: 0; }");
  });
});
