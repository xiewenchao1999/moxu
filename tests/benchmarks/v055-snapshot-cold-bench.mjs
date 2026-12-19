// moxu v0.5.5 领域层冷读基准：Node 伪 vault（内存原文 / 串行读取模拟）与边界场景。
// 用法：npx vite-node --config vitest.config.ts tests/benchmarks/v055-snapshot-cold-bench.mjs [输出 JSON 路径]
// 夹具默认读取 /tmp/moxu-v050/fixtures/vault-200 与 vault-500（归档 generate-fixture.mjs 生成）。
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { performance } from "node:perf_hooks";
import { NovelRepository } from "../../src/vault/repository.ts";
import { parseFrontmatter } from "../../src/domain/frontmatter.ts";
import { hashReviewBody } from "../../src/domain/review-fingerprint.ts";
import { sha256Hex } from "../../src/knowledge/sha256.ts";

const FIXTURE_ROOT = process.env.MOXU_FIXTURE_ROOT ?? "/tmp/moxu-v050/fixtures";
const OUTPUT = process.argv[2] ?? "/tmp/moxu-v050/v055-snapshot-cold-bench.json";
const PROJECT = {
  path: "性能库/性能库.md",
  folder: "性能库",
  title: "性能库",
  chapterFolder: "性能库/正文",
  dailyGoal: 1000,
};

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.name.endsWith(".md")) out.push(full);
  }
  return out.sort();
}

function round(value) {
  return Number(value.toFixed(3));
}

function summarize(samples) {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const pick = (q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
  const median = sorted.length % 2
    ? sorted[(sorted.length - 1) / 2]
    : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  return {
    n: samples.length,
    p50: round(median),
    p95: round(pick(0.95)),
    min: round(sorted[0]),
    max: round(sorted.at(-1)),
    samples: samples.map(round),
  };
}

async function benchAsync(fn, warmup = 1, reps = 5) {
  for (let i = 0; i < warmup; i += 1) await fn();
  const samples = [];
  for (let i = 0; i < reps; i += 1) {
    const start = performance.now();
    await fn();
    samples.push(performance.now() - start);
  }
  return summarize(samples);
}

function linkTarget(raw) {
  return raw.split("|")[0].split("#")[0].trim().replace(/\.md$/i, "");
}

/**
 * mode:
 * - "memory"：cachedRead 直接返回内存原文（v0.5.2 基准口径，读等待接近 0）
 * - "serialized"：cachedRead/read 经过串行队列模拟 Obsidian 冷进程逐文件 IPC 等待，
 *   同时提供 adapter.getFullPath 指向真实夹具磁盘（v0.5.5 直读路径可绕开队列）。
 */
function buildVault(dir, mode) {
  const absoluteFiles = walk(dir);
  const files = absoluteFiles.map((full) => {
    const rel = relative(dir, full).replace(/\\/g, "/");
    const stat = statSync(full);
    return {
      path: rel,
      basename: rel.split("/").pop().replace(/\.md$/i, ""),
      stat: { mtime: stat.mtimeMs, size: stat.size, ctime: stat.ctimeMs },
      full,
    };
  });
  const byPath = new Map(files.map((file) => [file.path, file]));
  const byBasename = new Map();
  for (const file of files) {
    const list = byBasename.get(file.basename) ?? [];
    list.push(file.path);
    byBasename.set(file.basename, list);
  }
  const rawByPath = new Map();
  const metadataCacheMap = new Map();
  for (const file of files) {
    const raw = readFileSync(file.full, "utf8");
    rawByPath.set(file.path, raw);
    let frontmatter = {};
    try { frontmatter = parseFrontmatter(raw) ?? {}; } catch { frontmatter = {}; }
    const links = [];
    const body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
    for (const match of body.matchAll(/(?<!!)\[\[([^\]]+)\]\]/g)) {
      const target = match[1];
      links.push({ link: linkTarget(target), original: `[[${match[1]}]]`, displayText: target.split("|")[1] ?? linkTarget(target) });
    }
    metadataCacheMap.set(file.path, { frontmatter, links });
  }
  let queue = Promise.resolve();
  const serialized = (fn) => new Promise((resolve, reject) => {
    queue = queue.then(async () => {
      await new Promise((next) => setTimeout(next, 0));
      try { resolve(fn()); } catch (error) { reject(error); }
    });
  });
  const vault = {
    getMarkdownFiles: () => files,
    getFileByPath: (path) => byPath.get(path),
    read: mode === "serialized"
      ? (file) => serialized(() => rawByPath.get(file.path) ?? "")
      : async (file) => readFileSync(file.full, "utf8"),
    cachedRead: mode === "serialized"
      ? (file) => serialized(() => rawByPath.get(file.path) ?? "")
      : async (file) => rawByPath.get(file.path) ?? "",
    ...(mode === "serialized"
      ? { adapter: { getFullPath: (path) => join(dir, ...path.split("/")) } }
      : {}),
  };
  const metadataCache = {
    getFileCache: (file) => (file ? metadataCacheMap.get(file.path) ?? null : null),
    getFirstLinkpathDest: (link, sourcePath) => {
      const target = linkTarget(link);
      if (!target) return undefined;
      if (target.includes("/")) {
        const candidates = [target, target.endsWith(".md") ? target : `${target}.md`];
        if (sourcePath && !target.startsWith("/")) {
          const parent = sourcePath.split("/").slice(0, -1).join("/");
          if (parent) candidates.push(`${parent}/${target}`, `${parent}/${target}.md`);
        }
        for (const candidate of candidates) if (byPath.has(candidate)) return { path: candidate };
        return undefined;
      }
      const matches = byBasename.get(target) ?? [];
      return matches.length ? { path: matches[0] } : undefined;
    },
  };
  return { vault, metadataCache, files, byPath, dir, rawByPath };
}

async function measureFixture(chapters) {
  const dir = join(FIXTURE_ROOT, `vault-${chapters}`);
  if (!existsSync(dir)) throw new Error(`missing fixture ${dir}; run generate-fixture.mjs first`);
  const project = { ...PROJECT, wordTarget: chapters * 3000 };
  const result = { fixture: { chapters, markdownFiles: walk(dir).length }, modes: {} };

  for (const mode of ["memory", "serialized"]) {
    const env = buildVault(dir, mode);
    const createRepo = () => new NovelRepository({ vault: env.vault, metadataCache: env.metadataCache });

    // 冷启动首读：每次新建仓库（内存缓存冷）。
    const coldSamples = [];
    let lastSnapshot = null;
    for (let i = 0; i < (mode === "serialized" ? 3 : 5); i += 1) {
      const repo = createRepo();
      const start = performance.now();
      lastSnapshot = await repo.loadSnapshot(project, true, false);
      coldSamples.push(performance.now() - start);
    }
    const coldInitialCached = summarize(coldSamples);

    // 重复运行：每次新建仓库冷读 3 次，再对同一仓库测 5 次热全量。
    const repeatCold = [];
    for (let i = 0; i < 3; i += 1) {
      const repo = createRepo();
      const start = performance.now();
      await repo.loadSnapshot(project, true, false);
      repeatCold.push(performance.now() - start);
    }
    const hotSamples = [];
    const hotRepo = createRepo();
    await hotRepo.loadSnapshot(project, true, false);
    for (let i = 0; i < 5; i += 1) {
      const start = performance.now();
      await hotRepo.loadSnapshot(project, true, false);
      hotSamples.push(performance.now() - start);
    }
    const hotFull = summarize(hotSamples);

    // 冷全量：原文缓存热，freshReads=true 强制走完整构建路径。
    const coldFullRepo = createRepo();
    await coldFullRepo.loadSnapshot(project, true, true);
    const coldFull = await benchAsync(() => coldFullRepo.loadSnapshot(project, true, true), 1, 3);

    // 单文件增量：修改一章正文后 refreshSnapshotFiles。
    const chapterFile = env.files.find((file) => file.path.startsWith("性能库/正文/") && file.path.endsWith(".md"));
    const originalRaw = readFileSync(chapterFile.full, "utf8");
    const originalStat = { ...chapterFile.stat };
    const incrementalSamples = [];
    const incrementalModes = [];
    const repo = createRepo();
    await repo.loadSnapshot(project, true, true);
    for (let i = 0; i < 5; i += 1) {
      const next = `${originalRaw}\n补${i + 1}`;
      writeFileSync(chapterFile.full, next, "utf8");
      env.rawByPath.set(chapterFile.path, next);
      const stat = statSync(chapterFile.full);
      chapterFile.stat.mtime = stat.mtimeMs;
      chapterFile.stat.size = stat.size;
      chapterFile.stat.ctime = stat.ctimeMs;
      const start = performance.now();
      const refresh = await repo.refreshSnapshotFiles(project, [chapterFile.path]);
      incrementalSamples.push(performance.now() - start);
      incrementalModes.push({ mode: refresh.mode, refreshed: refresh.refreshedPaths.length, reused: refresh.reusedPaths });
    }
    writeFileSync(chapterFile.full, originalRaw, "utf8");
    env.rawByPath.set(chapterFile.path, originalRaw);
    chapterFile.stat.mtime = originalStat.mtime;
    chapterFile.stat.size = originalStat.size;
    chapterFile.stat.ctime = originalStat.ctime;
    await repo.loadSnapshot(project, true, true);

    result.modes[mode] = {
      coldInitialCached,
      repeatCold: summarize(repeatCold),
      hotFull,
      coldFull,
      incremental: summarize(incrementalSamples),
      incrementalModes,
      counts: {
        chapters: lastSnapshot.chapters.length,
        entities: lastSnapshot.entities.length,
        changes: lastSnapshot.changes.length,
        threads: lastSnapshot.threads.length,
        arcs: lastSnapshot.arcs.length,
        invalid: lastSnapshot.invalid.length,
      },
    };
  }
  return result;
}

async function measureEdgeCases() {
  const files = new Map();
  let tick = 1;
  const add = (path, raw, options = {}) => {
    files.set(path, {
      path,
      basename: path.split("/").pop().replace(/\.md$/i, ""),
      raw,
      stat: { mtime: tick++, size: raw.length, ctime: 10 },
      ...options,
    });
  };
  add("书/正文/空.md", "");
  add("书/正文/无属性.md", "没有属性区的正文，引用 [[林澈]]。\n");
  add("书/正文/坏YAML.md", "---\ntype: chapter\nsummary: [broken\n---\n坏正文\n");
  add("书/正文/不可读.md", "---\ntype: chapter\n---\n读不到\n", { unreadable: true });
  add("书/人物/林澈.md", "---\ntype: character\ntitle: 林澈\n---\n");
  const vault = {
    getMarkdownFiles: () => [...files.values()],
    getFileByPath: (path) => files.get(path),
    read: async (file) => {
      if (file.unreadable) throw new Error("permission denied");
      return file.raw;
    },
    cachedRead: async (file) => {
      if (file.unreadable) throw new Error("permission denied");
      return file.raw;
    },
  };
  const metadataCache = {
    getFileCache: (file) => {
      if (!file) return null;
      let frontmatter = {};
      try { frontmatter = parseFrontmatter(file.raw) ?? {}; } catch { frontmatter = {}; }
      return { frontmatter, links: [] };
    },
    getFirstLinkpathDest: () => undefined,
  };
  const project = { ...PROJECT, path: "书/书.md", folder: "书", title: "书", chapterFolder: "书/正文" };
  const repo = new NovelRepository({ vault, metadataCache });
  const snapshot = await repo.loadSnapshot(project, true, false);
  const pick = (path) => snapshot.chapters.find((chapter) => chapter.path === path);
  const empty = pick("书/正文/空.md");
  const noFm = pick("书/正文/无属性.md");
  const broken = pick("书/正文/坏YAML.md");
  const unreadable = pick("书/正文/不可读.md");
  return {
    counts: { chapters: snapshot.chapters.length, invalid: snapshot.invalid.length },
    empty: {
      body: empty.body,
      wordCount: empty.wordCount,
      contentSha256: empty.contentSha256,
      metadataSha256: empty.metadataSha256,
      bodySha256: empty.bodySha256,
    },
    noFrontmatter: {
      body: noFm.body,
      metadataSha256: noFm.metadataSha256,
      contentSha256: noFm.contentSha256,
      bodySha256: noFm.bodySha256,
      links: noFm.links,
    },
    malformedYaml: {
      parseError: broken.parseError,
      bodySha256: broken.bodySha256,
      contentSha256: broken.contentSha256,
      invalid: snapshot.invalid.some((issue) => issue.path === "书/正文/坏YAML.md"),
    },
    unreadable: {
      readError: unreadable.readError,
      body: unreadable.body,
      bodySha256: unreadable.bodySha256,
    },
    checks: {
      emptyHashMatches: empty.contentSha256 === sha256Hex("")
        && empty.metadataSha256 === sha256Hex("")
        && empty.bodySha256 === `sha256:${sha256Hex("")}`,
      noFmMetadataMatches: noFm.metadataSha256 === sha256Hex(""),
      noFmBodyMatches: noFm.bodySha256 === hashReviewBody("没有属性区的正文，引用 [[林澈]]。\n"),
    },
  };
}

const result = {
  at: new Date().toISOString(),
  node: process.version,
  fixtureRoot: FIXTURE_ROOT,
  fixtures: {},
  edgeCases: null,
};
for (const chapters of [200, 500]) {
  result.fixtures[`vault-${chapters}`] = await measureFixture(chapters);
}
result.edgeCases = await measureEdgeCases();
mkdirSync(dirname(OUTPUT), { recursive: true });
writeFileSync(OUTPUT, `${JSON.stringify(result, null, 2)}\n`, "utf8");
console.log(JSON.stringify(result, null, 2));
