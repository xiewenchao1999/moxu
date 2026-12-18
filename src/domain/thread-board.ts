import { canonicalForeshadowStatus } from "./changes";
import type { ChapterRecord, ForeshadowRecord } from "./types";
import { FingerprintBuilder } from "./content-fingerprint";

export type BoardStatus = "open" | "paid" | "abandoned";

export interface ThreadCard {
  thread: ForeshadowRecord;
  /** 计划兑现日期已过且仍 open 时的逾期天数；否则 undefined。 */
  overdueDays?: number;
  plantTitle?: string;
  payoffTitle?: string;
}

export interface ThreadColumn {
  status: BoardStatus;
  label: string; // 未兑现 / 已兑现 / 已放弃
  cards: ThreadCard[];
  count: number;
  overdueCount: number;
}

const COLUMN_LABELS: Record<BoardStatus, string> = {
  open: "未兑现",
  paid: "已兑现",
  abandoned: "已放弃",
};

/** 列顺序固定，看板每次渲染都稳定。 */
const COLUMN_ORDER: readonly BoardStatus[] = ["open", "paid", "abandoned"];

const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 未知或空状态按未兑现处理；只做业务解读，不回写 YAML。 */
export function canonicalBoardStatus(value: string | undefined): BoardStatus {
  return canonicalForeshadowStatus(value) ?? "open";
}

/** 严格解析 YYYY-MM-DD，用 UTC 零点避免本地时区造成的偏移。 */
function parseUtcDay(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const match = DATE_PATTERN.exec(value.trim());
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const time = Date.UTC(year, month - 1, day);
  const date = new Date(time);
  // 拒绝 2026-02-30 这类溢出日期，它们是笔误而非真实期限。
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return undefined;
  }
  return time;
}

export function overdueDays(
  thread: Pick<ForeshadowRecord, "status" | "deadline">,
  today: string,
): number | undefined {
  if (canonicalBoardStatus(thread.status) !== "open") return undefined;
  const deadline = parseUtcDay(thread.deadline);
  const current = parseUtcDay(today);
  if (deadline === undefined || current === undefined) return undefined;
  if (deadline >= current) return undefined;
  return Math.round((current - deadline) / DAY_MS);
}

/** 解析不到章节、或链接本身缺失/歧义时不填标题，交由连续性检查提示。 */
function chapterTitle(titles: ReadonlyMap<string, string>, reference: string | undefined): string | undefined {
  if (!reference) return undefined;
  if (reference.startsWith("missing:") || reference.startsWith("ambiguous:")) return undefined;
  return titles.get(reference);
}

let threadBoardCache: { key: string; columns: ThreadColumn[] } | undefined;

export function clearThreadBoardCache(): void {
  threadBoardCache = undefined;
}

function threadBoardKey(
  threads: readonly ForeshadowRecord[],
  chapters: readonly ChapterRecord[],
  today: string,
  filter: "all" | "overdue",
): string {
  const builder = new FingerprintBuilder();
  builder.add(today).add(filter).add(threads.length);
  for (const thread of threads) {
    builder
      .add(thread.path)
      .add(thread.title)
      .add(thread.status)
      .add(thread.deadline ?? null)
      .add(thread.planted ?? null)
      .add(thread.payoff ?? null);
  }
  builder.add(chapters.length);
  for (const chapter of chapters) builder.add(chapter.path).add(chapter.title);
  return builder.digest();
}

export function buildThreadBoard(
  threads: readonly ForeshadowRecord[],
  chapters: readonly ChapterRecord[],
  today: string,          // YYYY-MM-DD
  filter: "all" | "overdue" = "all",
): ThreadColumn[] {
  const key = threadBoardKey(threads, chapters, today, filter);
  if (threadBoardCache?.key === key) return threadBoardCache.columns;
  const columns = computeThreadBoard(threads, chapters, today, filter);
  threadBoardCache = { key, columns };
  return columns;
}

function computeThreadBoard(
  threads: readonly ForeshadowRecord[],
  chapters: readonly ChapterRecord[],
  today: string,          // YYYY-MM-DD
  filter: "all" | "overdue" = "all",
): ThreadColumn[] {
  const titles = new Map(chapters.map((chapter) => [chapter.path, chapter.title]));
  const columns: ThreadColumn[] = COLUMN_ORDER.map((status) => ({
    status,
    label: COLUMN_LABELS[status],
    cards: [],
    count: 0,
    overdueCount: 0,
  }));
  const byStatus = new Map(columns.map((column) => [column.status, column]));

  for (const thread of threads) {
    const status = canonicalBoardStatus(thread.status);
    const days = overdueDays(thread, today);
    const card: ThreadCard = { thread };
    if (days !== undefined) card.overdueDays = days;
    const plant = chapterTitle(titles, thread.planted);
    if (plant !== undefined) card.plantTitle = plant;
    const payoff = chapterTitle(titles, thread.payoff);
    if (payoff !== undefined) card.payoffTitle = payoff;

    // 逾期视图只看仍未兑现且已过期的卡片，其余列保持为空。
    if (filter === "overdue" && (status !== "open" || days === undefined)) continue;
    byStatus.get(status)?.cards.push(card);
  }

  for (const column of columns) {
    column.count = column.cards.length;
    column.overdueCount = column.cards.filter((card) => card.overdueDays !== undefined).length;
  }
  return columns;
}

/** 状态变更提示：缺少兑现章节时提醒，但不阻止保存。 */
export function statusChangeNotes(
  thread: Pick<ForeshadowRecord, "title" | "payoff">,
  next: BoardStatus,
): string[] {
  if (next === "paid" && !thread.payoff?.trim()) return ["状态已改为已兑现，但缺少兑现章节"];
  return [];
}
