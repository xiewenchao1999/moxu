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

  it("v0.3 的“本次”明确按会话累计，与“今日”的持久口径分开", () => {
    // v0.3 设计把 Header 第一行固定为本次 / 今日 / 今日需写；
    // “本次”必须是会话级并写明关闭即归零，才不会与“今日”已持久化相矛盾。
    expect(VIEW_SOURCE).toContain("本次运行起累计；进度按作品每日目标折算，仅本次有效，不写入任何文件。");
    expect(VIEW_SOURCE).not.toContain("今日运行起累计");
  });

  it("头部与写作量面板都通过同一常量输出，不各写一套", () => {
    // 常量定义 1 处 + 头部两处（宽/窄）+ 写作量面板 + 键盘提示，全部引用同一常量。
    expect(VIEW_SOURCE.split("TODAY_STATS_NOTE").length - 1).toBeGreaterThanOrEqual(4);
  });
});
