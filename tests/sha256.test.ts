import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "../src/knowledge/sha256";

describe("dependency-free sha256", () => {
  it.each(["", "abc", "中文内容", "a".repeat(1000), "x".repeat(65536)])("matches node:crypto for %j", (input) => {
    expect(sha256Hex(input)).toBe(createHash("sha256").update(input, "utf8").digest("hex"));
  });
});
