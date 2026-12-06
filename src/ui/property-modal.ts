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
  type EditableRelationItem,
  unknownPropertyFields,
  type PropertyField,
  type PropertyKind,
} from "../domain/property-schema";
import { normalizeStringList, scalarString } from "../domain/properties";
import { TextPromptModal } from "./modals";

export interface PropertyTarget {
  path: string;
  title: string;
  kind: PropertyKind;
  mtime?: number;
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
  candidates?: (field: PropertyField) => PropertyCandidate[];
  folders?: PropertyCandidate[];
  suggestOrder?: (target: PropertyTarget) => number | undefined;
  onSave: (path: string, values: Record<string, unknown>, mtime?: number) => Promise<void>;
  onOpenNote?: (path: string) => Promise<void>;
  title?: string;
  focusKey?: string;
  onAfterSave?: () => Promise<void> | void;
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

export class PropertyCenterModal extends Modal {
  private fields: PropertyField[] = [];
  private drafts: Record<string, unknown> = {};
  private original: Record<string, unknown> = {};
  private dirty = new Set<string>();
  private target: PropertyTarget;
  private showAdvanced = false;
  private saveButton?: HTMLButtonElement;

  constructor(app: App, private options: PropertyModalOptions) {
    super(app);
    this.target = options.target;
  }

  override onOpen() {
    this.modalEl.addClass("moxu-property-modal");
    const values = this.target.values;
    const original = this.target.originalValues ?? values;
    const kind = this.target.kind === "unknown" ? rawKind(original) : this.target.kind;
    const known = safeKnownFields(propertyFieldsFor(kind), original, this.target.unsupportedProperties ?? []);
    const knownKeys = new Set(known.map((field) => field.key));
    const unknown = unknownPropertyFields(original, knownKeys);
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
    }

    const buttons = contentEl.createDiv({ cls: "modal-button-container moxu-property-actions" });
    if (this.options.onOpenNote) {
      const open = buttons.createEl("button", { text: "打开原笔记" });
      open.addEventListener("click", () => void this.options.onOpenNote?.(this.target.path));
    }
    buttons.createEl("button", { text: "取消" }).addEventListener("click", () => this.close());
    if (this.options.onWrite) {
      const write = buttons.createEl("button", { text: this.options.writeLabel ?? "保存并开始写作" });
      write.addEventListener("click", () => void this.save(true));
    }
    this.saveButton = buttons.createEl("button", {
      cls: "mod-cta",
      text: `${this.options.saveLabel ?? "保存修改"}${this.dirty.size ? `（${this.dirty.size}）` : ""}`,
    });
    this.saveButton.addEventListener("click", () => void this.save());
  }

  private markDirty(field: PropertyField) {
    this.dirty.add(field.key);
    this.saveButton?.setText(`保存修改${this.dirty.size ? `（${this.dirty.size}）` : ""}`);
  }

  private renderField(container: HTMLElement, field: PropertyField) {
    const setting = new Setting(container)
      .setName(field.label)
      .setDesc(field.help ?? "");
    setting.settingEl.addClass("moxu-property-field");
    if (field.advanced) setting.settingEl.addClass("moxu-property-old");
    setting.controlEl.setAttribute("aria-label", field.label);
    if (field.control === "readonly") {
      setting.addText((text) => {
        text.setValue(this.formatReadonly(this.drafts[field.key]));
        text.inputEl.disabled = true;
        text.inputEl.setAttribute("aria-label", field.label);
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
      return;
    }
    if (field.control === "relation" || field.control === "relation-list" || field.control === "list") {
      this.renderList(setting, field);
      return;
    }
    if (field.control === "folder") {
      setting.addText((text) => {
        text.setPlaceholder(field.placeholder ?? "");
        text.setValue(String(this.drafts[field.key] ?? ""));
        text.onChange((value) => { this.drafts[field.key] = value; this.markDirty(field); });
        text.inputEl.setAttribute("aria-label", field.label);
      });
      if (this.options.folders?.length) {
        const datalistId = `moxu-folders-${field.key}`;
        const list = container.createEl("datalist", { attr: { id: datalistId } });
        for (const folder of this.options.folders) list.createEl("option", { value: folder.value, text: folder.label });
        setting.controlEl.querySelector("input")?.setAttribute("list", datalistId);
      }
      return;
    }
    if (field.control === "number") {
      setting.addText((text) => {
        text.inputEl.type = "text";
        text.inputEl.inputMode = "numeric";
        text.setValue(String(this.drafts[field.key] ?? ""));
        text.inputEl.setAttribute("aria-label", field.label);
        text.onChange((value) => { this.drafts[field.key] = value; this.markDirty(field); });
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
        if (field.key === this.options.focusKey) setTimeout(() => text.inputEl.focus(), 30);
      });
      return;
    }
    setting.addText((text) => {
      text.setPlaceholder(field.placeholder ?? "");
      text.setValue(String(this.drafts[field.key] ?? ""));
      text.inputEl.setAttribute("aria-label", field.label);
      text.onChange((value) => { this.drafts[field.key] = value; this.markDirty(field); });
    });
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

  private renderList(setting: Setting, field: PropertyField) {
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
  }

  private formatReadonly(value: unknown): string {
    if (value === null || value === undefined || value === "") return "未设置";
    if (typeof value === "object") return "复杂结构（只读）";
    return String(value);
  }

  private async save(startWriting = false) {
    if (!this.dirty.size) { new Notice("没有修改，未写入文件。"); this.close(); return; }
    try {
      const values = changedPropertyValues(this.fields, this.drafts, this.dirty, this.target.relationOrigins);
      if (!Object.keys(values).length) { new Notice("没有可保存的修改。"); return; }
      this.saveButton!.disabled = true;
      await this.options.onSave(this.target.path, values, this.target.mtime);
      await this.options.onAfterSave?.();
      this.close();
      if (startWriting) await this.options.onWrite?.();
    } catch (error) {
      new Notice(error instanceof Error ? error.message : String(error), 10000);
      this.saveButton!.disabled = false;
    }
  }
}
