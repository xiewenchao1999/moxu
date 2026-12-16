/**
 * FR-28：手动重扫的存储协调层。
 * 每次 scan 都强制 freshReads，不复用旧 snapshot.chapters[].body；
 * 同一实例禁止并发扫描。扫描结果只在内存中保存，不写 data.json/YAML。
 */

import type { VaultSnapshot } from "./repository";
import type { ProjectRecord } from "../domain/types";
import { chapterRawVersion, staleChapterPaths, type ScanChapterVersion } from "../domain/scan-session";
import type { ScanChapterCoverage, ScanCoverage, ScanFailure, ScanScope } from "../domain/scan-result-page";
import { summarizeScanCoverage } from "../domain/scan-result-page";

export interface FreshScanHost {
  loadSnapshot(project: ProjectRecord, includeBodies: boolean, freshReads: boolean, signal?: AbortSignal): Promise<VaultSnapshot>;
}

export interface FreshScanOptions {
  project: ProjectRecord;
  scope: ScanScope;
  currentChapterPath?: string;
  enabledRules: readonly string[];
  projectChapterPaths?: readonly string[];
  /** 词表读取失败等全局规则故障；敏感词不应被计为“已完成 0 命中”。 */
  failures?: readonly ScanFailure[];
  /** 停止或切换上下文；只放弃本次等待，不中断已经发出的宿主读取。 */
  signal?: AbortSignal;
}

/** 取消不是读取失败；调用方据此保留 partial，而不是显示 fatal。 */
export class ScanCancelledError extends Error {
  constructor() {
    super("扫描已停止；尚未读取的章节保持未完成。");
    this.name = "ScanCancelledError";
  }
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new ScanCancelledError();
}

/** 让调用方无需等待不可中断的 vault I/O；底层 Promise 迟到后由代次丢弃。 */
export async function raceWithAbort<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return work;
  throwIfAborted(signal);
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(new ScanCancelledError());
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([work, aborted]);
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

export interface FreshScanResult {
  snapshot: VaultSnapshot;
  chapters: VaultSnapshot["chapters"];
  versions: ScanChapterVersion[];
  coverage: ScanCoverage;
}

export class FreshScanCoordinator {
  private inFlight?: Promise<FreshScanResult>;
  private lastSnapshot?: VaultSnapshot;

  get scanning(): boolean { return this.inFlight !== undefined; }

  constructor(private repo: FreshScanHost) {}

  async scan(options: FreshScanOptions): Promise<FreshScanResult> {
    if (this.inFlight) throw new Error("已有扫描正在进行，请等待完成或取消后再试。");
    throwIfAborted(options.signal);
    let run: Promise<FreshScanResult> | undefined;
    // abort 同步释放资格，使用户无需等不可中断的底层 I/O 才能重新扫描。
    const release = () => { if (run && this.inFlight === run) this.inFlight = undefined; };
    options.signal?.addEventListener("abort", release, { once: true });
    run = this.perform(options).finally(() => {
      options.signal?.removeEventListener("abort", release);
      // 旧 I/O 可能在新扫描开始后才 settle，不能清掉新代次的 inFlight。
      release();
    });
    this.inFlight = run;
    // 极端情况下宿主在 perform 同步段就中止；赋值后再释放一次。
    if (options.signal?.aborted) release();
    return run;
  }

  private async perform(options: FreshScanOptions): Promise<FreshScanResult> {
    let snapshot: VaultSnapshot;
    try {
      throwIfAborted(options.signal);
      const loading = Promise.resolve(this.repo.loadSnapshot(options.project, true, true, options.signal));
      snapshot = await raceWithAbort(loading, options.signal);
      throwIfAborted(options.signal);
    } catch (error) {
      if (error instanceof ScanCancelledError || options.signal?.aborted) throw new ScanCancelledError();
      const failure: ScanFailure = {
        code: "scan-error", message: error instanceof Error ? error.message : String(error), retryable: true,
      };
      const coverage = summarizeScanCoverage({
        scope: options.scope, chapters: [], enabledRules: options.enabledRules,
        fatal: true, failures: [failure, ...(options.failures ?? [])],
        projectChapterPaths: options.projectChapterPaths,
      });
      if (this.lastSnapshot) {
        // 抛错时保留上次快照给 UI；调用方同时可根据需要记录 failure。
        const errorWithPrevious = new Error(failure.message, { cause: error }) as Error & { previous?: VaultSnapshot; coverage?: ScanCoverage };
        errorWithPrevious.previous = this.lastSnapshot;
        errorWithPrevious.coverage = coverage;
        throw errorWithPrevious;
      }
      throw Object.assign(new Error(failure.message, { cause: error }), { coverage });
    }
    this.lastSnapshot = snapshot;

    const selected = options.scope === "current-chapter"
      ? snapshot.chapters.filter((chapter) => chapter.path === options.currentChapterPath)
      : snapshot.chapters;
    const chapters: ScanChapterCoverage[] = selected.map((chapter) => ({
      path: chapter.path,
      title: chapter.title,
      // 新鲜读取完成不等于规则和批次完成；执行器必须通过 withRuleProgress
      // 上报 completedRules/exhaustedRules，才能得到 complete。
      status: chapter.readError ? "failed" as const : "pending" as const,
      completedRules: [],
      failedRules: chapter.readError ? options.enabledRules : undefined,
    }));
    const failures: ScanFailure[] = [...(options.failures ?? [])];
    for (const chapter of selected) {
      if (chapter.readError) {
        failures.push({ path: chapter.path, code: "read-error", message: chapter.readError, retryable: true });
      } else if (chapter.parseError) {
        failures.push({ path: chapter.path, code: "parse-error", message: chapter.parseError, retryable: true });
      }
    }
    if (options.scope === "current-chapter" && !options.currentChapterPath) {
      failures.push({ code: "scan-error", message: "没有活动章，无法扫描当前章。", retryable: false });
    }
    const coverage = summarizeScanCoverage({
      scope: options.scope,
      chapters,
      enabledRules: options.enabledRules,
      failures,
      projectChapterPaths: options.projectChapterPaths ?? snapshot.chapters.map((chapter) => chapter.path),
    });
    return {
      snapshot,
      chapters: selected,
      versions: selected.map(chapterRawVersion),
      coverage,
    };
  }

  /**
   * 规则执行器上报进度。exhaustedRules 只包含已取完所有后续游标的规则；
   * 只要还有下一批，覆盖保持 partial，不能把当前页当完整结果。
   */
  static withRuleProgress(
    result: FreshScanResult,
    options: FreshScanOptions,
    progress: readonly ScanChapterCoverage[],
    extraFailures: readonly ScanFailure[] = [],
  ): ScanCoverage {
    return summarizeScanCoverage({
      scope: options.scope,
      chapters: progress,
      enabledRules: options.enabledRules,
      failures: [...result.coverage.failures, ...extraFailures],
      projectChapterPaths: options.projectChapterPaths ?? result.snapshot.chapters.map((chapter) => chapter.path),
    });
  }

  /** 用下一次最新快照检查哪些章正文已变；未出现在新快照中的章也视为失效。 */
  static stalePaths(result: FreshScanResult, currentSnapshot: VaultSnapshot): string[] {
    const current = currentSnapshot.chapters.map(chapterRawVersion);
    const missing = result.versions
      .filter((expected) => !current.some((chapter) => chapter.path === expected.path))
      .map((chapter) => chapter.path);
    return [...new Set([...staleChapterPaths(result.versions, current), ...missing])];
  }
}
