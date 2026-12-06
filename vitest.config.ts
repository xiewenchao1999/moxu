import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { obsidian: new URL("./tests/_obsidian-stub.ts", import.meta.url).pathname },
  },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    coverage: { reporter: ["text", "json-summary"] },
  },
});
