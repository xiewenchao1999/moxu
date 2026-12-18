import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * v0.3.9 结构回归：D-01/K9（Header 三层各一次）、D-05/K4（56/34/26 盒模型）、
 * D-02/D-04、R-01/R-02/R-03 的关键契约。测试环境是 node，因此按源码与样式文本断言，
 * 像素级复验由实机验证承担。
 */
const CSS = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const VIEW = readFileSync(new URL("../src/ui/view.ts", import.meta.url), "utf8");
const MODALS = readFileSync(new URL("../src/ui/modals.ts", import.meta.url), "utf8");
const MAIN = readFileSync(new URL("../main.ts", import.meta.url), "utf8");

const normalize = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
const N = normalize(CSS);
const NV = normalize(VIEW);

describe("D-01 / K9：Header 章数与今日各只出现一次", () => {
  it("不再渲染「章节 / 今日」重复统计卡", () => {
    expect(NV).not.toContain('"moxu-stats"');
    expect(NV).not.toContain('"moxu-today-stat"');
    expect(CSS).not.toMatch(/\.moxu-stats(?![\w-])/);
  });

  it("v0.5：页头只保留作品 + 全书 + 今日，今日 tooltip 与实时更新仍来自同一常量", () => {
    expect(NV).toContain("moxu-header-today moxu-goal-today");
    expect(NV).toContain('el.setAttribute("title", TODAY_STATS_NOTE)');
    expect(NV).toContain('querySelectorAll<HTMLElement>(".moxu-goal-today")');
    expect(NV).not.toContain("今日需写");
    expect(NV).not.toContain(".moxu-today-stat strong");
  });
});

describe("D-05 / K4：Header 56 = 8 + 28 + 20，Footer 26 含 1px 上边框", () => {
  it("≥701 的 Header 盒模型按裁定收敛", () => {
    expect(N).toContain(
      ".moxu-view .moxu-header, .moxu-view:not(.moxu-view-sidebar) .moxu-header { padding: 8px 12px 0; }",
    );
    expect(N).toContain(".moxu-view .moxu-title-row { min-height: 28px; }");
    expect(N).toContain(".moxu-view .moxu-goal-row { padding: 0 0 4px; line-height: 16px; }");
  });

  it("Footer 26、内部链接 24", () => {
    expect(N).toContain(
      ".moxu-view .moxu-footer { box-sizing: border-box; height: 26px; min-height: 26px; padding: 0 12px; border-top: 1px solid var(--moxu-line); line-height: 16px; }",
    );
    expect(N).toContain(
      ".moxu-view .moxu-footer .moxu-link { display: inline-flex; align-items: center; height: 24px; min-height: 24px; padding: 0 4px; line-height: 16px; }",
    );
  });
});

describe("D-02 / D-04：看板列宽与规划工具条", () => {
  it("看板 701–900 三等分、≥901 上限 360、≤700 固定 240 并可横向滚动", () => {
    expect(N).toContain(
      ".moxu-thread-board { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; align-items: start; overflow-x: auto; overscroll-behavior: contain;",
    );
    expect(N).toContain(
      ".moxu-view .moxu-thread-board { grid-template-columns: repeat(3, minmax(240px, 360px)); justify-content: start; }",
    );
    expect(N).toContain(".moxu-view .moxu-thread-board { grid-template-columns: repeat(3, 240px); }");
    expect(N).not.toContain("minmax(180px, 1fr)");
  });

  it("规划工具条：搜索框上限 280、标题不拉伸、间距 8", () => {
    expect(N).toContain(".moxu-view .moxu-plan-tools { gap: 8px; }");
    expect(N).toContain(
      ".moxu-view .moxu-plan-tools > .moxu-search { flex: 0 1 280px; width: 280px; max-width: 280px; min-width: 128px; }",
    );
    expect(N).toContain(".moxu-view .moxu-plan-tools > .moxu-toolbar-title { flex: 0 0 auto;");
    expect(NV).toContain("moxu-toolbar moxu-plan-tools");
  });
});

describe("D-03：写作模式以写作页为固定宿主", () => {
  it("进入前校验活动章，切页与隐藏同一次渲染完成", () => {
    expect(NV).toContain("public canEnterWritingMode(): boolean");
    expect(NV).toContain("public enterWritingMode(): boolean");
    expect(NV).toContain('this.tab = "write";');
  });

  it("无活动章只提示；退出恢复进入前的页签", () => {
    expect(normalize(MAIN)).toContain("view.canEnterWritingMode()");
    expect(normalize(MAIN)).toContain("先选择一章再进入写作模式");
    expect(normalize(MAIN)).toContain("view.leaveWritingMode()");
    expect(NV).toContain("public leaveWritingMode(): void");
  });
});

describe("R-01 / R-02 / R-03", () => {
  it("R-01：宽屏数字行移到网格右侧并占满剩余宽度", () => {
    expect(N).toContain(
      ".moxu-view .moxu-writing-history-body { display: grid; grid-template-columns: max-content minmax(0, 1fr);",
    );
    expect(N).toContain(".moxu-view .moxu-heatmap-numbers { grid-column: 2; grid-row: 3; display: flex;");
    expect(N).toContain("min-height: 68px;");
    expect(N).toContain(".moxu-view .moxu-heatmap-legend { color: var(--text-muted);");
  });

  it("R-02：新建 / 接管作品弹窗 640 并复用已有类", () => {
    expect(N).toContain(
      ".modal.moxu-project-modal { width: min(640px, calc(100vw - 32px)); max-width: min(640px, calc(100vw - 32px)); max-height: min(86vh, calc(100vh - 48px)); }",
    );
    expect(normalize(MODALS)).toContain('this.modalEl.addClass("moxu-project-modal")');
  });

  it("R-03：出场表滚动边界", () => {
    expect(N).toContain(".moxu-view .moxu-cast-table-wrap { overscroll-behavior: contain; }");
  });
});
