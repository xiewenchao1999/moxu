import esbuild from "esbuild";
import process from "node:process";

const production = process.argv.includes("production");

await esbuild.build({
  entryPoints: ["main.ts"],
  bundle: true,
  format: "cjs",
  target: "es2022",
  platform: "browser",
  outfile: "main.js",
  external: ["obsidian", "electron", "@codemirror/*", "node:crypto", "node:fs/promises"],
  minify: production,
  sourcemap: production ? false : "inline",
  treeShaking: true,
  logLevel: "info",
});
