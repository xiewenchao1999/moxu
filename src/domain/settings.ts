export interface MoxuSettings {
  activeProject?: string;
  overdueThreshold: number;
  defaultDailyGoal: number;
  countMode: "mixed" | "characters";
  followActiveNote: boolean;
  autoOpenCompanion: boolean;
}

export const DEFAULT_SETTINGS: MoxuSettings = {
  overdueThreshold: 8,
  defaultDailyGoal: 1000,
  countMode: "mixed",
  followActiveNote: true,
  autoOpenCompanion: true,
};

export function normalizeSettings(saved: unknown): MoxuSettings {
  const data = saved && typeof saved === "object" && !Array.isArray(saved)
    ? saved as Record<string, unknown>
    : {};
  const finiteNumber = (value: unknown, min: number, max: number, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? value : fallback;
  return {
    activeProject: typeof data.activeProject === "string" && data.activeProject ? data.activeProject : undefined,
    overdueThreshold: finiteNumber(data.overdueThreshold, 3, 40, DEFAULT_SETTINGS.overdueThreshold),
    defaultDailyGoal: finiteNumber(data.defaultDailyGoal, 1, 1_000_000, DEFAULT_SETTINGS.defaultDailyGoal),
    countMode: data.countMode === "characters" ? "characters" : "mixed",
    followActiveNote: typeof data.followActiveNote === "boolean" ? data.followActiveNote : DEFAULT_SETTINGS.followActiveNote,
    autoOpenCompanion: typeof data.autoOpenCompanion === "boolean" ? data.autoOpenCompanion : DEFAULT_SETTINGS.autoOpenCompanion,
  };
}
