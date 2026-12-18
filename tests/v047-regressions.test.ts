// @vitest-environment happy-dom
/**
 * v0.4.7 最终复验缺陷回归：直接驱动真实核对控制器、变化页与复核组件。
 * 不断言内部状态代替可见行为；需要验证程序化忽略门禁时才读取真实 session 项。
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import type MoxuPlugin from "../main";
import { ChecksController } from "../src/ui/checks-ui";
import { MoxuView } from "../src/ui/view";
import { renderReviewStatus, type ReviewHost, type ReviewTarget } from "../src/ui/review-ui";
import { FreshScanCoordinator } from "../src/vault/fresh-scan";
import type { VaultSnapshot } from "../src/vault/repository";
import type { ChapterRecord, EntityRecord } from "../src/domain/types";
import type { ChangeRecord } from "../src/domain/changes";
import type { ProofreadIssue } from "../src/domain/proofread";
import {
  createReviewReceipt,
  evaluateReviewReceipt,
  hashReviewBody,
  type ReviewNote,
} from "../src/domain/review-fingerprint";

beforeAll(() => {
  const window = new Window();
  for (const key of [
    "document", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLSelectElement",
    "HTMLDetailsElement", "Event", "MouseEvent", "KeyboardEvent", "InputEvent", "Node",
    "requestAnimationFrame", "window",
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

  interface CreateOptions {
    cls?: string;
    text?: string;
    value?: string;
    attr?: Record<string, string>;
  }

  function createEl(this: HTMLElement, tag: string, options?: CreateOptions) {
    const el = this.ownerDocument.createElement(tag);
    if (options?.cls) el.className = options.cls;
    if (options?.text !== undefined) el.textContent = options.text;
    if (options?.value !== undefined && "value" in el) (el as HTMLInputElement).value = options.value;
    for (const [key, value] of Object.entries(options?.attr ?? {})) {
      if (key === "type" && tag === "input") (el as HTMLInputElement).type = value;
      else el.setAttribute(key, value);
    }
    this.append(el);
    if (tag === "option" && options?.attr && "selected" in options.attr) {
      (el as HTMLOptionElement).selected = true;
    }
    return el;
  }
});

beforeEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const PROJECT = { path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "回归书", dailyGoal: 1000 };

function chapter(path: string, title: string, body = "正文", order = 1): ChapterRecord {
  const raw = `---\ntype: chapter\ntitle: ${title}\n---\n${body}`;
  return {
    path, title, order, status: "draft", characters: [], links: [], linkedPaths: [],
    wordCount: raw.length, body: raw, mtime: 1, size: raw.length,
    contentSha256: `content-${path}`, metadataSha256: `metadata-${path}`,
  };
}

function entity(path: string, title: string): EntityRecord {
  return { path, title, kind: "character", aliases: [], mtime: 1, links: [], state: "保持沉默", status: "active" };
}

function change(path: string, title: string, patch: Partial<ChangeRecord> = {}): ChangeRecord {
  return { path, title, status: "planned", characters: [], prior: [], links: [], mtime: 1, ...patch };
}

function snapshot(chapters: ChapterRecord[], changes: ChangeRecord[] = [], entities: EntityRecord[] = []): VaultSnapshot {
  return { project: PROJECT, chapters, changes, entities, threads: [], arcs: [], invalid: [] };
}

function pluginHarness(initial: VaultSnapshot, words?: string[]) {
  let current = initial;
  let loadError: Error | undefined;
  const proofreadIgnores = new Set<string>();
  const sensitiveIgnored = new Set<string>();
  const ignoreProofreadIssue = vi.fn(async (key: string) => { proofreadIgnores.add(key); });
  const ignoreSensitiveHit = vi.fn(async (key: string) => { sensitiveIgnored.add(key); });
  const plugin = {
    snapshot: initial,
    currentProject: initial.project,
    proofreadIgnores,
    sensitiveIgnored,
    pluginData: { isBlocked: false },
    settings: { sensitiveWordListPath: words === undefined ? undefined : "词表.txt" },
    freshScan: new FreshScanCoordinator({
      loadSnapshot: async () => {
        if (loadError) throw loadError;
        return current;
      },
    }),
    loadSensitiveList: vi.fn(async () => words === undefined
      ? undefined
      : words.length
        ? { status: "ok", path: "词表.txt", list: { words } }
        : { status: "ok", path: "词表.txt", list: { words: [] } }),
    ignoreProofreadIssue,
    ignoreSensitiveHit,
    restoreProofreadIssue: vi.fn(async () => undefined),
    restoreSensitiveHit: vi.fn(async () => undefined),
    clearProofreadIgnoreGroup: vi.fn(async () => undefined),
    clearSensitiveIgnores: vi.fn(async () => undefined),
    notifyProjectChanged: vi.fn(),
    chooseSensitiveList: vi.fn(),
    repo: { displayTitle: (path: string) => path.split("/").pop()?.replace(/\.md$/i, "") ?? path },
  } as unknown as MoxuPlugin;
  return {
    plugin,
    ignoreProofreadIssue,
    ignoreSensitiveHit,
    setLoadError(error?: Error) { loadError = error; },
    setSnapshot(next: VaultSnapshot) { current = next; },
  };
}

const callbacks = () => ({
  openChapter: vi.fn(),
  openNote: vi.fn(),
  editChange: vi.fn(),
  reloadIssues: () => [],
  goPlan: vi.fn(),
  requestViewRender: vi.fn(),
});

function mountChecks(plugin: MoxuPlugin, current?: ChapterRecord, issues: never[] = []) {
  const controller = new ChecksController(plugin);
  const host = document.createElement("div");
  document.body.append(host);
  const snap = (plugin as unknown as { snapshot: VaultSnapshot }).snapshot;
  const actions = { ...callbacks(), reloadIssues: () => issues };
  controller.render(host, snap, issues, current, actions);
  return { controller, host, actions };
}

function exactButton(root: ParentNode, text: string): HTMLButtonElement {
  const found = [...root.querySelectorAll("button")].find((item) => item.textContent?.trim() === text);
  if (!found) throw new Error(`找不到按钮：${text}`);
  return found;
}

function scanButton(host: HTMLElement): HTMLButtonElement {
  const found = [...host.querySelectorAll("button")]
    .find((item) => /^重新扫描(?:当前范围)?$/.test(item.textContent?.trim() ?? ""));
  if (!found) throw new Error("找不到重新扫描按钮");
  return found;
}

function switchInput(host: HTMLElement, label: string): HTMLInputElement {
  const menu = host.querySelector<HTMLDetailsElement>(".moxu-checks-rules-menu");
  if (menu && !menu.open) { menu.open = true; menu.dispatchEvent(new Event("toggle")); }
  const input = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!input) throw new Error(`找不到开关：${label}`);
  return input;
}

function setSwitch(host: HTMLElement, label: string, checked: boolean) {
  const input = switchInput(host, label);
  input.checked = checked;
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function section(host: HTMLElement, prefix: string): HTMLElement {
  const found = [...host.querySelectorAll<HTMLElement>(".moxu-checks-section")]
    .find((item) => item.querySelector("summary")?.textContent?.startsWith(prefix));
  if (!found) throw new Error(`找不到分区：${prefix}`);
  const details = found as HTMLDetailsElement;
  if (!details.open) { details.open = true; details.dispatchEvent(new Event("toggle")); }
  return found;
}

async function flushTurns(count = 20) {
  for (let i = 0; i < count; i++) await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

async function waitComplete(host: HTMLElement) {
  await vi.waitFor(
    () => expect(host.querySelector(".moxu-coverage-status")?.textContent ?? "").toContain("覆盖完整"),
    { timeout: 1200 },
  ).catch((error) => {
    throw new Error(`等待覆盖完整失败；当前页面：${host.textContent}`, { cause: error });
  });
  await flushTurns();
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe("V046-D02：整体 fatal 的 failed、上次扫描与只读旧结果", () => {
  it("同范围旧结果在失败后标为上次扫描、禁止程序化忽略；重扫成功才原子恢复", async () => {
    const current = chapter("书/正文/一.md", "一章", "他快速的走过。");
    const h = pluginHarness(snapshot([current]));
    const { controller, host } = mountChecks(h.plugin, current);
    scanButton(host).click();
    await waitComplete(host);
    const textSection = section(host, "文本");
    expect([...textSection.querySelectorAll("button")].some((button) => button.textContent === "忽略")).toBe(true);

    h.setLoadError(new Error("v047 injected overall read failure"));
    scanButton(host).click();
    await vi.waitFor(() => expect(host.querySelector(".moxu-scan-fatal")?.textContent).toContain("v047 injected overall read failure"));
    await flushTurns();

    const status = host.querySelector<HTMLElement>(".moxu-coverage-status");
    expect(status?.classList.contains("is-failed")).toBe(true);
    expect(status?.textContent).toContain("扫描失败");
    const coverageText = host.querySelector(".moxu-scan-coverage")?.textContent ?? "";
    expect(coverageText).not.toContain("覆盖完整");
    expect(coverageText).not.toContain("全部已检查");
    expect(coverageText).not.toMatch(/已完成\s*1\/1\s*章/);
    expect(coverageText).toContain("本次扫描整体不可用");
    expect(host.textContent).not.toContain("所有结果均已到达");

    const markers = [...host.querySelectorAll<HTMLElement>(".moxu-previous-scan")];
    expect(markers.length).toBeGreaterThanOrEqual(2);
    expect(markers.every((marker) => marker.textContent?.includes("上次扫描"))).toBe(true);
    expect(host.textContent).toContain("旧结果不代表本次范围已完成");
    expect(host.querySelectorAll(".moxu-proof-issue:not(.is-ignored)")).toHaveLength(1);
    expect([...section(host, "文本").querySelectorAll("button")].some((button) => button.textContent === "忽略")).toBe(false);
    expect(host.querySelector(".moxu-scan-fatal")?.textContent).toContain("v047 injected overall read failure");

    const internal = controller as unknown as {
      session?: { chapters: Map<string, { proofread: ProofreadIssue[] }> };
      ignoreText(item: ProofreadIssue, frequency: boolean): Promise<void>;
    };
    const issue = [...(internal.session?.chapters.values() ?? [])].flatMap((item) => item.proofread)[0];
    expect(issue).toBeTruthy();
    await internal.ignoreText(issue, false);
    expect(h.ignoreProofreadIssue).not.toHaveBeenCalled();

    h.setLoadError(undefined);
    scanButton(host).click();
    await waitComplete(host);
    expect(host.querySelector(".moxu-scan-fatal")).toBeNull();
    expect(host.querySelector(".moxu-previous-scan")).toBeNull();
    expect(host.querySelectorAll(".moxu-proof-issue:not(.is-ignored)")).toHaveLength(1);
    expect([...section(host, "文本").querySelectorAll("button")].some((button) => button.textContent === "忽略")).toBe(true);
  });

  it("无旧结果 fatal 不显示空成功、0 命中或上次扫描空区", async () => {
    const current = chapter("书/正文/一.md", "一章", "正文");
    const h = pluginHarness(snapshot([current]));
    h.setLoadError(new Error("fatal without previous"));
    const { host } = mountChecks(h.plugin, current);
    scanButton(host).click();
    await vi.waitFor(() => expect(host.querySelector(".moxu-coverage-status.is-failed")).toBeTruthy());
    expect(host.textContent).toContain("本次没有可用扫描结果");
    expect(host.textContent).not.toContain("还没有本次核对结果");
    expect(host.querySelector(".moxu-previous-scan")).toBeNull();
    expect(host.querySelector(".moxu-checks-count-line")).toBeNull();
    expect(host.textContent).not.toContain("全文无问题");
  });
});

describe("V046-D06：范围、章节、规则与迟到失败的上下文隔离", () => {
  it("当前章慢扫描中切全作品：立即回到空态，旧响应不得显示全作品 complete 或旧章行", async () => {
    const c1 = chapter("书/正文/一.md", "一章", "他快速的走过。");
    const c2 = chapter("书/正文/二.md", "二章", "第二章", 2);
    const h = pluginHarness(snapshot([c1, c2]));
    const coordinator = h.plugin.freshScan;
    const realScan = coordinator.scan.bind(coordinator);
    const gate = deferred<void>();
    const scanSpy = vi.spyOn(coordinator, "scan").mockImplementationOnce(async (options) => {
      await gate.promise;
      return realScan(options);
    });
    const { host } = mountChecks(h.plugin, c1);
    scanButton(host).click();
    await vi.waitFor(() => expect(scanSpy).toHaveBeenCalledTimes(1));

    exactButton(host, "仅本章").click();
    expect(host.textContent).toContain("范围或规则已变化，请重新扫描");
    expect(host.textContent).toContain("还没有本次核对结果");
    expect(host.querySelectorAll(".moxu-proof-issue")).toHaveLength(0);

    gate.resolve();
    await flushTurns(30);
    expect(host.textContent).toContain("还没有本次核对结果");
    expect(host.querySelector(".moxu-coverage-status")?.textContent ?? "").not.toContain("覆盖完整");
    expect(host.textContent).not.toContain("全作品 · 覆盖完整");
    expect(host.querySelectorAll(".moxu-proof-issue")).toHaveLength(0);
    expect(host.textContent).not.toContain("新扫描结果已替换上次结果");

    scanButton(host).click();
    await waitComplete(host);
    expect(host.textContent).toContain("全作品 · 覆盖完整");
    expect(host.textContent).toContain("已完成 2/2 章");
  });

  it("切章与规则切换都使旧请求失效；迟到 reject 不污染新上下文", async () => {
    const c1 = chapter("书/正文/一.md", "一章", "他快速的走过。");
    const c2 = chapter("书/正文/二.md", "二章", "第二章", 2);
    const h = pluginHarness(snapshot([c1, c2]));
    const coordinator = h.plugin.freshScan;
    const first = deferred<never>();
    const scanSpy = vi.spyOn(coordinator, "scan").mockImplementationOnce(() => first.promise);
    const { controller, host } = mountChecks(h.plugin, c1);
    scanButton(host).click();
    await vi.waitFor(() => expect(scanSpy).toHaveBeenCalledTimes(1));

    controller.render(host, snapshot([c1, c2]), [], c2, callbacks());
    expect(host.textContent).toContain("当前章已切换");
    first.reject(new Error("late chapter failure"));
    await flushTurns();
    // v0.5：未扫描时只显示空态+范围控件；切章后范围语义在空态与后续扫描中验证。
    expect(host.textContent).not.toContain("扫描失败");
    expect(host.querySelector(".moxu-coverage-status")).toBeNull();

    const second = deferred<never>();
    scanSpy.mockImplementationOnce(() => second.promise);
    scanButton(host).click();
    await vi.waitFor(() => expect(scanSpy).toHaveBeenCalledTimes(2));
    setSwitch(host, "基础校对开关", false);
    expect(host.textContent).toContain("规则范围已变化");
    expect(host.textContent).toContain("还没有本次核对结果");
    second.reject(new Error("late rule failure"));
    await flushTurns();
    expect(host.querySelector(".moxu-scan-fatal")).toBeNull();
    expect(host.textContent).not.toContain("late rule failure");
    expect(host.querySelectorAll(".moxu-proof-issue")).toHaveLength(0);
  });
});

describe("V046-D05：坏变化就地展示完整路径与具体原因", () => {
  function changeView(snap: VaultSnapshot) {
    const openNote = vi.fn();
    const view = Object.create(MoxuView.prototype) as Record<string, any>;
    Object.assign(view, {
      plugin: {
        snapshot: snap,
        currentProject: snap.project,
        repo: { displayTitle: (path: string) => path },
        editChange: vi.fn(),
        openNote,
        openChapter: vi.fn(),
      },
      changeQuery: "绝不存在的词",
      changeField: "choice",
      changeStatus: "actual",
      changeCharacter: undefined,
      changeShown: 50,
      render: vi.fn(),
      navigateToChapter: vi.fn(),
      reviewHost: () => ({ projectPath: undefined, receipts: {}, dataBlocked: false }),
      reviewTarget: () => ({ kind: "change-actual", path: "", title: "", note: { status: "actual" } }),
    });
    return { view, openNote };
  }

  function paint(view: Record<string, any>, host: HTMLElement, snap: VaultSnapshot) {
    host.replaceChildren();
    const renderBody = MoxuView.prototype as unknown as {
      renderChangesBody(parent: HTMLElement, chapters: ChapterRecord[]): void;
    };
    renderBody.renderChangesBody.call(view, host, snap.chapters);
  }

  it("查询 0 时警告内可展开两条诊断，保留打开动作与原筛选状态；有结果/清空查询仍保留", () => {
    const person = entity("书/人物/林澈.md", "林澈");
    const good = change("书/变化/可检索.md", "可检索变化", { status: "actual", choice: "命中唯一词" });
    const readBad = change("书/变化/只读目录/坏读取.md", "坏读取标题", { readError: "EACCES unique-read-reason" });
    const parseBad = change("书/变化/坏YAML目录/坏解析.md", "坏解析标题", { parseError: "YAML unique-parse-reason" });
    const snap = snapshot([], [good, readBad, parseBad], [person]);
    const { view, openNote } = changeView(snap);
    view.changeCharacter = person.path;
    const host = document.createElement("div");
    document.body.append(host);
    paint(view, host, snap);

    expect(host.textContent).toContain("2 条人物变化未纳入搜索；即使结果为 0，也不能说全库没有这个词");
    const warning = host.querySelector<HTMLElement>(".moxu-banner[role='alert']");
    const details = warning?.querySelector<HTMLDetailsElement>("details.moxu-invalid-change-details");
    expect(details).toBeTruthy();
    expect(details?.open).toBe(false);
    expect(details?.querySelector("summary")?.textContent).toContain("查看未完成记录 2 条");
    details!.open = true;
    details!.dispatchEvent(new Event("toggle"));
    const rows = [...details!.querySelectorAll<HTMLElement>(".moxu-invalid-change")];
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain(readBad.path);
    expect(rows[0].textContent).toContain("读取失败：EACCES unique-read-reason");
    expect(rows[1].textContent).toContain(parseBad.path);
    expect(rows[1].textContent).toContain("YAML/属性解析失败：YAML unique-parse-reason");

    exactButton(rows[0], "打开未完成记录：坏读取标题").click();
    expect(openNote).toHaveBeenCalledWith(readBad.path);
    expect(view.changeQuery).toBe("绝不存在的词");
    expect(view.changeField).toBe("choice");
    expect(view.changeStatus).toBe("actual");
    expect(view.changeCharacter).toBe(person.path);
    expect(host.querySelector<HTMLInputElement>('input[aria-label="搜索人物变化"]')?.value).toBe("绝不存在的词");

    view.changeQuery = "命中唯一词";
    view.changeField = "choice";
    view.changeStatus = "all";
    view.changeCharacter = undefined;
    paint(view, host, snap);
    expect(host.querySelectorAll(".moxu-change-card")).toHaveLength(1);
    expect(host.querySelector(".moxu-invalid-change-details")).toBeTruthy();
    expect(host.querySelector<HTMLDetailsElement>(".moxu-invalid-change-details")?.open).toBe(true);
    expect(host.textContent).toContain(readBad.path);

    view.changeQuery = "";
    view.changeField = "";
    paint(view, host, snap);
    expect(host.querySelector(".moxu-invalid-change-details")).toBeTruthy();
    expect(host.textContent).toContain("2 条人物变化未纳入搜索");
    expect(host.querySelector<HTMLDetailsElement>(".moxu-invalid-change-details")?.open).toBe(true);
  });
});

describe("V046-D08：全部可选规则关闭的独立总说明", () => {
  it("文本与提及关闭且敏感词未开启时出现；任一规则重开即消失，结构仍独立显示", () => {
    const current = chapter("书/正文/一.md", "一章", "正文");
    const structure = { path: current.path, severity: "warning", message: "结构独立问题" } as never;
    const h = pluginHarness(snapshot([current]));
    const { host } = mountChecks(h.plugin, current, [structure]);
    const allOff = () => host.querySelector<HTMLElement>(".moxu-all-optional-off");

    expect(allOff()).toBeNull();
    setSwitch(host, "基础校对开关", false);
    setSwitch(host, "未链接提及开关", false);
    expect(allOff()?.textContent).toContain("文本、提及和敏感词均已关闭；结构检查仍会运行");
    expect(allOff()?.textContent).toContain("可在「规则」菜单分别开启");
    expect(host.querySelector(".moxu-checks-count-line")).toBeNull();
    expect(host.textContent).not.toContain("全文无问题");
    expect(host.textContent).not.toContain("扫描完成，未命中当前规则");
    expect(section(host, "结构").textContent).toContain("结构独立问题");
    expect(section(host, "结构").textContent).toContain("全作品 · 不受仅本章影响");

    setSwitch(host, "未链接提及开关", true);
    expect(allOff()).toBeNull();
    setSwitch(host, "未链接提及开关", false);
    expect(allOff()).not.toBeNull();
    setSwitch(host, "敏感词自查开关", true);
    expect(allOff()).toBeNull();
    setSwitch(host, "敏感词自查开关", false);
    expect(allOff()).not.toBeNull();

    setSwitch(host, "高频词规则开关", true);
    expect(allOff()).toBeNull();
    setSwitch(host, "高频词规则开关", false);
    expect(allOff()).toBeNull();
    setSwitch(host, "基础校对开关", false);
    expect(allOff()).not.toBeNull();
  });
});

describe("V046-D07：词表未选择/空/失效/读取失败不得显示未命中或 V=0", () => {
  it("四态都保留原因与重选入口，覆盖 partial，且没有未命中与零结论", async () => {
    const current = chapter("书/正文/一.md", "一章", "正文");
    const cases = [
      { name: "未选择", path: undefined, load: undefined, expected: "还没有指定词表", action: "选择词表文件" },
      { name: "空词表", path: "空.txt", load: { status: "ok", path: "空.txt", list: { words: [] } }, expected: "词表为空或未配置", action: "重新选择词表" },
      { name: "路径失效", path: "缺失.txt", load: { status: "missing", path: "缺失.txt", message: "找不到词表文件" }, expected: "找不到词表文件", action: "重新选择词表" },
      { name: "读取失败", path: "坏.txt", load: { status: "read-error", path: "坏.txt", message: "无法读取词表：denied" }, expected: "无法读取词表：denied", action: "重新选择词表" },
    ];
    for (const testCase of cases) {
      const h = pluginHarness(snapshot([current]));
      Object.assign(h.plugin.settings, { sensitiveWordListPath: testCase.path });
      vi.mocked(h.plugin.loadSensitiveList).mockResolvedValue(testCase.load as never);
      const { host } = mountChecks(h.plugin, current);
      setSwitch(host, "敏感词自查开关", true);
      scanButton(host).click();
      await vi.waitFor(() => expect(host.querySelector(".moxu-coverage-status")?.textContent).toContain("部分完成"), { timeout: 5000 });
      const sensitive = section(host, "敏感词");
      expect(sensitive.textContent, testCase.name).toContain(testCase.expected);
      expect(exactButton(sensitive, testCase.action), testCase.name).toBeTruthy();
      expect(sensitive.textContent, testCase.name).not.toContain("当前范围未命中作者词表");
      expect(sensitive.querySelector(".moxu-checks-count-line"), testCase.name).toBeNull();
      expect(sensitive.textContent, testCase.name).not.toMatch(/V=0/);
      host.remove();
    }
  });
});

describe("V046-D01：compact 异步 current 必须同步 is-current", () => {
  it("真实异步 evaluate 返回 current 后移除 warning 并加上 current，不放宽同步夹具", async () => {
    const note: ReviewNote & EntityRecord = {
      path: "书/人物/林澈.md", title: "林澈", kind: "character", aliases: [], mtime: 1, links: [],
      state: "保持沉默", status: "active", fileCreatedTime: 10,
    };
    const sourceRaw = "---\ntype: chapter\n---\n正文";
    const receipt = createReviewReceipt({
      kind: "entity-state", note, mode: "fields-and-body", fileCreatedTime: 10,
      bodySources: [{ path: "书/正文/一.md", bodySha256: hashReviewBody(sourceRaw)! }],
    });
    const receipts: ReviewHost["receipts"] = { "书/书.md": { items: { [note.path]: receipt } } };
    const host: ReviewHost = {
      app: {} as never,
      projectPath: PROJECT.path,
      receipts,
      dataBlocked: false,
      evaluate: async (target) => evaluateReviewReceipt({
        kind: target.kind,
        notePath: target.path,
        note: target.note,
        receipt,
        targetAvailable: true,
        currentFileCreatedTime: 10,
        sources: [{ path: "书/正文/一.md", raw: sourceRaw }],
      }),
      confirm: vi.fn(),
      reloadLatest: vi.fn(),
      requestRender: vi.fn(),
      openNote: vi.fn(),
    };
    const target: ReviewTarget = { kind: "entity-state", path: note.path, title: note.title, note };
    const parent = document.createElement("div");
    document.body.append(parent);
    const el = renderReviewStatus(parent, host, target)!;
    expect(el.classList.contains("is-warning")).toBe(true);
    await vi.waitFor(() => expect(el.textContent).toContain("当前版本已复核"));
    expect(el.classList.contains("is-current")).toBe(true);
    expect(el.classList.contains("is-warning")).toBe(false);
  });
});
