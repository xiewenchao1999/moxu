import { describe, expect, it } from "vitest";
import { buildCastMatrix, castAppearanceDistribution } from "../src/domain/cast-matrix";
import type { ArcRecord, ChapterRecord, EntityRecord } from "../src/domain/types";

function ch(path: string, order: number | undefined, extra: Partial<ChapterRecord> = {}): ChapterRecord {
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

function person(path: string, title: string, aliases: string[] = []): EntityRecord {
  return { path, title, kind: "character", aliases, links: [], mtime: 0 };
}

const arcs: ArcRecord[] = [
  { path: "卷/一.md", title: "第一卷", order: 10, status: "draft", links: [], mtime: 0 },
  { path: "卷/二.md", title: "第二卷", order: 20, status: "draft", links: [], mtime: 0 },
];

describe("FR-13 出场推导", () => {
  it("characters / pov / 正文链接任一命中即为出场，并记录来源", () => {
    const chapters = [
      ch("第1章.md", 10, { characters: ["人物/林澈.md"] }),
      ch("第2章.md", 20, { pov: "林澈" }),
      ch("第3章.md", 30, { linkedPaths: ["人物/林澈.md"], links: ["林澈"] }),
      ch("第4章.md", 40),
    ];
    const matrix = buildCastMatrix(chapters, [person("人物/林澈.md", "林澈")], arcs);
    const row = matrix.rows[0];
    expect(row.appearanceCount).toBe(3);
    expect(row.cells.map((cell) => cell.via)).toEqual([["characters"], ["pov"], ["link"], []]);
    expect(row.lastAppearance?.index).toBe(3);
    expect(row.absenceCount).toBe(1);
  });

  it("别名归并到同一人物；正文未链接的姓名不计入", () => {
    const chapters = [
      ch("第1章.md", 10, { characters: ["阿澈"], body: "林澈走进来。" }),
      ch("第2章.md", 20, { body: "林澈走进来。" }),
    ];
    const matrix = buildCastMatrix(chapters, [person("人物/林澈.md", "林澈", ["阿澈"])], arcs);
    expect(matrix.rows[0].appearanceCount).toBe(1);
    expect(matrix.rows[0].cells[1].appeared).toBe(false);
  });

  it("未解析与歧义短链不猜出场", () => {
    const chapters = [
      ch("第1章.md", 10, { characters: ["missing:林澈"], pov: "ambiguous:林澈" }),
    ];
    const matrix = buildCastMatrix(chapters, [person("人物/林澈.md", "林澈")], arcs);
    expect(matrix.rows[0].appearanceCount).toBe(0);
  });

  it("order 缺失或重复时不猜最后出场与缺席章数，并给出警告", () => {
    const missing = buildCastMatrix([
      ch("第1章.md", 10, { characters: ["人物/林澈.md"] }),
      ch("第2章.md", undefined),
    ], [person("人物/林澈.md", "林澈")]);
    expect(missing.orderReliable).toBe(false);
    expect(missing.rows[0].lastAppearance).toBeUndefined();
    expect(missing.rows[0].absenceCount).toBeUndefined();
    expect(missing.warnings.join(" ")).toContain("缺少 order");

    const duplicate = buildCastMatrix([
      ch("第1章.md", 10),
      ch("第2章.md", 10),
    ], [person("人物/林澈.md", "林澈")]);
    expect(duplicate.orderReliable).toBe(false);
    expect(duplicate.warnings.join(" ")).toContain("重复");
  });
});

describe("FR-13 矩阵列与卷分组", () => {
  it("列按卷分组、卷内按章节顺序，未分卷单列并提示", () => {
    const chapters = [
      ch("第1章.md", 10, { arc: "卷/一.md" }),
      ch("第2章.md", 20, { arc: "卷/二.md" }),
      ch("第3章.md", 30, { arc: "卷/一.md" }),
      ch("第4章.md", 40),
    ];
    const matrix = buildCastMatrix(chapters, [person("人物/林澈.md", "林澈")], arcs);
    expect(matrix.columns.map((column) => [column.title, column.arcTitle])).toEqual([
      ["第1章", "第一卷"],
      ["第3章", "第一卷"],
      ["第2章", "第二卷"],
      ["第4章", "未分卷"],
    ]);
    expect(matrix.arcs.map((group) => [group.arcTitle, group.chapterPaths.length])).toEqual([
      ["第一卷", 2], ["第二卷", 1], ["未分卷", 1],
    ]);
    expect(matrix.warnings.join(" ")).toContain("未分卷");
  });

  it("3 人 × 10 章的出场章数与按卷计数正确", () => {
    const characters = [
      person("人物/林澈.md", "林澈"),
      person("人物/老周.md", "老周"),
      person("人物/阿照.md", "阿照"),
    ];
    const chapters = Array.from({ length: 10 }, (_, index) => ch(`第${index + 1}章.md`, (index + 1) * 10, {
      arc: index < 5 ? "卷/一.md" : "卷/二.md",
      characters: index % 3 === 0 ? ["人物/林澈.md"] : index % 3 === 1 ? ["人物/老周.md"] : ["人物/阿照.md"],
    }));
    const matrix = buildCastMatrix(chapters, characters, arcs);
    expect(matrix.columns).toHaveLength(10);
    expect(matrix.rows.map((row) => [row.title, row.appearanceCount])).toEqual([
      ["林澈", 4], ["阿照", 3], ["老周", 3],
    ]);
    const lin = matrix.rows.find((row) => row.title === "林澈")!;
    expect(lin.arcCounts.map((item) => [item.arcTitle, item.count])).toEqual([
      ["第一卷", 2], ["第二卷", 2],
    ]);
    expect(lin.absenceCount).toBe(6);
  });

  it("FR-17 人物出场分布与矩阵同源", () => {
    const chapters = [ch("第1章.md", 10, { characters: ["人物/林澈.md"] })];
    const matrix = buildCastMatrix(chapters, [person("人物/林澈.md", "林澈")], arcs);
    const distribution = castAppearanceDistribution(matrix);
    expect(distribution[0].count).toBe(matrix.rows[0].appearanceCount);
    expect(distribution[0].characterPath).toBe(matrix.rows[0].characterPath);
    expect(distribution[0].lastAppearanceTitle).toBe(matrix.rows[0].lastAppearance?.title);
  });

  it("无人物或无章节时返回空矩阵，不报错", () => {
    expect(buildCastMatrix([], [], arcs).rows).toEqual([]);
    const noCharacters = buildCastMatrix([ch("第1章.md", 10)], [], arcs);
    expect(noCharacters.rows).toEqual([]);
    expect(noCharacters.columns).toHaveLength(1);
  });
});
