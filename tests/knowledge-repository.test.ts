import { beforeEach, describe, expect, it, vi } from "vitest";
import { TFile, TFolder } from "obsidian";
import { KnowledgeRepository, refreshKnowledgeArtifacts } from "../src/vault/knowledge-repository";
import type { KnowledgeScanResult } from "../src/knowledge/types";

class FakeFile extends TFile {
  override path: string;
  override name: string;
  override extension: string;
  override stat: { ctime: number; mtime: number; size: number };
  constructor(path: string, content: string) {
    super();
    this.path = path;
    this.name = path.split("/").pop()!;
    this.extension = path.split(".").pop() ?? "";
    this.stat = { ctime: 1, mtime: 1, size: content.length };
  }
}

function fakeApp() {
  const files = new Map<string, string>();
  const fileObjects = new Map<string, FakeFile>();
  const folders = new Map<string, TFolder>();
  const app = {
    vault: {
      getMarkdownFiles: () => [...fileObjects.values()].filter((file) => file.extension === "md"),
      getFiles: () => [...fileObjects.values()],
      getFileByPath: (path: string) => fileObjects.get(path),
      getAbstractFileByPath: (path: string) => fileObjects.get(path) ?? folders.get(path),
      cachedRead: async (file: FakeFile) => files.get(file.path) ?? "",
      read: async (file: FakeFile) => files.get(file.path) ?? "",
      readBinary: async () => new ArrayBuffer(0),
      create: vi.fn(async (path: string, content: string) => {
        files.set(path, content);
        const file = new FakeFile(path, content);
        fileObjects.set(path, file);
        return file;
      }),
      createFolder: vi.fn(async (path: string) => {
        const folder = new TFolder();
        folder.path = path;
        folders.set(path, folder);
      }),
      append: vi.fn(async (file: FakeFile, content: string) => {
        files.set(file.path, (files.get(file.path) ?? "") + content);
      }),
      delete: vi.fn(async (file: FakeFile) => {
        files.delete(file.path);
        fileObjects.delete(file.path);
      }),
      process: vi.fn(async (file: FakeFile, transform: (raw: string) => string) => {
        const next = transform(files.get(file.path) ?? "");
        files.set(file.path, next);
        return next;
      }),
    },
    metadataCache: {
      getFileCache: () => ({ frontmatter: {} }),
      getFirstLinkpathDest: () => undefined,
      on: vi.fn(),
    },
    fileManager: { renameFile: vi.fn() },
  };
  const novel = { createFolder: async (path: string) => {
    const folder = new TFolder();
    folder.path = path;
    folders.set(path, folder);
  }, create: async (path: string, content: string) => app.vault.create(path, content) };
  return { app: app as never, vault: app.vault, files, fileObjects, folders, novel, manager: app.fileManager };
}

const result: KnowledgeScanResult = {
  schema: "moxu.knowledge-index.v1",
  notes: [],
  metrics: {
    active: 0, needsReview: 0, filed: 0, linked: 0, used: 0, archived: 0, ignored: 0,
    excluded: 0, inboxOverdue: 0, destinationCoverage: 100, orphans: 0, unresolvedLinks: 0,
    ambiguousLinks: 0, missingPropertyValues: 0, vocabularyViolations: 0,
    duplicateBasenames: 0, aliasConflicts: 0, propertyTypeErrors: 0, parseErrors: 0, totalBytes: 0,
  },
  projects: [],
  shards: [],
  ruleCount: 1,
  limits: { contextEnabled: true, externalSearchRecommended: false, reasons: [] },
};

describe("KnowledgeRepository generated-file safety", () => {
  let env: ReturnType<typeof fakeApp>;
  let repo: KnowledgeRepository;

  beforeEach(() => {
    env = fakeApp();
    repo = new KnowledgeRepository(env.app, env.novel as never);
  });

  it("reuses unchanged reads but refreshes links, changed content and deleted paths", async () => {
    const path = "00-收件箱/笔记.md";
    const raw = "---\ntype: material\n---\n正文";
    const file = new FakeFile(path, raw);
    env.files.set(path, raw);
    env.fileObjects.set(path, file);
    const first = await repo.scan();
    expect(first.notes.some((note) => note.path === path)).toBe(true);

    const changed = "---\ntype: material\n---\n[[新目标]]";
    file.stat.mtime += 1;
    file.stat.size = changed.length;
    env.files.set(path, changed);
    const second = await repo.scan();
    expect(second.notes.find((note) => note.path === path)?.sha256).not.toBe(first.notes.find((note) => note.path === path)?.sha256);
    expect(env.files.get(path)).toBe(changed);

    env.files.delete(path);
    env.fileObjects.delete(path);
    const third = await repo.scan();
    expect(third.notes.some((note) => note.path === path)).toBe(false);
  });

  it("never lets native metadata override fail-closed YAML diagnostics", async () => {
    const cases: Array<[string, string, string]> = [
      ["复杂键", "---\nsummary: old\n? [a, b]\n: value\ngoal: keep\n---\n正文", "复杂键"],
      ["重复键", "---\ntype: character\ntype: material\n---\n正文", "unique"],
      ["非法YAML", "---\ntype: [broken\n---\n正文", "YAML"],
    ];
    for (const [name, raw] of cases) {
      const path = `00-收件箱/${name}.md`;
      env.files.set(path, raw);
      env.fileObjects.set(path, new FakeFile(path, raw));
    }
    (env.app as unknown as { metadataCache: { getFileCache: () => unknown } }).metadataCache.getFileCache = () => ({ frontmatter: { type: "material", summary: "native" } });
    const result = await repo.scan();
    for (const [name, , expected] of cases) {
      const note = result.notes.find((note) => note.path === `00-收件箱/${name}.md`);
      expect(note?.parseError, name).toContain(expected);
      expect(note?.reasons, name).toContain("invalid-yaml");
      expect(note?.state, name).toBe("needs-review");
    }
  });

  it("recomputes classification when native link destinations change without raw edits", async () => {
    const path = "00-收件箱/笔记.md";
    const targetPath = "书/目标.md";
    const raw = "---\ntype: material\n---\n[[目标]]";
    const targetRaw = "---\ntype: rule\n---\n";
    env.files.set(path, raw);
    env.fileObjects.set(path, new FakeFile(path, raw));
    env.files.set(targetPath, targetRaw);
    env.fileObjects.set(targetPath, new FakeFile(targetPath, targetRaw));
    let resolvedPath: string | undefined = targetPath;
    (env.app as unknown as { metadataCache: { getFirstLinkpathDest: () => unknown } }).metadataCache.getFirstLinkpathDest = () => resolvedPath ? { path: resolvedPath } : null;
    const first = await repo.scan();
    expect(first.notes.find((note) => note.path === targetPath)?.linkedFrom).toContain(path);

    // The source bytes and hash are unchanged; native resolution changed.
    resolvedPath = undefined;
    const second = await repo.scan();
    expect(second).not.toBe(first);
    expect(second.notes.find((note) => note.path === targetPath)?.linkedFrom).toEqual([]);
    expect(second.metrics.unresolvedLinks).toBe(1);
  });

  it("invalidates the analysis when native fallback metadata changes after a YAML error", async () => {
    const path = "00-收件箱/重复键.md";
    const raw = "---\ntype: character\ntype: material\n---\n正文";
    env.files.set(path, raw);
    env.fileObjects.set(path, new FakeFile(path, raw));
    let fallback: Record<string, unknown> = { type: "material" };
    (env.app as unknown as { metadataCache: { getFileCache: () => unknown } }).metadataCache.getFileCache = () => ({ frontmatter: fallback });
    const first = await repo.scan();
    expect(first.notes.find((note) => note.path === path)?.kind).toBe("material");

    fallback = { type: "character" };
    const second = await repo.scan();
    expect(second).not.toBe(first);
    expect(second.notes.find((note) => note.path === path)?.kind).toBe("character");
  });

  it("unregisters all event references through their emitters and does not double-register", () => {
    const offref = vi.fn();
    const on = vi.fn(() => ({ ref: true }));
    (env.app as unknown as {
      metadataCache: { on: typeof on; offref: typeof offref };
      vault: { on: typeof on; offref: typeof offref };
    }).metadataCache.on = on;
    (env.app as unknown as { metadataCache: { offref: typeof offref } }).metadataCache.offref = offref;
    (env.app as unknown as { vault: { on: typeof on; offref: typeof offref } }).vault.on = on;
    (env.app as unknown as { vault: { offref: typeof offref } }).vault.offref = offref;
    repo.constructorEvents();
    repo.constructorEvents();
    expect(on).toHaveBeenCalledTimes(3);
    repo.dispose();
    expect(offref).toHaveBeenCalledTimes(3);
    expect(offref.mock.calls.every(([ref]) => !!ref)).toBe(true);
  });

  it("invalidates a repeated result after review decisions and rule changes", async () => {
    const path = "00-收件箱/笔记.md";
    const raw = "---\ntype: mystery\n---\n正文";
    env.files.set(path, raw);
    env.fileObjects.set(path, new FakeFile(path, raw));
    const first = await repo.scan();
    const second = await repo.scan();
    expect(second).toBe(first);
    await repo.ensureDefaults();
    env.files.set(repo.path("review.md"), "<!-- moxu-review " + JSON.stringify({ action: "dismiss", path }) + " -->\n");
    const third = await repo.scan();
    expect(third).not.toBe(first);
    expect(third.notes.find((note) => note.path === path)?.state).toBe("ignored");
  });

  it("does not reuse cached Markdown YAML or hash when mtime and size stay equal", async () => {
    const path = "00-收件箱/等长.md";
    const raw = "---\ntype: material\n---\n正文A";
    const changed = "---\ntype: character\n---\n正文";
    expect(changed.length).toBe(raw.length);
    const file = new FakeFile(path, raw);
    env.files.set(path, raw);
    env.fileObjects.set(path, file);
    const first = await repo.scan();
    const firstNote = first.notes.find((note) => note.path === path)!;
    env.files.set(path, changed);
    const second = await repo.scan();
    const secondNote = second.notes.find((note) => note.path === path)!;
    expect(secondNote.sha256).not.toBe(firstNote.sha256);
    expect(secondNote.kind).toBe("character");
  });

  it("creates defaults only once and never overwrites a hand-written rules file", async () => {
    await repo.ensureDefaults();
    const before = env.files.get("_moxu/rules.json");
    await repo.ensureDefaults();
    expect(env.files.get("_moxu/rules.json")).toBe(before);
    env.files.set("_moxu/rules.json", "{ hand written }");
    await expect(repo.loadConfiguration()).resolves.toMatchObject({ warning: expect.stringContaining("停止归宿建议") });
    expect(env.files.get("_moxu/rules.json")).toBe("{ hand written }");
  });

  it("falls back safely when vocabulary has the right schema but invalid container types", async () => {
    await repo.ensureDefaults();
    const path = "00-收件箱/素材.md";
    const raw = "---\ntype: material\n---\n正文";
    env.files.set(path, raw);
    env.fileObjects.set(path, new FakeFile(path, raw));
    for (const invalid of [
      { schema: "moxu.knowledge-vocabulary.v1", version: 1, types: null },
      { schema: "moxu.knowledge-vocabulary.v1", version: 1, states: [] },
      { schema: "moxu.knowledge-vocabulary.v1", version: 1, allowedValues: { "chapter.status": "draft" } },
      { schema: "moxu.knowledge-vocabulary.v1", version: 1, excludedPaths: [42] },
    ]) {
      const raw = JSON.stringify(invalid);
      env.files.set("_moxu/vocabulary.json", raw);
      const config = await repo.loadConfiguration();
      expect(config.warning).toContain("词表无法读取");
      expect(config.vocabulary.types.material).toBe("material");
      await expect(repo.scan(config.rules, config.vocabulary)).resolves.toMatchObject({ metrics: { active: 1 } });
      expect(env.files.get("_moxu/vocabulary.json")).toBe(raw);
    }
  });

  it("does not resurrect missing author documents during scans or derived rebuilds", async () => {
    const config = await repo.loadConfiguration();
    expect(config.rules.length).toBeGreaterThan(0);
    expect(env.files.has("_moxu/rules.json")).toBe(false);
    expect(env.files.has("_moxu/vocabulary.json")).toBe(false);
    expect(env.files.has("_moxu/review.md")).toBe(false);
    expect(env.files.has("_moxu/log.md")).toBe(false);

    await repo.rebuildIndex(result);
    expect(env.files.has("_moxu/index.json")).toBe(true);
    expect(env.files.has("_moxu/marks.json")).toBe(true);
    expect(env.files.has("_moxu/review.md")).toBe(false);
    expect(env.files.has("_moxu/log.md")).toBe(false);

    await repo.generateAgentContract();
    expect(env.files.has("_moxu/AGENTS.md")).toBe(true);
    expect(env.files.has("_moxu/rules.json")).toBe(false);
    await expect(repo.appendDecision("restore", "a.md")).rejects.toThrow(/review.md 不存在/);

    await repo.initializeKnowledgeBase();
    for (const path of ["_moxu/rules.json", "_moxu/vocabulary.json", "_moxu/review.md", "_moxu/log.md"]) {
      expect(env.files.has(path)).toBe(true);
    }
    env.files.delete("_moxu/review.md");
    env.fileObjects.delete("_moxu/review.md");
    await expect(repo.scan()).rejects.toThrow(/review.md 缺失/);
    expect(env.files.has("_moxu/review.md")).toBe(false);
    await expect(repo.initializeKnowledgeBase()).rejects.toThrow(/review.md 缺失/);
    await repo.initializeKnowledgeBase(true);
    expect(env.files.has("_moxu/review.md")).toBe(true);
  });

  it("inherits omitted vocabulary sections and validates custom regular expressions", async () => {
    await repo.ensureDefaults();
    env.files.set("_moxu/vocabulary.json", JSON.stringify({
      schema: "moxu.knowledge-vocabulary.v1", version: 1, states: { custom: ["ok"] },
    }));
    const partial = await repo.loadConfiguration();
    expect(partial.warning).toBeUndefined();
    expect(partial.vocabulary.types.material).toBe("material");
    expect(partial.vocabulary.states.custom).toEqual(["ok"]);
    expect(partial.vocabulary.states.chapter).toContain("draft");

    env.files.set("_moxu/vocabulary.json", JSON.stringify({
      schema: "moxu.knowledge-vocabulary.v1", version: 1, inboxPaths: ["[bad("],
    }));
    const invalid = await repo.loadConfiguration();
    expect(invalid.warning).toContain("非法正则");
    expect(invalid.vocabulary.inboxPaths).toContain("(^|/)Inbox/");
  });

  it("detects a missing review file when only vocabulary survives", async () => {
    await repo.ensureDefaults();
    for (const path of ["_moxu/rules.json", "_moxu/log.md", "_moxu/review.md"]) {
      env.files.delete(path);
      env.fileObjects.delete(path);
    }
    expect(env.files.has("_moxu/vocabulary.json")).toBe(true);
    await expect(repo.scan()).rejects.toThrow(/review\.md 缺失/);
    expect(env.files.has("_moxu/review.md")).toBe(false);
  });

  it("fails closed on a corrupt review decision instead of forgetting it", async () => {
    await repo.ensureDefaults();
    const raw = [
      "# 复核",
      '<!-- moxu-review {"action":"archive","path":"a.md"} -->',
      "<!-- moxu-review {broken} -->",
    ].join("\n");
    env.files.set("_moxu/review.md", raw);
    await expect(repo.scan()).rejects.toThrow(/review\.md 第 3 行/);
    expect(env.files.get("_moxu/review.md")).toBe(raw);
  });

  it("rebuilds derived artifacts without changing any source note or author document", async () => {
    await repo.ensureDefaults();
    const sourcePath = "00-收件箱/素材.md";
    const sourceRaw = "---\ntype: material\n---\n作者原文，不得改写。\n";
    env.files.set(sourcePath, sourceRaw);
    env.fileObjects.set(sourcePath, new FakeFile(sourcePath, sourceRaw));
    const authorPaths = ["_moxu/rules.json", "_moxu/vocabulary.json", "_moxu/review.md", "_moxu/log.md"];
    const before = new Map([sourcePath, ...authorPaths].map((path) => [path, env.files.get(path)]));
    const scan = await repo.scan();
    await repo.rebuildIndex(scan);
    for (const [path, raw] of before) {
      if (path === "_moxu/log.md") continue; // Rebuild appends an audit event by design.
      expect(env.files.get(path), path).toBe(raw);
    }
    expect(env.files.get(sourcePath)).toBe(sourceRaw);
  });

  it("refuses to overwrite an existing index without the generated marker", async () => {
    await repo.ensureDefaults();
    env.files.set("_moxu/index.md", "# 我的手写索引\n");
    env.fileObjects.set("_moxu/index.md", new FakeFile("_moxu/index.md", "# 我的手写索引\n"));
    await expect(repo.rebuildIndex(result)).rejects.toThrow(/没有 moxu-generated 标记/);
    expect(env.files.get("_moxu/index.md")).toBe("# 我的手写索引\n");
  });

  it("rebuilds generated indexes twice with identical bytes and keeps audit log", async () => {
    await repo.ensureDefaults();
    await repo.rebuildIndex(result);
    const first = env.files.get("_moxu/index.json");
    await repo.rebuildIndex(result);
    expect(env.files.get("_moxu/index.json")).toBe(first);
    await repo.appendLog("test");
    expect(env.files.get("_moxu/log.md")).toContain("test");
  });

  it("refuses to move a note whose hash changed after scanning", async () => {
    const path = "Inbox/a.md";
    env.files.set(path, "old");
    env.fileObjects.set(path, new FakeFile(path, "old"));
    await expect(repo.moveNote(path, "书/人物", "bad-hash")).rejects.toThrow(/发生变化/);
    expect(env.manager.renameFile).not.toHaveBeenCalled();
  });

  it("refuses traversal and absolute destination folders", async () => {
    const path = "Inbox/a.md";
    env.files.set(path, "old");
    env.fileObjects.set(path, new FakeFile(path, "old"));
    const { createHash } = await import("node:crypto");
    const hash = createHash("sha256").update("old").digest("hex");
    for (const target of ["../outside", "书/../../outside", "C:/temp", "/tmp/outside"]) {
      await expect(repo.moveNote(path, target, hash)).rejects.toThrow(/vault 内的相对路径/);
    }
    expect(env.manager.renameFile).not.toHaveBeenCalled();
  });

  it("hashes binary attachments with readBinary instead of text read", async () => {
    const path = "Inbox/a.png";
    const bytes = new Uint8Array([0, 1, 2, 255]);
    env.fileObjects.set(path, new FakeFile(path, ""));
    await repo.ensureDefaults();
    const { sha256Hex } = await import("../src/knowledge/sha256");
    const hash = sha256Hex(bytes);
    let binaryRead = false;
    const app = env.app as unknown as { vault: { readBinary: unknown }; fileManager: { renameFile: unknown } };
    app.vault.readBinary = vi.fn(async () => { binaryRead = true; return bytes.buffer; });
    app.fileManager.renameFile = vi.fn(async () => undefined);
    await repo.ensureDefaults();
    await repo.moveNote(path, "书/附件", hash);
    expect(binaryRead).toBe(true);
    expect(app.fileManager.renameFile).toHaveBeenCalled();
  });

  it("stops routing suggestions when rules.json is invalid", async () => {
    await repo.ensureDefaults();
    env.files.set("_moxu/rules.json", "{broken");
    const config = await repo.loadConfiguration();
    expect(config.rules).toEqual([]);
    expect(config.warning).toContain("停止归宿建议");
  });

  it("suspends routing for semantically invalid when conditions instead of crashing scan", async () => {
    await repo.ensureDefaults();
    const base = JSON.parse(env.files.get("_moxu/rules.json")!);
    base.rules[0].when = { properties: null, pathIncludes: "not-an-array" };
    env.files.set("_moxu/rules.json", JSON.stringify(base));
    const config = await repo.loadConfiguration();
    expect(config.rules).toEqual([]);
    await expect(repo.scan(config.rules, config.vocabulary)).resolves.toBeDefined();
  });

  it("regenerates AGENTS.md after its own first output", async () => {
    await repo.ensureDefaults();
    await repo.generateAgentContract();
    await expect(repo.generateAgentContract()).resolves.toBeUndefined();
  });

  it("does not treat a nested generatedBy as permission to overwrite or delete user JSON", async () => {
    await repo.ensureDefaults();
    const nested = '{"nested":{"generatedBy":"moxu-generated"},"mine":true}\n';
    const indexPath = "_moxu/index.json";
    env.files.set(indexPath, nested);
    env.fileObjects.set(indexPath, new FakeFile(indexPath, nested));
    await expect(repo.rebuildIndex(result)).rejects.toThrow(/没有 moxu-generated 标记/);
    expect(env.files.get(indexPath)).toBe(nested);
    env.files.delete(indexPath);
    env.fileObjects.delete(indexPath);

    const shardPath = "_moxu/indexes/domains/handwritten.json";
    env.files.set(shardPath, nested);
    env.fileObjects.set(shardPath, new FakeFile(shardPath, nested));
    const empty: KnowledgeScanResult = { ...result, shards: [] };
    await expect(repo.rebuildIndex(empty)).rejects.toThrow(/没有顶层 moxu-generated 标记/);
    expect(env.files.get(shardPath)).toBe(nested);
  });

  it("refuses to downgrade an unknown generated index schema", async () => {
    await repo.ensureDefaults();
    const raw = '{"schema":"moxu.knowledge-index.v99","generatedBy":"moxu-generated"}';
    env.files.set("_moxu/index.json", raw);
    env.fileObjects.set("_moxu/index.json", new FakeFile("_moxu/index.json", raw));
    await expect(repo.rebuildIndex(result)).rejects.toThrow(/未知索引版本/);
    expect(env.files.get("_moxu/index.json")).toBe(raw);
  });

  it("refuses to move an attachment into a prose folder", async () => {
    const path = "Inbox/a.png";
    const raw = "";
    env.files.set(path, raw);
    env.fileObjects.set(path, new FakeFile(path, raw));
    const { createHash } = await import("node:crypto");
    const hash = createHash("sha256").update(raw).digest("hex");
    await expect(repo.moveNote(path, "书/正文", hash)).rejects.toThrow(/附件不得移入正文/);
    expect(env.manager.renameFile).not.toHaveBeenCalled();
  });

  it("rejects an unknown when condition instead of silently ignoring it", async () => {
    await repo.ensureDefaults();
    const base = JSON.parse(env.files.get("_moxu/rules.json")!);
    base.rules[0].when = { typoCondition: true };
    env.files.set("_moxu/rules.json", JSON.stringify(base));
    const config = await repo.loadConfiguration();
    expect(config.rules).toEqual([]);
    expect(config.warning).toContain("停止归宿建议");
  });

  it("previews a rule update without writing, then applies it with a stale-hash guard", async () => {
    await repo.ensureDefaults();
    for (const [path, raw] of [
      ["书/00-设定/世界观.md", "# 世界观"],
      ["书/01-大纲/总纲.md", "# 总纲"],
      ["Inbox/林澈.md", "---\ntype: character\n---\n林澈"],
    ] as const) {
      env.files.set(path, raw);
      env.fileObjects.set(path, new FakeFile(path, raw));
    }
    const rulesPath = "_moxu/rules.json";
    const before = env.files.get(rulesPath)!;
    const document = JSON.parse(before);
    const index = document.rules.findIndex((rule: { id: string }) => rule.id === "english-character");
    document.rules[index].target = "另一个/人物";
    const candidate = JSON.stringify(document, null, 2);

    const plan = await repo.previewRuleUpdate(candidate);
    expect(plan.diff.length).toBeGreaterThan(0);
    expect(env.files.get(rulesPath)).toBe(before);

    await repo.applyRuleUpdate(plan);
    const saved = JSON.parse(env.files.get(rulesPath)!);
    expect(saved.rules[index]).toMatchObject({ target: "另一个/人物", version: 2 });
    expect(env.files.get("_moxu/rules.before.json")).toBe(before);
    expect(env.files.get("_moxu/log.md")).toContain("rule-update");

    await expect(repo.applyRuleUpdate(plan)).resolves.toBeUndefined();
    const histories = [...env.files.keys()].filter((path) => path.startsWith("_moxu/rules.history/"));
    expect(histories).toHaveLength(1);
  });

  it("does not treat a version-only edit as a behavior change and preserves explicit versions", async () => {
    await repo.ensureDefaults();
    const raw = env.files.get("_moxu/rules.json")!;
    const document = JSON.parse(raw);
    document.rules[0].version = 7;
    const plan = await repo.previewRuleUpdate(JSON.stringify(document));
    expect(plan.changed).toBe(0);
    expect(JSON.parse(plan.candidateRaw).rules[0].version).toBe(7);
  });

  it("never reuses a rule version after an older rules file is restored", async () => {
    await repo.ensureDefaults();
    const original = env.files.get("_moxu/rules.json")!;
    const document = JSON.parse(original);
    const rule = document.rules.find((item: { id: string }) => item.id === "reference");
    rule.target = "参考文献/A";
    const first = await repo.previewRuleUpdate(JSON.stringify(document));
    await repo.applyRuleUpdate(first);
    // Simulate an external restore of the old text after history was written.
    env.files.set("_moxu/rules.json", original);
    const second = await repo.previewRuleUpdate(JSON.stringify(document));
    const saved = JSON.parse(second.candidateRaw);
    expect(saved.rules.find((item: { id: string }) => item.id === "reference").version).toBeGreaterThanOrEqual(3);
  });

  it("stops rule version planning when a history file is corrupt", async () => {
    await repo.ensureDefaults();
    const raw = env.files.get("_moxu/rules.json")!;
    const historyPath = "_moxu/rules.history/broken.json";
    env.files.set(historyPath, "{not json");
    env.fileObjects.set(historyPath, new FakeFile(historyPath, "{not json"));
    await expect(repo.previewRuleUpdate(raw)).rejects.toThrow(/无法解析.*避免规则版本复用/);
    expect(env.files.get("_moxu/rules.json")).toBe(raw);
  });

  it("does not touch the before pointer when final rules.json write fails", async () => {
    await repo.initializeKnowledgeBase();
    const currentRaw = env.files.get("_moxu/rules.json")!;
    const current = JSON.parse(currentRaw);
    const originalBefore = JSON.stringify({ ...current, version: 0 });
    env.files.set("_moxu/rules.before.json", originalBefore);
    const beforeFile = new FakeFile("_moxu/rules.before.json", originalBefore);
    env.fileObjects.set(beforeFile.path, beforeFile);
    const candidate = { ...current, version: 2, rules: current.rules.map((rule: { id: string }) => rule.id === "reference" ? { ...rule, target: "新参考" } : rule) };
    const candidateRaw = JSON.stringify(candidate, null, 2) + "\n";
    const plan = { baseHash: (await import("../src/knowledge/sha256")).sha256Hex(currentRaw), beforeRaw: currentRaw, candidateRaw, diff: [], changed: 1 };
    const process = (env.app as unknown as { vault: { process: ReturnType<typeof vi.fn> } }).vault.process;
    process.mockImplementation(async (file: FakeFile, transform: (raw: string) => string) => {
      if (file.path === "_moxu/rules.json") throw new Error("simulated rules write failure");
      const next = transform(env.files.get(file.path) ?? "");
      env.files.set(file.path, next);
      return next;
    });
    const beforeProcess = process.mock.calls.filter(([file]) => file.path === "_moxu/rules.before.json").length;
    await expect(repo.applyRuleUpdate(plan as never)).rejects.toThrow(/simulated rules write failure/);
    expect(env.files.get("_moxu/rules.json")).toBe(currentRaw);
    expect(env.files.get("_moxu/rules.before.json")).toBe(originalBefore);
    expect(process.mock.calls.filter(([file]) => file.path === "_moxu/rules.before.json")).toHaveLength(beforeProcess);
    expect([...env.files.keys()].some((path) => path.startsWith("_moxu/rules.history/"))).toBe(true);
  });

  it("does not let a failed concurrent update delete the winner's before pointer", async () => {
    await repo.ensureDefaults();
    const baseRaw = env.files.get("_moxu/rules.json")!;
    const { sha256Hex } = await import("../src/knowledge/sha256");
    const baseHash = sha256Hex(baseRaw);
    const plan = (candidateRaw: string) => ({ baseHash, beforeRaw: baseRaw, candidateRaw, diff: [], changed: 1 });
    const winner = plan(baseRaw.replace('"priority": 500', '"priority": 501'));
    const loser = plan(baseRaw.replace('"priority": 500', '"priority": 502'));
    const vault = (env.app as unknown as { vault: {
      read: (file: FakeFile) => Promise<string>;
      process: ReturnType<typeof vi.fn>;
    } }).vault;
    const originalRead = vault.read;
    let ruleReads = 0;
    let releaseReads: () => void = () => undefined;
    const bothRead = new Promise<void>((resolve) => { releaseReads = resolve; });
    vault.read = vi.fn(async (file: FakeFile) => {
      if (file.path === "_moxu/rules.json") {
        ruleReads++;
        if (ruleReads === 2) releaseReads();
        await bothRead;
      }
      return originalRead(file);
    });
    const process = vault.process;
    let ruleWrites = 0;
    process.mockImplementation(async (file: FakeFile, transform: (raw: string) => string) => {
      if (file.path !== "_moxu/rules.json") {
        const next = transform(env.files.get(file.path) ?? "");
        env.files.set(file.path, next);
        return next;
      }
      ruleWrites++;
      if (ruleWrites === 2) throw new Error("simulated loser hash failure");
      const next = transform(baseRaw);
      env.files.set(file.path, next);
      return next;
    });
    const winnerUpdate = repo.applyRuleUpdate(winner as never);
    const loserUpdate = repo.applyRuleUpdate(loser as never);
    await winnerUpdate;
    await expect(loserUpdate).rejects.toThrow(/loser hash failure/);
    expect(env.files.get("_moxu/rules.before.json")).toBe(baseRaw);
    expect(env.files.get("_moxu/rules.json")).toContain('"priority": 501');
  });

  it("restores the previous rules through a fresh confirmed rollback plan", async () => {
    await repo.ensureDefaults();
    for (const [path, raw] of [
      ["书/00-设定/世界观.md", "# 世界观"],
      ["书/01-大纲/总纲.md", "# 总纲"],
      ["Inbox/林澈.md", "---\ntype: character\n---\n林澈"],
    ] as const) {
      env.files.set(path, raw);
      env.fileObjects.set(path, new FakeFile(path, raw));
    }
    const original = env.files.get("_moxu/rules.json")!;
    const document = JSON.parse(original);
    document.rules = document.rules.filter((rule: { id: string }) => rule.id !== "english-character");
    const plan = await repo.previewRuleUpdate(JSON.stringify(document));
    await repo.applyRuleUpdate(plan);
    const changed = env.files.get("_moxu/rules.json")!;

    const rollback = await repo.previewRuleRollback();
    expect(rollback.diff.length).toBeGreaterThan(0);
    expect(env.files.get("_moxu/rules.json")).toBe(changed);
    await repo.applyRuleUpdate(rollback);
    const restored = JSON.parse(env.files.get("_moxu/rules.json")!);
    expect(restored.rules.some((rule: { id: string }) => rule.id === "english-character")).toBe(true);
    expect(restored.rules.find((rule: { id: string }) => rule.id === "english-character").version).toBeGreaterThan(1);
    expect(env.files.get("_moxu/rules.before.json")).toBe(changed);
    expect([...env.files.keys()].some((path) => path.startsWith("_moxu/rules.history/") && env.files.get(path) === original)).toBe(true);
  });

  it("refuses to clear marks replaced between read and process", async () => {
    await repo.ensureDefaults();
    const path = "_moxu/marks.json";
    const original = '{"generatedBy":"moxu-generated","marks":[{"path":"old"}]}\n';
    env.files.set(path, original);
    env.fileObjects.set(path, new FakeFile(path, original));
    env.vault.process.mockImplementationOnce(async (_file: FakeFile, transform: (raw: string) => string) => {
      env.files.set(path, '{"generatedBy":"moxu-generated","marks":[{"path":"concurrent"}]}\n');
      return transform(env.files.get(path)!);
    });
    await expect(repo.clearDerivedMarks()).rejects.toThrow(/在读取后被修改/);
    expect(env.files.get(path)).toContain("concurrent");
    expect(env.files.get(path)).not.toContain('"marks": []');
  });

  it("keeps mark generation time stable across rebuild and deletion using the audit log", async () => {
    await repo.ensureDefaults();
    const raw = "---\ntype: material\n---\n素材";
    env.files.set("素材/a.md", raw);
    env.fileObjects.set("素材/a.md", new FakeFile("素材/a.md", raw));
    const scan = await repo.scan();
    await repo.rebuildIndex(scan);
    const marksPath = "_moxu/marks.json";
    const first = JSON.parse(env.files.get(marksPath)!);
    expect(first.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(first.marks[0].generatedAt).toBe(first.generatedAt);

    await repo.rebuildIndex(scan);
    expect(env.files.get(marksPath)).toBe(JSON.stringify(first, null, 2) + "\n");

    env.files.delete(marksPath);
    env.fileObjects.delete(marksPath);
    await repo.rebuildIndex(scan);
    expect(JSON.parse(env.files.get(marksPath)!)).toEqual(first);
  });

  it("makes the absence of a destination rule explicit for structural notes", async () => {
    await repo.ensureDefaults();
    await repo.rebuildIndex(result);
    const marks = JSON.parse(env.files.get("_moxu/marks.json")!).marks as Array<Record<string, unknown>>;
    expect(marks).toEqual([]);

    const structural = {
      ...result,
      notes: [{
        path: "雾港/正文/第1章.md", sha256: "hash", kind: "chapter", state: "used",
        title: "第1章", size: 100, keyFields: {}, evidenceAnchors: [], linkedFrom: [], reasons: [],
      }],
    } as KnowledgeScanResult;
    await repo.rebuildIndex(structural);
    const mark = JSON.parse(env.files.get("_moxu/marks.json")!).marks[0];
    expect(mark).toMatchObject({
      ruleId: "builtin:state", ruleVersion: 1, confidence: 0, confidenceScope: "state-only",
    });
  });
});

describe("knowledge artifact refresh after a completed decision", () => {
  it("rebuilds once and does not warn on success", async () => {
    const rebuild = vi.fn(async () => {});
    const notify = vi.fn();
    const ok = await refreshKnowledgeArtifacts({
      scan: async () => result,
      rebuild,
      notify,
    });
    expect(ok).toBe(true);
    expect(rebuild).toHaveBeenCalledWith(result);
    expect(notify).not.toHaveBeenCalled();
  });

  it("keeps the decision and gives a manual next step when scan fails", async () => {
    const rebuild = vi.fn(async () => {});
    const notify = vi.fn();
    const ok = await refreshKnowledgeArtifacts({
      scan: async () => { throw new Error("read denied"); },
      rebuild,
      notify,
    });
    expect(ok).toBe(false);
    expect(rebuild).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("原决定未回滚"));
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("扫描知识库"));
  });

  it("keeps the decision and names the rebuild command when writing derived files fails", async () => {
    const notify = vi.fn();
    const ok = await refreshKnowledgeArtifacts({
      scan: async () => result,
      rebuild: async () => { throw new Error("handwritten index protected"); },
      notify,
    });
    expect(ok).toBe(false);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("原决定未回滚"));
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("重建知识库索引与标记"));
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("handwritten index protected"));
  });
});
