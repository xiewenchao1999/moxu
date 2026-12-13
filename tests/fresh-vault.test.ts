import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TFile, TFolder } from "obsidian";
import { KnowledgeRepository } from "../src/vault/knowledge-repository";
import { sha256Hex } from "../src/knowledge/sha256";

class MemFile extends TFile {
  override path: string;
  override name: string;
  override extension: string;
  override stat = { ctime: 1, mtime: 1, size: 0 };
  constructor(path: string, public content: string | Uint8Array = "") {
    super();
    this.path = path;
    this.name = path.split("/").pop()!;
    this.extension = path.split(".").pop() ?? "";
  }
}

function memVault() {
  const files = new Map<string, MemFile>();
  const folders = new Map<string, TFolder>();
  const diskPaths = new Set<string>();
  const diskContents = new Map<string, string>();
  const app = {
    vault: {
      adapter: {
        getFullPath: undefined as ((path: string) => string) | undefined,
        exists: async (path: string) => diskPaths.has(path) || folders.has(path),
        read: async (path: string) => diskContents.get(path) ?? files.get(path)?.content,
        write: async (path: string, content: string) => {
          diskContents.set(path, content);
          diskPaths.add(path);
        },
        process: async (path: string, fn: (raw: string) => string) => {
          const next = fn(diskContents.get(path) ?? "");
          diskContents.set(path, next);
          diskPaths.add(path);
          return next;
        },
      },
      getMarkdownFiles: () => [...files.values()].filter((f) => f.extension === "md"),
      getFiles: () => [...files.values()],
      getFileByPath: (p: string) => files.get(p),
      getAbstractFileByPath: (p: string) => files.get(p) ?? folders.get(p),
      cachedRead: async (f: MemFile) => String(f.content),
      read: async (f: MemFile) => String(f.content),
      readBinary: async (f: MemFile) => {
        const bytes = typeof f.content === "string" ? new TextEncoder().encode(f.content) : f.content;
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      },
      create: vi.fn(async (p: string, content: string) => {
        const f = new MemFile(p, content);
        files.set(p, f);
        return f;
      }),
      createFolder: vi.fn(async (p: string) => { const f = new TFolder(); f.path = p; folders.set(p, f); }),
      append: vi.fn(async (f: MemFile, content: string) => { f.content = String(f.content) + content; }),
      process: vi.fn(async (f: MemFile, fn: (raw: string) => string) => { f.content = fn(String(f.content)); return String(f.content); }),
      delete: vi.fn(async (f: MemFile) => { files.delete(f.path); }),
    },
    metadataCache: { getFileCache: () => ({ frontmatter: {} }), getFirstLinkpathDest: () => undefined },
    fileManager: { renameFile: vi.fn(async (f: MemFile, destination: string) => {
      files.delete(f.path);
      f.path = destination;
      f.name = destination.split("/").pop()!;
      files.set(destination, f);
    }) },
  };
  const novel = {
    createFolder: async (p: string) => { const f = new TFolder(); f.path = p; folders.set(p, f); },
    create: async (p: string, content: string) => app.vault.create(p, content),
  };
  return { app, files, folders, diskPaths, diskContents, repo: new KnowledgeRepository(app as never, novel as never) };
}

describe("fresh vault end-to-end knowledge flow", () => {
  let env: ReturnType<typeof memVault>;
  beforeEach(() => { env = memVault(); });

  it("initializes empty folders and routes a captured character in two author actions", async () => {
    await env.repo.initializeKnowledgeBase();
    expect(env.folders.has("00-收件箱")).toBe(true);
    expect(env.folders.has("素材")).toBe(true);
    expect(env.folders.has("参考文献")).toBe(true);
    expect(env.files.has("_moxu/rules.json")).toBe(true);

    await env.app.vault.create("雾港/00-设定/人物/.keep", "");
    await env.app.vault.create("雾港/01-大纲/总纲.md", "# 总纲");
    const raw = "---\ntype: character\n---\n新人物";
    const file = await env.app.vault.create("00-收件箱/林澈.md", raw);
    const scan = await env.repo.scan();
    const note = scan.notes.find((n) => n.path === file.path)!;
    expect(note.target).toBe("雾港/00-设定/人物");
    expect(note.state).toBe("needs-review");

    const destination = await env.repo.moveNote(note.path, note.target!, note.sha256);
    await env.repo.appendDecision("route", note.path, note.target, destination);
    const after = await env.repo.scan();
    expect(after.notes.find((n) => n.path === destination)?.state).toBe("filed");
    expect(env.files.get(destination)?.content).toBe(raw);
  });

  it("archives and restores without moving, and writes deterministic knowledge-domain shards", async () => {
    await env.repo.initializeKnowledgeBase();
    const path = "00-收件箱/待确认.md";
    await env.app.vault.create(path, "还不能判断归属的素材");
    let scan = await env.repo.scan();
    expect(scan.notes.find((note) => note.path === path)?.state).toBe("needs-review");

    await env.repo.appendDecision("archive", path);
    scan = await env.repo.scan();
    expect(scan.notes.find((note) => note.path === path)?.state).toBe("archived");
    expect(env.files.has(path)).toBe(true);
    await env.repo.appendDecision("restore", path);
    scan = await env.repo.scan();
    expect(scan.notes.find((note) => note.path === path)?.state).toBe("needs-review");

    await env.repo.rebuildIndex(scan);
    const shard = scan.shards.find((item) => item.kind === "domain" && item.label === "inbox")!;
    expect(shard).toBeDefined();
    const first = String(env.files.get(shard.path)!.content);
    expect(first).toContain("moxu.knowledge-shard.v1");
    const parsed = JSON.parse(first);
    expect(parsed.count).toBe(shard.count);
    expect(parsed.notes).toHaveLength(shard.count);
    expect(parsed.notes.some((note: { path: string }) => note.path === path)).toBe(true);
    await env.repo.rebuildIndex(scan);
    expect(String(env.files.get(shard.path)!.content)).toBe(first);
  });

  it("preserves a hand-written JSON file in generated shard directories", async () => {
    await env.repo.initializeKnowledgeBase();
    const scan = await env.repo.scan();
    const path = "_moxu/indexes/domains/handwritten.json";
    await env.app.vault.create(path, '{"mine":true}\n');
    await expect(env.repo.rebuildIndex(scan)).rejects.toThrow(/没有顶层 moxu-generated 标记/);
    expect(String(env.files.get(path)!.content)).toBe('{"mine":true}\n');
  });

  it("installs a hidden Trae rule without recreating existing directories or replacing hand-written rules", async () => {
    env.diskPaths.add(".trae/rules");
    env.diskContents.set(".trae/rules/moxu-knowledge.md", "# 我的规则\n不要覆盖。\n");

    await expect(env.repo.installTraeRule()).rejects.toThrow(/为避免覆盖你的规则/);
    expect(env.app.vault.createFolder).not.toHaveBeenCalledWith(".trae/rules");
    expect(env.diskContents.get(".trae/rules/moxu-knowledge.md")).toBe("# 我的规则\n不要覆盖。\n");

    env.diskContents.set(".trae/rules/moxu-knowledge.md", "<!-- moxu-generated: trae-rule-v1 -->\n旧规则\n");
    await env.repo.installTraeRule();
    const first = env.diskContents.get(".trae/rules/moxu-knowledge.md")!;
    expect(first.startsWith("<!-- moxu-generated: trae-rule-v1 -->")).toBe(true);
    await env.repo.installTraeRule();
    expect(env.diskContents.get(".trae/rules/moxu-knowledge.md")).toBe(first);
  });

  it("does not overwrite a hidden Trae rule created after the absence check", async () => {
    const root = mkdtempSync(join(tmpdir(), "moxu-trae-wx-"));
    const rules = join(root, ".trae", "rules");
    const absolute = join(rules, "moxu-knowledge.md");
    const path = ".trae/rules/moxu-knowledge.md";
    mkdirSync(rules, { recursive: true });
    try {
      env.app.vault.adapter.getFullPath = (candidate) => join(root, candidate);
      const originalRead = env.app.vault.adapter.read;
      let injected = false;
      env.app.vault.adapter.read = async (candidate) => {
        if (candidate === path && !injected) {
          injected = true;
          writeFileSync(absolute, "# 并发出现的作者规则\n", "utf8");
          const error = Object.assign(new Error("ENOENT"), { code: "ENOENT" });
          throw error;
        }
        return originalRead(candidate);
      };
      await expect(env.repo.installTraeRule()).rejects.toThrow(/检查后已被其他操作创建/);
      expect(readFileSync(absolute, "utf8")).toBe("# 并发出现的作者规则\n");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rechecks a hidden generated rule inside the adapter process callback", async () => {
    const path = ".trae/rules/moxu-knowledge.md";
    const generated = "<!-- moxu-generated: trae-rule-v1 -->\n旧生成内容\n";
    env.diskPaths.add(".trae/rules");
    env.diskContents.set(path, generated);
    const writeSpy = vi.fn(env.app.vault.adapter.write);
    env.app.vault.adapter.write = writeSpy;
    const originalProcess = env.app.vault.adapter.process;
    let once = true;
    env.app.vault.adapter.process = vi.fn(async (candidate: string, fn: (raw: string) => string) => {
      if (candidate === path && once) {
        once = false;
        env.diskContents.set(path, "# 并发出现的手写内容\n");
      }
      return originalProcess(candidate, fn);
    });
    await expect(env.repo.installTraeRule()).rejects.toThrow(/读取后被修改|变化/);
    expect(env.diskContents.get(path)).toBe("# 并发出现的手写内容\n");
    expect(writeSpy).not.toHaveBeenCalled();
  });

  it("rejects a hand-written Trae rule that merely mentions the generated marker", async () => {
    env.diskPaths.add(".trae/rules");
    const raw = "# 注意：不要写入 moxu-generated 标记\n";
    env.diskContents.set(".trae/rules/moxu-knowledge.md", raw);

    await expect(env.repo.installTraeRule()).rejects.toThrow(/为避免覆盖你的规则/);
    expect(env.diskContents.get(".trae/rules/moxu-knowledge.md")).toBe(raw);
  });

  it("refuses context generation for an unread chapter snapshot instead of reporting an empty chapter", async () => {
    const project = { path: "书/书.md", folder: "书", title: "书" };
    const chapter = { path: "书/正文/第1章.md", title: "第1章", order: 1, body: "", characters: [], links: [], status: "draft" };
    const base = { entities: [], arcs: [], threads: [], changes: [] };
    await expect(env.repo.generateContextForCurrentProject(project as never, {
      ...base, chapters: [chapter], invalid: [],
    } as never)).rejects.toThrow(/未包含已校验原文/);
    await expect(env.repo.generateContextForCurrentProject(project as never, {
      ...base, chapters: [{ ...chapter, contentSha256: "hash", readError: "denied" }], invalid: [],
    } as never)).rejects.toThrow(/原文读取失败.*denied/);
    await expect(env.repo.generateContextForCurrentProject(project as never, {
      ...base, chapters: [{ ...chapter, contentSha256: "hash" }], invalid: [{ path: chapter.path, message: "bad YAML" }],
    } as never)).rejects.toThrow(/YAML 无法安全解析.*bad YAML/);
    expect([...env.files.keys()].some((path) => path.startsWith("_moxu/context/"))).toBe(false);
  });

  it("refuses to write context from a snapshot whose chapter changed after scanning", async () => {
    const raw = "---\ntype: chapter\n---\n当前正文";
    await env.app.vault.create("书/正文/第1章.md", raw);
    const project = { path: "书/书.md", folder: "书", title: "书" };
    const chapter = {
      path: "书/正文/第1章.md", title: "第1章", order: 1, body: raw,
      contentSha256: sha256Hex(raw), characters: [], links: [], linkedPaths: [], status: "draft", mtime: 1, size: raw.length,
    };
    const snapshot = { chapters: [chapter], entities: [], arcs: [], threads: [], changes: [], invalid: [] };
    env.files.get(chapter.path)!.content = "扫描后的新正文，旧哈希不能继续使用";
    await expect(env.repo.generateContextForCurrentProject(project as never, snapshot as never)).rejects.toThrow(/扫描后已变化/);
    expect([...env.files.keys()].some((path) => path.startsWith("_moxu/context/"))).toBe(false);
  });

  it("does not delete a stale context file after it changes from generated to author content", async () => {
    const raw = "---\ntype: chapter\n---\n当前正文";
    const chapterPath = "书/正文/第1章.md";
    await env.app.vault.create(chapterPath, raw);
    const stalePath = "_moxu/context/书/旧章-00000000.md";
    const generated = "<!-- moxu-generated: chapter-context -->\n旧上下文\n";
    const stale = new MemFile(stalePath, generated);
    env.files.set(stalePath, stale);
    const project = { path: "书/书.md", folder: "书", title: "书" };
    const chapter = {
      path: chapterPath, title: "第1章", order: 1, body: raw, frontmatter: {},
      contentSha256: sha256Hex(raw), characters: [], links: [], linkedPaths: [], status: "draft", mtime: 1, size: raw.length,
    };
    const snapshot = { chapters: [chapter], entities: [], arcs: [], threads: [], changes: [], invalid: [] };
    const originalRead = env.app.vault.read;
    let firstStaleRead = true;
    env.app.vault.read = async (file: MemFile) => {
      if (file.path === stalePath && firstStaleRead) {
        firstStaleRead = false;
        stale.content = "# 作者后来写入的内容，不能删除\n";
        return generated;
      }
      return originalRead(file);
    };
    const deleteSpy = vi.spyOn(env.app.vault, "delete");
    await expect(env.repo.generateContextForCurrentProject(project as never, snapshot as never))
      .rejects.toThrow(/删除前发生变化|已停止/);
    expect(deleteSpy).not.toHaveBeenCalledWith(stale);
    expect(env.files.get(stalePath)?.content).toBe("# 作者后来写入的内容，不能删除\n");
  });

  it("surfaces hidden-file read failures instead of creating over an unreadable Trae rule", async () => {
    env.diskPaths.add(".trae/rules");
    env.app.vault.adapter.read = async () => { throw Object.assign(new Error("permission denied"), { code: "EACCES" }); };
    await expect(env.repo.installTraeRule()).rejects.toThrow(/permission denied/);
    expect(env.diskContents.has(".trae/rules/moxu-knowledge.md")).toBe(false);
  });

  it("recreates a deleted audit log after a successful operation", async () => {
    await env.repo.ensureDefaults();
    env.files.delete("_moxu/log.md");
    await env.repo.appendLog("archive test");
    expect(String(env.files.get("_moxu/log.md")!.content)).toContain("moxu-archive test");
  });

  it("moves a binary attachment using its bytes and rebuilds deterministic index", async () => {
    await env.repo.initializeKnowledgeBase();
    await env.app.vault.create("雾港/01-大纲/总纲.md", "# 总纲");
    const bytes = new Uint8Array([137, 80, 78, 71, 0, 255]);
    const file = new MemFile("00-收件箱/地图.png", bytes);
    env.files.set(file.path, file);
    const hash = sha256Hex(bytes);
    const destination = await env.repo.moveNote(file.path, "附件", hash);
    expect(env.files.has(destination)).toBe(true);

    const scan = await env.repo.scan();
    await env.repo.rebuildIndex(scan);
    const first = String(env.files.get("_moxu/index.json")!.content);
    await env.repo.rebuildIndex(scan);
    expect(String(env.files.get("_moxu/index.json")!.content)).toBe(first);
    expect(first).toContain("moxu-generated");
  });
});
