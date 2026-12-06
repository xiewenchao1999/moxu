import { App, Modal, Notice, Setting } from "obsidian";
import type { ArcRecord, ChapterRecord, EntityRecord } from "../domain/types";
import { ConfirmModal, TextPromptModal } from "./modals";

function unsupportedKeys(record: { unsupportedProperties?: string[] }, keys: string[]): string[] {
  const watched = new Set(keys);
  return (record.unsupportedProperties ?? []).filter((key) => watched.has(key));
}

function warnUnsupported(container: HTMLElement, keys: string[]): boolean {
  if (!keys.length) return false;
  container.createEl("p", {
    cls: "moxu-soft-warning",
    text: `这些属性包含数组或对象：${keys.join("、")}。为避免删除旧内容，保存已禁用；请先在 Obsidian 属性面板将它们整理为文本。`,
  });
  return true;
}

export class ChapterOutlineModal extends Modal {
  private values: Record<string, string>;
  constructor(
    app: App,
    private chapter: ChapterRecord,
    private arcs: ArcRecord[],
    private onSave: (values: Record<string, unknown>) => Promise<void>,
    private onWrite: () => Promise<void>,
    private focusKey?: string,
  ) {
    super(app);
    this.values = {
      outline: chapter.outline ?? "",
      goal: chapter.goal ?? "",
      conflict: chapter.conflict ?? "",
      outcome: chapter.outcome ?? "",
      hook: chapter.hook ?? "",
      information: chapter.information ?? "",
      summary: chapter.summary ?? "",
    };
  }

  override onOpen() {
    const { contentEl, titleEl } = this;
    titleEl.setText(`章纲 · ${this.chapter.title}`);
    contentEl.createEl("p", { cls: "moxu-modal-note", text: "outline 是计划，summary 是写完后的实际摘要。只有主动保存才修改 YAML，正文不会被覆盖。" });
    const blocked = warnUnsupported(contentEl, unsupportedKeys(this.chapter, [...Object.keys(this.values), "arc", "status"]));
    const fields: { key: string; name: string; desc: string; rows: number }[] = [
      { key: "outline", name: "本章大纲", desc: "按发生顺序写几个关键转折；可以只写一句", rows: 4 },
      { key: "goal", name: "具体目标", desc: "视角人物此刻想完成什么", rows: 2 },
      { key: "conflict", name: "阻力", desc: "什么使目标变难；不是强制冲突公式", rows: 2 },
      { key: "outcome", name: "结果与代价", desc: "实际计划中的结果；写完后可在摘要里修正", rows: 2 },
      { key: "information", name: "信息变化", desc: "谁知道了什么、误判了什么、读者知道了什么", rows: 2 },
      { key: "hook", name: "章末牵引", desc: "留下的具体问题或下一章动力", rows: 2 },
      { key: "summary", name: "成稿后的实际摘要", desc: "与计划分开；供下一章回顾", rows: 3 },
    ];
    const inputs: HTMLTextAreaElement[] = [];
    for (const field of fields) {
      new Setting(contentEl).setName(field.name).setDesc(field.desc).addTextArea((text) => {
        text.inputEl.rows = field.rows;
        text.inputEl.addClass("moxu-textarea");
        text.setValue(this.values[field.key]);
        text.onChange((value) => { this.values[field.key] = value; });
        if (field.key === this.focusKey) inputs.push(text.inputEl);
      });
    }
    setTimeout(() => inputs[0]?.focus(), 40);
    new Setting(contentEl).setName("所属卷/弧").setDesc("也可直接在原生属性面板设置 arc 为 [[卷名]]。");
    const arcSetting = new Setting(contentEl);
    const select = arcSetting.controlEl.createEl("select", { attr: { "aria-label": "所属卷" } });
    select.createEl("option", { text: "未分卷", value: "" });
    if (this.chapter.arc?.startsWith("missing:")) {
      select.createEl("option", { text: `${this.chapter.arc.slice(8)}（未找到）`, value: this.chapter.arc, attr: { selected: "" } });
    }
    for (const arc of this.arcs) select.createEl("option", { text: arc.title, value: arc.path, attr: this.chapter.arc === arc.path ? { selected: "" } : {} });
    let arcPath = this.chapter.arc ?? "";
    select.addEventListener("change", () => { arcPath = select.value; });

    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: "取消" }).addEventListener("click", () => this.close());
    const write = buttons.createEl("button", { text: "保存并开始写作", attr: blocked ? { disabled: "" } : {} });
    write.addEventListener("click", async () => {
      write.disabled = true;
      try {
        await this.save(arcPath);
        this.close();
        await this.onWrite();
      } catch (error) { this.showError(error, write); }
    });
    const save = buttons.createEl("button", { cls: "mod-cta", text: "保存章纲", attr: blocked ? { disabled: "" } : {} });
    save.addEventListener("click", async () => {
      save.disabled = true;
      try { await this.save(arcPath); this.close(); }
      catch (error) { this.showError(error, save); }
    });
  }

  private async save(arcPath: string) {
    const values: Record<string, unknown> = Object.fromEntries(Object.entries(this.values).map(([key, value]) => [key, value.trim() || null]));
    values.arc = arcPath.startsWith("missing:")
      ? `[[${arcPath.slice(8)}]]`
      : arcPath ? `[[${this.app.vault.getFileByPath(arcPath)?.basename ?? arcPath}]]` : null;
    if (!this.chapter.summary && (this.chapter.wordCount ?? 0) === 0 && this.chapter.status !== "outlined") values.status = "outlined";
    await this.onSave(values);
  }

  private showError(error: unknown, button: HTMLButtonElement) {
    new Notice(error instanceof Error ? error.message : String(error), 9000);
    button.disabled = false;
  }
}

export class EntityEditorModal extends Modal {
  private values: Record<string, string>;
  constructor(app: App, private entity: EntityRecord, private onSave: (values: Record<string, unknown>) => Promise<void>) {
    super(app);
    const values: Record<string, string> = {
      summary: entity.summary ?? "", state: entity.state ?? "",
    };
    if (entity.kind === "character") {
      Object.assign(values, {
        desire: entity.desire ?? "", fear: entity.fear ?? "", flaw: entity.flaw ?? "",
        boundary: entity.boundary ?? "", voice: entity.voice ?? "",
      });
    } else if (entity.kind !== "background" && entity.kind !== "location" && entity.kind !== "entity") {
      Object.assign(values, {
        rule: entity.rule ?? "", cost: entity.cost ?? "", limit: entity.limit ?? "",
      });
    }
    this.values = values;
  }

  override onOpen() {
    const { contentEl, titleEl } = this;
    const isCharacter = this.entity.kind === "character";
    titleEl.setText(isCharacter ? `人物卡 · ${this.entity.title}` : `设定 · ${this.entity.title}`);
    contentEl.createEl("p", { cls: "moxu-modal-note", text: "只填写对当前故事有用的部分。保存到原生属性；完整背景、关系和例子继续写在笔记正文。" });
    const blocked = warnUnsupported(contentEl, unsupportedKeys(this.entity, Object.keys(this.values)));
    const fields = isCharacter ? [
      ["summary", "一句话定位", "他/她在故事中的作用"],
      ["desire", "外在欲望", "此刻想得到什么、完成什么"],
      ["fear", "恐惧", "害怕失去什么或被看穿什么"],
      ["flaw", "误判/缺陷", "会因此做出什么错误选择"],
      ["boundary", "不可越过的边界", "什么事绝不会做；若剧情要打破，需明确改人物或改情节"],
      ["voice", "语言指纹", "句长、回避词、口头禅、愤怒时的变化"],
      ["state", "当前状态", "身体、已知信息、关系、携带物；随正文更新"],
    ] as const : this.entity.kind === "background" ? [
      ["summary", "背景提要", "只写会影响当前人物选择或冲突的部分"],
      ["state", "当前局势", "此刻的权力、局势、已知历史或正在发生的变化"],
    ] as const : this.entity.kind === "location" || this.entity.kind === "entity" ? [
      ["summary", "一句话说明", "它与当前核心冲突有什么关系"],
      ["state", "当前状态", "现在由谁掌握、是否发生变化"],
    ] as const : [
      ["summary", "一句话说明", "它与当前核心冲突有什么关系"],
      ["rule", "核心规则", "能做什么、如何运作"],
      ["limit", "边界/限制", "不能做什么、在什么条件下失效"],
      ["cost", "使用代价", "违背或使用它会失去什么；没有代价也可留空"],
      ["state", "当前状态", "现在由谁掌握、是否生效、发生了什么变化"],
    ] as const;
    for (const [key, name, desc] of fields) {
      new Setting(contentEl).setName(name).setDesc(desc).addTextArea((text) => {
        text.inputEl.rows = key === "summary" || key === "state" ? 3 : 2;
        text.inputEl.addClass("moxu-textarea");
        text.setValue(this.values[key]);
        text.onChange((value) => { this.values[key] = value; });
      });
    }
    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: "取消" }).addEventListener("click", () => this.close());
    const save = buttons.createEl("button", { cls: "mod-cta", text: "保存属性", attr: blocked ? { disabled: "" } : {} });
    save.addEventListener("click", async () => {
      save.disabled = true;
      try {
        const values = Object.fromEntries(Object.entries(this.values).map(([key, value]) => [key, value.trim() || null]));
        await this.onSave(values);
        this.close();
      } catch (error) { new Notice(error instanceof Error ? error.message : String(error), 9000); save.disabled = false; }
    });
  }
}

export class ArcEditorModal extends Modal {
  private values: Record<string, string>;
  constructor(app: App, private arc: ArcRecord, private onSave: (values: Record<string, unknown>) => Promise<void>) {
    super(app);
    this.values = { goal: arc.goal ?? "", conflict: arc.conflict ?? "", outcome: arc.outcome ?? "" };
  }

  override onOpen() {
    this.titleEl.setText(`卷/弧 · ${this.arc.title}`);
    const blocked = warnUnsupported(this.contentEl, unsupportedKeys(this.arc, Object.keys(this.values)));
    const fields = [["goal", "本卷目标", "主角/核心冲突在这一段要完成什么"], ["conflict", "主要升级", "阻力如何变化、代价如何累积"], ["outcome", "卷末结果", "完成、失败或付出代价后，局面如何改变"]] as const;
    for (const [key, name, desc] of fields) {
      new Setting(this.contentEl).setName(name).setDesc(desc).addTextArea((text) => {
        text.inputEl.rows = 3;
        text.inputEl.addClass("moxu-textarea");
        text.setValue(this.values[key]);
        text.onChange((value) => { this.values[key] = value; });
      });
    }
    const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: "取消" }).addEventListener("click", () => this.close());
    const save = buttons.createEl("button", { cls: "mod-cta", text: "保存", attr: blocked ? { disabled: "" } : {} });
    save.addEventListener("click", async () => {
      save.disabled = true;
      try {
        await this.onSave(Object.fromEntries(Object.entries(this.values).map(([k, v]) => [k, v.trim() || null])));
        this.close();
      } catch (error) {
        new Notice(error instanceof Error ? error.message : String(error), 9000);
        save.disabled = false;
      }
    });
  }
}

export { ConfirmModal, TextPromptModal };
