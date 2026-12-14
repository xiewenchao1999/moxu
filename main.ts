import { Notice, Plugin, TFile, TFolder, WorkspaceLeaf } from "obsidian";
import { NovelRepository, type VaultSnapshot } from "./src/vault/repository";
import { KnowledgeRepository, refreshKnowledgeArtifacts as refreshKnowledgeArtifactsSafely } from "./src/vault/knowledge-repository";
import type { KnowledgeScanResult, Vocabulary } from "./src/knowledge/types";
import { defaultVocabulary } from "./src/knowledge/vocabulary";
import type { ArcRecord, ChapterRecord, EntityRecord, ForeshadowRecord, ProjectRecord, ReorderPlan } from "./src/domain/types";
import { executeReorder, formatReorderFailure, planReorder } from "./src/domain/continuity";
import { assertExportable, buildExportPreview, compileManuscript, safeFileName, uniquePath } from "./src/domain/export";
import { toWikilink } from "./src/domain/properties";
import { countWords, sortChapters } from "./src/domain/manuscript";
import { applyPremiseSave, nextChapterOrder, outlineSaveValues, PROJECT_SUBFOLDERS } from "./src/domain/planning";
import { changeNoteTemplate, type ChangeRecord } from "./src/domain/changes";
import { SessionWordTracker } from "./src/domain/word-tracker";
import {
  addDailyWords,
  averageWords,
  dailyWords,
  dateKey,
  normalizeWritingHistory,
  recentDays,
  trimHistory,
  type WritingHistory,
} from "./src/domain/writing-history";
import { SnapshotGate } from "./src/vault/snapshot-gate";
import { MoxuView, VIEW_TYPE_MOXU } from "./src/ui/view";
import { MoxuSettingTab } from "./src/ui/settings";
import {
  ChapterSuggestModal,
  ConfirmModal,
  ExportPreviewModal,
  FolderSuggestModal,
  ProjectModal,
  ReorderModal,
  TextPromptModal,
  ThreadSuggestModal,
  type ProjectModalPrefill,
} from "./src/ui/modals";
import { PropertyCenterModal, type PropertyCandidate, type PropertyTarget } from "./src/ui/property-modal";
import { kindFromType, propertyTargetPath, suggestOrder, type PropertyField } from "./src/domain/property-schema";
import { metadataPrefix, parseFrontmatter } from "./src/domain/frontmatter";
import { sha256Hex } from "./src/knowledge/sha256";
import { chapterBoundaryMessage, findChangedChapters, revealAndActivateLeaf, selectionDraft, type ChapterVersionSnapshot } from "./src/ui/interaction-model";
import { DEFAULT_SETTINGS, normalizeSettings, type MoxuSettings } from "./src/domain/settings";

/** 校对忽略项只接受非空字符串，并限制总量，避免 data.json 被异常数据撑大。 */
function normalizeIgnoreKeys(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const keys = value
    .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    .map((item) => item.trim());
  return [...new Set(keys)].slice(0, 5000);
}

export default class MoxuPlugin extends Plugin {
  override settings: MoxuSettings = { ...DEFAULT_SETTINGS };
  repo!: NovelRepository;
  knowledge!: KnowledgeRepository;
  knowledgeResult?: KnowledgeScanResult;
  knowledgeWarning?: string;
  knowledgeVocabulary: Vocabulary = defaultVocabulary();
  projects: ProjectRecord[] = [];
  currentProject?: ProjectRecord;
  snapshot?: VaultSnapshot;
  private projectListeners = new Set<(reason?: "project-switch") => void>();
  private wordTracker = new SessionWordTracker();
  private wordQueues = new Map<string, Promise<void>>();
  private snapshotGate = new SnapshotGate();
  private settingsWarning?: string;
  /** 写作历史是派生数据，存放在插件 data.json，可删除重建。 */
  writingHistory: WritingHistory = {};
  /** 校对忽略项同样是派生数据，键由“路径+规则+片段”组成。 */
  proofreadIgnores = new Set<string>();
  private historySaveTimer?: ReturnType<typeof setTimeout>;

  override async onload() {
    await this.loadSettings();
    this.repo = new NovelRepository(this.app);
    this.knowledge = new KnowledgeRepository(this.app, this.repo);
    this.knowledge.constructorEvents();
    this.registerView(VIEW_TYPE_MOXU, (leaf) => new MoxuView(leaf, this));
    this.addRibbonIcon("book-open", "打开墨序写作台", () => void this.activateView());
    this.addSettingTab(new MoxuSettingTab(this.app, this));

    const command = (id: string, name: string, action: () => Promise<unknown> | unknown) =>
      this.addCommand({ id, name, callback: () => this.runAction(async () => action()) });
    command("open-moxu", "打开墨序写作台（主区域）", () => this.activateView());
    command("open-companion", "打开写作伴侣（右侧边栏）", () => this.openCompanion());
    command("writing-mode", "进入写作模式（正文 + 写作伴侣）", () => this.enterWritingMode());
    command("new-project", "新建作品", () => this.createProject());
    command("adopt-project", "接管现有作品", () => this.adoptProject());
    command("new-chapter", "新建章节", () => this.createChapter());
    command("new-thread", "新建伏笔", () => this.createForeshadow());
    command("new-change", "新建人物变化记录", () => this.createChange());
    command("chapter-changes", "为当前章节记录人物选择与变化", () => this.createChangeForActiveChapter());
    command("reorder", "整理章节顺序（预览后写入 order）", () => this.openReorder());
    command("export", "导出干净 Markdown 手稿", () => this.exportManuscript());
    command("generate-bases", "生成原生 Bases 视图", () => this.generateBases());
    command("knowledge-init", "初始化知识库目录（收件箱/素材/参考/附件）", () => this.initializeKnowledgeBase());
    command("knowledge-scan", "扫描知识库（只读预览）", () => this.scanKnowledge());
    command("knowledge-rebuild", "重建知识库索引与标记（仅 _moxu 派生物）", () => this.rebuildKnowledge());
    command("knowledge-context", "为当前作品生成只读 Agent 上下文包", () => this.generateKnowledgeContext());
    command("knowledge-agents", "生成 _moxu/AGENTS.md 交接契约", () => this.generateKnowledgeAgents());
    command("knowledge-trae-rule", "安装 Trae 知识库项目规则（需确认）", () => this.installKnowledgeTraeRule());
    command("knowledge-clear-marks", "清空派生标记（不删除笔记或规则）", () => this.clearKnowledgeMarks());
    command("knowledge-rules", "编辑归宿规则并预览差异（确认后保存）", () => this.editKnowledgeRules());
    command("knowledge-replay", "预览上一版与当前规则的重放差异", () => this.replayKnowledgeRules());
    command("knowledge-rollback", "预览并回退到上一版规则（生成新版本）", () => this.rollbackKnowledgeRules());
    command("chapter-properties", "编辑当前章节全部属性（中文表单）", () => this.editActiveChapter());
    command("note-properties", "编辑当前笔记属性（中文表单）", () => this.editActiveProperties());
    command("edit-project", "编辑当前作品属性", () => this.editProjectFromCurrent());
    command("link-plant", "将当前章节设为某伏笔的埋设章节", () => this.linkCurrentChapter("planted"));
    command("link-payoff", "将当前章节设为某伏笔的兑现章节", () => this.linkCurrentChapter("payoff"));
    command("chapter-outline", "编辑当前章纲", () => this.editActiveOutline());
    command("new-arc", "新建卷/故事弧", () => this.createArc());
    command("new-entity", "新建人物", () => this.createEntity("character"));
    command("new-background", "新建故事背景", () => this.createEntity("background"));
    command("new-rule", "新建世界规则", () => this.createEntity("rule"));
    command("edit-premise", "编辑故事前提", () => this.editPremise());
    this.addCommand({
      id: "selection-to-change",
      name: "将选中文字记为人物变化证据",
      editorCallback: (editor, ctx) => this.runAction(() => this.createChangeFromSelection(editor.getSelection(), ctx.file?.path)),
    });
    this.addCommand({
      id: "selection-to-entity",
      name: "用选中文字新建人物",
      editorCallback: (editor) => this.runAction(() => this.createEntityFromSelection("character", editor.getSelection())),
    });

    this.registerEvent(this.app.workspace.on("editor-menu", (menu, editor, ctx) => {
      const draft = selectionDraft(editor.getSelection());
      menu.addSeparator();
      menu.addItem((item) => item
        .setTitle("墨序：记为变化证据")
        .setIcon("git-compare")
        .setDisabled(!draft)
        .onClick(() => void this.createChangeFromSelection(editor.getSelection(), ctx.file?.path)));
      menu.addItem((item) => item
        .setTitle("墨序：用选区新建人物")
        .setIcon("user-plus")
        .setDisabled(!draft)
        .onClick(() => void this.createEntityFromSelection("character", editor.getSelection())));
    }));

    // File-tree entries replace most command-palette trips: the folder or note
    // the writer is already looking at becomes the target.
    this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => {
      if (file instanceof TFolder) {
        menu.addItem((item) => item.setTitle("墨序：在此新建作品").onClick(() => void this.createProject({ folder: file.path, title: file.name })));
        menu.addItem((item) => item.setTitle("墨序：接管此文件夹为作品").onClick(() => void this.adoptProject({ folder: file.path, title: file.name })));
        return;
      }
      if (!(file instanceof TFile) || file.extension !== "md") return;
      menu.addItem((item) => item.setTitle("墨序：编辑中文属性").onClick(() => void this.editProperties(file)));
      if (!this.projectForPath(file.path)) {
        menu.addItem((item) => item.setTitle("墨序：接管所在文件夹为作品").onClick(() => void this.adoptProject({
          folder: file.parent?.path ?? "",
          title: file.parent?.name ?? file.basename,
        })));
      }
    }));

    this.registerEvent(this.app.workspace.on("file-open", (file) => {
      this.trackWords(file);
      void this.followActiveNote(file);
    }));
    this.registerEvent(this.app.vault.on("modify", (file) => {
      if (file instanceof TFile) this.trackWords(file);
    }));
    this.app.workspace.onLayoutReady(() => {
      if (this.settingsWarning) new Notice(this.settingsWarning, 12000);
      void this.initializeProjects().then(async () => {
        if (!this.settings.activeProject) return;
        // A restored workbench may already exist in the main area; the writing
        // companion is separate and should still be available beside the prose.
        const hasCompanion = this.app.workspace.getLeavesOfType(VIEW_TYPE_MOXU)
          .some((leaf) => this.isLeafInSidebar(leaf));
        if (!hasCompanion && this.settings.autoOpenCompanion) await this.openCompanion(false);
      }).then(async () => {
        if (this.app.vault.getFileByPath(this.knowledge.path("rules.json")) instanceof TFile) {
          await this.scanKnowledge();
        }
      }).catch((error) => {
        console.error("Moxu: initialization failed", error);
      });
    });
  }

  override onunload() {
    this.knowledge?.dispose();
    if (this.historySaveTimer) {
      clearTimeout(this.historySaveTimer);
      this.historySaveTimer = undefined;
      void this.saveSettings().catch(() => undefined);
    }
    this.app.workspace.detachLeavesOfType(VIEW_TYPE_MOXU);
  }

  async loadSettings() {
    let saved: unknown = null;
    try {
      saved = await this.loadData();
    } catch (error) {
      this.settingsWarning = `墨序设置读取失败，已临时使用默认值；原 data.json 未被覆盖。请检查文件权限或修复后重载：${error instanceof Error ? error.message : String(error)}`;
      console.error("Moxu: settings load failed; using defaults", error);
    }
    this.settings = normalizeSettings(saved);
    const data = saved && typeof saved === "object" && !Array.isArray(saved)
      ? saved as Record<string, unknown>
      : {};
    // 历史与忽略项都是派生数据：结构损坏时归零，不让读取失败影响插件启动。
    this.writingHistory = normalizeWritingHistory(data.writingHistory);
    this.proofreadIgnores = new Set(normalizeIgnoreKeys(data.proofreadIgnores));
  }

  async saveSettings() {
    await this.saveData({
      ...this.settings,
      writingHistory: this.writingHistory,
      proofreadIgnores: [...this.proofreadIgnores],
    });
  }

  /** 写作量按日累计后延迟落盘，避免每次按键都写 data.json。 */
  private scheduleHistorySave() {
    clearTimeout(this.historySaveTimer);
    this.historySaveTimer = setTimeout(() => {
      this.historySaveTimer = undefined;
      // 保留约 400 天，避免派生数据无限增长；裁剪不影响笔记。
      this.writingHistory = trimHistory(this.writingHistory, dateKey(new Date()), 400);
      void this.saveSettings().catch((error) => console.warn("Moxu: unable to persist writing history", error));
    }, 800);
  }

  /** 近 N 天写作量（升序，缺省补 0），供热力图与日均使用。 */
  recentWriting(projectPath: string, days: number) {
    return recentDays(this.writingHistory, projectPath, dateKey(new Date()), days);
  }

  averageWriting(projectPath: string, days: number): number {
    return averageWords(this.recentWriting(projectPath, days));
  }

  async ignoreProofreadIssue(key: string, legacyKey?: string): Promise<void> {
    if (!key) return;
    let changed = false;
    // 用新键记录忽略的同时清掉同一处的旧键，下次落盘即完成迁移。
    if (legacyKey && this.proofreadIgnores.delete(legacyKey)) changed = true;
    if (!this.proofreadIgnores.has(key)) {
      this.proofreadIgnores.add(key);
      changed = true;
    }
    if (!changed) return;
    await this.saveSettings();
    this.notifyProjectChanged();
  }

  async restoreProofreadIssue(key: string, legacyKey?: string): Promise<void> {
    let changed = this.proofreadIgnores.delete(key);
    if (legacyKey && this.proofreadIgnores.delete(legacyKey)) changed = true;
    if (!changed) return;
    await this.saveSettings();
    this.notifyProjectChanged();
  }

  async setFollowActiveNote(value: boolean) {
    this.settings.followActiveNote = value;
    await this.saveSettings();
  }

  async setAutoOpenCompanion(value: boolean) {
    this.settings.autoOpenCompanion = value;
    await this.saveSettings();
  }

  todayWords(projectPath: string): number {
    // 从 data.json 的按日历史读取；跨天自动归零，关闭重开仍保留当天数值。
    return dailyWords(this.writingHistory, projectPath, dateKey(new Date()));
  }

  onProjectChanged(listener: (reason?: "project-switch") => void) {
    this.projectListeners.add(listener);
    return () => this.projectListeners.delete(listener);
  }

  private notifyProjectChanged(reason?: "project-switch") {
    this.projectListeners.forEach((listener) => listener(reason));
  }

  private wordListeners = new Set<(projectPath: string, todayWords: number) => void>();

  onWordsChanged(listener: (projectPath: string, todayWords: number) => void): () => void {
    this.wordListeners.add(listener);
    return () => { this.wordListeners.delete(listener); };
  }

  reportError(error: unknown): void {
    new Notice(error instanceof Error ? error.message : String(error), 10000);
  }

  runAction(action: () => Promise<unknown>): void {
    void action().catch((error) => this.reportError(error));
  }

  private async confirm(title: string, message: string, confirmText: string): Promise<boolean> {
    const { ConfirmModal } = await import("./src/ui/modals");
    const modal = new ConfirmModal(this.app, title, message, confirmText, async () => undefined);
    modal.open();
    return modal.result;
  }

  async initializeProjects() {
    this.projects = await this.repo.findProjects();
    this.currentProject = this.projects.find((p) => p.path === this.settings.activeProject) ?? this.projects[0];
    if (this.currentProject) {
      this.settings.activeProject = this.currentProject.path;
      await this.reloadSnapshot();
    }
    this.notifyProjectChanged();
  }

  /** Project switches invalidate every inline outline editor in every view. */
  canLeaveProject(): boolean {
    return this.app.workspace.getLeavesOfType(VIEW_TYPE_MOXU)
      .every((leaf) => !(leaf.view instanceof MoxuView) || leaf.view.canLeaveCurrentChapter());
  }

  async selectProject(path: string): Promise<boolean> {
    const project = this.projects.find((p) => p.path === path);
    if (!project) throw new Error("找不到作品索引，请重新扫描。");
    const switched = this.currentProject?.path !== path;
    if (switched && !this.canLeaveProject()) return false;
    this.snapshotGate.begin(project.path);
    this.snapshot = undefined;
    this.currentProject = project;
    this.settings.activeProject = path;
    await this.saveSettings();
    await this.reloadSnapshot();
    this.notifyProjectChanged(switched ? "project-switch" : undefined);
    return true;
  }

  async reloadSnapshot(freshReads = false): Promise<VaultSnapshot | undefined> {
    const project = this.currentProject;
    if (!project) {
      this.snapshot = undefined;
      return undefined;
    }
    const request = this.snapshotGate.begin(project.path);
    const discovered = await this.repo.findProjects([project.path]);
    if (!this.snapshotGate.isCurrent(project.path, request) || this.currentProject?.path !== project.path) return undefined;
    const freshProject = discovered.find((item) => item.path === project.path);
    if (!freshProject) {
      this.currentProject = undefined;
      this.snapshot = undefined;
      this.notifyProjectChanged("project-switch");
      return undefined;
    }
    this.projects = [
      ...this.projects.map((item) => discovered.find((candidate) => candidate.path === item.path) ?? item),
      ...discovered.filter((item) => !this.projects.some((current) => current.path === item.path)),
    ];
    this.currentProject = freshProject;
    const previousPaths = new Set(this.snapshot?.chapters.map((c) => c.path) ?? []);
    const next = await this.repo.loadSnapshot(freshProject, true, freshReads);
    if (!this.snapshotGate.isCurrent(freshProject.path, request) || this.currentProject?.path !== freshProject.path) return undefined;
    this.snapshot = next;
    for (const chapter of next.chapters) {
      if (!previousPaths.has(chapter.path)) this.wordTracker.update(chapter.path, chapter.wordCount);
    }
    return next;
  }

  /** The full planning workbench belongs in the main area, not the narrow sidebar. */
  async activateView(focus = true) {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE_MOXU).find((candidate) => !this.isLeafInSidebar(candidate));
    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE_MOXU, active: focus });
    }
    if (focus) await workspace.revealLeaf(leaf);
    return leaf;
  }

  /** The compact writing companion lives in the right sidebar beside the prose. */
  async openCompanion(focus = true) {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE_MOXU).find((candidate) => this.isLeafInSidebar(candidate));
    if (!leaf) {
      const right = workspace.getRightLeaf(false);
      if (!right) return;
      leaf = right;
      await leaf.setViewState({ type: VIEW_TYPE_MOXU, active: true });
    }
    workspace.rightSplit.expand();
    if (focus) {
      await workspace.revealLeaf(leaf);
      return leaf;
    }
    // Reveal the companion so it is the visible sidebar tab, then return focus
    // to the editor the writer was actually using.
    const editor = workspace.getMostRecentLeaf(workspace.rootSplit);
    await workspace.revealLeaf(leaf);
    if (editor && editor !== leaf) await workspace.revealLeaf(editor);
    return leaf;
  }

  isLeafInSidebar(leaf: WorkspaceLeaf): boolean {
    return leaf.getRoot() !== this.app.workspace.rootSplit;
  }

  private leafFile(leaf: WorkspaceLeaf | null): TFile | undefined {
    return (leaf?.view as unknown as { file?: TFile } | undefined)?.file;
  }

  /**
   * Open a note in the main area. A new tab keeps the active chapter and the
   * workbench alive; letting `getLeaf(false)` pick the sidebar leaf would
   * replace the writing companion itself.
   */
  async openNote(path: string, preferSplit = false): Promise<boolean> {
    const file = this.app.vault.getFileByPath(path);
    if (!file) {
      new Notice(`找不到笔记：${path}`);
      return false;
    }
    const existing = this.app.workspace.getLeavesOfType("markdown")
      .find((leaf) => !this.isLeafInSidebar(leaf) && this.leafFile(leaf)?.path === path);
    if (existing) {
      await this.revealChapterLeaf(existing);
      return true;
    }
    const leaf = preferSplit
      ? this.app.workspace.getLeaf("split")
      : this.app.workspace.getLeaf("tab");
    await leaf.openFile(file);
    await this.revealChapterLeaf(leaf);
    return true;
  }

  private async revealChapterLeaf(leaf: WorkspaceLeaf): Promise<void> {
    await revealAndActivateLeaf(this.app.workspace, leaf);
  }

  /** Navigate the current main-area chapter editor when possible, else open a tab. */
  async openChapter(path: string): Promise<boolean> {
    if (!this.snapshot?.chapters.some((chapter) => chapter.path === path)) {
      new Notice(chapterBoundaryMessage("missing")!);
      return false;
    }
    const file = this.app.vault.getFileByPath(path);
    if (!file) {
      new Notice(`找不到章节：${path}`);
      return false;
    }
    const existing = this.app.workspace.getLeavesOfType("markdown")
      .find((leaf) => !this.isLeafInSidebar(leaf) && this.leafFile(leaf)?.path === path);
    if (existing) {
      await this.revealChapterLeaf(existing);
      return true;
    }
    const project = this.currentProject;
    const recent = this.app.workspace.getMostRecentLeaf(this.app.workspace.rootSplit);
    const currentPath = this.leafFile(recent)?.path;
    if (recent && currentPath && project && this.repo.isInside(currentPath, project.chapterFolder)) {
      await recent.openFile(file);
      await this.revealChapterLeaf(recent);
      return true;
    }
    return this.openNote(path);
  }

  /** 打开章节并把编辑器光标定位到指定行（1 起算）；失败时退化为普通打开。 */
  async openChapterAtLine(path: string, line: number): Promise<boolean> {
    const opened = await this.openChapter(path);
    if (!opened) return false;
    const leaf = this.app.workspace.getLeavesOfType("markdown")
      .find((candidate) => !this.isLeafInSidebar(candidate) && this.leafFile(candidate)?.path === path);
    // 不导入 MarkdownView：用编辑器的最小结构做鸭子类型，避免测试桩缺类。
    const editor = (leaf?.view as unknown as {
      editor?: {
        lineCount(): number;
        setCursor(position: { line: number; ch: number }): void;
        scrollIntoView?(range: unknown, center?: boolean): void;
        focus?(): void;
      };
    } | undefined)?.editor;
    if (!editor) return true;
    const target = Math.max(0, Math.min(Math.max(0, Math.round(line) - 1), Math.max(0, editor.lineCount() - 1)));
    editor.setCursor({ line: target, ch: 0 });
    editor.scrollIntoView?.({ from: { line: target, ch: 0 }, to: { line: target, ch: 0 } }, true);
    editor.focus?.();
    return true;
  }

  /**
   * 拖拽排序的写入端：先重新读取快照，按完整顺序生成变更集，再逐章预检/写入 order。
   * 任一章在预览后被外部修改，预检会中止全部写入。
   */
  async reorderChapters(
    orderedPaths: string[],
    expectedVersions?: ReadonlyMap<string, ChapterVersionSnapshot>,
  ): Promise<ReorderPlan> {
    const project = this.requireProject();
    const snapshot = await this.reloadSnapshot(true);
    if (!snapshot || this.currentProject?.path !== project.path) {
      throw new Error("作品已切换或刷新过期，请重新拖拽。");
    }
    // 预览后若章节被外部修改或删除，直接中止，不回退到“按最新内容继续写”。
    if (expectedVersions) {
      const changed = findChangedChapters(expectedVersions, snapshot.chapters);
      if (changed.length) {
        const names = changed.slice(0, 3).map((path) => this.repo.displayTitle(path)).join("、");
        throw new Error(`文件已变化：${names}${changed.length > 3 ? ` 等 ${changed.length} 章` : ""} 在拖拽预览后被修改或删除；已中止写入，请重新拖拽。`);
      }
    }
    const plan = planReorder(snapshot.chapters, orderedPaths);
    if (!plan.updates.length) {
      new Notice("顺序没有变化。");
      return plan;
    }
    const expected = new Map(snapshot.chapters.map((chapter) => [chapter.path, {
      mtime: chapter.mtime,
      contentSha256: chapter.contentSha256,
      metadataSha256: chapter.metadataSha256,
    }]));
    const result = await executeReorder(
      plan.updates,
      expected,
      (path, order, version) => this.repo.updateOrder(path, order, version),
      (path, version) => this.repo.preflightVersion(path, version),
    );
    await this.reloadSnapshot();
    this.notifyProjectChanged();
    if (result.failed) throw new Error(formatReorderFailure(result));
    new Notice(`已更新 ${result.completed.length} 个 order 属性。`);
    return plan;
  }

  async openNoteInSplit(path: string): Promise<void> {
    if (!this.snapshot?.chapters.some((chapter) => chapter.path === path)) {
      new Notice(chapterBoundaryMessage("missing")!);
      return;
    }
    const file = this.app.vault.getFileByPath(path);
    if (!file) {
      new Notice(`找不到笔记：${path}`);
      return;
    }
    const main = this.app.workspace.getMostRecentLeaf(this.app.workspace.rootSplit);
    const leaf = main
      ? this.app.workspace.createLeafBySplit(main, "vertical")
      : this.app.workspace.getLeaf("split");
    await leaf.openFile(file);
    await this.revealChapterLeaf(leaf);
  }

  /** One command that prepares the actual writing layout. */
  async enterWritingMode(): Promise<void> {
    if (!this.currentProject) {
      await this.activateView();
      return;
    }
    const snapshot = this.snapshot ?? await this.reloadSnapshot();
    const ordered = sortChapters(snapshot?.chapters ?? []);
    const active = this.app.workspace.getActiveFile();
    const target = ordered.find((chapter) => chapter.path === active?.path) ?? ordered[0];
    const companion = await this.openCompanion(false);
    if (companion?.view instanceof MoxuView) companion.view.showWriteTab();
    if (!target) {
      new Notice("作品里还没有章节；可以先在大纲中新建一章。");
      await this.activateView();
      return;
    }
    const existing = this.app.workspace.getLeavesOfType("markdown")
      .find((leaf) => !this.isLeafInSidebar(leaf) && this.leafFile(leaf)?.path === target.path);
    if (existing) await this.revealChapterLeaf(existing);
    else await this.openChapter(target.path);
  }

  /** Right-click a chapter: show its plan and cast in the sidebar without leaving the note. */
  async showChapterInCompanion(path: string): Promise<void> {
    const companion = await this.openCompanion(true);
    if (companion?.view instanceof MoxuView) companion.view.focusChapter(path);
  }

  /** The project that owns a path, if any. */
  projectForPath(path: string): ProjectRecord | undefined {
    return this.projects.find((project) => project.path === path
      || this.repo.isInside(path, project.folder)
      || this.repo.isInside(path, project.chapterFolder));
  }

  /** Keep the writing desk on the project whose notes the writer just opened. */
  private async followActiveNote(file: TFile | null) {
    if (!file || !this.settings.followActiveNote) return;
    const owner = this.projectForPath(file.path);
    if (!owner || owner.path === this.currentProject?.path) return;
    try {
      await this.selectProject(owner.path);
    } catch (error) {
      console.error("Moxu: following the active note failed", error);
    }
  }

  async createProject(prefill: ProjectModalPrefill = {}) {
    new ProjectModal(this.app, this.repo, "new", (title, folder, chapterFolder, scaffold) =>
      this.writeProject("new", title, folder, chapterFolder, scaffold), prefill).open();
  }

  async adoptProject(prefill: ProjectModalPrefill = {}) {
    new ProjectModal(this.app, this.repo, "adopt", (title, folder, chapterFolder) =>
      this.writeProject("adopt", title, folder, chapterFolder, false), prefill).open();
  }

  private async writeProject(mode: "new" | "adopt", title: string, folder: string, chapterFolder: string, scaffold: boolean) {
    folder = this.repo.assertVaultRelativePath(folder, "作品文件夹");
    chapterFolder = this.repo.assertVaultRelativePath(chapterFolder, "正文文件夹");
    const exportFolder = this.repo.assertVaultRelativePath(`${folder}/导出`, "导出文件夹");
    if (chapterFolder === exportFolder) throw new Error("正文文件夹和导出文件夹不能相同；请选择另一个正文目录。");
    if (mode === "adopt" && !this.repo.folderExists(folder)) throw new Error("作品文件夹不存在，请先选择已有目录。");
    if (mode === "adopt") {
      // 目录里已有作品索引（type: project）时直接复用，避免下拉出现同名重复作品。
      const existing = await this.repo.projectIndexesInFolder(folder);
      if (existing.length) {
        const reuse = existing.find((project) => project.title === title)
          ?? [...existing].sort((a, b) => a.path.localeCompare(b.path))[0];
        this.projects = [
          ...this.projects.filter((project) => !existing.some((item) => item.path === project.path)),
          ...existing,
        ];
        const switched = await this.selectProject(reuse.path);
        if (!switched) {
          new Notice(`该文件夹已有作品索引「${reuse.title}」；当前章纲尚未保存，暂未切换，先保存或取消草稿。`, 10000);
          return;
        }
        await this.activateView();
        new Notice(`该文件夹已有作品索引「${reuse.title}」；已复用并读取，未新建索引。`, 10000);
        return;
      }
    }
    const safe = title.replace(/[\\/:*?"<>|]/g, "-");
    const indexPath = `${folder}/${safe}.md`;
    if (this.repo.fileExists(indexPath)) throw new Error("同名作品索引已存在，请换一个作品名。");
    if (mode === "new") {
      await this.repo.createFolder(folder);
      await this.repo.createFolder(chapterFolder);
    }
    const body = mode === "adopt"
      ? "由墨序只读接管。原有正文、属性和链接没有被批量修改。\n"
      : `这里是作品首页。你可以自由添加梗概、主要人物、写作约定和链接。\n\n- 正文文件夹：\`${chapterFolder}\`\n- 章节使用 \`type: chapter\` 才会被识别；未标记时，正文文件夹内的 Markdown 也会自动作为旧稿读取。\n- 在墨序写作台整理顺序、查看上下文、登记伏笔并导出。\n`;
    const content = `---\ntype: project\ntitle: ${JSON.stringify(title)}\nchapterFolder: ${JSON.stringify(chapterFolder)}\nexportFolder: ${JSON.stringify(exportFolder)}\ndailyGoal: ${this.settings.defaultDailyGoal}\npremise: null\n---\n# ${title}\n\n${body}`;
    await this.repo.create(indexPath, content);
    const project: ProjectRecord = {
      path: indexPath, folder, title, chapterFolder, exportFolder,
      dailyGoal: this.settings.defaultDailyGoal,
    };
    this.projects = [project, ...this.projects.filter((p) => p.path !== indexPath)];
    const switched = await this.selectProject(indexPath);
    if (!switched) {
      new Notice(`作品索引已${mode === "adopt" ? "接管" : "创建"}，但当前章纲尚未保存，暂未切换；先保存或取消草稿，再从作品下拉选择它。`, 10000);
      return;
    }
    if (mode === "new" && scaffold) {
      // Standard folders up front: later notes never need a mkdir detour.
      for (const name of PROJECT_SUBFOLDERS) await this.repo.createFolder(`${folder}/${name}`);
      await this.generateBases();
    }
    await this.activateView();
    new Notice(mode === "adopt"
      ? `已读取 ${this.snapshot?.chapters.length ?? 0} 章；旧稿保持原样。`
      : "作品已创建；旧章节未被改动。", 6000);
  }

  requireProject(): ProjectRecord {
    if (!this.currentProject) throw new Error("请先创建或接管一个作品。");
    return this.currentProject;
  }

  async createChapter(options: { arcPath?: string } = {}) {
    const project = this.requireProject();
    new TextPromptModal(this.app, "新建章节", "章节名", `第${(this.snapshot?.chapters.length ?? 0) + 1}章`, async (title) => {
      const safe = title.replace(/[\\/:*?"<>|]/g, "-");
      const path = `${project.chapterFolder}/${safe}.md`;
      if (this.repo.fileExists(path)) throw new Error("同名章节已存在，请换一个名称或直接打开旧章节。");
      const order = nextChapterOrder(sortChapters(this.snapshot?.chapters ?? []));
      const arc = options.arcPath ? `\narc: ${JSON.stringify(`[[${propertyTargetPath(options.arcPath)}]]`)}` : "";
      const content = `---\ntype: chapter\ntitle: ${JSON.stringify(title)}\norder: ${order}\nstatus: draft\ncharacters: []${arc}\n---\n# ${title}\n\n`;
      const file = await this.repo.create(path, content);
      await this.reloadSnapshot();
      this.notifyProjectChanged();
      await this.openChapter(file.path);
    }).open();
  }

  async createForeshadow() {
    this.requireProject();
    new TextPromptModal(this.app, "新建伏笔", "伏笔名称", "未兑现的线索", async (title) => {
      const folder = `${this.currentProject!.folder}/伏笔`;
      const path = `${folder}/${title.replace(/[\\/:*?"<>|]/g, "-")}.md`;
      if (this.repo.fileExists(path)) throw new Error("同名伏笔笔记已存在。");
      const content = `---\ntype: foreshadow\ntitle: ${JSON.stringify(title)}\nstatus: open\nplanted: null\npayoff: null\ndeadline: null\n---\n# ${title}\n\n## 埋设内容\n\n\n## 计划兑现\n\n\n## 实际兑现\n\n`;
      await this.repo.create(path, content);
      await this.reloadSnapshot();
      this.notifyProjectChanged();
      new Notice("伏笔笔记已创建；请在写作台选择埋设与兑现章节。");
    }).open();
  }

  private propertyCandidates(field: PropertyField): PropertyCandidate[] {
    const snapshot = this.snapshot;
    if (!snapshot || !field.relation) return [];
    if (field.relation === "chapter") return sortChapters(snapshot.chapters).map((chapter) => ({ value: propertyTargetPath(chapter.path), label: chapter.title }));
    if (field.relation === "arc") return snapshot.arcs.map((arc) => ({ value: propertyTargetPath(arc.path), label: arc.title }));
    if (field.relation === "change") return snapshot.changes.map((change) => ({ value: propertyTargetPath(change.path), label: change.title, hint: change.choice ?? change.consequence }));
    return snapshot.entities
      .filter((entity) => field.relation === "entity" || entity.kind === field.relation || (field.relation === "character" && entity.kind === "character"))
      .map((entity) => ({ value: propertyTargetPath(entity.path), label: entity.title, hint: entity.summary }));
  }

  private folders(): PropertyCandidate[] {
    return this.app.vault.getAllLoadedFiles()
      .filter((item) => "children" in item)
      .map((folder) => ({ value: folder.path, label: folder.path || "vault 根目录" }));
  }

  private openPropertyCenter(target: PropertyTarget, options: {
    title?: string;
    focusKey?: string;
    onWrite?: () => Promise<void>;
    saveLabel?: string;
    onAfterSave?: () => Promise<void> | void;
    reloadTarget?: () => Promise<PropertyTarget | undefined>;
  } = {}) {
    const wasChapter = target.kind === "chapter"
      || this.snapshot?.chapters.some((chapter) => chapter.path === target.path) === true;
    new PropertyCenterModal(this.app, {
      target,
      vocabulary: this.knowledgeVocabulary,
      title: options.title,
      focusKey: options.focusKey,
      candidates: (field) => this.propertyCandidates(field),
      folders: this.folders(),
      suggestOrder: (item) => suggestOrder(sortChapters(this.snapshot?.chapters ?? []), item.path),
      onSave: async (path, values, expected) => {
        let createdFolder: string | undefined;
        for (const key of ["chapterFolder", "exportFolder"]) {
          if (typeof values[key] === "string") {
            const label = key === "chapterFolder" ? "正文文件夹" : "导出文件夹";
            const folder = this.repo.assertVaultRelativePath(values[key], label);
            // A folder the writer typed explicitly is created for them instead of
            // sending them to the file tree; nothing existing is moved.
            if (key === "chapterFolder" && !this.repo.folderExists(folder)) {
              await this.repo.createFolder(folder);
              createdFolder = folder;
            }
            values[key] = folder;
          }
        }
        const chapterFolder = typeof values.chapterFolder === "string" ? values.chapterFolder : this.currentProject?.chapterFolder;
        const exportFolder = typeof values.exportFolder === "string" ? values.exportFolder : this.currentProject?.exportFolder;
        if (chapterFolder && exportFolder && chapterFolder.replace(/\/$/, "") === exportFolder.replace(/\/$/, "")) {
          throw new Error("正文文件夹和导出文件夹不能相同；请为导出手稿选择另一个目录。");
        }
        if (target.kind === "chapter" && values.outline !== undefined && !Object.prototype.hasOwnProperty.call(values, "status") && !target.values.summary && Number(target.values.wordCount ?? 0) === 0 && !target.values.status) {
          values.status = "outlined";
        }
        await this.repo.updateProperties(path, values, expected);
        if (createdFolder) new Notice(`已创建正文文件夹：${createdFolder}`);
      },
      onAfterSave: async () => {
        await options.onAfterSave?.();
        await this.reloadSnapshot();
        this.notifyProjectChanged();
      },
      onOpenNote: async (path) => {
        if (wasChapter) await this.openChapter(path);
        else await this.openNote(path);
      },
      reloadTarget: options.reloadTarget ?? (() => this.reloadPropertyTarget(target.path)),
      onWrite: options.onWrite,
      saveLabel: options.saveLabel,
    }).open();
  }

  private async reloadPropertyTarget(path: string): Promise<PropertyTarget | undefined> {
    await this.reloadSnapshot(true);
    const snapshot = this.snapshot;
    if (!snapshot) return undefined;
    const chapter = snapshot.chapters.find((item) => item.path === path);
    const thread = snapshot.threads.find((item) => item.path === path);
    const entity = snapshot.entities.find((item) => item.path === path);
    const arc = snapshot.arcs.find((item) => item.path === path);
    const change = snapshot.changes.find((item) => item.path === path);
    const project = this.currentProject?.path === path ? this.currentProject : undefined;
    const record = chapter ?? thread ?? entity ?? arc ?? change;
    if (!record && !project) return undefined;
    return {
      path,
      title: record?.title ?? project!.title,
      kind: chapter ? "chapter" : thread ? "foreshadow" : entity?.kind ?? (arc ? "arc" : change ? "change" : "project"),
      mtime: record?.mtime ?? project?.mtime,
      contentSha256: record?.contentSha256 ?? project?.contentSha256,
      metadataSha256: record?.metadataSha256 ?? project?.metadataSha256,
      values: {
        ...(record?.formValues ?? record?.frontmatter ?? project?.frontmatter ?? {}),
        ...(chapter ? { wordCount: chapter.wordCount } : {}),
        ...(project ? { folder: project.folder } : {}),
      },
      originalValues: record?.frontmatter ?? project?.frontmatter,
      relationOrigins: record?.relationOrigins,
      unsupportedProperties: record && "unsupportedProperties" in record ? record.unsupportedProperties : undefined,
    };
  }

  async editChapterProperties(chapter: ChapterRecord, focusKey?: string, write = false) {
    this.openPropertyCenter({
      path: chapter.path,
      title: chapter.title,
      // 无 type 的旧章节点同样是章节（按正文目录识别）。用章节表单展示，让
      // plannedWordCount 以中文「计划字数」出现；保存时不会擅自补写 type。
      kind: "chapter",
      mtime: chapter.mtime,
      contentSha256: chapter.contentSha256,
      metadataSha256: chapter.metadataSha256,
      values: { ...(chapter.formValues ?? chapter.frontmatter), wordCount: chapter.wordCount },
      originalValues: chapter.frontmatter,
      relationOrigins: chapter.relationOrigins,
      unsupportedProperties: chapter.unsupportedProperties,
    }, {
      title: `章节属性 · ${chapter.title}`,
      focusKey,
      onWrite: write ? async () => { await this.openChapter(chapter.path); } : undefined,
      saveLabel: write ? "保存章纲" : "保存修改",
    });
  }

  async openOutline(chapter: ChapterRecord, focusKey?: string) {
    await this.editChapterProperties(chapter, focusKey, true);
  }

  async editActiveOutline() {
    const active = this.app.workspace.getActiveFile();
    const chapter = this.snapshot?.chapters.find((c) => c.path === active?.path);
    if (!chapter) { new Notice("请先打开或选择一章。"); return; }
    this.openOutline(chapter);
  }

  async createArc() {
    const project = this.requireProject();
    new TextPromptModal(this.app, "新建卷/故事弧", "卷名", `第${(this.snapshot?.arcs.length ?? 0) + 1}卷`, async (title) => {
      const path = `${project.folder}/卷弧/${title.replace(/[\\/:*?"<>|]/g, "-")}.md`;
      if (this.repo.fileExists(path)) throw new Error("同名卷弧已存在。");
      const order = ((this.snapshot?.arcs.length ?? 0) + 1) * 10;
      await this.repo.create(path, `---\ntype: arc\ntitle: ${JSON.stringify(title)}\norder: ${order}\nstatus: planned\ngoal: null\nconflict: null\noutcome: null\n---\n# ${title}\n\n## 本卷目标\n\n\n## 冲突升级\n\n\n## 卷末变化\n\n`);
      await this.reloadSnapshot();
      this.notifyProjectChanged();
      new Notice("卷弧已创建；在章节章纲中选择所属卷。");
    }).open();
  }

  async editArc(arc: ArcRecord) {
    this.openPropertyCenter({
      path: arc.path, title: arc.title, kind: "arc", mtime: arc.mtime, contentSha256: arc.contentSha256, metadataSha256: arc.metadataSha256,
      values: arc.formValues ?? arc.frontmatter ?? {}, originalValues: arc.frontmatter,
      relationOrigins: arc.relationOrigins, unsupportedProperties: arc.unsupportedProperties,
    }, { title: `卷 / 故事弧 · ${arc.title}` });
  }

  async createEntity(kind: "character" | "location" | "background" | "faction" | "item" | "rule" = "character", initialName = "") {
    const project = this.requireProject();
    const labels = { character: "人物", location: "地点", background: "故事背景", faction: "势力", item: "物品", rule: "世界规则" };
    new TextPromptModal(this.app, `新建${labels[kind]}`, "名称", initialName, async (title) => {
      const folder = kind === "character" ? "人物" : kind === "location" ? "地点" : "世界观";
      const path = `${project.folder}/${folder}/${title.replace(/[\\/:*?"<>|]/g, "-")}.md`;
      if (this.repo.fileExists(path)) throw new Error("同名设定笔记已存在。");
      const fields = kind === "character"
        ? "desire: null\nfear: null\nflaw: null\nboundary: null\nvoice: null\nstate: null"
        : kind === "rule" || kind === "item" || kind === "faction"
          ? "rule: null\nlimit: null\ncost: null\nstate: null"
          : "state: null";
      await this.repo.create(path, `---\ntype: ${kind}\ntitle: ${JSON.stringify(title)}\nsummary: null\n${fields}\n---\n# ${title}\n\n`);
      await this.reloadSnapshot();
      this.notifyProjectChanged();
      const entity = this.snapshot?.entities.find((item) => item.path === path);
      if (entity) this.editEntity(entity);
    }).open();
  }

  async editEntity(entity: EntityRecord) {
    this.openPropertyCenter({
      path: entity.path, title: entity.title, kind: entity.kind, mtime: entity.mtime, contentSha256: entity.contentSha256, metadataSha256: entity.metadataSha256,
      values: entity.formValues ?? entity.frontmatter ?? {}, originalValues: entity.frontmatter,
      relationOrigins: entity.relationOrigins, unsupportedProperties: entity.unsupportedProperties,
    }, { title: `${entity.kind === "character" ? "人物" : "设定"} · ${entity.title}` });
  }

  editThread(thread: ForeshadowRecord) {
    this.openPropertyCenter({
      path: thread.path, title: thread.title, kind: "foreshadow", mtime: thread.mtime, contentSha256: thread.contentSha256, metadataSha256: thread.metadataSha256,
      values: thread.formValues ?? thread.frontmatter ?? {}, originalValues: thread.frontmatter,
      relationOrigins: thread.relationOrigins,
    }, { title: `伏笔 · ${thread.title}` });
  }

  editChange(change: ChangeRecord, focusKey?: string) {
    this.openPropertyCenter({
      path: change.path, title: change.title, kind: "change", mtime: change.mtime, contentSha256: change.contentSha256, metadataSha256: change.metadataSha256,
      values: change.formValues ?? change.frontmatter ?? {}, originalValues: change.frontmatter,
      relationOrigins: change.relationOrigins, unsupportedProperties: change.unsupportedProperties,
    }, { title: `人物变化 · ${change.title}`, focusKey });
  }

  private async createEntityFromSelection(kind: "character", selection: string) {
    const draft = selectionDraft(selection);
    if (!draft) {
      new Notice("请先在正文中选中一段文字；插件不会猜测人物名称。");
      return;
    }
    await this.createEntity(kind, draft.suggestedName);
  }

  private async createChangeFromSelection(selection: string, sourcePath?: string) {
    const draft = selectionDraft(selection);
    if (!draft) {
      new Notice("请先在正文中选中要作为证据的文字。");
      return;
    }
    const chapter = this.snapshot?.chapters.find((item) => item.path === sourcePath);
    if (!chapter) {
      new Notice("请先在当前作品的章节正文中选择证据；其他笔记不会自动作为变化来源。");
      return;
    }
    await this.createChange(chapter, undefined, draft.evidence);
  }

  async createChange(chapter?: ChapterRecord, characterPath?: string, initialEvidence?: string) {
    const project = this.requireProject();
    const ordered = sortChapters(this.snapshot?.chapters ?? []);
    const source = chapter ?? ordered.find((item) => item.path === this.app.workspace.getActiveFile()?.path);
    const draft = initialEvidence !== undefined ? selectionDraft(initialEvidence) : null;
    new TextPromptModal(this.app, "新建人物变化记录", "记录名称（例如：林澈交出信件）", draft?.suggestedName ?? "", async (title) => {
      const folder = `${project.folder}/变化`;
      const safe = title.replace(/[\\/:*?"<>|]/g, "-");
      const path = `${folder}/${safe}.md`;
      if (this.repo.fileExists(path)) throw new Error("同名变化记录已存在，请换一个更具体的名称。");
      const chapterLink = source ? `[[${propertyTargetPath(source.path)}]]` : undefined;
      const characterLink = characterPath ? `[[${propertyTargetPath(characterPath)}]]` : undefined;
      let template = changeNoteTemplate(title, chapterLink, characterLink);
      if (draft) {
        const evidenceYaml = `evidence: ${JSON.stringify(draft.evidence)}\n`;
        template = template.replace("evidence: null\n", evidenceYaml);
      }
      await this.repo.create(path, template);
      await this.reloadSnapshot();
      this.notifyProjectChanged();
      const created = this.snapshot?.changes.find((item) => item.path === path);
      if (created) this.editChange(created, draft ? "evidence" : "plan");
      new Notice("变化记录已创建；计划与成稿事实请在“记录性质”中区分。");
    }).open();
  }

  private async createChangeForActiveChapter() {
    const active = this.app.workspace.getActiveFile();
    const chapter = this.snapshot?.chapters.find((item) => item.path === active?.path);
    if (!chapter) { new Notice("请先打开一个章节，或在“变化”页选择来源章节。"); return; }
    await this.createChange(chapter);
  }

  editProject(project: ProjectRecord) {
    this.openPropertyCenter({
      path: project.path, title: project.title, kind: "project", mtime: project.mtime, contentSha256: project.contentSha256, metadataSha256: project.metadataSha256,
      values: { ...project.frontmatter, folder: project.folder },
      originalValues: project.frontmatter,
    }, {
      title: `作品属性 · ${project.title}`,
      onAfterSave: async () => {
        await this.reloadSnapshot(true);
        this.notifyProjectChanged();
      },
    });
  }

  async editPremise() {
    this.editProject(this.requireProject());
  }

  async savePremise(project: ProjectRecord, premise: string) {
    const projectPath = project.path;
    await this.repo.updateProperty(projectPath, "premise", premise, { mtime: project.mtime, contentSha256: project.contentSha256, metadataSha256: project.metadataSha256 });
    const next = applyPremiseSave(this.projects, this.currentProject, projectPath, premise);
    this.projects = next.projects;
    this.currentProject = next.currentProject;
    // A slow save from project A must never switch the visible project back
    // after the writer has selected B.
    if (next.shouldReload) await this.reloadSnapshot();
    this.notifyProjectChanged();
  }

  async updateChapter(chapter: ChapterRecord, key: string, value: unknown) {
    await this.repo.updateProperty(chapter.path, key, value, { mtime: chapter.mtime, contentSha256: chapter.contentSha256, metadataSha256: chapter.metadataSha256 });
    await this.reloadSnapshot();
    this.notifyProjectChanged();
  }

  /** Inline outline save: writes only the outline field, never the prose. */
  async saveOutline(chapter: ChapterRecord, text: string) {
    const values = outlineSaveValues(chapter, text);
    if (!Object.keys(values).length) return;
    await this.repo.updateProperties(chapter.path, values, { mtime: chapter.mtime, contentSha256: chapter.contentSha256, metadataSha256: chapter.metadataSha256 });
    await this.reloadSnapshot();
    this.notifyProjectChanged();
  }

  /** Reassign a chapter to another arc (or to 未分卷) without opening a form. */
  async setChapterArc(chapter: ChapterRecord, arcPath: string) {
    const value = arcPath ? toWikilink(propertyTargetPath(arcPath)) : null;
    if ((chapter.arc ?? "") === (arcPath || "")) return;
    await this.updateChapter(chapter, "arc", value);
  }

  async updateThread(thread: ForeshadowRecord, key: string, value: unknown) {
    await this.repo.updateProperty(thread.path, key, value, { mtime: thread.mtime, contentSha256: thread.contentSha256, metadataSha256: thread.metadataSha256 });
    await this.reloadSnapshot();
    this.notifyProjectChanged();
  }

  async openChapterEditor(chapter?: ChapterRecord, focusKey?: string) {
    const target = chapter ?? this.snapshot?.chapters.find((c) => c.path === this.app.workspace.getActiveFile()?.path);
    if (!target) { new Notice("请先在写作台选择一章，或打开一章正文。"); return; }
    await this.editChapterProperties(target, focusKey);
  }

  private async editActiveChapter() {
    await this.openChapterEditor();
  }

  editProjectFromCurrent() {
    if (this.currentProject) this.editProject(this.currentProject);
    else new Notice("请先创建或接管一个作品。");
  }

  async editActiveProperties() {
    await this.editProperties();
  }

  async editProperties(file = this.app.workspace.getActiveFile()) {
    if (!file) { new Notice("请先打开一篇 Markdown 笔记。"); return; }
    // A note from another project needs its own snapshot before the form opens.
    const owner = this.projectForPath(file.path);
    if (owner && owner.path !== this.currentProject?.path) {
      const switched = await this.selectProject(owner.path);
      if (!switched) return;
    }
    const chapter = this.snapshot?.chapters.find((item) => item.path === file.path);
    if (chapter) { await this.editChapterProperties(chapter); return; }
    const entity = this.snapshot?.entities.find((item) => item.path === file.path);
    if (entity) { this.editEntity(entity); return; }
    const arc = this.snapshot?.arcs.find((item) => item.path === file.path);
    if (arc) { this.editArc(arc); return; }
    const thread = this.snapshot?.threads.find((item) => item.path === file.path);
    if (thread) { this.editThread(thread); return; }
    const change = this.snapshot?.changes.find((item) => item.path === file.path);
    if (change) { this.editChange(change); return; }
    if (file.path === this.currentProject?.path) { this.editProject(this.currentProject); return; }

    const versionBefore = file.stat.mtime;
    const raw = await this.repo.read(file);
    let fm: Record<string, unknown> = {};
    let parseError: string | undefined;
    try { fm = parseFrontmatter(raw) ?? {}; }
    catch (error) { parseError = error instanceof Error ? error.message : String(error); }
    if (file.stat.mtime !== versionBefore) {
      new Notice("这篇笔记在读取期间被修改，请重新打开属性表单。", 8000);
      return;
    }
    const contentSha256 = sha256Hex(raw);
    let metadataSha256 = contentSha256;
    try { metadataSha256 = sha256Hex(metadataPrefix(raw)); } catch { /* fail closed on unclear YAML */ }
    if (parseError) {
      new Notice(`这篇笔记的 YAML 需要先在属性面板或文本模式修复：${parseError}`, 10000);
      return;
    }
    this.openPropertyCenter({
      path: file.path,
      title: file.basename,
      kind: kindFromType(fm.type),
      mtime: versionBefore,
      contentSha256,
      metadataSha256,
      values: fm, originalValues: fm,
    }, { title: `笔记属性 · ${file.basename}` });
  }

  async openReorder() {
    this.requireProject();
    if (!this.snapshot?.chapters.length) { new Notice("正文文件夹中还没有章节。"); return; }
    const sourceChapters = this.snapshot.chapters;
    new ReorderModal(this.app, sortChapters(sourceChapters), async (paths) => {
      const unreadable = sourceChapters.find((chapter) => chapter.readError || !chapter.contentSha256 || !chapter.metadataSha256);
      if (unreadable) throw new Error(`《${unreadable.title}》没有完整的已校验原文或 YAML 版本；请先刷新并修复读取问题，再整理顺序。未写入任何章节。`);
      const plan = planReorder(sourceChapters, paths);
      const changed = plan.updates.length;
      if (!changed) { new Notice("顺序没有变化，未写入任何文件。"); return; }
      const expected = new Map(sourceChapters.map((chapter) => [chapter.path, {
        mtime: chapter.mtime, contentSha256: chapter.contentSha256, metadataSha256: chapter.metadataSha256,
      }]));
      new ConfirmModal(this.app, "确认写入章节编号", `将修改 ${changed} 个章节的 order 属性，${plan.unchanged} 个保持不变。不会移动文件或修改正文。写入前先检查全部版本；若提交中仍发生外部修改，会报告已完成和未完成章节。`, "确认写入", async () => {
        const result = await executeReorder(
          plan.updates,
          expected,
          (path, order, version) => this.repo.updateOrder(path, order, version),
          (path, version) => this.repo.preflightVersion(path, version),
        );
        await this.reloadSnapshot();
        this.notifyProjectChanged();
        if (result.failed) throw new Error(formatReorderFailure(result));
        new Notice(`已更新 ${result.completed.length} 个 order 属性。`);
      }).open();
    }).open();
  }

  async linkThreadChapter(threadPath: string, key: "planted" | "payoff", current?: string, expectedMtime?: number) {
    const thread = this.snapshot?.threads.find((item) => item.path === threadPath);
    const expected = { mtime: expectedMtime, contentSha256: thread?.contentSha256, metadataSha256: thread?.metadataSha256 };
    const chapters = sortChapters(this.snapshot?.chapters ?? []);
    if (!chapters.length) { new Notice("当前作品没有可关联的章节。"); return; }
    if (current) {
      new ConfirmModal(this.app, "取消章节关联？", `将清除伏笔的 ${key} 属性；不会删除章节或伏笔笔记。`, "清除关联", async () => {
        await this.repo.updateProperty(threadPath, key, null, expected);
        await this.reloadSnapshot();
        this.notifyProjectChanged();
      }).open();
      return;
    }
    new ChapterSuggestModal(this.app, chapters, async (chapter) => {
      await this.repo.updateProperty(threadPath, key, toWikilink(chapter.path.replace(/\.md$/i, ""), chapter.title), expected);
      await this.reloadSnapshot();
      this.notifyProjectChanged();
      new Notice(`已关联：${chapter.title}`);
    }).open();
  }

  private async linkCurrentChapter(key: "planted" | "payoff") {
    const active = this.app.workspace.getActiveFile();
    if (!active) { new Notice("请先打开章节。"); return; }
    const threads = this.snapshot?.threads ?? [];
    new ThreadSuggestModal(this.app, threads, async (thread) => {
      await this.repo.updateProperty(thread.path, key, toWikilink(active.path.replace(/\.md$/i, ""), active.basename), { mtime: thread.mtime, contentSha256: thread.contentSha256, metadataSha256: thread.metadataSha256 });
      await this.reloadSnapshot();
      this.notifyProjectChanged();
    }).open();
  }

  async exportManuscript() {
    const project = this.requireProject();
    const snapshot = await this.reloadSnapshot(true);
    const activeProject = this.currentProject;
    if (!snapshot || !activeProject || activeProject.path !== project.path) {
      throw new Error("作品已切换或刷新过期，请重新点击导出。");
    }
    if (!snapshot.chapters.length) { new Notice("没有可导出的章节。"); return; }
    assertExportable(snapshot.chapters, snapshot.invalid, (sourcePath, target) => {
      const destination = target.split("#")[0].trim();
      return !!this.app.metadataCache.getFirstLinkpathDest(destination, sourcePath);
    });
    const chapters = sortChapters(snapshot.chapters);
    const preview = buildExportPreview(chapters);
    const base = safeFileName(`${activeProject.title}-手稿`);
    const path = uniquePath(activeProject.exportFolder, base, ".md", (candidate) => this.repo.fileExists(candidate));
    // 先只读预览，确认后才创建文件；取消时导出文件夹都不会被创建。
    new ExportPreviewModal(this.app, {
      title: activeProject.title,
      chapters: preview.chapters,
      totalWords: preview.totalWords,
      samples: preview.samples,
      outputPath: path,
      onConfirm: async () => {
        if (this.currentProject?.path !== activeProject.path) {
          throw new Error("作品已切换；为避免写错位置，本次未导出。");
        }
        // 预览期间若出现同名文件，不覆盖，也不静默改到 -n；要求用户重新预览确认路径。
        if (this.repo.fileExists(path)) {
          throw new Error(`导出路径已被占用：${path}。未覆盖任何文件，请重新点击导出以获取新的 -n 名称。`);
        }
        const markdown = compileManuscript(chapters, { bookTitle: activeProject.title, insertBookTitle: true });
        if (!markdown.trim()) throw new Error("导出内容为空；未创建文件。");
        await this.repo.createFolder(activeProject.exportFolder);
        const file = await this.repo.create(path, markdown);
        await this.openNote(file.path);
        new Notice(`已导出 ${chapters.length} 章 / ${preview.totalWords.toLocaleString()} 字：${path}`, 7000);
      },
    }).open();
  }

  async generateBases() {
    const project = this.requireProject();
    const root = project.folder;
    const chapterFilter = `file.inFolder(${JSON.stringify(project.chapterFolder)})`;
    const chapterBase = `filters:\n  and:\n    - ${chapterFilter}\n    - 'file.ext == "md"'\nproperties:\n  order:\n    displayName: 顺序\n  status:\n    displayName: 状态\n  pov:\n    displayName: 视角\n  characters:\n    displayName: 人物\n  summary:\n    displayName: 摘要\nviews:\n  - type: table\n    name: 手稿\n    order:\n      - file.name\n      - order\n      - status\n      - pov\n      - characters\n      - summary\n  - type: kanban\n    name: 修订看板\n    groupBy:\n      property: note.status\n      direction: ASC\n    order:\n      - file.name\n      - order\n      - summary\n`;
    const outlineBase = `filters:\n  and:\n    - ${chapterFilter}\n    - 'file.ext == "md"'\nproperties:\n  order:\n    displayName: 顺序\n  status:\n    displayName: 写作状态\n  arc:\n    displayName: 所属卷\n  outline:\n    displayName: 章纲\n  summary:\n    displayName: 实际摘要\n  information:\n    displayName: 信息变化\nviews:\n  - type: table\n    name: 章纲\n    order:\n      - file.name\n      - order\n      - status\n      - arc\n      - outline\n      - summary\n  - type: kanban\n    name: 章纲到正文\n    groupBy:\n      property: note.status\n      direction: ASC\n    order:\n      - file.name\n      - arc\n      - outline\n`;
    const threadBase = `filters:\n  and:\n    - 'type == "foreshadow"'\n    - '${`file.inFolder(${JSON.stringify(root)})`}'\nproperties:\n  status:\n    displayName: 状态\n  planted:\n    displayName: 埋设\n  payoff:\n    displayName: 兑现\n  deadline:\n    displayName: 计划兑现\nviews:\n  - type: table\n    name: 伏笔\n    order:\n      - file.name\n      - status\n      - planted\n      - payoff\n      - deadline\n`;
    const changeBase = `filters:\n  and:\n    - 'type == "change"'\n    - 'file.inFolder(${JSON.stringify(root)})'\nproperties:\n  status:\n    displayName: 记录性质\n  chapter:\n    displayName: 来源章节\n  characters:\n    displayName: 相关人物\n  evidence:\n    displayName: 正文定位\n  choice:\n    displayName: 实际选择\n  consequence:\n    displayName: 直接后果\n  after:\n    displayName: 之后状态\n  prior:\n    displayName: 显式前因\nviews:\n  - type: table\n    name: 人物变化\n    order:\n      - file.name\n      - status\n      - chapter\n      - characters\n      - choice\n      - consequence\n      - after\n  - type: table\n    name: 计划与事实\n    filters:\n      and:\n        - 'status == "actual"'\n    order:\n      - file.name\n      - chapter\n      - evidence\n      - action\n      - cost\n`;
    for (const [name, content] of [["chapters.base", chapterBase], ["outline.base", outlineBase], ["threads.base", threadBase], ["changes.base", changeBase]] as const) {
      const path = `${root}/${name}`;
      if (this.repo.fileExists(path)) continue;
      await this.repo.create(path, content);
    }
    new Notice("已生成原生 Bases 视图（若当前版本支持）。");
  }

  async initializeKnowledgeBase(): Promise<void> {
    try {
      const reviewMissing = !(this.app.vault.getFileByPath(this.knowledge.path("review.md")) instanceof TFile);
      const priorData = this.knowledge.hasKnownAuthorData();
      let allowReviewReset = false;
      if (reviewMissing && priorData) {
        const confirmed = await this.confirm(
          "review.md 缺失",
          "继续会创建一份空的复核记录；旧归档、忽略与移动决定不会恢复。建议先从备份恢复 review.md。\n\n只有确认不再需要旧决定时才继续。",
          "创建空复核记录",
        );
        if (!confirmed) return;
        allowReviewReset = true;
      }
      await this.knowledge.initializeKnowledgeBase(allowReviewReset);
      await this.scanKnowledge();
      new Notice("已建立收件箱、素材、参考文献、附件与 _moxu；不会创建示例笔记。");
    } catch (error) { new Notice(String(error), 9000); }
  }

  async scanKnowledge(): Promise<KnowledgeScanResult> {
    const config = await this.knowledge.loadConfiguration();
    this.knowledgeWarning = config.warning;
    this.knowledgeVocabulary = config.vocabulary;
    this.knowledgeResult = await this.knowledge.scan(config.rules, config.vocabulary);
    this.notifyProjectChanged();
    return this.knowledgeResult;
  }

  async rebuildKnowledge(): Promise<void> {
    try {
      const result = await this.scanKnowledge();
      await this.knowledge.rebuildIndex(result);
      await this.knowledge.appendLog(`rebuild index files=${result.notes.length} active=${result.metrics.active}`);
      new Notice(`知识库索引已重建：${result.metrics.active} 个活动条目，${result.metrics.needsReview} 个待分流。`);
    } catch (error) {
      new Notice(error instanceof Error ? error.message : String(error), 10000);
    }
  }

  async generateKnowledgeContext(): Promise<void> {
    try {
      const count = await this.knowledge.generateContextForCurrentProject(this.currentProject, this.snapshot);
      await this.knowledge.appendLog(`context project=${this.currentProject?.path ?? ""} chapters=${count}`);
      new Notice(`已生成 ${count} 个只读章节上下文包。`);
    } catch (error) {
      new Notice(error instanceof Error ? error.message : String(error), 10000);
    }
  }

  async generateKnowledgeAgents(): Promise<void> {
    try {
      await this.knowledge.generateAgentContract();
      await this.knowledge.appendLog("generate _moxu/AGENTS.md");
      new Notice("已生成 _moxu/AGENTS.md；根 AGENTS.md 未被修改。");
    } catch (error) {
      new Notice(error instanceof Error ? error.message : String(error), 10000);
    }
  }

  async installKnowledgeTraeRule(): Promise<void> {
    const confirmed = await this.confirm(
      "安装 Trae 项目规则？",
      "将创建 .trae/rules/moxu-knowledge.md（智能生效）。不会修改根 AGENTS.md；已有同名手写规则时会停止。",
      "安装",
    );
    if (!confirmed) return;
    try {
      await this.knowledge.installTraeRule();
      await this.knowledge.appendLog("install .trae/rules/moxu-knowledge.md");
      new Notice("已安装 Trae 知识库规则；新对话或重新加载规则后生效。");
    } catch (error) { new Notice(String(error), 9000); }
  }

  private async refreshKnowledgeArtifacts(): Promise<void> {
    await refreshKnowledgeArtifactsSafely({
      scan: () => this.scanKnowledge(),
      rebuild: (result) => this.knowledge.rebuildIndex(result),
      notify: (message) => new Notice(message, 12000),
    });
  }

  async acceptKnowledgeDestination(path: string): Promise<void> {
    const note = this.knowledgeResult?.notes.find((item) => item.path === path);
    if (!note?.target) throw new Error("该条目没有可接受的归宿；请手动选择目录。");
    if (note.moveBlocked) throw new Error("该规则已关闭快捷移动许可；请使用「手动选目录」或由作者修改规则后重试。");
    const confirmed = await this.confirm(
      `移动《${note.title}》`,
      `目标：${note.target}\n\nObsidian 会按当前设置更新链接；内容与 YAML 不变。`,
      "确认移动",
    );
    if (!confirmed) return;
    const destination = await this.knowledge.moveNote(path, note.target, note.sha256);
    await this.recordCompletedRoute(path, destination, note.target);
  }

  private async recordCompletedRoute(oldPath: string, destination: string, target: string): Promise<void> {
    try {
      await this.knowledge.appendDecision("route", oldPath, target, destination);
    } catch (error) {
      throw new Error(`文件已移动到 ${destination}，但 route 审计写入失败；不要重复移动。请恢复/检查 _moxu/review.md 后重新扫描：${error instanceof Error ? error.message : String(error)}`);
    }
    try {
      await this.knowledge.appendLog(`move ${oldPath} -> ${destination}`);
    } catch (error) {
      console.warn("Moxu move audit log append failed", error);
    }
    await this.refreshKnowledgeArtifacts();
  }

  async archiveKnowledge(path: string): Promise<void> {
    const note = this.knowledgeResult?.notes.find((item) => item.path === path);
    if (!note) return;
    const confirmed = await this.confirm(`归档《${note.title}》`, "只记录归档决定，不移动、不删除文件。可在知识页恢复为待分流。", "记录归档");
    if (!confirmed) return;
    await this.knowledge.appendDecision("archive", path);
    await this.refreshKnowledgeArtifacts();
  }

  async reviewKnowledge(path: string, action: "dismiss" | "restore" | "revoke-mark"): Promise<void> {
    await this.knowledge.appendDecision(action, path);
    await this.refreshKnowledgeArtifacts();
  }

  async chooseKnowledgeDestination(path: string): Promise<void> {
    const note = this.knowledgeResult?.notes.find((item) => item.path === path);
    if (!note) return;
    const folders = this.repo.folderPaths().filter((folder) => !folder.startsWith("_moxu") && !folder.startsWith(".obsidian"));
    const target = await new Promise<string | undefined>((resolve) => {
      new FolderSuggestModal(this.app, folders, (folder) => resolve(folder)).open();
    });
    if (!target) return;
    const confirmed = await this.confirm(`移动《${note.title}》`, `目标：${target || "vault 根目录"}\n\n只移动文件，不修改正文与 YAML。`, "确认移动");
    if (!confirmed) return;
    const destination = await this.knowledge.moveNote(path, target, note.sha256);
    await this.recordCompletedRoute(path, destination, target);
  }

  async clearKnowledgeMarks(): Promise<void> {
    try {
      await this.knowledge.clearDerivedMarks();
      await this.knowledge.appendLog("clear derived marks");
      new Notice("派生标记已清空；索引、规则、review 与日志保留。");
    } catch (error) { new Notice(String(error), 9000); }
  }

  async editKnowledgeRules(): Promise<void> {
    try {
      const path = this.knowledge.path("rules.candidate.json");
      if (!(this.app.vault.getFileByPath(path) instanceof TFile)) {
        await this.knowledge.createRuleCandidate();
        await this.openNote(path);
        new Notice("已打开规则草稿。修改并保存后，再次执行「编辑归宿规则并预览差异」；原规则暂不变。", 12000);
        return;
      }
      const file = this.app.vault.getFileByPath(path);
      if (!(file instanceof TFile)) throw new Error("规则草稿不存在，请重新执行命令。");
      const raw = await this.app.vault.read(file);
      const plan = await this.knowledge.previewRuleUpdate(raw);
      console.info("Moxu rule replay", plan.diff);
      const { RuleReplayModal } = await import("./src/ui/modals");
      new RuleReplayModal(
        this.app, plan.diff,
        `${plan.changed} 条规则内容变化；${plan.diff.length} 个文件的建议归宿不同。`,
        "确认保存新规则",
        async () => {
          await this.knowledge.applyRuleUpdate(plan);
          await this.refreshKnowledgeArtifacts();
          new Notice("新规则已保存，索引与标记已刷新；没有移动任何文件。确认单条建议后才会移动。");
        },
        plan.changed > 0,
      ).open();
    } catch (error) { new Notice(error instanceof Error ? error.message : String(error), 12000); }
  }

  async rollbackKnowledgeRules(): Promise<void> {
    try {
      const plan = await this.knowledge.previewRuleRollback();
      const { RuleReplayModal } = await import("./src/ui/modals");
      new RuleReplayModal(
        this.app, plan.diff,
        `将恢复上一版规则的条件与目标：${plan.changed} 条规则变化，${plan.diff.length} 个文件建议不同。`,
        "确认回退（生成新版本）",
        async () => {
          await this.knowledge.applyRuleUpdate(plan);
          await this.refreshKnowledgeArtifacts();
          new Notice("已回退规则内容、生成新版本并刷新索引；没有移动文件。");
        },
      ).open();
    } catch (error) { new Notice(String(error), 12000); }
  }

  async replayKnowledgeRules(): Promise<void> {
    try {
      const diff = await this.knowledge.previewRuleReplay();
      const { RuleReplayModal } = await import("./src/ui/modals");
      new RuleReplayModal(this.app, diff, `上一版与当前规则相比，${diff.length} 个文件的建议归宿不同。此操作只预览，不保存规则。`, "知道了", async () => undefined).open();
    } catch (error) { new Notice(String(error), 9000); }
  }

  private trackWords(file: TFile | null) {
    if (!file || !this.currentProject) return;
    const projectPath = this.currentProject.path;
    if (!this.repo.isInside(file.path, this.currentProject.chapterFolder)) return;
    const previous = this.wordQueues.get(file.path) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(async () => {
      const raw = await this.repo.read(file);
      const words = countWords(raw);
      const delta = this.wordTracker.update(file.path, words);
      if (delta > 0) {
        const date = dateKey(new Date());
        this.writingHistory = addDailyWords(this.writingHistory, projectPath, date, delta);
        this.scheduleHistorySave();
        const total = dailyWords(this.writingHistory, projectPath, date);
        this.wordListeners.forEach((listener) => listener(projectPath, total));
      }
    }).catch((error) => console.warn("Moxu: unable to count changed chapter", file.path, error));
    this.wordQueues.set(file.path, next);
  }
}
