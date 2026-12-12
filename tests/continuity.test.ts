import { describe, expect, it } from "vitest";
import { analyzeContinuity, executeReorder, formatReorderFailure, planReorder } from "../src/domain/continuity";
import { buildChapterContextMarkdown } from "../src/knowledge/context";
import type { ChapterRecord, ForeshadowRecord } from "../src/domain/types";

function ch(path: string, order: number): ChapterRecord {
  return {
    path, title: path, order, status: "draft", characters: [], links: [],
    wordCount: 100, body: "", mtime: 0, size: 0,
  };
}

function thread(partial: Partial<ForeshadowRecord>): ForeshadowRecord {
  return {
    path: "伏笔/信.md", title: "旧信", status: "open", links: [], ...partial,
  };
}

describe("reorder planning", () => {
  it("renumbers only positions whose scalar order changes", () => {
    const chapters = [ch("a", 10), ch("b", 20), ch("c", 30)];
    const plan = planReorder(chapters, ["c", "a", "b"]);
    expect(plan.updates).toEqual([
      { path: "c", from: 30, to: 10 },
      { path: "a", from: 10, to: 20 },
      { path: "b", from: 20, to: 30 },
    ]);
    expect(plan.unchanged).toBe(0);
  });

  it("does not write anything when order already matches", () => {
    const chapters = [ch("a", 10), ch("b", 20)];
    expect(planReorder(chapters, ["a", "b"]).updates).toHaveLength(0);
  });

  it("rejects a reorder that loses a chapter", () => {
    expect(() => planReorder([ch("a", 1), ch("b", 2)], ["a"])).toThrow(/全部章节/);
  });
});

describe("reorder write outcomes", () => {
  const updates = [
    { path: "a", from: 30, to: 10 },
    { path: "b", from: 20, to: 20 },
    { path: "c", from: 10, to: 30 },
  ];

  it("writes all updates after successful preflight", async () => {
    const written: string[] = [];
    const result = await executeReorder(updates, new Map(updates.map((item) => [item.path, { metadataSha256: item.path }])), async (path) => { written.push(path); }, async () => undefined);
    expect(written).toEqual(["a", "b", "c"]);
    expect(result.completed).toHaveLength(3);
    expect(result.failed).toBeUndefined();
  });

  it("writes nothing when preflight rejects a later chapter", async () => {
    const written: string[] = [];
    await expect(executeReorder(updates, new Map(updates.map((item) => [item.path, 1])), async (path) => { written.push(path); }, async (path) => {
      if (path === "c") throw new Error("YAML 已变化");
    })).rejects.toThrow("YAML 已变化");
    expect(written).toEqual([]);
  });

  it("reports committed, failed and remaining updates without claiming rollback", async () => {
    const result = await executeReorder(updates, new Map(updates.map((item) => [item.path, 1])), async (path) => {
      if (path === "b") throw new Error("外部修改");
    });
    expect(result.completed.map((item) => item.path)).toEqual(["a"]);
    expect(result.failed?.update.path).toBe("b");
    expect(result.remaining.map((item) => item.path)).toEqual(["c"]);
    const message = formatReorderFailure(result);
    expect(message).toContain("已写入 1 章");
    expect(message).toContain("a（旧 order 30）");
    expect(message).toContain("未处理 1 章：c（旧 order 10）");
    expect(message).toContain("不是跨文件原子回滚");
  });
});

describe("continuity evidence", () => {
  const chapters = [ch("c1", 10), ch("c2", 20), ch("c3", 30), ch("c4", 40)];

  it("reports an open setup older than the threshold with exact chapter evidence", () => {
    const items = [thread({ planted: "c1" })];
    const issues = analyzeContinuity(chapters, items, {}, 2);
    expect(issues).toContainEqual(expect.objectContaining({
      code: "foreshadow-overdue", path: "伏笔/信.md", evidence: "c1 → c4",
    }));
  });

  it("does not treat an open thread with a payoff link as unresolved", () => {
    const items = [thread({ planted: "c1", payoff: "c3" })];
    const issues = analyzeContinuity(chapters, items, {}, 2);
    expect(issues.some((i) => i.code === "foreshadow-overdue")).toBe(false);
    expect(issues).toContainEqual(expect.objectContaining({ code: "payoff-status" }));
  });

  it("detects missing plant and reversed payoff order", () => {
    const issues = analyzeContinuity(chapters, [
      thread({ status: "paid", payoff: "c3" }),
      thread({ planted: "c4", payoff: "c2" }),
    ], {}, 12);
    expect(issues.map((i) => i.code)).toEqual(expect.arrayContaining([
      "missing-plant", "payoff-before-plant",
    ]));
  });

  it("does not claim an overdue distance when order is incomplete", () => {
    const incomplete = [ch("c1", 10), ch("c2", 20), { ...ch("c3", 30), order: undefined }];
    const issues = analyzeContinuity(incomplete, [thread({ planted: "c1" })], {}, 1);
    expect(issues.some((i) => i.code === "foreshadow-overdue")).toBe(false);
    expect(issues.some((i) => i.code === "missing-order")).toBe(true);
  });

  it("does not claim reversed payoff order when order is duplicate or incomplete", () => {
    const incomplete = [ch("第一章", 30), ch("第二章", 10), ch("第三章", 10)];
    const issues = analyzeContinuity(incomplete, [thread({ planted: "第一章", payoff: "第二章", status: "paid" })], {}, 12);
    expect(issues.some((issue) => issue.code === "payoff-before-plant")).toBe(false);
    const duplicate = issues.find((issue) => issue.code === "duplicate-order");
    expect(duplicate?.message).toContain("2 章共用");
    expect(duplicate?.evidence).toContain("第二章");
    expect(duplicate?.evidence).toContain("第三章");
  });

  it("locates the first chapter actually missing order", () => {
    const incomplete = [ch("c1", 10), { ...ch("c2", 20), order: undefined }, ch("c3", 30)];
    const issue = analyzeContinuity(incomplete, [], {}, 12).find((item) => item.code === "missing-order");
    expect(issue?.path).toBe("c2");
    expect(issue?.chapterPath).toBe("c2");
  });

  it("interprets Chinese foreshadow states without rewriting their raw values", () => {
    const paid = thread({ path: "伏笔/已回收.md", status: "已回收", planted: "c1", payoff: "c2" });
    const open = thread({ path: "伏笔/未收.md", status: "未收", planted: "c1" });
    const abandoned = thread({ path: "伏笔/废弃.md", status: "废弃", planted: "c1" });
    const unknown = thread({ path: "伏笔/自定义.md", status: "作者自定义" });
    const issues = analyzeContinuity(chapters, [paid, open, abandoned, unknown], {}, 1);
    expect(issues.some((issue) => issue.code === "missing-payoff" && issue.path === paid.path)).toBe(false);
    expect(issues.some((issue) => issue.code === "payoff-status" && issue.path === paid.path)).toBe(false);
    expect(issues.some((issue) => issue.code === "foreshadow-overdue" && issue.path === open.path)).toBe(true);
    expect(issues.some((issue) => issue.code === "foreshadow-overdue" && issue.path === abandoned.path)).toBe(false);
    expect(issues.some((issue) => issue.code === "foreshadow-overdue" && issue.path === unknown.path)).toBe(false);
    expect(paid.status).toBe("已回收");
  });

  it("reports ambiguous chapter property links as warnings instead of missing notes", () => {
    const ambiguous = { ...ch("c1", 10), location: "ambiguous:灯塔", characters: ["ambiguous:林澈"] };
    const issues = analyzeContinuity([ambiguous, ch("c2", 20)], [], {}, 12);
    const warnings = issues.filter((issue) => issue.code === "ambiguous-property-link");
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toMatchObject({ severity: "warning", chapterPath: "c1" });
    expect(warnings[0].message).toContain("完整 vault 路径");
    expect(issues.some((issue) => issue.code === "missing-entity")).toBe(false);
  });

  it("does not invent a missing plant or paid-status hint for an ambiguous chapter link", () => {
    const ambiguous = thread({ planted: "ambiguous:同名章节", payoff: "ambiguous:同名兑现" });
    const issues = analyzeContinuity(chapters, [ambiguous], {}, 12);
    const warnings = issues.filter((issue) => issue.code === "ambiguous-property-link");
    expect(warnings).toHaveLength(2);
    expect(issues.some((issue) => issue.code === "missing-plant")).toBe(false);
    expect(issues.some((issue) => issue.code === "payoff-status")).toBe(false);
  });

  it("lists unresolved links only for manuscript sources", () => {
    const unresolved = { c2: ["不存在的人"] };
    const issues = analyzeContinuity(chapters, [], unresolved, 12);
    expect(issues).toContainEqual(expect.objectContaining({
      code: "broken-link", path: "c2", message: expect.stringContaining("不存在的人"),
    }));
  });
});

describe("chapter context foreshadow cutoff", () => {
  const chapters = [ch("c1", 10), ch("c2", 20), ch("c3", 30)];
  const build = (threads: ForeshadowRecord[]) => buildChapterContextMarkdown(
    chapters[1], chapters, [], [], threads, [],
  );

  it("includes a paid or abandoned thread only at its current-chapter payoff", () => {
    const paid = thread({ title: "已回收", status: "paid", planted: "c1", payoff: "c3" });
    const abandoned = thread({ title: "已放弃", status: "abandoned", planted: "c1" });
    const plantedHereFuturePayoff = thread({ title: "本章埋设未来回收", status: "paid", planted: "c2", payoff: "c4" });
    const atPayoff = thread({ title: "本章回收", status: "paid", planted: "c1", payoff: "c2" });
    const markdown = build([paid, abandoned, plantedHereFuturePayoff, atPayoff]);

    expect(markdown).toContain("本章回收");
    expect(markdown).not.toContain("已回收");
    expect(markdown).not.toContain("已放弃");
    expect(markdown).not.toContain("本章埋设未来回收");
  });

  it("keeps prior open threads and excludes threads planted only in the future", () => {
    const old = thread({ title: "旧伏笔", planted: "c1" });
    const future = thread({ title: "未来伏笔", planted: "c3" });
    const markdown = build([old, future]);

    expect(markdown).toContain("旧伏笔");
    expect(markdown).not.toContain("未来伏笔");
  });
});
