// @vitest-environment happy-dom
/**
 * v0.5.5 复验缺陷修复回归：
 * - P2-01 核对“重试失败项”：全局词表失败恢复后必须真正补跑敏感词，覆盖不得先把未执行规则标完成；
 * - P3-01 页头“刷新”：绕过 stat 复用并重新校验可读性，同时保留普通热重载 stat 复用与增量刷新快路径。
 */
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import type MoxuPlugin from "../main";
import { ChecksController } from "../src/ui/checks-ui";
import { MoxuView } from "../src/ui/view";
import { FreshScanCoordinator } from "../src/vault/fresh-scan";
import { NovelRepository } from "../src/vault/repository";
import type { VaultSnapshot } from "../src/vault/repository";
import type { ChapterRecord, ProjectRecord } from "../src/domain/types";

beforeAll(() => {
  const window = new Window();
  for (const key of [
    "document", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLSelectElement",
    "HTMLDetailsElement", "Event", "MouseEvent", "KeyboardEvent", "InputEvent", "Node",
    "requestAnimationFrame", "window",
  ] as const) {
    Object.assign(globalThis, { [key]: window[key as keyof Window] });
  }
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.empty = function (this: HTMLElement) { this.replaceChildren(); };
  proto.addClass = function (this: HTMLElement, ...classes: string[]) { this.classList.add(...classes); };
  proto.removeClass = function (this: HTMLElement, ...classes: string[]) { this.classList.remove(...classes); };
  proto.toggleClass = function (this: HTMLElement, name: string, force?: boolean) { this.classList.toggle(name, force); };
  proto.setText = function (this: HTMLElement, text: string) { this.textContent = text; };
  proto.createDiv = function (this: HTMLElement, options?: CreateOptions) { return createEl.call(this, "div", options); };
  proto.createSpan = function (this: HTMLElement, options?: CreateOptions) { return createEl.call(this, "span", options); };
  proto.createEl = function (this: HTMLElement, tag: string, options?: CreateOptions) { return createEl.call(this, tag, options); };

  interface CreateOptions {
    cls?: string;
    text?: string;
    value?: string;
    attr?: Record<string, string>;
  }

  function createEl(this: HTMLElement, tag: string, options?: CreateOptions) {
    const el = this.ownerDocument.createElement(tag);
    if (options?.cls) el.className = options.cls;
    if (options?.text !== undefined) el.textContent = options.text;
    if (options?.value !== undefined && "value" in el) (el as HTMLInputElement).value = options.value;
    for (const [key, value] of Object.entries(options?.attr ?? {})) {
      if (key === "type" && tag === "input") (el as HTMLInputElement).type = value;
      else el.setAttribute(key, value);
    }
    this.append(el);
    return el;
  }
});

beforeEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const PROJECT: ProjectRecord = {
  path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "测试书", dailyGoal: 1000,
};

function chapter(index: number, body = "敏感敏感敏感敏感敏感"): ChapterRecord {
  const title = `第${String(index).padStart(3, "0")}章`;
  const raw = `---\ntype: chapter\ntitle: ${title}\norder: ${index * 10}\n---\n${body}`;
  return {
    path: `书/正文/${title}.md`, title, order: index * 10, status: "draft",
    characters: [], links: [], linkedPaths: [], unresolvedLinks: [], wordCount: raw.length,
    body: raw, mtime: index, size: raw.length,
    contentSha256: `content-${index}`, metadataSha256: `metadata-${index}`,
  };
}

function snapshot(chapters: ChapterRecord[]): VaultSnapshot {
  return { project: PROJECT, chapters, entities: [], threads: [], arcs: [], changes: [], invalid: [] };
}

function pluginHarness(snap: VaultSnapshot, loadSensitiveList: () => Promise<unknown>) {
  const plugin = {
    snapshot: snap,
    currentProject: snap.project,
    proofreadIgnores: new Set<string>(),
    sensitiveIgnored: new Set<string>(),
    pluginData: { isBlocked: false },
    settings: { sensitiveWordListPath: "敏感词表.txt" },
    freshScan: new FreshScanCoordinator({ loadSnapshot: async () => snap }),
    loadSensitiveList: vi.fn(loadSensitiveList),
    ignoreProofreadIssue: vi.fn(async () => undefined),
    restoreProofreadIssue: vi.fn(async () => undefined),
    ignoreSensitiveHit: vi.fn(async () => undefined),
    restoreSensitiveHit: vi.fn(async () => undefined),
    clearProofreadIgnoreGroup: vi.fn(async () => undefined),
    clearSensitiveIgnores: vi.fn(async () => undefined),
    notifyProjectChanged: vi.fn(),
    chooseSensitiveList: vi.fn(),
  } as unknown as MoxuPlugin;
  return plugin;
}

function mountAllProjectChecks(plugin: MoxuPlugin, snap: VaultSnapshot): HTMLElement {
  const controller = new ChecksController(plugin);
  controller.enableSensitive();
  const host = document.createElement("div");
  document.body.append(host);
  controller.render(host, snap, [], snap.chapters[0], {
    openChapter: vi.fn(), openNote: vi.fn(), editChange: vi.fn(), reloadIssues: () => [],
    goPlan: vi.fn(), requestViewRender: vi.fn(),
  });
  const allScope = [...host.querySelectorAll("button")]
    .find((button) => button.textContent?.trim() === "仅本章");
  expect(allScope).toBeTruthy();
  allScope!.click();
  return host;
}

function buttonByText(root: ParentNode, text: string): HTMLButtonElement | undefined {
  return [...root.querySelectorAll("button")].find((button) => button.textContent?.trim() === text);
}

describe("P2-01 核对重试：全局词表失败恢复后补跑规则，未完成不得标覆盖完整", () => {
  it("200 章词表失败 → 恢复 → 重试失败项 → 敏感词实际命中 1000 条且覆盖完整", async () => {
    const chapters = Array.from({ length: 200 }, (_, index) => chapter(index + 1));
    const snap = snapshot(chapters);
    let recovered = false;
    const plugin = pluginHarness(snap, async () => recovered
      ? { status: "ok", path: "敏感词表.txt", list: { words: ["敏感"] } }
      : { status: "read-error", path: "敏感词表.txt", message: "无法读取词表：EACCES" });
    const host = mountAllProjectChecks(plugin, snap);
    buttonByText(host, "重新扫描")!.click();
    await vi.waitFor(
      () => expect(host.querySelector(".moxu-coverage-status")?.textContent ?? "").toContain("部分完成"),
      { timeout: 5000 },
    );
    expect(host.querySelector(".moxu-coverage-status")?.textContent ?? "").not.toContain("覆盖完整");
    expect(host.textContent).toContain("无法读取词表：EACCES");
    expect(host.textContent).not.toContain("当前范围未命中作者词表");
    expect(buttonByText(host, "重试失败项")).toBeTruthy();

    recovered = true;
    buttonByText(host, "重试失败项")!.click();
    await vi.waitFor(
      () => expect(host.querySelector(".moxu-coverage-status")?.textContent ?? "").toContain("全作品 · 覆盖完整"),
      { timeout: 10000 },
    );
    const sensitive = [...host.querySelectorAll<HTMLElement>(".moxu-checks-section")]
      .find((item) => item.querySelector("summary")?.textContent?.startsWith("敏感词"))!;
    expect(sensitive.textContent).toContain("当前筛选 1000 · 总命中 1000");
    expect(sensitive.textContent).not.toContain("总数尚不可知");
    expect(sensitive.textContent).not.toContain("未命中作者词表");
    expect(host.querySelector(".moxu-scan-coverage")?.textContent ?? "").toContain("已开启规则与全部结果批次均完成");
  });

  it("重试时词表仍失败保持部分完成，不显示完整、不把 0 条当未命中", async () => {
    const chapters = [chapter(1), chapter(2), chapter(3)];
    const snap = snapshot(chapters);
    const loadSensitiveList = vi.fn(async () => ({
      status: "read-error", path: "敏感词表.txt", message: "无法读取词表：EACCES",
    }));
    const plugin = pluginHarness(snap, loadSensitiveList);
    const host = mountAllProjectChecks(plugin, snap);
    buttonByText(host, "重新扫描")!.click();
    await vi.waitFor(() => expect(loadSensitiveList).toHaveBeenCalledTimes(1), { timeout: 5000 });
    await vi.waitFor(
      () => expect(host.querySelector(".moxu-coverage-status")?.textContent ?? "").toContain("部分完成"),
      { timeout: 5000 },
    );

    buttonByText(host, "重试失败项")!.click();
    await vi.waitFor(() => expect(loadSensitiveList).toHaveBeenCalledTimes(2), { timeout: 5000 });
    await vi.waitFor(() => expect(host.querySelector(".moxu-scan-progress")).toBeNull(), { timeout: 5000 });
    const coverage = host.querySelector(".moxu-scan-coverage")?.textContent ?? "";
    expect(coverage).toContain("部分完成");
    expect(coverage).not.toContain("覆盖完整");
    expect(coverage).not.toContain("已开启规则与全部结果批次均完成");
    const sensitive = [...host.querySelectorAll<HTMLElement>(".moxu-checks-section")]
      .find((item) => item.querySelector("summary")?.textContent?.startsWith("敏感词"))!;
    expect(sensitive.querySelector("summary")?.textContent ?? "").toContain("未完成");
    expect(sensitive.textContent).not.toContain("当前范围未命中作者词表");
  });
});

interface MemFile {
  path: string;
  basename: string;
  stat: { mtime: number; size: number; ctime: number };
}

function diskVault(root: string) {
  const paths = ["书/正文/权限拒绝.md", "书/人物/林澈.md"];
  const rawByPath = new Map<string, string>();
  const files: MemFile[] = paths.map((path) => {
    const full = join(root, ...path.split("/"));
    const raw = readFileSync(full, "utf8");
    rawByPath.set(path, raw);
    const stat = statSync(full);
    return {
      path,
      basename: path.split("/").pop()!.replace(/\.md$/i, ""),
      stat: { mtime: stat.mtimeMs, size: stat.size, ctime: stat.ctimeMs },
    };
  });
  const byPath = new Map(files.map((file) => [file.path, file]));
  // 模拟 Obsidian 缓存：cachedRead 即使权限被撤销仍可能返回旧缓存内容。
  const cachedRead = vi.fn(async (file: MemFile) => rawByPath.get(file.path) ?? "");
  const vault = {
    getMarkdownFiles: () => files,
    getFileByPath: (path: string) => byPath.get(path),
    read: async (file: MemFile) => readFileSync(join(root, ...file.path.split("/")), "utf8"),
    cachedRead,
    adapter: { getFullPath: (path: string) => join(root, ...path.split("/")) },
  };
  const metadataCache = {
    getFileCache: () => ({ frontmatter: {}, links: [] }),
    getFirstLinkpathDest: () => undefined,
  };
  return {
    repo: new NovelRepository({ vault, metadataCache } as never),
    files,
    cachedRead,
  };
}

describe("P3-01 页头刷新：stat 不变时仍重新校验可读性，保留普通热重载 stat 复用", () => {
  it("chmod 000 且 stat 不变：普通热重载复用缓存，主动刷新 revalidate 返回 EACCES", async () => {
    const root = mkdtempSync(join(tmpdir(), "moxu-v055-revalidate-"));
    const chapterPath = join(root, "书", "正文", "权限拒绝.md");
    try {
      const rawChapter = "---\ntype: chapter\ntitle: 权限拒绝\norder: 9004\n---\n这是一段正文。\n";
      const rawEntity = "---\ntype: character\ntitle: 林澈\n---\n设定。\n";
      for (const [path, raw] of [
        ["书/正文/权限拒绝.md", rawChapter],
        ["书/人物/林澈.md", rawEntity],
      ] as const) {
        const full = join(root, ...path.split("/"));
        mkdirSync(join(full, ".."), { recursive: true });
        writeFileSync(full, raw, "utf8");
      }
      const env = diskVault(root);
      const first = await env.repo.loadSnapshot(PROJECT, true, false);
      const validChapter = first.chapters.find((item) => item.path === "书/正文/权限拒绝.md")!;
      expect(validChapter.readError).toBeUndefined();
      expect(validChapter.order).toBe(9004);
      const statBefore = { ...env.files[0].stat };

      chmodSync(chapterPath, 0o000);
      // TFile.stat 在 Obsidian 未收到 modify 事件时保持旧值，验证 stat 复用确实会发生。
      expect(env.files[0].stat).toEqual(statBefore);

      const hot = await env.repo.loadSnapshot(PROJECT, true, false);
      expect(hot.chapters.find((item) => item.path === "书/正文/权限拒绝.md")?.readError).toBeUndefined();
      expect(env.cachedRead).not.toHaveBeenCalled();

      const revalidated = await env.repo.loadSnapshot(PROJECT, true, false, undefined, true);
      const denied = revalidated.chapters.find((item) => item.path === "书/正文/权限拒绝.md")!;
      expect(denied.readError).toMatch(/EACCES|permission denied/i);
      expect(denied.body).toBe("");
      expect(denied.bodySha256).toBeUndefined();
      expect(env.cachedRead).not.toHaveBeenCalled();

      chmodSync(chapterPath, 0o644);
      const restored = await env.repo.loadSnapshot(PROJECT, true, false, undefined, true);
      const ok = restored.chapters.find((item) => item.path === "书/正文/权限拒绝.md")!;
      expect(ok.readError).toBeUndefined();
      expect(ok.order).toBe(9004);
      expect(ok.body).toContain("这是一段正文");
    } finally {
      try { chmodSync(chapterPath, 0o644); } catch { /* 清理时忽略 */ }
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("页头刷新调用 reloadSnapshot(false, true)；静默刷新保持默认参数", async () => {
    const snap = snapshot([chapter(1)]);
    const reloadSnapshot = vi.fn(async () => snap);
    const view = Object.create(MoxuView.prototype) as MoxuView;
    Object.assign(view, {
      plugin: { reloadSnapshot, currentProject: snap.project },
      busy: false, refreshAgain: false, render: vi.fn(),
    });
    await view.refresh(true, true);
    expect(reloadSnapshot).toHaveBeenCalledWith(false, true);
    reloadSnapshot.mockClear();
    await view.refresh();
    expect(reloadSnapshot).toHaveBeenCalledWith(false, false);
  });
});
