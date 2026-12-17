import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, chmodSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { access, constants } from "node:fs/promises";
import { NovelRepository, type VaultSnapshot } from "../src/vault/repository";
import { sha256Hex } from "../src/knowledge/sha256";
import type { ChapterRecord, ProjectRecord } from "../src/domain/types";
import MoxuPlugin from "../main";

interface FakeFile {
  path: string;
  basename: string;
  extension: string;
  stat: { mtime: number; ctime: number; size: number };
  raw: string;
  binary: Uint8Array;
  mode: number;
}

interface BatchHarnessOptions {
  failAt?: number;
  failPropertyCallAt?: number;
  failAfterWrite?: boolean;
  rollbackFailAt?: number;
  externalModifyDuringWrite?: number;
  corruptAt?: number;
  complexStatusAt?: number;
  readonlyAt?: number;
  externalAfterSnapshotAt?: number;
}

const originalRaw = (index: number) => `---
type: chapter
title: 批测章0${index}
order: ${index}
status: draft
characters: []
---
第 ${index} 章正文，必须逐字节保留。
`;

function bytes(raw: string): Uint8Array {
  return new TextEncoder().encode(raw);
}

function rawOf(file: FakeFile): string {
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(file.binary);
}

function notifications(plugin: MoxuPlugin) {
  return (plugin as unknown as { notifyProjectChanged: ReturnType<typeof vi.fn> }).notifyProjectChanged;
}

function chapterRecord(file: FakeFile): ChapterRecord {
  const raw = rawOf(file);
  return {
    path: file.path,
    title: file.basename,
    order: Number(file.basename.slice(-1)),
    status: "draft",
    characters: [],
    links: [],
    wordCount: 10,
    body: raw,
    mtime: file.stat.mtime,
    size: file.stat.size,
    contentSha256: sha256Hex(raw),
  };
}

async function makeHarness(count = 5, options: BatchHarnessOptions = {}) {
  const files: FakeFile[] = [];
  const byPath = new Map<string, FakeFile>();
  const writes: string[] = [];
  const rollbackWrites: string[] = [];
  let writeCalls = 0;
  let propertyCalls = 0;
  let rollbackCalls = 0;
  let refreshCount = 0;
  let rollingBack = false;
  const vault = {
    getFileByPath: (path: string) => byPath.get(path),
    getAbstractFileByPath: (path: string) => byPath.get(path),
    getMarkdownFiles: () => files,
    read: vi.fn(async (file: FakeFile) => {
      return rawOf(file);
    }),
    readBinary: vi.fn(async (file: FakeFile) => file.binary.slice().buffer),
    process: vi.fn(async (file: FakeFile, transform: (raw: string) => string) => {
      if (rollingBack) {
        rollbackCalls += 1;
        rollbackWrites.push(file.path);
        if (options.rollbackFailAt === rollbackCalls) {
          throw new Error(`注入第 ${rollbackCalls} 次回滚失败`);
        }
        const next = transform(rawOf(file));
        file.raw = next;
        file.binary = bytes(next);
        file.stat.mtime += 1;
        file.stat.size = file.binary.length;
        return next;
      }
      writeCalls += 1;
      writes.push(file.path);
      if (options.readonlyAt !== undefined && Number(file.basename.slice(-1)) === options.readonlyAt) {
        throw new Error("注入只读文件写入失败 EACCES");
      }
      if (options.failAt === writeCalls && options.failAfterWrite !== true) {
        throw new Error(`注入第 ${writeCalls} 次写入失败`);
      }
      const before = rawOf(file);
      const next = transform(before);
      if (options.externalModifyDuringWrite === writeCalls) {
        // 模拟本批写入后、回滚前的另一个保存者；补偿不得覆盖它。
        file.raw = `${next}\n外部追加的新正文\n`;
        file.binary = bytes(file.raw);
      } else {
        file.raw = next;
        file.binary = bytes(next);
      }
      file.stat.mtime += 1;
      file.stat.size = file.binary.length;
      if (options.failAt === writeCalls && options.failAfterWrite === true) {
        throw new Error(`注入第 ${writeCalls} 次写后异常`);
      }
      return next;
    }),
    modifyBinary: vi.fn(async (file: FakeFile, data: ArrayBuffer) => {
      rollbackCalls += 1;
      rollbackWrites.push(file.path);
      if (options.rollbackFailAt === rollbackCalls) {
        throw new Error(`注入第 ${rollbackCalls} 次回滚失败`);
      }
      file.binary = new Uint8Array(data.slice(0));
      file.raw = rawOf(file);
      file.stat.size = file.binary.length;
      file.stat.mtime += 1;
    }),
    adapter: {
      getFullPath: (path: string) => path,
    },
  };
  const metadataCache = { getFileCache: () => null, getFirstLinkpathDest: () => undefined };
  const app = { vault, metadataCache, workspace: {} } as never;
  const repo = new NovelRepository(app);
  const updateProperty = repo.updateProperty.bind(repo);
  vi.spyOn(repo, "updateProperty").mockImplementation(async (path, key, value, expected) => {
    propertyCalls += 1;
    if (options.failPropertyCallAt === propertyCalls) {
      throw new Error(`注入：第${propertyCalls}个 updateProperty 目标失败`);
    }
    const beforeCalls = writeCalls;
    try {
      await updateProperty(path, key, value, expected);
    } catch (error) {
      if (writeCalls > beforeCalls) rollingBack = true;
      throw error;
    }
  });

  const project: ProjectRecord = {
    path: "书/书.md", folder: "书", chapterFolder: "书/正文", title: "批测", dailyGoal: 1000,
  };
  for (let index = 1; index <= count; index += 1) {
    const path = `书/正文/批测章0${index}.md`;
    const raw = options.corruptAt === index
      ? originalRaw(index).replace('status: draft\n', 'status: [未闭合\n')
      : options.complexStatusAt === index
        ? originalRaw(index).replace("status: draft", "status:\n  - draft")
        : originalRaw(index);
    const file: FakeFile = {
      path,
      basename: `批测章0${index}`,
      extension: "md",
      stat: { mtime: 10 + index, ctime: 1, size: bytes(raw).length },
      raw,
      binary: bytes(raw),
      mode: 0o644,
    };
    files.push(file);
    byPath.set(path, file);
  }

  const snapshot: VaultSnapshot = {
    project,
    chapters: files.map(chapterRecord),
    entities: [], threads: [], arcs: [], changes: [], invalid: [],
  };
  const plugin = Object.create(MoxuPlugin.prototype) as MoxuPlugin;
  let currentProject = project;
  const saveSettings = vi.fn(async () => undefined);
  const pluginDataState = structuredClone({
    activeProject: project.path,
    reviewReceipts: {},
    proofreadIgnores: [],
    sensitiveIgnored: [],
    writingHistory: {},
    unknownExternalKey: { keep: true },
  });
  const pluginDataBefore = JSON.stringify(pluginDataState);
  const pluginData = {
    state: pluginDataState,
    read: vi.fn(async () => pluginDataState),
    update: vi.fn(async () => { throw new Error("批量章节写入不得更新 data.json"); }),
  };
  Object.assign(plugin, {
    repo,
    currentProject: project,
    snapshot,
    saveSettings,
    pluginData,
    notifyProjectChanged: vi.fn(),
  });
  vi.spyOn(plugin, "requireProject").mockImplementation(() => currentProject);
  vi.spyOn(plugin, "reloadSnapshot").mockImplementation(async () => {
    refreshCount += 1;
    // 第一次刷新模拟真实 freshReads：接纳调用前已经落盘的修改。后续失败
    // 收尾刷新不能改变本次事务用于识别并发修改的原始预期。
    const next: VaultSnapshot = {
      ...snapshot,
      chapters: files.map((file) => refreshCount === 1
        ? { ...chapterRecord(file), contentSha256: sha256Hex(rawOf(file)) }
        : snapshot.chapters.find((chapter) => chapter.path === file.path) ?? chapterRecord(file)),
    };
    if (refreshCount === 1 && options.externalAfterSnapshotAt !== undefined) {
      const target = files[options.externalAfterSnapshotAt - 1];
      target.raw = `${rawOf(target)}\n快照后、提交前的外部修改\n`;
      target.binary = bytes(target.raw);
    }
    plugin.snapshot = next;
    return next;
  });

  const before = new Map(files.map((file) => [file.path, sha256Hex(file.binary)]));
  return {
    files, byPath, repo, plugin, vault, saveSettings, pluginData, pluginDataBefore, writes, rollbackWrites, before,
    setRollingBack(value: boolean) { rollingBack = value; },
    setProject(next: ProjectRecord) { currentProject = next; },
    hashDiff() {
      return files.filter((file) => sha256Hex(file.binary) !== before.get(file.path))
        .map((file) => file.path);
    },
    raw(index: number) { return rawOf(files[index - 1]); },
    cleanup() { /* 内存夹具无需清理；真实只读临时文件由所属用例恢复。 */ },
  };
}

describe("V0413-C6-ATOMIC 批量章节属性事务", () => {
  let harness: Awaited<ReturnType<typeof makeHarness>> | undefined;

  afterEach(() => {
    if (harness) {
      expect(harness.pluginData.update).not.toHaveBeenCalled();
      expect(JSON.stringify(harness.pluginData.state)).toBe(harness.pluginDataBefore);
    }
    harness?.cleanup();
    harness = undefined;
    vi.restoreAllMocks();
  });

  it("V0413-C6 同层复现：第 3 个 updateProperty 目标失败时整批零差异", async () => {
    harness = await makeHarness(5, { failPropertyCallAt: 3 });
    const result = await harness.plugin.batchUpdateChapters(
      harness.files.map((file) => file.path), "status", "final",
    );
    expect(result.updated).toBe(0);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0].title).toBe("批测章03");
    expect(result.failed[0].reason).toContain("第3个 updateProperty 目标失败");
    // 第 3 个目标在真实 process 前被注入失败，第 4、5 章不得进入写入；
    // 前两章随后出现的 process 是逆序补偿，不计作继续提交。
    expect(harness.writes).not.toContain(harness.files[3].path);
    expect(harness.writes).not.toContain(harness.files[4].path);
    expect(harness.hashDiff()).toEqual([]);
    expect(harness.raw(1)).toContain("status: draft");
    expect(harness.raw(2)).toContain("status: draft");
    expect(harness.raw(3)).toContain("status: draft");
    expect(harness.raw(4)).toContain("status: draft");
    expect(harness.raw(5)).toContain("status: draft");
  });

  it.each([1, 3, 5])("第 %i 次写入失败时停止并逆序回滚，5 章字节哈希全部恢复", async (failAt) => {
    harness = await makeHarness(5, { failAt });
    const result = await harness.plugin.batchUpdateChapters(
      harness.files.map((file) => file.path), "status", "final",
    );
    expect(result.updated).toBe(0);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0].reason).toContain(`第 ${failAt} 次写入失败`);
    expect(harness.hashDiff()).toEqual([]);
    expect(harness.raw(1)).toContain("status: draft");
    expect(harness.raw(5)).toContain("第 5 章正文，必须逐字节保留。");
    expect(harness.writes).toHaveLength(failAt);
    expect(harness.rollbackWrites).toHaveLength(failAt - 1);
    expect(notifications(harness.plugin)).not.toHaveBeenCalled();
    expect(harness.saveSettings).not.toHaveBeenCalled();
  });

  it("写后异常也会回滚已经落盘的当前文件，而不只恢复此前文件", async () => {
    harness = await makeHarness(5, { failAt: 3, failAfterWrite: true });
    const result = await harness.plugin.batchUpdateChapters(
      harness.files.map((file) => file.path), "status", "final",
    );
    expect(result.updated).toBe(0);
    expect(harness.hashDiff()).toEqual([]);
    expect(harness.rollbackWrites).toHaveLength(3);
    expect(harness.rollbackWrites[0]).toBe(harness.files[2].path);
    expect(harness.rollbackWrites[2]).toBe(harness.files[0].path);
  });

  it("回滚写入失败时显式报告未恢复路径和原因，不谎称整体成功", async () => {
    harness = await makeHarness(5, { failAt: 4, rollbackFailAt: 1 });
    const result = await harness.plugin.batchUpdateChapters(
      harness.files.map((file) => file.path), "status", "final",
    );
    expect(result.updated).toBe(0);
    expect(result.failed[0].reason).toContain("回滚失败");
    expect(result.failed[0].reason).toContain("批测章03");
    expect(result.failed[0].reason).toContain("注入第 1 次回滚失败");
    // 第 4 次失败前已成功 3 章；首先逆序恢复第 3 章时注入失败，其余两章继续恢复。
    expect(harness.rollbackWrites).toHaveLength(3);
    expect(harness.raw(1)).toContain("status: draft");
    expect(harness.raw(2)).toContain("status: draft");
    expect(harness.raw(3)).toContain("status: final");
    expect(harness.raw(4)).toContain("status: draft");
  });

  it("坏 YAML 在任何目标写入前被整批预检拦截", async () => {
    harness = await makeHarness(5, { corruptAt: 3 });
    const result = await harness.plugin.batchUpdateChapters(
      harness.files.map((file) => file.path), "status", "final",
    );
    expect(result.updated).toBe(0);
    expect(result.failed[0].title).toBe("批测章03");
    expect(result.failed[0].reason).toMatch(/YAML|解析/);
    expect(harness.writes).toEqual([]);
    expect(harness.rollbackWrites).toEqual([]);
    expect(harness.hashDiff()).toEqual([]);
  });

  it("复杂 status 字段在预检阶段拒绝，且不写其他章节", async () => {
    harness = await makeHarness(5, { complexStatusAt: 3 });
    const result = await harness.plugin.batchUpdateChapters(
      harness.files.map((file) => file.path), "status", "final",
    );
    expect(result.failed[0].reason).toContain("数组或对象");
    expect(harness.writes).toEqual([]);
    expect(harness.hashDiff()).toEqual([]);
  });

  it("快照后、提交前的外部修改被完整内容哈希发现，零部分提交", async () => {
    harness = await makeHarness(5, { externalAfterSnapshotAt: 3 });
    const target = harness.files[2];
    const result = await harness.plugin.batchUpdateChapters(
      harness.files.map((file) => file.path), "status", "final",
    );
    expect(result.failed[0].reason).toContain("内容在读取后已变化");
    expect(harness.writes).toEqual([]);
    expect(harness.hashDiff()).toEqual([target.path]);
    expect(rawOf(target)).toContain("快照后、提交前的外部修改");
  });

  it("回滚前出现未知外部修改时保留新内容并报告该文件回滚失败", async () => {
    harness = await makeHarness(5, { failAt: 4, externalModifyDuringWrite: 2 });
    const result = await harness.plugin.batchUpdateChapters(
      harness.files.map((file) => file.path), "status", "final",
    );
    expect(result.failed[0].reason).toContain("回滚失败");
    expect(result.failed[0].reason).toContain("外部修改");
    expect(harness.raw(2)).toContain("外部追加的新正文");
    expect(harness.raw(1)).toContain("status: draft");
    expect(harness.raw(3)).toContain("status: draft");
  });

  it("并发重复提交串行执行：第二批在版本预检停止，不覆盖第一批且不产生额外状态", async () => {
    harness = await makeHarness(5);
    const paths = harness.files.map((file) => file.path);
    const [first, second] = await Promise.all([
      harness.plugin.batchUpdateChapters(paths, "status", "final"),
      harness.plugin.batchUpdateChapters(paths, "status", "archived"),
    ]);
    expect(first).toEqual({ updated: 5, failed: [] });
    expect(second.updated).toBe(0);
    expect(second.failed[0].reason).toContain("内容在读取后已变化");
    expect(harness.raw(1)).toContain("status: final");
    expect(harness.raw(1)).not.toContain("status: archived");
    expect(harness.saveSettings).not.toHaveBeenCalled();
    const allRaw = harness.files.map(rawOf).join("\n");
    expect(allRaw).not.toMatch(/transaction|rollback|batchId|scanResult|reviewReceipts/);
  });

  it("成功路径只改变 status，正文、其他属性和文件顺序不变", async () => {
    harness = await makeHarness(5);
    const before = harness.files.map((file) => rawOf(file));
    const result = await harness.plugin.batchUpdateChapters(
      harness.files.map((file) => file.path), "status", "final",
    );
    expect(result).toEqual({ updated: 5, failed: [] });
    harness.files.forEach((file, index) => {
      const after = rawOf(file);
      expect(after).toContain(`title: 批测章0${index + 1}`);
      expect(after).toContain(`order: ${index + 1}`);
      expect(after).toContain("characters: []");
      expect(after).toContain(`第 ${index + 1} 章正文，必须逐字节保留。`);
      expect(after.match(/status: final/g)).toHaveLength(1);
      expect(after.replace("status: final", "status: draft")).toBe(before[index]);
    });
    expect(notifications(harness.plugin)).toHaveBeenCalledTimes(1);
    expect(harness.saveSettings).not.toHaveBeenCalled();
  });
});

describe("V0413-C6 真实只读文件预检（非 root 环境）", () => {
  it("W_OK 失败时在写入前停止；若当前身份可写则明确跳过而不伪造结果", async () => {
    let readonlyHarness: Awaited<ReturnType<typeof makeHarness>> | undefined;
    const dir = mkdtempSync(join(tmpdir(), "moxu-readonly-"));
    const file = join(dir, "readonly.md");
    writeFileSync(file, "---\nstatus: draft\n---\n", "utf8");
    chmodSync(file, 0o444);
    let unwritable = false;
    try {
      await access(file, constants.W_OK);
    } catch {
      unwritable = true;
    } finally {
      if (!unwritable) chmodSync(file, 0o644);
    }
    if (!unwritable) {
      rmSync(dir, { recursive: true, force: true });
      return;
    }

    try {
      readonlyHarness = await makeHarness(5);
      // 将第三章的完整路径指向真实只读文件，同时保留内存内容与哈希夹具。
      const target = readonlyHarness.files[2];
      const originalAdapter = (readonlyHarness.vault.adapter as { getFullPath: (path: string) => string }).getFullPath;
      (readonlyHarness.vault.adapter as unknown as { getFullPath: (path: string) => string })
        .getFullPath = (path: string) => path === target.path ? file : originalAdapter(path);
      const result = await readonlyHarness.plugin.batchUpdateChapters(
        readonlyHarness.files.map((item) => item.path), "status", "final",
      );
      expect(result.failed[0].reason).toMatch(/只读|不可写|EACCES|权限/);
      expect(readonlyHarness.writes).toEqual([]);
      expect(readonlyHarness.hashDiff()).toEqual([]);
    } finally {
      chmodSync(file, 0o644);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
