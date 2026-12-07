import { ItemView, Menu, Notice, TFile, WorkspaceLeaf, setTooltip } from "obsidian";
import type MoxuPlugin from "../../main";
import { analyzeContinuity } from "../domain/continuity";
import { sortChapters } from "../domain/manuscript";
import { arcProgress, planningCompletion, planningContext } from "../domain/planning";
import { analyzeChangeContinuity, changeContext, changesForCharacter, type ChangeRecord } from "../domain/changes";
import type { ChapterRecord, ContinuityIssue, EntityRecord, ForeshadowRecord, ProjectRecord } from "../domain/types";
import { icon } from "./icons";

export const VIEW_TYPE_MOXU = "moxu-writing-view";
type Tab = "chapters" | "outline" | "changes" | "bible" | "context" | "threads" | "checks";

export class MoxuView extends ItemView {
  private tab: Tab = "chapters";
  private filter = "";
  private visibleLimit = 100;
  private busy = false;
  private project?: ProjectRecord;
  private changeCharacter?: string;

  constructor(leaf: WorkspaceLeaf, private plugin: MoxuPlugin) {
    super(leaf);
  }

  override getViewType() { return VIEW_TYPE_MOXU; }
  override getDisplayText() { return "墨序写作台"; }
  override getIcon() { return "book-open"; }

  override async onOpen() {
    this.contentEl.addClass("moxu-view");
    this.register(this.plugin.onProjectChanged(() => this.render()));
    this.registerEvent(this.app.workspace.on("file-open", (file) => {
      if (file && this.isChapter(file.path)) void this.selectChapter(file.path);
    }));
    this.registerEvent(this.app.vault.on("modify", (file) => {
      if (file instanceof TFile && this.isRelevant(file.path)) this.scheduleRefresh();
    }));
    this.registerEvent(this.app.vault.on("rename", () => this.scheduleRefresh()));
    this.registerEvent(this.app.vault.on("create", () => this.scheduleRefresh()));
    this.registerEvent(this.app.vault.on("delete", () => this.scheduleRefresh()));
    await this.refresh();
  }

  private refreshTimer?: ReturnType<typeof setTimeout>;
  private scheduleRefresh() {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => void this.refresh(false), 350);
  }

  private isRelevant(path: string): boolean {
    const p = this.plugin.currentProject;
    if (!p) return false;
    const inside = (folder: string) => folder === "" || path.startsWith(`${folder.replace(/\/$/, "")}/`);
    return path === p.path || inside(p.folder) || inside(p.chapterFolder);
  }

  private isChapter(path: string): boolean {
    return this.plugin.snapshot?.chapters.some((c) => c.path === path) ?? false;
  }

  private refreshAgain = false;

  async refresh(render = true) {
    if (this.busy) {
      this.refreshAgain = true;
      return;
    }
    this.busy = true;
    try {
      do {
        this.refreshAgain = false;
        await this.plugin.reloadSnapshot();
        this.project = this.plugin.currentProject;
        if (render) this.render();
      } while (this.refreshAgain);
    } catch (error) {
      this.renderError(error);
    } finally {
      this.busy = false;
    }
  }

  private renderError(error: unknown) {
    const root = this.contentEl;
    root.empty();
    const wrap = root.createDiv({ cls: "moxu-empty" });
    wrap.append(icon("alert-triangle", 24));
    wrap.createEl("h2", { text: "暂时无法读取作品" });
    wrap.createEl("p", { text: error instanceof Error ? error.message : String(error) });
    const retry = wrap.createEl("button", { text: "重新读取" });
    retry.addEventListener("click", () => void this.refresh());
  }

  render() {
    const root = this.contentEl;
    const searchHasFocus = root.querySelector(".moxu-search") === document.activeElement;
    root.empty();
    root.setAttribute("aria-label", "墨序写作台");
    const snapshot = this.plugin.snapshot;
    if (!this.project || !snapshot) {
      this.renderWelcome(root);
      return;
    }

    this.project = this.plugin.currentProject;
    const project = this.project!;
    const chapters = sortChapters(snapshot.chapters);
    const total = chapters.reduce((sum, c) => sum + c.wordCount, 0);
    const goal = Math.max(1, project.dailyGoal);
    const todayWords = this.plugin.todayWords(project.path);

    const shell = root.createDiv({ cls: "moxu-shell" });
    const header = shell.createEl("header", { cls: "moxu-header" });
    const titleRow = header.createDiv({ cls: "moxu-title-row" });
    const titleGroup = titleRow.createDiv({ cls: "moxu-title-group" });
    titleGroup.append(icon("book", 18));
    const select = titleGroup.createEl("select", { cls: "moxu-project-select", attr: { "aria-label": "切换作品" } });
    for (const p of this.plugin.projects) {
      select.createEl("option", { text: p.title, value: p.path, attr: p.path === project.path ? { selected: "" } : {} });
    }
    select.addEventListener("change", () => void this.plugin.selectProject(select.value));
    const actions = titleRow.createDiv({ cls: "moxu-header-actions" });
    this.iconButton(actions, "refresh", "刷新", () => void this.refresh());
    this.iconButton(actions, "export", "导出干净 Markdown", () => void this.plugin.exportManuscript());
    const more = this.iconButton(actions, "more-horizontal", "作品与更多操作", () => this.projectMenu(more));

    const stats = header.createDiv({ cls: "moxu-stats" });
    this.stat(stats, "手稿", `${total.toLocaleString()} 字`);
    this.stat(stats, "章节", `${chapters.length}`);
    this.stat(stats, "今日", `${todayWords} / ${goal}`);
    const progress = stats.createDiv({ cls: "moxu-goal", attr: { role: "progressbar", "aria-label": "今日目标", "aria-valuemin": "0", "aria-valuemax": String(goal), "aria-valuenow": String(Math.min(todayWords, goal)) } });
    progress.createSpan({ cls: "moxu-goal-fill" }).style.width = `${Math.min(100, todayWords / goal * 100)}%`;

    const nav = shell.createEl("nav", { cls: "moxu-tabs", attr: { "aria-label": "写作台视图" } });
    const tabs: { id: Tab; label: string; count?: number }[] = [
      { id: "chapters", label: "章节", count: chapters.length },
      { id: "outline", label: "大纲", count: snapshot.arcs.length || undefined },
      { id: "changes", label: "变化", count: snapshot.changes.filter((change) => change.status === "actual").length || undefined },
      { id: "bible", label: "设定", count: snapshot.entities.length },
      { id: "context", label: "上下文", count: snapshot.entities.length },
      { id: "threads", label: "伏笔", count: snapshot.threads.filter((t) => t.status === "open").length },
      { id: "checks", label: "核对", count: this.issues().length },
    ];
    for (const item of tabs) {
      const button = nav.createEl("button", {
        cls: `moxu-tab ${this.tab === item.id ? "is-active" : ""}`,
        attr: { role: "tab", "aria-selected": this.tab === item.id ? "true" : "false" },
      });
      button.createSpan({ text: item.label });
      if (item.count !== undefined) button.createSpan({ cls: "moxu-count", text: String(item.count) });
      button.addEventListener("click", () => { this.tab = item.id; this.render(); });
    }

    const content = shell.createEl("main", { cls: "moxu-main" });
    if (this.tab === "chapters") {
      this.renderChapters(content, chapters);
      if (this.filter && searchHasFocus) {
        const input = content.querySelector<HTMLInputElement>(".moxu-search");
        input?.focus();
        input?.setSelectionRange(input.value.length, input.value.length);
      }
    }
    if (this.tab === "outline") this.renderOutline(content, chapters);
    if (this.tab === "changes") this.renderChanges(content, chapters);
    if (this.tab === "bible") this.renderBible(content);
    if (this.tab === "context") this.renderContext(content, chapters);
    if (this.tab === "threads") this.renderThreads(content);
    if (this.tab === "checks") this.renderChecks(content);

    const footer = shell.createEl("footer", { cls: "moxu-footer" });
    footer.createSpan({ text: "文件即真相 · 修改仅写入你确认的属性" });
    const projectFile = footer.createEl("button", { cls: "moxu-link", text: "作品设置" });
    projectFile.addEventListener("click", () => this.plugin.editProject(project));
  }

  private stat(parent: HTMLElement, label: string, value: string) {
    const item = parent.createDiv({ cls: "moxu-stat" });
    item.createSpan({ text: label });
    item.createEl("strong", { text: value });
  }

  private iconButton(parent: HTMLElement, name: string, label: string, onClick: () => void) {
    const button = parent.createEl("button", { cls: "moxu-icon-button", attr: { "aria-label": label } });
    button.append(icon(name, 16));
    setTooltip(button, label);
    button.addEventListener("click", onClick);
    return button;
  }

  private showMenu(menu: Menu, anchor: HTMLElement) {
    const rect = anchor.getBoundingClientRect();
    menu.showAtMouseEvent(new MouseEvent("click", { clientX: rect.left, clientY: rect.bottom }));
  }

  /** Everything project-level in one place, so the palette is not required. */
  private projectMenu(anchor: HTMLElement) {
    const menu = new Menu();
    menu.addItem((item) => item.setTitle("新建作品").onClick(() => void this.plugin.createProject()));
    menu.addItem((item) => item.setTitle("接管现有作品").onClick(() => void this.plugin.adoptProject()));
    menu.addItem((item) => item.setTitle("生成 Bases 视图").onClick(() => void this.plugin.generateBases()));
    if (this.project) menu.addItem((item) => item.setTitle("作品设置").onClick(() => this.plugin.editProject(this.project!)));
    menu.addItem((item) => item.setTitle("跟随当前笔记所在作品")
      .setChecked(this.plugin.settings.followActiveNote)
      .onClick(() => void this.plugin.setFollowActiveNote(!this.plugin.settings.followActiveNote)));
    this.showMenu(menu, anchor);
  }

  /** Inline outline editor: one field, no modal, prose untouched. */
  private editOutlineInline(paragraph: HTMLElement, chapter: ChapterRecord) {
    const main = paragraph.parentElement;
    if (!main) return;
    const wrap = main.createDiv({ cls: "moxu-inline-outline" });
    const editor = wrap.createEl("textarea", {
      cls: "moxu-textarea",
      attr: { rows: "3", "aria-label": `${chapter.title} 的章纲` },
    });
    editor.value = chapter.outline ?? "";
    wrap.createEl("p", { cls: "moxu-muted", text: "Ctrl/⌘+Enter 或失焦保存，Esc 取消；只写入 outline，不改正文。" });
    paragraph.replaceWith(wrap);
    let done = false;
    const commit = async () => {
      if (done) return;
      done = true;
      try {
        await this.plugin.saveOutline(chapter, editor.value);
        this.render();
      } catch (error) {
        done = false;
        new Notice(error instanceof Error ? error.message : String(error), 9000);
        editor.focus();
      }
    };
    const cancel = () => {
      if (done) return;
      done = true;
      this.render();
    };
    editor.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Escape") { event.preventDefault(); cancel(); }
      else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void commit(); }
    });
    editor.addEventListener("blur", () => void commit());
    wrap.addEventListener("click", (event) => event.stopPropagation());
    editor.focus();
  }

  private renderWelcome(root: HTMLElement) {
    const wrap = root.createDiv({ cls: "moxu-welcome" });
    wrap.createDiv({ cls: "moxu-welcome-mark", text: "墨" });
    wrap.createEl("h1", { text: "把旧稿接进来，继续写" });
    wrap.createEl("p", { text: "不拆分正文、不隐藏 ID、不建立第二份剧情数据库。墨序只读取你的 Markdown，并在你确认后补充原生属性。" });
    const primary = wrap.createEl("button", { cls: "mod-cta moxu-primary", text: "接管现有作品" });
    primary.addEventListener("click", () => void this.plugin.adoptProject());
    const secondary = wrap.createEl("button", { cls: "moxu-secondary", text: "新建作品" });
    secondary.addEventListener("click", () => void this.plugin.createProject());
    const active = this.app.workspace.getActiveFile();
    if (active?.parent && !this.plugin.projectForPath(active.path)) {
      const quick = wrap.createEl("button", {
        cls: "moxu-secondary",
        text: `接管当前文件夹：${active.parent.path || "vault 根目录"}`,
      });
      quick.addEventListener("click", () => void this.plugin.adoptProject({
        folder: active.parent!.path,
        title: active.parent!.name,
      }));
    }
    const hints = wrap.createDiv({ cls: "moxu-welcome-hints" });
    hints.createSpan({ text: "章节 = 正文文件夹中的 Markdown" });
    hints.createSpan({ text: "关系 = [[双链]] + frontmatter" });
    hints.createSpan({ text: "排序 = 可预览的 order 属性" });
  }

  private renderChapters(parent: HTMLElement, chapters: ChapterRecord[]) {
    const toolbar = parent.createDiv({ cls: "moxu-toolbar" });
    const search = toolbar.createEl("input", {
      cls: "moxu-search",
      attr: { type: "search", placeholder: "筛选章节、人物或摘要", "aria-label": "筛选章节" },
    });
    search.value = this.filter;
    search.addEventListener("input", () => { this.filter = search.value; this.visibleLimit = 100; this.render(); });
    const add = toolbar.createEl("button", { cls: "moxu-button", text: "新章节" });
    add.prepend(icon("plus", 14));
    add.addEventListener("click", () => void this.plugin.createChapter());
    const sort = toolbar.createEl("button", { cls: "moxu-button", text: "整理顺序" });
    sort.prepend(icon("sort", 14));
    sort.addEventListener("click", () => void this.plugin.openReorder());

    const list = parent.createDiv({ cls: "moxu-chapter-list", attr: { role: "list" } });
    const query = this.filter.trim().toLocaleLowerCase();
    const visible = chapters.filter((c) => !query || [c.title, c.summary, c.status, ...c.characters].join(" ").toLocaleLowerCase().includes(query));
    if (visible.length === 0) {
      this.emptyState(list, query ? "没有匹配的章节" : "正文文件夹还是空的", query ? "换一个关键词。" : "新建第一章，或把已有 Markdown 放进作品的正文文件夹。");
      return;
    }

    const active = this.app.workspace.getActiveFile()?.path;
    const rendered = visible.slice(0, this.visibleLimit);
    rendered.forEach((chapter) => {
      const item = list.createEl("article", {
        cls: `moxu-chapter ${active === chapter.path ? "is-active" : ""}`,
        attr: { role: "listitem", tabindex: "0", "data-path": chapter.path },
      });
      const rail = item.createDiv({ cls: "moxu-chapter-rail" });
      rail.createSpan({ cls: "moxu-chapter-index", text: String(chapters.indexOf(chapter) + 1).padStart(2, "0") });
      const main = item.createDiv({ cls: "moxu-chapter-main" });
      const line = main.createDiv({ cls: "moxu-chapter-title-line" });
      line.createEl("h3", { text: chapter.title });
      const outlineButton = line.createEl("button", {
        cls: "moxu-link moxu-chapter-outline-button",
        text: chapter.outline ? "章纲" : "+ 章纲",
        attr: { "aria-label": `编辑 ${chapter.title} 的章纲` },
      });
      outlineButton.addEventListener("click", (event) => {
        event.stopPropagation();
        void this.plugin.openOutline(chapter);
      });
      const status = line.createEl("button", { cls: `moxu-status status-${chapter.status}`, text: this.statusLabel(chapter.status), attr: { "aria-label": `修改 ${chapter.title} 的状态` } });
      status.addEventListener("click", (event) => {
        event.stopPropagation();
        this.statusMenu(status, chapter);
      });
      const meta = main.createDiv({ cls: "moxu-chapter-meta" });
      meta.createSpan({ text: `${chapter.wordCount.toLocaleString()} 字` });
      if (chapter.pov) meta.createSpan({ text: `视角 · ${this.plugin.repo.displayTitle(chapter.pov)}` });
      if (chapter.characters.length) meta.createSpan({ text: chapter.characters.slice(0, 3).map((p) => this.plugin.repo.displayTitle(p)).join(" / ") });
      if (chapter.order === undefined) meta.createSpan({ cls: "moxu-soft-warning", text: "文件名排序" });
      if (chapter.outline) main.createEl("p", { cls: "moxu-chapter-summary moxu-chapter-outline", text: `章纲 · ${chapter.outline}` });
      else if (chapter.summary) main.createEl("p", { cls: "moxu-chapter-summary", text: chapter.summary });
      const craft = [chapter.goal, chapter.conflict, chapter.outcome, chapter.hook].filter(Boolean);
      if (craft.length) {
        const beats = main.createDiv({ cls: "moxu-beats" });
        if (chapter.goal) beats.createSpan({ text: `目标 ${chapter.goal}` });
        if (chapter.outcome) beats.createSpan({ text: `结果 ${chapter.outcome}` });
        if (chapter.hook) beats.createSpan({ text: `钩子 ${chapter.hook}` });
      }
      const open = () => void this.plugin.repo.open(chapter.path);
      item.addEventListener("click", open);
      item.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); }
      });
      item.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        const menu = new Menu();
        menu.addItem((entry) => entry.setTitle("打开章节").onClick(open));
        menu.addItem((entry) => entry.setTitle("编辑全部属性（中文）").onClick(() => void this.plugin.editChapterProperties(chapter)));
        menu.addItem((entry) => entry.setTitle("在新分屏打开").onClick(() => void this.plugin.repo.open(chapter.path, true)));
        menu.addItem((entry) => entry.setTitle("复制 wikilink").onClick(() => {
          void navigator.clipboard.writeText(`[[${chapter.path.replace(/\.md$/i, "")}|${chapter.title}]]`);
          new Notice("已复制章节链接");
        }));
        menu.showAtMouseEvent(event);
      });
    });
    if (visible.length > rendered.length) {
      const more = parent.createEl("button", {
        cls: "moxu-button moxu-load-more",
        text: `再显示 ${Math.min(100, visible.length - rendered.length)} 章（剩余 ${visible.length - rendered.length}）`,
      });
      more.addEventListener("click", () => {
        this.visibleLimit += 100;
        this.render();
      });
    }
  }

  private statusMenu(anchor: HTMLElement, chapter: ChapterRecord) {
    const menu = new Menu();
    for (const status of ["outlined", "draft", "revising", "final", "archived"]) {
      menu.addItem((item) => item.setTitle(this.statusLabel(status)).setChecked(chapter.status === status).onClick(async () => {
        await this.plugin.updateChapter(chapter, "status", status);
      }));
    }
    menu.showAtMouseEvent(new MouseEvent("click", { clientX: anchor.getBoundingClientRect().left, clientY: anchor.getBoundingClientRect().bottom }));
  }

  private statusLabel(status: string): string {
    return ({ outlined: "章纲", draft: "初稿", revising: "修订", final: "定稿", archived: "归档" } as Record<string, string>)[status] ?? status;
  }

  private renderOutline(parent: HTMLElement, chapters: ChapterRecord[]) {
    const snapshot = this.plugin.snapshot!;
    const toolbar = parent.createDiv({ cls: "moxu-toolbar" });
    toolbar.createEl("h2", { cls: "moxu-toolbar-title", text: "先写要发生什么，再打开正文" });
    const addArc = toolbar.createEl("button", { cls: "moxu-button", text: "新卷/弧" });
    addArc.prepend(icon("plus", 14));
    addArc.addEventListener("click", () => void this.plugin.createArc());

    const premise = parent.createDiv({ cls: "moxu-premise" });
    premise.createSpan({ text: "故事前提" });
    const premiseText = premise.createEl("button", { cls: "moxu-link", text: snapshot.project.premise || "用一句话写清：谁，想要什么，被什么阻止，失败会失去什么。" });
    premiseText.addEventListener("click", () => void this.plugin.editPremise());

    const groups = arcProgress(chapters, snapshot.arcs);
    if (!chapters.length) {
      this.emptyState(parent, "还没有章节", "可先新建卷，再新建章节；也可以直接接管已有正文，不需要先填完大纲。");
    }
    for (const group of groups) {
      const section = parent.createEl("section", { cls: "moxu-arc-group" });
      const head = section.createDiv({ cls: "moxu-arc-head" });
      const title = head.createEl("button", { cls: "moxu-link", text: group.arc.title });
      title.addEventListener("click", () => {
        if (group.arc.path) void this.plugin.repo.open(group.arc.path);
      });
      head.createSpan({ cls: "moxu-muted", text: `${group.chapters.length} 章` });
      if (group.arc.path) {
        const edit = head.createEl("button", { cls: "moxu-link", text: "编辑卷目标" });
        edit.addEventListener("click", () => void this.plugin.editArc(group.arc));
      }
      const addHere = head.createEl("button", { cls: "moxu-link", text: "在此卷新建章节" });
      addHere.addEventListener("click", () => void this.plugin.createChapter({ arcPath: group.arc.path || undefined }));
      if (group.missing) section.createEl("p", { cls: "moxu-soft-warning", text: `找不到卷 [[${group.missing}]]；这些章节暂归入未分卷，不会丢失。` });
      if (group.arc.goal) section.createEl("p", { cls: "moxu-arc-goal", text: group.arc.goal });
      const list = section.createDiv({ cls: "moxu-outline-list" });
      for (const chapter of group.chapters) {
        const completion = planningCompletion(chapter);
        const row = list.createEl("article", { cls: "moxu-outline-row" });
        const main = row.createDiv({ cls: "moxu-outline-main", attr: { tabindex: "0" } });
        const line = main.createDiv({ cls: "moxu-outline-title" });
        line.createEl("h3", { text: chapter.title });
        const badges = line.createDiv({ cls: "moxu-outline-badges" });
        badges.createSpan({ cls: completion.hasOutline ? "is-ready" : "moxu-muted", text: completion.hasOutline ? "章纲" : "无章纲" });
        badges.createSpan({ cls: completion.hasActualSummary ? "is-ready" : "moxu-muted", text: completion.hasActualSummary ? "已摘要" : "未摘要" });
        if (completion.hasProse) badges.createSpan({ text: `${chapter.wordCount} 字` });
        const text = chapter.outline || chapter.goal || chapter.summary || "只有标题；可以先写一句计划，也可以直接开始正文。";
        const paragraph = main.createEl("p", { cls: chapter.outline || chapter.goal || chapter.summary ? "" : "moxu-muted", text: text.slice(0, 220) });
        const open = () => void this.plugin.openOutline(chapter);
        main.addEventListener("click", open);
        main.addEventListener("keydown", (event) => { if (event.key === "Enter") open(); });
        const actions = row.createDiv({ cls: "moxu-outline-actions" });
        const arcSelect = actions.createEl("select", { cls: "moxu-outline-arc", attr: { "aria-label": `${chapter.title} 所属卷` } });
        arcSelect.createEl("option", { text: "未分卷", value: "" });
        if (chapter.arc?.startsWith("missing:")) {
          arcSelect.createEl("option", { text: `${chapter.arc.slice(8)}（未找到）`, value: chapter.arc, attr: { selected: "" } });
        }
        for (const arc of snapshot.arcs) {
          arcSelect.createEl("option", { text: arc.title, value: arc.path, attr: chapter.arc === arc.path ? { selected: "" } : {} });
        }
        arcSelect.addEventListener("change", () => {
          if (arcSelect.value.startsWith("missing:")) { arcSelect.value = chapter.arc ?? ""; return; }
          void this.plugin.setChapterArc(chapter, arcSelect.value);
        });
        const outlineButton = actions.createEl("button", { cls: "moxu-button", text: chapter.outline ? "改章纲" : "写章纲" });
        outlineButton.addEventListener("click", () => this.editOutlineInline(paragraph, chapter));
        const write = actions.createEl("button", { cls: "moxu-button", text: "写作" });
        write.addEventListener("click", () => void this.plugin.repo.open(chapter.path));
      }
    }
  }

  private renderChanges(parent: HTMLElement, chapters: ChapterRecord[]) {
    const snapshot = this.plugin.snapshot!;
    const characters = snapshot.entities.filter((entity) => entity.kind === "character");
    const toolbar = parent.createDiv({ cls: "moxu-toolbar" });
    toolbar.createEl("h2", { cls: "moxu-toolbar-title", text: "记录选择、代价与之后的不同" });
    const add = toolbar.createEl("button", { cls: "moxu-button", text: "新变化" });
    add.prepend(icon("plus", 14));
    add.addEventListener("click", () => void this.plugin.createChange());

    const filters = parent.createDiv({ cls: "moxu-change-filters" });
    filters.createSpan({ text: "人物" });
    const select = filters.createEl("select", { attr: { "aria-label": "按人物筛选变化" } });
    select.createEl("option", { text: "全部人物", value: "" });
    for (const character of characters) {
      select.createEl("option", {
        text: character.title,
        value: character.path,
        attr: this.changeCharacter === character.path ? { selected: "" } : {},
      });
    }
    if (this.changeCharacter && !characters.some((entity) => entity.path === this.changeCharacter)) {
      select.createEl("option", { text: this.plugin.repo.displayTitle(this.changeCharacter), value: this.changeCharacter, attr: { selected: "" } });
    }
    select.addEventListener("change", () => { this.changeCharacter = select.value || undefined; this.render(); });
    filters.createSpan({ cls: "moxu-muted", text: "可按人物筛选；章节顺序只用于查找，不代表故事时间。" });

    const changes = this.changeCharacter
      ? changesForCharacter(snapshot.changes, this.changeCharacter)
      : [...snapshot.changes];
    const order = new Map(sortChapters(chapters).map((chapter, index) => [chapter.path, index]));
    changes.sort((a, b) => {
      const ai = a.chapter && !a.chapter.startsWith("missing:") ? order.get(a.chapter) : undefined;
      const bi = b.chapter && !b.chapter.startsWith("missing:") ? order.get(b.chapter) : undefined;
      return (ai ?? Number.MAX_SAFE_INTEGER) - (bi ?? Number.MAX_SAFE_INTEGER) || a.title.localeCompare(b.title, "zh-CN");
    });

    if (!changes.length) {
      this.emptyState(
        parent,
        this.changeCharacter ? "这个人物还没有变化记录" : "还没有人物变化记录",
        "可从本章的一次选择、一次有意不行动或一次认知变化开始。无需填满所有字段，也不必每章都有记录。",
      );
      return;
    }

    const list = parent.createDiv({ cls: "moxu-change-list" });
    for (const change of changes) {
      const card = list.createEl("article", { cls: `moxu-change-card change-${change.status}` });
      const head = card.createDiv({ cls: "moxu-change-head" });
      const title = head.createEl("button", { cls: "moxu-link moxu-change-title", text: change.title });
      title.addEventListener("click", () => this.plugin.editChange(change));
      head.createSpan({
        cls: `moxu-change-kind ${change.status === "actual" ? "is-actual" : "is-planned"}`,
        text: change.status === "actual" ? "成稿事实" : change.status === "planned" ? "计划中" : change.status ? `旧状态：${change.status}` : "未设置状态",
      });
      const source = card.createDiv({ cls: "moxu-change-source" });
      if (change.chapter && !change.chapter.startsWith("missing:")) {
        const chapterButton = source.createEl("button", { cls: "moxu-link", text: `来源：${this.plugin.repo.displayTitle(change.chapter)}` });
        chapterButton.addEventListener("click", () => void this.plugin.repo.open(change.chapter!));
      } else {
        source.createSpan({ cls: "moxu-soft-warning", text: change.chapter ? `来源未解析：${change.chapter.slice(8)}` : "尚未指定来源章节" });
      }
      if (change.evidence) source.createSpan({ text: `定位：${change.evidence}` });

      if (change.characters.length) {
        const people = card.createDiv({ cls: "moxu-change-people" });
        for (const reference of change.characters) {
          const name = reference.startsWith("missing:") ? reference.slice(8) : this.plugin.repo.displayTitle(reference);
          const person = people.createEl("button", { cls: "moxu-chip", text: name, attr: { "aria-label": `只看 ${name} 的变化` } });
          person.addEventListener("click", () => { this.changeCharacter = reference; this.render(); });
        }
      }

      const details = change.status === "actual"
        ? [
            ["压力", change.pressure], ["实际选择", change.choice], ["有意不行动", change.inaction],
            ["可观察行动", change.action], ["直接后果", change.consequence], ["代价", change.cost],
            ["之后", change.after],
          ] as const
        : change.status === "planned"
          ? [["压力", change.pressure], ["计划", change.plan], ["可选做法", change.options]] as const
          : [
              ["压力", change.pressure], ["计划", change.plan], ["实际选择", change.choice],
              ["直接后果", change.consequence], ["之后", change.after],
            ] as const;
      for (const [label, value] of details) {
        if (!value) continue;
        const row = card.createDiv({ cls: "moxu-change-detail" });
        row.createSpan({ text: label });
        row.createEl("p", { text: value });
      }
      if (change.prior.length) {
        const prior = card.createDiv({ cls: "moxu-change-prior" });
        prior.createSpan({ text: "显式前因" });
        for (const reference of change.prior) {
          const record = snapshot.changes.find((item) => item.path === reference);
          const button = prior.createEl("button", {
            cls: "moxu-link",
            text: record?.title ?? (reference.startsWith("missing:") ? reference.slice(8) : reference),
          });
          button.addEventListener("click", () => {
            if (record) this.plugin.editChange(record);
            else new Notice("找不到这条前因记录；可在“核对”中查看。");
          });
        }
      }
      const actions = card.createDiv({ cls: "moxu-change-actions" });
      actions.createEl("button", { cls: "moxu-link", text: "编辑中文属性" }).addEventListener("click", () => this.plugin.editChange(change));
      actions.createEl("button", { cls: "moxu-link", text: "打开原笔记" }).addEventListener("click", () => void this.plugin.repo.open(change.path));
    }
  }

  private renderBible(parent: HTMLElement) {
    const snapshot = this.plugin.snapshot!;
    const entities = snapshot.entities;
    const toolbar = parent.createDiv({ cls: "moxu-toolbar moxu-bible-tools" });
    toolbar.createEl("h2", { cls: "moxu-toolbar-title", text: "设定服务于选择与代价" });
    const addEntity = toolbar.createEl("button", { cls: "moxu-button", text: "新建设定" });
    addEntity.prepend(icon("plus", 14));
    addEntity.addEventListener("click", (event) => {
      const menu = new Menu();
      for (const [kind, label] of [
        ["character", "人物"], ["background", "故事背景"], ["location", "地点"],
        ["faction", "势力"], ["item", "物品"], ["rule", "世界规则"],
      ] as const) {
        menu.addItem((item) => item.setTitle(label).onClick(() => void this.plugin.createEntity(kind)));
      }
      const rect = addEntity.getBoundingClientRect();
      menu.showAtMouseEvent(new MouseEvent("click", { clientX: rect.left, clientY: rect.bottom }));
      event.stopPropagation();
    });
    if (!entities.length) {
      this.emptyState(parent, "还没有设定笔记", "从一个正在做选择的人物或一条会限制情节的世界规则开始，不必先建完整百科。");
      return;
    }
    const groups: { kind: EntityRecord["kind"]; label: string }[] = [
      { kind: "character", label: "人物" },
      { kind: "background", label: "故事背景" },
      { kind: "location", label: "地点" },
      { kind: "faction", label: "势力" },
      { kind: "item", label: "物品" },
      { kind: "rule", label: "世界规则" },
      { kind: "entity", label: "其他设定" },
    ];
    for (const group of groups) {
      const items = entities.filter((entity) => entity.kind === group.kind);
      if (!items.length) continue;
      const section = parent.createEl("section", { cls: "moxu-bible-group" });
      section.createEl("h3", { text: `${group.label} · ${items.length}` });
      for (const entity of items) {
        const card = section.createEl("article", { cls: "moxu-entity-card" });
        const head = card.createDiv({ cls: "moxu-entity-card-head" });
        const open = head.createEl("button", { cls: "moxu-link moxu-entity-title", text: entity.title });
        open.addEventListener("click", () => void this.plugin.repo.open(entity.path));
        const changeCount = changesForCharacter(snapshot.changes, entity.path).length;
        if (entity.kind === "character") {
          const changes = head.createEl("button", { cls: "moxu-link", text: changeCount ? `变化 ${changeCount}` : "记变化" });
          changes.addEventListener("click", () => {
            if (changeCount) {
              this.changeCharacter = entity.path;
              this.tab = "changes";
              this.render();
            } else {
              void this.plugin.createChange(undefined, entity.path);
            }
          });
        }
        const edit = head.createEl("button", { cls: "moxu-link", text: "编辑要点" });
        edit.addEventListener("click", () => void this.plugin.editEntity(entity));
        const detail = entity.desire || entity.rule || entity.summary || entity.state;
        if (detail) card.createEl("p", { text: detail.slice(0, 180) });
        const constraints = [entity.fear && `恐惧 ${entity.fear}`, entity.boundary && `边界 ${entity.boundary}`, entity.cost && `代价 ${entity.cost}`, entity.limit && `限制 ${entity.limit}`].filter(Boolean);
        if (constraints.length) {
          const row = card.createDiv({ cls: "moxu-entity-constraints" });
          for (const text of constraints.slice(0, 2)) row.createSpan({ text: text!.slice(0, 100) });
        }
      }
    }
  }

  private renderContext(parent: HTMLElement, chapters: ChapterRecord[]) {
    const activePath = this.app.workspace.getActiveFile()?.path;
    const active = chapters.find((c) => c.path === activePath) ?? chapters[0];
    if (!active) {
      this.emptyState(parent, "还没有可核对的章节", "先打开或新建一章。");
      return;
    }
    const snapshot = this.plugin.snapshot!;
    const currentChars = [...new Set(active.characters)]
      .filter((path) => path !== active.pov)
      .map((p) => snapshot.entities.find((e) => e.path === p || e.title === p))
      .filter((e): e is EntityRecord => !!e);
    const location = snapshot.entities.find((e) => e.path === active.location);
    const planning = planningContext(active, chapters, snapshot.entities, snapshot.arcs);
    const changes = changeContext(active, snapshot.changes);
    const wrap = parent.createDiv({ cls: "moxu-context" });
    const switcher = wrap.createDiv({ cls: "moxu-context-chapter" });
    switcher.createSpan({ text: "当前章节" });
    const select = switcher.createEl("select", { attr: { "aria-label": "选择上下文章节" } });
    for (const c of chapters) select.createEl("option", { text: c.title, value: c.path, attr: c.path === active.path ? { selected: "" } : {} });
    select.addEventListener("change", () => void this.plugin.repo.open(select.value));

    const sectionTitle = wrap.createDiv({ cls: "moxu-section-heading" });
    sectionTitle.createEl("h2", { text: "写作前只需看这几项" });
    const editActions = sectionTitle.createDiv({ cls: "moxu-section-actions" });
    editActions.createEl("button", { cls: "moxu-link", text: "全部属性" }).addEventListener("click", () => void this.plugin.editChapterProperties(active));
    editActions.createEl("button", { cls: "moxu-link", text: "编辑章纲" }).addEventListener("click", () => void this.plugin.openOutline(active));

    const povEntity = active.pov ? this.entityByName(active.pov) : undefined;
    this.contextCard(wrap, "视角", povEntity ? [povEntity] : [], "本章尚未指定视角。点“全部属性”即可搜索或输入人物；视角不是必填项。");
    this.contextCard(wrap, "在场人物", currentChars, active.characters.length ? "" : "在“全部属性”中多选人物，或直接在正文使用 [[人物名]]。");
    this.contextCard(wrap, "地点", location ? [location] : [], "记录本章地点，便于核对位置与行程。");

    const previous = planning.previous;
    const continuity = wrap.createEl("section", { cls: "moxu-card moxu-previous" });
    continuity.createEl("h3", { text: "上一章衔接" });
    if (previous) {
      continuity.createEl("button", { cls: "moxu-link", text: `← ${previous.title}` }).addEventListener("click", () => void this.plugin.repo.open(previous.path, true));
      if (previous.summary) continuity.createEl("p", { text: previous.summary });
      else continuity.createEl("p", { cls: "moxu-muted", text: "上一章没有实际摘要。可补一两句“发生了什么、留下什么”，不必复述全文；这里不会读取上一章的计划。" });
    } else continuity.createEl("p", { cls: "moxu-muted", text: "这是第一章。" });

    if (active.outline || active.information) {
      const plan = wrap.createEl("section", { cls: "moxu-card moxu-current-plan" });
      plan.createEl("h3", { text: "本章计划" });
      if (active.outline) plan.createEl("p", { text: active.outline });
      if (active.information) plan.createDiv({ cls: "moxu-hook", text: `信息变化：${active.information}` });
      const editPlan = plan.createEl("button", { cls: "moxu-link", text: "编辑完整章纲" });
      editPlan.addEventListener("click", () => void this.plugin.openOutline(active));
    }

    this.contextChanges(wrap, active, changes.plans, changes.actual, changes.unclassified, changes.prior);

    if (planning.rules.length) {
      const rules = wrap.createEl("section", { cls: "moxu-card" });
      rules.createEl("h3", { text: "本章明确关联的规则" });
      for (const rule of planning.rules) {
        const button = rules.createEl("button", { cls: "moxu-entity" });
        button.createSpan({ cls: "moxu-entity-body" }).createEl("strong", { text: `${rule.title} · ${rule.cost ?? rule.limit ?? rule.rule ?? ""}` });
        button.addEventListener("click", () => void this.plugin.repo.open(rule.path, true));
      }
    }

    const facts = wrap.createEl("section", { cls: "moxu-card" });
    facts.createEl("h3", { text: "本章可选择记录的因果" });
    for (const [label, key, hint] of [
      ["具体目标", "goal", "这一场/这一章，视角人物此刻想完成什么？"],
      ["阻力", "conflict", "什么力量正在阻止他？"],
      ["结果与代价", "outcome", "成功、失败，或得到却付出代价。"],
      ["下一章牵引", "hook", "留下什么尚未回答的问题？"],
    ] as const) {
      const row = facts.createDiv({ cls: "moxu-craft-row" });
      row.createSpan({ text: label });
      row.createEl("p", { text: active[key] || hint, cls: active[key] ? "" : "moxu-muted" });
      row.addEventListener("click", () => void this.plugin.editChapterProperties(active, key));
      row.setAttribute("tabindex", "0");
      row.addEventListener("keydown", (event) => { if (event.key === "Enter") void this.plugin.editChapterProperties(active, key); });
    }
  }

  private contextChanges(parent: HTMLElement, chapter: ChapterRecord, plans: ChangeRecord[], actual: ChangeRecord[], unclassified: ChangeRecord[], prior: ChangeRecord[]) {
    const section = parent.createEl("section", { cls: "moxu-card moxu-context-changes" });
    const head = section.createDiv({ cls: "moxu-section-heading" });
    head.createEl("h3", { text: "人物选择与变化" });
    const add = head.createEl("button", { cls: "moxu-link", text: "+ 记录一次变化" });
    add.addEventListener("click", () => void this.plugin.createChange(chapter));
    const renderGroup = (label: string, records: ChangeRecord[], empty: string) => {
      const group = section.createDiv({ cls: "moxu-change-context-group" });
      group.createEl("h4", { text: label });
      if (!records.length) {
        group.createEl("p", { cls: "moxu-muted", text: empty });
        return;
      }
      for (const change of records) {
        const button = group.createEl("button", { cls: "moxu-entity moxu-context-change" });
        const body = button.createSpan({ cls: "moxu-entity-body" });
        body.createEl("strong", { text: change.title });
        const text = change.status === "actual"
          ? [change.choice ?? change.inaction, change.consequence, change.after].filter(Boolean).join("；")
          : change.status === "planned"
            ? change.plan ?? change.pressure ?? change.options
            : [change.plan, change.choice, change.consequence].filter(Boolean).join("；");
        if (text) body.createSpan({ text });
        button.addEventListener("click", () => this.plugin.editChange(change));
      }
    };
    renderGroup("本章计划", plans, "没有计划记录；可直接写正文，不必先填。");
    renderGroup("本章成稿事实", actual, "写完后可记录实际选择与后果；插件不会替你判断正文是否已经证明它。");
    renderGroup("未区分计划/事实", unclassified, "");
    renderGroup("显式前因（仅成稿事实）", prior, "没有显式连接的前因。这里不按上一章顺序自动推测。");
  }

  private entityByName(pathOrName: string): EntityRecord | undefined {
    return this.plugin.snapshot?.entities.find((e) => e.path === pathOrName || e.title === pathOrName);
  }

  private contextCard(parent: HTMLElement, title: string, entities: EntityRecord[], empty: string) {
    const card = parent.createEl("section", { cls: "moxu-card" });
    card.createEl("h3", { text: title });
    if (!entities.length) {
      if (empty) card.createEl("p", { cls: "moxu-muted", text: empty });
      return;
    }
    for (const entity of entities) {
      const button = card.createEl("button", { cls: "moxu-entity" });
      const initial = button.createSpan({ cls: "moxu-entity-avatar", text: entity.title.slice(0, 1) });
      initial.setAttribute("aria-hidden", "true");
      const body = button.createSpan({ cls: "moxu-entity-body" });
      body.createEl("strong", { text: entity.title });
      if (entity.state) body.createSpan({ text: entity.state });
      else if (entity.summary) body.createSpan({ text: entity.summary.slice(0, 100) });
      else body.createSpan({ text: "打开原笔记补充当前状态" });
      button.addEventListener("click", () => void this.plugin.repo.open(entity.path, true));
    }
  }

  private renderThreads(parent: HTMLElement) {
    const toolbar = parent.createDiv({ cls: "moxu-toolbar" });
    toolbar.createEl("h2", { cls: "moxu-toolbar-title", text: "埋设与兑现，都要能回到正文" });
    const add = toolbar.createEl("button", { cls: "moxu-button", text: "新伏笔" });
    add.prepend(icon("plus", 14));
    add.addEventListener("click", () => void this.plugin.createForeshadow());
    const threads = this.plugin.snapshot!.threads;
    if (!threads.length) {
      this.emptyState(parent, "还没有伏笔笔记", "新建一条，或在任意设定笔记中加入 type: foreshadow。插件不会从正文自动猜伏笔。");
      return;
    }
    const list = parent.createDiv({ cls: "moxu-thread-list" });
    for (const thread of threads) {
      const card = list.createEl("article", { cls: `moxu-thread thread-${thread.status}` });
      const head = card.createDiv({ cls: "moxu-thread-head" });
      const title = head.createEl("button", { cls: "moxu-link moxu-thread-title", text: thread.title });
      title.addEventListener("click", () => this.plugin.editThread(thread));
      const editProps = head.createEl("button", { cls: "moxu-link moxu-thread-props", text: "属性" });
      editProps.addEventListener("click", () => this.plugin.editThread(thread));
      const status = head.createEl("button", { cls: `moxu-status status-${thread.status}`, text: ({ open: "未兑现", paid: "已兑现", abandoned: "已放弃" } as Record<string, string>)[thread.status] ?? thread.status });
      status.addEventListener("click", () => {
        const menu = new Menu();
        for (const value of ["open", "paid", "abandoned"]) menu.addItem((item) => item.setTitle(({ open: "未兑现", paid: "已兑现", abandoned: "已放弃" } as Record<string, string>)[value]).onClick(() => void this.plugin.updateThread(thread, "status", value)));
        menu.showAtMouseEvent(new MouseEvent("click", { clientX: status.getBoundingClientRect().left, clientY: status.getBoundingClientRect().bottom }));
      });
      if (thread.summary) card.createEl("p", { cls: "moxu-thread-summary", text: thread.summary });
      const chain = card.createDiv({ cls: "moxu-thread-chain" });
      this.chapterLink(chain, "埋设", thread.planted, thread, "planted");
      chain.append(icon("arrow", 14));
      this.chapterLink(chain, "兑现", thread.payoff, thread, "payoff");
      if (thread.deadline) chain.createSpan({ cls: "moxu-muted", text: `计划：${thread.deadline}` });
    }
  }

  private chapterLink(parent: HTMLElement, label: string, path: string | undefined, thread: ForeshadowRecord, key: "planted" | "payoff") {
    const group = parent.createDiv({ cls: "moxu-thread-node" });
    group.createSpan({ text: label });
    const button = group.createEl("button", { cls: path ? "moxu-link" : "moxu-muted moxu-link", text: path ? this.plugin.repo.displayTitle(path) : "选择章节" });
    button.addEventListener("click", () => void this.plugin.linkThreadChapter(thread.path, key, path, thread.mtime));
  }

  private issues(): ContinuityIssue[] {
    const snapshot = this.plugin.snapshot;
    if (!snapshot) return [];
    const unresolved: Record<string, string[]> = {};
    for (const c of snapshot.chapters) unresolved[c.path] = c.unresolvedLinks ?? [];
    return [
      ...analyzeContinuity(snapshot.chapters, snapshot.threads, unresolved, this.plugin.settings.overdueThreshold),
      ...analyzeChangeContinuity(snapshot.changes, snapshot.chapters),
    ];
  }

  private renderChecks(parent: HTMLElement) {
    const toolbar = parent.createDiv({ cls: "moxu-toolbar" });
    toolbar.createEl("h2", { cls: "moxu-toolbar-title", text: "核对线索，不替你审判文学" });
    const refresh = toolbar.createEl("button", { cls: "moxu-button", text: "重新扫描" });
    refresh.prepend(icon("refresh", 14));
    refresh.addEventListener("click", () => void this.refresh());
    const issues = this.issues();
    if (this.plugin.snapshot!.invalid.length) {
      for (const invalid of this.plugin.snapshot!.invalid) {
        issues.push({ code: "invalid-yaml", severity: "warning", path: invalid.path, message: invalid.message });
      }
    }
    if (!issues.length) {
      this.emptyState(parent, "没有发现结构性问题", "这不代表稿件没有文学或逻辑问题；只说明顺序、伏笔证据和链接目标没有触发当前规则。");
      return;
    }
    const list = parent.createDiv({ cls: "moxu-issue-list" });
    for (const issue of issues) {
      const item = list.createEl("article", { cls: `moxu-issue severity-${issue.severity}` });
      item.createSpan({ cls: "moxu-issue-dot", attr: { "aria-hidden": "true" } });
      const body = item.createDiv({ cls: "moxu-issue-body" });
      body.createEl("p", { text: issue.message });
      const meta = body.createDiv({ cls: "moxu-issue-meta" });
      const file = meta.createEl("button", { cls: "moxu-link", text: this.plugin.repo.displayTitle(issue.path) });
      file.addEventListener("click", () => void this.plugin.repo.open(issue.path));
      if (issue.evidence) meta.createSpan({ text: issue.evidence });
      if (issue.chapterPath && issue.chapterPath !== issue.path) {
        const jump = meta.createEl("button", { cls: "moxu-link", text: "定位章节" });
        jump.addEventListener("click", () => void this.plugin.repo.open(issue.chapterPath!));
      }
    }
  }

  private emptyState(parent: HTMLElement, title: string, description: string) {
    const empty = parent.createDiv({ cls: "moxu-empty" });
    empty.createEl("h3", { text: title });
    empty.createEl("p", { text: description });
  }

  async selectChapter(path: string) {
    if (!this.plugin.snapshot?.chapters.some((c) => c.path === path)) return;
    if (this.tab === "context") this.render();
    else {
      this.contentEl.querySelectorAll(".moxu-chapter").forEach((el) => el.toggleClass("is-active", el.getAttribute("data-path") === path));
    }
  }

  override async onClose() {
    clearTimeout(this.refreshTimer);
  }
}
