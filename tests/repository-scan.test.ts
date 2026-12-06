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
    getFirstLinkpathDest: () => undefined,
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
