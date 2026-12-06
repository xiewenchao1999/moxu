import { describe, expect, it } from "vitest";
import { NovelRepository } from "../src/vault/repository";
import type { ProjectRecord } from "../src/domain/types";

interface ScanFile {
  path: string;
  stat: { mtime: number; size: number };
}

function scanRepo(paths: Record<string, string>, options: { delayRead?: (path: string) => Promise<void>; cacheFm?: Record<string, unknown> } = {}) {
  const files = new Map(Object.entries(paths).map(([path, raw]) => [path, {
    path, stat: { mtime: 1, size: raw.length },
  }]));
  const vault = {
    getMarkdownFiles: () => [...files.values()],
    read: async (file: ScanFile) => {
      await options.delayRead?.(file.path);
      return paths[file.path];
    },
    cachedRead: async (file: ScanFile) => {
      await options.delayRead?.(file.path);
      return paths[file.path];
    },
  };
  const metadataCache = {
    getFileCache: () => ({ links: [], frontmatter: options.cacheFm }),
    getFirstLinkpathDest: (link: string) => {
      const target = link.split(/[|#]/)[0].split("/").pop()?.replace(/\.md$/i, "");
      const path = [...files.keys()].find((candidate) => candidate.split("/").pop()?.replace(/\.md$/i, "") === target);
      return path ? { path } : undefined;
    },
  };
  const app = { vault, metadataCache } as never;
  return { repo: new NovelRepository(app), files, paths };
}

const project: ProjectRecord = {
  path: "书/书.md",
  folder: "书",
  title: "书",
  chapterFolder: "书",
  exportFolder: "书/导出",
  dailyGoal: 1000,
};

describe("repository scan boundaries", () => {
  it("does not ingest exports nested inside the chapter folder", async () => {
    const { repo } = scanRepo({
      [project.path]: "---\ntype: project\n---\n",
      "书/第一章.md": "---\norder: 10\n---\n正文\n",
      "书/导出/书-手稿.md": "# 书\n\n## 第一章\n\n上一次导出的整本书。\n",
      "书/人物/林澈.md": "---\ntype: character\n---\n",
    });
    const snapshot = await repo.loadSnapshot(project);
    expect(snapshot.chapters.map((chapter) => chapter.path)).toEqual(["书/第一章.md"]);
    expect(snapshot.entities).toHaveLength(1);
  });

  it("loads multiple evidence-linked change notes and preserves unresolved prior references", async () => {
    const { repo } = scanRepo({
      [project.path]: "---\ntype: project\n---\n",
      "书/正文/第一章.md": "---\ntype: chapter\n---\n正文\n",
      "书/人物/林澈.md": "---\ntype: character\n---\n",
      "书/变化/交出信.md": `---
type: change
title: 交出信
status: actual
chapter: "[[第一章]]"
evidence: "码头对峙"
characters: ["[[林澈]]"]
choice: 她交出信
consequence: 阿照被迫开口
after: 双方不再隐瞒
prior: ["[[旧变化]]"]
---
正文备注保留。
`,
    });
    const snapshot = await repo.loadSnapshot(project);
    expect(snapshot.changes).toHaveLength(1);
    expect(snapshot.changes[0]).toMatchObject({
      title: "交出信", status: "actual", chapter: "书/正文/第一章.md",
      evidence: "码头对峙", choice: "她交出信", consequence: "阿照被迫开口",
      after: "双方不再隐瞒", prior: ["missing:旧变化"],
    });
    expect(snapshot.changes[0].characters).toEqual(["书/人物/林澈.md"]);
    expect((snapshot.changes[0].formValues?.characters as Array<{ value: string }>).map((item) => item.value)).toEqual(["书/人物/林澈"]);
    expect((snapshot.changes[0].formValues?.prior as Array<{ value: string }>).map((item) => item.value)).toEqual(["旧变化"]);
    expect(snapshot.changes[0].frontmatter?.characters).toEqual(["[[林澈]]"]);
    expect(snapshot.changes[0].frontmatter?.type).toBe("change");
  });

  it("does not normalize complex character lists into editable safe form values", async () => {
    const { repo } = scanRepo({
      [project.path]: "---\ntype: project\n---\n",
      "书/变化/复杂.md": `---
type: change
chapter: null
characters:
  - "[[林澈]]"
  - 7
  - path: "[[阿照]]"
    role: 视角
prior: []
---
`,
    });
    const snapshot = await repo.loadSnapshot(project);
    const change = snapshot.changes[0];
    expect(change.frontmatter?.characters).toHaveLength(3);
    const formCharacters = change.formValues?.characters as unknown[];
    expect(formCharacters).toHaveLength(3);
    expect(formCharacters[1]).toBe(7);
    expect(formCharacters[2]).toMatchObject({ path: "[[阿照]]", role: "视角" });
    expect(change.relationOrigins?.characters).toBeUndefined();
  });

  it("resolves aliases and anchors while retaining their exact original link text", async () => {
    const { repo } = scanRepo({
      [project.path]: "---\ntype: project\n---\n",
      "书/变化/前因.md": "---\ntype: change\n---\n",
      "书/变化/后果.md": `---
type: change
prior: ["[[书/变化/前因#原因|旧称]]"]
---
`,
    });
    const snapshot = await repo.loadSnapshot(project);
    const change = snapshot.changes.find((item) => item.path === "书/变化/后果.md")!;
    expect(change.relationOrigins?.prior?.[0]).toMatchObject({
      raw: "[[书/变化/前因#原因|旧称]]",
      resolved: "书/变化/前因.md",
    });
    expect((change.formValues?.prior as Array<{ value: string }>).map((item) => item.value)).toEqual(["书/变化/前因"]);
  });

  it("refuses identical chapter and export folders instead of recursively exporting", async () => {
    const { repo } = scanRepo({ [project.path]: "---\ntype: project\n---\n" });
    await expect(repo.loadSnapshot({ ...project, exportFolder: "书" })).rejects.toThrow(/导出文件夹/);
  });

  it("does not treat an unclosed opening horizontal rule as invalid YAML", async () => {
    const { repo } = scanRepo({
      [project.path]: "---\ntype: project\n---\n",
      "书/正文/开场.md": "---\n这是正文水平线，不是完整属性区。\n\n后续必须保留。\n",
    });
    const snapshot = await repo.loadSnapshot({ ...project, chapterFolder: "书/正文" });
    expect(snapshot.invalid).toHaveLength(0);
    expect(snapshot.chapters).toHaveLength(1);
    expect(snapshot.chapters[0].wordCount).toBeGreaterThan(0);
  });

  it("marks a chapter read during an external modification as unsafe", async () => {
    const chapterPath = "书/第一章.md";
    const { repo, files } = scanRepo({
      [project.path]: "---\ntype: project\n---\n",
      [chapterPath]: "---\nsummary: 旧摘要\n---\n旧正文\n",
    }, {
      delayRead: async (path) => {
        if (path === chapterPath) files.get(path)!.stat.mtime = 11;
      },
    });
    const snapshot = await repo.loadSnapshot(project);
    expect(snapshot.chapters[0].readError).toMatch(/读取期间/);
    expect(snapshot.chapters[0].mtime).toBe(1);
    expect(files.get(chapterPath)!.stat.mtime).toBe(11);
  });

  it("does not resurrect old metadata after frontmatter was removed", async () => {
    const { repo } = scanRepo({
      [project.path]: "---\ntype: project\n---\n",
      "书/第一章.md": "# 第一章\n\n正文没有属性区。\n",
    }, { cacheFm: { type: "chapter", order: 10, summary: "缓存旧摘要", goal: "缓存旧目标" } });
    const snapshot = await repo.loadSnapshot(project, true, true);
    expect(snapshot.chapters[0].summary).toBeUndefined();
    expect(snapshot.chapters[0].goal).toBeUndefined();
    expect(snapshot.chapters[0].order).toBeUndefined();
  });

  it("does not merge stale metadata cache over a successful raw parse", async () => {
    const { repo } = scanRepo({
      [project.path]: "---\ntype: project\n---\n",
      "书/第一章.md": "---\ntype: chapter\n---\n正文\n",
    }, { cacheFm: { type: "chapter", order: 10, summary: "已删除的旧摘要" } });
    const snapshot = await repo.loadSnapshot(project, true, true);
    expect(snapshot.chapters[0].order).toBeUndefined();
    expect(snapshot.chapters[0].summary).toBeUndefined();
  });
});
