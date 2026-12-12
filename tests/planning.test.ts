import { describe, expect, it } from "vitest";
import { applyPremiseSave, arcProgress, planningCompletion, planningContext } from "../src/domain/planning";
import type { ArcRecord, ChapterRecord, EntityRecord, ProjectRecord } from "../src/domain/types";

function ch(path: string, order: number, extra: Partial<ChapterRecord> = {}): ChapterRecord {
  return {
    path, title: path, order, status: "draft", characters: [], links: [],
    wordCount: 100, body: "", mtime: 0, size: 0, ...extra,
  };
}

function person(path: string, extra: Partial<EntityRecord> = {}): EntityRecord {
  return { path, title: path, kind: "character", aliases: [], links: [], mtime: 0, ...extra };
}

const arcs: ArcRecord[] = [
  { path: "卷/一.md", title: "第一卷", order: 10, status: "draft", links: [], mtime: 0 },
  { path: "卷/二.md", title: "第二卷", order: 20, status: "planned", links: [], mtime: 0 },
];

describe("arc grouping", () => {
  it("groups chapters by resolved arc without duplicating unassigned chapters", () => {
    const chapters = [
      ch("c1", 10, { arc: "卷/一.md" }),
      ch("c2", 20, { arc: "卷/一.md" }),
      ch("c3", 30, { arc: "卷/二.md" }),
      ch("c4", 40),
    ];
    const groups = arcProgress(chapters, arcs);
    expect(groups.map((g) => [g.arc.title, g.chapters.length])).toEqual([
      ["第一卷", 2], ["第二卷", 1], ["未分卷", 1],
    ]);
    expect(groups[0].chapters[0].title).toBe("c1");
  });

  it("reports missing and ambiguous arc links without dropping the chapter", () => {
    const missing = arcProgress([ch("c1", 10, { arc: "missing:旧卷" })], arcs);
    expect(missing.at(-1)?.chapters).toHaveLength(1);
    expect(missing.at(-1)?.missing).toBe("旧卷");
    const ambiguous = arcProgress([ch("c1", 10, { arc: "ambiguous:同名卷" })], arcs);
    expect(ambiguous.at(-1)?.chapters).toHaveLength(1);
    expect(ambiguous.at(-1)?.missing).toBe("同名卷");
  });
});

describe("planning context", () => {
  it("injects rules only from uniquely resolved body paths, not YAML or ambiguous basenames", () => {
    const first = person("甲/旧印.md", { kind: "rule", title: "旧印", rule: "甲规则" });
    const second = person("乙/旧印.md", { kind: "rule", title: "旧印", rule: "乙规则" });
    const yamlOnly = ch("c2", 20, { links: ["旧印"] });
    expect(planningContext(yamlOnly, [yamlOnly], [first, second], arcs).rules).toEqual([]);

    const fullPath = ch("c2", 20, { links: ["甲/旧印"], linkedPaths: ["甲/旧印.md"] });
    expect(planningContext(fullPath, [fullPath], [first, second], arcs).rules.map((rule) => rule.path)).toEqual(["甲/旧印.md"]);

    const ambiguous = ch("c2", 20, { links: ["旧印"], ambiguousLinks: ["旧印"] });
    expect(planningContext(ambiguous, [ambiguous], [first, second], arcs).rules).toEqual([]);
  });

  it("uses only previous actual summaries and current POV state", () => {
    const chapters = [
      ch("c1", 10, { summary: "上一章实际发生", hook: "旧钩子", outline: "旧计划" }),
      ch("c2", 20, { pov: "人物/林澈.md", outline: "本章计划" }),
      ch("c3", 30, { summary: "未来摘要" }),
    ];
    const entities = [person("人物/林澈.md", { state: "受伤", boundary: "不伤害无辜", desire: "找到信" })];
    const context = planningContext(chapters[1], chapters, entities, arcs);
    expect(context.previous?.summary).toBe("上一章实际发生");
    expect("outline" in context.previous!).toBe(false);
    expect("hook" in context.previous!).toBe(false);
    expect(context.pov?.state).toBe("受伤");
    expect(context.pov?.boundary).toBe("不伤害无辜");
    expect(context.arc).toBeUndefined();
    expect(context.futureIncluded).toBe(false);
  });
});

describe("planning readiness", () => {
  it("distinguishes an outline from an actual summary and prose", () => {
    const planned = ch("c1", 10, { status: "outlined", outline: "她去码头", goal: "查信", wordCount: 0 });
    expect(planningCompletion(planned)).toMatchObject({ hasOutline: true, hasActualSummary: false, hasProse: false });
    const drafted = ch("c2", 20, { status: "draft", outline: "计划", summary: "实际", wordCount: 500 });
    expect(planningCompletion(drafted)).toMatchObject({ hasOutline: true, hasActualSummary: true, hasProse: true });
  });
});

describe("premise save and project switching", () => {
  const project = (path: string, premise?: string): ProjectRecord => ({
    path, folder: path.split("/").slice(0, -1).join("/"), title: path,
    chapterFolder: "正文", exportFolder: "导出", dailyGoal: 1000, premise,
  });

  it("updates the project cache after saving and survives A→B→A", () => {
    const a = project("A/雾港.md", "旧前提");
    const b = project("B/远灯.md");
    const first = applyPremiseSave([a, b], a, a.path, "新前提");
    expect(first.projects[0].premise).toBe("新前提");
    const switched = { ...first, currentProject: first.projects[1] };
    const back = applyPremiseSave(switched.projects, switched.currentProject, a.path, "新前提");
    const returned = back.projects.find((item) => item.path === a.path);
    expect(returned?.premise).toBe("新前提");
    expect(back.currentProject?.path).toBe(b.path);
    expect(back.shouldReload).toBe(false);
  });

  it("does not switch or reload project A after a slow save while B is active", () => {
    const a = project("A/雾港.md");
    const b = project("B/远灯.md");
    const next = applyPremiseSave([a, b], b, a.path, "迟到的前提");
    expect(next.currentProject?.path).toBe(b.path);
    expect(next.shouldReload).toBe(false);
    expect(next.projects.find((item) => item.path === a.path)?.premise).toBe("迟到的前提");
    expect(next.projects.find((item) => item.path === b.path)?.premise).toBeUndefined();
  });
});
