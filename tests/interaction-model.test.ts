import { describe, expect, it } from "vitest";
import {
  TOOL_TABS,
  closeDecision,
  companionBack,
  companionPage,
  companionTabSelection,
  filterOutlineChapters,
  isCompanionTab,
  isConcurrentModificationMessage,
  isImeComposing,
  isToolTab,
  primaryNavigation,
  resolveCompanionTab,
  resolveOutlineChapterPath,
  resolveToolTab,
  selectionDraft,
  type OutlineSearchable,
} from "../src/ui/interaction-model";

interface TestChapter extends OutlineSearchable {
  id: string;
}

function chapter(overrides: Partial<TestChapter> = {}): TestChapter {
  return {
    id: "chapter-1",
    path: "chapters/001.md",
    title: "第一章",
    ...overrides,
  };
}

describe("interaction navigation", () => {
  it("defines the main tool order", () => {
    expect(TOOL_TABS).toEqual([
      "chapters",
      "write",
      "outline",
      "changes",
      "bible",
      "threads",
      "knowledge",
      "checks",
    ]);
  });

  it("recognizes only valid tool tabs", () => {
    for (const tab of TOOL_TABS) {
      expect(isToolTab(tab)).toBe(true);
    }

    for (const value of ["lookup", "more", "unknown", "", " write ", null, undefined]) {
      expect(isToolTab(value)).toBe(false);
    }
  });

  it("recognizes only valid companion tabs", () => {
    for (const tab of ["write", "lookup", "more"] as const) {
      expect(isCompanionTab(tab)).toBe(true);
    }

    for (const value of ["chapters", "outline", "checks", "", null, undefined]) {
      expect(isCompanionTab(value)).toBe(false);
    }
  });

  it("keeps every main tool available when the sidebar only exposes more", () => {
    const main = primaryNavigation("main");
    expect(main).toEqual([...TOOL_TABS]);
    expect(main).not.toBe(TOOL_TABS);
    for (const tab of TOOL_TABS) {
      expect(main).toContain(tab);
    }

    expect(primaryNavigation("sidebar")).toEqual(["write", "lookup", "more"]);
  });

  it("renders a selected companion tool instead of its parent more grid", () => {
    expect(companionPage("more", "knowledge")).toBe("knowledge");
    expect(companionPage("more", "changes")).toBe("changes");
    expect(companionPage("more")).toBe("more");
    expect(companionPage("write", "knowledge")).toBe("write");
    expect(companionPage("lookup", "knowledge")).toBe("lookup");
    expect(companionPage("write")).toBe("write");
  });

  it("exits a drill-down through primary tabs or the explicit back action", () => {
    expect(companionTabSelection("more")).toEqual({ tab: "more", tool: undefined });
    expect(companionTabSelection("write")).toEqual({ tab: "write", tool: undefined });
    expect(companionTabSelection("lookup")).toEqual({ tab: "lookup", tool: undefined });
    expect(companionBack("more", "knowledge")).toEqual({ tab: "more", tool: undefined });
    expect(companionBack("more")).toEqual({ tab: "more", tool: undefined });
  });

  it("resolves tool tabs with defaults and explicit fallbacks", () => {
    expect(resolveToolTab("outline")).toBe("outline");
    expect(resolveToolTab(null)).toBe("chapters");
    expect(resolveToolTab(undefined)).toBe("chapters");
    expect(resolveToolTab("lookup")).toBe("chapters");
    expect(resolveToolTab("invalid", "checks")).toBe("checks");
    expect(resolveToolTab("more", "bible")).toBe("bible");
  });

  it("resolves companion tabs with defaults and explicit fallbacks", () => {
    expect(resolveCompanionTab("lookup")).toBe("lookup");
    expect(resolveCompanionTab(null)).toBe("write");
    expect(resolveCompanionTab("chapters")).toBe("write");
    expect(resolveCompanionTab(undefined, "more")).toBe("more");
    expect(resolveCompanionTab("invalid", "lookup")).toBe("lookup");
  });
});

describe("resolveOutlineChapterPath", () => {
  const chapters = [
    { path: "chapters/001.md" },
    { path: "chapters/002.md" },
    { path: "chapters/003.md" },
  ];

  it("prefers a valid requested path over the active path", () => {
    expect(resolveOutlineChapterPath("chapters/003.md", "chapters/002.md", chapters)).toBe(
      "chapters/003.md",
    );
  });

  it("falls back to the active path when the requested path is stale or invalid", () => {
    expect(resolveOutlineChapterPath("chapters/deleted.md", "chapters/002.md", chapters)).toBe(
      "chapters/002.md",
    );
    expect(resolveOutlineChapterPath(undefined, "chapters/002.md", chapters)).toBe(
      "chapters/002.md",
    );
    expect(resolveOutlineChapterPath("chapters/002.md", "chapters/003.md", chapters)).toBe(
      "chapters/002.md",
    );
  });

  it("falls back to the first chapter when both requested and active paths are invalid", () => {
    expect(resolveOutlineChapterPath("missing.md", "also-missing.md", chapters)).toBe(
      "chapters/001.md",
    );
    expect(resolveOutlineChapterPath(undefined, undefined, chapters)).toBe("chapters/001.md");
  });

  it("returns undefined for an empty chapter list", () => {
    expect(resolveOutlineChapterPath("requested.md", "active.md", [])).toBeUndefined();
  });
});

describe("filterOutlineChapters", () => {
  const searchCases: Array<{ field: keyof OutlineSearchable; value: string; query: string }> = [
    { field: "title", value: "The Hidden Letter", query: "  LETTER  " },
    { field: "outline", value: "She follows the SIGNAL", query: " signal " },
    { field: "summary", value: "A quiet ARRIVAL changes everything", query: "ARRIVAL" },
    { field: "goal", value: "Find the lost KEY", query: " lost key " },
    { field: "conflict", value: "Trust becomes IMPOSSIBLE", query: "impossible" },
    { field: "outcome", value: "The bridge is BURNED", query: " burned " },
    { field: "hook", value: "A stranger knows her NAME", query: "NAME" },
  ];

  it.each(searchCases)("matches $field case-insensitively after trimming the query", ({
    field,
    value,
    query,
  }) => {
    const target = chapter({ id: "target", [field]: value });
    const other = chapter({ id: "other", title: " unrelated " });

    expect(filterOutlineChapters([other, target], query)).toEqual([target]);
  });

  it("does not search the arc or path as outline text", () => {
    const target = chapter({ arc: "arc-secret", path: "path-secret.md" });

    expect(filterOutlineChapters([target], "arc-secret")).toEqual([]);
    expect(filterOutlineChapters([target], "path-secret")).toEqual([]);
  });

  it("treats a blank query as no text filtering", () => {
    const chapters = [chapter({ id: "one" }), chapter({ id: "two", title: "另一章" })];

    expect(filterOutlineChapters(chapters, "   ")).toEqual(chapters);
  });

  it("includes every arc for undefined and empty arc filters", () => {
    const none = chapter({ id: "none", arc: undefined });
    const empty = chapter({ id: "empty", arc: "" });
    const normal = chapter({ id: "normal", arc: "arc/a" });
    const chapters = [none, empty, normal];

    expect(filterOutlineChapters(chapters, "")).toEqual(chapters);
    expect(filterOutlineChapters(chapters, "", undefined)).toEqual(chapters);
    expect(filterOutlineChapters(chapters, "", "")).toEqual(chapters);
  });

  it("filters chapters without an arc using __none__", () => {
    const none = chapter({ id: "none", arc: undefined });
    const empty = chapter({ id: "empty", arc: "" });
    const normal = chapter({ id: "normal", arc: "arc/a" });

    expect(filterOutlineChapters([none, empty, normal], "", "__none__")).toEqual([none, empty]);
  });

  it("filters missing and ambiguous arc references using __missing__", () => {
    const missing = chapter({ id: "missing", arc: "missing:deleted-arc" });
    const emptyReference = chapter({ id: "empty-reference", arc: "missing:" });
    const ambiguous = chapter({ id: "ambiguous", arc: "ambiguous:same-name" });
    const normal = chapter({ id: "normal", arc: "arc/a" });
    const malformed = chapter({ id: "malformed", arc: "missing-without-colon" });

    expect(
      filterOutlineChapters([missing, emptyReference, ambiguous, normal, malformed], "", "__missing__"),
    ).toEqual([missing, emptyReference, ambiguous]);
  });

  it("matches a normal arc path exactly rather than by prefix", () => {
    const exact = chapter({ id: "exact", arc: "arc/a" });
    const child = chapter({ id: "child", arc: "arc/a/sub" });
    const other = chapter({ id: "other", arc: "arc/b" });

    expect(filterOutlineChapters([exact, child, other], "", "arc/a")).toEqual([exact]);
  });

  it("combines query and arc filters without modifying the input", () => {
    const matching = chapter({
      id: "matching",
      title: "雾港来信",
      summary: "她在夜里读到 SIGNAL",
      arc: "arc/a",
    });
    const wrongArc = chapter({ id: "wrong-arc", title: "SIGNAL", arc: "arc/b" });
    const wrongText = chapter({ id: "wrong-text", title: "其他", arc: "arc/a" });
    const chapters = [matching, wrongArc, wrongText];
    const snapshot = chapters.map((item) => ({ ...item }));

    const result = filterOutlineChapters(chapters, " signal ", "arc/a");

    expect(result).toEqual([matching]);
    expect(result).not.toBe(chapters);
    expect(chapters).toEqual(snapshot);
  });
});

describe("closeDecision", () => {
  it.each([
    { dirty: false, saving: false, expected: "allow" },
    { dirty: true, saving: false, expected: "confirm" },
    { dirty: false, saving: true, expected: "block" },
    { dirty: true, saving: true, expected: "block" },
  ] as const)("returns $expected for dirty=$dirty and saving=$saving", ({
    dirty,
    saving,
    expected,
  }) => {
    expect(closeDecision(dirty, saving)).toBe(expected);
  });
});

describe("isImeComposing", () => {
  it("checks the exact isComposing flag", () => {
    expect(isImeComposing({ isComposing: true })).toBe(true);
    expect(isImeComposing({ isComposing: false })).toBe(false);
    expect(isImeComposing({})).toBe(false);
    expect(isImeComposing({ isComposing: true, key: "Enter" })).toBe(true);
  });
});

describe("selectionDraft", () => {
  it("returns null for null, undefined, and blank selections", () => {
    expect(selectionDraft(null)).toBeNull();
    expect(selectionDraft(undefined)).toBeNull();
    expect(selectionDraft("")).toBeNull();
    expect(selectionDraft(" \t\r\n  ")).toBeNull();
  });

  it("preserves multiline evidence exactly while deriving a clean first non-empty line", () => {
    const selection = "\r\n  第一章\t雾港   夜灯  \n第二段 原文\n  第三段\n";
    const draft = selectionDraft(selection);

    expect(draft).not.toBeNull();
    expect(draft?.evidence).toBe(selection);
    expect(draft?.suggestedName).toBe("第一章 雾港 夜灯");
  });

  it("trims the first line and limits the suggested name to 80 characters without an ellipsis", () => {
    const firstLine = "  " + "字".repeat(90) + "  ";
    const selection = `${firstLine}\n第二行不应出现`;
    const draft = selectionDraft(selection);

    expect(draft?.evidence).toBe(selection);
    expect(draft?.suggestedName).toBe("字".repeat(80));
    expect(draft?.suggestedName).toHaveLength(80);
    expect(draft?.suggestedName.endsWith("…")).toBe(false);
  });
});

describe("isConcurrentModificationMessage", () => {
  it.each([
    "《第一章》在读取后被修改。请刷新工作台，再执行操作。",
    "《第二章》已在外部修改；为避免覆盖，已取消编号写入。",
    "读取期间文件发生变化；为避免把旧内容用于写入保护，已要求重新刷新。",
  ])("recognizes %s", (message) => {
    expect(isConcurrentModificationMessage(message)).toBe(true);
  });

  it("does not classify unrelated errors as concurrent modifications", () => {
    expect(isConcurrentModificationMessage("文件不存在")).toBe(false);
    expect(isConcurrentModificationMessage("保存成功")).toBe(false);
    expect(isConcurrentModificationMessage("")).toBe(false);
  });
});
