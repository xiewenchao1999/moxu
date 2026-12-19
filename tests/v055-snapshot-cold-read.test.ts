import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { NovelRepository } from "../src/vault/repository";
import { parseFrontmatter, parseFrontmatterFastRead, parseFrontmatterForReadDetailed } from "../src/domain/frontmatter";
import { hashReviewBody } from "../src/domain/review-fingerprint";
import { sha256Hex } from "../src/knowledge/sha256";
import type { ProjectRecord } from "../src/domain/types";

const project: ProjectRecord = {
  path: "书/书.md",
  folder: "书",
  title: "书",
  chapterFolder: "书/正文",
  dailyGoal: 1000,
};

interface MemFile {
  path: string;
  basename: string;
  stat: { mtime: number; size: number; ctime: number };
}

function memVault(initial: Record<string, string>) {
  const files = new Map<string, MemFile>();
  let tick = 1;
  for (const [path, raw] of Object.entries(initial)) {
    files.set(path, {
      path,
      basename: path.split("/").pop()!.replace(/\.md$/i, ""),
      stat: { mtime: tick++, size: raw.length, ctime: 10 },
    });
  }
  const vault = {
    getMarkdownFiles: () => [...files.values()],
    getFileByPath: (path: string) => files.get(path),
    read: vi.fn(async (file: MemFile) => initial[file.path] ?? ""),
    cachedRead: vi.fn(async (file: MemFile) => initial[file.path] ?? ""),
  };
  const metadataCache = {
    getFileCache: (file: MemFile | undefined) => {
      if (!file) return null;
      const raw = initial[file.path] ?? "";
      let frontmatter: Record<string, unknown> = {};
      try { frontmatter = parseFrontmatter(raw) ?? {}; } catch { frontmatter = {}; }
      return { frontmatter, links: [] };
    },
    getFirstLinkpathDest: () => undefined,
  };
  const repo = new NovelRepository({ vault, metadataCache } as never);
  return { repo, vault, metadataCache, files };
}

function diskVault(root: string, options: { failCachedRead?: Error } = {}) {
  const paths = ["书/正文/第一章.md", "书/人物/林澈.md", "书/正文/第二章.md"];
  const files: MemFile[] = paths.map((path) => {
    const full = join(root, ...path.split("/"));
    const stat = statSync(full);
    return {
      path,
      basename: path.split("/").pop()!.replace(/\.md$/i, ""),
      stat: { mtime: stat.mtimeMs, size: stat.size, ctime: stat.ctimeMs },
    };
  });
  const byPath = new Map(files.map((file) => [file.path, file]));
  const cachedRead = vi.fn(async (file: MemFile) => {
    if (options.failCachedRead) throw options.failCachedRead;
    return readFileSync(join(root, ...file.path.split("/")), "utf8");
  });
  const vault = {
    getMarkdownFiles: () => files,
    getFileByPath: (path: string) => byPath.get(path),
    read: async (file: MemFile) => readFileSync(join(root, ...file.path.split("/")), "utf8"),
    cachedRead,
    adapter: { getFullPath: (path: string) => join(root, ...path.split("/")) },
  };
  const metadataCache = {
    getFileCache: (file: MemFile | undefined) => {
      if (!file) return null;
      let frontmatter: Record<string, unknown> = {};
      try {
        frontmatter = parseFrontmatter(readFileSync(join(root, ...file.path.split("/")), "utf8")) ?? {};
      } catch { frontmatter = {}; }
      return { frontmatter, links: [] };
    },
    getFirstLinkpathDest: () => undefined,
  };
  const repo = new NovelRepository({ vault, metadataCache } as never);
  return { repo, vault, metadataCache, files, cachedRead, byPath };
}

describe("v0.5.5 冷读快速解析器", () => {
  it("严格子集结果与 parseFm 完全一致，超纲形态回退完整解析器", () => {
    const cases = [
      "type: chapter\norder: 10\ntitle: 第一章",
      "type: chapter\ncharacters:\n  - \"[[林澈]]\"\n  - \"[[阿照]]\"\nsummary: 雨夜",
      "type: character\naliases: [阿澈, 林澈]\nstate: null",
      "type: chapter\ncharacters: []\nrelations: {}",
      "type: foreshadow\ndeadline: 2027-02-15\nplanted: \"[[第一章]]\"",
      "type: chapter\n# 注释\norder: 20 # 行内注释\nsummary: '甲''乙'",
      "type: chapter\r\norder: 1\r\ncharacters:\r\n  - \"[[林澈]]\"\r\n",
    ];
    for (const yaml of cases) {
      const fast = parseFrontmatterFastRead(yaml);
      expect(fast, yaml).toBeDefined();
      expect(fast, yaml).toEqual(parseFrontmatter(`---\n${yaml}\n---\n正文`));
    }
    const fallbackCases = [
      "type: chapter\ntype: character",
      "type: [broken",
      "type: chapter\ncharacters:\n  - name: 林澈",
      "type: chapter\ncharacters:\n  - [嵌套]",
      "type: chapter\ncustom: \"a\\nb\"",
      "type: chapter\ncustom: .5",
      "type: chapter\ncustom: &a 1\ncopy: *a",
      "type: chapter\nrelations: { to: 甲 }",
      "type: chapter\n? [a, b]\n: value",
      "type: chapter\n__proto__: x",
    ];
    for (const yaml of fallbackCases) {
      expect(parseFrontmatterFastRead(yaml), yaml).toBeUndefined();
    }
  });

  it("原生快路径安全结果标记 fastValidated 但保持 audited=false", () => {
    const native = () => ({ type: "chapter", order: null });
    const detail = parseFrontmatterForReadDetailed("---\ntype: chapter\norder:\n---\n正文", native);
    expect(detail.audited).toBe(false);
    expect(detail.fastValidated).toBe(true);
    expect(detail.frontmatter).toEqual({ type: "chapter", order: null });
  });
});

describe("v0.5.5 冷启动读取调度", () => {
  it("桌面 adapter 路径直接并发读盘，结果与逐文件读取一致且不触发 cachedRead", async () => {
    const root = mkdtempSync(join(tmpdir(), "moxu-v055-direct-"));
    try {
      const rawChapter = "---\ntype: chapter\ntitle: 第一章\norder: 10\ncharacters:\n  - \"[[林澈]]\"\n---\n第一章正文，引用 [[林澈]]。\n";
      const rawEntity = "---\ntype: character\ntitle: 林澈\naliases: [阿澈]\n---\n设定。\n";
      const rawSecond = "---\ntype: chapter\ntitle: 第二章\norder: 20\n---\n第二章正文。\n";
      for (const [path, raw] of [
        ["书/正文/第一章.md", rawChapter],
        ["书/人物/林澈.md", rawEntity],
        ["书/正文/第二章.md", rawSecond],
      ] as const) {
        const full = join(root, ...path.split("/"));
        mkdirSync(join(full, ".."), { recursive: true });
        writeFileSync(full, raw, "utf8");
      }
      const env = diskVault(root);
      const snapshot = await env.repo.loadSnapshot(project, true, false);
      expect(env.cachedRead).not.toHaveBeenCalled();
      expect(snapshot.chapters.map((chapter) => chapter.path)).toEqual(["书/正文/第一章.md", "书/正文/第二章.md"]);
      const first = snapshot.chapters[0];
      expect(first.body).toBe(rawChapter);
      expect(first.contentSha256).toBe(sha256Hex(rawChapter));
      expect(first.bodySha256).toBe(hashReviewBody(rawChapter));
      expect(first.metadataSha256).toBe(sha256Hex(rawChapter.slice(0, rawChapter.indexOf("\n---\n") + 5)));
      expect(snapshot.entities[0].title).toBe("林澈");
      expect(snapshot.invalid).toHaveLength(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("直读失败回退 cachedRead 并保留不可读文件错误语义", async () => {
    const root = mkdtempSync(join(tmpdir(), "moxu-v055-unreadable-"));
    try {
      for (const [path, raw] of [
        ["书/正文/第一章.md", "---\ntype: chapter\n---\n正文\n"],
        ["书/人物/林澈.md", "---\ntype: character\n---\n"],
        ["书/正文/第二章.md", "---\ntype: chapter\n---\n正文二\n"],
      ] as const) {
        const full = join(root, ...path.split("/"));
        mkdirSync(join(full, ".."), { recursive: true });
        writeFileSync(full, raw, "utf8");
      }
      const env = diskVault(root, { failCachedRead: new Error("permission denied") });
      // 模拟直读路径失效（路径定位不到），必须回退到 Obsidian 读取链并保留原错误。
      env.vault.adapter.getFullPath = () => join(root, "missing", "不存在.md");
      const snapshot = await env.repo.loadSnapshot(project, true, false);
      expect(env.cachedRead).toHaveBeenCalled();
      const unreadable = snapshot.chapters.find((chapter) => chapter.path === "书/正文/第一章.md")!;
      expect(unreadable.readError).toContain("permission denied");
      expect(unreadable.body).toBe("");
      expect(unreadable.bodySha256).toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("热重载按 stat 复用未变原文、变化文件重读，freshReads 始终精确读盘", async () => {
    const root = mkdtempSync(join(tmpdir(), "moxu-v055-hot-"));
    try {
      const firstRaw = "---\ntype: chapter\ntitle: 第一章\norder: 10\n---\n原始正文。\n";
      for (const [path, raw] of [
        ["书/正文/第一章.md", firstRaw],
        ["书/人物/林澈.md", "---\ntype: character\n---\n"],
        ["书/正文/第二章.md", "---\ntype: chapter\norder: 20\n---\n第二章。\n"],
      ] as const) {
        const full = join(root, ...path.split("/"));
        mkdirSync(join(full, ".."), { recursive: true });
        writeFileSync(full, raw, "utf8");
      }
      const env = diskVault(root);
      const first = await env.repo.loadSnapshot(project, true, false);
      const hot = await env.repo.loadSnapshot(project, true, false);
      expect(hot).toBe(first);
      expect(env.cachedRead).not.toHaveBeenCalled();

      // 更新磁盘内容与 stat：热重载必须读取变化文件并更新快照。
      const changedRaw = "---\ntype: chapter\ntitle: 第一章\norder: 30\nstatus: revising\n---\n改写后的正文。\n";
      writeFileSync(join(root, "书/正文/第一章.md"), changedRaw, "utf8");
      const file = env.byPath.get("书/正文/第一章.md")!;
      const stat = statSync(join(root, "书/正文/第一章.md"));
      file.stat = { mtime: stat.mtimeMs + 1000, size: stat.size, ctime: stat.ctimeMs + 1000 };
      const reloaded = await env.repo.loadSnapshot(project, true, false);
      expect(reloaded).not.toBe(first);
      const changed = reloaded.chapters.find((chapter) => chapter.path === "书/正文/第一章.md")!;
      expect(changed.order).toBe(30);
      expect(changed.body).toContain("改写后的正文");
      expect(changed.contentSha256).toBe(sha256Hex(changedRaw));

      // 等长替换且 stat 不变：freshReads=true 必须逐文件精确读取并发现变化。
      const sameLength = changedRaw.replace("order: 30", "order: 40");
      expect(sameLength.length).toBe(changedRaw.length);
      writeFileSync(join(root, "书/正文/第一章.md"), sameLength, "utf8");
      const fresh = await env.repo.loadSnapshot(project, true, true);
      expect(fresh.chapters.find((chapter) => chapter.path === "书/正文/第一章.md")!.order).toBe(40);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("空文件、无 frontmatter、异常 YAML 的字段与哈希口径保持不变", async () => {
    const rawNoFm = "没有属性区的正文，引用 [[林澈]]。\n";
    const rawBroken = "---\ntype: chapter\nsummary: [broken\n---\n坏正文\n";
    const env = memVault({
      "书/正文/空.md": "",
      "书/正文/无属性.md": rawNoFm,
      "书/正文/坏.md": rawBroken,
      "书/人物/林澈.md": "---\ntype: character\ntitle: 林澈\n---\n",
    });
    const snapshot = await env.repo.loadSnapshot(project, true, false);
    const empty = snapshot.chapters.find((chapter) => chapter.path === "书/正文/空.md")!;
    expect(empty.body).toBe("");
    expect(empty.wordCount).toBe(0);
    expect(empty.contentSha256).toBe(sha256Hex(""));
    expect(empty.metadataSha256).toBe(sha256Hex(""));
    expect(empty.bodySha256).toBe(`sha256:${sha256Hex("")}`);
    expect(empty.parseError).toBeUndefined();

    const noFm = snapshot.chapters.find((chapter) => chapter.path === "书/正文/无属性.md")!;
    expect(noFm.body).toBe(rawNoFm);
    expect(noFm.metadataSha256).toBe(sha256Hex(""));
    expect(noFm.contentSha256).toBe(sha256Hex(rawNoFm));
    expect(noFm.bodySha256).toBe(hashReviewBody(rawNoFm));
    expect(noFm.links).toEqual(["林澈"]);

    const broken = snapshot.chapters.find((chapter) => chapter.path === "书/正文/坏.md")!;
    expect(broken.parseError).toContain("YAML");
    expect(broken.bodySha256).toBeUndefined();
    expect(broken.contentSha256).toBe(sha256Hex(rawBroken));
    expect(snapshot.invalid.map((issue) => issue.path)).toContain("书/正文/坏.md");
  });

  it("重复运行结果一致且热路径复用同一快照对象", async () => {
    const files = {
      "书/正文/第一章.md": "---\ntype: chapter\ntitle: 第一章\norder: 10\ncharacters:\n  - \"[[林澈]]\"\n---\n正文 [[林澈]]。\n",
      "书/人物/林澈.md": "---\ntype: character\ntitle: 林澈\naliases: [阿澈]\n---\n",
    };
    const first = await memVault(files).repo.loadSnapshot(project, true, false);
    const second = await memVault(files).repo.loadSnapshot(project, true, false);
    expect(second).toEqual(first);
    const env = memVault(files);
    const initial = await env.repo.loadSnapshot(project, true, false);
    const hot = await env.repo.loadSnapshot(project, true, false);
    expect(hot).toBe(initial);
  });
});
