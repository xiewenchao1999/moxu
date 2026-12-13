import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("frontmatter write boundary", () => {
  it("never delegates property writes to Obsidian processFrontMatter", () => {
    const source = readFileSync(new URL("../main.ts", import.meta.url), "utf8")
      + readFileSync(new URL("../src/vault/repository.ts", import.meta.url), "utf8")
      + readFileSync(new URL("../src/vault/knowledge-repository.ts", import.meta.url), "utf8")
      + readFileSync(new URL("../src/ui/property-modal.ts", import.meta.url), "utf8");
    expect(source).not.toContain("processFrontMatter(");
  });
});
