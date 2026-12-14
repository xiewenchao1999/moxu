import { describe, expect, it } from "vitest";
import MoxuPlugin from "../main";
import { changedPropertyValues, propertyFieldsFor, unknownPropertyFields } from "../src/domain/property-schema";
import type { ChapterRecord } from "../src/domain/types";

/** 旧稿：没有 type，只因为位于正文目录才被识别为章节。 */
function legacyChapter(): ChapterRecord {
  return {
    path: "雾港/正文/第1章 雨夜归港.md",
    title: "第1章 雨夜归港",
    order: 10,
    status: "draft",
    characters: [],
    plannedWordCount: 3000,
    links: [],
    wordCount: 1200,
    body: "正文\n",
    frontmatter: { order: 10, plannedWordCount: 3000 },
    mtime: 1,
    size: 10,
  };
}

describe("旧章节点属性表单", () => {
  it("无 type 的章节点按章节表单打开，计划字数使用中文标签", async () => {
    const plugin = Object.create(MoxuPlugin.prototype) as MoxuPlugin;
    const captured: Array<{ kind?: string; values?: Record<string, unknown>; originalValues?: Record<string, unknown> }> = [];
    Object.assign(plugin, {
      openPropertyCenter: (target: { kind?: string; values?: Record<string, unknown>; originalValues?: Record<string, unknown> }) => {
        captured.push(target);
      },
    });

    await plugin.editChapterProperties(legacyChapter());

    expect(captured).toHaveLength(1);
    const target = captured[0];
    expect(target.kind).toBe("chapter");
    expect(target.values?.plannedWordCount).toBe(3000);

    const fields = propertyFieldsFor("chapter");
    expect(fields.find((field) => field.key === "plannedWordCount")).toMatchObject({
      label: "计划字数",
      control: "number",
      group: "basic",
    });

    // plannedWordCount 已是已知字段，不再作为「旧字段 · plannedWordCount」出现。
    const knownKeys = new Set(fields.map((field) => field.key));
    const unknown = unknownPropertyFields(target.originalValues ?? {}, knownKeys);
    expect(unknown.map((field) => field.key)).not.toContain("plannedWordCount");
  });

  it("保存只写 plannedWordCount，不补写 type 或其他属性", () => {
    const fields = propertyFieldsFor("chapter");
    const written = changedPropertyValues(fields, { plannedWordCount: "2500" }, new Set(["plannedWordCount"]));

    expect(written).toEqual({ plannedWordCount: 2500 });
    expect(written).not.toHaveProperty("type");
  });
});
