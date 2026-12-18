// moxu v0.5.2 领域层快照读取/解析微基准（冷启动首读、热/冷全量、单文件增量）与分段剖面。
// 用法：npx vite-node --config vitest.config.ts tests/benchmarks/v052-snapshot-bench.mjs [输出 JSON 路径]
// 夹具默认读取 /tmp/moxu-v050/fixtures/vault-200 与 vault-500（由归档 generate-fixture.mjs 生成）。
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { performance } from "node:perf_hooks";
import { NovelRepository } from "../../src/vault/repository.ts";
import { parseFrontmatter, parseFrontmatterForRead, splitDocument, metadataPrefix } from "../../src/domain/frontmatter.ts";
import { countWords, extractWikilinks, manuscriptBody, maskNonProseExamples } from "../../src/domain/manuscript.ts";
import { reviewBodyFromRaw } from "../../src/domain/review-fingerprint.ts";
import { sha256Hex } from "../../src/knowledge/sha256.ts";

const FIXTURE_ROOT = process.env.MOXU_FIXTURE_ROOT ?? "/tmp/moxu-v050/fixtures";
const OUTPUT = process.argv[2] ?? "/tmp/moxu-v050/v052-snapshot-bench.json";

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

function buildVault(dir) {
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
  const metadataCacheMap = new Map();
  const rawByPath = new Map();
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
  const vault = {
    getMarkdownFiles: () => files,
    getFileByPath: (path) => byPath.get(path),
    // 模拟 Obsidian：read 走磁盘，cachedRead 走内存原文缓存。
    read: async (file) => readFileSync(file.full, "utf8"),
    cachedRead: async (file) => rawByPath.get(file.path) ?? "",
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
        for (const candidate of candidates) {
          if (byPath.has(candidate)) return { path: candidate };
        }
        return undefined;
      }
      const matches = byBasename.get(target) ?? [];
      return matches.length ? { path: matches[0] } : undefined;
    },
  };
  return { vault, metadataCache, files, byPath, byBasename, dir, metadataCacheMap, rawByPath };
}

// 对夹具各文件同步相位做一次剖面，用于归因解析/哈希/字数/链接提取成本。
function profileComponents(env) {
  const projectFolder = "性能库";
  const chapterPrefix = "性能库/正文/";
  const projectFile = "性能库/性能库.md";
  const projectFiles = env.files.filter((file) => file.path !== projectFile && (file.path.startsWith(`${projectFolder}/`) || file.path.startsWith(chapterPrefix)));
  const raws = projectFiles.map((file) => readFileSync(file.full, "utf8"));
  const chapters = projectFiles
    .map((file, index) => ({ file, raw: raws[index] }))
    .filter(({ file, raw }) => file.path.startsWith(chapterPrefix) || /^---\r?\n[\s\S]*?type:\s*chapter\b/.test(raw));
  const measure = (label, fn) => {
    // 预热 1 次 + 3 次取最小，降低 JIT 噪声。
    fn();
    const samples = [];
    for (let i = 0; i < 3; i += 1) {
      const start = performance.now();
      fn();
      samples.push(performance.now() - start);
    }
    return { label, ms: round(Math.min(...samples)), perChapterMs: chapters.length ? round(Math.min(...samples) / chapters.length) : 0 };
  };
  const component = [
    measure("readFileSync-all", () => { for (const file of projectFiles) readFileSync(file.full, "utf8"); }),
    measure("parseFrontmatterForRead-all", () => { for (const raw of raws) parseFrontmatterForRead(raw); }),
    measure("parseFrontmatter-all", () => { for (const raw of raws) parseFrontmatter(raw); }),
    measure("metadataPrefix-all", () => { for (const raw of raws) metadataPrefix(raw); }),
    measure("sha256Hex-content-all", () => { for (const raw of raws) sha256Hex(raw); }),
    measure("sha256Hex-chapter-body-all", () => { for (const { raw } of chapters) { try { sha256Hex(splitDocument(raw).body); } catch {} } }),
    measure("countWords-chapters", () => { for (const { raw } of chapters) countWords(raw); }),
    measure("manuscriptBody-chapters", () => { for (const { raw } of chapters) manuscriptBody(raw); }),
    measure("maskBodyLinks-chapters", () => { for (const { raw } of chapters) maskNonProseExamples(manuscriptBody(raw)); }),
    measure("extractWikilinks-all", () => { for (const raw of raws) extractWikilinks(raw); }),
    measure("reviewBodyFromRaw-chapters", () => { for (const { raw } of chapters) reviewBodyFromRaw(raw); }),
  ];
  return {
    projectFiles: projectFiles.length,
    chapterFiles: chapters.length,
    bytes: projectFiles.reduce((sum, file) => sum + file.stat.size, 0),
    components: component,
  };
}

async function measureFixture(chapters) {
  const dir = join(FIXTURE_ROOT, `vault-${chapters}`);
  if (!existsSync(dir)) throw new Error(`missing fixture ${dir}; run archive generate-fixture.mjs first`);
  const env = buildVault(dir);
  const project = {
    path: "性能库/性能库.md",
    folder: "性能库",
    title: "性能库",
    chapterFolder: "性能库/正文",
    dailyGoal: 1000,
    wordTarget: chapters * 3000,
  };
  const createRepo = () => new NovelRepository({ vault: env.vault, metadataCache: env.metadataCache });
  const fixture = {
    chapters,
    markdownFiles: env.files.length,
    bytes: env.files.reduce((sum, file) => sum + file.stat.size, 0),
  };

  // 初次冷读（无任何内存缓存），等价 H4 fresh 首次快照：initializeProjects 调用 loadSnapshot(false)。
  // 另测 freshReads=true 的冷首读用于对照（走 vault.read 磁盘读取）。
  const coldInitialCachedSamples = [];
  const coldInitialReadSamples = [];
  let lastColdSnapshot = null;
  {
    const firstRepo = createRepo();
    lastColdSnapshot = await firstRepo.loadSnapshot(project, true, false);
    for (let i = 0; i < 5; i += 1) {
      const repo = createRepo();
      const start = performance.now();
      await repo.loadSnapshot(project, true, false);
      coldInitialCachedSamples.push(performance.now() - start);
    }
    for (let i = 0; i < 5; i += 1) {
      const repo = createRepo();
      const start = performance.now();
      await repo.loadSnapshot(project, true, true);
      coldInitialReadSamples.push(performance.now() - start);
    }
  }
  const coldInitialCached = summarize(coldInitialCachedSamples);
  const coldInitialRead = summarize(coldInitialReadSamples);

  // H3 冷全量：同仓库已有原文缓存，freshReads=true 强制重新走 build 路径（不命中热快速路径）。
  const repo = createRepo();
  await repo.loadSnapshot(project, true, true);
  const coldFull = await benchAsync(() => repo.loadSnapshot(project, true, true), 1, 5);
  // H3 热全量：freshReads=false。
  const hotFull = await benchAsync(() => repo.loadSnapshot(project, true, false), 1, 5);

  // 单文件增量：修改一章正文后 refreshSnapshotFiles，统计主体耗时。
  const chapterFile = env.files.find((file) => file.path.startsWith("性能库/正文/") && file.path.endsWith(".md"));
  const originalRaw = readFileSync(chapterFile.full, "utf8");
  const originalStat = { ...chapterFile.stat };
  let modifyCounter = 0;
  const incrementalSamples = [];
  let incrementalModes = [];
  const applyModify = () => {
    modifyCounter += 1;
    const next = `${originalRaw}\n补${modifyCounter}`;
    writeFileSync(chapterFile.full, next, "utf8");
    env.rawByPath.set(chapterFile.path, next);
    const stat = statSync(chapterFile.full);
    chapterFile.stat.mtime = stat.mtimeMs;
    chapterFile.stat.size = stat.size;
    chapterFile.stat.ctime = stat.ctimeMs;
  };
  const restore = () => {
    writeFileSync(chapterFile.full, originalRaw, "utf8");
    env.rawByPath.set(chapterFile.path, originalRaw);
    chapterFile.stat.mtime = originalStat.mtime;
    chapterFile.stat.size = originalStat.size;
    chapterFile.stat.ctime = originalStat.ctime;
  };
  await repo.loadSnapshot(project, true, true);
  for (let i = 0; i < 7; i += 1) {
    applyModify();
    const start = performance.now();
    const result = await repo.refreshSnapshotFiles(project, [chapterFile.path]);
    incrementalSamples.push(performance.now() - start);
    incrementalModes.push({ mode: result.mode, refreshed: result.refreshedPaths.length, reused: result.reusedPaths });
  }
  const incremental = summarize(incrementalSamples);
  restore();
  await repo.loadSnapshot(project, true, true);

  // 热全量在无变化状态下的单次明细（用于拆分读取/检校/记录构建）。
  const repoProbe = createRepo();
  await repoProbe.loadSnapshot(project, true, true);
  let buildMs = 0;
  const proto = NovelRepository.prototype;
  const originalBuild = proto.buildSnapshotRecord;
  proto.buildSnapshotRecord = function patchedBuild(...args) {
    const start = performance.now();
    const value = originalBuild.apply(this, args);
    buildMs += performance.now() - start;
    return value;
  };
  let detail;
  try {
    buildMs = 0;
    let start = performance.now();
    await repoProbe.loadSnapshot(project, true, false);
    const hotMs = performance.now() - start;
    const hotBuildMs = buildMs;
    buildMs = 0;
    start = performance.now();
    await repoProbe.loadSnapshot(project, true, true);
    const coldMs = performance.now() - start;
    const coldBuildMs = buildMs;
    detail = {
      hotMs: round(hotMs),
      hotBuildRecordMs: round(hotBuildMs),
      coldMs: round(coldMs),
      coldBuildRecordMs: round(coldBuildMs),
    };
  } finally {
    proto.buildSnapshotRecord = originalBuild;
  }

  const componentProfile = profileComponents(env);
  // 冷首读的同步方法分项累计（定位剩余 CPU 归因）。
  const phaseProfile = (() => {
    const repo = createRepo();
    const proto2 = NovelRepository.prototype;
    const names = ["rebuildLinkNameIndex", "nativeLinksValue", "allVaultFilesValue", "computeSnapshotSignature", "buildSnapshotRecord"];
    const original = {};
    const totals = Object.fromEntries(names.map((name) => [name, 0]));
    for (const name of names) {
      original[name] = proto2[name];
      proto2[name] = function patched(...args) {
        const start = performance.now();
        const value = original[name].apply(this, args);
        totals[name] += performance.now() - start;
        return value;
      };
    }
    let totalMs = 0;
    return (async () => {
      try {
        const start = performance.now();
        await repo.loadSnapshot(project, true, false);
        totalMs = performance.now() - start;
      } finally {
        for (const name of names) proto2[name] = original[name];
      }
      return {
        totalMs: round(totalMs),
        ...Object.fromEntries(names.map((name) => [name, round(totals[name])])),
      };
    })();
  })();
  const resolvedPhaseProfile = await phaseProfile;
  return {
    fixture,
    snapshot: {
      coldInitialCached,
      coldInitialRead,
      coldFull,
      hotFull,
      incremental,
      incrementalModes,
      detail,
      phaseProfile: resolvedPhaseProfile,
    },
    componentProfile,
    counts: {
      chapters: lastColdSnapshot.chapters.length,
      entities: lastColdSnapshot.entities.length,
      changes: lastColdSnapshot.changes.length,
      threads: lastColdSnapshot.threads.length,
      arcs: lastColdSnapshot.arcs.length,
      invalid: lastColdSnapshot.invalid.length,
    },
  };
}

const result = {
  at: new Date().toISOString(),
  node: process.version,
  fixtureRoot: FIXTURE_ROOT,
  fixtures: {},
};
for (const chapters of [200, 500]) {
  result.fixtures[`vault-${chapters}`] = await measureFixture(chapters);
}
mkdirSync(dirname(OUTPUT), { recursive: true });
writeFileSync(OUTPUT, `${JSON.stringify(result, null, 2)}\n`, "utf8");
console.log(JSON.stringify(result, null, 2));
