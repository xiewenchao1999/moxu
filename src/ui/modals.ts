import { App, FuzzySuggestModal, Modal, Notice, Setting, type TextComponent } from "obsidian";
import type { ChapterRecord, ForeshadowRecord } from "../domain/types";
import type { NovelRepository } from "../vault/repository";
import { rankChapterFolders } from "../domain/planning";
import { guardDraftClose, requestModalClose } from "./draft-guard";
import { isImeComposing } from "./interaction-model";

export class TextPromptModal extends Modal {
  private value: string;
  private initialValue: string;
  private saving = false;
  private closedWithDraft = false;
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
    this.initialValue = initial;
  }

  override onOpen() {
    guardDraftClose(this, () => this.value !== this.initialValue, () => this.saving);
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
      if (isImeComposing(keyEvent)) return;
      if (keyEvent.key === "Enter" && (!this.multiline || (keyEvent.metaKey || keyEvent.ctrlKey))) {
        event.preventDefault();
        void submitAction();
      }
    });
    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    const cancel = buttons.createEl("button", { text: "取消" });
    cancel.addEventListener("click", () => requestModalClose(this));
    const submit = buttons.createEl("button", { cls: "mod-cta", text: "保存" });
    const submitAction = async () => {
      if (this.saving) return;
      if (!this.value.trim()) { new Notice("内容不能为空"); input.focus(); return; }
      this.saving = true;
      submit.disabled = true;
      try {
        await this.onSubmit(this.value.trim());
        this.value = this.initialValue;
        this.closedWithDraft = true;
        this.close();
      } catch (error) {
        new Notice(error instanceof Error ? error.message : String(error), 8000);
        submit.disabled = false;
        input.focus();
      } finally {
        this.saving = false;
      }
    };
    submit.addEventListener("click", () => void submitAction());
    setTimeout(() => input.focus(), 30);
  }

  override onClose() {
    if (this.value !== this.initialValue && !this.saving && !this.closedWithDraft) {
      new Notice("已取消创建，名称没有保存；需要时请重新输入。", 5000);
    }
    super.onClose();
  }
}

export class FolderSuggestModal extends FuzzySuggestModal<string> {
  constructor(app: App, private folders: string[], private onChoose: (folder: string) => void) {
    super(app);
  }
  getItems() { return this.folders; }
  getItemText(item: string) { return item || "vault 根目录"; }
  onChooseItem(item: string) { this.onChoose(item); }
}

export interface ProjectModalPrefill {
  title?: string;
  folder?: string;
  chapterFolder?: string;
}

export class ProjectModal extends Modal {
  private title: string;
  private folder: string;
  private chapterFolder: string;
  private folderTouched: boolean;
  private chapterTouched: boolean;
  private scaffold = true;
  private syncing = false;
  private titleInput?: TextComponent;
  private folderInput?: TextComponent;
  private chapterInput?: TextComponent;
  private saving = false;
  private initialDraft = "";

  constructor(
    app: App,
    private repo: NovelRepository,
    private mode: "new" | "adopt",
    private onSubmit: (title: string, folder: string, chapterFolder: string, scaffold: boolean) => Promise<void>,
    prefill: ProjectModalPrefill = {},
  ) {
    super(app);
    this.title = prefill.title ?? "";
    this.folder = prefill.folder ?? "";
    this.chapterFolder = prefill.chapterFolder ?? (this.folder ? `${this.folder}/正文` : "");
    this.folderTouched = !!prefill.folder;
    this.chapterTouched = !!prefill.chapterFolder;
  }

  private clean(path: string): string {
    return path.trim().replace(/^\/+|\/+$/g, "");
  }

  /** Keep derived defaults in sync without marking fields as user-edited. */
  private sync() {
    this.syncing = true;
    this.titleInput?.setValue(this.title);
    this.folderInput?.setValue(this.folder);
    this.chapterInput?.setValue(this.chapterFolder);
    this.syncing = false;
  }

  private rankedCandidates() {
    return rankChapterFolders(this.repo.folderCandidates(), this.folder);
  }

  /** Adopt mode: prefer an existing Markdown folder over a guessed 正文 path. */
  private autoPickChapterFolder() {
    if (this.mode !== "adopt" || this.chapterTouched || !this.folder) return;
    const best = this.rankedCandidates()[0];
    if (best) this.chapterFolder = best.path;
  }

  override onOpen() {
    const { contentEl, titleEl } = this;
    this.autoPickChapterFolder();
    this.initialDraft = this.draftSignature();
    guardDraftClose(this, () => this.draftSignature() !== this.initialDraft, () => this.saving);
    titleEl.setText(this.mode === "adopt" ? "接管现有作品（默认不修改旧稿）" : "新建作品");
    contentEl.createEl("p", {
      cls: "moxu-modal-note",
      text: this.mode === "adopt"
        ? "选择作品所在文件夹和正文子文件夹。插件只新增一个作品索引；旧章节保持原样。全部章节有唯一数字 order 时按 order 排序，否则按文件名自然排序。"
        : "作品索引、正文、人物、地点、伏笔和导出将放在同一个文件夹。",
    });

    const folderListId = "moxu-project-folders";
    const folderList = contentEl.createEl("datalist", { attr: { id: folderListId } });
    for (const path of this.repo.folderPaths()) folderList.createEl("option", { value: path, text: path || "vault 根目录" });

    new Setting(contentEl).setName("作品名").addText((text) => {
      this.titleInput = text;
      text.setPlaceholder("例如：雾港").setValue(this.title);
      text.onChange((value) => {
        if (this.syncing) return;
        this.title = value;
        if (!this.folderTouched) this.folder = this.clean(value);
        if (!this.chapterTouched) this.chapterFolder = this.folder ? `${this.folder}/正文` : "";
        this.sync();
        this.renderCandidates();
      });
    });

    new Setting(contentEl).setName("作品文件夹").setDesc("相对于 vault 根目录，例如 小说/雾港").addText((text) => {
      this.folderInput = text;
      text.setPlaceholder("小说/雾港").setValue(this.folder);
      text.inputEl.setAttribute("list", folderListId);
      text.onChange((value) => {
        if (this.syncing) return;
        this.folderTouched = true;
        this.folder = this.clean(value);
        if (!this.chapterTouched) this.chapterFolder = this.folder ? `${this.folder}/正文` : "";
        this.sync();
        this.renderCandidates();
      });
    }).addExtraButton((button) => button.setIcon("folder").setTooltip("从现有文件夹选择").onClick(() => {
      new FolderSuggestModal(this.app, this.repo.folderPaths(), (path) => {
        this.folderTouched = true;
        this.folder = this.clean(path);
        if (!this.chapterTouched) {
          const best = this.rankedCandidates()[0];
          this.chapterFolder = this.mode === "adopt" && best ? best.path : (this.folder ? `${this.folder}/正文` : "");
        }
        this.sync();
        this.renderCandidates();
      }).open();
    }));

    new Setting(contentEl).setName("正文文件夹").setDesc("可填已有文件夹，例如 旧稿/章节；无需移动文件").addText((text) => {
      this.chapterInput = text;
      text.setPlaceholder("小说/雾港/正文").setValue(this.chapterFolder);
      text.onChange((value) => {
        if (this.syncing) return;
        this.chapterTouched = true;
        this.chapterFolder = this.clean(value);
      });
    }).addExtraButton((button) => button.setIcon("folder").setTooltip("从现有文件夹选择").onClick(() => {
      const options = this.repo.folderPaths();
      new FolderSuggestModal(this.app, options, (path) => {
        this.chapterTouched = true;
        this.chapterFolder = this.clean(path);
        this.sync();
      }).open();
    }));

    this.candidatesEl = contentEl.createDiv({ cls: "moxu-folder-candidates" });
    this.renderCandidates();

    if (this.mode === "new") {
      new Setting(contentEl)
        .setName("一次建好标准目录与 Bases 视图")
        .setDesc("创建正文、人物、地点、世界观、伏笔、变化、卷弧、导出、附件目录，并写入 chapters/outline/threads/changes.base。")
        .addToggle((toggle) => toggle.setValue(this.scaffold).onChange((value) => { this.scaffold = value; }));
    }

    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: "取消" }).addEventListener("click", () => requestModalClose(this));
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
      this.saving = true;
      create.disabled = true;
      try {
        await this.onSubmit(this.title.trim(), this.folder, this.chapterFolder, this.scaffold);
        this.initialDraft = this.draftSignature();
        this.close();
      } catch (error) {
        new Notice(error instanceof Error ? error.message : String(error), 8000);
        this.saving = false;
        create.disabled = false;
      }
    });
  }

  private draftSignature(): string {
    return JSON.stringify([this.title, this.folder, this.chapterFolder, this.scaffold]);
  }

  private candidatesEl?: HTMLElement;

  /** Offer detected Markdown folders so the chapter folder rarely needs typing. */
  private renderCandidates() {
    const container = this.candidatesEl;
    if (!container) return;
    container.empty();
    const candidates = this.rankedCandidates().slice(0, 4);
    if (!candidates.length) return;
    container.createSpan({ cls: "moxu-muted", text: "检测到已有 Markdown 目录：" });
    for (const candidate of candidates) {
      const button = container.createEl("button", {
        cls: "moxu-link",
        text: `${candidate.path || "vault 根目录"}（${candidate.markdownCount} 篇）`,
      });
      button.addEventListener("click", () => {
        this.chapterTouched = true;
        this.chapterFolder = candidate.path;
        this.sync();
      });
    }
  }
}

export class ReorderModal extends Modal {
  private ordered: ChapterRecord[];
  private initialOrder = "";
  private saving = false;
  constructor(app: App, chapters: ChapterRecord[], private onSave: (paths: string[]) => Promise<void>) {
    super(app);
    this.ordered = [...chapters];
  }

  override onOpen() {
    const { contentEl, titleEl } = this;
    this.initialOrder = this.ordered.map((chapter) => chapter.path).join("\n");
    guardDraftClose(this, () => this.ordered.map((chapter) => chapter.path).join("\n") !== this.initialOrder, () => this.saving);
    titleEl.setText("整理章节顺序");
    contentEl.createEl("p", { cls: "moxu-modal-note", text: "使用上下移动调整。确认后仅重写发生变化的 order 标量；正文和其他属性不动。文件不会被移动或改名。" });
    const list = contentEl.createDiv({ cls: "moxu-reorder-list" });
    const render = (focus?: { path: string; direction: "up" | "down" }) => {
      list.empty();
      this.ordered.forEach((chapter, index) => {
        const row = list.createDiv({ cls: "moxu-reorder-row" });
        row.createSpan({ cls: "moxu-reorder-index", text: String(index + 1).padStart(2, "0") });
        row.createSpan({ text: chapter.title });
        const actions = row.createDiv({ cls: "moxu-reorder-actions" });
        const up = actions.createEl("button", { text: "上移", attr: { "aria-label": `上移 ${chapter.title}` } });
        up.disabled = index === 0;
        up.addEventListener("click", () => { [this.ordered[index - 1], this.ordered[index]] = [chapter, this.ordered[index - 1]]; render({ path: chapter.path, direction: "up" }); });
        const down = actions.createEl("button", { text: "下移", attr: { "aria-label": `下移 ${chapter.title}` } });
        down.disabled = index === this.ordered.length - 1;
        down.addEventListener("click", () => { [this.ordered[index + 1], this.ordered[index]] = [chapter, this.ordered[index + 1]]; render({ path: chapter.path, direction: "down" }); });
        if (focus?.path === chapter.path) {
          const preferred = focus.direction === "up" ? up : down;
          const fallback = focus.direction === "up" ? down : up;
          queueMicrotask(() => (preferred.disabled ? fallback : preferred).focus());
        }
      });
    };
    render();
    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: "取消" }).addEventListener("click", () => requestModalClose(this));
    const save = buttons.createEl("button", { cls: "mod-cta", text: "预览并写入 order" });
    save.addEventListener("click", async () => {
      this.saving = true;
      save.disabled = true;
      try {
        await this.onSave(this.ordered.map((c) => c.path));
        this.initialOrder = this.ordered.map((chapter) => chapter.path).join("\n");
        this.close();
      } catch (error) {
        new Notice(error instanceof Error ? error.message : String(error), 9000);
        this.saving = false;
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

export class RuleReplayModal extends Modal {
  constructor(
    app: App,
    private diff: ReadonlyArray<{ path: string; before?: string; after?: string; reasons: string[] }>,
    private summary: string,
    private confirmText: string,
    private onConfirm: () => Promise<void>,
    private canConfirm = true,
  ) { super(app); }

  override onOpen() {
    this.titleEl.setText("规则重放：确认归宿差异");
    this.contentEl.createEl("p", { text: this.summary });
    this.contentEl.createEl("p", {
      cls: "moxu-muted",
      text: "保存规则不会移动任何笔记。旧版进入 rules.history/，回退会生成新的规则版本；预览后若规则被外部修改，保存会停止。",
    });
    const list = this.contentEl.createDiv({ cls: "moxu-rule-diff" });
    if (!this.diff.length) list.createEl("p", { text: "没有归宿差异；仍可保存规则文本或版本说明。" });
    for (const item of this.diff.slice(0, 100)) {
      const row = list.createDiv({ cls: "moxu-rule-diff-row" });
      row.createEl("code", { text: item.path });
      row.createEl("span", { text: `${item.before ?? "（无建议）"} → ${item.after ?? "（无建议）"}` });
    }
    if (this.diff.length > 100) list.createEl("p", { cls: "moxu-muted", text: `仅显示前 100 条，共 ${this.diff.length} 条；完整数据可在控制台查看。` });
    const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: "取消" }).addEventListener("click", () => this.close());
    const ok = buttons.createEl("button", { cls: "mod-cta", text: this.confirmText, attr: { disabled: this.canConfirm ? null : "true" } });
    ok.addEventListener("click", async () => {
      ok.disabled = true;
      try { await this.onConfirm(); this.close(); }
      catch (error) { new Notice(error instanceof Error ? error.message : String(error), 9000); ok.disabled = false; }
    });
  }
}

export class ConfirmModal extends Modal {
  private settled = false;
  private resolveResult?: (confirmed: boolean) => void;
  constructor(app: App, private title: string, private message: string, private confirmText: string, private onConfirm: () => Promise<void>) {
    super(app);
    this.result = new Promise<boolean>((resolve) => { this.resolveResult = resolve; });
  }
  readonly result: Promise<boolean>;
  private settle(value: boolean): void {
    if (this.settled) return;
    this.settled = true;
    this.resolveResult?.(value);
  }
  override onClose() {
    this.settle(false);
    super.onClose();
  }
  override onOpen() {
    this.titleEl.setText(this.title);
    this.contentEl.createEl("p", { text: this.message });
    const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: "取消" }).addEventListener("click", () => this.close());
    const ok = buttons.createEl("button", { cls: "mod-cta", text: this.confirmText });
    ok.addEventListener("click", async () => {
      ok.disabled = true;
      try { await this.onConfirm(); this.settle(true); this.close(); }
      catch (error) { new Notice(error instanceof Error ? error.message : String(error), 9000); ok.disabled = false; }
    });
  }
}

export interface ExportPreviewOptions {
  title: string;
  chapters: ReadonlyArray<{ path: string; title: string; wordCount: number }>;
  totalWords: number;
  samples: ReadonlyArray<{ title: string; text: string }>;
  outputPath: string;
  onConfirm: () => Promise<void>;
}

/** 导出前的只读预览：章节清单、字数、清理说明与前几章片段；确认后才写文件。 */
export class ExportPreviewModal extends Modal {
  private saving = false;
  constructor(app: App, private options: ExportPreviewOptions) {
    super(app);
  }

  override onOpen() {
    const { contentEl, titleEl, modalEl } = this;
    modalEl.addClass("moxu-export-preview");
    titleEl.setText(`导出手稿 · ${this.options.title}`);
    contentEl.createEl("p", {
      cls: "moxu-export-preview-note",
      text: "将清理 YAML、批注、callout、块 ID 与嵌入；wikilink 转为显示文本。无法解析的链接会阻止导出。",
    });
    const chapters = contentEl.createEl("details", { cls: "moxu-export-preview-chapters" });
    chapters.open = true;
    chapters.createEl("summary", {
      text: `章节（${this.options.chapters.length}）· 合计 ${this.options.totalWords.toLocaleString()} 字`,
    });
    const list = chapters.createDiv({ cls: "moxu-export-preview-list" });
    this.options.chapters.forEach((chapter, index) => {
      const row = list.createDiv({ cls: "moxu-export-preview-row" });
      row.createSpan({ cls: "moxu-export-preview-index", text: String(index + 1).padStart(2, "0") });
      row.createSpan({ cls: "moxu-export-preview-title", text: chapter.title });
      row.createSpan({ cls: "moxu-export-preview-words", text: `${chapter.wordCount.toLocaleString()} 字` });
    });
    if (this.options.samples.length) {
      const samples = contentEl.createDiv({ cls: "moxu-export-preview-samples" });
      samples.createEl("h3", { text: `前 ${this.options.samples.length} 章预览（各前 200 字）` });
      for (const sample of this.options.samples) {
        const item = samples.createDiv({ cls: "moxu-export-preview-sample" });
        item.createEl("strong", { text: sample.title });
        item.createEl("pre", { text: sample.text || "（本章暂无可显示正文）" });
      }
    }
    const output = contentEl.createEl("p", { cls: "moxu-export-preview-output" });
    output.createSpan({ text: "输出：" });
    output.createEl("code", { text: this.options.outputPath || "（未确定）" });
    if (this.options.outputPath.includes("-2.md")) output.createSpan({ cls: "moxu-muted", text: "（同名文件已存在，将自动追加序号）" });
    contentEl.createEl("p", {
      cls: "moxu-muted moxu-export-preview-note",
      text: "取消不会创建任何文件。打印时可直接使用本节内容作为文档主体（A4、标题分页）。",
    });
    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: "取消" }).addEventListener("click", () => this.close());
    const ok = buttons.createEl("button", { cls: "mod-cta", text: "导出" });
    ok.addEventListener("click", async () => {
      if (this.saving) return;
      this.saving = true;
      ok.disabled = true;
      try {
        await this.options.onConfirm();
        this.close();
      } catch (error) {
        new Notice(error instanceof Error ? error.message : String(error), 9000);
        this.saving = false;
        ok.disabled = false;
      }
    });
  }
}

/** 欢迎页的只读说明弹窗；不写文件，也不引入额外导航。 */
export class InfoModal extends Modal {
  constructor(
    app: App,
    private heading: string,
    private paragraphs: readonly string[],
    private closeLabel = "知道了",
  ) {
    super(app);
  }

  override onOpen() {
    this.titleEl.setText(this.heading);
    for (const text of this.paragraphs) this.contentEl.createEl("p", { text });
    const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { cls: "mod-cta", text: this.closeLabel }).addEventListener("click", () => this.close());
  }
}
