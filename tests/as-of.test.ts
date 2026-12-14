import { describe, expect, it } from "vitest";
import { characterStateAtChapter } from "../src/domain/as-of";
import type { ChangeRecord } from "../src/domain/changes";
import type { ChapterRecord } from "../src/domain/types";

const CHARACTER = { path: "人物/林澈.md", title: "林澈", state: "当前最新状态" };

function ch(path: string, order: number | undefined, extra: Partial<ChapterRecord> = {}): ChapterRecord {
  return {
    path,
    title: path.replace(/\.md$/i, ""),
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

function change(
  path: string,
  status: string,
  chapter: string | undefined,
  prior: string[] = [],
  after?: string,
  characters: string[] = ["人物/林澈.md"],
): ChangeRecord {
  return { path, title: path, status, chapter, characters, prior, after, links: [], mtime: 0 };
}

describe("FR-14 本章时点状态", () => {
  it("A→B→C 三链：第 3 章显示 B 的 after 并标注依据第 2 章", () => {
    const chapters = [ch("第1章.md", 10), ch("第2章.md", 20), ch("第3章.md", 30)];
    const changes = [
      change("变化/A.md", "actual", "第1章.md", [], "状态 A"),
      change("变化/B.md", "actual", "第2章.md", ["变化/A.md"], "状态 B"),
      change("变化/C.md", "actual", "第3章.md", ["变化/B.md"], "状态 C"),
    ];
    const result = characterStateAtChapter(chapters[2], chapters, changes, CHARACTER);
    expect(result.status).toBe("resolved");
    expect(result.state).toBe("状态 B");
    expect(result.evidenceChapterIndex).toBe(2);
    expect(result.evidenceOrder).toBe(20);
    expect(result.changePath).toBe("变化/B.md");
    expect(result.latestState).toBe("当前最新状态");
    expect(result.latestMayBeLater).toBe(true);
  });

  it("第 1 章显示“无更早记录”", () => {
    const chapters = [ch("第1章.md", 10)];
    const changes = [change("变化/A.md", "actual", "第1章.md", [], "状态 A")];
    const result = characterStateAtChapter(chapters[0], chapters, changes, CHARACTER);
    expect(result.status).toBe("none");
    expect(result.label).toBe("无更早记录");
  });

  it("只有 planned 变化时显示“无已发生记录（仅有计划）”", () => {
    const chapters = [ch("第1章.md", 10), ch("第2章.md", 20)];
    const changes = [change("变化/P.md", "planned", "第2章.md", [], "计划状态")];
    const result = characterStateAtChapter(chapters[1], chapters, changes, CHARACTER);
    expect(result.status).toBe("planned-only");
    expect(result.label).toContain("仅有计划");
    expect(result.state).toBeUndefined();
  });

  it("断链、环、指向未来章、prior 指向 planned 都显示无法确定", () => {
    const chapters = [ch("第1章.md", 10), ch("第2章.md", 20), ch("第3章.md", 30)];
    const current = [change("变化/C.md", "actual", "第3章.md", ["变化/不存在.md"], "状态 C")];
    const broken = characterStateAtChapter(chapters[2], chapters, current, CHARACTER);
    expect(broken.status).toBe("uncertain");
    expect(broken.reason).toContain("断链");

    const cyclic = characterStateAtChapter(chapters[2], chapters, [
      change("变化/A.md", "actual", "第1章.md", ["变化/B.md"], "状态 A"),
      change("变化/B.md", "actual", "第2章.md", ["变化/A.md"], "状态 B"),
      change("变化/C.md", "actual", "第3章.md", ["变化/A.md"], "状态 C"),
    ], CHARACTER);
    expect(cyclic.status).toBe("uncertain");
    expect(cyclic.reason).toContain("循环");

    const future = characterStateAtChapter(chapters[1], chapters, [
      change("变化/B.md", "actual", "第2章.md", ["变化/D.md"], "状态 B"),
      change("变化/D.md", "actual", "第3章.md", [], "未来状态"),
    ], CHARACTER);
    expect(future.status).toBe("uncertain");
    expect(future.reason).toContain("未来");

    const plannedPrior = characterStateAtChapter(chapters[1], chapters, [
      change("变化/P.md", "planned", "第1章.md", [], "计划状态"),
      change("变化/B.md", "actual", "第2章.md", ["变化/P.md"], "状态 B"),
    ], CHARACTER);
    expect(plannedPrior.status).toBe("uncertain");
    expect(plannedPrior.reason).toContain("不是已发生");
  });

  it("依据记录缺少 after 时显示无法确定，不显示猜测值", () => {
    const chapters = [ch("第1章.md", 10), ch("第2章.md", 20)];
    const result = characterStateAtChapter(chapters[1], chapters, [
      change("变化/A.md", "actual", "第1章.md", [], "   "),
      change("变化/B.md", "actual", "第2章.md", ["变化/A.md"], "状态 B"),
    ], CHARACTER);
    expect(result.status).toBe("uncertain");
    expect(result.reason).toContain("after");
  });

  it("prior 有多条候选时按 order 取最晚；同章并列则无法确定", () => {
    const chapters = [ch("第1章.md", 10), ch("第2章.md", 20), ch("第3章.md", 30)];
    const latest = characterStateAtChapter(chapters[2], chapters, [
      change("变化/A.md", "actual", "第1章.md", [], "状态 A"),
      change("变化/B.md", "actual", "第2章.md", [], "状态 B"),
      change("变化/C.md", "actual", "第3章.md", ["变化/A.md", "变化/B.md"], "状态 C"),
    ], CHARACTER);
    expect(latest.status).toBe("resolved");
    expect(latest.state).toBe("状态 B");

    const tie = characterStateAtChapter(chapters[2], chapters, [
      change("变化/A1.md", "actual", "第1章.md", [], "状态 A1"),
      change("变化/A2.md", "actual", "第1章.md", [], "状态 A2"),
      change("变化/C.md", "actual", "第3章.md", ["变化/A1.md", "变化/A2.md"], "状态 C"),
    ], CHARACTER);
    expect(tie.status).toBe("uncertain");
    expect(tie.reason).toContain("同一章");
  });

  it("人物不匹配的变化记录不参与推导", () => {
    const chapters = [ch("第1章.md", 10), ch("第2章.md", 20)];
    const result = characterStateAtChapter(chapters[1], chapters, [
      change("变化/A.md", "actual", "第1章.md", [], "别人的状态", ["人物/老周.md"]),
      change("变化/B.md", "actual", "第2章.md", ["变化/A.md"], "状态 B"),
    ], CHARACTER);
    expect(result.status).toBe("none");
    expect(result.state).toBeUndefined();
  });

  it("当前章缺少 order 且有多条候选时拒绝猜测", () => {
    const chapters = [ch("第1章.md", 10), ch("第2章.md", undefined), ch("第3章.md", 30)];
    const result = characterStateAtChapter(
      { path: "第2章.md", title: "第2章", order: undefined },
      chapters,
      [
        change("变化/A.md", "actual", "第1章.md", [], "状态 A"),
        change("变化/B.md", "actual", "第3章.md", [], "状态 B"),
        change("变化/C.md", "actual", "第2章.md", ["变化/A.md", "变化/B.md"], "状态 C"),
      ],
      CHARACTER,
    );
    expect(result.status).toBe("uncertain");
    expect(result.reason).toContain("order");
  });
});
