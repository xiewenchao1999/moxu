import { performance } from "node:perf_hooks";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

/**
 * Third-party reproducible CPU baseline for the content-cache primitive and
 * hash alternatives. This does not claim Obsidian UI timings; the in-app
 * measurement procedure is documented in VALIDATION.md.
 */
const raw = "---\ntype: chapter\norder: 10\n---\n\n她在灯塔下等了很久。".repeat(400);
const rounds = Number(process.argv[2] ?? 9);
function measure(label, fn) {
  fn();
  const samples = [];
  for (let i = 0; i < rounds; i++) {
    const start = performance.now(); fn(); samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return { label, p50: Number(samples[Math.floor(samples.length * 0.5)].toFixed(2)), p95: Number(samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.95))].toFixed(2)), max: Number(samples.at(-1).toFixed(2)) };
}
const out = [
  measure("node-sha256", () => createHash("sha256").update(raw, "utf8").digest("hex")),
  measure("string-equality-cache-key", () => raw === raw),
  measure("readFileSync-reference", () => readFileSync(new URL("../../package.json", import.meta.url), "utf8").length),
];
console.log(JSON.stringify({ node: process.version, rounds, bytes: Buffer.byteLength(raw), results: out }, null, 2));
