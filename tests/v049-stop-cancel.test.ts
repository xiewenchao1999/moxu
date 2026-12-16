// @vitest-environment happy-dom

import { beforeAll, describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import type MoxuPlugin from "../main";
import { ChecksController } from "../src/ui/checks-ui";
import { FreshScanCoordinator } from "../src/vault/fresh-scan";
import { NovelRepository, type VaultSnapshot } from "../src/vault/repository";
import type { ChapterRecord, ProjectRecord } from "../src/domain/types";

beforeAll(() => {
  const window = new Window();
  for (const key of ["document", "HTMLElement", "HTMLInputElement", "requestAnimationFrame", "Node", "Event", "InputEvent", "DOMException"] as const) {
    Object.assign(globalThis, { [key]: window[key as keyof Window] });
  }
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.empty = function (this: HTMLElement) { this.replaceChildren(); };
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
    for (const [key, value] of Object.entries(options?.attr ?? {})) el.setAttribute(key, value);
    this.append(el);
    return el;
  };
});

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const flush = async (turns = 8) => { for (let i = 0; i < turns; i++) await tick(); };

function chapter(path: string, title: string, body: string, order = 1): ChapterRecord {
  return {
    path, title, order, status: "draft", characters: [], links: [], wordCount: body.length,
    body, mtime: 1, size: body.length, contentSha256: `sha256:${path}`,
    metadataSha256: `meta:${path}`,
  };
}

function makeSnapshot(count = 3): VaultSnapshot {
  const chapters = Array.from({ length: count }, (_, index) => chapter(
    `书/正文/第${index + 1}章.md`, `第${index + 1}章`, `第${index + 1}章\n他快速的走过。`, index + 1,
  ));
  return {
    project: { path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "停止测试", dailyGoal: 1000 },
    chapters, entities: [], threads: [], arcs: [], changes: [], invalid: [],
  };
}

type Deferred<T> = { promise: Promise<T>; resolve(value: T): void; reject(error: unknown): void };
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

interface HarnessOptions {
  count?: number;
  loadSnapshot?: (project: ProjectRecord, bodies: boolean, fresh: boolean, signal?: AbortSignal) => Promise<VaultSnapshot>;
}

function harness(options: HarnessOptions = {}) {
  const snap = makeSnapshot(options.count);
  const loads: Array<{ signal?: AbortSignal; deferred?: Deferred<VaultSnapshot> }> = [];
  const freshScan = new FreshScanCoordinator({
    loadSnapshot: options.loadSnapshot ?? ((_project, _bodies, _fresh, signal) => {
      const pending = deferred<VaultSnapshot>();
      loads.push({ signal, deferred: pending });
      return pending.promise;
    }),
  });
  const plugin = {
    snapshot: snap, currentProject: snap.project, proofreadIgnores: new Set<string>(), sensitiveIgnored: new Set<string>(),
    pluginData: { isBlocked: false }, settings: {}, freshScan,
    loadSensitiveList: vi.fn(async () => undefined), notifyProjectChanged: vi.fn(),
  } as unknown as MoxuPlugin;
  const controller = new ChecksController(plugin);
  const host = document.createElement("div");
  document.body.append(host);
  const render = (current = snap.chapters[0], nextSnapshot = snap) => controller.render(host, nextSnapshot, [], current, {
    openChapter: vi.fn(), openNote: vi.fn(), editChange: vi.fn(), reloadIssues: () => [],
    goPlan: vi.fn(), requestViewRender: vi.fn(),
  });
  const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("button")]
    .find((candidate) => candidate.textContent?.trim() === text);
  const action = (text: string) => [...host.querySelectorAll<HTMLButtonElement>(".moxu-scan-actions button")]
    .find((candidate) => candidate.textContent?.includes(text));
  const state = () => {
    const internal = controller as unknown as {
      scanning: boolean; stopRequested: boolean; session?: {
        stopped: boolean; currentChapterPath?: string; fresh?: unknown; plannedChapterPaths: string[];
        coverage: { status: string; completedChapterPaths: string[]; pendingChapterPaths: string[]; failedChapterPaths: string[]; failures: unknown[] };
      };
    };
    return {
      scanning: internal.scanning, stopRequested: internal.stopRequested, session: internal.session,
      coordinatorScanning: freshScan.scanning,
      buttons: [...host.querySelectorAll<HTMLButtonElement>(".moxu-scan-actions button")].map((item) => ({ text: item.textContent, disabled: item.disabled })),
      coverageText: host.querySelector(".moxu-coverage-status")?.textContent ?? null,
      notice: host.querySelector(".moxu-checks-notice")?.textContent ?? null,
      freshText: [...host.querySelectorAll(".moxu-scan-coverage-group")].map((item) => item.textContent).join("|"),
    };
  };
  const startProjectScan = async (turns = 8) => {
    render();
    button("仅本章")!.click();
    action("重新扫描")!.click();
    await flush(turns);
  };
  return { snap, plugin, controller, host, freshScan, loads, render, button, action, state, startProjectScan };
}

describe("V049-O01 freshScan 停止与代次", () => {
  it("快照读取中停止立即回到可操作 partial；30/60/120 秒不再等待，且可立即重扫", async () => {
    const h = harness({ count: 200 });
    await h.startProjectScan();
    expect(h.state().coordinatorScanning).toBe(true);
    h.action("停止")!.click();
    await flush();

    for (const seconds of [30, 60, 120]) {
      expect(h.state().scanning, `${seconds}s`).toBe(false);
      expect(h.state().coordinatorScanning, `${seconds}s`).toBe(false);
      expect(h.action("正在停止")?.disabled).toBeUndefined();
      expect(h.action("重新扫描")?.disabled).toBe(false);
    }
    const stopped = h.state();
    expect(stopped.session?.stopped).toBe(true);
    expect(stopped.session?.fresh).toBeUndefined();
    expect(stopped.session?.coverage.status).toBe("partial");
    expect(stopped.session?.coverage.completedChapterPaths).toHaveLength(0);
    expect(stopped.session?.coverage.pendingChapterPaths).toHaveLength(200);
    expect(stopped.session?.plannedChapterPaths).toHaveLength(200);
    expect(stopped.coverageText).toContain("扫描未完成");
    expect(stopped.freshText).not.toContain("正文版本一致");
    expect(stopped.freshText).not.toContain("结构待重扫");
    expect(stopped.freshText).not.toContain("正文待重扫");
    expect(h.action("继续未完成章节")).toBeTruthy();

    // 不等旧 I/O settle，立即开始第二代扫描。
    h.action("重新扫描")!.click();
    await flush();
    expect(h.loads).toHaveLength(2);
    expect(h.state().coordinatorScanning).toBe(true);
    expect(h.state().scanning).toBe(true);
    // 全作品范围不绑定活动章；切章不应取消或改变扫描范围。
    h.render(h.snap.chapters[1]);
    expect(h.loads[1].signal?.aborted).toBe(false);

    // 第一代迟到失败/成功均不得清掉第二代或写入旧会话。
    h.loads[0].deferred!.reject(new Error("late old read failure"));
    await flush();
    expect(h.state().scanning).toBe(true);
    expect(h.state().coordinatorScanning).toBe(true);
    expect(h.state().session).toBe(stopped.session);

    h.loads[1].deferred!.resolve(h.snap);
    await vi.waitFor(() => expect(h.state().scanning).toBe(false), { timeout: 10_000, interval: 10 });
    expect(h.state().session?.coverage.status).toBe("complete");
    expect(h.state().session?.coverage.completedChapterPaths).toHaveLength(200);
  });

  it("停止后继续只扫描 pending；旧读取迟到不覆盖继续得到的新结果", async () => {
    const h = harness({ count: 4 });
    await h.startProjectScan();
    h.action("停止")!.click();
    await flush();
    const stoppedSession = h.state().session!;
    expect(stoppedSession.coverage.pendingChapterPaths).toHaveLength(4);

    h.action("继续未完成章节")!.click();
    await flush();
    expect(h.loads).toHaveLength(2);
    h.loads[1].deferred!.resolve(h.snap);
    await flush(40);
    const continued = h.state().session!;
    expect(continued.stopped).toBe(false);
    expect(continued.coverage.status).toBe("complete");
    expect(continued.coverage.pendingChapterPaths).toHaveLength(0);
    expect(continued.coverage.completedChapterPaths).toHaveLength(4);

    h.loads[0].deferred!.resolve({ ...h.snap, chapters: [] });
    await flush();
    expect(h.state().session).toBe(continued);
    expect(h.plugin.snapshot?.chapters).toHaveLength(4);
  });

  it("章节计算中停止保留已完成章，其余 pending；继续时不重算已完成且未变章", async () => {
    const h = harness({ count: 120, loadSnapshot: async () => h.snap });
    await h.startProjectScan(2);
    // 章节循环每章 setTimeout(0)；在第一批让出后停止，确保仍有后续 pending。
    h.action("停止")!.click();
    await flush(160);
    const stopped = h.state().session!;
    expect(stopped.stopped).toBe(true);
    expect(stopped.coverage.completedChapterPaths.length + stopped.coverage.failedChapterPaths.length).toBeGreaterThan(0);
    expect(stopped.coverage.pendingChapterPaths.length).toBeGreaterThan(0);
    expect(stopped.coverage.status).toBe("partial");
    expect(h.action("继续未完成章节")).toBeTruthy();

    h.action("继续未完成章节")!.click();
    await flush(240);
    const continued = h.state().session!;
    expect(continued.coverage.status).toBe("complete");
    expect(continued.coverage.pendingChapterPaths).toHaveLength(0);
    expect(continued.coverage.completedChapterPaths).toHaveLength(120);
  });

  it("末章完成与停止同拍：真实 complete 不被 retroactively 改成 partial", async () => {
    const h = harness({ count: 1, loadSnapshot: async () => h.snap });
    await h.startProjectScan(2);
    // 首章计算完成后的 setTimeout 让出点：中止与完成竞态由 coverage 事实裁定。
    const internal = h.controller as unknown as { scanAbort?: AbortController };
    internal.scanAbort?.abort();
    await flush(30);
    expect(h.state().session?.coverage.status).toBe("complete");
    expect(h.state().session?.coverage.pendingChapterPaths).toHaveLength(0);
    expect(h.state().session?.stopped).toBe(false);
    expect(h.state().scanning).toBe(false);
  });

  it("切章/切范围/切项目立即作废旧代次；旧读取迟到不回填且新上下文可扫描", async () => {
    const h = harness({ count: 3 });
    // 先在“仅本章”范围启动，切章必须取消上一章请求。
    h.render();
    h.action("重新扫描")!.click();
    await flush();
    const oldAbort = h.loads[0].signal;
    h.render(h.snap.chapters[1]);
    await flush();
    expect(oldAbort?.aborted).toBe(true);
    expect(h.state().scanning).toBe(false);
    expect(h.action("重新扫描")?.disabled).toBe(false);

    // 新章节扫描使用第二代读取；旧代次迟到 reject 不得产生 fatal。
    h.action("重新扫描")!.click();
    await flush();
    expect(h.loads).toHaveLength(2);
    h.loads[0].deferred!.reject(new Error("late obsolete"));
    await flush();
    expect(h.state().scanning).toBe(true);
    expect(h.host.querySelector(".moxu-scan-fatal")).toBeNull();
    h.loads[1].deferred!.resolve(h.snap);
    await flush(30);
    expect(h.state().session?.currentChapterPath).toBe(h.snap.chapters[1].path);
    expect(h.state().coverageText).toContain("当前章 · 覆盖完整");

    // 切到全作品会取消当前上下文；再启动后 resetProject（切作品）不留下“正在停止”。
    h.button("仅本章")!.click();
    h.action("重新扫描")!.click();
    await flush();
    const thirdAbort = h.loads[2].signal;
    h.button("仅本章")!.click();
    await flush();
    expect(thirdAbort?.aborted).toBe(true);
    expect(h.state().scanning).toBe(false);
    expect(h.state().stopRequested).toBe(false);
    h.action("重新扫描")!.click();
    await flush();
    const fourthAbort = h.loads[3].signal;
    (h.controller as unknown as { resetProject(): void }).resetProject();
    await flush();
    expect(fourthAbort?.aborted).toBe(true);
    h.loads[2].deferred!.resolve(h.snap);
    h.loads[3].deferred!.resolve(h.snap);
    await flush();
    expect(h.state().session).toBeUndefined();
  });

  it("fatal 后的重试被停止：恢复上次结果只读门禁，不允许借停止重新忽略", async () => {
    const snap = makeSnapshot(1);
    const hanging = deferred<VaultSnapshot>();
    let mode: "ok" | "error" | "hang" = "ok";
    const h = harness({
      count: 1,
      loadSnapshot: async () => {
        if (mode === "error") throw new Error("disk unavailable");
        if (mode === "hang") return hanging.promise;
        return snap;
      },
    });
    h.render();
    h.action("重新扫描")!.click();
    await flush(30);
    expect(h.state().session?.coverage.status).toBe("complete");

    mode = "error";
    h.action("重新扫描")!.click();
    await flush(20);
    expect(h.host.querySelector(".moxu-scan-fatal")).toBeTruthy();

    mode = "hang";
    h.action("重新扫描")!.click();
    await flush();
    h.action("停止")!.click();
    await flush();
    const internal = h.controller as unknown as { ignoreLocked(): boolean };
    expect(internal.ignoreLocked()).toBe(true);
    expect(h.host.querySelector(".moxu-scan-fatal")).toBeTruthy();
    expect(h.state().session?.coverage.status).toBe("complete");
    expect(h.state().scanning).toBe(false);
    expect(h.action("重新扫描")?.disabled).toBe(false);
  });

  it("重新扫描时已有上次结果：读取阶段停止保留上次覆盖与版本，不创建空会话", async () => {
    const h = harness({ count: 2, loadSnapshot: async () => h.snap });
    h.render();
    h.action("重新扫描")!.click();
    await flush(30);
    const previous = h.state().session!;
    expect(previous.coverage.status).toBe("complete");

    // 下一次使用挂起读取。
    const pending = deferred<VaultSnapshot>();
    (h.freshScan as unknown as { repo: { loadSnapshot: () => Promise<VaultSnapshot> } }).repo.loadSnapshot = () => pending.promise;
    h.action("重新扫描")!.click();
    await flush();
    h.action("停止")!.click();
    await flush();
    expect(h.state().session).toBe(previous);
    expect(previous.stopped).toBe(false);
    expect(previous.fresh).toBeTruthy();
    expect(h.state().coverageText).toContain("覆盖完整");
    expect(h.state().notice).toContain("上次完整结果保留");
    expect(h.action("重新扫描")?.disabled).toBe(false);
  });
});

describe("V049-O01 仓库读取中止检查点", () => {
  it("中止后不再构建快照；已完成的底层读取也不会被误当成扫描成功", async () => {
    const files = new Map([
      ["书/正文/a.md", { path: "书/正文/a.md", basename: "a", stat: { mtime: 1, size: 10 } }],
      ["书/正文/b.md", { path: "书/正文/b.md", basename: "b", stat: { mtime: 1, size: 10 } }],
    ]);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const vault = {
      getMarkdownFiles: () => [...files.values()],
      read: async (file: { path: string }) => { if (file.path.endsWith("a.md")) await gate; return "---\ntype: chapter\n---\n正文"; },
      cachedRead: async () => "",
    };
    const metadataCache = {
      getFileCache: () => ({ links: [], frontmatter: {} }),
      getFirstLinkpathDest: () => undefined,
    };
    const repo = new NovelRepository({ vault, metadataCache } as never);
    const controller = new AbortController();
    const loading = repo.loadSnapshot(harnessProject(), true, true, controller.signal);
    controller.abort();
    release();
    await expect(loading).rejects.toMatchObject({ name: "AbortError" });
  });
});

function harnessProject(): ProjectRecord {
  return { path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "停止测试", dailyGoal: 1000 };
}
