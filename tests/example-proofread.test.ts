import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { proofreadChapters, type ProofreadRuleId } from "../src/domain/proofread";

const folder = new URL("../example-vault/校对样例/正文/", import.meta.url);
const files = ["第1章 标点.md", "第2章 半角符号.md", "第3章 重复词.md"];

describe("示例库校对样例", () => {
  it("三章上四类规则各至少命中一处，可直接复现", () => {
    const chapters = files.map((file) => ({
      path: `校对样例/正文/${file}`,
      title: file.replace(/\.md$/, ""),
      body: readFileSync(fileURLToPath(new URL(file, folder)), "utf8"),
    }));
    const issues = proofreadChapters(chapters);
    const hit = new Set<ProofreadRuleId>(issues.map((issue) => issue.rule));
    for (const rule of ["mixed-punctuation", "repeated-punctuation", "space-punctuation", "repeated-word"] as ProofreadRuleId[]) {
      expect(hit.has(rule), `缺少规则 ${rule} 的可复现样本`).toBe(true);
    }
    // 的/地/得 仅提示，不作为改写依据。
    expect(hit.has("de-suspect")).toBe(true);
  });

  it("扫描只读：再次读取文件内容不变", () => {
    const before = files.map((file) => readFileSync(fileURLToPath(new URL(file, folder)), "utf8"));
    proofreadChapters(files.map((file, index) => ({
      path: `校对样例/正文/${file}`,
      title: file,
      body: before[index],
    })));
    const after = files.map((file) => readFileSync(fileURLToPath(new URL(file, folder)), "utf8"));
    expect(after).toEqual(before);
  });
});
