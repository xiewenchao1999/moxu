// @vitest-environment happy-dom

import { beforeAll, describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { createHash } from "node:crypto";
import { TFile, TFolder } from "obsidian";
import MoxuPlugin from "../main";
import { MoxuView } from "../src/ui/view";
import { NovelRepository } from "../src/vault/repository";
import { SnapshotGate } from "../src/vault/snapshot-gate";

const oldBytesSha256 = (raw: string) => createHash("sha256").update(raw, "utf8").digest("hex");

vi.mock("obsidian", async (importOriginal) => {
  const actual = await importOriginal<typeof import("obsidian")>();
  return { ...actual, Notice: vi.fn() };
});

beforeAll(() => {
  const window = new Window();
  for (const key of [
    "document", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLSelectElement",
    "Event", "Node", "MouseEvent", "KeyboardEvent", "requestAnimationFrame", "window",
  ] as const) {
    Object.assign(globalThis, { [key]: window[key as keyof Window] });
  }
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.empty = function (this: HTMLElement) { this.replaceChildren(); };
  proto.addClass = function (this: HTMLElement, ...classes: string[]) { this.classList.add(...classes); };
  proto.removeClass = function (this: HTMLElement, ...classes: string[]) { this.classList.remove(...classes); };
  proto.toggleClass = function (this: HTMLElement, name: string, force?: boolean) { this.classList.toggle(name, force); };
  proto.setText = function (this: HTMLElement, text: string) { this.textContent = text; };
  proto.createDiv = function (this: HTMLElement, options?: { cls?: string; text?: string; attr?: Record<string, string> }) {
    const el = this.ownerDocument.createElement("div");
    if (options?.cls) el.className = options.cls;
    if (options?.text) el.textContent = options.text;
    for (const [key, value] of Object.entries(options?.attr ?? {})) el.setAttribute(key, value);
    this.append(el);
    return el;
  };
  proto.createSpan = function (this: HTMLElement, options?: { cls?: string; text?: string; attr?: Record<string, string> }) {
    const el = this.ownerDocument.createElement("span");
    if (options?.cls) el.className = options.cls;
    if (options?.text) el.textContent = options.text;
    for (const [key, value] of Object.entries(options?.attr ?? {})) el.setAttribute(key, value);
    this.append(el);
    return el;
  };
  proto.createEl = function (this: HTMLElement, tag: string, options?: { cls?: string; text?: string; attr?: Record<string, string> }) {
    const el = this.ownerDocument.createElement(tag);
    if (options?.cls) el.className = options.cls;
    if (options?.text) el.textContent = options.text;
    for (const [key, value] of Object.entries(options?.attr ?? {})) {
      if (key === "type" && tag === "input") (el as HTMLInputElement).type = value;
      else el.setAttribute(key, value);
    }
    this.append(el);
    return el;
  };
});

class MemoryFile extends TFile {
  override path: string;
  override basename: string;
  override extension: string;
  override parent: TFolder | null;
  override stat = { ctime: 10, mtime: 10, size: 0 };

  constructor(path: string, public raw: string, parent: TFolder | null) {
    super();
    this.path = path;
    this.basename = path.split("/").pop()!.replace(/\.md$/i, "");
    this.extension = "md";
    this.parent = parent;
    this.stat.size = raw.length;
  }
}

function memoryVault() {
  const folder = new TFolder();
  folder.path = "旧稿";
  const files = new Map<string, MemoryFile>();
  const vault = {
    getMarkdownFiles: () => [...files.values()],
    getFileByPath: (path: string) => files.get(path),
    getAbstractFileByPath: (path: string) => files.get(path) ?? (path === folder.path ? folder : undefined),
    read: vi.fn(async (file: MemoryFile) => file.raw),
    cachedRead: vi.fn(async (file: MemoryFile) => file.raw),
    create: vi.fn(async (path: string, raw: string) => {
      const file = new MemoryFile(path, raw, folder);
      files.set(path, file);
      return file;
    }),
    createFolder: vi.fn(async () => undefined),
    process: vi.fn(),
    modify: vi.fn(),
    delete: vi.fn(),
  };
  const metadataCache = {
    getFileCache: () => null,
    getFirstLinkpathDest: () => undefined,
  };
  const app = { vault, metadataCache } as unknown as import("obsidian").App;
  return { app, files, folder, vault };
}

function realView(plugin: MoxuPlugin, initialPage: "threads" | "write"): MoxuView {
  const view = new MoxuView({ getRoot: () => ({}) } as never, plugin);
  const contentEl = document.createElement("div");
  contentEl.classList.add("moxu-view");
  document.body.append(contentEl);
  Object.assign(view, {
    contentEl,
    app: plugin.app,
    leaf: { getRoot: () => ({}) },
    tab: initialPage,
    tabTouched: true,
  });
  // 只固定与本次导航无关的容器宽度；规划页仍使用真实渲染和真实快照。
  (view as unknown as { contentWidth: () => number }).contentWidth = () => 1600;
  (view as unknown as { isSidebarView: () => boolean }).isSidebarView = () => false;
  return view;
}

type OpenScenario = "existing" | "deferred" | "opening";

async function adoptHarness(initialPage: "threads" | "write", scenario: OpenScenario = "existing") {
  const env = memoryVault();
  const oldNotes = {
    "旧稿/第一篇.md": "---\ntitle: 第一篇\n---\n旧稿正文：不要改。\n",
    "旧稿/第二篇 续.md": "第二篇没有 YAML，也必须逐字节保留。\n\n[[第一篇]]\n",
  };
  for (const [path, raw] of Object.entries(oldNotes)) {
    env.files.set(path, new MemoryFile(path, raw, env.folder));
  }
  const oldHashes = Object.fromEntries(Object.entries(oldNotes).map(([path, raw]) => [path, oldBytesSha256(raw)]));
  const repo = new NovelRepository(env.app);
  const plugin = Object.create(MoxuPlugin.prototype) as MoxuPlugin;
  const saveSettings = vi.fn(async () => undefined);
  const showPage = vi.spyOn(MoxuView.prototype, "showPage");
  Object.assign(plugin, {
    app: env.app,
    repo,
    projects: [],
    snapshotGate: new SnapshotGate(),
    wordTracker: { update: vi.fn() },
    pluginData: { isBlocked: false },
    settings: { activeProject: undefined, defaultDailyGoal: 1000, viewPrefs: { showSessionGoal: false } },
    saveSettings,
    notifyProjectChanged: vi.fn(),
    todayWords: () => 0,
    sessionWriting: () => 0,
    recentWriting: () => [],
    writingHistory: {},
  });
  const view = realView(plugin, initialPage);
  const mainRoot = {};
  let finishOpening: (() => void) | undefined;
  const opening = new Promise<void>((resolve) => { finishOpening = resolve; });
  const leaf = {
    view: scenario === "existing" ? view : {},
    getRoot: () => mainRoot,
    setViewState: vi.fn(async () => {
      if (scenario === "opening") await opening;
      leaf.view = view;
    }),
    loadIfDeferred: vi.fn(async () => {
      if (scenario === "deferred") leaf.view = view;
    }),
  };
  let leaves = scenario === "opening" ? [] : [leaf];
  const getLeaf = vi.fn(() => leaf);
  env.app.workspace = {
    rootSplit: mainRoot,
    getLeavesOfType: () => leaves,
    getLeaf,
    getActiveFile: () => null,
    getMostRecentLeaf: () => null,
    revealLeaf: vi.fn(async () => undefined),
  } as never;
  const activateView = vi.spyOn(plugin, "activateView");
  const cleanup = () => {
    view.contentEl.remove();
    showPage.mockRestore();
    activateView.mockRestore();
  };
  return {
    ...env, plugin, view, leaf, oldNotes, oldHashes, activateView, showPage, saveSettings, cleanup,
    finishOpening: () => { leaves = [leaf]; finishOpening?.(); },
  };
}

async function runAdoption(h: Awaited<ReturnType<typeof adoptHarness>>) {
  await (h.plugin as unknown as {
    writeProject(mode: string, title: string, folder: string, chapterFolder: string, scaffold: boolean): Promise<void>;
  }).writeProject("adopt", "旧稿", "旧稿", "旧稿", false);
}

function expectPlanDom(view: MoxuView) {
  const panel = view.contentEl.querySelector<HTMLElement>('[role="tabpanel"]')!;
  expect(panel.id).toBe("moxu-panel-plan");
  expect(view.contentEl.querySelector('[data-tab="plan"][aria-selected="true"]')).not.toBeNull();
  expect(panel.querySelector(".moxu-toolbar-title")?.textContent).toBe("规划");
  expect(panel.querySelectorAll(".moxu-plan-item")).toHaveLength(2);
  expect([...panel.querySelectorAll(".moxu-plan-item-title-text")].map((node) => node.textContent))
    .toEqual(["第一篇", "第二篇 续"]);
}

describe("V043-D01：接管现有作品后的规划页导航", () => {
  it.each([
    { initialPage: "threads" as const, scenario: "existing" as const, label: "线索页" },
    { initialPage: "write" as const, scenario: "existing" as const, label: "写作页" },
    { initialPage: "threads" as const, scenario: "deferred" as const, label: "deferred 视图加载完成" },
  ])("从$label接管成功后落到真实规划页，旧稿逐字节不变", async ({ initialPage, scenario }) => {
    const h = await adoptHarness(initialPage, scenario);
    const outsideFocus = document.createElement("button");
    document.body.append(outsideFocus);
    outsideFocus.focus();
    const originalActive = document.activeElement;
    expect(originalActive).toBe(outsideFocus);
    await runAdoption(h);

    expect(h.activateView).toHaveBeenCalledWith();
    expect(h.leaf.loadIfDeferred).toHaveBeenCalledOnce();
    expect(h.showPage).toHaveBeenCalledWith("plan");
    expect((h.view as unknown as { tab: string }).tab).toBe("plan");
    expectPlanDom(h.view);
    expect(h.plugin.snapshot?.chapters).toHaveLength(2);
    expect(h.plugin.currentProject?.path).toBe("旧稿/旧稿.md");
    expect(document.activeElement).toBe(originalActive);
    expect(document.querySelectorAll(".modal-container, .menu, .suggestion-container")).toHaveLength(0);

    // 只新增作品索引；旧稿内容、修改方法与读取缓存之外的写入均不发生。
    expect(h.vault.create).toHaveBeenCalledTimes(1);
    expect(h.vault.create.mock.calls[0][0]).toBe("旧稿/旧稿.md");
    expect(h.vault.process).not.toHaveBeenCalled();
    expect(h.vault.modify).not.toHaveBeenCalled();
    expect(h.vault.delete).not.toHaveBeenCalled();
    for (const [path, raw] of Object.entries(h.oldNotes)) {
      expect(h.files.get(path)?.raw).toBe(raw);
      expect(oldBytesSha256(h.files.get(path)!.raw)).toBe(h.oldHashes[path]);
    }
    expect(h.files.size).toBe(3);
    outsideFocus.remove();
    h.cleanup();
  });

  it("不改变新建作品成功后的既有页签行为", async () => {
    const h = await adoptHarness("threads", "existing");
    await (h.plugin as unknown as {
      writeProject(mode: string, title: string, folder: string, chapterFolder: string, scaffold: boolean): Promise<void>;
    }).writeProject("new", "新作", "新作", "新作/正文", false);

    expect(h.activateView).toHaveBeenCalledOnce();
    expect(h.leaf.loadIfDeferred).not.toHaveBeenCalled();
    expect(h.showPage).not.toHaveBeenCalled();
    expect((h.view as unknown as { tab: string }).tab).toBe("threads");
    h.cleanup();
  });

  it("新建主视图的 setViewState 未完成时等待，完成后只切入一次规划页", async () => {
    const h = await adoptHarness("threads", "opening");
    let settled = false;
    const adoption = runAdoption(h).then(() => { settled = true; });
    await vi.waitFor(() => expect(h.leaf.setViewState).toHaveBeenCalledOnce());
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(h.showPage).not.toHaveBeenCalled();

    h.finishOpening();
    await adoption;

    expect(h.leaf.loadIfDeferred).toHaveBeenCalledOnce();
    expect(h.showPage).toHaveBeenCalledTimes(1);
    expect(h.showPage).toHaveBeenCalledWith("plan");
    expectPlanDom(h.view);
    for (const [path, raw] of Object.entries(h.oldNotes)) {
      expect(oldBytesSha256(h.files.get(path)!.raw)).toBe(h.oldHashes[path]);
      expect(h.files.get(path)!.raw).toBe(raw);
    }
    h.cleanup();
  });
});
