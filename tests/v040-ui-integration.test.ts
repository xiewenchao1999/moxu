// @vitest-environment happy-dom

import { beforeAll, describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import type MoxuPlugin from "../main";
import { ChecksController } from "../src/ui/checks-ui";
import type { VaultSnapshot } from "../src/vault/repository";
import type { ChapterRecord, EntityRecord } from "../src/domain/types";
import type { ChangeRecord } from "../src/domain/changes";
import { FreshScanCoordinator } from "../src/vault/fresh-scan";
import { PluginDataStore } from "../src/vault/plugin-data-store";
import { ReviewReceiptStore } from "../src/vault/review-receipt-store";
import { ReviewService } from "../src/vault/review-service";
import { createReviewReceipt, evaluateReviewReceipt, hashReviewBody, hashReviewFields, type ReviewNote } from "../src/domain/review-fingerprint";
import { recoverIgnoreKeys } from "../src/domain/ignore-recovery";
import { sha256Hex } from "../src/knowledge/sha256";

beforeAll(() => {
  const window = new Window();
  for (const key of ["document", "HTMLElement", "HTMLInputElement", "requestAnimationFrame", "Node", "Event", "InputEvent"] as const) {
    Object.assign(globalThis, { [key]: window[key as keyof Window] });
  }
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.empty = function (this: HTMLElement) { this.replaceChildren(); };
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

function chapter(path: string, title: string, body: string, order = 1): ChapterRecord {
  return {
    path, title, order, status: "draft", characters: [], links: [], wordCount: body.length,
    body, mtime: 1, size: body.length, contentSha256: "old",
  };
}

function snapshot(chapters: ChapterRecord[], entities: EntityRecord[] = []): VaultSnapshot {
  return {
    project: { path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "测试书", dailyGoal: 1000 },
    chapters, entities, threads: [], arcs: [], changes: [], invalid: [],
  };
}

function pluginHarness(snap: VaultSnapshot, words: string[] = []) {
  const saveSettings = vi.fn(async () => undefined);
  const plugin = {
    snapshot: snap,
    currentProject: snap.project,
    proofreadIgnores: new Set<string>(),
    sensitiveIgnored: new Set<string>(),
    pluginData: { isBlocked: false },
    settings: { sensitiveWordListPath: words.length ? "素材/敏感词.txt" : undefined },
    freshScan: new FreshScanCoordinator({ loadSnapshot: async () => snap }),
    loadSensitiveList: async () => words.length ? { status: "ok", path: "素材/敏感词.txt", list: { words } } : undefined,
    saveSettings,
    notifyProjectChanged: vi.fn(),
    ignoreProofreadIssue: async (key: string) => { plugin.proofreadIgnores.add(key); await saveSettings(); },
    restoreProofreadIssue: async (key: string) => { plugin.proofreadIgnores.delete(key); await saveSettings(); },
    clearProofreadIgnoreGroup: vi.fn(),
    ignoreSensitiveHit: async (key: string) => { plugin.sensitiveIgnored.add(key); await saveSettings(); },
    restoreSensitiveHit: async (key: string) => { plugin.sensitiveIgnored.delete(key); await saveSettings(); },
    clearSensitiveIgnores: vi.fn(),
  } as unknown as MoxuPlugin;
  return plugin;
}

async function renderAndScan(controller: ChecksController, _plugin: MoxuPlugin, snap: VaultSnapshot) {
  const host = document.createElement("div");
  document.body.append(host);
  const current = snap.chapters[0];
  controller.render(host, snap, [], current, {
    openChapter: vi.fn(), openNote: vi.fn(), editChange: vi.fn(), reloadIssues: () => [],
    goPlan: vi.fn(), requestViewRender: vi.fn(),
  });
  const rescan = [...host.querySelectorAll("button")].find((button) => button.textContent === "重新扫描");
  expect(rescan).toBeTruthy();
  rescan!.click();
  // 扫描按章让出事件循环；等待全部章完成。
  for (let i = 0; i < 100; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (!host.querySelector(".moxu-scan-progress") && host.querySelector(".moxu-coverage-status")) break;
  }
  return host;
}

describe("v0.4 UI 集成：当前章完整分批与忽略", () => {
  it("250 条文本首批最多 200，继续后到达 250 个不同结果；忽略区不依赖已加载页", async () => {
    const body = Array.from({ length: 250 }, () => "他快速的走过。").join("\n");
    const snap = snapshot([chapter("书/正文/第一章.md", "第一章", body)]);
    const plugin = pluginHarness(snap);
    const controller = new ChecksController(plugin);
    const host = await renderAndScan(controller, plugin, snap);
    const findText = () => {
      const found = [...host.querySelectorAll<HTMLElement>(".moxu-checks-section")].find((item) => item.querySelector("summary")?.textContent?.startsWith("文本"))!;
      const details = found as HTMLDetailsElement;
      if (!details.open) { details.open = true; details.dispatchEvent(new Event("toggle")); }
      return found;
    };
    expect(findText().querySelectorAll(".moxu-proof-issue")).toHaveLength(200);
    expect(findText().textContent).toContain("剩余 50 条");
    const more = [...findText().querySelectorAll("button")].find((button) => button.textContent?.includes("继续显示剩余"))!;
    more.click();
    expect(findText().querySelectorAll(".moxu-proof-issue")).toHaveLength(250);
    expect(new Set([...findText().querySelectorAll(".moxu-proof-issue")].map((row) => row.textContent)).size).toBe(250);
    expect(findText().textContent).toContain("已显示当前筛选的全部 250 条");

    const ignore = [...findText().querySelectorAll<HTMLButtonElement>(".moxu-proof-actions button")].find((button) => button.textContent === "忽略")!;
    ignore.click();
    await Promise.resolve();
    await Promise.resolve();
    const recovered = recoverIgnoreKeys([...plugin.proofreadIgnores], "proofread");
    expect(recovered).toHaveLength(1);
    expect(recovered[0].path).toBe("书/正文/第一章.md");
  });

  it("1105 条敏感命中可全部渲染，真实总数不被 1000 上限截断", async () => {
    const body = "敏感".repeat(1105);
    const snap = snapshot([chapter("书/正文/第一章.md", "第一章", body)]);
    const plugin = pluginHarness(snap, ["敏感"]);
    const controller = new ChecksController(plugin);
    controller.enableSensitive();
    const host = await renderAndScan(controller, plugin, snap);
    const findSection = () => {
      const found = [...host.querySelectorAll<HTMLElement>(".moxu-checks-section")].find((item) => item.querySelector("summary")?.textContent?.startsWith("敏感词"))!;
      const details = found as HTMLDetailsElement;
      if (!details.open) { details.open = true; details.dispatchEvent(new Event("toggle")); }
      return found;
    };
    expect(findSection().querySelectorAll(".moxu-proof-issue")).toHaveLength(200);
    expect(findSection().textContent).toContain("T=1105");
    for (let remaining = 905; remaining > 0;) {
      const more = [...findSection().querySelectorAll("button")].find((button) => button.textContent?.includes("继续显示剩余"));
      expect(more).toBeTruthy();
      more!.click();
      remaining = Math.max(0, remaining - 200);
    }
    expect(findSection().querySelectorAll(".moxu-proof-issue")).toHaveLength(1105);
  });

  it("当前章完整显示 complete，不等同全作品 complete；词表失败为 partial", async () => {
    const snap = snapshot([
      chapter("书/正文/第一章.md", "第一章", "---\ntype: chapter\n---\n没有问题。"),
      chapter("书/正文/第二章.md", "第二章", "---\ntype: chapter\n---\n其他章。", 2),
    ]);
    const plugin = pluginHarness(snap);
    const controller = new ChecksController(plugin);
    const host = await renderAndScan(controller, plugin, snap);
    expect(host.textContent).toContain("当前章 · 覆盖完整");
    expect(host.textContent).toContain("已完成 1/1 章");
    expect(host.textContent).toContain("扫描范围当前章");

    const badWords = pluginHarness(snap);
    badWords.settings.sensitiveWordListPath = "缺失.txt";
    badWords.loadSensitiveList = async () => ({ status: "missing", path: "缺失.txt", message: "词表不存在" });
    const sensitive = new ChecksController(badWords);
    sensitive.enableSensitive();
    const badHost = await renderAndScan(sensitive, badWords, snap);
    expect(badHost.textContent).toContain("部分完成");
    expect(badHost.textContent).toContain("词表不存在");
  });

  it("损坏 data.json 禁写且 reload 成功后恢复；回执保存只动 reviewReceipts", async () => {
    const raw = JSON.stringify({ settings: { keep: true }, reviewReceipts: {} });
    let broken = true;
    const adapter = {
      exists: async () => true,
      read: async () => { if (broken) throw new Error("bad json"); return raw; },
    };
    const data = new PluginDataStore({
      manifest: { dir: ".obsidian/plugins/moxu" }, app: { vault: { adapter } },
      loadData: async () => null, saveData: vi.fn(async () => undefined),
    });
    await expect(data.read()).rejects.toThrow();
    expect(data.isBlocked).toBe(true);
    await expect(data.update(() => undefined)).rejects.toThrow();
    broken = false;
    await data.reload();
    expect(data.isBlocked).toBe(false);

    const saveData = vi.fn(async (_data: unknown) => undefined);
    const goodData = new PluginDataStore({ manifest: {}, loadData: async () => ({ unknownTop: 42 }), saveData });
    const store = new ReviewReceiptStore(goodData);
    const targetRaw = "---\ntype: character\nstate: 保持沉默\n---\n";
    const note: ReviewNote = {
      path: "书/人物/林澈.md", state: "保持沉默", status: undefined,
      frontmatter: { type: "character", state: "保持沉默" }, contentSha256: sha256Hex(targetRaw),
    };
    const repo = { readLatestNote: async () => ({ raw: targetRaw, fileCreatedTime: 1, mtime: 1 }) };
    const service = new ReviewService({ repo, receiptStore: store, setReceipts: () => undefined });
    await service.confirmParsed({
      projectPath: "书/书.md", kind: "entity-state", notePath: note.path, note,
      expectedFieldsHash: hashReviewFields("entity-state", note), mode: "fields-only",
    });
    expect(saveData).toHaveBeenCalledTimes(1);
    const saved = saveData.mock.calls[0]?.[0] as { unknownTop: number; reviewReceipts: Record<string, { items: Record<string, { mode: string }> }> };
    expect(saved.unknownTop).toBe(42);
    expect(saved.reviewReceipts["书/书.md"]?.items[note.path]?.mode).toBe("fields-only");
    expect(JSON.stringify(saved)).not.toContain("保持沉默");
  });
});

describe("FR-27 L30 往返延续（界面所用同一判定）", () => {
  it("actual→planned 隐藏；改回 actual 且最终字段/正文一致恢复原时间，不新增回执", () => {
    const sourceChapter = chapter("书/正文/第一章.md", "第一章", "---\ntype: chapter\n---\n正文不变");
    const change: ChangeRecord = {
      path: "书/变化/决定.md", title: "决定", status: "actual", chapter: sourceChapter.path,
      characters: [], choice: "交出旧册", prior: [], links: [], mtime: 1, contentSha256: "c",
    };
    const receipt = createReviewReceipt({
      kind: "change-actual", note: change, mode: "fields-and-body", reviewedAt: "2026-12-15T08:00:00.000Z",
      bodySources: [{ path: sourceChapter.path, bodySha256: hashReviewBody(sourceChapter.body)! }],
    });
    const planned = { ...change, status: "planned" } as ReviewNote;
    expect(evaluateReviewReceipt({ kind: "change-actual", notePath: change.path, note: planned, receipt }).visible).toBe(false);
    const restored = evaluateReviewReceipt({
      kind: "change-actual", notePath: change.path, note: change, receipt,
      sources: [{ path: sourceChapter.path, raw: sourceChapter.body }],
    });
    expect(restored.status).toBe("current");
    expect(restored.receipt?.reviewedAt).toBe("2026-12-15T08:00:00.000Z");
  });
});
