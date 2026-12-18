// @vitest-environment happy-dom

import { beforeAll, describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { TFile } from "obsidian";
import { MoxuView } from "../src/ui/view";
import { renderReferencePanel, defaultReferenceState, type ReferenceActions, type ReferencePanelState } from "../src/ui/reference-ui";
import { ChecksController } from "../src/ui/checks-ui";
import { resolveWritingModeFocus } from "../src/ui/focus";
import { FreshScanCoordinator } from "../src/vault/fresh-scan";
import type { VaultSnapshot } from "../src/vault/repository";
import type { ChapterRecord, EntityRecord } from "../src/domain/types";
import type { ChangeRecord } from "../src/domain/changes";
import type MoxuPlugin from "../main";

beforeAll(() => {
  const window = new Window();
  for (const key of ["document", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "requestAnimationFrame", "Node", "Event", "InputEvent", "MouseEvent", "window"] as const) {
    Object.assign(globalThis, { [key]: window[key as keyof Window] });
  }
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.empty = function (this: HTMLElement) { this.replaceChildren(); };
  proto.addClass = function (this: HTMLElement, ...classes: string[]) { this.classList.add(...classes); };
  proto.removeClass = function (this: HTMLElement, ...classes: string[]) { this.classList.remove(...classes); };
  proto.toggleClass = function (this: HTMLElement, name: string, force?: boolean) { this.classList.toggle(name, force); };
  proto.setText = function (this: HTMLElement, text: string) { this.textContent = text; };
  proto.createDiv = function (this: HTMLElement, options?: { cls?: string; text?: string; attr?: Record<string, string> }) {
    const el = this.ownerDocument.createElement("div");
    if (options?.cls) el.className = options.cls;
    if (options?.text) el.textContent = options.text;
    for (const [key, value] of Object.entries(options?.attr ?? {})) el.setAttribute(key, value);
    this.append(el);
    return el;
  };
  proto.createSpan = function (this: HTMLElement, options?: { cls?: string; text?: string; attr?: Record<string, string> }) {
    const el = this.ownerDocument.createElement("span");
    if (options?.cls) el.className = options.cls;
    if (options?.text) el.textContent = options.text;
    for (const [key, value] of Object.entries(options?.attr ?? {})) el.setAttribute(key, value);
    this.append(el);
    return el;
  };
  proto.createEl = function (this: HTMLElement, tag: string, options?: { cls?: string; text?: string; attr?: Record<string, string> }) {
    const el = this.ownerDocument.createElement(tag);
    if (options?.cls) el.className = options.cls;
    if (options?.text) el.textContent = options.text;
    for (const [key, value] of Object.entries(options?.attr ?? {})) {
      if (key === "type" && tag === "input") (el as HTMLInputElement).type = value;
      else el.setAttribute(key, value);
    }
    this.append(el);
    return el;
  };
});

function chapter(path: string, title: string, order: number | undefined, body = "正文"): ChapterRecord {
  return {
    path, title, order, status: "draft", characters: [], links: [], linkedPaths: [],
    body: `---\ntype: chapter\n---\n${body}`, wordCount: body.length, mtime: 1, size: body.length,
    contentSha256: `old-${path}`,
  };
}

function entity(path = "书/人物/林澈.md"): EntityRecord {
  return {
    path, title: "林澈", kind: "character", aliases: [], mtime: 1, links: [],
    state: "保持沉默", desire: "查明旧册", fear: "失去同伴",
  };
}

function project() {
  return { path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "测试书", dailyGoal: 1000 };
}

function snapshot(chapters: ChapterRecord[], entities: EntityRecord[] = [], changes: ChangeRecord[] = []): VaultSnapshot {
  return { project: project(), chapters, entities, threads: [], arcs: [], changes, invalid: [] };
}

function referenceActions(overrides: Partial<ReferenceActions> = {}): ReferenceActions {
  return {
    openChapter: vi.fn(), openChapterProperty: vi.fn(), openChapterLine: vi.fn(), editChange: vi.fn(),
    openNote: vi.fn(), filterChangesByCharacter: vi.fn(), searchChangesByName: vi.fn(),
    showUnlinkedMentions: vi.fn(), showStructure: vi.fn(), reviewForEntry: () => undefined,
    ...overrides,
  };
}

function renderReferences(host: HTMLElement, snap: VaultSnapshot, actions = referenceActions(), state = defaultReferenceState()): ReferencePanelState {
  renderReferencePanel(host, {
    snapshot: snap, project: snap.project, entity: snap.entities[0], actions, allMarkdownPaths: [],
  }, state);
  return state;
}

function findButton(root: ParentNode, text: string): HTMLButtonElement {
  const button = [...root.querySelectorAll("button")].find((item) => item.textContent === text);
  expect(button, `应找到按钮：${text}`).toBeTruthy();
  return button as HTMLButtonElement;
}

describe("V040-D01/D02/D05/D07：真实引用 DOM", () => {
  it("D02 首次展开立即渲染范围、筛选、覆盖统计和记录；D05 显示首个有效正文行并可定位", () => {
    const person = entity();
    const first = chapter("书/正文/一.md", "雨夜归港", 1, "prefix\n[[林澈]]收起旧册");
    const snap = snapshot([first], [person]);
    const host = document.createElement("div");
    document.body.append(host);
    const openLine = vi.fn();
    const state = renderReferences(host, snap, referenceActions({ openChapterLine: openLine }));
    const details = host.querySelector<HTMLDetailsElement>(".moxu-reference-section")!;
    expect(details.open).toBe(false);
    expect(host.querySelector(".moxu-reference-body")).toBeNull();

    details.open = true;
    details.dispatchEvent(new Event("toggle"));

    expect(state.open).toBe(true);
    expect(host.querySelector(".moxu-reference-scope")?.textContent).toContain("仅章节 / 人物变化的直接链接");
    expect(host.querySelectorAll(".moxu-reference-filter")).toHaveLength(3);
    expect(host.querySelector(".moxu-reference-coverage")?.textContent).toContain("当前得到 R=1 条引用");
    expect(host.querySelectorAll(".moxu-reference-entry")).toHaveLength(1);
    const lineButton = findButton(host, "正文第 5 行");
    lineButton.click();
    expect(openLine).toHaveBeenCalledWith(first.path, 5);

    // 首次展开后的筛选重绘仍只重建引用挂载节点，不丢失刚生成的内容。
    findButton(host, "章节 1").click();
    expect(host.querySelectorAll(".moxu-reference-entry")).toHaveLength(1);
    expect(host.querySelector(".moxu-reference-body")).toBeTruthy();
  });

  it("D07 章节按 order 数值而非标题字典序；缺失置后，重复 order 标顺序未知且不出现 undefined", () => {
    const person = entity();
    const chapters = [
      chapter("书/正文/100.md", "第100章", 100, "[[林澈]]"),
      chapter("书/正文/10.md", "第10章", 10, "[[林澈]]"),
      chapter("书/正文/2.md", "第2章", 2, "[[林澈]]"),
      chapter("书/正文/未知.md", "未知章", undefined, "[[林澈]]"),
    ];
    const snap = snapshot(chapters, [person]);
    const host = document.createElement("div");
    document.body.append(host);
    const state = defaultReferenceState(true);
    renderReferences(host, snap, referenceActions(), state);
    const titles = [...host.querySelectorAll(".moxu-reference-entry-title")].map((item) => item.textContent);
    expect(titles).toEqual(["第2章", "第10章", "第100章", "未知章"]);
    expect(host.querySelector(".moxu-reference-order")?.textContent).toBe("第 02 章");
    expect(host.textContent).not.toContain("undefined");
    expect([...host.querySelectorAll(".moxu-reference-order")].at(-1)?.textContent).toBe("顺序未知");

    const duplicate = chapter("书/正文/10-copy.md", "重复10", 10, "[[林澈]]");
    const duplicateHost = document.createElement("div");
    document.body.append(duplicateHost);
    renderReferences(duplicateHost, snapshot([...chapters, duplicate], [person]), referenceActions(), defaultReferenceState(true));
    const duplicateRows = [...duplicateHost.querySelectorAll(".moxu-reference-entry")];
    const orderRows = duplicateRows.filter((row) => ["第10章", "重复10"].includes(row.querySelector(".moxu-reference-entry-title")?.textContent ?? ""));
    expect(orderRows.length).toBeGreaterThan(0);
    for (const row of orderRows) expect(row.querySelector(".moxu-reference-order")?.textContent).toBe("顺序未知");
  });

  it("D01 人物主从详情的字段、state、变化、复核与摘录在引用重绘后全部保留", () => {
    const person = entity();
    const source = chapter("书/正文/一.md", "雨夜归港", 1, "[[林澈]]");
    const change: ChangeRecord = {
      path: "书/变化/决定.md", title: "决定", status: "actual", chapter: source.path,
      characters: [person.path], choice: "交出旧册", after: "沉默", prior: [], links: [], mtime: 1,
    };
    const snap = snapshot([source], [person], [change]);
    const view = Object.create(MoxuView.prototype) as MoxuView;
    const content = document.createElement("div");
    Object.assign(view, {
      plugin: {
        snapshot: snap, currentProject: snap.project,
        reviewReceiptData: {}, pluginData: { isBlocked: false },
        repo: { displayTitle: (path: string) => path },
      },
      app: { vault: { getMarkdownFiles: () => [] } },
      contentEl: content,
      referenceStates: new Map(), referenceOpenRequested: new Set(),
      selectedBiblePath: person.path, bibleSort: "appearance",
      focusChapterPath: source.path, confirmedChapterPath: source.path,
      changeCharacter: undefined, tab: "bible",
    });
    const privateView = view as unknown as {
      renderCharacterWorkspace(parent: HTMLElement, characters: EntityRecord[], all: EntityRecord[]): void;
      latestChapters(): ChapterRecord[];
      contentWidth(): number;
      reviewHost(): unknown;
      reviewTarget(): unknown;
      changesForCharacter(): unknown;
      openMainAt(): unknown;
    };
    privateView.latestChapters = () => [source];
    privateView.contentWidth = () => 1600;
    privateView.reviewHost = () => ({ projectPath: snap.project.path, receipts: {}, dataBlocked: false });
    privateView.reviewTarget = () => ({ kind: "entity-state", path: person.path, note: person });

    const parent = document.createElement("div");
    content.append(parent);
    privateView.renderCharacterWorkspace(parent, [person], [person]);
    const detail = parent.querySelector(".moxu-bible-detail") as HTMLElement;
    expect(detail.textContent).toContain("保持沉默");
    expect(detail.querySelector(".moxu-review-chip")).toBeTruthy();
    expect(detail.textContent).toContain("出场分布");
    expect(detail.textContent).toContain("人物变化 1 条");
    const mount = detail.querySelector(".moxu-reference-mount") as HTMLElement;
    expect(mount).toBeTruthy();
    expect(mount.parentElement).toBe(detail);

    const details = mount.querySelector<HTMLDetailsElement>(".moxu-reference-section")!;
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
    findButton(mount, "章节 1").click();
    const morePoints = detail.querySelector<HTMLDetailsElement>(".moxu-character-more")!;
    if (!morePoints.open) { morePoints.open = true; morePoints.dispatchEvent(new Event("toggle")); }

    expect(detail.textContent).toContain("查明旧册");
    expect(detail.querySelector(".moxu-review-chip")?.textContent).toContain("复核");
    expect(detail.textContent).toContain("出场分布");
    expect(detail.textContent).toContain("人物变化 1 条");
    expect(detail.querySelector(".moxu-detail-actions button")?.textContent).toBe("记录人物变化");
    expect(detail.querySelector(".moxu-entity-excerpt button")?.textContent).toBe("展开正文摘录");
    expect(detail.querySelector(".moxu-reference-entry")).toBeTruthy();
  });
});

describe("V040-D03：敏感词忽略恢复", () => {
  it("点击敏感词恢复调用 restoreSensitiveHit、保存设置并更新计数，不误走校对恢复", async () => {
    const body = "敏感";
    const current = chapter("书/正文/一.md", "第一章", 1, body);
    const snap = snapshot([current]);
    const saveSettings = vi.fn(async () => undefined);
    const restoreProofreadIssue = vi.fn(async () => undefined);
    const ignoreSensitiveHit = vi.fn(async (key: string) => { plugin.sensitiveIgnored.add(key); await saveSettings(); });
    const restoreSensitiveHit = vi.fn(async (key: string) => { plugin.sensitiveIgnored.delete(key); await saveSettings(); });
    const plugin = {
      snapshot: snap, currentProject: snap.project, proofreadIgnores: new Set<string>(),
      sensitiveIgnored: new Set<string>(),
      pluginData: { isBlocked: false }, settings: { sensitiveWordListPath: "词表.txt" },
      freshScan: new FreshScanCoordinator({ loadSnapshot: async () => snap }),
      loadSensitiveList: async () => ({ status: "ok", path: "词表.txt", list: { words: ["敏感"] } }),
      restoreProofreadIssue, restoreSensitiveHit, ignoreSensitiveHit, saveSettings,
      clearProofreadIgnoreGroup: vi.fn(), clearSensitiveIgnores: vi.fn(), notifyProjectChanged: vi.fn(),
    } as unknown as MoxuPlugin;
    const controller = new ChecksController(plugin);
    controller.enableSensitive();
    const host = document.createElement("div");
    document.body.append(host);
    controller.render(host, snap, [], current, {
      openChapter: vi.fn(), openNote: vi.fn(), editChange: vi.fn(), reloadIssues: () => [],
      goPlan: vi.fn(), requestViewRender: vi.fn(),
    });
    findButton(host, "重新扫描").click();
    await vi.waitFor(() => expect(host.querySelector(".moxu-coverage-status")?.textContent).toContain("当前章 · 覆盖完整"));
    const openSection = (prefix: string) => {
      const found = [...host.querySelectorAll<HTMLElement>(".moxu-checks-section")]
        .find((item) => item.querySelector("summary")?.textContent?.startsWith(prefix))!;
      const details = found as HTMLDetailsElement;
      if (!details.open) { details.open = true; details.dispatchEvent(new Event("toggle")); }
      return found;
    };
    const sensitiveSection = () => openSection("敏感词");
    expect(sensitiveSection().textContent).toContain("V=1");
    findButton(sensitiveSection(), "忽略").click();
    await vi.waitFor(() => expect(plugin.sensitiveIgnored.size).toBe(1));
    const ignoredKey = [...plugin.sensitiveIgnored][0];
    expect(ignoredKey.split("\0").slice(0, 2)).toEqual([current.path, "敏感"]);
    await vi.waitFor(() => expect(sensitiveSection().textContent).toContain("V=0"));

    const ignoredSection = () => openSection("已忽略 · 敏感词");
    const restore = findButton(ignoredSection(), "恢复");
    restore.click();
    await vi.waitFor(() => expect(restoreSensitiveHit).toHaveBeenCalledWith(ignoredKey));
    expect(saveSettings).toHaveBeenCalledTimes(2);
    expect(restoreProofreadIssue).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(plugin.sensitiveIgnored.size).toBe(0));
    await vi.waitFor(() => expect(sensitiveSection().textContent).toContain("V=1"));
    expect(host.textContent).not.toContain("已忽略 · 敏感词");
  });
});

describe("V040-D04：活动章外部修改后的新鲜度与忽略门禁", () => {
  it("modify 后不整页重绘，但快照更新、旧行 stale 且忽略消失；手动重扫仍读最新正文", async () => {
    const oldBody = "他快速的走过。";
    const current = chapter("书/正文/一.md", "第一章", 1, oldBody);
    const snap = snapshot([current]);
    let latestRaw = current.body;
    const reloadSnapshot = vi.fn(async () => {
      if (latestRaw !== current.body) {
        const updated = { ...current, body: latestRaw, contentSha256: "new" };
        plugin.snapshot = snapshot([updated]);
      }
      return plugin.snapshot;
    });
    const plugin = {
      snapshot: snap, currentProject: snap.project, proofreadIgnores: new Set(), sensitiveIgnored: new Set(),
      pluginData: { isBlocked: false }, settings: {}, reloadSnapshot,
      freshScan: new FreshScanCoordinator({
        loadSnapshot: async (_project: unknown, _include: boolean, fresh: boolean) => {
          expect(fresh).toBe(true);
          return plugin.snapshot!;
        },
      }),
      loadSensitiveList: async () => undefined, notifyProjectChanged: vi.fn(),
    } as unknown as MoxuPlugin;
    const view = Object.create(MoxuView.prototype) as MoxuView;
    const content = document.createElement("div");
    const render = vi.fn();
    let modifyListener: ((file: TFile) => void) | undefined;
    Object.assign(view, {
      plugin, contentEl: content, render,
      app: {
        workspace: { getActiveFile: () => ({ path: current.path }), on: vi.fn() },
        vault: {
          on: (event: string, listener: (file: TFile) => void) => { if (event === "modify") modifyListener = listener; return {}; },
          getMarkdownFiles: () => [],
        },
      },
      leaf: { getRoot: () => ({}) },
      inlineEditingPath: undefined, noteExcerpts: new Map(), closed: false,
      busy: false, refreshAgain: false,
      registerEvent: vi.fn(), register: vi.fn(), registerDomEvent: vi.fn(),
      checks: new ChecksController(plugin),
      settings: { viewPrefs: {} }, compact: false, sidebarObserver: undefined,
      pluginListeners: undefined,
    });
    Object.assign(plugin, {
      onProjectChanged: () => () => undefined,
      onWordsChanged: () => () => undefined,
    });
    await view.onOpen();
    render.mockClear();
    reloadSnapshot.mockClear();
    const checks = (view as unknown as { checks: ChecksController }).checks;
    const host = document.createElement("div");
    document.body.append(host);
    checks.render(host, snap, [], current, {
      openChapter: vi.fn(), openNote: vi.fn(), editChange: vi.fn(), reloadIssues: () => [],
      goPlan: vi.fn(), requestViewRender: vi.fn(),
    });
    findButton(host, "重新扫描").click();
    await vi.waitFor(() => expect(host.querySelector(".moxu-coverage-status")?.textContent).toContain("当前章 · 覆盖完整"));
    const textDetails = [...host.querySelectorAll<HTMLDetailsElement>(".moxu-checks-section")]
      .find((item) => item.querySelector("summary")?.textContent?.startsWith("文本"))!;
    if (!textDetails.open) { textDetails.open = true; textDetails.dispatchEvent(new Event("toggle")); }
    expect(host.querySelectorAll(".moxu-proof-issue:not(.is-ignored) .moxu-proof-actions button").length).toBeGreaterThan(0);

    const latestBody = `${current.body}\n禁词`;
    latestRaw = latestBody;
    const file = new TFile();
    file.path = current.path;
    modifyListener!(file);
    await vi.waitFor(() => expect(host.textContent).toContain("1 章正文待重扫"));
    expect(render).not.toHaveBeenCalled();
    expect(reloadSnapshot).toHaveBeenCalledOnce();
    expect(plugin.snapshot?.chapters[0].body).toBe(latestBody);
    expect(host.querySelectorAll(".moxu-proof-issue.is-stale").length).toBeGreaterThan(0);
    expect([...host.querySelectorAll(".moxu-proof-actions button")].filter((button) => button.textContent === "忽略")).toHaveLength(0);

    // 行内草稿编辑也不能跳过快照更新；仍只静默刷新，不重建整页。
    const viewState = view as unknown as { inlineEditingPath?: string; app: { workspace: { getActiveFile: () => { path: string } } } };
    viewState.inlineEditingPath = current.path;
    viewState.app.workspace.getActiveFile = () => ({ path: "书/正文/另一章.md" });
    latestRaw = `${latestBody}\n第二处外部修改`;
    modifyListener!(file);
    await vi.waitFor(() => expect(reloadSnapshot).toHaveBeenCalledTimes(2));
    expect(render).not.toHaveBeenCalled();
    expect(plugin.snapshot?.chapters[0].body).toBe(latestRaw);

    findButton(host, "重新扫描当前范围").click();
    await vi.waitFor(() => expect(host.querySelector(".moxu-coverage-status")?.textContent).toContain("当前章 · 覆盖完整"));
    expect(plugin.snapshot?.chapters[0].body).toBe(latestRaw);
  });
});

describe("V040-D06：BODY 前置焦点", () => {
  it("BODY/HTML 不作为有效 trigger，真实 DOM 回落到 Hero 主按钮", () => {
    const container = document.createElement("div");
    const hero = document.createElement("button");
    hero.className = "moxu-primary";
    const actions = document.createElement("div");
    actions.className = "moxu-write-actions";
    const heroWrap = document.createElement("div");
    heroWrap.className = "moxu-write-hero";
    actions.append(hero);
    heroWrap.append(actions);
    container.append(heroWrap);
    document.body.append(container);
    expect(resolveWritingModeFocus(container, document.body)).toBe(hero);
    expect(resolveWritingModeFocus(container, document.documentElement)).toBe(hero);
    hero.focus();
    expect(document.activeElement).toBe(hero);
    const trigger = document.createElement("button");
    container.append(trigger);
    expect(resolveWritingModeFocus(container, trigger)).toBe(trigger);
  });
});
