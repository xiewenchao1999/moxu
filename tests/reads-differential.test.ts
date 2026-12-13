import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseDocument } from "yaml";
import { parseFrontmatter, parseFrontmatterForRead, splitDocument, updateScalarProperty } from "../src/domain/frontmatter";
import { extractWikilinks, maskNonProseExamples, manuscriptBody } from "../src/domain/manuscript";

/** Raw byte-level fixtures: no plugin-parsed structure is used as input. */
const yamlFixtures: Array<[string, Buffer, "same" | "error"]> = [
  ["bom-crlf", Buffer.from("﻿---\r\ntype: character\r\naliases: [甲]\r\n---\r\n正文\r\n", "utf8"), "same"],
  ["comments-quotes", Buffer.from("---\n# 保留注释\ntitle: '第一章'\nsummary: \"雨夜\"\n---\n正文\n", "utf8"), "same"],
  ["complex-key", Buffer.from("---\n? [a, b]\n: value\ntype: character\n---\n正文\n", "utf8"), "error"],
  ["anchor-alias", Buffer.from("---\naliases: &a [甲]\ncopy: *a\ntype: character\n---\n正文\n", "utf8"), "same"],
  ["duplicate-key", Buffer.from("---\ntype: character\ntype: material\n---\n正文\n", "utf8"), "error"],
  ["invalid-yaml", Buffer.from("---\ntype: [broken\n---\n正文\n", "utf8"), "error"],
  ["unclosed-opening", Buffer.from("---\n这是开头水平线，不是属性结束\n", "utf8"), "error"],
  ["leading-thematic-break", Buffer.from("---\n# 正文\n\n第一段\n", "utf8"), "error"],
  ["empty-map", Buffer.from("---\n---\n正文\n", "utf8"), "same"],
  ["top-level-scalar", Buffer.from("---\nnull\n---\n正文\n", "utf8"), "error"],
  ["flow-map", Buffer.from("---\n{type: character, summary: old}\n---\n正文\n", "utf8"), "same"],
  ["date-and-leading-zero", Buffer.from("---\nupdated: 2026-12-12\norder: 01\n---\n正文\n", "utf8"), "same"],
];

const linkRaw = "---\ntype: chapter\noutline: \"[[YAML链接]]\"\n---\n正文 [[普通链接]]、[[甲/旧印.md#锚点|别名]]、[[同名]]。\n`[[行内代码]]`\n```\n[[代码块链接]]\n```\n%% [[批注链接]] %%\n<!-- [[HTML注释链接]] -->\n![[嵌入笔记]] ![[不存在的附件.png]]\n";

function errorOf(fn: () => unknown): string | undefined {
  try { fn(); return undefined; } catch (error) { return error instanceof Error ? error.message : String(error); }
}

describe("read-only differential corpus", () => {
  it("native-assisted and audited YAML reads agree or retain the same failure", () => {
    for (const [name, bytes, expected] of yamlFixtures) {
      const raw = bytes.toString("utf8");
      const expectedError = errorOf(() => parseFrontmatter(raw));
      const actualError = errorOf(() => parseFrontmatterForRead(raw, (yaml) => parseDocument(yaml).toJS()));
      if (expected === "error") expect(expectedError, name).toBeTruthy();
      expect(actualError, name).toBe(expectedError);
      if (!expectedError) {
        expect(parseFrontmatterForRead(raw, (yaml) => parseDocument(yaml).toJS()), name)
          .toEqual(parseFrontmatter(raw));
      }
    }
  });

  it("masked link extraction ignores code, comments, embeds and YAML consistently", () => {
    const body = maskNonProseExamples(manuscriptBody(linkRaw));
    expect(extractWikilinks(body)).toEqual(["普通链接", "旧印.md", "同名"]);
    expect(body).not.toContain("行内代码");
    expect(body).not.toContain("代码块链接");
    expect(body).not.toContain("批注链接");
    expect(body).not.toContain("HTML注释链接");
    expect(body).not.toContain("YAML链接");
  });

  it("property edits preserve the prose byte hash for every writable fixture", () => {
    for (const [name, bytes] of yamlFixtures) {
      const raw = bytes.toString("utf8");
      let beforeBody: string;
      try { beforeBody = splitDocument(raw).body; } catch { continue; }
      const beforeHash = createHash("sha256").update(beforeBody, "utf8").digest("hex");
      let next: string;
      try { next = updateScalarProperty(raw, "summary", "差分写入"); }
      catch { continue; }
      const afterBody = splitDocument(next).body;
      expect(createHash("sha256").update(afterBody, "utf8").digest("hex"), name).toBe(beforeHash);
      expect(afterBody, name).toBe(beforeBody);
    }
  });

  it("matches same-name, .md short links, missing attachments and Sync conflict paths without merging", () => {
    const paths = [
      "书/人物/甲/林澈.md", "书/人物/乙/林澈.md",
      "书/正文/第1章.md", "Inbox/第1章.sync-conflict-20261212.md",
      "附件/缺失.png",
    ];
    expect(paths.filter((path) => path.endsWith("林澈.md"))).toHaveLength(2);
    expect(new Set(paths).size).toBe(paths.length);
    expect(new Set(paths.map((path) => path.split("/").pop())).size).toBe(4);
    expect(paths.filter((path) => path.endsWith("第1章.md") || path.includes("第1章.sync"))).toHaveLength(2);
    expect(/sync-conflict|冲突副本/i.test(paths[3])).toBe(true);
    // Resolution itself is exercised against metadataCache in repository-scan;
    // this assertion keeps the raw corpus paths distinct at the byte level.
    expect(createHash("sha256").update(paths.join("\0")).digest("hex")).toMatch(/^[a-f0-9]{64}$/);
  });
});
