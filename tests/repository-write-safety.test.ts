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
    process: vi.fn(async (file: FakeFile, transform: (raw: string) => string) => {
      const next = transform(file.raw);
      file.raw = next;
      file.stat.mtime += 1;
      return next;
    }),
  };
  const app = { vault, metadataCache: {} } as never;
  return { repo: new NovelRepository(app), vault, files };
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

  it("re-checks mtime inside process after an external modification", async () => {
    const file = chapter(`---\nsummary: 旧摘要\n---\n正文\n`, 10);
    const { repo, vault } = repositoryWith([file]);
    vault.process.mockImplementationOnce(async (target: FakeFile, transform: (raw: string) => string) => {
      target.stat.mtime = 11;
      return transform(target.raw);
    });
    await expect(repo.updateProperties(file.path, { summary: "覆盖" }, 10)).rejects.toThrow(/修改/);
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
