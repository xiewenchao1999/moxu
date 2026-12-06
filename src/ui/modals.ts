import { App, FuzzySuggestModal, Modal, Notice, Setting, TFile } from "obsidian";
import type { ChapterRecord, ForeshadowRecord } from "../domain/types";
import type { NovelRepository } from "../vault/repository";

export class TextPromptModal extends Modal {
  private value: string;
  constructor(
    app: App,
    private title: string,
    private label: string,
    initial: string,
    private onSubmit: (value: string) => Promise<void> | void,
    private multiline = false,
  ) {
    super(app);
    this.value = initial;
  }

  override onOpen() {
    const { contentEl, titleEl } = this;
    titleEl.setText(this.title);
    contentEl.createEl("label", { cls: "moxu-field-label", text: this.label });
    let input: HTMLInputElement | HTMLTextAreaElement;
    if (this.multiline) {
      input = contentEl.createEl("textarea", { cls: "moxu-textarea", attr: { rows: "4" } });
      input.value = this.value;
    } else {
      input = contentEl.createEl("input", { cls: "moxu-input", attr: { type: "text" } });
      input.value = this.value;
    }
    input.addEventListener("input", () => { this.value = input.value; });
    input.addEventListener("keydown", (event) => {
      const keyEvent = event as KeyboardEvent;
      if (keyEvent.key === "Enter" && (!this.multiline || (keyEvent.metaKey || keyEvent.ctrlKey))) {
        event.preventDefault();
        void submitAction();
      }
    });
    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    const cancel = buttons.createEl("button", { text: "取消" });
    cancel.addEventListener("click", () => this.close());
    const submit = buttons.createEl("button", { cls: "mod-cta", text: "保存" });
    const submitAction = async () => {
      if (!this.value.trim()) { new Notice("内容不能为空"); return; }
      submit.disabled = true;
      try {
        await this.onSubmit(this.value.trim());
        this.close();
      } catch (error) {
        new Notice(error instanceof Error ? error.message : String(error), 8000);
        submit.disabled = false;
      }
    };
    submit.addEventListener("click", () => void submitAction());
    setTimeout(() => input.focus(), 30);
  }
}

export class ProjectModal extends Modal {
  private title = "";
  private folder = "";
  private chapterFolder = "";
  constructor(app: App, private repo: NovelRepository, private mode: "new" | "adopt", private onSubmit: (title: string, folder: string, chapterFolder: string) => Promise<void>) {
    super(app);
  }

  override onOpen() {
    const { contentEl, titleEl } = this;
    titleEl.setText(this.mode === "adopt" ? "接管现有作品（默认不修改旧稿）" : "新建作品");
    contentEl.createEl("p", {
      cls: "moxu-modal-note",
      text: this.mode === "adopt"
        ? "选择作品所在文件夹和正文子文件夹。插件只新增一个作品索引；旧章节保持原样，按文件名自然排序。"
        : "作品索引、正文、人物、地点、伏笔和导出将放在同一个文件夹。",
    });

    new Setting(contentEl).setName("作品名").addText((text) => text.setPlaceholder("例如：雾港").onChange((v) => { this.title = v; }));
    new Setting(contentEl).setName("作品文件夹").setDesc("相对于 vault 根目录，例如 小说/雾港").addText((text) => text.setPlaceholder("小说/雾港").onChange((v) => {
      this.folder = v;
      if (!this.chapterFolder) this.chapterFolder = `${v}/正文`;
    }));
    new Setting(contentEl).setName("正文文件夹").setDesc("可填已有文件夹，例如 旧稿/章节；无需移动文件").addText((text) => text.setPlaceholder("小说/雾港/正文").onChange((v) => { this.chapterFolder = v; }));

    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: "取消" }).addEventListener("click", () => this.close());
    const create = buttons.createEl("button", { cls: "mod-cta", text: this.mode === "adopt" ? "只读接管" : "创建" });
    create.addEventListener("click", async () => {
      if (!this.title.trim() || !this.folder.trim() || !this.chapterFolder.trim()) {
        new Notice("请填写作品名、作品文件夹和正文文件夹");
        return;
      }
      if (this.mode === "adopt" && !this.repo.folderExists(this.chapterFolder)) {
        new Notice("正文文件夹不存在；请先确认路径。不会自动移动旧稿。", 7000);
        return;
      }
      create.disabled = true;
      try {
        await this.onSubmit(this.title.trim(), this.folder.trim().replace(/^\/+|\/+$/g, ""), this.chapterFolder.trim().replace(/^\/+|\/+$/g, ""));
        this.close();
      } catch (error) {
        new Notice(error instanceof Error ? error.message : String(error), 8000);
        create.disabled = false;
      }
    });
  }
}

export class ChapterEditorModal extends Modal {
  private values: Record<string, string>;
  constructor(
    app: App,
    private chapter: ChapterRecord,
    _repo: NovelRepository,
    private onSave: (values: Record<string, unknown>) => Promise<void>,
    focusKey?: string,
  ) {
    super(app);
    this.values = {
      summary: chapter.summary ?? "",
      goal: chapter.goal ?? "",
      conflict: chapter.conflict ?? "",
      outcome: chapter.outcome ?? "",
      hook: chapter.hook ?? "",
    };
    this.focusKey = focusKey;
  }
  private focusKey?: string;

  override onOpen() {
    const { contentEl, titleEl } = this;
    titleEl.setText(`章节卡片 · ${this.chapter.title}`);
    contentEl.createEl("p", { cls: "moxu-modal-note", text: "全部字段可选。它们写入本章 YAML，不进入小说正文，也不会被导出。" });
    const fields: { key: string; name: string; desc: string; multiline?: boolean }[] = [
      { key: "summary", name: "本章摘要", desc: "发生了什么、留下什么；供下一章快速回顾", multiline: true },
      { key: "goal", name: "具体目标", desc: "视角人物此刻想完成什么" },
      { key: "conflict", name: "阻力", desc: "什么在阻止他；不是必填的“冲突公式”", multiline: true },
      { key: "outcome", name: "结果与代价", desc: "成功、失败、yes-but，或新的麻烦", multiline: true },
      { key: "hook", name: "下一章牵引", desc: "尚未回答的具体问题", multiline: true },
    ];
    const inputs: HTMLTextAreaElement[] = [];
    for (const field of fields) {
      new Setting(contentEl).setName(field.name).setDesc(field.desc).addTextArea((text) => {
        text.inputEl.rows = field.multiline ? 3 : 2;
        text.inputEl.addClass("moxu-textarea");
        text.setValue(this.values[field.key]);
        text.onChange((v) => { this.values[field.key] = v; });
        if (field.key === this.focusKey) inputs.push(text.inputEl);
      });
    }
    new Setting(contentEl)
      .setName("视角与人物")
      .setDesc("请直接在 Obsidian 属性面板编辑 pov、characters、location；值使用 [[双链]]。本插件不会改写你的关系结构。");
    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: "取消" }).addEventListener("click", () => this.close());
    const save = buttons.createEl("button", { cls: "mod-cta", text: "保存属性" });
    save.addEventListener("click", async () => {
      save.disabled = true;
      try {
        await this.onSave(this.values);
        this.close();
      } catch (error) {
        new Notice(error instanceof Error ? error.message : String(error), 8000);
        save.disabled = false;
      }
    });
    setTimeout(() => inputs[0]?.focus(), 40);
  }
}

export class ReorderModal extends Modal {
  private ordered: ChapterRecord[];
  constructor(app: App, chapters: ChapterRecord[], private onSave: (paths: string[]) => Promise<void>) {
    super(app);
    this.ordered = [...chapters];
  }

  override onOpen() {
    const { contentEl, titleEl } = this;
    titleEl.setText("整理章节顺序");
    contentEl.createEl("p", { cls: "moxu-modal-note", text: "使用上下移动调整。确认后仅重写发生变化的 order 标量；正文和其他属性不动。文件不会被移动或改名。" });
    const list = contentEl.createDiv({ cls: "moxu-reorder-list" });
    const render = () => {
      list.empty();
      this.ordered.forEach((chapter, index) => {
        const row = list.createDiv({ cls: "moxu-reorder-row" });
        row.createSpan({ cls: "moxu-reorder-index", text: String(index + 1).padStart(2, "0") });
        row.createSpan({ text: chapter.title });
        const actions = row.createDiv({ cls: "moxu-reorder-actions" });
        const up = actions.createEl("button", { text: "上移", attr: { "aria-label": `上移 ${chapter.title}` } });
        up.disabled = index === 0;
        up.addEventListener("click", () => { [this.ordered[index - 1], this.ordered[index]] = [chapter, this.ordered[index - 1]]; render(); });
        const down = actions.createEl("button", { text: "下移", attr: { "aria-label": `下移 ${chapter.title}` } });
        down.disabled = index === this.ordered.length - 1;
        down.addEventListener("click", () => { [this.ordered[index + 1], this.ordered[index]] = [chapter, this.ordered[index + 1]]; render(); });
      });
    };
    render();
    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: "取消" }).addEventListener("click", () => this.close());
    const save = buttons.createEl("button", { cls: "mod-cta", text: "预览并写入 order" });
    save.addEventListener("click", async () => {
      save.disabled = true;
      try {
        await this.onSave(this.ordered.map((c) => c.path));
        this.close();
      } catch (error) {
        new Notice(error instanceof Error ? error.message : String(error), 9000);
        save.disabled = false;
      }
    });
  }
}

export class ChapterSuggestModal extends FuzzySuggestModal<ChapterRecord> {
  constructor(app: App, private chapters: ChapterRecord[], private onChoose: (chapter: ChapterRecord) => void) { super(app); }
  getItems() { return this.chapters; }
  getItemText(item: ChapterRecord) { return item.title; }
  onChooseItem(item: ChapterRecord) { this.onChoose(item); }
}

export class ThreadSuggestModal extends FuzzySuggestModal<ForeshadowRecord> {
  constructor(app: App, private threads: ForeshadowRecord[], private onChoose: (thread: ForeshadowRecord) => void) { super(app); }
  getItems() { return this.threads; }
  getItemText(item: ForeshadowRecord) { return item.title; }
  onChooseItem(item: ForeshadowRecord) { this.onChoose(item); }
}

export class ConfirmModal extends Modal {
  constructor(app: App, private title: string, private message: string, private confirmText: string, private onConfirm: () => Promise<void>) { super(app); }
  override onOpen() {
    this.titleEl.setText(this.title);
    this.contentEl.createEl("p", { text: this.message });
    const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: "取消" }).addEventListener("click", () => this.close());
    const ok = buttons.createEl("button", { cls: "mod-cta", text: this.confirmText });
    ok.addEventListener("click", async () => {
      ok.disabled = true;
      try { await this.onConfirm(); this.close(); }
      catch (error) { new Notice(error instanceof Error ? error.message : String(error), 9000); ok.disabled = false; }
    });
  }
}

export async function waitForMetadata(repo: NovelRepository, file: TFile, key: string, expected: unknown): Promise<void> {
  const deadline = Date.now() + 2500;
  while (Date.now() < deadline) {
    const raw = await repo.read(file);
    const { parseFrontmatter } = await import("../domain/frontmatter");
    const fm = parseFrontmatter(raw);
    const actual = fm?.[key];
    const equal = JSON.stringify(actual) === JSON.stringify(expected) || String(actual ?? "") === String(expected ?? "");
    if (equal) return;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  throw new Error(`已写入文件，但 Obsidian 尚未确认属性 ${key}；请重启或检查 YAML。`);
}
