/** 写作量持久化领域模型：日期(YYYY-MM-DD) -> 作品索引路径 -> 当日净增字数。 */
export type WritingHistory = Record<string, Record<string, number>>;

const DAY_MS = 86_400_000;
/** 单个作品单日字数上限，避免异常值把 data.json 撑爆。 */
const MAX_DAILY_WORDS = 1e9;
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** 两位补零。 */
function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** 本地时区的 YYYY-MM-DD。 */
export function dateKey(date: Date): string {
  // 取本地年月日，不用 toISOString，避免时区偏移把日期挪到前一天
  const year = String(date.getFullYear()).padStart(4, "0");
  return `${year}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** 是否为 YYYY-MM-DD 且真实存在的日历日（按 UTC 校验，不受夏令时影响）。 */
function isDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_KEY_PATTERN.test(value)) return false;
  const [year, month, day] = value.split("-").map((part) => Number(part));
  const stamp = Date.UTC(year, month - 1, day);
  const parsed = new Date(stamp);
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

/** 日期字符串转 UTC 零点时间戳；调用前需保证已通过 isDateKey 校验。 */
function dateStamp(date: string): number {
  const [year, month, day] = date.split("-").map((part) => Number(part));
  return Date.UTC(year, month - 1, day);
}

/** UTC 时间戳转 YYYY-MM-DD。 */
function utcDateKey(stamp: number): string {
  const date = new Date(stamp);
  return `${String(date.getUTCFullYear()).padStart(4, "0")}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

/** 作品路径规范化：去首尾空白。 */
function normalizePath(projectPath: string): string {
  return projectPath.trim();
}

/** 是否为普通对象（排除 null 与数组）。 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 是否为有效字数：有限正数。 */
function isWordCount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** 深拷贝一份历史，供无法裁剪时原样返回新对象。 */
function cloneHistory(history: WritingHistory): WritingHistory {
  const copy: WritingHistory = {};
  for (const [date, projects] of Object.entries(history)) {
    copy[date] = { ...projects };
  }
  return copy;
}

/** 容错读取 data.json 中的 writingHistory：非法结构/日期/路径/字数一律丢弃；返回全新对象。 */
export function normalizeWritingHistory(saved: unknown): WritingHistory {
  const result: WritingHistory = {};
  if (!isPlainObject(saved)) return result;
  for (const [date, projects] of Object.entries(saved)) {
    if (!isDateKey(date) || !isPlainObject(projects)) continue;
    const cleaned: Record<string, number> = {};
    for (const [rawPath, words] of Object.entries(projects)) {
      if (!isWordCount(words)) continue;
      const projectPath = normalizePath(rawPath);
      if (projectPath.length === 0) continue;
      cleaned[projectPath] = Math.min(words, MAX_DAILY_WORDS);
    }
    // 整天都无效时不留空壳，保证重复归一化结果一致
    if (Object.keys(cleaned).length > 0) result[date] = cleaned;
  }
  return result;
}

/** 累加当日净增；delta <= 0、非法日期或空路径时原样返回同一引用；返回新对象，不修改入参。 */
export function addDailyWords(
  history: WritingHistory,
  projectPath: string,
  date: string,
  delta: number,
): WritingHistory {
  const path = normalizePath(projectPath);
  // 删除产生的负增长不计入历史，也不写入 0 值空记录
  if (path.length === 0 || !isDateKey(date)) return history;
  if (!(delta > 0) || !Number.isFinite(delta)) return history;
  const next = Math.min(dailyWords(history, path, date) + delta, MAX_DAILY_WORDS);
  const day = history[date] ?? {};
  return { ...history, [date]: { ...day, [path]: next } };
}

/** 读取某作品某天的净增字数，缺失或非法值按 0 处理。 */
export function dailyWords(history: WritingHistory, projectPath: string, date: string): number {
  const words: unknown = history[date]?.[normalizePath(projectPath)];
  return isWordCount(words) ? words : 0;
}

/** 以 endDate 为最后一天，返回连续 days 天的数据（升序，缺省补 0）；非法 endDate 返回空数组。 */
export function recentDays(
  history: WritingHistory,
  projectPath: string,
  endDate: string,
  days: number,
): Array<{ date: string; words: number }> {
  if (!isDateKey(endDate)) return [];
  const count = Math.floor(days);
  if (!Number.isFinite(count) || count <= 0) return [];
  const endStamp = dateStamp(endDate);
  const series: Array<{ date: string; words: number }> = [];
  // 以 UTC 零点逐日回退，跨月/跨年/夏令时都不会缺天或重复
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    const date = utcDateKey(endStamp - offset * DAY_MS);
    series.push({ date, words: dailyWords(history, projectPath, date) });
  }
  return series;
}

/** 近 N 天日均，四舍五入到整数；空序列返回 0。 */
export function averageWords(series: ReadonlyArray<{ words: number }>): number {
  if (series.length === 0) return 0;
  let total = 0;
  for (const point of series) total += point.words;
  return Math.round(total / series.length);
}

/** 热力图强度 0–3：0 字为 0；其余按 max 三等分，>0 至少为 1；max<=0 返回 0。 */
export function heatLevel(words: number, max: number): 0 | 1 | 2 | 3 {
  if (!(words > 0) || !(max > 0)) return 0;
  const ratio = words / max;
  if (ratio >= 2 / 3) return 3;
  if (ratio >= 1 / 3) return 2;
  return 1;
}

/** 只保留最近 keepDays 天（含 endDate），避免 data.json 无限增长；不修改入参。 */
export function trimHistory(history: WritingHistory, endDate: string, keepDays: number): WritingHistory {
  // 截止日非法时宁可原样保留，也不误删用户数据
  if (!isDateKey(endDate)) return cloneHistory(history);
  const keep = Math.floor(keepDays);
  if (!Number.isFinite(keep) || keep <= 0) return {};
  const endStamp = dateStamp(endDate);
  const startStamp = endStamp - (keep - 1) * DAY_MS;
  const trimmed: WritingHistory = {};
  for (const [date, projects] of Object.entries(history)) {
    if (!isDateKey(date)) continue;
    const stamp = dateStamp(date);
    // 同时丢弃过早与晚于截止日（如时钟漂移产生的未来日期）的记录
    if (stamp < startStamp || stamp > endStamp) continue;
    trimmed[date] = { ...projects };
  }
  return trimmed;
}

export interface WritingStreak {
  /** 连续写作天数。 */
  days: number;
  startDate?: string;
  endDate?: string;
}

export interface WritingStreakOptions {
  /**
   * 今天尚未写作时，是否从昨天继续计算连续天数。
   * 默认 true：一天还没结束就不算断签；显式 false 时今天为 0 即断签。
   */
  graceToday?: boolean;
}

/** 连续天数：从 endDate 向前数连续有记录的天数；删除 data.json 后为 0。 */
export function writingStreak(
  history: WritingHistory,
  projectPath: string,
  endDate: string,
  options: WritingStreakOptions = {},
): WritingStreak {
  if (!isDateKey(endDate)) return { days: 0 };
  let stamp = dateStamp(endDate);
  let end = endDate;
  if (!(dailyWords(history, projectPath, endDate) > 0) && options.graceToday !== false) {
    stamp -= DAY_MS;
    end = utcDateKey(stamp);
  }
  let days = 0;
  let start = end;
  // 上限 10 年，避免异常数据导致无限循环。
  for (let step = 0; step < 3660; step += 1) {
    const date = utcDateKey(stamp);
    if (!(dailyWords(history, projectPath, date) > 0)) break;
    days += 1;
    start = date;
    stamp -= DAY_MS;
  }
  return days > 0 ? { days, startDate: start, endDate: end } : { days: 0 };
}

export interface RecordedAverage {
  average: number;
  /** 参与平均的有记录天数。 */
  recordedDays: number;
}

/**
 * 按“有记录日”计算日均：只统计 words > 0 的日期，不把未写作日当 0 拉低均值。
 * 界面需在 tooltip 注明该口径。
 */
export function averageRecordedDays(series: ReadonlyArray<{ words: number }>): RecordedAverage {
  let total = 0;
  let recordedDays = 0;
  for (const point of series) {
    if (!(point.words > 0)) continue;
    total += point.words;
    recordedDays += 1;
  }
  return {
    average: recordedDays > 0 ? Math.round(total / recordedDays) : 0,
    recordedDays,
  };
}

export interface SessionSpeed {
  words: number;
  elapsedMinutes: number;
  wordsPerMinute: number;
}

/** 本次会话速度：仅本次运行内有效，关闭 Obsidian 即归零。 */
export function sessionSpeed(startWords: number, currentWords: number, elapsedMs: number): SessionSpeed {
  const start = Number.isFinite(startWords) ? Math.max(0, Math.round(startWords)) : 0;
  const current = Number.isFinite(currentWords) ? Math.max(0, Math.round(currentWords)) : 0;
  const words = Math.max(0, current - start);
  const elapsed = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  const minutes = elapsed / 60_000;
  return {
    words,
    elapsedMinutes: Math.round(minutes * 10) / 10,
    wordsPerMinute: minutes > 0 && words > 0 ? Math.round(words / minutes) : 0,
  };
}

/**
 * 落后天数：按每日目标与本设备记录计算欠账，ceil(欠账 / 每日目标)。
 * 调用方通常传入“不含今天”的最近 N 天序列，避免把今天尚未结束当落后。
 */
export function behindDays(series: ReadonlyArray<{ words: number }>, dailyGoal: number): number {
  if (!(dailyGoal > 0) || !Number.isFinite(dailyGoal)) return 0;
  let deficit = 0;
  for (const point of series) {
    const words = Number.isFinite(point.words) && point.words > 0 ? point.words : 0;
    if (words < dailyGoal) deficit += dailyGoal - words;
  }
  return Math.ceil(deficit / dailyGoal);
}
