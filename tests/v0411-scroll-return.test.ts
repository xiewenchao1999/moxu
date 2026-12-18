// @vitest-environment happy-dom
/** V0410-D01：跨页来源导航后的滚动、批次、选中、筛选与焦点返回。 */
import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { MoxuView } from "../src/ui/view";
import { decodeReturnFocus, encodeReturnFocus } from "../src/ui/focus";
import { FreshScanCoordinator } from "../src/vault/fresh-scan";
import type { VaultSnapshot } from "../src/vault/repository";
import type { ChapterRecord, EntityRecord } from "../src/domain/types";
import type { ChangeRecord } from "../src/domain/changes";
import type MoxuPlugin from "../main";

beforeAll(() => {
  const window = new Window();
  for (const key of [
    "document", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLButtonElement",
    "HTMLSelectElement", "HTMLDetailsElement", "Event", "MouseEvent", "KeyboardEvent",
    "InputEvent", "Node", "requestAnimationFrame", "window",
  ] as const) {
    Object.assign(globalThis, { [key]: window[key as keyof Window] });
  }
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.empty = function (this: HTMLElement) { this.replaceChildren(); };
  proto.addClass = function (this: HTMLElement, ...classes: string[]) { this.classList.add(...classes); };
  proto.removeClass = function (this: HTMLElement, ...classes: string[]) { this.classList.remove(...classes); };
  proto.toggleClass = function (this: HTMLElement, name: string, force?: boolean) { this.classList.toggle(name, force); };
  proto.setText = function (this: HTMLElement, text: string) { this.textContent = text; };
  proto.createDiv = function (this: HTMLElement, options?: CreateOptions) { return createEl.call(this, "div", options); };
  proto.createSpan = function (this: HTMLElement, options?: CreateOptions) { return createEl.call(this, "span", options); };
  proto.createEl = function (this: HTMLElement, tag: string, options?: CreateOptions) { return createEl.call(this, tag, options); };
  interface CreateOptions { cls?: string; text?: string; value?: string; attr?: Record<string, string> }
  function createEl(this: HTMLElement, tag: string, options?: CreateOptions) {
    const el = this.ownerDocument.createElement(tag);
    if (options?.cls) el.className = options.cls;
    if (options?.text !== undefined) el.textContent = options.text;
    if (options?.value !== undefined && "value" in el) (el as HTMLInputElement).value = options.value;
    for (const [key, value] of Object.entries(options?.attr ?? {})) {
      el.setAttribute(key, value);
    }
    this.append(el);
    if (tag === "option" && options?.attr && "selected" in options.attr) (el as HTMLOptionElement).selected = true;
    return el;
  }
});

beforeEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

const PROJECT = {
  path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "返回测试", dailyGoal: 500,
};

function chapter(index: number, body = "他快速的走过。林澈翻开旧册。"): ChapterRecord {
  const id = String(index).padStart(3, "0");
  const path = `书/正文/第${id}章.md`;
  const raw = `---\ntype: chapter\ntitle: 第${id}章\n---\n${body}`;
  return {
    path, title: `第${id}章`, order: index, status: "draft", characters: ["书/人物/林澈.md"],
    pov: "书/人物/林澈.md", links: ["书/人物/林澈.md"], linkedPaths: ["书/人物/林澈.md"],
    unresolvedLinks: [], wordCount: raw.length, body: raw, mtime: index, size: raw.length,
    contentSha256: `body-${id}`, metadataSha256: `meta-${id}`,
  };
}

function entity(kind: EntityRecord["kind"] = "character"): EntityRecord {
  const character = kind === "character";
  return {
    path: character ? "书/人物/林澈.md" : "书/地点/灯塔.md",
    title: character ? "林澈" : "灯塔", kind, aliases: [], mtime: 1,
    links: [], state: "仍在追查", summary: "主角", desire: "找到旧册", fear: "失去同伴",
  };
}

function change(index: number, source: ChapterRecord): ChangeRecord {
  const id = String(index).padStart(3, "0");
  return {
    path: `书/变化/变化${id}.md`, title: `变化${id}`, status: "actual",
    chapter: source.path, characters: [], prior: [], links: [], mtime: index,
    choice: `选择${id}`, consequence: `后果${id}`, action: `行动${id}`,
  };
}

function snapshot(chapters: ChapterRecord[], changes: ChangeRecord[] = [], entities: EntityRecord[] = []): VaultSnapshot {
  return { project: PROJECT, chapters, changes, entities, threads: [], arcs: [], invalid: [] };
}

interface ViewHarness {
  view: MoxuView;
  ready: Promise<void>;
  leaf: { getRoot: () => unknown };
  activeLeaf: { getRoot: () => unknown };
  openChapter: ReturnType<typeof vi.fn>;
  openChapterAtLine: ReturnType<typeof vi.fn>;
  openNote: ReturnType<typeof vi.fn>;
  setWidth(width: number): void;
  hideRender(): void;
  activate(activeLeafIdentity?: boolean): void;
  focusViewContainer(): void;
  fileOpen(path: string): void;
  setActiveFile(path: string | undefined): void;
  setSnapshot(next: VaultSnapshot): void;
  scroll(top: number): void;
  scroller(): HTMLElement;
}

function viewHarness(snap: VaultSnapshot, width = 1600): ViewHarness {
  let current = snap;
  const openChapter = vi.fn();
  const openChapterAtLine = vi.fn();
  const openNote = vi.fn(async () => true);
  type TestLeaf = { getRoot: () => unknown };
  const active: { leaf?: TestLeaf } = {};
  let activeFilePath: string | null = null;
  const leaf: TestLeaf = { getRoot: () => ({}) };
  active.leaf = leaf;
  const workspaceHandlers = new Map<string, (...args: any[]) => void>();
  const app = {
    workspace: {
      activeLeaf: leaf,
      rootSplit: {},
      on: vi.fn((event: string, handler: (...args: any[]) => void) => {
        workspaceHandlers.set(event, handler);
        return {};
      }),
      getActiveFile: () => activeFilePath ? { path: activeFilePath } : null,
      getMostRecentLeaf: () => undefined,
    },
    vault: {
      on: vi.fn(() => ({})),
      getMarkdownFiles: () => snap.chapters.map((item) => ({ path: item.path })),
      cachedRead: vi.fn(async () => ""),
    },
  };
  const plugin = {
    app,
    snapshot: current,
    currentProject: PROJECT,
    projects: [PROJECT],
    settings: { viewPrefs: { listDensity: "standard" }, overdueThreshold: 7, sensitiveWordListPath: "词表.txt" },
    pluginData: { isBlocked: false },
    reviewReceiptData: {},
    knowledgeVocabulary: {},
    proofreadIgnores: new Set<string>(),
    sensitiveIgnored: new Set<string>(),
    repo: { displayTitle: (path: string) => path.split("/").pop()?.replace(/\.md$/i, "") ?? path },
    todayWords: () => 0,
    sessionWriting: () => 0,
    recentWriting: () => [],
    todayStats: {},
    onProjectChanged: vi.fn(() => () => undefined),
    onWordsChanged: vi.fn(() => () => undefined),
    reloadSnapshot: vi.fn(async () => current),
    openChapter,
    openChapterAtLine,
    openNote,
    editChange: vi.fn(),
    reportError: vi.fn(),
    freshScan: new FreshScanCoordinator({ loadSnapshot: async () => current }),
    loadSensitiveList: vi.fn(async () => ({ status: "ok", path: "词表.txt", list: { words: ["禁词"] } })),
  } as unknown as MoxuPlugin;
  const view = new MoxuView(leaf as never, plugin);
  const contentEl = document.createElement("div");
  contentEl.classList.add("moxu-view");
  document.body.append(contentEl);
  let currentWidth = width;
  Object.defineProperty(contentEl, "clientWidth", { configurable: true, get: () => currentWidth });
  Object.assign(view, {
    contentEl, app, leaf,
    tab: "threads", threadSubview: "changes", tabTouched: true,
  });
  (view as unknown as { isSidebarView: () => boolean }).isSidebarView = () => false;
  (view as unknown as { contentWidth: () => number }).contentWidth = () => currentWidth || 1600;
  const ready = view.onOpen();
  const originalRender = view.render.bind(view);
  const setWidth = (next: number) => {
    currentWidth = next;
    const scroller = contentEl.querySelector<HTMLElement>(".moxu-main");
    if (next === 0 && scroller) {
      // 真实隐藏布局会先把可滚动区钳制为 0；随后发生 hidden-render。
      scroller.scrollTop = 0;
    }
  };
  return {
    view, ready, leaf,
    get activeLeaf() { return active.leaf!; },
    openChapter, openChapterAtLine, openNote,
    setWidth,
    hideRender() {
      setWidth(0);
      active.leaf = { ...leaf };
      app.workspace.activeLeaf = active.leaf;
      workspaceHandlers.get("active-leaf-change")?.(active.leaf);
      originalRender();
    },
    activate(activeLeafIdentity = true) {
      // Obsidian 页签恢复时，可见视图与 workspace.activeLeaf 的对象身份未必同步；
      // 宽度与 DOM 已恢复时，不应仅因这个身份差异放弃焦点。
      active.leaf = activeLeafIdentity ? leaf : { ...leaf };
      app.workspace.activeLeaf = active.leaf;
      workspaceHandlers.get("active-leaf-change")?.(active.leaf);
    },
    focusViewContainer() {
      contentEl.setAttribute("tabindex", "-1");
      contentEl.focus({ preventScroll: true });
    },
    fileOpen(path: string) {
      activeFilePath = path;
      workspaceHandlers.get("file-open")?.({ path });
    },
    setActiveFile(path: string | undefined) {
      activeFilePath = path ?? null;
    },
    setSnapshot(next: VaultSnapshot) {
      current = next;
      (plugin as unknown as { snapshot: VaultSnapshot }).snapshot = next;
    },
    scroll(top: number) {
      const scroller = contentEl.querySelector<HTMLElement>(".moxu-main")!;
      Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 20000 });
      Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 600 });
      scroller.scrollTop = top;
      scroller.dispatchEvent(new Event("scroll", { bubbles: false }));
      const state = view as unknown as {
        tabScroll: Map<string, number>;
        renderedScrollKey?: string;
        scrollKey(): string;
      };
      const key = state.renderedScrollKey ?? state.scrollKey();
      // 真实宿主在 scroll 时已有记录；旧视图没有监听器，夹具补上这一既有事实，
      // 以便随后隐藏布局把 DOM 钳成 0 时准确复现覆盖路径。
      if (state.tabScroll.get(key) !== top) state.tabScroll.set(key, top);
    },
    scroller: () => contentEl.querySelector<HTMLElement>(".moxu-main")!,
  };
}

function exactButton(root: ParentNode, text: string): HTMLButtonElement {
  const button = [...root.querySelectorAll("button")].find((item) => item.textContent?.trim() === text);
  if (!button) throw new Error(`找不到按钮：${text}`);
  return button;
}

function flushTimers() {
  return new Promise<void>((resolve) => setTimeout(resolve, 850));
}

/** 从返回时刻起在绝对的 0/30/120/800ms 采样，避免累加等待造成口径偏移。 */
async function assertReturnSamples(
  top: number,
  expectedFocus?: string,
  expectedActive?: (active: HTMLElement, delay: number) => void,
) {
  const started = Date.now();
  for (const delay of [0, 30, 120, 800]) {
    const remaining = delay - (Date.now() - started);
    if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
    const scroller = document.querySelector<HTMLElement>(".moxu-main")!;
    expect(scroller.scrollTop, `返回后 ${delay}ms 滚动`).toBe(top);
    expect(document.activeElement?.tagName, `返回后 ${delay}ms 焦点`).not.toBe("BODY");
    if (expectedFocus !== undefined) {
      expect((document.activeElement as HTMLElement).dataset.returnFocus, `返回后 ${delay}ms 原触发按钮`).toBe(expectedFocus);
    }
    expectedActive?.(document.activeElement as HTMLElement, delay);
  }
}

describe("V0410-D01 变化结果来源章返回", () => {
  it.each([150, 500])("%i 条：查询/状态/批次/首卡/900px 在隐藏重绘与激活后均保持", async (count) => {
    const chapters = [chapter(82)];
    const changes = Array.from({ length: count }, (_, index) => change(count - index, chapters[0]));
    const snap = snapshot(chapters, changes);
    const h = viewHarness(snap);
    await h.ready;
    const v = h.view as unknown as Record<string, any>;
    v.changeQuery = "变化";
    v.changeStatus = "actual";
    v.changeShown = 50;
    v.changeSearchSession = true;
    h.view.render();
    while (v.changeShown < count) {
      const more = [...document.querySelectorAll<HTMLButtonElement>(".moxu-change-pager button")]
        .find((button) => button.textContent?.includes("继续显示剩余"));
      expect(more, `加载到 ${v.changeShown} 条时仍有下一批`).toBeTruthy();
      more!.click();
    }
    // v0.5 H5：只挂载可见卡 ≤20；逻辑批次仍到达 count 条。
    expect(document.querySelectorAll(".moxu-change-card").length).toBeLessThanOrEqual(20);
    expect(document.querySelector(".moxu-change-list")?.getAttribute("data-virtual-total")).toBe(String(count));
    h.scroll(900);
    expect(v.tabScroll.get("main:threads:changes")).toBe(900);
    const first = document.querySelector<HTMLElement>(".moxu-change-card[data-change-path]")!.dataset.changePath;

    const source = exactButton(document, "来源章");
    source.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(h.openChapter).toHaveBeenCalledWith(chapters[0].path);
    h.hideRender();
    expect(v.tabScroll.get("main:threads:changes")).toBe(900);
    expect(document.querySelectorAll(".moxu-change-card").length).toBeLessThanOrEqual(20);

    h.setWidth(1600);
    h.activate();
    h.view.render();
    await assertReturnSamples(900);
    expect(v.changeQuery).toBe("变化");
    expect(v.changeStatus).toBe("actual");
    expect(v.changeShown).toBe(count);
    expect(document.querySelectorAll(".moxu-change-card").length).toBeLessThanOrEqual(20);
    expect(document.querySelector<HTMLElement>(".moxu-change-card[data-change-path]")?.dataset.changePath).toBe(first);
    expect(document.querySelector<HTMLInputElement>('input[aria-label="搜索人物变化"]')?.value).toBe("变化");
    await flushTimers();
  }, 30000);

  it("原结果顺序失效时回稳定顶部，不把旧 900 套到另一批", async () => {
    const chapters = [chapter(82)];
    const changes = Array.from({ length: 150 }, (_, index) => change(index, chapters[0]));
    const h = viewHarness(snapshot(chapters, changes));
    await h.ready;
    const v = h.view as unknown as Record<string, any>;
    v.changeShown = 150;
    h.view.render();
    h.scroll(900);
    exactButton(document, "来源章").click();
    await Promise.resolve();
    changes.splice(0, 1);
    h.hideRender();
    h.setWidth(1600);
    h.activate();
    h.view.render();
    expect(h.scroller().scrollTop).toBe(0);
    expect(v.tabScroll.get("main:threads:changes")).toBe(0);
    expect(v.changeShown).toBe(150);
  });

  it("隐藏状态停留超过 800ms 后再激活，仍恢复原滚动且不清理核对冻结", async () => {
    const chapters = [chapter(82)];
    const changes = Array.from({ length: 150 }, (_, index) => change(index, chapters[0]));
    const h = viewHarness(snapshot(chapters, changes));
    await h.ready;
    const v = h.view as unknown as Record<string, any>;
    v.changeShown = 150;
    h.view.render();
    h.scroll(900);
    exactButton(document, "来源章").click();
    h.hideRender();
    await flushTimers();
    expect(v.navigationReturn).toBeTruthy();
    expect(v.tabScroll.get("main:threads:changes")).toBe(900);
    h.setWidth(1600);
    h.activate();
    h.view.render();
    expect(h.scroller().scrollTop).toBe(900);
    await vi.waitFor(() => expect(v.navigationReturn).toBeUndefined(), { timeout: 2000 });
  });

  it("没有跨页导航的隐藏页签重绘同样不写 0，重新可见后恢复", async () => {
    const chapters = [chapter(1)];
    const changes = Array.from({ length: 150 }, (_, index) => change(index, chapters[0]));
    const h = viewHarness(snapshot(chapters, changes));
    await h.ready;
    const v = h.view as unknown as Record<string, any>;
    v.changeShown = 150;
    h.view.render();
    h.scroll(900);
    h.hideRender();
    expect(v.tabScroll.get("main:threads:changes")).toBe(900);
    h.setWidth(1600);
    h.activate();
    expect(h.scroller().scrollTop).toBe(900);
  });

  it("线索三个子视图分别保存位置，隐藏重绘不覆盖任一值", async () => {
    const chapters = [chapter(1)];
    const changes = Array.from({ length: 150 }, (_, index) => change(index, chapters[0]));
    const h = viewHarness(snapshot(chapters, changes));
    await h.ready;
    const v = h.view as unknown as Record<string, any>;
    v.changeShown = 150;
    h.view.render();
    h.scroll(900);
    v.clearNavigationReturn();
    v.threadSubview = "checks";
    h.view.render();
    h.scroll(450);
    expect([...v.tabScroll.entries()]).toEqual([
      ["main:threads:changes", 900], ["main:threads:checks", 450],
    ]);
    v.threadSubview = "changes";
    h.view.render();
    expect(h.scroller().scrollTop).toBe(900);
    h.hideRender();
    expect(v.tabScroll.get("main:threads:changes")).toBe(900);
    expect(v.tabScroll.get("main:threads:checks")).toBe(450);
  });
});

describe("V0411-D02 变化原笔记返回", () => {
  it("150 条、查询/字段/状态/人物/首卡/400px 保持，重绘后聚焦同记录原笔记按钮", async () => {
    const person = entity();
    const chapters = [chapter(82)];
    const changes = Array.from({ length: 150 }, (_, index) => ({
      ...change(index + 1, chapters[0]),
      characters: index % 2 === 0 ? [person.path] : [],
      choice: `共同选择${index + 1}`,
    }));
    const h = viewHarness(snapshot(chapters, changes, [person]));
    await h.ready;
    const v = h.view as unknown as Record<string, any>;
    v.changeQuery = "共同选择";
    v.changeField = "choice";
    v.changeStatus = "actual";
    v.changeCharacter = person.path;
    v.changeShown = 150;
    h.view.render();
    expect(document.querySelectorAll(".moxu-change-card").length).toBeLessThanOrEqual(20);
    expect(document.querySelector(".moxu-change-list")?.getAttribute("data-virtual-total")).toBe("75");
    const beforePaths = [...document.querySelectorAll<HTMLElement>(".moxu-change-card[data-change-path]")]
      .map((card) => card.dataset.changePath);
    const targetCard = document.querySelectorAll<HTMLElement>(".moxu-change-card[data-change-path]")[5];
    const targetPath = targetCard.dataset.changePath!;
    const noteButton = [...targetCard.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent?.trim() === "打开原笔记")!;
    h.scroll(400);

    noteButton.click();
    expect(h.openNote).toHaveBeenCalledWith(targetPath);
    h.hideRender();
    h.setWidth(1600);
    h.focusViewContainer();
    h.activate(false);
    // 模拟宿主/快照在离开期间重建全部卡片；不能持有旧按钮节点。
    h.view.render();
    await assertReturnSamples(400, undefined, (active, delay) => {
      const card = active.closest<HTMLElement>(".moxu-change-card[data-change-path]");
      expect(card?.dataset.changePath, `${delay}ms 同一变化记录`).toBe(targetPath);
      expect(active.textContent?.trim(), `${delay}ms 同记录动作`).toBe("打开原笔记");
      expect(active.isConnected).toBe(true);
    });

    expect(v.tab).toBe("threads");
    expect(v.threadSubview).toBe("changes");
    expect(v.changeQuery).toBe("共同选择");
    expect(v.changeField).toBe("choice");
    expect(v.changeStatus).toBe("actual");
    expect(v.changeCharacter).toBe(person.path);
    expect(v.changeShown).toBe(150);
    expect(document.querySelectorAll(".moxu-change-card").length).toBeLessThanOrEqual(20);
    expect(document.querySelector(".moxu-change-list")?.getAttribute("data-virtual-total")).toBe("75");
    expect([...document.querySelectorAll<HTMLElement>(".moxu-change-card[data-change-path]")]
      .map((card) => card.dataset.changePath)).toEqual(beforePaths);
    expect(document.querySelector<HTMLInputElement>('input[aria-label="搜索人物变化"]')?.value).toBe("共同选择");
    expect(document.querySelector<HTMLSelectElement>('select[aria-label="搜索人物变化字段"]')?.value).toBe("choice");
    expect(document.querySelector<HTMLSelectElement>('select[aria-label="人物变化状态筛选"]')?.value).toBe("actual");
    await flushTimers();
  }, 30000);

  it("结果失效时回顶部并聚焦同记录标题或稳定子页签，不落 BODY", async () => {
    const chapters = [chapter(82)];
    const changes = Array.from({ length: 150 }, (_, index) => change(index + 1, chapters[0]));
    const h = viewHarness(snapshot(chapters, changes));
    await h.ready;
    const v = h.view as unknown as Record<string, any>;
    v.changeShown = 150;
    h.view.render();
    h.scroll(400);
    const targetCard = document.querySelectorAll<HTMLElement>(".moxu-change-card[data-change-path]")[5];
    const note = exactButton(targetCard, "打开原笔记");
    note.click();
    const next = snapshot(chapters, changes.slice(20), []);
    h.setSnapshot(next);
    h.hideRender();
    h.setWidth(1600);
    h.activate();
    h.view.render();
    await vi.waitFor(() => expect(v.navigationReturn).toBeUndefined(), { timeout: 2000 });
    expect(h.scroller().scrollTop).toBe(0);
    expect(v.tabScroll.get("main:threads:changes")).toBe(0);
    expect(document.activeElement?.tagName).not.toBe("BODY");
    expect(document.activeElement?.closest(".moxu-change-card, [data-subview='changes']")).toBeTruthy();
  });
});

describe("V0410-D01 核对提及行返回", () => {
  it("原章/扫描/批次/提及展开/450px 保持，0/30/120/800ms 不落 BODY", async () => {
    const person = entity();
    const body = Array.from({ length: 24 }, (_, index) => `第${index + 1}段：林澈翻开旧册。`).join("\n");
    const source = { ...chapter(2, body), links: [], linkedPaths: [], characters: [], pov: undefined };
    const target = chapter(20);
    const chapters = [source, target];
    const h = viewHarness(snapshot(chapters, [], [person]));
    await h.ready;
    const v = h.view as unknown as Record<string, any>;
    v.tab = "threads";
    v.threadSubview = "checks";
    h.view.render();
    const checks = v.checks;
    checks.onlyChapter = true;
    const rescan = [...document.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => /重新扫描/.test(button.textContent ?? ""));
    expect(rescan).toBeTruthy();
    rescan!.click();
    await vi.waitFor(() => expect(document.querySelector(".moxu-coverage-status")?.textContent).toContain("覆盖完整"), { timeout: 3000 });
    for (let i = 0; i < 30; i++) await new Promise((resolve) => setTimeout(resolve, 0));
    const mentionDetails = [...document.querySelectorAll<HTMLDetailsElement>(".moxu-checks-section")]
      .find((item) => item.querySelector("summary")?.textContent?.startsWith("提及"))!;
    if (!mentionDetails.open) { mentionDetails.open = true; mentionDetails.dispatchEvent(new Event("toggle")); }
    const firstGroup = document.querySelector<HTMLDetailsElement>(".moxu-mention-group")!;
    firstGroup.open = true;
    firstGroup.dispatchEvent(new Event("toggle"));
    expect(document.querySelectorAll(".moxu-mention-occurrence").length).toBeGreaterThan(0);
    firstGroup.open = false;
    firstGroup.dispatchEvent(new Event("toggle"));
    // 再展开另一组/同一组，验证用户展开状态由控制器记住；这里重新打开首组。
    firstGroup.open = true;
    firstGroup.dispatchEvent(new Event("toggle"));
    checks.mentionShown = 200;
    v.render();
    h.scroll(450);
    const sessionBefore = checks.navigationSignature();
    const targetButton = [...document.querySelectorAll<HTMLButtonElement>(".moxu-mention-occurrence button")]
      .find((button) => button.textContent?.trim() === "打开");
    expect(targetButton).toBeTruthy();
    const firstRow = targetButton!.dataset.returnFocus;
    expect(firstRow).toBeTruthy();
    const originalMemoryFocus = v.navigationReturn?.focus;

    targetButton!.click();
    if (firstRow?.startsWith("v1:")) {
      expect(v.navigationReturn.focus).toBe(firstRow);
      expect(v.navigationReturn.focus).not.toContain("\0");
      expect(firstRow).not.toContain("\0");
      expect(encodeReturnFocus(v.navigationReturn.focus)).toBe(firstRow);
    }
    expect(originalMemoryFocus).toBeUndefined();
    expect(h.openChapterAtLine).toHaveBeenCalledWith(source.path, expect.any(Number));
    // 模拟宿主真实 file-open：来源章不能把“仅本章”核对切走。
    h.fileOpen(source.path);
    expect(checks.renderedChapterPath).toBe(source.path);
    h.hideRender();
    expect(checks.session).toBeTruthy();
    expect(checks.navigationSignature()).toBe(sessionBefore);
    expect(v.tabScroll.get("main:threads:checks")).toBe(450);

    h.setWidth(1600);
    h.activate(false);
    h.focusViewContainer();
    h.view.render();
    await assertReturnSamples(450, firstRow);
    expect(checks.renderedChapterPath).toBe(source.path);
    expect(checks.mentionShown).toBe(200);
    expect(checks.session).toBeTruthy();
    expect(document.querySelector<HTMLElement>(".moxu-mention-occurrence [data-return-focus]")?.dataset.returnFocus).toBe(firstRow);
    expect(document.querySelector<HTMLDetailsElement>(".moxu-mention-group")?.open).toBe(true);
    await flushTimers();
    // 返回流程结束后，用户主动切到目标章仍遵循既有上下文隔离。
    h.fileOpen(target.path);
    h.view.render();
    expect(checks.renderedChapterPath).toBe(target.path);
  });
});

describe("V0411-D01 核对文本/敏感行返回", () => {
  it.each([
    { kind: "text", body: "他快速的走过。", enable: (checks: any) => { checks.textEnabled = true; checks.mentionEnabled = false; } },
    { kind: "sensitive", body: "这里出现禁词。", enable: (checks: any) => { checks.textEnabled = false; checks.mentionEnabled = false; checks.sensitiveEnabled = true; } },
  ] as const)("$kind 原始键与同记录打开动作在返回后恢复", async ({ kind, body, enable }) => {
    const source = { ...chapter(2, body), links: [], linkedPaths: [], characters: [], pov: undefined };
    const h = viewHarness(snapshot([source], [], []));
    await h.ready;
    const v = h.view as unknown as Record<string, any>;
    v.tab = "threads";
    v.threadSubview = "checks";
    h.view.render();
    const checks = v.checks;
    checks.onlyChapter = true;
    enable(checks);
    h.view.render();
    exactButton(document, "重新扫描").click();
    await vi.waitFor(() => expect(document.querySelector(".moxu-coverage-status")?.textContent).toContain("覆盖完整"), { timeout: 3000 });
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0));
    const targetSection = [...document.querySelectorAll<HTMLDetailsElement>(".moxu-checks-section")]
      .find((item) => item.querySelector("summary")?.textContent?.startsWith(kind === "text" ? "文本" : "敏感词"))!;
    if (!targetSection.open) { targetSection.open = true; targetSection.dispatchEvent(new Event("toggle")); }
    const row = document.querySelector<HTMLElement>(".moxu-proof-issue:not(.is-ignored)");
    expect(row, `${body} 应产生真实结果行`).toBeTruthy();
    const open = [...row!.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent?.trim() === "打开");
    expect(open).toBeTruthy();
    const encoded = open!.dataset.returnFocus;
    if (encoded?.startsWith("v1:")) {
      const rawFocus = decodeReturnFocus(encoded);
      expect(rawFocus.startsWith("check-open:")).toBe(true);
      expect(rawFocus).toContain("\0");
    }
    open!.click();
    h.hideRender();
    h.setWidth(1600);
    h.focusViewContainer();
    h.activate(false);
    h.view.render();
    await assertReturnSamples(0, undefined, (active, delay) => {
      expect(active.textContent?.trim(), `${delay}ms 同核对打开动作`).toBe("打开");
      expect(active.closest(".moxu-proof-issue, .moxu-mention-occurrence")).toBeTruthy();
      expect(active.isConnected).toBe(true);
    });
    await flushTimers();
  }, 30000);
});

describe("V0411-D01 Chromium DOM 属性边界", () => {
  const candidates = [process.env.CHROME_BIN, "/opt/google/chrome/chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"]
    .filter((path): path is string => Boolean(path));
  const browser = candidates.find((path) => existsSync(path));
  const browserIt = browser ? it : it.skip;

  browserIt("NUL/特殊字符编码经 HTML 序列化重解析后精确还原，未编码 NUL 在该边界变为 U+FFFD", () => {
    if (!browser) return;
    const dir = mkdtempSync(join(tmpdir(), "moxu-v0412-nul-"));
    const htmlFile = join(dir, "attr.html");
    const raw = "check-mention:雾港/人物/阿照.md\0雾港/正文/第2章.md\0" + "22\0" + "1\0阿照 \"100%\" 😀";
    const encoded = encodeReturnFocus(raw);
    const probe = `<!doctype html><body><pre id="out">pending</pre><script src="probe.js"></script>`;
    writeFileSync(htmlFile, probe);
    writeFileSync(join(dir, "probe.js"), `
      const raw = ${JSON.stringify(raw)};
      const encoded = ${JSON.stringify(encoded)};
      const roundTrip = (value) => {
        const button = document.createElement('button');
        button.setAttribute('data-return-focus', value);
        const host = document.createElement('div');
        host.append(button);
        const reparsed = document.createElement('div');
        reparsed.innerHTML = host.innerHTML;
        return reparsed.firstChild.dataset.returnFocus;
      };
      const plain = roundTrip(raw);
      const safe = roundTrip(encoded);
      document.getElementById('out').textContent = JSON.stringify({
        plain, safe,
        plainCodes: [...plain].filter((c) => c.codePointAt(0) === 0 || c.codePointAt(0) === 0xfffd).map((c) => c.codePointAt(0)),
        safeMatches: safe === encoded,
      });
    `);
    const chrome = spawnSync(browser, [
      "--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu",
      `--user-data-dir=${join(dir, "profile")}`, "--virtual-time-budget=1000", "--dump-dom", `file://${htmlFile}`,
    ], { encoding: "utf8", timeout: 30000 });
    try {
      expect(chrome.status, chrome.stderr).toBe(0);
      const match = /<pre id="out">([\s\S]*?)<\/pre>/.exec(chrome.stdout);
      expect(match).toBeTruthy();
      const result = JSON.parse(match![1].replace(/&quot;/g, '"').replace(/&amp;/g, "&")) as {
        plain: string; safe: string; plainCodes: number[]; safeMatches: boolean;
      };
      expect(result.plainCodes).toContain(0xfffd);
      expect(result.plainCodes).not.toContain(0);
      expect(result.safeMatches).toBe(true);
      expect(decodeReturnFocus(result.safe)).toBe(raw);
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }, 40000);
});

describe("V0411-D03 引用→提及→既有设定页签返回", () => {
  it("人物主从详情：恢复实体、type/reason、shown、R、顺序、滚动与入口焦点", async () => {
    const person = entity();
    const chapters = Array.from({ length: 120 }, (_, index) => ({
      ...chapter(index + 1, `第${index + 1}行\n[[书/人物/林澈]]`),
      pov: person.path,
    }));
    const h = viewHarness(snapshot(chapters, [], [person]));
    await h.ready;
    const v = h.view as unknown as Record<string, any>;
    v.tab = "bible";
    v.bibleSubview = "cards";
    v.selectedBiblePath = person.path;
    v.referenceStates.set(person.path, {
      open: true, type: "chapter", reason: "body-link", shown: 100, coverageOpen: false,
    });
    h.view.render();
    expect(document.querySelectorAll(".moxu-reference-entry")).toHaveLength(100);
    const beforePaths = [...document.querySelectorAll<HTMLElement>(".moxu-reference-entry")]
      .map((entry) => entry.textContent);
    const rText = document.querySelector(".moxu-reference-coverage")?.textContent ?? "";
    expect(rText).toMatch(/R=120/);
    h.scroll(520);
    const mentionEntry = document.querySelector<HTMLButtonElement>(".moxu-reference-mention-entry")!;
    mentionEntry.focus();
    expect(document.activeElement).toBe(mentionEntry);
    const mentionFocus = mentionEntry.dataset.returnFocus!;
    mentionEntry.click();
    expect(v.tab).toBe("threads");
    expect(v.threadSubview).toBe("checks");
    expect(v.checks.entityFilter).toBe(person.path);

    const bibleTab = document.querySelector<HTMLButtonElement>("#moxu-tab-bible")!;
    bibleTab.click();
    expect(v.tab).toBe("bible");
    expect(v.selectedBiblePath).toBe(person.path);
    const state = v.referenceStates.get(person.path);
    expect(state).toMatchObject({ open: true, type: "chapter", reason: "body-link", shown: 100 });
    expect(document.querySelectorAll(".moxu-reference-entry")).toHaveLength(100);
    expect([...document.querySelectorAll<HTMLElement>(".moxu-reference-entry")].map((entry) => entry.textContent))
      .toEqual(beforePaths);
    expect(document.querySelector(".moxu-reference-coverage")?.textContent).toBe(rText);
    expect(h.scroller().scrollTop).toBe(520);
    expect(v.tabScroll.get("main:bible:cards")).toBe(520);
    expect(mentionEntry.isConnected).toBe(false);
    expect(document.activeElement?.isConnected).toBe(true);
    expect((document.activeElement as HTMLElement).dataset?.returnFocus).toBe(mentionFocus);
    expect(document.activeElement?.textContent).toContain("在核对中查看未链接名称");
  });

  it("地点折叠详情卡：返回后重新展开并恢复引用批次、R、滚动和入口焦点", async () => {
    const place = entity("location");
    const chapters = Array.from({ length: 120 }, (_, index) => ({
      ...chapter(index + 1, `第${index + 1}行\n[[书/地点/灯塔]]`),
    }));
    const h = viewHarness(snapshot(chapters, [], [place]));
    await h.ready;
    const v = h.view as unknown as Record<string, any>;
    v.tab = "bible";
    v.bibleSubview = "cards";
    h.view.render();
    const group = [...document.querySelectorAll<HTMLDetailsElement>(".moxu-bible-group")]
      .find((item) => item.querySelector("summary")?.textContent?.includes("地点"))!;
    group.open = true;
    group.dispatchEvent(new Event("toggle"));
    const card = [...document.querySelectorAll<HTMLElement>(".moxu-entity-card")]
      .find((item) => item.textContent?.includes("灯塔"))!;
    const details = card.querySelector<HTMLDetailsElement>(".moxu-entity-card-detail")!;
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
    const state = v.referenceStates.get(place.path);
    state.type = "chapter";
    state.reason = "body-link";
    state.shown = 100;
    state.open = true;
    h.view.render();
    expect(details.open).toBe(true);
    expect(document.querySelectorAll(".moxu-reference-entry")).toHaveLength(100);
    const rText = document.querySelector(".moxu-reference-coverage")?.textContent ?? "";
    expect(rText).toMatch(/R=120/);
    h.scroll(520);
    const entry = document.querySelector<HTMLButtonElement>(".moxu-reference-mention-entry")!;
    entry.focus();
    entry.click();
    expect(v.tab).toBe("threads");
    document.querySelector<HTMLButtonElement>("#moxu-tab-bible")!.click();
    expect(v.tab).toBe("bible");
    const reopened = [...document.querySelectorAll<HTMLElement>(".moxu-entity-card")]
      .find((item) => item.textContent?.includes("灯塔"));
    const detailsAfter = reopened?.querySelector<HTMLDetailsElement>(".moxu-entity-card-detail");
    expect(detailsAfter?.open, "返回后原实体详情卡应保持展开").toBe(true);
    expect(document.querySelectorAll(".moxu-reference-entry")).toHaveLength(100);
    expect(v.referenceStates.get(place.path)).toMatchObject({ open: true, type: "chapter", reason: "body-link", shown: 100 });
    expect(document.querySelector(".moxu-reference-coverage")?.textContent).toBe(rText);
    expect(h.scroller().scrollTop).toBe(520);
    expect(document.activeElement?.isConnected).toBe(true);
    expect(document.activeElement?.textContent).toContain("在核对中查看未链接名称");
  });
});

describe("V0412-D04 实体进入提及按独立来源章决定范围", () => {
  const mentionChapters = () => [
    { ...chapter(1, "林澈与灯塔在第一章。"), links: [], linkedPaths: [], characters: [], pov: undefined },
    { ...chapter(2, "林澈与灯塔在第二章。"), links: [], linkedPaths: [], characters: [], pov: undefined },
    { ...chapter(3, "第三章没有目标名称。"), links: [], linkedPaths: [], characters: [], pov: undefined },
  ];

  async function openEntityMentions(kind: EntityRecord["kind"], withSourceChapter: boolean) {
    const target = entity(kind);
    const other = entity(kind === "character" ? "location" : "character");
    const chapters = mentionChapters();
    const h = viewHarness(snapshot(chapters, [], [target, other]));
    await h.ready;
    const v = h.view as unknown as Record<string, any>;
    // 活动章始终是第 3 章；它只是当前展示/活动上下文，不是实体详情的来源章。
    v.focusChapterPath = chapters[2].path;
    v.confirmedChapterPath = chapters[2].path;
    h.setActiveFile(chapters[2].path);
    v.tab = "bible";
    v.bibleSubview = "cards";
    if (kind === "character") v.selectedBiblePath = target.path;
    else {
      v.bibleKind = kind;
      v.expandedEntityCards.add(target.path);
    }
    v.referenceStates.set(target.path, defaultOpenReferenceState());
    h.view.render();
    if (kind !== "character") {
      const group = [...document.querySelectorAll<HTMLDetailsElement>(".moxu-bible-group")]
        .find((item) => item.querySelector("summary")?.textContent?.includes(kind === "location" ? "地点" : "地点"))!;
      group.open = true;
      group.dispatchEvent(new Event("toggle"));
    }
    const entry = document.querySelector<HTMLButtonElement>(".moxu-reference-mention-entry")!;
    expect(entry).toBeTruthy();
    if (withSourceChapter) {
      // 模拟“引用/变化/核对”入口显式携带第 2 章；不得读取活动第 3 章代替。
      v.showMentionFilter(target.path, chapters[1].path);
    } else {
      entry.click();
    }
    expect(v.tab).toBe("threads");
    expect(v.threadSubview).toBe("checks");
    return { h, v, target, chapters, mentionFocus: entry.dataset.returnFocus! };
  }

  async function scanMentions() {
    exactButton(document, "重新扫描").click();
    await vi.waitFor(() => {
      expect(document.querySelector(".moxu-coverage-status")?.textContent).toContain("覆盖完整");
    }, { timeout: 3000 });
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  }

  function mentionSection(): HTMLElement {
    const section = [...document.querySelectorAll<HTMLElement>(".moxu-checks-section")]
      .find((item) => item.querySelector("summary")?.textContent?.startsWith("提及"));
    if (!section) throw new Error("找不到提及分区");
    const details = section as HTMLDetailsElement;
    if (!details.open) { details.open = true; details.dispatchEvent(new Event("toggle")); }
    section.querySelectorAll<HTMLDetailsElement>(".moxu-mention-group").forEach((group) => {
      if (!group.open) { group.open = true; group.dispatchEvent(new Event("toggle")); }
    });
    return section;
  }

  it.each([
    { kind: "character" as const, source: false, expectedChapters: [1, 2], expectedRows: 2 },
    { kind: "character" as const, source: true, expectedChapters: [2], expectedRows: 1 },
    { kind: "location" as const, source: false, expectedChapters: [1, 2], expectedRows: 2 },
    { kind: "location" as const, source: true, expectedChapters: [2], expectedRows: 1 },
  ])("$kind 来源章=$source，计数与命中路径一致", async ({ kind, source, expectedChapters, expectedRows }) => {
    const { h, v, target, chapters, mentionFocus } = await openEntityMentions(kind, source);
    const checks = v.checks;
    // 旧跨页返回锚点可以是第 1 章，但不能覆盖本次操作明确携带的来源章 C。
    checks.navigationReturn = { chapterPath: chapters[0].path };
    h.view.render();
    expect(checks.entityFilter).toBe(target.path);
    expect(checks.onlyChapter).toBe(source);
    expect(checks.sourceChapterPath).toBe(source ? chapters[1].path : undefined);
    // v0.5：未扫描时不渲染覆盖行；扫描后显示范围与覆盖。
    expect(document.querySelector(".moxu-scan-coverage")).toBeNull();
    await scanMentions();
    expect(document.querySelector(".moxu-scan-coverage")?.textContent).toContain(source ? "当前章《第002章》" : "全作品");

    const rows = [...mentionSection().querySelectorAll<HTMLElement>(".moxu-mention-occurrence")];
    expect(rows).toHaveLength(expectedRows);
    const groupTitles = [...mentionSection().querySelectorAll<HTMLElement>(".moxu-mention-title")]
      .map((item) => item.textContent ?? "");
    expect(groupTitles).toHaveLength(expectedRows);
    for (const index of expectedChapters) {
      expect(groupTitles.some((title) => title.includes(`第${String(index).padStart(3, "0")}章`))).toBe(true);
    }
    expect([...checks.session.chapters.keys()]).toEqual(source ? [chapters[1].path] : chapters.map((chapter) => chapter.path));
    const count = mentionSection().querySelector(".moxu-checks-count-line")?.textContent ?? "";
    expect(count).toContain(`T=${expectedRows * 2}`);
    expect(count).toContain(`V=${expectedRows}`);
    expect(count).toContain(`L=${expectedRows}`);
    expect(mentionSection().textContent).toContain(`已显示当前筛选的全部 ${expectedRows} 条`);

    // 活动章切到第 1 章不是新的来源上下文；来源章入口仍锁定第 2 章，无来源入口仍为全作品。
    h.fileOpen(chapters[0].path);
    h.view.render();
    expect(checks.onlyChapter).toBe(source);
    expect(checks.sourceChapterPath).toBe(source ? chapters[1].path : undefined);
    expect(checks.contextKey()).toContain(source ? chapters[1].path : "project");
    expect([...checks.session.chapters.keys()]).toEqual(source ? [chapters[1].path] : chapters.map((chapter) => chapter.path));
    expect(mentionSection().querySelectorAll(".moxu-mention-occurrence")).toHaveLength(expectedRows);

    // 既有“仅本章”开关是用户主动改范围：清除来源锁定与实体筛选，改用当前活动章。
    exactButton(document, "仅本章").click();
    expect(checks.onlyChapter).toBe(!source);
    expect(checks.sourceChapterPath).toBeUndefined();
    expect(checks.entityFilter).toBeUndefined();
    expect(checks.renderedChapterPath).toBe(chapters[0].path);
    h.view.render();
    expect(checks.contextKey()).toContain(!source ? chapters[0].path : "project");

    // 返回设定时仍恢复原实体引用现场与入口焦点，不新增专用返回按钮。
    document.querySelector<HTMLButtonElement>("#moxu-tab-bible")!.click();
    expect(v.selectedBiblePath).toBe(target.path);
    expect(v.referenceStates.get(target.path).open).toBe(true);
    expect(document.activeElement?.isConnected).toBe(true);
    expect((document.activeElement as HTMLElement).dataset.returnFocus).toBe(mentionFocus);
  });

  it("无来源章且目标实体 0 命中：全作品 T 保留其他实体，V=0 使用全作品空态；返回恢复引用现场", async () => {
    const person = entity();
    const other: EntityRecord = { ...entity("location"), title: "灯塔", aliases: [] };
    const chapters = [
      { ...chapter(1, "灯塔在第一章。"), links: [], linkedPaths: [], characters: [], pov: undefined },
      { ...chapter(2, "第二章没有目标名称。"), links: [], linkedPaths: [], characters: [], pov: undefined },
    ];
    const h = viewHarness(snapshot(chapters, [], [person, other]));
    await h.ready;
    const v = h.view as unknown as Record<string, any>;
    v.focusChapterPath = chapters[0].path;
    v.tab = "bible";
    v.bibleSubview = "cards";
    v.selectedBiblePath = person.path;
    v.referenceStates.set(person.path, defaultOpenReferenceState());
    h.view.render();
    const entry = document.querySelector<HTMLButtonElement>(".moxu-reference-mention-entry")!;
    entry.focus();
    entry.click();
    expect(v.checks.onlyChapter).toBe(false);
    expect(mentionSection().querySelector(".moxu-checks-count-line")).toBeNull();
    expect(mentionSection().textContent).toContain("逐处显示行号、上下文与打开动作");
    await scanMentions();
    expect(mentionSection().querySelectorAll(".moxu-mention-occurrence")).toHaveLength(0);
    expect(mentionSection().querySelector(".moxu-checks-count-line")?.textContent).toContain("T=1");
    expect(mentionSection().querySelector(".moxu-checks-count-line")?.textContent).toContain("V=0");
    expect(mentionSection().textContent).toContain("当前筛选没有该实体的名称线索（全作品）");
    expect(mentionSection().textContent).not.toContain("先选择或打开一章");

    // 清除实体 chip 后恢复全部实体的 T=V=1，不影响扫描范围。
    document.querySelector<HTMLButtonElement>('button[aria-label="清除提及实体筛选"]')!.click();
    expect(v.checks.entityFilter).toBeUndefined();
    expect(v.checks.onlyChapter).toBe(false);
    expect(mentionSection().querySelectorAll(".moxu-mention-occurrence")).toHaveLength(1);
    expect(mentionSection().querySelector(".moxu-checks-count-line")?.textContent).toContain("V=1");

    // 返回仍复用 D03 的引用现场，不因章节范围修复丢失实体、展开和入口焦点。
    document.querySelector<HTMLButtonElement>("#moxu-tab-bible")!.click();
    expect(v.selectedBiblePath).toBe(person.path);
    expect(v.referenceStates.get(person.path).open).toBe(true);
    expect(document.activeElement?.textContent).toContain("在核对中查看未链接名称");
  });

  it("全作品部分完成时实体 0 不冒充全作品 0，且不显示已全部到达", async () => {
    const person = entity();
    const other: EntityRecord = { ...entity("location"), title: "灯塔", aliases: [] };
    const chapters = [
      { ...chapter(1, "灯塔在第一章。"), links: [], linkedPaths: [], characters: [], pov: undefined },
      { ...chapter(2, "第二章没有目标名称。"), links: [], linkedPaths: [], characters: [], pov: undefined },
    ];
    const h = viewHarness(snapshot(chapters, [], [person, other]));
    await h.ready;
    const v = h.view as unknown as Record<string, any>;
    v.tab = "bible";
    v.bibleSubview = "cards";
    v.selectedBiblePath = person.path;
    v.referenceStates.set(person.path, defaultOpenReferenceState());
    h.view.render();
    document.querySelector<HTMLButtonElement>(".moxu-reference-mention-entry")!.click();
    await scanMentions();

    const session = v.checks.session;
    expect(session.coverage.status).toBe("complete");
    const second = session.chapters.get(chapters[1].path);
    second.settled.delete("mentions");
    h.view.render();
    expect(mentionSection().querySelectorAll(".moxu-mention-occurrence")).toHaveLength(0);
    expect(mentionSection().querySelector(".moxu-checks-count-line")?.textContent).toContain("总数尚不可知");
    expect(mentionSection().textContent).toContain("已完成的全作品范围暂未得到该实体线索");
    expect(mentionSection().textContent).toContain("不能据此判断全作品为 0");
    expect(mentionSection().textContent).not.toContain("已显示当前筛选的全部 0 条");
    expect(mentionSection().textContent).toContain("继续计算未完成范围");
  });
});

function defaultOpenReferenceState() {
  return { open: true, type: "all" as const, reason: "all" as const, shown: 50, coverageOpen: false };
}

describe("V0410-D01 引用正文链接返回", () => {
  it("实体选中、引用筛选/100 条批次、首条与 520px 均保持，隐藏重绘不写 0", async () => {
    const person = entity();
    const chapters = Array.from({ length: 120 }, (_, index) => ({
      ...chapter(index + 1, `第${index + 1}行\n[[书/人物/林澈]]`),
      pov: person.path,
    }));
    const h = viewHarness(snapshot(chapters, [], [person]));
    await h.ready;
    const v = h.view as unknown as Record<string, any>;
    v.tab = "bible";
    v.bibleSubview = "cards";
    v.selectedBiblePath = person.path;
    v.referenceStates.set(person.path, {
      open: true, type: "all", reason: "body-link", shown: 100, coverageOpen: false,
    });
    h.view.render();
    expect(document.querySelectorAll(".moxu-reference-entry")).toHaveLength(100);
    const first = document.querySelector<HTMLElement>(".moxu-reference-entry [data-return-focus]")?.dataset.returnFocus;
    h.scroll(520);
    expect(v.tabScroll.get("main:bible:cards")).toBe(520);

    const lineButton = [...document.querySelectorAll<HTMLButtonElement>(".moxu-reference-entry-actions button")]
      .find((button) => /^正文第 \d+ 行$/.test(button.textContent?.trim() ?? ""));
    expect(lineButton).toBeTruthy();
    const targetPath = chapters[0].path;
    lineButton!.click();
    expect(h.openChapterAtLine).toHaveBeenCalledWith(targetPath, expect.any(Number));
    h.hideRender();
    expect(v.tabScroll.get("main:bible:cards")).toBe(520);
    h.setWidth(1600);
    h.activate();
    h.view.render();
    await assertReturnSamples(520);
    expect(h.scroller().scrollTop).toBe(520);
    expect(v.selectedBiblePath).toBe(person.path);
    const state = v.referenceStates.get(person.path);
    expect(state.reason).toBe("body-link");
    expect(state.shown).toBe(100);
    expect(document.querySelectorAll(".moxu-reference-entry")).toHaveLength(100);
    expect(document.querySelector<HTMLElement>(".moxu-reference-entry [data-return-focus]")?.dataset.returnFocus).toBe(first);
    expect(document.querySelector(".moxu-bible-row.is-selected")?.getAttribute("data-path")).toBe(person.path);
  });

  it("引用记录集合变化后不套用旧滚动，回稳定顶部", async () => {
    const person = entity();
    const chapters = Array.from({ length: 80 }, (_, index) => ({
      ...chapter(index + 1, `[[书/人物/林澈]]`), pov: person.path,
    }));
    const h = viewHarness(snapshot(chapters, [], [person]));
    await h.ready;
    const v = h.view as unknown as Record<string, any>;
    v.tab = "bible";
    v.selectedBiblePath = person.path;
    v.referenceStates.set(person.path, {
      open: true, type: "all", reason: "all", shown: 50, coverageOpen: false,
    });
    h.view.render();
    h.scroll(520);
    const open = [...document.querySelectorAll<HTMLButtonElement>(".moxu-reference-entry-actions button")]
      .find((button) => button.textContent?.trim() === "打开章节");
    open!.click();
    h.setSnapshot(snapshot(chapters.slice(1), [], [person]));
    h.hideRender();
    h.setWidth(1600);
    h.activate();
    h.view.render();
    expect(h.scroller().scrollTop).toBe(0);
    expect(v.tabScroll.get("main:bible:cards")).toBe(0);
  });
});
