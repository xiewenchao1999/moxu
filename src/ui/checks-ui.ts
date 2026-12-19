/**
 * FR-28 核对页 v4 会话：新鲜扫描、真实覆盖、稳定分批与独立忽略恢复。
 * 只存在当前视图实例；不持久化扫描结果、查询、游标或正文副本。
 */

import { Notice } from "obsidian";
import type MoxuPlugin from "../../main";
import type { VaultSnapshot } from "../vault/repository";
import type { ChapterRecord, ContinuityIssue } from "../domain/types";
import { FreshScanCoordinator, ScanCancelledError, raceWithAbort, type FreshScanResult } from "../vault/fresh-scan";
import type { CurrentCheckRule } from "../domain/current-chapter-checks";
import { PROOFREAD_RULES, isProofreadIssueIgnored, type ProofreadIssue } from "../domain/proofread";
import { FREQUENCY_RULES, isFrequencyIssueIgnored, scanFrequencyPage, type FrequencyIssue, type FrequencyRuleId } from "../domain/text-frequency";
import { isSensitiveHitIgnored, scanSensitiveWords, type SensitiveHit } from "../domain/sensitive";
import {
  chapterRawVersion,
  flattenMentions,
  pageFrequency,
  pageMentions,
  pageProofread,
  pageSensitive,
  type FlatMention,
  type ScanChapterVersion,
  type ScanSessionData,
} from "../domain/scan-session";
import {
  createMentionBatchScanner,
  createProofreadBatchScanner,
  type BatchChapterSource,
  type MentionBatchScanner,
  type ProofreadBatchScanner,
} from "../domain/scan-batch";
import type { MentionGroup } from "../domain/mentions";
import { canUseScanResultForIgnore, summarizeScanCoverage, type ScanCoverage, type ScanFailure, type ScanScope } from "../domain/scan-result-page";
import { recoverIgnoreKeys, ignoreGroupLabel, type IgnoreRuleGroup, type RecoveredIgnore } from "../domain/ignore-recovery";
import { ConfirmModal } from "./modals";
import { encodeReturnFocus } from "./focus";

const RENDER_BATCH = 200;
const IGNORE_BATCH = 100;
/** H1：界面时间片与单切片章节上限；真实 3,000 字章节约 50–100ms，小章节也能及时让出。 */
const SCAN_SLICE_MS = 60;
const SCAN_SLICE_MAX_CHAPTERS = 48;

type Rule = CurrentCheckRule;
type ScanMode = "full" | "continue" | "retry";

interface RuleTotals { filtered: number; unfiltered: number; hasMore: boolean }
interface ChapterData {
  path: string;
  title: string;
  proofread: ProofreadIssue[];
  frequency: FrequencyIssue[];
  mentions: FlatMention[];
  sensitive: SensitiveHit[];
  totals: Partial<Record<Rule, RuleTotals>>;
  settled: Set<Rule>;
  diagnostics?: { ambiguous: Array<{ name: string; candidatePaths: string[]; candidateTitles: string[] }> };
  /** 提及扫描批次产出的分组（供 toScanSessionData / 200 条分页复用）。 */
  mentionGroups?: MentionGroup[];
  complete: boolean;
}

interface ScanSession {
  projectPath: string;
  scope: ScanScope;
  currentChapterPath?: string;
  /** 扫描输入上下文；跨范围、章节、规则或词表路径不得保留为当前结果。 */
  contextKey: string;
  enabledRules: Rule[];
  frequencyRules: FrequencyRuleId[];
  sensitiveWords: string[];
  /** 快照读取阶段停止时尚未取得新快照；不得沿用旧正文声称“版本一致”。 */
  fresh?: FreshScanResult;
  /** 本次声明范围的目录；fresh 缺失时用于继续扫描与显示待完成章节。 */
  plannedChapterPaths: string[];
  chapters: Map<string, ChapterData>;
  /** 每章结果实际对应的正文版本；继续扫描未重算章节时不得换成最新快照版本。 */
  versions: Map<string, ScanChapterVersion>;
  structureSignature: string;
  coverage: ScanCoverage;
  /** H1：由批次扫描器 toScanSessionData 汇入的稳定分页会话数据。 */
  scanData?: ScanSessionData;
  scannedAt: string;
  stopped: boolean;
  failures: ScanFailure[];
}

interface Progress {
  done: number;
  total: number;
  currentTitle?: string;
  batch?: string;
}

function emptyChapter(chapter: ChapterRecord): ChapterData {
  return { path: chapter.path, title: chapter.title, proofread: [], frequency: [], mentions: [], sensitive: [], totals: {}, settled: new Set(), mentionGroups: [], complete: false };
}

function issueIgnored(kind: "proofread" | "frequency" | "sensitive", item: ProofreadIssue | FrequencyIssue | SensitiveHit, plugin: MoxuPlugin): boolean {
  if (kind === "proofread") return isProofreadIssueIgnored(item as ProofreadIssue, plugin.proofreadIgnores);
  if (kind === "frequency") return isFrequencyIssueIgnored(item as FrequencyIssue, plugin.proofreadIgnores);
  return isSensitiveHitIgnored(item as SensitiveHit, plugin.sensitiveIgnored);
}

function pathTitle(snapshot: VaultSnapshot | undefined, path: string): string {
  return snapshot?.chapters.find((chapter) => chapter.path === path)?.title
    ?? snapshot?.changes.find((change) => change.path === path)?.title
    ?? path.split("/").pop()?.replace(/\.md$/i, "") ?? path;
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleTimeString("zh-CN", { hour12: false }) : "";
}

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function coverageLabel(status: ScanCoverage["status"]): string {
  return status === "complete" ? "覆盖完整" : status === "partial" ? "部分完成" : "扫描失败";
}

export class ChecksController {
  private onlyChapter = true;
  private onlyUnignored = true;
  private textEnabled = true;
  private mentionEnabled = true;
  private sensitiveEnabled = false;
  private frequencyRules = new Set<FrequencyRuleId>();
  private entityFilter?: string;
  private session?: ScanSession;
  private scanning = false;
  private stopRequested = false;
  private scanAbort?: AbortController;
  private requestGeneration = 0;
  private progress?: Progress;
  private activeContextKey?: string;
  private fatalError?: string;
  private fatalDetail?: string;
  private fatalContextKey?: string;
  private scanNotice?: string;
  private stalePaths = new Set<string>();
  private structureStale = false;
  private renderedChapterPath?: string;
  /** V0412-D04：只由明确的实体来源章入口设置；活动章不能替代它。 */
  private sourceChapterPath?: string;
  /** V0410-D01：跨页打开来源期间保留原核对章与结果现场。 */
  private navigationReturn?: { chapterPath?: string };
  private sectionOpen = new Map<string, boolean>();
  private mentionGroupOpen = new Map<string, boolean>();
  private textShown = RENDER_BATCH;
  private mentionShown = RENDER_BATCH;
  private sensitiveShown = RENDER_BATCH;
  private ignoredShown: Record<IgnoreRuleGroup, number> = { proofread: IGNORE_BATCH, frequency: IGNORE_BATCH, sensitive: IGNORE_BATCH };
  private undo?: { kind: "proofread" | "sensitive"; key: string; legacyKey?: string };
  private root?: HTMLElement;
  /** 整区重绘前的操作锚点；只在焦点原本位于核对面板内时生效。 */
  private focusAnchor?: { key: string; sectionKey?: string };
  private focusRestoreGeneration = 0;
  private context?: {
    parent: HTMLElement;
    snapshot: VaultSnapshot;
    issues: ContinuityIssue[];
    currentChapter?: ChapterRecord;
    plugin: MoxuPlugin;
    openChapter(path: string, line?: number, safe?: boolean): void;
    openNote(path: string): void;
    editChange(path: string): void;
    reloadIssues(): ContinuityIssue[];
    goPlan(): void;
    requestViewRender(): void;
    prepareNavigationReturn?(path: string, focus?: string): void;
  };

  constructor(private plugin: MoxuPlugin) {}

  /** 扫描输入上下文；只有完全相同的上下文允许保留“上次扫描”。 */
  private currentChapterPath(): string | undefined {
    return this.sourceChapterPath ?? this.returnChapterPath() ?? this.context?.currentChapter?.path;
  }

  private contextKey(): string {
    return JSON.stringify({
      project: this.plugin.currentProject?.path ?? "",
      scope: this.onlyChapter ? "current-chapter" : "project",
      chapter: this.onlyChapter ? this.currentChapterPath() ?? "" : "",
      text: this.textEnabled,
      frequency: [...this.frequencyRules].sort(),
      mentions: this.mentionEnabled,
      sensitive: this.sensitiveEnabled,
      vocabulary: this.sensitiveEnabled ? this.plugin.settings?.sensitiveWordListPath ?? "" : "",
    });
  }

  /** 使旧扫描立即失去写入资格，并释放控制器对重新扫描的等待。 */
  private cancelActiveScan(): void {
    this.requestGeneration++;
    this.scanAbort?.abort();
    this.scanAbort = undefined;
    this.scanning = false;
    this.stopRequested = false;
    this.progress = undefined;
  }

  /** 范围、章节、规则或词表变化后，所有旧请求、游标与 session 均失效。 */
  private invalidateForContextChange(notice: string): void {
    this.cancelActiveScan();
    this.activeContextKey = undefined;
    this.session = undefined;
    this.fatalError = undefined;
    this.fatalDetail = undefined;
    this.fatalContextKey = undefined;
    this.scanNotice = notice;
    this.stalePaths.clear();
    this.textShown = this.mentionShown = this.sensitiveShown = RENDER_BATCH;
  }

  /** 整体 fatal 后，同上下文旧 session 仅可只读参考，不能继续新增忽略。 */
  private previousScanOnFatal(): boolean {
    return !!this.fatalError && this.fatalContextKey === this.contextKey()
      && !!this.session && this.session.contextKey === this.fatalContextKey;
  }

  private ignoreLocked(): boolean {
    return this.scanning || !!this.fatalError || this.plugin.pluginData.isBlocked;
  }

  private canIgnoreItem(path: string): boolean {
    return !!this.session
      && this.session.contextKey === this.contextKey()
      && this.session.chapters.has(path)
      && !this.stalePaths.has(path)
      && !this.ignoreLocked();
  }

  /** 跨页返回签名只描述结果身份、筛选与批次，不包含易变的展开状态。 */
  navigationSignature(): string {
    return JSON.stringify({
      context: this.contextKey(),
      session: this.session ? {
        contextKey: this.session.contextKey,
        scannedAt: this.session.scannedAt,
        scope: this.session.scope,
        paths: [...this.session.chapters.keys()],
        coverage: this.session.coverage.status,
      } : undefined,
      textShown: this.textShown,
      mentionShown: this.mentionShown,
      sensitiveShown: this.sensitiveShown,
      entityFilter: this.entityFilter ?? "",
      onlyUnignored: this.onlyUnignored,
    });
  }

  /** 只冻结原核对章；滚动与焦点由主视图统一保存。 */
  freezeNavigationChapter(_targetPath: string): void {
    this.navigationReturn = {
      chapterPath: this.renderedChapterPath ?? this.context?.currentChapter?.path,
    };
  }

  endNavigationReturn(): void {
    this.navigationReturn = undefined;
  }

  private returnChapterPath(): string | undefined {
    return this.navigationReturn?.chapterPath;
  }

  resetProject(): void {
    this.navigationReturn = undefined;
    this.sectionOpen.clear();
    this.mentionGroupOpen.clear();
    this.cancelActiveScan();
    this.session = undefined;
    this.progress = undefined;
    this.activeContextKey = undefined;
    this.fatalError = undefined;
    this.fatalDetail = undefined;
    this.fatalContextKey = undefined;
    this.scanNotice = undefined;
    this.stalePaths.clear();
    this.renderedChapterPath = undefined;
    this.sourceChapterPath = undefined;
    this.entityFilter = undefined;
    this.textShown = this.mentionShown = this.sensitiveShown = RENDER_BATCH;
  }

  /** 视图静默刷新后同步快照；仅在新鲜度标记变化时重绘当前核对面板。 */
  updateSnapshot(snapshot: VaultSnapshot): void {
    if (!this.context) return;
    const previousStale = [...this.stalePaths].sort();
    const previousStructureStale = this.structureStale;
    this.context.snapshot = snapshot;
    if (this.context.currentChapter) {
      const currentPath = this.context.currentChapter.path;
      this.context.currentChapter = snapshot.chapters.find((chapter) => chapter.path === currentPath);
    }
    this.refreshFreshness();
    const nextStale = [...this.stalePaths].sort();
    const freshnessChanged = previousStructureStale !== this.structureStale
      || previousStale.length !== nextStale.length
      || previousStale.some((path, index) => path !== nextStale[index]);
    if (freshnessChanged) this.paint();
  }

  enableSensitive(): void {
    if (this.sensitiveEnabled) return;
    this.sensitiveEnabled = true;
    this.invalidateForContextChange("规则范围已变化，请重新扫描；旧结果不会冒充新规则。");
  }

  showMentionsForEntity(entityPath: string, sourceChapterPath?: string): void {
    const nextOnlyChapter = !!sourceChapterPath;
    const changed = this.onlyChapter !== nextOnlyChapter
      || this.sourceChapterPath !== sourceChapterPath
      || !this.mentionEnabled;
    this.onlyChapter = nextOnlyChapter;
    this.sourceChapterPath = sourceChapterPath;
    this.entityFilter = entityPath;
    this.mentionEnabled = true;
    this.sectionOpen.set("提及", true);
    if (changed) this.invalidateForContextChange("范围或规则已变化，请重新扫描；旧结果不会冒充新范围。");
    else this.session = undefined;
    this.scanNotice = sourceChapterPath
      ? "已带入实体与来源章筛选；重新扫描后只筛选提及分组，不影响文本与敏感词。"
      : "已带入实体筛选，范围为全作品；重新扫描后只筛选提及分组，不影响文本与敏感词。";
  }

  render(
    parent: HTMLElement,
    snapshot: VaultSnapshot,
    issues: ContinuityIssue[],
    currentChapter: ChapterRecord | undefined,
    callbacks: {
      openChapter(path: string, line?: number, safe?: boolean): void;
      openNote(path: string): void;
      editChange(path: string): void;
      reloadIssues(): ContinuityIssue[];
      goPlan(): void;
      requestViewRender(): void;
      prepareNavigationReturn?(path: string, focus?: string): void;
    },
  ): void {
    const nextChapterPath = this.sourceChapterPath ?? this.returnChapterPath() ?? currentChapter?.path;
    if (this.onlyChapter && this.renderedChapterPath !== nextChapterPath) {
      if (this.renderedChapterPath !== undefined && (this.session || this.scanning || this.fatalError)) {
        // 使上一章尚未返回的请求失效；旧结果绝不能挂到新章名下。
        this.invalidateForContextChange("当前章已切换；上一章旧结果已隐藏，请为新章重新扫描。");
      }
      this.session = undefined;
      this.stalePaths.clear();
    }
    this.renderedChapterPath = nextChapterPath;
    this.context = { parent, snapshot, issues, currentChapter, plugin: this.plugin, ...callbacks };
    const nextContextKey = this.contextKey();
    const retainedContextKey = this.activeContextKey ?? this.session?.contextKey ?? this.fatalContextKey;
    if (retainedContextKey && retainedContextKey !== nextContextKey) {
      this.invalidateForContextChange("范围或规则已变化，请重新扫描；旧结果不会冒充新范围。");
    }
    this.focusAnchor = undefined;
    this.focusRestoreGeneration++;
    parent.empty();
    this.root = parent.createDiv({ cls: "moxu-checks-v4", attr: { "data-scan-batch-hook": "v050" } });
    const remember = (event: Event) => {
      const target = event.target;
      if (target instanceof HTMLElement) this.rememberFocusAnchor(target.closest<HTMLElement>("button, summary, input, select, [data-check-focus]"));
    };
    this.root.addEventListener("focusin", remember);
    this.root.addEventListener("click", remember, true);
    this.refreshFreshness();
    this.paint();
  }

  /** H3：优先复用快照记录的正文哈希，避免每次外部刷新重新 SHA-256 全部章节。 */
  private rawVersion(chapter: Pick<ChapterRecord, "path" | "body" | "bodySha256">): ScanChapterVersion {
    if (chapter.bodySha256?.startsWith("sha256:")) return { path: chapter.path, rawSha256: chapter.bodySha256 };
    return chapterRawVersion(chapter);
  }

  private refreshFreshness(): void {
    const session = this.session;
    const snapshot = this.context?.snapshot;
    if (!session || !snapshot) return;
    if (!session.fresh) {
      // 快照读取阶段已停止：没有可比较的新版本，不能把空签名当成“结构已变化”。
      this.stalePaths.clear();
      this.structureStale = false;
      return;
    }
    const currentVersions = snapshot.chapters.map((chapter) => this.rawVersion(chapter));
    const expected = [...session.versions.values()];
    const currentByPath = new Map(currentVersions.map((chapter) => [chapter.path, chapter.rawSha256]));
    this.stalePaths = new Set(expected
      .filter((chapter) => currentByPath.get(chapter.path) !== chapter.rawSha256)
      .map((chapter) => chapter.path));
    const signature = snapshot.chapters.map((chapter) => `${chapter.path}:${chapter.metadataSha256 ?? chapter.mtime}`).join("|");
    this.structureStale = signature !== session.structureSignature;
  }

  private paint(focusSelector?: string): void {
    const root = this.root;
    const ctx = this.context;
    if (!root || !ctx || !root.isConnected) return;
    // 即使本轮没有新锚点，也要让上一轮排队的 rAF/setTimeout 补焦失效。
    this.focusRestoreGeneration++;
    this.captureFocusAnchor(root);
    root.empty();
    // T-15：未扫描且非扫描中/无失败时只显示空态与范围控件，不堆覆盖行。
    const showCoverage = !!(this.session || this.scanning || this.fatalError);
    if (showCoverage) this.renderCoverage(root);
    this.renderScopeFilters(root);
    if (this.allOptionalRulesOff()) {
      root.createDiv({ cls: "moxu-banner moxu-all-optional-off", attr: { role: "status" } })
        .createEl("p", { text: "文本、提及和敏感词均已关闭；结构检查仍会运行。可在「规则」菜单分别开启。" });
    }
    if (this.fatalError && this.session) {
      const alert = root.createDiv({ cls: "moxu-banner is-warning moxu-scan-fatal", attr: { role: "alert" } });
      alert.createEl("p", { text: this.fatalError });
      if (this.fatalDetail) alert.createEl("p", { cls: "moxu-muted", text: this.fatalDetail });
    }
    if (this.scanNotice) root.createEl("p", { cls: "moxu-muted moxu-checks-notice", text: this.scanNotice, attr: { role: "status" } });

    if (this.onlyChapter && !this.currentChapterPath()) {
      const empty = root.createDiv({ cls: "moxu-empty moxu-empty-guided" });
      empty.createEl("h3", { text: "先选择或打开一章" });
      empty.createEl("p", { text: "当前章范围不会把其他章的 0 命中冒充本章结果，也不会自动偷跑全作品扫描。" });
      const actions = empty.createDiv({ cls: "moxu-empty-actions" });
      actions.createEl("button", { cls: "mod-cta", text: "去规划选择" }).addEventListener("click", () => ctx.goPlan());
      actions.createEl("button", { cls: "moxu-button", text: "改为全作品扫描" }).addEventListener("click", () => {
        this.onlyChapter = false;
        this.invalidateForContextChange("范围或规则已变化，请重新扫描；旧结果不会冒充新范围。");
        this.paint();
      });
    } else if (!this.session && !this.scanning) {
      const empty = root.createDiv({ cls: "moxu-empty moxu-empty-guided" });
      empty.createEl("h3", { text: this.fatalError ? "本次扫描失败" : "还没有本次核对结果" });
      empty.createEl("p", {
        text: this.fatalError
          ? `本次没有可用扫描结果${this.fatalDetail ? `（${this.fatalDetail}）` : ""}；失败章节不计为 0 命中，也不能据此判断没有问题。请排除读取问题后重新扫描。`
          : "重新扫描会先读取当前范围内的最新正文；只读，不自动改稿。",
      });
      const actions = empty.createDiv({ cls: "moxu-scan-actions" });
      actions.createEl("button", { cls: "mod-cta", text: "重新扫描" }).addEventListener("click", () => void this.startScan("full"));
    }
    // T-23：fatal 且无旧结果时只保留一条失败态与重试，不叠加覆盖/分区空态。
    if (this.fatalError && !this.session && !this.scanning) {
      this.restoreFocusAnchor();
      return;
    }

    const retainedSession = this.session;
    if (retainedSession && (this.scanning || this.previousScanOnFatal())) {
      const old = root.createDiv({ cls: "moxu-banner is-warning moxu-previous-scan", attr: { role: "status" } });
      old.createEl("p", {
        text: this.fatalError
          ? `以下为上次扫描 · ${formatTime(retainedSession.scannedAt)}；旧结果不代表本次范围已完成，仅供只读查看，重新扫描成功前不能新增忽略。`
          : `以下为上次扫描 · ${formatTime(retainedSession.scannedAt)}；正在生成新结果，新旧结果不混排，扫描完成前不能新增忽略。`,
      });
    }

    this.renderStructure();
    this.renderText();
    this.renderMentions();
    if (this.sensitiveEnabled) this.renderSensitive();
    this.renderIgnored();
    this.renderScopeHelp(root);
    this.renderUndo(root);
    if (focusSelector && !this.focusAnchor) {
      this.focusAnchor = { key: `selector:${focusSelector}` };
    }
    this.restoreFocusAnchor();
  }

  /** 用稳定动作/行键而非按钮文案或行号作锚点，避免追加后命中另一条结果。 */
  private captureFocusAnchor(root: HTMLElement): void {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !root.contains(active)) return;
    this.rememberFocusAnchor(active.closest<HTMLElement>("button, summary, input, select, [data-check-focus], .moxu-checks-v4-status"));
  }

  private rememberFocusAnchor(control: HTMLElement | null): void {
    if (!control || control.hasAttribute("disabled")) return;
    const section = control.closest<HTMLElement>(".moxu-checks-section");
    const sectionKey = section?.querySelector(".moxu-checks-section-title")?.textContent?.trim();
    let key: string | undefined;
    if (control.dataset.checkFocus) key = `focus:${control.dataset.checkFocus}`;
    else if (control.dataset.action) key = `action:${control.dataset.action}`;
    else if (control.classList.contains("moxu-checks-v4-status")) key = "status:coverage";
    else if (control instanceof HTMLInputElement) key = `input:${control.getAttribute("aria-label") ?? ""}`;
    else if (control.tagName === "SUMMARY") key = `summary:${sectionKey ?? ""}`;
    else if (control instanceof HTMLButtonElement) {
      const row = control.closest<HTMLElement>("[data-check-row]");
      key = row?.dataset.checkRow
        ? `row:${row.dataset.checkRow}:${control.textContent?.trim() ?? ""}`
        : `button:${control.textContent?.trim() ?? ""}`;
    }
    if (!key || key.endsWith(":")) return;
    this.focusAnchor = { key, sectionKey };
  }

  private restoreFocusAnchor(): void {
    const anchor = this.focusAnchor;
    if (!anchor || !this.root) return;
    const root = this.root;
    const generation = this.focusRestoreGeneration;
    const apply = () => {
      if (generation !== this.focusRestoreGeneration || root !== this.root) return;
      // 用户已在后续重绘间隙主动操作其他控件时，不抢焦。
      const active = document.activeElement as HTMLElement | null;
      if (active && active !== document.body && active !== document.documentElement && root.contains(active)) return;
      const section = [...root.querySelectorAll<HTMLElement>(".moxu-checks-section")]
        .find((item) => item.querySelector(".moxu-checks-section-title")?.textContent?.trim() === anchor.sectionKey);
      const scope: ParentNode = section ?? root;
      let target: HTMLElement | null = null;
      if (anchor.key.startsWith("selector:")) {
        target = root.querySelector<HTMLElement>(anchor.key.slice("selector:".length));
      } else if (anchor.key.startsWith("focus:")) {
        const value = anchor.key.slice("focus:".length);
        target = [...root.querySelectorAll<HTMLElement>("[data-check-focus]")]
          .find((item) => item.dataset.checkFocus === value) ?? null;
      } else if (anchor.key.startsWith("action:")) {
        const value = anchor.key.slice("action:".length);
        target = [...root.querySelectorAll<HTMLElement>("[data-action]")]
          .find((item) => item.dataset.action === value && !(item as HTMLButtonElement).disabled) ?? null;
      } else if (anchor.key.startsWith("input:")) {
        const label = anchor.key.slice("input:".length);
        target = [...scope.querySelectorAll<HTMLInputElement>("input")]
          .find((item) => item.getAttribute("aria-label") === label && !item.disabled) ?? null;
      } else if (anchor.key.startsWith("row:")) {
        const [, rowKey, action] = anchor.key.split(":");
        const row = [...root.querySelectorAll<HTMLElement>("[data-check-row]")]
          .find((item) => item.dataset.checkRow === rowKey);
        target = [...(row?.querySelectorAll<HTMLButtonElement>("button:not([disabled])") ?? [])]
          .find((button) => button.textContent?.trim() === action) ?? null;
      } else if (anchor.key.startsWith("summary:")) {
        target = section?.querySelector<HTMLElement>("summary") ?? null;
      } else if (anchor.key === "status:coverage") {
        target = root.querySelector<HTMLElement>(".moxu-checks-v4-status");
      } else if (anchor.key.startsWith("button:")) {
        const text = anchor.key.slice("button:".length);
        target = [...scope.querySelectorAll<HTMLButtonElement>("button:not([disabled])")]
          .find((button) => button.textContent?.trim() === text) ?? null;
      }
      if (!target && section) {
        const done = section.querySelector<HTMLElement>(".moxu-checks-all-shown");
        const count = section.querySelector<HTMLElement>(".moxu-checks-count-line");
        target = done ?? count ?? section.querySelector<HTMLElement>("summary");
      }
      if (!target) target = root.querySelector<HTMLElement>(".moxu-checks-v4-status");
      if (!target) return;
      if (!target.hasAttribute("tabindex") && !/^(BUTTON|INPUT|SELECT|TEXTAREA|SUMMARY|A)$/.test(target.tagName)) {
        target.setAttribute("tabindex", "-1");
      }
      target.focus({ preventScroll: true });
      if (document.activeElement === target) this.focusAnchor = undefined;
    };
    // 与视图/宿主的异步重绘同帧执行；0ms 兜底覆盖 rAF 被节流的环境。
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(apply);
    window.setTimeout(apply, 0);
  }

  private renderCoverage(parent: HTMLElement): void {
    const ctx = this.context!;
    const session = this.session;
    const bar = parent.createDiv({ cls: "moxu-scan-coverage", attr: { "aria-label": "扫描范围、覆盖与新鲜度" } });
    const scope = bar.createDiv({ cls: "moxu-scan-coverage-group" });
    scope.createSpan({ cls: "moxu-checks-kicker", text: "扫描范围" });
    const scopeChapterPath = this.currentChapterPath();
    const scopeChapter = ctx.snapshot.chapters.find((chapter) => chapter.path === scopeChapterPath)
      ?? (scopeChapterPath === ctx.currentChapter?.path ? ctx.currentChapter : undefined);
    const scopeText = this.onlyChapter ? `当前章《${scopeChapter?.title ?? "未选择"}》` : "全作品";
    scope.createSpan({ text: scopeText });
    const previousOnFatal = this.previousScanOnFatal();
    if (session) scope.createSpan({ cls: "moxu-muted", text: previousOnFatal ? `上次扫描 · ${formatTime(session.scannedAt)}` : `上次完成 ${formatTime(session.scannedAt)}` });

    const coverage = bar.createDiv({ cls: "moxu-scan-coverage-group moxu-checks-v4-status", attr: { tabindex: "-1", "aria-live": "polite" } });
    coverage.createSpan({ cls: "moxu-checks-kicker", text: "覆盖" });
    if (this.fatalError && !this.scanning) {
      coverage.createSpan({ cls: "moxu-coverage-status is-failed", text: `${this.onlyChapter ? "当前章" : "全作品"} · 扫描失败` });
      coverage.createSpan({ cls: "moxu-soft-warning", text: "本次扫描整体不可用；失败章节不计为 0 命中，也不能据此判断没有问题。" });
      if (session) coverage.createSpan({ cls: "moxu-previous-scan", text: `以下保留上次扫描 · ${formatTime(session.scannedAt)}；旧结果不代表本次范围已完成，仅供查看。` });
    } else if (this.scanning) coverage.createSpan({ cls: "moxu-scan-progress-status", text: this.progress ? `正在核对… ${this.progress.done}/${this.progress.total} 章` : "正在读取最新正文…" });
    else if (session) {
      const noUsable = session.stopped && session.coverage.completedChapterPaths.length === 0 && session.chapters.size === 0;
      const status = noUsable ? "failed" : session.coverage.status;
      coverage.createSpan({ cls: `moxu-coverage-status is-${status}`, text: `${this.onlyChapter ? "当前章" : "全作品"} · ${noUsable ? "扫描未完成" : coverageLabel(status)}` });
      const c = session.coverage;
      const done = c.completedChapterPaths.length;
      const total = this.onlyChapter ? 1 : ctx.snapshot.chapters.length;
      coverage.createSpan({ cls: "moxu-muted", text: `已完成 ${done}/${total} 章${c.pendingChapterPaths.length ? `；${c.pendingChapterPaths.length} 章尚未计算` : ""}${c.failedChapterPaths.length ? `；${c.failedChapterPaths.length} 章失败` : ""}` });
      if (c.status === "complete") coverage.createSpan({ cls: "moxu-muted", text: "已开启规则与全部结果批次均完成" });
      if (c.status === "partial" && !c.pendingChapterPaths.length && !c.failedChapterPaths.length && !c.incompleteBatches.length && c.failures.length) {
        coverage.createSpan({ cls: "moxu-muted", text: "存在未完成配置或规则；详见未完成范围" });
      }
    } else {
      coverage.createSpan({ cls: "moxu-muted", text: this.scanning ? "计算中" : "尚未扫描" });
    }

    const freshness = bar.createDiv({ cls: "moxu-scan-coverage-group" });
    freshness.createSpan({ cls: "moxu-checks-kicker", text: "新鲜度" });
    if (this.stalePaths.size) freshness.createSpan({ cls: "moxu-soft-warning", text: `${this.stalePaths.size} 章正文待重扫；旧行号可能失准` });
    else if (session && !previousOnFatal && session.fresh) freshness.createSpan({ cls: "moxu-muted", text: "扫描时正文版本一致" });
    if (this.structureStale) freshness.createSpan({ cls: "moxu-soft-warning", text: "属性或关系已变化 · 结构待重扫" });
    if (session && this.scanning) freshness.createSpan({ cls: "moxu-muted moxu-previous-scan", text: "正在生成新结果；当前显示上次扫描" });
    else if (previousOnFatal) freshness.createSpan({ cls: "moxu-soft-warning moxu-previous-scan", text: "上次扫描仅供只读参考；重新扫描成功前不能新增忽略" });

    const actions = bar.createDiv({ cls: "moxu-scan-actions" });
    const rescan = actions.createEl("button", { cls: "moxu-button", text: this.stalePaths.size ? "重新扫描当前范围" : "重新扫描" });
    const coordinatorBusy = this.plugin.freshScan?.scanning ?? false;
    rescan.disabled = this.scanning || coordinatorBusy || (this.onlyChapter && !this.currentChapterPath());
    rescan.addEventListener("click", () => void this.startScan("full"));
    if (this.scanning) {
      const stop = actions.createEl("button", { cls: "moxu-button moxu-scan-stop", text: this.stopRequested ? "正在停止…" : "停止" });
      stop.disabled = this.stopRequested;
      stop.addEventListener("click", () => {
        if (this.stopRequested || !this.scanning) return;
        this.stopRequested = true;
        // 只中止本代次；协调器立即释放新扫描资格，迟到的旧 I/O 由代次丢弃。
        this.scanAbort?.abort();
        // M47：停止只在覆盖条更新按钮与进度，不做整页重绘。
        this.updateScanProgressUI();
      });
    } else if (session && !this.fatalError) {
      const pending = session.coverage.pendingChapterPaths.length;
      const failed = session.coverage.failedChapterPaths.length;
      if (pending) actions.createEl("button", { cls: "moxu-button", text: "继续未完成章节" }).addEventListener("click", () => void this.startScan("continue"));
      if (failed || session.coverage.failures.some((failure) => failure.retryable)) {
        actions.createEl("button", { cls: "moxu-button", text: "重试失败项" }).addEventListener("click", () => void this.startScan("retry"));
      }
    }

    if (this.scanning && this.progress) {
      // M47：进度只在覆盖条内（文字 + aria-live + 进度条 + 停止），不出现全页 spinner。
      const progress = bar.createDiv({ cls: "moxu-scan-progress", attr: { role: "progressbar", "aria-label": "核对扫描进度", "aria-valuemin": "0", "aria-valuemax": String(Math.max(1, this.progress.total)), "aria-valuenow": String(this.progress.done), "aria-valuetext": `已完成 ${this.progress.done}/${this.progress.total} 章` } });
      progress.style.gridColumn = "1 / -1";
      progress.createSpan({ cls: "moxu-progress-fill" }).style.width = `${Math.min(100, this.progress.done / Math.max(1, this.progress.total) * 100)}%`;
      const live = bar.createEl("p", { cls: "moxu-muted moxu-scan-progress-live", text: `正在读取并核对… 已完成 ${this.progress.done}/${this.progress.total} 章${this.progress.currentTitle ? ` · 当前《${this.progress.currentTitle}》` : ""}${this.progress.batch ? ` · ${this.progress.batch}` : ""}`, attr: { "aria-live": "polite" } });
      live.style.gridColumn = "1 / -1";
    }

    if (session && !this.fatalError && (session.coverage.pendingChapterPaths.length || session.coverage.failedChapterPaths.length || session.coverage.failures.length || session.stopped)) {
      const details = parent.createEl("details", { cls: "moxu-incomplete-scope" });
      details.createEl("summary", { text: `未完成范围（${session.coverage.pendingChapterPaths.length + session.coverage.failedChapterPaths.length} 章）` });
      this.lazyChecksDetails(details, false, () => {
        const body = details.createDiv({ cls: "moxu-incomplete-body" });
        if (session.stopped) body.createEl("p", { cls: "moxu-soft-warning", text: `已停止：${session.coverage.pendingChapterPaths.length} 章未完成；停止不计为读取错误。` });
        for (const path of session.coverage.pendingChapterPaths) body.createEl("p", { text: `待继续：${pathTitle(ctx.snapshot, path)} — 尚有规则或后续批次未计算` });
        for (const path of session.coverage.failedChapterPaths) body.createEl("p", { cls: "moxu-soft-warning", text: `失败：${pathTitle(ctx.snapshot, path)} — 不计为 0 命中` });
        for (const failure of session.coverage.failures.slice(0, 30)) {
          body.createEl("p", { cls: "moxu-muted", text: `${failure.path ? `${pathTitle(ctx.snapshot, failure.path)}：` : ""}${failure.message}` });
        }
      });
    }
  }

  /** H1/M47：扫描期间只就地更新覆盖条、进度条与停止按钮，不重建整页。 */
  private updateScanProgressUI(): void {
    const root = this.root;
    const progress = this.progress;
    if (!root?.isConnected || !progress) return;
    const status = root.querySelector<HTMLElement>(".moxu-scan-progress-status");
    if (status) status.textContent = `正在核对… ${progress.done}/${progress.total} 章`;
    const bar = root.querySelector<HTMLElement>(".moxu-scan-progress");
    if (bar) {
      bar.setAttribute("aria-valuemax", String(Math.max(1, progress.total)));
      bar.setAttribute("aria-valuenow", String(progress.done));
      bar.setAttribute("aria-valuetext", `已完成 ${progress.done}/${progress.total} 章`);
      const fill = bar.querySelector<HTMLElement>(".moxu-progress-fill");
      if (fill) fill.style.width = `${Math.min(100, progress.done / Math.max(1, progress.total) * 100)}%`;
    }
    const live = root.querySelector<HTMLElement>(".moxu-scan-progress-live");
    if (live) {
      live.textContent = `正在读取并核对… 已完成 ${progress.done}/${progress.total} 章${progress.currentTitle ? ` · 当前《${progress.currentTitle}》` : ""}${progress.batch ? ` · ${progress.batch}` : ""}`;
    }
    const stop = root.querySelector<HTMLButtonElement>(".moxu-scan-actions .moxu-scan-stop");
    if (stop) {
      stop.disabled = this.stopRequested;
      stop.textContent = this.stopRequested ? "正在停止…" : "停止";
    }
  }

  private renderScopeFilters(parent: HTMLElement): void {
    const row = parent.createDiv({ cls: "moxu-checks-filters moxu-checks-v4-filters" });
    const toggle = (label: string, active: boolean, aria: string, on: () => void) => {
      const button = row.createEl("button", { cls: `moxu-button moxu-toggle ${active ? "is-active" : ""}`, text: label, attr: { "aria-pressed": active ? "true" : "false", "aria-label": aria } });
      button.addEventListener("click", () => {
        on();
        this.invalidateForContextChange("范围或规则已变化，请重新扫描；旧结果不会冒充新范围。");
        this.paint();
      });
      return button;
    };
    toggle("仅本章", this.onlyChapter, "仅扫描当前章", () => {
      this.onlyChapter = !this.onlyChapter;
      this.sourceChapterPath = undefined;
      this.entityFilter = undefined;
      this.renderedChapterPath = this.currentChapterPath();
    });
    const unignored = row.createEl("button", { cls: `moxu-button moxu-toggle ${this.onlyUnignored ? "is-active" : ""}`, text: "未忽略", attr: { "aria-pressed": this.onlyUnignored ? "true" : "false", title: "未忽略只过滤校对、高频与敏感词；不过滤提及和结构。", "aria-label": "只看未忽略项（只过滤校对、高频与敏感词）" } });
    unignored.addEventListener("click", () => { this.onlyUnignored = !this.onlyUnignored; this.textShown = this.sensitiveShown = RENDER_BATCH; this.paint(); });

    // T-21：规则开关统一进入「规则」菜单；敏感词默认关闭不渲染分区。
    const rules = row.createEl("details", { cls: "moxu-checks-rules-menu" });
    rules.createEl("summary", { text: "规则", attr: { "aria-label": "核对规则开关" } });
    this.lazyChecksDetails(rules, false, () => {
      const ruleBody = rules.createDiv({ cls: "moxu-checks-rules-body" });
      const switchRow = (label: string, aria: string, checked: boolean, onChange: (checked: boolean) => void) => {
        const wrap = ruleBody.createEl("label", { cls: "moxu-switch-label" });
        wrap.createSpan({ cls: "moxu-switch-title", text: label });
        const box = wrap.createEl("input", { attr: { type: "checkbox", role: "switch", "aria-label": aria } });
        box.checked = checked;
        box.addEventListener("change", () => onChange(box.checked));
        return box;
      };
      switchRow("基础校对", "基础校对开关", this.textEnabled, (checked) => { this.textEnabled = checked; this.invalidateForRuleChange(); });
      for (const rule of FREQUENCY_RULES) {
        switchRow(rule.label, `${rule.label}规则开关`, this.frequencyRules.has(rule.id), (checked) => {
          if (checked) this.frequencyRules.add(rule.id);
          else this.frequencyRules.delete(rule.id);
          this.textEnabled = true;
          this.invalidateForRuleChange();
        });
      }
      switchRow("未链接提及", "未链接提及开关", this.mentionEnabled, (checked) => { this.mentionEnabled = checked; this.invalidateForRuleChange(); });
      switchRow("敏感词自查", "敏感词自查开关", this.sensitiveEnabled, (checked) => {
        this.sensitiveEnabled = checked;
        this.invalidateForRuleChange();
      });
    });
    if (this.entityFilter) {
      const entity = this.context?.snapshot.entities.find((item) => item.path === this.entityFilter);
      const chip = row.createEl("button", { cls: "moxu-chip is-active", text: `实体：${entity?.title ?? this.entityFilter} ×`, attr: { "aria-label": "清除提及实体筛选" } });
      chip.addEventListener("click", () => { this.entityFilter = undefined; this.mentionShown = RENDER_BATCH; this.paint(); });
    }
  }

  /**
   * v0.5 按需展开分区：未展开时不构建内容 DOM；首次展开才调用 build。
   * summary 始终显示标题、计数与状态，供键盘与读屏读取。
   */
  private section(title: string, countText: string, open: boolean, status: string | undefined, build: (body: HTMLElement) => void): void {
    const details = this.root!.createEl("details", {
      cls: "moxu-checks-section moxu-checks-v4-section",
      attr: { "data-check-section": title },
    });
    const key = title.split(" · ")[0]!;
    const summary = details.createEl("summary");
    summary.createSpan({ cls: "moxu-checks-section-title", text: title });
    if (countText) summary.createSpan({ cls: "moxu-checks-count-text", text: countText });
    if (status) summary.createSpan({ cls: "moxu-muted", text: status });
    let built = false;
    const ensure = () => {
      if (built) return;
      built = true;
      const body = details.createDiv({ cls: "moxu-checks-section-body" });
      build(body);
    };
    details.open = this.sectionOpen.get(key) ?? open;
    if (details.open) ensure();
    details.addEventListener("toggle", () => {
      this.sectionOpen.set(key, details.open);
      if (details.open) ensure();
    });
  }

  /** 原生 details 懒建：未展开不创建正文 DOM。 */
  private lazyChecksDetails(
    details: HTMLDetailsElement,
    open: boolean,
    build: () => void,
    onToggle?: (open: boolean) => void,
  ): void {
    let built = false;
    const ensure = () => { if (built) return; built = true; build(); };
    details.open = open;
    if (details.open) ensure();
    details.addEventListener("toggle", () => {
      onToggle?.(details.open);
      if (details.open) ensure();
    });
  }

  private renderStructure(): void {
    const issues = this.context!.issues;
    this.section("结构", `${issues.length}`, issues.length > 0,
      issues.length ? "全作品 · 不受仅本章影响" : "没有发现结构性问题 · 全作品 · 不受仅本章影响", (body) => {
        if (!issues.length) {
          body.createEl("p", { cls: "moxu-muted", text: "没有发现结构性问题。这不代表稿件没有文学、逻辑或平台合规问题。" });
          return;
        }
        const list = body.createDiv({ cls: "moxu-issue-list" });
        for (const issue of issues) {
          const item = list.createEl("article", { cls: `moxu-issue severity-${issue.severity}` });
          item.createSpan({ cls: "moxu-issue-dot", attr: { "aria-hidden": "true" } });
          const content = item.createDiv({ cls: "moxu-issue-body" });
          content.createEl("p", { text: issue.message });
          const meta = content.createDiv({ cls: "moxu-issue-meta" });
          meta.createEl("button", { cls: "moxu-link", text: pathTitle(this.context!.snapshot, issue.path) }).addEventListener("click", () => this.context!.openNote(issue.path));
          if (issue.evidence) meta.createSpan({ text: issue.evidence });
          if (issue.chapterPath && issue.chapterPath !== issue.path) meta.createEl("button", { cls: "moxu-link", text: "定位章节" }).addEventListener("click", () => this.context!.openChapter(issue.chapterPath!));
        }
      });
  }

  private chapterRows<T extends { path: string }>(kind: "proofread" | "frequency" | "mentions" | "sensitive"): T[] {
    const session = this.session;
    if (!session) return [];
    const rows: T[] = [];
    for (const chapter of session.chapters.values()) rows.push(...(chapter[kind] as unknown as T[]));
    return rows;
  }

  /** 所有声明章节的该规则均耗尽，才允许显示全量 T/V 与“已显示全部”。 */
  private knownRuleTotal(rule: Rule): boolean {
    const session = this.session;
    if (!session) return false;
    const paths = session.scope === "current-chapter"
      ? [session.currentChapterPath].filter((path): path is string => !!path)
      : session.plannedChapterPaths;
    return paths.length > 0 && paths.every((path) => session.chapters.get(path)?.settled.has(rule));
  }

  private renderText(): void {
    const all = this.chapterRows<ProofreadIssue | FrequencyIssue>("proofread");
    const frequency = this.chapterRows<FrequencyIssue>("frequency");
    const rows = [...all, ...frequency];
    const filtered = rows.filter((item) => !this.onlyUnignored || !issueIgnored("legacyKey" in item ? "proofread" : "frequency", item, this.plugin));
    const ignored = rows.length - filtered.length;
    const knownTotal = this.knownRuleTotal("proofread") && (!this.frequencyRules.size || this.knownRuleTotal("frequency"));
    const summaryCount = !this.session ? "总数尚不可知" : !knownTotal ? "总数尚不可知" : `当前筛选 ${filtered.length} · 总命中 ${rows.length}`;
    const summaryStatus = !this.textEnabled ? "已关闭" : !this.session ? "未扫描" : `已忽略 ${ignored}`;
    // T-19：文本分区默认折叠；展开后才构建规则结果行。
    this.section("文本", this.textEnabled ? summaryCount : "", false, summaryStatus, (body) => {
      if (!this.textEnabled) {
        body.createEl("p", { cls: "moxu-muted", text: "文本检查已关闭；不参与扫描覆盖，也不显示 0 问题。" });
        return;
      }
      if (!this.session) { body.createEl("p", { cls: "moxu-muted", text: "扫描后显示真实总数与可继续到达的每一条结果；未完成前不显示 0 命中。" }); return; }
      this.renderCountAndMore(body, filtered.length, rows.length, this.textShown, "text", () => { this.textShown += RENDER_BATCH; this.paint('[data-action="more-text"]'); }, knownTotal);
      if (!filtered.length) {
        body.createEl("p", { cls: "moxu-muted", text: ignored > 0 && this.onlyUnignored ? "当前筛选无未忽略项；已忽略记录可在底部恢复。" : "当前范围与已开启文本规则下未命中；不代表没有文学或逻辑问题。" });
        return;
      }
      const list = body.createDiv({ cls: "moxu-proof-list" });
      // H1：批次结果经 toScanSessionData 接入既有 pageProofread/pageFrequency 200 条分页。
      const displayed = this.session?.scanData
        ? (() => {
            const proofFilter = (item: ProofreadIssue) => !this.onlyUnignored || !issueIgnored("proofread", item, this.plugin);
            const freqFilter = (item: FrequencyIssue) => !this.onlyUnignored || !issueIgnored("frequency", item, this.plugin);
            const proof = pageProofread(this.session!.scanData!, { limit: this.textShown, filter: proofFilter }).items;
            const slots = Math.max(0, this.textShown - proof.length);
            const freq = slots > 0
              ? pageFrequency(this.session!.scanData!, { limit: slots, filter: freqFilter }).items
              : [];
            return [...proof, ...freq];
          })()
        : filtered.slice(0, this.textShown);
      for (const item of displayed) {
        const isFrequency = !("legacyKey" in item);
        const stale = this.stalePaths.has(item.path);
        this.renderProblemRow(list, item, item.ruleLabel, stale, [
          stale ? { label: "打开章节", path: item.path, focusKey: item.key, onClick: () => this.context!.openChapter(item.path, undefined, true) }
            : { label: "打开", path: item.path, focusKey: item.key, onClick: () => this.context!.openChapter(item.path, item.line) },
          ...(stale || this.ignoreLocked() ? [] : [{
            label: "忽略", onClick: () => void this.ignoreText(item, isFrequency),
          }]),
        ]);
      }
      body.createEl("p", { cls: "moxu-muted moxu-proof-note", text: this.stalePaths.size ? "仅未变化章节可新增忽略；待重扫章请重新扫描后再定位具体行。" : "定位允许 ±1 行误差；忽略只写入 data.json，不改 Markdown。" });
    });
  }

  private allOptionalRulesOff(): boolean {
    // 基础校对与高频/重复短语同属文本可选规则；结构检查不计入此汇总。
    const textRuleEnabled = this.textEnabled && PROOFREAD_RULES.length > 0;
    const frequencyRuleEnabled = this.textEnabled && this.frequencyRules.size > 0;
    return !textRuleEnabled && !frequencyRuleEnabled && !this.mentionEnabled && !this.sensitiveEnabled;
  }

  private invalidateForRuleChange(): void {
    this.invalidateForContextChange("规则范围已变化，请重新扫描；关闭的规则不参与覆盖。");
    this.paint();
  }

  private renderMentions(): void {
    const allRows = this.chapterRows<FlatMention>("mentions");
    const rows = allRows.filter((item) => !this.entityFilter || item.entityPath === this.entityFilter);
    const knownTotal = this.knownRuleTotal("mentions");
    const summaryCount = !this.session || !knownTotal ? "总数尚不可知" : `${rows.length} 处名称线索`;
    // T-20：提及分区默认折叠，未展开不构建结果行；分组默认也折叠。
    this.section("提及", this.mentionEnabled ? summaryCount : "", false, this.mentionEnabled ? "无忽略" : "已关闭", (body) => {
      if (!this.mentionEnabled) { body.createEl("p", { cls: "moxu-muted", text: "提及已关闭；不扫描、不计入覆盖，也不显示 0 处。" }); return; }
      const ambiguous = this.ambiguousMentions();
      if (ambiguous.length) {
        const boxEl = body.createDiv({ cls: "moxu-ambiguous-mentions" });
        boxEl.createEl("h4", { text: `未归属名称 ${ambiguous.length}` });
        for (const item of ambiguous) {
          const row = boxEl.createDiv({ cls: "moxu-reference-issue" });
          row.createSpan({ text: item.name });
          row.createSpan({ cls: "moxu-muted", text: "可能对应：" });
          item.candidatePaths.forEach((path, index) => {
            row.createEl("button", { cls: "moxu-link", text: item.candidateTitles[index] ?? pathTitle(this.context!.snapshot, path) })
              .addEventListener("click", () => this.context!.openNote(path));
          });
          row.createSpan({ cls: "moxu-muted", text: "因同名歧义未计入任一实体；不提供选择实体或补链。" });
        }
      }
      if (!this.session) { body.createEl("p", { cls: "moxu-muted", text: "逐处显示行号、上下文与打开动作；名称线索不等于出场或显式引用。未扫描前不显示 0 处。" }); return; }
      this.renderCountAndMore(body, rows.length, allRows.length, this.mentionShown, "mention", () => { this.mentionShown += RENDER_BATCH; this.paint('[data-action="more-mention"]'); }, knownTotal);
      if (!rows.length) {
        const scope = this.onlyChapter ? "当前章" : "全作品";
        const text = !knownTotal
          ? `已完成的${scope}范围暂未得到${this.entityFilter ? "该实体" : "可归属名称"}线索；仍有章节、规则或批次未完成，不能据此判断${scope}为 0。`
          : this.entityFilter
            ? `当前筛选没有该实体的名称线索（${scope}）。`
            : `${scope}与已开启规则下未命中可归属的未链接名称；歧义与被排除语法不计入任一实体。`;
        body.createEl("p", { cls: "moxu-muted", text });
        return;
      }
      const mentionFilter = (item: FlatMention) => !this.entityFilter || item.entityPath === this.entityFilter;
      const displayed = this.session?.scanData
        ? pageMentions(this.session.scanData, { limit: this.mentionShown, filter: mentionFilter }).items
        : rows.slice(0, this.mentionShown);
      const displayedKeys = new Set(displayed.map((row) => row.key));
      const groups = new Map<string, FlatMention[]>();
      // 分组计数保留完整分母；当前 200 条批次只决定哪些出现行已到达。
      for (const row of rows) {
        const key = `${row.entityPath}\0${row.path}`;
        const list = groups.get(key) ?? [];
        list.push(row);
        groups.set(key, list);
      }
      const list = body.createDiv({ cls: "moxu-mention-list" });
      let rendered = 0;
      for (const [key, groupRows] of groups) {
        if (rendered >= this.mentionShown) break;
        const visibleRows = this.session?.scanData
          ? groupRows.filter((item) => displayedKeys.has(item.key))
          : groupRows;
        if (!visibleRows.length) continue;
        const first = visibleRows[0];
        const details = list.createEl("details", { cls: "moxu-mention-group", attr: { "data-mention-group": key } });
        const summary = details.createEl("summary");
        summary.createSpan({ cls: "moxu-mention-title", text: `${first.entityTitle} · ${first.chapterTitle}` });
        summary.createSpan({ cls: "moxu-count", text: String(groupRows.length) });
        this.lazyChecksDetails(details, this.mentionGroupOpen.get(key) ?? false, () => {
          const chapter = details.createDiv({ cls: "moxu-mention-chapters" });
          for (const occurrence of visibleRows) {
            if (rendered >= this.mentionShown) break;
            rendered++;
            const row = chapter.createDiv({ cls: "moxu-mention-row moxu-mention-occurrence" });
            row.createSpan({ text: `第 ${occurrence.line} 行 · ${occurrence.snippet}` });
            const stale = this.stalePaths.has(occurrence.path);
            const focus = `check-mention:${occurrence.key}`;
            row.createEl("button", {
              cls: "moxu-link", text: stale ? "打开章节" : "打开",
              attr: { "data-return-focus": encodeReturnFocus(focus) },
            }).addEventListener("click", () => {
              this.context!.prepareNavigationReturn?.(occurrence.path, focus);
              this.context!.openChapter(occurrence.path, stale ? undefined : occurrence.line, stale);
            });
          }
        }, (open) => { this.mentionGroupOpen.set(key, open); });
      }
      body.createEl("p", { cls: "moxu-muted moxu-proof-note", text: "提及没有忽略、恢复或全部忽略；数量只表示未链接名称线索。" });
    });
  }

  private ambiguousMentions() {
    const map = new Map<string, { name: string; candidatePaths: string[]; candidateTitles: string[] }>();
    for (const data of this.session?.chapters.values() ?? []) {
      for (const item of data.diagnostics?.ambiguous ?? []) {
        const current = map.get(item.name) ?? { ...item, candidatePaths: [], candidateTitles: [] };
        for (let index = 0; index < item.candidatePaths.length; index++) {
          const path = item.candidatePaths[index];
          if (!current.candidatePaths.includes(path)) {
            current.candidatePaths.push(path);
            current.candidateTitles.push(item.candidateTitles[index] ?? pathTitle(this.context!.snapshot, path));
          }
        }
        map.set(item.name, current);
      }
    }
    return [...map.values()];
  }

  private renderSensitive(): void {
    if (!this.sensitiveEnabled) return;
    const rows = this.chapterRows<SensitiveHit>("sensitive");
    const filtered = rows.filter((item) => !this.onlyUnignored || !isSensitiveHitIgnored(item, this.plugin.sensitiveIgnored));
    const ignored = rows.length - filtered.length;
    const vocabularyFailure = this.session?.coverage.failures.find((failure) => failure.rule === "sensitive" || failure.code === "vocabulary-error");
    const vocabularyUnavailable = !this.plugin.settings.sensitiveWordListPath || !!vocabularyFailure;
    const knownTotal = this.knownRuleTotal("sensitive");
    const summaryCount = vocabularyUnavailable ? "" : !this.session || !knownTotal ? "总数尚不可知" : `当前筛选 ${filtered.length} · 总命中 ${rows.length}`;
    this.section("敏感词", summaryCount, true, vocabularyUnavailable ? "未完成" : `已忽略 ${ignored}`, (body) => {
      const changeVocabulary = () => this.plugin.chooseSensitiveList(() => {
        this.invalidateForContextChange("词表已变化，请重新扫描；旧结果不会冒充新词表。");
        this.paint();
      });
      if (!this.plugin.settings.sensitiveWordListPath) {
        body.createEl("p", { cls: "moxu-muted moxu-vocabulary-incomplete", text: "还没有指定词表。词表是一行一词的普通文本，# 开头为注释。未完成词表检查，不显示“未命中”或零结论。" });
        body.createEl("button", { cls: "moxu-button", text: "选择词表文件" }).addEventListener("click", changeVocabulary);
        return;
      }
      if (vocabularyFailure) {
        body.createEl("p", { cls: "moxu-soft-warning moxu-vocabulary-incomplete", text: vocabularyFailure.message });
        body.createEl("button", { cls: "moxu-button", text: "重新选择词表" }).addEventListener("click", changeVocabulary);
      }
      if (!this.session) { body.createEl("p", { cls: "moxu-muted", text: "扫描时读取词表；词表不可读或为空会标为未完成配置，不计为 0 违规。" }); return; }
      if (vocabularyFailure) return;
      this.renderCountAndMore(body, filtered.length, rows.length, this.sensitiveShown, "sensitive", () => { this.sensitiveShown += RENDER_BATCH; this.paint('[data-action="more-sensitive"]'); }, this.knownRuleTotal("sensitive"));
      if (!filtered.length) {
        body.createEl("p", {
          cls: "moxu-muted",
          text: !knownTotal
            ? "仍有章节或规则未完成；尚不能判断当前范围是否未命中作者词表。"
            : ignored > 0 && this.onlyUnignored ? "当前筛选无未忽略项；可在底部恢复。" : "当前范围未命中作者词表；这不代表没有合规风险。",
        });
        return;
      }
      const list = body.createDiv({ cls: "moxu-proof-list" });
      const displayed = this.session?.scanData
        ? pageSensitive(this.session.scanData, {
            limit: this.sensitiveShown,
            filter: (hit) => !this.onlyUnignored || !isSensitiveHitIgnored(hit, this.plugin.sensitiveIgnored),
          }).items
        : filtered.slice(0, this.sensitiveShown);
      for (const hit of displayed) {
        const stale = this.stalePaths.has(hit.path);
        this.renderProblemRow(list, hit, `命中「${hit.word}」`, stale, [
          stale ? { label: "打开章节", path: hit.path, focusKey: hit.key, onClick: () => this.context!.openChapter(hit.path, undefined, true) }
            : { label: "打开", path: hit.path, focusKey: hit.key, onClick: () => this.context!.openChapter(hit.path, hit.line) },
          ...(stale || this.ignoreLocked() ? [] : [{ label: "忽略", onClick: () => void this.ignoreSensitive(hit) }]),
        ]);
      }
    });
  }

  private renderProblemRow(parent: HTMLElement, item: { path: string; chapterTitle: string; line: number; snippet: string; matchStart: number; match?: string }, label: string, stale: boolean, actions: Array<{ label: string; onClick: () => void; path?: string; focusKey?: string }>) {
    const row = parent.createEl("article", { cls: `moxu-proof-issue ${stale ? "is-stale" : ""}` });
    const meta = row.createDiv({ cls: "moxu-proof-meta" });
    meta.createSpan({ text: `${item.chapterTitle} · 第 ${item.line} 行${stale ? " · 正文已变，行号可能失准" : ""}` });
    meta.createSpan({ cls: "moxu-proof-rule", text: label });
    const snippet = row.createEl("p", { cls: "moxu-proof-snippet" });
    const chars = [...item.snippet];
    const match = item.match ?? ("word" in item ? String(item.word) : "");
    const start = Math.max(0, item.matchStart);
    const end = Math.min(chars.length, start + [...match].length);
    snippet.append(document.createTextNode(chars.slice(0, start).join("")));
    snippet.createEl("mark", { cls: "moxu-proof-hit", text: chars.slice(start, end).join("") });
    snippet.append(document.createTextNode(chars.slice(end).join("")));
    const buttons = row.createDiv({ cls: "moxu-proof-actions" });
    for (const action of actions) {
      const focus = action.focusKey ? `check-open:${action.focusKey}` : undefined;
      const button = buttons.createEl("button", {
        cls: "moxu-link", text: action.label,
        attr: focus ? { "data-return-focus": encodeReturnFocus(focus) } : {},
      });
      button.addEventListener("click", () => {
        if (action.path && focus) this.context!.prepareNavigationReturn?.(action.path, focus);
        action.onClick();
      });
    }
  }

  private renderCountAndMore(parent: HTMLElement, filtered: number, total: number, shown: number, kind: "text" | "mention" | "sensitive", more: () => void, knownTotal = true) {
    const visible = Math.min(shown, filtered);
    const prefix = knownTotal ? `共 T=${total} 条 · 当前筛选 V=${filtered} 条` : `已取得 ${total} 条 · 当前可见 ${filtered} 条；未完成章节/规则的总数尚不可知`;
    parent.createEl("p", { cls: "moxu-checks-count-line", text: `${prefix} · 已显示 L=${visible} 条 · 剩余 ${Math.max(0, filtered - visible)} 条` });
    if (!knownTotal) {
      const action = parent.createEl("button", { cls: "moxu-button", text: "继续计算未完成范围" });
      action.addEventListener("click", () => void this.startScan("continue"));
    } else if (visible < filtered) {
      const button = parent.createEl("button", {
        cls: "moxu-button moxu-checks-more",
        text: `继续显示剩余 ${filtered - visible} 条`,
        attr: { "data-action": `more-${kind}`, "data-check-focus": `more-${kind}` },
      });
      button.addEventListener("click", more);
    } else if (knownTotal) {
      const done = parent.createEl("p", { cls: "moxu-muted moxu-checks-all-shown", text: `已显示当前筛选的全部 ${filtered} 条`, attr: { tabindex: "-1", "data-focus": `${kind}-done` } });
      done.dataset.checkFocus = `${kind}-done`;
    }
  }

  private renderIgnored(): void {
    const proofread = recoverIgnoreKeys([...this.plugin.proofreadIgnores], "proofread");
    const sensitive = recoverIgnoreKeys([...this.plugin.sensitiveIgnored], "sensitive");
    const groups: Array<{ group: IgnoreRuleGroup; items: RecoveredIgnore[]; clear: () => Promise<void> }> = [
      { group: "proofread", items: proofread.filter((item) => item.group === "proofread"), clear: () => this.plugin.clearProofreadIgnoreGroup("proofread") },
      { group: "frequency", items: proofread.filter((item) => item.group === "frequency"), clear: () => this.plugin.clearProofreadIgnoreGroup("frequency") },
      { group: "sensitive", items: sensitive, clear: () => this.plugin.clearSensitiveIgnores() },
    ];
    for (const entry of groups) {
      if (!entry.items.length) continue;
      // T-22：无忽略记录不渲染；有记录默认折叠，展开才构建列表。
      this.section(`已忽略 · ${ignoreGroupLabel(entry.group)}`, `${entry.items.length}`, false, "独立于已加载扫描页", (body) => {
        const list = body.createDiv({ cls: "moxu-proof-list" });
        for (const item of entry.items.slice(0, this.ignoredShown[entry.group])) {
          const row = list.createEl("article", { cls: "moxu-proof-issue is-ignored" });
          const meta = row.createDiv({ cls: "moxu-proof-meta" });
          meta.createSpan({ text: `${item.path ? pathTitle(this.context!.snapshot, item.path) : "无法识别章节"}${item.rule ? ` · ${item.rule}` : ""}${item.match ? ` · 「${item.match}」` : ""}` });
          if (!item.anchor) meta.createSpan({ cls: "moxu-muted", text: "旧记录未保存精确位置；不伪造行号" });
          const actions = row.createDiv({ cls: "moxu-proof-actions" });
          actions.createEl("button", { cls: "moxu-link", text: "恢复" }).addEventListener("click", () => void this.restoreIgnored(item));
          if (item.path) actions.createEl("button", { cls: "moxu-link", text: "打开章节" }).addEventListener("click", () => this.context!.openChapter(item.path!));
        }
        if (entry.items.length > this.ignoredShown[entry.group]) {
          body.createEl("button", { cls: "moxu-button", text: `继续显示剩余 ${entry.items.length - this.ignoredShown[entry.group]} 条` })
            .addEventListener("click", () => { this.ignoredShown[entry.group] += IGNORE_BATCH; this.paint(); });
        }
        const clear = body.createEl("button", { cls: "moxu-link", text: `清除全部${ignoreGroupLabel(entry.group)}忽略（${entry.items.length}）` });
        clear.disabled = this.plugin.pluginData.isBlocked;
        clear.addEventListener("click", () => {
          const modal = new ConfirmModal(this.plugin.app, `清除${ignoreGroupLabel(entry.group)}忽略`, `只清除“${ignoreGroupLabel(entry.group)}”分组的 ${entry.items.length} 个忽略键，不影响其他规则、提及或 Markdown。`, "清除该分组", async () => {
            await entry.clear();
            this.paint();
          });
          modal.open();
        });
      });
    }
  }

  private async restoreIgnored(item: RecoveredIgnore): Promise<void> {
    // 独立“已忽略”管理区仍可恢复既有忽略键；这里不涉及旧扫描行新增忽略。
    try {
      if (item.group === "sensitive") {
        await this.plugin.restoreSensitiveHit(item.key);
        this.paint();
        return;
      }
      const legacyKey = item.legacy ? undefined : [...this.plugin.proofreadIgnores].find((key) => {
        if (key === item.key) return false;
        const other = recoverIgnoreKeys([key], "proofread")[0];
        return other.legacy && other.path === item.path && other.rule === item.rule && other.match === item.match;
      });
      await this.plugin.restoreProofreadIssue(item.key, legacyKey);
      this.paint();
    } catch (error) { new Notice(error instanceof Error ? error.message : String(error), 9000); }
  }

  private renderScopeHelp(parent: HTMLElement): void {
    const details = parent.createEl("details", { cls: "moxu-checks-scope-help" });
    details.createEl("summary", { text: "扫描范围与排除项" });
    this.lazyChecksDetails(details, false, () => {
      const body = details.createDiv({ cls: "moxu-muted" });
      body.createEl("p", { text: "文本按既有字面规则检查；代码块、行内代码、注释与已链接名称按各规则排除。提及最短名称为 2 个码点，歧义名称不归任一实体。" });
      body.createEl("p", { text: "敏感词仅来自作者词表，默认关闭。结构始终按全作品显示；“仅本章”只收窄文本、提及和敏感词。未命中不代表没有文学、逻辑或平台合规问题。" });
      body.createEl("p", { text: "扫描结果只保存在当前视图内存；查询、筛选、批次与扫描时间不写入 data.json。" });
    });
  }

  private renderUndo(parent: HTMLElement): void {
    if (!this.undo || this.fatalError) return;
    const bar = parent.createDiv({ cls: "moxu-ignore-undo", attr: { role: "status" } });
    bar.createSpan({ text: "已忽略该命中" });
    bar.createEl("button", { cls: "moxu-link", text: "撤销" }).addEventListener("click", async () => {
      if (this.fatalError) return;
      const undo = this.undo!;
      try {
        if (undo.kind === "proofread") await this.plugin.restoreProofreadIssue(undo.key, undo.legacyKey);
        else await this.plugin.restoreSensitiveHit(undo.key);
        this.undo = undefined;
        this.paint();
      } catch (error) { new Notice(error instanceof Error ? error.message : String(error), 9000); }
    });
  }

  private async ignoreText(item: ProofreadIssue | FrequencyIssue, frequency: boolean): Promise<void> {
    if (!this.canIgnoreItem(item.path) || !canUseScanResultForIgnore("fresh")) return;
    const previous = [...this.plugin.proofreadIgnores];
    try {
      if (frequency) await this.plugin.ignoreProofreadIssue(item.key);
      else await this.plugin.ignoreProofreadIssue(item.key, (item as ProofreadIssue).legacyKey);
      this.undo = { kind: "proofread", key: item.key, legacyKey: frequency ? undefined : (item as ProofreadIssue).legacyKey };
      this.paint();
    } catch (error) {
      this.plugin.proofreadIgnores = new Set(previous);
      new Notice(`忽略没有保存：${error instanceof Error ? error.message : String(error)}`, 9000);
      this.paint();
    }
  }

  private async ignoreSensitive(hit: SensitiveHit): Promise<void> {
    if (!this.canIgnoreItem(hit.path)) return;
    const previous = new Set(this.plugin.sensitiveIgnored);
    try {
      await this.plugin.ignoreSensitiveHit(hit.key);
      this.undo = { kind: "sensitive", key: hit.key };
      this.paint();
    } catch (error) {
      this.plugin.sensitiveIgnored = previous;
      new Notice(`忽略没有保存：${error instanceof Error ? error.message : String(error)}`, 9000);
      this.paint();
    }
  }

  private async startScan(mode: ScanMode): Promise<void> {
    if (this.scanning) return;
    if (this.plugin.freshScan?.scanning) {
      this.scanNotice = "上一次读取尚未结束；请等待其完成后再重新扫描，旧响应不会写入当前范围。";
      this.paint();
      return;
    }
    const ctx = this.context;
    const project = this.plugin.currentProject;
    if (!ctx || !project) return;
    const currentPath = this.currentChapterPath();
    if (this.onlyChapter && !currentPath) return;
    if (this.allOptionalRulesOff()) {
      this.scanNotice = "文本、提及和敏感词均已关闭；无需发起可选规则扫描，结构检查仍按全作品独立运行。";
      this.paint();
      return;
    }
    const scope: ScanScope = this.onlyChapter ? "current-chapter" : "project";
    const projectChapterPaths = ctx.snapshot.chapters.map((chapter) => chapter.path);
    const declaredChapterPaths = scope === "current-chapter"
      ? [currentPath].filter((path): path is string => !!path)
      : projectChapterPaths;
    const generation = ++this.requestGeneration;
    const contextKey = this.contextKey();
    const existingSession = this.session;
    const previous = mode === "full" ? undefined : existingSession;
    // 重试整体 fatal 时暂时解除旧警告；若用户停止且没有得到新结果，必须恢复只读门禁。
    const previousFatal = existingSession && this.fatalError && this.fatalContextKey === contextKey
      ? { message: this.fatalError, detail: this.fatalDetail, contextKey: this.fatalContextKey }
      : undefined;
    const abort = new AbortController();
    this.scanAbort = abort;
    this.activeContextKey = contextKey;
    this.scanning = true;
    this.stopRequested = false;
    this.fatalError = undefined;
    this.fatalDetail = undefined;
    this.fatalContextKey = undefined;
    this.scanNotice = "";
    this.progress = { done: 0, total: this.onlyChapter ? 1 : ctx.snapshot.chapters.length };
    this.paint();

    let words: string[] = [];
    // 若词表读取阶段被停止，敏感词也必须保持未完成；不能从声明范围中消失。
    let enabledRules: Rule[] = [
      ...(this.textEnabled ? ["proofread" as const] : []),
      ...(this.textEnabled && this.frequencyRules.size ? ["frequency" as const] : []),
      ...(this.mentionEnabled ? ["mentions" as const] : []),
      ...(this.sensitiveEnabled ? ["sensitive" as const] : []),
    ];
    try {
      let vocabularyFailure: ScanFailure | undefined;
      if (this.sensitiveEnabled) {
        const load = await raceWithAbort(Promise.resolve(this.plugin.loadSensitiveList()), abort.signal);
        if (generation !== this.requestGeneration || this.activeContextKey !== contextKey) return;
        if (!load || load.status !== "ok" || !load.list.words.length) {
          vocabularyFailure = {
            code: "vocabulary-error",
            message: load && load.status !== "ok" ? load.message : "词表为空或未配置；敏感词未完成扫描，不显示 0 违规。",
            retryable: true,
          };
        } else words = load.list.words;
      }
      enabledRules = [
        ...(this.textEnabled ? ["proofread" as const] : []),
        ...(this.textEnabled && this.frequencyRules.size ? ["frequency" as const] : []),
        ...(this.mentionEnabled ? ["mentions" as const] : []),
        ...(this.sensitiveEnabled && words.length ? ["sensitive" as const] : []),
      ];
      const fresh = await raceWithAbort(this.plugin.freshScan.scan({
        project,
        scope,
        currentChapterPath: currentPath,
        enabledRules,
        projectChapterPaths,
        failures: vocabularyFailure ? [vocabularyFailure] : [],
        signal: abort.signal,
      }), abort.signal);
      if (generation !== this.requestGeneration || this.activeContextKey !== contextKey || this.plugin.currentProject?.path !== project.path) return;
      if (abort.signal.aborted) throw new ScanCancelledError();
      const activeContext = this.context;
      if (!activeContext || this.contextKey() !== contextKey) {
        this.invalidateForContextChange("范围或规则已变化，请重新扫描；旧结果不会冒充新范围。");
        return;
      }
      this.plugin.snapshot = fresh.snapshot;
      activeContext.snapshot = fresh.snapshot;
      if (activeContext.currentChapter) {
        const currentPath = activeContext.currentChapter.path;
        activeContext.currentChapter = fresh.snapshot.chapters.find((chapter) => chapter.path === currentPath);
      }
      activeContext.issues = activeContext.reloadIssues();

      if (abort.signal.aborted) throw new ScanCancelledError();
      const previousCoverage = previous?.coverage;
      const changedSincePrevious = new Set(previous
        ? fresh.chapters.filter((chapter) => previous.versions.get(chapter.path)?.rawSha256 !== this.rawVersion(chapter).rawSha256).map((chapter) => chapter.path)
        : []);
      const targetPaths = mode === "continue"
        ? [...(previousCoverage?.pendingChapterPaths ?? [])]
        : mode === "retry"
          ? [...new Set([
              ...(previousCoverage?.failedChapterPaths ?? []),
              ...(previousCoverage?.failures.map((failure) => failure.path).filter((path): path is string => !!path) ?? []),
            ])]
          : fresh.chapters.map((chapter) => chapter.path);
      for (const path of changedSincePrevious) targetPaths.push(path);
      // P2-01：全局规则失败（如词表缺失）没有 path，恢复后重试时必须把尚未实际执行
      // 该规则的前序章节纳入目标，不能把旧章节结果按新启用规则直接标成已完成。
      if (previous && mode === "retry") {
        for (const chapter of fresh.chapters) {
          const prior = previous.chapters.get(chapter.path);
          if (enabledRules.some((rule) => !prior?.settled.has(rule))) targetPaths.push(chapter.path);
        }
      }
      const targets = new Set(targetPaths);
      const chapterMap = new Map(previous?.chapters ?? []);
      const versions = new Map(previous?.versions ?? []);
      const states = new Map<string, { path: string; title: string; status: "pending" | "complete" | "failed"; completedRules: string[]; exhaustedRules: string[]; failedRules?: string[] }>();

      for (const chapter of fresh.chapters) {
        const wasCompleted = previousCoverage?.completedChapterPaths.includes(chapter.path);
        const wasFailed = previousCoverage?.failedChapterPaths.includes(chapter.path);
        const prior = previous?.chapters.get(chapter.path);
        // P2-01：只有前序结果确实执行过当前全部启用规则，才允许复用为完成。
        const priorCoversEnabled = !previous || enabledRules.every((rule) => prior?.settled.has(rule));
        if (previous && !targets.has(chapter.path) && wasCompleted && !changedSincePrevious.has(chapter.path) && priorCoversEnabled) {
          states.set(chapter.path, { path: chapter.path, title: chapter.title, status: "complete", completedRules: enabledRules, exhaustedRules: enabledRules });
        } else if (previous && !targets.has(chapter.path) && wasFailed) {
          states.set(chapter.path, { path: chapter.path, title: chapter.title, status: "failed", completedRules: [], exhaustedRules: [], failedRules: enabledRules });
        } else {
          states.set(chapter.path, { path: chapter.path, title: chapter.title, status: chapter.readError || chapter.parseError ? "failed" : "pending", completedRules: [], exhaustedRules: [], failedRules: chapter.readError || chapter.parseError ? enabledRules : undefined });
        }
      }

      const failures: ScanFailure[] = [];
      const seenFailure = new Set<string>();
      const addFailure = (failure: ScanFailure) => {
        const key = `${failure.path ?? ""}\0${failure.rule ?? ""}\0${failure.code}\0${failure.message}`;
        if (seenFailure.has(key)) return;
        seenFailure.add(key);
        failures.push(failure);
      };
      for (const failure of fresh.coverage.failures) addFailure(failure);
      if (previous) {
        for (const failure of previous.failures) {
          // “重试失败项”会重新读取词表等全局配置；已解决的旧全局故障不得残留。
          if (failure.path ? !targets.has(failure.path) : mode !== "retry") addFailure(failure);
        }
      }

      let done = [...states.values()].filter((state) => state.status !== "pending").length;
      this.progress = { done, total: scope === "current-chapter" ? 1 : fresh.snapshot.chapters.length };
      // 读取失败的章节先登记，不进入批次扫描器。
      for (const chapter of fresh.chapters) {
        if (!targets.has(chapter.path)) continue;
        if (!(chapter.readError || chapter.parseError)) continue;
        const message = chapter.readError ?? chapter.parseError ?? "章节无法读取";
        addFailure({ path: chapter.path, code: chapter.readError ? "read-error" : "parse-error", message, retryable: true });
        states.set(chapter.path, { path: chapter.path, title: chapter.title, status: "failed", completedRules: [], exhaustedRules: [], failedRules: enabledRules });
      }

      const targetValid = fresh.chapters.filter((chapter) =>
        targets.has(chapter.path) && !chapter.readError && !chapter.parseError);
      const targetValidPaths = new Set(targetValid.map((chapter) => chapter.path));
      // 复用新鲜读取阶段已算好的正文版本，避免每章重复哈希整章正文。
      const freshVersions = new Map(fresh.versions.map((version) => [version.path, version]));
      const sources: BatchChapterSource[] = targetValid.map((chapter) => ({
        path: chapter.path,
        title: chapter.title,
        body: chapter.body,
        contentSha256: chapter.contentSha256,
      }));
      const proofreadScanner: ProofreadBatchScanner | undefined = enabledRules.includes("proofread") && sources.length
        ? createProofreadBatchScanner(sources, {
            rules: PROOFREAD_RULES.map((rule) => rule.id),
            maxChapters: 1,
            maxDurationMs: 1000,
            signal: abort.signal,
          })
        : undefined;
      const mentionScanner: MentionBatchScanner | undefined = enabledRules.includes("mentions") && sources.length
        ? createMentionBatchScanner(
            sources,
            fresh.snapshot.entities.map((entity) => ({
              path: entity.path, title: entity.title, aliases: entity.aliases, kind: entity.kind,
            })),
            { maxChapters: 1, maxDurationMs: 1000, signal: abort.signal },
          )
        : undefined;
      const frequencyEnabled = enabledRules.includes("frequency");
      const sensitiveRuleEnabled = enabledRules.includes("sensitive");
      let processedInSlice = 0;
      let sliceStart = nowMs();

      // H1：每章一次跨规则推进，按 50–100ms 时间片让出；只更新覆盖条进度，不逐章整页重绘。
      for (const chapter of targetValid) {
        if (abort.signal.aborted) break;
        if (generation !== this.requestGeneration || this.activeContextKey !== contextKey) return;
        if (processedInSlice > 0 && (processedInSlice >= SCAN_SLICE_MAX_CHAPTERS || nowMs() - sliceStart >= SCAN_SLICE_MS)) {
          this.updateScanProgressUI();
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
          if (generation !== this.requestGeneration || this.activeContextKey !== contextKey || this.contextKey() !== contextKey) return;
          if (abort.signal.aborted) break;
          processedInSlice = 0;
          sliceStart = nowMs();
        }
        const data = emptyChapter(chapter);
        const ruleFailures: Array<{ rule: Rule; message: string }> = [];
        if (proofreadScanner) {
          try {
            const batch = proofreadScanner.nextBatch({ maxChapters: 1, maxDurationMs: 1000, signal: abort.signal });
            data.proofread.push(...batch.items);
            data.totals.proofread = { filtered: data.proofread.length, unfiltered: data.proofread.length, hasMore: false };
            data.settled.add("proofread");
          } catch (error) {
            ruleFailures.push({ rule: "proofread", message: error instanceof Error ? error.message : String(error) });
          }
        }
        if (frequencyEnabled) {
          try {
            const page = scanFrequencyPage(chapter, {
              maxIssues: Number.MAX_SAFE_INTEGER,
              offset: 0,
              rules: this.frequencyRules.size ? [...this.frequencyRules] : undefined,
            });
            data.frequency.push(...page.issues);
            data.totals.frequency = { filtered: page.issues.length, unfiltered: page.issues.length, hasMore: false };
            data.settled.add("frequency");
          } catch (error) {
            ruleFailures.push({ rule: "frequency", message: error instanceof Error ? error.message : String(error) });
          }
        }
        if (mentionScanner) {
          try {
            const batch = mentionScanner.nextBatch({ maxChapters: 1, maxDurationMs: 1000, signal: abort.signal });
            data.mentions.push(...flattenMentions(batch.items));
            data.mentionGroups = batch.items;
            data.totals.mentions = { filtered: data.mentions.length, unfiltered: data.mentions.length, hasMore: false };
            data.settled.add("mentions");
            const diagnostics = mentionScanner.diagnostics;
            data.diagnostics = { ambiguous: diagnostics.ambiguous };
          } catch (error) {
            ruleFailures.push({ rule: "mentions", message: error instanceof Error ? error.message : String(error) });
          }
        }
        if (sensitiveRuleEnabled) {
          if (!words.length) {
            ruleFailures.push({ rule: "sensitive", message: "词表为空或未成功读取，敏感词未完成扫描。" });
          } else {
            try {
              const page = scanSensitiveWords([chapter], words, { maxHits: Number.MAX_SAFE_INTEGER });
              data.sensitive.push(...page.hits);
              data.totals.sensitive = { filtered: page.hits.length, unfiltered: page.total, hasMore: false };
              data.settled.add("sensitive");
            } catch (error) {
              ruleFailures.push({ rule: "sensitive", message: error instanceof Error ? error.message : String(error) });
            }
          }
        }
        // 某一规则失败时，其他已成功规则的结果仍可查看。
        chapterMap.set(chapter.path, data);
        versions.set(chapter.path, freshVersions.get(chapter.path) ?? this.rawVersion(chapter));
        if (ruleFailures.length) {
          for (const failure of ruleFailures) {
            addFailure({
              path: chapter.path,
              rule: failure.rule,
              code: failure.rule === "sensitive" && vocabularyFailure ? "vocabulary-error" : "batch-error",
              message: failure.message,
              retryable: true,
            });
          }
          states.set(chapter.path, {
            path: chapter.path, title: chapter.title, status: "failed",
            completedRules: [...data.settled], exhaustedRules: [...data.settled],
            failedRules: ruleFailures.map((failure) => failure.rule),
          });
        } else {
          data.complete = enabledRules.every((rule) => data.settled.has(rule));
          if (!data.complete) {
            addFailure({ path: chapter.path, code: "batch-error", message: "仍有规则或后续批次未计算完成。", retryable: true });
            states.set(chapter.path, {
              path: chapter.path, title: chapter.title, status: "failed",
              completedRules: [...data.settled], exhaustedRules: [...data.settled],
              failedRules: enabledRules.filter((rule) => !data.settled.has(rule)),
            });
          } else {
            states.set(chapter.path, { path: chapter.path, title: chapter.title, status: "complete", completedRules: enabledRules, exhaustedRules: enabledRules });
          }
        }
        done++;
        processedInSlice++;
        this.progress = { done, total: this.progress.total, currentTitle: chapter.title, batch: "分批核对" };
      }

      if (generation !== this.requestGeneration || this.activeContextKey !== contextKey || this.contextKey() !== contextKey) return;
      const coverage = FreshScanCoordinator.withRuleProgress(
        fresh,
        { project, scope, currentChapterPath: currentPath, enabledRules, projectChapterPaths },
        [...states.values()],
        failures,
      );
      // 停止恰好落在末章完成之后时，真实覆盖仍是 complete；不能 retroactively 标成停止。
      const stopped = abort.signal.aborted && coverage.status !== "complete";
      const structureSignature = fresh.snapshot.chapters.map((chapter) => `${chapter.path}:${chapter.metadataSha256 ?? chapter.mtime}`).join("|");
      // 结果经批次扫描器 toScanSessionData 汇入稳定分页会话；继续扫描时与上一轮已完成章节合并。
      const rows = [...chapterMap.values()];
      const previousRows = rows.filter((row) => !targetValidPaths.has(row.path));
      const targetRows = rows.filter((row) => targetValidPaths.has(row.path));
      const proofreadData = proofreadScanner?.toScanSessionData();
      const mentionData = mentionScanner?.toScanSessionData();
      const scanData: ScanSessionData = {
        scanVersion: proofreadData?.scanVersion ?? mentionData?.scanVersion ?? `batch:ui:${Date.now()}`,
        chapters: fresh.chapters.map((chapter) => this.rawVersion(chapter)),
        proofread: [
          ...previousRows.flatMap((row) => row.proofread),
          ...(proofreadData?.proofread ?? targetRows.flatMap((row) => row.proofread)),
        ],
        frequency: rows.flatMap((row) => row.frequency),
        sensitive: rows.flatMap((row) => row.sensitive),
        mentions: [
          ...previousRows.flatMap((row) => row.mentionGroups ?? []),
          ...(mentionData?.mentions ?? targetRows.flatMap((row) => row.mentionGroups ?? [])),
        ],
      };
      this.session = {
        projectPath: project.path, scope, currentChapterPath: currentPath, contextKey, enabledRules,
        frequencyRules: [...this.frequencyRules], sensitiveWords: words,
        fresh, plannedChapterPaths: fresh.snapshot.chapters.map((chapter) => chapter.path),
        chapters: chapterMap, versions, structureSignature, coverage, scanData,
        scannedAt: new Date().toISOString(), stopped, failures,
      };
      this.stalePaths.clear();
      this.structureStale = false;
      this.textShown = this.mentionShown = this.sensitiveShown = RENDER_BATCH;
      this.scanNotice = stopped
        ? "扫描已停止；已完成部分保留，未完成范围可继续。"
        : abort.signal.aborted && coverage.status === "complete"
          ? "停止到达时全部章节已完成；本次结果覆盖完整。"
          : mode === "full" ? "新扫描结果已替换上次结果。" : "已仅继续缺失或失败范围；已完成且版本未变的章节未重新计算。";
    } catch (error) {
      if (generation !== this.requestGeneration || this.activeContextKey !== contextKey || this.contextKey() !== contextKey) return;
      if (error instanceof ScanCancelledError || abort.signal.aborted) {
        // 已经进入章节循环的停止会在上方正常落盘；这里只处理新快照尚未返回
        // 就中止的情况。没有上次结果时建立全 pending 会话，绝不伪造 0 命中。
        if (!existingSession) {
          const states = declaredChapterPaths.map((path) => ({
            path,
            title: ctx.snapshot.chapters.find((chapter) => chapter.path === path)?.title ?? pathTitle(ctx.snapshot, path),
            status: "pending" as const,
            completedRules: [] as string[],
            exhaustedRules: [] as string[],
          }));
          const coverage = summarizeScanCoverage({
            scope,
            chapters: states,
            enabledRules,
            projectChapterPaths,
          });
          this.session = {
            projectPath: project.path, scope, currentChapterPath: currentPath, contextKey, enabledRules,
            frequencyRules: [...this.frequencyRules], sensitiveWords: words,
            plannedChapterPaths: declaredChapterPaths,
            chapters: new Map(), versions: new Map(), structureSignature: "",
            coverage, scannedAt: new Date().toISOString(), stopped: true, failures: [],
          };
          this.scanNotice = "扫描已停止；尚未读取新正文，全部章节保留为未完成，可继续扫描。";
        } else if (this.session === existingSession) {
          if (existingSession.coverage.pendingChapterPaths.length || existingSession.coverage.failedChapterPaths.length) {
            existingSession.stopped = true;
          }
          if (previousFatal) {
            this.fatalError = previousFatal.message;
            this.fatalDetail = previousFatal.detail;
            this.fatalContextKey = previousFatal.contextKey;
          }
          this.scanNotice = existingSession.coverage.status === "complete"
            ? "已停止本次重新扫描；上次完整结果保留，可随时重新扫描。"
            : "扫描已停止；上次部分结果保留，未完成范围可继续扫描。";
        }
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      this.fatalError = `本次扫描整体不可用；失败章节不计为 0 命中，也不能据此判断没有问题。${message}`;
      this.fatalDetail = "请检查 vault 读取状态后重新扫描；失败不会写成 0 命中或 0 违规。";
      this.fatalContextKey = contextKey;
      this.scanNotice = this.session
        ? "以下仍为上次扫描；其忽略、撤销等改变旧命中状态的操作在重新扫描成功前禁用。"
        : "本次没有可用结果；请排除读取问题后重试。";
    } finally {
      if (generation === this.requestGeneration && this.activeContextKey === contextKey) {
        this.scanning = false;
        this.stopRequested = false;
        this.progress = undefined;
        this.activeContextKey = undefined;
        if (this.scanAbort === abort) this.scanAbort = undefined;
        this.paint();
      } else if (!this.scanning && this.root?.isConnected) {
        // 失效请求结束后刷新按钮的“协调器仍忙”禁用态；不会写旧 session。
        this.paint();
      }
    }
  }
}
