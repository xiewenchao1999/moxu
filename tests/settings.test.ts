import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, normalizeSettings } from "../src/domain/settings";

describe("normalizeSettings", () => {
  it("keeps valid values and restores unsafe or malformed fields independently", () => {
    expect(normalizeSettings({
      activeProject: "书/书.md",
      overdueThreshold: 12,
      defaultDailyGoal: 2500,
      countMode: "characters",
      followActiveNote: false,
      autoOpenCompanion: false,
      viewPrefs: {
        listDensity: "comfy",
        sidebarTab: "lookup",
        showSessionGoal: false,
        reader: { lineHeight: 2, paraGap: 1, indent: 0, fontSize: 18, followTheme: false },
      },
      templates: { chapter: "status: draft" },
      sensitiveWordListPath: "素材/敏感词.txt",
    })).toEqual({
      activeProject: "书/书.md",
      overdueThreshold: 12,
      defaultDailyGoal: 2500,
      countMode: "characters",
      followActiveNote: false,
      autoOpenCompanion: false,
      viewPrefs: {
        listDensity: "comfy",
        sidebarTab: "lookup",
        showSessionGoal: false,
        reader: { lineHeight: 2, paraGap: 1, indent: 0, fontSize: 18, followTheme: false },
      },
      templates: { chapter: "status: draft" },
      sensitiveWordListPath: "素材/敏感词.txt",
    });
  });

  it.each([
    null,
    [],
    "bad",
    { activeProject: 7, overdueThreshold: "8", defaultDailyGoal: null, countMode: "other", followActiveNote: "no" },
    { overdueThreshold: Number.NaN, defaultDailyGoal: Number.POSITIVE_INFINITY },
    { overdueThreshold: 999, defaultDailyGoal: -100 },
  ])("fails closed to safe defaults for %j", (saved) => {
    expect(normalizeSettings(saved)).toMatchObject(DEFAULT_SETTINGS);
    expect(normalizeSettings(saved).activeProject).toBeUndefined();
  });
});
