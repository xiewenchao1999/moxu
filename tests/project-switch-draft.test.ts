import { describe, expect, it, vi } from "vitest";
import { Notice } from "obsidian";
import MoxuPlugin from "../main";
import { MoxuView } from "../src/ui/view";

vi.mock("obsidian", async (importOriginal) => {
  const actual = await importOriginal<typeof import("obsidian")>();
  return { ...actual, Notice: vi.fn() };
});

function harness() {
  const plugin = Object.create(MoxuPlugin.prototype) as MoxuPlugin;
  const saveSettings = vi.fn(async () => undefined);
  const reloadSnapshot = vi.fn(async () => undefined);
  const notifyProjectChanged = vi.fn();
  Object.assign(plugin, {
    projects: [
      { path: "a/project.md", title: "A" },
      { path: "b/project.md", title: "B" },
    ],
    currentProject: { path: "a/project.md", title: "A" },
    settings: { activeProject: "a/project.md" },
    saveSettings,
    reloadSnapshot,
    notifyProjectChanged,
    snapshotGate: { begin: vi.fn() },
    snapshot: { chapters: [] },
  });
  return { plugin, saveSettings, reloadSnapshot, notifyProjectChanged };
}

function view(plugin: MoxuPlugin, allowLeave: boolean) {
  const leaf = { getRoot: () => ({}) };
  const instance = Object.create(MoxuView.prototype) as MoxuView;
  Object.assign(instance, {
    plugin,
    leaf,
    outlineDraftGuard: () => allowLeave,
  });
  return instance;
}

describe("project switch draft guard", () => {
  it("does not leave a dirty inline outline when selecting another project", async () => {
    const h = harness();
    const dirty = view(h.plugin, false);
    const clean = view(h.plugin, true);
    const getLeavesOfType = vi.fn((type: string) => type === "moxu-writing-view"
      ? [{ view: dirty }, { view: clean }]
      : []);
    Object.assign(h.plugin, { app: { workspace: { getLeavesOfType } } });

    await h.plugin.selectProject("b/project.md");

    expect(h.plugin.currentProject?.path).toBe("a/project.md");
    expect(h.saveSettings).not.toHaveBeenCalled();
    expect(h.reloadSnapshot).not.toHaveBeenCalled();
    expect(h.notifyProjectChanged).not.toHaveBeenCalled();
    await expect(h.plugin.selectProject("b/project.md")).resolves.toBe(false);
  });

  it("allows switching projects when every inline outline is clean", async () => {
    const h = harness();
    const clean = view(h.plugin, true);
    Object.assign(h.plugin, {
      app: { workspace: { getLeavesOfType: () => [{ view: clean }] } },
      settings: { activeProject: "a/project.md" },
    });

    await h.plugin.selectProject("b/project.md");

    expect(h.plugin.currentProject?.path).toBe("b/project.md");
    expect(h.saveSettings).toHaveBeenCalledOnce();
    expect(h.reloadSnapshot).toHaveBeenCalledOnce();
    expect(h.notifyProjectChanged).toHaveBeenCalledWith("project-switch");
    await expect(h.plugin.selectProject("b/project.md")).resolves.toBe(true);
  });

  it("does not block reselecting the current project", async () => {
    const h = harness();
    const dirty = view(h.plugin, false);
    Object.assign(h.plugin, {
      app: { workspace: { getLeavesOfType: () => [{ view: dirty }] } },
      settings: { activeProject: "a/project.md" },
    });

    await h.plugin.selectProject("a/project.md");

    expect(h.saveSettings).toHaveBeenCalledOnce();
    expect(h.reloadSnapshot).toHaveBeenCalledOnce();
    await expect(h.plugin.selectProject("a/project.md")).resolves.toBe(true);
  });
});

describe("project switch blocked callers", () => {
  it("does not open properties from the old snapshot after a blocked cross-project switch", async () => {
    const h = harness();
    const dirty = view(h.plugin, false);
    const editChapterProperties = vi.fn();
    Object.assign(h.plugin, {
      app: {
        workspace: {
          getLeavesOfType: () => [{ view: dirty }],
          getActiveFile: () => ({ path: "a/正文/old.md" }),
        },
      },
      projectForPath: () => h.plugin.projects[1],
      editChapterProperties,
      snapshot: { chapters: [{ path: "a/正文/old.md" }], entities: [], arcs: [], threads: [], changes: [] },
    });

    await h.plugin.editProperties();

    expect(editChapterProperties).not.toHaveBeenCalled();
    expect(h.plugin.currentProject?.path).toBe("a/project.md");
  });

  it("reports an already-created index and skips scaffold success work when switching is blocked", async () => {
    const h = harness();
    const dirty = view(h.plugin, false);
    const create = vi.fn(async () => undefined);
    const createFolder = vi.fn(async () => undefined);
    const fileExists = vi.fn(() => false);
    const assertVaultRelativePath = vi.fn((path: string) => path);
    const generateBases = vi.fn(async () => undefined);
    const activateView = vi.fn(async () => undefined);
    const notices: string[] = [];
    vi.mocked(Notice).mockImplementation((message) => { notices.push(String(message)); return {} as Notice; });
    Object.assign(h.plugin, {
      app: { workspace: { getLeavesOfType: () => [{ view: dirty }] } },
      repo: { create, createFolder, fileExists, assertVaultRelativePath },
      generateBases,
      activateView,
    });

    await (h.plugin as unknown as {
      writeProject(mode: string, title: string, folder: string, chapterFolder: string, scaffold: boolean): Promise<void>;
    }).writeProject("new", "B", "b", "b/正文", true);

    expect(create).toHaveBeenCalledOnce();
    expect(h.plugin.currentProject?.path).toBe("a/project.md");
    expect(createFolder).toHaveBeenCalledTimes(2);
    expect(generateBases).not.toHaveBeenCalled();
    expect(activateView).not.toHaveBeenCalled();
    expect(notices.some((message) => message.includes("作品索引已创建") && message.includes("暂未切换"))).toBe(true);
  });
});
