import { describe, expect, it } from "vitest";
import {
  BEHIND_WINDOW_DAYS,
  averageRecordedDays,
  behindDays,
  recentBehind,
  recentBehindDays,
  recentRecordedAverage,
  recentDays,
  type WritingHistory,
} from "../src/domain/writing-history";
import {
  ceil100,
  dailyGoalProgress,
  dailyQuotaFor,
  projectDailyQuota,
  projectProgress,
} from "../src/domain/planning";

const PROJECT = "雾港/作品.md";

function history(entries: Record<string, number>): WritingHistory {
  return Object.fromEntries(Object.entries(entries).map(([date, words]) => [date, { [PROJECT]: words }]));
}

describe("裁定 A：dailyGoal 与 dailyQuota 独立计算", () => {
  it("每日目标进度只依赖 dailyGoal 与今日字数，独立于全书目标/截止日", () => {
    expect(dailyGoalProgress(500, 0)).toEqual({
      dailyGoal: 500, todayWords: 0, remaining: 500, met: false, percent: 0,
    });
    expect(dailyGoalProgress(500, 300)).toEqual({
      dailyGoal: 500, todayWords: 300, remaining: 200, met: false, percent: 60,
    });
    expect(dailyGoalProgress(500, 500)).toEqual({
      dailyGoal: 500, todayWords: 500, remaining: 0, met: true, percent: 100,
    });
    expect(dailyGoalProgress(500, 900)).toEqual({
      dailyGoal: 500, todayWords: 900, remaining: 0, met: true, percent: 100,
    });
    expect(dailyGoalProgress(500, -10)).toEqual({
      dailyGoal: 500, todayWords: 0, remaining: 500, met: false, percent: 0,
    });
  });

  it("dailyGoal<=0 或非法值时无今日进度与除法结果", () => {
    expect(dailyGoalProgress(0, 200)).toBeUndefined();
    expect(dailyGoalProgress(-5, 200)).toBeUndefined();
    expect(dailyGoalProgress(Number.NaN, 200)).toBeUndefined();
    expect(dailyGoalProgress(Number.POSITIVE_INFINITY, 200)).toBeUndefined();
  });

  it("dailyQuotaFor 只对剩余目标与剩余天数同时为正时返回 ceil100", () => {
    expect(ceil100(1)).toBe(100);
    expect(ceil100(100)).toBe(100);
    expect(ceil100(101)).toBe(200);
    expect(ceil100(0)).toBe(0);
    expect(ceil100(-3)).toBe(0);
    expect(dailyQuotaFor(4741, 194)).toBe(100);
    expect(dailyQuotaFor(85000, 30)).toBe(2900);
    expect(dailyQuotaFor(0, 30)).toBeUndefined();
    expect(dailyQuotaFor(-1, 30)).toBeUndefined();
    expect(dailyQuotaFor(100, 0)).toBeUndefined();
    expect(dailyQuotaFor(100, -2)).toBeUndefined();
    expect(dailyQuotaFor(100, undefined)).toBeUndefined();
    expect(dailyQuotaFor(undefined, 10)).toBeUndefined();
  });

  it("projectDailyQuota：仅在有全书目标、有效截止日、未逾期且未达成时 active", () => {
    const active = projectDailyQuota(
      [{ wordCount: 259 }],
      { wordTarget: 5000, deadline: "2027-06-30" },
      "2026-12-18",
    );
    expect(active.status).toBe("active");
    expect(active.targetRemaining).toBe(4741);
    expect(active.daysLeft).toBe(194);
    expect(active.dailyQuota).toBe(100);

    const noTarget = projectDailyQuota([{ wordCount: 100 }], { deadline: "2027-01-01" }, "2026-12-18");
    expect(noTarget.status).toBe("no-target");
    expect(noTarget.dailyQuota).toBeUndefined();

    const noDeadline = projectDailyQuota([{ wordCount: 100 }], { wordTarget: 5000 }, "2026-12-18");
    expect(noDeadline.status).toBe("no-deadline");
    expect(noDeadline.dailyQuota).toBeUndefined();

    const invalidDeadline = projectDailyQuota(
      [{ wordCount: 100 }],
      { wordTarget: 5000, deadline: "春节前" },
      "2026-12-18",
    );
    expect(invalidDeadline.status).toBe("invalid-deadline");
    expect(invalidDeadline.dailyQuota).toBeUndefined();

    const overdue = projectDailyQuota(
      [{ wordCount: 100 }],
      { wordTarget: 5000, deadline: "2026-12-10" },
      "2026-12-14",
    );
    expect(overdue.status).toBe("overdue");
    expect(overdue.overdueDays).toBe(4);
    expect(overdue.daysLeft).toBe(0);
    expect(overdue.dailyQuota).toBeUndefined();

    const reached = projectDailyQuota(
      [{ wordCount: 6000 }],
      { wordTarget: 5000, deadline: "2026-12-31" },
      "2026-12-14",
    );
    expect(reached.status).toBe("reached");
    expect(reached.targetRemaining).toBe(0);
    expect(reached.targetExceeded).toBe(1000);
    expect(reached.dailyQuota).toBeUndefined();
  });

  it("配额与每日目标互不影响：修改 dailyGoal 不改变 dailyQuota", () => {
    const chapters = [{ wordCount: 259 }];
    const project = { wordTarget: 5000, deadline: "2027-06-30", dailyGoal: 500 };
    const quota = projectDailyQuota(chapters, project, "2026-12-18");
    expect(quota.dailyQuota).toBe(100);
    expect(projectDailyQuota(chapters, { ...project, dailyGoal: 2000 }, "2026-12-18").dailyQuota).toBe(100);
    expect(dailyGoalProgress(project.dailyGoal, 0)?.remaining).toBe(500);
  });

  it("既有 projectProgress 字段语义保持兼容（含达成/逾期/无效日期的 0 哨兵）", () => {
    const overdue = projectProgress([{ wordCount: 100 }], { wordTarget: 5000, deadline: "2026-12-10" }, "2026-12-14");
    expect(overdue.daysLeft).toBe(0);
    expect(overdue.overdueDays).toBe(4);
    expect(overdue.dailyQuota).toBe(0);
    const reached = projectProgress([{ wordCount: 6000 }], { wordTarget: 5000, deadline: "2026-12-31" }, "2026-12-14");
    expect(reached.targetRemaining).toBe(0);
    expect(reached.daysLeft).toBe(17);
    expect(reached.dailyQuota).toBe(0);
    const invalid = projectProgress([{ wordCount: 100 }], { wordTarget: 5000, deadline: "春节前" }, "2026-12-14");
    expect(invalid.deadline).toBe("春节前");
    expect(invalid.daysLeft).toBeUndefined();
    expect(invalid.dailyQuota).toBeUndefined();
  });
});

describe("裁定 B：近 6 天落后 N 天", () => {
  it("6 天全无记录且 goal=500 → 6；6 天全达标 → 0", () => {
    expect(BEHIND_WINDOW_DAYS).toBe(6);
    const zeros = Array.from({ length: 6 }, () => ({ words: 0 }));
    expect(behindDays(zeros, 500)).toBe(6);
    const met = Array.from({ length: 6 }, () => ({ words: 500 }));
    expect(behindDays(met, 500)).toBe(0);
  });

  it("部分达标按欠账向上取整，而不是按低于目标天数", () => {
    // goal=1000：两日各 900 欠 100×2=200；其余 4 日达标 → ceil(200/1000)=1。
    const series = [{ words: 900 }, { words: 900 }, { words: 1000 }, { words: 1000 }, { words: 1000 }, { words: 1000 }];
    expect(behindDays(series, 1000)).toBe(1);
    // 一日 500、一日 0、其余达标 → 欠 500+1000=1500 → 2。
    const mixed = [{ words: 500 }, { words: 0 }, { words: 1000 }, { words: 1000 }, { words: 1000 }, { words: 1000 }];
    expect(behindDays(mixed, 1000)).toBe(2);
  });

  it("dailyGoal<=0/非法返回 0；超过 6 天传参只取最后 6 项且结果上限 6", () => {
    expect(behindDays([{ words: 0 }], 0)).toBe(0);
    expect(behindDays([{ words: 0 }], -100)).toBe(0);
    expect(behindDays([{ words: 0 }], Number.NaN)).toBe(0);
    expect(behindDays([], 500)).toBe(0);
    const sevenDays = Array.from({ length: 7 }, () => ({ words: 0 }));
    expect(behindDays(sevenDays, 500)).toBe(6);
    const hugeDeficit = [{ words: -10000 }];
    expect(behindDays(hugeDeficit, 500)).toBeLessThanOrEqual(6);
    expect(behindDays([{ words: 0 }, { words: 0 }, { words: 0 }, { words: 0 }, { words: 0 }, { words: 0 }], 500)).toBe(6);
  });

  it("recentBehind 固定取今日之前 6 个完整自然日，今日不计入", () => {
    const data = history({
      "2026-12-12": 200, // D-6
      "2026-12-13": 500, // D-5
      "2026-12-14": 500, // D-4
      "2026-12-15": 500, // D-3
      "2026-12-16": 500, // D-2
      "2026-12-17": 500, // D-1
      "2026-12-18": 0,   // 今日：即使 0 也不计入落后
    });
    const result = recentBehind(data, PROJECT, "2026-12-18", 500);
    expect(result.windowDays).toBe(6);
    expect(result.series.map((point) => point.date)).toEqual([
      "2026-12-12", "2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17",
    ]);
    // D-6 缺 300 → ceil(300/500)=1
    expect(result.behind).toBe(1);
    expect(recentBehindDays(data, PROJECT, "2026-12-18", 500)).toBe(1);

    // 今日写入 5000 也不会让落后归零
    const withToday = { ...data, "2026-12-18": { [PROJECT]: 5000 } };
    expect(recentBehindDays(withToday, PROJECT, "2026-12-18", 500)).toBe(1);
  });

  it("跨月/跨年日期边界不缺天不重复；无记录日按 0 字计", () => {
    const crossYear = history({
      "2026-12-27": 500, // D-6（2027-01-02 的今日之前第 6 天）
    });
    const result = recentBehind(crossYear, PROJECT, "2027-01-02", 500);
    expect(result.series.map((point) => point.date)).toEqual([
      "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01",
    ]);
    expect(new Set(result.series.map((point) => point.date)).size).toBe(6);
    // 只记录 1 天，5 天无记录：欠 5×500 → 5 天
    expect(result.behind).toBe(5);
    // 非法 today：序列为空，落后 0
    expect(recentBehindDays(crossYear, PROJECT, "2027-02-30", 500)).toBe(0);
  });

  it("slice(0,-1) 口径固定为 6 天：直接与 recentDays(7).slice(0,-1) 对齐", () => {
    const data = history({
      "2026-12-11": 100,
      "2026-12-12": 100,
      "2026-12-13": 100,
      "2026-12-14": 100,
      "2026-12-15": 100,
      "2026-12-16": 100,
    });
    const slice = recentDays(data, PROJECT, "2026-12-17", 7).slice(0, -1);
    expect(slice).toHaveLength(6);
    expect(recentBehindDays(data, PROJECT, "2026-12-17", 100)).toBe(behindDays(slice, 100));
    expect(recentBehindDays(data, PROJECT, "2026-12-17", 100)).toBe(0);
  });
});

describe("裁定 B：近 7/14 天有记录日均", () => {
  it("分母只计有记录天数，无记录日不拉低均值", () => {
    const data = history({
      "2026-12-12": 100,
      "2026-12-14": 300,
      "2026-12-18": 200,
    });
    const weekly = recentRecordedAverage(data, PROJECT, "2026-12-18", 7);
    // 窗口 12-12..12-18：有记录 3 天（100+300+200=600）/3 = 200
    expect(weekly).toEqual({ average: 200, recordedDays: 3, windowDays: 7 });
    const biweekly = recentRecordedAverage(data, PROJECT, "2026-12-18", 14);
    expect(biweekly.average).toBe(200);
    expect(biweekly.recordedDays).toBe(3);
    expect(biweekly.windowDays).toBe(14);
  });

  it("0 记录日不进入分母；全无记录返回 0 与 0 天", () => {
    const data = history({ "2026-12-18": 0 });
    expect(averageRecordedDays([{ words: 0 }, { words: 0 }])).toEqual({ average: 0, recordedDays: 0 });
    expect(recentRecordedAverage(data, PROJECT, "2026-12-18", 7)).toEqual({
      average: 0, recordedDays: 0, windowDays: 7,
    });
    expect(recentRecordedAverage({}, PROJECT, "2026-12-18", 14)).toEqual({
      average: 0, recordedDays: 0, windowDays: 14,
    });
  });

  it("窗口含截止日，非法日期或非法天数安全返回 0", () => {
    const data = history({
      "2026-12-04": 500, // 14 天窗口外（12-18 往前第 14 天）
      "2026-12-05": 900, // 14 天窗口最远一天，7 天窗口外
      "2026-12-18": 100,
    });
    expect(recentRecordedAverage(data, PROJECT, "2026-12-18", 7)).toEqual({
      average: 100, recordedDays: 1, windowDays: 7,
    });
    expect(recentRecordedAverage(data, PROJECT, "2026-12-18", 14)).toEqual({
      average: 500, recordedDays: 2, windowDays: 14,
    });
    expect(recentRecordedAverage(data, PROJECT, "坏日期", 7)).toEqual({
      average: 0, recordedDays: 0, windowDays: 7,
    });
  });
});
