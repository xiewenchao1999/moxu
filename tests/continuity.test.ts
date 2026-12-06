import { describe, expect, it } from "vitest";
import { analyzeContinuity, planReorder } from "../src/domain/continuity";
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

  it("lists unresolved links only for manuscript sources", () => {
    const unresolved = { c2: ["不存在的人"] };
    const issues = analyzeContinuity(chapters, [], unresolved, 12);
    expect(issues).toContainEqual(expect.objectContaining({
      code: "broken-link", path: "c2", message: expect.stringContaining("不存在的人"),
    }));
  });
});
