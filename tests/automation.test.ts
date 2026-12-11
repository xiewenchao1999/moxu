import { describe, expect, it } from "vitest";
import { nextChapterOrder, outlineSaveValues, rankChapterFolders, PROJECT_SUBFOLDERS } from "../src/domain/planning";
import { NovelRepository } from "../src/vault/repository";

describe("chapter folder candidates", () => {
  it("prefers direct children with Markdown and never offers the export folder", () => {
    const ranked = rankChapterFolders([
      { path: "小说/雾港/导出", markdownCount: 12 },
      { path: "旧稿/章节", markdownCount: 30 },
      { path: "小说/雾港/正文", markdownCount: 3 },
      { path: "小说/雾港/人物", markdownCount: 2 },
      { path: "小说/雾港/设定", markdownCount: 0 },
    ], "小说/雾港");
    expect(ranked.map((candidate) => candidate.path)).toEqual(["小说/雾港/正文", "小说/雾港/人物", "旧稿/章节"]);
  });

  it("keeps the project folder itself when it holds the manuscript", () => {
    const ranked = rankChapterFolders([
      { path: "旧稿", markdownCount: 4 },
      { path: "旧稿/导出", markdownCount: 1 },
    ], "旧稿");
    expect(ranked.map((candidate) => candidate.path)).toEqual(["旧稿"]);
  });
});

describe("next chapter order", () => {
  it("continues after the highest known order", () => {
    expect(nextChapterOrder([])).toBe(10);
    expect(nextChapterOrder([{ order: 10 }, { order: 25 }])).toBe(35);
    expect(nextChapterOrder([{ order: 10 }, {}, {}])).toBe(40);
  });
});

describe("inline outline save", () => {
  it("writes nothing when the text is unchanged", () => {
    expect(outlineSaveValues({ outline: "旧计划" }, "  旧计划 ")).toEqual({});
  });

  it("marks an empty chapter outlined on its first outline", () => {
    expect(outlineSaveValues({ wordCount: 0, frontmatter: {} }, " 她去码头 "))
      .toEqual({ outline: "她去码头", status: "outlined" });
  });

  it("keeps an existing status and clears an emptied outline", () => {
    expect(outlineSaveValues({ outline: "计划", frontmatter: { status: "draft" } }, ""))
      .toEqual({ outline: null });
  });

  it("does not mark a chapter that already has prose or a summary", () => {
    expect(outlineSaveValues({ wordCount: 120, frontmatter: {} }, "计划")).toEqual({ outline: "计划" });
    expect(outlineSaveValues({ summary: "已发生", wordCount: 0, frontmatter: {} }, "计划")).toEqual({ outline: "计划" });
  });
});

describe("project scaffold", () => {
  it("covers every folder later notes are written into", () => {
    for (const name of ["正文", "人物", "地点", "世界观", "伏笔", "变化", "卷弧", "导出", "附件"]) {
      expect(PROJECT_SUBFOLDERS).toContain(name);
    }
  });
});

describe("folder candidate scan", () => {
  it("counts Markdown directly inside each folder", () => {
    const files = [
      { path: "雾港/正文/第1章.md", parent: { path: "雾港/正文" } },
      { path: "雾港/正文/第2章.md", parent: { path: "雾港/正文" } },
      { path: "雾港/人物/林澈.md", parent: { path: "雾港/人物" } },
      { path: "根.md", parent: { path: "/" } },
    ];
    const repo = new NovelRepository({ vault: { getMarkdownFiles: () => files }, metadataCache: {} } as never);
    expect(repo.folderCandidates()).toEqual(expect.arrayContaining([
      { path: "雾港/正文", markdownCount: 2 },
      { path: "雾港/人物", markdownCount: 1 },
      { path: "", markdownCount: 1 },
    ]));
  });
});
