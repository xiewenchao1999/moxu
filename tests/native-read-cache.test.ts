import { describe, expect, it } from "vitest";
import { RawContentCache } from "../src/domain/raw-content-cache";

describe("RawContentCache", () => {
  it("reuses only for exact raw equality, including equal-length replacements", () => {
    const cache = new RawContentCache<{ kind: string }>();
    cache.set("a.md", "---\ntype: material\n---\n正文A", { kind: "material" });
    expect(cache.get("a.md", "---\ntype: material\n---\n正文A")?.kind).toBe("material");
    expect(cache.get("a.md", "---\ntype: character\n---\n正文")).toBeUndefined();
  });

  it("deletes and retains only active paths", () => {
    const cache = new RawContentCache<string>();
    cache.set("a.md", "a", "A");
    cache.set("b.md", "b", "B");
    cache.retainOnly(new Set(["a.md"]));
    expect(cache.get("b.md", "b")).toBeUndefined();
    cache.delete("a.md");
    expect(cache.get("a.md", "a")).toBeUndefined();
  });
});
