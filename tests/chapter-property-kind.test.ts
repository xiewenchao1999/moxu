import { describe, expect, it, vi } from "vitest";
import MoxuPlugin from "../main";
import type { ChapterRecord } from "../src/domain/types";
import { propertyFieldsFor } from "../src/domain/property-schema";

/** 只构造属性弹窗需要的字段；不触碰 vault。 */
function chapterRecord(overrides: Partial<ChapterRecord> = {}): ChapterRecord {
  return {
    path: "雾港/正文/第1章 雨夜归港.md",
    title: "第1章 雨夜归港",
    status: "draft",
    characters: [],
    links: [],
    wordCount: 1_200,
    body: "正文",
    mtime: 1,
    size: 10,
    frontmatter: {},
    formValues: { plannedWordCount: 3_000 },
    ...overrides,
  };
}

function harness(chapterFolder: string) {
  const plugin = Object.create(MoxuPlugin.prototype) as MoxuPlugin;
  const openPropertyCenter = vi.fn();
  Object.assign(plugin, {
    currentProject: { path: "雾港/雾港.md", folder: "雾港", chapterFolder },
    openPropertyCenter,
  });
  return { plugin, openPropertyCenter };
}

describe("章节属性弹窗的类型推导（Q6 / D5）", () => {
  it("正文目录内没有 type 的旧稿按章节处理，基本信息含“计划字数”", async () => {
    const h = harness("雾港/正文");
    await h.plugin.editChapterProperties(chapterRecord());

    const target = h.openPropertyCenter.mock.calls[0]?.[0];
    expect(target?.kind).toBe("chapter");
    expect(target?.values).toMatchObject({ plannedWordCount: 3_000 });
    const fields = propertyFieldsFor("chapter");
    expect(fields.find((field) => field.key === "plannedWordCount")).toMatchObject({
      label: "计划字数",
      group: "basic",
    });
  });

  it("带 type: chapter 的章节行为不变", async () => {
    const h = harness("雾港/正文");
    await h.plugin.editChapterProperties(chapterRecord({ frontmatter: { type: "chapter" } }));
    expect(h.openPropertyCenter.mock.calls[0]?.[0]?.kind).toBe("chapter");
  });

  it("正文目录之外的无 type 笔记不套用章节字段", async () => {
    const h = harness("雾港/正文");
    await h.plugin.editChapterProperties(chapterRecord({ path: "雾港/设定/随手记.md" }));
    expect(h.openPropertyCenter.mock.calls[0]?.[0]?.kind).toBe("unknown");
  });
});
