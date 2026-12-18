// moxu v0.5.0 W2 界面渲染与缓存微基准（happy-dom DOM 夹具，不是 Obsidian 实机）。
// 用法：npx vite-node -c vitest.config.ts tests/benchmarks/v050-ui-bench.mjs [输出 JSON 路径]
// 说明：夹具在内存中按 200/500 章规模构造；H1 扫描使用内存快照（不含真实 vault 读盘），
// 规划/设定/作品/变化/引用均为 DOM 夹具测量，绝对毫秒不可直接等同于 Obsidian 桌面值。
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { performance } from "node:perf_hooks";
import { Window } from "happy-dom";

const OUTPUT = process.argv[2] ?? "/tmp/moxu-v050/bench-ui.json";

const win = new Window();
for (const key of [
  "document", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLButtonElement",
  "HTMLSelectElement", "HTMLOptionElement", "HTMLDetailsElement", "Event", "MouseEvent",
  "KeyboardEvent", "InputEvent", "Node", "requestAnimationFrame", "window", "MutationObserver",
  "getComputedStyle", "CSS",
]) Object.assign(globalThis, { [key]: win[key] });
globalThis.CSS = globalThis.CSS ?? { escape: (value) => value.replace(/["\\]/g, "\\$&") };
const proto = win.HTMLElement.prototype;
proto.empty = function () { this.replaceChildren(); };
proto.addClass = function (...names) { this.classList.add(...names); };
proto.removeClass = function (...names) { this.classList.remove(...names); };
proto.toggleClass = function (name, force) { this.classList.toggle(name, force); };
proto.setText = function (text) { this.textContent = text; };
proto.createDiv = function (options) { return make(this, "div", options); };
proto.createSpan = function (options) { return make(this, "span", options); };
proto.createEl = function (tag, options) { return make(this, tag, options); };
proto.scrollIntoView = function () {};
function make(parent, tag, options) {
  const el = parent.ownerDocument.createElement(tag);
  if (options?.cls) el.className = options.cls;
  if (options?.text !== undefined) el.textContent = options.text;
  if (options?.value !== undefined && "value" in el) el.value = options.value;
  for (const [key, value] of Object.entries(options?.attr ?? {})) {
    if (value === undefined || value === null) continue;
    if (key === "type" && el.tagName === "INPUT") el.type = value;
    else el.setAttribute(key, value);
  }
  parent.append(el);
  if (tag === "option" && options?.attr && "selected" in options.attr) el.selected = true;
  return el;
}

const { MoxuView } = await import("../../src/ui/view.ts");
const { ChecksController } = await import("../../src/ui/checks-ui.ts");
const { renderReferencePanel, defaultReferenceState } = await import("../../src/ui/reference-ui.ts");
const { FreshScanCoordinator } = await import("../../src/vault/fresh-scan.ts");
const { defaultVocabulary } = await import("../../src/knowledge/vocabulary.ts");
const { resetReferenceIndexCache, referenceIndexCacheStats, buildReferenceIndexFromSnapshot } = await import("../../src/domain/reference-index.ts");

function summarize(samples, digits = 2) {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const pick = (q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
  const median = sorted.length % 2
    ? sorted[(sorted.length - 1) / 2]
    : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  return {
    n: samples.length,
    p50: Number(median.toFixed(digits)),
    p95: Number(pick(0.95).toFixed(digits)),
    min: Number(sorted[0].toFixed(digits)),
    max: Number(sorted.at(-1).toFixed(digits)),
  };
}

function bench(fn, warmup = 1, reps = 5) {
  for (let i = 0; i < warmup; i += 1) fn();
  const samples = [];
  for (let i = 0; i < reps; i += 1) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  return summarize(samples);
}

const PROJECT = {
  path: "性能库/性能库.md", folder: "性能库", chapterFolder: "性能库/正文", title: "性能库",
  dailyGoal: 1000, wordTarget: 1500000, deadline: "2027-12-20",
};

function buildFixture(chapterCount) {
  const arcCount = chapterCount <= 200 ? 5 : 13;
  const entityCount = chapterCount <= 200 ? 100 : 250;
  const characterCount = chapterCount <= 200 ? 61 : 151;
  const locationCount = chapterCount <= 200 ? 20 : 50;
  const changeCount = chapterCount <= 200 ? 500 : 1250;
  const arcs = Array.from({ length: arcCount }, (_, index) => ({
    path: `性能库/卷弧/第${String(index + 1).padStart(2, "0")}卷.md`,
    title: `第${index + 1}卷`, status: "open", links: [], mtime: index + 1, order: index + 1,
  }));
  const entities = Array.from({ length: entityCount }, (_, index) => {
    const kind = index < characterCount ? "character" : index < characterCount + locationCount ? "location" : index % 2 ? "rule" : "item";
    const folder = kind === "character" ? "人物" : kind === "location" ? "地点" : "设定";
    const title = `${kind === "character" ? "人物" : kind === "location" ? "地点" : "设定"}${String(index + 1).padStart(3, "0")}`;
    return {
      path: `性能库/${folder}/${title}.md`, title, kind, aliases: [], mtime: index + 1, links: [],
      summary: `${title} 摘要`, state: kind === "character" ? "当前状态" : undefined,
    };
  });
  const characters = entities.filter((entity) => entity.kind === "character");
  const filler = "潮声穿过空旷的码头，她把旧册放在灯下，等待下一次涨潮。";
  const chapters = Array.from({ length: chapterCount }, (_, index) => {
    const id = String(index + 1).padStart(3, "0");
    const extra = index % 4 === 0 ? "他快速的走过。" : "";
    const mention = index % 10 === 0 && characters[1] ? ` ${characters[1].title}在码头。` : "";
    const bodyText = `${filler.repeat(110)}${extra}${mention}`.slice(0, 3000);
    const raw = `---\ntype: chapter\ntitle: 第${id}章\norder: ${(index + 1) * 10}\nstatus: draft\n---\n${bodyText}\n`;
    return {
      path: `性能库/正文/第${id}章.md`, title: `第${id}章`, order: (index + 1) * 10, status: "draft",
      arc: arcs[index % arcCount]?.path,
      characters: [characters[index % characters.length]?.path, characters[(index + 1) % characters.length]?.path].filter(Boolean),
      pov: characters[index % Math.min(10, characters.length)]?.path,
      location: entities[characterCount + (index % locationCount)]?.path,
      links: [], linkedPaths: [], unresolvedLinks: [],
      wordCount: 3000, body: raw, mtime: index + 1, size: raw.length,
      contentSha256: `content-${id}`, metadataSha256: `meta-${id}`,
      outline: `章纲 ${index + 1}`, plannedWordCount: 3000, summary: `摘要 ${index + 1}`,
    };
  });
  // 让第一个主要人物有约 60 条显式引用（H5 引用面板目标夹具口径）。
  for (let index = 0; index < Math.min(60, chapters.length); index += 1) {
    if (characters[0]) chapters[index].pov = characters[0].path;
  }
  const changes = Array.from({ length: changeCount }, (_, index) => ({
    path: `性能库/变化/变化${String(index + 1).padStart(4, "0")}.md`,
    title: `变化${index + 1}`, status: index % 2 ? "actual" : "planned",
    chapter: chapters[index % chapters.length]?.path,
    characters: [entities[index % entities.length]?.path].filter(Boolean),
    choice: index % 5 === 0 ? "她交出旧册" : "她继续等待",
    plan: "计划", after: `结果${index}`, evidence: `证据${index}`,
    prior: [], links: [], mtime: index + 1,
  }));
  const threads = Array.from({ length: chapterCount <= 200 ? 40 : 100 }, (_, index) => ({
    path: `性能库/伏笔/伏笔${String(index + 1).padStart(3, "0")}.md`,
    title: `伏笔${index + 1}`, status: index % 3 === 0 ? "paid" : "open",
    links: [], mtime: index + 1, planted: chapters[(index * 3) % chapters.length]?.path,
  }));
  const snapshot = { project: PROJECT, chapters, arcs, entities, threads, changes, invalid: [] };
  return { snapshot, counts: { chapters: chapterCount, arcs: arcCount, entities: entityCount, characters: characterCount, changes: changeCount, threads: threads.length } };
}

function makePlugin(snapshot) {
  const leaf = { getRoot: () => ({}) };
  const workspace = {
    rootSplit: {}, on: () => ({}), getActiveFile: () => ({ path: snapshot.chapters[0].path }),
    getMostRecentLeaf: () => undefined, activeLeaf: leaf, setActiveLeaf: () => {},
    getLeavesOfType: () => [], revealLeaf: async () => undefined,
  };
  const app = {
    workspace,
    vault: {
      on: () => ({}), getMarkdownFiles: () => snapshot.chapters.map((item) => ({ path: item.path })),
      getFileByPath: (path) => (path ? { path } : null), cachedRead: async () => "",
    },
  };
  const plugin = {
    app, snapshot, currentProject: snapshot.project, projects: [snapshot.project],
    settings: {
      overdueThreshold: 8, viewPrefs: { listDensity: "standard", showSessionGoal: true, sidebarTab: "write" },
      templates: {}, followActiveNote: true, countMode: "mixed",
    },
    pluginData: { isBlocked: false }, reviewReceiptData: {}, knowledgeVocabulary: defaultVocabulary(),
    proofreadIgnores: new Set(), sensitiveIgnored: new Set(),
    repo: { displayTitle: (path) => path.split("/").pop()?.replace(/\.md$/i, "") ?? path },
    todayWords: () => 0, sessionWriting: () => 0, recentWriting: () => [], todayStats: {},
    onProjectChanged: () => () => undefined, onWordsChanged: () => () => undefined,
    reloadSnapshot: async () => snapshot, setViewPrefs: async () => undefined,
    openChapter: async () => true, openNote: async () => undefined,
    editProject: async () => undefined, editChapterProperties: () => {}, openOutline: async () => undefined,
    editChange: () => {}, editThread: () => {}, editEntity: () => {}, createChange: () => {},
    reportError: () => {}, freshScan: {},
    templatePreview: () => ({ empty: true, fields: [], ignoredKeys: [] }),
    averageRecordedWriting: () => ({ average: 0, recordedDays: 0 }),
    writingStreakDays: () => 0, sessionWritingSpeed: () => ({ words: 0, elapsedMinutes: 0, wordsPerMinute: 0 }),
  };
  return { plugin, leaf, app };
}

function createView(snapshot, initialTab = "plan") {
  const { plugin, leaf, app } = makePlugin(snapshot);
  const view = new MoxuView(leaf, plugin);
  const content = document.createElement("main");
  content.className = "moxu-view";
  document.body.append(content);
  Object.defineProperty(content, "clientWidth", { configurable: true, get: () => 1200 });
  Object.assign(view, {
    contentEl: content, app, leaf, tab: initialTab, tabTouched: true, closed: false,
    companionTab: "write", confirmedChapterPath: snapshot.chapters[0]?.path,
    bibleSubview: "cards", bibleKind: "", threadSubview: "changes", threadView: "board",
  });
  view.isSidebarView = () => false;
  view.contentWidth = () => 1200;
  return { view, content, plugin };
}

function scrollTop(content, top) {
  const scroller = content.querySelector(".moxu-main");
  if (!scroller) return;
  Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 600 });
  Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 20000 });
  scroller.scrollTop = top;
  scroller.dispatchEvent(new Event("scroll"));
}

function measureRenderSwitch(snapshot, targetTab, reps = 6) {
  const { view, content } = createView(snapshot, "write");
  view.tab = "write";
  view.render();
  const samples = [];
  for (let i = 0; i < reps; i += 1) {
    view.tab = "write";
    view.render();
    const start = performance.now();
    view.tab = targetTab;
    view.render();
    samples.push(performance.now() - start);
  }
  const result = summarize(samples);
  const domNodes = content.querySelectorAll("*").length;
  const extra = {};
  if (targetTab === "plan") {
    const rows = [...content.querySelectorAll(".moxu-plan-item")];
    extra.planMountedRows = rows.length;
    extra.planRowMaxDom = rows.reduce((max, row) => Math.max(max, row.querySelectorAll("*").length), 0);
    const before = rows.map((row) => row.dataset.path);
    scrollTop(content, 400);
    const after = [...content.querySelectorAll(".moxu-plan-item")];
    extra.planScrollChangedWindow = after[0]?.dataset.path !== before[0];
  }
  if (targetTab === "bible") {
    extra.bibleMountedRows = content.querySelectorAll(".moxu-bible-row").length;
    scrollTop(content, 500);
    extra.bibleMountedRowsAfterScroll = content.querySelectorAll(".moxu-bible-row").length;
  }
  if (targetTab === "project") {
    const expandSamples = [];
    let mountedRows = 0;
    for (let i = 0; i < reps; i += 1) {
      // 每次用新视图测“折叠区首次展开”，避免复用已构建 body 误测成 0ms。
      const fresh = createView(snapshot, "project");
      fresh.view.render();
      const stats = [...fresh.content.querySelectorAll(".moxu-project-section")]
        .find((item) => item.querySelector("summary")?.textContent?.includes("统计"));
      const start = performance.now();
      stats.open = true;
      stats.dispatchEvent(new Event("toggle"));
      expandSamples.push(performance.now() - start);
      mountedRows = fresh.content.querySelectorAll(".moxu-stats-table tbody tr:not([data-virtual-spacer])").length;
      fresh.content.remove();
    }
    extra.projectStatsFirstExpandMs = summarize(expandSamples);
    extra.projectStatsMountedRows = mountedRows;
  }
  content.remove();
  return { ...result, domNodes, ...extra };
}

function measureReference(snapshot, entity) {
  resetReferenceIndexCache();
  const actions = {
    openChapter: () => {}, openChapterProperty: () => {}, openChapterLine: () => {}, editChange: () => {},
    openNote: () => {}, filterChangesByCharacter: () => {}, searchChangesByName: () => {},
    showUnlinkedMentions: () => {}, showStructure: () => {}, reviewForEntry: () => undefined,
  };
  const context = { snapshot, project: snapshot.project, entity, actions, allMarkdownPaths: snapshot.chapters.map((item) => item.path) };
  const renderOnce = () => {
    const host = document.createElement("div");
    document.body.append(host);
    renderReferencePanel(host, context, defaultReferenceState(true));
    const entries = host.querySelectorAll(".moxu-reference-entry").length;
    host.remove();
    return entries;
  };
  // 冷索引首次展开
  const coldStart = performance.now();
  const coldEntries = renderOnce();
  const coldMs = performance.now() - coldStart;
  // 缓存命中后再次展开（新宿主）
  const warm = bench(renderOnce, 1, 6);
  // 新快照对象、同内容：索引命中内容指纹缓存
  const cloned = { ...snapshot, chapters: snapshot.chapters.map((item) => ({ ...item })), changes: snapshot.changes.map((item) => ({ ...item })) };
  const afterCloneStart = performance.now();
  buildReferenceIndexFromSnapshot(cloned);
  const cloneMs = performance.now() - afterCloneStart;
  const changedSnapshot = {
    ...snapshot,
    chapters: snapshot.chapters.map((item, index) => index === 0 ? { ...item, body: `${item.body}\n补记。`, contentSha256: undefined } : item),
  };
  const rebuild = bench(() => buildReferenceIndexFromSnapshot(changedSnapshot), 1, 5);
  const stats = referenceIndexCacheStats();
  return { coldMs: Number(coldMs.toFixed(2)), coldEntries, warm, cloneSameContentMs: Number(cloneMs.toFixed(2)), rebuildAfterOneChapter: rebuild, cacheStats: stats };
}

// H3：单章外部修改后的 keyed 局部更新 UI 主体（happy-dom DOM 夹具；不含真实 vault 读盘与 350ms 去抖）。
function measureIncrementalRefresh(snapshot) {
  const { view, content, plugin } = createView(snapshot, "plan");
  view.render();
  const shellBefore = content.querySelector(".moxu-shell");
  const toolbarBefore = content.querySelector(".moxu-plan-tools");
  let current = snapshot;
  const samples = [];
  for (let rep = 0; rep < 6; rep += 1) {
    const index = (rep * 17) % current.chapters.length;
    const changed = {
      ...current.chapters[index],
      title: `改动${rep + 1}`,
      wordCount: 2800 + rep,
      contentSha256: `content-mod-${rep + 1}`,
      body: `${current.chapters[index].body}\n外部补写 ${rep + 1}`,
    };
    const next = {
      ...current,
      chapters: current.chapters.map((item, itemIndex) => itemIndex === index ? changed : item),
    };
    plugin.snapshot = next;
    const start = performance.now();
    view.applySnapshotDelta(current, next, [{ path: changed.path, kind: "modify" }]);
    samples.push(performance.now() - start);
    current = next;
  }
  const keyed = summarize(samples);
  const result = {
    keyedRefreshBody: keyed,
    debounceFixedMs: 350,
    externalLatencyUiEstimateP50Ms: Number((350 + keyed.p50).toFixed(2)),
    externalLatencyUiEstimateP95Ms: Number((350 + keyed.p95).toFixed(2)),
    shellNodeReused: content.querySelector(".moxu-shell") === shellBefore,
    toolbarNodeReused: content.querySelector(".moxu-plan-tools") === toolbarBefore,
    viewDomNodes: content.querySelectorAll("*").length,
    planMountedRows: content.querySelectorAll(".moxu-plan-item").length,
  };
  content.remove();
  return result;
}

// H4：冷启动壳首帧与后续水合渲染（happy-dom DOM 夹具；不含 Electron/Obsidian 启动与真实 vault 读盘）。
function createHydratingView(snapshot) {
  const { plugin, leaf, app } = makePlugin(snapshot);
  let status = "hydrating";
  Object.assign(plugin, {
    snapshot: undefined,
    currentProject: undefined,
    projects: [],
    settings: { ...plugin.settings, activeProject: snapshot.project.path },
    getHydrationStatus: () => status,
    isHydrating: () => status === "hydrating",
    getHydrationError: () => undefined,
    hydrationProjectHint: () => ({ path: snapshot.project.path, title: snapshot.project.title }),
    waitForHydration: () => Promise.resolve(),
  });
  const view = new MoxuView(leaf, plugin);
  const content = document.createElement("main");
  content.className = "moxu-view";
  document.body.append(content);
  Object.defineProperty(content, "clientWidth", { configurable: true, get: () => 1200 });
  Object.assign(view, {
    contentEl: content, app, leaf, tab: "plan", tabTouched: true, closed: false,
    companionTab: "write", confirmedChapterPath: snapshot.chapters[0]?.path,
    bibleSubview: "cards", bibleKind: "", threadSubview: "changes", threadView: "board",
  });
  view.isSidebarView = () => false;
  view.contentWidth = () => 1200;
  return {
    view, content, plugin,
    ready() {
      status = "ready";
      plugin.snapshot = snapshot;
      plugin.currentProject = snapshot.project;
      plugin.projects = [snapshot.project];
    },
  };
}

function measureColdStart(snapshot) {
  const shellSamples = [];
  const hydrateSamples = [];
  let skeletonRows = 0;
  let skeletonRowHeight = "";
  let finalRowHeight = "";
  let shellStable = false;
  let fakeEmptyText = false;
  for (let rep = 0; rep < 7; rep += 1) {
    const cold = createHydratingView(snapshot);
    const shellStart = performance.now();
    cold.view.render();
    const shellElapsed = performance.now() - shellStart;
    if (rep > 0) shellSamples.push(shellElapsed);
    if (rep === 0) {
      const shell = cold.content.querySelector(".moxu-shell");
      const skeleton = cold.content.querySelector(".moxu-skeleton-list");
      skeletonRows = cold.content.querySelectorAll(".moxu-skeleton-row").length;
      skeletonRowHeight = skeleton?.style.getPropertyValue("--moxu-skeleton-row-height") ?? "";
      const text = shell?.textContent ?? "";
      fakeEmptyText = /0\s*章|0\s*字|0\s*作品|未设目标/.test(text);
      cold.ready();
      const hydrateStart = performance.now();
      cold.view.render();
      const hydrateElapsed = performance.now() - hydrateStart;
      if (rep === 0) hydrateSamples.push(hydrateElapsed);
      const readyShell = cold.content.querySelector(".moxu-shell");
      const list = cold.content.querySelector("[data-list='plan-chapters']");
      finalRowHeight = list?.dataset.virtualRowHeight ?? "";
      const order = (shell) => [...(shell?.children ?? [])]
        .map((node) => node.tagName).filter((tag) => ["HEADER", "NAV", "MAIN", "FOOTER"].includes(tag));
      shellStable = JSON.stringify(order(shell)) === JSON.stringify(order(readyShell))
        && readyShell?.getAttribute("data-shell-status") === "ready"
        && !cold.content.querySelector(".moxu-skeleton");
    } else {
      cold.ready();
      const hydrateStart = performance.now();
      cold.view.render();
      hydrateSamples.push(performance.now() - hydrateStart);
      if (rep === 1) {
        finalRowHeight = cold.content.querySelector("[data-list='plan-chapters']")?.dataset.virtualRowHeight ?? "";
      }
    }
    cold.content.remove();
  }
  const shell = summarize(shellSamples);
  const hydrate = summarize(hydrateSamples);
  return {
    fixture: "happy-dom DOM 夹具（不含 Electron/Obsidian 启动与真实 vault 读盘）",
    shellFirstRenderMs: shell,
    hydratedPlanRenderMs: hydrate,
    skeletonRows,
    skeletonRowHeight,
    finalRowHeight,
    skeletonHeightMatchesFinalRow: skeletonRowHeight === finalRowHeight && skeletonRowHeight !== "",
    shellGeometryStable: shellStable,
    fakeEmptyTextVisible: fakeEmptyText,
    clsDomFixtureContract: shellStable && skeletonRowHeight === finalRowHeight && !fakeEmptyText ? 0 : null,
    thresholds: {
      shellFirstVisibleP95Ms: 400,
      hydratedPlanRenderP95Ms: 250,
    },
  };
}

function measureChanges(snapshot) {
  const { view, content } = createView(snapshot, "threads");
  view.threadSubview = "changes";
  view.render();
  const firstCards = content.querySelectorAll(".moxu-change-card").length;
  const virtualTotal = content.querySelector(".moxu-change-list")?.getAttribute("data-virtual-total");
  const samples = [];
  for (let i = 0; i < 6; i += 1) {
    view.changeQuery = i % 2 === 0 ? "旧册" : "变化";
    const start = performance.now();
    view.refreshChangeResults();
    samples.push(performance.now() - start);
  }
  const renderMs = summarize(samples);
  const afterCards = content.querySelectorAll(".moxu-change-card").length;
  content.remove();
  return {
    initialMountedCards: firstCards,
    virtualTotal,
    afterSearchMountedCards: afterCards,
    renderMs,
    debounceFixedMs: 250,
    totalResponseEstimateP50Ms: Number((250 + renderMs.p50).toFixed(2)),
    totalResponseEstimateP95Ms: Number((250 + renderMs.p95).toFixed(2)),
  };
}

async function measureScan(snapshot, mode) {
  const { plugin } = makePlugin(snapshot);
  plugin.freshScan = new FreshScanCoordinator({ loadSnapshot: async () => snapshot });
  const controller = new ChecksController(plugin);
  const host = document.createElement("div");
  document.body.append(host);
  controller.render(host, snapshot, [], snapshot.chapters[0], {
    openChapter: () => {}, openNote: () => {}, editChange: () => {}, reloadIssues: () => [],
    goPlan: () => {}, requestViewRender: () => {},
  });
  controller.textEnabled = mode === "proofread";
  controller.mentionEnabled = mode === "mentions";
  controller.frequencyRules.clear();
  controller.sensitiveEnabled = false;
  controller.onlyChapter = false;
  const paintCalls = { count: 0 };
  const originalPaint = controller.paint.bind(controller);
  controller.paint = (...args) => { paintCalls.count += 1; return originalPaint(...args); };
  const samples = [];
  for (let rep = 0; rep < 4; rep += 1) {
    paintCalls.count = 0;
    const start = performance.now();
    await controller.startScan("full");
    samples.push(performance.now() - start);
    if (rep === 0) paintCalls.firstRun = paintCalls.count;
  }
  const session = controller.session;
  host.remove();
  return {
    ...summarize(samples),
    paintsLastRun: paintCalls.count,
    firstRunPaints: paintCalls.firstRun,
    coverageStatus: session?.coverage?.status,
    completedChapters: session?.coverage?.completedChapterPaths?.length,
    proofreadIssues: session?.scanData?.proofread?.length ?? 0,
    mentionGroups: session?.scanData?.mentions?.length ?? 0,
    scanDataPresent: !!session?.scanData,
  };
}

const results = {
  generatedAt: new Date().toISOString(),
  environment: {
    node: process.version,
    platform: process.platform,
    renderer: "happy-dom DOM 夹具（非 Obsidian/Electron）",
    note: "绝对毫秒仅用于同环境 DOM 夹具对比；H1 使用内存快照，H3/H4 不含真实 vault 读盘、Electron/Obsidian 启动；Obsidian 1.15.1 实机待复验。",
  },
  measurementScope: {
    domFixture: [
      "H1 纯 UI 扫描路径（内存快照）与整页重绘次数",
      "H2/H5 页面切换、虚拟化 DOM、引用展开、变化 render",
      "H3 单章修改 keyed 局部更新 UI 主体（不含真实读盘与 350ms 去抖；总延迟按 350ms 估算）",
      "H4 壳首帧渲染、水合后规划页渲染、骨架行高与壳几何契约（DOM 夹具 CLS 契约）",
    ],
    obsidianRealMachine: {
      status: "待验证轮在真实 Obsidian 1.15.1 桌面 + CDP 复验；本脚本不宣称实机通过",
      items: [
        "H3：modify/create/delete/rename 外部修改→视图刷新总延迟 p50/p95（200/500 章，含 350ms 去抖与真实读盘）",
        "H3：单文件刷新主体 p50/p95（仓库 Node 伪 vault 微基准见 v050-domain-bench.mjs；实机另测）",
        "H4：open-moxu→壳首次可见 p50/p95；→快照就绪；→首次 plan 渲染；→可交互（5 次冷启动，删除 workspace.json）",
        "H4/M46：明暗×四窗口状态下的骨架/最终截图对照、真实布局 CLS、草稿/写入保护提前生效",
        "M55/M56：刷新期间焦点/选中/筛选/草稿、无骨架闪现、失败回退唯一提示、监听器泄漏与堆",
      ],
    },
  },
  fixtures: {},
  scales: {},
};

for (const chapterCount of [200, 500]) {
  const fixture = buildFixture(chapterCount);
  const { snapshot } = fixture;
  results.fixtures[String(chapterCount)] = fixture.counts;
  const plan = measureRenderSwitch(snapshot, "plan");
  const bible = measureRenderSwitch(snapshot, "bible");
  const project = measureRenderSwitch(snapshot, "project");
  const entity = snapshot.entities.find((item) => item.kind === "character");
  const reference = measureReference(snapshot, entity);
  const changes = measureChanges(snapshot);
  const incremental = measureIncrementalRefresh(snapshot);
  const coldStart = measureColdStart(snapshot);
  const proofread = await measureScan(snapshot, "proofread");
  const mentions = await measureScan(snapshot, "mentions");
  results.scales[String(chapterCount)] = {
    plan, bible, project, reference, changes,
    h3: { incrementalRefresh: incremental },
    h4: { coldStart },
    h1: { proofread, mentions },
  };
}

const p200 = results.scales["200"];
const p500 = results.scales["500"];
results.ratios = {
  proofreadP50: Number((p500.h1.proofread.p50 / Math.max(0.01, p200.h1.proofread.p50)).toFixed(2)),
  mentionsP50: Number((p500.h1.mentions.p50 / Math.max(0.01, p200.h1.mentions.p50)).toFixed(2)),
  planP50: Number((p500.plan.p50 / Math.max(0.01, p200.plan.p50)).toFixed(2)),
  bibleP50: Number((p500.bible.p50 / Math.max(0.01, p200.bible.p50)).toFixed(2)),
  projectP50: Number((p500.project.p50 / Math.max(0.01, p200.project.p50)).toFixed(2)),
};

mkdirSync(dirname(OUTPUT), { recursive: true });
writeFileSync(OUTPUT, `${JSON.stringify(results, null, 2)}\n`, "utf8");
console.log(JSON.stringify(results, null, 2));
