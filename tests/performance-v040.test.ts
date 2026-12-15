import { describe, expect, it } from "vitest";
import { buildReferenceIndex } from "../src/domain/reference-index";
import { searchChanges } from "../src/domain/change-search";
import { findUnlinkedMentions } from "../src/domain/mentions";
import { scanSensitiveWords } from "../src/domain/sensitive";
import type { ChapterRecord, EntityRecord } from "../src/domain/types";
import type { ChangeRecord } from "../src/domain/changes";

/** 200 章 × 3000 字 = 60 万字；100 实体、500 变化，确定性生成。 */
function fixture() {
  const entities: EntityRecord[] = Array.from({ length: 100 }, (_, index) => ({
    path: `书/人物/实体${index}.md`,
    title: `实体${index}`,
    aliases: index < 10 ? [`别名${index}`] : [],
    kind: index < 80 ? "character" : "location",
    mtime: 1, links: [],
  }));
  const chapters: ChapterRecord[] = Array.from({ length: 200 }, (_, index) => {
    const words = "潮声穿过空旷的码头，她把旧册放在灯下，等待下一次涨潮。".repeat(111)
      + "补".repeat(3000 - "潮声穿过空旷的码头，她把旧册放在灯下，等待下一次涨潮。".length * 111);
    const linked = entities[index % 100].path;
    return {
      path: `书/正文/第${index + 1}章.md`,
      title: `第${index + 1}章`,
      order: index + 1,
      status: "draft",
      characters: [entities[index % 100].path, entities[(index + 1) % 100].path],
      pov: entities[index % 10].path,
      location: entities[80 + (index % 20)].path,
      links: [],
      linkedPaths: [linked],
      wordCount: words.length,
      body: `---\ntype: chapter\norder: ${index + 1}\n---\n${words} [[${entities[index % 100].title}]]\n`,
      mtime: 1, size: words.length,
    };
  });
  const changes: ChangeRecord[] = Array.from({ length: 500 }, (_, index) => ({
    path: `书/变化/变化${index}.md`,
    title: `变化${index}`,
    status: index % 2 ? "actual" : "planned",
    chapter: chapters[index % 200].path,
    characters: [entities[index % 100].path],
    choice: index % 5 === 0 ? "她交出旧册" : "她继续等待",
    after: `结果${index}`,
    evidence: `证据${index}`,
    options: "计划选项",
    plan: "计划",
    prior: [],
    links: [],
    mtime: 1,
  }));
  return { entities, chapters, changes };
}

function timed<T>(fn: () => T): { value: T; ms: number } {
  const start = performance.now();
  const value = fn();
  return { value, ms: performance.now() - start };
}

describe("FR-26/28 工程性能夹具", () => {
  it("200 章/60 万字/500 变化/100 实体可索引、检索并扫描当前章", () => {
    const { entities, chapters, changes } = fixture();
    expect(chapters.reduce((sum, chapter) => sum + chapter.wordCount, 0)).toBe(600_000);

    const indexed = timed(() => buildReferenceIndex({ chapters, changes, entities }));
    const opened = timed(() => indexed.value.entriesFor(entities[0].path));
    const searched = timed(() => searchChanges(changes, chapters, entities, { query: "旧册 结果" }));
    const currentChapter = chapters[0];
    const mentions = timed(() => findUnlinkedMentions(
      [{ path: currentChapter.path, title: currentChapter.title, body: currentChapter.body }],
      entities,
    ));
    const sensitive = timed(() => scanSensitiveWords(
      [{ path: currentChapter.path, title: currentChapter.title, body: currentChapter.body }],
      ["旧册"], { maxHits: 200 },
    ));

    // 宽松上限只防止数量级退化；实际毫秒数由实现说明记录，不作为作者效率结论。
    expect(indexed.ms).toBeLessThan(10_000);
    expect(opened.ms).toBeLessThan(1_000);
    expect(searched.ms).toBeLessThan(5_000);
    expect(mentions.ms).toBeLessThan(5_000);
    expect(sensitive.ms).toBeLessThan(5_000);
    expect(opened.value.length).toBeGreaterThan(0);
    expect(searched.value.length).toBeGreaterThan(0);
    expect(mentions.value).toBeDefined();
    expect(sensitive.value.total).toBeGreaterThan(0);

    console.log(`[perf-v040] index=${indexed.ms.toFixed(1)}ms open=${opened.ms.toFixed(1)}ms `
      + `search=${searched.ms.toFixed(1)}ms currentMentions=${mentions.ms.toFixed(1)}ms `
      + `currentSensitive=${sensitive.ms.toFixed(1)}ms`);
  });
});
