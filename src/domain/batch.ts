/**
 * FR-09 批量操作：把“选择集 + 操作”变成可预览的变更计划。
 *
 * 边界：
 * - 只允许批量改 `status` 与 `arc`；排序仍走单章拖拽，删除/正文/章纲不做批量；
 * - 不自动创建卷；目标卷必须已存在（由界面传入 arcs）；
 * - 只生成计划，不写文件；写入由既有单字段保存与版本校验链路完成。
 */

import type { ChapterRecord } from "./types";

export type BatchField = "status" | "arc";

export interface BatchTargetArc {
  path: string;
  title: string;
}

export interface BatchRow {
  path: string;
  title: string;
  field: BatchField;
  /** 旧值原文；arc 未设置时为 null。 */
  from: string | null;
  /** 旧值展示文案；arc 为“未分卷”。 */
  fromLabel: string;
  to: string;
  toLabel: string;
  changed: boolean;
}

export interface BatchPlan {
  ok: boolean;
  field: BatchField | null;
  value: string;
  rows: BatchRow[];
  /** 只包含需要写入的章，供写入链路逐文件保存。 */
  updates: Array<{ path: string; value: string }>;
  unchanged: number;
  errors: string[];
  filtered: boolean;
  /** 预览条文案，界面可直接显示。 */
  summary: string;
}

export interface BatchWriteFailure {
  /** vault 相对路径；主失败与回滚失败都据此让作者定位文件。 */
  path: string;
  title: string;
  reason: string;
}

export interface BatchWriteResult {
  updated: number;
  failed: BatchWriteFailure[];
  /** 仅在存在未确认恢复的文件时出现，保持既有普通结果结构兼容。 */
  rollbackFailures?: BatchWriteFailure[];
}

export interface BatchPlanOptions {
  /** 已有卷；提供时校验目标卷存在。 */
  arcs?: readonly BatchTargetArc[];
  /** 当前列表处于筛选状态，预览条必须写明“仅影响已选 N 章”。 */
  filtered?: boolean;
}

const FIELD_LABELS: Record<BatchField, string> = { status: "状态", arc: "所属卷" };
const MAX_VALUE_LENGTH = 200;

function arcLabel(value: string | undefined, arcs?: readonly BatchTargetArc[]): string {
  if (!value) return "未分卷";
  if (value.startsWith("missing:")) return `未解析：${value.slice("missing:".length)}`;
  if (value.startsWith("ambiguous:")) return `歧义：${value.slice("ambiguous:".length)}`;
  const arc = arcs?.find((item) => item.path === value);
  return arc ? `${arc.title}（${arc.path}）` : value;
}

/**
 * 生成批量修改计划。
 *
 * 任一校验失败（空选择、未知章节、非法字段、目标卷不存在）都返回 ok=false，
 * 且不产生 updates，界面据此阻止写入。
 */
export function planBatchPropertyChange(
  chapters: readonly ChapterRecord[],
  selectedPaths: readonly string[],
  field: BatchField,
  value: string,
  options: BatchPlanOptions = {},
): BatchPlan {
  const filtered = options.filtered === true;
  const errors: string[] = [];
  const fieldValid = field === "status" || field === "arc";
  const trimmed = value.trim();
  const selected = [...new Set(selectedPaths.map((path) => path.trim()).filter(Boolean))];
  const base: BatchPlan = {
    ok: false,
    field: fieldValid ? field : null,
    value: trimmed,
    rows: [],
    updates: [],
    unchanged: 0,
    errors,
    filtered,
    summary: "",
  };

  if (!fieldValid) {
    errors.push("只支持批量修改状态或所属卷；排序、删除与正文请使用单章操作。");
    return base;
  }
  if (!selected.length) {
    errors.push("请先选择要修改的章节。");
    return base;
  }
  if (!trimmed) {
    errors.push(field === "status" ? "请选择目标状态。" : "请选择目标卷。");
    return base;
  }
  if (trimmed.length > MAX_VALUE_LENGTH || /[\r\n]/.test(value)) {
    errors.push("目标值过长或包含换行，已停止。");
    return base;
  }
  if (field === "arc" && options.arcs && !options.arcs.some((arc) => arc.path === trimmed)) {
    errors.push("目标卷不存在；请选择已有卷，或先新建卷。墨序不会自动创建卷笔记。");
    return base;
  }

  const byPath = new Map(chapters.map((chapter) => [chapter.path, chapter]));
  const missing = selected.filter((path) => !byPath.has(path));
  if (missing.length) {
    errors.push(`以下章节已不在当前作品中，请刷新后重试：${missing.join("、")}`);
    return base;
  }

  const selectedSet = new Set(selected);
  const rows: BatchRow[] = chapters
    .filter((chapter) => selectedSet.has(chapter.path))
    .map((chapter) => {
      const from = field === "status" ? chapter.status ?? null : chapter.arc ?? null;
      return {
        path: chapter.path,
        title: chapter.title,
        field,
        from,
        fromLabel: field === "arc" ? arcLabel(chapter.arc, options.arcs) : from ?? "",
        to: trimmed,
        toLabel: field === "arc" ? arcLabel(trimmed, options.arcs) : trimmed,
        changed: from !== trimmed,
      };
    });

  const changedRows = rows.filter((row) => row.changed);
  const summaryPrefix = filtered
    ? `已筛选，仅影响已选 ${rows.length} 章`
    : `将批量修改 ${rows.length} 章`;
  return {
    ...base,
    ok: true,
    rows,
    updates: changedRows.map((row) => ({ path: row.path, value: trimmed })),
    unchanged: rows.length - changedRows.length,
    summary: `${summaryPrefix}：${FIELD_LABELS[field]} → ${field === "arc" ? arcLabel(trimmed, options.arcs) : trimmed}`,
  };
}
