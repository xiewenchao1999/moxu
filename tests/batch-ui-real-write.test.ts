import { afterEach, describe, expect, it, vi } from "vitest";
import { NovelRepository, type VaultSnapshot } from "../src/vault/repository";
import { sha256Hex } from "../src/knowledge/sha256";
import type { ChapterRecord, ProjectRecord } from "../src/domain/types";
import MoxuPlugin from "../main";

interface RealFile {
  path: string;
  basename: string;
  extension: string;
  raw: string;
  stat: { mtime: number; ctime: number; size: number };
}

const rawOf = (file: RealFile) => file.raw;

/**
 * I5 的真实写入集成：不替换 batchUpdateChapters，也不替换 updatePropertiesAtomically。
 * 只在公共 updateProperty 入口注入第 3 个目标失败，回滚仍走 C6 原逻辑。
 */
async function harness(options: { rollbackFailAt?: number; failThirdAfterWrite?: boolean } = {}) {
  const files: RealFile[] = [];
  const byPath = new Map<string, RealFile>();
  const writes: string[] = [];
  let propertyCalls = 0;
  let rollbackCalls = 0;
  let rollingBack = false;
  const vault = {
    getFileByPath(path: string) { return byPath.get(path); },
    getAbstractFileByPath(path: string) { return byPath.get(path); },
    getMarkdownFiles: () => files,
    read: vi.fn(async (file: RealFile) => rawOf(file)),
    readBinary: vi.fn(async (file: RealFile) => new TextEncoder().encode(rawOf(file)).buffer),
    process: vi.fn(async (file: RealFile, transform: (raw: string) => string) => {
      if (rollingBack) {
        rollbackCalls += 1;
        if (options.rollbackFailAt === rollbackCalls) throw new Error("注入：回滚写入 EIO");
      } else {
        writes.push(file.path);
      }
      const next = transform(rawOf(file));
      file.raw = next;
      file.stat.mtime += 1;
      file.stat.size = new TextEncoder().encode(next).length;
      return next;
    }),
    adapter: { getFullPath: (path: string) => path },
  };
  const app = { vault, metadataCache: { getFileCache: () => null, getFirstLinkpathDest: () => undefined }, workspace: {} } as never;
  const repo = new NovelRepository(app);
  const updateProperty = repo.updateProperty.bind(repo);
  vi.spyOn(repo, "updateProperty").mockImplementation(async (path, key, value, expected) => {
    propertyCalls += 1;
    if (propertyCalls === 3 && !options.failThirdAfterWrite) {
      throw new Error("注入：第3个 updateProperty 目标失败");
    }
    const writesBefore = writes.length;
    try {
      await updateProperty(path, key, value, expected);
      if (propertyCalls === 3 && options.failThirdAfterWrite) {
        rollingBack = true;
        throw new Error("注入：第3次写后失败");
      }
    } catch (error) {
      if (writes.length > writesBefore) rollingBack = true;
      throw error;
    }
  });

  const project: ProjectRecord = {
    path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "真实批量", dailyGoal: 1000,
  };
  for (let index = 1; index <= 5; index += 1) {
    const path = `书/正文/批测章0${index}.md`;
    const raw = `---\ntype: chapter\ntitle: 批测章0${index}\norder: ${index}\nstatus: draft\n---\n第 ${index} 章正文。\n`;
    const file: RealFile = {
      path, basename: `批测章0${index}`, extension: "md", raw,
      stat: { mtime: index, ctime: 1, size: new TextEncoder().encode(raw).length },
    };
    files.push(file);
    byPath.set(path, file);
  }
  const record = (file: RealFile): ChapterRecord => ({
    path: file.path, title: file.basename, order: Number(file.basename.slice(-1)), status: "draft",
    characters: [], links: [], linkedPaths: [], wordCount: 8, body: file.raw,
    mtime: file.stat.mtime, size: file.stat.size, contentSha256: sha256Hex(file.raw),
  });
  const snapshot: VaultSnapshot = {
    project, chapters: files.map(record), entities: [], threads: [], arcs: [], changes: [], invalid: [],
  };
  const plugin = Object.create(MoxuPlugin.prototype) as MoxuPlugin;
  Object.assign(plugin, {
    app, repo, currentProject: project, snapshot, notifyProjectChanged: vi.fn(),
    saveSettings: vi.fn(async () => undefined), pluginData: { update: vi.fn() },
  });
  vi.spyOn(plugin, "requireProject").mockReturnValue(project);
  vi.spyOn(plugin, "reloadSnapshot").mockImplementation(async () => snapshot);
  const before = new Map(files.map((file) => [file.path, sha256Hex(file.raw)]));
  return {
    plugin, files, writes,
    changed() { return files.filter((file) => sha256Hex(file.raw) !== before.get(file.path)).map((file) => file.path); },
  };
}

describe("V0413-I5 × C6：真实批量结果的路径、原因与回滚失败契约", () => {
  afterEach(() => vi.restoreAllMocks());

  it("第 3 次 updateProperty 失败：返回完整路径和恢复说明，5 章字节零差异，不发送成功通知", async () => {
    const h = await harness();
    const result = await h.plugin.batchUpdateChapters(h.files.map((file) => file.path), "status", "final");
    expect(result.updated).toBe(0);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0]).toMatchObject({
      path: "书/正文/批测章03.md", title: "批测章03",
    });
    expect(result.failed[0].reason).toContain("第3个 updateProperty 目标失败");
    expect(result.failed[0].reason).toContain("恢复全部已尝试文件");
    expect(result.rollbackFailures ?? []).toEqual([]);
    expect(h.changed()).toEqual([]);
    expect(h.files.slice(2).every((file) => file.raw.includes("status: draft"))).toBe(true);
    expect((h.plugin as unknown as { notifyProjectChanged: ReturnType<typeof vi.fn> }).notifyProjectChanged).not.toHaveBeenCalled();
  });

  it("回滚写入失败：rollbackFailures 与主失败均保留路径/原因，其余文件继续恢复", async () => {
    const h = await harness({ rollbackFailAt: 1, failThirdAfterWrite: true });
    // 第 3 次调用真实写入后抛错，确保当前文件也进入恢复范围，并在首次回滚时失败。
    const result = await h.plugin.batchUpdateChapters(h.files.map((file) => file.path), "status", "final");
    expect(result.updated).toBe(0);
    expect(result.failed[0].path).toBe("书/正文/批测章03.md");
    expect(result.failed[0].reason).toContain("回滚失败");
    expect(result.failed[0].reason).toContain("注入：回滚写入 EIO");
    expect(result.rollbackFailures).toHaveLength(1);
    expect(result.rollbackFailures?.[0].path).toBe("书/正文/批测章03.md");
    expect(result.rollbackFailures?.[0].reason).toContain("自动恢复原始字节未成功");
    expect(h.files[0].raw).toContain("status: draft");
    expect(h.files[1].raw).toContain("status: draft");
    expect(h.files[2].raw).toContain("status: final");
    expect((h.plugin as unknown as { notifyProjectChanged: ReturnType<typeof vi.fn> }).notifyProjectChanged).not.toHaveBeenCalled();
  });

  it("只读预检结果经插件层保留路径与权限原因；真实 POSIX 权限由 C6 用例覆盖", async () => {
    const h = await harness();
    const target = h.files[2];
    vi.spyOn(h.plugin.repo, "updatePropertiesAtomically").mockResolvedValueOnce({
      updated: 0,
      failed: [{ path: target.path, title: target.basename, reason: "《批测章03》文件只读或当前用户没有写入权限，整批未写入。" }],
      rollbackFailures: [],
    });
    const result = await h.plugin.batchUpdateChapters(h.files.map((file) => file.path), "status", "final");
    expect(result.failed[0].path).toBe(target.path);
    expect(result.failed[0].reason).toContain("只读");
    expect(h.changed()).toEqual([]);
  });
});
