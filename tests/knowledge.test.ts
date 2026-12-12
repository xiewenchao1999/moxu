import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  analyzeKnowledge,
  defaultRules,
  defaultVocabulary,
  previewRuleReplay,
} from "../src/knowledge/rules";
import { renderKnowledgeIndexJson, renderKnowledgeIndexMarkdown } from "../src/knowledge/agent";
import { buildChapterContextMarkdown } from "../src/knowledge/context";
import type { KnowledgeFile, ReviewDecision, DestinationRule } from "../src/knowledge/types";
import type { ChapterRecord, EntityRecord, ForeshadowRecord, ArcRecord } from "../src/domain/types";
import type { ChangeRecord } from "../src/domain/changes";

function file(path: string, raw = "", extra: Partial<KnowledgeFile> = {}): KnowledgeFile {
  return {
    path,
    raw,
    sha256: createHash("sha256").update(raw).digest("hex"),
    size: Buffer.byteLength(raw),
    frontmatter: {},
    links: [],
    ...extra,
  };
}

function analyze(files: KnowledgeFile[], decisions: ReviewDecision[] = []) {
  return analyzeKnowledge(files, {
    rules: defaultRules(),
    vocabulary: defaultVocabulary(),
    decisions,
    inboxDays: 7,
  });
}

describe("knowledge lifecycle and destination rules", () => {
  it("excludes system, template, archive-generated and plugin directories from active coverage", () => {
    const result = analyze([
      file("_模板/人物.md"),
      file("_moxu/index.md"),
      file(".obsidian/app.json"),
      file("导出/手稿.md"),
      file("_归档/旧书/人物.md"),
    ]);
    expect(result.metrics.active).toBe(0);
    expect(result.notes.every((note) => note.state === "excluded" || note.state === "archived")).toBe(true);
  });

  it("leaves an unclassifiable inbox note for review instead of guessing", () => {
    const result = analyze([file("Inbox/随意笔记.md", "# 标题\n\n没有可识别信号。")]);
    const note = result.notes[0];
    expect(note.state).toBe("needs-review");
    expect(note.target).toBeUndefined();
    expect(note.reasons).toContain("unclassified");
  });

  it("routes an English character in an inbox to the detected book character folder", () => {
    const result = analyze([
      file("书/00-设定/世界观.md"),
      file("书/01-大纲/总纲.md"),
      file("Inbox/林澈.md", "---\ntype: character\n---\n", { frontmatter: { type: "character" } }),
    ]);
    const note = result.notes.find((item) => item.path === "Inbox/林澈.md")!;
    expect(note.kind).toBe("character");
    expect(note.target).toBe("书/00-设定/人物");
    expect(note.ruleId).toBe("english-character");
    expect(note.ruleVersion).toBe(1);
  });

  it("traces the selected external rule, not a higher-priority rule for the current folder", () => {
    const rules = defaultRules();
    const character = rules.find((rule) => rule.id === "english-character")!;
    const result = analyzeKnowledge([
      file("书/00-设定/世界观.md"),
      file("书/01-大纲/总纲.md"),
      file("书/00-设定/人物/林澈.md", "---\ntype: character\n---\n", { frontmatter: { type: "character" } }),
    ], {
      rules: [
        { ...character, id: "current-folder-rule", version: 4, priority: 1000, confidence: 0.99, target: "书/00-设定/人物" },
        { ...character, id: "external-rule", version: 7, priority: 900, confidence: 0.42, target: "别处/人物", allowMove: false },
        ...rules,
      ],
      vocabulary: defaultVocabulary(),
      decisions: [],
      inboxDays: 7,
    });
    const note = result.notes.find((item) => item.path === "书/00-设定/人物/林澈.md")!;
    expect(note.target).toBe("别处/人物");
    expect(note.ruleId).toBe("external-rule");
    expect(note.ruleVersion).toBe(7);
    expect(note.confidence).toBe(0.42);
    expect(note.moveBlocked).toBe("allowMove");
  });

  it("recognizes a Chinese scene card by 所属章 and keeps attachments out of prose folders", () => {
    const result = analyze([
      file("书/00-设定/世界观.md"),
      file("书/01-大纲/总纲.md"),
      file("收集/SC0001-码头.md", "---\n所属章: \"[[第0001章]]\"\n地点: 码头\n---\n", {
        frontmatter: { 所属章: "[[第0001章]]", 地点: "码头" },
      }),
      file("收集/地图.png", "", { isAttachment: true, extension: "png" }),
    ]);
    const scene = result.notes.find((item) => item.path.includes("SC0001"))!;
    const attachment = result.notes.find((item) => item.path.endsWith(".png"))!;
    expect(scene.kind).toBe("scene");
    expect(scene.target).toBe("书/02-正文/场景");
    expect(attachment.target).toBe("书/附件");
    expect(attachment.target).not.toContain("正文");
  });

  it("does not suggest moving a note already in its destination or treat an arbitrary type:project note as an index", () => {
    const result = analyze([
      file("书/人物/林澈.md", "---\ntype: character\n---\n", { frontmatter: { type: "character" } }),
      file("旧稿/旧稿.md", "---\ntype: project\n---\n", { frontmatter: { type: "project" } }),
    ]);
    expect(result.notes[0].target).toBeUndefined();
    expect(result.projects).toHaveLength(0);
  });

  it("surfaces conflicting destinations and does not silently pick by priority", () => {
    const rules: DestinationRule[] = [
      ...defaultRules(),
      {
        id: "conflict-a", version: 1, enabled: true, priority: 90, confidence: 0.9,
        when: { kinds: ["reference"] }, target: "知识库/A", allowMove: false,
      },
      {
        id: "conflict-b", version: 1, enabled: true, priority: 80, confidence: 0.8,
        when: { kinds: ["reference"] }, target: "知识库/B", allowMove: false,
      },
    ];
    const result = analyzeKnowledge([file("Inbox/资料.md", "---\ntype: source\n---\n", { frontmatter: { type: "source" } })], {
      rules, vocabulary: defaultVocabulary(), decisions: [], inboxDays: 7,
    });
    const note = result.notes[0];
    expect(note.state).toBe("needs-review");
    expect(note.target).toBeUndefined();
    expect(note.reasons).toContain("rule-conflict");
    expect(note.candidates?.map((candidate) => candidate.target)).toEqual(expect.arrayContaining(["知识库/A", "知识库/B"]));
  });

  it("lets later append-only author decisions override rules without deleting history", () => {
    const path = "Inbox/林澈.md";
    const decisions: ReviewDecision[] = [
      { action: "dismiss", path },
      { action: "restore", path },
      { action: "route", path, target: "书/00-设定/人物" },
    ];
    const dismissed = analyze([file(path)], decisions.slice(0, 1));
    const restored = analyze([file(path)], decisions.slice(0, 2));
    const routed = analyze([file(path)], decisions);
    expect(dismissed.notes[0].state).toBe("ignored");
    expect(restored.notes[0].state).toBe("needs-review");
    expect(routed.notes[0].state).toBe("filed");
    expect(routed.notes[0].target).toBe("书/00-设定/人物");
    expect(routed.notes[0]).toMatchObject({ ruleId: "author:route", confidenceScope: "author-decision", confidence: 1 });
    const restoredAfterRoute = analyze([file(path)], [
      decisions[2], { action: "restore", path },
    ]);
    expect(restoredAfterRoute.notes[0].state).toBe("needs-review");
    expect(restoredAfterRoute.notes[0].target).toBeUndefined();
    const restoredAfterArchive = analyze([file(path)], [
      { action: "archive", path }, { action: "restore", path },
    ]);
    expect(restoredAfterArchive.notes[0].state).toBe("needs-review");
    const movedPath = "书/00-设定/人物/林澈.md";
    const restoredAfterMove = analyze([file(movedPath)], [
      { action: "route", path, newPath: movedPath, target: "书/00-设定/人物" },
      { action: "restore", path: movedPath },
    ]);
    expect(restoredAfterMove.notes[0].state).toBe("needs-review");
    const dismissedAfterMove = analyze([file(movedPath)], [
      { action: "route", path, newPath: movedPath, target: "书/00-设定/人物" },
      { action: "dismiss", path: movedPath },
    ]);
    expect(dismissedAfterMove.notes[0].state).toBe("ignored");
  });

  it("marks sync conflicts and invalid YAML as needing review", () => {
    const result = analyze([
      file("Inbox/冲突 (conflicted copy 2026).md", "", { reasons: ["sync-conflict"] }),
      file("Inbox/坏文件.md", "", { parseError: "YAML 无法解析" }),
    ]);
    expect(result.notes.map((note) => note.state)).toEqual(["needs-review", "needs-review"]);
    expect(result.notes[0].reasons).toContain("sync-conflict");
    expect(result.notes[1].reasons).toContain("invalid-yaml");
  });

  it("applies route decisions through newPath and excludes archived/template metrics", () => {
    const movedPath = "书/00-设定/人物/林澈.md";
    const result = analyze([
      file(movedPath, "---\ntype: character\n---\n", { frontmatter: { type: "character" } }),
      file("_模板/坏例子.md", "---\n状态: 乱写\n---\n[[不存在]]", {
        frontmatter: { 状态: "乱写" }, links: [{ raw: "不存在", unresolved: true }],
      }),
    ], [{ action: "route", path: "Inbox/林澈.md", newPath: movedPath, target: "书/00-设定/人物" }]);
    const moved = result.notes.find((note) => note.path === movedPath)!;
    expect(moved.state).toBe("filed");
    expect(moved.target).toBeUndefined();
    expect(moved.reasons).toContain("author-route");
    expect(result.metrics.unresolvedLinks).toBe(0);
    expect(result.metrics.vocabularyViolations).toBe(0);
  });

  it("does not let an author route freeze later linked/used state transitions", () => {
    const target = "书/00-设定/人物/林澈.md";
    const chapter = "书/02-正文/第1章.md";
    const route: ReviewDecision = { action: "route", path: "Inbox/林澈.md", newPath: target, target: "书/00-设定/人物" };
    const person = file(target, "---\ntype: character\n---\n", { frontmatter: { type: "character" } });
    const linked = analyze([person], [route]);
    expect(linked.notes[0].state).toBe("filed");
    expect(linked.notes[0].target).toBeUndefined();
    const used = analyze([
      person,
      file(chapter, "[[林澈]]", { links: [{ raw: "林澈", target }] }),
    ], [route]);
    expect(used.notes.find((note) => note.path === target)?.state).toBe("used");
    expect(used.notes.find((note) => note.path === target)?.reasons).toContain("author-route");
    const sourceArchived = analyze([
      person,
      file(chapter, "[[林澈]]", { links: [{ raw: "林澈", target }] }),
    ], [route, { action: "archive", path: chapter }]);
    const archivedTarget = sourceArchived.notes.find((note) => note.path === target);
    expect(archivedTarget?.state).toBe("filed");
    expect(archivedTarget?.linkedFrom).toContain(chapter);
  });

  it("excludes ignored and archived sources from current usage but keeps audit backlinks", () => {
    const target = "书/00-设定/人物/林澈.md";
    const chapter = "书/02-正文/第1章.md";
    const person = file(target, "---\ntype: character\n---\n", { frontmatter: { type: "character" } });
    const source = file(chapter, "[[林澈]]", { links: [{ raw: "林澈", target }] });
    const ignored = analyze([person, source], [{ action: "dismiss", path: chapter }]);
    expect(ignored.notes.find((note) => note.path === target)?.state).toBe("filed");
    expect(ignored.notes.find((note) => note.path === target)?.linkedFrom).toContain(chapter);
    // Both the target and the now-inactive chapter itself lack active inbound links.
    expect(ignored.metrics.orphans).toBe(2);
    const restored = analyze([person, source], [
      { action: "dismiss", path: chapter }, { action: "restore", path: chapter },
    ]);
    expect(restored.notes.find((note) => note.path === target)?.state).toBe("used");
  });

  it("keeps physical archive notes archived even after a path-local restore", () => {
    const path = "_归档/旧书/人物.md";
    const result = analyze([file(path)], [{ action: "restore", path }]);
    expect(result.notes[0].state).toBe("archived");
    expect(result.notes[0].reasons).toContain("archive-path");
    expect(result.metrics.active).toBe(0);
  });

  it("recognizes canonical English scene, outline and world types", () => {
    const result = analyzeKnowledge([
      file("未定目录/场景.md", "---\ntype: scene\n---\n", { frontmatter: { type: "scene" } }),
      file("未定目录/规则.md", "---\ntype: world\n---\n", { frontmatter: { type: "world" } }),
    ], { rules: defaultRules(), vocabulary: defaultVocabulary(), decisions: [], inboxDays: 7 });
    expect(result.notes.map((note) => note.kind)).toEqual(["scene", "world"]);
  });

  it("accepts English chapter-outline evidence without Chinese-only false missing fields", () => {
    const result = analyze([file("书/01-大纲/章纲/第1章.md", "---\ntype: chapter-outline\norder: 1\nstatus: outlined\n---\n", {
      frontmatter: { type: "chapter-outline", order: 1, status: "outlined" },
    })]);
    expect(result.metrics.missingPropertyValues).toBe(0);
  });

  it("excludes author-archived duplicates from duplicate metrics", () => {
    const first = "书/人物/林澈.md";
    const second = "另一本书/人物/林澈.md";
    const result = analyze([file(first), file(second)], [
      { action: "archive", path: second },
    ]);
    expect(result.metrics.duplicateBasenames).toBe(0);
    expect(result.notes.find((note) => note.path === first)?.duplicateBasename).toBe(false);
  });

  it("does not require directory guide notes to carry chapter properties", () => {
    const result = analyze([
      file("书/01-大纲/章纲/说明.md", "# 说明\n\n本文件只是目录说明，不要加属性。"),
      file("书/00-设定/人物.md", "---\n定位: 主角\n---\n# 人物\n\n这是人物索引，不是普通说明。", { frontmatter: { 定位: "主角" } }),
    ]);
    const guide = result.notes.find((note) => note.path.endsWith("章纲/说明.md"))!;
    const character = result.notes.find((note) => note.path.endsWith("人物.md"))!;
    expect(guide.kind).toBe("system");
    expect(["filed", "linked", "used"]).toContain(guide.state);
    expect(result.metrics.missingPropertyValues).toBe(0);
    expect(character.kind).toBe("character");
  });

  it("builds deterministic metrics for links, duplicates, missing properties and vocabulary", () => {
    const result = analyze([
      file("书/01-大纲/章纲/第0001章-开端.md", "---\n章: 1\n状态: 待写\n---\n", {
        frontmatter: { 章: 1, 状态: "待写" },
        links: [{ raw: "[[缺失]]", unresolved: true }],
      }),
      file("书/01-大纲/章纲/第0002章-延续.md", "---\n章: 2\n状态: 乱写\n---\n", {
        frontmatter: { 章: 2, 状态: "乱写" },
      }),
      file("书/00-设定/人物/林澈.md", "---\n定位: 主角\n---\n", {
        frontmatter: { 定位: "主角" },
        links: [{ raw: "[[第0001章-开端]]", target: "书/01-大纲/章纲/第0001章-开端.md" }],
      }),
      file("书/00-设定/人物/林澈2.md"),
    ]);
    expect(result.metrics.unresolvedLinks).toBe(1);
    expect(result.metrics.vocabularyViolations).toBeGreaterThan(0);
    expect(result.metrics.duplicateBasenames).toBe(0);
    expect(result.metrics.missingPropertyValues).toBeGreaterThan(0);
    expect(result.metrics.orphans).toBeGreaterThan(0);
    expect(result.metrics.destinationCoverage).toBeGreaterThanOrEqual(0);
  });

  it("previews rule replay by comparing old and new targets per path", () => {
    const files = [
      file("书/00-设定/世界观.md"),
      file("书/01-大纲/总纲.md"),
      file("Inbox/林澈.md", "---\ntype: character\n---\n", { frontmatter: { type: "character" } }),
    ];
    const before = defaultRules();
    const after = before.map((rule) => rule.id === "english-character" ? { ...rule, target: "另一个/人物" } : rule);
    const diff = previewRuleReplay(files, before, after);
    expect(diff).toHaveLength(1);
    expect(diff[0]).toMatchObject({ path: "Inbox/林澈.md", before: "书/00-设定/人物" });
    expect(diff[0].after).toBe("另一个/人物");
  });

  it("applies author decisions in rule replay instead of showing suppressed target changes", () => {
    const files = [file("Inbox/林澈.md", "---\ntype: character\n---\n", { frontmatter: { type: "character" } })];
    const before = defaultRules();
    const after = before.map((rule) => rule.id === "english-character" ? { ...rule, target: "另一个/人物" } : rule);
    const decisions = [{ action: "dismiss" as const, path: "Inbox/林澈.md" }];
    expect(previewRuleReplay(files, before, after, defaultVocabulary(), decisions)).toHaveLength(0);
    const movedPath = "书/00-设定/人物/林澈.md";
    const movedFiles = [file(movedPath, "---\ntype: character\n---\n", { frontmatter: { type: "character" } })];
    const routed = [{ action: "route" as const, path: "Inbox/林澈.md", newPath: movedPath, target: "书/00-设定/人物" }];
    const routedDiff = previewRuleReplay(movedFiles, before, after, defaultVocabulary(), routed);
    expect(routedDiff).toHaveLength(0);
  });

  it("reports duplicate aliases and alias/basename collisions without renaming notes", () => {
    const result = analyze([
      file("书/人物/林澈.md", "---\ntype: character\naliases: [阿澈]\n---\n", {
        frontmatter: { type: "character", aliases: ["阿澈"] },
      }),
      file("书/人物/林澈2.md", "---\ntype: character\naliases: [阿澈]\n---\n", {
        frontmatter: { type: "character", aliases: ["阿澈"] },
      }),
      file("书/人物/阿澈.md", "---\ntype: character\n---\n", { frontmatter: { type: "character" } }),
    ]);
    expect(result.metrics.aliasConflicts).toBeGreaterThan(0);
    expect(result.notes.filter((note) => note.reasons.includes("alias-conflict"))).toHaveLength(3);
    expect(result.notes.map((note) => note.path)).toEqual(expect.arrayContaining(["书/人物/林澈.md", "书/人物/林澈2.md", "书/人物/阿澈.md"]));
  });

  it("reports inconsistent property types and invalid authority values with next actions", () => {
    const result = analyze([
      file("书/正文/第1章.md", "---\norder: \"10\"\ncharacters: 林澈\nauthor: robot\nvalid_as_of: yesterday\n---\n", {
        frontmatter: { order: "10", characters: "林澈", author: "robot", valid_as_of: "yesterday" },
      }),
    ]);
    expect(result.metrics.propertyTypeErrors).toBeGreaterThanOrEqual(2);
    expect(result.metrics.vocabularyViolations).toBeGreaterThanOrEqual(1);
    const note = result.notes[0];
    expect(note.propertyIssues?.join(" ")).toContain("order");
    expect(note.propertyIssues?.join(" ")).toContain("characters");
    expect(note.keyFields).toMatchObject({ order: "10", author: "robot" });
  });

  it("accepts a custom chapter status from the shared vocabulary without duplicate whitelist drift", () => {
    const vocabulary = defaultVocabulary();
    vocabulary.states.chapter = [...vocabulary.states.chapter, "custom-review"];
    const custom = file("书/正文/第1章.md", "---\ntype: chapter\nstatus: custom-review\n---\n正文", {
      frontmatter: { type: "chapter", status: "custom-review" },
    });
    const invalid = file("书/正文/第2章.md", "---\ntype: chapter\nstatus: not-registered\n---\n正文", {
      frontmatter: { type: "chapter", status: "not-registered" },
    });
    const result = analyzeKnowledge([custom, invalid], {
      rules: defaultRules(), vocabulary, decisions: [], inboxDays: 7,
    });
    expect(result.metrics.vocabularyViolations).toBe(1);
    expect(result.notes.find((note) => note.path === custom.path)?.propertyIssues).toBeUndefined();
  });

  it("counts each note in exactly one project or outside-domain shard", () => {
    const result = analyze([
      file("书/书.md", "---\ntype: project\nchapterFolder: 书/正文\n---\n", { frontmatter: { type: "project", chapterFolder: "书/正文" } }),
      file("书/人物/林澈.md", "---\ntype: character\n---\n", { frontmatter: { type: "character" } }),
      file("书/正文/第1章.md", "---\ntype: chapter\n---\n", { frontmatter: { type: "chapter" } }),
      file("共享资料/参考.md", "---\ntype: reference\n---\n", { frontmatter: { type: "reference" } }),
    ]);
    const active = result.notes.filter((note) => note.shard);
    for (const shard of result.shards) {
      expect(shard.count).toBe(active.filter((note) => note.shard === shard.path).length);
      expect(shard.count).toBeGreaterThan(0);
    }
    expect(result.shards.filter((shard) => shard.kind === "domain").map((shard) => shard.label)).toEqual(["reference"]);
    expect(active.filter((note) => note.path.startsWith("书/")).every((note) => note.shard?.includes("/projects/"))).toBe(true);
  });

  it("keeps attachment links as evidence and flags unlinked attachments without guessing a chapter", () => {
    const linkedPath = "附件/地图.png";
    const orphanPath = "附件/未使用.pdf";
    const result = analyze([
      file("书/正文/第1章.md", "![[地图.png]]", {
        links: [{ raw: "地图.png", target: linkedPath }],
      }),
      file(linkedPath, "", { isAttachment: true, extension: "png" }),
      file(orphanPath, "", { isAttachment: true, extension: "pdf" }),
    ]);
    const linked = result.notes.find((note) => note.path === linkedPath)!;
    const orphan = result.notes.find((note) => note.path === orphanPath)!;
    expect(linked.linkedFrom).toContain("书/正文/第1章.md");
    expect(linked.reasons).not.toContain("attachment-unlinked");
    expect(orphan.reasons).toContain("attachment-unlinked");
    expect(orphan.kind).toBe("attachment");
    expect(orphan.target).toBeUndefined();
  });

  it("renders vaultRoot and rejects unsafe rule targets at validation", async () => {
    const { parseRulesDocument } = await import("../src/knowledge/rule-validation");
    const rules: DestinationRule[] = [{
      id: "root-reference", version: 1, enabled: true, priority: 1, confidence: 0.5,
      when: { kinds: ["reference"] }, target: "{{vaultRoot}}/参考", allowMove: true,
    }];
    const result = analyzeKnowledge([file("Inbox/a.md", "---\ntype: reference\n---\n", { frontmatter: { type: "reference" } })], {
      rules, vocabulary: defaultVocabulary(), decisions: [], inboxDays: 7,
    });
    expect(result.notes[0].target).toBe("参考");
    expect(() => parseRulesDocument(JSON.stringify({ schema: "moxu.knowledge-rules.v1", version: 1, rules: [{ ...rules[0], target: "../outside" }] }))).toThrow(/不合法/);
  });

  it("applies allowMove from the selected external rule even when a higher-priority local rule matched", () => {
    const rules: DestinationRule[] = [
      { id: "local", version: 1, enabled: true, priority: 800, confidence: 0.9, when: { kinds: ["character"] }, target: "书/人物", allowMove: true, authorOverride: true },
      { id: "review-only", version: 1, enabled: true, priority: 700, confidence: 0.8, when: { kinds: ["character"] }, target: "审阅/人物", allowMove: false, authorOverride: true },
    ];
    const result = analyzeKnowledge([file("书/人物/林澈.md", "---\ntype: character\n---\n", { frontmatter: { type: "character" } })], {
      rules, vocabulary: defaultVocabulary(), decisions: [], inboxDays: 7,
    });
    expect(result.notes[0].target).toBe("审阅/人物");
    expect(result.notes[0].moveBlocked).toBe("allowMove");
  });

  it("keeps date and inbox age data out of deterministic index metrics", async () => {
    const { renderKnowledgeIndexJson } = await import("../src/knowledge/agent");
    const at = new Date("2026-12-10T00:00:00Z");
    const knowledgeFile = file("Inbox/a.md", "", { mtime: at.getTime() });
    const a = analyzeKnowledge([knowledgeFile], { rules: defaultRules(), vocabulary: defaultVocabulary(), decisions: [], inboxDays: 7, now: at });
    const b = analyzeKnowledge([knowledgeFile], { rules: defaultRules(), vocabulary: defaultVocabulary(), decisions: [], inboxDays: 7, now: new Date(at.getTime() + 8 * 86400000) });
    expect(a.metrics.inboxOverdue).toBe(0);
    expect(b.metrics.inboxOverdue).toBe(1);
    expect(renderKnowledgeIndexJson(a)).toBe(renderKnowledgeIndexJson(b));
  });

  it("does not let Chinese type values trigger English-only required-field exemptions", () => {
    const result = analyze([file("书/00-设定/人物.md", "---\ntype: 人物\n---\n", { frontmatter: { type: "人物" } })]);
    expect(result.metrics.missingPropertyValues).toBeGreaterThan(0);
  });

  it("accepts ISO milliseconds and treats null updated as absent", () => {
    const result = analyze([file("素材/a.md", "---\nupdated: 2026-12-10T12:00:00.123Z\nvalid_as_of: null\n---\n", {
      mtime: 1780000000000,
      frontmatter: { updated: "2026-12-10T12:00:00.123Z", valid_as_of: null },
    })]);
    const note = result.notes[0];
    expect(note.propertyIssues ?? []).toEqual([]);
    expect(note.updatedSource).toBe("frontmatter");
    const nullUpdated = analyze([file("素材/b.md", "---\nupdated: null\n---\n", { mtime: 1780000000000, frontmatter: { updated: null } })]).notes[0];
    expect(nullUpdated.updatedSource).toBe("file-mtime");
    expect(nullUpdated.propertyIssues ?? []).toEqual([]);
  });

  it("honors authorOverride=false by withholding only the quick move action", () => {
    const rules = defaultRules().map((rule) => rule.id === "english-character" ? { ...rule, authorOverride: false } : rule);
    const result = analyzeKnowledge([
      file("书/00-设定/世界观.md"), file("书/01-大纲/总纲.md"),
      file("Inbox/林澈.md", "---\ntype: character\n---\n", { frontmatter: { type: "character" } }),
    ], { rules, vocabulary: defaultVocabulary(), decisions: [], inboxDays: 7 });
    const note = result.notes.find((item) => item.path === "Inbox/林澈.md")!;
    expect(note.target).toBe("书/00-设定/人物");
    expect(note.moveBlocked).toBe("authorOverride");
  });

  it("disables context packaging at 5000 files and recommends external search at 20000", () => {
    const small = analyze([file("Inbox/a.md")]);
    expect(small.limits).toMatchObject({ contextEnabled: true, externalSearchRecommended: false });
    const many = Array.from({ length: 5001 }, (_, index) => file(`素材/${index}.md`, "内容"));
    const large = analyze(many);
    expect(large.limits.contextEnabled).toBe(false);
    expect(large.limits.reasons).toContain("files>5000");
    const huge = analyze(Array.from({ length: 20001 }, (_, index) => file(`素材/${index}.md`, "内容")));
    expect(huge.limits.externalSearchRecommended).toBe(true);
  });

  it("renders byte-stable JSON and Markdown without a generation timestamp", () => {
    const result = analyze([file("Inbox/未知.md")]);
    const json1 = renderKnowledgeIndexJson(result);
    const json2 = renderKnowledgeIndexJson(result);
    const md1 = renderKnowledgeIndexMarkdown(result);
    const md2 = renderKnowledgeIndexMarkdown(result);
    expect(json1).toBe(json2);
    expect(md1).toBe(md2);
    expect(json1).toContain("moxu.knowledge-index.v1");
    expect(json1).toContain('"keyFields"');
    expect(json1).toContain('"evidenceAnchors"');
    expect(json1).toContain('"shards"');
    expect(json1).toContain('"vocabulary"');
    const index = JSON.parse(json1);
    expect(index.vocabulary.types.scene).toBe("scene");
    expect(index.vocabulary.states.chapter).toContain("draft");
    expect(json1).not.toContain("inboxAgeDays");
    expect(md1).toContain("moxu-generated: knowledge-index-v1");
    expect(md1).not.toMatch(/2026-12-10T/);
  });
});

describe("agent chapter context", () => {
  const chapter: ChapterRecord = {
    path: "书/正文/第2章.md", title: "第2章", characters: [], wordCount: 2000,
    body: "---\ntype: chapter\n---\n本章原文：她推开灯塔的门。", mtime: 1, size: 1, status: "draft", order: 20,
    contentSha256: "current-hash",
    outline: "本章计划：她去码头", hook: "计划钩子", goal: "计划目标",
    pov: "书/人物/林澈.md", location: "书/地点/灯塔.md", links: ["旧印规则"], linkedPaths: ["书/世界观/旧印规则.md"],
  };
  const previous: ChapterRecord = {
    ...chapter, path: "书/正文/第1章.md", title: "第1章", order: 10,
    body: "---\ntype: chapter\n---\n前一章原文：她在码头看见灯塔。",
    outline: "上一章计划不能当事实", summary: "成稿事实：她回到港口", hook: "上一章计划钩子",
  };
  const future: ChapterRecord = {
    ...chapter, path: "书/正文/第3章.md", title: "第3章", order: 30,
    summary: "未来内容不得出现", outline: "未来章纲不得出现",
  };
  const entity: EntityRecord = {
    path: "书/人物/林澈.md", title: "林澈", kind: "character", aliases: [], links: [],
    mtime: 1, state: "她持有旧印", desire: "查明真相",
  };
  const rule: EntityRecord = {
    ...entity, path: "书/世界观/旧印规则.md", title: "旧印规则", kind: "rule",
    rule: "旧印只能开启一次", limit: "开启后失效",
  };
  const place: EntityRecord = {
    ...entity, path: "书/地点/灯塔.md", title: "灯塔", kind: "location",
    state: "灯室潮湿", summary: "港口东侧的旧灯塔",
  };
  const unrelatedPlace: EntityRecord = {
    ...place, path: "书/地点/远港.md", title: "远港", state: "本章不应自动注入",
  };
  const thread: ForeshadowRecord = {
    path: "书/伏笔/缺页.md", title: "缺页", status: "open", planted: chapter.path,
    summary: "缺页去向", links: [],
  };
  const change: ChangeRecord = {
    path: "书/变化/决定.md", title: "决定", status: "actual", chapter: previous.path,
    evidence: "她翻开旧册，发现缺页", characters: [entity.path], prior: [], choice: "她选择查阅旧册", consequence: "发现缺页",
    links: [], mtime: 1,
  };
  const arc: ArcRecord = { path: "书/卷弧/第一卷.md", title: "第一卷", status: "planned", links: [], mtime: 1 };

  it("includes only threads planted by the current chapter and excludes future-only planting", () => {
    const oldOpen: ForeshadowRecord = { ...thread, path: "书/伏笔/旧线.md", title: "旧线", planted: previous.path };
    const futurePlant: ForeshadowRecord = { ...thread, path: "书/伏笔/未来线.md", title: "未来线", planted: future.path };
    const text = buildChapterContextMarkdown(chapter, [previous, chapter, future], [entity], [arc], [thread, oldOpen, futurePlant], []);
    expect(text).toContain("旧线");
    expect(text).not.toContain("未来线");
  });

  it("uses previous actual summary and excludes future chapters and planned hooks as facts", () => {
    const currentChange = { ...change, chapter: chapter.path };
    const text = buildChapterContextMarkdown(chapter, [previous, chapter, future], [entity, rule, place, unrelatedPlace], [arc], [thread], [currentChange]);
    expect(text).toContain("成稿事实：她回到港口");
    expect(text).toContain("本章计划：她去码头");
    expect(text).toContain("她持有旧印");
    expect(text).toContain("旧印只能开启一次");
    expect(text).toContain("本章地点（作者登记的当前场景）");
    expect(text).toContain("灯塔");
    expect(text).toContain("灯室潮湿");
    expect(text).not.toContain("远港");
    expect(text).not.toContain("本章不应自动注入");
    expect(text).toContain("缺页去向");
    expect(text).toContain("本章原文：她推开灯塔的门。");
    expect(text).not.toContain("type: chapter");
    expect(text).toContain("current-hash");
    expect(text).toContain("证据摘录：她翻开旧册，发现缺页");
    expect(text).toContain(previous.path);
    expect(text).toContain("排序前一章原文");
    expect(text).toContain("前一章原文：她在码头看见灯塔。");
    expect(text).not.toContain("上一章没有成稿摘要");
    expect(text).not.toContain("未来内容不得出现");
    expect(text).not.toContain("未来章纲不得出现");
    expect(text).not.toContain("上一章计划不能当事实");
    expect(text).not.toContain("上一章计划钩子");
  });

  it("does not match same-titled prior records by title or duplicate explicit references", () => {
    const current = { ...change, chapter: chapter.path, prior: ["书/变化/真正前因.md", "书/变化/真正前因.md"] };
    const intended = { ...change, path: "书/变化/真正前因.md", title: "同名决定", chapter: previous.path, choice: "应出现的前因" };
    const sameTitleWrongPath = { ...change, path: "书/变化/另一个同名.md", title: "决定", chapter: previous.path, choice: "不应出现" };
    const text = buildChapterContextMarkdown(chapter, [previous, chapter], [], [], [], [current, intended, sameTitleWrongPath]);
    expect(text.match(/### 同名决定（作者显式前因）/g)).toHaveLength(1);
    expect(text).toContain("应出现的前因");
    expect(text).not.toContain("不应出现");
  });

  it("labels an explicit prior from a later ordered chapter without recursively expanding it", () => {
    const later = { ...change, path: "书/变化/后章前因.md", title: "后章前因", chapter: future.path, choice: "作者明确链接" };
    const current = { ...change, chapter: chapter.path, prior: [later.path] };
    const text = buildChapterContextMarkdown(chapter, [previous, chapter, future], [], [], [], [current, later]);
    expect(text).toContain("来自当前排序之后的章节");
    expect(text).toContain("后章前因");
    expect(text).not.toContain(future.summary ?? "未来内容不得出现");
    expect(text).not.toContain(future.outline ?? "未来章纲不得出现");
  });

  it("does not duplicate a current-chapter change as its own prior", () => {
    const current = { ...change, chapter: chapter.path, prior: [change.path] };
    const text = buildChapterContextMarkdown(chapter, [previous, chapter], [], [], [], [current]);
    expect(text.match(/### 决定/g)).toHaveLength(1);
    expect(text).not.toContain("决定（作者显式前因）");
  });

  it("preserves an opening horizontal rule and all Markdown syntax in the source body", () => {
    const prose = "---\n\n她保留 [[旧信|旧信]]、%%批注%%、<!-- 注释 --> 与 ![[地图.png]]。";
    const horizontal = { ...chapter, body: prose };
    const markdown = buildChapterContextMarkdown(horizontal, [previous, horizontal], [], [], [], []);
    expect(markdown).toContain("---\n\n她保留 [[旧信|旧信]]、%%批注%%、<!-- 注释 --> 与 ![[地图.png]]。");
    expect(markdown).not.toContain("当前章正文为空");

    const yaml = { ...chapter, body: "---\ntitle: 第2章\n---\n正文 [[旧信]]" };
    const stripped = buildChapterContextMarkdown(yaml, [previous, yaml], [], [], [], []);
    expect(stripped).toContain("正文 [[旧信]]");
    expect(stripped).not.toContain("title: 第2章");
  });

  it("marks missing change evidence and an empty chapter instead of inventing facts", () => {
    const unverified = { ...change, chapter: chapter.path, evidence: undefined };
    const empty = { ...chapter, body: "" };
    const text = buildChapterContextMarkdown(empty, [previous, empty], [], [], [], [unverified]);
    expect(text).toContain("证据摘录：**缺失；只能作为待核实线索，不能当成已验证事实**");
    expect(text).toContain("插件未自动验证正文是否真的发生");
    expect(text).toContain("当前章正文为空；不得依据章纲或变化记录补写");
  });
});
