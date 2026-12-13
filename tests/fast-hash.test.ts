import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { configureAsyncSha256, resetAsyncSha256ForTests, sha256HexAsync } from "../src/knowledge/fast-hash";
import { sha256Hex } from "../src/knowledge/sha256";

vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return { ...actual, createHash: vi.fn(actual.createHash) };
});

afterEach(() => {
  resetAsyncSha256ForTests();
  vi.mocked(createHash).mockClear();
});

describe("sha256HexAsync", () => {
  it("uses Node crypto by default for strings and bytes", async () => {
    expect(await sha256HexAsync("正文")).toBe(sha256Hex("正文"));
    expect(await sha256HexAsync(new TextEncoder().encode("正文"))).toBe(sha256Hex("正文"));
    expect(createHash).toHaveBeenCalledTimes(3);
    expect(createHash).toHaveBeenCalledWith("sha256");
  });

  it("uses a matching platform implementation and returns the same digest", async () => {
    const impl = vi.fn(async (input: string | Uint8Array) => {
      const raw = typeof input === "string" ? input : new TextDecoder().decode(input);
      return sha256Hex(raw);
    });
    configureAsyncSha256(impl);
    expect(await sha256HexAsync("正文")).toBe(sha256Hex("正文"));
    expect(impl).toHaveBeenCalledWith("moxu-sha256-probe");
    expect(await sha256HexAsync("再次")).toBe(sha256Hex("再次"));
  });

  it("falls back when the platform digest disagrees with the audited implementation", async () => {
    configureAsyncSha256(async () => "0".repeat(64));
    expect(await sha256HexAsync("正文")).toBe(sha256Hex("正文"));
  });

  it("falls back per call when the platform implementation rejects", async () => {
    let fail = false;
    configureAsyncSha256(async (input) => {
      if (input === "moxu-sha256-probe") return sha256Hex("moxu-sha256-probe");
      if (fail) throw new Error("subtle unavailable");
      return sha256Hex(typeof input === "string" ? input : new TextDecoder().decode(input));
    });
    expect(await sha256HexAsync("正文")).toBe(sha256Hex("正文"));
    fail = true;
    expect(await sha256HexAsync("正文")).toBe(sha256Hex("正文"));
  });
});
