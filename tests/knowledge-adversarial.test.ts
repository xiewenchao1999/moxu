import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { analyzeKnowledge, defaultRules } from "../src/knowledge/rules";
import { defaultVocabulary } from "../src/knowledge/vocabulary";
import { parseFrontmatter } from "../src/domain/frontmatter";
import type { KnowledgeFile } from "../src/knowledge/types";

function md(path: string, raw: string, extra: Partial<KnowledgeFile> = {}): KnowledgeFile {
  let fm: Record<string, unknown> = {};
  let parseError: string | undefined;
  try { fm = parseFrontmatter(raw) ?? {}; } catch (error) { parseError = String(error); }
  return {
    path, raw, sha256: createHash("sha256").update(raw).digest("hex"), size: raw.length,
    frontmatter: fm, links: [], parseError, ...extra,
  };
}

function run(files: KnowledgeFile[]) {
  return analyzeKnowledge(files, { rules: defaultRules(), vocabulary: defaultVocabulary(), decisions: [], inboxDays: 7 });
}

describe("knowledge adversarial fixtures", () => {
  it("never rewrites or guesses for legacy, complex, dotted-key and long-key notes", () => {
    const longKey = "a".repeat(120);
    const files = [
      md("Inbox/no-yaml.md", "旧稿正文"),
      md("Inbox/array.md", "---\ntype: character\naliases: [甲, 乙]\n---\n", { frontmatter: { type: "character", aliases: ["甲", "乙"] } }),
      md("Inbox/object.md", "---\ntype: character\nrelations:\n  - to: 甲\n    role: 友\n---\n", { frontmatter: { type: "character", relations: [{ to: "甲" }] } }),
      md("Inbox/dotted.md", `---\ntype: character\n"${longKey}": value\n---\n`, { frontmatter: { type: "character", [longKey]: "value" } }),
      md("Inbox/flow.md", "---\ntype: character\nrelations: { to: 甲 }\n---\n", { frontmatter: { type: "character", relations: { to: "甲" } } }),
    ];
    const result = run(files);
    expect(result.notes).toHaveLength(5);
    for (const note of result.notes) {
      expect(note.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(note.state).not.toBe("ignored");
    }
  });

  it("keeps duplicate basenames and sync conflict copies visible instead of merging them", () => {
    const result = run([
      md("书/人物/林澈.md", "---\ntype: character\n---\n"),
      md("另一个书/人物/林澈.md", "---\ntype: character\n---\n"),
      md("Inbox/章节 (conflicted copy 2026-12-10).md", "正文"),
      md("书/人物/林澈.sync-conflict-20261211-120000.md", "---\ntype: character\n---\n冲突副本"),
    ]);
    expect(result.metrics.duplicateBasenames).toBeGreaterThan(0);
    const conflicts = result.notes.filter((note) => note.reasons.includes("sync-conflict"));
    expect(conflicts).toHaveLength(2);
    expect(conflicts.every((note) => note.state === "needs-review")).toBe(true);
  });

  it("handles empty prose, unresolved links and extra notes inside chapter folders", () => {
    const result = run([
      md("书/正文/第1章.md", ""),
      md("书/正文/附录/手稿.md", "# 全稿"),
      md("书/正文/第2章.md", "正文 [[不存在]]", { links: [{ raw: "不存在", unresolved: true }] }),
    ]);
    expect(result.metrics.unresolvedLinks).toBe(1);
    expect(result.notes.some((note) => note.path.includes("附录"))).toBe(true);
    expect(result.notes.find((note) => note.path === "书/正文/第1章.md")?.size).toBe(0);
  });

  it("keeps an unclosed opening horizontal rule out of YAML diagnostics at scan level", () => {
    const raw = "---\n这是正文水平线，不是属性。\n";
    let message = "";
    try { parseFrontmatter(raw); } catch (error) { message = String(error); }
    expect(message).toContain("缺少单独的 --- 结束行");
    // KnowledgeRepository applies the same deliberate tolerance as chapter scan;
    // the domain parser still refuses writes because it cannot safely locate YAML.
  });
});
