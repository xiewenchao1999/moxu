import { describe, expect, it } from "vitest";
import {
  canEditPropertyKey,
  changedPropertyValues,
  ensureCurrentOption,
  isSafePropertyValue,
  kindFromType,
  normalizeListInput,
  propertyFieldsFor,
  propertyTargetPath,
  suggestOrder,
  unknownPropertyFields,
  type PropertyField,
} from "../src/domain/property-schema";

describe("Chinese property schema", () => {
  it("covers every chapter relationship, enum and planning field without English labels", () => {
    const fields = propertyFieldsFor("chapter");
    const byKey = new Map(fields.map((field) => [field.key, field]));
    expect(byKey.get("status")).toMatchObject({ control: "select" });
    expect(byKey.get("status")?.options).toEqual(expect.arrayContaining([
      { value: "outlined", label: "章纲" },
      { value: "final", label: "已定稿" },
    ]));
    expect(byKey.get("pov")).toMatchObject({ control: "relation", relation: "character" });
    expect(byKey.get("pov")?.complex).toBe(true);
    expect(byKey.get("characters")?.complex).toBe(true);
    expect(byKey.get("characters")).toMatchObject({ control: "relation-list", relation: "character" });
    expect(byKey.get("location")).toMatchObject({ control: "relation", relation: "location" });
    expect(byKey.get("arc")).toMatchObject({ control: "relation", relation: "arc" });
    expect(byKey.get("plannedWordCount")).toMatchObject({ control: "number" });
    expect(fields.every((field) => /[一-鿿]/.test(field.label))).toBe(true);
  });

  it("lets an untyped legacy note choose its Chinese note type", () => {
    const type = propertyFieldsFor("unknown").find((field) => field.key === "type");
    expect(type?.control).toBe("select");
    expect(type?.options).toEqual(expect.arrayContaining([
      { value: "chapter", label: "章节" },
      { value: "character", label: "人物" },
      { value: "rule", label: "世界规则" },
    ]));
  });

  it("distinguishes project, arc, foreshadow and all entity kinds", () => {
    expect(kindFromType("character")).toBe("character");
    expect(kindFromType("rule")).toBe("rule");
    expect(kindFromType("arc")).toBe("arc");
    expect(kindFromType(undefined)).toBe("unknown");
    expect(propertyFieldsFor("project").map((f) => f.key)).toEqual(expect.arrayContaining(["chapterFolder", "exportFolder", "dailyGoal", "premise"]));
    expect(propertyFieldsFor("foreshadow").map((f) => f.key)).toEqual(expect.arrayContaining(["planted", "payoff", "deadline", "status"]));
    expect(propertyFieldsFor("arc").map((f) => f.key)).toEqual(expect.arrayContaining(["goal", "conflict", "outcome", "order", "status"]));
  });

  it("keeps an unknown legacy enum visible instead of silently replacing it", () => {
    const options = ensureCurrentOption([{ value: "open", label: "未回收" }], "waiting");
    expect(options).toContainEqual({ value: "waiting", label: "旧值：waiting（保留）", missing: true });
    expect(ensureCurrentOption(options, "open")).toHaveLength(2);
  });
});

describe("unknown and complex properties", () => {
  it("infers editable scalar/list controls and makes nested objects read-only", () => {
    const known = new Set(propertyFieldsFor("chapter").map((f) => f.key));
    const fields = unknownPropertyFields({
      reviewer: "阿照",
      priority: 3,
      tagsCustom: ["雾港", "旧稿"],
      nested: { a: 1 },
      listObjects: [{ id: "x" }],
      scores: [1, 2, 3],
      评审人: "阿照",
      "long.key": "保留",
    }, known);
    const byKey = new Map(fields.map((field) => [field.key, field]));
    expect(byKey.get("reviewer")?.control).toBe("text");
    expect(byKey.get("priority")?.control).toBe("number");
    expect(byKey.get("tagsCustom")?.control).toBe("list");
    expect(byKey.get("nested")?.control).toBe("readonly");
    expect(byKey.get("listObjects")?.control).toBe("readonly");
    expect(byKey.get("priority")?.control).toBe("number");
    expect(byKey.get("scores")?.control).toBe("readonly");
    expect(byKey.get("评审人")?.control).toBe("readonly");
    expect(byKey.get("long.key")?.control).toBe("readonly");
    expect(byKey.get("reviewer")?.advanced).toBe(true);
    expect(canEditPropertyKey("reviewer")).toBe(true);
    expect(canEditPropertyKey("评审人")).toBe(false);
  });
});

describe("draft normalization and differential saves", () => {
  const fields = propertyFieldsFor("chapter");
  const byKey = new Map(fields.map((field) => [field.key, field]));

  it("saves only dirty fields and leaves untouched English values alone", () => {
    const dirty = new Set(["status"]);
    const values = changedPropertyValues(fields, { status: "revising", summary: "不应写入" }, dirty);
    expect(values).toEqual({ status: "revising" });
    expect(byKey.has("summary")).toBe(true);
  });

  it("turns blank text into null and rejects invalid numbers with Chinese errors", () => {
    expect(changedPropertyValues(fields, { summary: "   " }, new Set(["summary"]))).toEqual({ summary: null });
    expect(() => changedPropertyValues(fields, { order: "十二" }, new Set(["order"]))).toThrow(/顺序必须是数字/);
    expect(changedPropertyValues(fields, { plannedWordCount: " 3000 " }, new Set(["plannedWordCount"]))).toEqual({ plannedWordCount: 3000 });
  });

  it("normalizes custom list values, removes duplicates and supports values not already present", () => {
    expect(normalizeListInput([" 阿照 ", "阿照", "", "新人物"])).toEqual(["阿照", "新人物"]);
    const values = changedPropertyValues(fields, {
      characters: ["[[林澈]]", "新角色"],
      aliases: ["阿澈", "阿澈", "雾港来客"],
    }, new Set(["characters", "aliases"]));
    expect(values.characters).toEqual(["[[林澈]]", "[[新角色]]"]);
    expect(values.aliases).toEqual(["阿澈", "雾港来客"]);
  });

  it("stores a single relation even if the control receives a list", () => {
    const values = changedPropertyValues(fields, { pov: ["林澈", "阿照"] }, new Set(["pov"]));
    expect(values.pov).toBe("[[林澈]]");
  });

  it("only edits relation/list values made of plain strings", () => {
    const characters = fields.find((field) => field.key === "characters")!;
    const aliases = propertyFieldsFor("character").find((field) => field.key === "aliases")!;
    expect(isSafePropertyValue(characters, ["[[林澈]]", "[[阿照]]"])).toBe(true);
    expect(isSafePropertyValue(characters, ["[[林澈]]", 2])).toBe(false);
    expect(isSafePropertyValue(characters, [{ path: "[[林澈]]", role: "视角" }])).toBe(false);
    expect(isSafePropertyValue(aliases, ["阿澈"])).toBe(true);
    expect(isSafePropertyValue(aliases, [1, 2])).toBe(false);
    expect(isSafePropertyValue(characters, undefined)).toBe(true);
  });

  it("uses the note filename for wikilinks while displaying a separate title", () => {
    expect(propertyTargetPath("雾港/正文/第1章 雨夜归港.md")).toBe("第1章 雨夜归港");
    expect(propertyTargetPath("雾港/人物/林澈.md")).toBe("林澈");
  });

  it("suggests stable ten-step ordering from the current manuscript sequence", () => {
    expect(suggestOrder([{ path: "a" }, { path: "b" }, { path: "c" }], "b")).toBe(20);
    expect(suggestOrder([{ path: "a" }], "missing")).toBeUndefined();
  });
});

describe("field metadata", () => {
  it("marks system classification read-only and number fields numeric", () => {
    const type = propertyFieldsFor("chapter").find((f) => f.key === "type");
    const daily = propertyFieldsFor("project").find((f) => f.key === "dailyGoal");
    expect(type?.control).toBe("readonly");
    expect(daily).toMatchObject({ control: "number", min: 1 });
    const field = { key: "x", label: "未知", control: "text" } as PropertyField;
    expect(field.advanced).toBeUndefined();
  });
});
