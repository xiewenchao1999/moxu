import { App, Modal, Notice, Setting } from "obsidian";
import {
  candidateSelected,
  changedPropertyValues,
  ensureCurrentOption,
  kindFromType,
  safeKnownFields,
  propertyFieldsFor,
  propertyGroupLabel,
  propertyLinkKey,
  relationInputKey,
  relationValueMatches,
  type EditableRelationItem,
  unknownPropertyFields,
  type PropertyField,
  type PropertyKind,
} from "../domain/property-schema";
import { normalizeStringList, scalarString } from "../domain/properties";
import { ConfirmModal, TextPromptModal } from "./modals";
import { copyTextToClipboard, guardDraftClose, requestModalClose, trapModalFocus } from "./draft-guard";
import { isConcurrentModificationMessage } from "./interaction-model";
import { defaultVocabulary } from "../knowledge/vocabulary";
import type { Vocabulary } from "../knowledge/types";

interface PropertyDraftSnapshot {
  values: Record<string, unknown>;
  dirty: string[];
  target: PropertyTarget;
  at: number;
}

const draftRecovery = new Map<string, PropertyDraftSnapshot>();

export function discardPropertyDraft(path: string): void {
  draftRecovery.delete(path);
}

export interface PropertyTarget {
  path: string;
  title: string;
  kind: PropertyKind;
  mtime?: number;
  contentSha256?: string;
  metadataSha256?: string;
  values: Record<string, unknown>;
  originalValues?: Record<string, unknown>;
  relationOrigins?: Record<string, import("../domain/types").RelationOrigin[]>;
  unsupportedProperties?: string[];
}

export interface PropertyCandidate {
  value: string;
  label: string;
  hint?: string;
}

export interface PropertyModalOptions {
  target: PropertyTarget;
  vocabulary?: Vocabulary;
  candidates?: (field: PropertyField) => PropertyCandidate[];
  folders?: PropertyCandidate[];
  suggestOrder?: (target: PropertyTarget) => number | undefined;
  onSave: (path: string, values: Record<string, unknown>, expected?: import("../domain/types").FileVersion) => Promise<void>;
  onOpenNote?: (path: string) => Promise<void>;
  title?: string;
  focusKey?: string;
  /** 字段引用入口在宿主点击后可能已失焦，显式保留触发节点用于关闭返回。 */
  triggerElement?: HTMLElement;
  onAfterSave?: () => Promise<void> | void;
  reloadTarget?: () => Promise<PropertyTarget | undefined>;
  /** R-06：未知旧字段的删除只在这里发生，且必须另行确认。 */
  onRemoveUnknown?: (path: string, keys: string[], expected?: import("../domain/types").FileVersion) => Promise<void>;
  onWrite?: () => Promise<void>;
  writeLabel?: string;
  saveLabel?: string;
}

function displayValue(field: PropertyField, value: unknown): unknown {
  if (field.control === "relation-list") {
    if (Array.isArray(value)) return value;
    return normalizeStringList(value);
  }
  if (field.control === "list") return normalizeStringList(value);
  if (field.control === "relation") {
    if (typeof value === "string") return propertyLinkKey(value);
    if (Array.isArray(value)) return normalizeStringList(value).map(propertyLinkKey).join("、");
    return value == null ? "" : "复杂结构（只读）";
  }
  return value ?? "";
}

function rawKind(values: Record<string, unknown>): PropertyKind {
  return kindFromType(scalarString(values.type));
}

function relationDisplayText(value: unknown): string {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const item = value as { value?: unknown; resolved?: unknown; raw?: unknown };
    return String(item.value ?? item.resolved ?? item.raw ?? "");
  }
  return String(value ?? "");
}

function relationDraftEqual(current: unknown, original: unknown): boolean {
  const left = relationDisplayText(current).trim();
  const right = relationDisplayText(original).trim();
  if (!left && !right) return true;
  if (!left || !right) return false;
  return relationValueMatches(left, right);
}

/** V051-03 / DR-V0501-05：按当前草稿与原值比较，字段还原后可回收 dirty。 */
function propertyDraftEqual(field: PropertyField, current: unknown, original: unknown): boolean {
  if (field.control === "readonly" || field.virtual) return true;
  if (field.control === "number") return String(current ?? "").trim() === String(original ?? "").trim();
  if (field.control === "boolean") {
    const normalize = (value: unknown): boolean => value === true || value === "true";
    return normalize(current) === normalize(original);
  }
  if (field.control === "list") {
    const left = normalizeStringList(current);
    const right = normalizeStringList(original);
    return left.length === right.length && left.every((item, index) => item === right[index]);
  }
  if (field.control === "relation-list") {
    const list = (value: unknown): unknown[] => {
      if (Array.isArray(value)) return value;
      if (value === null || value === undefined || value === "") return [];
      return normalizeStringList(value);
    };
    const left = list(current);
    const right = list(original);
    return left.length === right.length && left.every((item, index) => relationDraftEqual(item, right[index]));
  }
  if (field.control === "relation") return relationDraftEqual(current, original);
  if (field.control === "date") {
    return String(current ?? "").slice(0, 10) === String(original ?? "").slice(0, 10);
  }
  return String(current ?? "").trim() === String(original ?? "").trim();
}

export class PropertyCenterModal extends Modal {
  private fields: PropertyField[] = [];
  private drafts: Record<string, unknown> = {};
  private original: Record<string, unknown> = {};
  private dirty = new Set<string>();
  private target: PropertyTarget;
  private showAdvanced = false;
  private saveButton?: HTMLButtonElement;
  private saving = false;
  private conflict?: string;
  private recovered?: PropertyDraftSnapshot;
  private unknownKeys: string[] = [];
  private returnFocus?: HTMLElement;
  private closed = false;
  private cleanupFocusTrap?: () => void;
  private defaultFocusScheduled = false;
  private userFocusIntent = false;
  private markUserFocusIntent = (): void => { this.userFocusIntent = true; };

  constructor(app: App, private options: PropertyModalOptions) {
    super(app);
    this.target = options.target;
    // 构造发生在 click 的同步调用栈；等到 onOpen 时宿主可能已把焦点移入弹窗。
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body && active !== document.documentElement
      && !active.closest(".modal-container")) this.returnFocus = active;
    if (options.triggerElement?.isConnected) this.returnFocus = options.triggerElement;
  }

  override onOpen() {
    if (!this.returnFocus) {
      const active = document.activeElement;
      this.returnFocus = active instanceof HTMLElement && active !== document.body && active !== document.documentElement
        && !active.closest(".modal-container") ? active : undefined;
    }
    // 字段入口可能只传递了 focusKey，而点击后宿主已先把焦点移走；由调用方补记触发元素。
    if (this.options.triggerElement?.isConnected) this.returnFocus = this.options.triggerElement;
    guardDraftClose(this, () => this.dirty.size > 0, () => this.saving, () => {
      this.dirty.clear();
      discardPropertyDraft(this.target.path);
    });
    this.cleanupFocusTrap = trapModalFocus(this);
    this.modalEl.addClass("moxu-property-modal");
    this.contentEl.addEventListener("mousedown", this.markUserFocusIntent, true);
    this.contentEl.addEventListener("keydown", this.markUserFocusIntent, true);
    this.recovered = draftRecovery.get(this.target.path);
    this.loadTarget();
    if (this.recovered?.dirty.length) {
      const knownKeys = new Set(this.fields.map((field) => field.key));
      const recoverable = Object.fromEntries(Object.entries(this.recovered.values).filter(([key]) => knownKeys.has(key)));
      this.drafts = { ...this.drafts, ...recoverable };
      this.dirty = new Set(this.recovered.dirty.filter((key) => knownKeys.has(key) && key in recoverable));
      this.reconcileDirty();
      this.render();
    }
  }

  override onClose() {
    this.closed = true;
    this.cleanupFocusTrap?.();
    this.restoreReturnFocus();
    if (this.dirty.size && !this.saving) {
      draftRecovery.set(this.target.path, {
        values: Object.fromEntries(this.dirtyKeys().map((key) => [key, this.drafts[key]])),
        dirty: this.dirtyKeys(),
        target: this.target,
        at: Date.now(),
      });
    }
    this.contentEl.removeEventListener("mousedown", this.markUserFocusIntent, true);
    this.contentEl.removeEventListener("keydown", this.markUserFocusIntent, true);
    super.onClose();
    this.restoreReturnFocus();
    this.reassertReturnFocus();
  }

  /** 供 draft-guard 在真正关闭的同一调用栈中同步调用。 */
  restoreMoxuReturnFocus(): void {
    this.restoreReturnFocus();
    this.reassertReturnFocus();
  }

  private reassertReturnFocus(): void {
    for (const delay of [0, 30, 120, 300, 800]) {
      window.setTimeout(() => {
        // 新弹窗已成为上层焦点时，旧弹窗的关闭兜底必须彻底退出。
        if (document.querySelector(".modal-container .modal")) return;
        const active = document.activeElement as HTMLElement | null;
        // 只纠正 BODY/HTML 与 Obsidian 默认落到作品切换器的情况；
        // 用户或宿主已把焦点送到其他有效控件时不抢焦。
        if (active && active !== document.body && active !== document.documentElement
          && !active.matches(".moxu-project-select")) return;
        this.restoreReturnFocus();
      }, delay);
    }
  }

  private restoreReturnFocus(): void {
    const current = document.activeElement as HTMLElement | null;
    if (current?.closest(".modal-container") && !current.closest(".moxu-property-modal")) return;
    const trigger = this.returnFocus;
    if (trigger?.isConnected && !trigger.closest(".modal-container")) {
      trigger.focus();
      return;
    }
    // 入口可能位于打开弹窗时被重绘的引用行；回到当前主视图，不把焦点留给 BODY。
    const view = document.querySelector<HTMLElement>(".moxu-view");
    const fallback = view?.querySelector<HTMLElement>(
      ".moxu-tab.is-active, .moxu-reference-section > summary, button:not([disabled]), input:not([disabled]), select:not([disabled])",
    );
    if (!fallback) return;
    if (!fallback.hasAttribute("tabindex") && !/^(BUTTON|INPUT|SELECT|TEXTAREA|SUMMARY|A)$/.test(fallback.tagName)) {
      fallback.setAttribute("tabindex", "-1");
    }
    fallback.focus();
  }

  private dirtyKeys(): string[] {
    return [...this.dirty];
  }

  private loadTarget(): void {
    const values = this.target.values;
    const original = this.target.originalValues ?? values;
    const kind = this.target.kind === "unknown" ? rawKind(original) : this.target.kind;
    const known = safeKnownFields(propertyFieldsFor(kind, this.options.vocabulary ?? defaultVocabulary()), original, this.target.unsupportedProperties ?? []);
    const knownKeys = new Set(known.map((field) => field.key));
    const unknown = unknownPropertyFields(original, knownKeys);
    this.unknownKeys = unknown.map((field) => field.key);
    this.fields = [...known, ...unknown];
    this.original = Object.fromEntries(this.fields.map((field) => [field.key, displayValue(field, values[field.key])]));
    this.drafts = { ...this.original };
    this.dirty.clear();
    this.render();
  }

  private render() {
    const { contentEl, titleEl } = this;
    contentEl.empty();

    titleEl.setText(this.options.title ?? `属性 · ${this.target.title}`);
    contentEl.createEl("p", {
      cls: "moxu-modal-note",
      text: "只用中文界面修改你需要的项；保存时仅写入本次改动。未识别的旧字段会保留英文键名，复杂结构只读。正文不会被改写。",
    });

    if (this.recovered?.dirty.length) {
      const recovery = contentEl.createDiv({ cls: "moxu-draft-recovery", attr: { role: "status" } });
      recovery.createEl("strong", { text: "已恢复上次未保存的输入" });
      recovery.createEl("p", { text: "这些内容只暂存在当前 Obsidian 会话，尚未写入笔记。确认后再保存；放弃可清除这份恢复草稿。" });
      recovery.createEl("button", {
        cls: "moxu-button",
        text: "清除恢复草稿",
      }).addEventListener("click", () => {
        draftRecovery.delete(this.target.path);
        this.recovered = undefined;
        this.dirty.clear();
        this.loadTarget();
      });
    }

    if (this.conflict) {
      const box = contentEl.createDiv({ cls: "moxu-save-conflict", attr: { role: "alert" } });
      box.createEl("strong", { text: "笔记已被其他操作修改，本次没有写入。" });
      box.createEl("p", { text: "表单内容仍完整保留。可先复制本次草稿，再载入磁盘上的最新版本；不要用旧表单覆盖新内容。" });
      const draftText = JSON.stringify(this.drafts, null, 2);
      const textarea = box.createEl("textarea", {
        cls: "moxu-textarea moxu-conflict-draft",
        attr: { "aria-label": "未保存的属性草稿", readonly: "true", rows: "6" },
      });
      textarea.value = draftText;
      const actions = box.createDiv({ cls: "moxu-inline-actions" });
      actions.createEl("button", { text: "复制当前草稿" }).addEventListener("click", () => void copyTextToClipboard(draftText).catch(() => undefined));
      if (this.options.reloadTarget) {
        actions.createEl("button", { text: "放弃草稿并载入最新内容" }).addEventListener("click", () => void this.reloadLatest());
      }
    }

    const groups: Array<PropertyField["group"]> = ["basic", "planning", "actual", "advanced"];
    for (const group of groups) {
      const fields = this.fields.filter((field) => field.group === group);
      if (!fields.length) continue;
      if (group === "advanced") {
        const toggle = contentEl.createEl("button", {
          cls: "moxu-link moxu-advanced-toggle",
          text: `${this.showAdvanced ? "收起" : "展开"}高级与旧字段（${fields.length}）`,
        });
        toggle.addEventListener("click", () => { this.showAdvanced = !this.showAdvanced; this.render(); });
        if (!this.showAdvanced) continue;
      } else {
        contentEl.createEl("h3", { cls: "moxu-property-group", text: propertyGroupLabel(group) });
      }
      for (const field of fields) this.renderField(contentEl, field);
      if (group === "advanced" && this.showAdvanced && this.unknownKeys.length && this.options.onRemoveUnknown) {
        const row = contentEl.createDiv({ cls: "moxu-inline-actions moxu-unknown-actions" });
        const button = row.createEl("button", {
          cls: "moxu-button",
          text: `移除未知字段（${this.unknownKeys.length}）…`,
        });
        button.addEventListener("click", () => {
          new ConfirmModal(
            this.app,
            "移除未知旧字段",
            `将删除 ${this.unknownKeys.length} 个顶层属性：${this.unknownKeys.join("、")}。这是独立操作，不影响正文，也不会自动删除其它插件字段。`,
            "确认移除",
            async () => {
              await this.options.onRemoveUnknown?.(this.target.path, this.unknownKeys, {
                mtime: this.target.mtime,
                contentSha256: this.target.contentSha256,
                metadataSha256: this.target.metadataSha256,
              });
              new Notice("已移除未知字段；请刷新后核对。", 5000);
              this.close();
            },
          ).open();
        });
      }
    }

    const buttons = contentEl.createDiv({ cls: "modal-button-container moxu-property-actions" });
    if (this.options.onOpenNote) {
      const open = buttons.createEl("button", { text: "打开原笔记" });
      open.addEventListener("click", () => void this.options.onOpenNote?.(this.target.path));
    }
    buttons.createEl("button", { text: "取消" }).addEventListener("click", () => requestModalClose(this));
    if (this.options.onWrite) {
      const write = buttons.createEl("button", { text: this.options.writeLabel ?? "保存并开始写作" });
      write.addEventListener("click", () => void this.save(true));
    }
    // V050-10：无改动时禁用保存，仅在有改动时启用并显示改动数量。
    this.saveButton = buttons.createEl("button", {
      cls: "mod-cta",
      text: `${this.options.saveLabel ?? "保存修改"}${this.dirty.size ? `（${this.dirty.size}）` : ""}`,
    });
    this.saveButton.disabled = this.dirty.size === 0;
    this.saveButton.addEventListener("click", () => void this.save());
    if (!this.options.focusKey && !this.defaultFocusScheduled) {
      this.defaultFocusScheduled = true;
      for (const delay of [0, 30, 120]) {
        window.setTimeout(() => {
          if (this.closed || this.userFocusIntent || this.options.focusKey) return;
          const modals = document.querySelectorAll<HTMLElement>(".modal-container .modal");
          if (modals.length && modals[modals.length - 1] !== this.modalEl) return;
          const preferred = this.contentEl.querySelector<HTMLElement>(
            "input:not([disabled]):not([type='hidden']), textarea:not([disabled]), select:not([disabled])",
          );
          const target = preferred ?? this.contentEl;
          if (target === this.contentEl && !target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
          target.focus({ preventScroll: true });
        }, delay);
      }
    }
  }

  private isFieldChanged(field: PropertyField): boolean {
    return !propertyDraftEqual(field, this.drafts[field.key], this.original[field.key]);
  }

  private reconcileDirty(): void {
    const next = new Set<string>();
    for (const field of this.fields) {
      if (this.isFieldChanged(field)) next.add(field.key);
    }
    this.dirty = next;
    this.updateSaveButton();
  }

  private markDirty(field: PropertyField) {
    if (this.isFieldChanged(field)) this.dirty.add(field.key);
    else this.dirty.delete(field.key);
    this.updateSaveButton();
  }

  private updateSaveButton(): void {
    if (!this.saveButton) return;
    const count = this.dirty.size;
    this.saveButton.setText(`${this.options.saveLabel ?? "保存修改"}${count ? `（${count}）` : ""}`);
    this.saveButton.disabled = count === 0 || this.saving;
  }

  private renderField(container: HTMLElement, field: PropertyField) {
    const setting = new Setting(container)
      .setName(field.label)
      .setDesc(field.help ?? "");
    setting.settingEl.addClass("moxu-property-field");
    setting.settingEl.dataset.propertyKey = field.key;
    if (field.advanced) setting.settingEl.addClass("moxu-property-old");
    setting.controlEl.setAttribute("aria-label", field.label);
    if (field.control === "readonly") {
      setting.addText((text) => {
        text.setValue(this.formatReadonly(this.drafts[field.key]));
        text.inputEl.disabled = true;
        text.inputEl.setAttribute("aria-label", field.label);
        if (field.key === this.options.focusKey) this.focusPropertyField(field, setting.settingEl);
      });
      return;
    }
    if (field.control === "select") {
      const current = scalarString(this.drafts[field.key]);
      const options = ensureCurrentOption(field.options ?? [], current);
      let select: HTMLSelectElement;
      setting.addDropdown((dropdown) => {
        select = dropdown.selectEl;
        if (!options.some((option) => option.value === "")) dropdown.addOption("", "未设置 / 留空");
        for (const option of options) dropdown.addOption(option.value, option.label);
        dropdown.setValue(current ?? "");
        dropdown.selectEl.setAttribute("aria-label", field.label);
        dropdown.onChange((value) => {
          this.drafts[field.key] = value;
          this.markDirty(field);
        });
      });
      select!.addClass("moxu-property-select");
      if (field.allowCustom) this.addCustomToggle(setting, field);
      if (field.key === this.options.focusKey) this.focusPropertyField(field, setting.settingEl, select!);
      return;
    }
    if (field.control === "relation" || field.control === "relation-list" || field.control === "list") {
      const input = this.renderList(setting, field);
      if (field.key === this.options.focusKey) this.focusPropertyField(field, setting.settingEl, input);
      return;
    }
    if (field.control === "folder") {
      setting.addText((text) => {
        text.setPlaceholder(field.placeholder ?? "");
        text.setValue(String(this.drafts[field.key] ?? ""));
        text.onChange((value) => { this.drafts[field.key] = value; this.markDirty(field); });
        text.inputEl.setAttribute("aria-label", field.label);
        if (field.key === this.options.focusKey) this.focusPropertyField(field, setting.settingEl, text.inputEl);
      });
      if (this.options.folders?.length) {
        const datalistId = `moxu-folders-${field.key}`;
        const list = container.createEl("datalist", { attr: { id: datalistId } });
        for (const folder of this.options.folders) list.createEl("option", { value: folder.value, text: folder.label });
        setting.controlEl.querySelector("input")?.setAttribute("list", datalistId);
      }
      return;
    }
    if (field.control === "date") {
      setting.addText((text) => {
        text.inputEl.type = "date";
        text.setValue(String(this.drafts[field.key] ?? "").slice(0, 10));
        text.inputEl.setAttribute("aria-label", field.label);
        text.onChange((value) => { this.drafts[field.key] = value; this.markDirty(field); });
        if (field.key === this.options.focusKey) this.focusPropertyField(field, setting.settingEl, text.inputEl);
      });
      return;
    }
    if (field.control === "number") {
      setting.addText((text) => {
        text.inputEl.type = "text";
        text.inputEl.inputMode = "numeric";
        text.setValue(String(this.drafts[field.key] ?? ""));
        text.inputEl.setAttribute("aria-label", field.label);
        text.onChange((value) => { this.drafts[field.key] = value; this.markDirty(field); });
        if (field.key === this.options.focusKey) this.focusPropertyField(field, setting.settingEl, text.inputEl);
      });
      if (field.key === "order" && this.options.suggestOrder) {
        const suggested = this.options.suggestOrder(this.target);
        if (suggested !== undefined) {
          setting.addExtraButton((button) => button.setIcon("list-ordered").setTooltip(`按当前列表填入 ${suggested}`).onClick(() => {
            this.drafts[field.key] = String(suggested);
            this.markDirty(field);
            this.render();
          }));
        }
      }
      return;
    }
    if (field.control === "boolean") {
      setting.addToggle((toggle) => {
        toggle.setValue(this.drafts[field.key] === true);
        toggle.onChange((value) => { this.drafts[field.key] = value; this.markDirty(field); });
        if (field.key === this.options.focusKey) this.focusPropertyField(field, setting.settingEl, toggle.toggleEl);
      });
      return;
    }
    if (field.control === "textarea") {
      setting.addTextArea((text) => {
        text.inputEl.rows = field.rows ?? 3;
        text.inputEl.addClass("moxu-textarea");
        text.inputEl.setAttribute("aria-label", field.label);
        text.setValue(String(this.drafts[field.key] ?? ""));
        text.onChange((value) => { this.drafts[field.key] = value; this.markDirty(field); });
        if (field.key === this.options.focusKey) this.focusPropertyField(field, setting.settingEl, text.inputEl);
      });
      return;
    }
    setting.addText((text) => {
      text.setPlaceholder(field.placeholder ?? "");
      text.setValue(String(this.drafts[field.key] ?? ""));
      text.inputEl.setAttribute("aria-label", field.label);
      text.onChange((value) => { this.drafts[field.key] = value; this.markDirty(field); });
      if (field.key === this.options.focusKey) this.focusPropertyField(field, setting.settingEl, text.inputEl);
    });
  }

  /**
   * V047-D04：字段入口聚焦实际可编辑控件；只读/复杂结构没有可用输入时，
   * 焦点落到字段容器并显示可见焦点环。延迟到 Obsidian 自身打开聚焦之后执行。
   */
  private focusPropertyField(field: PropertyField, row: HTMLElement, preferred?: HTMLElement): void {
    if (field.key !== this.options.focusKey) return;
    const apply = () => {
      if (this.closed || !row.isConnected) return;
      // 用户已主动点击/按键切换焦点后，后续宿主复核不能把焦点抢回入口字段。
      if (this.userFocusIntent) return;
      row.scrollIntoView({ block: "center" });
      const focusable = preferred && !("disabled" in preferred && (preferred as HTMLInputElement).disabled)
        ? preferred
        : row.querySelector<HTMLElement>(
          "input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex='-1'])",
        );
      const target = focusable ?? row;
      if (target === row && !row.hasAttribute("tabindex")) row.setAttribute("tabindex", "-1");
      row.classList.toggle("moxu-property-field-focus", target === row);
      target.focus({ preventScroll: true });
      if (target instanceof HTMLInputElement && ["text", "search", "url"].includes(target.type)) {
        const end = target.value.length;
        try { target.setSelectionRange(end, end); } catch { /* 非文本输入不支持 selectionRange。 */ }
      }
    };
    for (const delay of [0, 30, 120, 300, 800]) setTimeout(apply, delay);
  }

  private addCustomToggle(setting: Setting, field: PropertyField) {
    setting.addExtraButton((button) => {
      button.setIcon("pencil").setTooltip("使用其他旧值或自定义值");
      button.onClick(() => {
        const current = String(this.drafts[field.key] ?? "");
        new TextPromptModal(this.app, "自定义选项", "保存的原始值（旧英文值也可保留）", current, async (next) => {
          this.drafts[field.key] = next;
          this.markDirty(field);
          this.render();
        }).open();
      });
    });
  }

  private removedRelations = new Map<string, EditableRelationItem[]>();

  private renderList(setting: Setting, field: PropertyField): HTMLInputElement {
    const values: unknown[] = field.control === "relation-list" && Array.isArray(this.drafts[field.key])
      ? [...this.drafts[field.key] as unknown[]]
      : normalizeStringList(this.drafts[field.key]);
    this.drafts[field.key] = values;
    const wrap = setting.controlEl.createDiv({ cls: "moxu-value-editor" });
    const candidates = this.options.candidates?.(field) ?? [];
    const chips = wrap.createDiv({ cls: "moxu-value-chips" });
    const drawChips = () => {
      chips.empty();
      values.forEach((value, index) => {
        const chip = chips.createSpan({ cls: "moxu-value-chip" });
        const editable = value as EditableRelationItem;
        const linkText = typeof value === "object" && value !== null
          ? editable.value ?? editable.resolved ?? editable.raw
          : value;
        const linkKey = propertyLinkKey(linkText);
        const base = linkKey.split("/").pop();
        const sameBasename = values.filter((item) => {
          const candidate = item as EditableRelationItem;
          return propertyLinkKey(typeof item === "object" && item !== null ? candidate.value ?? candidate.resolved ?? candidate.raw : item).split("/").pop() === base;
        }).length > 1;
        const directory = linkKey.split("/").slice(0, -1).join("/");
        const anchor = typeof value === "object" && value !== null && editable.raw.includes("#")
          ? ` · ${editable.raw.split("#")[1]?.split("|")[0]?.replace(/\]\]$/, "") ?? ""}`
          : "";
        const label = field.control === "relation" || field.control === "relation-list"
          ? `${base}${anchor}${sameBasename && directory ? ` · ${directory}` : ""}`
          : String(value);
        chip.createSpan({ text: label });
        const remove = chip.createEl("button", { text: "×", attr: { "aria-label": `移除 ${label}` } });
        remove.addEventListener("click", () => {
          values.splice(index, 1);
          this.markDirty(field);
          drawChips();
        });
      });
      if (!values.length) chips.createSpan({ cls: "moxu-muted", text: "尚未添加" });
    };
    drawChips();

    if (field.control === "relation-list" && candidates.length) {
      const picker = wrap.createDiv({ cls: "moxu-multi-picker" });
      const filter = picker.createEl("input", {
        cls: "moxu-input moxu-multi-filter",
        attr: { type: "search", placeholder: "筛选现有笔记；也可以在下方直接输入新名称", "aria-label": `筛选${field.label}` },
      });
      const options = picker.createDiv({ cls: "moxu-multi-options" });
      const drawOptions = () => {
        options.empty();
        const query = filter.value.trim().toLocaleLowerCase();
        for (const candidate of candidates) {
          if (query && !candidate.label.toLocaleLowerCase().includes(query)) continue;
          const checked = candidateSelected(values, candidate, candidates);
          const label = options.createEl("label", { cls: "moxu-multi-option" });
          const checkbox = label.createEl("input", { attr: { type: "checkbox" } });
          checkbox.checked = checked;
          checkbox.addEventListener("change", () => {
            const removalKey = `${field.key}:${candidate.value}`;
            if (checkbox.checked) {
              const restore = this.removedRelations.get(removalKey) ?? [];
              if (restore.length) values.push(...restore.splice(0));
              else if (!candidateSelected(values, candidate, candidates)) values.push(candidate.value);
              this.removedRelations.delete(removalKey);
            } else {
              const removed = values.filter((item) => candidateSelected([item], candidate, candidates));
              if (removed.length) {
                this.removedRelations.set(removalKey, removed as EditableRelationItem[]);
                const remaining = values.filter((item) => !candidateSelected([item], candidate, candidates));
                values.splice(0, values.length, ...remaining);
              }
            }
            this.markDirty(field);
            drawChips();
          });
          label.createSpan({ text: candidate.label });
          if (candidate.hint) label.createSpan({ cls: "moxu-muted", text: candidate.hint.slice(0, 60) });
        }
        if (!options.children.length) options.createSpan({ cls: "moxu-muted", text: "没有匹配的现有笔记；可在下方输入新名称。" });
      };
      filter.addEventListener("input", drawOptions);
      drawOptions();
    }

    const inputRow = wrap.createDiv({ cls: "moxu-value-add" });
    const input = inputRow.createEl("input", {
      cls: "moxu-input",
      attr: {
        type: "text",
        "aria-label": `添加${field.label}`,
        placeholder: field.relation ? "搜索或输入名称后回车" : "输入一项后回车",
        list: `moxu-candidates-${field.key}`,
      },
    });
    const datalist = inputRow.createEl("datalist", { attr: { id: `moxu-candidates-${field.key}` } });
    for (const candidate of candidates) {
      const sameLabel = candidates.filter((item) => item.label === candidate.label).length > 1;
      const directory = candidate.value.split("/").slice(0, -1).join("/");
      datalist.createEl("option", { value: candidate.value, text: sameLabel && directory ? `${candidate.label} · ${directory}` : candidate.label });
    }
    const add = () => {
      const raw = input.value.trim();
      if (!raw) return;
      const items = field.control === "list"
        ? raw.split(/[,，、;；]/).map((item) => item.trim()).filter(Boolean)
        : [raw];
      for (const item of items) {
        const value = field.relation ? item.replace(/^\[\[|\]\]$/g, "") : item;
        if (field.control === "relation") values.splice(0, values.length, value);
        else if (!values.some((existing) => field.relation
          ? relationInputKey(typeof existing === "object" && existing !== null ? (existing as EditableRelationItem).raw ?? (existing as EditableRelationItem).value : existing) === relationInputKey(value)
          : existing === value)) values.push(value);
      }
      input.value = "";
      this.markDirty(field);
      drawChips();
    };
    input.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      if (event.key === "Enter") { event.preventDefault(); add(); }
    });
    inputRow.createEl("button", { cls: "moxu-button", text: "添加" }).addEventListener("click", add);
    if (candidates.length) {
      const select = inputRow.createEl("select", { attr: { "aria-label": `从现有${field.label}选择` } });
      select.createEl("option", { text: "从现有笔记选择…", value: "" });
      for (const candidate of candidates) {
        const sameLabel = candidates.filter((item) => item.label === candidate.label).length > 1;
        const directory = candidate.value.split("/").slice(0, -1).join("/");
        select.createEl("option", { text: sameLabel && directory ? `${candidate.label} · ${directory}` : candidate.label, value: candidate.value });
      }
      select.addEventListener("change", () => {
        if (!select.value) return;
        input.value = select.value;
        add();
        select.value = "";
      });
    }
    return input;
  }

  private formatReadonly(value: unknown): string {
    if (value === null || value === undefined || value === "") return "未设置";
    if (typeof value === "object") return "复杂结构（只读）";
    return String(value);
  }

  private async reloadLatest(): Promise<void> {
    if (!this.options.reloadTarget || this.saving) return;
    try {
      const latest = await this.options.reloadTarget();
      if (!latest) throw new Error("重新读取失败：找不到这篇笔记。");
      this.target = latest;
      this.conflict = undefined;
      this.dirty.clear();
      discardPropertyDraft(this.target.path);
      this.recovered = undefined;
      this.loadTarget();
      this.render();
      new Notice("已载入最新内容；未保存的旧草稿已按你的选择放弃。", 7000);
    } catch (error) {
      new Notice(error instanceof Error ? error.message : String(error), 10000);
    }
  }

  private async save(startWriting = false) {
    if (this.saving) return;
    if (!this.dirty.size) { new Notice("没有修改，未写入文件。"); this.close(); return; }
    const values = changedPropertyValues(this.fields, this.drafts, this.dirty, this.target.relationOrigins);
    if (!Object.keys(values).length) { new Notice("没有可保存的修改。"); return; }

    this.saving = true;
    if (this.saveButton) this.saveButton.disabled = true;
    try {
      await this.options.onSave(this.target.path, values, {
        mtime: this.target.mtime,
        contentSha256: this.target.contentSha256,
        metadataSha256: this.target.metadataSha256,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.conflict = isConcurrentModificationMessage(message) ? message : undefined;
      new Notice(message, 10000);
      this.saving = false;
      this.updateSaveButton();
      if (this.conflict) this.render();
      return;
    }

    // The property write has landed. A later snapshot refresh failure must
    // not leave the impression that saving failed or invite a duplicate write.
    this.dirty.clear();
    draftRecovery.delete(this.target.path);
    this.saving = false;
    this.close();
    try {
      await this.options.onAfterSave?.();
      if (startWriting) await this.options.onWrite?.();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      new Notice(`属性已保存，但界面刷新失败：${message}`, 10000);
    }
  }
}
