import { hasCompleteOrder } from "./manuscript";
import type { ChapterRecord, ContinuityIssue, ForeshadowRecord, ReorderPlan } from "./types";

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
  const ordered = [...chapters].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const position = (path?: string): number => path ? ordered.findIndex((c) => c.path === path) : -1;
  const lastPath = ordered.at(-1)?.path;

  if (!hasCompleteOrder(chapters) && chapters.length > 1) {
    issues.push({
      code: "missing-order",
      severity: "info",
      path: chapters.find((c) => c.order === undefined)?.path ?? chapters[0].path,
      message: "部分章节缺少唯一 order，当前按文件名自然排序。执行一次排序可写入连续编号。",
    });
  }

  for (const chapter of chapters) {
    const references = [chapter.pov, chapter.location, ...chapter.characters].filter((value): value is string => !!value?.startsWith("missing:"));
    for (const reference of references) {
      const name = reference.slice("missing:".length);
      issues.push({
        code: "missing-entity",
        severity: "info",
        path: chapter.path,
        message: `属性链接 [[${name}]] 没有解析到笔记。若刚重命名，请启用 Obsidian 的“自动更新内部链接”，或手动修正属性。`,
        evidence: name,
        chapterPath: chapter.path,
      });
    }
  }

  const seenOrders = new Map<number, string>();
  for (const chapter of chapters) {
    if (chapter.order === undefined) continue;
    const previous = seenOrders.get(chapter.order);
    if (previous) {
      issues.push({
        code: "duplicate-order",
        severity: "warning",
        path: chapter.path,
        message: `order ${chapter.order} 与 ${previous} 重复。`,
        chapterPath: chapter.path,
      });
    } else seenOrders.set(chapter.order, chapter.path);
  }

  for (const thread of threads) {
    const plant = position(thread.planted);
    const payoff = position(thread.payoff);
    const isOpen = thread.status === "open";
    const isPaid = thread.status === "paid";

    if (!thread.planted) {
      issues.push({
        code: "missing-plant",
        severity: "warning",
        path: thread.path,
        message: `《${thread.title}》尚未指定埋设章节；把埋设段落链接到伏笔笔记，再在此选择章节。`,
      });
    } else if (plant < 0) {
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

    if (thread.payoff && payoff >= 0 && plant > payoff) {
      issues.push({
        code: "payoff-before-plant",
        severity: "warning",
        path: thread.path,
        message: `《${thread.title}》的兑现位置早于埋设位置。`,
        evidence: `${thread.planted} → ${thread.payoff}`,
      });
    }

    if (isOpen && thread.payoff) {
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
