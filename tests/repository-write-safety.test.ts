import { describe, expect, it, vi } from "vitest";
import { NovelRepository } from "../src/vault/repository";

interface FakeFile {
  path: string;
  basename: string;
  stat: { mtime: number };
  raw: string;
}

function repositoryWith(files: FakeFile[]) {
  const byPath = new Map(files.map((file) => [file.path, file]));
  const vault = {
    getFileByPath: (path: string) => byPath.get(path),
    getAbstractFileByPath: (path: string) => byPath.get(path),
    read: async (file: FakeFile) => file.raw,
    createFolder: vi.fn(async () => {}),
    getMarkdownFiles: () => files,
    create: vi.fn(async (path: string, raw: string) => {
      const file: FakeFile = { path, basename: path.split("/").pop()!.replace(/\.md$/, ""), stat: { mtime: 11 }, raw };
      files.push(file);
      byPath.set(path, file);
      return file;
    }),
    process: vi.fn(async (file: FakeFile, transform: (raw: string) => string) => {
      const next = transform(file.raw);
      file.raw = next;
      file.stat.mtime += 1;
      return next;
    }),
  };
  const metadataCache: { getFileCache: (file: FakeFile) => { frontmatter: Record<string, unknown> } | null } = { getFileCache: () => null };
  const app = { vault, metadataCache } as never;
  return { repo: new NovelRepository(app), vault, metadataCache, files };
}

const chapter = (raw: string, mtime = 10): FakeFile => ({
  path: "雾港/正文/第一章.md",
  basename: "第一章",
  stat: { mtime },
  raw,
});

describe("repository property write safety", () => {
  it("refuses to replace an array-valued outline with a scalar", async () => {
    const file = chapter(`---\ntitle: 第一章\noutline:\n  - 旧计划一\n  - 旧计划二\nsummary: 保留\n---\n正文\n`);
    const { repo } = repositoryWith([file]);
    await expect(repo.updateProperties(file.path, { outline: "新计划", summary: "新摘要" })).rejects.toThrow(/outline/);
    expect(file.raw).toContain("旧计划一");
    expect(file.raw).toContain("summary: 保留");
  });

  it("allows ordinary scalar fields while preserving other properties and prose", async () => {
    const file = chapter(`---\ntitle: 第一章\ncharacters:\n  - "[[林澈]]"\nsummary: 旧摘要\n---\n正文不要动。\n`);
    const { repo } = repositoryWith([file]);
    await repo.updateProperties(file.path, { summary: "新摘要", goal: "找到信" }, 10);
    expect(file.raw).toContain('summary: "新摘要"');
    expect(file.raw).toMatch(/goal: ["']?找到信["']?/);
    expect(file.raw).toContain("[[林澈]]");
    expect(file.raw.endsWith("正文不要动。\n")).toBe(true);
  });

  it("does not mistake a legitimate characters array update for a text field", async () => {
    const file = chapter(`---\ntitle: 第一章\ncharacters: []\n---\n正文\n`);
    const { repo } = repositoryWith([file]);
    await repo.updateProperties(file.path, { characters: ["[[林澈]]", "[[阿照]]"] });
    expect(file.raw).toContain("[[林澈]]");
    expect(file.raw).toContain("[[阿照]]");
  });

  it("updates only confirmed change fields and preserves prior, characters and prose", async () => {
    const file = chapter(`---
type: change
title: 旧标题
status: planned
chapter: "[[第一章]]"
characters:
  - "[[林澈]]"
prior: ["[[旧变化]]"]
choice: null
consequence: null
reviewer: 保留我
---
# 变化笔记

这段原文摘录和正文不能被属性保存覆盖。
`, 10);
    const { repo } = repositoryWith([file]);
    await repo.updateProperties(file.path, {
      status: "actual",
      choice: "她交出信",
      consequence: "阿照开口",
    }, 10);
    expect(file.raw).toContain('status: "actual"');
    expect(file.raw).toContain("她交出信");
    expect(file.raw).toContain("阿照开口");
    expect(file.raw).toContain("[[旧变化]]");
    expect(file.raw).toContain("[[林澈]]");
    expect(file.raw).toContain("reviewer: 保留我");
    expect(file.raw).toContain("这段原文摘录和正文不能被属性保存覆盖。");
  });

  it("refuses to flatten an array-valued change chapter", async () => {
    const file = chapter(`---
type: change
chapter:
  - "[[第一章]]"
  - "[[第二章]]"
choice: null
---
正文
`);
    const { repo } = repositoryWith([file]);
    await expect(repo.updateProperty(file.path, "chapter", "[[第一章]]")).rejects.toThrow(/chapter/);
    expect(file.raw).toContain("[[第二章]]");
  });

  it("rejects a stale expected mtime before transforming the file", async () => {
    const file = chapter(`---\nsummary: 旧摘要\n---\n正文\n`, 11);
    const { repo, vault } = repositoryWith([file]);
    await expect(repo.updateProperties(file.path, { summary: "覆盖" }, 10)).rejects.toThrow(/修改/);
    expect(vault.process).not.toHaveBeenCalled();
    expect(file.raw).toContain("summary: 旧摘要");
  });

  it("rejects changed content by hash even when mtime is unchanged", async () => {
    const original = `---\nsummary: 旧摘要\n---\n正文\n`;
    const file = chapter(original, 10);
    const { repo } = repositoryWith([file]);
    const { sha256Hex } = await import("../src/knowledge/sha256");
    const expectedHash = sha256Hex(original);
    file.raw = `---\nsummary: 外部新摘要\n---\n外部新正文\n`;
    await expect(repo.updateProperties(file.path, { summary: "旧表单覆盖" }, { mtime: 10, contentSha256: expectedHash }))
      .rejects.toThrow(/SHA-256 不一致/);
    expect(file.raw).toContain("外部新摘要");
    expect(file.raw).toContain("外部新正文");
  });

  it("re-checks mtime inside process after an external modification", async () => {
    const file = chapter(`---\nsummary: 旧摘要\n---\n正文\n`, 10);
    const { repo, vault } = repositoryWith([file]);
    vault.process.mockImplementationOnce(async (target: FakeFile, transform: (raw: string) => string) => {
      target.stat.mtime = 11;
      return transform(target.raw);
    });
    await expect(repo.updateProperties(file.path, { summary: "覆盖" }, 10)).rejects.toThrow(/修改/);
  });

  it("blocks a new alias owned by another note but preserves existing-history edits", async () => {
    const target = chapter(`---\naliases: [旧名]\nsummary: 旧摘要\n---\n正文\n`);
    const other: FakeFile = {
      path: "另一本书/人物/林澈.md", basename: "林澈", stat: { mtime: 10 },
      raw: "---\naliases: [共用名]\n---\n",
    };
    const { repo, vault, metadataCache } = repositoryWith([target, other]);
    (vault as unknown as { getMarkdownFiles: () => FakeFile[] }).getMarkdownFiles = () => [target, other];
    const metadata = {
      getFileCache: (file: FakeFile) => ({ frontmatter: file === target ? { aliases: ["旧名"] } : { aliases: ["共用名"] } }),
    };
    metadataCache.getFileCache = metadata.getFileCache;

    await expect(repo.updateProperties(target.path, { aliases: ["旧名", "共用名"] }))
      .rejects.toThrow(/共用名.*另一本书\/人物\/林澈\.md/);
    expect(target.raw).toContain("aliases: [旧名]");

    await repo.updateProperties(target.path, { summary: "新摘要" });
    expect(target.raw).toMatch(/summary: ["']?新摘要/);
    await repo.updateProperties(target.path, { aliases: [] });
    expect(target.raw).toContain("aliases: []");
  });

  it("blocks a new note whose basename or initial alias collides anywhere in the vault", async () => {
    const existing: FakeFile = {
      path: "书/人物/林澈.md", basename: "林澈", stat: { mtime: 10 },
      raw: "---\naliases: [阿澈]\n---\n",
    };
    const { repo, vault, metadataCache, files } = repositoryWith([existing]);
    (vault as unknown as { getMarkdownFiles: () => FakeFile[] }).getMarkdownFiles = () => [existing];
    (vault as unknown as { create: (path: string, raw: string) => Promise<FakeFile> }).create = async (path, raw) => {
      const file: FakeFile = { path, basename: path.split("/").pop()!.replace(/\.md$/, ""), stat: { mtime: 11 }, raw };
      files.push(file);
      return file;
    };
    metadataCache.getFileCache = () => ({ frontmatter: { aliases: ["阿澈"] } });

    await expect(repo.create("另一本书/人物/林澈.md", "正文")).rejects.toThrow(/林澈.*书\/人物\/林澈\.md/);
    await expect(repo.create("书/人物/新人物.md", "---\naliases: [阿澈]\n---\n")).rejects.toThrow(/阿澈.*书\/人物\/林澈\.md/);
    expect(files).toHaveLength(1);
  });

  it("does not treat generated _moxu notes as link-name owners", async () => {
    const generated: FakeFile = {
      path: "_moxu/AGENTS.md", basename: "AGENTS", stat: { mtime: 10 }, raw: "generated",
    };
    const { repo } = repositoryWith([generated]);
    await expect(repo.create("书/AGENTS.md", "# 作者规则")).resolves.toBeDefined();
  });

  it("allows newer prose when the metadata prefix is unchanged, preserving that prose", async () => {
    const original = `---\ntitle: 第一章\nsummary: 旧摘要\n---\n旧正文\n`;
    const file = chapter(original, 10);
    const { repo } = repositoryWith([file]);
    const { metadataPrefix } = await import("../src/domain/frontmatter");
    const { sha256Hex } = await import("../src/knowledge/sha256");
    const expected = {
      mtime: 10,
      contentSha256: sha256Hex(original),
      metadataSha256: sha256Hex(metadataPrefix(original)),
    };
    file.raw = original.replace("旧正文", "自动保存后的新正文，不能丢");
    file.stat.mtime = 11;
    await repo.updateProperties(file.path, { summary: "新摘要" }, expected);
    expect(file.raw).toContain("自动保存后的新正文，不能丢");
    expect(file.raw).toContain('summary: "新摘要"');
    expect(file.raw).toContain("title: 第一章");
  });

  it("rejects a changed YAML prefix even when prose and mtime look unchanged", async () => {
    const original = `---\ntitle: 第一章\nsummary: 旧摘要\n---\n正文\n`;
    const file = chapter(original, 10);
    const { repo } = repositoryWith([file]);
    const { metadataPrefix } = await import("../src/domain/frontmatter");
    const { sha256Hex } = await import("../src/knowledge/sha256");
    const expected = { metadataSha256: sha256Hex(metadataPrefix(original)) };
    file.raw = original.replace("title: 第一章", "title: 外部改名");
    await expect(repo.updateProperties(file.path, { summary: "旧表单覆盖" }, expected))
      .rejects.toThrow(/属性区.*不一致/);
    expect(file.raw).toContain("title: 外部改名");
    expect(file.raw).toContain("summary: 旧摘要");
  });

  it("applies the same metadata guard to order writes", async () => {
    const original = `---\norder: 10\n---\n旧正文\n`;
    const file = chapter(original, 10);
    const { repo } = repositoryWith([file]);
    const { metadataPrefix } = await import("../src/domain/frontmatter");
    const { sha256Hex } = await import("../src/knowledge/sha256");
    const expected = { metadataSha256: sha256Hex(metadataPrefix(original)) };
    file.raw = original.replace("旧正文", "新正文");
    await repo.updateOrder(file.path, 20, expected);
    expect(file.raw).toContain("order: 20");
    expect(file.raw).toContain("新正文");
  });

  it("fails closed when a production version object has no hashes", async () => {
    const file = chapter(`---\nsummary: 旧摘要\n---\n正文\n`, 10);
    const { repo, vault } = repositoryWith([file]);
    await expect(repo.updateProperties(file.path, { summary: "覆盖" }, { mtime: 10 })).rejects.toThrow(/缺少已校验的读取哈希/);
    expect(vault.process).not.toHaveBeenCalled();
    await expect(repo.updateOrder(file.path, 20, {})).rejects.toThrow(/缺少已校验的读取哈希/);
    expect(file.raw).toContain("summary: 旧摘要");
  });

  it("rejects traversal, absolute paths and drive letters before creating folders", async () => {
    const file = chapter("正文\n");
    const { repo, vault } = repositoryWith([file]);
    for (const path of ["../outside", "书/../../outside", "/tmp/outside", "C:/temp/outside", "C:\\temp\\outside"]) {
      await expect(repo.createFolder(path)).rejects.toThrow(/vault 内/);
    }
    expect(vault.createFolder).not.toHaveBeenCalled();
    await expect(repo.createFolder("小说/雾港/正文")).resolves.toBeUndefined();
    expect(vault.createFolder).toHaveBeenCalledWith("小说/雾港/正文");
  });

  it("re-checks mtime before a queued order write", async () => {
    const file = chapter(`---\norder: 99\n---\n正文\n`, 10);
    const { repo, vault } = repositoryWith([file]);
    vault.process.mockImplementationOnce(async (target: FakeFile, transform: (raw: string) => string) => {
      target.stat.mtime = 11;
      return transform(target.raw);
    });
    await expect(repo.updateOrder(file.path, 20, 10)).rejects.toThrow(/修改/);
  });
});
