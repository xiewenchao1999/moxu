import { describe, expect, it } from "vitest";
import {
  analyzeFrequency,
  filterFrequencyIssues,
  isFrequencyIssueIgnored,
} from "../src/domain/text-frequency";

function source(body: string, path = "第1章.md"): { path: string; title: string; body: string } {
  return { path, title: path.replace(/\.md$/, ""), body };
}

describe("FR-04 增补：高频词", () => {
  it("同一双字词达到阈值时报一次，count 为完整次数", () => {
    const body = Array.from({ length: 8 }, () => "林澈").join("，");
    const issues = analyzeFrequency(source(body));
    expect(issues).toHaveLength(1);
    expect(issues[0].rule).toBe("high-frequency-word");
    expect(issues[0].ruleLabel).toBe("高频词");
    expect(issues[0].match).toBe("林澈");
    expect(issues[0].count).toBe(8);
  });

  it("低于阈值与常见虚词不报", () => {
    const below = Array.from({ length: 7 }, () => "林澈").join("，");
    expect(analyzeFrequency(source(below))).toEqual([]);
    const stop = Array.from({ length: 12 }, () => "什么").join("，");
    expect(analyzeFrequency(source(stop))).toEqual([]);
  });

  it("代码块与注释中的高频词不计入", () => {
    const body = `\`\`\`\n${Array.from({ length: 8 }, () => "林澈").join("，")}\n\`\`\`\n%%林澈%%`;
    expect(analyzeFrequency(source(body))).toEqual([]);
  });
});

describe("FR-04 增补：重复短语", () => {
  it("3–6 字相邻重复报出；2 字叠词留给既有“重复词”规则", () => {
    const issues = analyzeFrequency(source("他说：对不起对不起。"));
    expect(issues).toHaveLength(1);
    expect(issues[0].rule).toBe("repeated-phrase");
    expect(issues[0].match).toBe("对不起对不起");
    expect(issues[0].count).toBe(2);

    expect(analyzeFrequency(source("他想了很久很久。"))).toEqual([]);
    expect(analyzeFrequency(source("他走了走了走了。"))).toEqual([]);
  });

  it("行号计入 YAML 偏移，片段包含命中文本", () => {
    const issues = analyzeFrequency(source("---\ntitle: 一\n---\n他说：对不起对不起。"));
    expect(issues[0].line).toBe(4);
    expect(issues[0].snippet).toContain("对不起");
  });
});

describe("FR-04 增补：忽略与筛选", () => {
  it("忽略后从未忽略列表消失；只看本章无活动章返回空列表", () => {
    const issues = analyzeFrequency(source("对不起对不起"));
    expect(isFrequencyIssueIgnored(issues[0], new Set([issues[0].key]))).toBe(true);
    expect(filterFrequencyIssues(issues, { ignored: new Set([issues[0].key]), onlyUnignored: true })).toEqual([]);
    expect(filterFrequencyIssues(issues, {
      onlyCurrentChapter: true,
      currentChapterPath: "第1章.md",
    })).toHaveLength(1);
    expect(filterFrequencyIssues(issues, { onlyCurrentChapter: true })).toEqual([]);
  });

  it("maxIssues 限制返回条数，不抛错", () => {
    const body = `${Array.from({ length: 8 }, () => "林澈").join("，")}。`
      + `${Array.from({ length: 8 }, () => "老周").join("，")}`;
    expect(analyzeFrequency(source(body)).length).toBe(2);
    expect(analyzeFrequency(source(body), { maxIssues: 1 })).toHaveLength(1);
  });
});
