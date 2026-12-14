import { ItemView, Menu, Notice, TFile, WorkspaceLeaf, setTooltip } from "obsidian";
import type MoxuPlugin from "../../main";
import { analyzeContinuity, planReorder } from "../domain/continuity";
import { hasCompleteOrder, sortChapters } from "../domain/manuscript";
import { arcProgress, planningCompletion, planningContext, projectProgress, wordProgress } from "../domain/planning";
import { analyzeChangeContinuity, canonicalForeshadowStatus, changesForCharacter } from "../domain/changes";
import { canonicalStatusValues } from "../domain/property-schema";
import type { ChapterRecord, ContinuityIssue, EntityRecord, ForeshadowRecord, ProjectRecord } from "../domain/types";
import { isProofreadIssueIgnored, PROOFREAD_RULES, proofreadChapters, type ProofreadIssue } from "../domain/proofread";
import { findUnlinkedMentions, type MentionGroup } from "../domain/mentions";
import { buildThreadBoard, statusChangeNotes, type BoardStatus } from "../domain/thread-board";
import { dateKey, heatLevel } from "../domain/writing-history";
import { icon } from "./icons";
import { copyTextToClipboard } from "./draft-guard";
import {
  companionBack,
  companionPage,
  chapterBoundaryMessage,
  chapterNavigationTarget,
  resolveReorderDropFromChapters,
  resolveDisplayChapter,
  companionTabSelection,
  filterOutlineChapters,
  isImeComposing,
  resolveCompanionTab,
  resolveOutlineChapterPath,
  resolveToolTab,
  type ChapterDropEdge,
  type ChapterVersionSnapshot,
  type CompanionTab,
  type ToolTab,
} from "./interaction-model";
import { ConfirmModal, InfoModal } from "./modals";

export const VIEW_TYPE_MOXU = "moxu-writing-view";

type Tab = ToolTab;

const TAB_META: Record<Tab, { label: string; icon: string }> = {
  write: { label: "写作", icon: "pen" },
  chapters: { label: "章节", icon: "chapters" },
  outline: { label: "大纲", icon: "outline" },
  changes: { label: "变化", icon: "changes" },
  bible: { label: "设定", icon: "bible" },
  threads: { label: "伏笔", icon: "threads" },
  knowledge: { label: "知识", icon: "knowledge" },
  checks: { label: "核对", icon: "checks" },
};

const STATUS_LABELS: Record<string, string> = {
  outlined: "章纲", draft: "初稿", revising: "修订", final: "定稿", archived: "归档",
};

const THREAD_LABELS: Record<string, string> = {
  open: "未兑现", paid: "已兑现", abandoned: "已放弃",
};

/**
 * 「今日」字数的口径说明（Q3）：头部 tooltip 与写作量面板共用同一句。
 * 口径以“从启用统计起累计”为准，与“关闭重开仍保留当日数字”的验收一致。
 */
export const TODAY_STATS_NOTE = "本设备统计，从启用统计起累计；删除插件数据会归零。";

interface FocusSnapshot {
  className: string;
  start: number;
  end: number;
}

export class MoxuView extends ItemView {
  private tab: Tab = resolveToolTab(null);
  private companionTab: CompanionTab = resolveCompanionTab(null);
  private inlineEditingPath?: string;
  private companionTool?: ToolTab;
  private outlineChapterPath?: string;
  private outlineQuery = "";
  private outlineArcFilter = "";
  private chapterCompact = true;
  private chapterShowCraft = new Set<string>();
  private tabTouched = false;
  private compact = false;
  private filter = "";
  private lookup = "";
  private bibleFilter = "";
  private visibleLimit = 100;
  private busy = false;
  private project?: ProjectRecord;
  private changeCharacter?: string;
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
  private draggingPath?: string;
  /** 本次拖拽开始的毫秒时间戳；落点时用于识别“拖拽期间被外部修改”的章节。 */
  private dragStartedAt?: number;
  private draggingThreadPath?: string;
  private threadView: "board" | "list" = "board";
  private threadFilter: "all" | "overdue" = "all";
  private proofreadCache?: { signature: string; issues: ProofreadIssue[] };
  private mentionCache?: { signature: string; groups: MentionGroup[] };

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
          else this.focusChapterPath = this.validChapterPath(this.confirmedChapterPath);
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
  private lastRenderedTab?: Tab;
  private noteExcerpts = new Map<string, string>();
  private closed = false;
  private unregisterWords?: () => void;

  constructor(leaf: WorkspaceLeaf, private plugin: MoxuPlugin) {
    super(leaf);
  }

  override getViewType() { return VIEW_TYPE_MOXU; }
  override getDisplayText() { return "墨序写作台"; }
  override getIcon() { return "book-open"; }

  override async onOpen() {
    this.contentEl.addClass("moxu-view");
    this.contentEl.toggleClass("moxu-view-sidebar", this.isSidebarView());
    this.compact = this.contentEl.clientWidth > 0 && this.contentEl.clientWidth < 560;
    if (this.compact && this.isSidebarView()) this.companionTab = "write";
    this.register(this.plugin.onProjectChanged((reason) => {
      if (reason === "project-switch") {
        this.focusChapterPath = undefined;
        this.confirmedChapterPath = undefined;
        this.outlineChapterPath = undefined;
        this.reorderPreview = undefined;
        this.draggingPath = undefined;
        this.proofreadCache = undefined;
        this.mentionCache = undefined;
        this.navigationGeneration++;
        this.projectGeneration++;
        this.pendingNavigations = 0;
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
    this.registerEvent(this.app.vault.on("modify", (file) => {
      if (!(file instanceof TFile) || !this.isRelevant(file.path)) return;
      this.noteExcerpts.delete(file.path);
      // Never rebuild the sidebar on every keystroke in the chapter being written.
      if (file.path === this.app.workspace.getActiveFile()?.path || file.path === this.inlineEditingPath) return;
      this.scheduleRefresh();
    }));
    this.registerEvent(this.app.vault.on("rename", () => { this.noteExcerpts.clear(); this.scheduleRefresh(); }));
    this.registerEvent(this.app.vault.on("create", () => this.scheduleRefresh()));
    this.registerEvent(this.app.vault.on("delete", () => { this.noteExcerpts.clear(); this.scheduleRefresh(); }));
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.syncWidth());
      this.resizeObserver.observe(this.contentEl);
      this.register(() => this.resizeObserver?.disconnect());
    }
    await this.refresh();
  }

  private isSidebarView(): boolean {
    // Root identity is stable across collapsed docks and popout windows;
    // walking to rightSplit can misclassify a narrow main-area tab group.
    return this.leaf.getRoot() !== this.app.workspace.rootSplit;
  }

  private syncWidth() {
    if (this.closed) return;
    const width = this.contentEl.clientWidth;
    const next = width > 0 && width < 560;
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

  private scheduleRefresh() {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => void this.refresh(false), 350);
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
    this.focusChapterPath = file.path;
    this.confirmedChapterPath = file.path;
    if (this.tab === "write" || (this.isSidebarView() && this.companionTab === "write")) this.render();
    else this.markActiveChapter(file.path);
  }

  private refreshAgain = false;

  async refresh(render = true) {
    if (this.busy) {
      this.refreshAgain = true;
      return;
    }
    this.busy = true;
    try {
      do {
        this.refreshAgain = false;
        await this.plugin.reloadSnapshot();
        this.project = this.plugin.currentProject;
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
    retry.addEventListener("click", () => void this.refresh());
  }

  private renderToolTab(
    nav: HTMLElement,
    id: Tab,
    active: boolean,
    count: number | undefined,
    onSelect: () => void,
  ) {
    const meta = TAB_META[id];
    const button = nav.createEl("button", {
      cls: `moxu-tab ${active ? "is-active" : ""}`,
      attr: { role: "tab", "aria-selected": active ? "true" : "false", "aria-label": meta.label, title: meta.label },
    });
    button.append(icon(meta.icon, 14));
    button.createSpan({ cls: "moxu-tab-label", text: meta.label });
    if (count !== undefined) button.createSpan({ cls: "moxu-count", text: String(count) });
    button.addEventListener("click", onSelect);
  }

  private renderCompanionNav(nav: HTMLElement, counts: Partial<Record<Tab, number>>) {
    const tabs: Array<{ id: CompanionTab; label: string; icon: string; count?: number }> = [
      { id: "write", label: "本章", icon: "pen" },
      { id: "lookup", label: "资料", icon: "search" },
      { id: "more", label: "更多", icon: "more-horizontal", count: counts.checks },
    ];
    for (const item of tabs) {
      const active = this.companionTab === item.id || (item.id === "more" && !!this.companionTool);
      const button = nav.createEl("button", {
        cls: `moxu-tab ${active ? "is-active" : ""}`,
        attr: { "aria-pressed": active ? "true" : "false", "aria-label": item.label },
      });
      button.append(icon(item.icon, 14));
      button.createSpan({ text: item.label });
      if (item.count !== undefined) button.createSpan({ cls: "moxu-count", text: String(item.count) });
      button.addEventListener("click", () => {
        const selection = companionTabSelection(item.id);
        this.companionTab = selection.tab;
        this.companionTool = selection.tool;
        this.lookup = "";
        this.render();
      });
    }
  }

  private renderCompanionMore(parent: HTMLElement, counts: Partial<Record<Tab, number>>) {
    const intro = parent.createDiv({ cls: "moxu-companion-more" });
    intro.createEl("p", { cls: "moxu-muted", text: "完整工具与作品操作；主区域工作台保留全部页签。" });
    if (this.companionTool) {
      intro.createEl("button", { cls: "moxu-link", text: "← 返回工具列表" }).addEventListener("click", () => {
        this.companionTool = undefined;
        this.companionTab = "more";
        this.render();
      });
    }
    const grid = intro.createDiv({ cls: "moxu-companion-tools" });
    for (const id of ["chapters", "outline", "changes", "bible", "threads", "knowledge", "checks"] as Tab[]) {
      const meta = TAB_META[id];
      const button = grid.createEl("button", { cls: "moxu-companion-tool" });
      button.append(icon(meta.icon, 18));
      button.createSpan({ text: meta.label });
      if (counts[id] !== undefined) button.createSpan({ cls: "moxu-count", text: String(counts[id]) });
      button.addEventListener("click", () => {
        if (this.isSidebarView()) {
          this.companionTool = id;
          this.render();
        } else {
          this.tab = id;
          this.tabTouched = true;
          this.render();
        }
      });
    }
    const actions = intro.createDiv({ cls: "moxu-companion-actions" });
    actions.createEl("button", { cls: "moxu-button", text: "在主区域打开完整工作台" }).addEventListener("click", () => void this.plugin.activateView());
    actions.createEl("button", { cls: "moxu-button", text: "进入写作模式" }).addEventListener("click", () => void this.plugin.enterWritingMode());
    if (this.plugin.currentProject) {
      actions.createEl("button", { cls: "moxu-button", text: "作品设置" }).addEventListener("click", () => void this.plugin.editProject(this.plugin.currentProject!));
    }
  }

  render() {
    // Rebuilding while the inline outline editor is dirty would silently drop
    // the textarea. Navigation and external refreshes must go through its guard.
    if (!this.canLeaveCurrentChapter()) return;
    const root = this.contentEl;
    const focus = this.captureFocus();
    const keepScroll = this.lastRenderedTab === this.tab;
    const scrollTop = keepScroll ? (root.querySelector<HTMLElement>(".moxu-main")?.scrollTop ?? 0) : 0;
    root.empty();
    root.toggleClass("is-compact", this.compact);
    root.setAttribute("aria-label", "墨序写作台");
    const snapshot = this.plugin.snapshot;
    const project = this.plugin.currentProject;
    if (!project || !snapshot) {
      this.renderWelcome(root);
      this.lastRenderedTab = this.tab;
      return;
    }

    this.project = project;
    const sidebar = this.isSidebarView();
    this.contentEl.toggleClass("moxu-view-sidebar", sidebar);
    const chapters = sortChapters(snapshot.chapters);
    const bookProgress = projectProgress(chapters, project);
    const total = bookProgress.actual;
    const goal = Math.max(1, project.dailyGoal);
    const todayWords = this.plugin.todayWords(project.path);
    const targetValue = bookProgress.wordTarget
      ? `${total.toLocaleString()} / ${bookProgress.wordTarget.toLocaleString()}`
      : bookProgress.planned > 0
        ? `${total.toLocaleString()} / ${bookProgress.planned.toLocaleString()}`
        : `${total.toLocaleString()} 字`;
    const targetNote = bookProgress.wordTarget
      ? bookProgress.targetRemaining && bookProgress.targetRemaining > 0
        ? `还需 ${bookProgress.targetRemaining.toLocaleString()} 字${bookProgress.dailyQuota ? ` · 约 ${bookProgress.dailyQuota.toLocaleString()} 字/天` : ""}`
        : `已超出目标 ${(bookProgress.targetExceeded ?? 0).toLocaleString()} 字`
      : chapters.length > 0
        ? `计划 ${bookProgress.planned.toLocaleString()} 字${bookProgress.unplannedChapters ? ` · ${bookProgress.unplannedChapters} 章未设目标` : ""}`
        : "";

    const shell = root.createDiv({ cls: "moxu-shell" });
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
    const actions = titleRow.createDiv({ cls: "moxu-header-actions" });
    // Both header variants stay in the DOM; the container width decides which
    // one shows, so dragging a pane never rebuilds the view.
    this.iconButton(actions, "layout", "在主区域打开工作台", () => void this.plugin.activateView()).addClass("moxu-open-main-button");
    const writing = actions.createEl("button", { cls: "moxu-button moxu-writing-button" });
    writing.append(icon("pen", 14));
    writing.createSpan({ text: "写作模式" });
    writing.addEventListener("click", () => void this.plugin.enterWritingMode());
    this.iconButton(actions, "refresh", "刷新", () => void this.refresh());
    this.iconButton(actions, "export", "导出干净 Markdown", () => this.run(() => this.plugin.exportManuscript())).addClass("moxu-export-button");
    const more = this.iconButton(actions, "more-horizontal", "作品与更多操作", () => this.projectMenu(more));

    const compactStats = header.createDiv({ cls: "moxu-compact-stats" });
    compactStats.createSpan({ text: targetValue.endsWith("字") ? targetValue : `${targetValue} 字` });
    compactStats.createSpan({ text: `${chapters.length} 章` });
    const compactToday = compactStats.createSpan({ cls: "moxu-today-text", text: `今日 ${todayWords}/${goal}` });
    this.applyTodayStatsNote(compactToday);
    if (targetNote) compactStats.createSpan({ cls: "moxu-compact-target", text: targetNote });
    const compactProgress = compactStats.createDiv({ cls: "moxu-goal moxu-goal-compact moxu-today-progress", attr: { role: "progressbar", "aria-label": "今日目标", "aria-valuemin": "0", "aria-valuemax": String(goal), "aria-valuenow": String(Math.min(todayWords, goal)) } });
    compactProgress.createSpan({ cls: "moxu-goal-fill" }).style.width = `${Math.min(100, todayWords / goal * 100)}%`;

    const stats = header.createDiv({ cls: "moxu-stats" });
    const manuscriptStat = this.stat(stats, "手稿", targetValue);
    if (targetNote) setTooltip(manuscriptStat, targetNote);
    this.stat(stats, "章节", `${chapters.length}`);
    const todayStat = this.stat(stats, "今日", `${todayWords} / ${goal}`);
    todayStat.addClass("moxu-today-stat");
    this.applyTodayStatsNote(todayStat);
    if (targetNote) stats.createSpan({ cls: "moxu-header-target-note", text: targetNote });
    const todayBar = stats.createDiv({ cls: "moxu-goal moxu-today-progress", attr: { role: "progressbar", "aria-label": "今日目标", "aria-valuemin": "0", "aria-valuemax": String(goal), "aria-valuenow": String(Math.min(todayWords, goal)) } });
    todayBar.createSpan({ cls: "moxu-goal-fill" }).style.width = `${Math.min(100, todayWords / goal * 100)}%`;
    titleRow.insertBefore(stats, actions);

    const nav = shell.createEl("nav", { cls: `moxu-tabs ${sidebar ? "is-companion-tabs" : ""}`, attr: { "aria-label": sidebar ? "写作伴侣区域" : "写作台视图" } });
    const counts: Partial<Record<Tab, number>> = {
      chapters: chapters.length,
      outline: snapshot.arcs.length || undefined,
      changes: snapshot.changes.filter((change) => change.status === "actual").length || undefined,
      bible: snapshot.entities.length || undefined,
      threads: snapshot.threads.filter((thread) => canonicalForeshadowStatus(thread.status) === "open").length || undefined,
      knowledge: this.plugin.knowledgeResult?.metrics.needsReview || undefined,
      checks: this.issues().length || undefined,
    };
    if (sidebar) {
      this.renderCompanionNav(nav, counts);
    } else {
      for (const id of ["chapters", "write", "outline", "changes", "bible", "threads", "knowledge", "checks"] as Tab[]) {
        this.renderToolTab(nav, id, this.tab === id, counts[id], () => {
          this.tab = id;
          this.tabTouched = true;
          this.lookup = "";
          this.render();
        });
      }
    }

    const content = shell.createEl("main", { cls: "moxu-main" });
    const page = content.createDiv({ cls: `moxu-page ${sidebar ? "is-companion-page" : ""}` });
    const companionPageId = sidebar ? companionPage(this.companionTab, this.companionTool) : undefined;
    if (companionPageId === "lookup") this.renderWrite(page, chapters, true);
    else if (companionPageId && companionPageId !== "write" && companionPageId !== "more") {
      const back = page.createDiv({ cls: "moxu-companion-back" });
      back.createEl("button", { cls: "moxu-link", text: "← 返回工具列表", attr: { "aria-label": "返回更多工具" } })
        .addEventListener("click", () => {
          const selection = companionBack(this.companionTab, this.companionTool);
          this.companionTab = selection.tab;
          this.companionTool = selection.tool;
          this.render();
        });
      if (companionPageId === "chapters") this.renderChapters(page, chapters);
      else if (companionPageId === "outline") this.renderOutline(page, chapters);
      else if (companionPageId === "changes") this.renderChanges(page, chapters);
      else if (companionPageId === "bible") this.renderBible(page);
      else if (companionPageId === "threads") this.renderThreads(page);
      else if (companionPageId === "knowledge") this.renderKnowledge(page);
      else if (companionPageId === "checks") this.renderChecks(page);
    }
    else if (companionPageId === "more") this.renderCompanionMore(page, counts);
    else if (!sidebar && this.tab === "chapters") this.renderChapters(page, chapters);
    else if (this.tab === "write") this.renderWrite(page, chapters);
    else if (!sidebar && this.tab === "outline") this.renderOutline(page, chapters);
    else if (!sidebar && this.tab === "changes") this.renderChanges(page, chapters);
    else if (!sidebar && this.tab === "bible") this.renderBible(page);
    else if (!sidebar && this.tab === "threads") this.renderThreads(page);
    else if (!sidebar && this.tab === "knowledge") this.renderKnowledge(page);
    else if (!sidebar && this.tab === "checks") this.renderChecks(page);
    else this.renderWrite(page, chapters);

    const footer = shell.createEl("footer", { cls: "moxu-footer" });
    footer.createSpan({ text: this.tab === "knowledge" ? "知识操作会写入 _moxu 派生物；移动、归档与规则切换需你确认" : "文件即真相 · 章节属性只写入你确认的字段，正文不被改写" });
    const projectFile = footer.createEl("button", { cls: "moxu-link", text: "作品设置" });
    projectFile.addEventListener("click", () => this.plugin.editProject(project));

    const nextScroller = root.querySelector<HTMLElement>(".moxu-main");
    if (nextScroller && scrollTop) nextScroller.scrollTop = scrollTop;
    this.restoreFocus(focus);
    this.lastRenderedTab = this.tab;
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
    setTooltip(el, TODAY_STATS_NOTE);
    el.setAttribute("tabindex", "0");
    el.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      new Notice(TODAY_STATS_NOTE, 8000);
    });
  }

  private stat(parent: HTMLElement, label: string, value: string) {
    const item = parent.createDiv({ cls: "moxu-stat" });
    item.createSpan({ text: label });
    item.createEl("strong", { text: value });
    return item;
  }

  private updateTodayWords(projectPath: string, words: number): void {
    const project = this.plugin.currentProject;
    if (!project || project.path !== projectPath || this.closed) return;
    const goal = Math.max(1, project.dailyGoal);
    this.contentEl.querySelectorAll<HTMLElement>(".moxu-today-text").forEach((node) => { node.textContent = `今日 ${words}/${goal}`; });
    this.contentEl.querySelectorAll<HTMLElement>(".moxu-today-stat strong").forEach((node) => { node.textContent = `${words} / ${goal}`; });
    this.contentEl.querySelectorAll<HTMLElement>(".moxu-today-progress").forEach((node) => {
      node.setAttribute("aria-valuenow", String(Math.min(words, goal)));
      node.querySelector<HTMLElement>(".moxu-goal-fill")?.style.setProperty("width", `${Math.min(100, words / goal * 100)}%`);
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
      menu.addItem((item) => item.setTitle("进入写作模式").onClick(() => void this.plugin.enterWritingMode()));
      menu.addItem((item) => item.setTitle("打开写作伴侣侧栏").onClick(() => void this.plugin.openCompanion()));
      menu.addItem((item) => item.setTitle("导出干净 Markdown").onClick(() => this.run(() => this.plugin.exportManuscript())));
    }
    menu.addItem((item) => item.setTitle("生成 Bases 视图").onClick(() => this.run(() => this.plugin.generateBases())));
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
      "作品索引：type: project，含标题、正文文件夹、导出文件夹、每日目标，可选目标字数与截止日期。",
      "章节：type: chapter；计划字段 outline / goal / conflict / outcome / information / hook / plannedWordCount，事实字段 summary。",
      "人物、地点、规则、伏笔、变化都以原生 YAML 属性保存，可直接在 Obsidian 属性面板编辑。",
      "所有统计、看板与热力图都由笔记派生；派生数据可删除重建。",
    ]).open());
    // 低频能力收进折叠的“高级”，首屏只保留三个动作与一个说明链接。
    const advanced = wrap.createEl("details", { cls: "moxu-welcome-advanced" });
    advanced.createEl("summary", { text: "高级：知识库与 Agent" });
    const advancedActions = advanced.createDiv({ cls: "moxu-welcome-advanced-actions" });
    advancedActions.createEl("button", { cls: "moxu-button", text: "初始化知识库" })
      .addEventListener("click", () => void this.plugin.initializeKnowledgeBase());
    advancedActions.createEl("button", { cls: "moxu-button", text: "扫描知识库（只读）" })
      .addEventListener("click", () => void this.plugin.scanKnowledge().catch((error) => new Notice(String(error))));
    advanced.createEl("p", { cls: "moxu-muted", text: "知识库只生成 _moxu 派生索引；移动与归档仍需逐条确认。" });
  }

  private renderChapters(parent: HTMLElement, chapters: ChapterRecord[]) {
    const toolbar = parent.createDiv({ cls: "moxu-toolbar" });
    toolbar.createEl("h2", { cls: "moxu-toolbar-title", text: "规划" });
    const search = toolbar.createEl("input", {
      cls: "moxu-search",
      attr: { type: "search", placeholder: "筛选章节、人物或摘要", "aria-label": "筛选章节" },
    });
    search.value = this.filter;
    this.bindSearchInput(search, (value) => { this.filter = value; this.visibleLimit = 100; });
    const add = toolbar.createEl("button", { cls: "moxu-button", text: "新章节" });
    add.prepend(icon("plus", 14));
    add.addEventListener("click", () => void this.plugin.createChapter());
    const density = toolbar.createEl("button", { cls: "moxu-button", text: this.chapterCompact ? "详细显示" : "紧凑显示" });
    density.addEventListener("click", () => { this.chapterCompact = !this.chapterCompact; this.render(); });
    const sort = toolbar.createEl("button", { cls: "moxu-button", text: "安全排序" });
    sort.prepend(icon("sort", 14));
    setTooltip(sort, "拖拽不可用时的替代方式：弹窗内上下移动并预览");
    sort.addEventListener("click", () => void this.plugin.openReorder());

    if (this.plugin.currentProject) this.renderWritingHistory(parent, this.plugin.currentProject);

    const query = this.filter.trim().toLocaleLowerCase();
    const visible = chapters.filter((c) => !query || [c.title, c.summary, c.status, ...c.characters].join(" ").toLocaleLowerCase().includes(query));
    const canDrag = hasCompleteOrder(chapters) && !query;
    const dragHint = !hasCompleteOrder(chapters)
      ? "先在核对页修复顺序，再拖拽"
      : query
        ? "筛选时不能拖拽；清除筛选后可用"
        : "拖动调整顺序";
    const unplanned = chapters.filter((chapter) => !wordProgress(chapter.wordCount, chapter.plannedWordCount).hasTarget).length;
    if (!hasCompleteOrder(chapters)) {
      parent.createEl("p", { cls: "moxu-soft-warning", text: "存在重复或缺失的 order，拖拽已禁用；请先在核对页修复顺序。" });
    }
    if (unplanned > 0) {
      parent.createEl("p", { cls: "moxu-muted moxu-unplanned-note", text: `${unplanned} 章未设目标；它们不计入计划字数分母。` });
    }
    if (this.reorderPreview) {
      // 让预览条吸顶、工具条让位，滚动时预览说明不被工具栏遮挡（D2）。
      parent.addClass("is-reorder-pending");
      this.renderReorderPreview(parent);
    }
    const list = parent.createDiv({ cls: "moxu-chapter-list", attr: { role: "list" } });
    if (visible.length === 0) {
      this.emptyState(list, query ? "没有匹配的章节" : "正文文件夹还是空的", query ? "换一个关键词。" : "新建第一章，或把已有 Markdown 放进作品的正文文件夹。");
      return;
    }

    const active = resolveDisplayChapter(
      chapters,
      this.app.workspace.getActiveFile()?.path,
      this.focusChapterPath,
    )?.path;
    const rendered = visible.slice(0, this.visibleLimit);
    rendered.forEach((chapter) => {
      const item = list.createEl("article", {
        cls: `moxu-chapter ${active === chapter.path ? "is-active" : ""} ${this.reorderPreview?.affected.has(chapter.path) ? "is-order-changing" : ""}`,
        attr: { role: "listitem", tabindex: "0", "data-path": chapter.path },
      });
      const rail = item.createDiv({ cls: "moxu-chapter-rail" });
      const handle = rail.createSpan({
        cls: "moxu-drag-handle",
        attr: {
          role: "button",
          "aria-label": `${chapter.title}：${dragHint}`,
          title: dragHint,
          "aria-disabled": canDrag ? "false" : "true",
          draggable: canDrag ? "true" : "false",
        },
      });
      handle.append(icon("drag", 14));
      handle.addEventListener("click", (event) => event.stopPropagation());
      if (canDrag) {
        handle.addEventListener("dragstart", (event) => {
          event.stopPropagation();
          this.draggingPath = chapter.path;
          this.dragStartedAt = Date.now();
          item.addClass("is-dragging");
          event.dataTransfer?.setData("text/plain", chapter.path);
          if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
        });
        handle.addEventListener("dragend", () => {
          this.draggingPath = undefined;
          item.removeClass("is-dragging");
          list.querySelectorAll(".is-drop-before, .is-drop-after").forEach((node) => {
            node.removeClass("is-drop-before");
            node.removeClass("is-drop-after");
          });
        });
      }
      rail.createSpan({ cls: "moxu-chapter-index", text: String(chapters.indexOf(chapter) + 1).padStart(2, "0") });
      const main = item.createDiv({ cls: "moxu-chapter-main" });
      const line = main.createDiv({ cls: "moxu-chapter-title-line" });
      line.createEl("h3", { text: chapter.title });
      const outlineButton = line.createEl("button", {
        cls: "moxu-link moxu-chapter-outline-button",
        text: chapter.outline ? "章纲" : "+ 章纲",
        attr: { "aria-label": `编辑 ${chapter.title} 的章纲` },
      });
      outlineButton.addEventListener("click", (event) => {
        event.stopPropagation();
        this.tab = "outline";
        this.outlineChapterPath = chapter.path;
        this.render();
      });
      const status = line.createEl("button", { cls: `moxu-status status-${chapter.status}`, text: this.statusLabel(chapter.status), attr: { "aria-label": `修改 ${chapter.title} 的状态` } });
      status.addEventListener("click", (event) => {
        event.stopPropagation();
        this.statusMenu(status, chapter);
      });
      const meta = main.createDiv({ cls: "moxu-chapter-meta" });
      if (!wordProgress(chapter.wordCount, chapter.plannedWordCount).hasTarget) {
        meta.createSpan({ text: `${chapter.wordCount.toLocaleString()} 字` });
      }
      if (chapter.pov) meta.createSpan({ text: `视角 · ${this.plugin.repo.displayTitle(chapter.pov)}` });
      if (chapter.characters.length) meta.createSpan({ text: chapter.characters.slice(0, 3).map((p) => this.plugin.repo.displayTitle(p)).join(" / ") });
      if (chapter.order === undefined) meta.createSpan({ cls: "moxu-soft-warning", text: "文件名排序" });
      this.renderChapterGoal(main, chapter);
      if (chapter.outline) main.createEl("p", { cls: "moxu-chapter-summary moxu-chapter-outline", text: `章纲 · ${chapter.outline}` });
      else if (chapter.summary) main.createEl("p", { cls: "moxu-chapter-summary", text: chapter.summary });
      const craft = [chapter.goal, chapter.conflict, chapter.outcome, chapter.hook].filter(Boolean);
      if (craft.length && this.chapterCompact) {
        const show = this.chapterShowCraft.has(chapter.path);
        const toggle = line.createEl("button", { cls: "moxu-link moxu-chapter-craft-toggle", text: show ? "收起细节" : "细节" });
        toggle.addEventListener("click", (event) => {
          event.stopPropagation();
          if (show) this.chapterShowCraft.delete(chapter.path);
          else this.chapterShowCraft.add(chapter.path);
          this.render();
        });
      }
      if (craft.length && (!this.chapterCompact || this.chapterShowCraft.has(chapter.path))) {
        const beats = main.createDiv({ cls: "moxu-beats" });
        if (chapter.goal) beats.createSpan({ text: `目标 ${chapter.goal}` });
        if (chapter.outcome) beats.createSpan({ text: `结果 ${chapter.outcome}` });
        if (chapter.hook) beats.createSpan({ text: `钩子 ${chapter.hook}` });
      }
      item.addEventListener("dragover", (event) => {
        if (!canDrag || !this.draggingPath || this.draggingPath === chapter.path) return;
        event.preventDefault();
        const rect = item.getBoundingClientRect();
        const before = event.clientY < rect.top + rect.height / 2;
        item.toggleClass("is-drop-before", before);
        item.toggleClass("is-drop-after", !before);
        // 靠近滚动容器上下边缘时自动滚动，方便长列表拖动。
        const scroller = this.contentEl.querySelector<HTMLElement>(".moxu-main");
        if (!scroller) return;
        const box = scroller.getBoundingClientRect();
        if (event.clientY - box.top < 24) scroller.scrollTop -= 14;
        else if (box.bottom - event.clientY < 24) scroller.scrollTop += 14;
      });
      item.addEventListener("dragleave", () => {
        item.removeClass("is-drop-before");
        item.removeClass("is-drop-after");
      });
      item.addEventListener("drop", (event) => {
        if (!canDrag || !this.draggingPath || this.draggingPath === chapter.path) return;
        event.preventDefault();
        const rect = item.getBoundingClientRect();
        const edge: ChapterDropEdge = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
        const draggedPath = this.draggingPath;
        item.removeClass("is-drop-before");
        item.removeClass("is-drop-after");
        this.draggingPath = undefined;
        // 落点后重新读取磁盘快照再建预览：渲染闭包里的 chapters 可能已过期（D1）。
        void this.prepareReorderPreview(draggedPath, chapter.path, edge);
      });
      const open = () => this.navigateToChapter(chapter.path);
      item.addEventListener("click", open);
      item.addEventListener("keydown", (event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); }
      });
      item.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        const menu = new Menu();
        menu.addItem((entry) => entry.setTitle("打开章节").onClick(open));
        menu.addItem((entry) => entry.setTitle("在写作伴侣中查看").onClick(() => void this.plugin.showChapterInCompanion(chapter.path)));
        menu.addItem((entry) => entry.setTitle("编辑全部属性（中文）").onClick(() => void this.plugin.editChapterProperties(chapter)));
        menu.addItem((entry) => entry.setTitle("在新分屏打开").onClick(() => void this.plugin.openNoteInSplit(chapter.path)));
        menu.addItem((entry) => entry.setTitle("复制 wikilink").onClick(() => {
          void copyTextToClipboard(`[[${chapter.path.replace(/\.md$/i, "")}|${chapter.title}]]`, "已复制章节链接").catch(() => undefined);
        }));
        menu.showAtMouseEvent(event);
      });
    });
    if (visible.length > rendered.length) {
      const more = parent.createEl("button", {
        cls: "moxu-button moxu-load-more",
        text: `再显示 ${Math.min(100, visible.length - rendered.length)} 章（剩余 ${visible.length - rendered.length}）`,
      });
      more.addEventListener("click", () => {
        this.visibleLimit += 100;
        this.render();
      });
    }
  }

  /** 单章目标进度：未设目标时给出可点击的弱提示，而不是 0/0。 */
  private renderChapterGoal(parent: HTMLElement, chapter: ChapterRecord) {
    const progress = wordProgress(chapter.wordCount, chapter.plannedWordCount);
    const row = parent.createDiv({ cls: "moxu-chapter-goal" });
    if (!progress.hasTarget) {
      const unset = row.createEl("button", {
        cls: "moxu-link moxu-muted moxu-chapter-goal-unset",
        text: "未设目标",
        attr: { "aria-label": `设置 ${chapter.title} 的计划字数` },
      });
      unset.addEventListener("click", (event) => {
        event.stopPropagation();
        void this.plugin.editChapterProperties(chapter, "plannedWordCount");
      });
      return;
    }
    row.createSpan({
      cls: "moxu-chapter-goal-text",
      text: `${progress.actual.toLocaleString()} / ${progress.planned.toLocaleString()}`,
    });
    const bar = row.createDiv({
      cls: "moxu-progress",
      attr: {
        role: "progressbar",
        "aria-label": `${chapter.title} 计划进度`,
        "aria-valuemin": "0",
        "aria-valuemax": String(progress.planned),
        "aria-valuenow": String(progress.actual),
        "aria-valuetext": `${progress.percent}%`,
      },
    });
    bar.createSpan({ cls: "moxu-progress-fill" }).style.width = `${progress.percent}%`;
    row.createSpan({ cls: "moxu-chapter-goal-percent", text: `${progress.percent}%` });
    if (progress.exceeded > 0) {
      row.createSpan({ cls: "moxu-chapter-goal-extra", text: `已超 ${progress.exceeded.toLocaleString()} 字` });
    }
  }

  /** 近 7/30 天热力图；数据来自 data.json 的派生历史，可删除重建。 */
  private renderWritingHistory(parent: HTMLElement, project: ProjectRecord) {
    const box = parent.createEl("details", { cls: "moxu-writing-history" });
    const summary = box.createEl("summary");
    summary.createSpan({ cls: "moxu-writing-history-title", text: "写作量" });
    const average = this.plugin.averageWriting(project.path, 14);
    summary.createSpan({ cls: "moxu-muted", text: `本设备统计 · 近 14 天日均 ${average.toLocaleString()} 字` });
    const body = box.createDiv({ cls: "moxu-writing-history-body" });
    body.createEl("p", {
      cls: "moxu-muted",
      text: `${TODAY_STATS_NOTE}不跨设备同步，也不补算安装前的历史。`,
    });
    const renderGrid = (days: number, columns: number) => {
      const series = this.plugin.recentWriting(project.path, days);
      const max = Math.max(0, ...series.map((point) => point.words));
      const section = body.createDiv({ cls: "moxu-heatmap" });
      section.createSpan({ cls: "moxu-heatmap-label", text: `近 ${days} 天` });
      const grid = section.createDiv({ cls: "moxu-heatmap-grid", attr: { role: "list", "aria-label": `近 ${days} 天写作量` } });
      grid.style.setProperty("--moxu-heat-columns", String(columns));
      for (const point of series) {
        const level = heatLevel(point.words, max);
        const cell = grid.createSpan({
          cls: `moxu-heatmap-cell level-${level}`,
          attr: {
            role: "listitem",
            tabindex: "0",
            title: `${point.date}：${point.words.toLocaleString()} 字`,
            "aria-label": `${point.date}，${point.words.toLocaleString()} 字`,
          },
        });
        cell.dataset.words = String(point.words);
      }
      section.createSpan({ cls: "moxu-heatmap-legend", text: "少 ▢▢▣▢ 多" });
    };
    renderGrid(7, 7);
    renderGrid(30, 6);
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
    return STATUS_LABELS[status] ?? status;
  }

  private renderOutline(parent: HTMLElement, chapters: ChapterRecord[]) {
    const snapshot = this.plugin.snapshot!;
    parent.addClass("moxu-outline-page");
    const toolbar = parent.createDiv({ cls: "moxu-toolbar" });
    toolbar.createEl("h2", { cls: "moxu-toolbar-title", text: "大纲" });
    const addChapter = toolbar.createEl("button", { cls: "moxu-button", text: "新章节" });
    addChapter.prepend(icon("plus", 14));
    addChapter.addEventListener("click", () => void this.plugin.createChapter());
    const addArc = toolbar.createEl("button", { cls: "moxu-button", text: "新卷/弧" });
    addArc.addEventListener("click", () => void this.plugin.createArc());

    const premise = parent.createDiv({ cls: "moxu-premise" });
    premise.createSpan({ text: "故事前提" });
    const premiseText = premise.createEl("button", {
      cls: "moxu-link",
      text: snapshot.project.premise || "写清：谁，想要什么，被什么阻止，失败会失去什么（可选）。",
    });
    premiseText.addEventListener("click", () => void this.plugin.editPremise());

    if (!chapters.length) {
      this.emptyState(parent, "还没有章节", "可先新建卷，再新建章节；也可以直接接管已有正文，不需要先填完大纲。");
      return;
    }

    const activePath = resolveDisplayChapter(
      chapters,
      this.app.workspace.getActiveFile()?.path,
      this.focusChapterPath,
    )?.path;
    const selectedPath = resolveOutlineChapterPath(this.outlineChapterPath, activePath, chapters);
    this.outlineChapterPath = selectedPath;
    const filtered = filterOutlineChapters(chapters, this.outlineQuery, this.outlineArcFilter);
    const groups = arcProgress(filtered, snapshot.arcs);
    const selected = chapters.find((chapter) => chapter.path === selectedPath);

    const layout = parent.createDiv({ cls: "moxu-outline-workspace" });
    const listPane = layout.createDiv({ cls: "moxu-outline-pane" });
    const detailPane = layout.createDiv({ cls: "moxu-outline-detail" });

    const filters = listPane.createDiv({ cls: "moxu-outline-filters" });
    const search = filters.createEl("input", {
      cls: "moxu-search",
      attr: { type: "search", placeholder: "搜索章纲、目标、摘要…", "aria-label": "筛选大纲章节" },
    });
    search.value = this.outlineQuery;
    this.bindSearchInput(search, (value) => { this.outlineQuery = value; });
    const arcFilter = filters.createEl("select", { cls: "moxu-outline-filter-arc", attr: { "aria-label": "按卷筛选大纲" } });
    arcFilter.createEl("option", { text: "全部卷", value: "" });
    arcFilter.createEl("option", { text: "未分卷", value: "__none__" });
    arcFilter.createEl("option", { text: "缺失卷链接", value: "__missing__" });
    for (const arc of snapshot.arcs) {
      arcFilter.createEl("option", { text: arc.title, value: arc.path, attr: this.outlineArcFilter === arc.path ? { selected: "" } : {} });
    }
    arcFilter.value = this.outlineArcFilter;
    arcFilter.addEventListener("change", () => { this.outlineArcFilter = arcFilter.value; this.render(); });

    const listScroll = listPane.createDiv({ cls: "moxu-outline-list-scroll" });
    listScroll.createEl("p", { cls: "moxu-muted moxu-outline-count", text: `${filtered.length} / ${chapters.length} 章` });
    if (!filtered.length) {
      listScroll.createEl("p", { cls: "moxu-empty-inline", text: "没有匹配章节。换个关键词或清除卷筛选。" });
    }
    for (const group of groups) {
      const section = listScroll.createEl("section", { cls: "moxu-arc-group moxu-outline-group" });
      const head = section.createDiv({ cls: "moxu-arc-head" });
      const title = head.createEl("button", { cls: "moxu-link", text: group.arc.title });
      title.addEventListener("click", () => { if (group.arc.path) void this.plugin.openNote(group.arc.path); });
      head.createSpan({ cls: "moxu-muted", text: `${group.chapters.length}` });
      if (group.arc.path) {
        head.createEl("button", { cls: "moxu-link", text: "卷目标" }).addEventListener("click", () => void this.plugin.editArc(group.arc));
      }
      head.createEl("button", { cls: "moxu-link", text: "+ 章" }).addEventListener("click", () => void this.plugin.createChapter({ arcPath: group.arc.path || undefined }));
      if (group.missing) section.createEl("p", { cls: "moxu-soft-warning", text: `卷链接缺失：${group.missing}` });
      const list = section.createDiv({ cls: "moxu-outline-list" });
      for (const chapter of group.chapters) {
        const completion = planningCompletion(chapter);
        const row = list.createEl("button", {
          cls: `moxu-outline-row ${chapter.path === selectedPath ? "is-selected" : ""} ${activePath === chapter.path ? "is-active" : ""}`,
          attr: { "data-path": chapter.path, "aria-pressed": chapter.path === selectedPath ? "true" : "false" },
        });
        const line = row.createDiv({ cls: "moxu-outline-title" });
        line.createEl("h3", { text: chapter.title });
        line.createSpan({ cls: `moxu-outline-dot ${completion.hasOutline ? "is-ready" : ""}`, attr: { title: completion.hasOutline ? "已有章纲" : "尚无章纲" } });
        const meta = row.createDiv({ cls: "moxu-outline-row-meta" });
        meta.createSpan({ text: this.statusLabel(chapter.status) });
        if (completion.hasProse) meta.createSpan({ text: `${chapter.wordCount} 字` });
        if (completion.hasActualSummary) meta.createSpan({ text: "已摘要" });
        row.addEventListener("click", () => { this.outlineChapterPath = chapter.path; this.render(); });
      }
    }

    if (selected) this.renderOutlineDetail(detailPane, selected, snapshot.arcs);
  }

  private renderOutlineDetail(parent: HTMLElement, chapter: ChapterRecord, arcs: import("../domain/types").ArcRecord[]) {
    const completion = planningCompletion(chapter);
    const head = parent.createDiv({ cls: "moxu-outline-detail-head" });
    const titleLine = head.createDiv({ cls: "moxu-outline-detail-title" });
    titleLine.createEl("h2", { text: chapter.title });
    const status = titleLine.createEl("button", { cls: `moxu-status status-${chapter.status}`, text: this.statusLabel(chapter.status) });
    status.addEventListener("click", () => this.statusMenu(status, chapter));
    const meta = head.createDiv({ cls: "moxu-write-meta" });
    meta.createSpan({ text: `${chapter.wordCount.toLocaleString()} 字` });
    meta.createSpan({ text: completion.hasActualSummary ? "已有实际摘要" : "尚无实际摘要" });
    if (chapter.order === undefined) meta.createSpan({ cls: "moxu-soft-warning", text: "按文件名排序" });

    const actions = head.createDiv({ cls: "moxu-outline-detail-actions" });
    const write = actions.createEl("button", { cls: "mod-cta", text: "打开正文" });
    write.prepend(icon("pen", 14));
    write.addEventListener("click", () => this.navigateToChapter(chapter.path));
    actions.createEl("button", { cls: "moxu-button", text: "全部属性" }).addEventListener("click", () => void this.plugin.editChapterProperties(chapter));

    const arcRow = head.createDiv({ cls: "moxu-outline-arc-row" });
    arcRow.createSpan({ text: "所属卷" });
    const arcSelect = arcRow.createEl("select", { attr: { "aria-label": `${chapter.title} 所属卷` } });
    arcSelect.createEl("option", { text: "未分卷", value: "" });
    if (chapter.arc?.startsWith("missing:") || chapter.arc?.startsWith("ambiguous:")) {
      const ambiguous = chapter.arc.startsWith("ambiguous:");
      const name = chapter.arc.slice(ambiguous ? "ambiguous:".length : "missing:".length);
      arcSelect.createEl("option", { text: `${name}（${ambiguous ? "同名目标有歧义，请在属性中改完整路径" : "未找到"}）`, value: chapter.arc, attr: { selected: "" } });
    }
    for (const arc of arcs) {
      arcSelect.createEl("option", { text: arc.title, value: arc.path, attr: chapter.arc === arc.path ? { selected: "" } : {} });
    }
    arcSelect.addEventListener("change", () => {
      if (arcSelect.value.startsWith("missing:") || arcSelect.value.startsWith("ambiguous:")) { arcSelect.value = chapter.arc ?? ""; return; }
      this.run(() => this.plugin.setChapterArc(chapter, arcSelect.value));
    });

    const outlineCard = parent.createEl("section", { cls: "moxu-panel moxu-outline-editor-card" });
    const outlineHead = outlineCard.createDiv({ cls: "moxu-panel-head" });
    outlineHead.createEl("h3", { text: "本章纲要" });
    outlineHead.createEl("span", { cls: "moxu-muted", text: "计划，不是成稿事实" });
    const paragraph = outlineCard.createEl("p", {
      cls: `moxu-plan-outline ${chapter.outline ? "" : "is-empty"}`,
      text: chapter.outline || "这一章要发生什么？写一句就够，也可以直接开始正文。",
      attr: { tabindex: "0", "aria-label": "本章纲要，点击就地编辑" },
    });
    const edit = () => this.editOutlineInline(paragraph, chapter);
    paragraph.addEventListener("click", edit);
    paragraph.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); edit(); } });

    const fields: Array<[string, keyof ChapterRecord, string]> = [
      ["目标", "goal", "视角人物此刻具体想完成什么"],
      ["阻力", "conflict", "什么使目标变难；可留空"],
      ["预期结果与代价", "outcome", "计划中的结果，不等于正文已经发生"],
      ["信息变化", "information", "谁知道或误判什么"],
      ["章末牵引", "hook", "准备留下的问题，不代表上一章事实"],
      ["成稿实际摘要", "summary", "正文实际发生了什么，供下一章回顾"],
    ];
    const grid = parent.createDiv({ cls: "moxu-outline-detail-grid" });
    for (const [label, key, help] of fields) {
      const card = grid.createEl("section", { cls: `moxu-panel moxu-outline-field ${key === "summary" ? "is-actual" : ""}` });
      const fieldHead = card.createDiv({ cls: "moxu-panel-head" });
      fieldHead.createEl("h3", { text: label });
      fieldHead.createEl("button", { cls: "moxu-link", text: "编辑" }).addEventListener("click", () => void this.plugin.editChapterProperties(chapter, key));
      const value = chapter[key];
      card.createEl("p", { cls: value ? "" : "moxu-muted", text: typeof value === "string" && value ? value : help });
    }
  }

  private renderChanges(parent: HTMLElement, chapters: ChapterRecord[]) {
    const snapshot = this.plugin.snapshot!;
    const characters = snapshot.entities.filter((entity) => entity.kind === "character");
    const toolbar = parent.createDiv({ cls: "moxu-toolbar" });
    toolbar.createEl("h2", { cls: "moxu-toolbar-title", text: "记录选择、代价与之后的不同" });
    const add = toolbar.createEl("button", { cls: "moxu-button", text: "新变化" });
    add.prepend(icon("plus", 14));
    add.addEventListener("click", () => void this.plugin.createChange());

    const filters = parent.createDiv({ cls: "moxu-change-filters" });
    filters.createSpan({ text: "人物" });
    const select = filters.createEl("select", { attr: { "aria-label": "按人物筛选变化" } });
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
    select.addEventListener("change", () => { this.changeCharacter = select.value || undefined; this.render(); });
    filters.createSpan({ cls: "moxu-muted", text: "可按人物筛选；章节顺序只用于查找，不代表故事时间。" });

    const changes = this.changeCharacter
      ? changesForCharacter(snapshot.changes, this.changeCharacter)
      : [...snapshot.changes];
    const order = new Map(sortChapters(chapters).map((chapter, index) => [chapter.path, index]));
    changes.sort((a, b) => {
      const ai = a.chapter && !a.chapter.startsWith("missing:") ? order.get(a.chapter) : undefined;
      const bi = b.chapter && !b.chapter.startsWith("missing:") ? order.get(b.chapter) : undefined;
      return (ai ?? Number.MAX_SAFE_INTEGER) - (bi ?? Number.MAX_SAFE_INTEGER) || a.title.localeCompare(b.title, "zh-CN");
    });

    if (!changes.length) {
      this.emptyState(
        parent,
        this.changeCharacter ? "这个人物还没有变化记录" : "还没有人物变化记录",
        "可从本章的一次选择、一次有意不行动或一次认知变化开始。无需填满所有字段，也不必每章都有记录。",
      );
      return;
    }

    const list = parent.createDiv({ cls: "moxu-change-list" });
    for (const change of changes) {
      const card = list.createEl("article", { cls: `moxu-change-card change-${change.status}` });
      const head = card.createDiv({ cls: "moxu-change-head" });
      const title = head.createEl("button", { cls: "moxu-link moxu-change-title", text: change.title });
      title.addEventListener("click", () => this.plugin.editChange(change));
      head.createSpan({
        cls: `moxu-change-kind ${change.status === "actual" ? "is-actual" : "is-planned"}`,
        text: change.status === "actual" ? "成稿事实" : change.status === "planned" ? "计划中" : change.status ? `旧状态：${change.status}` : "未设置状态",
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
          const person = people.createEl("button", { cls: "moxu-chip", text: name, attr: { "aria-label": `只看 ${name} 的变化` } });
          person.addEventListener("click", () => { this.changeCharacter = reference; this.render(); });
        }
      }

      const details = change.status === "actual"
        ? [
            ["压力", change.pressure], ["实际选择", change.choice], ["有意不行动", change.inaction],
            ["可观察行动", change.action], ["直接后果", change.consequence], ["代价", change.cost],
            ["之后", change.after],
          ] as const
        : change.status === "planned"
          ? [["压力", change.pressure], ["计划", change.plan], ["可选做法", change.options]] as const
          : [
              ["压力", change.pressure], ["计划", change.plan], ["实际选择", change.choice],
              ["直接后果", change.consequence], ["之后", change.after],
            ] as const;
      for (const [label, value] of details) {
        if (!value) continue;
        const row = card.createDiv({ cls: "moxu-change-detail" });
        row.createSpan({ text: label });
        row.createEl("p", { text: value });
      }
      if (change.prior.length) {
        const prior = card.createDiv({ cls: "moxu-change-prior" });
        prior.createSpan({ text: "显式前因" });
        for (const reference of change.prior) {
          const record = snapshot.changes.find((item) => item.path === reference);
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
      const actions = card.createDiv({ cls: "moxu-change-actions" });
      actions.createEl("button", { cls: "moxu-link", text: "编辑中文属性" }).addEventListener("click", () => this.plugin.editChange(change));
      actions.createEl("button", { cls: "moxu-link", text: "打开原笔记" }).addEventListener("click", () => void this.plugin.openNote(change.path));
    }
  }

  private renderBible(parent: HTMLElement) {
    const snapshot = this.plugin.snapshot!;
    const entities = snapshot.entities;
    const toolbar = parent.createDiv({ cls: "moxu-toolbar moxu-bible-tools" });
    toolbar.createEl("h2", { cls: "moxu-toolbar-title", text: "设定服务于选择与代价" });
    const addEntity = toolbar.createEl("button", { cls: "moxu-button", text: "新建设定" });
    addEntity.prepend(icon("plus", 14));
    addEntity.addEventListener("click", (event) => {
      const menu = new Menu();
      for (const [kind, label] of [
        ["character", "人物"], ["background", "故事背景"], ["location", "地点"],
        ["faction", "势力"], ["item", "物品"], ["rule", "世界规则"],
      ] as const) {
        menu.addItem((item) => item.setTitle(label).onClick(() => void this.plugin.createEntity(kind)));
      }
      const rect = addEntity.getBoundingClientRect();
      menu.showAtMouseEvent(new MouseEvent("click", { clientX: rect.left, clientY: rect.bottom }));
      event.stopPropagation();
    });
    const search = parent.createDiv({ cls: "moxu-bible-search-row" });
    search.append(icon("search", 14));
    const input = search.createEl("input", {
      cls: "moxu-search moxu-bible-search",
      attr: { type: "search", placeholder: "搜索人物、地点、规则或状态", "aria-label": "搜索设定" },
    });
    input.value = this.bibleFilter;
    this.bindSearchInput(input, (value) => { this.bibleFilter = value; });

    if (!entities.length) {
      this.emptyState(parent, "还没有设定笔记", "从一个正在做选择的人物或一条会限制情节的世界规则开始，不必先建完整百科。");
      return;
    }
    const query = this.bibleFilter.trim().toLocaleLowerCase();
    const filtered = entities.filter((entity) => !query || [entity.title, entity.summary, entity.state, entity.desire, entity.fear, entity.boundary, entity.rule, entity.limit, entity.cost]
      .filter(Boolean).join(" ").toLocaleLowerCase().includes(query));
    if (!filtered.length) {
      this.emptyState(parent, "没有匹配的设定", "换一个关键词，或直接新建人物与规则。");
      return;
    }
    const groups: { kind: EntityRecord["kind"]; label: string }[] = [
      { kind: "character", label: "人物" },
      { kind: "background", label: "故事背景" },
      { kind: "location", label: "地点" },
      { kind: "faction", label: "势力" },
      { kind: "item", label: "物品" },
      { kind: "rule", label: "世界规则" },
      { kind: "entity", label: "其他设定" },
    ];
    for (const group of groups) {
      const items = filtered.filter((entity) => entity.kind === group.kind);
      if (!items.length) continue;
      const section = parent.createEl("details", { cls: "moxu-bible-group" });
      section.open = true;
      const summary = section.createEl("summary", { cls: "moxu-bible-summary" });
      summary.createSpan({ text: `${group.label} · ${items.length}` });
      for (const entity of items) {
        const card = section.createEl("article", { cls: "moxu-entity-card" });
        const head = card.createDiv({ cls: "moxu-entity-card-head" });
        const open = head.createEl("button", { cls: "moxu-link moxu-entity-title", text: entity.title });
        open.addEventListener("click", () => void this.plugin.openNote(entity.path));
        const changeCount = changesForCharacter(snapshot.changes, entity.path).length;
        if (entity.kind === "character") {
          const changes = head.createEl("button", { cls: "moxu-link", text: changeCount ? `变化 ${changeCount}` : "记变化" });
          changes.addEventListener("click", () => {
            if (changeCount) {
              this.changeCharacter = entity.path;
              this.tab = "changes";
              this.tabTouched = true;
              this.render();
            } else {
              void this.plugin.createChange(undefined, entity.path);
            }
          });
        }
        const edit = head.createEl("button", { cls: "moxu-link", text: "编辑要点" });
        edit.addEventListener("click", () => void this.plugin.editEntity(entity));
        const detail = entity.desire || entity.rule || entity.summary || entity.state;
        if (detail) card.createEl("p", { text: detail.slice(0, 180) });
        const constraints = [entity.fear && `恐惧 ${entity.fear}`, entity.boundary && `边界 ${entity.boundary}`, entity.cost && `代价 ${entity.cost}`, entity.limit && `限制 ${entity.limit}`].filter(Boolean);
        if (constraints.length) {
          const row = card.createDiv({ cls: "moxu-entity-constraints" });
          for (const text of constraints.slice(0, 2)) row.createSpan({ text: text!.slice(0, 100) });
        }
      }
    }
  }

  private currentChapter(chapters: ChapterRecord[]): ChapterRecord | undefined {
    const activePath = this.app.workspace.getActiveFile()?.path;
    // file-open and explicit companion selection both update focusChapterPath.
    // Keep it ahead of activeFile so a hidden sibling leaf cannot drag the
    // companion back while a queued navigation is in flight.
    return resolveDisplayChapter(chapters, activePath, this.focusChapterPath);
  }

  /** The writing companion: what is useful beside the prose, not the full workbench. */
  private renderWrite(parent: HTMLElement, chapters: ChapterRecord[], lookupOnly = false) {
    const active = this.currentChapter(chapters);
    if (!active) {
      this.emptyState(parent, "还没有可写的章节", "先新建一章，或把已有正文放进作品的正文文件夹。");
      return;
    }
    const wrap = parent.createDiv({ cls: "moxu-write" });

    const lookup = wrap.createDiv({ cls: "moxu-lookup" });
    lookup.append(icon("search", 14));
    const input = lookup.createEl("input", {
      cls: "moxu-lookup-input",
      attr: { type: "search", placeholder: "查找人物、地点、规则、章纲…", "aria-label": "资料速查" },
    });
    input.value = this.lookup;
    this.bindSearchInput(input, (value) => { this.lookup = value; });
    if (lookupOnly && !this.lookup.trim()) {
      wrap.createEl("p", { cls: "moxu-muted moxu-lookup-hint", text: "搜索人物、地点、规则、章纲和伏笔；结果只用于查看，不会自动修改正文。" });
    }
    if (this.lookup.trim()) {
      this.renderLookup(wrap, this.lookup.trim(), chapters);
      return;
    }

    this.renderWriteHero(wrap, active, chapters);
    const grid = wrap.createDiv({ cls: "moxu-write-grid" });
    const main = grid.createDiv({ cls: "moxu-write-main" });
    const rail = grid.createDiv({ cls: "moxu-write-rail" });
    const planning = planningContext(active, chapters, this.plugin.snapshot!.entities, this.plugin.snapshot!.arcs);
    this.renderPlanCard(main, active);
    this.renderPreviousCard(main, planning.previous);
    this.renderSummaryCard(main, active);
    this.renderPeopleCard(rail, active);
    this.renderWorldCard(rail, active, planning);
    this.renderChapterThreads(rail, active);
    this.renderChapterChanges(rail, active);
  }

  private renderWriteHero(parent: HTMLElement, chapter: ChapterRecord, chapters: ChapterRecord[]) {
    if (!this.validChapterPath(this.confirmedChapterPath)) this.confirmedChapterPath = chapter.path;
    const hero = parent.createDiv({ cls: "moxu-write-hero" });
    const top = hero.createDiv({ cls: "moxu-write-top" });
    const nav = top.createDiv({ cls: "moxu-chapter-nav" });
    const navigate = (direction: "previous" | "next") => {
      const renderedTarget = direction === "previous" ? previousResult.target : nextResult.target;
      this.navigateChapterDirection(direction, chapter.path, renderedTarget?.path);
    };
    const prev = nav.createEl("button", { cls: "moxu-icon-button", attr: { "aria-label": "上一章" } });
    prev.append(icon("chevron-left", 16));
    const previousResult = chapterNavigationTarget(chapters, chapter.path, "previous");
    const atFirst = previousResult.boundary === "first";
    prev.setAttribute("aria-disabled", String(atFirst));
    prev.toggleClass("is-boundary-disabled", atFirst);
    const previousHint = atFirst ? "已经是第一章" : previousResult.target ? `上一章：${previousResult.target.title}` : "上一章";
    prev.setAttribute("title", previousHint);
    prev.setAttribute("aria-description", previousHint);
    setTooltip(prev, previousHint);
    prev.setAttribute("aria-label", "上一章");
    prev.addEventListener("click", () => navigate("previous"));
    const next = nav.createEl("button", { cls: "moxu-icon-button", attr: { "aria-label": "下一章" } });
    next.append(icon("chevron-right", 16));
    const nextResult = chapterNavigationTarget(chapters, chapter.path, "next");
    const atLast = nextResult.boundary === "last";
    next.setAttribute("aria-disabled", String(atLast));
    next.toggleClass("is-boundary-disabled", atLast);
    const nextHint = atLast ? "已经是最后一章" : nextResult.target ? `下一章：${nextResult.target.title}` : "下一章";
    next.setAttribute("title", nextHint);
    next.setAttribute("aria-description", nextHint);
    setTooltip(next, nextHint);
    next.setAttribute("aria-label", "下一章");
    next.addEventListener("click", () => navigate("next"));

    const select = top.createEl("select", { cls: "moxu-chapter-select", attr: { "aria-label": "切换章节" } });
    for (const item of chapters) select.createEl("option", { text: item.title, value: item.path, attr: item.path === chapter.path ? { selected: "" } : {} });
    select.addEventListener("change", () => {
      if (!this.canLeaveCurrentChapter()) {
        select.value = chapter.path;
        return;
      }
      this.navigateToChapter(select.value);
    });

    const heading = hero.createDiv({ cls: "moxu-write-heading" });
    heading.createEl("h2", { text: chapter.title });
    if (chapters.length > 0) {
      heading.createSpan({
        cls: "moxu-chapter-position",
        text: `${Math.max(0, chapters.findIndex((item) => item.path === chapter.path)) + 1} / ${chapters.length}${chapters.length === 1 ? " · 唯一章节" : atLast ? " · 最后一章" : atFirst ? " · 第一章" : ""}${this.pendingNavigations > 0 ? " · 导航中…" : ""}`,
        attr: { "aria-live": "polite" },
      });
    }
    if (this.isSidebarView()) hero.addClass("is-compact-hero");
    const goal = wordProgress(chapter.wordCount, chapter.plannedWordCount);
    const meta = hero.createDiv({ cls: "moxu-write-meta" });
    const status = meta.createEl("button", { cls: `moxu-status status-${chapter.status}`, text: this.statusLabel(chapter.status) });
    status.addEventListener("click", () => this.statusMenu(status, chapter));
    if (!goal.hasTarget) meta.createSpan({ text: `${chapter.wordCount.toLocaleString()} 字` });
    if (chapter.order === undefined) meta.createSpan({ cls: "moxu-soft-warning", text: "按文件名排序" });
    if (chapter.arc) {
      const arc = this.plugin.snapshot!.arcs.find((item) => item.path === chapter.arc);
      if (arc) meta.createSpan({ text: arc.title });
    }
    if (chapter.pov) meta.createSpan({ text: `视角 ${this.plugin.repo.displayTitle(chapter.pov)}` });
    const goalLine = meta.createDiv({ cls: "moxu-write-goal" });
    if (goal.hasTarget) {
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
      goalLine.createSpan({ text: `${goal.percent}%` });
      if (goal.exceeded > 0) goalLine.createSpan({ cls: "moxu-muted", text: `已超 ${goal.exceeded.toLocaleString()} 字` });
    } else {
      const unset = goalLine.createEl("button", {
        cls: "moxu-link moxu-muted",
        text: "未设目标",
        attr: { "aria-label": "设置本章计划字数" },
      });
      unset.addEventListener("click", () => void this.plugin.editChapterProperties(chapter, "plannedWordCount"));
    }

    const actions = hero.createDiv({ cls: "moxu-write-actions" });
    const open = actions.createEl("button", { cls: "mod-cta moxu-primary", text: "打开正文" });
    open.prepend(icon("pen", 14));
    open.addEventListener("click", () => this.navigateToChapter(chapter.path));
    const outline = actions.createEl("button", { cls: "moxu-button", text: "完整章纲" });
    outline.prepend(icon("outline", 14));
    outline.addEventListener("click", () => void this.plugin.openOutline(chapter));
    const more = actions.createEl("button", { cls: "moxu-button moxu-secondary-action", text: "更多" });
    more.addEventListener("click", (event) => {
      event.stopPropagation();
      const menu = new Menu();
      menu.addItem((item) => item.setTitle("全部章节属性").onClick(() => void this.plugin.editChapterProperties(chapter)));
      menu.addItem((item) => item.setTitle("记录人物变化").onClick(() => void this.plugin.createChange(chapter)));
      menu.addItem((item) => item.setTitle("在主区域查看大纲").onClick(async () => {
        const leaf = await this.plugin.activateView();
        const view = leaf?.view;
        if (view instanceof MoxuView) {
          view.tab = "outline";
          view.tabTouched = true;
          view.outlineChapterPath = chapter.path;
          view.render();
        }
      }));
      const rect = more.getBoundingClientRect();
      menu.showAtMouseEvent(new MouseEvent("click", { clientX: rect.left, clientY: rect.bottom }));
    });
  }

  private renderPlanCard(parent: HTMLElement, chapter: ChapterRecord) {
    const card = parent.createEl("section", { cls: "moxu-panel moxu-plan" });
    const head = card.createDiv({ cls: "moxu-panel-head" });
    head.createEl("h3", { text: "本章纲要" });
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
      attr: { tabindex: "0", "aria-label": "本章纲要，点击就地编辑" },
    });
    outline.addEventListener("click", () => this.editOutlineInline(outline, chapter));
    outline.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); this.editOutlineInline(outline, chapter); }
    });

    const fields = [
      ["目标", chapter.goal],
      ["阻力", chapter.conflict],
      ["结果", chapter.outcome],
      ["钩子", chapter.hook],
      ["信息", chapter.information],
    ] as const;
    const present = fields.filter(([, value]) => value);
    const use = present.length ? present : fields.slice(0, 3);
    const rows = card.createDiv({ cls: "moxu-plan-rows" });
    for (const [label, value] of use) {
      const row = rows.createDiv({ cls: "moxu-plan-row", attr: { tabindex: "0" } });
      row.createSpan({ text: label });
      row.createEl("p", { cls: value ? "" : "moxu-muted", text: value || "尚未填写，点击补充" });
      const open = () => void this.plugin.editChapterProperties(chapter, label === "目标" ? "goal" : label === "阻力" ? "conflict" : label === "结果" ? "outcome" : label === "钩子" ? "hook" : "information");
      row.addEventListener("click", open);
      row.addEventListener("keydown", (event) => { if (event.key === "Enter") open(); });
    }
  }

  private renderPreviousCard(parent: HTMLElement, previous?: { title: string; path: string; summary?: string }) {
    const card = parent.createEl("section", { cls: "moxu-panel" });
    const head = card.createDiv({ cls: "moxu-panel-head" });
    head.createEl("h3", { text: "顺序前一章衔接" });
    head.createSpan({ cls: "moxu-context-note", text: "仅按当前排序" });
    if (!previous) {
      card.createEl("p", { cls: "moxu-muted", text: "这是第一章。" });
      return;
    }
    const link = card.createEl("button", { cls: "moxu-link moxu-previous-link", text: previous.title });
    link.addEventListener("click", () => this.navigateToChapter(previous.path));
    if (previous.summary) card.createEl("p", { cls: "moxu-previous-summary", text: previous.summary });
    else card.createEl("p", { cls: "moxu-muted", text: "上一章没有实际摘要。补一两句“发生了什么、留下什么”，下一章就能直接看到。" });
  }

  private renderSummaryCard(parent: HTMLElement, chapter: ChapterRecord) {
    const card = parent.createEl("section", { cls: "moxu-panel" });
    const head = card.createDiv({ cls: "moxu-panel-head" });
    head.createEl("h3", { text: "成稿摘要" });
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
      for (const person of people) this.entityDisclosure(card, person);
    } else if (chapter.characters.length === 0) {
      card.createEl("p", { cls: "moxu-muted", text: "在属性中多选在场人物，或直接在正文使用 [[人物名]]。" });
    }
  }

  private renderWorldCard(parent: HTMLElement, chapter: ChapterRecord, planning: ReturnType<typeof planningContext>) {
    const card = parent.createEl("section", { cls: "moxu-panel" });
    const head = card.createDiv({ cls: "moxu-panel-head" });
    head.createEl("h3", { text: "地点与规则" });
    const edit = head.createEl("button", { cls: "moxu-link", text: "属性" });
    edit.addEventListener("click", () => void this.plugin.editChapterProperties(chapter));
    const location = chapter.location ? this.entityByName(chapter.location) : undefined;
    if (location) this.entityDisclosure(card, location, "地点");
    for (const rule of planning.rules) this.entityDisclosure(card, rule);
    const snapshot = this.plugin.snapshot!;
    const linkedPaths = new Set(chapter.linkedPaths ?? []);
    const linked = snapshot.entities.filter((entity) =>
      entity.kind !== "character"
      && entity.kind !== "rule"
      && entity.path !== location?.path
      && linkedPaths.has(entity.path));
    for (const entity of linked.slice(0, 5)) this.entityDisclosure(card, entity);
    if (!location && !planning.rules.length && !linked.length) {
      card.createEl("p", { cls: "moxu-muted", text: "尚未关联地点或规则。在正文中链接 [[规则名]]，或用属性设置地点。" });
    }
  }

  private renderChapterThreads(parent: HTMLElement, chapter: ChapterRecord) {
    const card = parent.createEl("section", { cls: "moxu-panel" });
    const head = card.createDiv({ cls: "moxu-panel-head" });
    head.createEl("h3", { text: "本章伏笔" });
    const related = this.plugin.snapshot!.threads.filter((thread) =>
      thread.planted === chapter.path || thread.payoff === chapter.path);
    if (!related.length) {
      card.createEl("p", { cls: "moxu-muted", text: "本章还没有登记埋设或兑现的伏笔。" });
      return;
    }
    head.createSpan({ cls: "moxu-count", text: String(related.length) });
    for (const thread of related) {
      const row = card.createDiv({ cls: `moxu-thread-row thread-${thread.status}`, attr: { tabindex: "0" } });
      const top = row.createDiv({ cls: "moxu-thread-row-head" });
      top.createSpan({ cls: "moxu-thread-row-title", text: thread.title });
      top.createSpan({ cls: `moxu-status status-${thread.status}`, text: THREAD_LABELS[thread.status] ?? thread.status });
      if (thread.summary) row.createEl("p", { cls: "moxu-thread-row-text", text: thread.summary });
      const role = thread.planted === chapter.path && thread.payoff === chapter.path ? "埋设与兑现" : thread.planted === chapter.path ? "埋设" : "兑现";
      row.createSpan({ cls: "moxu-thread-row-role", text: role });
      const open = () => this.plugin.editThread(thread);
      row.addEventListener("click", open);
      row.addEventListener("keydown", (event) => { if (event.key === "Enter") open(); });
    }
  }

  private renderChapterChanges(parent: HTMLElement, chapter: ChapterRecord) {
    const snapshot = this.plugin.snapshot!;
    const card = parent.createEl("section", { cls: "moxu-panel" });
    const head = card.createDiv({ cls: "moxu-panel-head" });
    head.createEl("h3", { text: "本章人物变化" });
    const add = head.createEl("button", { cls: "moxu-link", text: "+ 记录" });
    add.addEventListener("click", () => void this.plugin.createChange(chapter));
    const changes = snapshot.changes.filter((change) => change.chapter === chapter.path);
    if (!changes.length) {
      card.createEl("p", { cls: "moxu-muted", text: "只列本章记录；计划与成稿事实分开保存。显式 prior 前因不按章节猜测，可在 Agent 上下文包中核对。" });
      return;
    }
    for (const change of changes) {
      const row = card.createDiv({ cls: "moxu-change-row", attr: { tabindex: "0" } });
      row.createSpan({ cls: `moxu-change-kind ${change.status === "actual" ? "is-actual" : "is-planned"}`, text: change.status === "actual" ? "事实" : change.status === "planned" ? "计划" : "未分类" });
      row.createSpan({ cls: "moxu-change-row-title", text: change.title });
      const open = () => this.plugin.editChange(change);
      row.addEventListener("click", open);
      row.addEventListener("keydown", (event) => { if (event.key === "Enter") open(); });
    }
    const all = card.createEl("button", { cls: "moxu-link moxu-panel-foot-link", text: "查看全部变化" });
    all.addEventListener("click", () => {
      if (this.isSidebarView()) {
        this.companionTab = "more";
        this.companionTool = "changes";
      } else {
        this.tab = "changes";
      }
      this.tabTouched = true;
      this.render();
    });
  }

  private renderLookup(parent: HTMLElement, query: string, chapters: ChapterRecord[]) {
    const snapshot = this.plugin.snapshot!;
    const needle = query.toLocaleLowerCase();
    const results = parent.createDiv({ cls: "moxu-lookup-results" });
    const section = (label: string) => {
      const group = results.createEl("section", { cls: "moxu-lookup-group" });
      group.createEl("h3", { text: label });
      return group;
    };
    const entities = snapshot.entities.filter((entity) => [
      entity.title, ...entity.aliases, entity.summary, entity.state, entity.desire, entity.fear,
      entity.flaw, entity.boundary, entity.voice, entity.rule, entity.limit, entity.cost,
    ].filter(Boolean).join(" ").toLocaleLowerCase().includes(needle)).slice(0, 12);
    if (entities.length) {
      const group = section(`人物与设定 · ${entities.length}`);
      for (const entity of entities) this.entityDisclosure(group, entity);
    }
    const matchedChapters = chapters.filter((chapter) => [
      chapter.title, chapter.outline, chapter.goal, chapter.conflict, chapter.outcome,
      chapter.hook, chapter.summary, chapter.information,
    ].filter(Boolean).join(" ").toLocaleLowerCase().includes(needle)).slice(0, 8);
    if (matchedChapters.length) {
      const group = section(`章纲与正文 · ${matchedChapters.length}`);
      for (const chapter of matchedChapters) {
        const item = group.createDiv({ cls: "moxu-result" });
        const head = item.createDiv({ cls: "moxu-result-head" });
        head.createEl("strong", { text: chapter.title });
        head.createSpan({ cls: "moxu-result-kind", text: `${chapter.wordCount} 字` });
        item.createEl("p", { cls: "moxu-result-text", text: (chapter.outline || chapter.summary || "只有标题").slice(0, 180) });
        const actions = item.createDiv({ cls: "moxu-result-actions" });
        actions.createEl("button", { cls: "moxu-link", text: "打开正文" }).addEventListener("click", () => this.navigateToChapter(chapter.path));
        actions.createEl("button", { cls: "moxu-link", text: "改章纲" }).addEventListener("click", () => void this.plugin.openOutline(chapter));
      }
    }
    const arcs = snapshot.arcs.filter((arc) => [arc.title, arc.goal, arc.conflict, arc.outcome]
      .filter(Boolean).join(" ").toLocaleLowerCase().includes(needle)).slice(0, 5);
    if (arcs.length) {
      const group = section(`卷与故事弧 · ${arcs.length}`);
      for (const arc of arcs) {
        const item = group.createDiv({ cls: "moxu-result" });
        const head = item.createDiv({ cls: "moxu-result-head" });
        head.createEl("strong", { text: arc.title });
        head.createSpan({ cls: "moxu-result-kind", text: "卷" });
        if (arc.goal) item.createEl("p", { cls: "moxu-result-text", text: arc.goal });
        item.createEl("button", { cls: "moxu-link", text: "打开卷笔记" }).addEventListener("click", () => void this.plugin.openNote(arc.path));
      }
    }
    const threads = snapshot.threads.filter((thread) => [thread.title, thread.summary, thread.deadline]
      .filter(Boolean).join(" ").toLocaleLowerCase().includes(needle)).slice(0, 6);
    if (threads.length) {
      const group = section(`伏笔 · ${threads.length}`);
      for (const thread of threads) {
        const item = group.createDiv({ cls: "moxu-result" });
        const head = item.createDiv({ cls: "moxu-result-head" });
        head.createEl("strong", { text: thread.title });
        head.createSpan({ cls: "moxu-result-kind", text: THREAD_LABELS[thread.status] ?? thread.status });
        if (thread.summary) item.createEl("p", { cls: "moxu-result-text", text: thread.summary });
        item.createEl("button", { cls: "moxu-link", text: "编辑伏笔" }).addEventListener("click", () => this.plugin.editThread(thread));
      }
    }
    if (!entities.length && !matchedChapters.length && !arcs.length && !threads.length) {
      this.emptyState(results, "没有找到", "换一个人名、地名、规则关键词或章节名试试。");
    }
  }

  /** Collapsed reference card that can reveal the note without leaving the chapter. */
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
      const excerpt = await this.readExcerpt(entity.path);
      if (!detail.isConnected) return;
      if (excerpt) detail.createEl("p", { cls: "moxu-ref-excerpt", text: excerpt });
      else detail.createEl("p", { cls: "moxu-muted", text: "笔记正文暂无可显示内容。" });
    });
  }

  private renderEntityDetail(detail: HTMLElement, entity: EntityRecord) {
    const fields: [string, string | undefined][] = [
      ["摘要", entity.summary],
      ["最新状态（可能晚于本章）", entity.state],
      ["欲望", entity.desire],
      ["恐惧", entity.fear],
      ["误判", entity.flaw],
      ["边界", entity.boundary],
      ["语言", entity.voice],
      ["规则", entity.rule],
      ["限制", entity.limit],
      ["代价", entity.cost],
    ];
    const values = fields.filter(([, value]) => value);
    if (values.length) {
      const list = detail.createDiv({ cls: "moxu-kv" });
      for (const [label, value] of values) {
        list.createSpan({ cls: "moxu-kv-label", text: label });
        list.createEl("p", { cls: "moxu-kv-value", text: value! });
      }
    }
    const actions = detail.createDiv({ cls: "moxu-ref-actions" });
    actions.createEl("button", { cls: "moxu-link", text: "打开笔记" }).addEventListener("click", () => void this.plugin.openNote(entity.path));
    actions.createEl("button", { cls: "moxu-link", text: "辅助窗格" }).addEventListener("click", () => void this.plugin.openNote(entity.path, true));
    actions.createEl("button", { cls: "moxu-link", text: "编辑要点" }).addEventListener("click", () => void this.plugin.editEntity(entity));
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

  private renderThreads(parent: HTMLElement) {
    const toolbar = parent.createDiv({ cls: "moxu-toolbar" });
    toolbar.createEl("h2", { cls: "moxu-toolbar-title", text: "埋设与兑现，都要能回到正文" });
    const views = toolbar.createDiv({ cls: "moxu-segmented", attr: { role: "group", "aria-label": "伏笔视图" } });
    for (const [value, label] of [["board", "看板"], ["list", "列表"]] as const) {
      const button = views.createEl("button", {
        cls: `moxu-segment ${this.threadView === value ? "is-active" : ""}`,
        text: label,
        attr: { "aria-pressed": this.threadView === value ? "true" : "false" },
      });
      button.addEventListener("click", () => { this.threadView = value; this.render(); });
    }
    const filter = toolbar.createEl("select", { cls: "moxu-thread-filter", attr: { "aria-label": "筛选伏笔" } });
    filter.createEl("option", { text: "全部", value: "all", attr: this.threadFilter === "all" ? { selected: "" } : {} });
    filter.createEl("option", { text: "只看逾期", value: "overdue", attr: this.threadFilter === "overdue" ? { selected: "" } : {} });
    filter.addEventListener("change", () => { this.threadFilter = filter.value === "overdue" ? "overdue" : "all"; this.render(); });
    const add = toolbar.createEl("button", { cls: "moxu-button", text: "新伏笔" });
    add.prepend(icon("plus", 14));
    add.addEventListener("click", () => void this.plugin.createForeshadow());
    const threads = this.plugin.snapshot!.threads;
    if (!threads.length) {
      this.emptyState(parent, "还没有伏笔笔记", "新建一条，或在任意设定笔记中加入 type: foreshadow。插件不会从正文自动猜伏笔。");
      return;
    }
    if (this.threadView === "board") this.renderThreadBoard(parent, threads);
    else this.renderThreadList(parent, threads);
  }

  /** 看板：列 = 未兑现 / 已兑现 / 已放弃；拖到另一列先确认，只改 status。 */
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
      for (const cardView of column.cards) {
        const thread = cardView.thread;
        const card = body.createEl("article", {
          cls: `moxu-thread-card thread-${column.status}`,
          attr: { role: "listitem", tabindex: "0", draggable: "true" },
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

  /** 按快照内容缓存文本检查，避免每次重绘整本重扫；内容变化时签名失效。 */
  private proofreadIssues(): ProofreadIssue[] {
    const chapters = this.plugin.snapshot?.chapters ?? [];
    const signature = chapters
      .map((chapter) => `${chapter.path}:${chapter.mtime}:${chapter.size}:${chapter.contentSha256 ?? ""}`)
      .join("|");
    if (this.proofreadCache?.signature === signature) return this.proofreadCache.issues;
    const issues = proofreadChapters(chapters.map((chapter) => ({
      path: chapter.path,
      title: chapter.title,
      body: chapter.body,
    })));
    this.proofreadCache = { signature, issues };
    return issues;
  }

  /** 未链接提及同样按快照缓存；实体别名变化也会使签名失效。 */
  private mentionGroups(): MentionGroup[] {
    const snapshot = this.plugin.snapshot;
    if (!snapshot) return [];
    const signature = [
      snapshot.chapters.map((chapter) => `${chapter.path}:${chapter.mtime}:${chapter.size}`).join("|"),
      snapshot.entities.map((entity) => `${entity.path}:${entity.title}:${entity.aliases.join(",")}`).join("|"),
    ].join("#");
    if (this.mentionCache?.signature === signature) return this.mentionCache.groups;
    const groups = findUnlinkedMentions(
      snapshot.chapters.map((chapter) => ({ path: chapter.path, title: chapter.title, body: chapter.body })),
      snapshot.entities.map((entity) => ({ path: entity.path, title: entity.title, aliases: entity.aliases, kind: entity.kind })),
    );
    this.mentionCache = { signature, groups };
    return groups;
  }

  private checksSection(parent: HTMLElement, label: string, count: number, open: boolean): HTMLElement {
    const details = parent.createEl("details", { cls: "moxu-checks-section" });
    details.open = open;
    const summary = details.createEl("summary");
    summary.createSpan({ cls: "moxu-checks-section-title", text: label });
    summary.createSpan({ cls: "moxu-count", text: String(count) });
    return details.createDiv({ cls: "moxu-checks-section-body" });
  }

  /** 片段高亮不依赖 Markdown 渲染，深色主题下也不会糊成一片。 */
  private renderProofSnippet(parent: HTMLElement, issue: ProofreadIssue) {
    const snippet = parent.createEl("p", { cls: "moxu-proof-snippet" });
    const chars = [...issue.snippet];
    const start = Math.max(0, issue.matchStart);
    const end = Math.min(chars.length, start + [...issue.match].length);
    snippet.append(document.createTextNode(chars.slice(0, start).join("")));
    snippet.createEl("mark", { cls: "moxu-proof-hit", text: chars.slice(start, end).join("") });
    snippet.append(document.createTextNode(chars.slice(end).join("")));
  }

  private renderChecks(parent: HTMLElement) {
    const toolbar = parent.createDiv({ cls: "moxu-toolbar" });
    toolbar.createEl("h2", { cls: "moxu-toolbar-title", text: "核对线索，不替你审判文学" });
    const refresh = toolbar.createEl("button", { cls: "moxu-button", text: "重新扫描" });
    refresh.prepend(icon("refresh", 14));
    refresh.addEventListener("click", () => void this.refresh());
    const reorder = toolbar.createEl("button", { cls: "moxu-button", text: "整理顺序" });
    reorder.addEventListener("click", () => void this.plugin.openReorder().catch((error) => new Notice(error instanceof Error ? error.message : String(error))));
    if (this.plugin.knowledgeResult) {
      const knowledge = toolbar.createEl("button", { cls: "moxu-button", text: `知识库 ${this.plugin.knowledgeResult.metrics.needsReview} 项待分流` });
      knowledge.addEventListener("click", () => {
        if (this.isSidebarView()) {
          this.companionTab = "more";
          this.companionTool = "knowledge";
        } else {
          this.tab = "knowledge";
        }
        this.tabTouched = true;
        this.render();
      });
    }

    const issues = this.issues();
    if (this.plugin.snapshot!.invalid.length) {
      for (const invalid of this.plugin.snapshot!.invalid) {
        issues.push({ code: "invalid-yaml", severity: "warning", path: invalid.path, message: invalid.message });
      }
    }
    const ignoredKeys = this.plugin.proofreadIgnores;
    const allText = this.proofreadIssues();
    const isIgnored = (issue: ProofreadIssue) => isProofreadIssueIgnored(issue, ignoredKeys);
    const textIssues = allText.filter((issue) => !isIgnored(issue));
    const ignored = allText.filter(isIgnored);
    const mentions = this.mentionGroups();
    const mentionTotal = mentions.reduce((sum, group) => sum + group.total, 0);

    // 结构
    const structure = this.checksSection(parent, "结构", issues.length, true);
    if (!issues.length) {
      structure.createEl("p", { cls: "moxu-muted", text: "没有发现结构性问题。这不代表稿件没有文学或逻辑问题，只说明顺序、伏笔证据和链接目标没有触发当前规则。" });
    } else {
      const list = structure.createDiv({ cls: "moxu-issue-list" });
      for (const issue of issues) {
        const item = list.createEl("article", { cls: `moxu-issue severity-${issue.severity}` });
        item.createSpan({ cls: "moxu-issue-dot", attr: { "aria-hidden": "true" } });
        const body = item.createDiv({ cls: "moxu-issue-body" });
        body.createEl("p", { text: issue.message });
        const meta = body.createDiv({ cls: "moxu-issue-meta" });
        const file = meta.createEl("button", { cls: "moxu-link", text: this.plugin.repo.displayTitle(issue.path) });
        file.addEventListener("click", () => void this.plugin.openNote(issue.path));
        if (issue.evidence) meta.createSpan({ text: issue.evidence });
        if (issue.chapterPath && issue.chapterPath !== issue.path) {
          const jump = meta.createEl("button", { cls: "moxu-link", text: "定位章节" });
          jump.addEventListener("click", () => this.navigateToChapter(issue.chapterPath!));
        }
      }
    }

    // 文本（报告式，只提示；不提供自动改写）
    const textSection = this.checksSection(parent, "文本", textIssues.length, textIssues.length <= 20);
    const ruleSummary = PROOFREAD_RULES
      .map((rule) => ({ rule, count: textIssues.filter((issue) => issue.rule === rule.id).length }))
      .filter((entry) => entry.count > 0);
    if (ruleSummary.length) {
      textSection.createEl("p", {
        cls: "moxu-muted",
        text: ruleSummary.map((entry) => `${entry.rule.label} ${entry.count}`).join(" · "),
      });
    }
    if (!textIssues.length) {
      textSection.createEl("p", { cls: "moxu-muted", text: "没有命中当前文本规则。校对只在本机运行，只列出、不自动改稿。" });
    } else {
      const list = textSection.createDiv({ cls: "moxu-proof-list" });
      for (const issue of textIssues.slice(0, 200)) {
        const row = list.createEl("article", { cls: "moxu-proof-issue" });
        const meta = row.createDiv({ cls: "moxu-proof-meta" });
        meta.createSpan({ text: `${issue.chapterTitle} · 第 ${issue.line} 行` });
        meta.createSpan({ cls: "moxu-proof-rule", text: issue.ruleLabel });
        this.renderProofSnippet(row, issue);
        const actions = row.createDiv({ cls: "moxu-proof-actions" });
        actions.createEl("button", { cls: "moxu-link", text: "打开" }).addEventListener("click", () => {
          void this.plugin.openChapterAtLine(issue.path, issue.line);
        });
        actions.createEl("button", { cls: "moxu-link", text: "忽略" }).addEventListener("click", () => {
          void this.plugin.ignoreProofreadIssue(issue.key, issue.legacyKey);
        });
      }
      if (textIssues.length > 200) {
        textSection.createEl("p", { cls: "moxu-muted", text: `仅显示前 200 条，共 ${textIssues.length} 条。` });
      }
      textSection.createEl("p", { cls: "moxu-muted moxu-proof-note", text: "点击“打开”会把光标定位到对应行（±1 行误差请以原文为准）；“忽略”只写入插件派生数据，不改笔记。" });
    }

    // 提及（实体 → 章节 → 次数）
    const mentionSection = this.checksSection(parent, "提及", mentionTotal, mentionTotal <= 20);
    if (!mentions.length) {
      mentionSection.createEl("p", { cls: "moxu-muted", text: "没有发现未链接的人物、地点、规则或势力提及。已链接处与代码块不计。" });
    } else {
      mentionSection.createEl("p", { cls: "moxu-muted", text: "只报信息，不自动补链；别名归并到同一实体，短于 2 字的名称默认忽略。" });
      const list = mentionSection.createDiv({ cls: "moxu-mention-list" });
      for (const group of mentions) {
        const card = list.createEl("details", { cls: "moxu-mention-group" });
        card.open = mentions.length <= 4;
        const summary = card.createEl("summary");
        summary.createSpan({ cls: "moxu-mention-title", text: group.entityTitle });
        summary.createSpan({ cls: "moxu-count", text: String(group.total) });
        const chapters = card.createDiv({ cls: "moxu-mention-chapters" });
        for (const chapter of group.chapters) {
          const row = chapters.createDiv({ cls: "moxu-mention-row" });
          const open = row.createEl("button", {
            cls: "moxu-link",
            text: `${chapter.chapterTitle} · ${chapter.count} 次`,
            attr: { "aria-label": `打开 ${chapter.chapterTitle} 第 ${chapter.occurrences[0]?.line ?? 1} 行` },
          });
          open.addEventListener("click", () => {
            const first = chapter.occurrences[0];
            if (first) void this.plugin.openChapterAtLine(chapter.path, first.line);
            else void this.plugin.openChapter(chapter.path);
          });
        }
      }
    }

    // 已忽略（可恢复）
    if (ignored.length) {
      const ignoredSection = this.checksSection(parent, "已忽略", ignored.length, false);
      const list = ignoredSection.createDiv({ cls: "moxu-proof-list" });
      for (const issue of ignored) {
        const row = list.createEl("article", { cls: "moxu-proof-issue is-ignored" });
        const meta = row.createDiv({ cls: "moxu-proof-meta" });
        meta.createSpan({ text: `${issue.chapterTitle} · 第 ${issue.line} 行 · ${issue.ruleLabel}` });
        const actions = row.createDiv({ cls: "moxu-proof-actions" });
        actions.createEl("button", { cls: "moxu-link", text: "恢复" }).addEventListener("click", () => {
          void this.plugin.restoreProofreadIssue(issue.key, issue.legacyKey);
        });
      }
    }
  }

  private emptyState(parent: HTMLElement, title: string, description: string) {
    const empty = parent.createDiv({ cls: "moxu-empty" });
    empty.createEl("h3", { text: title });
    empty.createEl("p", { text: description });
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
    this.closed = true;
    this.navigationGeneration++;
    this.projectGeneration++;
    this.unregisterWords?.();
    clearTimeout(this.refreshTimer);
    this.resizeObserver?.disconnect();
  }
}
