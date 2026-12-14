import { describe, expect, it } from "vitest";
import {
  averageRecordedDays,
  behindDays,
  sessionSpeed,
  writingStreak,
  type WritingHistory,
} from "../src/domain/writing-history";

const PATH = "雾港/作品.md";

function history(entries: Record<string, number>): WritingHistory {
  return Object.fromEntries(Object.entries(entries).map(([date, words]) => [date, { [PATH]: words }]));
}

describe("FR-03 连续天数", () => {
  it("从截止日向前数连续有记录的天数", () => {
    const streak = writingStreak(history({
      "2026-12-10": 100,
      "2026-12-11": 200,
      "2026-12-12": 300,
      "2026-12-13": 400,
      "2026-12-14": 500,
    }), PATH, "2026-12-14");
    expect(streak.days).toBe(5);
    expect(streak.startDate).toBe("2026-12-10");
    expect(streak.endDate).toBe("2026-12-14");
  });

  it("今天未写但昨天有记录时默认不断签；显式关闭宽限则归零", () => {
    const data = history({ "2026-12-13": 400, "2026-12-14": 500 });
    expect(writingStreak(data, PATH, "2026-12-15").days).toBe(2);
    expect(writingStreak(data, PATH, "2026-12-15", { graceToday: false }).days).toBe(0);
  });

  it("断签后只统计断点之后的连续天数", () => {
    const data = history({ "2026-12-10": 100, "2026-12-12": 300, "2026-12-13": 400 });
    expect(writingStreak(data, PATH, "2026-12-13").days).toBe(2);
  });

  it("非法日期与空历史返回 0", () => {
    expect(writingStreak({}, PATH, "2026-12-14").days).toBe(0);
    expect(writingStreak(history({ "2026-12-14": 100 }), PATH, "2026-02-30").days).toBe(0);
  });
});

describe("FR-03 有记录日均与会话速度", () => {
  it("7 天日均只按有记录日计算，并返回参与天数", () => {
    const average = averageRecordedDays([
      { words: 0 }, { words: 100 }, { words: 0 }, { words: 300 }, { words: 0 },
    ]);
    expect(average).toEqual({ average: 200, recordedDays: 2 });
    expect(averageRecordedDays([])).toEqual({ average: 0, recordedDays: 0 });
  });

  it("会话速度按本次运行增量与耗时计算", () => {
    const speed = sessionSpeed(1000, 1800, 20 * 60_000);
    expect(speed.words).toBe(800);
    expect(speed.elapsedMinutes).toBe(20);
    expect(speed.wordsPerMinute).toBe(40);
    expect(sessionSpeed(1000, 900, 60_000).words).toBe(0);
    expect(sessionSpeed(0, 100, 0).wordsPerMinute).toBe(0);
  });

  it("落后天数按每日目标与欠账计算，取整到天", () => {
    expect(behindDays([{ words: 1000 }, { words: 500 }, { words: 0 }], 1000)).toBe(2);
    expect(behindDays([{ words: 1000 }, { words: 1200 }], 1000)).toBe(0);
    expect(behindDays([{ words: 0 }], 0)).toBe(0);
  });
});
