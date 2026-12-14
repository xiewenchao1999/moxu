import { normalizeTemplates, type TemplateTexts } from "./templates";

/** 正文排版四参数；空值表示“跟随 Obsidian”。 */
export interface ReaderPrefs {
  lineHeight?: number;
  paraGap?: number;
  indent?: number;
  fontSize?: number;
  followTheme: boolean;
}

export interface ViewPrefs {
  /** 列表密度默认值；只影响新会话的初始值。 */
  listDensity: "dense" | "standard" | "comfy";
  /** 侧栏默认分段。 */
  sidebarTab: "write" | "lookup" | "more";
  /** 关闭后 Header 不显示“本次”。 */
  showSessionGoal: boolean;
  reader: ReaderPrefs;
}

export const DEFAULT_READER_PREFS: ReaderPrefs = {
  lineHeight: 1.75,
  paraGap: 0.6,
  indent: 2,
  fontSize: undefined,
  followTheme: true,
};

export const DEFAULT_VIEW_PREFS: ViewPrefs = {
  listDensity: "standard",
  sidebarTab: "write",
  showSessionGoal: true,
  reader: { ...DEFAULT_READER_PREFS },
};

export interface MoxuSettings {
  activeProject?: string;
  overdueThreshold: number;
  defaultDailyGoal: number;
  countMode: "mixed" | "characters";
  followActiveNote: boolean;
  autoOpenCompanion: boolean;
  /** 视图偏好只存 data.json，不写任何 YAML。 */
  viewPrefs: ViewPrefs;
  /** 新建模板：只影响新建文件。 */
  templates: TemplateTexts;
  /** 敏感词词表路径（vault 相对路径）；不存词表正文。 */
  sensitiveWordListPath?: string;
}

export const DEFAULT_SETTINGS: MoxuSettings = {
  overdueThreshold: 8,
  defaultDailyGoal: 1000,
  countMode: "mixed",
  followActiveNote: true,
  autoOpenCompanion: true,
  viewPrefs: { ...DEFAULT_VIEW_PREFS, reader: { ...DEFAULT_READER_PREFS } },
  templates: {},
};

function finiteNumber(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? value : fallback;
}

function normalizeReader(saved: unknown): ReaderPrefs {
  const data = saved && typeof saved === "object" && !Array.isArray(saved)
    ? saved as Record<string, unknown>
    : {};
  const followTheme = typeof data.followTheme === "boolean" ? data.followTheme : DEFAULT_READER_PREFS.followTheme;
  return {
    lineHeight: finiteNumber(data.lineHeight, 1.2, 2.2, DEFAULT_READER_PREFS.lineHeight as number),
    paraGap: finiteNumber(data.paraGap, 0, 2, DEFAULT_READER_PREFS.paraGap as number),
    indent: finiteNumber(data.indent, 0, 3, DEFAULT_READER_PREFS.indent as number),
    fontSize: typeof data.fontSize === "number" && Number.isFinite(data.fontSize) && data.fontSize >= 14 && data.fontSize <= 24
      ? Math.round(data.fontSize)
      : undefined,
    followTheme,
  };
}

function normalizeViewPrefs(saved: unknown): ViewPrefs {
  const data = saved && typeof saved === "object" && !Array.isArray(saved)
    ? saved as Record<string, unknown>
    : {};
  const density = data.listDensity === "dense" || data.listDensity === "comfy" || data.listDensity === "standard"
    ? data.listDensity
    : DEFAULT_VIEW_PREFS.listDensity;
  const sidebarTab = data.sidebarTab === "lookup" || data.sidebarTab === "more" || data.sidebarTab === "write"
    ? data.sidebarTab
    : DEFAULT_VIEW_PREFS.sidebarTab;
  return {
    listDensity: density,
    sidebarTab,
    showSessionGoal: typeof data.showSessionGoal === "boolean" ? data.showSessionGoal : DEFAULT_VIEW_PREFS.showSessionGoal,
    reader: normalizeReader(data.reader),
  };
}

export function normalizeSettings(saved: unknown): MoxuSettings {
  const data = saved && typeof saved === "object" && !Array.isArray(saved)
    ? saved as Record<string, unknown>
    : {};
  return {
    activeProject: typeof data.activeProject === "string" && data.activeProject ? data.activeProject : undefined,
    overdueThreshold: finiteNumber(data.overdueThreshold, 3, 40, DEFAULT_SETTINGS.overdueThreshold),
    defaultDailyGoal: finiteNumber(data.defaultDailyGoal, 1, 1_000_000, DEFAULT_SETTINGS.defaultDailyGoal),
    countMode: data.countMode === "characters" ? "characters" : "mixed",
    followActiveNote: typeof data.followActiveNote === "boolean" ? data.followActiveNote : DEFAULT_SETTINGS.followActiveNote,
    autoOpenCompanion: typeof data.autoOpenCompanion === "boolean" ? data.autoOpenCompanion : DEFAULT_SETTINGS.autoOpenCompanion,
    viewPrefs: normalizeViewPrefs(data.viewPrefs),
    templates: normalizeTemplates(data.templates),
    sensitiveWordListPath: typeof data.sensitiveWordListPath === "string" && data.sensitiveWordListPath.trim()
      ? data.sensitiveWordListPath.trim()
      : undefined,
  };
}
