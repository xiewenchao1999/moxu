import { describe, expect, it, vi } from "vitest";
import MoxuPlugin from "../main";
import { NovelRepository } from "../src/vault/repository";
import type { ProjectRecord } from "../src/domain/types";

interface FakeFile {
  path: string;
  basename: string;
  parent: { path: string };
  stat: { mtime: number; size: number };
}

/** findProjects 需要文件的直接父目录，才能判断索引属于哪个作品文件夹。 */
function scanRepo(paths: Record<string, string>) {
  const files = new Map<string, FakeFile>(Object.entries(paths).map(([path, raw]) => [
    path,
    {
      path,
      basename: path.split("/").pop()?.replace(/\.md$/i, "") ?? path,
      parent: { path: path.split("/").slice(0, -1).join("/") },
      stat: { mtime: 1, size: raw.length },
    },
  ]));
  const vault = {
    getMarkdownFiles: () => [...files.values()],
    read: async (file: FakeFile) => paths[file.path],
    cachedRead: async (file: FakeFile) => paths[file.path],
  };
  const metadataCache = {
    getFileCache: () => ({ links: [], frontmatter: {} }),
    getFirstLinkpathDest: () => undefined,
  };
  return new NovelRepository({ vault, metadataCache } as never);
}

describe("目录内已有作品索引的识别", () => {
  it("只返回直接父目录内的 type: project 笔记", async () => {
    const repo = scanRepo({
      "零属性旧稿/旧稿.md": "---\ntype: project\ntitle: 旧稿\n---\n",
      "零属性旧稿/正文/第1章.md": "---\norder: 10\n---\n正文\n",
      "零属性旧稿/设定/人物.md": "---\ntype: character\n---\n",
      "别的作品/别的.md": "---\ntype: project\n---\n",
    });

    const found = await repo.projectIndexesInFolder("零属性旧稿");
    expect(found.map((project) => project.path)).toEqual(["零属性旧稿/旧稿.md"]);
    expect(await repo.projectIndexesInFolder("没有这个目录")).toEqual([]);
  });
});

type WriteProject = (
  mode: "new" | "adopt",
  title: string,
  folder: string,
  chapterFolder: string,
  scaffold: boolean,
) => Promise<void>;

const existingIndex: ProjectRecord = {
  path: "零属性旧稿/旧稿.md",
  folder: "零属性旧稿",
  title: "旧稿",
  chapterFolder: "零属性旧稿",
  exportFolder: "零属性旧稿/导出",
  dailyGoal: 1000,
};

function harness(options: { indexes?: ProjectRecord[]; switched?: boolean } = {}) {
  const plugin = Object.create(MoxuPlugin.prototype) as MoxuPlugin;
  const create = vi.fn(async () => ({}));
  const createFolder = vi.fn(async () => undefined);
  const selectProject = vi.fn(async () => options.switched ?? true);
  const activateView = vi.fn(async () => undefined);
  Object.assign(plugin, {
    repo: {
      assertVaultRelativePath: (path: string) => path.replace(/^\/+|\/+$/g, ""),
      folderExists: () => true,
      fileExists: () => false,
      projectIndexesInFolder: async () => options.indexes ?? [],
      create,
      createFolder,
    },
    settings: { defaultDailyGoal: 1000 },
    projects: [] as ProjectRecord[],
    selectProject,
    activateView,
    snapshot: { chapters: [] },
  });
  return {
    plugin,
    write: (title: string, folder: string, chapterFolder: string) =>
      (plugin as unknown as { writeProject: WriteProject }).writeProject("adopt", title, folder, chapterFolder, false),
    create,
    createFolder,
    selectProject,
    activateView,
  };
}

describe("接管已有作品索引的文件夹", () => {
  it("检测到已有索引时直接复用，不再新建索引", async () => {
    const h = harness({ indexes: [existingIndex] });

    await h.write("零属性旧稿", "零属性旧稿", "零属性旧稿/正文");

    expect(h.create).not.toHaveBeenCalled();
    expect(h.createFolder).not.toHaveBeenCalled();
    expect(h.selectProject).toHaveBeenCalledWith("零属性旧稿/旧稿.md");
    expect(h.plugin.projects).toEqual([existingIndex]);
    expect(h.activateView).toHaveBeenCalled();
  });

  it("多个索引时优先复用同名作品", async () => {
    const first = { ...existingIndex, path: "作品/甲.md", title: "甲" };
    const second = { ...existingIndex, path: "作品/乙.md", title: "乙" };
    const h = harness({ indexes: [first, second] });

    await h.write("乙", "作品", "作品/正文");

    expect(h.create).not.toHaveBeenCalled();
    expect(h.selectProject).toHaveBeenCalledWith("作品/乙.md");
  });

  it("当前章纲未保存时不切换，也不新建索引", async () => {
    const h = harness({ indexes: [existingIndex], switched: false });

    await h.write("零属性旧稿", "零属性旧稿", "零属性旧稿/正文");

    expect(h.create).not.toHaveBeenCalled();
    expect(h.activateView).not.toHaveBeenCalled();
  });

  it("目录内没有索引时维持原有接管流程", async () => {
    const h = harness();

    await h.write("零属性旧稿", "零属性旧稿", "零属性旧稿/正文");

    expect(h.create).toHaveBeenCalledTimes(1);
    expect(h.selectProject).toHaveBeenCalledWith("零属性旧稿/零属性旧稿.md");
  });
});
