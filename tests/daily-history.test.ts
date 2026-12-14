import { describe, expect, it } from "vitest";
import {
  addDailyWords,
  averageWords,
  dailyWords,
  dateKey,
  heatLevel,
  normalizeWritingHistory,
  recentDays,
  trimHistory,
  type WritingHistory,
} from "../src/domain/writing-history";

const PROJECT = "作品/长夜.md";
const OTHER = "作品/归途.md";

describe("dateKey", () => {
  it("按本地时区输出 YYYY-MM-DD", () => {
    expect(dateKey(new Date(2026, 11, 14))).toBe("2026-12-14");
    expect(dateKey(new Date(2026, 0, 1, 23, 59, 59))).toBe("2026-01-01");
    expect(dateKey(new Date(2026, 8, 9, 0, 0, 0))).toBe("2026-09-09");
  });
});

describe("addDailyWords / dailyWords", () => {
  it("跨天隔离：同作品不同日期互不影响，也不同作品串味", () => {
    let history = addDailyWords({}, PROJECT, "2026-12-14", 300);
    history = addDailyWords(history, PROJECT, "2026-12-15", 80);
    history = addDailyWords(history, PROJECT, "2026-12-15", 20);
    history = addDailyWords(history, OTHER, "2026-12-15", 45);

    expect(dailyWords(history, PROJECT, "2026-12-14")).toBe(300);
    expect(dailyWords(history, PROJECT, "2026-12-15")).toBe(100);
    expect(dailyWords(history, OTHER, "2026-12-15")).toBe(45);
    expect(dailyWords(history, OTHER, "2026-12-14")).toBe(0);
    expect(dailyWords(history, PROJECT, "2026-12-16")).toBe(0);
    expect(recentDays(history, PROJECT, "2026-12-15", 3)).toEqual([
      { date: "2026-12-13", words: 0 },
      { date: "2026-12-14", words: 300 },
      { date: "2026-12-15", words: 100 },
    ]);
  });

  it("负增长与 0 不计，且原样返回同一引用", () => {
    const history = addDailyWords({}, PROJECT, "2026-12-14", 300);

    expect(addDailyWords(history, PROJECT, "2026-12-14", -20)).toBe(history);
    expect(addDailyWords(history, PROJECT, "2026-12-14", 0)).toBe(history);
    expect(addDailyWords(history, PROJECT, "2026-12-15", -5)).toBe(history);
    expect(addDailyWords(history, PROJECT, "2026-02-31", 10)).toBe(history);
    expect(addDailyWords(history, "   ", "2026-12-14", 10)).toBe(history);

    // 删除只减少当次增量，不改写已记录的历史
    expect(dailyWords(history, PROJECT, "2026-12-14")).toBe(300);
    expect(Object.keys(history)).toEqual(["2026-12-14"]);
  });

  it("返回新对象，不修改入参", () => {
    const history: WritingHistory = { "2026-12-14": { [PROJECT]: 300 } };
    const snapshot = JSON.parse(JSON.stringify(history)) as WritingHistory;
    const next = addDailyWords(history, PROJECT, "2026-12-14", 50);

    expect(history).toEqual(snapshot);
    expect(next).not.toBe(history);
    expect(next["2026-12-14"]).not.toBe(history["2026-12-14"]);
    expect(dailyWords(next, PROJECT, "2026-12-14")).toBe(350);
  });
});

describe("normalizeWritingHistory", () => {
  it("容错丢弃 null/数组/字符串/数字等非法整体结构", () => {
    expect(normalizeWritingHistory(null)).toEqual({});
    expect(normalizeWritingHistory(undefined)).toEqual({});
    expect(normalizeWritingHistory("bad")).toEqual({});
    expect(normalizeWritingHistory(42)).toEqual({});
    expect(normalizeWritingHistory([{ "2026-12-14": { [PROJECT]: 10 } }])).toEqual({});
    expect(normalizeWritingHistory({ "2026-12-14": [] })).toEqual({});
  });

  it("丢弃负数、NaN、Infinity、零、非数字、非法日期与空路径", () => {
    const raw = {
      "2026-12-14": {
        [PROJECT]: 300,
        "作品/零.md": 0,
        "作品/负.md": -40,
        "作品/NaN.md": Number.NaN,
        "作品/无限.md": Number.POSITIVE_INFINITY,
        "作品/字符串.md": "120",
        "作品/空值.md": null,
        "   ": 70,
      },
      "2026-12-15": "bad",
      "2026-02-31": { [PROJECT]: 50 },
      "not-a-date": { [PROJECT]: 50 },
      "2026-12-16": { [PROJECT]: 88, "作品/超限.md": 5e9 },
    };

    expect(normalizeWritingHistory(raw)).toEqual({
      "2026-12-14": { [PROJECT]: 300 },
      "2026-12-16": { [PROJECT]: 88, "作品/超限.md": 1e9 },
    });
  });

  it("幂等：normalize(normalize(x)) 深相等且是新对象", () => {
    const raw = {
      "2026-12-14": { [PROJECT]: 300, "作品/坏.md": Number.NaN },
      "2026-12-15": { [PROJECT]: -1 },
      "2026-12-16": {},
      "坏日期": { [PROJECT]: 10 },
    };
    const once = normalizeWritingHistory(raw);
    const twice = normalizeWritingHistory(once);

    expect(twice).toEqual(once);
    expect(twice).not.toBe(once);
    expect(once).toEqual({ "2026-12-14": { [PROJECT]: 300 } });
  });

  it("关闭重开后仍读回原值", () => {
    const written = addDailyWords(addDailyWords({}, PROJECT, "2026-12-14", 300), OTHER, "2026-12-14", 120);
    // 落盘 → 重启 → 解析 JSON → 归一化
    const reloaded = normalizeWritingHistory(JSON.parse(JSON.stringify(written)) as unknown);

    expect(dailyWords(reloaded, PROJECT, "2026-12-14")).toBe(300);
    expect(dailyWords(reloaded, OTHER, "2026-12-14")).toBe(120);
    expect(reloaded).toEqual(written);
  });
});

describe("recentDays", () => {
  const history: WritingHistory = {
    "2026-12-09": { [PROJECT]: 10 },
    "2026-12-11": { [PROJECT]: 40 },
    "2026-12-14": { [PROJECT]: 90 },
  };

  it("长度正确、升序、缺失补 0、包含截止日", () => {
    const series = recentDays(history, PROJECT, "2026-12-14", 5);

    expect(series).toHaveLength(5);
    expect(series.map((point) => point.date)).toEqual([
      "2026-12-10",
      "2026-12-11",
      "2026-12-12",
      "2026-12-13",
      "2026-12-14",
    ]);
    expect(series.map((point) => point.words)).toEqual([0, 40, 0, 0, 90]);
    expect(series[series.length - 1]).toEqual({ date: "2026-12-14", words: 90 });
  });

  it("跨年连续：2026-12-30 起 5 天覆盖 2027-01-01", () => {
    const series = recentDays({}, PROJECT, "2027-01-03", 5);
    expect(series.map((point) => point.date)).toEqual([
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
      "2027-01-03",
    ]);
    // 日期无重复、严格升序
    expect(new Set(series.map((point) => point.date)).size).toBe(5);
  });

  it("跨月回退与非法入参返回空数组", () => {
    expect(recentDays(history, PROJECT, "2026-12-01", 2).map((point) => point.date)).toEqual([
      "2026-11-30",
      "2026-12-01",
    ]);
    expect(recentDays(history, PROJECT, "2026-12-14", 0)).toEqual([]);
    expect(recentDays(history, PROJECT, "2026-12-14", -3)).toEqual([]);
    expect(recentDays(history, PROJECT, "2026-2-1", 3)).toEqual([]);
    expect(recentDays(history, PROJECT, "2026-02-31", 3)).toEqual([]);
    expect(recentDays(history, PROJECT, "坏日期", 3)).toEqual([]);
  });
});

describe("averageWords", () => {
  it("四舍五入到整数", () => {
    expect(averageWords([{ words: 100 }, { words: 0 }, { words: 50 }])).toBe(50);
    expect(averageWords([{ words: 100 }, { words: 101 }])).toBe(101);
    expect(averageWords([{ words: 1 }, { words: 2 }])).toBe(2);
    expect(averageWords([{ words: 100 }, { words: 100 }, { words: 101 }])).toBe(100);
  });

  it("空序列返回 0，可与 recentDays 组合", () => {
    expect(averageWords([])).toBe(0);
    const history: WritingHistory = {
      "2026-12-12": { [PROJECT]: 100 },
      "2026-12-13": { [PROJECT]: 200 },
    };
    expect(averageWords(recentDays(history, PROJECT, "2026-12-14", 3))).toBe(100);
  });
});

describe("heatLevel", () => {
  it("0 字、max<=0 与三等分边界", () => {
    expect(heatLevel(0, 900)).toBe(0);
    expect(heatLevel(-10, 900)).toBe(0);
    expect(heatLevel(900, 0)).toBe(0);
    expect(heatLevel(0, 0)).toBe(0);

    // 不到三等分下限也算有产出，至少 1 档
    expect(heatLevel(1, 900)).toBe(1);
    expect(heatLevel(299, 900)).toBe(1);
    expect(heatLevel(300, 900)).toBe(2);
    expect(heatLevel(599, 900)).toBe(2);
    expect(heatLevel(600, 900)).toBe(3);
    expect(heatLevel(900, 900)).toBe(3);
    expect(heatLevel(1200, 900)).toBe(3);
  });
});

describe("trimHistory", () => {
  const history: WritingHistory = {
    "2026-11-30": { [PROJECT]: 10 },
    "2026-12-11": { [PROJECT]: 20 },
    "2026-12-12": { [PROJECT]: 30 },
    "2026-12-13": { [PROJECT]: 40 },
    "2026-12-14": { [PROJECT]: 50 },
    "2027-01-05": { [PROJECT]: 60 },
  };

  it("删除过旧日期，只保留最近 keepDays 天（含截止日）", () => {
    const trimmed = trimHistory(history, "2026-12-14", 3);

    expect(Object.keys(trimmed).sort()).toEqual(["2026-12-12", "2026-12-13", "2026-12-14"]);
    expect(dailyWords(trimmed, PROJECT, "2026-12-12")).toBe(30);
    // 未来的时钟漂移日期也在裁剪范围外
    expect(trimmed["2027-01-05"]).toBeUndefined();
  });

  it("不修改入参，keepDays<=0 时清空", () => {
    const snapshot = JSON.parse(JSON.stringify(history)) as WritingHistory;
    const trimmed = trimHistory(history, "2026-12-14", 3);

    expect(history).toEqual(snapshot);
    expect(trimmed).not.toBe(history);
    expect(trimHistory(history, "2026-12-14", 0)).toEqual({});
    expect(trimHistory(history, "2026-12-14", -2)).toEqual({});
  });
});
