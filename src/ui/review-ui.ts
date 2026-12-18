/**
 * FR-27：三处主操作位置共用的复核状态行与确认弹窗。
 * 本模块只展示版本锚点状态；签发、重读和持久化均由宿主服务完成。
 */

import { App, Modal, Notice } from "obsidian";
import {
  REVIEW_FIELDS,
  evaluateReviewReceipt,
  getReviewReceipt,
  hasReviewableContent,
  hashReviewFields,
  type ReviewEvaluation,
  type ReviewKind,
  type ReviewMode,
  type ReviewNote,
  type ReviewReceipts,
} from "../domain/review-fingerprint";
import { ReviewContentConflictError, type ConfirmReviewInput } from "../vault/review-service";
import { trapModalFocus } from "./draft-guard";

export interface ReviewTarget {
  kind: ReviewKind;
  path: string;
  title: string;
  note: ReviewNote;
  /** 唯一、可读取且正文边界明确的来源章；没有时只允许字段模式。 */
  sourcePath?: string;
  sourceTitle?: string;
  /** 与当前界面记录同版的正文哈希，确认时防止旧快照被签发。 */
  expectedBodyHashes?: ReadonlyMap<string, string>;
}

export interface ReviewConfirmPayload extends Omit<ConfirmReviewInput, "projectPath" | "kind" | "notePath" | "expectedFieldsHash" | "sourcePaths"> {
  note: ReviewNote;
  expectedFieldsHash: string;
  expectedBodyHashes?: ReadonlyMap<string, string>;
}

export interface ReviewHost {
  app: App;
  projectPath?: string;
  receipts: ReviewReceipts;
  dataBlocked: boolean;
  evaluate(target: ReviewTarget): Promise<ReviewEvaluation>;
  confirm(target: ReviewTarget, payload: ReviewConfirmPayload): Promise<unknown>;
  reloadLatest(): Promise<void> | void;
  requestRender(): void;
  openNote(path: string): void;
}

function formatTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "复核时间未知";
  return date.toLocaleString("zh-CN", { hour12: false, month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function reviewReceiptFor(host: ReviewHost, target: ReviewTarget) {
  if (!host.projectPath) return undefined;
  return getReviewReceipt(host.receipts, host.projectPath, target.path, target.kind);
}

function statusText(evaluation: ReviewEvaluation): string[] {
  if (evaluation.status === "none") return ["尚未记录复核版本"];
  if (evaluation.status === "planned") return [];
  if (evaluation.status === "target-unavailable") return ["这条记录暂时无法读取，不能确认当前版本"];
  if (evaluation.status === "identity-mismatch") return ["该路径已对应另一个文件，请重新复核"];
  if (evaluation.status === "unsupported-version") return ["复核方式已更新，请重新复核"];
  const lines: string[] = [];
  if (evaluation.fieldsChanged) lines.push(evaluation.emptyContent ? "字段已变 · 当前已无内容" : "字段已变");
  if (evaluation.bodyChanged) lines.push("来源正文已变");
  if (evaluation.sourceUnavailable) lines.push("来源章不可用；不能确认正文是否仍一致");
  if (evaluation.status === "current") lines.push("当前版本已复核");
  return lines;
}

function statusClass(evaluation: ReviewEvaluation): string {
  if (evaluation.status === "current") return "is-current";
  if (evaluation.status === "none") return "is-none";
  if (evaluation.status === "target-unavailable" || evaluation.status === "unsupported-version" || evaluation.status === "identity-mismatch") return "is-warning";
  if (evaluation.fieldsChanged || evaluation.bodyChanged || evaluation.sourceUnavailable) return "is-warning";
  return "";
}

function canConfirm(evaluation: ReviewEvaluation, target: ReviewTarget): boolean {
  if (evaluation.status === "target-unavailable" || evaluation.status === "planned") return false;
  return hasReviewableContent(target.kind, target.note);
}

function fieldSummary(kind: ReviewKind): string {
  if (kind === "chapter-summary") return "只核对 summary；章纲、目标等计划字段不影响本次回执。";
  if (kind === "entity-state") return "仅核对 state / status 字段；未验证任何章节正文，也不会更新 valid_as_of。";
  return "将核对状态、来源章、证据、人物、压力、选择/不行动/行动、后果、代价、之后与 prior；options / plan 是计划字段，不影响本次回执。";
}

/** 紧凑模式只用于 FR-26 引用行：只读，不提供复核入口。 */
export function renderReviewStatus(parent: HTMLElement, host: ReviewHost, target: ReviewTarget): HTMLElement | undefined {
  if (target.kind === "change-actual" && target.note.status !== "actual") return undefined;
  const receipt = reviewReceiptFor(host, target);
  if (!receipt && target.kind === "change-actual" && target.note.status !== "actual") return undefined;
  const initial = evaluateReviewReceipt({
    kind: target.kind,
    notePath: target.path,
    note: target.note,
    receipt,
    targetAvailable: !(target.note.readError || target.note.parseError),
    currentFileCreatedTime: target.note.fileCreatedTime,
  });
  if (!initial.visible) return undefined;
  const el = parent.createSpan({ cls: `moxu-review-compact ${statusClass(initial)}` });
  const paint = (evaluation: ReviewEvaluation) => {
    el.empty();
    const labels = statusText(evaluation);
    el.setText(`复核：${labels.join("；") || "无回执"}`);
    el.toggleClass("is-warning", statusClass(evaluation) === "is-warning");
    el.toggleClass("is-current", statusClass(evaluation) === "is-current");
    if (evaluation.receipt?.reviewedAt && evaluation.status === "current") {
      el.setAttribute("title", `${formatTime(evaluation.receipt.reviewedAt)} · ${evaluation.receipt.mode === "fields-and-body" ? "字段与来源正文版本一致" : "仅字段版本一致，未验证正文"}；不表示剧情正确`);
    } else {
      el.setAttribute("title", "只表示相关字段及已记录来源的版本是否一致，不表示内容正确。");
    }
  };
  if (receipt?.mode === "fields-and-body" && initial.status !== "target-unavailable") {
    el.setText("复核：正在检查来源正文…");
    void host.evaluate(target).then((evaluation) => { if (el.isConnected) paint(evaluation); }).catch(() => undefined);
  } else {
    paint(initial);
  }
  return el;
}

/** 打开复核确认弹窗；供紧凑 chip 与既有整行入口共用。 */
export function openReviewConfirm(
  host: ReviewHost,
  target: ReviewTarget,
  trigger?: HTMLElement,
  onSaved?: () => void,
): ReviewConfirmModal {
  const modal = new ReviewConfirmModal(host.app, host, target, onSaved ?? (() => host.requestRender()), trigger);
  modal.open();
  return modal;
}

function chipLabel(evaluation: ReviewEvaluation, target: ReviewTarget): string {
  if (evaluation.status === "planned") return "";
  if (evaluation.status === "target-unavailable") return "来源不可用";
  if (evaluation.status === "identity-mismatch" || evaluation.status === "unsupported-version") return "来源不可用";
  if (evaluation.status === "current") return "已复核";
  if (evaluation.fieldsChanged) return "需重新复核（字段已变）";
  if (evaluation.bodyChanged) return "需重新复核（正文已变）";
  if (evaluation.sourceUnavailable) return "来源不可用";
  if (!hasReviewableContent(target.kind, target.note)) {
    if (target.kind === "chapter-summary") return "写成稿摘要后可记录复核";
    if (target.kind === "entity-state") return "记录当前状态后可复核";
    return "尚无实际内容可复核";
  }
  return "未复核";
}

/**
 * v0.5 紧凑复核状态 chip：对象内唯一主展示位。
 * 默认只显示短状态；点击打开复核确认弹窗（完整口径唯一位置）。
 */
export function renderReviewChip(parent: HTMLElement, host: ReviewHost, target: ReviewTarget): HTMLElement | undefined {
  if (target.kind === "change-actual" && target.note.status !== "actual") return undefined;
  const receipt = reviewReceiptFor(host, target);
  const targetAvailable = !(target.note.readError || target.note.parseError);
  const initial = evaluateReviewReceipt({
    kind: target.kind,
    notePath: target.path,
    note: target.note,
    receipt,
    targetAvailable,
    currentFileCreatedTime: target.note.fileCreatedTime,
  });
  if (!initial.visible) return undefined;
  const canOpen = initial.status !== "planned"
    && targetAvailable
    && (canConfirm(initial, target) || initial.status !== "none");
  const chip = parent.createEl(canOpen ? "button" : "span", {
    cls: `moxu-pill moxu-review-chip ${statusClass(initial)}`,
    attr: {
      "data-review-kind": target.kind,
      "data-review-path": target.path,
      "aria-label": `复核状态：${chipLabel(initial, target)}`,
    },
  });
  const paint = (evaluation: ReviewEvaluation) => {
    chip.setText(chipLabel(evaluation, target));
    chip.toggleClass("is-warning", statusClass(evaluation) === "is-warning");
    chip.toggleClass("is-current", statusClass(evaluation) === "is-current");
    chip.toggleClass("is-none", evaluation.status === "none");
    if (evaluation.receipt?.reviewedAt && evaluation.status === "current") {
      chip.setAttribute("title", `${formatTime(evaluation.receipt.reviewedAt)} · ${evaluation.receipt.mode === "fields-and-body" ? "字段与来源正文版本一致" : "仅字段版本一致，未验证正文"}；不表示剧情正确`);
    } else if (evaluation.status === "none") {
      chip.setAttribute("title", "尚未记录复核版本；不等于已过期或内容有误。");
    } else {
      chip.setAttribute("title", "只表示相关字段及已记录来源的版本是否一致，不表示内容正确。");
    }
  };
  if (canOpen && chip instanceof HTMLButtonElement) {
    chip.addEventListener("click", () => openReviewConfirm(host, target, chip));
  }
  if (receipt?.mode === "fields-and-body" && initial.status !== "target-unavailable") {
    paint(initial);
    void host.evaluate(target).then((evaluation) => { if (chip.isConnected) paint(evaluation); }).catch(() => undefined);
  } else {
    paint(initial);
  }
  return chip;
}

/** 三处主位置的完整复核行。 */
export function renderReviewRow(parent: HTMLElement, host: ReviewHost, target: ReviewTarget): HTMLElement | undefined {
  if (target.kind === "change-actual" && target.note.status !== "actual") return undefined;
  const receipt = reviewReceiptFor(host, target);
  const targetAvailable = !(target.note.readError || target.note.parseError);
  const row = parent.createDiv({ cls: "moxu-review-row" });
  const status = row.createDiv({ cls: "moxu-review-status", attr: { "aria-live": "polite" } });
  const actions = row.createDiv({ cls: "moxu-review-actions" });
  let currentEvaluation: ReviewEvaluation | undefined;

  const openConfirm = (trigger?: HTMLElement) => {
    const modal = new ReviewConfirmModal(host.app, host, target, () => {
      host.requestRender();
    }, trigger);
    modal.open();
    return modal;
  };

  const paint = (evaluation: ReviewEvaluation) => {
    currentEvaluation = evaluation;
    if (!evaluation.visible) { row.style.display = "none"; return; }
    row.style.display = "";
    status.empty();
    actions.empty();
    status.toggleClass("is-warning", statusClass(evaluation) === "is-warning");
    status.toggleClass("is-current", evaluation.status === "current");
    const labels = statusText(evaluation);
    const main = status.createSpan({ cls: "moxu-review-main", text: labels.join("；") || "尚未记录复核版本" });
    if (evaluation.status === "none") main.addClass("moxu-muted");
    if (evaluation.status === "current" && evaluation.receipt) {
      status.createSpan({
        cls: "moxu-review-time moxu-muted",
        text: `${formatTime(evaluation.receipt.reviewedAt)} · ${evaluation.receipt.mode === "fields-and-body" ? "字段与来源正文" : "仅字段 · 未验证正文"}`,
      });
    } else if (evaluation.status === "none") {
      status.createSpan({ cls: "moxu-review-time moxu-muted", text: "不等于已过期或内容有误" });
    }
    if (!hasReviewableContent(target.kind, target.note) && evaluation.status === "none") {
      main.setText(target.kind === "chapter-summary" ? "写成稿摘要后可记录复核版本"
        : target.kind === "entity-state" ? "记录当前 state 后可复核"
          : "尚无实际内容可复核");
    }
    if (evaluation.status === "target-unavailable") {
      actions.createEl("button", { cls: "moxu-link", text: "打开原笔记" }).addEventListener("click", () => host.openNote(target.path));
    } else if (canConfirm(evaluation, target)) {
      const button = actions.createEl("button", {
        cls: "moxu-link moxu-review-button",
        text: receipt ? "重新复核" : "标记已复核",
      });
      button.disabled = host.dataBlocked;
      if (host.dataBlocked) button.setAttribute("title", "data.json 暂时无法安全读取；修复并重新读取后才能保存复核标记");
      button.addEventListener("click", () => openConfirm(button));
    }
  };

  const initial = evaluateReviewReceipt({
    kind: target.kind,
    notePath: target.path,
    note: target.note,
    receipt,
    targetAvailable,
    currentFileCreatedTime: target.note.fileCreatedTime,
  });
  if (receipt?.mode === "fields-and-body" && targetAvailable) {
    const initial = evaluateReviewReceipt({
      kind: target.kind,
      notePath: target.path,
      note: target.note,
      receipt,
      targetAvailable,
      currentFileCreatedTime: target.note.fileCreatedTime,
    });
    if (!initial.visible) { row.style.display = "none"; return row; }
    status.empty();
    status.createSpan({ cls: "moxu-review-main moxu-muted", text: "正在检查来源正文…" });
    void host.evaluate(target).then((evaluation) => {
      if (row.isConnected) paint(evaluation);
    }).catch((error) => {
      if (!row.isConnected) return;
      status.empty();
      status.createSpan({ cls: "moxu-review-main is-warning", text: `来源正文暂时无法检查：${error instanceof Error ? error.message : String(error)}` });
    });
  } else {
    paint(initial);
  }
  // 供集成测试和焦点恢复定位，不展示内部算法字段。
  row.dataset.reviewKind = target.kind;
  row.dataset.reviewPath = target.path;
  row.dataset.reviewFields = REVIEW_FIELDS[target.kind].join(",");
  void currentEvaluation;
  return row;
}

class ReviewConfirmModal extends Modal {
  private saving = false;
  private mode: ReviewMode;
  private alert?: HTMLElement;
  private submit?: HTMLButtonElement;
  private cancel?: HTMLButtonElement;
  private returnFocus?: HTMLElement;
  private cleanupFocusTrap?: () => void;
  private closed = false;

  constructor(
    app: App,
    private host: ReviewHost,
    private target: ReviewTarget,
    private onSaved: () => void,
    trigger?: HTMLElement,
  ) {
    super(app);
    const active = document.activeElement;
    this.returnFocus = trigger?.isConnected ? trigger
      : active instanceof HTMLElement && active !== document.body && active !== document.documentElement
        && !active.closest(".modal-container") ? active : undefined;
    this.mode = target.sourcePath && target.expectedBodyHashes?.has(target.sourcePath) ? "fields-and-body" : "fields-only";
    this.modalEl.addClass("moxu-review-modal");
  }

  override onOpen() {
    if (!this.returnFocus) {
      const active = document.activeElement;
      if (active instanceof HTMLElement && active !== document.body && !active.closest(".modal-container")) this.returnFocus = active;
    }
    this.cleanupFocusTrap = trapModalFocus(this);
    const { contentEl, titleEl } = this;
    titleEl.setText("复核这个版本");
    contentEl.createEl("h3", { text: `复核《${this.target.title}》` });
    contentEl.createEl("p", {
      cls: "moxu-modal-note",
      text: "只记录相关字段与来源正文的版本指纹、复核时间；不保存摘要或正文，不修改 YAML。",
    });
    this.alert = contentEl.createDiv({ cls: "moxu-banner is-warning", attr: { role: "alert" } });
    this.alert.style.display = "none";

    const fields = contentEl.createEl("p", { cls: "moxu-review-fields", text: fieldSummary(this.target.kind) });
    fields.setAttribute("tabindex", "-1");

    if (this.target.kind === "entity-state") {
      contentEl.createEl("p", { cls: "moxu-review-mode-static", text: "仅复核 state / status 字段；未验证任何章节正文。" });
    } else {
      const group = contentEl.createDiv({ cls: "moxu-review-mode", attr: { role: "radiogroup", "aria-label": "复核方式" } });
      const bodyDisabled = !this.target.sourcePath || !this.target.expectedBodyHashes?.has(this.target.sourcePath);
      if (this.target.sourcePath && !bodyDisabled) {
        this.mode = "fields-and-body";
        this.addMode(group, "fields-and-body", `已对照${this.target.kind === "chapter-summary" ? "本章正文" : "来源章正文"}`, `同时记录《${this.target.sourceTitle ?? "来源章"}》正文区版本`, false);
      }
      this.addMode(
        group,
        "fields-only",
        `仅确认${this.target.kind === "chapter-summary" ? "摘要字段" : "记录字段"}`,
        bodyDisabled ? "没有唯一、可读的来源章；本次只能确认字段，未据此核对正文" : "未据此核对来源正文",
        false,
      );
      if (bodyDisabled) this.mode = "fields-only";
    }

    const buttons = contentEl.createDiv({ cls: "modal-button-container moxu-review-modal-actions" });
    this.cancel = buttons.createEl("button", { text: "取消" });
    this.cancel.addEventListener("click", () => this.close());
    this.submit = buttons.createEl("button", { cls: "mod-cta", text: "确认已复核" });
    this.submit.addEventListener("click", () => void this.submitReview());
    for (const delay of [0, 30, 120]) {
      window.setTimeout(() => {
        if (!this.closed && this.submit?.isConnected && !this.submit.disabled) this.submit.focus({ preventScroll: true });
      }, delay);
    }
  }

  override onClose() {
    this.closed = true;
    this.cleanupFocusTrap?.();
    this.restoreReturnFocus();
    for (const delay of [0, 30, 120, 800]) {
      window.setTimeout(() => {
        if (document.querySelector(".modal-container .modal")) return;
        const active = document.activeElement as HTMLElement | null;
        if (active && active !== document.body && active !== document.documentElement && active.isConnected) return;
        this.restoreReturnFocus();
      }, delay);
    }
    super.onClose();
  }

  private restoreReturnFocus(): void {
    if (document.querySelector(".modal-container .modal")) return;
    const trigger = this.returnFocus;
    if (trigger?.isConnected && !trigger.closest(".modal-container")) {
      trigger.focus({ preventScroll: true });
      return;
    }
    const rows = [...document.querySelectorAll<HTMLElement>(".moxu-review-row")]
      .filter((row) => row.dataset.reviewKind === this.target.kind && row.dataset.reviewPath === this.target.path);
    for (const row of rows) {
      const action = row.querySelector<HTMLElement>(".moxu-review-button:not([disabled])")
        ?? row.querySelector<HTMLElement>("button:not([disabled])");
      if (action) { action.focus({ preventScroll: true }); return; }
      const status = row.querySelector<HTMLElement>(".moxu-review-status");
      if (status) {
        if (!status.hasAttribute("tabindex")) status.setAttribute("tabindex", "-1");
        status.focus({ preventScroll: true });
        return;
      }
    }
    const view = document.querySelector<HTMLElement>(".moxu-view");
    const fallback = view?.querySelector<HTMLElement>(".moxu-tab.is-active, button:not([disabled]), summary");
    if (!fallback) return;
    if (!fallback.hasAttribute("tabindex") && !/^(BUTTON|INPUT|SELECT|TEXTAREA|SUMMARY|A)$/.test(fallback.tagName)) {
      fallback.setAttribute("tabindex", "-1");
    }
    fallback.focus({ preventScroll: true });
  }

  private addMode(parent: HTMLElement, value: ReviewMode, title: string, description: string, disabled: boolean) {
    const label = parent.createEl("label", { cls: "moxu-review-option" });
    const input = label.createEl("input", { attr: { type: "radio", name: "moxu-review-mode", value } });
    input.checked = this.mode === value;
    input.disabled = disabled;
    input.addEventListener("change", () => { if (input.checked) this.mode = value; });
    const body = label.createSpan({ cls: "moxu-review-option-body" });
    body.createSpan({ cls: "moxu-review-option-title", text: title });
    body.createSpan({ cls: "moxu-muted", text: description });
  }

  private showConflict(error: unknown) {
    if (!this.alert) return;
    this.alert.empty();
    this.alert.style.display = "";
    this.alert.createEl("p", { text: `复核期间内容已变化，本次没有保存：${error instanceof Error ? error.message : String(error)}` });
    const reread = this.alert.createEl("button", { cls: "moxu-button", text: "重新读取最新内容" });
    reread.addEventListener("click", () => {
      this.close();
      void this.host.reloadLatest();
    });
    if (this.submit) {
      this.submit.disabled = true;
      this.submit.textContent = "请先重新读取";
    }
    // 提交按钮随即禁用并移除焦点；把焦点留在弹窗内唯一的恢复入口。
    reread.focus();
  }

  private async submitReview() {
    if (this.saving || !this.submit || this.submit.disabled) return;
    this.saving = true;
    this.submit.disabled = true;
    this.submit.textContent = "保存中…";
    // 禁用当前焦点按钮会让浏览器把 activeElement 清到 BODY；等待期间保留明确落点。
    this.cancel?.focus({ preventScroll: true });
    try {
      const expectedFieldsHash = hashReviewFields(this.target.kind, this.target.note);
      await this.host.confirm(this.target, {
        note: this.target.note,
        expectedFieldsHash,
        mode: this.mode,
        ...(this.mode === "fields-and-body" && this.target.sourcePath ? {
          sourcePaths: [this.target.sourcePath],
          expectedBodyHashes: this.target.expectedBodyHashes,
        } : {}),
      });
      this.onSaved();
      this.close();
      new Notice("已记录当前复核版本；不会修改 Markdown 或 YAML。", 5000);
    } catch (error) {
      if (error instanceof ReviewContentConflictError) {
        // 旧表单已不具备签发资格；只有重新读取并重建目标后才能再次提交。
        this.showConflict(error);
        return;
      }
      new Notice(error instanceof Error ? error.message : String(error), 9000);
      if (this.alert) {
        this.alert.style.display = "";
        this.alert.empty();
        this.alert.createEl("p", { text: "复核标记没有保存，旧回执与笔记均未改变。可重试保存。" });
      }
      this.submit.disabled = false;
      this.submit.textContent = "重试保存";
      // 禁用提交按钮会让焦点落到 BODY；恢复重试后显式把焦点送回该按钮。
      this.submit.focus();
    } finally {
      this.saving = false;
    }
  }
}
