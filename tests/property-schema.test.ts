import { describe, expect, it } from "vitest";
import {
  canEditPropertyKey,
  changedPropertyValues,
  ensureCurrentOption,
  isSafePropertyValue,
  isChapterNote,
  kindFromType,
  normalizeListInput,
  propertyFieldsFor,
  propertyTargetPath,
  propertyLinkKey,
  candidateSelected,
  relationValueMatches,
  relationInputKey,
  safeKnownFields,
  removeCandidateValue,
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

  it("uses the shared runtime vocabulary for status options", async () => {
    const { defaultVocabulary } = await import("../src/knowledge/vocabulary");
    const vocabulary = defaultVocabulary();
    vocabulary.states.chapter = ["outlined", "custom-review"];
    const options = propertyFieldsFor("chapter", vocabulary).find((field) => field.key === "status")?.options;
    expect(options?.map((option) => option.value)).toEqual(["outlined", "custom-review"]);
    const change = propertyFieldsFor("change", vocabulary).find((field) => field.key === "status")?.options;
    expect(change?.map((option) => option.value)).toEqual(["planned", "actual"]);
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
    expect(propertyFieldsFor("project").map((f) => f.key)).toEqual(expect.arrayContaining(["chapterFolder", "exportFolder", "dailyGoal", "premise", "author", "valid_as_of"]));
    expect(propertyFieldsFor("character").find((f) => f.key === "author")?.options?.map((o) => o.value)).toEqual(["human", "agent"]);
    expect(propertyFieldsFor("chapter").find((f) => f.key === "valid_as_of")?.control).toBe("date");
    expect(propertyFieldsFor("foreshadow").map((f) => f.key)).toEqual(expect.arrayContaining(["planted", "payoff", "deadline", "status"]));
    expect(propertyFieldsFor("arc").map((f) => f.key)).toEqual(expect.arrayContaining(["goal", "conflict", "outcome", "order", "status"]));
  });

  it("provides Chinese controls for evidence-linked change records", () => {
    expect(kindFromType("change")).toBe("change");
    const fields = propertyFieldsFor("change");
    const byKey = new Map(fields.map((field) => [field.key, field]));
    expect(byKey.get("status")?.options).toEqual(expect.arrayContaining([
      { value: "planned", label: expect.stringContaining("计划中") },
      { value: "actual", label: expect.stringContaining("成稿事实") },
    ]));
    expect(byKey.get("chapter")).toMatchObject({ control: "relation", relation: "chapter" });
    expect(byKey.get("characters")).toMatchObject({ control: "relation-list", relation: "character" });
    expect(byKey.get("prior")).toMatchObject({ control: "relation-list", relation: "change" });
    expect(byKey.get("evidence")?.control).toBe("text");
    expect(byKey.get("plan")?.group).toBe("planning");
    expect(byKey.get("consequence")?.group).toBe("actual");
    expect(fields.every((field) => /[一-鿿]/.test(field.label))).toBe(true);
  });

  it("keeps an unknown legacy enum visible instead of silently replacing it", () => {
    const options = ensureCurrentOption([{ value: "open", label: "未回收" }], "waiting");
    expect(options).toContainEqual({ value: "waiting", label: "旧值：waiting（保留）", missing: true });
    expect(ensureCurrentOption(options, "open")).toHaveLength(2);
  });

  it("识别章节口径：正文目录内无 type 的旧稿也算章节", () => {
    expect(isChapterNote("chapter", "书/人物/x.md", "书/正文")).toBe(true);
    expect(isChapterNote(undefined, "书/正文/第1章.md", "书/正文")).toBe(true);
    expect(isChapterNote(undefined, "书/正文/分卷/第1章.md", "书/正文")).toBe(true);
    // 正文目录之外的无 type 笔记仍按未知笔记处理。
    expect(isChapterNote(undefined, "书/人物/林澈.md", "书/正文")).toBe(false);
    // 其他显式类型不会被当成章节。
    expect(isChapterNote("character", "书/正文/林澈.md", "书/正文")).toBe(false);
    expect(isChapterNote("", "书/正文/第1章.md", "书/正文")).toBe(false);
    // 正文目录为空时等价于 vault 根目录。
    expect(isChapterNote(undefined, "第1章.md", "")).toBe(true);
    expect(isChapterNote(undefined, "第1章.md", "/")).toBe(true);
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

  it("uses full vault-relative link targets to distinguish same-named notes", () => {
    expect(propertyTargetPath("雾港/正文/第1章 雨夜归港.md")).toBe("雾港/正文/第1章 雨夜归港");
    expect(propertyTargetPath("雾港/人物/林澈.md")).toBe("雾港/人物/林澈");
    expect(propertyLinkKey("[[雾港/人物/林澈|阿澈]]")).toBe("雾港/人物/林澈");
    expect(propertyLinkKey("[[林澈#过往]]")).toBe("林澈");
  });

  it("does not select or remove the wrong same-named candidate", () => {
    const first = { value: "甲/林澈", label: "林澈" };
    const second = { value: "乙/林澈", label: "林澈" };
    const values = ["[[甲/林澈]]", "[[乙/林澈]]"];
    expect(candidateSelected(values, first)).toBe(true);
    expect(candidateSelected(values, second)).toBe(true);
    expect(candidateSelected(["[[甲/林澈]]"], second)).toBe(false);
    expect(removeCandidateValue(values, first)).toEqual(["[[乙/林澈]]"]);
    expect(removeCandidateValue(values, second)).toEqual(["[[甲/林澈]]"]);
  });

  it("never lets resolved form values hide unsafe original list items", () => {
    const fields = propertyFieldsFor("change");
    const fm = {
      characters: ["[[林澈]]", 7, { path: "[[阿照]]", role: "视角" }],
      prior: ["[[旧变化]]"],
    };
    const safe = safeKnownFields(fields, fm, []);
    expect(safe.find((field) => field.key === "characters")?.control).toBe("readonly");
    expect(safe.find((field) => field.key === "prior")?.control).toBe("relation-list");
  });

  it("matches newly added same-basename links by full path, not basename", () => {
    expect(relationValueMatches("乙/林澈", "甲/林澈")).toBe(false);
    expect(relationValueMatches("甲/林澈", "甲/林澈")).toBe(true);
    expect(relationValueMatches("[[甲/林澈|别名]]", "甲/林澈")).toBe(true);
  });

  it("uses an already resolved full path even when raw legacy links share a basename", () => {
    const real = { value: "雾港/人物/林澈", label: "林澈" };
    const namesake = { value: "雾港/人物乙/林澈", label: "另一个林澈" };
    const resolved = ["雾港/人物/林澈"];
    expect(candidateSelected(resolved, real, [real, namesake])).toBe(true);
    expect(candidateSelected(resolved, namesake, [real, namesake])).toBe(false);
    expect(removeCandidateValue(resolved, namesake, [real, namesake])).toEqual(resolved);
  });

  it("preserves each anchor/alias item independently and deletes by stable origin identity", () => {
    const fields = propertyFieldsFor("change");
    const original = [
      { raw: "[[A#原因|旧称]]", resolved: "书/变化/A.md" },
      { raw: "[[A#后果|另一锚点]]", resolved: "书/变化/A.md" },
    ];
    const both = {
      prior: [
        { originIndex: 0, ...original[0] },
        { originIndex: 1, ...original[1] },
      ],
    };
    const values = changedPropertyValues(fields, both, new Set(["prior"]), { prior: original });
    expect(values.prior).toEqual(["[[A#原因|旧称]]", "[[A#后果|另一锚点]]"]);

    const afterDeleteFirst = changedPropertyValues(fields, {
      prior: [{ originIndex: 1, ...original[1] }],
    }, new Set(["prior"]), { prior: original });
    expect(afterDeleteFirst.prior).toEqual(["[[A#后果|另一锚点]]"]);

    const withNew = changedPropertyValues(fields, {
      prior: [...both.prior, "书/变化/B#新位置|新称"],
    }, new Set(["prior"]), { prior: original });
    expect(withNew.prior).toEqual(["[[A#原因|旧称]]", "[[A#后果|另一锚点]]", "[[书/变化/B#新位置|新称]]"]);

    expect(relationInputKey("[[A#原因|旧称]]")).not.toBe(relationInputKey("[[A#后果|新称]]"));
  });

  it("does not resurrect a replaced single-relation anchor from the old raw value", () => {
    const fields = propertyFieldsFor("change");
    const original = [{ raw: "[[A#原因|旧称]]", resolved: "书/变化/A.md" }];
    const unchanged = changedPropertyValues(fields, { chapter: "书/变化/A" }, new Set(["chapter"]), { chapter: original });
    expect(unchanged.chapter).toBe("[[A#原因|旧称]]");
    const changedAnchor = changedPropertyValues(fields, { chapter: "书/变化/A#新锚点" }, new Set(["chapter"]), { chapter: original });
    expect(changedAnchor.chapter).toBe("[[书/变化/A#新锚点]]");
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
