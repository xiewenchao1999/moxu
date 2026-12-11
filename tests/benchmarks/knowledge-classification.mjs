import { performance } from "node:perf_hooks";
import { Buffer } from "node:buffer";
import { analyzeKnowledge, defaultRules } from "../../src/knowledge/rules.ts";
import { defaultVocabulary } from "../../src/knowledge/vocabulary.ts";

const chapters = Number(process.argv[2] || 500);
if (!Number.isInteger(chapters) || chapters < 1 || chapters > 20000) {
  throw new Error("chapters must be an integer between 1 and 20000");
}

const files = [];
for (let i = 1; i <= chapters; i++) {
  const order = i * 10;
  const raw = `---\ntype: chapter\ntitle: 第${i}章\norder: ${order}\nstatus: draft\nsummary: 第${i}章实际摘要。\n---\n\n${"正文内容。".repeat(120)}`;
  files.push({
    path: `书/正文/第${String(i).padStart(4, "0")}章.md`,
    raw,
    sha256: String(i),
    size: Buffer.byteLength(raw, "utf8"),
    extension: "md",
    frontmatter: { type: "chapter", order, status: "draft" },
    links: [],
    mtime: i,
  });
}
for (let i = 0; i < 20; i++) {
  const raw = `---\ntype: character\ntitle: 人物${i}\n---\n\n设定内容`;
  files.push({
    path: `书/人物/人物${i}.md`,
    raw,
    sha256: `c${i}`,
    size: Buffer.byteLength(raw, "utf8"),
    extension: "md",
    frontmatter: { type: "character" },
    links: [],
  });
}

const options = {
  rules: defaultRules(),
  vocabulary: defaultVocabulary(),
  decisions: [],
  inboxDays: 7,
  now: new Date("2026-12-10T00:00:00Z"),
};
analyzeKnowledge(files, options);
const samples = [];
let result;
for (let i = 0; i < 9; i++) {
  const start = performance.now();
  result = analyzeKnowledge(files, options);
  samples.push(performance.now() - start);
}
const sorted = [...samples].sort((a, b) => a - b);
const round = (value) => Number(value.toFixed(2));
console.log(JSON.stringify({
  node: process.version,
  scope: "pure classification; no disk/YAML/metadataCache/UI",
  chapters,
  files: files.length,
  utf8Bytes: files.reduce((sum, file) => sum + file.size, 0),
  metrics: result.metrics,
  samplesMs: samples.map(round),
  medianMs: round(sorted[4]),
  minMs: round(sorted[0]),
  maxMs: round(sorted.at(-1)),
}));
