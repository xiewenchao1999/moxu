import { describe, expect, it, vi } from "vitest";
import { SensitiveWordStore } from "../src/vault/sensitive-store";

function storeWith(read: (file: unknown) => Promise<string>, files: Record<string, unknown>) {
  const app = {
    vault: {
      getFileByPath: (path: string) => files[path] ?? null,
      read,
    },
  } as never;
  return new SensitiveWordStore(app);
}

describe("FR-24 敏感词表只读适配", () => {
  it("读取用户指定的 vault 文本文件并解析词表", async () => {
    const file = { path: "素材/敏感词.txt" };
    const store = storeWith(async () => "# 注释\n血红\n灯\n", { "素材/敏感词.txt": file });
    const result = await store.load("素材/敏感词.txt");
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.list.words).toEqual(["血红", "灯"]);
    expect(result.text).toContain("血红");
  });

  it("路径非法时返回引导状态，不访问文件", async () => {
    const read = vi.fn(async () => "");
    const store = storeWith(read, {});
    const result = await store.load("_moxu/敏感词.txt");
    expect(result.status).toBe("invalid-path");
    expect(read).not.toHaveBeenCalled();
  });

  it("文件被移动或删除时返回 missing", async () => {
    const store = storeWith(async () => "", {});
    const result = await store.load("素材/已删除.txt");
    expect(result.status).toBe("missing");
    if (result.status === "missing") expect(result.message).toContain("找不到词表文件");
  });

  it("读取失败时返回 read-error，不抛出", async () => {
    const store = storeWith(async () => {
      throw new Error("权限不足");
    }, { "素材/敏感词.txt": { path: "素材/敏感词.txt" } });
    const result = await store.load("素材/敏感词.txt");
    expect(result.status).toBe("read-error");
    if (result.status === "read-error") expect(result.message).toContain("权限不足");
  });
});
