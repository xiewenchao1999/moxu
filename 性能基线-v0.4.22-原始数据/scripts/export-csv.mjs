// 将原始 JSON 展开为 CSV，便于复核与二次分析。
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
const OUT = "/tmp/moxu-perf/results/csv";
mkdirSync(OUT, { recursive: true });
const writeCsv = (name, header, rows) => {
  const esc = (v) => {
    if (v === undefined || v === null) return "";
    const s = typeof v === "object" ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  writeFileSync(`${OUT}/${name}`, header.join(",") + "\n" + rows.map((r) => header.map((h) => esc(r[h])).join(",")).join("\n") + "\n");
};
const vaults = ["vault-200", "vault-500"];
const load = (v, f) => JSON.parse(readFileSync(`/tmp/moxu-perf/results/${v}/${f}`, "utf8"));

// first-pages（全新实例首次渲染 5 次有效重复）
{
  const rows = [];
  for (const v of vaults) {
    const s = JSON.parse(readFileSync(`/tmp/moxu-perf/results/${v}/first-pages.json`, "utf8"));
    for (const r of s.raw) {
      rows.push({ vault: v, rep: r.rep, warmup: r.warmup, openMs: r.openMs, planMs: r.plan.paintMs, writeMs: r.pages.write?.paintMs, bibleMs: r.pages.bible?.paintMs, threadsMs: r.pages.threads?.paintMs, projectMs: r.pages.project?.paintMs });
    }
  }
  writeCsv("first-pages.csv", ["vault","rep","warmup","openMs","planMs","writeMs","bibleMs","threadsMs","projectMs"], rows);
}
// cold-start
{
  const rows = [];
  for (const v of vaults) {
    const cs = load(v, "cold-start.json");
    for (const r of cs.runs) {
      rows.push({
        vault: v, rep: r.rep, warmup: r.warmup, error: r.error || "",
        tTargetMs: r.tTargetMs,
        pluginLoadedMs: r.milestones?.tPluginMs,
        snapshotReadyMs: r.milestones?.tSnapshotMs,
        firstRenderMs: r.firstRender?.ms,
        firstRenderNodeMs: r.firstRender?.nodeMs,
        pageId: r.firstRender?.pageId,
        heapUsedBytes: r.heap?.usedSize,
        heapTotalBytes: r.heap?.totalSize,
        docNodes: r.pageStats?.docNodes,
        viewNodes: r.pageStats?.viewNodes,
        rssKb: r.processRssKb,
      });
    }
  }
  writeCsv("cold-start.csv", ["vault","rep","warmup","error","tTargetMs","pluginLoadedMs","snapshotReadyMs","firstRenderMs","firstRenderNodeMs","pageId","heapUsedBytes","heapTotalBytes","docNodes","viewNodes","rssKb"], rows);
}
// scenario1 pages
{
  const rows = [];
  for (const v of vaults) {
    const s = load(v, "scenario1.json");
    for (const [id, r] of Object.entries(s.pageSwitch.first)) {
      rows.push({ vault: v, page: id, phase: "first", rep: 0, paintMs: r.paintMs, handlerMs: r.handlerMs, viewNodes: r.viewNodes, textLen: r.textLen, panelId: r.panelId });
    }
    for (const [id, arr] of Object.entries(s.pageSwitch.raw.warm)) {
      arr.forEach((r, i) => rows.push({ vault: v, page: id, phase: "warm", rep: i + 1, paintMs: r.paintMs, handlerMs: r.handlerMs, viewNodes: r.viewNodes, textLen: r.textLen, panelId: r.panelId }));
    }
  }
  writeCsv("scenario1-pages.csv", ["vault","page","phase","rep","paintMs","handlerMs","viewNodes","textLen","panelId"], rows);
}
// scenario1 checks
{
  const rows = [];
  for (const v of vaults) {
    const s = load(v, "scenario1.json");
    s.checks.proofreadFull.samples.forEach((r, i) => rows.push({ vault: v, mode: "proofread", rep: i + 1, ok: r.ok, ms: r.ms, statusText: r.statusText, sections: r.sections, coverage: r.coverage }));
    s.checks.mentionsFull.samples.forEach((r, i) => rows.push({ vault: v, mode: "mentions", rep: i + 1, ok: r.ok, ms: r.ms, statusText: r.statusText, sections: r.sections, coverage: r.coverage }));
  }
  writeCsv("scenario1-checks.csv", ["vault","mode","rep","ok","ms","statusText","sections","coverage"], rows);
}
// scenario1 search + refs
{
  const rows = [];
  for (const v of vaults) {
    const s = load(v, "scenario1.json");
    s.changeSearch.samples.forEach((r, i) => rows.push({ vault: v, query: r.query, rep: i + 1, ok: r.ok, totalMs: r.totalMs, handlerMs: r.handlerMs, renderCount: r.renderCount, renderSumMs: r.renderSumMs, renderMs: r.renderMs }));
    s.references.coldIndex.samples.forEach((r, i) => rows.push({ vault: v, kind: "reference-cold-index", rep: i + 1, ok: r.ok, ms: r.ms, domMs: r.domMs, entity: r.entity, count: r.count }));
    s.references.warmCachedIndex.samples.forEach((r, i) => rows.push({ vault: v, kind: "reference-warm-index", rep: i + 1, ok: r.ok, ms: r.ms, domMs: r.domMs, entity: r.entity, count: r.count }));
  }
  writeCsv("scenario1-search-references.csv", ["vault","query","kind","rep","ok","totalMs","handlerMs","renderCount","renderSumMs","renderMs","ms","domMs","entity","count"], rows);
}
// scenario2 typing（JSON 保留每轮统计与总体排序样本；CSV 展开样本与轮次统计）
{
  const rows = [];
  const repRows = [];
  for (const v of vaults) {
    const s = load(v, "scenario2.json");
    for (const [metric, timing] of Object.entries({ keyToFrame: s.typing.overall, inputDelay: s.typing.inputDelay, inputToFrame: s.typing.inputToFrame })) {
      (timing.samples || []).forEach((ms, i) => rows.push({ vault: v, metric, index: i, ms }));
    }
    for (const rep of s.typing.reps) {
      repRows.push({ vault: v, rep: rep.rep, warmup: rep.warmup, n: rep.n, min: rep.timing.min, p50: rep.timing.p50, p95: rep.timing.p95, max: rep.timing.max });
    }
  }
  writeCsv("scenario2-typing-samples.csv", ["vault","metric","index","ms"], rows);
  writeCsv("scenario2-typing-reps.csv", ["vault","rep","warmup","n","min","p50","p95","max"], repRows);
}
// scenario2 autosave + external
{
  const rows = [];
  for (const v of vaults) {
    const s = load(v, "scenario2.json");
    for (const r of s.autosave.samples) rows.push({ vault: v, ...r });
  }
  writeCsv("scenario2-autosave.csv", ["vault","rep","sentinel","insertedChars","fileGrew","totalToDiskMs","lastInputAt","modifyEventAt","debounceToModifyMs","modifyToFsMs","refreshCount","refreshAfterModifyMs","refreshDurationMs","snapshotUpdated","dataJsonChangedAt","dataJsonLagFromLastInputMs","dataJsonLagFromModifyMs"], rows);
  const rows2 = [];
  for (const v of vaults) {
    const s = load(v, "scenario2.json");
    for (const r of s.externalModify.samples) rows2.push({ vault: v, ...r });
  }
  writeCsv("scenario2-external.csv", ["vault","rep","marker","writeAt","modifyEventMs","snapshotUpdatedMs","refreshAtMs","refreshDurationMs","refreshRender","snapshotWordCount","editorHasMarker","modifyEvents"], rows2);
}
// scenario3
{
  const domRows = [];
  const heapRows = [];
  for (const v of vaults) {
    const s = load(v, "scenario3.json");
    for (const [page, r] of Object.entries(s.pageDom)) domRows.push({ vault: v, page, docNodes: r.docNodes, viewNodes: r.viewNodes, panelId: r.panelId });
    for (const t of s.timeline) heapRows.push({ vault: v, label: t.label, cdpHeapUsed: t.cdpHeapUsed, cdpHeapTotal: t.cdpHeapTotal, docNodes: t.docNodes, viewNodes: t.viewNodes });
    s.heapDuringCycles.forEach((x) => heapRows.push({ vault: v, label: `page-cycle-${x.cycle}`, cdpHeapUsed: x.used, cdpHeapTotal: x.total }));
    s.heapDuringCycles2.forEach((x) => heapRows.push({ vault: v, label: `page-cycle2-${x.cycle}`, cdpHeapUsed: x.used, cdpHeapTotal: x.total }));
    s.heapReload.forEach((x) => heapRows.push({ vault: v, label: `reload-${x.i}`, cdpHeapUsed: x.used, cdpHeapTotal: x.total }));
  }
  writeCsv("scenario3-page-dom.csv", ["vault","page","docNodes","viewNodes","panelId"], domRows);
  writeCsv("scenario3-heap.csv", ["vault","label","cdpHeapUsed","cdpHeapTotal","docNodes","viewNodes"], heapRows);
}
// scenario4
{
  const rows = [];
  for (const v of vaults) {
    const s = load(v, "scenario4.json");
    for (const phase of ["early", "late", "overall"]) {
      rows.push({ vault: v, metric: "longTyping", phase, n: s.longTyping[phase].n, p50: s.longTyping[phase].p50, p95: s.longTyping[phase].p95, max: s.longTyping[phase].max });
    }
    for (const [page, ms] of Object.entries(s.afterLongEdit.pageSwitchBefore)) rows.push({ vault: v, metric: "pageSwitchBefore", phase: page, p50: ms });
    for (const [page, ms] of Object.entries(s.afterLongEdit.pageSwitchAfter)) rows.push({ vault: v, metric: "pageSwitchAfter", phase: page, p50: ms });
    rows.push({ vault: v, metric: "heap", phase: "baselineGc", p50: s.afterLongEdit.heapBaselineGcBytes });
    rows.push({ vault: v, metric: "heap", phase: "afterEditGc", p50: s.afterLongEdit.heapAfterGcBytes });
    rows.push({ vault: v, metric: "heapDelta", phase: "retained", p50: s.afterLongEdit.retainedDeltaBytes });
    rows.push({ vault: v, metric: "snapshotWarmAfter", phase: "p50", p50: s.afterLongEdit.snapshotWarmAfter.p50, p95: s.afterLongEdit.snapshotWarmAfter.p95 });
    rows.push({ vault: v, metric: "domNodes", phase: "before", p50: s.afterLongEdit.docNodesBefore });
    rows.push({ vault: v, metric: "domNodes", phase: "after", p50: s.afterLongEdit.docNodesAfter });
    rows.push({ vault: v, metric: "listeners", phase: "before", p50: s.afterLongEdit.docDomCountersBefore?.jsEventListeners });
    rows.push({ vault: v, metric: "listeners", phase: "after", p50: s.afterLongEdit.docDomCountersAfter?.jsEventListeners });
  }
  writeCsv("scenario4.csv", ["vault","metric","phase","n","p50","p95","max"], rows);
}
// 汇总表（所有关键指标 p50/p95）
{
  const rows = [];
  for (const v of vaults) {
    const s1 = load(v, "scenario1.json");
    const s2 = load(v, "scenario2.json");
    const cs = load(v, "cold-start.json");
    const add = (metric, timing, unit = "ms") => rows.push({ vault: v, metric, unit, n: timing?.n, min: timing?.min, p50: timing?.p50, p95: timing?.p95, max: timing?.max });
    add("pluginEnable.ready", s1.pluginEnableInSession.readyMs);
    add("snapshot.warm", s1.snapshotScan.warm.timing);
    add("snapshot.cold", s1.snapshotScan.cold.timing);
    add("knowledge.coldFull", s1.knowledgeScan.coldFull.timing);
    add("knowledge.warmReuse", s1.knowledgeScan.warmReuse.timing);
    add("knowledge.warmReclassify", s1.knowledgeScan.warmReclassify.timing);
    for (const id of ["write", "plan", "bible", "threads", "project"]) {
      add(`page.first.${id}.paint`, { n: 1, min: s1.pageSwitch.first[id].paintMs, p50: s1.pageSwitch.first[id].paintMs, p95: s1.pageSwitch.first[id].paintMs, max: s1.pageSwitch.first[id].paintMs });
      add(`page.warm.${id}.paint`, s1.pageSwitch.warm[id].timing);
      add(`page.warm.${id}.handler`, s1.pageSwitch.warm[id].handler);
    }
    const fp = JSON.parse(readFileSync(`/tmp/moxu-perf/results/${v}/first-pages.json`, "utf8"));
    for (const [page, timing] of Object.entries(fp.perPage)) add(`page.firstNewView.${page}.paint`, timing);
    add("checks.proofreadFull", s1.checks.proofreadFull.timing, "ms");
    add("checks.mentionsFull", s1.checks.mentionsFull.timing, "ms");
    add("references.coldIndex.domMs", { n: s1.references.coldIndex.samples.length, p50: s1.references.coldIndex.samples.map((x) => x.domMs).filter((x) => typeof x === "number").sort((a, b) => a - b)[Math.floor(s1.references.coldIndex.samples.length / 2)], p95: Math.max(...s1.references.coldIndex.samples.map((x) => x.domMs ?? 0)), min: Math.min(...s1.references.coldIndex.samples.map((x) => x.domMs ?? 999)), max: Math.max(...s1.references.coldIndex.samples.map((x) => x.domMs ?? 0)) });
    add("references.coldIndex.paintProxy", s1.references.coldIndex.timing);
    add("changeSearch.total", s1.changeSearch.totalTiming);
    add("changeSearch.render", s1.changeSearch.renderTiming);
    add("typing.keyToFrame", s2.typing.overall);
    add("typing.inputToFrame", s2.typing.inputToFrame);
    add("typing.inputDelay", s2.typing.inputDelay);
    add("autosave.debounceToModify", s2.autosave.debounceToModify);
    add("autosave.modifyToDisk", s2.autosave.modifyToDisk);
    add("autosave.refreshAfterModify", s2.autosave.refreshAfterModify);
    add("autosave.refreshDuration", s2.autosave.refreshDuration);
    add("autosave.dataJsonLagFromLastInput", s2.autosave.dataJsonLagFromLastInput);
    add("external.modifyEvent", s2.externalModify.modifyEvent);
    add("external.snapshotUpdated", s2.externalModify.snapshotUpdated);
    add("external.refreshDuration", s2.externalModify.refreshDuration);
    add("cold.target", cs.summary.targetMs);
    add("cold.pluginLoaded", cs.summary.pluginLoadedMs);
    add("cold.snapshotReady", cs.summary.snapshotReadyMs);
    add("cold.firstRender", cs.summary.firstRenderMs);
    add("cold.heapUsedBytes", cs.summary.heapUsedBytes, "bytes");
    add("cold.rssKb", cs.summary.rssKb, "KiB");
  }
  writeCsv("summary-metrics.csv", ["vault","metric","unit","n","min","p50","p95","max"], rows);
}
// lower bounds
{
  const lb = JSON.parse(readFileSync(`/tmp/moxu-perf/results/lower-bounds.json`, "utf8"));
  const rows = [];
  for (const [v, f] of Object.entries(lb.fixtures)) {
    for (const key of ["readAllSyncMs", "sha256AllSyncMs", "hanRegexCountSyncMs", "singleFileWriteReadMs"]) {
      rows.push({ vault: v, benchmark: key, markdownFiles: f.markdownFiles, utf8Bytes: f.utf8Bytes, n: f[key].n, min: f[key].min, p50: f[key].p50, p95: f[key].p95, max: f[key].max, fixtureManifestSha256: f.fixtureManifestSha256 });
    }
  }
  writeCsv("lower-bounds.csv", ["vault","benchmark","markdownFiles","utf8Bytes","n","min","p50","p95","max","fixtureManifestSha256"], rows);
}
console.log("CSV exported to", OUT);
