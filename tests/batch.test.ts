import { describe, expect, it } from "vitest";
import { planBatchPropertyChange, type BatchField } from "../src/domain/batch";
import type { ChapterRecord } from "../src/domain/types";

function ch(path: string, order: number, extra: Partial<ChapterRecord> = {}): ChapterRecord {
  return {
    path,
    title: path.replace(/\.md$/, ""),
    order,
    status: "draft",
    characters: [],
    links: [],
    wordCount: 0,
    body: "",
    mtime: 0,
    size: 0,
    ...extra,
  };
}

const chapters = [
  ch("第1章.md", 10, { status: "draft", arc: "卷/一.md" }),
  ch("第2章.md", 20, { status: "final" }),
  ch("第3章.md", 30, { status: "draft", arc: "卷/二.md" }),
];

const arcs = [
  { path: "卷/一.md", title: "第一卷" },
  { path: "卷/二.md", title: "第二卷" },
];

describe("FR-09 批量变更计划", () => {
  it("状态批量：逐行给出旧值→新值，只产生目标字段更新", () => {
    const plan = planBatchPropertyChange(chapters, ["第1章.md", "第3章.md"], "status", "revising");
    expect(plan.ok).toBe(true);
    expect(plan.rows.map((row) => [row.title, row.from, row.to, row.changed])).toEqual([
      ["第1章", "draft", "revising", true],
      ["第3章", "draft", "revising", true],
    ]);
    expect(plan.updates).toEqual([
      { path: "第1章.md", value: "revising" },
      { path: "第3章.md", value: "revising" },
    ]);
    expect(plan.summary).toContain("将批量修改 2 章");
  });

  it("批量改卷：未分卷章节显示“未分卷 → 目标卷”，目标卷必须已存在", () => {
    const plan = planBatchPropertyChange(chapters, ["第2章.md"], "arc", "卷/二.md", { arcs });
    expect(plan.rows[0].fromLabel).toBe("未分卷");
    expect(plan.rows[0].toLabel).toContain("第二卷");
    expect(plan.updates).toEqual([{ path: "第2章.md", value: "卷/二.md" }]);

    const missing = planBatchPropertyChange(chapters, ["第1章.md"], "arc", "卷/新.md", { arcs });
    expect(missing.ok).toBe(false);
    expect(missing.errors.join(" ")).toContain("目标卷不存在");
    expect(missing.updates).toEqual([]);
  });

  it("空选择、未知章节、空值与非法字段都整体拒绝，不产生更新", () => {
    expect(planBatchPropertyChange(chapters, [], "status", "final").errors)
      .toContain("请先选择要修改的章节。");
    const unknown = planBatchPropertyChange(chapters, ["第1章.md", "不存在.md"], "status", "final");
    expect(unknown.ok).toBe(false);
    expect(unknown.errors.join(" ")).toContain("不存在.md");
    expect(unknown.updates).toEqual([]);
    expect(planBatchPropertyChange(chapters, ["第1章.md"], "status", "  ").ok).toBe(false);
    const invalid = planBatchPropertyChange(
      chapters,
      ["第1章.md"],
      "order" as unknown as BatchField,
      "10",
    );
    expect(invalid.ok).toBe(false);
    expect(invalid.errors.join(" ")).toContain("只支持批量修改状态或所属卷");
  });

  it("已筛选时预览条写明“仅影响已选 N 章”", () => {
    const plan = planBatchPropertyChange(chapters, ["第1章.md"], "status", "final", { filtered: true });
    expect(plan.summary).toContain("已筛选，仅影响已选 1 章");
  });

  it("无变化的章不写入但保留在预览中", () => {
    const plan = planBatchPropertyChange(chapters, ["第2章.md"], "status", "final");
    expect(plan.ok).toBe(true);
    expect(plan.rows).toHaveLength(1);
    expect(plan.rows[0].changed).toBe(false);
    expect(plan.updates).toEqual([]);
    expect(plan.unchanged).toBe(1);
  });

  it("重复选择去重，不重复写入；不修改传入章节", () => {
    const before = chapters[0].status;
    const plan = planBatchPropertyChange(chapters, ["第1章.md", "第1章.md"], "status", "revising");
    expect(plan.rows).toHaveLength(1);
    expect(plan.updates).toHaveLength(1);
    expect(chapters[0].status).toBe(before);
  });
});
