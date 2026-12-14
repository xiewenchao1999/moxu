/**
 * FR-14 本章时点状态：沿显式 `prior` 链回溯本章之前最后一条 `status: actual` 的 after。
 *
 * 红线：
 * - 不按章节顺序猜人物状态；只使用作者写下的 prior 关系；
 * - `planned` 变化不作为事实依据；
 * - 断链、环、指向本章或未来章、order 无法比较时明确返回“无法确定”，不显示猜测值。
 */

import { hasCompleteOrder, sortChapters } from "./manuscript";
import type { ChangeRecord } from "./changes";
import type { ChapterRecord } from "./types";

export type StateResolutionStatus = "resolved" | "none" | "planned-only" | "uncertain";

export interface CharacterStateAtChapter {
  status: StateResolutionStatus;
  /** 界面可直接展示的文案。 */
  label: string;
  /** 推导出的 after 原文；仅 resolved 时存在。 */
  state?: string;
  changePath?: string;
  changeTitle?: string;
  /** 依据记录所在章节。 */
  evidenceChapterPath?: string;
  evidenceChapterTitle?: string;
  /** 全书 1-based 位置；order 完整时才有。 */
  evidenceChapterIndex?: number;
  evidenceOrder?: number;
  /** 无法确定时的原因。 */
  reason?: string;
  /** 人物 state 原文，界面需标注“最新值，可能晚于本章”。 */
  latestState?: string;
  latestMayBeLater: boolean;
}

export interface StateCharacter {
  path: string;
  title?: string;
  aliases?: readonly string[];
  state?: string;
}

function normalizeReference(value: string): string {
  return value.trim().replace(/\.md$/i, "");
}

function sameChapter(reference: string | undefined, chapterPath: string): boolean {
  if (!reference) return false;
  if (reference.startsWith("missing:") || reference.startsWith("ambiguous:")) return false;
  return normalizeReference(reference) === normalizeReference(chapterPath);
}

function characterKeys(character: StateCharacter): Set<string> {
  const keys = new Set<string>();
  for (const value of [character.path, character.title, ...(character.aliases ?? [])]) {
    const key = normalizeReference(value ?? "");
    if (key) keys.add(key);
  }
  return keys;
}

function changeHasCharacter(change: ChangeRecord, keys: ReadonlySet<string>): boolean {
  return change.characters.some((reference) => {
    if (!reference || reference.startsWith("missing:") || reference.startsWith("ambiguous:")) return false;
    return keys.has(normalizeReference(reference));
  });
}

/**
 * 计算本章开始时的人物状态。
 *
 * @param chapter 当前章
 * @param chapters 作品全部章节（用于判断 prior 是否指向本章之后）
 * @param changes 作品全部变化记录
 * @param character 人物（标题/别名用于匹配变化记录的 characters）
 */
export function characterStateAtChapter(
  chapter: Pick<ChapterRecord, "path" | "title" | "order">,
  chapters: readonly ChapterRecord[],
  changes: readonly ChangeRecord[],
  character: StateCharacter,
): CharacterStateAtChapter {
  const latestState = character.state?.trim() || undefined;
  const base = { latestState, latestMayBeLater: !!latestState };
  const keys = characterKeys(character);
  const currentChanges = changes.filter((change) =>
    sameChapter(change.chapter, chapter.path) && changeHasCharacter(change, keys));
  const currentActual = currentChanges.filter((change) => change.status === "actual");

  if (!currentActual.length) {
    if (currentChanges.length > 0) {
      return {
        ...base,
        status: "planned-only",
        label: "无已发生记录（仅有计划）",
        reason: "本章只有计划记录，计划不作为正文事实。",
      };
    }
    const reliable = chapters.length <= 1 ? true : hasCompleteOrder([...chapters]);
    const ordered = reliable ? sortChapters([...chapters]) : [];
    const position = reliable ? ordered.findIndex((item) => item.path === chapter.path) : -1;
    return {
      ...base,
      status: "none",
      label: position === 0 ? "无更早记录" : "无已发生记录",
      reason: position === 0 ? "这是全书第一章，没有更早的变化记录。" : "本章之前没有可回溯的已发生记录。",
    };
  }

  const ordered = hasCompleteOrder([...chapters]) ? sortChapters([...chapters]) : [];
  const indexByPath = new Map(ordered.map((item, index) => [normalizeReference(item.path), index]));
  const chapterByPath = new Map(chapters.map((item) => [normalizeReference(item.path), item]));
  const changeByPath = new Map(changes.map((change) => [change.path, change]));
  const currentOrder = typeof chapter.order === "number" && Number.isFinite(chapter.order) ? chapter.order : undefined;

  const candidates = new Map<string, ChangeRecord>();
  const visiting = new Set<string>();
  const visited = new Set<string>();
  let problem: string | undefined;
  const fail = (reason: string) => {
    if (!problem) problem = reason;
  };

  const walk = (path: string): void => {
    if (problem) return;
    const change = changeByPath.get(path);
    if (!change) {
      fail("prior 指向的变化记录不存在（断链）");
      return;
    }
    if (change.status !== "actual") {
      fail("prior 指向的不是已发生记录，不能作为事实依据");
      return;
    }
    if (visiting.has(path)) {
      fail("prior 关系存在循环");
      return;
    }
    if (visited.has(path)) return;
    visiting.add(path);

    if (!change.chapter) {
      fail("依据记录没有来源章节");
    } else {
      const reference = normalizeReference(change.chapter);
      if (reference === normalizeReference(chapter.path)) {
        fail("prior 指向本章，无法作为“本章开始时”的状态");
      } else {
        const evidenceChapter = chapterByPath.get(reference);
        if (evidenceChapter) {
          const evidenceOrder = typeof evidenceChapter.order === "number" && Number.isFinite(evidenceChapter.order)
            ? evidenceChapter.order
            : undefined;
          if (evidenceOrder !== undefined && currentOrder !== undefined && evidenceOrder >= currentOrder) {
            fail("prior 指向本章或未来章");
          }
        } else if (!change.chapter.startsWith("missing:") && !change.chapter.startsWith("ambiguous:")) {
          fail("依据记录的来源章节不在当前作品中");
        } else {
          fail("依据记录的来源章节链接未解析");
        }
        if (!problem && changeHasCharacter(change, keys)) {
          if (!change.after?.trim()) fail("依据记录缺少 after");
          else candidates.set(path, change);
        }
      }
    }

    for (const prior of change.prior) {
      if (problem) break;
      walk(prior);
    }
    visiting.delete(path);
    visited.add(path);
  };

  for (const change of currentActual) {
    for (const prior of change.prior) {
      if (problem) break;
      walk(prior);
    }
    if (problem) break;
  }

  if (problem) {
    return { ...base, status: "uncertain", label: "无法确定", reason: problem };
  }

  if (!candidates.size) {
    const position = indexByPath.get(normalizeReference(chapter.path));
    return {
      ...base,
      status: "none",
      label: position === 0 ? "无更早记录" : "无已发生记录",
      reason: position === 0 ? "这是全书第一章，没有更早的变化记录。" : "prior 链没有指到更早的已发生记录。",
    };
  }

  const resolved = (change: ChangeRecord): CharacterStateAtChapter => {
    const evidenceChapterPath = change.chapter;
    const evidenceChapter = evidenceChapterPath
      ? chapters.find((item) => sameChapter(evidenceChapterPath, item.path))
      : undefined;
    const index = evidenceChapterPath ? indexByPath.get(normalizeReference(evidenceChapterPath)) : undefined;
    return {
      ...base,
      status: "resolved",
      label: "本章开始时",
      state: change.after?.trim(),
      changePath: change.path,
      changeTitle: change.title,
      evidenceChapterPath,
      evidenceChapterTitle: evidenceChapter?.title
        ?? evidenceChapterPath?.split("/").pop()?.replace(/\.md$/i, ""),
      evidenceChapterIndex: index !== undefined ? index + 1 : undefined,
      evidenceOrder: evidenceChapter && typeof evidenceChapter.order === "number"
        ? evidenceChapter.order
        : undefined,
    };
  };

  const list = [...candidates.values()];
  if (list.length > 1) {
    if (currentOrder === undefined) {
      return {
        ...base,
        status: "uncertain",
        label: "无法确定",
        reason: "当前章缺少 order，且 prior 链有多条候选记录，无法判断哪条最晚。",
      };
    }
    const orders = list.map((change) => {
      const evidence = chapters.find((item) => sameChapter(change.chapter, item.path));
      return evidence && typeof evidence.order === "number" && Number.isFinite(evidence.order)
        ? evidence.order
        : undefined;
    });
    if (orders.some((order) => order === undefined)) {
      return {
        ...base,
        status: "uncertain",
        label: "无法确定",
        reason: "prior 链中的依据章节缺少 order，无法判断哪条最晚。",
      };
    }
    const sorted = list
      .map((change, index) => ({ change, order: orders[index] as number }))
      .sort((a, b) => b.order - a.order);
    if (sorted[0].order === sorted[1].order) {
      return {
        ...base,
        status: "uncertain",
        label: "无法确定",
        reason: "同一章存在多条已发生记录，无法确定本章开始时的状态。",
      };
    }
    return resolved(sorted[0].change);
  }

  return resolved(list[0]);
}
