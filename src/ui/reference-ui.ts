/**
 * FR-26：设定实体详情中的只读显式引用区。
 * 计数单位是章节/变化来源记录；M（应扫描成功记录）、N（失败记录）、R
 * （当前实体的引用来源）是三个不同分母，不能互相替代。
 */

import type { VaultSnapshot } from "../vault/repository";
import type { ProjectRecord, ChapterRecord, EntityRecord } from "../domain/types";
import type { ChangeRecord } from "../domain/changes";
import {
  buildReferenceIndexFromSnapshot,
  classifyReferenceFiles,
  type ReferenceEntry,
  type ReferenceReason,
} from "../domain/reference-index";
import { naturalCompare } from "../domain/manuscript";
import { renderReviewStatus, type ReviewHost, type ReviewTarget } from "./review-ui";
import { encodeReturnFocus } from "./focus";

const PAGE_SIZE = 50;

const REASON_LABELS: Record<ReferenceReason, string> = {
  pov: "视角 pov",
  characters: "在场 characters",
  location: "地点 location",
  "body-link": "正文链接",
  "change-character": "人物变化 characters",
};

const RECORD_TYPE_LABELS = {
  chapter: "章节",
  change: "人物变化",
  entity: "人物/实体",
  thread: "伏笔",
  arc: "卷",
  unknown: "未识别记录",
} as const;

const OUT_OF_SCOPE_LABELS: Record<string, string> = {
  foreshadow: "伏笔反向引用",
  arc: "卷反向引用",
  "other-entity-references": "其他设定笔记反向链接",
  "change-body-wikilink": "人物变化自由正文里的 wikilink",
  "prior-downstream": "prior 下游展开",
};

export interface ReferencePanelState {
  open: boolean;
  type: "all" | "chapter" | "change";
  reason: "all" | ReferenceReason;
  shown: number;
  coverageOpen: boolean;
  /** V047-D01：清除筛选前的批次与滚动现场，不持久化。 */
  filterReturn?: {
    type: ReferencePanelState["type"];
    reason: ReferencePanelState["reason"];
    shown: number;
    scrollTop: number;
    paths: string[];
  };
  pendingScrollTop?: number;
}

export interface ReferenceActions {
  openChapter(path: string): void;
  openChapterProperty(path: string, field: "pov" | "characters" | "location", trigger?: HTMLElement): void;
  openChapterLine(path: string, line: number): void;
  editChange(change: ChangeRecord): void;
  openNote(path: string): void;
  filterChangesByCharacter(entity: EntityRecord): void;
  searchChangesByName(entity: EntityRecord): void;
  showUnlinkedMentions(entity: EntityRecord, sourceChapterPath?: string): void;
  showStructure(): void;
  reviewForEntry(entry: ReferenceEntry): { host: ReviewHost; target: ReviewTarget } | undefined;
  /** 跨页打开正文/来源章前调用；缺省时保持面板原有独立行为。 */
  prepareNavigationReturn?(path: string, focus: string): void;
}

export interface ReferenceContext {
  snapshot: VaultSnapshot;
  project: ProjectRecord;
  entity: EntityRecord;
  actions: ReferenceActions;
  allMarkdownPaths: readonly string[];
}

/**
 * H5：直接使用领域层按内容指纹缓存的引用索引，不再维护 WeakMap<snapshot>/路径键。
 * 刷新快照后未变实体仍命中缓存；覆盖分类仍按当前 vault 路径计算。
 */
function referenceIndex(snapshot: VaultSnapshot, project: ProjectRecord, allMarkdownPaths: readonly string[]) {
  const files = classifyReferenceFiles(snapshot, {
    projectPath: project.path,
    projectFolder: project.folder,
    chapterFolder: project.chapterFolder,
    allMarkdownPaths,
  });
  return buildReferenceIndexFromSnapshot(snapshot, {
    unrecognizedNotes: files.unrecognizedNotes,
    outOfScope: {
      files: files.outOfScopeFiles,
      sourceTypes: ["foreshadow", "arc", "other-entity-references", "change-body-wikilink", "prior-downstream"],
    },
  });
}

export function entityReferenceCount(snapshot: VaultSnapshot, project: ProjectRecord, entity: EntityRecord, allMarkdownPaths: readonly string[]): number {
  return referenceIndex(snapshot, project, allMarkdownPaths).entriesFor(entity.path).length;
}

/** 缺失、非有限与重复 order 都不能用于排序或显示章号。 */
function knownChapterOrder(order: unknown, duplicateOrders: ReadonlySet<number>): number | undefined {
  if (typeof order !== "number" || !Number.isFinite(order) || duplicateOrders.has(order)) return undefined;
  return order;
}

function chapterOrderLabel(chapter: ChapterRecord | undefined, entry: ReferenceEntry, duplicateOrders: ReadonlySet<number>): string {
  const order = knownChapterOrder(chapter?.order ?? entry.chapterOrder, duplicateOrders);
  return order === undefined ? "顺序未知" : `第 ${String(order).padStart(2, "0")} 章`;
}

function compareReferenceChapters(a: ChapterRecord, b: ChapterRecord, duplicateOrders: ReadonlySet<number>): number {
  const aOrder = knownChapterOrder(a.order, duplicateOrders);
  const bOrder = knownChapterOrder(b.order, duplicateOrders);
  if ((aOrder === undefined) !== (bOrder === undefined)) return aOrder === undefined ? 1 : -1;
  if (aOrder !== undefined && bOrder !== undefined && aOrder !== bOrder) return aOrder - bOrder;
  return naturalCompare(a.title, b.title) || naturalCompare(a.path, b.path);
}

function chapterOrderContext(chapters: readonly ChapterRecord[]) {
  const orderCounts = new Map<number, number>();
  for (const chapter of chapters) {
    if (typeof chapter.order === "number" && Number.isFinite(chapter.order)) {
      orderCounts.set(chapter.order, (orderCounts.get(chapter.order) ?? 0) + 1);
    }
  }
  const duplicateOrders = new Set([...orderCounts].filter(([, count]) => count > 1).map(([order]) => order));
  const sorted = [...chapters].sort((a, b) => compareReferenceChapters(a, b, duplicateOrders));
  const positions = new Map(sorted.map((chapter, position) => [chapter.path, position]));
  return { duplicateOrders, sorted, positions };
}

function rawLineContext(raw: string | undefined, line: number | undefined, entity: EntityRecord): string {
  if (!raw || line === undefined) return "";
  const text = raw.split(/\r?\n/)[Math.max(0, line - 1)]?.trim() ?? "";
  if (!text) return "";
  const names = [entity.title, ...entity.aliases].filter(Boolean);
  const index = names.map((name) => text.indexOf(name)).find((value) => value >= 0) ?? 0;
  const start = Math.max(0, index - 24);
  const end = Math.min(text.length, Math.max(index + 24, start + 48));
  return `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}

function changePreview(change: ChangeRecord): string {
  return [change.choice, change.inaction, change.action, change.consequence, change.after]
    .find((value) => value?.trim())?.trim().slice(0, 140) ?? "";
}

export function defaultReferenceState(open = false): ReferencePanelState {
  return { open, type: "all", reason: "all", shown: PAGE_SIZE, coverageOpen: false };
}

type ReferenceFocusIntent =
  | { kind: "summary" }
  | { kind: "type"; value: string }
  | { kind: "reason" }
  | { kind: "clear" };

function captureReferenceFocus(container: HTMLElement): ReferenceFocusIntent | undefined {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !container.contains(active)) return undefined;
  if (active.matches(".moxu-reference-section > summary")) return { kind: "summary" };
  const type = active.getAttribute("data-reference-type");
  if (type) return { kind: "type", value: type };
  if (active.matches(".moxu-reference-reason")) return { kind: "reason" };
  if (active.matches(".moxu-reference-clear")) return { kind: "clear" };
  return undefined;
}

function focusReferenceStatus(container: HTMLElement): void {
  const status = container.querySelector<HTMLElement>(".moxu-reference-result-title, .moxu-reference-coverage")
    ?? container.querySelector<HTMLElement>(".moxu-reference-section > summary");
  if (!status) return;
  if (!status.hasAttribute("tabindex")) status.setAttribute("tabindex", "-1");
  status.focus();
}

function restoreReferenceFocus(container: HTMLElement, intent: ReferenceFocusIntent | undefined): void {
  if (!intent) return;
  let target: HTMLElement | null = null;
  if (intent.kind === "summary") target = container.querySelector<HTMLElement>(".moxu-reference-section > summary");
  else if (intent.kind === "type") target = container.querySelector<HTMLElement>(`[data-reference-type="${intent.value}"]`);
  else if (intent.kind === "reason") target = container.querySelector<HTMLElement>(".moxu-reference-reason");
  if (target?.isConnected) {
    target.focus();
    return;
  }
  // 清除筛选后原按钮已不存在；类型/原因控件若因结构变化消失，也落到结果状态。
  focusReferenceStatus(container);
}

export function renderReferencePanel(
  container: HTMLElement,
  context: ReferenceContext,
  state: ReferencePanelState,
): void {
  rerenderReferencePanel(container, context, state, captureReferenceFocus(container));
}

function mainScroller(container: HTMLElement): HTMLElement | null {
  return container.closest<HTMLElement>(".moxu-main") ?? container.ownerDocument.querySelector(".moxu-main");
}

/** 首次类型/字段筛选保存原批次与滚动；同一轮筛选不覆盖最初现场。 */
function rememberReferenceFilterReturn(container: HTMLElement, state: ReferencePanelState, all: readonly ReferenceEntry[]): void {
  if (state.filterReturn) return;
  const scroller = mainScroller(container);
  state.filterReturn = {
    type: state.type,
    reason: state.reason,
    shown: state.shown,
    scrollTop: scroller?.scrollTop ?? 0,
    paths: all.map((entry) => `${entry.recordType}:${entry.path}`),
  };
}

function rerenderReferencePanel(
  container: HTMLElement,
  context: ReferenceContext,
  state: ReferencePanelState,
  focusIntent?: ReferenceFocusIntent,
): void {
  renderReferencePanelContents(container, context, state);
  const pendingTop = state.pendingScrollTop;
  if (pendingTop !== undefined) {
    state.pendingScrollTop = undefined;
    requestAnimationFrame(() => {
      if (!container.isConnected) return;
      const scroller = mainScroller(container);
      if (scroller) scroller.scrollTop = pendingTop;
    });
  }
  restoreReferenceFocus(container, focusIntent);
}

function orderedReferenceEntries(
  context: ReferenceContext,
  prebuilt?: { index: ReturnType<typeof buildReferenceIndexFromSnapshot>; order: ReturnType<typeof chapterOrderContext> },
): ReferenceEntry[] {
  const { snapshot, project, entity } = context;
  const index = prebuilt?.index ?? referenceIndex(snapshot, project, context.allMarkdownPaths);
  const order = prebuilt?.order ?? chapterOrderContext(snapshot.chapters);
  const chaptersByPath = new Map(snapshot.chapters.map((chapter) => [chapter.path, chapter]));
  const { duplicateOrders, positions: sourcePositions } = order;
  const sourceForEntry = (entry: ReferenceEntry) =>
    entry.chapterPath ? chaptersByPath.get(entry.chapterPath) : undefined;
  const orderForEntry = (entry: ReferenceEntry) => {
    const chapter = sourceForEntry(entry);
    return knownChapterOrder(chapter?.order ?? entry.chapterOrder, duplicateOrders);
  };
  return index.entriesFor(entity.path).sort((a, b) => {
    if (a.recordType !== b.recordType) return a.recordType === "chapter" ? -1 : 1;
    const aOrder = orderForEntry(a);
    const bOrder = orderForEntry(b);
    if ((aOrder === undefined) !== (bOrder === undefined)) return aOrder === undefined ? 1 : -1;
    if (aOrder !== undefined && bOrder !== undefined && aOrder !== bOrder) return aOrder - bOrder;
    if (a.recordType === "change") {
      const ai = a.chapterPath ? sourcePositions.get(a.chapterPath) : undefined;
      const bi = b.chapterPath ? sourcePositions.get(b.chapterPath) : undefined;
      if ((ai === undefined) !== (bi === undefined)) return ai === undefined ? 1 : -1;
      if (ai !== undefined && bi !== undefined && ai !== bi) return ai - bi;
    }
    return naturalCompare(a.title, b.title) || naturalCompare(a.path, b.path);
  });
}

/** 返回前核对筛选、批次和可见记录身份；索引变化时不得套用旧滚动。 */
export function referenceResultSignature(context: ReferenceContext, state: ReferencePanelState): string {
  const index = referenceIndex(context.snapshot, context.project, context.allMarkdownPaths);
  const order = chapterOrderContext(context.snapshot.chapters);
  const all = orderedReferenceEntries(context, { index, order });
  const visible = all.filter((entry) => state.type === "all" || entry.recordType === state.type)
    .filter((entry) => state.reason === "all" || entry.reasons.includes(state.reason))
    .slice(0, state.shown);
  return JSON.stringify({
    open: state.open, type: state.type, reason: state.reason, shown: state.shown,
    paths: visible.map((entry) => `${entry.recordType}:${entry.path}`),
  });
}

function renderReferencePanelContents(
  container: HTMLElement,
  context: ReferenceContext,
  state: ReferencePanelState,
): void {
  container.empty();
  const { snapshot, project, entity, actions } = context;
  const index = referenceIndex(snapshot, project, context.allMarkdownPaths);
  const order = chapterOrderContext(snapshot.chapters);
  const { duplicateOrders } = order;
  const all = orderedReferenceEntries(context, { index, order });
  const availableReasons = new Set(all.flatMap((entry) => entry.reasons));
  const filtered = all.filter((entry) => state.type === "all" || entry.recordType === state.type)
    .filter((entry) => state.reason === "all" || entry.reasons.includes(state.reason));
  const visible = filtered.slice(0, state.shown);
  const failed = [...new Map(index.coverage.incompleteRecords.map((record) => [`${record.recordType}\0${record.path}\0${record.reason}`, record])).values()];
  const included = [
    ...snapshot.chapters, ...snapshot.changes, ...snapshot.entities, ...snapshot.threads, ...snapshot.arcs,
  ].filter((record) => !record.readError && !record.parseError).length;

  const details = container.createEl("details", { cls: "moxu-reference-section" });
  details.open = state.open;
  const summary = details.createEl("summary");
  // B-10 / 裁定 D：summary 明确“按来源去重”，计数与展开面板一致。
  summary.createSpan({ cls: "moxu-reference-title", text: "显式引用" });
  summary.createSpan({ cls: "moxu-count", text: `${all.length} 条` });
  summary.createSpan({ cls: "moxu-muted moxu-reference-summary-note", text: "（按来源去重）" });
  details.addEventListener("toggle", () => {
    state.open = details.open;
    if (!details.open) return;
    // 默认关闭时没有 body；首次展开立即重绘完整内容。已有 body 时不重建，
    // 也不把焦点从 summary 或外部页签抢到筛选按钮。
    if (!details.querySelector(".moxu-reference-body")) renderReferencePanel(container, context, state);
  });
  if (!state.open) return;

  const body = details.createDiv({ cls: "moxu-reference-body" });
  body.createEl("p", {
    cls: "moxu-muted moxu-reference-scope",
    text: "仅章节 / 人物变化的直接链接与已登记关系；不含裸名、语义影响或 prior 下游。",
  });

  const filters = body.createDiv({ cls: "moxu-reference-filters" });
  const types: Array<{ value: ReferencePanelState["type"]; label: string; count: number }> = [
    { value: "all", label: "全部", count: all.length },
    { value: "chapter", label: "章节", count: all.filter((entry) => entry.recordType === "chapter").length },
    { value: "change", label: "人物变化", count: all.filter((entry) => entry.recordType === "change").length },
  ];
  const typeGroup = filters.createDiv({ cls: "moxu-segmented moxu-reference-type", attr: { role: "group", "aria-label": "引用记录类型" } });
  for (const item of types) {
    const button = typeGroup.createEl("button", {
      cls: `moxu-segment moxu-reference-filter ${state.type === item.value ? "is-active" : ""}`,
      text: `${item.label} ${item.count}`,
      attr: { "aria-pressed": state.type === item.value ? "true" : "false", "data-reference-type": item.value },
    });
    button.addEventListener("click", () => {
      rememberReferenceFilterReturn(container, state, all);
      state.type = item.value;
      state.shown = PAGE_SIZE;
      rerenderReferencePanel(container, context, state, { kind: "type", value: item.value });
    });
  }
  filters.createSpan({ cls: "moxu-muted", text: "字段" });
  const reasonSelect = filters.createEl("select", { cls: "moxu-select moxu-reference-reason", attr: { "aria-label": "按引用原因筛选" } });
  reasonSelect.createEl("option", { value: "all", text: "全部关系" });
  for (const reason of ["pov", "characters", "location", "body-link", "change-character"] as const) {
    const count = all.filter((entry) => entry.reasons.includes(reason)).length;
    const option = reasonSelect.createEl("option", {
      value: reason,
      text: `${REASON_LABELS[reason]} ${count}`,
      attr: state.reason === reason ? { selected: "" } : {},
    });
    if (!availableReasons.has(reason)) option.disabled = true;
  }
  reasonSelect.addEventListener("change", () => {
    rememberReferenceFilterReturn(container, state, all);
    state.reason = reasonSelect.value as ReferencePanelState["reason"];
    state.shown = PAGE_SIZE;
    rerenderReferencePanel(container, context, state, { kind: "reason" });
  });

  const outgoing = body.createDiv({ cls: "moxu-reference-outgoing" });
  if (entity.kind === "character") {
    outgoing.createEl("button", { cls: "moxu-link", text: "按人物筛选人物变化" }).addEventListener("click", () => actions.filterChangesByCharacter(entity));
  } else {
    outgoing.createEl("button", { cls: "moxu-link", text: "在人物变化字段中搜索名称" }).addEventListener("click", () => actions.searchChangesByName(entity));
    outgoing.createSpan({ cls: "moxu-muted", text: "字面搜索，不是人物变化关系" });
  }

  const coverage = body.createDiv({ cls: `moxu-reference-coverage ${failed.length ? "has-warning" : ""}` });
  coverage.createSpan({ text: `已纳入 ${included} 条可用记录；${failed.length} 个应扫描记录未完成；当前得到 R=${all.length} 条引用` });
  if (failed.length) coverage.createSpan({ cls: "moxu-soft-warning", text: "不能宣称全部显式引用已列出" });
  const coverageDetails = body.createEl("details", { cls: "moxu-reference-coverage-details" });
  coverageDetails.open = state.coverageOpen;
  coverageDetails.addEventListener("toggle", () => { state.coverageOpen = coverageDetails.open; });
  coverageDetails.createEl("summary", { text: "范围与未覆盖" });
  const coverageBody = coverageDetails.createDiv({ cls: "moxu-reference-coverage-body" });
  if (failed.length) {
    coverageBody.createEl("p", { cls: "moxu-soft-warning", text: `N=${failed.length}，只含章节、变化、人物/实体、伏笔、卷的读取或 YAML 失败；不与下列分类相加。` });
    for (const failure of failed) {
      const row = coverageBody.createDiv({ cls: "moxu-reference-issue" });
      row.createEl("button", { cls: "moxu-link", text: `${RECORD_TYPE_LABELS[failure.recordType]} · ${failure.title || failure.path}` })
        .addEventListener("click", () => actions.openNote(failure.path));
      row.createSpan({ cls: "moxu-muted", text: `${failure.reason === "read-error" ? "读取失败" : "YAML 无效"}：${failure.message}` });
    }
  } else {
    coverageBody.createEl("p", { text: "没有应扫描记录的读取或 YAML 失败。" });
  }
  coverageBody.createEl("p", { text: `未识别旧笔记 U=${index.coverage.unrecognizedNotes}：未作为实体/变化纳入，不会自动修改 type。` });
  coverageBody.createEl("p", { text: `范围外文件 F=${index.coverage.outOfScope.files}：作品索引、附件、无关 Markdown、_moxu 与知识库派生物不计入失败。` });
  coverageBody.createEl("p", { text: `首版主动不索引的来源类型：${index.coverage.outOfScope.sourceTypes.map((item) => OUT_OF_SCOPE_LABELS[item] ?? item).join("、")}。这些不是失败。` });
  if (index.coverage.linkIssues.length) {
    coverageBody.createEl("p", { text: `未解析 / 歧义 ${index.coverage.linkIssues.length}：不猜测目标，不计入当前实体，也不计入 N。` });
    for (const issue of index.coverage.linkIssues.slice(0, 30)) {
      const row = coverageBody.createDiv({ cls: "moxu-reference-issue" });
      row.createEl("button", { cls: "moxu-link", text: `${issue.kind === "ambiguous" ? "歧义" : "断链"}：${issue.name}` })
        .addEventListener("click", () => actions.openNote(issue.path));
      if (issue.kind === "ambiguous") row.createEl("button", { cls: "moxu-link", text: "去结构核对" }).addEventListener("click", actions.showStructure);
    }
  }

  body.createEl("button", {
    cls: "moxu-link moxu-reference-mention-entry",
    text: "在核对中查看未链接名称",
    attr: {
      title: "名称线索，不等于出场或显式引用；不会计入上方引用总数",
      "data-return-focus": encodeReturnFocus(`reference-mention-entry:${entity.path}`),
    },
  }).addEventListener("click", () => actions.showUnlinkedMentions(entity));

  if (!all.length && !failed.length) {
    body.createEl("p", { cls: "moxu-muted moxu-reference-empty", text: "当前作品没有可解析的章节 / 人物变化显式引用。只包括正文 wikilink 与已登记关系，不代表没有需要修改的位置。" });
    return;
  }
  if (!all.length && failed.length) {
    body.createEl("p", { cls: "moxu-soft-warning moxu-reference-empty", text: "暂未得到可归属的显式引用；上方仍有未完成记录，不能据此判断没有引用。" });
    return;
  }
  if (!filtered.length) {
    const empty = body.createDiv({ cls: "moxu-reference-empty" });
    empty.createEl("p", { cls: "moxu-reference-result-title", text: "当前筛选没有显式引用" });
    const clear = empty.createEl("button", {
      cls: "moxu-button moxu-reference-clear", text: "清除筛选",
    });
    clear.addEventListener("click", () => {
      const restore = state.filterReturn;
      state.filterReturn = undefined;
      state.type = restore?.type ?? "all";
      state.reason = restore?.reason ?? "all";
      state.shown = restore?.shown ?? PAGE_SIZE;
      let top = 0;
      if (restore) {
        const currentAll = all.map((entry) => `${entry.recordType}:${entry.path}`);
        const valid = restore.paths.length === currentAll.length
          && restore.paths.every((path, index) => path === currentAll[index]);
        if (valid) top = restore.scrollTop;
        else state.shown = PAGE_SIZE;
      }
      state.pendingScrollTop = top;
      rerenderReferencePanel(container, context, state, { kind: "clear" });
    });
    return;
  }

  const chapters = new Map(snapshot.chapters.map((chapter) => [chapter.path, chapter]));
  const changes = new Map(snapshot.changes.map((change) => [change.path, change]));
  const groups: Array<{ type: "chapter" | "change"; title: string }> = [
    { type: "chapter", title: `章节 ${types[1].count}` },
    { type: "change", title: `变化 ${types[2].count}` },
  ];
  const groupEls = new Map<"chapter" | "change", HTMLElement>();
  for (const group of groups) {
    const entries = visible.filter((entry) => entry.recordType === group.type);
    if (!entries.length || (state.type !== "all" && state.type !== group.type)) continue;
    const groupEl = body.createDiv({ cls: "moxu-reference-group", attr: { "data-reference-group": group.type } });
    groupEl.createEl("h4", { text: group.title });
    groupEls.set(group.type, groupEl);
    for (const entry of entries) {
      if (entry.recordType === "chapter") renderChapterReference(groupEl, entry, chapters.get(entry.path), context, duplicateOrders);
      else renderChangeReference(groupEl, entry, changes.get(entry.path), chapters, context, duplicateOrders);
    }
  }

  const footer = body.createDiv({ cls: "moxu-reference-pager" });
  const footerText = footer.createSpan({ cls: "moxu-muted", text: `已显示 ${visible.length} / 共 ${filtered.length} 条筛选记录${filtered.length !== all.length ? `（全部 ${all.length}）` : ""}` });
  if (visible.length < filtered.length) {
    const more = footer.createEl("button", { cls: "moxu-button", text: `继续显示剩余 ${filtered.length - visible.length} 条` });
    more.addEventListener("click", () => {
      // H5：继续显示时按 key 追加新条目，不重建已挂载的引用卡与筛选控件。
      const previous = state.shown;
      state.shown += PAGE_SIZE;
      const nextVisible = filtered.slice(0, state.shown);
      const added = nextVisible.slice(previous);
      const existing = new Set([...body.querySelectorAll<HTMLElement>("[data-reference-key]")]
        .map((node) => node.dataset.referenceKey));
      for (const entry of added) {
        const key = `${entry.recordType}:${entry.path}`;
        if (existing.has(key)) continue;
        const type = entry.recordType;
        let groupEl = groupEls.get(type);
        if (!groupEl) {
          groupEl = body.createDiv({ cls: "moxu-reference-group", attr: { "data-reference-group": type } });
          groupEl.createEl("h4", { text: type === "chapter" ? `章节 ${types[1].count}` : `变化 ${types[2].count}` });
          body.insertBefore(groupEl, footer);
          groupEls.set(type, groupEl);
        }
        if (entry.recordType === "chapter") renderChapterReference(groupEl, entry, chapters.get(entry.path), context, duplicateOrders);
        else renderChangeReference(groupEl, entry, changes.get(entry.path), chapters, context, duplicateOrders);
        existing.add(key);
      }
      footerText.textContent = `已显示 ${nextVisible.length} / 共 ${filtered.length} 条筛选记录${filtered.length !== all.length ? `（全部 ${all.length}）` : ""}`;
      if (nextVisible.length < filtered.length) {
        more.textContent = `继续显示剩余 ${filtered.length - nextVisible.length} 条`;
        more.focus();
      } else {
        more.remove();
        const done = footer.createSpan({ cls: "moxu-muted moxu-reference-pager-status", text: "已显示当前筛选的全部记录", attr: { tabindex: "-1" } });
        done.focus();
      }
    });
  } else {
    const done = footer.createSpan({ cls: "moxu-muted moxu-reference-pager-status", text: "已显示当前筛选的全部记录", attr: { tabindex: "-1" } });
    if (filtered.length > PAGE_SIZE) done.focus();
  }
}

function reasonChips(row: HTMLElement, entry: ReferenceEntry) {
  const reasons = row.createDiv({ cls: "moxu-reference-reasons" });
  for (const reason of entry.reasons) {
    reasons.createSpan({ cls: "moxu-chip is-static", text: REASON_LABELS[reason], attr: { title: reason } });
  }
}

function renderChapterReference(parent: HTMLElement, entry: ReferenceEntry, chapter: ChapterRecord | undefined, context: ReferenceContext, duplicateOrders: ReadonlySet<number>) {
  const card = parent.createEl("article", { cls: "moxu-reference-entry", attr: { "data-reference-key": `chapter:${entry.path}` } });
  const head = card.createDiv({ cls: "moxu-reference-entry-head" });
  head.createSpan({ cls: "moxu-reference-order", text: chapterOrderLabel(chapter, entry, duplicateOrders) });
  const focus = `reference-chapter:${entry.path}`;
  const title = head.createEl("button", {
    cls: "moxu-link moxu-reference-entry-title", text: entry.title,
    attr: { "data-return-focus": encodeReturnFocus(focus) },
  });
  title.addEventListener("click", () => {
    context.actions.prepareNavigationReturn?.(entry.path, focus);
    context.actions.openChapter(entry.path);
  });
  const review = context.actions.reviewForEntry(entry);
  if (review) renderReviewStatus(head, review.host, review.target);
  reasonChips(card, entry);
  for (const reason of entry.reasons.filter((item) => item !== "body-link")) {
    const value = reason === "pov" ? chapter?.pov : reason === "location" ? chapter?.location : undefined;
    const values = reason === "characters" ? chapter?.characters ?? [] : value ? [value] : [];
    const names = values.map((item) => context.snapshot.entities.find((entity) => entity.path === item || item.endsWith(`/${entity.path}`))?.title ?? item.replace(/^missing:|^ambiguous:/, ""));
    if (names.length) card.createEl("p", { cls: "moxu-reference-context", text: names.join("、") });
  }
  for (const location of entry.locations.filter((item) => item.reason === "body-link").slice(0, 3)) {
    const line = location.line;
    const snippet = rawLineContext(chapter?.body, line, context.entity);
    if (snippet) card.createEl("p", { cls: "moxu-reference-context", text: `${snippet}${line ? `（正文第 ${line} 行）` : ""}` });
  }
  const actions = card.createDiv({ cls: "moxu-reference-entry-actions" });
  for (const reason of entry.reasons) {
    if (reason === "change-character") continue;
    if (reason === "body-link") {
      // 领域层会先登记不带行号的正文链接，再补充具体行；忽略无行号占位，
      // 为每个有效行号生成定位按钮，不修改领域引用契约。
      const lines = [...new Set(entry.locations
        .filter((item) => item.reason === reason && typeof item.line === "number" && item.line > 0)
        .map((item) => item.line!))];
      for (const line of lines) {
        const lineFocus = `reference-line:${entry.path}:${line}`;
        actions.createEl("button", {
          cls: "moxu-link", text: `正文第 ${line} 行`,
          attr: { "data-return-focus": encodeReturnFocus(lineFocus) },
        }).addEventListener("click", () => {
          context.actions.prepareNavigationReturn?.(entry.path, lineFocus);
          context.actions.openChapterLine(entry.path, line);
        });
      }
    } else {
      const fieldButton = actions.createEl("button", { cls: "moxu-link", text: `${reason} 字段` });
      fieldButton.addEventListener("click", () => context.actions.openChapterProperty(entry.path, reason, fieldButton));
    }
  }
  const openFocus = `reference-open:${entry.path}`;
  actions.createEl("button", {
    cls: "moxu-link", text: "打开章节", attr: { "data-return-focus": encodeReturnFocus(openFocus) },
  }).addEventListener("click", () => {
    context.actions.prepareNavigationReturn?.(entry.path, openFocus);
    context.actions.openChapter(entry.path);
  });
}

function renderChangeReference(
  parent: HTMLElement,
  entry: ReferenceEntry,
  change: ChangeRecord | undefined,
  chapters: Map<string, ChapterRecord>,
  context: ReferenceContext,
  duplicateOrders: ReadonlySet<number>,
) {
  const card = parent.createEl("article", { cls: "moxu-reference-entry", attr: { "data-reference-key": `change:${entry.path}` } });
  const head = card.createDiv({ cls: "moxu-reference-entry-head" });
  head.createSpan({ cls: `moxu-change-kind ${change?.status === "actual" ? "is-actual" : "is-planned"}`, text: change?.status === "actual" ? "actual" : change?.status === "planned" ? "planned" : change?.status || "旧状态" });
  const title = head.createEl("button", { cls: "moxu-link moxu-reference-entry-title", text: entry.title });
  title.addEventListener("click", () => { if (change) context.actions.editChange(change); else context.actions.openNote(entry.path); });
  const review = change ? context.actions.reviewForEntry(entry) : undefined;
  if (review) renderReviewStatus(head, review.host, review.target);
  reasonChips(card, entry);
  const chapter = entry.chapterPath ? chapters.get(entry.chapterPath) : undefined;
  const source = card.createDiv({ cls: "moxu-reference-source" });
  source.createSpan({ cls: "moxu-muted", text: chapter ? `${chapterOrderLabel(chapter, entry, duplicateOrders)} · ${chapter.title}` : "来源章未解析" });
  if (change && change.status === "actual") {
    const preview = changePreview(change);
    if (preview) card.createEl("p", { cls: "moxu-reference-context", text: `choice / 行动等记录内容：${preview}` });
  }
  const actions = card.createDiv({ cls: "moxu-reference-entry-actions" });
  if (change) actions.createEl("button", { cls: "moxu-link", text: "打开人物变化" }).addEventListener("click", () => context.actions.editChange(change));
  if (chapter) actions.createEl("button", { cls: "moxu-link", text: "来源章" }).addEventListener("click", () => context.actions.openChapter(chapter.path));
  actions.createEl("button", { cls: "moxu-link", text: "原笔记" }).addEventListener("click", () => context.actions.openNote(entry.path));
}

/** 供变化来源排序复用；缺失、非法、重复 order 统一置后，再按自然标题与路径决胜。 */
export function sortedReferenceChapters(snapshot: VaultSnapshot): ChapterRecord[] {
  return chapterOrderContext(snapshot.chapters).sorted;
}
