import { App, TFile, TFolder, normalizePath } from "obsidian";
import { open as openFile } from "node:fs/promises";
import { sha256Hex } from "../knowledge/sha256";
import { parseFrontmatterForRead } from "../domain/frontmatter";
import { nativeYamlParser } from "../domain/native-yaml";
import { extractWikilinks, sortChapters } from "../domain/manuscript";
import { analyzeKnowledge, defaultRules, previewRuleReplay } from "../knowledge/rules";
import { defaultVocabulary, parseVocabulary } from "../knowledge/vocabulary";
import { renderKnowledgeIndexJson, renderKnowledgeIndexMarkdown, renderKnowledgeShardJson, renderAgentsContract, renderTraeRule } from "../knowledge/agent";
import { contextFileName, buildChapterContextMarkdown } from "../knowledge/context";
import {
  DEFAULT_RULES_DOCUMENT,
} from "../knowledge/rules";
import {
  KNOWLEDGE_INDEX_SCHEMA,
  type DestinationRule, type KnowledgeFile, type KnowledgeScanResult,
  type ReviewDecision, type RuleReplayDiff,
} from "../knowledge/types";
import { parseRulesDocument, parseRulesEnvelope, serializeRulesDocument } from "../knowledge/rule-validation";
import type { NovelRepository } from "./repository";
import { RawContentCache } from "../domain/raw-content-cache";
import { sha256HexAsync } from "../knowledge/fast-hash";
import { signatureJson } from "../domain/signature";

export const MOXU_KNOWLEDGE_FOLDER = "_moxu";
const GENERATED = "moxu-generated";
const MARK_EVENT = "moxu-marks ";

interface GeneratedWrite {
  path: string;
  content: string;
}

export interface RuleUpdatePlan {
  baseHash: string;
  beforeRaw: string;
  candidateRaw: string;
  diff: RuleReplayDiff[];
  changed: number;
}

/** A completed review/move decision must not be rolled back when its derived
 * index is stale. Both scan and rebuild failures become actionable notices. */
export async function refreshKnowledgeArtifacts(deps: {
  scan: () => Promise<KnowledgeScanResult>;
  rebuild: (result: KnowledgeScanResult) => Promise<void>;
  notify: (message: string) => void;
}): Promise<boolean> {
  let result: KnowledgeScanResult;
  try {
    result = await deps.scan();
  } catch (error) {
    deps.notify(`操作已记录，但重新扫描失败；原决定未回滚。请检查文件读取权限后执行「扫描知识库」：${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
  try {
    await deps.rebuild(result);
    return true;
  } catch (error) {
    deps.notify(`操作已记录，但索引自动重建失败；原决定未回滚。请手动执行「重建知识库索引与标记」：${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
}

interface ExclusiveFileWriter {
  writeNew(path: string, content: string): Promise<void>;
}

const desktopExclusiveWriter: ExclusiveFileWriter = {
  async writeNew(path, content) {
    const handle = await openFile(path, "wx");
    try {
      await handle.writeFile(content, "utf8");
    } finally {
      await handle.close();
    }
  },
};

export class KnowledgeRepository {
  constructor(private app: App, private novel: NovelRepository) {}

  private get vault() { return this.app.vault; }
  private get metadata() { return this.app.metadataCache; }
  private fileCache = new Map<string, { mtime: number; size: number; file: KnowledgeFile }>();
  private markdownCache = new RawContentCache<{ sha256: string; frontmatter: Record<string, unknown>; parseError?: string }>();
  private eventRefs: Array<{ emitter: { offref: (ref: unknown) => void }; ref: unknown }> = [];
  private cachedLimits?: KnowledgeScanResult["limits"];
  private analysisSignature?: string;
  private analysisResult?: KnowledgeScanResult;

  constructorEvents(): void {
    if (this.eventRefs.length) return;
    const metadata = this.metadata as unknown as {
      on?: (name: string, cb: (file: TFile) => void) => unknown;
      offref?: (ref: unknown) => void;
    };
    const vault = this.vault as unknown as {
      on?: (name: string, cb: (file: TFile, oldPath?: string) => void) => unknown;
      offref?: (ref: unknown) => void;
    };
    const listen = (emitter: typeof metadata | typeof vault, name: string, cb: (file: TFile, oldPath?: string) => void) => {
      if (typeof emitter.on !== "function") return;
      const ref = emitter.on(name, cb);
      if (ref !== undefined && typeof emitter.offref === "function") {
        this.eventRefs.push({ emitter: { offref: emitter.offref.bind(emitter) }, ref });
      }
    };
    listen(metadata, "changed", (file) => {
      // Events are invalidation hints only. Every scan still reads the full
      // raw text and compares it exactly before reusing derived data.
      this.markdownCache.delete(file.path);
    });
    listen(metadata, "deleted", (file) => this.markdownCache.delete(file.path));
    listen(vault, "rename", (file, oldPath) => {
      if (oldPath) this.markdownCache.delete(oldPath);
      this.markdownCache.delete(file.path);
    });
  }

  dispose(): void {
    for (const { emitter, ref } of this.eventRefs) emitter.offref(ref);
    this.eventRefs = [];
    this.markdownCache.clear();
    this.analysisSignature = undefined;
    this.analysisResult = undefined;
  }

  path(...parts: string[]): string {
    return normalizePath([MOXU_KNOWLEDGE_FOLDER, ...parts].join("/"));
  }

  private async readIfExists(path: string): Promise<string | undefined> {
    const file = this.vault.getFileByPath(path);
    if (!(file instanceof TFile)) return undefined;
    return this.vault.read(file);
  }

  private async ensureFolder(path: string): Promise<void> {
    const clean = normalizePath(path);
    if (!clean) return;
    if (this.vault.getAbstractFileByPath(clean) instanceof TFolder) return;
    // Dot-directories such as .trae may exist on disk while Obsidian's vault
    // index intentionally hides them. adapter.exists sees the real folder.
    if (await this.vault.adapter?.exists?.(clean)) return;
    const parent = clean.split("/").slice(0, -1).join("/");
    if (parent) await this.ensureFolder(parent);
    try {
      await this.vault.createFolder(clean);
    } catch (error) {
      if (await this.vault.adapter?.exists?.(clean)) return;
      throw error;
    }
  }

  async initializeKnowledgeBase(allowReviewReset = false): Promise<void> {
    for (const folder of ["00-收件箱", "素材", "参考文献", "附件"]) await this.ensureFolder(folder);
    const reviewExists = this.vault.getFileByPath(this.path("review.md")) instanceof TFile;
    const priorAuthorData = this.hasKnownAuthorData();
    if (!reviewExists && priorAuthorData && !allowReviewReset) {
      throw new Error("review.md 缺失，已停止创建空复核历史。请先从备份恢复；确认不再需要旧归档/忽略决定后，在初始化命令的确认框中明确继续。");
    }
    await this.ensureDefaults();
    await this.appendLog("initialize fresh knowledge folders");
  }

  async ensureDefaults(): Promise<void> {
    await this.ensureFolder(MOXU_KNOWLEDGE_FOLDER);
    await this.ensureAuthorDocuments();
  }

  /** Author/audit files are created only by explicit initialization. Scans,
   * rebuilds and contract generation must not resurrect deleted history. */
  private async ensureAuthorDocuments(): Promise<void> {
    const rulesPath = this.path("rules.json");
    if (!(this.vault.getFileByPath(rulesPath) instanceof TFile)) {
      await this.vault.create(rulesPath, JSON.stringify(DEFAULT_RULES_DOCUMENT, null, 2) + "\n");
    }
    const vocabPath = this.path("vocabulary.json");
    if (!(this.vault.getFileByPath(vocabPath) instanceof TFile)) {
      await this.vault.create(vocabPath, JSON.stringify(defaultVocabulary(), null, 2) + "\n");
    }
    const reviewPath = this.path("review.md");
    if (!(this.vault.getFileByPath(reviewPath) instanceof TFile)) {
      await this.vault.create(reviewPath, "<!-- 作者决定，append-only；不要删除历史行。 -->\n# 分流复核记录\n\n");
    }
    const logPath = this.path("log.md");
    if (!(this.vault.getFileByPath(logPath) instanceof TFile)) {
      await this.vault.create(logPath, "# 墨序知识库审计日志\n\n");
    }
  }

  /** Presence of any surviving author/audit data proves this was initialized.
   * If every such file and all derived decisions are removed, an empty folder
   * is indistinguishable from a fresh vault; no hidden database is kept. */
  hasKnownAuthorData(): boolean {
    const names = ["rules.json", "vocabulary.json", "log.md", "rules.before.json", "rules.candidate.json"];
    if (names.some((name) => this.vault.getFileByPath(this.path(name)) instanceof TFile)) return true;
    return this.vault.getFiles().some((file) => file.path.startsWith(`${this.path("rules.history")}/`) && file.extension === "json");
  }

  async loadConfiguration(): Promise<{ rules: DestinationRule[]; vocabulary: ReturnType<typeof defaultVocabulary>; warning?: string }> {
    let rules = defaultRules();
    let warning: string | undefined;
    let routingSuspended = false;
    try {
      const raw = await this.readIfExists(this.path("rules.json"));
      if (raw) rules = parseRulesDocument(raw);
    } catch (error) {
      warning = `规则文件无效，本次停止归宿建议（只读扫描不受影响）：${error instanceof Error ? error.message : String(error)}`;
      routingSuspended = true;
    }
    let vocabulary = defaultVocabulary();
    try {
      const raw = await this.readIfExists(this.path("vocabulary.json"));
      if (raw) vocabulary = parseVocabulary(raw);
    } catch (error) {
      warning = [warning, `词表无法读取，本次使用内置词表：${error instanceof Error ? error.message : String(error)}`].filter(Boolean).join("\n");
    }
    return { rules: routingSuspended ? [] : rules, vocabulary, warning };
  }

  async parseDecisions(): Promise<ReviewDecision[]> {
    const raw = await this.readIfExists(this.path("review.md")) ?? "";
    const decisions: ReviewDecision[] = [];
    const lines = raw.split(/\r?\n/);
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      if (!line.startsWith("<!-- moxu-review ")) continue;
      const end = line.indexOf(" -->");
      const json = line.slice("<!-- moxu-review ".length, end >= 0 ? end : undefined);
      let value: ReviewDecision | undefined;
      try { value = JSON.parse(json) as ReviewDecision; } catch { /* validated below */ }
      if (!value || !["dismiss", "restore", "route", "archive", "revoke-mark"].includes(value.action)
        || typeof value.path !== "string" || !value.path
        || (value.action === "route" && (typeof value.target !== "string" || !value.target))) {
        throw new Error(`review.md 第 ${index + 1} 行的 moxu-review 决定无法解析或缺少必要字段；为避免遗忘归档/移动决定，已停止扫描。请从备份恢复该行，不要删除审计历史。`);
      }
      decisions.push(value);
    }
    return decisions;
  }

  private resolveLinks(raw: string, sourcePath: string, byBasename: ReadonlyMap<string, TFile[]>) {
    return extractWikilinks(raw).map((target) => {
      const resolved = this.metadata.getFirstLinkpathDest(target, sourcePath);
      const base = target.split("/").pop();
      const candidates = base ? byBasename.get(base) ?? [] : [];
      const ambiguous = candidates.length > 1 && !target.includes("/");
      return { raw: target, target: resolved?.path, unresolved: !resolved, ambiguous };
    });
  }

  async scan(rules?: DestinationRule[], vocabulary?: ReturnType<typeof defaultVocabulary>, force = false): Promise<KnowledgeScanResult> {
    const config = rules && vocabulary ? { rules, vocabulary } : await this.loadConfiguration();
    const reviewMissing = !(this.vault.getFileByPath(this.path("review.md")) instanceof TFile);
    const initialized = this.hasKnownAuthorData();
    if (reviewMissing && initialized) {
      throw new Error("review.md 缺失，已停止扫描以避免遗忘归档/忽略/移动决定。请从备份恢复该文件；确认不再需要旧决定后，执行「初始化知识库目录」并明确创建空复核记录。");
    }
    const decisions = await this.parseDecisions().catch((error: unknown) => {
      throw new Error(`review.md 读取失败，已停止应用作者归档/忽略决定；请检查文件权限或从备份恢复后重新扫描：${error instanceof Error ? error.message : String(error)}`);
    });
    const files: KnowledgeFile[] = [];
    const markdown = this.vault.getMarkdownFiles();
    const byBasename = new Map<string, TFile[]>();
    for (const file of markdown) {
      const candidates = byBasename.get(file.basename) ?? [];
      candidates.push(file);
      byBasename.set(file.basename, candidates);
    }
    const attachments = this.vault.getFiles().filter((file) => file.extension !== "md" && !file.path.startsWith(".obsidian/"));
    const activePaths = new Set<string>();
    for (const file of [...markdown, ...attachments]) {
      if (file.path.startsWith(`${MOXU_KNOWLEDGE_FOLDER}/`)) continue;
      activePaths.add(file.path);
      const isAttachment = file.extension !== "md";
      let raw = "";
      let sha256: string;
      let frontmatter: Record<string, unknown> = {};
      let parseError: string | undefined;
      if (isAttachment) {
        const cached = this.fileCache.get(file.path);
        if (!force && cached && cached.file.path === file.path
          && cached.mtime === file.stat.mtime && cached.size === file.stat.size) {
          // Attachments are not parsed as YAML and moveNote re-reads and hashes
          // bytes before every move. Their mtime/size shortcut does not apply
          // to Markdown, whose YAML/hash evidence needs a fresh raw read.
          files.push(cached.file);
          continue;
        }
        const binary = await this.vault.readBinary(file);
        sha256 = sha256Hex(new Uint8Array(binary));
      } else {
        raw = await this.vault.cachedRead(file);
        const cached = this.markdownCache.get(file.path, raw);
        if (cached) {
          sha256 = cached.sha256;
          frontmatter = cached.frontmatter;
          parseError = cached.parseError;
        } else {
          sha256 = await sha256HexAsync(raw);
          try {
            // Native parsing is restricted to simple top-level scalar maps;
            // every complex or rejected payload uses the audited fail-closed
            // parser. metadataCache.frontmatter is never trusted as fresh input.
            frontmatter = parseFrontmatterForRead(raw, nativeYamlParser()) ?? {};
            this.markdownCache.set(file.path, raw, { sha256, frontmatter });
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            // An opening `---` without a closing line may be prose horizontal rule.
            // Preserve it as untyped content; only real YAML failures need review.
            if (!message.startsWith("frontmatter 缺少单独的 --- 结束行")) parseError = message;
            frontmatter = this.metadata.getFileCache(file)?.frontmatter ?? {};
          }
        }
      }
      const links = isAttachment ? [] : this.resolveLinks(raw, file.path, byBasename);
      const knowledgeFile: KnowledgeFile = {
        path: file.path,
        raw,
        sha256,
        size: file.stat.size,
        extension: file.extension,
        frontmatter,
        links,
        isAttachment,
        parseError,
        mtime: file.stat.mtime,
      };
      this.fileCache.set(file.path, { mtime: file.stat.mtime, size: file.stat.size, file: knowledgeFile });
      files.push(knowledgeFile);
    }
    for (const cachedPath of this.fileCache.keys()) if (!activePaths.has(cachedPath)) this.fileCache.delete(cachedPath);
    this.markdownCache.retainOnly(activePaths);
    // Classification depends on link resolution across the whole vault, not
    // just this file's raw text. Include native destinations and ambiguity in
    // the signature so renames/new same-named notes cannot reuse stale state.
    const now = new Date();
    const signature = signatureJson([
      config.rules,
      config.vocabulary,
      decisions,
      files.map((file) => [
        file.path, file.sha256, file.size, file.mtime, file.parseError,
        // Failed/unsafe YAML reads retain the old native-cache fallback.
        // Include that object so a delayed metadata update cannot reuse a
        // classification built from different fallback data.
        file.parseError ? file.frontmatter : undefined,
        // inboxAgeDays uses floor((now - mtime) / 86400000). Include the
        // actual bucket so the result expires at each file's threshold, not
        // only when a calendar/UTC date changes.
        file.mtime ? Math.max(0, Math.floor((now.getTime() - file.mtime) / 86400000)) : undefined,
        file.links.map((link) => [link.raw, link.target, link.unresolved, link.ambiguous]),
      ]),
    ]);
    if (!force && this.analysisSignature === signature && this.analysisResult) {
      this.cachedLimits = this.analysisResult.limits;
      return this.analysisResult;
    }
    const result = analyzeKnowledge(files, {
      rules: config.rules,
      vocabulary: config.vocabulary,
      decisions,
      inboxDays: 7,
      now,
    });
    this.analysisSignature = signature;
    this.analysisResult = result;
    this.cachedLimits = result.limits;
    return result;
  }

  private isGeneratedJson(raw: string): boolean {
    try {
      const value = JSON.parse(raw) as { generatedBy?: unknown };
      return !!value && typeof value === "object" && !Array.isArray(value) && value.generatedBy === GENERATED;
    } catch {
      return false;
    }
  }

  private assertSafeGenerated(path: string, raw: string | undefined): void {
    const markerAtStart = raw?.startsWith(`<!-- ${GENERATED}`) || (raw !== undefined && this.isGeneratedJson(raw));
    if (raw !== undefined && !markerAtStart) {
      throw new Error(`${path} 已存在但没有 ${GENERATED} 标记（JSON 仅认顶层）；为避免覆盖你的文件，已停止。请手动移走后重试。`);
    }
  }

  private async writeGenerated(path: string, content: string): Promise<void> {
    const existing = this.vault.getFileByPath(path);
    if (!(existing instanceof TFile)) {
      await this.novel.create(path, content);
      return;
    }
    const raw = await this.vault.read(existing);
    this.assertSafeGenerated(path, raw);
    if (path.endsWith("index.json")) {
      try {
        const old = JSON.parse(raw) as { schema?: string };
        if (old.schema && old.schema !== KNOWLEDGE_INDEX_SCHEMA) throw new Error(`未知索引版本 ${old.schema}`);
      } catch (error) {
        if (error instanceof Error && error.message.startsWith("未知索引版本")) throw error;
      }
    }
    const expectedHash = sha256Hex(raw);
    await this.vault.process(existing, (current) => {
      const actual = sha256Hex(current);
      if (actual !== expectedHash) throw new Error(`${path} 在读取后被修改，已停止覆盖。`);
      this.assertSafeGenerated(path, current);
      return content;
    });
  }

  private markFingerprint(note: KnowledgeScanResult["notes"][number]): string {
    return sha256Hex(JSON.stringify([
      note.path, note.sha256, note.kind, note.state, note.ruleId,
      note.ruleVersion, note.confidence, note.confidenceScope, note.target, note.reasons,
    ]));
  }

  private async markHistory(): Promise<Map<string, string>> {
    const times = new Map<string, string>();
    const raw = await this.readIfExists(this.path("log.md")) ?? "";
    for (const line of raw.split(/\r?\n/)) {
      if (line.includes("moxu-marks-clear")) {
        times.clear();
        continue;
      }
      const match = /moxu-marks (\{.*\})/.exec(line);
      if (!match) continue;
      try {
        const event = JSON.parse(match[1]) as { marks?: Array<{ fingerprint?: string; generatedAt?: string }> };
        for (const mark of event.marks ?? []) {
          if (mark.fingerprint && mark.generatedAt) times.set(mark.fingerprint, mark.generatedAt);
        }
      } catch {
        // A malformed historical audit line is ignored, never repaired or deleted.
      }
    }
    return times;
  }

  async rebuildIndex(result: KnowledgeScanResult): Promise<void> {
    await this.ensureFolder(MOXU_KNOWLEDGE_FOLDER);
    const marksPath = this.path("marks.json");
    const existingRaw = await this.readIfExists(marksPath);
    if (existingRaw !== undefined) this.assertSafeGenerated(marksPath, existingRaw);
    const previous = new Map<string, string>();
    try {
      const old = JSON.parse(existingRaw ?? "{}") as { marks?: Array<{ fingerprint?: string; generatedAt?: string }> };
      for (const mark of old.marks ?? []) if (mark.fingerprint && mark.generatedAt) previous.set(mark.fingerprint, mark.generatedAt);
    } catch {
      // Rebuilding a corrupt generated marks file is allowed; audit history remains available.
    }
    const history = await this.markHistory();
    const now = new Date().toISOString();
    const events: Array<{ fingerprint: string; generatedAt: string }> = [];
    const marks = result.notes.map((note) => {
      const fingerprint = this.markFingerprint(note);
      const generatedAt = previous.get(fingerprint) ?? history.get(fingerprint) ?? now;
      if (!previous.has(fingerprint) && !history.has(fingerprint)) events.push({ fingerprint, generatedAt });
      return {
        path: note.path, contentSha256: note.sha256, kind: note.kind, state: note.state,
        ruleId: note.ruleId ?? "builtin:state",
        ruleVersion: note.ruleVersion ?? 1,
        confidence: note.confidence ?? 0,
        confidenceScope: note.confidenceScope ?? (note.ruleId ? "destination-and-state" : "state-only"),
        generatedAt, target: note.target, reasons: note.reasons, fingerprint,
      };
    });
    if (events.length) await this.appendLog(`${MARK_EVENT}${JSON.stringify({ at: now, marks: events })}`);
    const generatedAt = marks.map((mark) => mark.generatedAt).sort().at(-1);
    const writes: GeneratedWrite[] = [
      { path: this.path("index.json"), content: renderKnowledgeIndexJson(result) },
      { path: this.path("index.md"), content: renderKnowledgeIndexMarkdown(result) },
      {
        path: marksPath,
        content: JSON.stringify({
          schema: "moxu.knowledge-marks.v1",
          generatedBy: "moxu-generated",
          ...(generatedAt ? { generatedAt } : {}),
          marks,
        }, null, 2) + "\n",
      },
    ];
    for (const write of writes) await this.writeGenerated(write.path, write.content);
    const expectedShards = new Set(result.shards.map((shard) => shard.path));
    for (const shard of result.shards) {
      const paths = new Set(result.notes.filter((note) => note.shard === shard.path).map((note) => note.path));
      await this.writeGenerated(shard.path, renderKnowledgeShardJson(result, shard, paths));
    }
    const indexRoot = this.path("indexes");
    const allFiles = this.vault.getFiles().filter((file) => file.path.startsWith(`${indexRoot}/`) && file.extension === "json");
    for (const file of allFiles) {
      if (expectedShards.has(file.path)) continue;
      const raw = await this.vault.read(file);
      if (!this.isGeneratedJson(raw)) throw new Error(`${file.path} 没有顶层 moxu-generated 标记；为避免删除你的文件，已保留。`);
      const expected = sha256Hex(raw);
      // Re-read immediately before delete and refuse if top-level identity changed.
      // Obsidian has no CAS delete, so a final concurrent replace remains a platform race.
      const latest = this.vault.getFileByPath(file.path);
      if (!(latest instanceof TFile)) continue;
      const current = await this.vault.read(latest);
      if (sha256Hex(current) !== expected || !this.isGeneratedJson(current)) throw new Error(`${file.path} 在删除前发生变化，已停止清理。`);
      await this.vault.delete(latest);
    }
  }

  async appendDecision(action: ReviewDecision["action"], path: string, target?: string, newPath?: string): Promise<void> {
    const line = `<!-- moxu-review ${JSON.stringify({ action, path, ...(target ? { target } : {}), ...(newPath ? { newPath } : {}) })} -->`;
    const file = this.vault.getFileByPath(this.path("review.md"));
    if (!(file instanceof TFile)) {
      throw new Error("review.md 不存在；为避免伪造 append-only 历史，已停止。请先从备份恢复；确认不需要旧决定后，执行「初始化知识库目录」创建空审计文件。");
    }
    await this.vault.append(file, `${line}\n`);
  }

  async appendLog(message: string): Promise<void> {
    let file = this.vault.getFileByPath(this.path("log.md"));
    if (!(file instanceof TFile)) {
      // The audit log is append-only while present; if the author deliberately
      // removed it, recreate an empty log rather than hiding a successful
      // operation behind a misleading "failed" notice.
      await this.ensureFolder(MOXU_KNOWLEDGE_FOLDER);
      const logPath = this.path("log.md");
      await this.vault.create(logPath, "# 墨序知识库审计日志\n\n");
      file = this.vault.getFileByPath(logPath);
    }
    if (!(file instanceof TFile)) throw new Error("log.md 不存在且无法重建");
    const at = new Date().toISOString();
    await this.vault.append(file, `- ${at} moxu-${message.replace(/\n/g, " ")}\n`);
  }

  async moveNote(path: string, targetFolder: string, expectedSha256: string): Promise<string> {
    const file = this.vault.getFileByPath(path);
    if (!(file instanceof TFile)) throw new Error("文件不存在或已移动，请重新扫描。");
    const actualHash = file.extension === "md"
      ? sha256Hex(await this.vault.read(file))
      : sha256Hex(new Uint8Array(await this.vault.readBinary(file)));
    if (actualHash !== expectedSha256) throw new Error("文件在扫描后发生变化，已停止移动；请重新扫描并确认。");
    const folder = normalizePath(targetFolder);
    if (folder.split("/").includes("..") || /^[A-Za-z]:[\\/]|^[\\/]/.test(targetFolder)) {
      throw new Error("目标文件夹必须是 vault 内的相对路径；已拒绝越界路径。");
    }
    if (/(^|\/)(正文|02-正文)(\/|$)/.test(folder) && file.extension !== "md") {
      throw new Error("附件不得移入正文目录。");
    }
    if (!(this.vault.getFileByPath(this.path("review.md")) instanceof TFile)) {
      throw new Error("review.md 不存在，无法在移动后保存作者决定；已在移动前停止。请从备份恢复，或明确初始化空复核历史。");
    }
    await this.novel.createFolder(folder);
    const destination = normalizePath(`${folder}/${file.name}`);
    if (this.vault.getAbstractFileByPath(destination)) throw new Error(`目标已存在：${destination}`);
    await this.app.fileManager.renameFile(file, destination);
    return destination;
  }

  async generateAgentContract(): Promise<void> {
    await this.ensureFolder(MOXU_KNOWLEDGE_FOLDER);
    await this.writeGenerated(this.path("AGENTS.md"), renderAgentsContract());
  }

  async installTraeRule(): Promise<void> {
    const path = ".trae/rules/moxu-knowledge.md";
    await this.ensureFolder(".trae/rules");
    const existing = this.vault.getFileByPath(path);
    let diskRaw: string | undefined;
    if (!(existing instanceof TFile) && this.vault.adapter?.read) {
      // Only ENOENT-like absence means "create". A permission or I/O failure
      // must not be treated as absence and lead to an unchecked overwrite.
      try {
        diskRaw = await this.vault.adapter.read(path);
      } catch (error) {
        const code = typeof error === "object" && error !== null && "code" in error
          ? String((error as { code: unknown }).code) : "";
        if (code !== "ENOENT") throw error;
      }
    }
    const raw = existing instanceof TFile ? await this.vault.read(existing) : diskRaw;
    const ruleHeaderPattern = new RegExp(`^<!-- ${GENERATED}: trae-rule-v\\d+ -->`);
    if (raw !== undefined && !ruleHeaderPattern.test(raw)) {
      throw new Error(`${path} 已存在但没有可信的墨序生成头；为避免覆盖你的规则，已停止。请先手动移走或改名该文件。`);
    }
    if (raw !== undefined && existing instanceof TFile) {
      await this.writeGenerated(path, `<!-- ${GENERATED}: trae-rule-v1 -->\n${renderTraeRule()}`);
      return;
    }
    const content = `<!-- ${GENERATED}: trae-rule-v1 -->\n${renderTraeRule()}`;
    if (raw !== undefined) {
      // Hidden dot-directory file: preserve it through adapter writes only
      // after validating the generated marker and content hash.
      const expected = sha256Hex(raw);
      if (typeof this.vault.adapter.process !== "function") {
        throw new Error(`${path} 无法执行原子读取—修改—写入；为避免覆盖并发修改，已停止。`);
      }
      await this.vault.adapter.process(path, (current) => {
        if (sha256Hex(current) !== expected || !ruleHeaderPattern.test(current)) {
          throw new Error(`${path} 在写入前发生变化或不再具有可信生成标记，已停止覆盖。`);
        }
        return content;
      });
      return;
    }
    const fullPathAdapter = this.vault.adapter as unknown as { getFullPath?: (path: string) => string };
    if (typeof fullPathAdapter.getFullPath !== "function") {
      throw new Error(`${path} 不在 Obsidian 可见文件索引中；当前仅支持桌面文件系统的独占创建，未写入。请手动创建该规则文件后重试。`);
    }
    // The earlier read is only an absence check. wx is the authoritative
    // create: another process may have written an author-owned file meanwhile.
    try {
      await desktopExclusiveWriter.writeNew(fullPathAdapter.getFullPath(path), content);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "EEXIST") {
        throw new Error(`${path} 在检查后已被其他操作创建；为避免覆盖，已停止。请检查文件内容后重试。`);
      }
      throw error;
    }
  }

  async generateContextForCurrentProject(project: import("../domain/types").ProjectRecord | undefined, snapshot: import("./repository").VaultSnapshot | undefined): Promise<number> {
    if (!project || !snapshot) throw new Error("请先选择作品并完成扫描。");
    if (this.cachedLimits && !this.cachedLimits.contextEnabled) {
      throw new Error("当前库达到 5,000 文件或 20 MB 阈值，已停止全量上下文包；请按作品/知识域分片生成或使用外部搜索。");
    }
    const unreadable = snapshot.chapters.find((chapter) => chapter.readError);
    if (unreadable) {
      throw new Error(`章节原文读取失败（${unreadable.path}：${unreadable.readError}）；已停止生成上下文，请修复读取问题后重试。`);
    }
    const invalid = snapshot.invalid[0];
    if (invalid) {
      throw new Error(`章节 YAML 无法安全解析（${invalid.path}：${invalid.message}）；已停止生成上下文，请先修复或改用原生属性面板。`);
    }
    const unread = snapshot.chapters.find((chapter) => !chapter.contentSha256 || chapter.body === undefined);
    if (unread) {
      throw new Error(`章节快照未包含已校验原文（${unread.path}）；为避免把未读取误报为空章，已停止。请刷新作品扫描后重试。`);
    }
    const orderedForContext = sortChapters(snapshot.chapters);
    const contextSources = new Set<string>();
    for (const chapter of snapshot.chapters) {
      contextSources.add(chapter.path);
      const index = orderedForContext.findIndex((item) => item.path === chapter.path);
      if (index > 0) contextSources.add(orderedForContext[index - 1].path);
    }
    for (const path of contextSources) {
      const chapter = snapshot.chapters.find((item) => item.path === path)!;
      const file = this.vault.getFileByPath(path);
      if (!(file instanceof TFile)) throw new Error(`上下文源文件已不存在：${path}；已停止生成，请重新扫描。`);
      const current = await this.vault.read(file);
      if (sha256Hex(current) !== chapter.contentSha256) {
        throw new Error(`章节《${chapter.title}》在扫描后已变化；为避免把旧原文和哈希写入 Agent 上下文，已停止。请重新扫描作品后再生成。`);
      }
    }
    const folder = this.path("context", project.folder.replace(/[\\/:*?"<>|]/g, "-"));
    await this.ensureFolder(folder);
    const expected = new Set(snapshot.chapters.map((chapter) => contextFileName(chapter)));
    const existing = this.vault.getMarkdownFiles().filter((file) => file.path.startsWith(`${folder}/`));
    for (const file of existing) {
      if (expected.has(file.name)) continue;
      const raw = await this.vault.read(file);
      // Only remove stale files explicitly generated by Moxu; never delete user notes.
      if (!raw.startsWith(`<!-- ${GENERATED}: chapter-context`)) continue;
      const expectedRawHash = sha256Hex(raw);
      const latest = this.vault.getFileByPath(file.path);
      if (!(latest instanceof TFile)) continue;
      const current = await this.vault.read(latest);
      if (sha256Hex(current) !== expectedRawHash || !current.startsWith(`<!-- ${GENERATED}: chapter-context`)) {
        throw new Error(`${file.path} 在删除前发生变化，已停止清理旧上下文；请检查该文件后重试。`);
      }
      // Obsidian has no CAS delete; a replacement after this final read remains
      // a platform-level race, matching the generated-index cleanup boundary.
      await this.vault.delete(latest);
    }
    for (const chapter of snapshot.chapters) {
      const markdown = buildChapterContextMarkdown(
        chapter, snapshot.chapters, snapshot.entities, snapshot.arcs, snapshot.threads, snapshot.changes,
      );
      await this.writeGenerated(normalizePath(`${folder}/${contextFileName(chapter)}`), markdown);
    }
    return snapshot.chapters.length;
  }

  private async replayFiles(): Promise<{ files: KnowledgeFile[]; vocabulary: ReturnType<typeof defaultVocabulary> }> {
    const config = await this.loadConfiguration();
    await this.scan(config.rules, config.vocabulary, true);
    return { files: [...this.fileCache.values()].map((entry) => entry.file), vocabulary: config.vocabulary };
  }

  async previewRuleUpdate(candidateRaw: string): Promise<RuleUpdatePlan> {
    const currentRaw = await this.readIfExists(this.path("rules.json"));
    if (currentRaw === undefined) throw new Error("rules.json 不存在，请先初始化知识库。");
    const current = parseRulesEnvelope(currentRaw);
    const candidate = parseRulesEnvelope(candidateRaw);
    const historyVersions = await this.ruleHistoryVersions();
    const behavior = (rule: DestinationRule) => JSON.stringify({ ...rule, version: 0 });
    const changedIds = new Set<string>();
    const beforeById = new Map(current.rules.map((rule) => [rule.id, behavior(rule)]));
    const afterById = new Map(candidate.rules.map((rule) => [rule.id, behavior(rule)]));
    for (const rule of current.rules) {
      if (beforeById.get(rule.id) !== afterById.get(rule.id)) changedIds.add(rule.id);
    }
    for (const rule of candidate.rules) {
      if (beforeById.get(rule.id) !== afterById.get(rule.id)) changedIds.add(rule.id);
    }
    // Behavior changes receive a fresh, monotonic version. Unchanged rules
    // retain theirs; rollback creates a new identity instead of rewriting history.
    const nextRules = candidate.rules.map((rule) => {
      const knownVersions = [
        rule.version,
        ...current.rules.filter((old) => old.id === rule.id).map((old) => old.version),
        ...(historyVersions.get(rule.id) ?? []),
      ];
      // Changed behavior needs a version greater than every observed version.
      // Unchanged behavior must never downgrade a version on stale-candidate retry.
      const version = Math.max(...knownVersions) + (changedIds.has(rule.id) ? 1 : 0);
      return { ...rule, version };
    });
    candidate.version = Math.max(candidate.version, current.version);
    const normalized = serializeRulesDocument(nextRules, candidate.version, candidate.document);
    const { files, vocabulary } = await this.replayFiles();
    const decisions = await this.parseDecisions();
    const diff = previewRuleReplay(files, current.rules, nextRules, vocabulary, decisions);
    return { baseHash: sha256Hex(currentRaw), beforeRaw: currentRaw, candidateRaw: normalized, diff, changed: changedIds.size };
  }

  private async ruleHistoryVersions(): Promise<Map<string, number[]>> {
    const versions = new Map<string, number[]>();
    const add = (id: string, version: number) => {
      if (!versions.has(id)) versions.set(id, []);
      versions.get(id)!.push(version);
    };
    for (const file of this.vault.getFiles().filter((item) => item.path.startsWith(`${this.path("rules.history")}/`) && item.extension === "json")) {
      try {
        const rules = parseRulesDocument(await this.vault.read(file));
        for (const rule of rules) add(rule.id, rule.version);
      } catch (error) {
        throw new Error(`${file.path} 无法解析；为避免规则版本复用，已停止生成更新计划。请恢复该审计文件或人工核查后移到 _moxu 之外：${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const log = await this.readIfExists(this.path("log.md")) ?? "";
    for (const line of log.split(/\r?\n/)) {
      const match = /moxu-rule-versions (\{.*\})/.exec(line);
      if (!match) continue;
      try {
        const events = JSON.parse(match[1]) as Record<string, unknown>;
        for (const [id, version] of Object.entries(events)) if (Number.isInteger(version) && (version as number) > 0) add(id, version as number);
      } catch {
        // Ignore only malformed historical version events; never rewrite audit log.
      }
    }
    return versions;
  }

  async applyRuleUpdate(plan: RuleUpdatePlan): Promise<void> {
    const path = this.path("rules.json");
    const file = this.vault.getFileByPath(path);
    if (!(file instanceof TFile)) throw new Error("rules.json 在预览后被删除，已停止保存。");
    const actual = await this.vault.read(file);
    const actualHash = sha256Hex(actual);
    if (actualHash === sha256Hex(plan.candidateRaw)) return;
    if (actualHash !== plan.baseHash) throw new Error("rules.json 在预览后已变化；为避免覆盖，已停止保存，请重新预览。");
    parseRulesDocument(plan.candidateRaw);
    const stamp = `${new Date().toISOString().replace(/[:.]/g, "-")}-${plan.baseHash.slice(0, 8)}`;
    let historyPath = this.path(`rules.history/${stamp}.json`);
    for (let suffix = 2; this.vault.getFileByPath(historyPath) instanceof TFile; suffix++) {
      historyPath = this.path(`rules.history/${stamp}-${suffix}.json`);
    }
    await this.writeAuthorData(historyPath, plan.beforeRaw);
    await this.vault.process(file, (current) => {
      if (sha256Hex(current) !== plan.baseHash) throw new Error("rules.json 在写入前再次变化，已停止保存。");
      return plan.candidateRaw;
    });
    try {
      // Update the rollback pointer only after the main rules commit. A failed
      // concurrent writer must never delete or restore the winner's pointer.
      await this.writePreviousRules(plan.beforeRaw);
    } catch (error) {
      throw new Error(`新规则已保存，但 rules.before.json 更新失败：${error instanceof Error ? error.message : String(error)}。上一版完整内容仍保存在 ${historyPath}；请检查回退指针，不要重复应用旧预览。`);
    }
    const versions = Object.fromEntries(parseRulesDocument(plan.candidateRaw).map((rule) => [rule.id, rule.version]));
    await this.appendLog(`rule-update changed=${plan.changed} diff=${plan.diff.length} base=${plan.baseHash.slice(0, 12)}`);
    await this.appendLog(`moxu-rule-versions ${JSON.stringify(versions)}`);
  }

  private async writeAuthorData(path: string, content: string): Promise<void> {
    const existing = this.vault.getFileByPath(path);
    if (existing instanceof TFile) throw new Error(`${path} 已存在；为避免覆盖审计历史，已停止。`);
    await this.novel.create(path, content);
  }

  private async writePreviousRules(content: string): Promise<void> {
    const path = this.path("rules.before.json");
    const existing = this.vault.getFileByPath(path);
    if (!(existing instanceof TFile)) {
      await this.novel.create(path, content);
      return;
    }
    const expected = sha256Hex(await this.vault.read(existing));
    await this.vault.process(existing, (current) => {
      if (sha256Hex(current) !== expected) throw new Error("rules.before.json 在更新前被修改，已停止规则保存。");
      return content;
    });
  }

  async previewRuleRollback(): Promise<RuleUpdatePlan> {
    const before = await this.readIfExists(this.path("rules.before.json"));
    if (!before) throw new Error("没有可回退的 rules.before.json；请从 rules.history/ 选择一版。");
    return this.previewRuleUpdate(before);
  }

  async previewRuleReplay(): Promise<RuleReplayDiff[]> {
    const beforeRaw = await this.readIfExists(this.path("rules.before.json"));
    if (!beforeRaw) throw new Error("没有 rules.before.json；请使用「编辑规则并预览」生成差异。");
    const before = parseRulesDocument(beforeRaw);
    const { files, vocabulary } = await this.replayFiles();
    const current = parseRulesDocument((await this.readIfExists(this.path("rules.json")))!);
    const decisions = await this.parseDecisions();
    return previewRuleReplay(files, before, current, vocabulary, decisions);
  }

  async createRuleCandidate(): Promise<string> {
    await this.ensureFolder(MOXU_KNOWLEDGE_FOLDER);
    const path = this.path("rules.candidate.json");
    const existing = this.vault.getFileByPath(path);
    if (!(existing instanceof TFile)) {
      const current = await this.readIfExists(this.path("rules.json"));
      if (!current) throw new Error("rules.json 不存在。");
      await this.novel.create(path, current);
    }
    return path;
  }

  async clearDerivedMarks(): Promise<void> {
    const path = this.path("marks.json");
    const file = this.vault.getFileByPath(path);
    if (!(file instanceof TFile)) return;
    const raw = await this.vault.read(file);
    this.assertSafeGenerated(path, raw);
    const expectedHash = sha256Hex(raw);
    await this.vault.process(file, (current) => {
      if (sha256Hex(current) !== expectedHash) throw new Error(`${path} 在读取后被修改；为避免覆盖新标记，已停止清空，请重新扫描后重试。`);
      this.assertSafeGenerated(path, current);
      return JSON.stringify({ schema: "moxu.knowledge-marks.v1", generatedBy: "moxu-generated", marks: [] }, null, 2) + "\n";
    });
    await this.appendLog(`moxu-marks-clear at=${new Date().toISOString()}`);
  }
}
