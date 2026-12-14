import { describe, expect, it } from "vitest";
import {
  PROOFREAD_RULES,
  isProofreadIssueIgnored,
  proofreadChapter,
  proofreadChapters,
  type ProofreadIssue,
  type ProofreadOptions,
  type ProofreadRuleId,
  type ProofreadSource,
} from "../src/domain/proofread";

function chapter(body: string, path = "章节/第一章.md", title = "第一章"): ProofreadSource {
  return { path, title, body };
}

function run(body: string, options?: ProofreadOptions): ProofreadIssue[] {
  return proofreadChapter(chapter(body), options);
}

function byRule(issues: readonly ProofreadIssue[], rule: ProofreadRuleId): ProofreadIssue[] {
  return issues.filter((issue) => issue.rule === rule);
}

describe("proofreadChapter 五类规则", () => {
  it("中英标点混用：汉字两侧紧邻半角逗号时报出", () => {
    const issues = run("他说,好。");
    expect(issues).toHaveLength(1);
    const [issue] = issues;
    expect(issue.rule).toBe("mixed-punctuation");
    expect(issue.ruleLabel).toBe("中英标点混用");
    expect(issue.line).toBe(1);
    expect(issue.column).toBe(3);
    expect(issue.match).toBe(",");
    expect(issue.snippet).toContain("他说");
    expect(issue.snippet).toContain("好");
  });

  it("中英标点混用反例：全角标点正常句不报", () => {
    expect(run("他说：“好。”")).toHaveLength(0);
    expect(run("真的。对")).toHaveLength(0);
  });

  it("连续标点：重复感叹号与重复句号报出", () => {
    const bang = run("他喊道！！");
    expect(bang).toHaveLength(1);
    expect(bang[0].rule).toBe("repeated-punctuation");
    expect(bang[0].match).toBe("！！");
    expect(bang[0].column).toBe(4);

    const dots = byRule(run("他愣住了。。"), "repeated-punctuation");
    expect(dots).toHaveLength(1);
    expect(dots[0].match).toBe("。。");

    expect(byRule(run("真的??"), "repeated-punctuation")[0].match).toBe("??");
    expect(byRule(run("算了,,"), "repeated-punctuation")[0].match).toBe(",,");
  });

  it("连续标点：省略号后紧跟句读报出", () => {
    const issues = run("他沉默了……。");
    expect(issues).toHaveLength(1);
    expect(issues[0].rule).toBe("repeated-punctuation");
    expect(issues[0].match).toBe("……。");
    expect(issues[0].column).toBe(5);
    expect(issues[0].snippet).toContain("沉默");

    expect(byRule(run("他沉默了......。"), "repeated-punctuation")[0].match).toBe("......。");
  });

  it("连续标点反例：单独的省略号不报", () => {
    expect(run("他沉默了……然后走了")).toHaveLength(0);
    expect(run("他沉默了......")).toHaveLength(0);
  });

  it("中文与半角符号空格：汉字紧邻半角括号时报出", () => {
    const issues = run("他说(低声)道");
    const spaced = byRule(issues, "space-punctuation");
    expect(spaced.length).toBeGreaterThan(0);
    expect(issues.every((issue) => issue.rule === "space-punctuation")).toBe(true);
    expect(spaced[0].match).toBe("说(");
    expect(spaced[0].line).toBe(1);
    expect(spaced[0].column).toBe(2);
    expect(spaced[0].snippet).toContain("说(");
  });

  it("中文与半角符号空格：2 个以上空格同样报出", () => {
    const issues = run("他说   (低声)");
    expect(byRule(issues, "space-punctuation").some((issue) => issue.match.includes("("))).toBe(true);
  });

  it("中文与半角符号空格反例：中文括号、数字与字母相邻都不报", () => {
    expect(run("他说（低声）道")).toHaveLength(0);
    expect(run("他数到3")).toHaveLength(0);
    expect(run("Hello世界")).toHaveLength(0);
  });

  it("重复词：两字词元紧接重复时报出", () => {
    const issues = run("他转身转身离开");
    expect(issues).toHaveLength(1);
    expect(issues[0].rule).toBe("repeated-word");
    expect(issues[0].match).toBe("转身转身");
    expect(issues[0].line).toBe(1);
    expect(issues[0].column).toBe(2);
    expect(issues[0].snippet).toContain("转身");

    expect(byRule(run("他一边一边走"), "repeated-word")[0].match).toBe("一边一边");
  });

  it("重复词反例：白名单叠词不报", () => {
    expect(run("他常常来，雨渐渐小了，慢慢走远")).toHaveLength(0);
    expect(run("她悄悄地看看四周")).toHaveLength(0);
  });

  it("的/地/得：状语词后的“的”疑似应为“地”", () => {
    const issues = run("他慢慢的走");
    expect(issues).toHaveLength(1);
    expect(issues[0].rule).toBe("de-suspect");
    expect(issues[0].match).toBe("慢慢的走");
    expect(issues[0].line).toBe(1);
    expect(issues[0].column).toBe(2);
    expect(issues[0].snippet).toContain("慢慢");
  });

  it("的/地/得：动词后的“的”疑似应为“得”", () => {
    const issues = run("他跑的很快");
    expect(issues).toHaveLength(1);
    expect(issues[0].rule).toBe("de-suspect");
    expect(issues[0].match).toBe("跑的很");
    expect(issues[0].snippet).toContain("跑");
  });

  it("的/地/得反例：正确的“慢慢地走”“跑得很快”不报", () => {
    expect(run("他慢慢地走，然后跑得很快")).toHaveLength(0);
  });
});

describe("proofreadChapter 忽略区", () => {
  it("跳过围栏代码块", () => {
    const body = ["开头", "```text", "他说,好", "他说(低声)！！", "```", "结尾"].join("\n");
    expect(run(body)).toHaveLength(0);
  });

  it("跳过行内代码", () => {
    expect(run("他把 `他说,好` 抄下来")).toHaveLength(0);
  });

  it("跳过 %% 注释 %%", () => {
    expect(run("他说%%他说,好%%好")).toHaveLength(0);
    expect(run("%%他说(低声)！！%%")).toHaveLength(0);
  });

  it("跳过 wikilink 目标", () => {
    expect(run("见[[他说,好]]")).toHaveLength(0);
    expect(run("见[[目标|他说(低声)！！]]")).toHaveLength(0);
  });

  it("跳过裸 URL", () => {
    expect(run("参考 https://example.com/a,b?c=1 即可")).toHaveLength(0);
    expect(run("参考 www.example.com/x,y 即可")).toHaveLength(0);
  });

  it("跳过 HTML 注释", () => {
    expect(run("前文<!-- 他说,好 -->后文")).toHaveLength(0);
  });

  it("跳过 markdown 链接", () => {
    expect(run("见[他说,好](https://example.com/a,b)即可")).toHaveLength(0);
  });
});

describe("proofreadChapter 行号", () => {
  it("YAML 区不报，正文行号加回 YAML 行数", () => {
    const body = ["---", "title: 第一章", "status: draft", "---", "他说,好"].join("\n");
    const issues = run(body);
    expect(issues).toHaveLength(1);
    expect(issues[0].line).toBe(5);
    expect(issues[0].column).toBe(3);
    expect(issues[0].snippet).not.toContain("title");
  });

  it("YAML 不闭合时按无 YAML 处理", () => {
    const body = ["---", "title: 第一章", "他说,好"].join("\n");
    const issues = run(body);
    expect(issues).toHaveLength(1);
    expect(issues[0].line).toBe(3);
  });

  it("无 YAML 章节行号从 1 开始", () => {
    const issues = run("第一段。\n他说,好");
    expect(issues).toHaveLength(1);
    expect(issues[0].line).toBe(2);
    expect(issues[0].column).toBe(3);
  });
});

describe("proofreadChapter 选项与排序", () => {
  it("options.rules 只跑指定规则", () => {
    const body = "他慢慢的走,好";
    const mixedOnly = run(body, { rules: ["mixed-punctuation"] });
    expect(mixedOnly).toHaveLength(1);
    expect(mixedOnly[0].rule).toBe("mixed-punctuation");

    const deOnly = run(body, { rules: ["de-suspect"] });
    expect(deOnly).toHaveLength(1);
    expect(deOnly[0].rule).toBe("de-suspect");
    expect(deOnly[0].match).toBe("慢慢的走");

    expect(run(body, { rules: [] })).toHaveLength(0);
  });

  it("key 稳定且同一匹配文本多次出现时不同", () => {
    const body = "他说,好，真的,对";
    const first = proofreadChapter(chapter(body));
    const second = proofreadChapter(chapter(body));
    expect(first.map((issue) => issue.key)).toEqual(second.map((issue) => issue.key));

    const mixed = byRule(first, "mixed-punctuation");
    expect(mixed).toHaveLength(2);
    expect(mixed[0].match).toBe(",");
    expect(mixed[1].match).toBe(",");
    expect(mixed[0].key).not.toBe(mixed[1].key);
    // 旧键保留 v0.2 结构，只用于读取既有 data.json。
    expect(mixed[0].legacyKey).toBe("章节/第一章.md\u0000mixed-punctuation\u0000,\u00000");
    expect(mixed[1].legacyKey).toBe("章节/第一章.md\u0000mixed-punctuation\u0000,\u00001");
  });

  it("按行号列号排序，proofreadChapters 保持章节顺序且不去重", () => {
    const a = chapter("他说,好\n真的,对", "a.md", "第一章");
    const b = chapter("他慢慢的走", "b.md", "第二章");
    const issues = proofreadChapters([a, b]);
    expect(issues.map((issue) => [issue.path, issue.line, issue.column])).toEqual([
      ["a.md", 1, 3],
      ["a.md", 2, 3],
      ["b.md", 1, 2],
    ]);

    const duplicated = proofreadChapters([a, a]);
    expect(duplicated).toHaveLength(4);
    expect(duplicated[0].key).toBe(duplicated[2].key);
  });

  it("snippet 总长不超过 24 个码点，matchStart 指向匹配文本", () => {
    const body = "一二三四五六七八九十甲乙,丙丁戊己庚辛壬癸子丑寅卯";
    const issues = run(body);
    expect(issues).toHaveLength(1);
    const [issue] = issues;
    const snippet = Array.from(issue.snippet);
    expect(snippet.length).toBeLessThanOrEqual(24);
    const highlighted = snippet
      .slice(issue.matchStart, issue.matchStart + Array.from(issue.match).length)
      .join("");
    expect(highlighted).toBe(issue.match);
  });
});

describe("proofread 忽略键稳定性", () => {
  const lines = (...items: string[]) => items.join("\n");

  function repeatedIssues(body: string): ProofreadIssue[] {
    return byRule(run(body), "repeated-word");
  }

  it("删除更早的同文本命中后，被忽略的那一处仍保持忽略", () => {
    const before = lines("她转身转身离开。", "他转身转身离开。", "我又转身转身离开。");
    const first = repeatedIssues(before);
    expect(first).toHaveLength(3);
    const target = first[1];
    expect(target.line).toBe(2);
    const ignored = new Set([target.key]);

    // 删除第 1 行（更早的同文本命中），原目标行前移到第 1 行。
    const after = lines("他转身转身离开。", "我又转身转身离开。");
    const next = repeatedIssues(after);
    expect(next).toHaveLength(2);
    const targetAfter = next.find((issue) => issue.line === 1)!;
    expect(targetAfter.key).toBe(target.key);
    expect(isProofreadIssueIgnored(targetAfter, ignored)).toBe(true);
    // 其余命中照常提示，不再被旧序号误伤。
    expect(isProofreadIssueIgnored(next.find((issue) => issue.line === 2)!, ignored)).toBe(false);
  });

  it("新增更早的同文本命中后，原忽略项不漂移", () => {
    const before = lines("他转身转身离开。", "我又转身转身离开。");
    const target = repeatedIssues(before)[0];
    const ignored = new Set([target.key]);

    const after = lines("谁转身转身离开。", "他转身转身离开。", "我又转身转身离开。");
    const next = repeatedIssues(after);
    expect(next).toHaveLength(3);
    const targetAfter = next.find((issue) => issue.line === 2)!;
    expect(targetAfter.key).toBe(target.key);
    expect(isProofreadIssueIgnored(targetAfter, ignored)).toBe(true);
    expect(isProofreadIssueIgnored(next.find((issue) => issue.line === 1)!, ignored)).toBe(false);
    expect(isProofreadIssueIgnored(next.find((issue) => issue.line === 3)!, ignored)).toBe(false);
  });

  it("同文本多处：只忽略点过的那一条，恢复后重新提示", () => {
    const body = lines("他转身转身离开。", "我又转身转身离开。");
    const [first, second] = repeatedIssues(body);
    expect(first.key).not.toBe(second.key);

    const ignored = new Set([first.key]);
    expect(isProofreadIssueIgnored(first, ignored)).toBe(true);
    expect(isProofreadIssueIgnored(second, ignored)).toBe(false);

    // 恢复忽略等价于从集合中删掉该键；下一次扫描该条回到提示列表。
    ignored.delete(first.key);
    const rescanned = repeatedIssues(body);
    expect(rescanned.every((issue) => !isProofreadIssueIgnored(issue, ignored))).toBe(true);
  });

  it("同文本重复行按相邻上下文区分：删除更早命中后仍锚定原处", () => {
    // 与实机报告 D3 一致：两行文字完全相同，靠上一行/下一行区分到具体一处。
    const before = lines("她转身转身离开。", "过渡。", "他转身转身离开。", "隔开。", "他转身转身离开。");
    const first = repeatedIssues(before);
    expect(first).toHaveLength(3);
    const target = first[1];
    expect(target.line).toBe(3);
    const ignored = new Set([target.key]);

    // 删除更早的第 1 行后，原第 3 行前移到第 2 行，上下文不变。
    const after = lines("过渡。", "他转身转身离开。", "隔开。", "他转身转身离开。");
    const next = repeatedIssues(after);
    expect(next).toHaveLength(2);
    const targetAfter = next.find((issue) => issue.line === 2)!;
    expect(targetAfter.key).toBe(target.key);
    expect(isProofreadIssueIgnored(targetAfter, ignored)).toBe(true);
    // 另一处同文本（第 4 行）不得被隐藏。
    expect(isProofreadIssueIgnored(next.find((issue) => issue.line === 4)!, ignored)).toBe(false);
  });

  it("被忽略处被删除后忽略失效，且不误伤其他命中", () => {
    const before = lines("她转身转身离开。", "他转身转身离开。", "我又转身转身离开。");
    const target = repeatedIssues(before)[1];
    const ignored = new Set([target.key]);

    const after = lines("她转身转身离开。", "我又转身转身离开。");
    const next = repeatedIssues(after);
    expect(next).toHaveLength(2);
    expect(next.every((issue) => !isProofreadIssueIgnored(issue, ignored))).toBe(true);
  });

  it("完全相同的重复块无法唯一锚定时 fail-safe：不隐藏任何命中", () => {
    // 两处命中所在行与上下相邻行都相同，无法跨扫描区分。
    const body = lines("垫。", "他转身转身离开。", "垫。", "垫。", "他转身转身离开。", "垫。");
    const issues = repeatedIssues(body);
    expect(issues).toHaveLength(2);
    expect(issues.every((issue) => issue.ambiguous)).toBe(true);

    const ignored = new Set([issues[0].key]);
    expect(issues.every((issue) => !isProofreadIssueIgnored(issue, ignored))).toBe(true);
    // 恢复语义不受影响。
    ignored.clear();
    expect(issues.every((issue) => !isProofreadIssueIgnored(issue, ignored))).toBe(true);
  });

  it("兼容 data.json 中的旧键：只有旧键时仍按忽略处理", () => {
    const [issue] = repeatedIssues(lines("他转身转身离开。"));
    expect(issue.key).not.toBe(issue.legacyKey);
    expect(isProofreadIssueIgnored(issue, new Set([issue.legacyKey]))).toBe(true);
    expect(isProofreadIssueIgnored(issue, new Set())).toBe(false);
  });
});

describe("规则清单", () => {
  it("包含五条 info 级规则且提供中文短名与建议", () => {
    expect(PROOFREAD_RULES.map((rule) => rule.id)).toEqual([
      "mixed-punctuation",
      "repeated-punctuation",
      "space-punctuation",
      "repeated-word",
      "de-suspect",
    ]);
    for (const rule of PROOFREAD_RULES) {
      expect(rule.severity).toBe("info");
      expect(rule.label.length).toBeGreaterThan(0);
      expect(rule.hint.length).toBeGreaterThan(0);
    }
  });
});
