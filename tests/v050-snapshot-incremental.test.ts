import { describe, expect, it, vi } from "vitest";
import { NovelRepository } from "../src/vault/repository";
import { parseFrontmatter } from "../src/domain/frontmatter";
import { sortChapters } from "../src/domain/manuscript";
import {
  buildReferenceIndexFromSnapshot,
  referenceIndexCacheStats,
  resetReferenceIndexCache,
} from "../src/domain/reference-index";
import type { ProjectRecord } from "../src/domain/types";

interface FakeFile {
  path: string;
  basename: string;
  raw: string;
  stat: { mtime: number; size: number; ctime: number };
}

function createEnv(initial: Record<string, string>, options: {
  onRead?: (path: string) => Promise<void> | void;
  failReadOnce?: (path: string) => boolean;
} = {}) {
  const files = new Map<string, FakeFile>();
  let mtimeCounter = 1;
  const filePath = (path: string) => path;
  const normalize = (raw: string) => raw;
  const createFile = (path: string, raw: string): FakeFile => ({
    path: filePath(path),
    basename: path.split("/").pop()!.replace(/\.md$/i, ""),
    raw: normalize(raw),
    stat: { mtime: mtimeCounter++, size: raw.length, ctime: 10 },
  });
  for (const [path, raw] of Object.entries(initial)) files.set(path, createFile(path, raw));

  const linksOf = (raw: string): string[] => {
    const out: string[] = [];
    for (const match of raw.matchAll(/(?<!!)\[\[([^\]]+)\]\]/g)) {
      out.push(match[1].split("|")[0].split("#")[0].trim());
    }
    return out;
  };
  const fmOf = (raw: string): Record<string, unknown> => {
    try { return parseFrontmatter(raw) ?? {}; } catch { return {}; }
  };
  const vault = {
    getMarkdownFiles: () => [...files.values()],
    getFileByPath: (path: string) => files.get(path),
    read: async (file: FakeFile) => {
      await options.onRead?.(file.path);
      if (options.failReadOnce?.(file.path)) throw new Error("denied once");
      return file.raw;
    },
    cachedRead: async (file: FakeFile) => {
      await options.onRead?.(file.path);
      if (options.failReadOnce?.(file.path)) throw new Error("denied once");
      return file.raw;
    },
    process: async (file: FakeFile, transform: (raw: string) => string) => {
      const next = transform(file.raw);
      file.raw = next;
      file.stat.mtime = mtimeCounter++;
      file.stat.size = next.length;
      return next;
    },
  };
  const metadataCache = {
    getFileCache: (file: FakeFile | undefined) => {
      if (!file) return null;
      const raw = file.raw;
      return {
        frontmatter: fmOf(raw),
        links: linksOf(raw).map((target) => ({ link: target, original: `[[${target}]]`, displayText: target })),
      };
    },
    getFirstLinkpathDest: (link: string, sourcePath?: string) => {
      const target = link.split("|")[0].split("#")[0].trim().replace(/\.md$/i, "");
      if (!target) return undefined;
      if (target.includes("/")) {
        const candidates = [target, `${target}.md`];
        for (const candidate of candidates) if (files.has(candidate)) return { path: candidate };
        const parent = sourcePath?.split("/").slice(0, -1).join("/") ?? "";
        if (parent) {
          for (const candidate of [`${parent}/${target}`, `${parent}/${target}.md`]) {
            if (files.has(candidate)) return { path: candidate };
          }
        }
        return undefined;
      }
      for (const file of files.values()) {
        if (file.basename === target) return { path: file.path };
      }
      return undefined;
    },
  };
  const repo = new NovelRepository({ vault, metadataCache } as never);
  const touch = (path: string, raw: string, patchStat: Partial<{ mtime: number; size: number }> = {}) => {
    const file = files.get(path);
    if (!file) {
      files.set(path, createFile(path, raw));
      return files.get(path)!;
    }
    file.raw = raw;
    file.stat.mtime = patchStat.mtime ?? mtimeCounter++;
    file.stat.size = patchStat.size ?? raw.length;
    return file;
  };
  return { repo, files, vault, metadataCache, touch, createFile, remove: (path: string) => files.delete(path) };
}

const project: ProjectRecord = {
  path: "书/书.md",
  folder: "书",
  title: "书",
  chapterFolder: "书/正文",
  dailyGoal: 1000,
};

function baseFiles(): Record<string, string> {
  return {
    [project.path]: "---\ntype: project\n---\n",
    "书/人物/林澈.md": "---\ntype: character\ntitle: 林澈\naliases: [阿澈]\n---\n设定\n",
    "书/正文/第一章.md": "---\ntype: chapter\ntitle: 第一章\norder: 10\nstatus: draft\npov: \"[[林澈]]\"\n---\n第一章正文，很短的初稿。\n",
    "书/正文/第二章.md": "---\ntype: chapter\ntitle: 第二章\norder: 20\nstatus: draft\n---\n第二章正文，暂时没有变化。\n",
    "书/变化/选择.md": "---\ntype: change\ntitle: 选择\nstatus: actual\nchapter: \"[[第一章]]\"\ncharacters: [\"[[林澈]]\"]\nchoice: 她交出信\n---\n",
  };
}

/** 用全新仓库做一次权威全量读取，供增量结果逐字段核对。 */
async function freshFullSnapshot(env: ReturnType<typeof createEnv>, freshReads = true) {
  const fresh = new NovelRepository({ vault: env.vault, metadataCache: env.metadataCache } as never);
  return fresh.loadSnapshot(project, true, freshReads);
}

describe("H3 单文件增量刷新", () => {
  it("修改单章正文只重读该章并复用未变记录对象", async () => {
    const env = createEnv(baseFiles());
    const first = await env.repo.loadSnapshot(project, true, true);
    const secondBefore = first.chapters.find((chapter) => chapter.path === "书/正文/第二章.md")!;
    const changeBefore = first.changes[0];
    const entityBefore = first.entities[0];

    env.touch("书/正文/第一章.md", "---\ntype: chapter\ntitle: 第一章\norder: 10\nstatus: draft\npov: \"[[林澈]]\"\n---\n第一章正文已经扩写，新增一段内容。\n");
    const readPaths: string[] = [];
    const originalCachedRead = env.vault.cachedRead;
    env.vault.cachedRead = async (file: FakeFile) => {
      readPaths.push(file.path);
      return originalCachedRead(file);
    };
    const result = await env.repo.refreshSnapshotFiles(project, ["书/正文/第一章.md"]);

    expect(result.mode).toBe("incremental");
    expect(result.fallbackReason).toBeUndefined();
    expect(result.refreshedPaths).toEqual(["书/正文/第一章.md"]);
    expect(readPaths).toEqual(["书/正文/第一章.md"]);
    expect(result.reusedPaths).toBe(env.files.size - 2);
    expect(result.unchanged).toBe(false);

    const updated = result.snapshot.chapters.find((chapter) => chapter.path === "书/正文/第一章.md")!;
    expect(updated.body).toContain("新增一段内容");
    expect(updated.wordCount).toBeGreaterThan(first.chapters[0].wordCount);
    expect(updated.contentSha256).not.toBe(first.chapters[0].contentSha256);
    expect(result.snapshot.chapters.find((chapter) => chapter.path === "书/正文/第二章.md")).toBe(secondBefore);
    expect(result.snapshot.changes[0]).toBe(changeBefore);
    expect(result.snapshot.entities[0]).toBe(entityBefore);

    const full = await freshFullSnapshot(env);
    expect(result.snapshot.chapters.map((chapter) => chapter.path)).toEqual(full.chapters.map((chapter) => chapter.path));
    expect(updated).toEqual(full.chapters.find((chapter) => chapter.path === updated.path));
    expect(sortChapters(result.snapshot.chapters).map((chapter) => chapter.path))
      .toEqual(sortChapters(full.chapters).map((chapter) => chapter.path));
  });

  it("修改 order/summary/status 后排序与全量一致，并保持未变记录引用", async () => {
    const env = createEnv(baseFiles());
    const first = await env.repo.loadSnapshot(project, true, true);
    const untouchedEntity = first.entities[0];
    env.touch("书/正文/第一章.md", "---\ntype: chapter\ntitle: 第一章\norder: 30\nstatus: revising\nsummary: 新摘要\npov: \"[[林澈]]\"\n---\n第一章正文，很短的初稿。\n");
    const result = await env.repo.refreshSnapshotFiles(project, ["书/正文/第一章.md"]);
    expect(result.mode).toBe("incremental");
    const chapter = result.snapshot.chapters.find((item) => item.path === "书/正文/第一章.md")!;
    expect(chapter.order).toBe(30);
    expect(chapter.status).toBe("revising");
    expect(chapter.summary).toBe("新摘要");
    expect(result.snapshot.entities[0]).toBe(untouchedEntity);
    const full = await freshFullSnapshot(env);
    expect(sortChapters(result.snapshot.chapters).map((item) => [item.path, item.order, item.title]))
      .toEqual(sortChapters(full.chapters).map((item) => [item.path, item.order, item.title]));
    expect(chapter).toEqual(full.chapters.find((item) => item.path === chapter.path));
  });

  it("正文未变时签名相同：返回原快照对象与记录数组", async () => {
    const env = createEnv(baseFiles());
    const first = await env.repo.loadSnapshot(project, true, false);
    const result = await env.repo.refreshSnapshotFiles(project, ["书/正文/第一章.md"]);
    expect(result.mode).toBe("incremental");
    expect(result.unchanged).toBe(true);
    expect(result.snapshot).toBe(first);
    expect(result.snapshot.chapters).toBe(first.chapters);
    expect(result.reusedPaths).toBe(env.files.size - 2);
  });

  it("未传事件路径时也能通过 stat 差异发现外部修改", async () => {
    const env = createEnv(baseFiles());
    await env.repo.loadSnapshot(project, true, true);
    env.touch("书/正文/第二章.md", "---\ntype: chapter\ntitle: 第二章\norder: 20\nstatus: draft\n---\n第二章被外部改写。\n");
    const result = await env.repo.refreshSnapshotFiles(project, []);
    expect(result.mode).toBe("incremental");
    expect(result.refreshedPaths).toContain("书/正文/第二章.md");
    expect(result.snapshot.chapters.find((chapter) => chapter.path === "书/正文/第二章.md")!.body).toContain("外部改写");
  });

  it("新建/删除/改名/同路径删除重建均正确", async () => {
    const env = createEnv(baseFiles());
    await env.repo.loadSnapshot(project, true, true);

    // 新建
    env.touch("书/正文/第三章.md", "---\ntype: chapter\ntitle: 第三章\norder: 30\n---\n第三章正文。\n");
    let result = await env.repo.refreshSnapshotFiles(project, ["书/正文/第三章.md"]);
    expect(result.mode).toBe("incremental");
    expect(result.snapshot.chapters.map((item) => item.path)).toContain("书/正文/第三章.md");

    // 删除
    env.remove("书/正文/第三章.md");
    result = await env.repo.refreshSnapshotFiles(project, ["书/正文/第三章.md"]);
    expect(result.mode).toBe("incremental");
    expect(result.snapshot.chapters.map((item) => item.path)).not.toContain("书/正文/第三章.md");
    expect(result.snapshot.changes).toHaveLength(1);

    // 改名（第一章 -> 序幕）
    const raw = env.files.get("书/正文/第一章.md")!.raw;
    env.remove("书/正文/第一章.md");
    env.touch("书/正文/序幕.md", raw, { mtime: 500 });
    result = await env.repo.refreshSnapshotFiles(project, [{ oldPath: "书/正文/第一章.md", path: "书/正文/序幕.md", kind: "rename" }]);
    expect(result.mode).toBe("incremental");
    expect(result.snapshot.chapters.map((item) => item.path)).not.toContain("书/正文/第一章.md");
    expect(result.snapshot.chapters.map((item) => item.path)).toContain("书/正文/序幕.md");
    const fullAfterRename = await freshFullSnapshot(env);
    expect(result.snapshot.chapters.map((item) => item.path)).toEqual(fullAfterRename.chapters.map((item) => item.path));
    // 变化的短链仍按全库最新路径解析
    expect(result.snapshot.changes[0]).toEqual(fullAfterRename.changes[0]);

    // 同路径删除后重建（内容与 mtime 均变化）
    env.remove("书/正文/第二章.md");
    env.touch("书/正文/第二章.md", "---\ntype: chapter\ntitle: 第二章·重生\norder: 20\nstatus: final\n---\n重建后的新正文。\n", { mtime: 900 });
    result = await env.repo.refreshSnapshotFiles(project, ["书/正文/第二章.md"]);
    expect(result.mode).toBe("incremental");
    expect(result.snapshot.chapters.find((item) => item.path === "书/正文/第二章.md")?.title).toBe("第二章·重生");
    const fullAfterRebuild = await freshFullSnapshot(env);
    expect(result.snapshot.chapters.find((item) => item.path === "书/正文/第二章.md"))
      .toEqual(fullAfterRebuild.chapters.find((item) => item.path === "书/正文/第二章.md"));
  });

  it("新增同名歧义会重解析已存记录，未变文件不重新读取", async () => {
    const env = createEnv({
      ...baseFiles(),
      "书/人物/旧档/林澈.md": "---\ntype: character\ntitle: 林澈（旧档）\n---\n旧档\n",
    });
    // 初始有两个同名林澈，先把旧档放到范围外再测增量新增。
    env.remove("书/人物/旧档/林澈.md");
    const first = await env.repo.loadSnapshot(project, true, true);
    expect(first.chapters.find((item) => item.path === "书/正文/第一章.md")?.pov).toBe("书/人物/林澈.md");

    const reads: string[] = [];
    const originalCachedRead = env.vault.cachedRead;
    env.vault.cachedRead = async (file: FakeFile) => {
      reads.push(file.path);
      return originalCachedRead(file);
    };
    env.touch("书/人物/旧档/林澈.md", "---\ntype: character\ntitle: 林澈（旧档）\n---\n旧档\n");
    const result = await env.repo.refreshSnapshotFiles(project, ["书/人物/旧档/林澈.md"]);
    expect(result.mode).toBe("incremental");
    expect(reads).toEqual(["书/人物/旧档/林澈.md"]);
    const chapter = result.snapshot.chapters.find((item) => item.path === "书/正文/第一章.md")!;
    expect(chapter.pov).toBe("ambiguous:林澈");
    expect(result.snapshot.changes[0].characters).toEqual(["ambiguous:林澈"]);
    const full = await freshFullSnapshot(env);
    expect(chapter).toEqual(full.chapters.find((item) => item.path === chapter.path));
    expect(result.snapshot.changes[0]).toEqual(full.changes[0]);
  });

  it("失效路径与 YAML 解析错误可增量进入/退出 invalid", async () => {
    const env = createEnv(baseFiles());
    await env.repo.loadSnapshot(project, true, true);
    env.touch("书/正文/第二章.md", "---\ntype: chapter\ntitle: [坏\n---\n正文\n");
    const broken = await env.repo.refreshSnapshotFiles(project, ["书/正文/第二章.md"]);
    expect(broken.snapshot.invalid.map((issue) => issue.path)).toContain("书/正文/第二章.md");
    const fullBroken = await freshFullSnapshot(env);
    expect(broken.snapshot.invalid).toEqual(fullBroken.invalid);
    expect(broken.snapshot.chapters.find((item) => item.path === "书/正文/第二章.md")?.parseError)
      .toEqual(fullBroken.chapters.find((item) => item.path === "书/正文/第二章.md")?.parseError);

    env.touch("书/正文/第二章.md", "---\ntype: chapter\ntitle: 第二章\norder: 20\n---\n修复后的正文。\n");
    const fixed = await env.repo.refreshSnapshotFiles(project, ["书/正文/第二章.md"]);
    expect(fixed.snapshot.invalid).toHaveLength(0);
    expect(fixed.snapshot.chapters.find((item) => item.path === "书/正文/第二章.md")?.parseError).toBeUndefined();
  });
});

describe("H3 + H5 集成", () => {
  it("单文件增量刷新后引用索引只重建变化章贡献，未变章节/变化缓存命中", async () => {
    const env = createEnv(baseFiles());
    const first = await env.repo.loadSnapshot(project, true, true);
    resetReferenceIndexCache();
    const indexBefore = buildReferenceIndexFromSnapshot(first);
    const statsBefore = referenceIndexCacheStats();
    const entityPath = "书/人物/林澈.md";
    const beforeEntries = indexBefore.entriesFor(entityPath).map((entry) => entry.path);

    env.touch(
      "书/正文/第一章.md",
      "---\ntype: chapter\ntitle: 第一章\norder: 10\nstatus: draft\npov: \"[[林澈]]\"\n---\n第一章正文，新增 [[林澈]] 与正文。\n",
    );
    const refreshed = await env.repo.refreshSnapshotFile(project, "书/正文/第一章.md");
    expect(refreshed.mode).toBe("incremental");
    const indexAfter = buildReferenceIndexFromSnapshot(refreshed.snapshot);
    const statsAfter = referenceIndexCacheStats();
    expect(statsAfter.rebuiltRecords - statsBefore.rebuiltRecords).toBe(1);
    expect(statsAfter.reusedRecords - statsBefore.reusedRecords)
      .toBe(first.chapters.length - 1 + first.changes.length);
    expect(indexAfter.entriesFor(entityPath).map((entry) => entry.path)).toEqual(beforeEntries);
    expect(indexAfter.entriesFor(entityPath)[0].locations.some((location) => location.reason === "body-link"))
      .toBe(true);
  });
});

describe("H3 全量回退、写入保护与只读安全", () => {
  it("forceFull / 关闭增量 / 无基线 / 项目索引变化均回退全量", async () => {
    const env = createEnv(baseFiles());
    const noBaseline = await env.repo.refreshSnapshotFile(project, "书/正文/第一章.md");
    expect(noBaseline.mode).toBe("full");
    expect(noBaseline.fallbackReason).toBe("no-baseline");

    await env.repo.loadSnapshot(project, true, true);
    const forced = await env.repo.refreshSnapshotFile(project, "书/正文/第一章.md", { forceFull: true });
    expect(forced.mode).toBe("full");
    expect(forced.fallbackReason).toBe("force-full");

    env.repo.setIncrementalRefreshEnabled(false);
    expect(env.repo.isIncrementalRefreshEnabled()).toBe(false);
    const disabled = await env.repo.refreshSnapshotFile(project, "书/正文/第一章.md");
    expect(disabled.mode).toBe("full");
    expect(disabled.fallbackReason).toBe("incremental-disabled");
    env.repo.setIncrementalRefreshEnabled(true);

    const projectChanged = await env.repo.refreshSnapshotFile(project, project.path);
    expect(projectChanged.mode).toBe("full");
    expect(projectChanged.fallbackReason).toBe("project-index-changed");

    const optionDisabled = await env.repo.refreshSnapshotFile(project, "书/正文/第一章.md", { incremental: false });
    expect(optionDisabled.mode).toBe("full");
  });

  it("读取失败回退全量且不静默丢更新（含日志）", async () => {
    let armed = false;
    let failOnce = false;
    const env = createEnv(baseFiles(), {
      failReadOnce: (path) => {
        if (armed && path === "书/正文/第一章.md" && failOnce) {
          failOnce = false;
          return true;
        }
        return false;
      },
    });
    await env.repo.loadSnapshot(project, true, true);
    armed = true;
    failOnce = true;
    env.touch("书/正文/第一章.md", "---\ntype: chapter\ntitle: 第一章\norder: 10\nstatus: draft\n---\n新正文不能丢。\n");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const result = await env.repo.refreshSnapshotFile(project, "书/正文/第一章.md");
      expect(result.mode).toBe("full");
      expect(result.fallbackReason).toBe("read-error");
      expect(result.snapshot.chapters.find((item) => item.path === "书/正文/第一章.md")?.body).toContain("新正文不能丢");
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("刷新期间 vault 签名变化自动回退全量，不返回混合状态", async () => {
    let triggered = false;
    const env = createEnv(baseFiles());
    await env.repo.loadSnapshot(project, true, true);
    env.touch("书/正文/第一章.md", "---\ntype: chapter\ntitle: 第一章\norder: 10\nstatus: draft\n---\n第一次改写。\n");
    env.vault.cachedRead = async (file: FakeFile) => {
      if (!triggered && file.path === "书/正文/第一章.md") {
        triggered = true;
        // 读取期间另一个文件被外部改动，模拟签名不匹配。
        env.touch("书/正文/第二章.md", "---\ntype: chapter\ntitle: 第二章\norder: 20\nstatus: draft\n---\n并发外部修改。\n", { mtime: 777 });
      }
      return file.raw;
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const result = await env.repo.refreshSnapshotFile(project, "书/正文/第一章.md");
      expect(result.mode).toBe("full");
      expect(result.fallbackReason).toBe("vault-signature-mismatch");
      expect(result.snapshot.chapters.find((item) => item.path === "书/正文/第一章.md")?.body).toContain("第一次改写");
      expect(result.snapshot.chapters.find((item) => item.path === "书/正文/第二章.md")?.body).toContain("并发外部修改");
    } finally {
      warn.mockRestore();
    }
  });

  it("增量刷新后写入保护三哈希与冲突检测保持一致", async () => {
    const env = createEnv(baseFiles());
    const first = await env.repo.loadSnapshot(project, true, true);
    const before = first.chapters.find((chapter) => chapter.path === "书/正文/第一章.md")!;
    // 只改正文：metadataSha256 不变，contentSha256 更新。
    env.touch(before.path, "---\ntype: chapter\ntitle: 第一章\norder: 10\nstatus: draft\npov: \"[[林澈]]\"\n---\n正文被外部加长，属性区没变。\n");
    const refreshed = await env.repo.refreshSnapshotFile(project, before.path);
    const after = refreshed.snapshot.chapters.find((chapter) => chapter.path === before.path)!;
    expect(after.contentSha256).not.toBe(before.contentSha256);
    expect(after.metadataSha256).toBe(before.metadataSha256);

    // 旧完整内容哈希（仅正文口径）必须拒绝覆盖外部正文
    await expect(env.repo.updateProperties(before.path, { summary: "覆盖" }, {
      mtime: after.mtime, contentSha256: before.contentSha256,
    })).rejects.toThrow(/SHA-256 不一致/);
    expect(env.files.get(before.path)!.raw).toContain("属性区没变");

    // 仅正文变化时，元数据哈希口径仍允许保存属性且保留新正文（既有语义不变）
    await env.repo.updateProperties(before.path, { summary: "合法摘要" }, {
      mtime: after.mtime, contentSha256: after.contentSha256, metadataSha256: after.metadataSha256,
    });
    expect(env.files.get(before.path)!.raw).toContain("合法摘要");
    expect(env.files.get(before.path)!.raw).toContain("属性区没变");

    // 属性区变化后旧 metadataSha256 必须失效
    const afterProp = (await env.repo.refreshSnapshotFile(project, before.path)).snapshot.chapters
      .find((chapter) => chapter.path === before.path)!;
    env.touch(before.path, env.files.get(before.path)!.raw.replace("summary: 合法摘要", "summary: 外部改属性"));
    const afterExternalProp = (await env.repo.refreshSnapshotFile(project, before.path)).snapshot.chapters
      .find((chapter) => chapter.path === before.path)!;
    expect(afterExternalProp.metadataSha256).not.toBe(afterProp.metadataSha256);
    await expect(env.repo.updateProperty(before.path, "summary", "旧表单", {
      mtime: afterProp.mtime, contentSha256: afterProp.contentSha256, metadataSha256: afterProp.metadataSha256,
    })).rejects.toThrow(/属性区在读取后已变化/);
    expect(env.files.get(before.path)!.raw).toContain("summary: 外部改属性");
  });

  it("只读刷新路径对全库 Markdown 零写入", async () => {
    const env = createEnv(baseFiles());
    await env.repo.loadSnapshot(project, true, true);
    env.touch("书/正文/第一章.md", "---\ntype: chapter\ntitle: 第一章\norder: 10\nstatus: draft\n---\n外部正文。\n");
    const before = new Map([...env.files.entries()].map(([path, file]) => [path, file.raw]));
    await env.repo.refreshSnapshotFile(project, "书/正文/第一章.md");
    for (const [path, raw] of before) {
      expect(env.files.get(path)!.raw).toBe(raw);
    }
  });
});
