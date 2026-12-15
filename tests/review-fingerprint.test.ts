import { describe, expect, it } from "vitest";
import {
  REVIEW_FINGERPRINT_VERSION,
  createReviewReceipt,
  evaluateReviewReceipt,
  hashReviewBody,
  hashReviewFields,
  normalizeReviewReceiptsWithDiagnostics,
  reviewBodyFromRaw,
  type ReviewNote,
  type ReviewReceipt,
} from "../src/domain/review-fingerprint";

const chapterRaw = "---\ntype: chapter\nsummary: 旧摘要\noutline: 旧章纲\n---\n正文第一段。\r\n第二段。\r\n";
const chapter: ReviewNote = {
  path: "书/正文/第一章.md",
  status: "draft",
  summary: "旧摘要",
  outline: "旧章纲",
  frontmatter: { type: "chapter", summary: "旧摘要", outline: "旧章纲" },
  body: chapterRaw,
};

const change: ReviewNote = {
  path: "书/变化/决定.md",
  title: "决定",
  status: "actual",
  chapter: "书/正文/第一章.md",
  evidence: "旧证据",
  characters: ["书/人物/林澈.md", "书/人物/阿照.md"],
  choice: "交出旧册",
  action: "走向灯塔",
  after: "双方沉默",
  prior: ["书/变化/A.md", "书/变化/B.md"],
  options: "计划选项",
  plan: "计划内容",
  frontmatter: {
    status: "actual", chapter: "[[第一章]]", evidence: "旧证据",
    characters: ["[[林澈]]", "[[阿照]]"], choice: "交出旧册", action: "走向灯塔",
    after: "双方沉默", prior: ["[[A]]", "[[B]]"], options: "计划选项", plan: "计划内容",
  },
  relationOrigins: {
    chapter: [{ raw: "[[第一章]]", resolved: "书/正文/第一章.md" }],
    characters: [
      { raw: "[[阿照]]", resolved: "书/人物/阿照.md" },
      { raw: "[[林澈]]", resolved: "书/人物/林澈.md" },
    ],
    prior: [
      { raw: "[[B]]", resolved: "书/变化/B.md" },
      { raw: "[[A]]", resolved: "书/变化/A.md" },
    ],
  },
};

function bodySource(raw = chapterRaw) {
  return { path: "书/正文/第一章.md", raw };
}

describe("FR-27 字段与正文指纹", () => {
  it("只纳入摘要；计划字段、YAML 排版和正文变化不影响 fieldsHash", () => {
    const before = hashReviewFields("chapter-summary", chapter);
    const changedPlan = {
      ...chapter,
      outline: "新章纲",
      status: "final",
      frontmatter: { ...chapter.frontmatter, outline: "新章纲", status: "final", extra: 1 },
    };
    expect(hashReviewFields("chapter-summary", changedPlan)).toBe(before);
    expect(hashReviewFields("chapter-summary", { ...chapter, summary: "  旧摘要\n" })).toBe(before);
    expect(hashReviewFields("chapter-summary", { ...chapter, summary: "新摘要" })).not.toBe(before);
  });

  it("人物只纳入 state/status，valid_as_of 与欲望等不参与", () => {
    const entity: ReviewNote = {
      path: "书/人物/林澈.md", state: "仍在港内", status: "active",
      frontmatter: { state: "仍在港内", status: "active", desire: "找到旧册", valid_as_of: "2026-01-01" },
    };
    const hash = hashReviewFields("entity-state", entity);
    expect(hashReviewFields("entity-state", {
      ...entity,
      desire: "离开港口",
      frontmatter: { ...entity.frontmatter, desire: "离开港口", valid_as_of: "2026-02-02", aliases: ["阿澈"] },
    })).toBe(hash);
    expect(hashReviewFields("entity-state", { ...entity, status: "missing" })).not.toBe(hash);
  });

  it("变化排除 options/plan；关系无序且等价链接写法不变，实际增删会变化", () => {
    const hash = hashReviewFields("change-actual", change);
    const planOnly = {
      ...change,
      options: "新选项",
      plan: "新计划",
      frontmatter: { ...change.frontmatter, options: "新选项", plan: "新计划" },
    };
    expect(hashReviewFields("change-actual", planOnly)).toBe(hash);
    const reordered = {
      ...change,
      relationOrigins: {
        ...change.relationOrigins,
        characters: [...change.relationOrigins!.characters!].reverse().map((item) => ({ ...item, raw: `[[${item.resolved?.split("/").pop()}||显示名]]` })),
        prior: [...change.relationOrigins!.prior!].reverse(),
      },
    };
    expect(hashReviewFields("change-actual", reordered)).toBe(hash);
    expect(hashReviewFields("change-actual", { ...change, after: "新后果" })).not.toBe(hash);
    expect(hashReviewFields("change-actual", {
      ...change,
      relationOrigins: {
        ...change.relationOrigins,
        characters: [...change.relationOrigins!.characters!, { raw: "[[新人]]", resolved: "书/人物/新人.md" }],
      },
    })).not.toBe(hash);
  });

  it("正文指纹忽略 CRLF，只取 YAML 后正文；无效 YAML 不签发 body", () => {
    const lf = chapterRaw.replace(/\r\n/g, "\n");
    expect(hashReviewBody(chapterRaw)).toBe(hashReviewBody(lf));
    expect(hashReviewBody(chapterRaw)).not.toBe(hashReviewBody("---\nsummary: 旧摘要\n---\n正文第一段。\n第二段！\n"));
    expect(reviewBodyFromRaw("---\nsummary: [broken\n---\n正文").ok).toBe(false);
    expect(hashReviewBody("---\nsummary: [broken\n---\n正文")).toBeUndefined();
    expect(reviewBodyFromRaw("没有 YAML 的正文").ok).toBe(true);
  });
});

describe("FR-27 五态与 L30 往返回执", () => {
  it("fields-and-body 当前；字段与正文同时变化时两个原因并列", () => {
    const receipt = createReviewReceipt({
      kind: "chapter-summary", note: chapter, mode: "fields-and-body",
      reviewedAt: "2026-12-15T10:00:00.000Z", fileCreatedTime: 100,
      bodySources: [{ path: bodySource().path, bodySha256: hashReviewBody(chapterRaw)! }],
    });
    expect(evaluateReviewReceipt({
      kind: "chapter-summary", notePath: chapter.path, note: chapter, receipt,
      currentFileCreatedTime: 100, sources: [bodySource()],
    }).status).toBe("current");

    const changed = { ...chapter, summary: "新摘要", frontmatter: { ...chapter.frontmatter, summary: "新摘要" } };
    const result = evaluateReviewReceipt({
      kind: "chapter-summary", notePath: chapter.path, note: changed, receipt,
      sources: [bodySource("---\ntype: chapter\nsummary: 新摘要\n---\n正文已改。\n")],
    });
    expect(result.fieldsChanged).toBe(true);
    expect(result.bodyChanged).toBe(true);
    expect(result.status).toBe("fields-changed");
    expect(result.reasons).toEqual(expect.arrayContaining(["fields", "body"]));
  });

  it("来源缺失/无效 YAML 是 source-unavailable，fields-only 不补做正文结论", () => {
    const bodyReceipt = createReviewReceipt({
      kind: "chapter-summary", note: chapter, mode: "fields-and-body",
      bodySources: [{ path: bodySource().path, bodySha256: hashReviewBody(chapterRaw)! }],
    });
    const unavailable = evaluateReviewReceipt({
      kind: "chapter-summary", notePath: chapter.path, note: chapter, receipt: bodyReceipt, sources: [],
    });
    expect(unavailable.status).toBe("source-unavailable");
    expect(unavailable.sourceUnavailable).toBe(true);

    const fieldsReceipt = createReviewReceipt({ kind: "chapter-summary", note: chapter, mode: "fields-only" });
    const fieldsOnly = evaluateReviewReceipt({
      kind: "chapter-summary", notePath: chapter.path, note: chapter, receipt: fieldsReceipt, sources: [],
    });
    expect(fieldsOnly.status).toBe("current");
    expect(fieldsOnly.bodyChanged).toBe(false);
  });

  it("L30：actual→planned 隐藏且保留；改回 actual 恢复原时间/模式/来源，不生成新回执", () => {
    const receipt = createReviewReceipt({
      kind: "change-actual", note: change, mode: "fields-and-body",
      reviewedAt: "2026-12-15T08:00:00.000Z", fileCreatedTime: 50,
      bodySources: [{ path: bodySource().path, bodySha256: hashReviewBody(chapterRaw)! }],
    });
    const planned = {
      ...change, status: "planned",
      frontmatter: { ...change.frontmatter, status: "planned", options: "往返时改计划" },
    };
    const hidden = evaluateReviewReceipt({
      kind: "change-actual", notePath: change.path, note: planned, receipt,
      currentFileCreatedTime: 51, sources: [bodySource()],
    });
    expect(hidden.visible).toBe(false);
    expect(hidden.status).toBe("planned");

    const restored = {
      ...change,
      frontmatter: { ...change.frontmatter, status: "actual", options: "最终计划可不同" },
    };
    const result = evaluateReviewReceipt({
      kind: "change-actual", notePath: change.path, note: restored, receipt,
      currentFileCreatedTime: 50, sources: [bodySource()],
    });
    expect(result.status).toBe("current");
    expect(result.receipt).toBe(receipt);
    expect(result.receipt?.reviewedAt).toBe("2026-12-15T08:00:00.000Z");
    expect(result.receipt?.mode).toBe("fields-and-body");
    expect(result.receipt?.bodySources).toHaveLength(1);
  });

  it("L30 字段未恢复、正文未恢复、最终无内容分别失败", () => {
    const receipt = createReviewReceipt({
      kind: "change-actual", note: change, mode: "fields-and-body",
      bodySources: [{ path: bodySource().path, bodySha256: hashReviewBody(chapterRaw)! }],
    });
    const changedField = { ...change, choice: "新选择", frontmatter: { ...change.frontmatter, choice: "新选择" } };
    expect(evaluateReviewReceipt({
      kind: "change-actual", notePath: change.path, note: changedField, receipt, sources: [bodySource()],
    }).fieldsChanged).toBe(true);

    expect(evaluateReviewReceipt({
      kind: "change-actual", notePath: change.path, note: change, receipt,
      sources: [bodySource(chapterRaw.replace("第二段", "改后"))],
    }).bodyChanged).toBe(true);

    const emptied = {
      ...change, choice: null, action: null, after: null, inaction: null, consequence: null,
      frontmatter: { ...change.frontmatter, choice: null, action: null, after: null, inaction: null, consequence: null },
    };
    const empty = evaluateReviewReceipt({
      kind: "change-actual", notePath: change.path, note: emptied, receipt, sources: [bodySource()],
    });
    expect(empty.emptyContent).toBe(true);
    expect(empty.fieldsChanged).toBe(true);
    expect(() => createReviewReceipt({ kind: "change-actual", note: emptied, mode: "fields-only" })).toThrow();
  });

  it("ctime 仅双方有限且不同才判替换；任一方缺失继续按哈希", () => {
    const receipt = createReviewReceipt({ kind: "entity-state", note: { path: "e", state: "a" }, mode: "fields-only", fileCreatedTime: 10 });
    const note = { path: "e", state: "a" };
    expect(evaluateReviewReceipt({ kind: "entity-state", notePath: "e", note, receipt, currentFileCreatedTime: 11 }).status).toBe("identity-mismatch");
    expect(evaluateReviewReceipt({ kind: "entity-state", notePath: "e", note, receipt, currentFileCreatedTime: undefined }).status).toBe("current");
    const legacy = { ...receipt, fileCreatedTime: undefined } as ReviewReceipt;
    expect(evaluateReviewReceipt({ kind: "entity-state", notePath: "e", note, receipt: legacy, currentFileCreatedTime: 11 }).status).toBe("current");
    expect(evaluateReviewReceipt({ kind: "entity-state", notePath: "e", note, receipt, currentFileCreatedTime: Number.NaN }).status).toBe("current");
  });

  it("不支持的算法与目标不可用不会误报当前", () => {
    const receipt = createReviewReceipt({ kind: "entity-state", note: { path: "e", state: "a" }, mode: "fields-only" });
    expect(evaluateReviewReceipt({
      kind: "entity-state", notePath: "e", note: { path: "e", state: "a" },
      receipt: { ...receipt, fingerprintVersion: REVIEW_FINGERPRINT_VERSION + 1 },
    }).status).toBe("unsupported-version");
    expect(evaluateReviewReceipt({
      kind: "entity-state", notePath: "e", note: { path: "e", state: "a" }, receipt, targetAvailable: false,
    }).status).toBe("target-unavailable");
  });
});

describe("FR-27 回执损坏容错", () => {
  const valid = createReviewReceipt({ kind: "entity-state", note: { path: "e", state: "a" }, mode: "fields-only" });
  const raw = {
    书: {
      items: {
        "e.md": valid,
        "bad.md": { ...valid, fieldsHash: "plain-text" },
        "future.md": { ...valid, fingerprintVersion: 99 },
        "unknown.md": { ...valid, kind: "unknown" },
      },
    },
  };

  it("隔离单条坏项，保留未来算法版本供状态层提示，不崩溃", () => {
    const result = normalizeReviewReceiptsWithDiagnostics(raw);
    expect(result.discardedItems).toBe(2);
    expect(Object.keys(result.projects.书.items).sort()).toEqual(["e.md", "future.md"]);
    expect(result.projects.书.items["future.md"].fingerprintVersion).toBe(99);
  });

  it("非对象项目单独丢弃，合法项目保留", () => {
    const result = normalizeReviewReceiptsWithDiagnostics({ good: { items: { "e.md": valid } }, bad: [] });
    expect(result.discardedProjects).toBe(1);
    expect(result.projects.good.items["e.md"]).toEqual(valid);
  });
});
