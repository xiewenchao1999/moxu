import { describe, expect, it } from "vitest";
import {
  buildThreadBoard,
  canonicalBoardStatus,
  overdueDays,
  statusChangeNotes,
} from "../src/domain/thread-board";
import type { ChapterRecord, ForeshadowRecord } from "../src/domain/types";

function chapter(path: string, title: string): ChapterRecord {
  return { path, title, status: "draft", characters: [], links: [], wordCount: 0, body: "", mtime: 1, size: 0 };
}

function thread(path: string, extra: Partial<ForeshadowRecord> = {}): ForeshadowRecord {
  return { path, title: path, status: "open", links: [], ...extra };
}

function cardFor(board: ReturnType<typeof buildThreadBoard>, path: string) {
  return board.flatMap((column) => column.cards).find((card) => card.thread.path === path);
}

const TODAY = "2026-12-14";

describe("伏笔看板", () => {
  it("按 open/paid/abandoned 固定三列分组并给出标签", () => {
    const board = buildThreadBoard([
      thread("伏笔/甲.md", { status: "open" }),
      thread("伏笔/乙.md", { status: "paid" }),
      thread("伏笔/丙.md", { status: "abandoned" }),
    ], [], TODAY);

    expect(board.map((column) => [column.status, column.label, column.count])).toEqual([
      ["open", "未兑现", 1],
      ["paid", "已兑现", 1],
      ["abandoned", "已放弃", 1],
    ]);
  });

  it("把中文与英文状态归一，未知值按未兑现", () => {
    expect(canonicalBoardStatus("未收")).toBe("open");
    expect(canonicalBoardStatus("已回收")).toBe("paid");
    expect(canonicalBoardStatus("已兑现")).toBe("paid");
    expect(canonicalBoardStatus("废弃")).toBe("abandoned");
    expect(canonicalBoardStatus("已放弃")).toBe("abandoned");
    expect(canonicalBoardStatus(undefined)).toBe("open");
    expect(canonicalBoardStatus("随便写的")).toBe("open");

    const board = buildThreadBoard([
      thread("伏笔/甲.md", { status: "已收" }),
      thread("伏笔/乙.md", { status: "已放弃" }),
      thread("伏笔/丙.md", { status: "未知" }),
    ], [], TODAY);
    expect(board.map((column) => column.count)).toEqual([1, 1, 1]);
  });

  it("只对未兑现且已过期的计划日期计算逾期天数", () => {
    expect(overdueDays({ status: "open", deadline: "2026-12-10" }, TODAY)).toBe(4);
    expect(overdueDays({ status: "open", deadline: "2026-12-14" }, TODAY)).toBeUndefined();
    expect(overdueDays({ status: "open", deadline: "2026-12-20" }, TODAY)).toBeUndefined();
    expect(overdueDays({ status: "open", deadline: "2026-02-30" }, TODAY)).toBeUndefined();
    expect(overdueDays({ status: "open", deadline: "2026-13-01" }, TODAY)).toBeUndefined();
    expect(overdueDays({ status: "open", deadline: "2026/12/01" }, TODAY)).toBeUndefined();
    expect(overdueDays({ status: "open", deadline: "下个月" }, TODAY)).toBeUndefined();
    expect(overdueDays({ status: "open", deadline: undefined }, TODAY)).toBeUndefined();
  });

  it("已兑现或已放弃的卡片不计算逾期", () => {
    expect(overdueDays({ status: "paid", deadline: "2020-01-01" }, TODAY)).toBeUndefined();

    const board = buildThreadBoard([
      thread("伏笔/甲.md", { status: "paid", deadline: "2020-01-01" }),
      thread("伏笔/乙.md", { status: "abandoned", deadline: "2020-01-01" }),
    ], [], TODAY);
    expect(cardFor(board, "伏笔/甲.md")?.overdueDays).toBeUndefined();
    expect(board.map((column) => column.overdueCount)).toEqual([0, 0, 0]);
  });

  it("只保留未兑现且逾期的卡片，其余列为空", () => {
    const board = buildThreadBoard([
      thread("伏笔/逾期.md", { status: "open", deadline: "2026-12-01" }),
      thread("伏笔/无期限.md", { status: "open" }),
      thread("伏笔/未到期.md", { status: "open", deadline: "2026-12-31" }),
      thread("伏笔/已收.md", { status: "paid", deadline: "2026-12-01" }),
      thread("伏笔/废弃.md", { status: "abandoned", deadline: "2026-12-01" }),
    ], [], TODAY, "overdue");

    const open = board[0];
    expect(open.cards.map((card) => card.thread.path)).toEqual(["伏笔/逾期.md"]);
    expect(open.count).toBe(1);
    expect(open.overdueCount).toBe(1);
    expect(board[1].cards).toEqual([]);
    expect(board[2].cards).toEqual([]);
  });

  it("列内卡片保持输入顺序，并统计逾期数量", () => {
    const board = buildThreadBoard([
      thread("伏笔/三.md", { deadline: "2026-12-01" }),
      thread("伏笔/一.md", { deadline: "2026-12-31" }),
      thread("伏笔/二.md", { deadline: "2026-12-10" }),
    ], [], TODAY);

    expect(board[0].cards.map((card) => card.thread.path)).toEqual(["伏笔/三.md", "伏笔/一.md", "伏笔/二.md"]);
    expect(board[0].count).toBe(3);
    expect(board[0].overdueCount).toBe(2);
  });

  it("从章节路径解析埋设与兑现标题，解析不到则不填", () => {
    const chapters = [chapter("书/正文/第一章.md", "第一章"), chapter("书/正文/第二章.md", "第二章")];
    const board = buildThreadBoard([
      thread("伏笔/甲.md", { planted: "书/正文/第一章.md", payoff: "missing:书/正文/第二章" }),
      thread("伏笔/乙.md", { planted: "ambiguous:第一章", payoff: "书/正文/不存在.md" }),
      thread("伏笔/丙.md", { planted: "书/正文/第二章.md", payoff: "书/正文/第二章.md" }),
    ], chapters, TODAY);

    expect(cardFor(board, "伏笔/甲.md")?.plantTitle).toBe("第一章");
    expect(cardFor(board, "伏笔/甲.md")?.payoffTitle).toBeUndefined();
    expect(cardFor(board, "伏笔/乙.md")?.plantTitle).toBeUndefined();
    expect(cardFor(board, "伏笔/乙.md")?.payoffTitle).toBeUndefined();
    expect(cardFor(board, "伏笔/丙.md")?.plantTitle).toBe("第二章");
    expect(cardFor(board, "伏笔/丙.md")?.payoffTitle).toBe("第二章");
  });

  it("改为已兑现但缺少兑现章节时给出提示，不阻止保存", () => {
    expect(statusChangeNotes({ title: "失约", payoff: undefined }, "paid"))
      .toEqual(["状态已改为已兑现，但缺少兑现章节"]);
    expect(statusChangeNotes({ title: "失约", payoff: "   " }, "paid"))
      .toEqual(["状态已改为已兑现，但缺少兑现章节"]);
    expect(statusChangeNotes({ title: "失约", payoff: "书/正文/第二章.md" }, "paid")).toEqual([]);
    expect(statusChangeNotes({ title: "失约", payoff: undefined }, "abandoned")).toEqual([]);
    expect(statusChangeNotes({ title: "失约", payoff: undefined }, "open")).toEqual([]);
  });
});
