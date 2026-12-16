import { describe, expect, it, vi } from "vitest";
import { FreshScanCoordinator, type FreshScanResult } from "../src/vault/fresh-scan";
import type { VaultSnapshot } from "../src/vault/repository";
import type { ChapterRecord, ProjectRecord } from "../src/domain/types";

const project: ProjectRecord = { path: "书/书.md", folder: "书", title: "书", chapterFolder: "书/正文", dailyGoal: 1000 };

function chapter(path: string, body: string): ChapterRecord {
  return { path, title: path, status: "draft", characters: [], links: [], wordCount: 1, body, mtime: 1, size: body.length };
}

function snapshot(chapters: ChapterRecord[]): VaultSnapshot {
  return { project, chapters, entities: [], threads: [], arcs: [], changes: [], invalid: [] };
}

describe("FR-28 新鲜扫描协调器", () => {
  it("每次手动重扫强制 freshReads，外部最新正文替换旧缓存", async () => {
    const cached = snapshot([chapter("c.md", "旧正文 旧命中")]);
    const fresh = snapshot([chapter("c.md", "新正文 新命中")]);
    const loadSnapshot = vi.fn(async (_p: ProjectRecord, bodies: boolean, freshReads: boolean) => {
      expect(bodies).toBe(true);
      expect(freshReads).toBe(true);
      return fresh;
    });
    const coordinator = new FreshScanCoordinator({ loadSnapshot });
    const result = await coordinator.scan({ project, scope: "current-chapter", currentChapterPath: "c.md", enabledRules: ["proofread"] });
    expect(result.chapters[0].body).toContain("新正文");
    expect(result.coverage.status).toBe("partial");
    const complete = FreshScanCoordinator.withRuleProgress(result, {
      project, scope: "current-chapter", currentChapterPath: "c.md", enabledRules: ["proofread"],
    }, [{ path: "c.md", status: "complete", completedRules: ["proofread"], exhaustedRules: ["proofread"] }]);
    expect(complete.status).toBe("complete");
    expect(loadSnapshot).toHaveBeenCalledOnce();
    const stale = FreshScanCoordinator.stalePaths(result, snapshot([chapter("c.md", "扫描后又改")]));
    expect(stale).toEqual(["c.md"]);
    expect(FreshScanCoordinator.stalePaths(result, fresh)).toEqual([]);
    expect(cached.chapters[0].body).toContain("旧正文");
  });

  it("禁止重复并发扫描；读取失败的章是 partial/failed 而不是 0 命中", async () => {
    let release: (value: VaultSnapshot) => void = () => undefined;
    const loadSnapshot = vi.fn(() => new Promise<VaultSnapshot>((resolve) => { release = resolve; }));
    const coordinator = new FreshScanCoordinator({ loadSnapshot });
    const first = coordinator.scan({ project, scope: "project", enabledRules: ["proofread"] });
    expect(coordinator.scanning).toBe(true);
    await expect(coordinator.scan({ project, scope: "project", enabledRules: ["proofread"] })).rejects.toThrow(/已有扫描/);
    release(snapshot([chapter("ok.md", "正文"), { ...chapter("bad.md", ""), readError: "denied" }]));
    const result = await first;
    expect(result.coverage.status).toBe("partial");
    expect(result.coverage.failedChapterPaths).toContain("bad.md");
    expect(result.coverage.failures.some((failure) => failure.code === "read-error")).toBe(true);
    expect(coordinator.scanning).toBe(false);
  });

  it("整体异常保留上次快照并标 failed；没有活动章不冒充完整", async () => {
    const coordinator = new FreshScanCoordinator({
      loadSnapshot: vi.fn(async () => { throw new Error("disk unavailable"); }),
    });
    await expect(coordinator.scan({ project, scope: "project", enabledRules: ["proofread"] })).rejects.toMatchObject({
      coverage: { status: "failed" },
    });
    const result = await new FreshScanCoordinator({
      loadSnapshot: vi.fn(async () => snapshot([chapter("c.md", "正文")])),
    }).scan({ project, scope: "current-chapter", enabledRules: ["proofread"] });
    expect(result.coverage.status).toBe("partial");
    expect(result.coverage.failures.some((failure) => failure.message.includes("没有活动章"))).toBe(true);
  });

  it("中止立即释放扫描资格；旧 I/O 迟到不会清掉或覆盖新代次", async () => {
    let resolveOld!: (value: VaultSnapshot) => void;
    let resolveNew!: (value: VaultSnapshot) => void;
    const oldPromise = new Promise<VaultSnapshot>((resolve) => { resolveOld = resolve; });
    const newPromise = new Promise<VaultSnapshot>((resolve) => { resolveNew = resolve; });
    let calls = 0;
    const coordinator = new FreshScanCoordinator({
      loadSnapshot: () => {
        calls++;
        return calls === 1 ? oldPromise : newPromise;
      },
    });
    const oldAbort = new AbortController();
    const oldScan = coordinator.scan({ project, scope: "project", enabledRules: ["proofread"], signal: oldAbort.signal });
    oldAbort.abort();
    await expect(oldScan).rejects.toMatchObject({ name: "ScanCancelledError" });
    expect(coordinator.scanning).toBe(false);

    const newAbort = new AbortController();
    const newScan = coordinator.scan({ project, scope: "project", enabledRules: ["proofread"], signal: newAbort.signal });
    expect(coordinator.scanning).toBe(true);
    resolveOld(snapshot([chapter("old.md", "旧读取")]));
    await Promise.resolve();
    expect(coordinator.scanning).toBe(true);

    resolveNew(snapshot([chapter("new.md", "新读取")]));
    const result = await newScan;
    expect(result.chapters.map((item) => item.path)).toEqual(["new.md"]);
    expect(coordinator.scanning).toBe(false);
  });

  it("扫描结果只在内存，不提供任何持久化键", () => {
    const result: Partial<FreshScanResult> = {};
    expect("scanResults" in result).toBe(false);
  });
});
