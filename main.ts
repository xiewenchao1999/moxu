import { Notice, Plugin, TFile, TFolder, WorkspaceLeaf } from "obsidian";
import {
  NovelRepository,
  type SnapshotFileChangeInput,
  type SnapshotRefreshOptions,
  type VaultSnapshot,
} from "./src/vault/repository";
import { KnowledgeRepository, refreshKnowledgeArtifacts as refreshKnowledgeArtifactsSafely } from "./src/vault/knowledge-repository";
import { SensitiveWordStore, type SensitiveListLoad } from "./src/vault/sensitive-store";
import type { KnowledgeScanResult, Vocabulary } from "./src/knowledge/types";
import { defaultVocabulary } from "./src/knowledge/vocabulary";
import type { ArcRecord, ChapterRecord, EntityRecord, ForeshadowRecord, ProjectRecord, ReorderPlan } from "./src/domain/types";
import { executeReorder, formatReorderFailure, planReorder } from "./src/domain/continuity";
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
  recentRecordedAverage,
  sessionSpeed,
  trimHistory,
  writingStreak,
  type SessionSpeed,
  type WritingHistory,
} from "./src/domain/writing-history";
import {
  normalizeSensitiveIgnored,
  normalizeSensitiveListPath,
  scanSensitiveWords,
  type SensitiveHit,
} from "./src/domain/sensitive";
import { previewTemplate, type TemplateKind } from "./src/domain/templates";
import type { BatchField, BatchWriteResult } from "./src/domain/batch";
import { SnapshotGate } from "./src/vault/snapshot-gate";
import { MoxuView, VIEW_TYPE_MOXU } from "./src/ui/view";
import { MoxuSettingTab } from "./src/ui/settings";
import {
  ChapterSuggestModal,
  ConfirmModal,
  FolderSuggestModal,
  LayoutModal,
  ProjectModal,
  ReorderModal,
  TextPromptModal,
  ThreadSuggestModal,
  type ProjectModalPrefill,
  type PromptPreview,
} from "./src/ui/modals";
import { PropertyCenterModal, type PropertyCandidate, type PropertyTarget } from "./src/ui/property-modal";
import { SensitiveFileSuggestModal } from "./src/ui/modals";
import { isChapterNote, kindFromType, propertyTargetPath, suggestOrder, type PropertyField } from "./src/domain/property-schema";
import { metadataPrefix, parseFrontmatter, renderScalarValue } from "./src/domain/frontmatter";
import {
  findWritingTriggerReplacement,
  resolveWritingModeFocus,
  shouldRestoreWritingFocus,
  writingTriggerIdentity,
} from "./src/ui/focus";
import { sha256Hex } from "./src/knowledge/sha256";
import { chapterBoundaryMessage, findChangedChapters, revealAndActivateLeaf, selectionDraft, type ChapterVersionSnapshot } from "./src/ui/interaction-model";
import { DEFAULT_SETTINGS, normalizeSettings, type MoxuSettings, type ReaderPrefs, type ViewPrefs } from "./src/domain/settings";
import { PluginDataStore } from "./src/vault/plugin-data-store";
import { ReviewReceiptStore } from "./src/vault/review-receipt-store";
import { normalizeReviewReceipts, type ReviewReceipts } from "./src/domain/review-fingerprint";
import { ReviewService } from "./src/vault/review-service";
import { FreshScanCoordinator } from "./src/vault/fresh-scan";
import { recoverIgnoreKey, type IgnoreRuleGroup } from "./src/domain/ignore-recovery";

/** 校对忽略项只接受非空字符串，并限制总量，避免 data.json 被异常数据撑大。 */
function normalizeIgnoreKeys(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const keys = value
    .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    .map((item) => item.trim());
  return [...new Set(keys)].slice(0, 5000);
}

/** 模板值序列化为 YAML 行；只输出标量/字符串数组，复杂结构在预览阶段已被忽略。 */
function yamlEntry(key: string, value: unknown): string {
  if (Array.isArray(value)) {
    return `${key}: [${value.map((item) => JSON.stringify(String(item))).join(", ")}]`;
  }
  if (typeof value === "number" || typeof value === "boolean") return `${key}: ${value}`;
  return `${key}: ${JSON.stringify(String(value))}`;
}

const TEMPLATE_KIND_LABELS: Record<TemplateKind, string> = {
  chapter: "章节",
  character: "人物",
  location: "地点",
  rule: "规则",
  foreshadow: "伏笔",
};

/**
 * UI32-09 / D-35：宿主弹窗、菜单、联想弹层是否正挡在前面。
 * 只认真正有布局盒的节点——宿主若把 `.menu`/`.menu-container` 隐藏而不移除，
 * 写作模式下的 Esc 不应被永久拦住。
 */
function hasBlockingOverlay(): boolean {
  const selector = ".modal-container .modal, .menu-container, .menu, .suggestion-container";
  return Array.from(document.querySelectorAll<HTMLElement>(selector))
    .some((el) => el.isConnected && el.getClientRects().length > 0);
}

export type HydrationStatus = "idle" | "hydrating" | "ready" | "error";

/** W3：视图经此入口做增量快照刷新；回退全量时带 fallbackReason 供单条提示。 */
export interface IncrementalSnapshotOutcome {
  snapshot?: VaultSnapshot;
  mode?: "incremental" | "full";
  unchanged?: boolean;
  refreshedPaths?: string[];
  reusedPaths?: number;
  fallbackReason?: string;
  /** 并发全量重载/切项目已取代本批次，视图应丢弃结果。 */
  stale?: boolean;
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
  /** H4：冷启动先渲染壳再水合；状态只保存在内存。 */
  private hydrationStatus: HydrationStatus = "idle";
  private hydrationError?: string;
  private hydrationWaiters: Array<() => void> = [];
  private projectListeners = new Set<(reason?: "project-switch") => void>();
  private wordTracker = new SessionWordTracker();
  private wordQueues = new Map<string, Promise<void>>();
  private snapshotGate = new SnapshotGate();
  /** V050-02：增量刷新串行合并，避免双视图并发互相判 stale。 */
  private incrementalQueue: Promise<void> = Promise.resolve();
  /** V051-01：同一回退批次（原因 + 变更集 + 项目快照）全插件只提示一次。 */
  private fallbackNotice?: { key: string; at: number };
  /** V050-01：视图可能早于设置读取完成恢复，可据此补同步已保存的视图偏好。 */
  settingsReady?: Promise<void>;
  private settingsWarning?: string;
  /** FR-27：所有 data.json 更新共用安全读取、损坏禁写与串行合并队列。 */
  readonly pluginData = new PluginDataStore(this);
  readonly reviewReceipts = new ReviewReceiptStore(this.pluginData);
  readonly reviewService = new ReviewService({
    repo: { readLatestNote: (path) => this.repo.readLatestNote(path) },
    receiptStore: this.reviewReceipts,
    setReceipts: (receipts) => { this.reviewReceiptData = receipts; this.notifyProjectChanged(); },
  });
  readonly freshScan = new FreshScanCoordinator({
    loadSnapshot: (project, includeBodies, freshReads, signal) => this.repo.loadSnapshot(project, includeBodies, freshReads, signal),
  });
  reviewReceiptData: ReviewReceipts = {};
  /** 写作历史是派生数据，存放在插件 data.json，可删除重建。 */
  writingHistory: WritingHistory = {};
  /** 校对忽略项同样是派生数据，键由“路径+规则+片段”组成。 */
  proofreadIgnores = new Set<string>();
  /** FR-24 敏感词忽略记录：只存派生数据，不存词表正文。 */
  sensitiveIgnored = new Set<string>();
  /** 本次运行起累计的字数；关闭 Obsidian 即归零，不写任何存储。 */
  private sessionWords = new Map<string, number>();
  private sessionStartedAt = Date.now();
  private sensitiveStore!: SensitiveWordStore;
  private statusBarEl?: HTMLElement;
  private writingMode?: { exit: () => void };
  private historySaveTimer?: ReturnType<typeof setTimeout>;

  override onload(): void {
    // V050-01：onload 保持同步，视图注册与命令/事件先于任何异步设置读取完成。
    // 恢复的工作区里 Obsidian 会等待延迟视图注册；若 registerView 被设置读取挡在后面，
    // 布局会一直拖到延迟视图超时（约 10s）才就绪。
    this.setHydrationStatus("hydrating");
    this.repo = new NovelRepository(this.app);
    this.knowledge = new KnowledgeRepository(this.app, this.repo);
    this.sensitiveStore = new SensitiveWordStore(this.app);
    this.knowledge.constructorEvents();
    this.registerView(VIEW_TYPE_MOXU, (leaf) => new MoxuView(leaf, this));
    this.addRibbonIcon("book-open", "打开墨序写作台", () => void this.activateView());
    this.addSettingTab(new MoxuSettingTab(this.app, this));
    this.statusBarEl = this.addStatusBarItem();
    this.statusBarEl.addClass("moxu-status-selection");
    this.statusBarEl.hide();
    this.registerDomEvent(document, "selectionchange", () => this.refreshSelectionStatus());

    // FR-18：命令按六类前缀分组，命令 ID 与 v0.2.3 完全一致，只改显示名。
    const command = (id: string, name: string, action: () => Promise<unknown> | unknown) =>
      this.addCommand({ id, name, callback: () => this.runAction(async () => action()) });
    command("open-moxu", "写作：打开墨序写作台（主区域）", () => this.activateView());
    command("open-companion", "写作：打开资料面板（右侧边栏）", () => this.openCompanion());
    command("writing-mode", "写作：写作模式（只收起墨序界面）", () => this.toggleWritingMode());
    command("new-project", "作品：新建作品", () => this.createProject());
    command("adopt-project", "作品：接管现有作品", () => this.adoptProject());
    command("new-chapter", "规划：新建章节", () => this.createChapter());
    command("new-thread", "线索：新建伏笔", () => this.createForeshadow());
    command("new-change", "线索：新建人物变化", () => this.createChange());
    command("chapter-changes", "线索：为当前章节记录人物选择与变化", () => this.createChangeForActiveChapter());
    command("reorder", "规划：整理顺序（安全模式，预览后写入）", () => this.openReorder());
    command("generate-bases", "作品：生成或更新 Bases 视图", () => this.generateBases());
    command("knowledge-init", "高级：初始化知识库目录（收件箱/素材/参考/附件）", () => this.initializeKnowledgeBase());
    command("knowledge-scan", "高级：扫描知识库（只读预览）", () => this.scanKnowledge());
    command("knowledge-rebuild", "高级：重建知识库索引与标记（仅 _moxu 派生物）", () => this.rebuildKnowledge());
    command("knowledge-context", "高级：为当前作品生成只读 Agent 上下文包", () => this.generateKnowledgeContext());
    command("knowledge-agents", "高级：生成 _moxu/AGENTS.md 交接契约", () => this.generateKnowledgeAgents());
    command("knowledge-trae-rule", "高级：安装 Trae 知识库项目规则（需确认）", () => this.installKnowledgeTraeRule());
    command("knowledge-clear-marks", "高级：清空派生标记（不删除笔记或规则）", () => this.clearKnowledgeMarks());
    command("knowledge-rules", "高级：编辑归宿规则并预览差异（确认后保存）", () => this.editKnowledgeRules());
    command("knowledge-replay", "高级：预览上一版与当前规则的重放差异", () => this.replayKnowledgeRules());
    command("knowledge-rollback", "高级：预览并回退到上一版规则（生成新版本）", () => this.rollbackKnowledgeRules());
    command("chapter-properties", "规划：编辑当前章节全部属性（中文表单）", () => this.editActiveChapter());
    command("note-properties", "规划：编辑当前笔记属性（中文表单）", () => this.editActiveProperties());
    command("edit-project", "作品：编辑当前作品属性（目标、截止日期、每日目标）", () => this.editProjectFromCurrent());
    command("link-plant", "线索：将当前章节设为某伏笔的埋设章节", () => this.linkCurrentChapter("planted"));
    command("link-payoff", "线索：将当前章节设为某伏笔的兑现章节", () => this.linkCurrentChapter("payoff"));
    command("chapter-outline", "规划：编辑当前章纲", () => this.editActiveOutline());
    command("new-arc", "规划：新建卷", () => this.createArc());
    command("new-entity", "设定：新建人物", () => this.createEntity("character"));
    command("new-background", "设定：新建故事背景", () => this.createEntity("background"));
    command("new-rule", "设定：新建世界规则", () => this.createEntity("rule"));
    command("edit-premise", "作品：编辑故事前提", () => this.editPremise());
    command("next-chapter", "写作：下一章", () => this.jumpChapter(1));
    command("previous-chapter", "写作：上一章", () => this.jumpChapter(-1));
    command("jump-current-chapter", "写作：跳到本章", () => this.jumpToActiveChapter());
    command("open-lookup", "写作：打开资料（检索当前作品）", () => this.openLookup());
    command("reading-layout", "写作：排版", () => this.openReadingLayout());
    command("batch-edit", "规划：批量修改状态或所属卷", () => this.openBatchMode());
    command("open-checks", "线索：打开核对（结构/文本/提及/敏感词）", () => this.openChecks());
    command("open-cast-matrix", "设定：打开人物出场表", () => this.openCastMatrix());
    command("open-stats", "作品：打开统计", () => this.openProjectStats());
    command("sensitive-check", "线索：敏感词自查（默认关闭，可开启）", () => this.openSensitiveCheck());
    this.addCommand({
      id: "selection-to-change",
      name: "线索：将选中文字记为人物变化证据",
      editorCallback: (editor, ctx) => this.runAction(() => this.createChangeFromSelection(editor.getSelection(), ctx.file?.path)),
    });
    this.addCommand({
      id: "selection-to-entity",
      name: "设定：用选中文字新建人物",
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
      this.syncReaderLeaves();
      this.refreshSelectionStatus();
      void this.followActiveNote(file);
    }));
    this.registerEvent(this.app.vault.on("modify", (file) => {
      if (file instanceof TFile) this.trackWords(file);
    }));
    // 设置读取不阻塞注册；重活统一放到布局就绪之后，且不占用延迟视图的 onOpen。
    this.settingsReady = this.loadSettings().catch((error) => {
      console.error("Moxu: settings load failed", error);
    });
    this.app.workspace.onLayoutReady(() => {
      void (async () => {
        await this.settingsReady;
        if (this.settingsWarning) new Notice(this.settingsWarning, 12000);
        await this.initializeProjects();
        if (!this.settings.activeProject) return;
        // A restored workbench may already exist in the main area; the writing
        // companion is separate and should still be available beside the prose.
        const hasCompanion = this.app.workspace.getLeavesOfType(VIEW_TYPE_MOXU)
          .some((leaf) => this.isLeafInSidebar(leaf));
        if (!hasCompanion && this.settings.autoOpenCompanion) await this.openCompanion(false);
        if (this.app.vault.getFileByPath(this.knowledge.path("rules.json")) instanceof TFile) {
          await this.scanKnowledge();
        }
      })().catch((error) => {
        console.error("Moxu: initialization failed", error);
      });
    });
  }

  override onunload() {
    this.knowledge?.dispose();
    this.exitWritingMode();
    this.clearReaderLayouts();
    if (this.historySaveTimer) {
      clearTimeout(this.historySaveTimer);
      this.historySaveTimer = undefined;
      void this.saveSettings().catch(() => undefined);
    }
    this.app.workspace.detachLeavesOfType(VIEW_TYPE_MOXU);
  }

  async loadSettings() {
    let data: Record<string, unknown> = {};
    try {
      data = await this.pluginData.read();
      this.settingsWarning = undefined;
    } catch (error) {
      this.settingsWarning = `墨序设置读取失败，已临时使用默认值；原 data.json 未被覆盖。请检查文件权限或修复后重载：${error instanceof Error ? error.message : String(error)}`;
      console.error("Moxu: settings load failed; using defaults", error);
    }
    this.settings = normalizeSettings(data);
    // 历史与忽略项都是派生数据：结构损坏时归零，不让读取失败影响插件启动。
    this.writingHistory = normalizeWritingHistory(data.writingHistory);
    this.proofreadIgnores = new Set(normalizeIgnoreKeys(data.proofreadIgnores));
    this.sensitiveIgnored = new Set(normalizeSensitiveIgnored(data.sensitiveIgnored));
    this.reviewReceiptData = normalizeReviewReceipts(data.reviewReceipts);
  }

  async saveSettings() {
    await this.pluginData.update((draft) => {
      // 保留最新原始对象中的未知字段与外部写入；只覆盖本插件负责的既有键。
      Object.assign(draft, this.settings, {
        writingHistory: this.writingHistory,
        proofreadIgnores: [...this.proofreadIgnores],
        sensitiveIgnored: [...this.sensitiveIgnored],
      });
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

  /** 近 N 天有记录日均：分母为“有记录的天数”，没有记录时为 0（v0.5 裁定 B）。 */
  averageRecordedWriting(projectPath: string, days: number): { average: number; recordedDays: number } {
    const result = recentRecordedAverage(this.writingHistory, projectPath, dateKey(new Date()), days);
    return { average: result.average, recordedDays: result.recordedDays };
  }

  /** 连续写作天数：今日未写不算断签，从昨日向前数（R-01）。 */
  writingStreakDays(projectPath: string): number {
    return writingStreak(this.writingHistory, projectPath, dateKey(new Date())).days;
  }

  /** 本次运行速度：字数 ÷ 运行分钟；仅本次有效，不写入任何文件。 */
  sessionWritingSpeed(projectPath: string): SessionSpeed {
    return sessionSpeed(0, this.sessionWriting(projectPath), Date.now() - this.sessionStartedAt);
  }

  /** 本次运行起累计（不持久化）；用于 Header 的“本次”口径。 */
  sessionWriting(projectPath: string): number {
    return this.sessionWords.get(projectPath) ?? 0;
  }

  sessionMinutes(): number {
    return Math.max(1, Math.round((Date.now() - this.sessionStartedAt) / 60000));
  }

  async setViewPrefs(patch: Partial<Omit<ViewPrefs, "reader">>): Promise<void> {
    this.settings.viewPrefs = { ...this.settings.viewPrefs, ...patch };
    await this.saveSettings();
  }

  async setReaderPrefs(patch: Partial<ReaderPrefs>): Promise<void> {
    this.settings.viewPrefs = {
      ...this.settings.viewPrefs,
      reader: { ...this.settings.viewPrefs.reader, ...patch },
    };
    await this.saveSettings();
    this.applyReaderLayout();
  }

  async resetReaderPrefs(): Promise<void> {
    this.settings.viewPrefs = {
      ...this.settings.viewPrefs,
      reader: { ...DEFAULT_SETTINGS.viewPrefs.reader, followTheme: true, fontSize: undefined },
    };
    await this.saveSettings();
    this.applyReaderLayout();
  }

  async saveTemplate(kind: TemplateKind, text: string): Promise<void> {
    const templates = { ...this.settings.templates };
    if (text.trim()) templates[kind] = text.trim();
    else delete templates[kind];
    this.settings.templates = templates;
    await this.saveSettings();
    this.notifyProjectChanged();
  }

  /** 新建前预览：模板只允许 schema 内字段；未知字段在弹窗中提示且不写入。 */
  templatePreview(kind: TemplateKind) {
    return previewTemplate(kind, this.settings.templates[kind] ?? "", this.knowledgeVocabulary);
  }

  /** FR-24：读取作者指定的词表；未设置或路径失效时返回可展示的引导状态。 */
  async loadSensitiveList(): Promise<SensitiveListLoad | undefined> {
    const path = normalizeSensitiveListPath(this.settings.sensitiveWordListPath);
    if (!path) return undefined;
    return this.sensitiveStore.load(path);
  }

  async saveSensitiveListPath(path: string | undefined): Promise<void> {
    this.settings.sensitiveWordListPath = path ? normalizeSensitiveListPath(path) : undefined;
    await this.saveSettings();
    this.notifyProjectChanged();
  }

  chooseSensitiveList(onSelected?: () => void): void {
    const files = this.app.vault.getAllLoadedFiles()
      .filter((file) => file instanceof TFile && /\.(txt|md)$/i.test(file.path))
      .map((file) => file.path)
      .sort((a, b) => a.localeCompare(b, "zh-CN"));
    if (!files.length) {
      new Notice("vault 里还没有 .txt 或 .md 文件；先新建一份词表（一行一词）。", 8000);
      return;
    }
    new SensitiveFileSuggestModal(this.app, files, (path) => {
      void this.saveSensitiveListPath(path).then(() => onSelected?.());
    }).open();
  }

  /** 只扫描当前作品正文；词表为空或未开启时零扫描。 */
  async scanSensitive(): Promise<{ load: SensitiveListLoad | undefined; hits: SensitiveHit[]; total: number }> {
    const load = await this.loadSensitiveList();
    if (!load || load.status !== "ok" || !load.list.words.length) return { load, hits: [], total: 0 };
    const chapters = (this.snapshot?.chapters ?? []).map((chapter) => ({
      path: chapter.path,
      title: chapter.title,
      body: chapter.body,
    }));
    const result = scanSensitiveWords(chapters, load.list.words);
    return { load, hits: result.hits, total: result.total };
  }

  async ignoreSensitiveHit(key: string): Promise<void> {
    if (!key || this.sensitiveIgnored.has(key)) return;
    this.sensitiveIgnored.add(key);
    try {
      await this.saveSettings();
      this.notifyProjectChanged();
    } catch (error) {
      this.sensitiveIgnored.delete(key);
      throw error;
    }
  }

  async restoreSensitiveHit(key: string): Promise<void> {
    if (!this.sensitiveIgnored.delete(key)) return;
    try {
      await this.saveSettings();
      this.notifyProjectChanged();
    } catch (error) {
      this.sensitiveIgnored.add(key);
      throw error;
    }
  }

  async clearSensitiveIgnores(): Promise<void> {
    if (!this.sensitiveIgnored.size) return;
    const previous = new Set(this.sensitiveIgnored);
    this.sensitiveIgnored.clear();
    try {
      await this.saveSettings();
      this.notifyProjectChanged();
    } catch (error) {
      this.sensitiveIgnored = previous;
      throw error;
    }
  }

  /**
   * FR-09 批量写入：整批预检后顺序写入目标字段，任一步失败即停止并逆序补偿。
   * 事务边界仅为本批章节 Markdown；不写 data.json，也不创建持久事务日志。
   * 回滚失败会并入失败原因显式展示，绝不把部分提交报告为成功。
   */
  async batchUpdateChapters(
    paths: readonly string[],
    field: BatchField,
    value: string,
  ): Promise<BatchWriteResult> {
    const project = this.requireProject();
    const snapshot = await this.reloadSnapshot(true);
    if (!snapshot || this.currentProject?.path !== project.path) {
      return {
        updated: 0,
        failed: [{ path: project.path, title: "当前作品", reason: "作品已切换或刷新过期，请重试。" }],
        rollbackFailures: [],
      };
    }
    const targets = snapshot.chapters.filter((chapter) => paths.includes(chapter.path));
    const missing = paths.filter((path) => !targets.some((chapter) => chapter.path === path));
    if (missing.length) {
      return {
        updated: 0,
        failed: missing.map((path) => ({ path, title: this.repo.displayTitle(path), reason: "章节已不在当前作品中。" })),
        rollbackFailures: [],
      };
    }
    const result = await this.repo.updatePropertiesAtomically(
      targets.map((chapter) => ({
        path: chapter.path,
        expected: {
          // 批量事务以完整原文作为并发冲突依据，包含正文；不能只校验 YAML，
          // 也不使用会在本批写入后自然变化的 mtime 作为前置条件。
          contentSha256: chapter.contentSha256,
        },
      })),
      field,
      value,
    );
    await this.reloadSnapshot();
    // 失败且完整回滚时也刷新内存缓存，但不发送“项目已变更”通知，避免把失败
    // 当成成功写入；回滚失败信息已包含在返回值中，由批量错误区展示。
    if (!result.failed.length) this.notifyProjectChanged();
    return {
      updated: result.updated,
      failed: result.failed.map(({ path, title, reason }) => ({ path, title, reason })),
      ...(result.rollbackFailures.length
        ? { rollbackFailures: result.rollbackFailures.map(({ path, title, reason }) => ({ path, title, reason })) }
        : {}),
    };
  }

  /** 写作模式只收起 moxu 自己的界面；不新开窗口、不接管宿主全屏。 */
  async toggleWritingMode(): Promise<void> {
    if (this.writingMode) this.exitWritingMode();
    else await this.enterMainWritingMode();
  }

  isWritingMode(): boolean {
    return !!this.writingMode;
  }

  private async enterMainWritingMode(): Promise<void> {
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    // activateView/enterWritingMode 可能重建 Header；必须在 await 与重绘前记录入口语义。
    const triggerIdentity = writingTriggerIdentity(trigger);
    const leaf = await this.activateView();
    const view = leaf.view;
    if (!(view instanceof MoxuView)) return;
    // D-03：写作模式固定以写作页为宿主；无活动章时只提示，不进入、不切页、不隐藏界面。
    if (!view.canEnterWritingMode()) {
      new Notice("先选择一章再进入写作模式。", 6000);
      return;
    }
    const exit = () => {
      // D-07：先清插件侧状态再触发视图重渲染；否则 render 仍会按 isWritingMode() 重建退出条，
      // 而之后再置空已没有第二次渲染，于是 24px 退出条残留。
      this.writingMode = undefined;
      document.removeEventListener("keydown", onKey, true);
      view.leaveWritingMode();
      // R-15：焦点回进入前的触发控件；控件失效或命令面板入口时回落 Hero 主按钮。
      this.restoreFocusAfterWritingMode(view, trigger, triggerIdentity);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // 弹窗/菜单/联想弹层打开时 Esc 先关上层，不退出写作模式（UI32-09）。
      if (hasBlockingOverlay()) return;
      event.preventDefault();
      exit();
    };
    // 先登记写作模式，再渲染，退出条才会随第一次渲染出现。
    this.writingMode = { exit };
    document.addEventListener("keydown", onKey, true);
    if (!view.enterWritingMode()) {
      // 章纲草稿未保存等情况下不进入，回滚登记，界面保持原样。
      this.writingMode = undefined;
      document.removeEventListener("keydown", onKey, true);
      return;
    }
    const active = this.app.workspace.getActiveFile();
    const ordered = sortChapters(this.snapshot?.chapters ?? []);
    const target = ordered.find((chapter) => chapter.path === active?.path) ?? ordered[0];
    if (!target) return;
    // D-02：写作模式只收起墨序自己的界面，退出条就在墨序页顶部。
    // 若把正文切到同一标签组，墨序页会退到后台，退出条 rect 为 0；
    // 因此只在“正文已在别的标签组可见”时把焦点交给正文，否则保持墨序页在前。
    const existing = this.app.workspace.getLeavesOfType("markdown")
      .find((candidate) => !this.isLeafInSidebar(candidate)
        && this.leafFile(candidate)?.path === target.path
        && candidate.parent !== leaf.parent);
    if (existing) {
      await this.revealChapterLeaf(existing);
      const editorTarget = existing.view.containerEl.querySelector<HTMLElement>(".cm-content[contenteditable='true'], .cm-content");
      editorTarget?.focus();
      // 他组正文同样可能受 reveal 后的宿主重排影响；目标失效时回落到墨序退出条。
      this.reassertWritingFocus(
        () => (this.writingMode
          ? existing.view.containerEl.querySelector<HTMLElement>(".cm-content[contenteditable='true'], .cm-content")
            ?? view.contentEl.querySelector<HTMLElement>(".moxu-exit-bar button")
          : null),
        existing.view.containerEl,
      );
    }
    // R-15：正文不在他组可见时，不切标签组，焦点落到退出条按钮（不得落 BODY）。
    else {
      view.focusExitBar();
      // D-32：activateView() 里的 revealLeaf 是异步的，宿主可能在其后再把焦点
      // 交给叶子/正文，使 activeElement 变成 BODY；reveal 落地后复核并补焦。
      this.reassertWritingFocus(() => (this.writingMode
        ? view.contentEl.querySelector<HTMLElement>(".moxu-exit-bar button")
        : null), view.contentEl);
    }
  }

  /**
   * D-32：异步 reveal / 宿主重排之后焦点可能被收回到 BODY。
   * 在 reveal 落地后的几个时间点复核：只有焦点掉到 BODY（或已离开墨序视图）才补焦，
   * 用户已主动点到别的控件时不动，避免抢焦点。
   */
  private reassertWritingFocus(resolve: () => HTMLElement | null, scope: HTMLElement): void {
    const apply = (): void => {
      const target = resolve();
      if (!shouldRestoreWritingFocus({ target, active: document.activeElement, scope })) return;
      target?.focus();
    };
    // V047-D05：宿主 reveal/焦点接管可能晚于一帧，覆盖缺陷报告的 30/120/800ms。
    for (const delay of [0, 30, 120, 300, 800]) window.setTimeout(apply, delay);
  }

  /**
   * R-15 焦点兜底：优先触发控件；命令面板入口、控件已被重渲染销毁或不可见时，
   * 回落到写作页 Hero 主按钮（「打开正文 / 回到光标」），最后兜底视图本身。
   * 任何路径结束后 document.activeElement 都不得是 BODY。
   */
  private restoreFocusAfterWritingMode(
    view: MoxuView,
    trigger?: HTMLElement,
    identity = writingTriggerIdentity(trigger),
  ): void {
    const triggerIdentity = identity;
    const focusTarget = (): void => {
      let target = resolveWritingModeFocus(view.contentEl, trigger);
      // 进入/退出会重建 Header，原按钮常已脱离 DOM；按同一入口/页签找回新节点。
      if (triggerIdentity && (!target || !target.isConnected || target === view.contentEl || target !== trigger)) {
        target = findWritingTriggerReplacement(view.contentEl, triggerIdentity) ?? target;
      }
      if (!target) return;
      if (!target.hasAttribute("tabindex") && !(target instanceof HTMLButtonElement)) target.setAttribute("tabindex", "-1");
      target.focus();
    };
    focusTarget();
    // D-32 / V047-D05：宿主关闭面板/菜单或异步 reveal 落地后可能再把焦点丢回 BODY。
    // 覆盖 0/30/120/300/800ms；焦点已在主视图其他有效控件或正文编辑器时不抢焦点。
    for (const delay of [0, 30, 120, 300, 800]) {
      window.setTimeout(() => {
        if (this.writingMode) return;
        const active = document.activeElement;
        const bodyFocus = !active || active === document.body || active === document.documentElement;
        if (bodyFocus) focusTarget();
      }, delay);
    }
  }

  exitWritingMode(): void {
    this.writingMode?.exit();
    this.writingMode = undefined;
    // D-09：退出与卸载都在全文档兜底清理，侧栏等非发起视图不会留下 24px 退出条。
    document.querySelectorAll(".moxu-exit-bar").forEach((node) => node.remove());
  }

  /** 正文排版只作用于 moxu 打开的正文叶子，移除时清空类与变量。 */
  private readerLeaves = new Set<HTMLElement>();

  async openReadingLayout(): Promise<void> {
    new LayoutModal(this.app, {
      value: this.settings.viewPrefs.reader,
      onChange: async (reader) => this.setReaderPrefs(reader),
      onReset: async () => this.resetReaderPrefs(),
      onFollowTheme: async () => this.resetReaderPrefs(),
    }).open();
  }

  private markReaderLeaf(leaf: WorkspaceLeaf | undefined | null): void {
    if (!leaf) return;
    const container = (leaf.view as unknown as { containerEl?: HTMLElement }).containerEl;
    if (!container) return;
    this.readerLeaves.add(container);
    this.applyReaderLayout();
  }

  private clearReaderLayouts(): void {
    for (const el of this.readerLeaves) {
      el.removeClass("is-moxu-reader");
      for (const name of ["--moxu-reader-line-height", "--moxu-reader-para-gap", "--moxu-reader-indent", "--moxu-reader-size"]) {
        el.style.removeProperty(name);
      }
    }
    this.readerLeaves.clear();
  }

  private applyReaderLayout(): void {
    const prefs = this.settings.viewPrefs.reader;
    for (const el of this.readerLeaves) {
      if (!el.isConnected) {
        this.readerLeaves.delete(el);
        continue;
      }
      el.addClass("is-moxu-reader");
      el.style.setProperty("--moxu-reader-line-height", String(prefs.lineHeight ?? 1.75));
      el.style.setProperty("--moxu-reader-para-gap", `${prefs.paraGap ?? 0.6}em`);
      el.style.setProperty("--moxu-reader-indent", `${prefs.indent ?? 2}em`);
      if (prefs.followTheme || prefs.fontSize === undefined) el.style.removeProperty("--moxu-reader-size");
      else el.style.setProperty("--moxu-reader-size", `${prefs.fontSize}px`);
    }
  }

  private refreshSelectionStatus(): void {
    const el = this.statusBarEl;
    if (!el) return;
    const leaf = this.app.workspace.getMostRecentLeaf(this.app.workspace.rootSplit);
    const file = this.leafFile(leaf);
    const owner = file ? this.projectForPath(file.path) : undefined;
    const editor = (leaf?.view as unknown as { editor?: { getSelection(): string } } | undefined)?.editor;
    const selection = editor?.getSelection() ?? "";
    if (!owner || owner.path !== this.currentProject?.path || !selection.trim()) {
      el.hide();
      el.setText("");
      return;
    }
    el.setText(`选区 ${selection.replace(/\s/g, "").length} 字`);
    el.show();
    el.setAttribute("aria-label", "选区字数，点击打开统计");
    el.onclick = () => void this.openProjectStats();
  }

  /** 打开作品页并滚动到统计区。 */
  async openProjectStats(): Promise<void> {
    const leaf = await this.activateView();
    const view = leaf.view;
    if (view instanceof MoxuView) view.showPage("project", { stats: true });
  }

  async ignoreProofreadIssue(key: string, legacyKey?: string): Promise<void> {
    if (!key) return;
    const previous = new Set(this.proofreadIgnores);
    let changed = false;
    // 用新键记录忽略的同时清掉同一处的旧键，下次落盘即完成迁移。
    if (legacyKey && this.proofreadIgnores.delete(legacyKey)) changed = true;
    if (!this.proofreadIgnores.has(key)) {
      this.proofreadIgnores.add(key);
      changed = true;
    }
    if (!changed) return;
    try {
      await this.saveSettings();
      this.notifyProjectChanged();
    } catch (error) {
      this.proofreadIgnores = previous;
      throw error;
    }
  }

  async restoreProofreadIssue(key: string, legacyKey?: string): Promise<void> {
    const removed: string[] = [];
    if (this.proofreadIgnores.delete(key)) removed.push(key);
    if (legacyKey && this.proofreadIgnores.delete(legacyKey)) removed.push(legacyKey);
    if (!removed.length) return;
    try {
      await this.saveSettings();
      this.notifyProjectChanged();
    } catch (error) {
      for (const item of removed) this.proofreadIgnores.add(item);
      throw error;
    }
  }

  /** 只清除稳定规则分组，不能用一个“全部校对”跨基础校对与高频规则误删。 */
  async clearProofreadIgnoreGroup(group: IgnoreRuleGroup): Promise<void> {
    if (group === "sensitive") throw new Error("敏感词忽略请使用独立清除入口。");
    const previous = new Set(this.proofreadIgnores);
    for (const key of previous) {
      if (recoverIgnoreKey(key, "proofread").group === group) this.proofreadIgnores.delete(key);
    }
    if (previous.size === this.proofreadIgnores.size) return;
    try {
      await this.saveSettings();
      this.notifyProjectChanged();
    } catch (error) {
      this.proofreadIgnores = previous;
      throw error;
    }
  }

  async reloadPluginData(): Promise<void> {
    await this.loadSettings();
    this.notifyProjectChanged();
  }

  async clearReviewReceipts(scope: "project" | "all"): Promise<void> {
    if (this.pluginData.isBlocked) throw new Error("data.json 不能安全读取，清除操作已禁用。请先备份、修复并重新读取。");
    this.reviewReceiptData = scope === "all"
      ? await this.reviewReceipts.clearAll()
      : await this.reviewReceipts.clearProject(this.currentProject?.path ?? "");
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

  getHydrationStatus(): HydrationStatus {
    return this.hydrationStatus;
  }

  isHydrating(): boolean {
    return this.hydrationStatus === "hydrating" || this.hydrationStatus === "idle";
  }

  getHydrationError(): string | undefined {
    return this.hydrationError;
  }

  /** H4：冷启动壳在数据到达前先按上次作品位置显示名称，不显示 0/0 或假空态。 */
  hydrationProjectHint(): { path?: string; title?: string } {
    if (this.currentProject) return { path: this.currentProject.path, title: this.currentProject.title };
    const active = this.settings?.activeProject;
    if (active) {
      return { path: active, title: active.split("/").pop()?.replace(/\.md$/i, "") ?? active };
    }
    const activeFile = this.app?.workspace?.getActiveFile?.()?.path;
    if (activeFile) {
      return { title: activeFile.split("/").pop()?.replace(/\.md$/i, "") ?? activeFile };
    }
    return {};
  }

  waitForHydration(): Promise<void> {
    if (!this.isHydrating()) return Promise.resolve();
    this.hydrationWaiters ??= [];
    return new Promise((resolve) => { this.hydrationWaiters.push(resolve); });
  }

  private setHydrationStatus(status: HydrationStatus, error?: string): void {
    this.hydrationStatus = status;
    if (status === "error") this.hydrationError = error;
    else if (status !== "hydrating") this.hydrationError = undefined;
    if (status !== "hydrating" && status !== "idle") {
      this.hydrationWaiters ??= [];
      const waiters = this.hydrationWaiters.splice(0);
      for (const resolve of waiters) resolve();
    }
  }

  async initializeProjects() {
    this.setHydrationStatus("hydrating");
    try {
      this.projects = await this.repo.findProjects();
      this.currentProject = this.projects.find((p) => p.path === this.settings.activeProject) ?? this.projects[0];
      if (this.currentProject) {
        this.settings.activeProject = this.currentProject.path;
        await this.reloadSnapshot();
      }
      this.setHydrationStatus("ready");
      this.notifyProjectChanged();
    } catch (error) {
      this.setHydrationStatus("error", error instanceof Error ? error.message : String(error));
      this.notifyProjectChanged();
      throw error;
    }
  }

  /**
   * V051-01：双视图对同一批外部变更各自触发增量刷新时，回退全量会产生两条相同
   * fallbackReason；由插件实例判定同一批次是否已经提示，保证全插件只发一条 Notice。
   */
  claimFallbackNotice(
    reason: string,
    changes: readonly SnapshotFileChangeInput[] = [],
    snapshot?: VaultSnapshot,
  ): boolean {
    const now = Date.now();
    const changesKey = changes.map((change) => typeof change === "string"
      ? change
      : `${change.kind ?? "modify"}:${change.path ?? ""}:${change.oldPath ?? ""}`).sort().join("|");
    const projectKey = snapshot?.project ? JSON.stringify(snapshot.project) : "";
    const key = `${reason}\u0000${changesKey}\u0000${projectKey}`;
    const last = this.fallbackNotice;
    if (last && last.key === key && now - last.at < 2000) return false;
    this.fallbackNotice = { key, at: now };
    return true;
  }

  /**
   * H3：vault 事件经 350ms 去抖后走增量刷新；未变记录保持对象引用，
   * 读取失败/签名不一致时由仓库回退全量并把 fallbackReason 返回给视图。
   */
  async refreshSnapshotFromChanges(
    changes: readonly SnapshotFileChangeInput[],
    options: SnapshotRefreshOptions = {},
  ): Promise<IncrementalSnapshotOutcome> {
    // V050-02：双视图会各自触发同一批变更，这里按实例串行执行，
    // 后到的一批等前一批落盘后再读（通常签名一致返回 unchanged），不会互相取代成 stale。
    const previous = this.incrementalQueue ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(() => this.refreshSnapshotFromChangesNow(changes, options));
    this.incrementalQueue = run.then(() => undefined, () => undefined);
    return run;
  }

  private async refreshSnapshotFromChangesNow(
    changes: readonly SnapshotFileChangeInput[],
    options: SnapshotRefreshOptions,
  ): Promise<IncrementalSnapshotOutcome> {
    const project = this.currentProject;
    if (!project) return {};
    const request = this.snapshotGate.begin(project.path);
    let targetProject = project;
    const touchesProject = changes.some((change) =>
      typeof change === "string"
        ? change === project.path
        : change.path === project.path || change.oldPath === project.path);
    if (touchesProject) {
      const discovered = await this.repo.findProjects([project.path]);
      if (!this.snapshotGate.isCurrent(project.path, request) || this.currentProject?.path !== project.path) {
        return { stale: true };
      }
      const freshProject = discovered.find((item) => item.path === project.path);
      if (!freshProject) {
        this.currentProject = undefined;
        this.snapshot = undefined;
        this.notifyProjectChanged("project-switch");
        return {};
      }
      targetProject = freshProject;
      this.currentProject = freshProject;
      this.projects = this.projects.map((item) => item.path === freshProject.path ? freshProject : item);
    }
    const result = await this.repo.refreshSnapshotFiles(targetProject, changes, options);
    if (!this.snapshotGate.isCurrent(targetProject.path, request) || this.currentProject?.path !== targetProject.path) {
      return { stale: true };
    }
    const previousPaths = new Set(this.snapshot?.chapters.map((chapter) => chapter.path) ?? []);
    this.snapshot = result.snapshot;
    this.currentProject = result.snapshot.project;
    this.projects = this.projects.map((item) =>
      item.path === result.snapshot.project.path ? result.snapshot.project : item);
    for (const chapter of result.snapshot.chapters) {
      if (!previousPaths.has(chapter.path)) this.wordTracker.update(chapter.path, chapter.wordCount);
    }
    return {
      snapshot: result.snapshot,
      mode: result.mode,
      unchanged: result.unchanged,
      refreshedPaths: result.refreshedPaths,
      reusedPaths: result.reusedPaths,
      ...(result.fallbackReason ? { fallbackReason: result.fallbackReason } : {}),
    };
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

  async reloadSnapshot(freshReads = false, revalidateReads = false): Promise<VaultSnapshot | undefined> {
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
    const next = await this.repo.loadSnapshot(freshProject, true, freshReads, undefined, revalidateReads);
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
      this.markReaderLeaf(existing);
      return true;
    }
    const project = this.currentProject;
    const recent = this.app.workspace.getMostRecentLeaf(this.app.workspace.rootSplit);
    const currentPath = this.leafFile(recent)?.path;
    if (recent && currentPath && project && this.repo.isInside(currentPath, project.chapterFolder)) {
      await recent.openFile(file);
      await this.revealChapterLeaf(recent);
      this.markReaderLeaf(recent);
      return true;
    }
    const opened = await this.openNote(path);
    if (opened) {
      const leaf = this.app.workspace.getLeavesOfType("markdown")
        .find((candidate) => !this.isLeafInSidebar(candidate) && this.leafFile(candidate)?.path === path);
      this.markReaderLeaf(leaf);
    }
    return opened;
  }

  /** 关闭或切到非章节笔记时移除正文排版，避免影响其他笔记。 */
  private syncReaderLeaves(): void {
    const chapterPaths = new Set(this.snapshot?.chapters.map((chapter) => chapter.path) ?? []);
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const container = (leaf.view as unknown as { containerEl?: HTMLElement }).containerEl;
      if (!container) continue;
      const file = this.leafFile(leaf);
      const keep = !!file && chapterPaths.has(file.path) && this.readerLeaves.has(container);
      if (keep) {
        this.applyReaderLayout();
        continue;
      }
      if (container.hasClass("is-moxu-reader")) {
        container.removeClass("is-moxu-reader");
        for (const name of ["--moxu-reader-line-height", "--moxu-reader-para-gap", "--moxu-reader-indent", "--moxu-reader-size"]) {
          container.style.removeProperty(name);
        }
      }
      this.readerLeaves.delete(container);
    }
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

  /** 兼容既有入口：写作模式只收起 moxu 自身界面，并在主区域打开正文。 */
  async enterWritingMode(): Promise<void> {
    if (!this.currentProject) {
      await this.activateView();
      return;
    }
    if (!this.writingMode) await this.enterMainWritingMode();
    const snapshot = this.snapshot ?? await this.reloadSnapshot();
    const ordered = sortChapters(snapshot?.chapters ?? []);
    const active = this.app.workspace.getActiveFile();
    const target = ordered.find((chapter) => chapter.path === active?.path) ?? ordered[0];
    if (!target) {
      new Notice("作品里还没有章节；可以先在规划页新建一章。");
      return;
    }
    const existing = this.app.workspace.getLeavesOfType("markdown")
      .find((leaf) => !this.isLeafInSidebar(leaf) && this.leafFile(leaf)?.path === target.path);
    if (existing) await this.revealChapterLeaf(existing);
    else await this.openChapter(target.path);
  }

  /** FR-18 写作流：上一章 / 下一章；无活动章时提示而不是报错。 */
  private async jumpChapter(direction: -1 | 1): Promise<void> {
    if (!this.currentProject) {
      new Notice("请先创建或接管一个作品。");
      return;
    }
    const chapters = sortChapters(this.snapshot?.chapters ?? []);
    if (!chapters.length) {
      new Notice("当前作品还没有可切换的章节。");
      return;
    }
    const active = this.app.workspace.getActiveFile()?.path;
    const index = chapters.findIndex((chapter) => chapter.path === active);
    const target = index < 0
      ? chapters[0]
      : chapters[Math.max(0, Math.min(chapters.length - 1, index + direction))];
    if (target.path === active && index >= 0) {
      new Notice(direction < 0 ? "已经是第一章。" : "已经是最后一章。");
      return;
    }
    await this.openChapter(target.path);
  }

  private async jumpToActiveChapter(): Promise<void> {
    const active = this.app.workspace.getActiveFile()?.path;
    const chapter = this.snapshot?.chapters.find((item) => item.path === active);
    if (!chapter) {
      new Notice("当前笔记不在本作品的章节中；请先打开一章正文。");
      return;
    }
    await this.openChapter(chapter.path);
    const leaf = await this.activateView(false);
    if (leaf.view instanceof MoxuView) leaf.view.focusChapter(chapter.path);
  }

  /** 写作流：直接打开侧栏资料检索并聚焦输入。 */
  private async openLookup(): Promise<void> {
    const companion = await this.openCompanion(true);
    if (companion?.view instanceof MoxuView) companion.view.showLookup();
  }

  /** 打开线索 → 核对；敏感词默认关闭，需作者自行开启。 */
  private async openChecks(): Promise<void> {
    const leaf = await this.activateView();
    if (leaf.view instanceof MoxuView) leaf.view.showThreads("checks");
  }

  private async openCastMatrix(): Promise<void> {
    const leaf = await this.activateView();
    if (leaf.view instanceof MoxuView) leaf.view.showBibleCast();
  }

  private async openSensitiveCheck(): Promise<void> {
    const leaf = await this.activateView();
    if (leaf.view instanceof MoxuView) leaf.view.showThreads("checks", true);
  }

  /** 规划页进入多选批量模式。 */
  private async openBatchMode(): Promise<void> {
    const leaf = await this.activateView();
    if (leaf.view instanceof MoxuView) leaf.view.beginBatch();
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
    if (mode === "adopt" && !this.repo.folderExists(folder)) throw new Error("作品文件夹不存在，请先选择已有目录。");
    const safe = title.replace(/[\\/:*?"<>|]/g, "-");
    const indexPath = `${folder}/${safe}.md`;
    if (this.repo.fileExists(indexPath)) throw new Error("同名作品索引已存在，请换一个作品名。");
    if (mode === "new") {
      await this.repo.createFolder(folder);
      await this.repo.createFolder(chapterFolder);
    }
    const body = mode === "adopt"
      ? "由墨序只读接管。原有正文、属性和链接没有被批量修改。\n"
      : `这里是作品首页。你可以自由添加梗概、主要人物、写作约定和链接。\n\n- 正文文件夹：\`${chapterFolder}\`\n- 章节使用 \`type: chapter\` 才会被识别；未标记时，正文文件夹内的 Markdown 也会自动作为旧稿读取。\n- 在墨序写作台整理顺序、查看上下文并登记伏笔。\n`;
    const content = `---\ntype: project\ntitle: ${JSON.stringify(title)}\nchapterFolder: ${JSON.stringify(chapterFolder)}\ndailyGoal: ${this.settings.defaultDailyGoal}\npremise: null\n---\n# ${title}\n\n${body}`;
    await this.repo.create(indexPath, content);
    const project: ProjectRecord = {
      path: indexPath, folder, title, chapterFolder,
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
    const leaf = await this.activateView();
    // V043-D01：只约束接管出口。revealLeaf 已等待视图加载，仍需兼顾后台
    // deferred 叶子；不新增确认步骤，也不额外移动焦点。
    if (mode === "adopt") {
      await leaf.loadIfDeferred?.();
      if (leaf.view instanceof MoxuView) leaf.view.showPage("plan");
    }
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
    const preview = this.templatePreview("chapter");
    new TextPromptModal(this.app, "新建章节", "章节名", `第${(this.snapshot?.chapters.length ?? 0) + 1}章`, async (title) => {
      const safe = title.replace(/[\\/:*?"<>|]/g, "-");
      const path = `${project.chapterFolder}/${safe}.md`;
      if (this.repo.fileExists(path)) throw new Error("同名章节已存在，请换一个名称或直接打开旧章节。");
      const order = nextChapterOrder(sortChapters(this.snapshot?.chapters ?? []));
      const fields: Record<string, unknown> = {
        type: "chapter",
        title,
        order,
        status: "draft",
        characters: [],
      };
      if (options.arcPath) fields.arc = `[[${propertyTargetPath(options.arcPath)}]]`;
      // 模板只填 schema 内字段；type/title/order 由新建流程决定，避免模板悄悄改排序。
      const overrides = { ...preview.values };
      delete overrides.type;
      delete overrides.title;
      delete overrides.order;
      Object.assign(fields, overrides);
      fields.type = "chapter";
      fields.title = title;
      const lines = Object.entries(fields).map(([key, value]) => yamlEntry(key, value));
      const content = `---\n${lines.join("\n")}\n---\n# ${title}\n\n`;
      const file = await this.repo.create(path, content);
      await this.reloadSnapshot();
      this.notifyProjectChanged();
      await this.openChapter(file.path);
    }, false, () => this.promptPreview("chapter")).open();
  }

  /** 供作品页模板区复用的新建前预览。 */
  promptPreviewFor(kind: TemplateKind): PromptPreview {
    return this.promptPreview(kind);
  }

  /** 新建前预览：字段清单 + 被忽略的未知字段。 */
  private promptPreview(kind: TemplateKind): PromptPreview {
    const preview = this.templatePreview(kind);
    if (preview.empty) return { lines: [], templateLabel: undefined };
    const lines: string[] = [];
    if (preview.error) {
      lines.push(`模板无法解析，将使用默认字段：${preview.error}`);
    } else if (preview.fields.length) {
      lines.push(`将创建 ${preview.fields.length} 个字段：${preview.fields.map((field) => field.label).join("、")}`);
      lines.push("只影响这次新建，不改任何已有文件。");
    }
    if (preview.ignoredKeys.length) {
      lines.push(`已忽略 ${preview.ignoredKeys.length} 个未知字段：${preview.ignoredKeys.join("、")}`);
    }
    return { lines, templateLabel: this.settings.templates[kind] ? `${TEMPLATE_KIND_LABELS[kind]}模板（自定义）` : undefined };
  }

  async createForeshadow() {
    this.requireProject();
    const preview = this.templatePreview("foreshadow");
    new TextPromptModal(this.app, "新建伏笔", "伏笔名称", "未兑现的线索", async (title) => {
      const folder = `${this.currentProject!.folder}/伏笔`;
      const path = `${folder}/${title.replace(/[\\/:*?"<>|]/g, "-")}.md`;
      if (this.repo.fileExists(path)) throw new Error("同名伏笔笔记已存在。");
      const fields: Record<string, unknown> = {
        type: "foreshadow",
        title,
        status: "open",
        planted: null,
        payoff: null,
        deadline: null,
      };
      const overrides = { ...preview.values };
      delete overrides.type;
      delete overrides.title;
      Object.assign(fields, overrides);
      fields.type = "foreshadow";
      fields.title = title;
      const lines = Object.entries(fields).map(([key, value]) => yamlEntry(key, value));
      const content = `---\n${lines.join("\n")}\n---\n# ${title}\n\n## 埋设内容\n\n\n## 计划兑现\n\n\n## 实际兑现\n\n`;
      await this.repo.create(path, content);
      await this.reloadSnapshot();
      this.notifyProjectChanged();
      new Notice("伏笔笔记已创建；请在写作台选择埋设与兑现章节。");
    }, false, () => this.promptPreview("foreshadow")).open();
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
    triggerElement?: HTMLElement;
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
      triggerElement: options.triggerElement,
      candidates: (field) => this.propertyCandidates(field),
      folders: this.folders(),
      suggestOrder: (item) => suggestOrder(sortChapters(this.snapshot?.chapters ?? []), item.path),
      onSave: async (path, values, expected) => {
        let createdFolder: string | undefined;
        if (typeof values.chapterFolder === "string") {
          const folder = this.repo.assertVaultRelativePath(values.chapterFolder, "正文文件夹");
          // A folder the writer typed explicitly is created for them instead of
          // sending them to the file tree; nothing existing is moved.
          if (!this.repo.folderExists(folder)) {
            await this.repo.createFolder(folder);
            createdFolder = folder;
          }
          values.chapterFolder = folder;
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
      onRemoveUnknown: async (path, keys, expected) => {
        await this.repo.removePropertyKeys(path, keys, expected);
        await this.reloadSnapshot();
        this.notifyProjectChanged();
      },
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

  async editChapterProperties(chapter: ChapterRecord, focusKey?: string, write = false, triggerElement?: HTMLElement) {
    this.openPropertyCenter({
      path: chapter.path,
      title: chapter.title,
      // 章节识别复用领域共享口径（isChapterNote）：正文目录内没有 type 的旧稿也按章节处理，
      // 使「计划字数」出现在基本信息；只判定，不补写 type（Q6 / D5）。
      kind: isChapterNote(chapter.frontmatter?.type, chapter.path, this.currentProject?.chapterFolder ?? "") ? "chapter" : "unknown",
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
      triggerElement,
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

  async createEntity(kind: "character" | "location" | "background" | "faction" | "item" | "rule" | "entity" = "character", initialName = "") {
    const project = this.requireProject();
    const labels = { character: "人物", location: "地点", background: "故事背景", faction: "势力", item: "物品", rule: "世界规则", entity: "其他设定" };
    const templateKind: TemplateKind = kind === "character" ? "character" : kind === "location" ? "location" : kind === "rule" ? "rule" : "character";
    const preview = this.templatePreview(templateKind);
    new TextPromptModal(this.app, `新建${labels[kind]}`, "名称", initialName, async (title) => {
      const folder = kind === "character" ? "人物" : kind === "location" ? "地点" : "世界观";
      const path = `${project.folder}/${folder}/${title.replace(/[\\/:*?"<>|]/g, "-")}.md`;
      if (this.repo.fileExists(path)) throw new Error("同名设定笔记已存在。");
      const fields: Record<string, unknown> = kind === "character"
        ? { type: kind, title, summary: null, desire: null, fear: null, flaw: null, boundary: null, voice: null, state: null }
        : kind === "rule" || kind === "item" || kind === "faction"
          ? { type: kind, title, summary: null, rule: null, limit: null, cost: null, state: null }
          : { type: kind, title, summary: null, state: null };
      // 人物/地点/规则模板只覆盖同类字段；其他类型保持默认骨架。
      if (kind === "character" || kind === "location" || kind === "rule") {
        const overrides = { ...preview.values };
        delete overrides.type;
        delete overrides.title;
        Object.assign(fields, overrides);
      }
      fields.type = kind;
      fields.title = title;
      const lines = Object.entries(fields).map(([key, value]) => yamlEntry(key, value));
      await this.repo.create(path, `---\n${lines.join("\n")}\n---\n# ${title}\n\n`);
      await this.reloadSnapshot();
      this.notifyProjectChanged();
      const entity = this.snapshot?.entities.find((item) => item.path === path);
      if (entity) this.editEntity(entity);
    }, false, () => this.promptPreview(templateKind)).open();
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
    new TextPromptModal(this.app, "新建人物变化", "记录名称（例如：林澈交出信件）", draft?.suggestedName ?? "", async (title) => {
      const folder = `${project.folder}/变化`;
      const safe = title.replace(/[\\/:*?"<>|]/g, "-");
      const path = `${folder}/${safe}.md`;
      if (this.repo.fileExists(path)) throw new Error("同名人物变化已存在，请换一个更具体的名称。");
      const chapterLink = source ? `[[${propertyTargetPath(source.path)}]]` : undefined;
      const characterLink = characterPath ? `[[${propertyTargetPath(characterPath)}]]` : undefined;
      let template = changeNoteTemplate(title, chapterLink, characterLink);
      if (draft) {
        // R-18 同口径：选中文本走 PLAIN 发射器，普通文本不加多余引号；需要引号的值仍保留。
        const evidenceYaml = `evidence: ${renderScalarValue(draft.evidence)}\n`;
        template = template.replace("evidence: null\n", evidenceYaml);
      }
      await this.repo.create(path, template);
      await this.reloadSnapshot();
      this.notifyProjectChanged();
      const created = this.snapshot?.changes.find((item) => item.path === path);
      if (created) this.editChange(created, draft ? "evidence" : "plan");
      new Notice("人物变化已创建；计划与成稿事实请在“记录性质”中区分。");
    }).open();
  }

  async createChangeForActiveChapter() {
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
    const active = document.activeElement;
    const trigger = active instanceof HTMLElement && !active.closest(".modal-container")
      ? active
      : document.querySelector<HTMLElement>(".moxu-reorder-trigger") ?? undefined;
    // 仅当前这一轮预览有效；取消第二层后可重试，已完成路径不拿旧版本重复提交。
    const completedPaths = new Set<string>();
    let totalCompleted = 0;
    let writtenSignature: string | undefined;
    new ReorderModal(this.app, sortChapters(sourceChapters), async (paths) => {
      const signature = paths.join("\n");
      if (completedPaths.size && writtenSignature !== signature) {
        throw new Error("首轮已有部分章节写入成功，之后预览顺序又发生变化；为避免按旧版本误写，本次已停止。请取消并重新打开“整理顺序”，刷新核对后再安排剩余章节。");
      }
      const unreadable = sourceChapters.find((chapter) => chapter.readError || !chapter.contentSha256 || !chapter.metadataSha256);
      if (unreadable) throw new Error(`《${unreadable.title}》没有完整的已校验原文或 YAML 版本；请先刷新并修复读取问题，再整理顺序。未写入任何章节。`);
      const plan = planReorder(sourceChapters, paths);
      const changed = plan.updates.filter((update) => !completedPaths.has(update.path)).length;
      if (!changed) {
        if (!completedPaths.size) {
          new Notice("顺序没有变化，未写入任何文件。");
          return true;
        }
        // 写入已全部完成但上次刷新失败时，重试只补刷新，不再拿旧版本重写 order。
        await this.reloadSnapshot();
        this.notifyProjectChanged();
        new Notice(`已更新 ${totalCompleted} 个 order 属性。`);
        return true;
      }
      const expected = new Map(sourceChapters.map((chapter) => [chapter.path, {
        mtime: chapter.mtime, contentSha256: chapter.contentSha256, metadataSha256: chapter.metadataSha256,
      }]));
      const confirm = new ConfirmModal(this.app, "确认写入章节编号", `将修改 ${changed} 个章节的 order 属性，${plan.unchanged + completedPaths.size} 个保持不变。不会移动文件或修改正文。写入前先检查全部版本；若提交中仍发生外部修改，会报告已完成和未完成章节。`, "确认写入", async () => {
        // 每次重试重新排除已确认完成项，避免旧版本预检重复拦截首轮成功文件。
        const pendingUpdates = plan.updates.filter((update) => !completedPaths.has(update.path));
        const result = await executeReorder(
          pendingUpdates,
          expected,
          (path, order, version) => this.repo.updateOrder(path, order, version),
          (path, version) => this.repo.preflightVersion(path, version),
        );
        for (const update of result.completed) completedPaths.add(update.path);
        if (result.completed.length) writtenSignature = signature;
        totalCompleted += result.completed.length;
        await this.reloadSnapshot();
        this.notifyProjectChanged();
        if (result.failed) throw new Error(formatReorderFailure(result));
        new Notice(`已更新 ${totalCompleted} 个 order 属性。`);
      }, {
        persistentError: true,
        guardedClose: true,
        rejectDetachedFailure: true,
      });
      confirm.open();
      return await confirm.result;
    }, { triggerElement: trigger }).open();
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

  async linkCurrentChapter(key: "planted" | "payoff") {
    const active = this.app.workspace.getActiveFile();
    if (!active) { new Notice("请先打开章节。"); return; }
    const threads = this.snapshot?.threads ?? [];
    new ThreadSuggestModal(this.app, threads, async (thread) => {
      await this.repo.updateProperty(thread.path, key, toWikilink(active.path.replace(/\.md$/i, ""), active.basename), { mtime: thread.mtime, contentSha256: thread.contentSha256, metadataSha256: thread.metadataSha256 });
      await this.reloadSnapshot();
      this.notifyProjectChanged();
    }).open();
  }

  async generateBases() {
    const project = this.requireProject();
    const root = project.folder;
    const chapterFilter = `file.inFolder(${JSON.stringify(project.chapterFolder)})`;
    const chapterBase = `filters:\n  and:\n    - ${chapterFilter}\n    - 'file.ext == "md"'\nproperties:\n  order:\n    displayName: 顺序\n  status:\n    displayName: 状态\n  pov:\n    displayName: 视角\n  characters:\n    displayName: 人物\n  summary:\n    displayName: 摘要\nviews:\n  - type: table\n    name: 手稿\n    order:\n      - file.name\n      - order\n      - status\n      - pov\n      - characters\n      - summary\n  - type: kanban\n    name: 修订看板\n    groupBy:\n      property: note.status\n      direction: ASC\n    order:\n      - file.name\n      - order\n      - summary\n`;
    const outlineBase = `filters:\n  and:\n    - ${chapterFilter}\n    - 'file.ext == "md"'\nproperties:\n  order:\n    displayName: 顺序\n  status:\n    displayName: 写作状态\n  arc:\n    displayName: 所属卷\n  outline:\n    displayName: 章纲\n  summary:\n    displayName: 成稿摘要\n  information:\n    displayName: 信息变化\nviews:\n  - type: table\n    name: 章纲\n    order:\n      - file.name\n      - order\n      - status\n      - arc\n      - outline\n      - summary\n  - type: kanban\n    name: 章纲到正文\n    groupBy:\n      property: note.status\n      direction: ASC\n    order:\n      - file.name\n      - arc\n      - outline\n`;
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
        // “本次”口径只在内存累计，关闭 Obsidian 即归零。
        this.sessionWords.set(projectPath, this.sessionWriting(projectPath) + delta);
        this.scheduleHistorySave();
        const total = dailyWords(this.writingHistory, projectPath, date);
        this.wordListeners.forEach((listener) => listener(projectPath, total));
      }
    }).catch((error) => console.warn("Moxu: unable to count changed chapter", file.path, error));
    this.wordQueues.set(file.path, next);
  }
}
