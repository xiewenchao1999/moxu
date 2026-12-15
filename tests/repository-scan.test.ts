import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NovelRepository } from "../src/vault/repository";
import type { ProjectRecord } from "../src/domain/types";
import { sortChapters } from "../src/domain/manuscript";
import { chapterNavigationTarget } from "../src/ui/interaction-model";

interface ScanFile {
  path: string;
  stat: { mtime: number; size: number };
}

function scanRepo(paths: Record<string, string>, options: {
  delayRead?: (path: string) => Promise<void>;
  cacheFm?: Record<string, unknown>;
  cacheLinks?: (path: string) => unknown[];
} = {}) {
  const files = new Map(Object.entries(paths).map(([path, raw]) => [path, {
    path, basename: path.split("/").pop()?.replace(/\.md$/i, "") ?? path, stat: { mtime: 1, size: raw.length },
  }]));
  const vault = {
    getMarkdownFiles: () => [...files.values()],
    getFileByPath: (path: string) => files.get(path),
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
    getFileCache: (file: ScanFile) => ({ links: options.cacheLinks?.(file.path) ?? [], frontmatter: options.cacheFm }),
    getFirstLinkpathDest: (link: string, sourcePath?: string) => {
      const target = link.split(/[|#]/)[0].replace(/\.md$/i, "");
      if (target.includes("/")) {
        const relative = sourcePath?.split("/").slice(0, -1).join("/");
        const candidates = [target, relative ? `${relative}/${target}` : "", target.startsWith("甲/") || target.startsWith("乙/") ? `书/世界观/${target}` : ""].filter(Boolean);
        const path = candidates.find((candidate) => files.has(`${candidate}.md`) || files.has(candidate));
        return path ? { path: files.has(`${path}.md`) ? `${path}.md` : path } : undefined;
      }
      const path = [...files.keys()].find((candidate) => candidate.split("/").pop()?.replace(/\.md$/i, "") === target);
      return path ? { path } : undefined;
    },
  };
  const app = { vault, metadataCache } as never;
  return { repo: new NovelRepository(app), files, paths, vault, metadataCache };
}

const project: ProjectRecord = {
  path: "书/书.md",
  folder: "书",
  title: "书",
  chapterFolder: "书",
  dailyGoal: 1000,
};

describe("chapter navigation from real Markdown metadata", () => {
  it("uses the same filename-order fallback and duplicate-order tiebreak as the snapshot", async () => {
    const { repo } = scanRepo({
      [project.path]: "---\ntype: project\n---\n",
      "书/正文/b.md": "---\ntype: chapter\ntitle: B\norder: 10\n---\nB\n",
      "书/正文/a.md": "---\ntype: chapter\ntitle: A\norder: 10\n---\nA\n",
      "书/正文/c.md": "---\ntype: chapter\ntitle: C\n---\nC\n",
    });
    const snapshot = await repo.loadSnapshot({ ...project, chapterFolder: "书/正文" });
    const chapters = sortChapters(snapshot.chapters);
    expect(chapters.map((chapter) => chapter.path)).toEqual([
      "书/正文/a.md",
      "书/正文/b.md",
      "书/正文/c.md",
    ]);
    const fromA = chapterNavigationTarget(chapters, "书/正文/a.md", "next");
    expect(fromA.target?.path).toBe("书/正文/b.md");
    const fromB = chapterNavigationTarget(chapters, fromA.target!.path, "next");
    expect(fromB.target?.path).toBe("书/正文/c.md");
    expect(chapterNavigationTarget(chapters, fromB.target!.path, "next").boundary).toBe("last");
  });
});

describe("repository scan boundaries", () => {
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

  it("FR-26: keeps parse/read diagnostics for entities, changes, threads and arcs without changing chapter invalid issues", async () => {
    const { repo } = scanRepo({
      [project.path]: "---\ntype: project\n---\n",
      "书/正文/章.md": "---\ntype: chapter\n---\n正文\n",
      "书/人物/坏.md": "---\ntype: character\nstate: [broken\n---\n",
      "书/变化/坏.md": "---\ntype: change\nchoice: [broken\n---\n",
      "书/伏笔/坏.md": "---\ntype: foreshadow\nstatus: [broken\n---\n",
      "书/卷弧/坏.md": "---\ntype: arc\ngoal: [broken\n---\n",
    });
    const snapshot = await repo.loadSnapshot({ ...project, chapterFolder: "书/正文" }, true, true);
    expect(snapshot.invalid).toHaveLength(0);
    expect(snapshot.entities[0].parseError).toContain("YAML");
    expect(snapshot.changes[0].parseError).toContain("YAML");
    expect(snapshot.threads[0].parseError).toContain("YAML");
    expect(snapshot.arcs[0].parseError).toContain("YAML");
    expect(snapshot.chapters[0].bodySha256).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(snapshot.chapters[0].fileCreatedTime).toBeUndefined();
  });

  it("FR-27/28: readLatestNote uses vault.read and returns current raw text plus finite ctime", async () => {
    const chapterPath = "书/正文/章.md";
    const { repo, files } = scanRepo({
      [project.path]: "---\ntype: project\n---\n",
      [chapterPath]: "---\ntype: chapter\n---\n最新正文\n",
    });
    files.get(chapterPath)!.stat = { mtime: 1, size: 1, ctime: 42 } as never;
    const latest = await repo.readLatestNote(chapterPath);
    expect(latest?.raw).toContain("最新正文");
    expect(latest?.fileCreatedTime).toBe(42);
    await expect(repo.readLatestNote("missing.md")).resolves.toBeUndefined();
  });

  it("does not mistake a project changed during read for a deleted project", async () => {
    const { repo, files } = scanRepo({
      [project.path]: "---\ntype: project\ntitle: 读取前\n---\n",
    }, {
      delayRead: async (path) => {
        if (path === project.path) files.get(path)!.stat.mtime = 2;
      },
    });
    await expect(repo.findProjects([project.path])).rejects.toThrow(/项目索引.*读取期间发生变化/);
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

  it("uses body links rather than YAML plan links for resolved context paths", async () => {
    const { repo } = scanRepo({
      [project.path]: "---\ntype: project\n---\n",
      "书/正文/第一章.md": `---
type: chapter
outline: "[[未来规则]]"
---
正文有 [[甲/旧印]]、[[旧印]]、[[旧印.md#规则]]，以及代码 \`[[示例规则]]\`、%% [[批注规则]] %% 和 <!-- [[HTML规则]] -->。
`,
      "书/世界观/甲/旧印.md": "---\ntype: rule\n---\n",
      "书/世界观/乙/旧印.md": "---\ntype: rule\n---\n",
      "书/世界观/未来规则.md": "---\ntype: rule\n---\n",
    });
    const snapshot = await repo.loadSnapshot({ ...project, chapterFolder: "书/正文" });
    const chapter = snapshot.chapters[0];
    expect(chapter.linkedPaths).toEqual(["书/世界观/甲/旧印.md"]);
    expect(chapter.ambiguousLinks).toEqual(["旧印"]);
    expect(chapter.links).toEqual(["旧印"]);
    expect(chapter.linkedPaths).not.toContain("书/世界观/示例规则.md");
    expect(chapter.linkedPaths).not.toContain("书/世界观/乙/旧印.md");
    expect(chapter.linkedPaths).not.toContain("书/世界观/未来规则.md");
  });

  it("fails closed on ambiguous chapter property links instead of choosing one same-named entity", async () => {
    const { repo } = scanRepo({
      [project.path]: "---\ntype: project\n---\n",
      "书/正文/章.md": "---\ntype: chapter\nlocation: \"[[灯塔]]\"\ncharacters: \"[[林澈]]\"\n---\n正文\n",
      "书/地点/甲/灯塔.md": "---\ntype: location\nstate: 甲灯塔\n---\n",
      "书/地点/乙/灯塔.md": "---\ntype: location\nstate: 乙灯塔\n---\n",
      "书/人物/甲/林澈.md": "---\ntype: character\n---\n",
      "书/人物/乙/林澈.md": "---\ntype: character\n---\n",
    });
    const snapshot = await repo.loadSnapshot({ ...project, chapterFolder: "书/正文" });
    const chapter = snapshot.chapters[0];
    expect(chapter.location).toBe("ambiguous:灯塔");
    expect(chapter.pov).toBeUndefined();
    expect(chapter.characters).toEqual(["ambiguous:林澈"]);
    expect(chapter.formValues?.location).toBe("灯塔");
  });

  it("keeps an explicit full property path precise even when short links are ambiguous", async () => {
    const { repo } = scanRepo({
      [project.path]: "---\ntype: project\n---\n",
      "书/正文/章.md": "---\ntype: chapter\nlocation: \"[[书/地点/甲/灯塔]]\"\n---\n正文\n",
      "书/地点/甲/灯塔.md": "---\ntype: location\nstate: 甲灯塔\n---\n",
      "书/地点/乙/灯塔.md": "---\ntype: location\nstate: 乙灯塔\n---\n",
    });
    const snapshot = await repo.loadSnapshot({ ...project, chapterFolder: "书/正文" });
    expect(snapshot.chapters[0].location).toBe("书/地点/甲/灯塔.md");
  });

  it("reports unresolved body links using Obsidian cache link targets, not bracketed original text", async () => {
    const { repo } = scanRepo({
      [project.path]: "---\ntype: project\n---\n",
      "书/正文/章.md": "---\ntype: chapter\n---\n正文 [[不存在]] 与 [[也不存在|别名]]。\n",
    }, {
      cacheLinks: () => [
        { link: "不存在", original: "[[不存在]]", displayText: "不存在" },
        { link: "也不存在", original: "[[也不存在|别名]]", displayText: "别名" },
      ],
    });
    const snapshot = await repo.loadSnapshot({ ...project, chapterFolder: "书/正文" });
    expect(snapshot.chapters[0].unresolvedLinks).toEqual(["不存在", "别名"]);
  });

  it("reuses exact-raw parse, hash, word count and links without weakening equal-length invalidation", async () => {
    const paths: Record<string, string> = {
      [project.path]: "---\ntype: project\n---\n",
      "书/正文/章.md": "---\ntype: chapter\norder: 10\n---\n正文 [[甲/旧印]]。\n",
      "书/世界观/甲/旧印.md": "---\ntype: rule\n---\n",
    };
    const env = scanRepo(paths);
    const first = await env.repo.loadSnapshot({ ...project, chapterFolder: "书/正文" }, true, true);
    const chapterPath = first.chapters[0].path;
    const firstChapter = first.chapters[0];
    expect(firstChapter.contentSha256).toMatch(/^[a-f0-9]{64}$/);
    const cached = (env.repo as unknown as { snapshotRawCache: { get: (path: string, raw: string) => unknown } }).snapshotRawCache;
    const entryBefore = cached.get(chapterPath, paths[chapterPath]) as { wordCount: number; contentSha256: string };
    expect(entryBefore.wordCount).toBeGreaterThan(0);
    // Mutate the cached derived value to prove the second load reuses the same entry.
    entryBefore.wordCount = 99999;
    const second = await env.repo.loadSnapshot({ ...project, chapterFolder: "书/正文" }, true, true);
    expect(second.chapters[0].wordCount).toBe(99999);
    entryBefore.wordCount = firstChapter.wordCount;

    const changed = paths[chapterPath].replace("10", "20");
    expect(changed.length).toBe(paths[chapterPath].length);
    paths[chapterPath] = changed;
    const third = await env.repo.loadSnapshot({ ...project, chapterFolder: "书/正文" }, true, true);
    expect(third.chapters[0].order).toBe(20);
    expect(third.chapters[0].contentSha256).not.toBe(firstChapter.contentSha256);
  });

  it("reuses chapter records when project discovery only adds optional hashes", async () => {
    const { repo } = scanRepo({
      [project.path]: "---\ntype: project\n---\n",
      "书/正文/章.md": "---\ntype: chapter\n---\n正文\n",
    });
    const first = await repo.loadSnapshot({ ...project, chapterFolder: "书/正文" }, true, false);
    const discovered = { ...project, chapterFolder: "书/正文", contentSha256: "a".repeat(64), metadataSha256: "b".repeat(64) };
    const second = await repo.loadSnapshot(discovered, true, false);
    expect(second.chapters).toBe(first.chapters);
    expect(second.project.contentSha256).toBe("a".repeat(64));
    expect(second.project.metadataSha256).toBe("b".repeat(64));
  });

  it("invalidates whole-snapshot reuse when an external explicit relation target disappears", async () => {
    const paths: Record<string, string> = {
      [project.path]: "---\ntype: project\n---\n",
      "书/正文/章.md": "---\ntype: chapter\nlocation: \"[[书/地点/甲/灯塔]]\"\n---\n正文\n",
      "书/地点/甲/灯塔.md": "---\ntype: location\n---\n",
      "书/地点/乙/灯塔.md": "---\ntype: location\n---\n",
    };
    const env = scanRepo(paths);
    const first = await env.repo.loadSnapshot({ ...project, chapterFolder: "书/正文" }, true, true);
    expect(first.chapters[0].location).toBe("书/地点/甲/灯塔.md");

    // Keep the same basename and all project raw hashes; only the explicit
    // full-path destination disappears. Reusing the whole snapshot would be
    // stale even though the global short-link ambiguity count is unchanged.
    env.files.delete("书/地点/甲/灯塔.md");
    delete paths["书/地点/甲/灯塔.md"];
    const second = await env.repo.loadSnapshot({ ...project, chapterFolder: "书/正文" }, true, false);
    expect(second).not.toBe(first);
    expect(second.chapters[0].location).toBe("missing:灯塔");
  });

  it("survives circular YAML aliases in read-only form values without failing the signature", async () => {
    const raw = "---\ntype: chapter\ncharacters: &a\n  role: *a\n---\n正文\n";
    const { repo } = scanRepo({
      [project.path]: "---\ntype: project\n---\n",
      "书/正文/章.md": raw,
    });
    const snapshot = await repo.loadSnapshot({ ...project, chapterFolder: "书/正文" }, true, true);
    expect(snapshot.chapters).toHaveLength(1);
    expect(snapshot.chapters[0].frontmatter).toBeDefined();
  });

  it("invalidates whole-snapshot reuse when a failed read gets updated native metadata", async () => {
    const paths: Record<string, string> = {
      [project.path]: "---\ntype: project\n---\n",
      "书/人物/甲.md": "---\ntype: character\n---\n",
    };
    const env = scanRepo(paths);
    let denied = true;
    const failRead = async (file: { path: string }) => {
      if (denied && file.path === "书/人物/甲.md") throw new Error("denied");
      return paths[file.path];
    };
    env.vault.read = failRead;
    env.vault.cachedRead = failRead;
    let alias = "旧名";
    env.metadataCache.getFileCache = (file: ScanFile) =>
      file.path === "书/人物/甲.md" ? { links: [], frontmatter: { type: "character", custom: alias } } : { links: [], frontmatter: { type: "project" } };
    const first = await env.repo.loadSnapshot(project, true, false);
    expect(first.entities).toHaveLength(1);
    expect(first.entities[0].frontmatter?.custom).toBe("旧名");
    alias = "新名";
    const second = await env.repo.loadSnapshot(project, true, false);
    expect(second).not.toBe(first);
    expect(second.entities[0].frontmatter?.custom).toBe("新名");
    denied = false;
    const third = await env.repo.loadSnapshot(project, true, false);
    expect(third.entities[0].frontmatter?.custom).toBeUndefined();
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

describe("chapter navigation from real on-disk Markdown bytes", () => {
  it("loads UTF-8 files from disk and resolves the same filename-order navigation", async () => {
    const root = mkdtempSync(join(tmpdir(), "moxu-navigation-bytes-"));
    const files = [
      { path: "书/书.md", raw: "---\ntype: project\n---\n" },
      { path: "书/正文/a.md", raw: "---\ntype: chapter\ntitle: A\norder: 10\n---\r\nA\r\n" },
      { path: "书/正文/b.md", raw: "---\ntype: chapter\ntitle: B\norder: 10\n---\nB\n" },
      { path: "书/正文/c.md", raw: "---\ntype: chapter\ntitle: C\n---\nC\n" },
    ];
    try {
      for (const file of files) {
        const full = join(root, ...file.path.split("/"));
        mkdirSync(join(full, ".."), { recursive: true });
        writeFileSync(full, Buffer.from(file.raw, "utf8"));
      }
      const vaultFiles = files.slice(1).map((file) => {
        const full = join(root, ...file.path.split("/"));
        return {
          path: file.path,
          basename: file.path.split("/").pop()!.replace(/\.md$/i, ""),
          stat: statSync(full),
        };
      });
      const vault = {
        getMarkdownFiles: () => vaultFiles,
        read: async (file: { path: string }) => readFileSync(join(root, ...file.path.split("/")), "utf8"),
        cachedRead: async (file: { path: string }) => readFileSync(join(root, ...file.path.split("/")), "utf8"),
      };
      const metadataCache = {
        getFileCache: () => ({ links: [] }),
        getFirstLinkpathDest: () => undefined,
      };
      const repo = new NovelRepository({ vault, metadataCache } as never);
      const snapshot = await repo.loadSnapshot({ ...project, chapterFolder: "书/正文" }, true, true);
      const chapters = sortChapters(snapshot.chapters);
      expect(chapters.map((chapter) => chapter.path)).toEqual([
        "书/正文/a.md",
        "书/正文/b.md",
        "书/正文/c.md",
      ]);
      const next = chapterNavigationTarget(chapters, chapters[0].path, "next");
      expect(next.target?.path).toBe("书/正文/b.md");
      expect(chapterNavigationTarget(chapters, chapters[2].path, "next").boundary).toBe("last");
      expect(readFileSync(join(root, "书/正文/a.md"), "utf8")).toBe(files[1].raw);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
