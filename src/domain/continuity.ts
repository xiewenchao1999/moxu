import { canonicalForeshadowStatus } from "./changes";
import { hasCompleteOrder, sortChapters } from "./manuscript";
import type { ChapterRecord, ContinuityIssue, FileVersion, ForeshadowRecord, ReorderPlan, ReorderUpdate } from "./types";

export interface ReorderWriteResult {
  completed: ReorderUpdate[];
  failed?: { update: ReorderUpdate; error: string };
  remaining: ReorderUpdate[];
}

export async function executeReorder(
  updates: readonly ReorderUpdate[],
  expected: ReadonlyMap<string, number | FileVersion>,
  write: (path: string, order: number, version: number | FileVersion) => Promise<void>,
  preflight?: (path: string, version: number | FileVersion) => Promise<void>,
): Promise<ReorderWriteResult> {
  if (preflight) {
    for (const update of updates) {
      const version = expected.get(update.path);
      if (version === undefined) throw new Error(`缺少 ${update.path} 的读取版本；未写入任何章节。`);
      await preflight(update.path, version);
    }
  }
  const completed: ReorderUpdate[] = [];
  for (let index = 0; index < updates.length; index++) {
    const update = updates[index];
    const version = expected.get(update.path);
    if (version === undefined) throw new Error(`缺少 ${update.path} 的读取版本；已停止后续写入。`);
    try {
      await write(update.path, update.to, version);
      completed.push(update);
    } catch (error) {
      return {
        completed,
        failed: { update, error: error instanceof Error ? error.message : String(error) },
        remaining: [...updates.slice(index + 1)],
      };
    }
  }
  return { completed, remaining: [] };
}

export function formatReorderFailure(result: ReorderWriteResult): string {
  if (!result.failed) return "";
  const { update, error } = result.failed;
  const done = result.completed.length
    ? `已写入 ${result.completed.length} 章：${result.completed.map((item) => `${item.path}（旧 order ${item.from ?? "空"}）`).join("；")}。`
    : "没有章节写入成功。";
  const rest = result.remaining.length
    ? `未处理 ${result.remaining.length} 章：${result.remaining.map((item) => `${item.path}（旧 order ${item.from ?? "空"}）`).join("；")}。`
    : "没有剩余待写章节。";
  return `排序在 ${update.path} 停止：${error}。${done}${rest}这不是跨文件原子回滚；请刷新核对，必要时按旧 order 恢复已写章节。`;
}

export function planReorder(chapters: ChapterRecord[], orderedPaths: string[], step = 10): ReorderPlan {
  const current = new Map(chapters.map((c) => [c.path, c]));
  if (orderedPaths.length !== chapters.length || orderedPaths.some((p) => !current.has(p))) {
    throw new Error("排序清单必须包含全部章节，不能借此隐藏或删除文件。");
  }
  if (new Set(orderedPaths).size !== orderedPaths.length) {
    throw new Error("排序清单包含重复章节。");
  }

  const updates: ReorderPlan["updates"] = [];
  let unchanged = 0;
  orderedPaths.forEach((path, index) => {
    const from = current.get(path)!.order ?? null;
    const to = (index + 1) * step;
    if (from === to) unchanged++;
    else updates.push({ path, from, to });
  });
  return { updates, unchanged };
}

export function analyzeContinuity(
  chapters: ChapterRecord[],
  threads: ForeshadowRecord[],
  unresolved: Record<string, string[]>,
  overdueThreshold: number,
): ContinuityIssue[] {
  const issues: ContinuityIssue[] = [];
  const byPath = new Map(chapters.map((c) => [c.path, c]));
  const ordered = sortChapters(chapters);
  const position = (path?: string): number => path ? ordered.findIndex((c) => c.path === path) : -1;
  const lastPath = ordered.at(-1)?.path;

  if (!hasCompleteOrder(chapters) && chapters.length > 1) {
    const firstMissing = chapters.find((chapter) => chapter.order === undefined);
    const duplicateValues = [...new Set(chapters
      .map((chapter) => chapter.order)
      .filter((order): order is number => order !== undefined && chapters.filter((chapter) => chapter.order === order).length > 1))];
    issues.push({
      code: "missing-order",
      severity: "info",
      path: firstMissing?.path ?? chapters[0].path,
      message: duplicateValues.length
        ? `order ${duplicateValues.join("、")} 重复或存在缺号，当前按文件名自然排序；无法可靠比较伏笔先后。可执行一次整理顺序写入唯一编号。`
        : "部分章节缺少 order，当前按文件名自然排序；无法可靠比较伏笔先后。执行一次排序可写入连续编号。",
      chapterPath: firstMissing?.path,
    });
  }

  for (const chapter of chapters) {
    const references = [chapter.pov, chapter.location, chapter.arc, ...chapter.characters]
      .filter((value): value is string => !!value?.startsWith("missing:") || !!value?.startsWith("ambiguous:"));
    for (const reference of references) {
      const ambiguous = reference.startsWith("ambiguous:");
      const name = reference.slice(ambiguous ? "ambiguous:".length : "missing:".length);
      issues.push({
        code: ambiguous ? "ambiguous-property-link" : "missing-entity",
        severity: ambiguous ? "warning" : "info",
        path: chapter.path,
        message: ambiguous
          ? `属性短链 [[${name}]] 对应多个同名文件或别名；墨序没有猜测其中一个。请在属性中改为完整 vault 路径，避免人物/地点状态进入错误上下文。`
          : `属性链接 [[${name}]] 没有解析到笔记。若刚重命名，请启用 Obsidian 的“自动更新内部链接”，或手动修正属性。`,
        evidence: name,
        chapterPath: chapter.path,
      });
    }
  }

  const orderGroups = new Map<number, ChapterRecord[]>();
  for (const chapter of chapters) {
    if (chapter.order === undefined) continue;
    const group = orderGroups.get(chapter.order) ?? [];
    group.push(chapter);
    orderGroups.set(chapter.order, group);
  }
  for (const [order, group] of orderGroups) {
    if (group.length < 2) continue;
    issues.push({
      code: "duplicate-order",
      severity: "warning",
      path: group[0].path,
      message: `order ${order} 被 ${group.length} 章共用：${group.map((chapter) => chapter.title).join("、")}。当前不能依赖 order 判断先后。`,
      evidence: group.map((chapter) => chapter.path).join(" → "),
      chapterPath: group[0].path,
    });
  }

  for (const thread of threads) {
    const plant = position(thread.planted);
    const payoff = position(thread.payoff);
    const status = canonicalForeshadowStatus(thread.status);
    const isOpen = status === "open";
    const isPaid = status === "paid";

    for (const [field, reference] of [["埋设", thread.planted], ["兑现", thread.payoff]] as const) {
      if (!reference?.startsWith("ambiguous:")) continue;
      issues.push({
        code: "ambiguous-property-link",
        severity: "warning",
        path: thread.path,
        message: `《${thread.title}》的${field}章节短链 [[${reference.slice("ambiguous:".length)}]] 对应多个同名文件或别名；墨序没有猜测。请改为完整章节路径。`,
        evidence: reference,
        chapterPath: thread.path,
      });
    }

    if (!thread.planted) {
      issues.push({
        code: "missing-plant",
        severity: "warning",
        path: thread.path,
        message: `《${thread.title}》尚未指定埋设章节；把埋设段落链接到伏笔笔记，再在此选择章节。`,
      });
    } else if (plant < 0 && !thread.planted.startsWith("ambiguous:")) {
      issues.push({
        code: "missing-plant",
        severity: "warning",
        path: thread.path,
        message: `埋设章节 ${thread.planted} 不在当前作品范围内。`,
        evidence: thread.planted,
      });
    }

    if (isPaid && !thread.payoff) {
      issues.push({
        code: "missing-payoff",
        severity: "warning",
        path: thread.path,
        message: `《${thread.title}》标记为已回收，但没有兑现章节证据。`,
      });
    }

    if (thread.payoff && payoff >= 0 && plant > payoff && hasCompleteOrder(chapters)) {
      issues.push({
        code: "payoff-before-plant",
        severity: "warning",
        path: thread.path,
        message: `《${thread.title}》的兑现位置早于埋设位置。`,
        evidence: `${thread.planted} → ${thread.payoff}`,
      });
    }

    if (isOpen && thread.payoff && payoff >= 0) {
      issues.push({
        code: "payoff-status",
        severity: "info",
        path: thread.path,
        message: `《${thread.title}》已有兑现章节，可将状态改为 paid；插件不会自动改你的状态。`,
        evidence: thread.payoff,
        chapterPath: thread.payoff,
      });
    }

    if (isOpen && !thread.payoff && hasCompleteOrder(chapters) && plant >= 0 && lastPath && ordered.length - 1 - plant >= overdueThreshold) {
      issues.push({
        code: "foreshadow-overdue",
        severity: "warning",
        path: thread.path,
        message: `《${thread.title}》已跨过 ${overdueThreshold} 章仍未登记兑现。阈值只是提醒，不代表必须回收。`,
        evidence: `${thread.planted} → ${lastPath}`,
        chapterPath: thread.planted,
      });
    }
  }

  for (const [chapterPath, names] of Object.entries(unresolved)) {
    if (!byPath.has(chapterPath)) continue;
    for (const name of names) {
      issues.push({
        code: "broken-link",
        severity: "info",
        path: chapterPath,
        message: `链接 [[${name}]] 还没有对应笔记；可能是待建设定，不一定是错误。`,
        evidence: name,
        chapterPath,
      });
    }
  }

  return issues;
}
