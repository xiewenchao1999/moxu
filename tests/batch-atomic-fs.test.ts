import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NovelRepository, type PropertyBatchTarget } from "../src/vault/repository";
import { metadataPrefix } from "../src/domain/frontmatter";
import { sha256Hex } from "../src/knowledge/sha256";

interface DiskFile {
  path: string;
  basename: string;
  stat: { mtime: number; size: number; ctime: number };
}

/** 仅实现本事务使用的 Vault 能力；真实读写由 Node 文件系统完成。 */
function diskRepository(root: string) {
  const files: DiskFile[] = [];
  const byPath = new Map<string, DiskFile>();
  const fullPath = (path: string) => join(root, path);
  const refresh = (file: DiskFile) => {
    const bytes = readFileSync(fullPath(file.path));
    file.stat.size = bytes.length;
    file.stat.mtime += 1;
  };
  const vault = {
    getFileByPath(path: string) { return byPath.get(path); },
    read: async (file: DiskFile) => readFileSync(fullPath(file.path), "utf8"),
    readBinary: async (file: DiskFile) => {
      const bytes = readFileSync(fullPath(file.path));
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    },
    process: async (file: DiskFile, transform: (raw: string) => string) => {
      const before = readFileSync(fullPath(file.path), "utf8");
      const next = transform(before);
      writeFileSync(fullPath(file.path), next, "utf8");
      refresh(file);
      return next;
    },
    modifyBinary: async (file: DiskFile, data: ArrayBuffer) => {
      writeFileSync(fullPath(file.path), Buffer.from(data));
      refresh(file);
    },
    adapter: { getFullPath: (path: string) => fullPath(path) },
  };
  const app = { vault, metadataCache: { getFileCache: () => null } } as never;
  const repo = new NovelRepository(app);
  for (let index = 1; index <= 5; index += 1) {
    const path = `正文/第${index}章.md`;
    const file: DiskFile = {
      path,
      basename: `第${index}章`,
      stat: { mtime: index, size: 0, ctime: 1 },
    };
    files.push(file);
    byPath.set(path, file);
  }
  return { repo, files, fullPath };
}

describe("V0413-C6 真实文件系统字节级批量回滚", () => {
  const directories: string[] = [];
  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("第 3 次写入后注入异常：5 个 MD 的 SHA-256 与 BOM/CRLF 全部恢复", async () => {
    const root = mkdtempSync(join(tmpdir(), "moxu-atomic-"));
    directories.push(root);
    const { repo, files, fullPath } = diskRepository(root);
    mkdirSync(join(root, "正文"), { recursive: true });
    const originals = files.map((file, index) => {
      const text = `---\r\ntype: chapter\r\ntitle: 第${index + 1}章\r\nstatus: draft\r\n---\r\n正文 ${index + 1}，保留 CRLF 与行尾。\r\n`;
      const bytes = index === 1 ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, "utf8")]) : Buffer.from(text, "utf8");
      writeFileSync(fullPath(file.path), bytes);
      return bytes;
    });
    const targets: PropertyBatchTarget[] = files.map((file, index) => ({
      path: file.path,
      expected: {
        contentSha256: sha256Hex(originals[index]),
        metadataSha256: sha256Hex(metadataPrefix(originals[index].toString("utf8"))),
      },
    }));

    const write = repo.updateProperty.bind(repo);
    let calls = 0;
    vi.spyOn(repo, "updateProperty").mockImplementation(async (...args) => {
      calls += 1;
      await write(...args);
      if (calls === 3) throw new Error("注入：第3章真实写盘后失败");
    });

    const result = await repo.updatePropertiesAtomically(targets, "status", "final");
    expect(result.updated).toBe(0);
    expect(result.rollbackFailures).toEqual([]);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0].title).toBe("第3章");
    expect(result.failed[0].reason).toContain("注入：第3章真实写盘后失败");
    expect(result.failed[0].reason).toContain("恢复全部已尝试文件");
    files.forEach((file, index) => {
      const actual = readFileSync(fullPath(file.path));
      expect(actual.equals(originals[index]), `${file.path} 应逐字节一致`).toBe(true);
      expect(sha256Hex(actual)).toBe(sha256Hex(originals[index]));
    });
  });
});
