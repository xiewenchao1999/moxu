import { ItemView, Menu, Notice, TFile, WorkspaceLeaf, setTooltip } from "obsidian";
import type MoxuPlugin from "../../main";
import type { SnapshotFileChange, VaultSnapshot } from "../vault/repository";
import { analyzeContinuity, planReorder } from "../domain/continuity";
import { hasCompleteOrder, sortChapters } from "../domain/manuscript";
import {
  arcWordSubtotals,
  dailyGoalProgress,
  planningContext,
  projectDailyQuota,
  projectProgress,
  wordProgress,
} from "../domain/planning";
import { analyzeChangeContinuity, canonicalForeshadowStatus, changesForCharacter } from "../domain/changes";
import { canonicalStatusValues } from "../domain/property-schema";
import type { ChapterRecord, ContinuityIssue, EntityRecord, ForeshadowRecord, ProjectRecord } from "../domain/types";
import {
  CHAPTER_DETAIL_FIELD_ORDER,
  CHAPTER_FIELD_LABELS,
  CHAPTER_PLAN_FIELD_ORDER,
  CHANGE_FIELD_LABELS,
  CHARACTER_FIELD_LABELS,
  ENTITY_KIND_LABELS,
  ENTITY_KIND_ORDER,
  chapterStatusLabel,
  changeStatusLabel,
  foreshadowStatusLabel,
  type ChapterFieldKey,
} from "../domain/labels";
import { PROJECT_FOLD_SUMMARIES } from "./presentation-v050";

import { buildThreadBoard, statusChangeNotes, type BoardStatus } from "../domain/thread-board";
import { behindDays as domainBehindDays, dateKey, heatLevel } from "../domain/writing-history";
import { buildRecap, formatRecapPlainText, type RecapScope } from "../domain/recap";
import { parseChapterHeadings, searchManuscript } from "../domain/search";
import { buildCastMatrix, type CastMatrix } from "../domain/cast-matrix";
import { characterStateAtChapter } from "../domain/as-of";
import { planBatchPropertyChange, type BatchField } from "../domain/batch";
import { projectStats } from "../domain/stats";
import { TEMPLATE_KINDS, type TemplateKind } from "../domain/templates";

import { icon } from "./icons";
import { decodeReturnFocus, encodeReturnFocus } from "./focus";
import { copyTextToClipboard } from "./draft-guard";
import {
  companionBack,
  chapterBoundaryMessage,
  chapterNavigationTarget,
  resolveReorderDropFromChapters,
  resolveDisplayChapter,
  companionTabSelection,
  filterOutlineChapters,
  heatmapKeyboardTarget,
  isImeComposing,
  resolveCompanionTab,
  densityRowHeight,
  effectiveDensity,
  resolveDensity,
  selectAllVisible,
  selectRange,
  batchSelectionSummary,
  TOOL_TABS,
  type ChapterDropEdge,
  type ChapterVersionSnapshot,
  type CompanionTab,
  type CompanionTool,
  type Density,
  type ThreadSubview,
  type BibleSubview,
  type ToolTab,
} from "./interaction-model";
import { BatchConfirmModal, ConfirmModal, InfoModal, TextPromptModal } from "./modals";
import { renderReviewChip, type ReviewHost, type ReviewTarget } from "./review-ui";
import { defaultReferenceState, entityReferenceCount, referenceResultSignature, renderReferencePanel, type ReferenceContext, type ReferencePanelState } from "./reference-ui";
import { ChecksController } from "./checks-ui";
import { VirtualList } from "./virtual-list";
import { searchChanges, CHANGE_SEARCH_TEXT_FIELDS, type ChangeSearchField } from "../domain/change-search";
import { evaluateReviewReceipt, hashReviewBody, type ReviewKind, type ReviewNote } from "../domain/review-fingerprint";

export const VIEW_TYPE_MOXU = "moxu-writing-view";

/** 热力图容器与格的 id 前缀：主区域与侧栏可能各有一份视图，避免 id 重复。 */
let heatmapViewSeq = 0;

type Tab = ToolTab;

/** UI34-02：出场表跨 700 换档前记录的焦点身份，渲染后按它找回同一个位置。 */
type CastFocusSnapshot =
  | { kind: "cell"; path: string; row: string; col: string }
  | { kind: "chip"; label: string }
  | { kind: "character"; name: string }
  | { kind: "container" };

const TAB_META: Record<Tab, { label: string; icon: string }> = {
  write: { label: "写作", icon: "pen" },
  plan: { label: "规划", icon: "chapters" },
  bible: { label: "设定", icon: "bible" },
  threads: { label: "线索", icon: "threads" },
  project: { label: "作品", icon: "book" },
};

const THREAD_SUBVIEW_META: Array<{ id: ThreadSubview; label: string }> = [
  { id: "foreshadow", label: "伏笔" },
  { id: "changes", label: "人物变化" },
  { id: "checks", label: "核对" },
];

const BIBLE_SUBVIEW_META: Array<{ id: BibleSubview; label: string }> = [
  { id: "cards", label: "卡片" },
  { id: "cast", label: "出场表" },
];

const TEMPLATE_LABELS: Record<TemplateKind, string> = {
  chapter: "章节",
  character: "人物",
  location: "地点",
  rule: "规则",
  foreshadow: "伏笔",
};

const THREAD_LABELS: Record<string, string> = {
  open: foreshadowStatusLabel("open"), paid: foreshadowStatusLabel("paid"), abandoned: foreshadowStatusLabel("abandoned"),
};

/** 章节字段短标签（与属性弹窗/规划详情同源）。 */
const CHAPTER_FIELD_HEADING: Record<ChapterFieldKey, string> = { ...CHAPTER_FIELD_LABELS };

/**
 * 「今日」字数的口径说明（Q3）：头部 tooltip 与写作量面板共用同一句。
 * 口径以“从启用统计起累计”为准，与“关闭重开仍保留当日数字”的验收一致。
 */
export const TODAY_STATS_NOTE = "本设备统计，从启用统计起累计；删除插件数据会归零。";

interface EmptySpec {
  title: string;
  description: string;
  primary?: { label: string; onClick: () => void };
  secondary?: { label: string; onClick: () => void };
  hint?: string;
}

interface FocusSnapshot {
  className: string;
  start: number;
  end: number;
}

/** H2：虚拟列表整页重绘前后的行/控件焦点身份。 */
interface RowFocusSnapshot {
  kind: "plan" | "bible" | "change";
  path: string;
  className?: string;
  ariaLabel?: string;
  returnFocus?: string;
}

/** H3：一次增量刷新相对旧快照的差异；用于判断 keyed 更新范围。 */
interface SnapshotDelta {
  any: boolean;
  changedPaths: Set<string>;
  addedPaths: Set<string>;
  removedPaths: Set<string>;
  chaptersChanged: boolean;
  entitiesChanged: boolean;
  threadsChanged: boolean;
  changesChanged: boolean;
  arcsChanged: boolean;
  invalidChanged: boolean;
  projectChanged: boolean;
  chapterStructureChanged: boolean;
  entitiesStructureChanged: boolean;
}

interface PlanGroupHandle {
  key: string;
  arcPath?: string;
  section: HTMLDetailsElement;
  list?: VirtualList<ChapterRecord>;
}

interface PlanListHandle {
  listColumn: HTMLElement;
  groups: Map<string, PlanGroupHandle>;
  groupKeys: string;
}

interface BibleListHandle {
  list: VirtualList<EntityRecord>;
  detail: HTMLElement;
  selectedPath?: string;
}

interface ChangeListHandle {
  host: HTMLElement;
  list: VirtualList<import("../domain/changes").ChangeRecord>;
  hasSearch: boolean;
  visible: import("../domain/changes").ChangeRecord[];
  changesTotal: number;
}

/** V047-D01：进入检索/筛选前的变化列表现场，仅保存在当前视图内存。 */
interface ChangeSearchReturnState {
  query: string;
  field: "" | ChangeSearchField;
  status: "all" | "planned" | "actual";
  character?: string;
  shown: number;
  scrollTop: number;
  anchorPath?: string;
  anchorOffset?: number;
  /** 清空前的完整结果顺序；数据变化后不把旧滚动位置套到另一批记录。 */
  paths: string[];
}

/** V0410-D01：跨页打开来源前记下的返回现场。 */
interface NavigationReturnState {
  targetPath: string;
  key: string;
  signature?: string;
  focus?: string;
  /** 视图已隐藏/失去活动叶；此后的重新激活才是跨页返回。 */
  armed?: boolean;
  /** 只有本视图重新可见后才启动 0/30/120/800ms 焦点采样。 */
  validationStarted?: boolean;
  /** 原触发按钮已不在结果中时，回到同记录标题或当前页签。 */
  fallbackFocus?: string;
  /** 本代次已找到并聚焦原按钮；此后不得抢用户主动操作的焦点。 */
  focusRestored?: boolean;
}

function sameOrderedPaths(before: readonly string[], after: readonly string[]): boolean {
  return before.length === after.length && before.every((path, index) => path === after[index]);
}

export class MoxuView extends ItemView {
  private tab: Tab = "plan";
  private companionTab: CompanionTab = resolveCompanionTab(null);
  private inlineEditingPath?: string;
  private companionTool?: CompanionTool;
  private outlineChapterPath?: string;
  private outlineQuery = "";
  private outlineArcFilter = "";
  /** 用户选择的密度；窄屏临时强制标准，恢复宽度后仍保留原选择。 */
  private density: Density = "standard";
  private renderedDensity: Density = "standard";
  /** 最近一次应用密度时的偏好与窄屏状态；用于无重绘跨 430 时局部同步。 */
  private densitySyncKey = "";
  private cursorFocusGeneration = 0;
  private cursorFocusTrigger?: HTMLElement;
  /** 每个页签/子视图独立保存滚动位置，切换页签不丢现场（A4、V0410-D01）。 */
  private tabScroll = new Map<string, number>();
  /** 隐藏/非活动期间旧节点被宿主钳制成 0，恢复前不得采信它。 */
  private scrollRestorePending = new Set<string>();
  private navigationReturn?: NavigationReturnState;
  /** V0411-D03：从引用进入核对后，使用既有“设定”页签返回的单份现场。 */
  private referenceMentionReturn?: {
    entityPath: string;
    state: ReferencePanelState;
    scrollTop: number;
    focus: string;
    signature: string;
    bibleKind: string;
    bibleFilter: string;
    restored?: boolean;
    invalid?: boolean;
  };
  private expandedEntityCards = new Set<string>();
  private returnFocusGeneration = 0;
  /** 激活事件早于重绘时，失效回退必须等新 DOM 完成后再聚焦。 */
  private invalidNavigationFocus?: NavigationReturnState;
  private scrollListenerBound = false;
  private returnFocusTimers: Array<ReturnType<typeof setTimeout>> = [];
  private threadSubview: ThreadSubview = "foreshadow";
  private bibleSubview: BibleSubview = "cards";
  private bibleKind = "";
  private bibleSort: "appearance" | "name" | "modified" = "appearance";
  private selectedBiblePath?: string;
  private recapScope: RecapScope = "recent";
  private recapExpanded = false;
  private lookupScope: "book" | "chapter" = "book";
  private lookupExpanded = new Set<string>();
  private lookupTimer?: ReturnType<typeof setTimeout>;
  private sidebarWidth = 0;
  private sidebarObserver?: ResizeObserver;
  private planDetailOpen = false;
  /** 多选批量：选择集与锚点；空集合即未进入多选模式。 */
  private multiSelect = false;
  private selectedPaths = new Set<string>();
  private selectionAnchor?: string;
  /** 批量失败重绘后保留已选目标值；不改变选择集与影响范围。 */
  private batchStatusValue = "";
  private batchArcValue = "";
  /** 关闭失败弹窗后， vault 事件可能再次重绘；仅在该短窗口内接续批量按钮焦点。 */
  private batchFocusRestoreUntil = 0;
  private projectAdvancedOpen = false;
  private expandSections = false;
  private tabTouched = false;
  private compact = false;
  private lookup = "";
  private bibleFilter = "";
  private busy = false;
  private project?: ProjectRecord;
  private changeCharacter?: string;
  private changeQuery = "";
  private changeStatus: "all" | "planned" | "actual" = "all";
  private changeField: "" | ChangeSearchField = "";
  private changeShown = 50;
  private changeSearchReturn?: ChangeSearchReturnState;
  private changeSearchSession = false;
  /** 清除后等待本次 DOM 挂载再恢复滚动；只应用一次，避免覆盖用户后续滚动。 */
  private pendingChangeScroll?: { top: number; anchorPath?: string; anchorOffset?: number };
  private invalidChangesExpanded = false;
  private changeQueryTimer?: ReturnType<typeof setTimeout>;
  /** H5：变化检索只重绘结果区，保留筛选控件与输入焦点。 */
  private changeResultsHost?: HTMLElement;
  /** H2/H5：当前渲染注册的虚拟列表；滚动时按 key 局部更新。 */
  private virtualLists = new Set<{ sync(force?: boolean): void; isConnected(): boolean; revealKey?(key: string): void }>();
  private referenceStates = new Map<string, ReferencePanelState>();
  private referenceOpenRequested = new Set<string>();
  private checks: ChecksController;
  /** H3：当前渲染登记的虚拟列表/页面句柄，供 keyed 局部更新复用。 */
  private planListHandle?: PlanListHandle;
  private bibleListHandle?: BibleListHandle;
  private changeListHandle?: ChangeListHandle;
  /** H3：事件去抖收集的变更；同一批次只发一条回退提示。 */
  private pendingFileChanges = new Map<string, SnapshotFileChange>();
  private incrementalBusy = false;
  /** V050-02：本视图最后实际渲染/局部应用的快照，作为各自视图的增量基线。 */
  private renderedSnapshot?: VaultSnapshot;
  private staleRefreshRetries = 0;
  private hydrationTabResolved = false;
  private focusChapterPath?: string;
  private confirmedChapterPath?: string;
  private navigationQueue: Promise<void> = Promise.resolve();
  private navigationGeneration = 0;
  private projectGeneration = 0;
  private pendingNavigations = 0;
  private outlineDraftGuard?: () => boolean;
  /** 拖拽排序的待确认预览；确认前不写入任何文件。 */
  private reorderPreview?: {
    orderedPaths: string[];
    versions: Map<string, ChapterVersionSnapshot>;
    affected: Set<string>;
    updates: number;
    draggedTitle: string;
    targetTitle: string;
    edge: ChapterDropEdge;
  };
  /** 本次拖拽开始的毫秒时间戳；落点时用于识别“拖拽期间被外部修改”的章节。 */
  private dragStartedAt?: number;
  private draggingThreadPath?: string;
  private threadView: "board" | "list" = "board";
  private threadFilter: "all" | "overdue" = "all";
  /** 热力图范围：同一时刻只呈现一个网格，默认 30 天（R-01）。 */
  private historyRange: 7 | 30 = 30;
  /** 热力图格 id 前缀（容器 aria-activedescendant 指向它）。 */
  private heatUid = `moxu-heat-${++heatmapViewSeq}`;
  /** 出场表本次渲染用的档位：跨 700 时按它判断是否需要换一套 DOM。 */
  private castRenderedNarrow?: boolean;
  /** v0.5 默认态收敛：按需展开的轻量状态（仅当前视图内存）。 */
  private peopleExpanded = false;
  private threadsExpanded = false;
  private changesExpanded = false;
  private threadBoardExpanded = new Set<string>();
  private planGroupState = new Map<string, boolean>();
  private projectSectionOpen = new Set<string>();
  private bibleGroupState = new Map<string, boolean>();
  private searchCompact = false;
  private densityMenuOpen = false;

  /** Run before any navigation that can change the active chapter. */
  canLeaveCurrentChapter(): boolean {
    return !this.outlineDraftGuard || this.outlineDraftGuard();
  }
  private latestChapters(): ChapterRecord[] {
    return sortChapters(this.plugin.snapshot?.chapters ?? []);
  }

  private reportMissingChapter(): void {
    new Notice(chapterBoundaryMessage("missing")!);
  }

  private validChapterPath(path: string | undefined): string | undefined {
    return path && this.latestChapters().some((chapter) => chapter.path === path) ? path : undefined;
  }

  private navigateChapterDirection(
    direction: "previous" | "next",
    renderedCurrentPath: string,
    renderedTargetPath?: string,
  ): void {
    if (!this.canLeaveCurrentChapter()) return;
    const latest = this.latestChapters();
    const currentPath = this.focusChapterPath ?? renderedCurrentPath;
    const resolvedPath = latest.some((chapter) => chapter.path === currentPath) ? currentPath : renderedCurrentPath;
    const result = chapterNavigationTarget(latest, resolvedPath, direction, renderedTargetPath);
    const message = chapterBoundaryMessage(result.boundary);
    if (message) {
      new Notice(message);
      if (result.boundary === "missing" || result.boundary === "empty") {
        this.focusChapterPath = undefined;
        if (result.boundary === "empty") this.confirmedChapterPath = undefined;
        this.render();
      } else if (result.boundary === "target-missing") {
        this.focusChapterPath = result.index >= 0 ? latest[result.index]?.path : this.focusChapterPath;
        this.render();
      }
      return;
    }
    if (result.target) this.navigateToChapter(result.target.path);
  }

  private navigateToChapter(path: string): void {
    if (!this.canLeaveCurrentChapter()) return;
    const chapters = this.latestChapters();
    if (!chapters.some((chapter) => chapter.path === path)) {
      if (!chapters.some((chapter) => chapter.path === this.focusChapterPath)) this.focusChapterPath = undefined;
      this.reportMissingChapter();
      this.render();
      return;
    }
    const projectPath = this.plugin.currentProject?.path;
    const projectGeneration = this.projectGeneration;
    if (!this.validChapterPath(this.confirmedChapterPath)) {
      this.confirmedChapterPath = resolveDisplayChapter(
        chapters,
        this.app.workspace.getActiveFile()?.path,
        this.focusChapterPath,
      )?.path;
    }
    const generation = ++this.navigationGeneration;
    this.focusChapterPath = path;
    this.pendingNavigations++;
    this.render();
    this.navigationQueue = this.navigationQueue
      .catch(() => undefined)
      .then(async () => {
        if (generation !== this.navigationGeneration) return undefined;
        return this.plugin.openChapter(path);
      })
      .then((opened) => {
        if (opened === true && this.projectGeneration === projectGeneration && this.plugin.currentProject?.path === projectPath) {
          this.confirmedChapterPath = path;
        }
        if (!this.closed && opened === false && generation === this.navigationGeneration) {
          this.focusChapterPath = this.validChapterPath(this.confirmedChapterPath);
          if (this.navigationReturn && !this.navigationReturn.armed) this.clearNavigationReturn();
        }
        if (!this.closed) this.render();
      })
      .catch((error) => {
        const activePath = this.app.workspace.getActiveFile()?.path;
        const sameProject = this.projectGeneration === projectGeneration
          && this.plugin.currentProject?.path === projectPath;
        const currentGeneration = generation === this.navigationGeneration && sameProject;
        if (activePath === path && sameProject) this.confirmedChapterPath = path;
        if (currentGeneration) {
          if (activePath === path) this.focusChapterPath = path;
          else {
            this.focusChapterPath = this.validChapterPath(this.confirmedChapterPath);
            if (this.navigationReturn && !this.navigationReturn.armed) this.clearNavigationReturn();
          }
          this.plugin.reportError(error);
        }
        if (!this.closed) this.render();
      })
      .finally(() => {
        if (this.projectGeneration === projectGeneration) {
          this.pendingNavigations = Math.max(0, this.pendingNavigations - 1);
        }
      });
  }

  private resizeObserver?: ResizeObserver;
  private renderedScrollKey?: string;
  private noteExcerpts = new Map<string, string>();
  private closed = false;
  private unregisterWords?: () => void;

  constructor(leaf: WorkspaceLeaf, private plugin: MoxuPlugin) {
    super(leaf);
    this.checks = new ChecksController(plugin);
  }

  override getViewType() { return VIEW_TYPE_MOXU; }
  override getDisplayText() { return "墨序写作台"; }
  override getIcon() { return "book-open"; }

  override async onOpen() {
    // 兼容既有交互测试中绕过 constructor 的轻量视图桩。
    this.checks ??= new ChecksController(this.plugin);
    this.referenceStates ??= new Map();
    this.referenceOpenRequested ??= new Set();
    this.contentEl.addClass("moxu-view");
    this.contentEl.toggleClass("moxu-view-sidebar", this.isSidebarView());
    this.compact = this.contentEl.clientWidth > 0 && this.contentEl.clientWidth < 560;
    // 视图偏好只决定新会话的初始值，之后由页内控件即时切换。
    this.applyStoredViewPrefs();
    this.sidebarWidth = this.contentEl.clientWidth;
    if (this.compact && this.isSidebarView()) this.companionTab = "write";
    if (typeof ResizeObserver !== "undefined") {
      // 只在“宽度跨过 560 变窄”的瞬间回到本章一次，不阻止用户再点资料/更多。
      this.sidebarObserver = new ResizeObserver((entries) => {
        const width = entries[0]?.contentRect.width ?? this.contentEl.clientWidth;
        if (!this.isSidebarView() || width <= 0) {
          this.sidebarWidth = width;
          return;
        }
        const crossed = this.sidebarWidth > 560 && width <= 560;
        this.sidebarWidth = width;
        if (crossed && this.companionTab !== "write") {
          this.companionTab = "write";
          this.companionTool = undefined;
          this.render();
        }
      });
      this.sidebarObserver.observe(this.contentEl);
    }
    this.register(this.plugin.onProjectChanged((reason) => {
      if (reason === "project-switch") {
        this.focusChapterPath = undefined;
        this.confirmedChapterPath = undefined;
        this.outlineChapterPath = undefined;
        this.reorderPreview = undefined;
        this.checks?.resetProject();
        this.referenceStates?.clear();
        this.referenceOpenRequested?.clear();
        this.expandedEntityCards?.clear();
        this.changeQuery = "";
        this.changeStatus = "all";
        this.changeField = "";
        this.changeShown = 50;
        this.changeSearchReturn = undefined;
        this.changeSearchSession = false;
        this.pendingChangeScroll = undefined;
        this.invalidChangesExpanded = false;
        this.clearNavigationReturn();
        this.referenceMentionReturn = undefined;
        this.invalidNavigationFocus = undefined;
        this.scrollRestorePending?.clear();
        this.navigationGeneration++;
        this.projectGeneration++;
        this.pendingNavigations = 0;
        this.multiSelect = false;
        this.selectedPaths?.clear();
        this.selectionAnchor = undefined;
        this.batchStatusValue = "";
        this.batchArcValue = "";
        this.lookupExpanded?.clear();
        this.bibleKind = "";
        this.bibleSubview = "cards";
        this.threadSubview = "foreshadow";
        this.recapExpanded = false;
        this.tabScroll?.clear();
      }
      if (!this.inlineEditingPath) this.render();
    }));
    this.unregisterWords = this.plugin.onWordsChanged((projectPath, words) => this.updateTodayWords(projectPath, words));
    // Esc 取消待确认的拖拽排序，且不写入任何文件。
    this.contentEl.addEventListener?.("keydown", (event) => {
      if (event.key === "Escape" && this.reorderPreview) {
        event.preventDefault();
        this.reorderPreview = undefined;
        this.render();
      }
    });
    this.registerEvent(this.app.workspace.on("file-open", (file) => this.onChapterFileOpen(file)));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.onActiveLeafChange()));
    if (typeof document !== "undefined") {
      this.registerDomEvent(document, "selectionchange", () => this.updateSelectionFooter());
    }
    this.registerEvent(this.app.vault.on("modify", (file) => {
      if (!(file instanceof TFile) || !this.isRelevant(file.path)) return;
      this.noteExcerpts.delete(file.path);
      // H3：只收集路径/旧路径/kind，350ms 去抖后增量刷新；不再每次全量重载。
      this.collectFileChange({ path: file.path, kind: "modify" });
    }));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      const path = file instanceof TFile ? file.path : (file as { path?: string } | undefined)?.path;
      const previous = typeof oldPath === "string" ? oldPath : undefined;
      const relevant = (path && this.isRelevant(path)) || (previous && this.isRelevant(previous));
      if (!relevant) return;
      this.noteExcerpts.clear();
      this.collectFileChange({ ...(path ? { path } : {}), ...(previous ? { oldPath: previous } : {}), kind: "rename" });
    }));
    this.registerEvent(this.app.vault.on("create", (file) => {
      if (!(file instanceof TFile) || !this.isRelevant(file.path)) return;
      this.collectFileChange({ path: file.path, kind: "create" });
    }));
    this.registerEvent(this.app.vault.on("delete", (file) => {
      const path = file instanceof TFile ? file.path : (file as { path?: string } | undefined)?.path;
      if (!path || !this.isRelevant(path)) return;
      this.noteExcerpts.clear();
      this.collectFileChange({ path, kind: "delete" });
    }));
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.syncWidth());
      this.resizeObserver.observe(this.contentEl);
      this.register(() => this.resizeObserver?.disconnect());
    }
    // H4：先画固定几何壳与骨架（有快照时即完整渲染），再等快照水合。
    this.render();
    if (this.closed) return;
    const status = this.plugin.getHydrationStatus?.();
    if (this.plugin.settingsReady && this.plugin.isHydrating?.() === true) {
      // V050-01：冷启动时设置读取可能晚于视图恢复完成；只更新一次偏好，不阻塞 onOpen。
      void this.plugin.settingsReady.then(() => {
        if (this.closed || this.plugin.isHydrating?.() !== true) return;
        if (this.applyStoredViewPrefs()) this.render();
      });
    }
    if (this.plugin.snapshot && this.plugin.currentProject && status === "ready") return;
    if (!this.plugin.snapshot && this.plugin.isHydrating?.() === true) {
      // V050-01：延迟视图恢复会等待 onOpen 结束；这里不能 await 水合（水合要等布局就绪后才开始），
      // 改为后台补一次渲染，让 onOpen 立即返回，layoutReady 与延迟视图都能按时完成。
      void this.plugin.waitForHydration?.().then(() => {
        if (!this.closed && this.contentEl.querySelector(".moxu-shell[data-shell-status='hydrating']")) this.render();
      });
      return;
    }
    await this.refresh();
  }

  /** 同步已保存的视图偏好；返回是否有变化，用于设置晚到时只补一次壳重绘。 */
  private applyStoredViewPrefs(): boolean {
    const prefs = this.plugin.settings?.viewPrefs;
    if (!prefs) return false;
    const density = resolveDensity(prefs.listDensity);
    let companionTab = resolveCompanionTab(prefs.sidebarTab);
    if (this.compact && this.isSidebarView()) companionTab = "write";
    if (density === this.density && companionTab === this.companionTab) return false;
    this.density = density;
    this.companionTab = companionTab;
    return true;
  }

  private isSidebarView(): boolean {
    // Root identity is stable across collapsed docks and popout windows;
    // walking to rightSplit can misclassify a narrow main-area tab group.
    return this.leaf.getRoot() !== this.app.workspace.rootSplit;
  }

  private syncWidth() {
    if (this.closed) return;
    const width = this.contentEl.clientWidth;
    const scrollKey = this.renderedScrollKey ?? this.scrollKey();
    if (width <= 0 && this.renderedScrollKey) {
      // 即使宿主没有再触发 hidden-render，也不能采信接下来被钳制的 0。
      this.preserveCurrentScroll();
      this.scrollRestorePending.add(scrollKey);
      if (this.navigationReturn?.key === scrollKey) this.navigationReturn.armed = true;
    }
    if (width > 0) {
      this.restoreDeferredScroll();
      this.syncDensityWidth(width);
    }
    const next = width > 0 && width < 560;
    // F.4：出场表只渲染当前宽度需要的一套 DOM；跨 700 时重渲染换档（两向都即时生效）。
    if (this.tab === "bible" && this.bibleSubview === "cast" && this.castRenderedNarrow !== undefined
      && this.castRenderedNarrow !== this.castNarrowWidth()) {
      // UI34-02：重渲染会丢掉原焦点，先记下身份，渲染后按同一身份找回（否则落 BODY）。
      const focus = this.castFocusSnapshot();
      this.render();
      this.restoreCastFocus(focus);
      return;
    }
    if (next === this.compact) return;
    this.compact = next;
    // Layout is container-query driven, so a resize must not rebuild the DOM:
    // scroll position, expanded cards and an open inline editor all survive.
    // Only an untouched default tab may still follow the pane.
    if (!this.tabTouched && next && this.isSidebarView() && this.companionTab !== "write") {
      this.companionTab = "write";
      this.render();
    }
  }

  /** C8：容器宽度跨过 430 时不切页、不重建列表，只更新密度属性和控件禁用态。 */
  private syncDensityWidth(width: number): void {
    const narrow = width <= 430;
    const syncKey = `${this.density}:${narrow ? "narrow" : "wide"}`;
    const page = this.contentEl.querySelector<HTMLElement>(".moxu-page");
    if (!page) {
      this.densitySyncKey = syncKey;
      return;
    }
    if (syncKey === this.densitySyncKey) return;
    this.densitySyncKey = syncKey;
    this.renderedDensity = effectiveDensity(this.density, width);
    page.dataset.density = this.renderedDensity;
    page.style.setProperty("--moxu-row-height", `${densityRowHeight(this.renderedDensity)}px`);
    for (const node of this.contentEl.querySelectorAll<HTMLElement>("[data-density]")) {
      if (node.classList.contains("moxu-segment") || node === page) continue;
      node.dataset.density = this.renderedDensity;
    }
    const standardButton = this.contentEl.querySelector<HTMLButtonElement>(".moxu-density [data-density='standard']");
    for (const button of this.contentEl.querySelectorAll<HTMLButtonElement>(".moxu-density [data-density]")) {
      const id = button.dataset.density as Density;
      const active = this.renderedDensity === id;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
      const disabled = narrow && id === "dense";
      if (disabled) {
        // Chrome 禁用当前按钮会立即失焦到 BODY：必须先保存 wasFocused 并迁焦，再设置 disabled。
        const wasFocused = document.activeElement === button;
        if (wasFocused && standardButton && !standardButton.disabled) {
          standardButton.focus({ preventScroll: true });
        }
        button.disabled = true;
        button.setAttribute("aria-disabled", "true");
        button.title = "窄屏下使用标准行高；宽度超过 430px 后可选择紧凑";
      } else {
        button.disabled = false;
        button.removeAttribute("aria-disabled");
        button.title = id === "dense" ? "紧凑（32px）" : id === "comfy" ? "宽松（56px）" : "标准（44px）";
      }
    }
  }

  private refreshTimer?: ReturnType<typeof setTimeout>;
  private run(action: () => Promise<unknown>): void {
    this.plugin.runAction(action);
  }

  private bindSearchInput(input: HTMLInputElement, update: (value: string) => void): void {
    input.addEventListener("compositionstart", () => { input.dataset.moxuComposing = "true"; });
    input.addEventListener("compositionend", () => {
      delete input.dataset.moxuComposing;
      update(input.value);
      this.render();
    });
    input.addEventListener("input", (event) => {
      update(input.value);
      if (isImeComposing(event as InputEvent) || input.dataset.moxuComposing === "true") return;
      this.render();
    });
  }

  private collectFileChange(change: SnapshotFileChange): void {
    this.pendingFileChanges ??= new Map();
    const key = `${change.kind ?? "modify"}|${change.path ?? ""}|${change.oldPath ?? ""}`;
    this.pendingFileChanges.set(key, change);
    this.scheduleRefresh();
  }

  private scheduleRefresh(delay = 350) {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => void this.flushFileChanges(), delay);
  }

  private requeueFileChanges(changes: readonly SnapshotFileChange[]): void {
    this.pendingFileChanges ??= new Map();
    for (const change of changes) {
      this.pendingFileChanges.set(`${change.kind ?? "modify"}|${change.path ?? ""}|${change.oldPath ?? ""}`, change);
    }
  }

  /**
   * V050-02：stale 不再静默丢弃。另一侧视图或全量刷新已推进快照时，本视图按自己的
   * 最后渲染快照补齐一次局部 delta；尚未推进则回填变更稍后重试，绝不整页重绘或丢草稿/焦点。
   */
  private recoverFromStaleRefresh(previous: VaultSnapshot, changes: readonly SnapshotFileChange[]): void {
    const latest = this.plugin.snapshot;
    if (latest && latest !== previous) {
      this.staleRefreshRetries = 0;
      this.project = this.plugin.currentProject;
      this.checks?.updateSnapshot(latest);
      this.applySnapshotDelta(previous, latest, changes);
      return;
    }
    this.requeueFileChanges(changes);
    this.staleRefreshRetries += 1;
    if (this.staleRefreshRetries > 5) {
      this.staleRefreshRetries = 0;
      new Notice("外部修改的增量刷新被并发操作取代，正在重新读取最新内容。");
      void this.refresh(true);
      return;
    }
    this.scheduleRefresh(60);
  }

  /** H3：去抖批次只调用一次增量刷新；回退原因只提示一条。 */
  private async flushFileChanges(): Promise<void> {
    if (this.closed) return;
    this.pendingFileChanges ??= new Map();
    const changes = [...this.pendingFileChanges.values()];
    this.pendingFileChanges.clear();
    if (!changes.length) return;
    if (this.busy || this.incrementalBusy) {
      this.requeueFileChanges(changes);
      this.scheduleRefresh();
      return;
    }
    if (!this.plugin.snapshot || !this.plugin.currentProject) return;
    const previous = this.renderedSnapshot ?? this.plugin.snapshot;
    const incremental = (this.plugin as unknown as {
      refreshSnapshotFromChanges?: (
        changes: readonly SnapshotFileChange[],
      ) => Promise<{
        snapshot?: VaultSnapshot;
        stale?: boolean;
        fallbackReason?: string;
      }>;
    }).refreshSnapshotFromChanges;
    if (typeof incremental !== "function") {
      // 兼容既有轻量测试桩：没有增量入口时保持原静默刷新路径。
      await this.refresh(false);
      return;
    }
    this.incrementalBusy = true;
    try {
      const outcome = await incremental.call(this.plugin, changes);
      if (this.closed) return;
      if (outcome?.stale) {
        this.recoverFromStaleRefresh(previous, changes);
        return;
      }
      this.staleRefreshRetries = 0;
      if (outcome?.fallbackReason) {
        const claim = (this.plugin as unknown as {
          claimFallbackNotice?: (
            reason: string,
            changes: readonly SnapshotFileChange[],
            snapshot?: VaultSnapshot,
          ) => boolean;
        }).claimFallbackNotice;
        // 轻量测试桩没有插件层去重入口时按单视图原路径提示 1 条。
        const shouldNotify = typeof claim === "function"
          ? claim.call(this.plugin, outcome.fallbackReason, changes, outcome.snapshot)
          : true;
        if (shouldNotify) this.notifyRefreshFallback(outcome.fallbackReason);
      }
      const snapshot = outcome?.snapshot ?? this.plugin.snapshot;
      this.project = this.plugin.currentProject;
      if (snapshot) this.checks?.updateSnapshot(snapshot);
      if (snapshot && previous !== snapshot) this.applySnapshotDelta(previous, snapshot, changes);
      else if (snapshot) this.renderedSnapshot = snapshot;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      const reason = error instanceof Error ? error.message : String(error);
      this.notifyRefreshFallback(`incremental-error: ${reason}`);
      const snapshot = await this.plugin.reloadSnapshot().catch(() => undefined);
      if (!this.closed && snapshot) {
        this.project = this.plugin.currentProject;
        this.checks?.updateSnapshot(snapshot);
        this.applySnapshotDelta(previous, snapshot, changes);
      }
    } finally {
      this.incrementalBusy = false;
    }
  }

  private notifyRefreshFallback(reason: string): void {
    const labels: Record<string, string> = {
      "read-error": "变更文件读取失败",
      "vault-signature-mismatch": "读取期间 vault 再次变化",
      "concurrent-refresh": "并发刷新已取消本次增量",
      "project-index-changed": "作品索引发生变化",
      "project-scope-changed": "作品范围发生变化",
      "no-baseline": "尚未建立快照基线",
      "incremental-disabled": "增量刷新已关闭",
      "force-full": "已强制全量刷新",
      "include-bodies-required": "需要正文快照",
    };
    const detail = labels[reason] ?? (reason.startsWith("incremental-error") ? "增量刷新异常" : "未知原因");
    new Notice(`外部修改未能增量同步，已回退全量重载（${detail}：${reason}）。`, 9000);
  }

  /** 页面内容分区渲染（主视图/侧栏/页签共用）；壳与滚动容器由调用方保留。 */
  private paintPageContent(page: HTMLElement, chapters: ChapterRecord[]): void {
    const sidebar = this.isSidebarView();
    if (this.plugin.pluginData.isBlocked) {
      const dataAlert = page.createDiv({ cls: "moxu-banner is-warning moxu-data-blocked-alert", attr: { role: "alert" } });
      dataAlert.createEl("p", { text: "插件数据暂时无法读取；复核标记、设置与忽略项不能保存。请先备份或修复 data.json。Markdown 的查看与编辑不受影响。" });
      dataAlert.createEl("button", { cls: "moxu-button", text: "重新读取" }).addEventListener("click", () => {
        void this.plugin.reloadPluginData().then(() => this.render()).catch((error) => new Notice(error instanceof Error ? error.message : String(error), 10000));
      });
    }
    if (sidebar) {
      if (this.companionTab === "lookup") this.renderLookupPage(page, chapters);
      else if (this.companionTab === "more") this.renderCompanionMore(page);
      else this.renderWrite(page, chapters, true);
    } else if (this.tab === "write") this.renderWrite(page, chapters);
    else if (this.tab === "plan") this.renderPlan(page, chapters);
    else if (this.tab === "bible") this.renderBible(page);
    else if (this.tab === "threads") this.renderThreads(page);
    else this.renderProject(page, chapters);
  }

  /** H3：只重建当前页内容分区，保留页头/页签/页脚与滚动容器。 */
  private rebuildCurrentPage(): boolean {
    const snapshot = this.plugin.snapshot;
    const page = this.contentEl?.querySelector<HTMLElement>(".moxu-main .moxu-page");
    if (!page || !snapshot) return false;
    this.virtualLists ??= new Set();
    this.virtualLists.clear();
    this.changeResultsHost = undefined;
    this.planListHandle = undefined;
    this.bibleListHandle = undefined;
    this.changeListHandle = undefined;
    page.empty();
    this.paintPageContent(page, sortChapters(snapshot.chapters));
    return true;
  }

  private snapshotRecordsDiffer(previous: unknown, next: unknown): boolean {
    if (previous === next) return false;
    if (!previous || !next || typeof previous !== "object" || typeof next !== "object") return true;
    const left = previous as Record<string, unknown>;
    const right = next as Record<string, unknown>;
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    for (const key of keys) {
      if (JSON.stringify(left[key]) !== JSON.stringify(right[key])) return true;
    }
    return false;
  }

  private computeSnapshotDelta(
    previous: VaultSnapshot,
    next: VaultSnapshot,
    changes: readonly SnapshotFileChange[],
  ): SnapshotDelta {
    const delta: SnapshotDelta = {
      any: false,
      changedPaths: new Set<string>(),
      addedPaths: new Set<string>(),
      removedPaths: new Set<string>(),
      chaptersChanged: false,
      entitiesChanged: false,
      threadsChanged: false,
      changesChanged: false,
      arcsChanged: false,
      invalidChanged: false,
      projectChanged: false,
      chapterStructureChanged: false,
      entitiesStructureChanged: false,
    };
    const diffBucket = (
      oldList: ReadonlyArray<{ path: string }>,
      newList: ReadonlyArray<{ path: string }>,
    ): { changed: boolean; added: number; removed: number; changedPaths: Set<string> } => {
      const oldMap = new Map(oldList.map((item) => [item.path, item]));
      const newMap = new Map(newList.map((item) => [item.path, item]));
      let added = 0;
      let removed = 0;
      let changed = false;
      const changedPaths = new Set<string>();
      for (const [path, record] of newMap) {
        const before = oldMap.get(path);
        if (!before) {
          added += 1;
          changed = true;
          changedPaths.add(path);
          delta.addedPaths.add(path);
          continue;
        }
        if (this.snapshotRecordsDiffer(before, record)) {
          changed = true;
          changedPaths.add(path);
        }
      }
      for (const path of oldMap.keys()) {
        if (!newMap.has(path)) {
          removed += 1;
          changed = true;
          changedPaths.add(path);
          delta.removedPaths.add(path);
        }
      }
      for (const path of changedPaths) delta.changedPaths.add(path);
      return { changed, added, removed, changedPaths };
    };

    const chapterDiff = diffBucket(previous.chapters, next.chapters);
    delta.chaptersChanged = chapterDiff.changed;
    if (chapterDiff.changed) {
      const oldByPath = new Map(previous.chapters.map((item) => [item.path, item]));
      const newByPath = new Map(next.chapters.map((item) => [item.path, item]));
      const oldOrder = sortChapters(previous.chapters).map((item) => item.path);
      const newOrder = sortChapters(next.chapters).map((item) => item.path);
      const orderChanged = oldOrder.length !== newOrder.length
        || oldOrder.some((path, index) => path !== newOrder[index]);
      let groupChanged = false;
      for (const [path, record] of newByPath) {
        const before = oldByPath.get(path);
        if (!before || before.order !== record.order || before.arc !== record.arc) {
          groupChanged = true;
          break;
        }
      }
      delta.chapterStructureChanged = chapterDiff.added > 0 || chapterDiff.removed > 0 || orderChanged || groupChanged;
    }
    const entityDiff = diffBucket(previous.entities, next.entities);
    delta.entitiesChanged = entityDiff.changed;
    if (entityDiff.changed) {
      const oldByPath = new Map(previous.entities.map((item) => [item.path, item]));
      let kindChanged = entityDiff.added > 0 || entityDiff.removed > 0;
      if (!kindChanged) {
        for (const record of next.entities) {
          const before = oldByPath.get(record.path);
          if (before && before.kind !== record.kind) { kindChanged = true; break; }
        }
      }
      delta.entitiesStructureChanged = kindChanged;
    }
    delta.threadsChanged = diffBucket(previous.threads, next.threads).changed;
    delta.changesChanged = diffBucket(previous.changes, next.changes).changed;
    delta.arcsChanged = diffBucket(previous.arcs, next.arcs).changed;
    delta.invalidChanged = this.snapshotRecordsDiffer(previous.invalid, next.invalid);
    delta.projectChanged = this.snapshotRecordsDiffer(
      { ...previous.project, contentSha256: undefined, metadataSha256: undefined },
      { ...next.project, contentSha256: undefined, metadataSha256: undefined },
    );
    for (const change of changes) {
      for (const path of [change.path, change.oldPath]) {
        if (path) delta.changedPaths.add(path);
      }
    }
    delta.any = delta.chaptersChanged || delta.entitiesChanged || delta.threadsChanged
      || delta.changesChanged || delta.arcsChanged || delta.invalidChanged || delta.projectChanged
      || delta.changedPaths.size > 0;
    return delta;
  }

  /** H3：刷新后按 keyed 更新页头/页签与当前页；不重建壳，不闪骨架。 */
  private applySnapshotDelta(
    previous: VaultSnapshot,
    next: VaultSnapshot,
    changes: readonly SnapshotFileChange[],
  ): void {
    const delta = this.computeSnapshotDelta(previous, next, changes);
    if (!delta.any) {
      this.renderedSnapshot = next;
      return;
    }
    const project = this.plugin.currentProject;
    if (!project) return;
    this.project = project;
    const root = this.contentEl;
    if (!root?.querySelector?.(".moxu-shell")) {
      this.render();
      return;
    }
    if (root.querySelector(".moxu-shell[data-shell-status='hydrating']")) {
      this.render();
      return;
    }
    this.patchHeaderAndTabs(next, project, delta);
    // 行内章纲草稿或拖拽预览期间不改内容区，只更新快照与页头；关闭后下次渲染自然带新数据。
    if (this.inlineEditingPath || this.reorderPreview) {
      this.renderedSnapshot = next;
      return;
    }
    const focus = this.captureFocus();
    const rowFocus = this.captureRowFocus();
    const scroller = root.querySelector<HTMLElement>(".moxu-main");
    const scrollTop = scroller?.scrollTop;
    try {
      const patched = this.patchCurrentPage(next, delta);
      if (!patched) this.rebuildCurrentPage();
    } catch (error) {
      console.warn("Moxu: keyed 局部更新失败，改为重建当前页内容区", error);
      this.rebuildCurrentPage();
    }
    if (scroller?.isConnected && scrollTop !== undefined) scroller.scrollTop = scrollTop;
    this.restoreFocus(focus);
    if (!this.navigationReturn) this.restoreRowFocus(rowFocus);
    this.syncVirtualLists(this.contentEl.querySelector<HTMLElement>(".moxu-main"));
    this.renderedSnapshot = next;
  }

  private patchHeaderAndTabs(snapshot: VaultSnapshot, project: ProjectRecord, delta: SnapshotDelta): void {
    const root = this.contentEl;
    const header = root.querySelector<HTMLElement>(".moxu-header");
    if (!header) return;
    const chapters = sortChapters(snapshot.chapters);
    const book = projectProgress(chapters, project);
    const targetValue = book.wordTarget
      ? `${book.actual.toLocaleString()} / ${book.wordTarget.toLocaleString()} 字`
      : `${book.actual.toLocaleString()} 字`;
    const select = header.querySelector<HTMLSelectElement>(".moxu-project-select");
    if (select && (delta.projectChanged || select.value !== project.path)) {
      const options = this.plugin.projects.length ? this.plugin.projects : [project];
      const signature = options.map((item) => `${item.path}:${item.title}`).join("|");
      if (select.dataset.moxuProjectSignature !== signature) {
        select.replaceChildren();
        for (const item of options) {
          const option = document.createElement("option");
          option.textContent = item.title;
          option.value = item.path;
          if (item.path === project.path) option.selected = true;
          select.append(option);
        }
        select.dataset.moxuProjectSignature = signature;
      }
      select.value = project.path;
    }
    const bookStat = header.querySelector<HTMLElement>(".moxu-book-stat");
    const bookValue = bookStat?.querySelector<HTMLElement>(".moxu-stat-value");
    if (bookValue) {
      bookValue.textContent = targetValue;
      bookValue.setAttribute(
        "title",
        book.wordTarget
          ? `作品索引的 wordTarget：${book.wordTarget.toLocaleString()} 字，只读展示`
          : "作品尚未设置全书目标；点击“作品设置”可填写目标字数。",
      );
    }
    if (bookStat) this.syncBookProgressBar(bookStat, book);
    const todayWords = this.plugin.todayWords(project.path);
    const daily = dailyGoalProgress(project.dailyGoal, todayWords);
    this.updateTodayWords(project.path, todayWords);
    const compact = header.querySelector<HTMLElement>(".moxu-compact-stats");
    if (compact) {
      const compactBook = compact.querySelector<HTMLElement>(".moxu-compact-book");
      const compactBookValue = compactBook?.querySelector<HTMLElement>(".moxu-stat-value");
      if (compactBookValue) compactBookValue.textContent = targetValue;
      if (compactBook) this.syncBookProgressBar(compactBook, book, "moxu-compact-book-progress");
      if (!daily) {
        compact.querySelector(".moxu-compact-today-group")?.remove();
        compact.querySelectorAll(".moxu-today-text, .moxu-compact-sep").forEach((node) => node.remove());
      }
      if (daily && !compact.querySelector(".moxu-today-text")) {
        const todayGroup = compact.createSpan({ cls: "moxu-compact-today-group" });
        todayGroup.createSpan({ cls: "moxu-compact-sep", text: "·", attr: { "aria-hidden": "true" } });
        const compactToday = todayGroup.createSpan({
          cls: "moxu-today-text",
          text: daily.met ? "今日已达标" : `今日 ${daily.todayWords}/${daily.dailyGoal}`,
        });
        this.applyTodayStatsNote(compactToday);
      }
    }
    if (daily && !header.querySelector(".moxu-header-today")) {
      const titleGroup = header.querySelector<HTMLElement>(".moxu-title-group");
      if (titleGroup) {
        const todayStat = titleGroup.createSpan({
          cls: "moxu-header-today moxu-goal-today",
          text: daily.met
            ? `今日 ${daily.todayWords.toLocaleString()} / ${daily.dailyGoal.toLocaleString()} · 今日已达标`
            : `今日 ${daily.todayWords.toLocaleString()} / ${daily.dailyGoal.toLocaleString()}`,
        });
        this.applyTodayStatsNote(todayStat);
      }
    } else if (!daily) {
      header.querySelector(".moxu-header-today")?.remove();
    }
    if (!this.isSidebarView()) {
      const nav = root.querySelector<HTMLElement>(".moxu-tabs");
      if (nav) {
        const threadCount = snapshot.threads.length + snapshot.changes.length;
        const counts: Partial<Record<Tab, string>> = {
          plan: chapters.length ? `${chapters.length} 章` : undefined,
          bible: snapshot.entities.length ? `${snapshot.entities.length} 条` : undefined,
          threads: threadCount ? `${threadCount} 条` : undefined,
        };
        for (const id of TOOL_TABS) {
          const button = nav.querySelector<HTMLElement>(`.moxu-tab[data-tab="${id}"]`);
          if (!button) continue;
          const meta = TAB_META[id];
          const count = counts[id];
          button.setAttribute("aria-label", count !== undefined ? `${meta.label}，${count}` : meta.label);
          let badge = button.querySelector<HTMLElement>(".moxu-count");
          if (count === undefined) {
            badge?.remove();
          } else if (!badge) {
            badge = document.createElement("span");
            badge.className = "moxu-count";
            badge.setAttribute("aria-hidden", "true");
            badge.textContent = count;
            button.append(badge);
          } else {
            badge.textContent = count;
          }
        }
      }
    }
  }

  private syncBookProgressBar(
    host: HTMLElement,
    book: { actual: number; wordTarget?: number },
    extraClass?: string,
  ): void {
    let bar = host.querySelector<HTMLElement>(".moxu-book-progress");
    if (book.wordTarget) {
      if (!bar) {
        bar = host.createDiv({
          cls: `moxu-progress moxu-book-progress${extraClass ? ` ${extraClass}` : ""}`,
        });
        bar.createSpan({ cls: "moxu-progress-fill" });
      }
      bar.setAttribute("role", "progressbar");
      bar.setAttribute("aria-label", "全书目标进度");
      bar.setAttribute("aria-valuemin", "0");
      bar.setAttribute("aria-valuemax", String(book.wordTarget));
      bar.setAttribute("aria-valuenow", String(Math.min(book.actual, book.wordTarget)));
      bar.setAttribute("aria-valuetext", `${Math.round(book.actual / book.wordTarget * 100)}%`);
      const fill = bar.querySelector<HTMLElement>(".moxu-progress-fill");
      if (fill) fill.style.width = `${Math.min(100, Math.round(book.actual / book.wordTarget * 100))}%`;
    } else {
      bar?.remove();
    }
  }

  private patchCurrentPage(next: VaultSnapshot, delta: SnapshotDelta): boolean {
    if (this.isSidebarView()) return this.rebuildCurrentPage();
    if (this.tab === "plan") return this.patchPlanPage(next, delta);
    if (this.tab === "bible") return this.patchBiblePage(next, delta);
    if (this.tab === "threads") {
      if (this.threadSubview === "checks") return true;
      if (this.threadSubview === "changes") return this.patchChangesPage(next, delta);
      return this.rebuildCurrentPage();
    }
    if (this.tab === "write") {
      const activeAffected = this.currentChapter(sortChapters(next.chapters));
      if (!delta.chaptersChanged && !delta.entitiesChanged && !delta.threadsChanged && !delta.changesChanged && !delta.projectChanged) return true;
      void activeAffected;
      return this.rebuildCurrentPage();
    }
    if (delta.chaptersChanged || delta.arcsChanged || delta.projectChanged || delta.threadsChanged || delta.entitiesChanged || delta.changesChanged) {
      return this.rebuildCurrentPage();
    }
    return true;
  }

  private patchPlanPage(next: VaultSnapshot, delta: SnapshotDelta): boolean {
    if (!delta.chaptersChanged && !delta.arcsChanged && !delta.projectChanged) return true;
    const handle = this.planListHandle;
    if (!handle || !handle.listColumn?.isConnected) return false;
    const chapters = sortChapters(next.chapters);
    const buckets = this.buildPlanGroupBuckets(next.arcs, chapters, filterOutlineChapters(chapters, this.outlineQuery, this.outlineArcFilter));
    const filtered = filterOutlineChapters(chapters, this.outlineQuery, this.outlineArcFilter);
    const filterActive = !!this.outlineQuery.trim() || !!this.outlineArcFilter;
    const visibleGroupKeys = buckets.groups
      .filter((group) => !(filterActive && group.arcPath !== this.outlineArcFilter))
      .filter((group) => !(group.key === "" && !group.chapters.length && next.arcs.length))
      .map((group) => group.key)
      .sort()
      .join("|");
    if (delta.chapterStructureChanged || delta.arcsChanged || delta.projectChanged
      || (filterActive && delta.chaptersChanged) || !filtered.length
      || visibleGroupKeys !== handle.groupKeys) {
      return false;
    }
    const visiblePaths = filtered.map((chapter) => chapter.path);
    for (const [key, groupHandle] of handle.groups) {
      const bucket = buckets.groupsByKey.get(key);
      const items = bucket?.chapters ?? [];
      const summary = groupHandle.section.querySelector<HTMLElement>("summary");
      const muted = summary?.querySelector<HTMLElement>(".moxu-muted");
      if (muted) muted.textContent = this.planGroupSummaryText(buckets.subtotals.get(key));
      if (!groupHandle.list) continue;
      groupHandle.list.setRenderer((chapter) => this.buildPlanRow(chapter, chapters, visiblePaths));
      groupHandle.list.updateItems(items, { changedKeys: delta.changedPaths });
    }
    const selected = this.selectedChapterForDetail(chapters);
    const details = this.contentEl.querySelectorAll<HTMLElement>(".moxu-plan-detail");
    for (const detail of details) {
      if (!selected) continue;
      detail.empty();
      detail.classList.remove("is-placeholder");
      this.renderPlanDetail(detail, selected, chapters);
    }
    return true;
  }

  private planGroupSummaryText(subtotal: ReturnType<typeof arcWordSubtotals>[number] | undefined): string {
    return subtotal
      ? `${subtotal.chapterCount} 章 · ${subtotal.actual.toLocaleString()} / ${subtotal.planned > 0 ? subtotal.planned.toLocaleString() : "未设目标"}${subtotal.unplannedChapters ? ` · ${subtotal.unplannedChapters} 章未设目标` : ""}`
      : "0 章";
  }

  private buildPlanGroupBuckets(
    arcs: VaultSnapshot["arcs"],
    chapters: ChapterRecord[],
    filtered: ChapterRecord[],
  ) {
    const groups: Array<{ key: string; title: string; arcPath?: string; chapters: ChapterRecord[] }> = [];
    const subtotals = new Map(arcWordSubtotals(chapters, arcs).map((row) => [row.arcPath ?? "", row]));
    for (const arc of arcs) {
      groups.push({ key: arc.path, title: arc.title, arcPath: arc.path, chapters: [] });
    }
    groups.push({ key: "", title: "未分卷", chapters: [] });
    const groupsByKey = new Map(groups.map((group) => [group.key, group]));
    for (const chapter of filtered) {
      const key = chapter.arc && groupsByKey.has(chapter.arc) ? chapter.arc : "";
      groupsByKey.get(key)?.chapters.push(chapter);
    }
    return { groups, groupsByKey, subtotals };
  }

  private patchChangesPage(next: VaultSnapshot, delta: SnapshotDelta): boolean {
    if (!(delta.changesChanged || delta.chaptersChanged || delta.entitiesChanged || delta.arcsChanged || delta.invalidChanged)) return true;
    const host = this.changeResultsHost;
    if (!host || !host.isConnected) return false;
    const chapters = sortChapters(next.chapters);
    const handle = this.changeListHandle;
    const hasFilter = !!this.changeQuery.trim() || !!this.changeField || this.changeStatus !== "all" || !!this.changeCharacter;
    const { hasSearch, changes } = this.collectChangeResults(chapters);
    if (!handle || !handle.list.isConnected() || hasFilter || hasSearch || delta.invalidChanged) {
      this.paintChangeResults(host, chapters);
      return true;
    }
    const visible = changes.slice(0, this.changeShown);
    if (changes.length !== handle.changesTotal || handle.visible.length !== visible.length
      || handle.visible.some((change, index) => change.path !== visible[index]?.path)) {
      this.paintChangeResults(host, chapters);
      return true;
    }
    const changesByPath = new Map(next.changes.map((change) => [change.path, change]));
    handle.list.setRenderer((change) => this.buildChangeCard(change, false, [], changesByPath));
    handle.list.updateItems(visible, {
      changedKeys: delta.changedPaths,
      rerenderAll: delta.chaptersChanged || delta.entitiesChanged || delta.arcsChanged,
    });
    handle.visible = visible;
    return true;
  }

  private patchBiblePage(next: VaultSnapshot, delta: SnapshotDelta): boolean {
    if (!(delta.entitiesChanged || delta.chaptersChanged || delta.changesChanged || delta.arcsChanged)) return true;
    if (this.bibleSubview !== "cards" || delta.entitiesStructureChanged) return false;
    const handle = this.bibleListHandle;
    if (!handle || !handle.list.isConnected() || !handle.detail?.isConnected) return false;
    const changedEntityPaths = [...delta.changedPaths];
    const nonCharacterChanged = next.entities.some((entity) => entity.kind !== "character" && changedEntityPaths.includes(entity.path));
    if (nonCharacterChanged) return false;
    const query = this.bibleFilter.trim().toLocaleLowerCase();
    const filtered = next.entities.filter((entity) => {
      if (this.bibleKind && entity.kind !== this.bibleKind) return false;
      if (!query) return true;
      return [entity.title, entity.summary, entity.state, entity.desire, entity.fear, entity.boundary, entity.rule, entity.limit, entity.cost, ...(entity.aliases ?? [])]
        .filter(Boolean).join(" ").toLocaleLowerCase().includes(query);
    });
    const characters = filtered.filter((entity) => entity.kind === "character");
    if (!characters.length) return false;
    const chapters = this.latestChapters();
    const matrix = buildCastMatrix(chapters, characters, next.arcs);
    const rowByPath = new Map(matrix.rows.map((row) => [row.characterPath, row]));
    const sorted = [...characters].sort((a, b) => {
      if (this.bibleSort === "name") return a.title.localeCompare(b.title, "zh-CN");
      if (this.bibleSort === "modified") return b.mtime - a.mtime;
      return (rowByPath.get(b.path)?.appearanceCount ?? 0) - (rowByPath.get(a.path)?.appearanceCount ?? 0);
    });
    const selectedPath = this.selectedBiblePath && characters.some((entity) => entity.path === this.selectedBiblePath)
      ? this.selectedBiblePath
      : sorted[0]?.path;
    handle.list.setRenderer((entity) => this.buildBibleRow(entity, selectedPath, rowByPath, next));
    handle.list.updateItems(sorted, {
      changedKeys: delta.changedPaths,
      rerenderAll: delta.chaptersChanged || delta.changesChanged || delta.arcsChanged,
    });
    const selected = sorted.find((entity) => entity.path === selectedPath);
    if (!selected) return false;
    if (selected.path !== handle.selectedPath || delta.chaptersChanged || delta.changesChanged || delta.arcsChanged
      || delta.changedPaths.has(selected.path)) {
      handle.detail.empty();
      this.renderCharacterDetail(handle.detail, selected, next, rowByPath);
    }
    this.bibleListHandle = { list: handle.list, detail: handle.detail, selectedPath };
    return true;
  }

  /** H4：冷启动固定几何壳 + 静态骨架；不显示 0/0、0 章、未设目标或欢迎假空态。 */
  private renderHydratingShell(root: HTMLElement): void {
    const sidebar = this.isSidebarView();
    this.contentEl.toggleClass("moxu-view-sidebar", sidebar);
    const width = root.clientWidth || this.contentWidth();
    this.renderedDensity = effectiveDensity(this.density, width);
    root.setAttribute("aria-busy", "true");
    root.dataset.status = "hydrating";
    root.setAttribute("aria-label", "墨序写作台");
    const shell = root.createDiv({
      cls: "moxu-shell",
      attr: { "data-shell-status": "hydrating", "data-status": "hydrating", "aria-busy": "true" },
    });
    if (this.contentEl.classList.contains("is-writing-mode")) {
      const exit = shell.createDiv({ cls: "moxu-exit-bar" });
      const button = exit.createEl("button", {
        cls: "moxu-link",
        text: "退出写作模式 · Esc",
        attr: { "aria-keyshortcuts": "Escape" },
      });
      button.addEventListener("click", () => this.plugin.exitWritingMode());
    }
    const header = shell.createEl("header", { cls: "moxu-header" });
    const titleRow = header.createDiv({ cls: "moxu-title-row" });
    const titleGroup = titleRow.createDiv({ cls: "moxu-title-group" });
    titleGroup.append(icon("book", 18));
    const hint = this.plugin.hydrationProjectHint?.() ?? {
      title: this.plugin.currentProject?.title
        ?? this.plugin.settings?.activeProject?.split("/").pop()?.replace(/\.md$/i, ""),
    };
    const select = titleGroup.createEl("select", { cls: "moxu-project-select", attr: { "aria-label": "切换作品" } });
    select.createEl("option", { text: hint?.title || "正在读取作品…", value: hint?.path ?? "" });
    select.disabled = true;
    const bookStat = titleGroup.createDiv({ cls: "moxu-book-stat" });
    bookStat.createSpan({ cls: "moxu-stat-label", text: "全书" });
    bookStat.createSpan({ cls: "moxu-stat-value moxu-skeleton-stat", attr: { "aria-hidden": "true" } });
    const actions = titleRow.createDiv({ cls: "moxu-header-actions" });
    if (sidebar) this.iconButton(actions, "layout", "在主区域打开完整工作台", () => void this.plugin.activateView());
    if (!sidebar) {
      const writing = actions.createEl("button", { cls: "moxu-button moxu-writing-button", attr: { disabled: "true" } });
      writing.append(icon("pen", 14));
      writing.createSpan({ text: "写作模式" });
    }
    this.iconButton(actions, "refresh", "刷新", () => void this.refresh(true, true));
    this.iconButton(actions, "more-horizontal", "作品与更多操作", () => undefined);
    header.createDiv({ cls: "moxu-compact-stats" });
    const nav = shell.createEl("nav", {
      cls: `moxu-tabs ${sidebar ? "is-companion-tabs" : ""}`,
      attr: { role: "tablist", "aria-label": sidebar ? "写作伴侣区域" : "写作台视图" },
    });
    if (sidebar) {
      this.renderCompanionNav(nav);
    } else {
      for (const id of TOOL_TABS) {
        this.renderTabButton(nav, id, this.tab === id, undefined, () => {
          this.preserveCurrentScroll?.();
          if (id !== this.tab) this.clearNavigationReturn();
          this.tab = id;
          this.tabTouched = true;
          this.lookup = "";
          this.render();
        });
      }
      this.bindRoving(nav, "data-tab");
    }
    const content = shell.createEl("main", { cls: "moxu-main" });
    const listPage = !sidebar && this.tab !== "write";
    const page = content.createDiv({
      cls: `moxu-page ${sidebar ? "is-companion-page" : ""} ${listPage ? "is-list-page" : ""}`,
      attr: {
        "data-density": this.renderedDensity,
        style: `--moxu-row-height:${densityRowHeight(this.renderedDensity)}px`,
        ...(sidebar ? {} : { id: `moxu-panel-${this.tab}`, role: "tabpanel", "aria-labelledby": `moxu-tab-${this.tab}` }),
      },
    });
    page.createEl("p", {
      cls: "moxu-skeleton-status",
      text: "正在读取作品数据…",
      attr: { role: "status", "aria-live": "polite" },
    });
    const skeleton = page.createDiv({
      cls: "moxu-skeleton moxu-skeleton-list",
      attr: { "aria-hidden": "true", role: "presentation", tabindex: "-1" },
    });
    const rowHeight = densityRowHeight(this.renderedDensity);
    skeleton.style.setProperty("--moxu-skeleton-row-height", `${rowHeight}px`);
    skeleton.setAttribute("data-skeleton-rows", "10");
    for (let index = 0; index < 10; index += 1) {
      const row = skeleton.createDiv({
        cls: "moxu-skeleton-row",
        attr: { "data-skeleton-row": String(index + 1), "data-density": this.renderedDensity },
      });
      const bar = row.createDiv({ cls: "moxu-skeleton-bar" });
      bar.style.setProperty("--moxu-skeleton-bar-width", `${index % 3 === 0 ? 42 : index % 3 === 1 ? 64 : 52}%`);
    }
    shell.createEl("footer", { cls: "moxu-footer" });
  }

  private renderHydrationError(root: HTMLElement, message: string): void {
    root.dataset.status = "error";
    const wrap = root.createDiv({ cls: "moxu-empty moxu-hydration-error" });
    wrap.append(icon("alert-triangle", 24));
    wrap.createEl("h2", { text: "暂时无法读取作品" });
    wrap.createEl("p", { text: `快照读取失败：${message}` });
    wrap.createEl("button", { cls: "moxu-button", text: "重新读取" }).addEventListener("click", () => {
      const plugin = this.plugin as unknown as { initializeProjects?: () => Promise<void> };
      if (typeof plugin.initializeProjects === "function") {
        void plugin.initializeProjects().then(() => { if (!this.closed) this.render(); }).catch((error) => this.renderError(error));
      } else {
        void this.refresh();
      }
    });
  }

  private isRelevant(path: string): boolean {
    const p = this.plugin.currentProject;
    if (!p) return false;
    const inside = (folder: string) => folder === "" || path.startsWith(`${folder.replace(/\/$/, "")}/`);
    return path === p.path || inside(p.folder) || inside(p.chapterFolder);
  }

  private isChapter(path: string): boolean {
    return this.plugin.snapshot?.chapters.some((c) => c.path === path) ?? false;
  }

  private onChapterFileOpen(file: { path: string } | null): void {
    if (!file || !this.isChapter(file.path)) return;
    if (this.pendingNavigations > 0 && file.path !== this.focusChapterPath) return;
    if (this.navigationReturn?.key === "main:threads:checks" && this.navigationReturn.targetPath === file.path) {
      // 从核对结果跳到来源章时，不得把原“仅本章”扫描会话切到目标章。
      return;
    }
    if (this.navigationReturn?.key === "main:threads:checks") this.clearNavigationReturn();
    this.focusChapterPath = file.path;
    this.confirmedChapterPath = file.path;
    if (this.tab === "write" || (this.isSidebarView() && this.companionTab === "write")) this.render();
    else this.markActiveChapter(file.path);
  }

  private refreshAgain = false;

  async refresh(render = true, revalidateReads = false) {
    if (this.busy) {
      this.refreshAgain = true;
      return;
    }
    this.busy = true;
    try {
      do {
        this.refreshAgain = false;
        // P3-01：用户主动刷新（页头“刷新”/重试）绕过 stat 复用并重新校验可读性；
        // 外部修改事件与静默刷新仍走既有增量/stat 复用快路径。
        const snapshot = await this.plugin.reloadSnapshot(false, revalidateReads);
        this.project = this.plugin.currentProject;
        if (snapshot) this.checks?.updateSnapshot(snapshot);
        if (render) this.render();
      } while (this.refreshAgain);
    } catch (error) {
      this.renderError(error);
    } finally {
      this.busy = false;
    }
  }

  private renderError(error: unknown) {
    const root = this.contentEl;
    root.empty();
    const wrap = root.createDiv({ cls: "moxu-empty" });
    wrap.append(icon("alert-triangle", 24));
    wrap.createEl("h2", { text: "暂时无法读取作品" });
    wrap.createEl("p", { text: error instanceof Error ? error.message : String(error) });
    const retry = wrap.createEl("button", { text: "重新读取" });
    retry.addEventListener("click", () => void this.refresh(true, true));
  }

  private bindRoving(container: HTMLElement, dataKey: string) {
    container.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      const tabs = Array.from(container.querySelectorAll<HTMLElement>(`[${dataKey}]`));
      if (!tabs.length) return;
      const current = tabs.indexOf(document.activeElement as HTMLElement);
      if (current < 0) return;
      event.preventDefault();
      const next = event.key === "Home" ? 0
        : event.key === "End" ? tabs.length - 1
          : event.key === "ArrowLeft" ? (current <= 0 ? tabs.length - 1 : current - 1)
            : (current + 1) % tabs.length;
      const key = tabs[next].getAttribute(dataKey);
      tabs[next].click();
      queueMicrotask(() => this.contentEl.querySelector<HTMLElement>(`[${dataKey}="${key}"]`)?.focus());
    });
  }

  /** 分段/子视图切换触发重绘后，把焦点还给新渲染的同身份按钮，避免落 BODY。 */
  private renderKeepingSegmentFocus(selector: string): void {
    const active = document.activeElement;
    const hadFocus = active instanceof HTMLElement && this.contentEl.contains(active);
    this.render();
    if (!hadFocus) return;
    const target = this.contentEl.querySelector<HTMLElement>(selector);
    if (!target || (target instanceof HTMLButtonElement && target.disabled)) return;
    target.focus({ preventScroll: true });
  }

  private renderTabButton(
    nav: HTMLElement,
    id: Tab,
    active: boolean,
    count: string | undefined,
    onSelect: () => void,
  ) {
    const meta = TAB_META[id];
    const button = nav.createEl("button", {
      cls: `moxu-tab ${active ? "is-active" : ""}`,
      attr: {
        role: "tab",
        "aria-selected": active ? "true" : "false",
        id: `moxu-tab-${id}`,
        "aria-controls": `moxu-panel-${id}`,
        "aria-label": `${meta.label}${count !== undefined ? `，${count}` : ""}`,
        "data-tab": id,
        tabindex: active ? "0" : "-1",
        title: meta.label,
      },
    });
    button.append(icon(meta.icon, 14));
    button.createSpan({ cls: "moxu-tab-label", text: meta.label });
    if (count !== undefined) button.createSpan({ cls: "moxu-count", text: count, attr: { "aria-hidden": "true" } });
    button.addEventListener("click", onSelect);
  }

  /** 侧栏三分段：本章 / 资料 / 更多，一个 28px 控件而不是第二套导航。 */
  private renderCompanionNav(nav: HTMLElement) {
    const segmented = nav.createDiv({ cls: "moxu-segmented moxu-companion-segmented", attr: { role: "tablist", "aria-label": "写作伴侣" } });
    const tabs: Array<{ id: CompanionTab; label: string }> = [
      { id: "write", label: "本章" },
      { id: "lookup", label: "资料" },
      { id: "more", label: "更多" },
    ];
    for (const item of tabs) {
      const active = this.companionTab === item.id;
      const button = segmented.createEl("button", {
        cls: `moxu-segment ${active ? "is-active" : ""}`,
        text: item.label,
        attr: {
          role: "tab",
          "aria-selected": active ? "true" : "false",
          "data-tab": item.id,
          tabindex: active ? "0" : "-1",
        },
      });
      button.addEventListener("click", () => {
        const selection = companionTabSelection(item.id);
        this.companionTab = selection.tab;
        this.companionTool = selection.tool;
        this.renderKeepingSegmentFocus(`.moxu-companion-segmented [data-tab="${item.id}"]`);
      });
    }
    this.bindRoving(segmented, "data-tab");
  }

  /** 侧栏“更多”：5 个主区直达 + 低频高级 + 全局动作。 */
  private renderCompanionMore(parent: HTMLElement) {
    const intro = parent.createDiv({ cls: "moxu-companion-more" });
    if (this.companionTool) {
      intro.createEl("button", { cls: "moxu-link", text: "← 返回工具列表" }).addEventListener("click", () => {
        const selection = companionBack(this.companionTab, this.companionTool);
        this.companionTab = selection.tab;
        this.companionTool = selection.tool;
        this.render();
      });
      if (this.companionTool === "knowledge") this.renderKnowledge(intro);
      return;
    }
    intro.createEl("p", { cls: "moxu-muted", text: "页内直达：点击后在主区域打开同一份工作台，不新建实例。" });
    // S-14：侧栏更多不再重复“在主区域打开完整工作台”，由页头图标承担。
    const grid = intro.createDiv({ cls: "moxu-companion-pages" });
    for (const id of TOOL_TABS) {
      const meta = TAB_META[id];
      const button = grid.createEl("button", { cls: "moxu-companion-tool" });
      button.append(icon(meta.icon, 18));
      button.createSpan({ text: meta.label });
      button.addEventListener("click", () => void this.plugin.activateView().then((leaf) => {
        if (leaf.view instanceof MoxuView) leaf.view.showPage(id);
      }));
    }
    const advanced = intro.createEl("details", { cls: "moxu-companion-advanced" });
    advanced.createEl("summary", { text: "高级（低频）" });
    this.lazyNativeDetails(advanced, false, (body) => {
      const advancedActions = body.createDiv({ cls: "moxu-companion-actions" });
      advancedActions.createEl("button", { cls: "moxu-button", text: "知识库" }).addEventListener("click", () => {
        this.companionTool = "knowledge";
        this.render();
      });
      advancedActions.createEl("button", { cls: "moxu-button", text: "规则与回放" }).addEventListener("click", () => void this.plugin.editKnowledgeRules());
      advancedActions.createEl("button", { cls: "moxu-button", text: "Agent 契约" }).addEventListener("click", () => void this.plugin.generateKnowledgeAgents());
      advancedActions.createEl("button", { cls: "moxu-button", text: "安装 Trae 规则" }).addEventListener("click", () => void this.plugin.installKnowledgeTraeRule());
    });

    const actions = intro.createDiv({ cls: "moxu-companion-actions" });
    actions.createEl("button", { cls: "moxu-button", text: "写作模式" }).addEventListener("click", () => void this.plugin.toggleWritingMode());
    actions.createEl("button", { cls: "moxu-button", text: "排版…" }).addEventListener("click", () => void this.plugin.openReadingLayout());
    if (this.plugin.currentProject) {
      actions.createEl("button", { cls: "moxu-button", text: "作品设置" }).addEventListener("click", () => void this.plugin.editProject(this.plugin.currentProject!));
    }
  }

  /** 活动正文是否有选区；只用于页脚与状态栏提示，不写任何文件。 */
  private selectionWords(): number {
    const leaf = this.app.workspace.getMostRecentLeaf(this.app.workspace.rootSplit);
    const view = leaf?.view as unknown as { file?: { path: string }; editor?: { getSelection(): string } } | undefined;
    const file = view?.file;
    if (!file || !this.plugin.projectForPath(file.path)) return 0;
    const selection = view?.editor?.getSelection() ?? "";
    return selection.replace(/\s/g, "").length;
  }

  render() {
    // Rebuilding while the inline outline editor is dirty would silently drop
    // the textarea. Navigation and external refreshes must go through its guard.
    if (!this.canLeaveCurrentChapter()) return;
    const root = this.contentEl;
    // 兼容既有测试中 Object.create(MoxuView.prototype) 的轻量视图桩。
    this.tabScroll ??= new Map<string, number>();
    this.scrollRestorePending ??= new Set<string>();
    if (typeof document !== "undefined") {
      document.querySelectorAll(".moxu-lookup-preview").forEach((node) => node.remove());
    }
    const focus = this.captureFocus();
    const rowFocus = this.captureRowFocus();
    const skeletonEl = typeof document !== "undefined" ? root.querySelector<HTMLElement>(".moxu-skeleton") : null;
    const activeElement = typeof document !== "undefined" ? document.activeElement : null;
    const skeletonFocused = !!skeletonEl && !!activeElement
      && (skeletonEl === activeElement || skeletonEl.contains(activeElement));
    const activeBeforeRender = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    const restoreBatchApply = this.batchFocusRestoreUntil > Date.now()
      && (activeBeforeRender === document.body || activeBeforeRender === document.documentElement
        || activeBeforeRender?.classList.contains("moxu-batch-apply"));
    const previousScroller = root.querySelector<HTMLElement>(".moxu-main");
    const previousKey = this.renderedScrollKey;
    if (this.navigationReturn && !this.viewVisibleForScroll()) this.navigationReturn.armed = true;
    if (previousScroller && previousKey) {
      if (this.canCaptureScroll(previousKey)) this.captureScroll(previousKey, previousScroller);
      else this.scrollRestorePending.add(previousKey);
    }
    this.bindScrollCapture(root);
    this.virtualLists ??= new Set();
    this.virtualLists.clear();
    this.changeResultsHost = undefined;
    this.planListHandle = undefined;
    this.bibleListHandle = undefined;
    this.changeListHandle = undefined;
    root.empty();
    root.toggleClass("is-compact", this.compact);
    root.setAttribute("aria-label", "墨序写作台");
    root.removeAttribute("aria-busy");
    root.dataset.status = "ready";
    const snapshot = this.plugin.snapshot;
    const project = this.plugin.currentProject;
    if (!project || !snapshot) {
      this.renderedSnapshot = undefined;
      const hydrationState = this.plugin.getHydrationStatus?.() ?? (this.plugin.isHydrating?.() ? "hydrating" : "ready");
      if (hydrationState === "hydrating" || hydrationState === "idle") {
        this.renderHydratingShell(root);
        this.renderedScrollKey = this.scrollKey();
        return;
      }
      if (hydrationState === "error") {
        this.renderHydrationError(root, this.plugin.getHydrationError?.() ?? "未知错误");
        this.renderedScrollKey = this.scrollKey();
        return;
      }
      this.renderWelcome(root);
      this.renderedScrollKey = this.scrollKey();
      return;
    }
    if (!this.hydrationTabResolved) {
      this.hydrationTabResolved = true;
      if (!this.tabTouched && !this.isSidebarView()) {
        const activePath = this.app?.workspace?.getActiveFile?.()?.path;
        this.tab = activePath && snapshot.chapters.some((chapter) => chapter.path === activePath) ? "write" : "plan";
      }
    }

    this.project = project;
    this.renderedSnapshot = snapshot;
    const sidebar = this.isSidebarView();
    this.contentEl.toggleClass("moxu-view-sidebar", sidebar);
    const densityWidth = root.clientWidth || this.contentWidth();
    this.renderedDensity = effectiveDensity(this.density, densityWidth);
    this.densitySyncKey = `${this.density}:${densityWidth > 0 && densityWidth <= 430 ? "narrow" : "wide"}`;
    const chapters = sortChapters(snapshot.chapters);
    const book = projectProgress(chapters, project);
    const todayWords = this.plugin.todayWords(project.path);
    const daily = dailyGoalProgress(project.dailyGoal, todayWords);
    const targetValue = book.wordTarget
      ? `${book.actual.toLocaleString()} / ${book.wordTarget.toLocaleString()} 字`
      : `${book.actual.toLocaleString()} 字`;

    const shell = root.createDiv({ cls: "moxu-shell", attr: { "data-shell-status": "ready", "data-status": "ready" } });

    // D-09：退出条只属于持有 .is-writing-mode 的视图（写作模式宿主）；
    // 侧栏等其它 moxu 视图即使全局写作模式开启也不得渲染，否则退出后无人清理。
    if (this.contentEl.classList.contains("is-writing-mode")) {
      const exit = shell.createDiv({ cls: "moxu-exit-bar" });
      const button = exit.createEl("button", {
        cls: "moxu-link",
        text: "退出写作模式 · Esc",
        attr: { "aria-keyshortcuts": "Escape" },
      });
      button.addEventListener("click", () => this.plugin.exitWritingMode());
    }

    const header = shell.createEl("header", { cls: "moxu-header" });
    const titleRow = header.createDiv({ cls: "moxu-title-row" });
    const titleGroup = titleRow.createDiv({ cls: "moxu-title-group" });
    titleGroup.append(icon("book", 18));
    const select = titleGroup.createEl("select", { cls: "moxu-project-select", attr: { "aria-label": "切换作品" } });
    for (const p of this.plugin.projects) {
      select.createEl("option", { text: p.title, value: p.path, attr: p.path === project.path ? { selected: "" } : {} });
    }
    select.addEventListener("change", () => {
      const target = select.value;
      void this.plugin.selectProject(target).then(() => {
        if (this.plugin.currentProject?.path !== target) select.value = this.plugin.currentProject?.path ?? "";
      });
    });

    const bookStat = titleGroup.createDiv({ cls: "moxu-book-stat" });
    bookStat.createSpan({ cls: "moxu-stat-label", text: "全书" });
    const bookValue = bookStat.createSpan({ cls: "moxu-stat-value", text: targetValue });
    if (book.wordTarget) {
      bookValue.setAttribute("title", `作品索引的 wordTarget：${book.wordTarget.toLocaleString()} 字，只读展示`);
    } else {
      bookValue.setAttribute("title", "作品尚未设置全书目标；点击“作品设置”可填写目标字数。");
    }
    if (book.wordTarget) {
      const bar = bookStat.createDiv({
        cls: "moxu-progress moxu-book-progress",
        attr: {
          role: "progressbar",
          "aria-label": "全书目标进度",
          "aria-valuemin": "0",
          "aria-valuemax": String(book.wordTarget),
          "aria-valuenow": String(Math.min(book.actual, book.wordTarget)),
          "aria-valuetext": `${Math.round(book.actual / book.wordTarget * 100)}%`,
        },
      });
      bar.createSpan({ cls: "moxu-progress-fill" }).style.width = `${Math.min(100, Math.round(book.actual / book.wordTarget * 100))}%`;
    }
    const todayLabel = daily
      ? daily.met
        ? `今日 ${daily.todayWords.toLocaleString()} / ${daily.dailyGoal.toLocaleString()} · 今日已达标`
        : `今日 ${daily.todayWords.toLocaleString()} / ${daily.dailyGoal.toLocaleString()}`
      : "";
    if (daily) {
      const todayStat = titleGroup.createSpan({ cls: "moxu-header-today moxu-goal-today", text: todayLabel });
      this.applyTodayStatsNote(todayStat);
    }

    const actions = titleRow.createDiv({ cls: "moxu-header-actions" });
    // 自指按钮只在侧栏形态出现（N-02/R-05）。
    if (sidebar) this.iconButton(actions, "layout", "在主区域打开完整工作台", () => void this.plugin.activateView());
    if (!sidebar) {
      const writing = actions.createEl("button", { cls: "moxu-button moxu-writing-button" });
      writing.append(icon("pen", 14));
      writing.createSpan({ text: "写作模式" });
      writing.addEventListener("click", () => void this.plugin.toggleWritingMode());
    }
    this.iconButton(actions, "refresh", "刷新", () => void this.refresh(true, true));
    const more = this.iconButton(actions, "more-horizontal", "作品与更多操作", () => this.projectMenu(more));

    const compactStats = header.createDiv({ cls: "moxu-compact-stats" });
    const compactBook = compactStats.createSpan({ cls: "moxu-compact-book" });
    compactBook.createSpan({ cls: "moxu-stat-label", text: "全书" });
    compactBook.createSpan({ cls: "moxu-stat-value", text: targetValue });
    if (book.wordTarget) {
      const compactBar = compactBook.createDiv({
        cls: "moxu-progress moxu-book-progress moxu-compact-book-progress",
        attr: {
          role: "progressbar",
          "aria-label": "全书目标进度",
          "aria-valuemin": "0",
          "aria-valuemax": String(book.wordTarget),
          "aria-valuenow": String(Math.min(book.actual, book.wordTarget)),
          "aria-valuetext": `${Math.round(book.actual / book.wordTarget * 100)}%`,
        },
      });
      compactBar.createSpan({ cls: "moxu-progress-fill" }).style.width = `${Math.min(100, Math.round(book.actual / book.wordTarget * 100))}%`;
    }
    if (daily) {
      // DR-V0501-01：≤700 紧凑行按 §3.1 内联全书进度；今日只保留文本，不再用绝对定位进度条压字。
      // DR-V0502-03：分隔符与今日同组，窄宽换行时整体落到第二行，不留下行尾分隔符。
      const todayGroup = compactStats.createSpan({ cls: "moxu-compact-today-group" });
      todayGroup.createSpan({ cls: "moxu-compact-sep", text: "·", attr: { "aria-hidden": "true" } });
      const compactToday = todayGroup.createSpan({ cls: "moxu-today-text", text: daily.met ? `今日已达标` : `今日 ${daily.todayWords}/${daily.dailyGoal}` });
      this.applyTodayStatsNote(compactToday);
    }

    // v0.5：页头只保留全书与今日；本次归写作 Hero（>0 时），配额/还需/落后归作品页。
    const nav = shell.createEl("nav", { cls: `moxu-tabs ${sidebar ? "is-companion-tabs" : ""}`, attr: { role: "tablist", "aria-label": sidebar ? "写作伴侣区域" : "写作台视图" } });
    const threadCount = snapshot.threads.length + snapshot.changes.length;
    const counts: Partial<Record<Tab, string>> = {
      plan: chapters.length ? `${chapters.length} 章` : undefined,
      bible: snapshot.entities.length ? `${snapshot.entities.length} 条` : undefined,
      threads: threadCount ? `${threadCount} 条` : undefined,
    };
    if (sidebar) {
      this.renderCompanionNav(nav);
    } else {
      for (const id of TOOL_TABS) {
        this.renderTabButton(nav, id, this.tab === id, counts[id], () => {
          this.preserveCurrentScroll();
          if (id !== this.tab) this.clearNavigationReturn();
          const restoreReference = id === "bible" && this.tab === "threads" && this.threadSubview === "checks"
            ? this.referenceMentionReturn : undefined;
          if (id !== "bible") this.referenceMentionReturn = undefined;
          if (id !== this.tab && this.tab === "bible") this.preserveCurrentScroll();
          this.tab = id;
          this.tabTouched = true;
          this.lookup = "";
          if (restoreReference) this.restoreReferenceMentionReturn(restoreReference);
          this.render();
        });
      }
      this.bindRoving(nav, "data-tab");
    }

    const content = shell.createEl("main", { cls: "moxu-main" });
    const listPage = !sidebar && this.tab !== "write";
    const page = content.createDiv({
      cls: `moxu-page ${sidebar ? "is-companion-page" : ""} ${listPage ? "is-list-page" : ""}`,
      attr: {
        "data-density": this.renderedDensity,
        style: `--moxu-row-height:${densityRowHeight(this.renderedDensity)}px`,
        ...(sidebar ? {} : { id: `moxu-panel-${this.tab}`, role: "tabpanel", "aria-labelledby": `moxu-tab-${this.tab}` }),
      },
    });
    this.paintPageContent(page, chapters);

    const footer = shell.createEl("footer", { cls: "moxu-footer" });
    // G-11/G-12/G-13：页脚只保留条件选区字数；口径归作品页/信息弹窗，作品设置归三处保留入口。
    const selection = this.selectionWords();
    if (selection > 0) {
      footer.createSpan({ cls: "moxu-selection-count", text: `选区 ${selection.toLocaleString()} 字` });
    }

    const nextScroller = root.querySelector<HTMLElement>(".moxu-main");
    const nextKey = this.scrollKey();
    if (nextScroller) {
      const pending = this.navigationReturn?.key === nextKey ? this.navigationReturn : undefined;
      if (pending && this.viewVisibleForScroll() && !this.navigationReturnValid(pending)) {
        this.tabScroll.set(nextKey, 0);
        this.scrollRestorePending.delete(nextKey);
        this.invalidNavigationFocus = pending;
        this.clearNavigationReturn();
        nextScroller.scrollTop = 0;
      } else {
        const top = this.tabScroll.get(nextKey) ?? 0;
        nextScroller.scrollTop = top;
        // 先按恢复后的滚动位置同步虚拟窗口，再恢复焦点。
        this.syncVirtualLists(nextScroller);
        if (pending?.armed) {
          if (this.viewVisibleForScroll() && pending.validationStarted) this.scrollRestorePending.delete(nextKey);
          else this.scrollRestorePending.add(nextKey);
          if (this.viewVisibleForScroll()) this.startNavigationFocusValidation(pending);
        } else if (!pending && this.scrollRestorePending.has(nextKey) && this.viewVisibleForScroll()) {
          this.scrollRestorePending.delete(nextKey);
        }
      }
    }
    this.restoreFocus(focus);
    if (restoreBatchApply) {
      this.contentEl.querySelector<HTMLElement>(".moxu-batch-apply")?.focus({ preventScroll: true });
    }
    this.restoreNavigationFocus();
    if (!this.navigationReturn) this.restoreRowFocus(rowFocus);
    if (this.invalidNavigationFocus) {
      const invalid = this.invalidNavigationFocus;
      this.invalidNavigationFocus = undefined;
      this.focusNavigationFallback(invalid);
    }
    this.restoreReferenceMentionFocus();
    if (skeletonFocused && typeof document !== "undefined") {
      const active = document.activeElement;
      if (!active || active === document.body || active === document.documentElement) {
        const target = this.contentEl.querySelector<HTMLElement>(
          ".moxu-tab.is-active, .moxu-main button, .moxu-main input, .moxu-main select, .moxu-main summary, .moxu-main [tabindex='0']",
        );
        if (target) {
          if (!target.hasAttribute("tabindex") && !/^(BUTTON|INPUT|SELECT|SUMMARY|A)$/.test(target.tagName)) {
            target.setAttribute("tabindex", "-1");
          }
          target.focus({ preventScroll: true });
        }
      }
    }
    this.renderedScrollKey = nextKey;
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        if (this.closed) return;
        const scroller = this.contentEl?.querySelector<HTMLElement>(".moxu-main");
        if (scroller?.isConnected) this.syncVirtualLists(scroller);
      });
    }
  }

  private registerVirtualList(list: { sync(force?: boolean): void; isConnected(): boolean; revealKey?(key: string): void }): void {
    this.virtualLists ??= new Set();
    this.virtualLists.add(list);
  }

  /** 滚动/恢复位置后同步当前页所有虚拟列表；不在视口的列表跳过。 */
  private syncVirtualLists(scroller?: HTMLElement | null): void {
    if (!this.virtualLists?.size) return;
    for (const list of this.virtualLists) {
      if (!list.isConnected()) continue;
      list.sync();
    }
    void scroller;
  }

  /** 落后天数：最近 7 个有记录日的目标缺口，只用于 Header 文字提示。 */
  private scrollKey(): string {
    if (this.isSidebarView()) return `companion:${this.companionTab}`;
    if (this.tab === "threads") return `main:threads:${this.threadSubview}`;
    if (this.tab === "bible") return `main:bible:${this.bibleSubview}`;
    return `main:${this.tab}`;
  }

  private viewVisibleForScroll(): boolean {
    if (this.closed || !this.contentEl?.isConnected) return false;
    // 非活动但仍可见的分屏不能被当成隐藏；宽度 0 才是叶被隐藏/卸载的直接信号。
    return this.contentEl.clientWidth > 0;
  }

  private viewIsActiveLeaf(): boolean {
    return !this.app?.workspace?.activeLeaf || this.app.workspace.activeLeaf === this.leaf;
  }

  private canCaptureScroll(key: string): boolean {
    return this.viewVisibleForScroll() && !this.scrollRestorePending.has(key);
  }

  private captureScroll(key: string, scroller: HTMLElement): void {
    if (!Number.isFinite(scroller.scrollTop) || scroller.scrollTop < 0) return;
    this.tabScroll.set(key, scroller.scrollTop);
  }

  /** 在页签/子视图状态改变前保存旧 key 的真实位置。 */
  private preserveCurrentScroll(): void {
    const scroller = this.contentEl.querySelector<HTMLElement>(".moxu-main");
    const key = this.renderedScrollKey ?? this.scrollKey();
    if (scroller && this.canCaptureScroll(key)) this.captureScroll(key, scroller);
  }

  private bindScrollCapture(root: HTMLElement): void {
    if (this.scrollListenerBound) return;
    this.scrollListenerBound = true;
    // scroll 不冒泡；捕获阶段可覆盖整页重绘前后的 .moxu-main。
    root.addEventListener("scroll", (event) => {
      const scroller = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>(".moxu-main") : undefined;
      if (!scroller) return;
      const key = this.renderedScrollKey ?? this.scrollKey();
      if (!this.canCaptureScroll(key)) return;
      this.captureScroll(key, scroller);
      this.syncVirtualLists(scroller);
    }, true);
  }

  /** 宽度恢复或活动叶恢复后，只写回已保存锚点，不重建列表。 */
  private restoreDeferredScroll(): void {
    if (!this.viewVisibleForScroll()) return;
    const key = this.renderedScrollKey ?? this.scrollKey();
    if (!this.scrollRestorePending?.has(key)) return;
    const scroller = this.contentEl.querySelector<HTMLElement>(".moxu-main");
    if (!scroller) return;
    const pending = this.navigationReturn?.key === key ? this.navigationReturn : undefined;
    if (pending && !pending.armed) return;
    if (pending && this.viewVisibleForScroll() && !this.navigationReturnValid(pending)) {
      this.tabScroll.set(key, 0);
      scroller.scrollTop = 0;
      this.invalidNavigationFocus = pending;
      this.clearNavigationReturn();
      // 若随后整页重绘，render() 会在新 DOM 上消费；否则聚焦仍保留的当前 DOM。
      void Promise.resolve().then(() => {
        if (this.invalidNavigationFocus !== pending || this.closed) return;
        this.invalidNavigationFocus = undefined;
        this.focusNavigationFallback(pending);
      });
      return;
    }
    scroller.scrollTop = this.tabScroll.get(key) ?? 0;
    if (pending) {
      this.startNavigationFocusValidation(pending);
      this.restoreNavigationFocus();
    } else {
      this.scrollRestorePending.delete(key);
    }
  }

  private onActiveLeafChange(): void {
    const pending = this.navigationReturn;
    if (pending && !this.viewIsActiveLeaf()) {
      pending.armed = true;
      return;
    }
    this.restoreDeferredScroll();
  }

  private currentResultSignature(key: string): string | undefined {
    if (key === "main:threads:changes") {
      const { changes } = this.collectChangeResults(this.latestChapters());
      return JSON.stringify({
        query: this.changeQuery, field: this.changeField, status: this.changeStatus,
        character: this.changeCharacter ?? "", shown: this.changeShown,
        paths: changes.map((change) => change.path),
      });
    }
    if (key === "main:threads:checks") return this.checks.navigationSignature();
    if (key === "main:bible:cards") {
      const selectedPath = this.selectedBiblePath
        ?? this.contentEl.querySelector<HTMLElement>(".moxu-bible-row.is-selected")?.getAttribute("data-path");
      const state = selectedPath ? this.referenceStates.get(selectedPath) : undefined;
      const entity = this.plugin.snapshot?.entities.find((item) => item.path === selectedPath);
      return JSON.stringify({
        selected: selectedPath ?? "",
        kind: this.bibleKind, filter: this.bibleFilter,
        reference: entity && state ? referenceResultSignature(this.referenceContext(entity), state) : undefined,
      });
    }
    if (key.startsWith("main:bible:")) {
      const selected = this.selectedBiblePath
        ?? this.contentEl.querySelector<HTMLElement>(".moxu-bible-row.is-selected")?.getAttribute("data-path");
      return JSON.stringify({ selected: selected ?? "", kind: this.bibleKind, filter: this.bibleFilter });
    }
    return undefined;
  }

  private beginNavigationReturn(targetPath: string, focus?: string): void {
    const scroller = this.contentEl.querySelector<HTMLElement>(".moxu-main");
    const key = this.renderedScrollKey ?? this.scrollKey();
    if (scroller && this.canCaptureScroll(key)) this.captureScroll(key, scroller);
    this.navigationReturn = {
      targetPath, key, focus: focus === undefined ? undefined : encodeReturnFocus(focus),
      fallbackFocus: this.navigationFallbackFocus(key),
      signature: this.currentResultSignature(key),
    };
    if (key === "main:threads:checks") this.checks?.freezeNavigationChapter?.(targetPath);
  }

  private navigationReturnValid(pending: NavigationReturnState): boolean {
    if (pending.signature === undefined) return true;
    return this.currentResultSignature(pending.key) === pending.signature;
  }

  private finishNavigationReturn(pending: NavigationReturnState): void {
    if (this.navigationReturn !== pending) return;
    this.navigationReturn = undefined;
    this.scrollRestorePending.delete(pending.key);
    this.checks?.endNavigationReturn?.();
  }

  private clearNavigationReturn(): void {
    const pending = this.navigationReturn;
    this.returnFocusGeneration++;
    if (pending) this.scrollRestorePending.delete(pending.key);
    if (pending) this.finishNavigationReturn(pending);
    else this.checks?.endNavigationReturn?.();
  }

  private startNavigationFocusValidation(pending: NavigationReturnState): void {
    if (pending.validationStarted) return;
    pending.validationStarted = true;
    // 0ms 必须在清理导航状态前同步完成，否则重建后的触发按钮会短暂留在 BODY。
    this.restoreReturnFocus(pending.focus, pending);
    const generation = ++this.returnFocusGeneration;
    for (const delay of [0, 30, 120, 800]) {
      const timer = setTimeout(() => {
        if (generation !== this.returnFocusGeneration || !this.viewVisibleForScroll()) return;
        this.restoreReturnFocus(pending.focus, pending);
        if (delay === 0) this.scrollRestorePending.delete(pending.key);
        if (delay === 800) {
          if (!pending.focusRestored && document.activeElement === document.body) this.focusNavigationFallback(pending);
          this.finishNavigationReturn(pending);
        }
      }, delay);
      this.returnFocusTimers.push(timer);
    }
  }

  private restoreNavigationFocus(): void {
    const pending = this.navigationReturn;
    if (pending?.armed && this.viewVisibleForScroll()) this.restoreReturnFocus(pending.focus, pending);
  }

  private navigationFallbackFocus(key: string): string | undefined {
    if (key === "main:threads:changes") return "[data-subview='changes']";
    if (key === "main:threads:checks") return "[data-subview='checks']";
    if (key === "main:threads:foreshadow") return "[data-subview='foreshadow']";
    if (key === "main:bible:cards") return "#moxu-tab-bible";
    return `#moxu-tab-${this.tab}`;
  }

  private focusNavigationFallback(pending: NavigationReturnState): void {
    let recordTarget: HTMLElement | null = null;
    if (pending.key === "main:threads:changes" && pending.focus) {
      const rawFocus = decodeReturnFocus(pending.focus);
      const separator = rawFocus.indexOf(":");
      const path = separator >= 0 ? rawFocus.slice(separator + 1) : "";
      if (path) for (const list of this.virtualLists ?? []) list.revealKey?.(path);
      const card = path ? [...this.contentEl.querySelectorAll<HTMLElement>(".moxu-change-card[data-change-path]")]
        .find((item) => item.dataset.changePath === path) : null;
      recordTarget = card?.querySelector<HTMLElement>(".moxu-change-title, .moxu-change-actions button") ?? null;
    }
    const selector = pending.fallbackFocus;
    const target = recordTarget
      ?? (selector ? this.contentEl.querySelector<HTMLElement>(selector) : null)
      ?? this.contentEl.querySelector<HTMLElement>(".moxu-tab.is-active")
      ?? this.contentEl;
    if (!target.hasAttribute("tabindex") && !/^(BUTTON|INPUT|SELECT|TEXTAREA|SUMMARY|A)$/.test(target.tagName)) {
      target.setAttribute("tabindex", "-1");
    }
    target.focus({ preventScroll: true });
  }

  private restoreReturnFocus(focus: string | undefined, pending?: NavigationReturnState): void {
    if (!this.viewVisibleForScroll()) return;
    const active = document.activeElement as HTMLElement | null;
    // 分屏中本视图可见但并非活动叶时，不抢另一个叶子的编辑器/控件焦点。
    const activeLeafEl = active?.closest?.(".workspace-leaf");
    const thisLeafEl = this.contentEl.closest(".workspace-leaf");
    if (activeLeafEl && thisLeafEl && activeLeafEl !== thisLeafEl) return;
    // 容器/页签条焦点只是宿主激活时的临时落点，不能阻止同记录按钮恢复。
    const trivialFocus = !active || active === document.body || active === document.documentElement
      || active === this.contentEl || active.classList.contains("moxu-view")
      || active.classList.contains("moxu-main") || active.tagName === "MAIN";
    if (!trivialFocus && active.isConnected && this.contentEl.contains(active)) {
      if (pending?.focusRestored || active.hasAttribute("data-return-focus")) return;
      const isFallback = !!pending && (active.classList.contains("moxu-change-title")
        || (!!pending.fallbackFocus && active.matches(pending.fallbackFocus)));
      if (!isFallback) return;
    }
    if (focus) {
      // 扫描键可能含 NUL、引号等字符；直接比较解码后的 dataset，不构造 CSS 选择器。
      const expected = encodeReturnFocus(focus);
      const findTarget = () => [...this.contentEl.querySelectorAll<HTMLElement>("[data-return-focus]")]
        .find((item) => encodeReturnFocus(item.dataset.returnFocus ?? "") === expected) ?? null;
      let target = findTarget();
      if (!target) {
        // H2/H5：目标记录可能落在虚拟窗口外，先把它纳入挂载范围再恢复焦点。
        const raw = decodeReturnFocus(focus);
        const separator = raw.indexOf(":");
        const path = separator >= 0 ? raw.slice(separator + 1) : "";
        if (path) {
          for (const list of this.virtualLists ?? []) list.revealKey?.(path);
          target = findTarget();
        }
      }
      if (target) {
        if (!target.hasAttribute("tabindex") && !/^(BUTTON|INPUT|SELECT|TEXTAREA|SUMMARY|A)$/.test(target.tagName)) {
          target.setAttribute("tabindex", "-1");
        }
        target.focus({ preventScroll: true });
        if (document.activeElement === target && pending) pending.focusRestored = true;
        return;
      }
    }
    // 目标可能随同步重绘稍后出现；先给稳定锚点，后续采样仍可恢复原按钮。
    if (pending) this.focusNavigationFallback(pending);
  }

  /** 选区变化时只更新页脚数字，避免整页重绘。 */
  private updateSelectionFooter() {
    const footer = this.contentEl.querySelector<HTMLElement>(".moxu-footer");
    if (!footer) return;
    const words = this.selectionWords();
    const existing = footer.querySelector<HTMLElement>(".moxu-selection-count");
    if (words > 0) {
      const node = existing ?? footer.createSpan({ cls: "moxu-selection-count" });
      node.setText(`选区 ${words.toLocaleString()} 字`);
    } else if (existing) {
      existing.remove();
    }
  }
  private captureRowFocus(): RowFocusSnapshot | undefined {
    const active = document.activeElement as HTMLElement | null;
    if (!active || !this.contentEl?.contains(active)) return undefined;
    const plan = active.closest<HTMLElement>(".moxu-plan-item[data-path]");
    const bible = active.closest<HTMLElement>(".moxu-bible-row[data-path]");
    const change = active.closest<HTMLElement>(".moxu-change-card[data-change-path]");
    const holder = plan ?? bible ?? change;
    if (!holder) return undefined;
    const kind: RowFocusSnapshot["kind"] = plan ? "plan" : bible ? "bible" : "change";
    const path = plan?.getAttribute("data-path") ?? bible?.getAttribute("data-path") ?? change?.getAttribute("data-change-path") ?? "";
    if (!path) return undefined;
    if (active === holder) return { kind, path };
    const className = active.className.split(/\s+/).find((name) => name.startsWith("moxu-"));
    return {
      kind,
      path,
      className,
      ariaLabel: active.getAttribute("aria-label") ?? undefined,
      returnFocus: active.dataset?.returnFocus,
    };
  }

  private restoreRowFocus(snapshot: RowFocusSnapshot | undefined): void {
    if (!snapshot) return;
    const selector = snapshot.kind === "plan"
      ? `.moxu-plan-item[data-path="${snapshot.path.replace(/["\\]/g, "\\$&")}"]`
      : snapshot.kind === "bible"
        ? `.moxu-bible-row[data-path="${snapshot.path.replace(/["\\]/g, "\\$&")}"]`
        : `.moxu-change-card[data-change-path="${snapshot.path.replace(/["\\]/g, "\\$&")}"]`;
    let row = this.contentEl.querySelector<HTMLElement>(selector);
    if (!row) {
      // 目标行可能落在虚拟窗口外：先把它纳入挂载范围，再恢复焦点。
      for (const list of this.virtualLists ?? []) list.revealKey?.(snapshot.path);
      row = this.contentEl.querySelector<HTMLElement>(selector);
    }
    if (!row) return;
    let target: HTMLElement | null = row;
    if (snapshot.returnFocus !== undefined) {
      target = row.querySelector<HTMLElement>(`[data-return-focus="${snapshot.returnFocus.replace(/["\\]/g, "\\$&")}"]`);
    } else if (snapshot.className) {
      target = row.querySelector<HTMLElement>(`.${snapshot.className}`);
    } else if (snapshot.ariaLabel) {
      target = [...row.querySelectorAll<HTMLElement>("[aria-label]")]
        .find((item) => item.getAttribute("aria-label") === snapshot.ariaLabel) ?? null;
    }
    target?.focus({ preventScroll: true });
  }

  private captureFocus(): FocusSnapshot | null {
    const active = document.activeElement;
    if (!(active instanceof HTMLInputElement) || !this.contentEl.contains(active)) return null;
    const className = active.className.split(/\s+/).find((name) => name.startsWith("moxu-")) ?? "";
    if (!className) return null;
    return {
      className,
      start: active.selectionStart ?? active.value.length,
      end: active.selectionEnd ?? active.value.length,
    };
  }

  private restoreFocus(focus: FocusSnapshot | null) {
    if (!focus) return;
    const input = this.contentEl.querySelector<HTMLInputElement>(`input.${focus.className}`);
    if (!input) return;
    input.focus();
    try { input.setSelectionRange(focus.start, focus.end); } catch { /* selection is unsupported on some input types */ }
  }

  /** 今日字数口径：悬停出 tooltip；键盘聚焦后按 Enter/空格给等价说明（Q3，非阻断项）。 */
  private applyTodayStatsNote(el: HTMLElement): void {
    // D-01：与「本次」一致，用同一个原生 title 承载提示，避免 title 与 aria-label 两套提示叠加。
    el.setAttribute("title", TODAY_STATS_NOTE);
    el.setAttribute("tabindex", "0");
    el.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      new Notice(TODAY_STATS_NOTE, 8000);
    });
  }

  private updateTodayWords(projectPath: string, words: number): void {
    const project = this.plugin.currentProject;
    if (!project || project.path !== projectPath || this.closed) return;
    const progress = dailyGoalProgress(project.dailyGoal, words);
    if (!progress) return;
    const label = progress.met
      ? `今日 ${progress.todayWords.toLocaleString()} / ${progress.dailyGoal.toLocaleString()} · 今日已达标`
      : `今日 ${progress.todayWords.toLocaleString()} / ${progress.dailyGoal.toLocaleString()}`;
    this.contentEl.querySelectorAll<HTMLElement>(".moxu-today-text").forEach((node) => {
      node.textContent = progress.met ? "今日已达标" : `今日 ${progress.todayWords}/${progress.dailyGoal}`;
    });
    this.contentEl.querySelectorAll<HTMLElement>(".moxu-goal-today").forEach((node) => {
      node.textContent = label;
    });
  }

  private iconButton(parent: HTMLElement, name: string, label: string, onClick: () => void) {
    const button = parent.createEl("button", { cls: "moxu-icon-button", attr: { "aria-label": label } });
    button.append(icon(name, 16));
    setTooltip(button, label);
    button.addEventListener("click", onClick);
    return button;
  }

  private showMenu(menu: Menu, anchor: HTMLElement) {
    const rect = anchor.getBoundingClientRect();
    menu.showAtMouseEvent(new MouseEvent("click", { clientX: rect.left, clientY: rect.bottom }));
  }

  /** Everything project-level in one place, so the palette is not required. */
  private projectMenu(anchor: HTMLElement) {
    const menu = new Menu();
    menu.addItem((item) => item.setTitle("新建作品").onClick(() => void this.plugin.createProject()));
    menu.addItem((item) => item.setTitle("接管现有作品").onClick(() => void this.plugin.adoptProject()));
    if (this.project) {
      menu.addItem((item) => item.setTitle("写作模式").onClick(() => void this.plugin.toggleWritingMode()));
      menu.addItem((item) => item.setTitle("排版…").onClick(() => void this.plugin.openReadingLayout()));
      menu.addItem((item) => item.setTitle("打开资料侧栏").onClick(() => void this.plugin.openCompanion()));
    }
    menu.addItem((item) => item.setTitle("生成或更新 Bases 视图").onClick(() => this.run(() => this.plugin.generateBases())));
    if (this.project) menu.addItem((item) => item.setTitle("作品设置").onClick(() => this.plugin.editProject(this.project!)));
    menu.addItem((item) => item.setTitle("跟随当前笔记所在作品")
      .setChecked(this.plugin.settings.followActiveNote)
      .onClick(() => void this.plugin.setFollowActiveNote(!this.plugin.settings.followActiveNote)));
    this.showMenu(menu, anchor);
  }

  /** Inline outline editor: one field, explicit save, prose untouched. */
  private editOutlineInline(paragraph: HTMLElement, chapter: ChapterRecord) {
    const main = paragraph.parentElement;
    if (!main || this.inlineEditingPath) return;
    this.inlineEditingPath = chapter.path;
    const wrap = document.createElement("div");
    wrap.className = "moxu-inline-outline";
    paragraph.replaceWith(wrap);
    const editor = wrap.createEl("textarea", {
      cls: "moxu-textarea",
      attr: { rows: "4", "aria-label": `${chapter.title} 的章纲` },
    });
    editor.value = chapter.outline ?? "";
    wrap.createEl("p", { cls: "moxu-muted", text: "Ctrl/⌘+Enter 保存，Esc 取消；只写入 outline，不改正文。" });
    const status = wrap.createEl("p", { cls: "moxu-inline-save-status", attr: { "aria-live": "polite" } });
    const actions = wrap.createDiv({ cls: "moxu-inline-actions" });
    const save = actions.createEl("button", { cls: "mod-cta", text: "保存章纲" });
    const cancel = actions.createEl("button", { cls: "moxu-button", text: "取消" });
    const copy = actions.createEl("button", { cls: "moxu-link", text: "复制草稿" });
    let saving = false;
    let finished = false;

    const isDirty = () => editor.value !== (chapter.outline ?? "");
    this.outlineDraftGuard = () => {
      if (!this.inlineEditingPath) return true;
      if (!isDirty()) {
        finished = true;
        cleanup();
        return true;
      }
      new Notice("当前章纲尚未保存；请先保存、取消或复制草稿，再切换章节。", 7000);
      editor.focus();
      return false;
    };
    const cleanup = () => {
      this.inlineEditingPath = undefined;
      this.outlineDraftGuard = undefined;
    };
    const close = (force = false) => {
      if (saving) return;
      if (!force && isDirty()) {
        const discard = window.confirm("放弃尚未保存的章纲修改？");
        if (!discard) { editor.focus(); return; }
      }
      finished = true;
      cleanup();
      this.render();
    };
    const commit = async () => {
      if (saving || finished) return;
      saving = true;
      save.disabled = true;
      cancel.disabled = true;
      status.textContent = "保存中…";
      status.removeClass("is-error");
      try {
        await this.plugin.saveOutline(chapter, editor.value);
        status.textContent = "已保存";
        close(true);
      } catch (error) {
        saving = false;
        save.disabled = false;
        cancel.disabled = false;
        status.addClass("is-error");
        status.textContent = `保存失败：${error instanceof Error ? error.message : String(error)}。草稿仍保留在这里。`;
        new Notice("章纲未保存，输入内容已保留；可重试或复制草稿。", 9000);
        editor.focus();
      }
    };
    cancel.addEventListener("click", () => close());
    save.addEventListener("click", () => void commit());
    copy.addEventListener("click", () => void copyTextToClipboard(editor.value).catch(() => undefined));
    editor.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (isImeComposing(event)) return;
      if (event.key === "Escape") { event.preventDefault(); close(); }
      else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void commit(); }
    });
    wrap.addEventListener("click", (event) => event.stopPropagation());
    editor.focus();
    editor.setSelectionRange(editor.value.length, editor.value.length);
  }

  private renderWelcome(root: HTMLElement) {
    const wrap = root.createDiv({ cls: "moxu-welcome" });
    wrap.createDiv({ cls: "moxu-welcome-mark", text: "墨" });
    wrap.createEl("h1", { text: "从一个新库开始写" });
    wrap.createEl("p", {
      cls: "moxu-welcome-lead",
      text: "章节、章纲、人物、伏笔都以 Markdown 保存；不接管你的写作习惯，也不会上传任何内容。",
    });
    const actions = wrap.createDiv({ cls: "moxu-welcome-actions" });
    const primary = actions.createEl("button", { cls: "mod-cta moxu-primary", text: "新建作品" });
    primary.addEventListener("click", () => void this.plugin.createProject());
    const adopt = actions.createEl("button", { cls: "moxu-secondary", text: "接管现有作品" });
    adopt.addEventListener("click", () => void this.plugin.adoptProject());
    const example = actions.createEl("button", { cls: "moxu-link", text: "看看示例库怎么组织" });
    example.addEventListener("click", () => new InfoModal(this.app, "示例库怎么组织", [
      "示例库 example-vault 展示两层用法：零属性旧稿直接接管，正文不改；雾港演示作品则用原生 YAML 记录章纲、伏笔与人物变化。",
      "章节是正文文件夹里的普通 Markdown；关系用 [[双链]]；顺序用 order 属性。插件只读取这些文件，不建立隐藏数据库。",
      "接管旧稿时，插件只新增一个作品索引，不会批量改写旧文件。",
    ]).open());
    const steps = wrap.createEl("ol", { cls: "moxu-welcome-steps" });
    steps.createEl("li", { text: "新建：在默认目录生成作品索引与正文文件夹，不改动其他笔记。" });
    steps.createEl("li", { text: "接管：选一个已有文件夹，只新增作品索引，旧稿正文保持不变。" });
    steps.createEl("li", { text: "示例：先看看文件怎么组织，再决定新建还是接管。" });
    const format = wrap.createEl("button", { cls: "moxu-link moxu-welcome-format", text: "了解数据格式" });
    format.addEventListener("click", () => new InfoModal(this.app, "数据格式", [
      "作品索引：type: project，含标题、正文文件夹、每日目标，可选目标字数与截止日期。",
      "章节：type: chapter；计划字段 outline / goal / conflict / outcome / information / hook / plannedWordCount，事实字段 summary。",
      "人物、地点、规则、伏笔、人物变化都以原生 YAML 属性保存，可直接在 Obsidian 属性面板编辑。",
      "所有统计、看板与热力图都由笔记派生；派生数据可删除重建。",
    ]).open());
    // A9：空库首屏只保留三个动作与说明链接，不出现知识库/Agent 入口。
  }

  /**
   * v0.5 按需展开的 details：未展开时不创建内容 DOM，首次展开才构建。
   * summary 可带子元素，便于显示计数与状态；toggle 回调用于持久化展开态。
   */
  private lazyDetails(
    parent: HTMLElement,
    options: {
      cls: string;
      summary: (summary: HTMLElement) => void;
      build: (body: HTMLElement) => void;
      open?: boolean;
      bodyCls?: string;
      onToggle?: (open: boolean) => void;
      attr?: Record<string, string>;
    },
  ): HTMLDetailsElement {
    const details = parent.createEl("details", { cls: options.cls, attr: options.attr });
    const summary = details.createEl("summary");
    options.summary(summary);
    let built = false;
    const ensure = () => {
      if (built) return;
      built = true;
      const body = details.createDiv({ cls: options.bodyCls ?? "moxu-fold-body" });
      options.build(body);
    };
    details.open = !!options.open;
    if (details.open) ensure();
    details.addEventListener("toggle", () => {
      options.onToggle?.(details.open);
      if (details.open) ensure();
    });
    return details;
  }

  /** C8：密度控件保留三档与窄屏禁用语义；v0.5 默认收进工具栏「更多视图操作」details。 */
  private renderDensityControl(parent: HTMLElement): HTMLElement {
    const width = this.contentWidth();
    const narrow = width > 0 && width <= 430;
    const density = parent.createDiv({ cls: "moxu-segmented moxu-density", attr: { role: "group", "aria-label": "列表密度" } });
    for (const [id, label] of [["dense", "紧凑"], ["standard", "标准"], ["comfy", "宽松"]] as const) {
      const active = this.renderedDensity === id;
      const disabled = narrow && id === "dense";
      const button = density.createEl("button", {
        cls: `moxu-segment ${active ? "is-active" : ""}`,
        text: label,
        attr: {
          "aria-pressed": active ? "true" : "false",
          "data-density": id,
          ...(disabled ? {
            disabled: "true",
            "aria-disabled": "true",
            title: "窄屏下使用标准行高；宽度超过 430px 后可选择紧凑",
          } : { title: id === "dense" ? "紧凑（32px）" : id === "comfy" ? "宽松（56px）" : "标准（44px）" }),
        },
      });
      button.addEventListener("click", () => {
        if (button.disabled) return;
        const hadFocus = document.activeElement === button;
        this.densityMenuOpen = true;
        this.density = id;
        this.renderedDensity = id;
        void this.plugin.setViewPrefs({ listDensity: id });
        this.render();
        if (!hadFocus || button.isConnected) return;
        const next = this.contentEl.querySelector<HTMLButtonElement>(`.moxu-density [data-density="${id}"]`);
        if (next && !next.disabled) next.focus({ preventScroll: true });
      });
    }
    return density;
  }

  /** 工具栏视图菜单：默认只占一个「⋯」入口，展开见列表密度三档。 */
  private renderToolbarDensityMenu(parent: HTMLElement): HTMLDetailsElement {
    const details = parent.createEl("details", { cls: "moxu-toolbar-menu", attr: { "data-moxu-view-menu": "true" } });
    const summary = details.createEl("summary", { cls: "moxu-icon-button", attr: { "aria-label": "更多视图操作", title: "更多视图操作（列表密度）" } });
    summary.append(icon("more-horizontal", 16));
    const body = details.createDiv({ cls: "moxu-toolbar-menu-body" });
    this.renderDensityControl(body);
    details.open = this.densityMenuOpen;
    details.addEventListener("toggle", () => { this.densityMenuOpen = details.open; });
    return details;
  }

  /** 已有原生 details 的懒建：未展开只保留 summary，首次展开再构建 body。 */
  private lazyNativeDetails(
    details: HTMLDetailsElement,
    open: boolean,
    build: (body: HTMLElement) => void,
    bodyCls = "moxu-fold-body",
  ): void {
    let built = false;
    const ensure = () => {
      if (built) return;
      built = true;
      const body = details.createDiv({ cls: bodyCls });
      build(body);
    };
    details.open = open;
    if (details.open) ensure();
    details.addEventListener("toggle", () => { if (details.open) ensure(); });
  }

  /** 规划页：唯一章节列表 + 右详情；不再同时存在“章节/大纲”两份可编辑列表。 */
  private renderPlan(parent: HTMLElement, chapters: ChapterRecord[]) {
    const snapshot = this.plugin.snapshot!;
    const project = this.plugin.currentProject!;
    const arcs = snapshot.arcs;
    const toolbar = parent.createDiv({ cls: "moxu-toolbar moxu-plan-tools" });
    toolbar.createEl("h2", { cls: "moxu-toolbar-title", text: "规划" });
    const search = toolbar.createEl("input", {
      cls: "moxu-input moxu-search",
      attr: { type: "search", placeholder: "搜索标题、章纲、目标…", "aria-label": "搜索章节" },
    });
    search.value = this.outlineQuery;
    search.addEventListener("input", () => {
      this.outlineQuery = search.value;
      const caret = search.selectionStart;
      this.render();
      queueMicrotask(() => {
        const next = this.contentEl.querySelector<HTMLInputElement>(".moxu-search");
        next?.focus();
        if (caret !== null) next?.setSelectionRange(caret, caret);
      });
    });
    // P-02：只有 1 卷且无筛选时不渲染卷筛选；≥2 卷或筛选态才出现。
    if (arcs.length >= 2 || this.outlineArcFilter) {
      const arcSelect = toolbar.createEl("select", { cls: "moxu-select", attr: { "aria-label": "按卷筛选" } });
      arcSelect.createEl("option", { value: "", text: "全部卷" });
      for (const arc of arcs) arcSelect.createEl("option", { value: arc.path, text: arc.title });
      arcSelect.value = this.outlineArcFilter;
      arcSelect.addEventListener("change", () => { this.outlineArcFilter = arcSelect.value; this.render(); });
    }

    // P-03：密度收入更多菜单，不在工具栏单独占位。
    const selectButton = toolbar.createEl("button", {
      cls: `moxu-button moxu-toggle ${this.multiSelect ? "is-active" : ""}`,
      text: this.multiSelect ? "退出多选" : "多选",
      attr: {
        "aria-pressed": this.multiSelect ? "true" : "false",
        "aria-label": "多选批量修改",
        "data-moxu-batch-toggle": "true",
      },
    });
    selectButton.addEventListener("click", () => {
      this.multiSelect = !this.multiSelect;
      if (!this.multiSelect) {
        this.selectedPaths.clear();
        this.batchStatusValue = "";
        this.batchArcValue = "";
      }
      this.selectionAnchor = undefined;
      this.render();
    });
    toolbar.createEl("button", { cls: "mod-cta", text: "新建章节" })
      .addEventListener("click", () => void this.plugin.createChapter());
    const more = this.iconButton(toolbar, "more-horizontal", "更多规划操作", () => this.planMenu(more));
    void more;
    this.renderToolbarDensityMenu(toolbar);

    // P-06：故事前提默认折叠一行，展开后可读全文并进入编辑。
    const premiseText = project.premise?.trim() || "";
    const premise = this.lazyDetails(parent, {
      cls: "moxu-premise moxu-fold",
      summary: (summary) => {
        summary.createSpan({ cls: "moxu-premise-label", text: "故事前提" });
        summary.createSpan({ cls: "moxu-muted", text: premiseText ? premiseText.split(/\r?\n/)[0].slice(0, 80) : "还没有故事前提，点击补写。" });
      },
      build: (body) => {
        body.createEl("p", { text: premiseText || "谁想要什么，被什么阻止？先补一句，之后再扩展。" });
        body.createEl("button", { cls: "moxu-link", text: premiseText ? "编辑故事前提" : "补写故事前提" }).addEventListener("click", () => void this.plugin.editPremise());
      },
    });
    premise.setAttribute("data-fold", "premise");

    if (!chapters.length && !arcs.length) {
      this.emptyState(parent, {
        title: "从第一章开始",
        description: "墨序把作品存成普通 Markdown：章节在章节文件夹，卷和设定各自成笔记。先建第一章，之后随时可以补章纲、目标与人物。",
        primary: { label: "新建第一章", onClick: () => void this.plugin.createChapter() },
        secondary: { label: "接管已有章节文件夹", onClick: () => void this.plugin.adoptProject() },
        hint: "不会改写已有正文；接管只登记作品索引。",
      });
      return;
    }

    const filtered = filterOutlineChapters(chapters, this.outlineQuery, this.outlineArcFilter);
    const listWrap = parent.createDiv({ cls: "moxu-plan-workspace" });
    // D-19：拖拽与 Alt+↑/↓ 的等价说明，供读屏经 aria-describedby 读取。
    listWrap.createSpan({
      cls: "moxu-visually-hidden",
      attr: { id: "moxu-plan-move-hint" },
      text: "拖动左侧手柄或按 Alt 加上下方向键可移动本章顺序，移动前会给出预览并等待确认。",
    });
    const listColumn = listWrap.createDiv({ cls: "moxu-plan-list" });

    if (this.outlineQuery.trim() || this.outlineArcFilter) {
      listColumn.createEl("p", {
        cls: "moxu-muted moxu-filter-note",
        text: `显示 ${filtered.length} / ${chapters.length} 章；搜索与筛选不改变计划本身。`,
      });
    }
    if (!filtered.length) {
      this.emptyState(listColumn, {
        title: "没有匹配的章节",
        description: `当前${this.outlineQuery.trim() ? `搜索“${this.outlineQuery.trim()}”` : "卷筛选"}没有结果。搜索只匹配可见文本，不会放宽到正文。`,
        primary: { label: "清除筛选", onClick: () => { this.outlineQuery = ""; this.outlineArcFilter = ""; this.render(); } },
      });
      return;
    }

    // 2 号空状态：有章节但所有目标都为空时的横幅。
    const anyPlanned = chapters.some((chapter) => (chapter.plannedWordCount ?? 0) > 0);
    if (!anyPlanned && !this.outlineQuery.trim() && !this.outlineArcFilter) {
      const banner = listColumn.createDiv({ cls: "moxu-banner is-info", attr: { role: "status" } });
      banner.createEl("p", { text: "还没有任何章节设置目标字数，因此“实际/计划”会显示为“未设目标”，不会出现 0/0。" });
      const actions = banner.createDiv({ cls: "moxu-inline-actions" });
      actions.createEl("button", { cls: "moxu-button", text: "批量选择章节" }).addEventListener("click", () => {
        this.multiSelect = true;
        this.selectedPaths = new Set(chapters.map((chapter) => chapter.path));
        this.render();
      });
      if (this.currentChapter(chapters)) {
        actions.createEl("button", { cls: "moxu-button", text: "编辑本章目标" }).addEventListener("click", () => void this.plugin.openOutline(this.currentChapter(chapters)!));
      }
    }

    // 按卷分组；空卷也出现，避免“卷在作品里但规划看不到”。
    const { groups, subtotals } = this.buildPlanGroupBuckets(arcs, chapters, filtered);
    const arcFilterActive = !!this.outlineArcFilter;
    const visibleGroups = groups
      .filter((group) => !(arcFilterActive && group.arcPath !== this.outlineArcFilter))
      .filter((group) => !(group.key === "" && !group.chapters.length && arcs.length));
    const planHandle: PlanListHandle = {
      listColumn,
      groups: new Map(),
      groupKeys: visibleGroups.map((group) => group.key).sort().join("|"),
    };
    this.planListHandle = planHandle;
    const currentArc = this.currentChapter(chapters)?.arc;
    const defaultOpenKey = currentArc && groups.some((group) => group.key === currentArc && group.chapters.length)
      ? currentArc
      : groups.find((group) => group.chapters.length)?.key;
    const narrow = this.contentWidth() <= 900;
    const selected = this.selectedChapterForDetail(chapters);
    for (const group of groups) {
      if (arcFilterActive && group.arcPath !== this.outlineArcFilter) continue;
      if (group.key === "" && !group.chapters.length && arcs.length) continue;
      const subtotal = subtotals.get(group.key);
      const savedOpen = this.planGroupState.get(group.key);
      const open = savedOpen ?? group.key === defaultOpenKey;
      let builtList: VirtualList<ChapterRecord> | undefined;
      // P-09/M14：默认仅展开当前卷（无当前卷则第一卷），其余卷只建 summary。
      const section = this.lazyDetails(listColumn, {
        cls: "moxu-plan-group",
        open,
        onToggle: (next) => { this.planGroupState.set(group.key, next); },
        summary: (head) => {
          head.addClass("moxu-plan-group-head");
          head.createSpan({ cls: "moxu-plan-group-title", text: group.title });
          head.createSpan({
            cls: "moxu-muted",
            text: this.planGroupSummaryText(subtotal),
          });
        },
        bodyCls: "moxu-plan-group-body",
        build: (body) => {
          // 懒建时读取最新快照，避免折叠卷在增量刷新后展开仍显示旧章节。
          const liveSnapshot = this.plugin.snapshot ?? snapshot;
          const liveChapters = sortChapters(liveSnapshot.chapters);
          const liveFiltered = filterOutlineChapters(liveChapters, this.outlineQuery, this.outlineArcFilter);
          const liveBuckets = this.buildPlanGroupBuckets(liveSnapshot.arcs, liveChapters, liveFiltered);
          const liveItems = liveBuckets.groupsByKey.get(group.key)?.chapters ?? group.chapters;
          const liveVisiblePaths = liveFiltered.map((chapter) => chapter.path);
          if (!liveItems.length) {
            const empty = body.createDiv({ cls: "moxu-plan-group-empty" });
            empty.createSpan({ cls: "moxu-muted", text: "本卷还没有章节。" });
            empty.createEl("button", { cls: "moxu-link", text: "新建到此卷" })
              .addEventListener("click", () => void this.plugin.createChapter(group.arcPath ? { arcPath: group.arcPath } : {}));
            return;
          }
          const rows = body.createDiv({ cls: "moxu-plan-items", attr: { "data-list": "plan-chapters" } });
          // H2：只挂载可见行 + overscan；200 章 ≤48 行、500 章 ≤56 行。
          const list = new VirtualList<ChapterRecord>({
            container: rows,
            items: liveItems,
            keyOf: (chapter) => chapter.path,
            render: (chapter) => this.buildPlanRow(chapter, liveChapters, liveVisiblePaths),
            rowHeight: densityRowHeight(this.renderedDensity),
            maxMounted: liveChapters.length > 300 ? 56 : 48,
            fallbackRows: 24,
            overscan: 6,
          });
          this.registerVirtualList(list);
          builtList = list;
          const liveSelected = this.selectedChapterForDetail(liveChapters);
          if (narrow && !this.multiSelect && this.planDetailOpen && liveSelected && liveItems.some((chapter) => chapter.path === liveSelected.path)) {
            const inline = body.createDiv({ cls: "moxu-plan-detail is-inline" });
            this.renderPlanDetail(inline, liveSelected, liveChapters);
          }
        },
      });
      planHandle.groups.set(group.key, {
        key: group.key,
        arcPath: group.arcPath,
        section,
        ...(builtList ? { list: builtList } : {}),
      });
    }

    // 右详情：宽屏独立列，窄屏在所属卷列表下方按需展开。
    if (selected && !narrow) {
      const detailColumn = listWrap.createDiv({ cls: "moxu-plan-detail" });
      this.renderPlanDetail(detailColumn, selected, chapters);
    } else if (!narrow) {
      const hint = listWrap.createDiv({ cls: "moxu-plan-detail is-placeholder" });
      hint.createEl("p", { cls: "moxu-muted", text: "选择左侧一章查看章纲、目标、人物与伏笔；双击标题直接打开正文。" });
    }

    this.renderReorderPreview(parent);
    if (this.multiSelect) this.renderBatchBar(parent, chapters, filtered.length < chapters.length);
  }

  private selectedChapterForDetail(chapters: ChapterRecord[]): ChapterRecord | undefined {
    if (!this.planDetailOpen) return undefined;
    const path = this.outlineChapterPath;
    return chapters.find((chapter) => chapter.path === path) ?? this.currentChapter(chapters);
  }

  /** H2：构建单行 DOM（≤15 节点），由虚拟列表按 key 复用，不依赖容器。 */
  private buildPlanRow(
    chapter: ChapterRecord,
    all: ChapterRecord[],
    visiblePaths: string[],
  ): HTMLElement {
    const progress = wordProgress(chapter.wordCount, chapter.plannedWordCount);
    const statusLabel = this.statusLabel(chapter.status);
    const row = document.createElement("div");
    row.className = `moxu-plan-item ${chapter.path === this.outlineChapterPath ? "is-selected" : ""} ${chapter.path === this.currentChapter(all)?.path ? "is-current" : ""}`;
    row.setAttribute("data-path", chapter.path);
    row.setAttribute("data-density", this.renderedDensity);
    row.setAttribute("tabindex", "0");
    row.setAttribute("aria-label", `${chapter.title}${this.multiSelect ? `，已${this.selectedPaths.has(chapter.path) ? "" : "未"}选择` : "，查看详情"}`);
    row.setAttribute("aria-describedby", "moxu-plan-move-hint");
    if (this.multiSelect) {
      const box = row.createEl("input", {
        cls: "moxu-check",
        attr: { type: "checkbox", "aria-label": `选择 ${chapter.title}` },
      });
      box.checked = this.selectedPaths.has(chapter.path);
      box.addEventListener("click", (event) => event.stopPropagation());
      box.addEventListener("change", () => this.toggleRowSelection(chapter.path, visiblePaths, false));
    }
    if (!this.multiSelect) {
      const dragDisabled = !!this.outlineQuery.trim() || !!this.outlineArcFilter || !hasCompleteOrder(all);
      const drag = row.createSpan({
        cls: `moxu-drag-handle ${dragDisabled ? "is-disabled" : ""}`,
        attr: {
          "aria-hidden": "true",
          title: dragDisabled
            ? this.outlineQuery.trim() || this.outlineArcFilter
              ? "筛选状态下不能拖拽；清除搜索与卷筛选后再排序"
              : "章节顺序缺失或重复，请先到核对页修复"
            : "拖拽调整顺序",
        },
      });
      // 单字符手柄与更多按钮，单行 DOM 节点保持 ≤15（不额外包图标节点）。
      drag.textContent = "⋮";
      if (!dragDisabled) {
        row.setAttribute("draggable", "true");
        row.addEventListener("dragstart", (event) => {
          event.dataTransfer?.setData("text/plain", chapter.path);
          this.dragStartedAt = Date.now();
          row.classList.add("is-dragging");
        });
        row.addEventListener("dragend", () => row.classList.remove("is-dragging"));
        row.addEventListener("dragover", (event) => {
          event.preventDefault();
          row.classList.add("is-drop-target");
        });
        row.addEventListener("dragleave", () => row.classList.remove("is-drop-target"));
        row.addEventListener("drop", (event) => {
          event.preventDefault();
          row.classList.remove("is-drop-target");
          const source = event.dataTransfer?.getData("text/plain");
          if (!source || source === chapter.path) return;
          const rect = row.getBoundingClientRect();
          const edge: ChapterDropEdge = event.clientY > rect.top + rect.height / 2 ? "after" : "before";
          void this.prepareReorderPreview(source, chapter.path, edge);
        });
      }
    }
    // P-10/P-11/P-12/P-15：行内只留排序位置与单一状态按钮；缺章纲用文字标记；不渲染卷名。
    const position = hasCompleteOrder(all) ? all.findIndex((item) => item.path === chapter.path) + 1 : 0;
    row.createSpan({ cls: "moxu-plan-item-order", text: position > 0 ? String(position) : "—", attr: { "aria-label": position > 0 ? `第 ${position} 章` : "顺序异常" } });
    const main = row.createDiv({ cls: "moxu-plan-item-main" });
    const title = main.createEl("button", { cls: "moxu-plan-item-title", attr: { title: "打开正文" } });
    // UI32-07：省略号挂在内部 span 上，按钮本身不再 overflow:hidden，
    // 紧凑行才能用 ::before 把命中区补到 24×24。
    title.createSpan({ cls: "moxu-plan-item-title-text", text: chapter.title });
    title.addEventListener("click", (event) => {
      event.stopPropagation();
      void this.plugin.openChapter(chapter.path);
    });
    const meta = main.createDiv({ cls: "moxu-plan-item-meta" });
    meta.createSpan({
      cls: "moxu-plan-item-count",
      text: progress.hasTarget ? `${progress.actual} / ${progress.planned}` : `${chapter.wordCount} 字 · 未设目标`,
    });
    if (progress.hasTarget) {
      const goalBar = meta.createDiv({
        cls: "moxu-goal moxu-plan-item-bar",
        attr: {
          role: "progressbar",
          "aria-label": `${chapter.title} 计划进度`,
          "aria-valuemin": "0",
          "aria-valuemax": String(progress.planned),
          "aria-valuenow": String(progress.actual),
          "aria-valuetext": `${progress.percent}%`,
        },
      });
      goalBar.createSpan({ cls: "moxu-goal-fill" }).style.width = `${progress.percent}%`;
    }
    if (!chapter.outline?.trim()) {
      main.createSpan({ cls: "moxu-plan-missing-outline", text: "缺章纲", attr: { "aria-label": "缺章纲" } });
    }
    const statusButton = row.createEl("button", { cls: `moxu-status status-${chapter.status ?? "unknown"}`, text: statusLabel });
    statusButton.addEventListener("click", (event) => {
      event.stopPropagation();
      this.statusMenu(statusButton, chapter);
    });
    const rowMore = row.createEl("button", {
      cls: "moxu-icon-button moxu-plan-item-more",
      attr: { "aria-label": `${chapter.title} 的更多操作` },
    });
    rowMore.textContent = "⋯";
    setTooltip(rowMore, `${chapter.title} 的更多操作`);
    rowMore.addEventListener("click", (event) => {
      event.stopPropagation();
      this.planRowMenu(rowMore, chapter);
    });
    // C7：行内“⋯”5 项 + 右键菜单都指向同一组动作。
    row.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      this.planRowMenuAt(chapter, { x: event.clientX, y: event.clientY });
    });
    row.addEventListener("click", (event) => {
      if (this.multiSelect) {
        this.toggleRowSelection(chapter.path, visiblePaths, event.shiftKey);
        return;
      }
      this.outlineChapterPath = chapter.path;
      this.planDetailOpen = true;
      this.render();
    });
    row.addEventListener("keydown", (event) => {
      if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
        // D-19：Alt+↑/↓ 与拖拽等价，同样先进入预览再确认。
        event.preventDefault();
        const index = visiblePaths.indexOf(chapter.path);
        const neighbor = visiblePaths[event.key === "ArrowUp" ? index - 1 : index + 1];
        if (!neighbor) return;
        void this.prepareReorderPreview(chapter.path, neighbor, event.key === "ArrowUp" ? "before" : "after");
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        void this.plugin.openChapter(chapter.path);
      } else if (event.key === " " && this.multiSelect) {
        event.preventDefault();
        this.toggleRowSelection(chapter.path, visiblePaths, event.shiftKey);
      }
    });
    return row;
  }

  private toggleRowSelection(path: string, visiblePaths: string[], range: boolean) {
    if (range && this.selectionAnchor) {
      this.selectedPaths = new Set(selectRange(visiblePaths, [...this.selectedPaths], this.selectionAnchor, path));
    } else if (this.selectedPaths.has(path)) {
      this.selectedPaths.delete(path);
      this.selectionAnchor = path;
    } else {
      this.selectedPaths.add(path);
      this.selectionAnchor = path;
    }
    this.render();
  }

  private renderPlanDetail(parent: HTMLElement, chapter: ChapterRecord, chapters: ChapterRecord[]) {
    const snapshot = this.plugin.snapshot!;
    const header = parent.createDiv({ cls: "moxu-detail-head" });
    header.createEl("h3", { text: chapter.title });
    const position = hasCompleteOrder(chapters) ? chapters.findIndex((item) => item.path === chapter.path) + 1 : 0;
    header.createSpan({ cls: "moxu-muted", text: position > 0 ? `第 ${position} 章` : "第 — 章" });
    const close = header.createEl("button", { cls: "moxu-icon-button", attr: { "aria-label": "关闭详情" } });
    close.append(icon("x", 16));
    close.addEventListener("click", () => { this.planDetailOpen = false; this.render(); });

    const actions = parent.createDiv({ cls: "moxu-detail-actions" });
    actions.createEl("button", { cls: "mod-cta", text: "打开正文" }).addEventListener("click", () => void this.plugin.openChapter(chapter.path));
    actions.createEl("button", { cls: "moxu-button", text: "编辑章纲与目标" }).addEventListener("click", () => void this.plugin.openOutline(chapter));
    actions.createEl("button", { cls: "moxu-button", text: "记录人物变化" }).addEventListener("click", () => void this.plugin.openChapter(chapter.path).then(() => this.plugin.createChangeForActiveChapter()));
    if (this.contentWidth() <= 900) {
      const back = actions.createEl("button", { cls: "moxu-link", text: "收起" });
      back.addEventListener("click", () => { this.planDetailOpen = false; this.render(); });
    }

    const context = planningContext(chapter, chapters, snapshot.entities, snapshot.arcs);
    const fields = parent.createDiv({ cls: "moxu-detail-fields" });
    for (const key of CHAPTER_DETAIL_FIELD_ORDER) {
      const block = fields.createDiv({ cls: "moxu-detail-field" });
      block.createEl("h4", { text: CHAPTER_FIELD_HEADING[key] });
      block.createEl("p", { text: chapter[key]?.trim() || "未填写" });
    }
    if (context.previous) {
      // P-19：上一章摘要默认折叠，与写作页前情提要同源。
      this.lazyDetails(fields, {
        cls: "moxu-fold moxu-plan-previous",
        summary: (summary) => { summary.createSpan({ text: `上一章摘要 · ${context.previous!.title}` }); },
        build: (body) => {
          body.createEl("p", { text: context.previous!.summary?.trim() || "上一章还没有成稿摘要。" });
        },
      });
    }
    const changes = snapshot.changes.filter((change) => change.chapter === chapter.path);
    const threads = snapshot.threads.filter((thread) => thread.planted === chapter.path || thread.payoff === chapter.path);
    if (changes.length || threads.length) {
      // P-20：关联信息默认折叠，展开后可跳转线索页对应项。
      this.lazyDetails(fields, {
        cls: "moxu-fold moxu-plan-related",
        summary: (summary) => {
          summary.createSpan({ text: `人物变化与关联伏笔 · ${changes.length + threads.length}` });
        },
        build: (body) => {
          if (changes.length) {
            const block = body.createDiv({ cls: "moxu-detail-field" });
            block.createEl("h4", { text: `本章人物变化 ${changes.length}` });
            for (const change of changes) {
              const row = block.createEl("button", {
                cls: "moxu-link",
                text: [change.title, changeStatusLabel(change.status)].filter(Boolean).join(" · "),
              });
              row.addEventListener("click", () => this.plugin.editChange(change));
            }
          }
          if (threads.length) {
            const block = body.createDiv({ cls: "moxu-detail-field" });
            block.createEl("h4", { text: `关联伏笔 ${threads.length}` });
            for (const thread of threads) {
              const planted = thread.planted === chapter.path;
              const row = block.createEl("button", { cls: "moxu-link", text: `${planted ? "埋设" : "兑现"} · ${thread.title}` });
              row.addEventListener("click", () => this.plugin.editThread(thread));
            }
          }
        },
      });
    }
  }

  private renderBatchBar(parent: HTMLElement, chapters: ChapterRecord[], filtered: boolean) {
    const snapshot = this.plugin.snapshot!;
    const bar = parent.createDiv({ cls: "moxu-batch-bar", attr: { role: "region", "aria-label": "批量修改" } });
    const summary = bar.createSpan({ cls: "moxu-batch-summary", text: batchSelectionSummary(this.selectedPaths.size, filtered) });
    summary.setAttribute("aria-live", "polite");
    const statusSelect = bar.createEl("select", { cls: "moxu-select", attr: { "aria-label": "批量设置状态" } });
    statusSelect.createEl("option", { value: "", text: "状态…" });
    for (const status of canonicalStatusValues(this.plugin.knowledgeVocabulary, "chapter")) {
      statusSelect.createEl("option", { value: status, text: this.statusLabel(status) });
    }
    statusSelect.value = this.batchStatusValue;
    const arcSelect = bar.createEl("select", { cls: "moxu-select", attr: { "aria-label": "批量设置所属卷" } });
    arcSelect.createEl("option", { value: "", text: "所属卷…" });
    for (const arc of snapshot.arcs) arcSelect.createEl("option", { value: arc.path, text: arc.title });
    arcSelect.value = this.batchArcValue;
    statusSelect.addEventListener("change", () => {
      this.batchStatusValue = statusSelect.value;
      if (statusSelect.value) {
        this.batchArcValue = "";
        arcSelect.value = "";
      }
    });
    arcSelect.addEventListener("change", () => {
      this.batchArcValue = arcSelect.value;
      if (arcSelect.value) {
        this.batchStatusValue = "";
        statusSelect.value = "";
      }
    });
    const apply = bar.createEl("button", { cls: "mod-cta moxu-batch-apply", text: "应用到已选" });
    const run = (field: BatchField, value: string) => {
      if (field === "status") this.batchStatusValue = value;
      else this.batchArcValue = value;
      const plan = planBatchPropertyChange(chapters, [...this.selectedPaths], field, value, {
        arcs: snapshot.arcs.map((arc) => ({ path: arc.path, title: arc.title })),
        filtered,
      });
      const modal = new BatchConfirmModal(this.app, plan, async () => {
        const paths = plan.updates.map((update) => update.path);
        if (!paths.length) {
          new Notice("所选章节已经是目标值，无需写入。");
          return;
        }
        const result = await this.plugin.batchUpdateChapters(paths, field, value);
        if (result.failed.length) {
          // C6 已刷新真实快照；这里只重绘底层选择条，不能清空选择或把失败当成功。
          // 焦点仍留在失败 Modal，关闭时由 getReturnFocus 找到新的批量操作按钮。
          this.render();
          return result;
        }
        new Notice(`已更新 ${result.updated} 章；正文与未选字段未改动。`);
        this.selectedPaths.clear();
        this.multiSelect = false;
        this.batchStatusValue = "";
        this.batchArcValue = "";
        this.render();
        return result;
      }, {
        triggerElement: apply,
        getReturnFocus: () => this.contentEl.querySelector<HTMLElement>(".moxu-batch-apply")
          ?? this.contentEl.querySelector<HTMLElement>("[data-moxu-batch-toggle]")
          ?? this.contentEl.querySelector<HTMLElement>(".moxu-plan-item input[type='checkbox']"),
        onCloseFocus: () => {
          // 只在关闭时开启一次；覆盖 vault 修改事件在约 350ms 后触发的再次重绘。
          this.batchFocusRestoreUntil = Date.now() + 1000;
        },
      });
      modal.open();
    };
    apply.addEventListener("click", () => {
      if (statusSelect.value) run("status", statusSelect.value);
      else if (arcSelect.value) run("arc", arcSelect.value);
      else new Notice("请先选择要设置的状态或所属卷。");
    });
    bar.createEl("button", { cls: "moxu-link", text: "全选当前结果" }).addEventListener("click", () => {
      const visible = filterOutlineChapters(chapters, this.outlineQuery, this.outlineArcFilter).map((chapter) => chapter.path);
      this.selectedPaths = new Set(selectAllVisible([...this.selectedPaths], visible));
      this.render();
    });
    bar.createEl("button", { cls: "moxu-link", text: "清空" }).addEventListener("click", () => {
      this.selectedPaths.clear();
      this.batchStatusValue = "";
      this.batchArcValue = "";
      this.render();
    });
  }

  /** P-03：列表密度统一收入更多菜单，四页共用 viewPrefs。 */
  private addDensityMenuItems(menu: Menu): void {
    for (const [id, label] of [["dense", "列表密度：紧凑"], ["standard", "列表密度：标准"], ["comfy", "列表密度：宽松"]] as const) {
      menu.addItem((item) => item.setTitle(label)
        .setChecked(this.density === id)
        .onClick(() => {
          if (this.density === id) return;
          this.density = id;
          this.renderedDensity = id;
          void this.plugin.setViewPrefs({ listDensity: id }).then(() => this.render());
          this.render();
        }));
    }
  }

  private planMenu(anchor: HTMLElement) {
    const menu = new Menu();
    menu.addItem((item) => item.setTitle("整理章节顺序（安全模式）").setIcon("sort").onClick(() => {
      this.containerEl.querySelector<HTMLElement>(".moxu-reorder-trigger")?.focus({ preventScroll: true });
      void this.plugin.openReorder();
    }));
    menu.addItem((item) => item.setTitle("新建卷").setIcon("folder-plus").onClick(() => void this.plugin.createArc()));
    menu.addItem((item) => item.setTitle("生成或更新 Bases 视图").setIcon("database").onClick(() => void this.plugin.generateBases()));
    menu.addSeparator();
    this.addDensityMenuItems(menu);
    menu.addSeparator();
    menu.addItem((item) => item.setTitle("编辑当前作品属性").setIcon("settings").onClick(() => {
      if (this.plugin.currentProject) void this.plugin.editProject(this.plugin.currentProject);
    }));
    const rect = anchor.getBoundingClientRect();
    menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 });
  }

  /** C7：规划行内“⋯”的 5 项动作，右键菜单复用同一组。 */
  private planRowMenu(anchor: HTMLElement, chapter: ChapterRecord) {
    const rect = anchor.getBoundingClientRect();
    this.planRowMenuAt(chapter, { x: rect.left, y: rect.bottom + 4 });
  }

  private planRowMenuAt(chapter: ChapterRecord, position: { x: number; y: number }) {
    const menu = new Menu();
    menu.addItem((item) => item.setTitle("打开").setIcon("file-text").onClick(() => void this.plugin.openChapter(chapter.path)));
    menu.addItem((item) => item.setTitle("在伴侣中查看").setIcon("sidebar-right").onClick(() => {
      void this.plugin.openCompanion().then((leaf) => {
        const view = leaf?.view;
        if (view instanceof MoxuView) {
          view.showPage("write");
          void view.selectChapter(chapter.path);
        }
      });
    }));
    menu.addItem((item) => item.setTitle("全部属性").setIcon("list").onClick(() => void this.plugin.editChapterProperties(chapter)));
    menu.addItem((item) => item.setTitle("分屏").setIcon("separator-vertical").onClick(() => void this.plugin.openNote(chapter.path, true)));
    menu.addItem((item) => item.setTitle("复制链接").setIcon("link").onClick(() => {
      const file = this.app.vault.getFileByPath(chapter.path);
      const link = file ? this.app.fileManager.generateMarkdownLink(file, "") : `[[${chapter.path.replace(/\.md$/i, "")}]]`;
      void copyTextToClipboard(link, "已复制章节链接。").catch(() => undefined);
    }));
    menu.showAtPosition(position);
  }

  /** FR-03 / R-01：单一网格 + 7/30 切换；v0.5 只渲染折叠区正文，外层 details 由作品页统一懒建。 */
  private renderWritingHistory(parent: HTMLElement, project: ProjectRecord) {
    const box = parent.createDiv({ cls: "moxu-writing-history" });
    const week = this.plugin.averageRecordedWriting(project.path, 7);
    const fortnight = this.plugin.averageRecordedWriting(project.path, 14);
    const body = box.createDiv({ cls: "moxu-writing-history-body" });
    body.createEl("p", {
      cls: "moxu-muted",
      text: `${TODAY_STATS_NOTE}不跨设备同步，也不补算安装前的历史。`,
    });

    const streak = this.plugin.writingStreakDays(project.path);
    const speed = this.plugin.sessionWritingSpeed(project.path);
    const numbers = body.createDiv({ cls: "moxu-heatmap-numbers" });
    const streakText = numbers.createSpan({ cls: "moxu-heatmap-stat", text: `连续 ${streak} 天` });
    streakText.setAttribute("title", "本设备自然日：今日有记录则含今日；今日未写但昨日有记录时从昨日向前数；任一整日无记录即断。");
    const weekText = numbers.createSpan({
      cls: "moxu-heatmap-stat",
      text: `近 7 天有记录日均 ${week.average.toLocaleString()} 字`,
    });
    weekText.setAttribute("title", `按有记录日（words>0）平均，当前有记录 ${week.recordedDays} 天；近 7 个自然日记录字数之和 ÷ 有记录天数，没有记录时为 0。`);
    const fortnightText = numbers.createSpan({
      cls: "moxu-heatmap-stat",
      text: `近 14 天有记录日均 ${fortnight.average.toLocaleString()} 字`,
    });
    fortnightText.setAttribute("title", `按有记录日（words>0）平均，当前有记录 ${fortnight.recordedDays} 天；没有记录时为 0。`);
    // 本次字数为 0 时不显示速度，避免出现“≈ 0 字/分”。
    if (speed.words > 0) {
      const speedText = numbers.createSpan({
        cls: "moxu-heatmap-stat",
        text: `本次速度约 ${speed.wordsPerMinute.toLocaleString()} 字/分`,
      });
      speedText.setAttribute("title", `本次 ${speed.words.toLocaleString()} 字 / ${Math.max(1, Math.round(speed.elapsedMinutes))} 分钟；仅本次运行有效，重启归零，不写入任何文件。`);
    }

    const toggle = body.createDiv({ cls: "moxu-segmented moxu-heatmap-range", attr: { role: "tablist", "aria-label": "热力图范围" } });
    const rangeButtons: Array<{ days: 7 | 30; button: HTMLButtonElement }> = [];
    for (const days of [7, 30] as const) {
      const active = this.historyRange === days;
      const button = toggle.createEl("button", {
        cls: `moxu-segment ${active ? "is-active" : ""}`,
        text: `${days} 天`,
        attr: { role: "tab", "aria-selected": active ? "true" : "false", tabindex: active ? "0" : "-1", "data-days": String(days) },
      });
      rangeButtons.push({ days, button });
    }
    this.bindRoving(toggle, "data-days");

    const days = this.historyRange;
    const section = body.createDiv({ cls: `moxu-heatmap ${days === 30 ? "is-month" : "is-week"}` });
    // F.2：整张网格只有一个 Tab 停靠点，格不进 Tab 链；活动格由方向键移动。
    const grid = section.createDiv({ cls: "moxu-heatmap-grid", attr: { tabindex: "0", role: "list" } });
    let cells: HTMLElement[] = [];
    let activeIndex = -1;

    /** 当前列数由布局决定（7 天 7；30 天宽版 6、≤700 10），↑↓ 与 Home/End 依赖它。 */
    const columnCount = (): number => {
      const raw = typeof getComputedStyle === "function" ? getComputedStyle(grid).gridTemplateColumns : "";
      const count = raw.split(" ").filter((part) => part && part !== "none").length;
      return count > 0 ? count : (this.historyRange === 7 ? 7 : 6);
    };

    const setActiveCell = (index: number): void => {
      if (!cells.length) return;
      const next = Math.max(0, Math.min(cells.length - 1, index));
      cells.forEach((cell, position) => {
        const on = position === next;
        cell.classList.toggle("is-active", on);
        if (on) cell.setAttribute("aria-current", "date");
        else cell.removeAttribute("aria-current");
      });
      activeIndex = next;
      grid.setAttribute("aria-activedescendant", cells[next]?.id ?? "");
    };

    /** F.2：7/30 切换只重建网格；活动格回「今天」，焦点留在容器，不重建整页。 */
    const paint = (): void => {
      const range = this.historyRange;
      const points = this.plugin.recentWriting(project.path, range);
      const top = Math.max(0, ...points.map((point) => point.words));
      section.className = `moxu-heatmap ${range === 30 ? "is-month" : "is-week"}`;
      grid.style.setProperty("--moxu-heat-columns", String(range === 7 ? 7 : 6));
      grid.setAttribute("aria-label", `近 ${range} 天写作量，方向键浏览`);
      grid.empty();
      cells = points.map((point, index) => {
        const cell = grid.createSpan({
          cls: `moxu-heatmap-cell level-${heatLevel(point.words, top)}`,
          attr: {
            id: `${this.heatUid}-${index}`,
            role: "listitem",
            title: `${point.date}：${point.words.toLocaleString()} 字`,
            "aria-label": `${point.date}，${point.words.toLocaleString()} 字`,
          },
        });
        cell.dataset.words = String(point.words);
        return cell;
      });
      activeIndex = -1;
      setActiveCell(cells.length - 1);
    };

    grid.addEventListener("keydown", (event) => {
      if (!cells.length) return;
      const current = activeIndex >= 0 ? activeIndex : cells.length - 1;
      const next = heatmapKeyboardTarget(event.key, current, columnCount(), cells.length);
      if (next === undefined) return;
      event.preventDefault();
      setActiveCell(next);
    });

    paint();
    section.createSpan({ cls: "moxu-heatmap-legend", text: "少 ▢▢▣▢ 多" });

    for (const entry of rangeButtons) {
      entry.button.addEventListener("click", () => {
        if (this.historyRange === entry.days) return;
        this.historyRange = entry.days;
        for (const other of rangeButtons) {
          const on = other === entry;
          other.button.classList.toggle("is-active", on);
          other.button.setAttribute("aria-selected", on ? "true" : "false");
          other.button.tabIndex = on ? 0 : -1;
        }
        paint();
        grid.focus();
      });
    }
  }

  /**
   * 落点预览：以落点瞬间的磁盘快照建立版本基线。
   *
   * 修 D1：基线不再取自上一次渲染的 chapters，因此「先外部改稿、再拖拽」不会再误报
   * 「文件已变化」；同时按拖拽开始的毫秒时间戳识别拖拽期间被写入的章节，
   * 保留 FR-01 验收 4 的拦截能力。
   */
  private async prepareReorderPreview(
    draggedPath: string,
    targetPath: string,
    edge: ChapterDropEdge,
  ): Promise<void> {
    const projectPath = this.plugin.currentProject?.path;
    const dragStartedAt = this.dragStartedAt;
    this.dragStartedAt = undefined;
    const snapshot = await this.plugin.reloadSnapshot(true);
    if (!snapshot || this.closed || this.plugin.currentProject?.path !== projectPath) return;
    // N1：snapshot.chapters 是读取完成顺序，必须先按显示顺序（sortChapters）再算落点，
    // 否则 planReorder 会按内部扫描顺序重排全书 order。
    const chapters = sortChapters(snapshot.chapters);
    const resolution = resolveReorderDropFromChapters({
      chapters: snapshot.chapters,
      draggedPath,
      targetPath,
      edge,
      modifiedSince: dragStartedAt,
    });
    if (resolution.status === "changed") {
      const names = resolution.changed.slice(0, 3).map((path) => this.plugin.repo.displayTitle(path)).join("、");
      const more = resolution.changed.length > 3 ? ` 等 ${resolution.changed.length} 章` : "";
      new Notice(`拖拽期间章节文件发生变化：${names}${more}；已中止排序，请重新拖拽。`, 10000);
      this.render();
      return;
    }
    if (resolution.status !== "ok") return;
    const dragged = chapters.find((candidate) => candidate.path === draggedPath);
    const target = chapters.find((candidate) => candidate.path === targetPath);
    if (!dragged || !target) return;
    const reorder = planReorder(chapters, resolution.plan.orderedPaths);
    this.reorderPreview = {
      orderedPaths: resolution.plan.orderedPaths,
      versions: resolution.versions,
      affected: new Set(reorder.updates.map((update) => update.path)),
      updates: reorder.updates.length,
      draggedTitle: dragged.title,
      targetTitle: target.title,
      edge,
    };
    this.render();
  }

  /** 拖拽落点预览条：确认前只展示变更集，Esc/取消不写文件。 */
  private renderReorderPreview(parent: HTMLElement) {
    const preview = this.reorderPreview;
    if (!preview) return;
    const bar = parent.createDiv({ cls: "moxu-reorder-preview", attr: { role: "status", "aria-live": "polite" } });
    bar.createSpan({
      text: `将把「${preview.draggedTitle}」移到「${preview.targetTitle}」${preview.edge === "before" ? "之前" : "之后"} · 影响 ${preview.updates} 个 order`,
    });
    const actions = bar.createDiv({ cls: "moxu-reorder-preview-actions" });
    actions.createEl("button", { cls: "mod-cta", text: "确认" }).addEventListener("click", () => {
      const orderedPaths = preview.orderedPaths;
      const versions = preview.versions;
      void this.plugin.reorderChapters(orderedPaths, versions).then(() => {
        this.reorderPreview = undefined;
        this.render();
      }).catch((error) => {
        // 外部修改或重复 order 时不写入，保留预览条并提示原因。
        new Notice(error instanceof Error ? error.message : String(error), 10000);
      });
    });
    actions.createEl("button", { cls: "moxu-button", text: "取消" }).addEventListener("click", () => {
      this.reorderPreview = undefined;
      this.render();
    });
  }

  private statusMenu(anchor: HTMLElement, chapter: ChapterRecord) {
    const menu = new Menu();
    for (const status of canonicalStatusValues(this.plugin.knowledgeVocabulary, "chapter")) {
      menu.addItem((item) => item.setTitle(this.statusLabel(status)).setChecked(chapter.status === status).onClick(() => {
        this.run(() => this.plugin.updateChapter(chapter, "status", status));
      }));
    }
    menu.showAtMouseEvent(new MouseEvent("click", { clientX: anchor.getBoundingClientRect().left, clientY: anchor.getBoundingClientRect().bottom }));
  }

  private statusLabel(status: string): string {
    return chapterStatusLabel(status);
  }

  /** 变化检索、人物/状态筛选与清空恢复共用同一套领域检索和排序。 */
  private collectChangeResults(chapters: ChapterRecord[]) {
    const snapshot = this.plugin.snapshot!;
    const hasSearch = !!this.changeQuery.trim() || !!this.changeField;
    const searched = searchChanges(snapshot.changes, chapters, snapshot.entities, {
      query: this.changeQuery,
      characterPath: this.changeCharacter,
      status: this.changeStatus,
      ...(this.changeField ? { field: this.changeField } : {}),
    });
    if (!hasSearch) {
      const order = new Map(sortChapters(chapters).map((chapter, index) => [chapter.path, index]));
      searched.sort((a, b) => {
        const ai = a.change.chapter && !a.change.chapter.startsWith("missing:") ? order.get(a.change.chapter) : undefined;
        const bi = b.change.chapter && !b.change.chapter.startsWith("missing:") ? order.get(b.change.chapter) : undefined;
        return (ai ?? Number.MAX_SAFE_INTEGER) - (bi ?? Number.MAX_SAFE_INTEGER) || a.change.title.localeCompare(b.change.title, "zh-CN");
      });
    }
    return { hasSearch, searched, changes: searched.map((item) => item.change) };
  }

  private changeScroller(): HTMLElement | undefined {
    return this.contentEl?.querySelector<HTMLElement>(".moxu-main") ?? undefined;
  }

  /** 在第一次检索/筛选改变状态前记录现场；同一轮检索内不覆盖最初快照。 */
  private rememberChangeSearchReturn(): void {
    if (this.changeSearchSession) return;
    this.changeSearchSession = true;
    // 跨页动作可能直接带入查询词；没有经过原列表时，不能把它误当成待恢复现场。
    if (this.changeQuery.trim() || this.changeField) return;
    const { changes } = this.collectChangeResults(this.latestChapters());
    const scroller = this.changeScroller();
    const scrollTop = scroller?.scrollTop ?? this.tabScroll?.get(this.scrollKey()) ?? 0;
    const anchor = this.changeScrollAnchor(scroller);
    this.changeSearchReturn = {
      query: this.changeQuery,
      field: this.changeField,
      status: this.changeStatus,
      character: this.changeCharacter,
      shown: this.changeShown,
      scrollTop,
      ...anchor,
      paths: changes.map((change) => change.path),
    };
  }

  private changeScrollAnchor(scroller: HTMLElement | undefined): { anchorPath?: string; anchorOffset?: number } {
    if (!scroller) return {};
    const scrollerTop = scroller.getBoundingClientRect().top;
    const cards = [...scroller.querySelectorAll<HTMLElement>(".moxu-change-card[data-change-path]")];
    const card = cards.find((item) => item.getBoundingClientRect().bottom > scrollerTop + 1)
      ?? cards[cards.length - 1];
    const path = card?.dataset.changePath;
    if (!card || !path) return {};
    return { anchorPath: path, anchorOffset: card.getBoundingClientRect().top - scrollerTop };
  }

  /** 不借助“清除”按钮手动回到无查询状态后，下一轮筛选重新记录现场。 */
  private endManualChangeSearch(): void {
    this.changeSearchSession = false;
    this.changeSearchReturn = undefined;
  }

  private clearChangeSearch(): void {
    clearTimeout(this.changeQueryTimer);
    const restore = this.changeSearchReturn;
    this.changeSearchReturn = undefined;
    this.changeSearchSession = false;
    this.pendingChangeScroll = undefined;
    this.changeQuery = restore?.query ?? "";
    this.changeField = restore?.field ?? "";
    this.changeStatus = restore?.status ?? "all";
    this.changeCharacter = restore?.character;
    this.changeShown = restore?.shown ?? this.changeShown;

    if (restore) {
      // 只有原结果顺序仍完整一致时才恢复旧批次和滚动；否则安全回到列表顶部。
      const { changes } = this.collectChangeResults(this.latestChapters());
      const valid = sameOrderedPaths(restore.paths, changes.map((change) => change.path));
      if (valid) {
        this.pendingChangeScroll = {
          top: restore.scrollTop,
          anchorPath: restore.anchorPath,
          anchorOffset: restore.anchorOffset,
        };
      } else {
        this.changeShown = 50;
        const scroller = this.changeScroller();
        if (scroller) scroller.scrollTop = 0;
        this.tabScroll?.set(this.scrollKey(), 0);
      }
    } else if (!this.pendingChangeScroll) {
      const scroller = this.changeScroller();
      if (scroller) scroller.scrollTop = 0;
      this.tabScroll?.set(this.scrollKey(), 0);
    }
    this.render();
  }

  private scheduleChangeScroll(parent: HTMLElement): void {
    const pending = this.pendingChangeScroll;
    if (!pending) return;
    const apply = () => {
      if (this.pendingChangeScroll !== pending || !parent.isConnected) return;
      this.pendingChangeScroll = undefined;
      const scroller = parent.closest<HTMLElement>(".moxu-main") ?? this.changeScroller();
      if (!scroller) return;
      scroller.scrollTop = pending.top;
      if (pending.anchorPath) {
        const anchor = [...scroller.querySelectorAll<HTMLElement>(".moxu-change-card[data-change-path]")]
          .find((card) => card.dataset.changePath === pending.anchorPath);
        if (anchor && pending.anchorOffset !== undefined) {
          // 先按原位置恢复，再用同一卡片相对滚动区的位移修正高度/排版变化。
          const delta = anchor.getBoundingClientRect().top
            - scroller.getBoundingClientRect().top - pending.anchorOffset;
          scroller.scrollTop = Math.max(0, pending.top + delta);
        }
      }
      this.tabScroll?.set(this.scrollKey(), scroller.scrollTop);
    };
    // 等本批卡片完成布局后再设置，避免被随后的 scrollHeight 变化钳制为 0。
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(apply);
    else setTimeout(apply, 0);
  }

  private refreshChangeResults(): void {
    const host = this.changeResultsHost;
    if (!host || !host.isConnected) {
      this.render();
      return;
    }
    const chapters = this.latestChapters?.() ?? this.plugin.snapshot?.chapters ?? [];
    this.paintChangeResults(host, chapters);
  }

  private renderChangesBody(parent: HTMLElement, chapters: ChapterRecord[]) {
    this.changeListHandle = undefined;
    const snapshot = this.plugin.snapshot!;
    const characters = snapshot.entities.filter((entity) => entity.kind === "character");
    const filters = parent.createDiv({ cls: "moxu-change-filters moxu-change-search-tools" });
    filters.createSpan({ text: "人物" });
    const select = filters.createEl("select", { attr: { "aria-label": "按人物筛选人物变化" } });
    select.createEl("option", { text: "全部人物", value: "" });
    for (const character of characters) {
      select.createEl("option", {
        text: character.title,
        value: character.path,
        attr: this.changeCharacter === character.path ? { selected: "" } : {},
      });
    }
    if (this.changeCharacter && !characters.some((entity) => entity.path === this.changeCharacter)) {
      select.createEl("option", { text: this.plugin.repo.displayTitle(this.changeCharacter), value: this.changeCharacter, attr: { selected: "" } });
    }
    select.addEventListener("change", () => {
      this.rememberChangeSearchReturn();
      this.changeCharacter = select.value || undefined;
      this.changeShown = 50;
      this.refreshChangeResults();
    });

    const search = filters.createDiv({ cls: "moxu-search-box moxu-change-query" });
    search.append(icon("search", 14));
    const query = search.createEl("input", {
      cls: "moxu-search",
      attr: { type: "search", placeholder: "搜索人物变化标题、字段、来源章或人物…", "aria-label": "搜索人物变化" },
    });
    query.value = this.changeQuery;
    query.addEventListener("input", (event) => {
      this.rememberChangeSearchReturn();
      this.changeQuery = query.value;
      if (!this.changeQuery.trim() && !this.changeField) this.endManualChangeSearch();
      if ((event as InputEvent).isComposing) return;
      clearTimeout(this.changeQueryTimer);
      // H5：保留 250ms 防抖；到点只做结果区 keyed 更新，不整页重建。
      this.changeQueryTimer = setTimeout(() => { this.changeShown = 50; this.refreshChangeResults(); }, 250);
    });
    query.addEventListener("compositionend", () => {
      clearTimeout(this.changeQueryTimer);
      if (!this.changeQuery.trim() && !this.changeField) this.endManualChangeSearch();
      this.changeShown = 50;
      this.refreshChangeResults();
    });
    const field = filters.createEl("select", { cls: "moxu-select", attr: { "aria-label": "搜索人物变化字段" } });
    const fieldLabels: Record<ChangeSearchField, string> = {
      title: "标题",
      pressure: CHANGE_FIELD_LABELS.pressure,
      options: CHANGE_FIELD_LABELS.options,
      plan: CHANGE_FIELD_LABELS.plan,
      choice: CHANGE_FIELD_LABELS.choice,
      inaction: CHANGE_FIELD_LABELS.inaction,
      action: CHANGE_FIELD_LABELS.action,
      consequence: CHANGE_FIELD_LABELS.consequence,
      cost: CHANGE_FIELD_LABELS.cost,
      after: CHANGE_FIELD_LABELS.after,
      evidence: CHANGE_FIELD_LABELS.evidence,
      chapterTitle: "来源章标题",
      characterName: "人物名",
    };
    field.createEl("option", { value: "", text: "全部可搜索字段" });
    for (const value of CHANGE_SEARCH_TEXT_FIELDS) {
      field.createEl("option", { value, text: fieldLabels[value], attr: this.changeField === value ? { selected: "" } : {} });
    }
    field.addEventListener("change", () => {
      this.rememberChangeSearchReturn();
      this.changeField = (field.value || "") as "" | ChangeSearchField;
      if (!this.changeQuery.trim() && !this.changeField) this.endManualChangeSearch();
      this.changeShown = 50;
      this.refreshChangeResults();
    });
    const status = filters.createEl("select", { cls: "moxu-select", attr: { "aria-label": "人物变化状态筛选" } });
    for (const [value, label] of [["all", "全部状态"], ["planned", changeStatusLabel("planned")], ["actual", changeStatusLabel("actual")]] as const) {
      status.createEl("option", { value, text: label, attr: this.changeStatus === value ? { selected: "" } : {} });
    }
    status.addEventListener("change", () => {
      this.rememberChangeSearchReturn();
      this.changeStatus = status.value as typeof this.changeStatus;
      this.changeShown = 50;
      this.refreshChangeResults();
    });
    // T-06：AND 规则收进提示，不在默认界面占一行说明。
    const searchRuleNote = "空格分隔的多个词按 AND，可分别命中不同字段；选定字段后各词须同在该字段。不搜人物变化正文与未知 YAML。";
    filters.setAttribute("title", searchRuleNote);
    filters.setAttribute("aria-description", searchRuleNote);
    filters.setAttribute("data-search-rule", searchRuleNote);

    const results = parent.createDiv({ cls: "moxu-change-results" });
    this.changeResultsHost = results;
    this.paintChangeResults(results, chapters);
  }

  /** H5：变化结果区独立重绘；卡片列表虚拟化挂载 ≤20 张，分页与筛选语义不变。 */
  private paintChangeResults(host: HTMLElement, chapters: ChapterRecord[]) {
    host.empty();
    this.changeListHandle = undefined;
    const snapshot = this.plugin.snapshot!;
    const { hasSearch, searched, changes } = this.collectChangeResults(chapters);
    const invalidChanges = snapshot.changes.filter((change) => change.readError || change.parseError);
    if (invalidChanges.length) {
      const warning = host.createDiv({ cls: "moxu-banner is-warning", attr: { role: "alert" } });
      warning.createEl("p", { text: `${invalidChanges.length} 条人物变化未纳入搜索；即使结果为 0，也不能说全库没有这个词。` });
      const details = warning.createEl("details", { cls: "moxu-invalid-change-details" });
      details.createEl("summary", { text: `查看未完成记录 ${invalidChanges.length} 条（完整路径与原因）` });
      this.lazyNativeDetails(details, this.invalidChangesExpanded, (body) => {
        for (const change of invalidChanges) {
          const row = body.createDiv({ cls: "moxu-invalid-change", attr: { "data-path": change.path } });
          row.createEl("p", { cls: "moxu-invalid-change-title", text: change.title });
          row.createEl("p", { cls: "moxu-muted moxu-invalid-change-path", text: change.path });
          row.createEl("p", {
            cls: "moxu-soft-warning",
            text: change.readError
              ? `原因：读取失败：${change.readError}`
              : `原因：YAML/属性解析失败：${change.parseError ?? "人物变化无法解析"}`,
          });
          row.createEl("button", { cls: "moxu-link", text: `打开未完成记录：${change.title}` })
            .addEventListener("click", () => void this.plugin.openNote(change.path));
        }
      }, "moxu-invalid-change-body");
      details.addEventListener("toggle", () => { this.invalidChangesExpanded = details.open; });
    }
    if (hasSearch) {
      host.createEl("p", { cls: "moxu-muted", text: `找到 ${searched.length} 条人物变化${this.changeCharacter ? " · 已叠加人物显式关系" : ""}${this.changeStatus !== "all" ? ` · 状态${changeStatusLabel(this.changeStatus)}` : ""}${this.changeQuery ? ` · 查询“${this.changeQuery.trim()}”` : ""}` });
    }

    if (!changes.length) {
      this.emptyState(
        host,
        hasSearch ? "当前搜索与筛选没有人物变化" : this.changeCharacter ? "这个人物还没有人物变化" : "还没有人物变化",
        hasSearch ? "可清空查询、字段、人物与状态筛选后重试；无效 YAML 或读取失败的变化仍单独列在上方。"
          : "可从本章的一次选择、一次有意不行动或一次认知变化开始。无需填满所有字段，也不必每章都有记录。",
      );
      if (hasSearch) {
        const actions = host.createDiv({ cls: "moxu-empty-actions" });
        actions.createEl("button", {
          cls: "moxu-button", text: "清除查询与筛选",
        }).addEventListener("click", () => this.clearChangeSearch());
      }
      this.scheduleChangeScroll(host);
      return;
    }

    const listEl = host.createDiv({ cls: `moxu-change-list ${hasSearch ? "is-search-results" : ""}`, attr: { "data-list": "changes" } });
    const visibleChanges = changes.slice(0, this.changeShown);
    const matchesByPath = new Map(searched.map((item) => [item.change.path, item.matches]));
    const changesByPath = new Map(snapshot.changes.map((item) => [item.path, item]));
    const rowHeight = this.renderedDensity === "dense" ? 110 : this.renderedDensity === "comfy" ? 170 : 140;
    const list = new VirtualList<import("../domain/changes").ChangeRecord>({
      container: listEl,
      items: visibleChanges,
      keyOf: (change) => change.path,
      render: (change) => this.buildChangeCard(change, hasSearch, matchesByPath.get(change.path) ?? [], changesByPath),
      rowHeight,
      maxMounted: 10,
      fallbackRows: 10,
      overscan: 2,
    });
    this.registerVirtualList(list);
    this.changeListHandle = { host, list, hasSearch, visible: visibleChanges, changesTotal: changes.length };
    if (changes.length > visibleChanges.length) {
      const pager = host.createDiv({ cls: "moxu-change-pager" });
      pager.createSpan({ cls: "moxu-muted", text: `已显示 ${visibleChanges.length} / 共 ${changes.length} 条` });
      pager.createEl("button", { cls: "moxu-button", text: `继续显示剩余 ${changes.length - visibleChanges.length} 条` }).addEventListener("click", () => {
        this.changeShown += 50;
        this.refreshChangeResults();
      });
    } else if (changes.length > 50) {
      host.createEl("p", { cls: "moxu-muted", text: "已显示当前筛选的全部人物变化", attr: { tabindex: "-1" } });
    }
    this.scheduleChangeScroll(host);
  }

  private buildChangeCard(
    change: import("../domain/changes").ChangeRecord,
    hasSearch: boolean,
    matches: import("../domain/change-search").ChangeSearchMatch[],
    changesByPath: Map<string, import("../domain/changes").ChangeRecord>,
  ): HTMLElement {
    const card = document.createElement("article");
    card.className = `moxu-change-card change-${change.status}`;
    card.setAttribute("data-change-path", change.path);
    card.setAttribute("data-density", this.renderedDensity);
    const head = card.createDiv({ cls: "moxu-change-head" });
    const title = head.createEl("button", { cls: "moxu-link moxu-change-title", text: change.title });
    title.addEventListener("click", () => this.plugin.editChange(change));
    head.createSpan({
      cls: `moxu-change-kind ${change.status === "actual" ? "is-actual" : "is-planned"}`,
      text: change.status === "actual" || change.status === "planned" ? changeStatusLabel(change.status)
        : change.status ? `旧状态：${change.status}` : "未设置状态",
    });
    const source = card.createDiv({ cls: "moxu-change-source" });
    if (change.chapter && !change.chapter.startsWith("missing:") && !change.chapter.startsWith("ambiguous:")) {
      const chapterButton = source.createEl("button", { cls: "moxu-link", text: `来源：${this.plugin.repo.displayTitle(change.chapter)}` });
      chapterButton.addEventListener("click", () => this.navigateToChapter(change.chapter!));
    } else {
      const name = change.chapter?.startsWith("ambiguous:") ? change.chapter.slice("ambiguous:".length) : change.chapter?.slice("missing:".length);
      source.createSpan({ cls: "moxu-soft-warning", text: change.chapter ? `来源${change.chapter.startsWith("ambiguous:") ? "有多个同名目标" : "未解析"}：${name ?? ""}` : "尚未指定来源章节" });
    }
    if (change.evidence) source.createSpan({ text: `定位：${change.evidence}` });

    if (change.characters.length) {
      const people = card.createDiv({ cls: "moxu-change-people" });
      for (const reference of change.characters) {
        const name = reference.startsWith("ambiguous:") ? `歧义：${reference.slice("ambiguous:".length)}` : reference.startsWith("missing:") ? reference.slice("missing:".length) : this.plugin.repo.displayTitle(reference);
        const person = people.createEl("button", { cls: "moxu-chip", text: name, attr: { "aria-label": `只看 ${name} 的人物变化` } });
        person.addEventListener("click", () => { this.changeCharacter = reference; this.refreshChangeResults(); });
      }
    }

    // T-11：默认只显示核心选择/计划摘要；完整字段明细收进 details，一次点击可达。
    const coreText = change.status === "planned"
      ? change.plan
      : change.status === "actual"
        ? change.choice || change.inaction || change.action || change.consequence
        : change.plan || change.choice || change.consequence;
    if (coreText) {
      const core = card.createDiv({ cls: "moxu-change-core" });
      core.createEl("p", { text: coreText });
    }
    const allDetails = [
      ["pressure", change.pressure], ["options", change.options], ["plan", change.plan],
      ["choice", change.choice], ["inaction", change.inaction], ["action", change.action],
      ["consequence", change.consequence], ["cost", change.cost], ["after", change.after],
    ] as const;
    const filled = allDetails.filter(([, value]) => value);
    if (filled.length) {
      this.lazyDetails(card, {
        cls: "moxu-fold moxu-change-fields",
        summary: (summary) => { summary.createSpan({ text: "字段明细" }); },
        build: (body) => {
          for (const [key, value] of filled) {
            const row = body.createDiv({ cls: "moxu-change-detail" });
            row.createSpan({ text: CHANGE_FIELD_LABELS[key] });
            row.createEl("p", { text: value! });
          }
        },
      });
    }
    if (hasSearch) {
      const shownMatches = matches.slice(0, 3);
      const matchList = card.createDiv({ cls: "moxu-change-search-matches" });
      for (const match of shownMatches) {
        const row = matchList.createDiv({ cls: "moxu-change-search-match" });
        row.createSpan({ cls: "moxu-proof-rule", text: `${match.label}${match.metadata ? " · 元数据" : ""}` });
        row.createEl("p", { text: match.snippet });
      }
      if (matches.length > 3) {
        const more = matchList.createEl("details");
        more.createEl("summary", { text: `展开全部 ${matches.length} 个命中字段` });
        for (const match of matches.slice(3)) {
          const row = more.createDiv({ cls: "moxu-change-search-match" });
          row.createSpan({ cls: "moxu-proof-rule", text: `${match.label}${match.metadata ? " · 元数据" : ""}` });
          row.createEl("p", { text: match.snippet });
        }
      }
    }
    if (change.prior.length && !hasSearch) {
      const prior = card.createDiv({ cls: "moxu-change-prior" });
      prior.createSpan({ text: "显式前因" });
      for (const reference of change.prior) {
        const record = changesByPath.get(reference);
        const button = prior.createEl("button", {
          cls: "moxu-link",
          text: record?.title ?? this.plugin.repo.displayTitle(reference),
        });
        button.addEventListener("click", () => {
          if (record) this.plugin.editChange(record);
          else new Notice("找不到这条前因记录；可在“核对”中查看。");
        });
      }
    }
    if (change.status === "actual") renderReviewChip(card, this.reviewHost(), this.reviewTarget("change-actual", change));
    const actions = card.createDiv({ cls: "moxu-change-actions" });
    actions.createEl("button", { cls: "moxu-link", text: "编辑中文属性" }).addEventListener("click", () => this.plugin.editChange(change));
    if (change.chapter && !change.chapter.startsWith("missing:") && !change.chapter.startsWith("ambiguous:")) {
      const sourceFocus = `change-source:${change.path}`;
      const sourceButton = actions.createEl("button", {
        cls: "moxu-link", text: "来源章",
        attr: { "data-return-focus": encodeReturnFocus(sourceFocus) },
      });
      sourceButton.addEventListener("click", () => {
        this.beginNavigationReturn(change.chapter!, sourceFocus);
        this.navigateToChapter(change.chapter!);
      });
    }
    const noteFocus = `change-note:${change.path}`;
    const noteButton = actions.createEl("button", {
      cls: "moxu-link", text: "打开原笔记",
      attr: { "data-return-focus": encodeReturnFocus(noteFocus) },
    });
    noteButton.addEventListener("click", () => {
      this.beginNavigationReturn(change.path, noteFocus);
      void this.plugin.openNote(change.path);
    });
    return card;
  }

  private renderBible(parent: HTMLElement) {
    const snapshot = this.plugin.snapshot!;
    const entities = snapshot.entities;
    const toolbar = parent.createDiv({ cls: "moxu-toolbar moxu-bible-tools" });
    toolbar.createEl("h2", { cls: "moxu-toolbar-title", text: "设定" });
    const addEntity = toolbar.createEl("button", { cls: "moxu-button", text: "新建设定" });
    addEntity.prepend(icon("plus", 14));
    addEntity.addEventListener("click", (event) => {
      const menu = new Menu();
      for (const kind of ENTITY_KIND_ORDER) {
        menu.addItem((item) => item.setTitle(ENTITY_KIND_LABELS[kind]).onClick(() => void this.plugin.createEntity(kind)));
      }
      const rect = addEntity.getBoundingClientRect();
      menu.showAtMouseEvent(new MouseEvent("click", { clientX: rect.left, clientY: rect.bottom }));
      event.stopPropagation();
    });
    this.renderToolbarDensityMenu(toolbar);

    if (!entities.length) {
      this.emptyState(parent, {
        title: "先写一个正在做选择的人",
        description: "设定不是百科：先写清人物想要什么、怕什么、不能越过什么；世界规则只需要写会限制情节的那几条。",
        primary: { label: "新建人物", onClick: () => void this.plugin.createEntity("character") },
        secondary: { label: "新建世界规则", onClick: () => void this.plugin.createEntity("rule") },
        hint: "设定可以被正文链接；未链接的名字会在“线索 → 核对 → 提及”里提醒，但不会自动补链。",
      });
      return;
    }

    // 类型 chips（横向滚动） + 搜索 + 视图切换；不新增一级页。
    // B-02：文案统一 7 类；只渲染有数据的类型 + 全部 N，0 条不占位。
    const chips = parent.createDiv({ cls: "moxu-chip-row", attr: { role: "group", "aria-label": "设定类型" } });
    const kinds: Array<{ kind: string; label: string }> = [
      { kind: "", label: "全部" },
      ...ENTITY_KIND_ORDER.map((kind) => ({ kind, label: ENTITY_KIND_LABELS[kind] })),
    ];
    for (const item of kinds) {
      const count = item.kind ? entities.filter((entity) => entity.kind === item.kind).length : entities.length;
      if (item.kind && count === 0) continue;
      const active = this.bibleKind === item.kind;
      const chip = chips.createEl("button", {
        cls: `moxu-chip ${active ? "is-active" : ""}`,
        text: `${item.label} ${count}`,
        attr: { "aria-pressed": active ? "true" : "false" },
      });
      chip.addEventListener("click", () => { this.bibleKind = item.kind; this.selectedBiblePath = undefined; this.render(); });
    }

    const controls = parent.createDiv({ cls: "moxu-bible-controls" });
    const search = controls.createDiv({ cls: "moxu-search-box" });
    search.append(icon("search", 14));
    const input = search.createEl("input", {
      cls: "moxu-search moxu-bible-search",
      attr: { type: "search", placeholder: "搜索人物、地点、规则或状态", "aria-label": "搜索设定" },
    });
    input.value = this.bibleFilter;
    this.bindSearchInput(input, (value) => { this.bibleFilter = value; });
    const views = controls.createDiv({ cls: "moxu-segmented", attr: { role: "tablist", "aria-label": "设定视图" } });
    for (const meta of BIBLE_SUBVIEW_META) {
      const active = this.bibleSubview === meta.id;
      views.createEl("button", {
        cls: `moxu-segment ${active ? "is-active" : ""}`,
        text: meta.label,
        attr: { role: "tab", "aria-selected": active ? "true" : "false", tabindex: active ? "0" : "-1", "data-subview": meta.id },
      }).addEventListener("click", () => {
        this.preserveCurrentScroll();
        this.clearNavigationReturn();
        this.bibleSubview = meta.id;
        this.renderKeepingSegmentFocus(`.moxu-bible-controls .moxu-segmented [data-subview="${meta.id}"]`);
      });
    }
    this.bindRoving(views, "data-subview");
    const sort = controls.createEl("select", { cls: "moxu-select", attr: { "aria-label": "人物排序" } });
    for (const [value, label] of [["appearance", "出场次数"], ["modified", "最近修改"], ["name", "姓名"]] as const) {
      sort.createEl("option", { value, text: label, attr: this.bibleSort === value ? { selected: "" } : {} });
    }
    sort.addEventListener("change", () => {
      this.bibleSort = sort.value === "modified" ? "modified" : sort.value === "name" ? "name" : "appearance";
      this.render();
    });

    const query = this.bibleFilter.trim().toLocaleLowerCase();
    const filtered = entities.filter((entity) => {
      if (this.bibleKind && entity.kind !== this.bibleKind) return false;
      if (!query) return true;
      return [entity.title, entity.summary, entity.state, entity.desire, entity.fear, entity.boundary, entity.rule, entity.limit, entity.cost, ...(entity.aliases ?? [])]
        .filter(Boolean).join(" ").toLocaleLowerCase().includes(query);
    });
    if (!filtered.length) {
      const kindLabel = kinds.find((item) => item.kind === this.bibleKind)?.label;
      const creatingKind = this.bibleKind === "rule" ? "rule"
        : this.bibleKind === "location" ? "location"
          : this.bibleKind === "background" ? "background"
            : this.bibleKind === "faction" ? "faction"
              : this.bibleKind === "item" ? "item" : "character";
      this.emptyState(parent, {
        title: query ? "没有匹配的设定" : kindLabel ? `还没有${kindLabel}` : "没有可显示的设定",
        description: query
          ? `“${this.bibleFilter.trim()}”没有命中当前类型。搜索只匹配设定字段，不读正文。`
          : `${kindLabel ?? "这一类"}还没有条目；空类型不影响其他类型。`,
        primary: query
          ? { label: "清除筛选", onClick: () => { this.bibleFilter = ""; this.bibleKind = ""; this.render(); } }
          : { label: `新建${kindLabel ?? "人物"}`, onClick: () => void this.plugin.createEntity(creatingKind) },
        secondary: { label: "查看全部类型", onClick: () => { this.bibleFilter = ""; this.bibleKind = ""; this.render(); } },
      });
      return;
    }

    if (this.bibleSubview === "cast") {
      this.renderCastMatrix(parent, filtered);
      return;
    }

    const characters = filtered.filter((entity) => entity.kind === "character");
    if (characters.length) {
      this.renderCharacterWorkspace(parent, characters, entities);
    } else if (this.bibleKind === "character") {
      this.emptyState(parent, {
        title: "还没有人物",
        description: "人物是设定的主轴：写清欲望、恐惧、缺陷与边界，剧情才有选择与代价。",
        primary: { label: "新建人物", onClick: () => void this.plugin.createEntity("character") },
        hint: "其他类型（地点、规则、势力等）仍在下方卡片视图。",
      });
    }

    // 非人物类型：默认全部折叠，summary 只显示名称+计数；未展开不构建卡片（B-12/B-13）。
    for (const kind of ENTITY_KIND_ORDER) {
      if (kind === "character") continue;
      const items = filtered.filter((entity) => entity.kind === kind);
      if (!items.length) continue;
      const savedOpen = this.bibleGroupState.get(kind);
      const open = savedOpen ?? (query.length > 0);
      this.lazyDetails(parent, {
        cls: "moxu-bible-group",
        open,
        onToggle: (next) => { this.bibleGroupState.set(kind, next); },
        summary: (summary) => {
          summary.addClass("moxu-bible-summary");
          summary.createSpan({ text: `${ENTITY_KIND_LABELS[kind]} · ${items.length}` });
        },
        bodyCls: "moxu-entity-grid",
        build: (grid) => {
          for (const entity of items) {
            const card = grid.createEl("article", { cls: "moxu-entity-card" });
            const head = card.createDiv({ cls: "moxu-entity-card-head" });
            const openNote = head.createEl("button", { cls: "moxu-link moxu-entity-title", text: entity.title });
            openNote.addEventListener("click", () => void this.plugin.openNote(entity.path));
            const edit = head.createEl("button", { cls: "moxu-link", text: "编辑要点" });
            edit.addEventListener("click", () => void this.plugin.editEntity(entity));
            const detail = entity.desire || entity.rule || entity.summary || entity.state;
            if (detail) card.createEl("p", { text: detail.slice(0, 180) });
            const constraints = [
              entity.fear && `恐惧 ${entity.fear}`,
              entity.boundary && `边界 ${entity.boundary}`,
              entity.cost && `代价 ${entity.cost}`,
              entity.limit && `限制 ${entity.limit}`,
            ].filter(Boolean);
            if (constraints.length) {
              const row = card.createDiv({ cls: "moxu-entity-constraints" });
              for (const text of constraints.slice(0, 2)) row.createSpan({ text: text!.slice(0, 100) });
            }
            // B-14：详情与显式引用默认关闭，展开才构建。
            this.lazyDetails(card, {
              cls: "moxu-entity-card-detail",
              open: this.expandedEntityCards.has(entity.path),
              onToggle: (next) => {
                if (next) this.expandedEntityCards.add(entity.path);
                else this.expandedEntityCards.delete(entity.path);
              },
              summary: (summary) => { summary.createSpan({ text: "详情与显式引用" }); },
              bodyCls: "moxu-entity-card-detail-body",
              build: (body) => {
                this.renderEntityDetail(body, entity);
                const referenceHost = body.createDiv({ cls: "moxu-reference-mount" });
                this.mountReferencePanel(referenceHost, entity);
              },
            });
          }
        },
      });
    }
  }

  /** 人物主从视图：左列表 + 右详情；≤900 时详情落到列表下方。 */
  private renderCharacterWorkspace(parent: HTMLElement, characters: EntityRecord[], all: EntityRecord[]) {
    const snapshot = this.plugin.snapshot!;
    const chapters = this.latestChapters();
    const matrix = buildCastMatrix(chapters, characters, snapshot.arcs);
    const rowByPath = new Map(matrix.rows.map((row) => [row.characterPath, row]));
    const sorted = [...characters].sort((a, b) => {
      if (this.bibleSort === "name") return a.title.localeCompare(b.title, "zh-CN");
      if (this.bibleSort === "modified") return b.mtime - a.mtime;
      return (rowByPath.get(b.path)?.appearanceCount ?? 0) - (rowByPath.get(a.path)?.appearanceCount ?? 0);
    });
    const narrow = this.contentWidth() <= 900;
    const selectedPath = this.selectedBiblePath && characters.some((entity) => entity.path === this.selectedBiblePath)
      ? this.selectedBiblePath
      : sorted[0]?.path;
    const workspace = parent.createDiv({ cls: `moxu-bible-workspace ${narrow ? "is-narrow" : ""}` });
    const listEl = workspace.createDiv({ cls: "moxu-bible-list", attr: { role: "list" } });
    // H5/M20：人物列表虚拟/分页，挂载行 ≤24；行内容按需计算。
    const list = new VirtualList<EntityRecord>({
      container: listEl,
      items: sorted,
      keyOf: (entity) => entity.path,
      render: (entity) => this.buildBibleRow(entity, selectedPath, rowByPath, snapshot),
      rowHeight: densityRowHeight(this.renderedDensity ?? "standard"),
      maxMounted: 24,
      fallbackRows: 24,
      overscan: 4,
    });
    this.registerVirtualList(list);

    const detail = workspace.createDiv({ cls: "moxu-bible-detail" });
    const entity = sorted.find((item) => item.path === selectedPath);
    this.bibleListHandle = { list, detail, selectedPath };
    if (!entity) return;
    this.renderCharacterDetail(detail, entity, snapshot, rowByPath);
    void all;
  }

  /** H3：右侧人物详情独立构建，keyed 刷新只重绘受影响详情，不动左侧列表容器。 */
  private renderCharacterDetail(
    detail: HTMLElement,
    entity: EntityRecord,
    snapshot: VaultSnapshot,
    rowByPath: Map<string, import("../domain/cast-matrix").CastRow>,
  ): void {
    const head = detail.createDiv({ cls: "moxu-detail-head" });
    head.createEl("h3", { text: entity.title });
    if (entity.aliases?.length) head.createSpan({ cls: "moxu-muted", text: `别名 ${entity.aliases.join("、")}` });
    const open = head.createEl("button", { cls: "moxu-link", text: "打开笔记" });
    open.addEventListener("click", () => void this.plugin.openNote(entity.path));
    const edit = head.createEl("button", { cls: "moxu-link", text: "编辑要点" });
    edit.addEventListener("click", () => void this.plugin.editEntity(entity));

    // B-06/B-07：默认只显示一句话说明与当前状态；复核改为紧凑 chip。
    const summaryBlock = detail.createDiv({ cls: "moxu-detail-field" });
    summaryBlock.createEl("h4", { text: CHARACTER_FIELD_LABELS.summary });
    summaryBlock.createEl("p", { text: entity.summary?.trim() || "未填写", cls: entity.summary?.trim() ? "" : "moxu-muted" });
    const stateBlock = detail.createDiv({ cls: "moxu-detail-field moxu-character-state" });
    const stateHead = stateBlock.createDiv({ cls: "moxu-detail-field-head" });
    stateHead.createEl("h4", { text: CHARACTER_FIELD_LABELS.state });
    renderReviewChip(stateHead, this.reviewHost(), this.reviewTarget("entity-state", entity));
    stateBlock.createEl("p", { text: entity.state?.trim() || "未记录当前状态", cls: entity.state?.trim() ? "" : "moxu-muted" });

    const moreFields: Array<[string, string | undefined]> = [
      [CHARACTER_FIELD_LABELS.desire, entity.desire],
      [CHARACTER_FIELD_LABELS.fear, entity.fear],
      [CHARACTER_FIELD_LABELS.flaw, entity.flaw],
      [CHARACTER_FIELD_LABELS.boundary, entity.boundary],
      [CHARACTER_FIELD_LABELS.voice, entity.voice],
    ];
    const filledMore = moreFields.filter(([, value]) => value);
    if (filledMore.length) {
      this.lazyDetails(detail, {
        cls: "moxu-fold moxu-character-more",
        summary: (summary) => { summary.createSpan({ text: "更多要点" }); summary.createSpan({ cls: "moxu-count", text: String(filledMore.length) }); },
        build: (body) => {
          for (const [label, value] of filledMore) {
            const block = body.createDiv({ cls: "moxu-detail-field" });
            block.createEl("h4", { text: label });
            block.createEl("p", { text: value! });
          }
        },
      });
    }

    const castRow = rowByPath.get(entity.path);
    const castSummary = castRow
      ? `全书 ${castRow.appearanceCount} 章${castRow.lastAppearance ? ` · 最后 ${castRow.lastAppearance.title}` : ""}${castRow.absenceCount !== undefined ? ` · 缺席 ${castRow.absenceCount} 章` : ""}`
      : "暂无出场统计";
    this.lazyDetails(detail, {
      cls: "moxu-fold moxu-cast-distribution",
      summary: (summary) => {
        summary.createSpan({ text: "出场分布" });
        summary.createSpan({ cls: "moxu-muted", text: castSummary });
      },
      build: (body) => {
        if (!castRow) {
          body.createEl("p", { cls: "moxu-muted", text: "暂无出场统计。" });
          return;
        }
        body.createEl("p", { text: castSummary });
        const arcRow = body.createDiv({ cls: "moxu-cast-arcs" });
        for (const arc of castRow.arcCounts) arcRow.createSpan({ cls: "moxu-chip is-static", text: `${arc.arcTitle} ${arc.count}` });
        body.createEl("button", { cls: "moxu-link", text: "在出场表中查看" }).addEventListener("click", () => {
          this.bibleSubview = "cast";
          this.bibleKind = "character";
          this.render();
        });
      },
    });

    const changes = changesForCharacter(snapshot.changes, entity.path);
    const changeBlock = detail.createDiv({ cls: "moxu-detail-field" });
    changeBlock.createEl("h4", { text: `人物变化 ${changes.length} 条` });
    if (!changes.length) {
      changeBlock.createEl("p", { cls: "moxu-muted", text: "还没有人物变化；可从本章一次选择、一次不行动或一次认知变化开始记录。" });
      const record = changeBlock.createEl("button", { cls: "moxu-link", text: "+ 记录人物变化" });
      record.addEventListener("click", () => void this.plugin.createChange(undefined, entity.path));
    } else {
      for (const change of changes.slice(-3).reverse()) {
        changeBlock.createEl("p", { text: `${[change.choice, change.consequence, change.cost, change.plan].filter(Boolean).join(" · ") || "人物变化"}${change.chapter ? ` · ${this.plugin.repo.displayTitle(change.chapter)}` : ""}` });
      }
    }
    const actions = detail.createDiv({ cls: "moxu-detail-actions" });
    actions.createEl("button", { cls: "moxu-button", text: "记录人物变化" }).addEventListener("click", () => void this.plugin.createChange(undefined, entity.path));
    actions.createEl("button", { cls: "moxu-link", text: "查看全部人物变化" }).addEventListener("click", () => {
      this.changeCharacter = entity.path;
      void this.openMainAt("threads", (view) => { view.threadSubview = "changes"; });
    });
    // B-10：引用面板自身是默认关闭的原生 details，未展开不构建面板。
    const referenceHost = detail.createDiv({ cls: "moxu-reference-mount" });
    this.mountReferencePanel(referenceHost, entity);

    // B-11：正文摘录默认收起，点击才读取 240 字；再次点击收起。
    const excerpt = detail.createDiv({ cls: "moxu-entity-excerpt" });
    const excerptButton = excerpt.createEl("button", { cls: "moxu-link", text: "展开正文摘录", attr: { "aria-expanded": "false" } });
    let excerptText: HTMLElement | undefined;
    excerptButton.addEventListener("click", async () => {
      if (excerptText) {
        excerptText.remove();
        excerptText = undefined;
        excerptButton.setText("展开正文摘录");
        excerptButton.setAttribute("aria-expanded", "false");
        return;
      }
      const file = this.app.vault.getFileByPath(entity.path);
      if (!file) {
        excerpt.createEl("p", { cls: "moxu-muted", text: "找不到该设定笔记。" });
        return;
      }
      excerptButton.disabled = true;
      const text = await this.app.vault.cachedRead(file);
      excerptButton.disabled = false;
      const body = text.replace(/^---[\s\S]*?---\s*/, "").replace(/^#.*$/m, "").trim();
      excerptText = excerpt.createEl("p", { cls: "moxu-excerpt", text: body.slice(0, 240) || "正文为空。" });
      excerptButton.setText("收起正文摘录");
      excerptButton.setAttribute("aria-expanded", "true");
    });
  }

  private buildBibleRow(
    entity: EntityRecord,
    selectedPath: string | undefined,
    rowByPath: Map<string, import("../domain/cast-matrix").CastRow>,
    snapshot: VaultSnapshot,
  ): HTMLElement {
    const row = document.createElement("div");
    row.className = `moxu-bible-row ${entity.path === selectedPath ? "is-selected" : ""}`;
    row.setAttribute("role", "listitem");
    row.setAttribute("tabindex", "0");
    row.setAttribute("data-path", entity.path);
    row.setAttribute("data-density", this.renderedDensity);
    const name = row.createEl("button", { cls: "moxu-bible-name", text: entity.title });
    name.addEventListener("click", () => { this.selectedBiblePath = entity.path; this.render(); });
    row.addEventListener("click", () => { this.selectedBiblePath = entity.path; this.render(); });
    const meta = row.createDiv({ cls: "moxu-bible-row-meta" });
    meta.createSpan({ text: entity.state?.trim() ? entity.state.slice(0, 40) : "未记录当前状态" });
    const castRow = rowByPath.get(entity.path);
    const changeCount = changesForCharacter(snapshot.changes, entity.path).length;
    // B-04：两个计数都带单位与标签，不再用无标签裸徽标。
    meta.createSpan({ cls: "moxu-muted", text: `出场 ${castRow?.appearanceCount ?? 0} 章 · 人物变化 ${changeCount} 条` });
    row.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { this.selectedBiblePath = entity.path; this.render(); }
      else if (event.key === " ") { event.preventDefault(); this.selectedBiblePath = entity.path; this.render(); }
    });
    return row;
  }

  /** FR-13 出场表：宽屏矩阵双固定；≤700 降级为人物行 + 章节 chips。 */
  private renderCastMatrix(parent: HTMLElement, entities: EntityRecord[]) {
    // F.4 / D-33：唯一切换点是 @container moxu (max-width: 700px)；档位先记下，
    // 空状态也要记，否则 syncWidth() 会反复判定「档位不符」。
    const narrow = this.castNarrowWidth();
    this.castRenderedNarrow = narrow;
    const snapshot = this.plugin.snapshot!;
    const chapters = this.latestChapters();
    const characters = entities.filter((entity) => entity.kind === "character");
    if (!chapters.length) {
      this.emptyState(parent, {
        title: "还没有章节",
        description: "出场表按章节顺序统计人物出现；先建章节或在规划页接管已有章节。",
        primary: { label: "新建章节", onClick: () => void this.plugin.createChapter() },
      });
      return;
    }
    if (!characters.length) {
      this.emptyState(parent, {
        title: "还没有人物",
        description: "出场表只统计已建人物：章节的 characters 属性、pov 与正文已解析的链接。",
        primary: { label: "新建人物", onClick: () => void this.plugin.createEntity("character") },
      });
      return;
    }
    const matrix = buildCastMatrix(chapters, characters, snapshot.arcs);
    if (matrix.warnings.length) {
      const notice = parent.createDiv({ cls: "moxu-banner is-info", attr: { role: "status" } });
      for (const warning of matrix.warnings) notice.createEl("p", { text: warning });
    }
    // B-15：整行图例移除，改为表头旁可点击/聚焦的「口径」提示（未展开不构建正文）。
    const legend = parent.createEl("details", { cls: "moxu-cast-legend-hint" });
    legend.createEl("summary", { text: "口径", attr: { "aria-label": "出场表口径说明" } });
    this.lazyNativeDetails(legend, false, (body) => {
      body.createEl("p", {
        cls: "moxu-muted moxu-cast-legend",
        text: "● 出场（characters / pov / 正文链接任一）；· 未出场；最后出场与缺席只在 order 完整且不重复时给出",
      });
    }, "moxu-cast-legend-body");

    // F.4 / D-33：为免 200 章 × 200 人时窄窗还白建约 4 万节点的矩阵，
    // 只建当前容器宽需要的一套；跨 700 时由 syncWidth() 重渲染（两向都正确）。
    if (narrow) {
      this.renderCastCards(parent, matrix);
      return;
    }

    const wrap = parent.createDiv({ cls: "moxu-cast-table-wrap", attr: { tabindex: "0", role: "region", "aria-label": "人物出场表，可横向滚动" } });
    const table = wrap.createEl("table", { cls: "moxu-cast-table", attr: { role: "grid", "aria-label": "人物 × 章节出场表" } });
    // R-02：卷名是列分组表头（12px 卷名行 + 章号行整体 sticky），不在人物行之间占位。
    const thead = table.createEl("thead");
    const arcRow = thead.createEl("tr", { cls: "moxu-cast-head-arcs" });
    arcRow.createEl("th", {
      cls: "moxu-cast-name-col",
      text: "人物",
      attr: { scope: "col", rowspan: "2", "aria-label": "人物（固定列）" },
    });
    for (const group of matrix.arcs) {
      if (!group.chapterPaths.length) continue;
      arcRow.createEl("th", {
        cls: "moxu-cast-arc-head",
        text: group.arcTitle,
        attr: { scope: "colgroup", colspan: String(group.chapterPaths.length), title: `${group.arcTitle} · ${group.chapterPaths.length} 章` },
      });
    }
    arcRow.createEl("th", { cls: "moxu-cast-tail sticky-right", text: "最后出场", attr: { scope: "col", rowspan: "2" } });
    arcRow.createEl("th", { cls: "moxu-cast-tail sticky-right", text: "缺席", attr: { scope: "col", rowspan: "2" } });

    const indexRow = thead.createEl("tr", { cls: "moxu-cast-head-index-row" });
    for (const column of matrix.columns) {
      indexRow.createEl("th", {
        cls: "moxu-cast-head-cell",
        text: String(column.index),
        attr: { scope: "col", title: `${column.title} · ${column.arcTitle}`, "aria-label": `第 ${column.index} 章 ${column.title}` },
      });
    }

    const tbody = table.createEl("tbody");
    let rowIndex = 0;
    for (const row of matrix.rows) {
      const tr = tbody.createEl("tr");
      const nameCell = tr.createEl("th", { cls: "moxu-cast-name-col", attr: { scope: "row" } });
      const name = nameCell.createEl("button", { cls: "moxu-link", text: row.title });
      name.addEventListener("click", () => void this.plugin.openNote(row.characterPath));
      nameCell.createSpan({ cls: "moxu-count", text: String(row.appearanceCount) });
      let columnIndex = 0;
      for (const cell of row.cells) {
        const td = tr.createEl("td", {
          cls: `moxu-cast-cell ${cell.appeared ? "is-present" : "is-absent"}`,
          text: cell.appeared ? "●" : "·",
          attr: {
            // D-36：grid 的单元格显式声明 gridcell，读屏才按网格播报。
            role: "gridcell",
            "aria-label": `${row.title}，第 ${columnIndex + 1} 章，${cell.appeared ? "出场" : "未出场"}`,
          },
        });
        td.dataset.path = cell.chapterPath;
        td.dataset.row = String(rowIndex);
        td.dataset.col = String(columnIndex);
        td.tabIndex = rowIndex === 0 && columnIndex === 0 ? 0 : -1;
        columnIndex += 1;
      }
      tr.createEl("td", { cls: "moxu-muted moxu-cast-tail sticky-right", text: row.lastAppearance?.title ?? "—" });
      tr.createEl("td", { cls: "moxu-muted moxu-cast-tail sticky-right", text: row.absenceCount !== undefined ? String(row.absenceCount) : "—" });
      rowIndex += 1;
    }

    // 单元格 roving：单一点击/键盘委托，避免 600 个监听器拖慢渲染（D3）。
    const cellAt = (r: number, c: number) =>
      tbody.querySelector<HTMLElement>(`td.moxu-cast-cell[data-row="${r}"][data-col="${c}"]`);
    table.addEventListener("click", (event) => {
      const cell = (event.target as HTMLElement).closest<HTMLElement>("td.moxu-cast-cell");
      if (!cell?.dataset.path) return;
      void this.plugin.openChapter(cell.dataset.path);
    });
    table.addEventListener("keydown", (event) => {
      const current = (event.target as HTMLElement).closest<HTMLElement>("td.moxu-cast-cell");
      if (!current) return;
      const r = Number(current.dataset.row ?? 0);
      const c = Number(current.dataset.col ?? 0);
      const rows = matrix.rows.length;
      const cols = matrix.columns.length;
      let next: HTMLElement | null = null;
      if (event.key === "Enter") {
        event.preventDefault();
        if (current.dataset.path) void this.plugin.openChapter(current.dataset.path);
        return;
      }
      if (event.key === "ArrowUp") next = cellAt(Math.max(0, r - 1), c);
      else if (event.key === "ArrowDown") next = cellAt(Math.min(rows - 1, r + 1), c);
      else if (event.key === "ArrowLeft") next = cellAt(r, Math.max(0, c - 1));
      else if (event.key === "ArrowRight") next = cellAt(r, Math.min(cols - 1, c + 1));
      else if (event.key === "Home") next = cellAt(r, 0);
      else if (event.key === "End") next = cellAt(r, cols - 1);
      else return;
      event.preventDefault();
      current.tabIndex = -1;
      if (next) {
        next.tabIndex = 0;
        next.focus();
      }
    });
  }

  /**
   * R-16：≤700 的「人物行 + 最后出场/缺席 + 章节 chips」，与矩阵同源、字段不减。
   * 只在窄档渲染，节点量随人数线性增长，不再附带整张矩阵。
   */
  private renderCastCards(parent: HTMLElement, matrix: CastMatrix) {
    const cards = parent.createDiv({ cls: "moxu-cast-cards", attr: { role: "list", "aria-label": "人物出场（窄版）" } });
    // 渲染条件已判定为窄档；显式给 display，避免首帧宽度未知时被容器规则藏起来。
    cards.style.display = "flex";
    for (const row of matrix.rows) {
      const card = cards.createDiv({ cls: "moxu-cast-card", attr: { role: "listitem" } });
      const cardHead = card.createDiv({ cls: "moxu-cast-card-head" });
      const cardName = cardHead.createEl("button", { cls: "moxu-link", text: row.title });
      cardName.addEventListener("click", () => void this.plugin.openNote(row.characterPath));
      cardHead.createSpan({ cls: "moxu-count", text: `${row.appearanceCount} 章` });
      const facts = card.createDiv({ cls: "moxu-cast-card-facts" });
      facts.createSpan({ cls: "moxu-muted", text: `最后出场 ${row.lastAppearance?.title ?? "—"}` });
      facts.createSpan({ cls: "moxu-muted", text: `缺席 ${row.absenceCount ?? 0} 章` });
      const chips = card.createDiv({ cls: "moxu-cast-chips" });
      const appeared: Array<{ index: number; path: string; title: string }> = [];
      row.cells.forEach((cell, index) => {
        if (!cell.appeared) return;
        const column = matrix.columns[index];
        appeared.push({
          index: column?.index ?? index + 1,
          path: cell.chapterPath,
          title: column?.title ?? `第 ${index + 1} 章`,
        });
      });
      if (!appeared.length) {
        chips.createSpan({ cls: "moxu-muted", text: "尚未出场" });
        continue;
      }
      const addChip = (entry: { index: number; path: string; title: string }) => {
        const chip = chips.createEl("button", {
          cls: "moxu-cast-chip",
          text: String(entry.index).padStart(2, "0"),
          attr: { title: `第 ${entry.index} 章 ${entry.title}`, "aria-label": `第 ${entry.index} 章 ${entry.title}，打开正文` },
        });
        chip.addEventListener("click", () => void this.plugin.openChapter(entry.path));
      };
      const visibleChips = 6;
      appeared.slice(0, visibleChips).forEach(addChip);
      if (appeared.length > visibleChips) {
        const rest = appeared.slice(visibleChips);
        const more = chips.createEl("button", {
          cls: "moxu-link moxu-cast-chip-more",
          text: `展开全部 ${appeared.length} 章`,
          attr: { "aria-label": `${row.title} 的全部 ${appeared.length} 个出场章` },
        });
        more.addEventListener("click", () => {
          more.remove();
          rest.forEach(addChip);
        });
      }
    }
  }

  /**
   * F.4：与 `@container moxu (max-width: 700px)` 同口径——容器内容盒宽度。
   * 宿主 `.view-content` 的内边距（若未被清零）也要扣掉，避免渲染档位与 CSS 档位不一致。
   */
  private castNarrowWidth(): boolean {
    const el = this.contentEl;
    if (!el || typeof getComputedStyle !== "function") return false;
    const style = getComputedStyle(el);
    const padding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    const width = el.clientWidth - padding;
    // 尚未布局（宽度 0）时先建窄档：节点少，宽度确定后由 syncWidth() 重渲染。
    if (width <= 0) return true;
    return width <= 700;
  }

  /** UI34-02：跨 700 换档前记录焦点身份（格 / chip / 人物 / 容器），换档后按身份找回。 */
  private castFocusSnapshot(): CastFocusSnapshot | undefined {
    const active = document.activeElement as HTMLElement | null;
    if (!active || !this.contentEl.contains(active)) return undefined;
    const cell = active.closest<HTMLElement>("td.moxu-cast-cell");
    if (cell) {
      return { kind: "cell", path: cell.dataset.path ?? "", row: cell.dataset.row ?? "0", col: cell.dataset.col ?? "0" };
    }
    const chip = active.closest<HTMLElement>(".moxu-cast-chip");
    if (chip) return { kind: "chip", label: chip.getAttribute("title") ?? chip.textContent ?? "" };
    const link = active.closest<HTMLElement>(".moxu-cast-card .moxu-link, th.moxu-cast-name-col .moxu-link");
    if (link) return { kind: "character", name: link.textContent ?? "" };
    if (active.closest<HTMLElement>(".moxu-cast-table-wrap, .moxu-cast-cards")) return { kind: "container" };
    return undefined;
  }

  /**
   * UI34-02：换档后的焦点补偿。
   *
   * 先按身份找回同一格 / 同一 chip / 同一人物；找不到（或原本焦点就在容器上）时落到
   * 当前档位的容器（矩阵 wrap 或人物卡列表），保证 `activeElement` 不落 BODY。
   * 取舍：换档会重建页面，卡片里「展开全部 N 章」这类临时展开态随之重置（滚动位置由
   * tabScroll 恢复），这是换取窄窗少建约 4 万节点的代价。
   */
  private restoreCastFocus(snapshot: CastFocusSnapshot | undefined): void {
    if (!snapshot) return;
    const cards = [...this.contentEl.querySelectorAll<HTMLElement>(".moxu-cast-card")];
    const cardLink = (index: number): HTMLElement | undefined =>
      cards[index]?.querySelector<HTMLElement>(".moxu-link") ?? undefined;
    let target: HTMLElement | undefined;
    switch (snapshot.kind) {
      case "cell": {
        target = [...this.contentEl.querySelectorAll<HTMLElement>("td.moxu-cast-cell")]
          .find((el) => el.dataset.path === snapshot.path && el.dataset.row === snapshot.row && el.dataset.col === snapshot.col);
        // 宽→窄：矩阵格没有对应 chip，落在同一行人物卡的名字上。
        if (!target) target = cardLink(Number(snapshot.row));
        break;
      }
      case "chip": {
        target = [...this.contentEl.querySelectorAll<HTMLElement>(".moxu-cast-chip")]
          .find((el) => (el.getAttribute("title") ?? el.textContent ?? "") === snapshot.label);
        // 窄→宽：chip 的 title 与矩阵章号表头的 aria-label 同源，据此定位该列首格。
        if (!target) {
          const headers = [...this.contentEl.querySelectorAll<HTMLElement>(".moxu-cast-head-index-row th")];
          const column = headers.findIndex((th) => th.getAttribute("aria-label") === snapshot.label);
          if (column >= 0) {
            target = [...this.contentEl.querySelectorAll<HTMLElement>("td.moxu-cast-cell")]
              .find((el) => el.dataset.col === String(column) && el.dataset.row === "0");
          }
        }
        break;
      }
      case "character": {
        target = [...this.contentEl.querySelectorAll<HTMLElement>(
          ".moxu-cast-card .moxu-link, th.moxu-cast-name-col .moxu-link",
        )].find((el) => (el.textContent ?? "") === snapshot.name);
        break;
      }
      default:
        break;
    }
    if (!target) {
      const container = this.contentEl.querySelector<HTMLElement>(
        this.castRenderedNarrow ? ".moxu-cast-cards" : ".moxu-cast-table-wrap",
      );
      if (container && !container.hasAttribute("tabindex")) container.setAttribute("tabindex", "-1");
      target = container ?? undefined;
    }
    target?.focus();
  }

  private contentWidth(): number {
    const width = this.contentEl.clientWidth;
    return width > 0 ? width : window.innerWidth;
  }

  public showPage(tab: ToolTab, options: { stats?: boolean; advanced?: boolean } = {}) {
    this.tab = tab;
    this.tabTouched = true;
    if (options.advanced) this.projectAdvancedOpen = true;
    if (options.stats) this.projectAdvancedOpen = false;
    this.render();
  }

  /** 侧栏触发跨页动作时，切到主区域执行，避免两套导航状态。 */
  private async openMainAt(tab: ToolTab, configure?: (view: MoxuView) => void) {
    if (!this.isSidebarView()) {
      this.tab = tab;
      configure?.(this);
      this.tabTouched = true;
      this.render();
      return;
    }
    const leaf = await this.plugin.activateView();
    const view = leaf.view;
    if (!(view instanceof MoxuView)) return;
    view.tab = tab;
    configure?.(view);
    view.tabTouched = true;
    view.render();
  }

  public showThreads(subview: ThreadSubview, sensitive = false) {
    this.tab = "threads";
    this.threadSubview = subview;
    this.tabTouched = true;
    if (sensitive) this.checks.enableSensitive();
    this.render();
  }

  public showBibleCast() {
    this.tab = "bible";
    this.bibleSubview = "cast";
    this.tabTouched = true;
    this.render();
  }

  public showLookup() {
    this.companionTab = "lookup";
    this.companionTool = undefined;
    this.tabTouched = true;
    this.render();
  }

  public beginBatch() {
    this.tab = "plan";
    this.tabTouched = true;
    this.multiSelect = true;
    this.render();
  }

  /** D-03：写作模式的固定宿主是写作页；进入前的页签与滚动在退出时恢复。 */
  private writingModeReturnTab: ToolTab | null = null;
  private writingModeReturnScroll = 0;

  /** D-03：没有活动章（空作品/未打开作品）时不进入写作模式，由调用方只给提示。 */
  public canEnterWritingMode(): boolean {
    const snapshot = this.plugin.snapshot;
    if (!this.plugin.currentProject || !snapshot) return false;
    return !!this.currentChapter(sortChapters(snapshot.chapters));
  }

  /**
   * D-03：先切写作页再应用写作模式，切页与隐藏在同一次渲染里完成，
   * 不出现「规划页 + 页签可见」的中间态；不自动切章、不自动打开正文叶子。
   */
  public enterWritingMode(): boolean {
    if (!this.canEnterWritingMode()) return false;
    // 章纲草稿未保存时保持现状（canLeaveCurrentChapter 自带提示），不切页也不隐藏。
    if (!this.canLeaveCurrentChapter()) return false;
    const scroller = this.contentEl.querySelector<HTMLElement>(".moxu-main");
    this.writingModeReturnTab = this.tab;
    this.writingModeReturnScroll = scroller?.scrollTop ?? 0;
    this.tab = "write";
    this.tabTouched = true;
    this.contentEl.addClass("is-writing-mode");
    this.render();
    // 写作页从顶部开始，不沿用进入前页面的滚动位置。
    this.contentEl.querySelector<HTMLElement>(".moxu-main")?.scrollTo?.({ top: 0 });
    return true;
  }

  /** D-09：退出条可能出现在任一 moxu 视图（含侧栏、多叶子），清理必须覆盖全文档。 */
  private removeWritingModeBars(): void {
    document.querySelectorAll(".moxu-exit-bar").forEach((node) => node.remove());
  }

  /** D-03：退出写作模式，回到进入前的页签并恢复该页滚动位置。 */
  public leaveWritingMode(): void {
    this.contentEl.removeClass("is-writing-mode");
    this.removeWritingModeBars();
    const tab = this.writingModeReturnTab;
    const scroll = this.writingModeReturnScroll;
    this.writingModeReturnTab = null;
    if (!tab || this.closed) return;
    this.tab = tab;
    this.tabTouched = true;
    this.render();
    // D-07 / D-09：兜底移除，退出路径上任何视图的退出条都不得因重渲染再次出现。
    this.removeWritingModeBars();
    this.contentEl.querySelector<HTMLElement>(".moxu-main")?.scrollTo?.({ top: scroll });
  }

  /** R-15：正文不在他组可见时，进入写作模式后把焦点停在退出条按钮上。 */
  public focusExitBar(): boolean {
    const button = this.contentEl.querySelector<HTMLElement>(".moxu-exit-bar button");
    if (!button) return false;
    button.focus();
    return document.activeElement === button;
  }
  /** The writing companion: what is useful beside the prose, not the full workbench. */
  /** 写作页：本章工作台；侧栏是同一信息架构的精简版。 */
  private renderWrite(parent: HTMLElement, chapters: ChapterRecord[], sidebar = false) {
    const active = this.currentChapter(chapters);
    if (!active) {
      this.emptyState(parent, {
        title: chapters.length ? "选择一章开始写" : "还没有可写的章节",
        description: chapters.length
          ? "在左侧或上方选择一章，或直接把光标放到某一章正文里；墨序会跟随当前笔记。"
          : "先新建一章，或把已有正文放进作品的正文文件夹；墨序不要求先写章纲。",
        primary: chapters.length
          ? { label: "打开第一章", onClick: () => void this.plugin.openChapter(chapters[0].path) }
          : { label: "新建章节", onClick: () => void this.plugin.createChapter() },
        secondary: { label: "去规划页", onClick: () => { this.tab = "plan"; this.tabTouched = true; this.render(); } },
        hint: "正文始终保存在 Markdown 文件中，计划与事实分开记录。",
      });
      return;
    }
    const wrap = parent.createDiv({ cls: "moxu-write" });
    const writingMode = this.contentEl.classList.contains("is-writing-mode");

    if (!sidebar && !writingMode) {
      const lookup = wrap.createDiv({ cls: "moxu-lookup" });
      lookup.append(icon("search", 14));
      const input = lookup.createEl("input", {
        cls: "moxu-lookup-input",
        attr: { type: "search", placeholder: "搜索本章或全书：人物、地点、规则、章纲、伏笔与正文…", "aria-label": "搜索本章或全书" },
      });
      input.value = this.lookup;
      input.addEventListener("input", () => this.queueLookup(input.value));
      const scope = lookup.createEl("select", { cls: "moxu-select", attr: { "aria-label": "搜索范围" } });
      scope.createEl("option", { value: "book", text: "全书" });
      scope.createEl("option", { value: "chapter", text: "仅本章" });
      scope.value = this.lookupScope;
      scope.addEventListener("change", () => {
        this.lookupScope = scope.value === "chapter" ? "chapter" : "book";
        if (this.lookup.trim()) this.render();
      });
    }

    this.renderWriteHero(wrap, active, chapters);
    const grid = wrap.createDiv({ cls: "moxu-write-grid" });
    const main = grid.createDiv({ cls: "moxu-write-main" });
    const rail = grid.createDiv({ cls: "moxu-write-rail moxu-aside" });
    const planning = planningContext(active, chapters, this.plugin.snapshot!.entities, this.plugin.snapshot!.arcs);
    // 页内速查：结果就地替换左栏卡片区，右栏仍保留本章小节与人物，便于边查边写。
    if (!sidebar && !writingMode && this.lookup.trim()) {
      this.renderSearchResults(main, this.lookup.trim(), chapters, active);
      this.renderSectionsCard(rail, active);
      this.renderPeopleCard(rail, active);
      return;
    }
    this.renderRecapCard(main, active, chapters);
    this.renderPlanCard(main, active);
    // W-18：上一章衔接并入前情提要首条，不再渲染独立卡片。
    this.renderSummaryCard(main, active);
    if (writingMode) {
      // ST-08 / v0.5 §3.4：写作模式隐藏右栏，但保留全部写作必需卡与折叠行；
      // 前三卡固定为前情提要/章纲/成稿摘要，其余卡片按折叠行继续可见。
      this.renderSectionsCard(main, active);
      this.renderPeopleCard(main, active);
      this.renderWorldCard(main, active, planning);
      this.renderChapterThreads(main, active);
      this.renderChapterChanges(main, active);
      rail.remove();
      return;
    }
    this.renderSectionsCard(rail, active);
    this.renderPeopleCard(rail, active);
    this.renderWorldCard(rail, active, planning);
    this.renderChapterThreads(rail, active);
    this.renderChapterChanges(rail, active);
  }
  /**
   * B2/G3：点击侧栏/主区 CTA 后活动叶子可能是墨序，不能依赖 getActiveViewOfType。
   * 优先最近使用的同章可见叶子，再退回同路径编辑器。只 focus，不 setCursor；
   * 仅当没有任何可见编辑器时才 reveal 既有章节，不主动重置光标或滚动位置。
   */
  private findCursorEditor(chapterPath: string): WorkspaceLeaf | undefined {
    const workspace = this.app.workspace;
    const candidates = workspace.getLeavesOfType("markdown").filter((leaf) => {
      const view = leaf.view as unknown as {
        editor?: { focus?: () => void };
        contentEl?: HTMLElement;
      };
      if (!view?.editor || typeof view.editor.focus !== "function") return false;
      // 隐藏叶子的 clientWidth=0；测试桩可能没有 contentEl，不因此排除。
      return !view.contentEl || view.contentEl.clientWidth > 0;
    });
    const recent = workspace.getMostRecentLeaf?.(workspace.rootSplit);
    const recentCandidate = candidates.find((leaf) => leaf === recent);
    if (recentCandidate
      && (recentCandidate.view as unknown as { file?: { path?: string } }).file?.path === chapterPath) {
      return recentCandidate;
    }
    return candidates.find((leaf) => (leaf.view as unknown as { file?: { path?: string } }).file?.path === chapterPath)
      ?? candidates.find((leaf) => (leaf.view as unknown as { file?: { path?: string } }).file?.path === workspace.getActiveFile()?.path)
      ?? recentCandidate;
  }

  private async focusChapterEditor(chapterPath: string, trigger?: HTMLElement): Promise<void> {
    const generation = ++this.cursorFocusGeneration;
    this.cursorFocusTrigger = trigger;
    let target = this.findCursorEditor(chapterPath);
    if (!target) {
      // 工作台与正文可能在同一标签组，正文叶子被遮住。此时先恢复既有章节叶子；
      // openChapter 只 reveal/open，不设置光标，已有 CodeMirror selection/scroll 仍保留。
      const opened = await this.plugin.openChapter(chapterPath);
      if (!opened || generation !== this.cursorFocusGeneration || this.closed) return;
      target = this.findCursorEditor(chapterPath)
        ?? this.app.workspace.getLeavesOfType("markdown").find((leaf) =>
          (leaf.view as unknown as { file?: { path?: string } }).file?.path === chapterPath);
    }
    if (!target) return;
    const editor = (target.view as unknown as { editor: { focus: () => void; hasFocus?: () => boolean } }).editor;
    const apply = () => {
      if (generation !== this.cursorFocusGeneration || this.closed) return;
      // 可见的非活动分屏中，只调用 editor.focus() 会被活动叶的焦点状态压回按钮。
      // setActiveLeaf 只改变活动叶/焦点归属，不 reveal、不打开文件，也不动 selection。
      if (this.app.workspace.activeLeaf !== target) {
        this.app.workspace.setActiveLeaf(target, { focus: true });
      }
      editor.focus();
      const active = document.activeElement;
      if (editor.hasFocus?.() || active?.closest?.(".markdown-source-view")) return;
      // 某些宿主时序下 editor.focus() 尚未把活动元素送入 DOM；只补 CodeMirror 内容区，
      // 不点击坐标、不重设 selection，避免改变光标和滚动。
      const content = (target!.view as unknown as { containerEl?: HTMLElement }).containerEl
        ?.querySelector<HTMLElement>(".cm-content[contenteditable='true'], .cm-content");
      content?.focus({ preventScroll: true });
    };
    apply();
    // reveal/侧栏点击后的宿主重排可能晚于一帧；仅在编辑器尚未获焦时补焦。
    for (const delay of [30, 120, 800]) {
      window.setTimeout(() => {
        if (generation !== this.cursorFocusGeneration || this.closed) return;
        if (editor.hasFocus?.()) return;
        const active = document.activeElement;
        if (active?.closest?.(".markdown-source-view")) return;
        // 用户已主动转到其他控件时不抢焦；只处理原 CTA 仍停留或焦点落 BODY/HTML 的宿主回退。
        const isBody = !active || active === document.body || active === document.documentElement;
        if (!isBody && active !== this.cursorFocusTrigger) return;
        apply();
      }, delay);
    }
  }

  /** 本章头部：三行内完成导航、状态、目标与主要动作（≤96px）。 */
  private renderWriteHero(parent: HTMLElement, chapter: ChapterRecord, chapters: ChapterRecord[]) {
    if (!this.validChapterPath(this.confirmedChapterPath)) this.confirmedChapterPath = chapter.path;
    const hero = parent.createDiv({ cls: "moxu-write-hero" });
    const top = hero.createDiv({ cls: "moxu-write-top" });
    const nav = top.createDiv({ cls: "moxu-chapter-nav" });
    const previousResult = chapterNavigationTarget(chapters, chapter.path, "previous");
    const nextResult = chapterNavigationTarget(chapters, chapter.path, "next");
    const navigate = (direction: "previous" | "next") => {
      const renderedTarget = direction === "previous" ? previousResult.target : nextResult.target;
      this.navigateChapterDirection(direction, chapter.path, renderedTarget?.path);
    };
    const prev = nav.createEl("button", { cls: "moxu-icon-button", attr: { "aria-label": "上一章" } });
    prev.append(icon("chevron-left", 16));
    const atFirst = previousResult.boundary === "first";
    prev.setAttribute("aria-disabled", String(atFirst));
    prev.toggleClass("is-boundary-disabled", atFirst);
    prev.setAttribute("title", atFirst ? "已经是第一章" : previousResult.target ? `上一章：${previousResult.target.title}` : "上一章");
    prev.addEventListener("click", () => navigate("previous"));
    const next = nav.createEl("button", { cls: "moxu-icon-button", attr: { "aria-label": "下一章" } });
    next.append(icon("chevron-right", 16));
    const atLast = nextResult.boundary === "last";
    next.setAttribute("aria-disabled", String(atLast));
    next.toggleClass("is-boundary-disabled", atLast);
    next.setAttribute("title", atLast ? "已经是最后一章" : nextResult.target ? `下一章：${nextResult.target.title}` : "下一章");
    next.addEventListener("click", () => navigate("next"));

    const fullTitle = [chapter.title, chapter.arc ? this.plugin.repo.displayTitle(chapter.arc) : "", chapter.pov ? `视角 ${this.plugin.repo.displayTitle(chapter.pov)}` : ""].filter(Boolean).join(" · ");
    const select = top.createEl("select", { cls: "moxu-chapter-select", attr: { "aria-label": `切换章节：${fullTitle}`, title: fullTitle } });
    for (const item of chapters) {
      const itemFull = [item.title, item.arc ? this.plugin.repo.displayTitle(item.arc) : "", item.pov ? `视角 ${this.plugin.repo.displayTitle(item.pov)}` : ""].filter(Boolean).join(" · ");
      select.createEl("option", { text: item.title, value: item.path, attr: { ...(item.path === chapter.path ? { selected: "" } : {}), title: itemFull } });
    }
    select.addEventListener("change", () => {
      if (!this.canLeaveCurrentChapter()) {
        select.value = chapter.path;
        return;
      }
      this.navigateToChapter(select.value);
    });
    top.createSpan({
      cls: "moxu-chapter-position",
      text: `${Math.max(0, chapters.findIndex((item) => item.path === chapter.path)) + 1} / ${chapters.length}${chapters.length === 1 ? " · 唯一章节" : atLast ? " · 最后一章" : atFirst ? " · 第一章" : ""}${this.pendingNavigations > 0 ? " · 导航中…" : ""}`,
      attr: { "aria-live": "polite" },
    });
    const status = top.createEl("button", { cls: `moxu-status status-${chapter.status}`, text: this.statusLabel(chapter.status) });
    status.addEventListener("click", () => this.statusMenu(status, chapter));
    this.iconButton(top, "more-horizontal", "更多章节操作", () => this.chapterMenu(top, chapter));

    // W-07/W-08/W-09：标题并入章节下拉；Hero 不渲染独立 h2、所属卷与视角文本。
    const meta = hero.createDiv({ cls: "moxu-write-meta" });
    const goal = wordProgress(chapter.wordCount, chapter.plannedWordCount);
    if (!goal.hasTarget) {
      const unset = meta.createEl("button", { cls: "moxu-link", text: `${chapter.wordCount.toLocaleString()} 字 · 未设目标` });
      unset.setAttribute("title", "点击打开属性并填写计划字数");
      unset.addEventListener("click", () => void this.plugin.editChapterProperties(chapter));
    }
    if (chapter.order === undefined) meta.createSpan({ cls: "moxu-soft-warning", text: "按文件名排序" });
    const sidebarHero = this.isSidebarView();
    const sessionWords = this.plugin.sessionWriting(this.plugin.currentProject?.path ?? "");
    const sessionTarget = Math.max(1, this.plugin.currentProject?.dailyGoal ?? 1);
    let sessionLine: HTMLElement | undefined;
    if (sessionWords > 0) {
      sessionLine = meta.createSpan({ cls: "moxu-write-session" });
      sessionLine.createSpan({ text: `本次 ${sessionWords.toLocaleString()} 字` });
      const micro = sessionLine.createDiv({ cls: "moxu-progress moxu-session-micro", attr: { role: "progressbar", "aria-label": "本次写作", "aria-valuemin": "0", "aria-valuemax": String(sessionTarget), "aria-valuenow": String(Math.min(sessionWords, sessionTarget)) } });
      micro.createSpan({ cls: "moxu-progress-fill" }).style.width = `${Math.min(100, sessionWords / sessionTarget * 100)}%`;
      sessionLine.setAttribute("title", "本次运行起累计；进度按作品每日目标折算，仅本次有效，不写入任何文件。");
    }
    let goalLine: HTMLElement | undefined;
    if (goal.hasTarget) {
      goalLine = meta.createDiv({ cls: "moxu-write-goal" });
      goalLine.createSpan({ text: `${goal.actual.toLocaleString()} / ${goal.planned.toLocaleString()} 字` });
      const bar = goalLine.createDiv({
        cls: "moxu-progress moxu-write-goal-bar",
        attr: {
          role: "progressbar",
          "aria-label": `${chapter.title} 计划进度`,
          "aria-valuemin": "0",
          "aria-valuemax": String(goal.planned),
          "aria-valuenow": String(goal.actual),
          "aria-valuetext": `${goal.percent}%`,
        },
      });
      bar.createSpan({ cls: "moxu-progress-fill" }).style.width = `${goal.percent}%`;
      // W-10/W-12：单一进度条 + 单一可见百分比；超目标只在进度行后缀一次。
      goalLine.createSpan({ text: `${goal.percent}%` });
      if (goal.exceeded > 0) goalLine.createSpan({ cls: "moxu-muted", text: `已超 ${goal.exceeded.toLocaleString()} 字` });
    }
    if (sidebarHero) {
      // 目标在前、本次在后；两行都是 16px，装不下时只让“本次”收缩。
      if (goalLine) meta.append(goalLine);
      if (sessionLine) meta.append(sessionLine);
    } else {
      if (sessionLine) meta.insertBefore(sessionLine, meta.firstChild);
      if (goalLine) meta.append(goalLine);
    }

    const actions = hero.createDiv({ cls: "moxu-write-actions" });
    const chapterIsActive = this.app.workspace.getActiveFile()?.path === chapter.path;
    if (this.isSidebarView()) {
      // G3：活动文件就是本章时，主按钮跟随为“回到光标”。
      const compactOpen = actions.createEl("button", { cls: "mod-cta moxu-primary", text: chapterIsActive ? "回到光标" : "打开正文" });
      compactOpen.addEventListener("click", () => {
        if (chapterIsActive) void this.focusChapterEditor(chapter.path, compactOpen);
        else this.navigateToChapter(chapter.path);
      });
      const compactMore = this.iconButton(actions, "more-horizontal", "更多章节操作", () => this.chapterMenu(top, chapter));
      void compactMore;
      return;
    }
    const isActive = chapterIsActive;
    const open = actions.createEl("button", { cls: "mod-cta moxu-primary", text: isActive ? "回到光标" : "打开正文" });
    open.prepend(icon("pen", 14));
    open.addEventListener("click", () => {
      if (!isActive) this.navigateToChapter(chapter.path);
      else void this.focusChapterEditor(chapter.path, open);
    });
    const outline = actions.createEl("button", { cls: "moxu-button", text: "章纲" });
    outline.prepend(icon("outline", 14));
    outline.addEventListener("click", () => void this.plugin.openOutline(chapter));
    const change = actions.createEl("button", { cls: "moxu-button", text: "记录人物变化" });
    change.addEventListener("click", () => void this.plugin.createChange(chapter));
    const layout = actions.createEl("button", { cls: "moxu-button moxu-secondary-action", text: "排版…" });
    layout.addEventListener("click", () => void this.plugin.openReadingLayout());
    if (this.isSidebarView()) hero.addClass("is-compact-hero");
  }

  private chapterMenu(anchor: HTMLElement, chapter: ChapterRecord) {
    const menu = new Menu();
    menu.addItem((item) => item.setTitle("全部章节属性").setIcon("list").onClick(() => void this.plugin.editChapterProperties(chapter)));
    menu.addItem((item) => item.setTitle("在规划页查看").setIcon("chapters").onClick(() => {
      this.tab = "plan";
      this.outlineChapterPath = chapter.path;
      this.planDetailOpen = true;
      this.tabTouched = true;
      this.render();
    }));
    menu.addItem((item) => item.setTitle("设为某伏笔的埋设章节").setIcon("threads").onClick(() => void this.plugin.linkCurrentChapter("planted")));
    menu.addSeparator();
    menu.addItem((item) => item.setTitle("写作模式").setIcon("pen").onClick(() => void this.plugin.toggleWritingMode()));
    const rect = anchor.getBoundingClientRect();
    menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 });
  }

  /** FR-23 前情提要：只读聚合；顺序不可靠时拒绝并给出修复入口。 */
  private renderRecapCard(parent: HTMLElement, chapter: ChapterRecord, chapters: ChapterRecord[]) {
    const result = buildRecap(chapters, { scope: this.recapScope, currentChapterPath: chapter.path, arcPath: chapter.arc });
    if (this.isSidebarView()) {
      const compact = parent.createEl("details", { cls: "moxu-panel moxu-recap is-compact" });
      const summary = compact.createEl("summary", { cls: "moxu-recap-compact-head" });
      summary.createSpan({ text: `前情提要 · ${this.recapScope === "recent" ? "最近 10 章" : this.recapScope === "arc" ? "本卷" : "全书"}` });
      summary.createSpan({ cls: "moxu-count", text: String(result.ok ? result.entries.length : 0) });
      this.lazyNativeDetails(compact, false, (body) => {
        if (!result.ok) {
          body.createEl("p", { cls: "moxu-muted", text: result.warning ?? "无法生成前情提要。" });
        } else if (result.emptyReason) {
          body.createEl("p", { cls: "moxu-muted", text: result.emptyReason });
        } else {
          const list = body.createEl("ol", { cls: "moxu-recap-list" });
          for (const entry of [...result.entries].slice(-3).reverse()) {
            const row = list.createEl("li", { cls: "moxu-recap-row" });
            const openButton = row.createEl("button", { cls: "moxu-link", text: `第 ${entry.index} 章 ${entry.title}` });
            openButton.addEventListener("click", () => this.navigateToChapter(entry.path));
            row.createEl("p", { cls: entry.hasSummary ? "moxu-recap-summary" : "moxu-muted", text: entry.hasSummary ? entry.summary! : "无摘要" });
          }
        }
        body.createEl("button", { cls: "moxu-link", text: "在写作页展开" })
          .addEventListener("click", () => void this.openMainAt("write"));
      });
      return;
    }
    const card = parent.createEl("section", { cls: "moxu-panel moxu-recap" });
    const head = card.createDiv({ cls: "moxu-panel-head" });
    head.createEl("h3", { text: "前情提要" });
    const scope = head.createDiv({ cls: "moxu-segmented moxu-segmented-small", attr: { role: "group", "aria-label": "前情范围" } });
    for (const [value, label] of [["recent", "最近 10 章"], ["arc", "本卷"], ["book", "全书"]] as const) {
      const active = this.recapScope === value;
      scope.createEl("button", {
        cls: `moxu-segment ${active ? "is-active" : ""}`,
        text: label,
        attr: { "aria-pressed": active ? "true" : "false", "data-recap-scope": value },
      }).addEventListener("click", () => {
        this.recapScope = value;
        this.renderKeepingSegmentFocus(`.moxu-recap [data-recap-scope="${value}"]`);
      });
    }
    const copy = head.createEl("button", { cls: "moxu-link", text: "复制" });
    copy.addEventListener("click", async () => {
      if (!result.ok || !result.entries.length) {
        new Notice("当前没有可复制的前情内容。", 4000);
        return;
      }
      await copyTextToClipboard(formatRecapPlainText(result), "前情提要已复制为纯文本。");
    });

    if (!result.ok) {
      const warning = card.createDiv({ cls: "moxu-banner is-warning", attr: { role: "alert" } });
      warning.createEl("p", { text: result.warning ?? "无法生成前情提要。" });
      warning.createEl("button", { cls: "moxu-link", text: "去核对页整理顺序" }).addEventListener("click", () => {
        this.tab = "threads";
        this.threadSubview = "checks";
        this.tabTouched = true;
        this.render();
      });
      return;
    }
    if (result.emptyReason) {
      card.createEl("p", { cls: "moxu-muted", text: result.emptyReason });
      return;
    }
    // W-15/W-18：首条承载上一章（最近一章），范围提示保持升序内容但显示倒序。
    const entries = this.recapExpanded ? [...result.entries].reverse() : [...result.entries].slice(-3).reverse();
    const list = card.createEl("ol", { cls: "moxu-recap-list" });
    for (const entry of entries) {
      const row = list.createEl("li", { cls: "moxu-recap-row" });
      const open = row.createEl("button", { cls: "moxu-link", text: `第 ${entry.index} 章 ${entry.title}` });
      open.addEventListener("click", () => this.navigateToChapter(entry.path));
      row.createEl("span", {
        cls: "moxu-recap-words",
        text: entry.plannedWordCount !== undefined ? `${entry.wordCount}/${entry.plannedWordCount} 字` : `${entry.wordCount} 字`,
      });
      row.createEl("p", {
        cls: entry.hasSummary ? "moxu-recap-summary" : "moxu-muted",
        text: entry.hasSummary ? entry.summary! : "无摘要",
      });
    }
    const foot = card.createDiv({ cls: "moxu-recap-foot" });
    foot.createSpan({ cls: "moxu-muted", text: `共 ${result.totalChapters} 章 · 实际 ${result.totalWords.toLocaleString()} 字 · 计划 ${result.totalPlannedWords.toLocaleString()} 字` });
    if (result.entries.length > 3) {
      foot.createEl("button", { cls: "moxu-link", text: this.recapExpanded ? "收起" : `展开全部 ${result.entries.length} 章` })
        .addEventListener("click", () => { this.recapExpanded = !this.recapExpanded; this.render(); });
    }
    foot.createSpan({ cls: "moxu-context-note", text: "只聚合摘要，不生成新文本" });
  }

  /** FR-12 小节导航：章节内 ##/### 标题；不含本章时给出明确空态。 */
  private renderSectionsCard(parent: HTMLElement, chapter: ChapterRecord) {
    const card = parent.createEl("section", { cls: "moxu-panel" });
    const head = card.createDiv({ cls: "moxu-panel-head" });
    head.createEl("h3", { text: "本章小节" });
    const parsed = parseChapterHeadings(chapter.body, this.expandSections ? 200 : 12);
    if (this.isSidebarView()) {
      card.remove();
      const compact = parent.createEl("details", { cls: "moxu-panel moxu-sections-compact" });
      const summary = compact.createEl("summary", { cls: "moxu-recap-compact-head" });
      summary.createSpan({ text: "本章小节" });
      summary.createSpan({ cls: "moxu-count", text: `${parsed.total} 节` });
      this.lazyNativeDetails(compact, false, (body) => {
        if (!parsed.headings.length) {
          body.createEl("p", { cls: "moxu-muted", text: "本章没有 ## 或 ### 小节标题。" });
          return;
        }
        const list = body.createDiv({ cls: "moxu-section-list" });
        for (const heading of parsed.headings) {
          list.createEl("button", { cls: `moxu-section-link level-${heading.level}`, text: heading.text })
            .addEventListener("click", () => void this.plugin.openChapterAtLine(chapter.path, heading.line));
        }
      });
      return;
    }
    if (!parsed.headings.length) {
      card.createEl("p", { cls: "moxu-muted", text: "本章没有 ## 或 ### 小节标题。小节导航只读取标题，不改变正文结构。" });
      return;
    }
    head.createSpan({ cls: "moxu-count", text: String(parsed.total) });
    const list = card.createDiv({ cls: "moxu-section-list" });
    for (const heading of parsed.headings) {
      const button = list.createEl("button", {
        cls: `moxu-section-link level-${heading.level}`,
        text: heading.text,
        attr: { title: `第 ${heading.line} 行` },
      });
      button.addEventListener("click", () => void this.plugin.openChapterAtLine(chapter.path, heading.line));
    }
    if (parsed.truncated) {
      card.createEl("button", { cls: "moxu-link", text: `共 ${parsed.total} 节，展开全部` })
        .addEventListener("click", () => { this.expandSections = true; this.render(); });
    }
  }
  private renderPlanCard(parent: HTMLElement, chapter: ChapterRecord) {
    const card = parent.createEl("section", { cls: "moxu-panel moxu-plan" });
    const head = card.createDiv({ cls: "moxu-panel-head" });
    head.createEl("h3", { text: CHAPTER_FIELD_HEADING.outline });
    const actions = head.createDiv({ cls: "moxu-panel-actions" });
    const edit = actions.createEl("button", { cls: "moxu-link", text: chapter.outline ? "就地修改" : "写一句" });
    edit.addEventListener("click", (event) => {
      event.stopPropagation();
      const paragraph = card.querySelector<HTMLElement>(".moxu-plan-outline");
      if (paragraph) this.editOutlineInline(paragraph, chapter);
    });

    const outline = card.createEl("p", {
      cls: `moxu-plan-outline ${chapter.outline ? "" : "is-empty"}`,
      text: chapter.outline || "这一章要发生什么？写一句就够；也可以直接开始正文。",
      attr: { tabindex: "0", "aria-label": "章纲，点击就地编辑" },
    });
    outline.addEventListener("click", () => this.editOutlineInline(outline, chapter));
    outline.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); this.editOutlineInline(outline, chapter); }
    });

    // W-17 / 裁定 E：标签与规划详情、属性弹窗完全一致；仅显示有值字段，全空回退前三项占位。
    const allFields = CHAPTER_PLAN_FIELD_ORDER.map((key) => ({ key, label: CHAPTER_FIELD_HEADING[key], value: chapter[key] }));
    const present = allFields.filter((item) => item.value?.trim());
    const use = present.length ? present : allFields.slice(0, 3);
    const rows = card.createDiv({ cls: "moxu-plan-rows" });
    for (const item of use) {
      const row = rows.createDiv({ cls: "moxu-plan-row", attr: { tabindex: "0" } });
      row.createSpan({ text: item.label });
      row.createEl("p", { cls: item.value?.trim() ? "" : "moxu-muted", text: item.value?.trim() || "尚未填写，点击补充" });
      const open = () => void this.plugin.editChapterProperties(chapter, item.key);
      row.addEventListener("click", open);
      row.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); open(); } });
    }
  }

  private reviewHost(): ReviewHost {
    return {
      app: this.app,
      projectPath: this.plugin.currentProject?.path,
      receipts: this.plugin.reviewReceiptData,
      dataBlocked: this.plugin.pluginData.isBlocked,
      evaluate: async (target) => {
        const receipt = this.plugin.currentProject
          ? this.plugin.reviewReceiptData[this.plugin.currentProject.path]?.items[target.path]
          : undefined;
        const applicableReceipt = receipt?.kind === target.kind ? receipt : undefined;
        const sources = applicableReceipt?.mode === "fields-and-body"
          ? await Promise.all(applicableReceipt.bodySources.map(async (source) => {
              try {
                const latest = await this.plugin.repo.readLatestNote(source.path);
                return latest ? { path: source.path, raw: latest.raw } : { path: source.path, unavailableReason: "来源章不存在" };
              } catch (error) {
                return { path: source.path, unavailableReason: error instanceof Error ? error.message : String(error) };
              }
            }))
          : [];
        return evaluateReviewReceipt({
          kind: target.kind,
          notePath: target.path,
          note: target.note,
          receipt: applicableReceipt,
          currentFileCreatedTime: target.note.fileCreatedTime,
          targetAvailable: !(target.note.readError || target.note.parseError),
          sources,
        });
      },
      confirm: async (target, payload) => {
        if (!this.plugin.currentProject) throw new Error("请先选择作品。");
        return this.plugin.reviewService.confirmParsed({
          projectPath: this.plugin.currentProject.path,
          kind: target.kind,
          notePath: target.path,
          ...payload,
        });
      },
      reloadLatest: async () => { await this.plugin.reloadSnapshot(true); this.render(); },
      requestRender: () => this.render(),
      openNote: (path) => { void this.plugin.openNote(path); },
    };
  }

  private reviewTarget(kind: ReviewKind, record: ChapterRecord | EntityRecord | import("../domain/changes").ChangeRecord): ReviewTarget {
    let sourcePath: string | undefined;
    let sourceTitle: string | undefined;
    if (kind === "chapter-summary") {
      sourcePath = record.path;
      sourceTitle = record.title;
    } else if (kind === "change-actual") {
      const change = record as import("../domain/changes").ChangeRecord;
      const resolved = change.relationOrigins?.chapter?.find((origin) => origin.resolved)?.resolved
        ?? (change.chapter && !change.chapter.startsWith("missing:") && !change.chapter.startsWith("ambiguous:") ? change.chapter : undefined);
      const chapter = resolved ? this.plugin.snapshot?.chapters.find((item) => item.path === resolved) : undefined;
      if (chapter && !chapter.readError && !chapter.parseError) {
        sourcePath = chapter.path;
        sourceTitle = chapter.title;
      }
    }
    const bodyHash = sourcePath ? hashReviewBody(this.plugin.snapshot?.chapters.find((chapter) => chapter.path === sourcePath)?.body ?? "") : undefined;
    return {
      kind,
      path: record.path,
      title: record.title,
      note: record as ReviewNote,
      sourcePath: bodyHash ? sourcePath : undefined,
      sourceTitle,
      ...(bodyHash && sourcePath ? { expectedBodyHashes: new Map([[sourcePath, bodyHash]]) } : {}),
    };
  }

  private renderSummaryCard(parent: HTMLElement, chapter: ChapterRecord) {
    const card = parent.createEl("section", { cls: "moxu-panel" });
    const head = card.createDiv({ cls: "moxu-panel-head" });
    head.createEl("h3", { text: "成稿摘要" });
    // W-20：三件套整行退役，改为标题旁紧凑复核 chip（点击开复核确认弹窗）。
    renderReviewChip(head, this.reviewHost(), this.reviewTarget("chapter-summary", chapter));
    const edit = head.createEl("button", { cls: "moxu-link", text: chapter.summary ? "修改" : "补写" });
    edit.addEventListener("click", () => void this.plugin.editChapterProperties(chapter, "summary"));
    card.createEl("p", {
      cls: chapter.summary ? "moxu-summary-text" : "moxu-muted",
      text: chapter.summary || "写完后用一两句记录实际发生什么；它只进入下一章的衔接，不会被当成计划。",
    });
  }

  private renderPeopleCard(parent: HTMLElement, chapter: ChapterRecord) {
    const card = parent.createEl("section", { cls: "moxu-panel" });
    const head = card.createDiv({ cls: "moxu-panel-head" });
    head.createEl("h3", { text: "视角与在场" });
    const edit = head.createEl("button", { cls: "moxu-link", text: "设置" });
    edit.addEventListener("click", () => void this.plugin.editChapterProperties(chapter));
    const pov = chapter.pov ? this.entityByName(chapter.pov) : undefined;
    if (pov) {
      this.renderStateLine(card, pov, chapter);
      this.entityDisclosure(card, pov, "视角");
    } else {
      card.createEl("p", { cls: "moxu-muted", text: "本章尚未指定视角。点“设置”搜索人物；视角不是必填项。" });
    }
    const people = [...new Set(chapter.characters)]
      .filter((path) => path !== chapter.pov)
      .map((path) => this.entityByName(path))
      .filter((entity): entity is EntityRecord => !!entity);
    if (people.length) {
      card.createDiv({ cls: "moxu-subhead", text: "在场" });
      const shown = this.peopleExpanded ? people : people.slice(0, 8);
      for (const person of shown) {
        this.renderStateLine(card, person, chapter);
        this.entityDisclosure(card, person);
      }
      if (people.length > 8) {
        card.createEl("button", {
          cls: "moxu-link moxu-people-more",
          text: this.peopleExpanded ? "收起人物" : `展开全部 ${people.length} 人`,
        }).addEventListener("click", () => { this.peopleExpanded = !this.peopleExpanded; this.render(); });
      }
    } else if (chapter.characters.length === 0) {
      card.createEl("p", { cls: "moxu-muted", text: "在属性中多选在场，或直接在正文使用 [[人物名]]。" });
    }
  }

  /** FR-14：只沿显式 prior 链回溯；无法确定时明确说明原因，不猜。 */
  private renderStateLine(parent: HTMLElement, entity: EntityRecord, chapter: ChapterRecord) {
    const snapshot = this.plugin.snapshot!;
    const state = characterStateAtChapter(chapter, this.latestChapters(), snapshot.changes, entity);
    const row = parent.createDiv({ cls: "moxu-asof" });
    row.createSpan({ cls: "moxu-asof-label", text: "本章开始时" });
    row.createSpan({
      cls: state.status === "uncertain" ? "moxu-soft-warning" : "",
      text: state.status === "resolved" ? state.state! : state.label,
    });
    if (state.latestState) {
      row.createSpan({ cls: "moxu-muted", text: `最新值：${state.latestState}（可能晚于本章）` });
    }
    if (state.reason) row.setAttribute("title", state.reason);
    if (state.evidenceChapterTitle) {
      row.createSpan({ cls: "moxu-muted", text: `依据：${state.evidenceChapterTitle}` });
    }
  }

  private renderWorldCard(parent: HTMLElement, chapter: ChapterRecord, planning: ReturnType<typeof planningContext>) {
    const snapshot = this.plugin.snapshot!;
    const location = chapter.location ? this.entityByName(chapter.location) : undefined;
    const linkedPaths = new Set(chapter.linkedPaths ?? []);
    const linked = snapshot.entities.filter((entity) =>
      entity.kind !== "character"
      && entity.kind !== "rule"
      && entity.path !== location?.path
      && linkedPaths.has(entity.path));
    const total = (location ? 1 : 0) + planning.rules.length + linked.length;
    // W-24：默认折叠行，summary 显示计数；未展开不构建实体细节。
    this.lazyDetails(parent, {
      cls: "moxu-panel moxu-fold moxu-world-card",
      summary: (summary) => {
        summary.addClass("moxu-panel-head");
        summary.createSpan({ cls: "moxu-fold-title", text: "地点与规则" });
        summary.createSpan({ cls: "moxu-count", text: String(total) });
        summary.createEl("button", { cls: "moxu-link", text: "属性" }).addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          void this.plugin.editChapterProperties(chapter);
        });
      },
      bodyCls: "moxu-world-card-body",
      build: (card) => {
        if (location) this.entityDisclosure(card, location, "地点");
        for (const rule of planning.rules) this.entityDisclosure(card, rule);
        for (const entity of linked.slice(0, 5)) this.entityDisclosure(card, entity);
        if (!total) {
          card.createEl("p", { cls: "moxu-muted", text: "尚未关联地点或规则。在正文中链接 [[规则名]]，或用属性设置地点。" });
        }
      },
    });
  }

  private renderChapterThreads(parent: HTMLElement, chapter: ChapterRecord) {
    const card = parent.createEl("section", { cls: "moxu-panel" });
    const head = card.createDiv({ cls: "moxu-panel-head" });
    const related = this.plugin.snapshot!.threads.filter((thread) =>
      thread.planted === chapter.path || thread.payoff === chapter.path);
    head.createEl("h3", { text: `本章伏笔 ${related.length}` });
    if (!related.length) {
      card.createEl("p", { cls: "moxu-muted", text: "本章还没有登记埋设或兑现的伏笔。" });
      return;
    }
    const shown = this.threadsExpanded ? related : related.slice(0, 8);
    for (const thread of shown) {
      const row = card.createDiv({ cls: `moxu-thread-row thread-${thread.status}`, attr: { tabindex: "0" } });
      const top = row.createDiv({ cls: "moxu-thread-row-head" });
      top.createSpan({ cls: "moxu-thread-row-title", text: thread.title });
      top.createSpan({ cls: `moxu-status status-${thread.status}`, text: THREAD_LABELS[thread.status] ?? foreshadowStatusLabel(thread.status) });
      if (thread.summary) row.createEl("p", { cls: "moxu-thread-row-text", text: thread.summary });
      const role = thread.planted === chapter.path && thread.payoff === chapter.path ? "埋设与兑现" : thread.planted === chapter.path ? "埋设" : "兑现";
      row.createSpan({ cls: "moxu-thread-row-role", text: role });
      const open = () => this.plugin.editThread(thread);
      row.addEventListener("click", open);
      row.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); open(); } });
    }
    if (related.length > 8) {
      card.createEl("button", {
        cls: "moxu-link moxu-panel-foot-link",
        text: this.threadsExpanded ? "收起伏笔" : `展开全部 ${related.length} 条`,
      }).addEventListener("click", () => { this.threadsExpanded = !this.threadsExpanded; this.render(); });
    }
  }

  private renderChapterChanges(parent: HTMLElement, chapter: ChapterRecord) {
    const snapshot = this.plugin.snapshot!;
    const card = parent.createEl("section", { cls: "moxu-panel" });
    const head = card.createDiv({ cls: "moxu-panel-head" });
    const changes = snapshot.changes.filter((change) => change.chapter === chapter.path);
    head.createEl("h3", { text: `本章人物变化 ${changes.length}` });
    const add = head.createEl("button", { cls: "moxu-link", text: "+ 记录" });
    add.addEventListener("click", () => void this.plugin.createChange(chapter));
    if (!changes.length) {
      card.createEl("p", { cls: "moxu-muted", text: "只列本章记录；成稿事实与计划中分开保存。显式前因不按章节猜测，可在核对中查看。" });
      return;
    }
    const shown = this.changesExpanded ? changes : changes.slice(0, 8);
    for (const change of shown) {
      const row = card.createDiv({ cls: "moxu-change-row", attr: { tabindex: "0" } });
      row.createSpan({
        cls: `moxu-change-kind ${change.status === "actual" ? "is-actual" : "is-planned"}`,
        text: change.status === "actual" || change.status === "planned" ? changeStatusLabel(change.status) : "未分类",
      });
      row.createSpan({ cls: "moxu-change-row-title", text: change.title });
      const open = () => this.plugin.editChange(change);
      row.addEventListener("click", open);
      row.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); open(); } });
    }
    if (changes.length > 8) {
      card.createEl("button", {
        cls: "moxu-link moxu-panel-foot-link",
        text: this.changesExpanded ? "收起人物变化" : `展开全部 ${changes.length} 条`,
      }).addEventListener("click", () => { this.changesExpanded = !this.changesExpanded; this.render(); });
    }
    const all = card.createEl("button", { cls: "moxu-link moxu-panel-foot-link", text: "查看全部人物变化" });
    all.addEventListener("click", () => {
      void this.openMainAt("threads", (view) => { view.threadSubview = "changes"; });
    });
  }

  /** 侧栏“资料”页：与主区写作页共用同一套分组检索。 */
  private renderLookupPage(parent: HTMLElement, chapters: ChapterRecord[]) {
    const box = parent.createDiv({ cls: "moxu-lookup-page" });
    const inputWrap = box.createDiv({ cls: "moxu-lookup" });
    inputWrap.append(icon("search", 14));
    const input = inputWrap.createEl("input", {
      cls: "moxu-lookup-input",
      attr: { type: "search", placeholder: "搜索人物、地点、规则、章纲、伏笔与正文", "aria-label": "搜索资料", title: "只读搜索：点击结果会打开对应笔记或正文位置，不会改动任何内容。" },
    });
    input.value = this.lookup;
    input.addEventListener("input", () => this.queueLookup(input.value));
    const activePath = this.app.workspace.getActiveFile()?.path;
    const hasActiveChapter = !!activePath && chapters.some((chapter) => chapter.path === activePath);
    // W-02/S-10：范围与主区共用同一状态；无活动章时禁用“仅本章”并说明。
    const scopeButton = inputWrap.createEl("button", {
      cls: `moxu-button moxu-toggle moxu-lookup-scope ${this.lookupScope === "chapter" ? "is-active" : ""}`,
      text: "仅本章",
      attr: {
        "aria-pressed": this.lookupScope === "chapter" ? "true" : "false",
        "aria-label": "仅本章",
        title: hasActiveChapter ? "开启后只搜索当前活动章" : "先打开一章正文，再使用“仅本章”",
      },
    });
    if (!hasActiveChapter && this.lookupScope !== "chapter") {
      scopeButton.disabled = true;
      scopeButton.setAttribute("aria-disabled", "true");
    }
    scopeButton.addEventListener("click", () => {
      if (scopeButton.disabled) return;
      if (this.lookupScope === "chapter") {
        this.lookupScope = "book";
        this.render();
        return;
      }
      if (!hasActiveChapter) {
        new Notice("先打开一章正文，再使用“仅本章”。");
        return;
      }
      this.lookupScope = "chapter";
      this.render();
    });

    // S-11：空查询不渲染示例 chip 与说明段，用途只在占位与 title 中表达。
    if (!this.lookup.trim()) return;
    this.renderSearchResults(box, this.lookup.trim(), chapters, this.currentChapter(chapters), true);
  }

  /**
   * 五组检索（UI设计-v3 §6.10）：人物与设定 → 章纲 → 正文 → 卷 → 伏笔。
   * 正文组最多 20 条片段，并显示命中总数；任何一组都可展开到全部。
   */
  private renderSearchResults(parent: HTMLElement, query: string, chapters: ChapterRecord[], active: ChapterRecord | undefined, compact = false) {
    const snapshot = this.plugin.snapshot!;
    const lower = query.toLocaleLowerCase();
    this.searchCompact = compact;
    const results = parent.createDiv({ cls: `moxu-search-results ${compact ? "is-compact" : ""}` });
    const charset = results.createEl("p", { cls: "moxu-muted", text: `搜索“${query}” · 只读结果` });
    charset.setAttribute("aria-live", "polite");

    const characterEntities = snapshot.entities.filter((entity) => entity.kind === "character");
    const castRows = characterEntities.length && chapters.length
      ? buildCastMatrix(chapters, characterEntities, snapshot.arcs).rows
      : [];
    const lastAppearance = new Map(castRows.map((row) => [row.characterPath, row.lastAppearance?.title]));

    // S-12：侧栏资料每组最多 4 条，正文上限 20；主区保持可展开全部。
    const groupOptions = (fallback: { defaultLimit?: number; maxLimit?: number; truncatedText?: string } = {}) =>
      compact
        ? { defaultLimit: 4, maxLimit: fallback.defaultLimit === 4 && fallback.maxLimit ? 20 : 4, truncatedText: fallback.truncatedText }
        : fallback;
    // 分组容器：五组都无结果时整体替换为一次整页空状态（J1）。
    const groupWrap = results.createDiv({ cls: "moxu-search-groups" });

    this.searchGroup(groupWrap, "人物与设定", () => {
      const entities = snapshot.entities.filter((entity) => {
        const haystack = [entity.title, entity.summary, entity.state, entity.desire, entity.fear, entity.flaw, entity.boundary, entity.voice,
          entity.rule, entity.limit, entity.cost, entity.kind, ...(entity.aliases ?? [])].filter(Boolean).join(" ").toLocaleLowerCase();
        return haystack.includes(lower);
      });
      return {
        total: entities.length,
        render: (body, limit) => {
          for (const entity of entities.slice(0, limit)) {
            const row = body.createEl("button", { cls: "moxu-result-row" });
            row.createSpan({ cls: "moxu-result-kind", text: entity.kind === "character" ? "人物" : entity.kind === "rule" ? "规则" : "设定" });
            row.createSpan({ cls: "moxu-result-title", text: entity.title });
            row.createSpan({ cls: "moxu-result-text", text: [entity.summary, entity.state, entity.rule, entity.aliases?.join("、")].filter(Boolean).join(" · ").slice(0, 120) });
            row.addEventListener("click", () => void this.plugin.openNote(entity.path));
            this.attachLookupPreview(row, entity, lastAppearance.get(entity.path));
          }
        },
      };
    });

    this.searchGroup(groupWrap, "章纲", () => {
      const matched = chapters.filter((chapter) =>
        [chapter.title, chapter.outline, chapter.goal, chapter.conflict, chapter.outcome, chapter.hook, chapter.summary, chapter.information]
          .filter(Boolean).join(" ").toLocaleLowerCase().includes(lower));
      return {
        total: matched.length,
        render: (body, limit) => {
          for (const chapter of matched.slice(0, limit)) {
            const row = body.createEl("button", { cls: "moxu-result-row" });
            row.createSpan({ cls: "moxu-result-kind", text: "章纲" });
            row.createSpan({ cls: "moxu-result-title", text: chapter.title });
            const field = [chapter.outline, chapter.goal, chapter.conflict, chapter.outcome, chapter.hook, chapter.summary]
              .find((value) => value?.toLocaleLowerCase().includes(lower));
            row.createSpan({
              cls: "moxu-result-text",
              text: (field ?? chapter.summary ?? "标题匹配").slice(0, 140),
            });
            row.addEventListener("click", () => {
              void this.openMainAt("plan", (view) => {
                view.outlineChapterPath = chapter.path;
                view.planDetailOpen = true;
              });
            });
          }
        },
      };
    });

    this.searchGroup(groupWrap, "正文", () => {
      const search = searchManuscript(
        chapters.map((chapter) => ({ path: chapter.path, title: chapter.title, body: chapter.body, order: chapter.order })),
        query,
        {
          scope: this.lookupScope,
          chapterPath: active?.path,
          limit: 20,
          occurrencesPerChapter: 3,
        },
      );
      return {
        total: search.totalMatches,
        note: search.scope === "chapter" && !active ? "没有活动章节，正文搜索已退回全书。" : undefined,
        render: (body, limit) => {
          if (search.reason === "no-chapter") {
            body.createEl("p", { cls: "moxu-muted", text: "“仅本章”需要先打开一章正文；可切换到全书搜索。" });
            return;
          }
          let shown = 0;
          for (const group of search.groups) {
            if (shown >= limit) break;
            const head = body.createDiv({ cls: "moxu-result-group-head" });
            const open = head.createEl("button", { cls: "moxu-link", text: `${group.title} · ${group.count} 处` });
            open.addEventListener("click", () => void this.plugin.openChapter(group.path));
            for (const occurrence of group.occurrences) {
              if (shown >= limit) break;
              const row = body.createEl("button", { cls: "moxu-result-snippet", attr: { title: `第 ${occurrence.line} 行` } });
              const snippet = row.createSpan({ cls: "moxu-result-text" });
              const chars = [...occurrence.snippet];
              const start = Math.max(0, occurrence.matchStart);
              const end = Math.min(chars.length, start + [...occurrence.match].length);
              snippet.append(document.createTextNode(chars.slice(0, start).join("")));
              snippet.createEl("mark", { text: chars.slice(start, end).join("") });
              snippet.append(document.createTextNode(chars.slice(end).join("")));
              row.createSpan({ cls: "moxu-result-line", text: `第 ${occurrence.line} 行` });
              row.addEventListener("click", () => void this.plugin.openChapterAtLine(group.path, occurrence.line));
              shown += 1;
            }
          }
          if (!search.groups.length) {
            body.createEl("p", { cls: "moxu-muted", text: search.reason === "empty-query" ? "输入关键词开始搜索。" : "正文里没有字面命中；代码块与 YAML 不计入。若想搜设定或章纲，请看上方分组。" });
          }
        },
      };
    }, groupOptions({ defaultLimit: 4, maxLimit: 20 }));

    this.searchGroup(groupWrap, "卷", () => {
      const arcs = snapshot.arcs.filter((arc) => [arc.title, arc.goal, arc.conflict, arc.outcome].filter(Boolean).join(" ").toLocaleLowerCase().includes(lower));
      return {
        total: arcs.length,
        render: (body, limit) => {
          for (const arc of arcs.slice(0, limit)) {
            const row = body.createEl("button", { cls: "moxu-result-row" });
            row.createSpan({ cls: "moxu-result-kind", text: "卷" });
            row.createSpan({ cls: "moxu-result-title", text: arc.title });
            const detail = [arc.goal, arc.conflict, arc.outcome].filter(Boolean).join(" · ");
            if (detail) row.createSpan({ cls: "moxu-result-text", text: detail.slice(0, 120) });
            row.addEventListener("click", () => void this.plugin.openNote(arc.path));
          }
        },
      };
    });

    this.searchGroup(groupWrap, "伏笔", () => {
      const threads = snapshot.threads.filter((thread) =>
        [thread.title, thread.summary, thread.status].filter(Boolean).join(" ").toLocaleLowerCase().includes(lower));
      return {
        total: threads.length,
        render: (body, limit) => {
          for (const thread of threads.slice(0, limit)) {
            const row = body.createEl("button", { cls: "moxu-result-row" });
            row.createSpan({ cls: "moxu-result-kind", text: "伏笔" });
            row.createSpan({ cls: "moxu-result-title", text: thread.title });
            row.createSpan({ cls: "moxu-result-text", text: [THREAD_LABELS[thread.status] ?? thread.status, thread.summary].filter(Boolean).join(" · ").slice(0, 120) });
            row.addEventListener("click", () => void this.plugin.editThread(thread));
          }
        },
      };
    });

    // J1：五组都无结果时，整页只出现一次空状态。
    if (!groupWrap.children.length) {
      groupWrap.remove();
      this.emptyState(results, {
        title: `没有找到“${query}”`,
        description: "可换关键词或缩小范围；正文搜索只做字面匹配，代码块与 YAML 不计入。",
        primary: { label: "在全书搜索", onClick: () => this.openNativeSearch(query) },
        secondary: { label: "清除输入", onClick: () => { this.lookup = ""; this.render(); } },
      });
    }
  }

  /**
   * U8 / FR-05：人物、地点、规则结果行 hover 400ms 或键盘聚焦时显示只读预览卡。
   * 只读、不抢焦点、不自动建链接；Esc 关闭。
   */
  private attachLookupPreview(row: HTMLElement, entity: EntityRecord, lastAppearance?: string) {
    if (typeof document === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let card: HTMLElement | undefined;
    const hide = () => {
      if (timer) clearTimeout(timer);
      timer = undefined;
      if (card) {
        document.removeEventListener("keydown", onKey, true);
        card.remove();
        card = undefined;
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && card) {
        event.stopPropagation();
        hide();
      }
    };
    const show = () => {
      if (card) return;
      card = document.createElement("div");
      card.className = "moxu-lookup-preview";
      card.setAttribute("role", "dialog");
      card.setAttribute("aria-label", `${entity.title} 预览`);
      const title = document.createElement("strong");
      title.textContent = entity.title;
      card.appendChild(title);
      const kind = document.createElement("p");
      kind.className = "moxu-muted";
      kind.textContent = entity.kind === "character" ? "人物" : entity.kind === "rule" ? "世界规则" : entity.kind === "location" ? "地点" : "设定";
      card.appendChild(kind);
      const summary = entity.summary || entity.state || entity.rule || entity.desire;
      if (summary) {
        const text = document.createElement("p");
        text.textContent = summary.slice(0, 120);
        card.appendChild(text);
      }
      if (lastAppearance) {
        const last = document.createElement("p");
        last.className = "moxu-muted";
        last.textContent = `最近出场：${lastAppearance}`;
        card.appendChild(last);
      }
      const open = document.createElement("button");
      open.className = "moxu-button";
      open.textContent = "打开笔记";
      open.addEventListener("click", () => { hide(); void this.plugin.openNote(entity.path); });
      card.appendChild(open);
      document.body.appendChild(card);
      const rect = row.getBoundingClientRect();
      const width = 280;
      const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - width - 12));
      const top = Math.min(rect.bottom + 6, Math.max(8, window.innerHeight - card.offsetHeight - 12));
      card.style.left = `${left}px`;
      card.style.top = `${top}px`;
      document.addEventListener("keydown", onKey, true);
    };
    row.addEventListener("mouseenter", () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(show, 400);
    });
    row.addEventListener("mouseleave", hide);
    row.addEventListener("focus", show);
    row.addEventListener("blur", hide);
  }

  /** 复用 Obsidian 原生全局搜索，不在墨序里实现第二套搜索。 */
  private openNativeSearch(query: string) {
    const plugins = (this.app as unknown as { internalPlugins?: { getPluginById(id: string): { instance?: { openGlobalSearch?(query: string): void } } | null } }).internalPlugins;
    const search = plugins?.getPluginById("global-search");
    if (search?.instance?.openGlobalSearch) search.instance.openGlobalSearch(query);
    else new Notice("未找到 Obsidian 全局搜索；请在搜索面板中粘贴关键词。", 6000);
  }

  /** 检索 250ms 防抖；输入期间保留焦点与光标。 */
  private queueLookup(value: string) {
    this.lookup = value;
    if (this.lookupTimer) clearTimeout(this.lookupTimer);
    this.lookupTimer = setTimeout(() => {
      const caret = (this.contentEl.querySelector<HTMLInputElement>(".moxu-lookup-input"))?.selectionStart ?? null;
      this.render();
      queueMicrotask(() => {
        const next = this.contentEl.querySelector<HTMLInputElement>(".moxu-lookup-input");
        next?.focus();
        if (caret !== null) next?.setSelectionRange(caret, caret);
      });
    }, 250);
  }

  /** 单组渲染，返回该组总数；折叠 4 条，正文组展开上限 20 条并给截断提示（R-03）。 */
  private searchGroup(
    parent: HTMLElement,
    label: string,
    build: () => { total: number; note?: string; render: (body: HTMLElement, limit: number) => void },
    options: { defaultLimit?: number; maxLimit?: number; truncatedText?: string } = {},
  ): number {
    const group = build();
    // 空组直接隐藏，避免与整页空状态重复（J1）。
    if (!group.total) return 0;
    const section = parent.createEl("section", { cls: "moxu-search-group" });
    const head = section.createDiv({ cls: "moxu-search-group-head" });
    head.createEl("h3", { text: label });
    head.createSpan({ cls: "moxu-count", text: String(group.total) });
    if (group.note) head.createSpan({ cls: "moxu-muted", text: group.note });
    const collapsed = options.defaultLimit ?? 4;
    const expanded = this.lookupExpanded.has(label);
    const compactLimit = this.searchCompact
      ? (options.maxLimit && options.maxLimit > 4 ? Math.min(options.maxLimit, 20) : 4)
      : undefined;
    const limit = expanded ? compactLimit ?? options.maxLimit ?? 200 : collapsed;
    group.render(section, limit);
    if (!expanded && group.total > limit) {
      section.createEl("button", {
        cls: "moxu-link",
        text: options.maxLimit ? `展开全部 ${group.total} 条（上限 ${options.maxLimit}）` : `展开全部 ${group.total} 条`,
      }).addEventListener("click", () => {
        this.lookupExpanded.add(label);
        this.render();
      });
      return group.total;
    }
    if (expanded && options.maxLimit && group.total > options.maxLimit) {
      const foot = section.createDiv({ cls: "moxu-search-truncated" });
      foot.createSpan({ cls: "moxu-muted", text: options.truncatedText ?? `仅显示前 ${options.maxLimit} 条（共 ${group.total} 条）` });
      foot.createEl("button", { cls: "moxu-link", text: "在全书搜索" })
        .addEventListener("click", () => this.openNativeSearch(this.lookup.trim()));
    }
    return group.total;
  }
  private currentChapter(chapters: ChapterRecord[]): ChapterRecord | undefined {
    const activePath = this.app.workspace.getActiveFile()?.path;
    // file-open and explicit companion selection both update focusChapterPath.
    // Keep it ahead of activeFile so a hidden sibling leaf cannot drag the
    // companion back while a queued navigation is in flight.
    return resolveDisplayChapter(chapters, activePath, this.focusChapterPath);
  }
  private entityDisclosure(parent: HTMLElement, entity: EntityRecord, role?: string) {
    const item = parent.createDiv({ cls: `moxu-ref kind-${entity.kind}` });
    const row = item.createEl("button", { cls: "moxu-ref-row", attr: { "aria-expanded": "false" } });
    row.createSpan({ cls: "moxu-entity-avatar", text: entity.title.slice(0, 1) });
    const body = row.createSpan({ cls: "moxu-ref-body" });
    const name = body.createSpan({ cls: "moxu-ref-name" });
    name.createSpan({ text: entity.title });
    if (role) name.createSpan({ cls: "moxu-ref-role", text: role });
    const hint = entity.state || entity.summary || entity.desire || entity.rule;
    if (hint) body.createSpan({ cls: "moxu-ref-hint", text: hint.slice(0, 110) });
    row.append(icon("chevron-down", 14));
    const detail = item.createDiv({ cls: "moxu-ref-detail" });
    detail.style.display = "none";
    let open = false;
    let loaded = false;
    row.addEventListener("click", async () => {
      open = !open;
      row.setAttribute("aria-expanded", open ? "true" : "false");
      item.toggleClass("is-open", open);
      detail.style.display = open ? "" : "none";
      if (!open || loaded) return;
      loaded = true;
      this.renderEntityDetail(detail, entity);
      const referenceCount = entityReferenceCount(
        this.plugin.snapshot!, this.plugin.currentProject!, entity,
        this.app.vault.getMarkdownFiles().map((file) => file.path),
      );
      const jump = detail.createEl("button", { cls: "moxu-link moxu-writing-reference-jump", text: `显式引用 ${referenceCount}` });
      jump.addEventListener("click", () => this.openReferencesForEntity(entity.path));
      const excerpt = await this.readExcerpt(entity.path);
      if (!detail.isConnected) return;
      if (excerpt) detail.createEl("p", { cls: "moxu-ref-excerpt", text: excerpt });
      else detail.createEl("p", { cls: "moxu-muted", text: "笔记正文暂无可显示内容。" });
    });
  }
  private renderEntityDetail(detail: HTMLElement, entity: EntityRecord, options: { review?: boolean; references?: boolean } = {}) {
    const fields: [string, string | undefined][] = [
      [CHARACTER_FIELD_LABELS.summary, entity.summary],
      [CHARACTER_FIELD_LABELS.state, entity.state],
      [CHARACTER_FIELD_LABELS.desire, entity.desire],
      [CHARACTER_FIELD_LABELS.fear, entity.fear],
      [CHARACTER_FIELD_LABELS.flaw, entity.flaw],
      [CHARACTER_FIELD_LABELS.boundary, entity.boundary],
      [CHARACTER_FIELD_LABELS.voice, entity.voice],
      ["核心规则", entity.rule],
      ["边界 / 限制", entity.limit],
      ["使用代价", entity.cost],
    ];
    const values = fields.filter(([, value]) => value);
    if (values.length || options.review) {
      const list = detail.createDiv({ cls: "moxu-kv moxu-entity-fields-v4" });
      for (const [label, value] of values) {
        list.createSpan({ cls: "moxu-kv-label", text: label });
        list.createEl("p", { cls: "moxu-kv-value", text: value! });
        if (options.review && label === CHARACTER_FIELD_LABELS.state) {
          const reviewCell = list.createDiv({ cls: "moxu-kv-review" });
          reviewCell.style.gridColumn = "2";
          renderReviewChip(reviewCell, this.reviewHost(), this.reviewTarget("entity-state", entity));
        }
      }
      if (options.review && !entity.state) {
        const label = list.createSpan({ cls: "moxu-kv-label", text: "复核" });
        const reviewCell = list.createDiv({ cls: "moxu-kv-review" });
        renderReviewChip(reviewCell, this.reviewHost(), this.reviewTarget("entity-state", entity));
        void label;
      }
    }
    const actions = detail.createDiv({ cls: "moxu-ref-actions" });
    actions.createEl("button", { cls: "moxu-link", text: "打开笔记" }).addEventListener("click", () => void this.plugin.openNote(entity.path));
    actions.createEl("button", { cls: "moxu-link", text: "辅助窗格" }).addEventListener("click", () => void this.plugin.openNote(entity.path, true));
    actions.createEl("button", { cls: "moxu-link", text: "编辑要点" }).addEventListener("click", () => void this.plugin.editEntity(entity));
    if (options.references) {
      const referenceHost = detail.createDiv({ cls: "moxu-reference-mount" });
      this.mountReferencePanel(referenceHost, entity);
    }
  }

  private mountReferencePanel(container: HTMLElement, entity: EntityRecord): void {
    let state = this.referenceStates.get(entity.path);
    if (!state) {
      state = defaultReferenceState(this.referenceOpenRequested.has(entity.path));
      this.referenceStates.set(entity.path, state);
    }
    this.referenceOpenRequested.delete(entity.path);
    renderReferencePanel(container, this.referenceContext(entity), state);
  }

  private referenceContext(entity: EntityRecord): ReferenceContext {
    const snapshot = this.plugin.snapshot!;
    const project = this.plugin.currentProject!;
    const host = this.reviewHost();
    const chaptersByPath = new Map(snapshot.chapters.map((chapter) => [chapter.path, chapter]));
    const changesByPath = new Map(snapshot.changes.map((change) => [change.path, change]));
    const receiptItems = this.plugin.reviewReceiptData[project.path]?.items;
    // H5：引用行只显示只读复核状态，不能从这里签发/确认；无需为每一行预先计算正文 SHA-256。
    const targetForEntry = (kind: ReviewKind, record: ChapterRecord | import("../domain/changes").ChangeRecord): ReviewTarget => ({
      kind,
      path: record.path,
      title: record.title,
      note: record as ReviewNote,
    });
    return {
      snapshot,
      project,
      entity,
      allMarkdownPaths: this.app.vault.getMarkdownFiles().map((file) => file.path),
      actions: {
        prepareNavigationReturn: (path, focus) => this.beginNavigationReturn(path, focus),
        openChapter: (path) => this.navigateToChapter(path),
        openChapterProperty: (path, field, trigger) => {
          const chapter = chaptersByPath.get(path);
          if (chapter) void this.plugin.editChapterProperties(chapter, field, false, trigger);
        },
        openChapterLine: (path, line) => void this.plugin.openChapterAtLine(path, line),
        editChange: (change) => this.plugin.editChange(change),
        openNote: (path) => void this.plugin.openNote(path),
        filterChangesByCharacter: (item) => {
          this.changeCharacter = item.path;
          this.changeQuery = "";
          this.changeField = "";
          this.changeStatus = "all";
          void this.openMainAt("threads", (view) => { view.threadSubview = "changes"; });
        },
        searchChangesByName: (item) => {
          this.changeCharacter = undefined;
          this.changeQuery = item.title;
          this.changeField = "";
          this.changeStatus = "all";
          void this.openMainAt("threads", (view) => { view.threadSubview = "changes"; });
        },
        showUnlinkedMentions: (item, sourceChapterPath) => this.showMentionFilter(item.path, sourceChapterPath),
        showStructure: () => { this.tab = "threads"; this.threadSubview = "checks"; this.render(); },
        reviewForEntry: (entry) => {
          if (entry.recordType === "chapter") {
            const chapter = chaptersByPath.get(entry.path);
            if (!chapter) return undefined;
            if (!chapter.summary && !receiptItems?.[entry.path]) return undefined;
            return { host, target: targetForEntry("chapter-summary", chapter) };
          }
          const change = changesByPath.get(entry.path);
          if (!change || change.status !== "actual") return undefined;
          return { host, target: targetForEntry("change-actual", change) };
        },
      },
    };
  }

  private showMentionFilter(entityPath: string, sourceChapterPath?: string): void {
    // 只有入口明确携带的来源章才能收窄范围；当前活动章不是实体详情的来源上下文。
    if (sourceChapterPath && !this.validChapterPath(sourceChapterPath)) {
      this.reportMissingChapter();
      return;
    }
    if (this.tab === "bible") {
      this.preserveCurrentScroll();
      const state = this.referenceStates.get(entityPath);
      const entity = this.plugin.snapshot?.entities.find((item) => item.path === entityPath);
      if (state && entity) {
        const scroller = this.contentEl.querySelector<HTMLElement>(".moxu-main");
        const signature = referenceResultSignature(this.referenceContext(entity), state);
        this.referenceMentionReturn = {
          entityPath,
          state: { ...state },
          scrollTop: scroller?.scrollTop ?? this.tabScroll.get("main:bible:cards") ?? 0,
          focus: `reference-mention-entry:${entityPath}`,
          signature,
          bibleKind: this.bibleKind,
          bibleFilter: this.bibleFilter,
        };
      }
    }
    this.tab = "threads";
    this.threadSubview = "checks";
    this.checks.showMentionsForEntity(entityPath, sourceChapterPath);
    this.tabTouched = true;
    this.render();
  }

  private restoreReferenceMentionReturn(pending: NonNullable<MoxuView["referenceMentionReturn"]>): void {
    const entity = this.plugin.snapshot?.entities.find((item) => item.path === pending.entityPath);
    const state = this.referenceStates.get(pending.entityPath);
    if (!entity || !state || referenceResultSignature(this.referenceContext(entity), pending.state) !== pending.signature) {
      this.tabScroll.set("main:bible:cards", 0);
      pending.invalid = true;
      this.referenceMentionReturn = pending;
      return;
    }
    Object.assign(state, pending.state);
    this.selectedBiblePath = pending.entityPath;
    this.bibleSubview = "cards";
    this.bibleKind = pending.bibleKind;
    this.bibleFilter = pending.bibleFilter;
    this.expandedEntityCards.add(pending.entityPath);
    this.tabScroll.set("main:bible:cards", pending.scrollTop);
    this.referenceMentionReturn = pending;
  }

  private restoreReferenceMentionFocus(): void {
    const pending = this.referenceMentionReturn;
    if (pending?.invalid && this.tab === "bible") {
      this.contentEl.querySelector<HTMLElement>("#moxu-tab-bible")?.focus({ preventScroll: true });
      this.referenceMentionReturn = undefined;
      return;
    }
    if (pending && !pending.restored && this.tab === "bible" && this.selectedBiblePath === pending.entityPath) {
      const target = [...this.contentEl.querySelectorAll<HTMLElement>("[data-return-focus]")]
        .find((item) => decodeReturnFocus(item.dataset.returnFocus ?? "") === pending.focus)
        ?? this.contentEl.querySelector<HTMLElement>(".moxu-reference-section > summary")
        ?? this.contentEl.querySelector<HTMLElement>(".moxu-bible-name");
      if (target) {
        target.focus({ preventScroll: true });
        pending.restored = true;
      }
    }
    if (pending?.restored) this.referenceMentionReturn = undefined;
  }

  private openReferencesForEntity(path: string): void {
    const entity = this.plugin.snapshot?.entities.find((item) => item.path === path);
    if (!entity) return;
    this.selectedBiblePath = path;
    this.bibleKind = "";
    this.bibleSubview = "cards";
    this.referenceOpenRequested.add(path);
    const state = this.referenceStates.get(path);
    if (state) state.open = true;
    this.tab = "bible";
    this.tabTouched = true;
    this.render();
    requestAnimationFrame(() => {
      const section = this.contentEl.querySelector<HTMLDetailsElement>(".moxu-bible-detail .moxu-reference-section, .moxu-ref-detail .moxu-reference-section");
      section?.scrollIntoView({ block: "center" });
      section?.querySelector<HTMLElement>("summary")?.focus();
    });
  }

  private async readExcerpt(path: string): Promise<string> {
    const cached = this.noteExcerpts.get(path);
    if (cached !== undefined) return cached;
    const file = this.app.vault.getFileByPath(path);
    if (!file) return "";
    try {
      const raw = await this.app.vault.cachedRead(file);
      const body = raw
        .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "")
        .replace(/^#{1,6}\s+.*$/gm, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim()
        .slice(0, 900);
      this.noteExcerpts.set(path, body);
      return body;
    } catch {
      return "";
    }
  }
  private entityByName(pathOrName: string): EntityRecord | undefined {
    return this.plugin.snapshot?.entities.find((entity) => entity.path === pathOrName || entity.title === pathOrName);
  }

  /** 线索页：伏笔 / 变化 / 核对三个子视图，共享一条工具栏。 */
  private renderThreads(parent: HTMLElement) {
    const snapshot = this.plugin.snapshot!;
    const chapters = this.latestChapters();
    const toolbar = parent.createDiv({ cls: "moxu-toolbar" });
    toolbar.createEl("h2", { cls: "moxu-toolbar-title", text: "线索" });
    const seg = toolbar.createDiv({ cls: "moxu-segmented", attr: { role: "tablist", "aria-label": "线索子视图" } });
    const counts: Partial<Record<ThreadSubview, string>> = {
      foreshadow: `${snapshot.threads.length}`,
      changes: `${snapshot.changes.length}`,
      checks: undefined,
    };
    for (const meta of THREAD_SUBVIEW_META) {
      const active = this.threadSubview === meta.id;
      const button = seg.createEl("button", {
        cls: `moxu-segment ${active ? "is-active" : ""}`,
        attr: {
          role: "tab",
          "aria-selected": active ? "true" : "false",
          tabindex: active ? "0" : "-1",
          "data-subview": meta.id,
          "aria-label": counts[meta.id] !== undefined ? `${meta.label}，${counts[meta.id]} 条` : meta.label,
        },
      });
      button.createSpan({ text: meta.label });
      // T-01：核对不显示混用的问题数；伏笔/人物变化计数=全部条目。
      if (counts[meta.id] !== undefined) button.createSpan({ cls: "moxu-count", text: counts[meta.id]!, attr: { "aria-hidden": "true" } });
      button.addEventListener("click", () => {
        this.preserveCurrentScroll();
        this.clearNavigationReturn();
        this.referenceMentionReturn = undefined;
        this.threadSubview = meta.id;
        this.renderKeepingSegmentFocus(`.moxu-toolbar .moxu-segmented [data-subview="${meta.id}"]`);
      });
    }
    this.bindRoving(seg, "data-subview");
    this.renderToolbarDensityMenu(toolbar);

    if (this.threadSubview === "foreshadow") {
      const views = toolbar.createDiv({ cls: "moxu-segmented moxu-segmented-small", attr: { role: "group", "aria-label": "伏笔视图" } });
      for (const [value, label] of [["board", "看板"], ["list", "列表"]] as const) {
        const active = this.threadView === value;
        views.createEl("button", {
          cls: `moxu-segment ${active ? "is-active" : ""}`,
          text: label,
          attr: { "aria-pressed": active ? "true" : "false", "data-thread-view": value },
        }).addEventListener("click", () => {
          this.threadView = value;
          this.renderKeepingSegmentFocus(`.moxu-toolbar [data-thread-view="${value}"]`);
        });
      }
      const filter = toolbar.createEl("select", { cls: "moxu-select", attr: { "aria-label": "伏笔筛选" } });
      filter.createEl("option", { text: "全部", value: "all", attr: this.threadFilter === "all" ? { selected: "" } : {} });
      filter.createEl("option", { text: "只看逾期", value: "overdue", attr: this.threadFilter === "overdue" ? { selected: "" } : {} });
      filter.addEventListener("change", () => { this.threadFilter = filter.value === "overdue" ? "overdue" : "all"; this.render(); });
      const add = toolbar.createEl("button", { cls: "mod-cta", text: "新建伏笔" });
      add.prepend(icon("plus", 14));
      add.addEventListener("click", () => void this.plugin.createForeshadow());
    } else if (this.threadSubview === "changes") {
      const add = toolbar.createEl("button", { cls: "mod-cta", text: "新建人物变化" });
      add.prepend(icon("plus", 14));
      add.addEventListener("click", () => void this.plugin.createChange());
    } else {
      toolbar.createEl("button", { cls: "moxu-button moxu-reorder-trigger", text: "整理顺序" })
        .addEventListener("click", () => void this.plugin.openReorder());
    }

    if (this.threadSubview === "foreshadow") {
      if (!snapshot.threads.length) {
        this.emptyState(parent, {
          title: "先埋一个钩子",
          description: "伏笔只需要一件事：你打算让读者先看到什么、后来又兑现什么。可以先只写一句计划。",
          primary: { label: "新建伏笔", onClick: () => void this.plugin.createForeshadow() },
          secondary: { label: "去写作页", onClick: () => { this.tab = "write"; this.tabTouched = true; this.render(); } },
          hint: "埋设与兑现章节来自笔记属性；逾期只是提醒，不会自动判定。",
        });
        return;
      }
      if (this.threadView === "board") this.renderThreadBoard(parent, snapshot.threads);
      else this.renderThreadList(parent, snapshot.threads);
      return;
    }
    if (this.threadSubview === "changes") {
      this.renderChangesBody(parent, chapters);
      return;
    }
    this.renderChecksBody(parent);
  }
  private renderThreadBoard(parent: HTMLElement, threads: ForeshadowRecord[]) {
    const chapters = sortChapters(this.plugin.snapshot?.chapters ?? []);
    const columns = buildThreadBoard(threads, chapters, dateKey(new Date()), this.threadFilter);
    if (!columns.some((column) => column.cards.length)) {
      this.emptyState(parent, "没有符合条件的伏笔", this.threadFilter === "overdue" ? "当前没有逾期伏笔；切回“全部”查看。" : "新建一条伏笔后再拖拽调整状态。");
      return;
    }
    const board = parent.createDiv({ cls: "moxu-thread-board" });
    for (const column of columns) {
      const col = board.createDiv({ cls: `moxu-thread-column column-${column.status}` });
      const head = col.createDiv({ cls: "moxu-thread-column-head" });
      head.createSpan({ cls: "moxu-thread-column-title", text: column.label });
      head.createSpan({ cls: "moxu-count", text: String(column.cards.length) });
      if (column.status === "open" && column.overdueCount > 0) {
        head.createSpan({ cls: "moxu-thread-overdue-count", text: `逾期 ${column.overdueCount}` });
      }
      const body = col.createDiv({ cls: "moxu-thread-column-body", attr: { role: "list" } });
      col.addEventListener("dragover", (event) => {
        if (!this.draggingThreadPath) return;
        event.preventDefault();
        col.addClass("is-drop-target");
      });
      col.addEventListener("dragleave", () => col.removeClass("is-drop-target"));
      col.addEventListener("drop", (event) => {
        event.preventDefault();
        col.removeClass("is-drop-target");
        const dragged = threads.find((thread) => thread.path === this.draggingThreadPath);
        this.draggingThreadPath = undefined;
        if (dragged) this.confirmThreadMove(dragged, column.status);
      });
      if (!column.cards.length) body.createEl("p", { cls: "moxu-muted moxu-thread-column-empty", text: "拖动卡片到这里" });
      // T-04/M27：每列默认最多 8 张卡，超出通过“查看全部 N”一次点击展开。
      const expanded = this.threadBoardExpanded.has(column.status);
      const shownCards = expanded ? column.cards : column.cards.slice(0, 8);
      for (const cardView of shownCards) {
        const thread = cardView.thread;
        const card = body.createEl("article", {
          cls: `moxu-thread-card thread-${column.status}`,
          attr: { role: "listitem", tabindex: "0", draggable: "true", "data-density": this.renderedDensity },
        });
        card.addEventListener("dragstart", (event) => {
          this.draggingThreadPath = thread.path;
          card.addClass("is-dragging");
          event.dataTransfer?.setData("text/plain", thread.path);
          if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
        });
        card.addEventListener("dragend", () => {
          this.draggingThreadPath = undefined;
          card.removeClass("is-dragging");
          this.contentEl.querySelectorAll(".moxu-thread-column.is-drop-target").forEach((node) => node.removeClass("is-drop-target"));
        });
        const title = card.createEl("button", { cls: "moxu-link moxu-thread-card-title", text: thread.title });
        title.addEventListener("click", () => this.plugin.editThread(thread));
        const meta = card.createDiv({ cls: "moxu-thread-card-meta" });
        meta.createSpan({ text: `埋设 ${cardView.plantTitle ?? "未指定"}` });
        if (thread.deadline) meta.createSpan({ text: `计划兑现 ${thread.deadline}` });
        if (cardView.overdueDays !== undefined) {
          meta.createSpan({ cls: "moxu-thread-overdue", text: `逾期 ${cardView.overdueDays} 天` });
        }
        // 键盘替代：聚焦卡片后 Shift+←/→ 打开“移到哪一列”菜单。
        card.addEventListener("keydown", (event) => {
          if (!event.shiftKey || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
          event.preventDefault();
          const menu = new Menu();
          for (const status of ["open", "paid", "abandoned"] as BoardStatus[]) {
            menu.addItem((item) => item.setTitle(`移到「${THREAD_LABELS[status]}」`).setChecked(status === column.status)
              .onClick(() => this.confirmThreadMove(thread, status)));
          }
          const rect = card.getBoundingClientRect();
          menu.showAtMouseEvent(new MouseEvent("click", { clientX: rect.left + 12, clientY: rect.top + 12 }));
        });
      }
      if (column.cards.length > 8 && !expanded) {
        body.createEl("button", {
          cls: "moxu-link moxu-thread-column-more",
          text: `查看全部 ${column.cards.length}`,
          attr: { "aria-label": `${column.label} 共 ${column.cards.length} 条，查看全部` },
        }).addEventListener("click", () => {
          this.threadBoardExpanded.add(column.status);
          this.render();
        });
      }
    }
  }

  private confirmThreadMove(thread: ForeshadowRecord, status: BoardStatus) {
    const current = canonicalForeshadowStatus(thread.status) ?? "open";
    if (current === status) return;
    const notes = statusChangeNotes(thread, status);
    const message = `将「${thread.title}」从「${THREAD_LABELS[current]}」改为「${THREAD_LABELS[status]}」。此操作只改 status，不改正文。${notes.length ? `\n\n${notes.join("；")}。` : ""}`;
    new ConfirmModal(this.app, "移动伏笔", message, "确认移动", async () => {
      await this.plugin.updateThread(thread, "status", status);
    }).open();
  }

  private renderThreadList(parent: HTMLElement, threads: ForeshadowRecord[]) {
    const chapters = sortChapters(this.plugin.snapshot?.chapters ?? []);
    const columns = buildThreadBoard(threads, chapters, dateKey(new Date()), this.threadFilter);
    const ordered = columns.flatMap((column) => column.cards);
    if (!ordered.length) {
      this.emptyState(parent, "没有符合条件的伏笔", this.threadFilter === "overdue" ? "当前没有逾期伏笔；切回“全部”查看。" : "新建一条伏笔后再查看。");
      return;
    }
    const list = parent.createDiv({ cls: "moxu-thread-list" });
    for (const cardView of ordered) {
      const thread = cardView.thread;
      const status = canonicalForeshadowStatus(thread.status) ?? "open";
      const card = list.createEl("article", { cls: `moxu-thread thread-${status}` });
      const head = card.createDiv({ cls: "moxu-thread-head" });
      const title = head.createEl("button", { cls: "moxu-link moxu-thread-title", text: thread.title });
      title.addEventListener("click", () => this.plugin.editThread(thread));
      const editProps = head.createEl("button", { cls: "moxu-link moxu-thread-props", text: "属性" });
      editProps.addEventListener("click", () => this.plugin.editThread(thread));
      const statusButton = head.createEl("button", { cls: `moxu-status status-${status}`, text: THREAD_LABELS[status] ?? status });
      statusButton.addEventListener("click", () => {
        const menu = new Menu();
        for (const value of canonicalStatusValues(this.plugin.knowledgeVocabulary, "foreshadow")) menu.addItem((item) => item.setTitle(THREAD_LABELS[value] ?? value).onClick(() => this.run(() => this.plugin.updateThread(thread, "status", value))));
        menu.showAtMouseEvent(new MouseEvent("click", { clientX: statusButton.getBoundingClientRect().left, clientY: statusButton.getBoundingClientRect().bottom }));
      });
      if (thread.summary) card.createEl("p", { cls: "moxu-thread-summary", text: thread.summary });
      if (cardView.overdueDays !== undefined) {
        card.createEl("p", { cls: "moxu-thread-overdue", text: `已逾期 ${cardView.overdueDays} 天；阈值只是提醒，不代表必须回收。` });
      }
      const chain = card.createDiv({ cls: "moxu-thread-chain" });
      this.chapterLink(chain, "埋设", thread.planted, thread, "planted");
      chain.append(icon("arrow", 14));
      this.chapterLink(chain, "兑现", thread.payoff, thread, "payoff");
      if (thread.deadline) chain.createSpan({ cls: "moxu-muted", text: `计划：${thread.deadline}` });
    }
  }

  /** 作品页：进度独有指标 + 7 个默认折叠区；折叠内容首次展开才构建。 */
  private renderProject(parent: HTMLElement, chapters: ChapterRecord[]) {
    const snapshot = this.plugin.snapshot!;
    const project = this.plugin.currentProject!;
    const book = projectProgress(chapters, project);
    const quota = projectDailyQuota(chapters, project, dateKey(new Date()));
    const behind = domainBehindDays(this.plugin.recentWriting(project.path, 7).slice(0, -1), project.dailyGoal);
    const toolbar = parent.createDiv({ cls: "moxu-toolbar" });
    toolbar.createEl("h2", { cls: "moxu-toolbar-title", text: "作品" });
    // J-01：工具栏只保留单一「作品设置」入口；密度进视图菜单。
    toolbar.createEl("button", { cls: "moxu-button", text: "作品设置" }).addEventListener("click", () => void this.plugin.editProject(project));
    this.renderToolbarDensityMenu(toolbar);

    const wrap = parent.createDiv({ cls: "moxu-project" });
    const main = wrap.createDiv({ cls: "moxu-project-main", attr: { "data-list": "project-sections" } });

    // J-02/J-03/J-04/J-05：只展示作品页独有指标，不重复页头的全书/今日/本次与第二条进度条。
    const progress = main.createEl("section", { cls: "moxu-panel moxu-project-progress-panel" });
    const head = progress.createDiv({ cls: "moxu-panel-head" });
    head.createEl("h3", { text: "进度与目标" });
    head.createSpan({ cls: "moxu-context-note", text: "只读：全部来自作品索引与章节属性" });

    const plannedLine = progress.createEl("p", { cls: "moxu-project-progress-line" });
    plannedLine.createSpan({ text: `计划合计 ${book.planned.toLocaleString()} 字` });
    if (quota.deadline) {
      plannedLine.createSpan({ text: ` · 截止 ${quota.deadline}` });
      if (quota.overdueDays) plannedLine.createSpan({ text: ` · 剩余 0 天` });
      else if (quota.daysLeft !== undefined) plannedLine.createSpan({ text: ` · 剩余 ${quota.daysLeft} 天` });
    }
    if (book.unplannedChapters) plannedLine.createSpan({ cls: "moxu-muted", text: ` · ${book.unplannedChapters} 章未设目标` });

    const remainingLine = progress.createEl("p", { cls: "moxu-project-progress-line moxu-project-remaining" });
    if (quota.status === "no-target") {
      const unset = remainingLine.createEl("button", { cls: "moxu-link", text: "未设全书目标，点此填写" });
      unset.addEventListener("click", () => void this.plugin.editProject(project));
    } else if (quota.status === "reached") {
      const text = (quota.targetExceeded ?? 0) > 0
        ? `已超出目标 ${(quota.targetExceeded ?? 0).toLocaleString()} 字`
        : "已达成全书目标";
      remainingLine.createSpan({ text });
    } else if (quota.status === "overdue") {
      const overdue = remainingLine.createSpan({
        text: `已逾期 ${quota.overdueDays ?? 0} 天 · 还需 ${(quota.targetRemaining ?? 0).toLocaleString()} 字`,
      });
      overdue.setAttribute("title", "截止日期已过；按作品索引的目标与章节实际计算，不显示负数配额。");
    } else {
      const remaining = quota.targetRemaining ?? 0;
      const hasQuota = quota.status === "active" && quota.dailyQuota !== undefined;
      const label = hasQuota
        ? `还需 ${remaining.toLocaleString()} 字 · 按截止日折算约 ${(quota.dailyQuota ?? 0).toLocaleString()} 字/天`
        : `还需 ${remaining.toLocaleString()} 字`;
      const node = remainingLine.createSpan({ text: label });
      const quotaTitle = hasQuota
        ? "全书剩余目标 ÷ 距截止日剩余天数，向上取整到百位；与每日目标无关，仅作截止日折算提示。"
        : "全书目标来自作品索引的 wordTarget；只读展示，不写入章节。";
      node.setAttribute("title", quotaTitle);
      remainingLine.setAttribute("title", quotaTitle);
      if (quota.status === "invalid-deadline") {
        remainingLine.createSpan({ cls: "moxu-soft-warning", text: " · 截止日无法解析" });
      }
    }
    if (behind > 0) {
      const line = progress.createEl("p", { cls: "moxu-project-behind" });
      const node = line.createSpan({ text: `近 6 天落后 ${behind} 天` });
      node.setAttribute("title", `按每日目标 ${Math.max(0, project.dailyGoal).toLocaleString()} 字，统计今日之前 6 个完整自然日的欠账并向上取整为天数；无记录日按 0 字计；只提示，不扣减任何数据。`);
    }
    const openProjectSection = (key: string): boolean => this.projectSectionOpen.has(`project:${key}`);
    const projectFold = (
      key: string,
      summaryText: string,
      className: string,
      build: (body: HTMLElement) => void,
      summaryCount?: string,
    ) => this.lazyDetails(main, {
      cls: `moxu-panel moxu-project-section moxu-fold ${className}`,
      open: openProjectSection(key),
      onToggle: (next) => {
        if (next) this.projectSectionOpen.add(`project:${key}`);
        else this.projectSectionOpen.delete(`project:${key}`);
      },
      summary: (summary) => {
        summary.addClass("moxu-panel-head");
        summary.createSpan({ cls: "moxu-fold-title", text: summaryText });
        if (summaryCount) summary.createSpan({ cls: "moxu-muted", text: summaryCount });
      },
      build,
    });

    // 1) 按卷小计：无卷时不渲染。
    const arcSubtotals = arcWordSubtotals(chapters, snapshot.arcs);
    if (arcSubtotals.length) {
      projectFold("arcs", PROJECT_FOLD_SUMMARIES[0], "moxu-project-arcs", (body) => {
        const list = body.createDiv({ cls: "moxu-project-arc-list" });
        for (const row of arcSubtotals) {
          const line = list.createDiv({ cls: "moxu-project-arc-row", attr: { "data-density": this.renderedDensity } });
          line.createSpan({ text: row.arcTitle });
          line.createSpan({ cls: "moxu-muted", text: `${row.chapterCount} 章 · ${row.actual.toLocaleString()} / ${row.planned > 0 ? row.planned.toLocaleString() : "未设目标"} 字${row.unplannedChapters ? ` · ${row.unplannedChapters} 章未设目标` : ""}` });
        }
      }, `${arcSubtotals.length} 卷`);
    }

    // 2) 写作历史（最近 30 天）：summary 只写范围，展开才构建热力图与统计。
    projectFold("history", PROJECT_FOLD_SUMMARIES[1], "moxu-writing-history", (body) => {
      this.renderWritingHistory(body, project);
    });

    // 3) 统计：选区行 / 独有 chips / 状态分布 / 每章表 / 出场表链接；默认不构建。
    projectFold("stats", PROJECT_FOLD_SUMMARIES[2], "moxu-project-stats", (body) => {
      const active = this.currentChapter(chapters);
      const selectionWords = this.selectionWords();
      body.createEl("p", {
        cls: "moxu-muted moxu-stats-selection",
        text: active
          ? `选区字数：${selectionWords > 0 ? `${selectionWords.toLocaleString()} 字（当前选区）` : "未选择"} / 全章 ${active.wordCount.toLocaleString()} 字`
          : "还没有章节可比对选区字数。",
      });
      if (!chapters.length) {
        this.emptyState(body, {
          title: "还没有可统计的章节",
          description: "统计只汇总已有章节的字数、对话与出场；先写一章，数据会随保存自动更新。",
          primary: { label: "新建章节", onClick: () => void this.plugin.createChapter() },
        });
        return;
      }
      const characters = snapshot.entities.filter((entity) => entity.kind === "character");
      const data = projectStats(chapters, characters, snapshot.arcs, this.plugin.settings.countMode);
      // J-09：chips 只保留统计视图独有指标，不再重复实际字数/计划合计/章数。
      const summary = body.createDiv({ cls: "moxu-stats-chips" });
      for (const [label, value] of [
        ["对话占比", `${Math.round(data.dialogueRatio * 100)}%`],
        ["阅读时长", `约 ${data.readingMinutes} 分钟`],
      ] as const) summary.createSpan({ cls: "moxu-chip is-static", text: `${label} ${value}` });
      const statusDist = body.createDiv({ cls: "moxu-status-dist" });
      const statusTotal = Math.max(1, data.statusDistribution.reduce((sum, item) => sum + item.count, 0));
      for (const item of data.statusDistribution) {
        const row = statusDist.createDiv({ cls: "moxu-status-dist-row", attr: { "data-density": this.renderedDensity } });
        row.createSpan({ cls: "moxu-status-dist-label", text: item.label });
        const track = row.createDiv({ cls: "moxu-status-dist-track", attr: { role: "img", "aria-label": `${item.label} ${item.count} 章` } });
        track.createSpan({ cls: "moxu-status-dist-fill" }).style.width = `${Math.round(item.count / statusTotal * 100)}%`;
        row.createSpan({ cls: "moxu-status-dist-count", text: String(item.count) });
      }
      if (data.chapters.length) {
        const tableWrap = body.createDiv({ cls: "moxu-stats-table-wrap", attr: { tabindex: "0", role: "region", "aria-label": "每章统计，可横向滚动" } });
        const table = tableWrap.createEl("table", { cls: "moxu-stats-table" });
        const header = table.createEl("thead").createEl("tr");
        for (const label of ["章节", "实际", "计划", "差", "对话占比", "阅读"]) header.createEl("th", { text: label, attr: { scope: "col" } });
        const tbody = table.createEl("tbody");
        // H2：统计表按需展开后再虚拟化，只挂载可见章节行。
        const statsList = new VirtualList<(typeof data.chapters)[number]>({
          container: tbody,
          items: data.chapters,
          keyOf: (row) => row.path,
          render: (row) => {
            const tr = document.createElement("tr");
            tr.createEl("td", { text: row.title });
            tr.createEl("td", { text: row.wordCount.toLocaleString() });
            tr.createEl("td", { text: row.plannedWordCount !== undefined ? row.plannedWordCount.toLocaleString() : "—" });
            tr.createEl("td", { text: row.difference !== undefined ? `${row.difference > 0 ? "+" : ""}${row.difference.toLocaleString()}` : "—" });
            tr.createEl("td", { text: `${Math.round(row.dialogueRatio * 100)}%` });
            tr.createEl("td", { text: `${row.readingMinutes} 分钟` });
            return tr;
          },
          rowHeight: densityRowHeight(this.renderedDensity ?? "standard"),
          maxMounted: 24,
          fallbackRows: 24,
          overscan: 4,
          scroller: () => tableWrap,
          spacer: {
            create: (height, edge) => {
              const tr = document.createElement("tr");
              tr.setAttribute("aria-hidden", "true");
              tr.setAttribute("data-virtual-spacer", edge);
              const td = tr.createEl("td", { attr: { colspan: "6" } });
              td.style.height = `${height}px`;
              td.style.padding = "0";
              td.style.border = "0";
              return tr;
            },
          },
        });
        this.registerVirtualList(statsList);
      }
      // J-11：不再重复人物出场矩阵，只保留一次点击的入口。
      if (characters.length && chapters.length) {
        body.createEl("button", { cls: "moxu-link moxu-stats-cast-link", text: "在设定·出场表查看" }).addEventListener("click", () => {
          this.tab = "bible";
          this.bibleSubview = "cast";
          this.bibleKind = "character";
          this.tabTouched = true;
          this.render();
        });
      }
    });

    // 4) 新建模板：默认折叠，空模板提示只在展开内出现。
    projectFold("templates", PROJECT_FOLD_SUMMARIES[3], "moxu-project-templates", (body) => {
      body.createEl("p", { cls: "moxu-muted", text: "只影响新建，不改已有文件；模板只允许 schema 内字段，未知字段会被忽略。" });
      if (TEMPLATE_KINDS.every((kind) => !this.plugin.settings.templates[kind])) {
        const empty = body.createDiv({ cls: "moxu-banner is-info", attr: { role: "status" } });
        empty.createEl("p", { text: "还没有自定义模板。模板只影响新建文件，不改变已有笔记。" });
        const actions = empty.createDiv({ cls: "moxu-inline-actions" });
        actions.createEl("button", { cls: "moxu-button", text: "了解字段说明" }).addEventListener("click", () => {
          new InfoModal(this.app, "模板字段说明", [
            "每行一个 YAML 字段，例如 status: draft 或 characters: [\"[[林澈]]\"]。",
            "只允许该类型 schema 内字段；type/title/order 由新建流程决定，模板不能覆盖。",
            "未知字段在新建预览中列出并忽略，不写入 YAML。",
            "空模板等于默认 schema，不产生空字段。",
          ]).open();
        });
      }
      const templateList = body.createDiv({ cls: "moxu-template-list" });
      for (const kind of TEMPLATE_KINDS) {
        const preview = this.plugin.templatePreview(kind);
        const row = templateList.createDiv({ cls: "moxu-template-row", attr: { "data-template-kind": kind, "data-density": this.renderedDensity } });
        const info = row.createDiv({ cls: "moxu-template-info" });
        info.createSpan({ cls: "moxu-template-kind", text: TEMPLATE_LABELS[kind] });
        info.createSpan({
          cls: "moxu-muted",
          text: preview.empty ? "未设置模板（使用默认字段）"
            : preview.error ? `模板无法解析：${preview.error}`
              : `${preview.fields.length} 个字段${preview.ignoredKeys.length ? ` · 忽略 ${preview.ignoredKeys.length} 个未知字段` : ""}`,
        });
        const actions = row.createDiv({ cls: "moxu-template-actions" });
        actions.createEl("button", { cls: "moxu-link", text: preview.empty ? "设置" : "编辑" }).addEventListener("click", () => {
          new TextPromptModal(
            this.app,
            `编辑${TEMPLATE_LABELS[kind]}模板`,
            "每行一个 YAML 字段，例如：status: draft",
            this.plugin.settings.templates[kind] ?? "",
            async (value) => { await this.plugin.saveTemplate(kind, value); this.render(); },
            true,
            () => this.plugin.promptPreviewFor(kind),
          ).open();
        });
        if (!preview.empty) {
          actions.createEl("button", { cls: "moxu-link", text: "恢复默认" }).addEventListener("click", () => {
            new ConfirmModal(this.app, `恢复${TEMPLATE_LABELS[kind]}默认模板`, "只清除 data.json 中的模板文本，不改任何笔记。", "恢复默认", async () => {
              await this.plugin.saveTemplate(kind, "");
              this.render();
            }).open();
          });
        }
      }
      body.createEl("p", { cls: "moxu-muted", text: "模板只允许 schema 内字段；未知字段会在新建预览中列出并忽略，不会被写入 YAML。" });
    });

    // 5) 作品维护（Bases）：低频维护动作。
    projectFold("maintenance", PROJECT_FOLD_SUMMARIES[4], "moxu-project-bases", (body) => {
      body.createEl("p", { cls: "moxu-muted", text: "生成或更新作品内的章节、人物、伏笔与人物变化总览。只写 .base 文件与说明，不改笔记属性。" });
      body.createEl("button", { cls: "moxu-button", text: "生成或更新 Bases" }).addEventListener("click", () => void this.plugin.generateBases());
    });

    // 6) 高级（知识库）：未展开不扫描、不构建指标与列表。
    if (this.projectAdvancedOpen) this.projectSectionOpen.add("project:advanced");
    projectFold("advanced", PROJECT_FOLD_SUMMARIES[5], "moxu-project-advanced", (body) => {
      body.createEl("p", { cls: "moxu-muted", text: "低频只读工具：扫描、重建索引、生成 Agent 契约。派生数据都在 _moxu 下，可删除重建；不会自动搬运或改写你的笔记。" });
      this.renderKnowledge(body);
    });

    // 7) 口径说明：原 5 条口径 + 页脚口径 + 设置入口；不再出现“更多设置…”。
    projectFold("notes", PROJECT_FOLD_SUMMARIES[6], "moxu-project-notes-fold", (body) => {
      const list = body.createEl("ul", { cls: "moxu-project-notes" });
      for (const text of [
        "目标只来自作品索引与章节属性，界面不自己记目标。",
        "今日字数只统计本机记录；换设备不会合并。",
        "对话占比按中文引号内字数 ÷ 正文字数，代码块不计。",
        "阅读时长按 300 字/分钟估算。",
        "出场只认章节 characters、pov 与正文已解析链接。",
        "文件即真相：计划与事实分开保存，正文不被改写；只提醒，不自动改稿。",
        "书籍、知识库派生数据可删除重建；不会上传或同步到网络。",
      ]) list.createEl("li", { text });
      const settingsCard = body.createDiv({ cls: "moxu-project-settings" });
      settingsCard.createEl("h4", { text: "设置" });
      const followRow = settingsCard.createDiv({ cls: "moxu-switch-row" });
      const followLabel = followRow.createEl("label", { cls: "moxu-switch-label" });
      followLabel.createSpan({ cls: "moxu-switch-title", text: "跟随当前笔记" });
      const follow = followLabel.createEl("input", { attr: { type: "checkbox", role: "switch", "aria-label": "跟随当前笔记所在作品" } });
      follow.checked = this.plugin.settings.followActiveNote;
      follow.addEventListener("change", () => {
        void this.plugin.setFollowActiveNote(follow.checked).then(() => this.render());
      });
      settingsCard.createEl("button", { cls: "moxu-button", text: "插件设置" }).addEventListener("click", () => {
        const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
        setting?.open();
        setting?.openTabById("moxu-writing");
      });
      settingsCard.createEl("button", { cls: "moxu-link", text: "了解数据格式" }).addEventListener("click", () => {
        new InfoModal(this.app, "数据格式与口径", [
          "作品索引：type: project，含标题、正文文件夹、每日目标、全书目标与截止日期。",
          "每日目标与截止日折算互相独立：页头显示「今日 X / Y」，作品页显示还需与按截止日折算。",
          "章节：type: chapter；计划字段 outline / goal / conflict / outcome / information / hook，事实字段 summary。",
          "所有统计与派生数据都由笔记生成，可删除重建；不写回正文。",
        ]).open();
      });
    });
  }

  private renderKnowledge(parent: HTMLElement) {
    const result = this.plugin.knowledgeResult;
    const toolbar = parent.createDiv({ cls: "moxu-toolbar" });
    toolbar.createEl("h2", { cls: "moxu-toolbar-title", text: "素材有归宿，标记可追溯" });
    const scan = toolbar.createEl("button", { cls: "moxu-button", text: result ? "重新扫描" : "扫描知识库" });
    scan.prepend(icon("knowledge", 14));
    scan.addEventListener("click", () => void this.plugin.scanKnowledge().catch((error) => new Notice(String(error))));
    if (!result) {
      this.emptyState(parent, "先做一次只读扫描", "不会移动、改名或给旧稿写入属性。扫描会识别中英文既有字段、目录、链接与附件；判不了的条目留在待分流。");
      return;
    }
    const m = result.metrics;
    const metrics = parent.createDiv({ cls: "moxu-knowledge-metrics" });
    const items: Array<[string, number | string]> = [
      ["活动条目", m.active], ["待分流", m.needsReview], ["归宿覆盖", `${m.destinationCoverage}%`],
      ["孤儿", m.orphans], ["未解析链接", m.unresolvedLinks], ["词表/权限", m.vocabularyViolations],
      ["重名/别名", `${m.duplicateBasenames}/${m.aliasConflicts}`], ["属性类型", m.propertyTypeErrors],
      ["收件箱超期", m.inboxOverdue ?? 0],
    ];
    for (const [label, value] of items) {
      const card = metrics.createDiv({ cls: "moxu-knowledge-metric" });
      card.createEl("strong", { text: String(value) });
      card.createSpan({ text: label });
    }
    if (this.plugin.knowledgeWarning || result.limits.reasons.length) {
      const warning = parent.createDiv({ cls: "moxu-knowledge-warning" });
      warning.createEl("p", { text: [
        this.plugin.knowledgeWarning,
        !result.limits.contextEnabled ? "已达到 5,000 文件或 20 MB 阈值：停止生成全量章节上下文；请使用作品/知识域分片索引。" : "",
        result.limits.externalSearchRecommended ? "超过 20,000 文件：建议改用 Obsidian 搜索或外部只读检索；墨序不引入网络或向量服务。" : "",
      ].filter(Boolean).join("\n") });
    }
    const actions = parent.createDiv({ cls: "moxu-knowledge-actions" });
    const rebuild = actions.createEl("button", { cls: "moxu-button", text: "重建索引与标记" });
    rebuild.addEventListener("click", () => this.run(async () => { await this.plugin.rebuildKnowledge(); await this.refresh(); }));
    const context = actions.createEl("button", { cls: "moxu-button", text: "生成章节上下文包" });
    context.addEventListener("click", () => this.run(() => this.plugin.generateKnowledgeContext()));
    const agents = actions.createEl("button", { cls: "moxu-button", text: "生成 Agent 契约" });
    agents.addEventListener("click", () => this.run(() => this.plugin.generateKnowledgeAgents()));
    const traeRule = actions.createEl("button", { cls: "moxu-button", text: "安装 Trae 规则" });
    traeRule.addEventListener("click", () => this.run(() => this.plugin.installKnowledgeTraeRule()));
    const editRules = actions.createEl("button", { cls: "moxu-button", text: "编辑规则并预览" });
    editRules.addEventListener("click", () => this.run(() => this.plugin.editKnowledgeRules()));
    const rollback = actions.createEl("button", { cls: "moxu-button", text: "回退上一版规则" });
    rollback.addEventListener("click", () => this.run(() => this.plugin.rollbackKnowledgeRules()));
    const clearMarks = actions.createEl("button", { cls: "moxu-button", text: "清空派生标记" });
    clearMarks.addEventListener("click", () => this.run(async () => { await this.plugin.clearKnowledgeMarks(); await this.refresh(); }));
    const list = parent.createDiv({ cls: "moxu-knowledge-list" });
    const notes = result.notes
      .filter((note) => note.state !== "excluded")
      .map((note, index) => ({ note, index }))
      .sort((a, b) => Number(b.note.state === "needs-review") - Number(a.note.state === "needs-review") || a.index - b.index)
      .slice(0, 200)
      .map(({ note }) => note);
    for (const note of notes) {
      const card = list.createEl("article", { cls: `moxu-knowledge-note state-${note.state}` });
      const head = card.createDiv({ cls: "moxu-knowledge-note-head" });
      const open = head.createEl("button", { cls: "moxu-link moxu-knowledge-title", text: note.path.split("/").pop() ?? note.path });
      open.addEventListener("click", () => void this.plugin.openNote(note.path));
      head.createSpan({ cls: "moxu-knowledge-state", text: note.state });
      head.createSpan({ cls: "moxu-muted", text: note.kind });
      if (note.inboxAgeDays !== undefined && note.inboxAgeDays >= 7) head.createSpan({ cls: "moxu-knowledge-state is-overdue", text: `收件箱 ${note.inboxAgeDays} 天` });
      if (note.summary) card.createEl("p", { cls: "moxu-knowledge-summary", text: note.summary });
      const meta = card.createDiv({ cls: "moxu-knowledge-meta" });
      meta.createEl("code", { text: note.path });
      if (note.target) meta.createSpan({ text: `建议 → ${note.target}` });
      if (note.ruleId) meta.createSpan({ text: `${note.ruleId}@v${note.ruleVersion} · ${Math.round((note.confidence ?? 0) * 100)}%` });
      if (note.reasons.length) meta.createSpan({ text: note.reasons.join(", ") });
      if (note.propertyIssues?.length) {
        const issues = card.createDiv({ cls: "moxu-knowledge-issues" });
        for (const issue of note.propertyIssues.slice(0, 3)) issues.createEl("p", { text: issue });
      }
      const buttons = card.createDiv({ cls: "moxu-knowledge-note-actions" });
      if (note.target && !note.reasons.includes("rule-conflict") && !note.moveBlocked) {
        const accept = buttons.createEl("button", { cls: "moxu-button mod-cta", text: "预览并移动" });
        accept.addEventListener("click", () => void this.plugin.acceptKnowledgeDestination(note.path).catch((error) => new Notice(String(error), 9000)));
      } else if (note.state === "needs-review" || note.state === "filed") {
        const choose = buttons.createEl("button", { cls: "moxu-button", text: "手动选目录" });
        choose.addEventListener("click", () => void this.plugin.chooseKnowledgeDestination(note.path).catch((error) => new Notice(String(error), 9000)));
      }
      if (note.state !== "ignored" && note.state !== "archived") {
        const dismiss = buttons.createEl("button", { cls: "moxu-button", text: "忽略建议" });
        dismiss.addEventListener("click", () => void this.plugin.reviewKnowledge(note.path, "dismiss").catch((error) => new Notice(String(error))));
        const archive = buttons.createEl("button", { cls: "moxu-button", text: "归档" });
        archive.addEventListener("click", () => void this.plugin.archiveKnowledge(note.path).catch((error) => new Notice(String(error))));
      }
      if (note.ruleId && !note.ruleId.startsWith("builtin:") && !note.reasons.includes("mark-revoked")) {
        const revoke = buttons.createEl("button", {
          cls: "moxu-button",
          text: note.ruleId === "author:route" ? "撤销归属决定" : "撤销规则标记",
        });
        revoke.addEventListener("click", () => void this.plugin.reviewKnowledge(note.path, "revoke-mark").catch((error) => new Notice(String(error))));
      }
      if (note.state === "ignored" || note.state === "archived" || note.reasons.includes("mark-revoked")) {
        const restore = buttons.createEl("button", { cls: "moxu-button", text: "恢复待分流" });
        restore.addEventListener("click", () => void this.plugin.reviewKnowledge(note.path, "restore").catch((error) => new Notice(String(error))));
      }
    }
    if (!notes.length) this.emptyState(parent, "没有活动条目", "新建或收藏笔记后重新扫描；模板、归档和 _moxu 派生物不参与覆盖率。");
  }

  private chapterLink(parent: HTMLElement, label: string, path: string | undefined, thread: ForeshadowRecord, key: "planted" | "payoff") {
    const group = parent.createDiv({ cls: "moxu-thread-node" });
    group.createSpan({ text: label });
    const resolved = !!path && !path.startsWith("missing:") && !path.startsWith("ambiguous:");
    const button = group.createEl("button", { cls: resolved ? "moxu-link" : "moxu-muted moxu-link", text: path ? this.plugin.repo.displayTitle(path) : "选择章节" });
    button.addEventListener("click", () => void this.plugin.linkThreadChapter(thread.path, key, path, thread.mtime));
  }

  private issues(): ContinuityIssue[] {
    const snapshot = this.plugin.snapshot;
    if (!snapshot) return [];
    const unresolved: Record<string, string[]> = {};
    for (const c of snapshot.chapters) unresolved[c.path] = c.unresolvedLinks ?? [];
    return [
      ...analyzeContinuity(snapshot.chapters, snapshot.threads, unresolved, this.plugin.settings.overdueThreshold),
      ...analyzeChangeContinuity(snapshot.changes, snapshot.chapters),
    ];
  }

  private renderChecksBody(parent: HTMLElement) {
    const issues = this.issues();
    if (this.plugin.snapshot!.invalid.length) {
      for (const invalid of this.plugin.snapshot!.invalid) {
        issues.push({ code: "invalid-yaml", severity: "warning", path: invalid.path, message: invalid.message });
      }
    }
    // 核对控制器会清空自己的父容器；用独立宿主保留顶部工具栏与分段子视图入口。
    const host = parent.createDiv({ cls: "moxu-checks-host" });
    this.checks.render(host, this.plugin.snapshot!, issues, this.currentChapter(this.latestChapters()), {
      prepareNavigationReturn: (path, focus) => {
        this.beginNavigationReturn(path, focus);
        if (this.navigationReturn?.key === "main:threads:checks") {
          this.navigationReturn.signature = this.checks.navigationSignature();
        }
      },
      openChapter: (path, line, safe) => {
        if (safe || line === undefined) void this.plugin.openChapter(path);
        else void this.plugin.openChapterAtLine(path, line);
      },
      openNote: (path) => void this.plugin.openNote(path),
      editChange: (path) => {
        const change = this.plugin.snapshot?.changes.find((item) => item.path === path);
        if (change) this.plugin.editChange(change);
      },
      reloadIssues: () => this.issues(),
      goPlan: () => { this.tab = "plan"; this.render(); },
      requestViewRender: () => this.render(),
    });
  }

  private emptyState(parent: HTMLElement, spec: EmptySpec | string, description?: string) {
    const resolved: EmptySpec = typeof spec === "string" ? { title: spec, description: description ?? "" } : spec;
    const empty = parent.createDiv({ cls: "moxu-empty moxu-empty-guided", attr: { "aria-live": "polite" } });
    empty.createEl("h3", { text: resolved.title });
    empty.createEl("p", { text: resolved.description });
    if (resolved.primary || resolved.secondary) {
      const actions = empty.createDiv({ cls: "moxu-empty-actions" });
      if (resolved.primary) {
        actions.createEl("button", { cls: "mod-cta moxu-primary", text: resolved.primary.label })
          .addEventListener("click", resolved.primary.onClick);
      }
      if (resolved.secondary) {
        actions.createEl("button", { cls: "moxu-secondary", text: resolved.secondary.label })
          .addEventListener("click", resolved.secondary.onClick);
      }
    }
    if (resolved.hint) empty.createEl("p", { cls: "moxu-empty-hint", text: resolved.hint });
  }
  private markActiveChapter(path: string) {
    this.contentEl.querySelectorAll(".moxu-chapter, .moxu-outline-row").forEach((el) => {
      el.toggleClass("is-active", el.getAttribute("data-path") === path || (el instanceof HTMLElement && el.dataset.path === path));
    });
  }

  async selectChapter(path: string) {
    if (!this.validChapterPath(path)) {
      this.reportMissingChapter();
      return;
    }
    this.focusChapterPath = path;
    if (this.tab === "write") this.render();
    else this.markActiveChapter(path);
  }

  showWriteTab() {
    this.tab = "write";
    this.tabTouched = true;
    this.render();
  }

  focusChapter(path: string) {
    if (!this.validChapterPath(path)) {
      this.reportMissingChapter();
      return;
    }
    this.focusChapterPath = path;
    this.tabTouched = true;
    this.render();
  }

  override async onClose() {
    this.sidebarObserver?.disconnect();
    this.sidebarObserver = undefined;
    if (typeof document !== "undefined") {
      document.querySelectorAll(".moxu-lookup-preview").forEach((node) => node.remove());
    }
    if (this.lookupTimer) clearTimeout(this.lookupTimer);
    this.closed = true;
    this.cursorFocusGeneration++;
    this.navigationGeneration++;
    this.projectGeneration++;
    this.unregisterWords?.();
    clearTimeout(this.refreshTimer);
    this.resizeObserver?.disconnect();
  }
}
