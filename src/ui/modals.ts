import { App, FuzzySuggestModal, Modal, Notice, Setting, type TextComponent } from "obsidian";
import type { ChapterRecord, ForeshadowRecord } from "../domain/types";
import type { NovelRepository } from "../vault/repository";
import { rankChapterFolders } from "../domain/planning";
import type { BatchPlan, BatchWriteResult } from "../domain/batch";
import type { ReaderPrefs } from "../domain/settings";
import { guardDraftClose, requestModalClose, trapModalFocus } from "./draft-guard";
import { isImeComposing } from "./interaction-model";

export interface PromptPreview {
  lines: string[];
  templateLabel?: string;
}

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
    private preview?: () => PromptPreview,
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
    // FR-16：新建前只读预览将创建的字段，不新增步骤。
    if (this.preview) {
      const preview = this.preview();
      if (preview.lines.length) {
        const box = contentEl.createDiv({ cls: "moxu-template-preview", attr: { role: "status" } });
        for (const line of preview.lines) box.createEl("p", { text: line });
        if (preview.templateLabel) box.createEl("p", { cls: "moxu-muted", text: `模板：${preview.templateLabel}` });
      }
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
    // R-02 / K10：新建与接管作品共用 640 宽（styles.css 的 .moxu-project-modal）。
    this.modalEl.addClass("moxu-project-modal");
    this.autoPickChapterFolder();
    this.initialDraft = this.draftSignature();
    guardDraftClose(this, () => this.draftSignature() !== this.initialDraft, () => this.saving);
    titleEl.setText(this.mode === "adopt" ? "接管现有作品（默认不修改旧稿）" : "新建作品");
    contentEl.createEl("p", {
      cls: "moxu-modal-note",
      text: this.mode === "adopt"
        ? "选择作品所在文件夹和正文子文件夹。插件只新增一个作品索引；旧章节保持原样。全部章节有唯一数字 order 时按 order 排序，否则按文件名自然排序。"
        : "作品索引、正文、人物、地点、伏笔将放在同一个文件夹。",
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
        .setDesc("创建正文、人物、地点、世界观、伏笔、人物变化、卷弧、附件目录，并写入 chapters/outline/threads/changes.base。")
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

export interface ReorderModalOptions {
  /** 从触发入口打开时，关闭后把焦点还给它；视图重绘后失效则忽略。 */
  triggerElement?: HTMLElement;
}

export class ReorderModal extends Modal {
  private ordered: ChapterRecord[];
  private initialOrder = "";
  private saving = false;
  private closed = false;
  private returnFocus?: HTMLElement;
  constructor(
    app: App,
    chapters: ChapterRecord[],
    private onSave: (paths: string[]) => Promise<boolean | void>,
    options: ReorderModalOptions = {},
  ) {
    super(app);
    this.ordered = [...chapters];
    const active = document.activeElement;
    this.returnFocus = options.triggerElement?.isConnected
      ? options.triggerElement
      : active instanceof HTMLElement && active !== document.body && !active.closest(".modal-container")
        ? active
        : undefined;
  }

  override onOpen() {
    this.closed = false;
    const { contentEl, titleEl } = this;
    this.initialOrder = this.ordered.map((chapter) => chapter.path).join("\n");
    guardDraftClose(
      this,
      () => this.ordered.map((chapter) => chapter.path).join("\n") !== this.initialOrder,
      () => this.saving,
      undefined,
      // 慢写入中也要给用户明确出口；关闭只废弃当前 UI 回调，不中断已开始的 vault 写入。
      { closeWhileSaving: () => true },
    );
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
    const errorBox = contentEl.createDiv({
      cls: "moxu-reorder-error",
      attr: { role: "alert", "aria-live": "assertive", tabindex: "-1" },
    });
    errorBox.style.display = "none";
    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: "取消" }).addEventListener("click", () => requestModalClose(this));
    const save = buttons.createEl("button", { cls: "mod-cta", text: "预览并写入 order" });
    save.addEventListener("click", () => void submit());
    const submit = async () => {
      if (this.saving || this.closed) return;
      this.saving = true;
      save.disabled = true;
      errorBox.empty();
      errorBox.style.display = "none";
      try {
        const completed = await this.onSave(this.ordered.map((c) => c.path));
        if (this.closed) return;
        if (completed === false) {
          if (save.isConnected) save.focus({ preventScroll: true });
          return;
        }
        this.initialOrder = this.ordered.map((chapter) => chapter.path).join("\n");
        // 必须先释放守卫读取的 saving，再走统一 close()；否则成功关闭会被当成保存中吞掉。
        this.saving = false;
        this.close();
      } catch (error) {
        if (this.closed) return;
        const message = error instanceof Error ? error.message : String(error);
        new Notice(message, 9000);
        errorBox.textContent = message;
        errorBox.style.display = "";
        errorBox.scrollIntoView({ block: "nearest" });
        errorBox.focus({ preventScroll: true });
      } finally {
        this.saving = false;
        save.disabled = false;
      }
    };
  }

  override onClose() {
    this.closed = true;
    this.saving = false;
    this.restoreReturnFocus();
    super.onClose();
  }

  /** draft-guard 在真正关闭的同一调用栈中调用，覆盖 Esc、X、遮罩与取消。 */
  restoreMoxuReturnFocus(): void {
    this.restoreReturnFocus();
  }

  private restoreReturnFocus(): void {
    const target = this.returnFocus;
    if (!target?.isConnected || target.closest(".modal-container")) return;
    target.focus({ preventScroll: true });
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

export interface ConfirmModalOptions {
  /** 失败时在确认框内保留原因；重排链路需要重试，其他确认框保持原 Notice 行为。 */
  persistentError?: boolean;
  /** 写入中被关闭且最终失败时，让 result 以同一异常 reject；成功则 resolve(true)。 */
  rejectDetachedFailure?: boolean;
  /** 重排确认框接入统一 X/Esc/遮罩守卫，并允许关闭进行中的写入；结果仍延后收敛。 */
  guardedClose?: boolean;
}

export class ConfirmModal extends Modal {
  private settled = false;
  private submitting = false;
  private closed = false;
  private resolveResult?: (confirmed: boolean) => void;
  private rejectResult?: (error: unknown) => void;
  private errorBox?: HTMLElement;
  private options: ConfirmModalOptions;
  constructor(
    app: App,
    private title: string,
    private message: string,
    private confirmText: string,
    private onConfirm: () => Promise<void>,
    options: ConfirmModalOptions = {},
  ) {
    super(app);
    this.options = options;
    this.result = new Promise<boolean>((resolve, reject) => {
      this.resolveResult = resolve;
      this.rejectResult = reject;
    });
  }
  readonly result: Promise<boolean>;
  private settle(value: boolean): void {
    if (this.settled) return;
    this.settled = true;
    this.resolveResult?.(value);
  }

  private failResult(error: unknown): void {
    if (this.settled) return;
    this.settled = true;
    if (this.options.rejectDetachedFailure) this.rejectResult?.(error);
    else this.resolveResult?.(false);
  }
  override onClose() {
    this.closed = true;
    if (!this.submitting || !this.options.guardedClose) this.settle(false);
    super.onClose();
  }
  override onOpen() {
    this.closed = false;
    if (this.options.guardedClose) {
      guardDraftClose(this, () => false, () => this.submitting, undefined, { closeWhileSaving: () => true });
    }
    this.titleEl.setText(this.title);
    this.contentEl.createEl("p", { text: this.message });
    if (this.options.persistentError) {
      this.errorBox = this.contentEl.createDiv({
        cls: "moxu-confirm-error",
        attr: { role: "alert", "aria-live": "assertive", tabindex: "-1" },
      });
      this.errorBox.style.display = "none";
    }
    const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: "取消" }).addEventListener("click", () => {
      if (this.options.guardedClose) requestModalClose(this);
      else this.close();
    });
    const ok = buttons.createEl("button", { cls: "mod-cta", text: this.confirmText });
    ok.addEventListener("click", () => void submit());
    const submit = async () => {
      if (this.submitting || this.closed) return;
      this.submitting = true;
      ok.disabled = true;
      if (this.errorBox) {
        this.errorBox.empty();
        this.errorBox.style.display = "none";
      }
      try {
        await this.onConfirm();
        if (this.closed) {
          // 关闭不能取消已经开始的写入；Promise 在此时才兑现，底层 saving 也才会释放。
          this.submitting = false;
          this.settle(true);
          return;
        }
        // 与重排第一层相同：先释放守卫状态，再关闭；否则成功 close() 会被提交中判断吞掉。
        this.submitting = false;
        this.settle(true);
        this.close();
      } catch (error) {
        if (this.closed && this.options.guardedClose) {
          this.submitting = false;
          this.failResult(error);
          return;
        }
        const message = error instanceof Error ? error.message : String(error);
        new Notice(message, 9000);
        if (!this.closed && this.errorBox) {
          this.errorBox.textContent = message;
          this.errorBox.style.display = "";
          this.errorBox.scrollIntoView({ block: "nearest" });
        }
        this.submitting = false;
        if (!this.closed) {
          ok.disabled = false;
          ok.focus();
        }
      } finally {
        this.submitting = false;
      }
    };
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

export interface BatchConfirmModalOptions {
  /** 打开弹窗前的实际触发按钮；视图重绘后可能已断开。 */
  triggerElement?: HTMLElement;
  /** 每次关闭时重新查找批量条/选择区，避免回到已销毁节点。 */
  getReturnFocus?: () => HTMLElement | null;
  /** 关闭时开启宿主视图的短暂重绘接焦窗口，只执行一次。 */
  onCloseFocus?: () => void;
}

/** FR-09 批量确认：逐行列出“章节 / 字段 / 旧值 → 新值”，确认前不写文件。 */
export class BatchConfirmModal extends Modal {
  private returnFocus?: HTMLElement;
  private getReturnFocus?: () => HTMLElement | null;
  private batchFocusWindow?: () => void;
  private errorBox?: HTMLElement;
  private cancelButton?: HTMLButtonElement;
  private okButton?: HTMLButtonElement;
  private saving = false;
  private failed = false;
  private closed = false;
  private cleanupFocusTrap?: () => void;

  constructor(
    app: App,
    private plan: BatchPlan,
    private onConfirm: () => Promise<BatchWriteResult | void>,
    options: BatchConfirmModalOptions = {},
  ) {
    super(app);
    this.returnFocus = options.triggerElement?.isConnected ? options.triggerElement : undefined;
    this.getReturnFocus = options.getReturnFocus;
    this.batchFocusWindow = options.onCloseFocus;
    const active = document.activeElement;
    if (!this.returnFocus && active instanceof HTMLElement && active !== document.body
      && active !== document.documentElement && !active.closest(".modal-container")) {
      this.returnFocus = active;
    }
  }

  override onOpen() {
    if (!this.returnFocus) {
      const active = document.activeElement;
      if (active instanceof HTMLElement && active !== document.body && active !== document.documentElement
        && !active.closest(".modal-container")) this.returnFocus = active;
    }
    guardDraftClose(this, () => false, () => this.saving);
    this.cleanupFocusTrap = trapModalFocus(this);
    this.modalEl.addClass("moxu-batch-confirm-modal");
    const { contentEl, titleEl } = this;
    titleEl.setText(`批量修改 ${this.plan.rows.length} 章`);
    // 只有说明、错误和预览表进入滚动区；底部操作条留在 flex 尾部，长错误/长表不能把它挤出视口。
    const scroll = contentEl.createDiv({ cls: "moxu-batch-modal-scroll" });
    scroll.createEl("p", {
      cls: "moxu-modal-note",
      text: `只写入“${this.plan.field === "arc" ? "所属卷" : "状态"}”这一列，其余属性与正文不动。${this.plan.filtered ? "当前处于筛选状态，仅影响已选章节。" : ""}`,
    });
    if (this.plan.errors.length) {
      const alert = scroll.createDiv({ cls: "moxu-banner is-warning", attr: { role: "alert" } });
      for (const error of this.plan.errors) alert.createEl("p", { text: error });
    }
    this.errorBox = scroll.createDiv({
      cls: "moxu-batch-error",
      attr: {
        id: "moxu-batch-write-error",
        role: "alert",
        "aria-live": "assertive",
        "aria-atomic": "false",
        // I5：失败后必须能通过 Tab/Shift+Tab 到达；隐藏时 display:none 自动退出焦点顺序。
        tabindex: "0",
      },
    });
    this.errorBox.style.display = "none";
    const wrap = scroll.createDiv({ cls: "moxu-batch-table-wrap", attr: { tabindex: "0" } });
    const table = wrap.createEl("table", { cls: "moxu-batch-table" });
    const head = table.createEl("thead").createEl("tr");
    for (const label of ["章节", "字段", "旧值 → 新值"]) head.createEl("th", { text: label, attr: { scope: "col" } });
    const body = table.createEl("tbody");
    for (const row of this.plan.rows) {
      const tr = body.createEl("tr");
      tr.createEl("td", { text: row.title });
      tr.createEl("td", { text: row.field === "arc" ? "所属卷" : "状态" });
      tr.createEl("td", { text: row.changed ? `${row.fromLabel || "未设置"} → ${row.toLabel}` : `${row.toLabel}（不变）` });
    }
    if (this.plan.unchanged > 0) {
      scroll.createEl("p", { cls: "moxu-muted", text: `${this.plan.unchanged} 章已是目标值，不会重复写入。` });
    }
    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    // I5：失败后仍保留同一组按钮及顺序，不通过改文字或增删按钮改变宽度。
    this.cancelButton = buttons.createEl("button", { text: "取消" });
    this.cancelButton.addEventListener("click", () => this.close());
    this.okButton = buttons.createEl("button", { cls: "mod-cta", text: "确认写入" });
    this.okButton.disabled = !this.plan.ok || (!this.plan.updates.length && this.plan.unchanged > 0);
    this.okButton.setAttribute("aria-describedby", "moxu-batch-write-error");
    this.okButton.addEventListener("click", () => void this.submit());
    // I5 / R-13：无输入项，初始焦点落在弹窗内的主操作“确认写入”。
    for (const delay of [0, 30, 120, 800]) {
      window.setTimeout(() => {
        if (this.closed || this.failed || this.saving) return;
        const active = document.activeElement;
        // 0ms 先固定主操作；之后若用户已自行切到取消/表格等内容区控件，则不抢焦。
        if (delay > 0 && active instanceof HTMLElement && active !== this.okButton
          && this.contentEl.contains(active)) return;
        if (this.okButton?.isConnected && !this.okButton.disabled) this.okButton.focus({ preventScroll: true });
      }, delay);
    }
  }

  private async submit(): Promise<void> {
    if (this.saving || !this.okButton || this.okButton.disabled) return;
    this.saving = true;
    this.failed = false;
    // Chrome 禁用当前持焦按钮时会把焦点降为 BODY；必须先把真实焦点交给仍可用的取消。
    // 指针/Enter 首次与重试都经过这里；若焦点已在表格等其他控件，则不抢焦。
    if (document.activeElement === this.okButton && this.cancelButton?.isConnected) {
      this.cancelButton.focus({ preventScroll: true });
    }
    this.okButton.disabled = true;
    try {
      const result = await this.onConfirm();
      if (result?.failed.length) {
        this.showWriteFailure(result);
        return;
      }
      // 成功后允许统一关闭守卫执行；否则 isSaving=true 会把本次 close 吞掉。
      this.saving = false;
      this.close();
    } catch (error) {
      this.showWriteFailure(error instanceof Error ? error.message : String(error));
    } finally {
      this.saving = false;
      if (!this.closed && this.okButton?.isConnected) this.okButton.disabled = false;
    }
  }

  private showWriteFailure(result: BatchWriteResult | string): void {
    this.failed = true;
    const box = this.errorBox;
    if (!box) return;
    box.empty();
    box.style.display = "";
    box.createEl("strong", {
      text: typeof result !== "string" && !!result.rollbackFailures?.length
        ? "批量写入失败，且部分文件未能确认恢复"
        : "批量写入失败，未记为成功",
    });
    box.createEl("p", {
      text: typeof result === "string"
        ? result
        : `已确认成功 ${result.updated} 章，失败 ${result.failed.length} 章。选择、影响范围和预览已保留；不会自动重试，请按以下路径与原因处理。`,
    });
    if (typeof result !== "string" && result.rollbackFailures?.length) {
      box.createEl("p", {
        text: "updated=0 只表示没有确认成功的批量提交，不代表下列回滚失败文件已经恢复原状。",
      });
    }
    if (typeof result !== "string") {
      const failures = box.createEl("ul", { cls: "moxu-batch-failures" });
      for (const item of result.failed) {
        const row = failures.createEl("li");
        row.createEl("strong", { text: `${item.title} · ${item.path}` });
        row.createEl("span", { text: item.reason });
      }
      if (result.rollbackFailures?.length) {
        box.createEl("p", {
          text: "以下文件未能确认恢复，可能保留本批结果或外部新修改；插件已停止覆盖，请从备份/原文人工核对：",
        });
        const rollback = box.createEl("ul", { cls: "moxu-batch-failures is-rollback" });
        for (const item of result.rollbackFailures) {
          const row = rollback.createEl("li");
          row.createEl("strong", { text: `${item.title} · ${item.path}` });
          row.createEl("span", { text: item.reason });
        }
      }
    }
    // 先把焦点放到按钮区的第一个可操作项；role=alert 同时播报完整原因。
    this.focusFailureAction();
    for (const delay of [0, 30, 120, 800]) {
      window.setTimeout(() => {
        if (this.closed || !this.failed) return;
        const active = document.activeElement;
        if (active && active !== document.body && active !== document.documentElement
          && active.isConnected && this.contentEl.contains(active)) return;
        this.focusFailureAction();
      }, delay);
    }
  }

  private focusFailureAction(): void {
    const box = this.errorBox;
    if (box?.isConnected && box.style.display !== "none") {
      // 错误可能位于长表格上方；先让外层内容区把错误滚入视野，再聚焦取消。
      // 不用 preventScroll，也不把错误区和表格同时滚到互相不可见的位置。
      box.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    if (this.cancelButton?.isConnected) this.cancelButton.focus();
    else this.errorBox?.focus();
    this.cancelButton?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  override onClose() {
    this.closed = true;
    this.cleanupFocusTrap?.();
    this.batchFocusWindow?.();
    this.restoreReturnFocus(true);
    for (const delay of [0, 30, 120, 800]) {
      window.setTimeout(() => {
        if (!this.shouldReassertFocus()) return;
        const active = document.activeElement as HTMLElement | null;
        if (active && active !== document.body && active !== document.documentElement
          && active.isConnected && !active.classList.contains("moxu-view")) return;
        this.restoreReturnFocus(false);
      }, delay);
    }
    super.onClose();
    this.restoreReturnFocus(true);
  }

  /** draft-guard 在真正关闭的同一调用栈中调用，覆盖 Esc、X、遮罩与取消。 */
  restoreMoxuReturnFocus(): void {
    this.restoreReturnFocus(true);
  }

  private shouldReassertFocus(): boolean {
    const otherModal = [...document.querySelectorAll<HTMLElement>(".modal-container .modal")]
      .some((element) => element !== this.modalEl && element.isConnected);
    return !otherModal;
  }

  private restoreReturnFocus(force: boolean): void {
    if (!this.shouldReassertFocus()) return;
    const active = document.activeElement as HTMLElement | null;
    if (!force && active && active !== document.body && active !== document.documentElement && active.isConnected) return;
    const candidates: Array<HTMLElement | null | undefined> = [
      this.getReturnFocus?.(),
      this.returnFocus,
      document.querySelector<HTMLElement>(".moxu-batch-apply"),
      document.querySelector<HTMLElement>("[data-moxu-batch-toggle]"),
      document.querySelector<HTMLElement>(".moxu-plan-item input[type='checkbox']"),
      document.querySelector<HTMLElement>(".moxu-tab.is-active"),
      document.querySelector<HTMLElement>(".moxu-view button:not([disabled]), .moxu-view select:not([disabled]), .moxu-view [tabindex='0']"),
    ];
    for (const candidate of candidates) {
      if (!candidate?.isConnected || candidate.closest(".modal-container")) continue;
      if (!candidate.hasAttribute("tabindex") && !/^(BUTTON|INPUT|SELECT|TEXTAREA|SUMMARY|A)$/.test(candidate.tagName)) {
        candidate.setAttribute("tabindex", "-1");
      }
      candidate.focus({ preventScroll: true });
      if (document.activeElement === candidate) return;
    }
  }
}

/** 敏感词词表选择：只允许 vault 内 .txt / .md 文件。 */
export class SensitiveFileSuggestModal extends FuzzySuggestModal<string> {
  constructor(app: App, private files: string[], private onChoose: (path: string) => void) {
    super(app);
    this.setPlaceholder("选择 vault 内的 .txt 或 .md 词表文件");
  }
  getItems() { return this.files; }
  getItemText(item: string) { return item; }
  onChooseItem(item: string) { this.onChoose(item); }
}

export interface LayoutModalOptions {
  value: ReaderPrefs;
  onChange: (prefs: ReaderPrefs) => Promise<void>;
  onReset: () => Promise<void>;
  onFollowTheme: () => Promise<void>;
}

/** FR-22a 排版：四个参数只写 data.json，并即时作用于 moxu 打开的正文。 */
export class LayoutModal extends Modal {
  private current: ReaderPrefs;
  constructor(app: App, private options: LayoutModalOptions) {
    super(app);
    this.current = { ...options.value };
  }

  private number(value: number, digits = 2): string {
    return Number(value.toFixed(digits)).toString();
  }

  override onOpen() {
    this.modalEl.addClass("moxu-layout-modal");
    const { contentEl, titleEl } = this;
    titleEl.setText("排版");
    contentEl.createEl("p", {
      cls: "moxu-modal-note",
      text: "只作用于墨序打开的正文，不改任何笔记，也不改变颜色与主题。",
    });
    const rows = contentEl.createDiv({ cls: "moxu-layout-rows" });
    const add = (
      label: string,
      key: "lineHeight" | "paraGap" | "indent" | "fontSize",
      min: number,
      max: number,
      step: number,
      format: (value: number) => string,
    ) => {
      const row = rows.createDiv({ cls: "moxu-layout-row" });
      const id = `moxu-layout-${key}`;
      row.createEl("label", { text: label, attr: { for: id } });
      const input = row.createEl("input", {
        cls: "moxu-layout-range",
        attr: { id, type: "range", min: String(min), max: String(max), step: String(step) },
      });
      const fallback = key === "fontSize" ? 16 : key === "lineHeight" ? 1.75 : key === "paraGap" ? 0.6 : 2;
      input.value = String(this.current[key] ?? fallback);
      const output = row.createSpan({ cls: "moxu-layout-value", text: format(Number(input.value)) });
      input.addEventListener("input", () => {
        const value = Number(input.value);
        this.current = { ...this.current, [key]: value, followTheme: key === "fontSize" ? false : this.current.followTheme };
        this.options.value = this.current;
        output.setText(format(value));
        void this.options.onChange(this.current);
      });
      input.setAttribute("aria-valuetext", output.textContent ?? "");
    };
    add("行距", "lineHeight", 1.2, 2.2, 0.05, (value) => this.number(value));
    add("段距", "paraGap", 0, 2, 0.1, (value) => `${this.number(value)}em`);
    add("首行缩进", "indent", 0, 3, 0.5, (value) => `${this.number(value)}em`);
    add("字号", "fontSize", 14, 24, 1, (value) => `${Math.round(value)}px`);

    const follow = contentEl.createDiv({ cls: "moxu-layout-follow" });
    const followLabel = follow.createEl("label");
    const followBox = followLabel.createEl("input", { attr: { type: "checkbox" } });
    followBox.checked = this.current.followTheme;
    followLabel.append(document.createTextNode(" 字号跟随 Obsidian 主题"));
    followBox.addEventListener("change", () => {
      this.current = { ...this.current, followTheme: followBox.checked, fontSize: followBox.checked ? undefined : this.current.fontSize };
      void this.options.onChange(this.current);
      new Notice(followBox.checked ? "字号已跟随主题。" : "字号已改为自定义。", 4000);
    });

    const presets = contentEl.createDiv({ cls: "moxu-layout-presets", attr: { role: "group", "aria-label": "排版预设" } });
    for (const [id, label, value] of [
      ["default", "默认", { lineHeight: 1.75, paraGap: 0.6, indent: 2, fontSize: undefined, followTheme: true }],
      ["compact", "紧凑", { lineHeight: 1.55, paraGap: 0.35, indent: 2, fontSize: 15, followTheme: false }],
      ["loose", "宽松", { lineHeight: 1.95, paraGap: 0.9, indent: 2, fontSize: 17, followTheme: false }],
    ] as const) {
      presets.createEl("button", { cls: "moxu-button", text: label, attr: { "data-preset": id } }).addEventListener("click", () => {
        this.current = { ...this.current, ...value } as ReaderPrefs;
        void this.options.onChange(this.current);
        this.close();
        new LayoutModal(this.app, this.options).open();
      });
    }

    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: "恢复默认" }).addEventListener("click", async () => {
      await this.options.onReset();
      this.close();
      new Notice("已恢复默认排版并跟随 Obsidian。", 5000);
    });
    buttons.createEl("button", { cls: "mod-cta", text: "完成" }).addEventListener("click", () => this.close());
  }
}
