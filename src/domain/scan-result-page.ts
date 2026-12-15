/**
 * FR-28：扫描覆盖与稳定游标契约。
 *
 * 领域批次与界面 200 条渲染批次分开：本模块只负责稳定位置游标、计数和覆盖；
 * UI 可以把一个领域批次再切成多个渲染批。游标锚定扫描版本和末条稳定键，
 * 不依赖“当前数组第 N 项”，因此忽略/恢复不会移动尚未处理的位置。
 */

export type ScanCoverageStatus = "complete" | "partial" | "failed";
export type ScanScope = "current-chapter" | "project";
export type ScanFreshness = "fresh" | "stale";

export interface ScanFailure {
  path?: string;
  rule?: string;
  code: "read-error" | "parse-error" | "vocabulary-error" | "scan-error" | "batch-error" | "cancelled";
  message: string;
  retryable: boolean;
}

export interface ScanChapterCoverage {
  path: string;
  title?: string;
  status: "pending" | "complete" | "failed";
  /** 已完成的规则；未列出的开启规则视为 pending。 */
  completedRules: readonly string[];
  failedRules?: readonly string[];
  /** 已计算完所有后续位置的规则。 */
  exhaustedRules?: readonly string[];
}

export interface ScanCoverageInput {
  scope: ScanScope;
  chapters: readonly ScanChapterCoverage[];
  enabledRules: readonly string[];
  /** 整体扫描异常；为 true 时本次结果 failed，而不是把失败当 0 命中。 */
  fatal?: boolean;
  failures?: readonly ScanFailure[];
  /** 仅本章时，全作品仍有未声明/未扫描范围。 */
  projectChapterPaths?: readonly string[];
  scannedAt?: string;
}

export interface ScanCoverage {
  status: ScanCoverageStatus;
  scope: ScanScope;
  /** 当前声明范围是否完整；仅本章 complete 不代表全作品 complete。 */
  statusByScope: { declared: ScanCoverageStatus; project: ScanCoverageStatus };
  completedChapterPaths: string[];
  pendingChapterPaths: string[];
  failedChapterPaths: string[];
  pendingRules: Array<{ path: string; rules: string[] }>;
  incompleteBatches: Array<{ path: string; rule?: string; message: string }>;
  failures: ScanFailure[];
  scannedAt: string;
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

export function summarizeScanCoverage(input: ScanCoverageInput): ScanCoverage {
  const failures = [...(input.failures ?? [])];
  const hasBatchFailure = failures.some((failure) => failure.code === "batch-error");
  const completed: string[] = [];
  const pending: string[] = [];
  const failed: string[] = [];
  const pendingRules: Array<{ path: string; rules: string[] }> = [];
  const incompleteBatches: ScanCoverage["incompleteBatches"] = [];

  for (const chapter of input.chapters) {
    if (chapter.status === "failed") {
      failed.push(chapter.path);
      continue;
    }
    if (chapter.status === "pending") {
      pending.push(chapter.path);
      pendingRules.push({ path: chapter.path, rules: [...input.enabledRules] });
      continue;
    }
    const completedRules = new Set(chapter.completedRules);
    const exhaustedRules = new Set(chapter.exhaustedRules ?? []);
    // 未声明 exhaustedRules 时兼容“一次性扫描器已完整返回”的调用；一旦提供
    // 该列表，已运行但仍有后续游标的规则必须继续标记 pending。
    const requiresExhaustion = chapter.exhaustedRules !== undefined;
    const missing = input.enabledRules.filter((rule) =>
      !completedRules.has(rule) || (requiresExhaustion && !exhaustedRules.has(rule)));
    if (missing.length) {
      pending.push(chapter.path);
      pendingRules.push({ path: chapter.path, rules: missing });
    } else {
      completed.push(chapter.path);
    }
    for (const rule of chapter.failedRules ?? []) {
      incompleteBatches.push({ path: chapter.path, rule, message: "规则或后续批次未完成" });
    }
    if ((chapter.failedRules?.length ?? 0) > 0) {
      if (!failed.includes(chapter.path)) failed.push(chapter.path);
      if (completed.includes(chapter.path)) completed.splice(completed.indexOf(chapter.path), 1);
    }
  }

  for (const failure of failures) {
    if (failure.code === "batch-error" && failure.path) {
      incompleteBatches.push({ path: failure.path, rule: failure.rule, message: failure.message });
    }
  }

  let declared: ScanCoverageStatus;
  if (input.fatal || (!hasBatchFailure && input.chapters.length > 0
    && failed.length === input.chapters.length && completed.length === 0)) {
    declared = "failed";
  } else if (pending.length || failed.length || incompleteBatches.length || failures.length) {
    declared = "partial";
  } else {
    declared = "complete";
  }

  let project: ScanCoverageStatus;
  if (input.scope === "current-chapter") {
    const declaredPath = input.chapters[0]?.path;
    const otherChapters = (input.projectChapterPaths ?? []).filter((path) => path !== declaredPath);
    project = otherChapters.length ? "partial" : declared;
  } else {
    project = declared;
  }

  return {
    status: declared,
    scope: input.scope,
    statusByScope: { declared, project },
    completedChapterPaths: unique(completed),
    pendingChapterPaths: unique(pending),
    failedChapterPaths: unique(failed),
    pendingRules,
    incompleteBatches,
    failures,
    scannedAt: input.scannedAt ?? new Date().toISOString(),
  };
}

export interface ScanCursor {
  scanVersion: string;
  /** 最后一个已检查的稳定命中键，不是显示数组偏移。 */
  lastKey: string;
}

export function encodeScanCursor(cursor: ScanCursor): string {
  return `v1:${encodeURIComponent(cursor.scanVersion)}:${encodeURIComponent(cursor.lastKey)}`;
}

export function decodeScanCursor(value: string): ScanCursor | undefined {
  const match = /^v1:([^:]*):([^:]*)$/.exec(value);
  if (!match) return undefined;
  try {
    return { scanVersion: decodeURIComponent(match[1]), lastKey: decodeURIComponent(match[2]) };
  } catch {
    return undefined;
  }
}

export interface ScanPage<T> {
  items: T[];
  /** 已计算范围内的原始命中总数。 */
  total: number;
  /** 应用当前筛选后的总数（包括尚未取得的位置）。 */
  filteredTotal: number;
  /** 本次已计算并建立稳定索引的数量。 */
  computed: number;
  /** 本页返回给界面的数量。 */
  returned: number;
  /** 界面实际渲染数量由 UI 填入；领域不猜测 DOM。 */
  rendered?: number;
  remaining: number;
  nextCursor?: string;
  exhausted: boolean;
}

export interface StablePageOptions<T> {
  scanVersion: string;
  keyOf: (item: T) => string;
  after?: string;
  limit?: number;
  filter?: (item: T) => boolean;
  /** UI 已渲染数；仅作为回执计数，不影响游标。 */
  rendered?: number;
}

/**
 * 在固定扫描版本的有序结果上取一批。after 之后的忽略项也会被检查并越过，
 * nextCursor 指向最后检查的原始位置；因此忽略不会让后续命中前移并被跳过。
 */
export function pageStableScanItems<T>(
  items: readonly T[],
  options: StablePageOptions<T>,
): ScanPage<T> {
  const limit = Number.isFinite(options.limit) ? Math.max(1, Math.floor(options.limit!)) : 200;
  const filter = options.filter ?? (() => true);
  const keyToIndex = new Map<string, number>();
  items.forEach((item, index) => {
    const key = options.keyOf(item);
    if (!keyToIndex.has(key)) keyToIndex.set(key, index);
  });

  let start = 0;
  if (options.after) {
    const cursor = decodeScanCursor(options.after);
    if (!cursor || cursor.scanVersion !== options.scanVersion) {
      throw new Error("扫描游标已过期或损坏，请重新扫描后再继续。");
    }
    const lastIndex = keyToIndex.get(cursor.lastKey);
    if (lastIndex === undefined) throw new Error("游标对应的结果已不存在，请重新扫描后再继续。");
    start = lastIndex + 1;
  }

  const selected: T[] = [];
  let lastChecked = start - 1;
  for (let index = start; index < items.length; index += 1) {
    lastChecked = index;
    if (filter(items[index])) selected.push(items[index]);
    if (selected.length >= limit) break;
  }
  const hasMoreRaw = lastChecked + 1 < items.length;
  let remaining = 0;
  for (let index = lastChecked + 1; index < items.length; index += 1) {
    if (filter(items[index])) remaining += 1;
  }
  const nextCursor = hasMoreRaw
    ? encodeScanCursor({ scanVersion: options.scanVersion, lastKey: options.keyOf(items[lastChecked]) })
    : undefined;
  let filteredTotal = 0;
  for (const item of items) if (filter(item)) filteredTotal += 1;
  return {
    items: selected,
    total: items.length,
    filteredTotal,
    computed: items.length,
    returned: selected.length,
    ...(options.rendered === undefined ? {} : { rendered: options.rendered }),
    remaining,
    nextCursor,
    exhausted: !hasMoreRaw,
  };
}

/** 扫描后正文变化时，旧结果只能保留查看，不能继续新增忽略或声称定位准确。 */
export function canUseScanResultForIgnore(freshness: ScanFreshness): boolean {
  return freshness === "fresh";
}
