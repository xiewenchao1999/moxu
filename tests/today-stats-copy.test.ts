import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TODAY_STATS_NOTE } from "../src/ui/view";

const VIEW_SOURCE = readFileSync(new URL("../src/ui/view.ts", import.meta.url), "utf8");

describe("今日字数口径文案（Q3）", () => {
  it("tooltip 与面板共用的文案包含裁定的三个关键表述", () => {
    expect(TODAY_STATS_NOTE).toContain("本设备统计");
    expect(TODAY_STATS_NOTE).toContain("从启用统计起累计");
    expect(TODAY_STATS_NOTE).toContain("删除插件数据会归零");
  });

  it("页面不再出现与“重开仍保留”矛盾的“本次运行起累计”", () => {
    expect(VIEW_SOURCE).not.toContain("本次运行起累计");
  });

  it("头部与写作量面板都通过同一常量输出，不各写一套", () => {
    // 常量定义 1 处 + 头部两处（宽/窄）+ 写作量面板 + 键盘提示，全部引用同一常量。
    expect(VIEW_SOURCE.split("TODAY_STATS_NOTE").length - 1).toBeGreaterThanOrEqual(4);
  });
});
