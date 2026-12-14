import { describe, expect, it } from "vitest";
import {
  filterSensitiveHits,
  isSensitiveHitIgnored,
  normalizeSensitiveIgnored,
  normalizeSensitiveListPath,
  parseSensitiveWordList,
  scanSensitiveWords,
  type SensitiveSource,
} from "../src/domain/sensitive";

function chapter(path: string, body: string, title = path): SensitiveSource {
  return { path, title, body };
}

describe("FR-24 词表解析", () => {
  it("一行一词：去空白、跳过空行与 # 注释、去重并记录统计", () => {
    const list = parseSensitiveWordList("\uFEFF# 平台禁用词\n\n血红\n  血红  \n# 另一条注释\n灯\n");
    expect(list.words).toEqual(["血红", "灯"]);
    expect(list.entryLines).toBe(3);
    expect(list.commentLines).toBe(2);
    expect(list.blankLines).toBe(1);
    expect(list.duplicateLines).toBe(1);
  });

  it("过长词条被忽略并计数，不抛错", () => {
    const list = parseSensitiveWordList(`${"血".repeat(201)}\n正常词\n`);
    expect(list.words).toEqual(["正常词"]);
    expect(list.invalidLines).toBe(1);
  });

  it("空文本返回空词表", () => {
    expect(parseSensitiveWordList("").words).toEqual([]);
  });
});

describe("FR-24 匹配与上下文", () => {
  it("字面匹配并返回行号、列号与片段；YAML 行计入行号", () => {
    const raw = "---\ntitle: 第一章\n---\n夜色里，血红色的灯亮了。";
    const result = scanSensitiveWords([chapter("第一章.md", raw)], ["血红"]);
    expect(result.total).toBe(1);
    const [hit] = result.hits;
    expect(hit.line).toBe(4);
    expect(hit.column).toBe(5);
    expect(hit.snippet).toContain("血红");
    expect(hit.snippet.slice(0, hit.matchStart + hit.word.length).endsWith("血红")).toBe(true);
  });

  it("同位置重叠只保留最长词，避免“血”与“血红”重复报", () => {
    const result = scanSensitiveWords([chapter("第一章.md", "血红色的灯")], ["血", "血红"]);
    expect(result.hits.map((hit) => hit.word)).toEqual(["血红"]);
    expect(result.total).toBe(1);
  });

  it("英文按字面匹配，不做大小写扩展", () => {
    const result = scanSensitiveWords([chapter("第一章.md", "Moon 与 moon")], ["moon"]);
    expect(result.total).toBe(1);
    expect(result.hits[0].column).toBe(8);
  });

  it("扫描正文、跳过 YAML 与注释；代码块按可见文字参与匹配", () => {
    const raw = [
      "---",
      "summary: 血红",
      "---",
      "%% 血红 %%",
      "<!-- 血红 -->",
      "```",
      "血红",
      "```",
    ].join("\n");
    const result = scanSensitiveWords([chapter("第一章.md", raw)], ["血红"]);
    expect(result.total).toBe(1);
    expect(result.hits[0].line).toBe(7);
  });

  it("空词表不扫描；maxHits 截断时 total 仍是完整命中数", () => {
    expect(scanSensitiveWords([chapter("第一章.md", "血红")], []).total).toBe(0);
    const truncated = scanSensitiveWords([chapter("第一章.md", "血红血红血红")], ["血红"], { maxHits: 2 });
    expect(truncated.total).toBe(3);
    expect(truncated.hits).toHaveLength(2);
    expect(truncated.truncated).toBe(true);
  });

  it("重复扫描得到相同忽略键；完全相同的行也各有唯一键", () => {
    const body = "血红\n血红";
    const first = scanSensitiveWords([chapter("第一章.md", body)], ["血红"]).hits;
    const second = scanSensitiveWords([chapter("第一章.md", body)], ["血红"]).hits;
    expect(first.map((hit) => hit.key)).toEqual(second.map((hit) => hit.key));
    expect(new Set(first.map((hit) => hit.key)).size).toBe(2);
  });
});

describe("FR-24 忽略与筛选", () => {
  it("忽略后从“未忽略”列表消失，恢复后重现", () => {
    const hits = scanSensitiveWords([chapter("第一章.md", "血红")], ["血红"]).hits;
    const ignored = new Set([hits[0].key]);
    expect(isSensitiveHitIgnored(hits[0], ignored)).toBe(true);
    expect(filterSensitiveHits(hits, { ignored, onlyUnignored: true })).toEqual([]);
    expect(filterSensitiveHits(hits, { ignored: new Set(), onlyUnignored: true })).toHaveLength(1);
  });

  it("只看本章：只保留当前章；无活动章时返回空列表", () => {
    const hits = scanSensitiveWords([
      chapter("01.md", "血红"),
      chapter("02.md", "血红"),
    ], ["血红"]).hits;
    expect(filterSensitiveHits(hits, { onlyCurrentChapter: true, currentChapterPath: "02.md" })
      .map((hit) => hit.path)).toEqual(["02.md"]);
    expect(filterSensitiveHits(hits, { onlyCurrentChapter: true })).toEqual([]);
  });

  it("忽略记录归一化：丢弃非法值、去重、限量", () => {
    expect(normalizeSensitiveIgnored(null)).toEqual([]);
    expect(normalizeSensitiveIgnored(["a", " a ", 1, "", "b"])).toEqual(["a", "b"]);
    const many = Array.from({ length: 5100 }, (_, index) => `k${index}`);
    expect(normalizeSensitiveIgnored(many)).toHaveLength(5000);
  });

  it("词表路径只接受 vault 内 .txt/.md，拒绝绝对路径、.. 与 _moxu", () => {
    expect(normalizeSensitiveListPath(" 素材/敏感词.txt ")).toBe("素材/敏感词.txt");
    expect(normalizeSensitiveListPath("素材\\敏感词.md")).toBe("素材/敏感词.md");
    expect(normalizeSensitiveListPath("/素材/敏感词.txt")).toBe("素材/敏感词.txt");
    expect(normalizeSensitiveListPath("../敏感词.txt")).toBeUndefined();
    expect(normalizeSensitiveListPath("C:/敏感词.txt")).toBeUndefined();
    expect(normalizeSensitiveListPath("_moxu/敏感词.txt")).toBeUndefined();
    expect(normalizeSensitiveListPath("素材/敏感词.json")).toBeUndefined();
    expect(normalizeSensitiveListPath(42)).toBeUndefined();
  });
});
