import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const rootMain = fileURLToPath(new URL("./main", import.meta.url));

export default defineConfig({
  resolve: {
    alias: { obsidian: new URL("./tests/_obsidian-stub.ts", import.meta.url).pathname },
  },
  plugins: [{
    name: "moxu-test-entry-source",
    enforce: "pre",
    resolveId(source, importer) {
      if (source === "../main" && importer?.includes("/tests/")) return rootMain + ".ts";
      return null;
    },
  }],
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    coverage: { reporter: ["text", "json-summary"] },
  },
});
