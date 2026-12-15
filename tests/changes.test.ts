import { describe, expect, it } from "vitest";
import {
  changesForChapter,
  changesForCharacter,
  changeContext,
  analyzeChangeContinuity,
  changeNoteTemplate,
  type ChangeRecord,
} from "../src/domain/changes";
import type { ChapterRecord } from "../src/domain/types";
import { parseFrontmatter } from "../src/domain/frontmatter";

function chapter(path: string, order: number): ChapterRecord {
  return {
    path, title: path, order, status: "draft", characters: [], links: [],
    wordCount: 10, body: "", mtime: 1, size: 10,
  };
}

function change(path: string, extra: Partial<ChangeRecord> = {}): ChangeRecord {
  return {
    path,
    title: path,
    status: "planned",
    characters: [],
    prior: [],
    links: [],
    mtime: 1,
    ...extra,
  };
}

const chapters = [chapter("书/正文/第一章.md", 10), chapter("书/正文/第二章.md", 20)];

describe("character change records", () => {
  it("keeps multiple records for the same chapter and filters by each involved character", () => {
    const first = change("书/变化/隐瞒.md", {
      chapter: chapters[0].path,
      characters: ["书/人物/林澈.md", "书/人物/阿照.md"],
      choice: "林澈选择交出信件",
    });
    const second = change("书/变化/留下.md", {
      chapter: chapters[0].path,
      characters: ["书/人物/阿照.md"],
      choice: "阿照选择留下",
    });
    const changes = [first, second];

    expect(changesForChapter(changes, chapters[0].path)).toHaveLength(2);
    expect(changesForCharacter(changes, "书/人物/林澈.md").map((item) => item.path)).toEqual([first.path]);
    expect(changesForCharacter(changes, "书/人物/阿照.md")).toHaveLength(2);
  });

  it("matches a character by its unresolved link name without confusing it with another person", () => {
    const record = change("书/变化/选择.md", { characters: ["missing:林澈"] });
    expect(changesForCharacter([record], "林澈")).toEqual([record]);
    expect(changesForCharacter([record], "阿照")).toHaveLength(0);
  });

  it("uses full resolved paths when supplied and does not merge same-named files in different folders", () => {
    const record = change("书/变化/选择.md", { characters: ["书/人物甲/林澈.md"] });
    expect(changesForCharacter([record], "书/人物甲/林澈.md")).toEqual([record]);
    expect(changesForCharacter([record], "书/人物乙/林澈.md")).toHaveLength(0);
    expect(changesForChapter([record], "书/正文甲/第一章.md")).toHaveLength(0);
  });
});

describe("writing context for changes", () => {
  it("separates current plans from actual facts and only exposes actual explicit antecedents", () => {
    const priorActual = change("书/变化/前因.md", {
      status: "actual",
      consequence: "港口被封",
      after: "林澈无法离港",
    });
    const priorPlanned = change("书/变化/计划前因.md", {
      status: "planned",
      plan: "未来才准备发生的背叛",
    });
    const currentPlan = change("书/变化/本章计划.md", {
      chapter: chapters[1].path,
      status: "planned",
      plan: "她准备交出信件",
      prior: [priorActual.path, priorPlanned.path],
    });
    const currentActual = change("书/变化/本章事实.md", {
      chapter: chapters[1].path,
      status: "actual",
      choice: "她烧掉信件",
      consequence: "失去唯一证据",
      prior: [priorActual.path],
    });
    const future = change("书/变化/未来.md", {
      chapter: "书/正文/第三章.md",
      status: "planned",
      plan: "不能提前显示",
    });

    const context = changeContext(chapters[1], [priorActual, priorPlanned, currentPlan, currentActual, future]);
    expect(context.plans.map((item) => item.path)).toEqual([currentPlan.path]);
    expect(context.actual.map((item) => item.path)).toEqual([currentActual.path]);
    expect(context.prior.map((item) => item.path)).toEqual([priorActual.path]);
    expect(context.futureIncluded).toBe(false);
    expect(JSON.stringify(context)).not.toContain("未来才准备发生的背叛");
    expect(JSON.stringify(context)).not.toContain("不能提前显示");
  });

  it("does not reinterpret missing or legacy statuses as planned facts", () => {
    const legacy = change("书/变化/旧状态.md", { chapter: chapters[1].path, status: "maybe", choice: "旧选择" });
    const unset = change("书/变化/无状态.md", { chapter: chapters[1].path, status: "", choice: "未分类选择" });
    const context = changeContext(chapters[1], [legacy, unset]);
    expect(context.plans).toHaveLength(0);
    expect(context.actual).toHaveLength(0);
    expect(context.unclassified.map((item) => item.path)).toEqual([legacy.path, unset.path]);
  });

  it("creates a parseable note template without forcing a source or characters", () => {
    const raw = changeNoteTemplate("林澈交出信", "[[第一章]]", "[[林澈]]");
    const fm = parseFrontmatter(raw);
    expect(fm).toMatchObject({
      type: "change", title: "林澈交出信", status: "planned",
      chapter: "[[第一章]]", choice: null, consequence: null, after: null,
    });
    expect(fm?.characters).toEqual(["[[林澈]]"]);
    expect(fm?.prior).toEqual([]);
    expect(raw).toContain("在这里补充正文证据");
    expect(parseFrontmatter(changeNoteTemplate("待定"))?.chapter).toBeNull();
    expect(parseFrontmatter(changeNoteTemplate("待定"))?.characters).toEqual([]);
  });

  it("只去掉多余引号：普通标题无引号，wikilink 保留必要引号并读回字符串（R-18）", () => {
    const raw = changeNoteTemplate("雨夜归港", "[[第1章 雨夜归港]]", "[[林澈]]");
    expect(raw).toContain("title: 雨夜归港");
    expect(raw).not.toContain('title: "雨夜归港"');
    expect(raw).toContain('chapter: "[[第1章 雨夜归港]]"');
    expect(raw).toContain('  - "[[林澈]]"');
    const fm = parseFrontmatter(raw);
    expect(fm?.title).toBe("雨夜归港");
    expect(fm?.chapter).toBe("[[第1章 雨夜归港]]");
    expect(fm?.characters).toEqual(["[[林澈]]"]);

    // 特殊字符按 YAML 规则自动加必要引号，round-trip 仍为原字符串。
    expect(changeNoteTemplate("a: b")).toContain('title: "a: b"');
    expect(changeNoteTemplate("#tag")).toContain('title: "#tag"');
    expect(changeNoteTemplate("1")).toContain('title: "1"');
    for (const title of ["a: b", "#tag", "1"]) {
      expect(parseFrontmatter(changeNoteTemplate(title))?.title).toBe(title);
    }
  });

  it("does not infer antecedents from chapter order for non-linear stories", () => {
    const earlierManuscript = change("书/变化/上一章.md", {
      chapter: chapters[0].path,
      status: "actual",
      consequence: "没有被显式连接",
    });
    const current = change("书/变化/本章.md", { chapter: chapters[1].path, status: "actual" });
    const context = changeContext(chapters[1], [earlierManuscript, current]);
    expect(context.prior).toHaveLength(0);
  });
});

describe("objective change continuity checks", () => {
  it("reports missing source chapters and unresolved character/prior links without judging craft", () => {
    const issues = analyzeChangeContinuity([
      change("书/变化/无来源.md"),
      change("书/变化/断链.md", {
        chapter: "missing:已删除章节",
        characters: ["missing:旧人物"],
        prior: ["missing:旧前因"],
      }),
    ], chapters);

    expect(issues.map((issue) => issue.code)).toEqual(expect.arrayContaining([
      "missing-change-chapter",
      "missing-change-chapter",
      "missing-entity",
      "broken-change-prior",
    ]));
    expect(issues.every((issue) => !/文学|完整度|必须有冲突/.test(issue.message))).toBe(true);
  });

  it("distinguishes ambiguous chapter, character and prior links from missing notes", () => {
    const issues = analyzeChangeContinuity([
      change("书/变化/歧义.md", {
        chapter: "ambiguous:同名章节",
        characters: ["ambiguous:同名人物"],
        prior: ["ambiguous:同名前因"],
      }),
    ], chapters);
    const warnings = issues.filter((issue) => issue.code === "ambiguous-property-link");
    expect(warnings).toHaveLength(3);
    expect(warnings.every((issue) => issue.severity === "warning" && issue.message.includes("完整"))).toBe(true);
    expect(issues.some((issue) => issue.code === "missing-change-chapter")).toBe(false);
    expect(issues.some((issue) => issue.code === "broken-change-prior")).toBe(false);
  });

  it("reports a prior cycle once for each member, including self-reference", () => {
    const a = change("书/变化/A.md", { prior: ["书/变化/B.md"] });
    const b = change("书/变化/B.md", { prior: ["书/变化/A.md"] });
    const self = change("书/变化/C.md", { prior: ["书/变化/C.md"] });
    const issues = analyzeChangeContinuity([a, b, self], chapters);
    const cycles = issues.filter((issue) => issue.code === "change-cycle");
    expect(cycles.map((issue) => issue.path).sort()).toEqual([a.path, b.path, self.path].sort());
  });

  it("describes unsupported complex chapter values instead of claiming they are absent", () => {
    const issues = analyzeChangeContinuity([
      change("书/变化/复杂来源.md", { unsupportedProperties: ["chapter"] }),
    ], chapters);
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain("数组或对象");
    expect(issues[0].message).not.toContain("尚未指定");
  });

  it("accepts a valid acyclic chain even when chapters are non-linear", () => {
    const a = change("书/变化/A.md", { chapter: chapters[1].path });
    const b = change("书/变化/B.md", { chapter: chapters[0].path, prior: [a.path] });
    expect(analyzeChangeContinuity([a, b], chapters)).toHaveLength(0);
  });
});
