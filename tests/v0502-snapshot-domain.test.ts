import { describe, expect, it } from "vitest";
import { NovelRepository } from "../src/vault/repository";
import { parseFrontmatterForRead, parseFrontmatterForReadDetailed } from "../src/domain/frontmatter";
import { countWords, countWordsFromManuscript, manuscriptBody, maskNonProseExamples } from "../src/domain/manuscript";
import { hashReviewBody } from "../src/domain/review-fingerprint";
import type { ProjectRecord } from "../src/domain/types";

interface FakeFile {
  path: string;
  basename: string;
  raw: string;
  stat: { mtime: number; size: number; ctime: number };
}

function createEnv(initial: Record<string, string>) {
  const files = new Map<string, FakeFile>();
  let tick = 1;
  for (const [path, raw] of Object.entries(initial)) {
    files.set(path, {
      path,
      basename: path.split("/").pop()!.replace(/\.md$/i, ""),
      raw,
      stat: { mtime: tick++, size: raw.length, ctime: 10 },
    });
  }
  const vault = {
    getMarkdownFiles: () => [...files.values()],
    getFileByPath: (path: string) => files.get(path),
    read: async (file: FakeFile) => file.raw,
    cachedRead: async (file: FakeFile) => file.raw,
  };
  const metadataCache = {
    getFileCache: (file: FakeFile | undefined) => {
      if (!file) return null;
      const links: Array<{ link: string; original: string; displayText: string }> = [];
      for (const match of file.raw.matchAll(/(?<!!)\[\[([^\]]+)\]\]/g)) {
        const target = match[1].split("|")[0].split("#")[0].trim();
        links.push({ link: target, original: `[[${match[1]}]]`, displayText: match[1].split("|")[1] ?? target });
      }
      return { links, frontmatter: {} };
    },
    getFirstLinkpathDest: (link: string) => {
      const target = link.split("|")[0].split("#")[0].split("/").pop()!.replace(/\.md$/i, "");
      for (const file of files.values()) {
        if (file.basename === target) return { path: file.path };
      }
      return undefined;
    },
  };
  const repo = new NovelRepository({ vault, metadataCache } as never);
  const touch = (path: string, raw: string) => {
    const file = files.get(path)!;
    file.raw = raw;
    file.stat.mtime = tick++;
    file.stat.size = raw.length;
  };
  return { repo, files, touch };
}

const project: ProjectRecord = {
  path: "书/书.md",
  folder: "书",
  title: "书",
  chapterFolder: "书/正文",
  dailyGoal: 1000,
};

function filesFixture(): Record<string, string> {
  return {
    [project.path]: "---\ntype: project\ntitle: 书\n---\n",
    "书/人物/林澈.md": "---\ntype: character\ntitle: 林澈\naliases: [阿澈]\n---\n设定 [[第一章]]\n",
    "书/正文/第一章.md": "---\ntype: chapter\ntitle: 第一章\norder: 10\npov: \"[[林澈]]\"\ncharacters:\n  - \"[[林澈]]\"\n---\n正文 [[林澈]] 与 [[林澈]]。\n",
    "书/正文/第二章.md": "---\ntype: chapter\ntitle: 第二章\norder: 20\n---\n第二章正文。\n",
  };
}

describe("v0.5.2 领域层快照读取优化回归", () => {
  it("parseFrontmatterForReadDetailed 与读取接口返回值一致并标记校验路径", () => {
    const samples = [
      "纯正文",
      "---\n---\n正文\n",
      "---\ntype: chapter\norder: 10\n---\n正文\n",
      "---\ntype: chapter\ncharacters:\n  - \"[[林澈]]\"\n---\n正文\n",
      "---\ntype: character\nstate: [broken\n---\n",
      "---\ntype: chapter\n",
    ];
    for (const raw of samples) {
      let expected: unknown;
      let expectedError: string | undefined;
      try { expected = parseFrontmatterForRead(raw); } catch (error) { expectedError = error instanceof Error ? error.message : String(error); }
      let actual: unknown;
      let actualError: string | undefined;
      let detail: ReturnType<typeof parseFrontmatterForReadDetailed> | undefined;
      try {
        detail = parseFrontmatterForReadDetailed(raw);
        actual = detail.frontmatter;
      } catch (error) { actualError = error instanceof Error ? error.message : String(error); }
      expect(actualError).toBe(expectedError);
      expect(actual).toEqual(expected);
      if (detail) expect(detail.audited).toBe(true);
    }
    // 原生解析器安全快路径：结果一致但 audited=false，由读取方决定是否再做完整校验。
    const native = (yaml: string) => ({ type: yaml.includes("chapter") ? "chapter" : "note", order: null });
    const safe = parseFrontmatterForReadDetailed("---\ntype: chapter\norder:\n---\n正文", native);
    expect(safe.audited).toBe(false);
    expect(safe.frontmatter).toEqual({ type: "chapter", order: null });
    expect(parseFrontmatterForReadDetailed("---\ntype: chapter\norder: 10\n---\n", native).frontmatter).toEqual({ type: "chapter", order: 10 });
  });

  it("countWordsFromManuscript 与 countWords 在各正文形态下一致（含增补平面汉字与 CRLF）", () => {
    const raws = [
      "---\ntype: chapter\n---\n你好，世界！\n",
      "---\ntype: chapter\n---\n你好，世界！\n\n\n第二段  𠀀  \n",
      "---\ntype: chapter\n---\n[[林澈|她]]看向[[灯塔#顶层]]。![[图片.png]]\n",
      "---\ntype: chapter\n---\n> [!author] 备注\n> 这段不计入。\n\n正文 `code` 与 ```块```。\n",
      "---\ntype: chapter\n---\n[引用][ref] 与 ![图](a.png)\n\n[ref]: https://example.com\n",
      "---\ntype: chapter\n---\r\n第一行\r\n\r\n第二行\r\n",
      "无属性区正文：[[林澈]] 与 123 个词。",
    ];
    for (const raw of raws) {
      const body = manuscriptBody(raw);
      expect(countWordsFromManuscript(body, "mixed")).toBe(countWords(raw, "mixed"));
      expect(countWordsFromManuscript(body, "characters")).toBe(countWords(raw, "characters"));
    }
    expect(countWords("你好，世界！\n\n**走吧**。", "characters")).toBe(6);
    expect(countWords("[[林澈|她]]看向[[灯塔#顶层]]。![[图片.png]]")).toBe(5);
  });

  it("maskNonProseExamples 快路径与含代码/注释/百分号阻断时的行为一致", () => {
    const masked = (hidden: string) => `正文 ${" ".repeat(hidden.length)} 尾`;
    expect(maskNonProseExamples("普通正文 [[林澈]]")).toBe("普通正文 [[林澈]]");
    expect(maskNonProseExamples("正文 `code` 尾")).toBe(masked("`code`"));
    expect(maskNonProseExamples("正文 %%批注%% 尾")).toBe(masked("%%批注%%"));
    expect(maskNonProseExamples("正文 <!-- 注释 --> 尾")).toBe(masked("<!-- 注释 -->"));
    expect(maskNonProseExamples("正文 ```块``` 尾")).toBe(masked("```块```"));
  });

  it("冷重载内容未变时复用记录对象但返回新快照包装；无变化热重载复用原快照", async () => {
    const env = createEnv(filesFixture());
    const first = await env.repo.loadSnapshot(project, true, true);
    const second = await env.repo.loadSnapshot(project, true, true);
    expect(second).not.toBe(first);
    expect(second.chapters).not.toBe(first.chapters);
    expect(second.chapters[0]).toBe(first.chapters[0]);
    expect(second.entities[0]).toBe(first.entities[0]);
    expect(second.chapters.map((chapter) => chapter.bodySha256))
      .toEqual(first.chapters.map((chapter) => chapter.bodySha256));
    const hot = await env.repo.loadSnapshot(project, true, false);
    expect(hot).toBe(second);
    expect(hot.chapters).toBe(second.chapters);
  });

  it("单章变化后重载更新变化记录，未变记录与其他文件数据一致", async () => {
    const env = createEnv(filesFixture());
    const first = await env.repo.loadSnapshot(project, true, true);
    const untouchedChapter = first.chapters.find((chapter) => chapter.path === "书/正文/第二章.md")!;
    const entityBefore = first.entities[0];
    const nextRaw = "---\ntype: chapter\ntitle: 第一章\norder: 30\nstatus: revising\npov: \"[[林澈]]\"\ncharacters:\n  - \"[[林澈]]\"\n---\n第一章正文已改写。\n";
    env.touch("书/正文/第一章.md", nextRaw);
    const reloaded = await env.repo.loadSnapshot(project, true, false);
    expect(reloaded).not.toBe(first);
    const changed = reloaded.chapters.find((chapter) => chapter.path === "书/正文/第一章.md")!;
    const untouchedAfter = reloaded.chapters.find((chapter) => chapter.path === "书/正文/第二章.md")!;
    expect(changed.order).toBe(30);
    expect(changed.status).toBe("revising");
    expect(changed.body).toContain("第一章正文已改写");
    expect(changed.bodySha256).toBe(hashReviewBody(nextRaw));
    expect(untouchedAfter).toEqual(untouchedChapter);
    expect(reloaded.entities[0]).toEqual(entityBefore);

    // 新仓库权威全量结果与复用结果逐字段一致。
    const authoritative = await createEnv({ ...filesFixture(), "书/正文/第一章.md": nextRaw })
      .repo.loadSnapshot(project, true, true);
    expect(reloaded.chapters.map((chapter) => chapter.path)).toEqual(authoritative.chapters.map((chapter) => chapter.path));
    const withoutMtime = (record: unknown) => ({ ...(record as Record<string, unknown>), mtime: 0 });
    const authChanged = authoritative.chapters.find((chapter) => chapter.path === changed.path)!;
    const authUntouched = authoritative.chapters.find((chapter) => chapter.path === untouchedAfter.path)!;
    expect(withoutMtime(changed)).toEqual(withoutMtime(authChanged));
    expect(withoutMtime(untouchedAfter)).toEqual(withoutMtime(authUntouched));
  });

  it("无属性区章节与非章节缓存条目在项目范围变化后补齐派生字段", async () => {
    const env = createEnv({
      [project.path]: "---\ntype: project\ntitle: 书\n---\n",
      "书/正文/无属性.md": "没有 YAML 的正文，引用 [[林澈]]。\n",
      "书/人物/林澈.md": "---\ntype: character\n---\n",
      "书/随笔/随手记.md": "---\ntitle: 随手记\n---\n随手记正文，引用 [[林澈]]。\n",
    });
    const first = await env.repo.loadSnapshot({ ...project, chapterFolder: "书/正文" }, true, true);
    const untypedChapter = first.chapters.find((chapter) => chapter.path === "书/正文/无属性.md")!;
    expect(untypedChapter.wordCount).toBeGreaterThan(0);
    expect(untypedChapter.links).toContain("林澈");
    expect(untypedChapter.bodySha256).toBe(hashReviewBody("没有 YAML 的正文，引用 [[林澈]]。\n"));
    expect(first.chapters.find((chapter) => chapter.path === "书/随笔/随手记.md")).toBeUndefined();

    // 扩大章节范围后，同一原文的缓存条目应按章节补算字数/链接/复核哈希。
    const wider = await env.repo.loadSnapshot({ ...project, chapterFolder: "书" }, true, true);
    const promoted = wider.chapters.find((chapter) => chapter.path === "书/随笔/随手记.md")!;
    expect(promoted.wordCount).toBeGreaterThan(0);
    expect(promoted.links).toContain("林澈");
    expect(promoted.bodySha256).toBe(hashReviewBody("---\ntitle: 随手记\n---\n随手记正文，引用 [[林澈]]。\n"));
  });
});
