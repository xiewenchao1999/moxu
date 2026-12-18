// moxu v0.5.0 领域层微基准：覆盖 H1 扫描、H3 快照刷新、H5 派生数据缓存。
// 用法：npx vite-node tests/benchmarks/v050-domain-bench.mjs [输出 JSON 路径]
// 夹具默认读取 /tmp/moxu-v050/fixtures/vault-200 与 vault-500（由归档的 generate-fixture.mjs 生成）。
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { NovelRepository } from "../../src/vault/repository.ts";
import { parseFrontmatter } from "../../src/domain/frontmatter.ts";
import * as referenceIndexModule from "../../src/domain/reference-index.ts";
import * as changeSearchModule from "../../src/domain/change-search.ts";
import * as castMatrixModule from "../../src/domain/cast-matrix.ts";
import * as statsModule from "../../src/domain/stats.ts";
import * as threadBoardModule from "../../src/domain/thread-board.ts";
const searchChanges = changeSearchModule.searchChanges;
const buildCastMatrix = castMatrixModule.buildCastMatrix;
const projectStats = statsModule.projectStats;
const buildThreadBoard = threadBoardModule.buildThreadBoard;
import { proofreadChapters } from "../../src/domain/proofread.ts";
import { findUnlinkedMentions } from "../../src/domain/mentions.ts";

const FIXTURE_ROOT = "/tmp/moxu-v050/fixtures";
const OUTPUT = process.argv[2] ?? "/tmp/moxu-v050/bench-domain.json";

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

function summarize(samples, digits = 3) {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const pick = (q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
  const median = sorted.length % 2
    ? sorted[(sorted.length - 1) / 2]
    : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  return {
    n: samples.length,
    p50: Number(median.toFixed(digits)),
    p95: Number(pick(0.95).toFixed(digits)),
    min: Number(sorted[0].toFixed(digits)),
    max: Number(sorted.at(-1).toFixed(digits)),
  };
}

function timed(fn) {
  const start = performance.now();
  const value = fn();
  return { value, ms: performance.now() - start };
}

async function timedAsync(fn) {
  const start = performance.now();
  const value = await fn();
  return { value, ms: performance.now() - start };
}

function benchSync(fn, warmup = 1, reps = 5) {
  for (let i = 0; i < warmup; i += 1) fn();
  const samples = [];
  for (let i = 0; i < reps; i += 1) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  return summarize(samples);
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
  for (const file of files) {
    const raw = readFileSync(file.full, "utf8");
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
    read: async (file) => readFileSync(file.full, "utf8"),
    cachedRead: async (file) => readFileSync(file.full, "utf8"),
  };
  const metadataCache = {
    getFileCache: (file) => metadataCacheMap.get(file.path) ?? null,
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
  return { vault, metadataCache, files, byPath, byBasename, dir };
}

function fileSha(path) {
  const stat = statSync(path);
  return { mtime: stat.mtimeMs, size: stat.size, ctime: stat.ctimeMs };
}

async function measureFixture(chapters) {
  const vaultName = `vault-${chapters}`;
  const dir = join(FIXTURE_ROOT, vaultName);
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
  const repo = new NovelRepository({ vault: env.vault, metadataCache: env.metadataCache });
  const fixture = {
    chapters,
    markdownFiles: env.files.length,
    bytes: env.files.reduce((sum, file) => sum + file.stat.size, 0),
  };

  const snapshotMetrics = {};
  const cold = await benchAsync(() => repo.loadSnapshot(project, true, true), 1, 5);
  snapshotMetrics.coldFullMs = cold;
  const hot = await benchAsync(() => repo.loadSnapshot(project, true, false), 1, 5);
  snapshotMetrics.hotFullMs = hot;

  // 单章外部修改刷新（基线：全量热刷新；增量实现后另测单文件 API）。
  const chapterPath = `性能库/正文/${env.files.find((file) => file.path.startsWith("性能库/正文/") && file.path.endsWith(".md")).basename}.md`;
  const chapterFile = env.byPath.get(chapterPath);
  const originalRaw = readFileSync(chapterFile.full, "utf8");
  const originalStat = { ...chapterFile.stat };
  let modifyCounter = 0;
  const applyModify = () => {
    modifyCounter += 1;
    const marker = `补${modifyCounter}`;
    writeFileSync(chapterFile.full, originalRaw + marker, "utf8");
    const stat = fileSha(chapterFile.full);
    chapterFile.stat.mtime = stat.mtime;
    chapterFile.stat.size = stat.size;
    chapterFile.stat.ctime = stat.ctime;
  };
  const restore = () => {
    writeFileSync(chapterFile.full, originalRaw, "utf8");
    const stat = fileSha(chapterFile.full);
    chapterFile.stat.mtime = stat.mtime;
    chapterFile.stat.size = stat.size;
    chapterFile.stat.ctime = stat.ctime;
  };
  const baselineSingle = await benchAsync(async () => {
    applyModify();
    await repo.loadSnapshot(project, true, false);
  }, 1, 5);
  snapshotMetrics.singleFileModifyFullMs = baselineSingle;
  restore();
  await repo.loadSnapshot(project, true, true);
  await repo.loadSnapshot(project, true, false);

  // 增量 API（v0.5.0 实现后存在）
  if (typeof repo.refreshSnapshotFiles === "function") {
    const modes = [];
    const incremental = await benchAsync(async () => {
      applyModify();
      const result = await repo.refreshSnapshotFiles(project, [chapterPath]);
      modes.push({ mode: result.mode, refreshed: result.refreshedPaths?.length ?? 0, reused: result.reusedPaths ?? 0 });
    }, 1, 7);
    snapshotMetrics.singleFileModifyIncrementalMs = incremental;
    snapshotMetrics.incrementalModes = modes;
    snapshotMetrics.externalTotalP50Ms = Number((350 + incremental.p50).toFixed(3));
    snapshotMetrics.externalTotalP95Ms = Number((350 + incremental.p95).toFixed(3));
    restore();
    await repo.refreshSnapshotFiles(project, [chapterPath]);
  }

  // 清理后取一份干净快照供 H5 / H1 测量。
  restore();
  const cleanSnapshot = await repo.loadSnapshot(project, true, true);

  // H5：引用索引 / 变化检索 / 设定与作品派生数据。
  const resetReferenceCache = referenceIndexModule.resetReferenceIndexCache;
  const referenceColdSamples = [];
  for (let i = 0; i < 3; i += 1) {
    if (typeof resetReferenceCache === "function") resetReferenceCache();
    referenceColdSamples.push(timed(() => referenceIndexModule.buildReferenceIndexFromSnapshot(cleanSnapshot)).ms);
  }
  const referenceWarm = benchSync(() => referenceIndexModule.buildReferenceIndexFromSnapshot(cleanSnapshot), 1, 7);
  const oneChangedSnapshot = {
    ...cleanSnapshot,
    chapters: cleanSnapshot.chapters.map((chapter, index) =>
      index === 0 ? { ...chapter, body: `${chapter.body}\n补记。`, contentSha256: undefined, bodySha256: undefined } : chapter),
  };
  const referenceAfterOneChange = benchSync(
    () => referenceIndexModule.buildReferenceIndexFromSnapshot(oneChangedSnapshot),
    1, 5,
  );
  const cleanIndex = referenceIndexModule.buildReferenceIndexFromSnapshot(cleanSnapshot);
  const entityPath = (cleanSnapshot.entities.find((entity) => entity.path.endsWith("/人物001.md")) ?? cleanSnapshot.entities[0])?.path ?? "";
  const referenceOpen = benchSync(() => cleanIndex.entriesFor(entityPath), 2, 7);
  const referenceAll = benchSync(() => cleanIndex.allEntries(), 1, 5);

  const searchQueries = ["旧册", "变化", "人物01", "结果", "证据 结果", "她继续等待"];
  const resetSearch = typeof changeSearchModule.resetChangeSearchCache === "function"
    ? changeSearchModule.resetChangeSearchCache
    : undefined;
  const searchStats = typeof changeSearchModule.changeSearchCacheStats === "function"
    ? changeSearchModule.changeSearchCacheStats
    : () => undefined;
  if (resetSearch) resetSearch();
  const searchColdStart = performance.now();
  searchChanges(cleanSnapshot.changes, cleanSnapshot.chapters, cleanSnapshot.entities, { query: "结果" });
  const searchCold = { ms: round(performance.now() - searchColdStart), stats: searchStats() };
  const searchWarmSamples = [];
  for (const query of searchQueries) {
    const result = timed(() => searchChanges(cleanSnapshot.changes, cleanSnapshot.chapters, cleanSnapshot.entities, { query }));
    searchWarmSamples.push(result.ms);
  }
  const searchWarm2 = [];
  for (const query of searchQueries) {
    const result = timed(() => searchChanges(cleanSnapshot.changes, cleanSnapshot.chapters, cleanSnapshot.entities, { query }));
    searchWarm2.push(result.ms);
  }
  const searchAfterOneChangeSamples = [];
  let searchAfterOneChangeStats;
  const oneChangedChanges = cleanSnapshot.changes.map((change, index) =>
    index === 0 ? { ...change, choice: `${change.choice ?? ""}新增词`, contentSha256: undefined } : change);
  for (let rep = 0; rep < 3; rep += 1) {
    if (resetSearch) resetSearch();
    searchChanges(cleanSnapshot.changes, cleanSnapshot.chapters, cleanSnapshot.entities, { query: "新增词" });
    const before = searchStats();
    const started = performance.now();
    searchChanges(oneChangedChanges, cleanSnapshot.chapters, cleanSnapshot.entities, { query: "新增词" });
    searchAfterOneChangeSamples.push(performance.now() - started);
    const after = searchStats();
    if (before && after) {
      searchAfterOneChangeStats = {
        rebuilt: after.rebuiltEntries - before.rebuiltEntries,
        reused: after.reusedEntries - before.reusedEntries,
      };
    }
  }

  const characters = cleanSnapshot.entities.filter((entity) => entity.kind === "character");
  const stats = benchSync(() => projectStats(cleanSnapshot.chapters, characters, cleanSnapshot.arcs, "mixed"), 1, 5);
  const cast = benchSync(() => buildCastMatrix(cleanSnapshot.chapters, characters, cleanSnapshot.arcs), 1, 5);
  const board = benchSync(() => buildThreadBoard(cleanSnapshot.threads, cleanSnapshot.chapters, "2026-12-18", "all"), 1, 5);

  const statsAfterOneChangeSamples = [];
  const castAfterOneChangeSamples = [];
  const oneChangedStatsChapters = cleanSnapshot.chapters.map((chapter, index) =>
    index === 0 ? { ...chapter, body: `${chapter.body}\n补记。`, contentSha256: undefined, bodySha256: undefined } : chapter);
  const oneChangedCastChapters = cleanSnapshot.chapters.map((chapter, index) =>
    index === 0 ? { ...chapter, characters: [...chapter.characters, characters[1]?.path ?? characters[0].path] } : chapter);
  for (let rep = 0; rep < 3; rep += 1) {
    if (typeof statsModule.clearProjectStatsCache === "function") statsModule.clearProjectStatsCache();
    projectStats(cleanSnapshot.chapters, characters, cleanSnapshot.arcs, "mixed");
    const statsStart = performance.now();
    projectStats(oneChangedStatsChapters, characters, cleanSnapshot.arcs, "mixed");
    statsAfterOneChangeSamples.push(performance.now() - statsStart);

    if (typeof castMatrixModule.clearCastMatrixCache === "function") castMatrixModule.clearCastMatrixCache();
    buildCastMatrix(cleanSnapshot.chapters, characters, cleanSnapshot.arcs);
    const castStart = performance.now();
    buildCastMatrix(oneChangedCastChapters, characters, cleanSnapshot.arcs);
    castAfterOneChangeSamples.push(performance.now() - castStart);
  }

  const h5 = {
    referenceIndexColdMs: summarize(referenceColdSamples),
    referenceIndexWarmMs: referenceWarm,
    referenceIndexAfterOneChangeMs: referenceAfterOneChange,
    referenceEntriesOpenMs: referenceOpen,
    referenceAllEntriesMs: referenceAll,
    searchFirstCallMs: searchCold,
    searchQueriesMs: summarize(searchWarmSamples),
    searchQueriesSecondRoundMs: summarize(searchWarm2),
    searchAfterOneChangeMs: summarize(searchAfterOneChangeSamples),
    searchAfterOneChangeStats,
    projectStatsMs: stats,
    projectStatsAfterOneChangeMs: summarize(statsAfterOneChangeSamples),
    castMatrixMs: cast,
    castMatrixAfterOneChangeMs: summarize(castAfterOneChangeSamples),
    threadBoardMs: board,
    counts: {
      chapters: cleanSnapshot.chapters.length,
      entities: cleanSnapshot.entities.length,
      changes: cleanSnapshot.changes.length,
      threads: cleanSnapshot.threads.length,
      entityEntries: cleanIndex.entriesFor(entityPath).length,
    },
  };

  // H1：领域纯计算与批次接口。
  const proofreadSources = cleanSnapshot.chapters.map((chapter) => ({
    path: chapter.path, title: chapter.title, body: chapter.body,
  }));
  const mentionEntities = cleanSnapshot.entities.map((entity) => ({
    path: entity.path, title: entity.title, aliases: entity.aliases, kind: entity.kind,
  }));
  const proofreadFull = benchSync(() => proofreadChapters(proofreadSources), 1, 3);
  const mentionsFull = benchSync(() => findUnlinkedMentions(proofreadSources, mentionEntities), 1, 3);
  const h1 = { proofreadFullMs: proofreadFull, mentionsFullMs: mentionsFull, batch: null };

  const scanBatchPath = resolve(process.cwd(), "src/domain/scan-batch.ts");
  if (existsSync(scanBatchPath)) {
    const scanBatch = await import(/* @vite-ignore */ scanBatchPath);
    if (typeof scanBatch.createProofreadBatchScanner === "function") {
      const proofreadTotal = [];
      const proofreadBatchP50 = [];
      let proofreadItems = 0;
      for (let rep = 0; rep < 3; rep += 1) {
        const scanner = scanBatch.createProofreadBatchScanner(proofreadSources, { maxChapters: 8 });
        const start = performance.now();
        const batchTimes = [];
        while (scanner.done === false) {
          const batchStart = performance.now();
          const batch = scanner.nextBatch();
          batchTimes.push(performance.now() - batchStart);
          if (!batch.processedChapterPaths.length) break;
        }
        proofreadTotal.push(performance.now() - start);
        proofreadBatchP50.push(batchTimes.length ? [...batchTimes].sort((a, b) => a - b)[Math.floor(batchTimes.length / 2)] : 0);
        proofreadItems = scanner.items.length;
      }
      const resumeSamples = [];
      const half = Math.max(1, Math.floor(proofreadSources.length / 2));
      for (let rep = 0; rep < 3; rep += 1) {
        const scanner = scanBatch.createProofreadBatchScanner(proofreadSources, { maxChapters: half, maxDurationMs: 100000 });
        const first = scanner.nextBatch();
        const cursor = first.nextCursor;
        const start = performance.now();
        const resumed = scanBatch.createProofreadBatchScanner(proofreadSources, { maxChapters: 8, maxDurationMs: 100000, after: cursor });
        while (!resumed.done) resumed.nextBatch();
        resumeSamples.push(performance.now() - start);
      }
      const mentionsTotal = [];
      const mentionsBatchP50 = [];
      let mentionGroups = 0;
      for (let rep = 0; rep < 3; rep += 1) {
        const scanner = scanBatch.createMentionBatchScanner(proofreadSources, mentionEntities, { maxChapters: 8 });
        const start = performance.now();
        const batchTimes = [];
        while (scanner.done === false) {
          const batchStart = performance.now();
          const batch = scanner.nextBatch();
          batchTimes.push(performance.now() - batchStart);
          if (!batch.processedChapterPaths.length) break;
        }
        mentionsTotal.push(performance.now() - start);
        mentionsBatchP50.push(batchTimes.length ? [...batchTimes].sort((a, b) => a - b)[Math.floor(batchTimes.length / 2)] : 0);
        mentionGroups = scanner.groups.length;
      }
      const mentionResumeSamples = [];
      const mentionHalf = Math.max(1, Math.floor(proofreadSources.length / 2));
      for (let rep = 0; rep < 3; rep += 1) {
        const scanner = scanBatch.createMentionBatchScanner(proofreadSources, mentionEntities, { maxChapters: mentionHalf, maxDurationMs: 100000 });
        const first = scanner.nextBatch();
        const cursor = first.nextCursor;
        const start = performance.now();
        const resumed = scanBatch.createMentionBatchScanner(proofreadSources, mentionEntities, { maxChapters: 8, maxDurationMs: 100000, after: cursor, initialGroups: scanner.groups });
        while (!resumed.done) resumed.nextBatch();
        mentionResumeSamples.push(performance.now() - start);
      }
      h1.batch = {
        proofreadBatchedTotalMs: summarize(proofreadTotal),
        proofreadBatchMs: summarize(proofreadBatchP50),
        proofreadResumeRemainingMs: summarize(resumeSamples),
        proofreadItems,
        mentionsBatchedTotalMs: summarize(mentionsTotal),
        mentionsBatchMs: summarize(mentionsBatchP50),
        mentionsResumeRemainingMs: summarize(mentionResumeSamples),
        mentionGroups,
      };
    }
  }

  return { fixture, snapshot: snapshotMetrics, h5, h1 };
}


const result = {
  at: new Date().toISOString(),
  node: process.version,
  fixtures: {},
};
for (const chapters of [200, 500]) {
  result.fixtures[`vault-${chapters}`] = await measureFixture(chapters);
}
mkdirSync(dirname(OUTPUT), { recursive: true });
writeFileSync(OUTPUT, `${JSON.stringify(result, null, 2)}\n`, "utf8");
console.log(JSON.stringify(result, null, 2));
