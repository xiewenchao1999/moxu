import { App, TFile, TFolder, normalizePath } from "obsidian";
import { access as accessPath, constants as fsConstants, readFile as readFileUtf8 } from "node:fs/promises";
import { metadataPrefix, parseFrontmatter, parseFrontmatterForReadDetailed, removeTopLevelProperties, updateOrderProperty, updateProperties as transformProperties, type FrontmatterReadDetail } from "../domain/frontmatter";
import { nativeYamlParser } from "../domain/native-yaml";
import { countWords, countWordsFromManuscript, extractWikilinks, manuscriptBody, maskNonProseExamples, plainTitle, wikilinkTarget } from "../domain/manuscript";
import { assertSupportedProperties, finiteOrder, linkTarget, normalizeLinkName, normalizeStringList, scalarString, unsupportedTextProperties } from "../domain/properties";
import { isChapterNote, propertyLinkKey, propertyTargetPath } from "../domain/property-schema";
import type { ArcRecord, ChapterRecord, EntityRecord, FileVersion, ForeshadowRecord, ProjectRecord, VaultIssue } from "../domain/types";
import type { FolderCandidate } from "../domain/planning";
import type { ChangeRecord } from "../domain/changes";
import { sha256Hex } from "../knowledge/sha256";
import { sha256HexAsync } from "../knowledge/fast-hash";
import { reviewBodyFromRaw } from "../domain/review-fingerprint";
import { RawContentCache } from "../domain/raw-content-cache";
import { signatureJson } from "../domain/signature";
/** Raw body/frontmatter and the general form copy are represented by their
 * hashes. Resolved relation origins and every outward scalar/list field stay
 * in the signature so external target changes cannot reuse a stale snapshot. */
function snapshotSignatureRecord(record: Record<string, unknown>): Record<string, unknown> {
  const { body: _body, frontmatter: _frontmatter, formValues: _formValues, ...rest } = record;
  return rest;
}

function projectSignatureRecord(project: ProjectRecord): Record<string, unknown> {
  const { contentSha256: _content, metadataSha256: _metadata, ...rest } = project;
  return rest;
}

/** 空串与 BOM 的固定 SHA-256；无 frontmatter 文件无需重复创建哈希器。 */
const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const BOM_SHA256 = "f1945cd6c19e56b3c1c78943ef5ec18116907a4ca1efc40a57d48ab1db7adfc5";

const DECLARED_RECORD_TYPES = new Set([
  "project", "chapter", "foreshadow", "arc", "change", "character", "location",
  "background", "entity", "faction", "item", "rule",
]);

/**
 * 解析失败时仅抢救顶层单行已知 type，让该记录进入对应未完成清单。
 * 不解析其他字段、不猜测无 type 旧笔记，也不把缓存回退当作解析成功。
 */
function declaredTypeFromUnsafeRaw(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const opening = /^---[ \t]*(?:\r?\n|$)/.exec(raw);
  if (!opening) return undefined;
  const rest = raw.slice(opening[0].length);
  const closing = /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m.exec(rest);
  if (!closing || closing.index === undefined) return undefined;
  const frontmatter = rest.slice(0, closing.index);
  const match = /^type:[ \t]*(?:"([^"\n]+)"|'([^'\n]+)'|([A-Za-z][A-Za-z_-]*))[ \t]*(?:#.*)?$/m.exec(frontmatter);
  const type = match?.[1] ?? match?.[2] ?? match?.[3];
  return type && DECLARED_RECORD_TYPES.has(type) ? type : undefined;
}

export interface VaultSnapshot {
  project: ProjectRecord;
  chapters: ChapterRecord[];
  entities: EntityRecord[];
  threads: ForeshadowRecord[];
  arcs: ArcRecord[];
  changes: ChangeRecord[];
  invalid: VaultIssue[];
}

export type SnapshotRecordBucket = "chapter" | "foreshadow" | "entity" | "arc" | "change" | "none";

export type SnapshotFileChangeKind = "modify" | "create" | "delete" | "rename";

export interface SnapshotFileChange {
  /** 新路径；删除事件只需 oldPath。 */
  path?: string;
  /** 改名前的旧路径。 */
  oldPath?: string;
  kind?: SnapshotFileChangeKind;
}

export type SnapshotFileChangeInput = string | SnapshotFileChange;

export interface SnapshotRefreshOptions {
  /** 强制全量重载（回退开关）。 */
  forceFull?: boolean;
  /** 单次覆盖全局增量开关；false 等同于 forceFull。 */
  incremental?: boolean;
  /** 变更文件使用 vault.read 读取；默认 cachedRead。 */
  freshReads?: boolean;
  signal?: AbortSignal;
}

export interface SnapshotRefreshResult {
  snapshot: VaultSnapshot;
  mode: "incremental" | "full";
  /** 增量时实际重新读取的路径；全量回退时为全项目文件路径。 */
  refreshedPaths: string[];
  /** 未重读而直接复用的项目文件数。 */
  reusedPaths: number;
  /** 内容签名未变化时为 true，此时复用原快照对象/记录引用。 */
  unchanged: boolean;
  /** 全量回退原因（force-full / no-baseline / read-error / vault-signature-mismatch 等）。 */
  fallbackReason?: string;
}

type SnapshotRecord = ChapterRecord | ForeshadowRecord | EntityRecord | ArcRecord | ChangeRecord;

interface SnapshotRawCacheValue {
  fm: Record<string, unknown>;
  contentSha256: string;
  metadataSha256?: string;
  wordCount?: number;
  bodyLinks: { targets: string[]; links: string[] };
  bodyLinksForChapter?: boolean;
  /** 复核正文哈希（sha256:<hex>）；仅完整校验解析成功且为章节时存在。 */
  bodySha256?: string;
  /** 非章节文件跳过复核正文哈希；项目范围变化后按需补算。 */
  bodyShaSkipped?: boolean;
}

interface ParsedSnapshotFile {
  path: string;
  raw?: string;
  fm: Record<string, unknown>;
  parsedFromRaw: boolean;
  consistentRaw?: string;
  contentSha256?: string;
  metadataSha256?: string;
  wordCount?: number;
  bodyLinks?: { targets: string[]; links: string[] };
  bodySha256?: string;
  parseError?: string;
  readError?: string;
  usedNativeFallback: boolean;
  recordType?: string;
  chapterLike: boolean;
  mtime: number;
  size: number;
  ctime?: number;
}

interface FileSnapshotEntry {
  path: string;
  bucket: SnapshotRecordBucket;
  record?: SnapshotRecord;
  invalid?: VaultIssue;
  parsed: ParsedSnapshotFile;
}

interface SnapshotState {
  projectPath: string;
  folder: string;
  chapterFolder: string;
  includeBodies: boolean;
  entries: Map<string, FileSnapshotEntry>;
  order: string[];
  signature: string;
  signatureInputsKey: string;
  projectSignature: string;
  snapshot: VaultSnapshot;
}

class SnapshotRefreshFallbackError extends Error {
  constructor(public reason: string, detail?: string) {
    super(detail ? `${reason}: ${detail}` : reason);
    this.name = "SnapshotRefreshFallbackError";
  }
}

export interface PropertyBatchTarget {
  path: string;
  /** 批量写入必须提供完整内容哈希；只校验 YAML 会漏掉并发正文修改。 */
  expected: FileVersion;
}

export interface PropertyBatchFailure {
  path: string;
  title: string;
  reason: string;
}

export interface PropertyBatchResult {
  updated: number;
  failed: PropertyBatchFailure[];
  /** 未能确认恢复原状的文件；调用方必须显式展示，不能当作已回滚。 */
  rollbackFailures: PropertyBatchFailure[];
}

interface PreparedPropertyBatchEntry {
  file: TFile;
  expected: FileVersion;
  originalBytes: Uint8Array;
  originalRaw: string;
  /** 预检计算出的预期结果，用于识别写后异常与外部修改。 */
  writtenBytes: Uint8Array;
  writtenRaw: string;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class NovelRepository {
  private incrementalRefreshEnabled: boolean;

  constructor(private app: App, options: { incrementalRefresh?: boolean } = {}) {
    this.incrementalRefreshEnabled = options.incrementalRefresh !== false;
  }

  private get vault() { return this.app.vault; }
  private get metadata() { return this.app.metadataCache; }

  private metadataHashOrContent(raw: string): string {
    try { return sha256Hex(metadataPrefix(raw)); }
    catch { return sha256Hex(raw); }
  }

  private versionHash(raw: string, expected?: FileVersion): string | undefined {
    return expected?.metadataSha256 ? this.metadataHashOrContent(raw) : sha256Hex(raw);
  }

  private snapshotRawCache = new RawContentCache<SnapshotRawCacheValue>();
  private linkNameIndex?: Map<string, number>;
  /** 每个 vault Markdown 路径贡献的规范化链接名；用于增量更新歧义计数。 */
  private linkNameOwners = new Map<string, string[]>();
  private snapshotResultSignature?: string;
  private snapshotResult?: VaultSnapshot;
  private snapshotState?: SnapshotState;
  private snapshotGeneration = 0;
  private propertyBatchQueue: Promise<unknown> = Promise.resolve();

  /** 全量回退开关：关闭后 refreshSnapshotFiles 一律走全量 loadSnapshot。 */
  setIncrementalRefreshEnabled(enabled: boolean): void {
    this.incrementalRefreshEnabled = enabled;
  }

  isIncrementalRefreshEnabled(): boolean {
    return this.incrementalRefreshEnabled;
  }

  private fileLinkNames(file: TFile): string[] {
    const names = [file.basename, ...normalizeStringList(this.metadata.getFileCache(file)?.frontmatter?.aliases)];
    return [...new Set(names.map(normalizeLinkName).filter(Boolean))];
  }

  private rebuildLinkNameIndex(): void {
    const index = new Map<string, number>();
    const owners = new Map<string, string[]>();
    for (const file of this.vault.getMarkdownFiles()) {
      const names = this.fileLinkNames(file);
      owners.set(file.path, names);
      for (const name of names) {
        index.set(name, (index.get(name) ?? 0) + 1);
      }
    }
    this.linkNameIndex = index;
    this.linkNameOwners = owners;
  }

  /**
   * 按事件路径增量维护全局 link-name 计数。
   * 返回 true 表示某个链接名或 vault 路径集合发生变化，需要重新解析项目内已有点/正文链接。
   */
  private updateLinkNameIndex(allFiles: readonly TFile[], changedPaths: ReadonlySet<string>): boolean {
    if (!this.linkNameIndex) this.linkNameIndex = new Map();
    const index = this.linkNameIndex;
    const fileByPath = new Map(allFiles.map((file) => [file.path, file]));
    const previousPaths = new Set(this.linkNameOwners.keys());
    const affected = new Set<string>(changedPaths);
    for (const path of previousPaths) {
      if (!fileByPath.has(path)) affected.add(path);
    }
    for (const file of allFiles) {
      if (!previousPaths.has(file.path)) affected.add(file.path);
    }
    let changed = false;
    for (const path of affected) {
      const file = fileByPath.get(path);
      const oldNames = this.linkNameOwners.get(path) ?? [];
      const newNames = file ? this.fileLinkNames(file) : [];
      const pathPresenceChanged = Boolean(file) !== previousPaths.has(path);
      const sameNames = oldNames.length === newNames.length && oldNames.every((name, i) => name === newNames[i]);
      if (sameNames && !pathPresenceChanged) continue;
      changed = true;
      if (!sameNames) {
        for (const name of oldNames) {
          const count = (index.get(name) ?? 0) - 1;
          if (count > 0) index.set(name, count);
          else index.delete(name);
        }
        for (const name of newNames) index.set(name, (index.get(name) ?? 0) + 1);
      }
      if (file) this.linkNameOwners.set(path, newNames);
      else this.linkNameOwners.delete(path);
    }
    return changed;
  }

  private isAmbiguousShortLink(target: string): boolean {
    const destination = target.split("|")[0].split("#")[0].trim().replace(/\.md$/i, "");
    if (!destination || destination.includes("/")) return false;
    return (this.linkNameIndex?.get(normalizeLinkName(destination)) ?? 0) > 1;
  }

  private extractBodyLinkTargetsFromManuscript(manuscript: string): { targets: string[]; links: string[] } {
    const body = maskNonProseExamples(manuscript);
    const targets = [...body.matchAll(/(?<!!)\[\[([^\]]+)\]\]/g)].map((match) => match[1].split("|")[0].trim());
    const links = targets.map((target) => wikilinkTarget(target).replace(/\.md$/i, ""));
    return { targets, links: [...new Set(links)] };
  }

  private extractBodyLinkTargets(raw: string): { targets: string[]; links: string[] } {
    return this.extractBodyLinkTargetsFromManuscript(manuscriptBody(raw));
  }

  private resolveBodyLinks(
    raw: string | undefined,
    sourcePath: string,
    extracted?: { targets: string[]; links: string[] },
  ): { linkedPaths: string[]; ambiguousLinks: string[]; links: string[] } {
    // Extraction depends only on this raw text. Destination/ambiguity checks
    // depend on the whole vault and therefore always run again.
    const { targets, links } = extracted ?? this.extractBodyLinkTargets(raw ?? "");
    const linkedPaths = new Set<string>();
    const ambiguousLinks = new Set<string>();
    const seenTargets = new Set<string>();
    for (const target of targets) {
      if (seenTargets.has(target)) continue;
      seenTargets.add(target);
      const destination = target.split("#")[0].trim();
      const base = wikilinkTarget(target).replace(/\.md$/i, "");
      // Only an unqualified short link can be silently resolved to the wrong
      // same-named note. A path containing "/" is an explicit vault path.
      if (destination && this.isAmbiguousShortLink(destination)) {
        ambiguousLinks.add(base);
        continue;
      }
      const resolved = this.metadata.getFirstLinkpathDest(destination, sourcePath)?.path;
      if (resolved) linkedPaths.add(resolved);
    }
    return { linkedPaths: [...linkedPaths], ambiguousLinks: [...ambiguousLinks], links };
  }

  folderExists(path: string): boolean {
    const item = this.vault.getAbstractFileByPath(normalizePath(path));
    return item instanceof TFolder;
  }

  fileExists(path: string): boolean {
    return this.vault.getFileByPath(normalizePath(path)) instanceof TFile;
  }

  assertVaultRelativePath(path: string, label = "文件夹"): string {
    const raw = path.trim();
    if (raw.includes("\0") || raw.split(/[\\/]/).includes("..") || /^[A-Za-z]:/.test(raw) || raw.startsWith("/") || raw.startsWith("\\")) {
      throw new Error(`${label}必须是 vault 内的相对路径，不能包含 ..、盘符或绝对路径：${path || "（空）"}`);
    }
    const clean = normalizePath(raw).split("/").filter((segment) => segment && segment !== ".").join("/");
    if (clean.split("/").includes("..") || /^[A-Za-z]:/.test(clean) || clean.startsWith("/")) {
      throw new Error(`${label}必须位于 vault 内：${path}`);
    }
    return clean;
  }

  async createFolder(path: string): Promise<void> {
    const clean = this.assertVaultRelativePath(path);
    if (this.folderExists(clean)) return;
    const parent = clean.split("/").slice(0, -1).join("/");
    if (parent && !this.folderExists(parent)) await this.createFolder(parent);
    await this.vault.createFolder(clean);
  }

  async read(file: TFile): Promise<string> {
    return this.vault.read(file);
  }

  /**
   * FR-27 签发前/FR-28 重扫的最新原文读取。
   * 不经过 metadata cache 或正文快照；调用方需自行比较读取期间的版本。
   */
  async readLatestNote(path: string): Promise<{ raw: string; fileCreatedTime?: number; mtime: number } | undefined> {
    const file = this.vault.getFileByPath(path);
    if (!file) return undefined;
    const mtimeBefore = file.stat.mtime;
    const raw = await this.vault.read(file);
    if (file.stat.mtime !== mtimeBefore) {
      throw new Error(`《${file.basename}》在读取期间发生变化，请重试。`);
    }
    return {
      raw,
      ...(Number.isFinite(file.stat.ctime) ? { fileCreatedTime: file.stat.ctime } : {}),
      mtime: file.stat.mtime,
    };
  }

  /** 只给只读覆盖清单判断路径是否仍存在，不猜测移动后的继承关系。 */
  fileCreatedTime(path: string): number | undefined {
    const file = this.vault.getFileByPath(path);
    return file && Number.isFinite(file.stat.ctime) ? file.stat.ctime : undefined;
  }

  private assertUniqueLinkNames(names: ReadonlyArray<unknown>, sourcePath: string): void {
    const requested = new Set(names.map(normalizeLinkName).filter(Boolean));
    if (!requested.size) return;
    const files = this.vault.getMarkdownFiles?.() ?? [];
    const conflicts: string[] = [];
    for (const other of files) {
      if (other.path === sourcePath || other.path.startsWith("_moxu/") || !other.path.toLowerCase().endsWith(".md")) continue;
      const aliases = normalizeStringList(this.metadata?.getFileCache?.(other)?.frontmatter?.aliases);
      const owners = [other.basename, ...aliases];
      for (const name of requested) {
        for (const owner of owners) {
          const normalized = normalizeLinkName(owner);
          if (normalized !== name) continue;
          const kind = normalized === normalizeLinkName(other.basename) ? "文件名" : "别名";
          conflicts.push(`「${name}」已被 ${other.path} 的${kind}占用`);
        }
      }
    }
    if (conflicts.length) {
      throw new Error(`为避免 Obsidian 双链静默指向错误笔记，已停止保存：${[...new Set(conflicts)].join("；")}。请使用唯一名称/别名，或先处理已有冲突；不会自动改名。`);
    }
  }

  async create(path: string, content: string): Promise<TFile> {
    const clean = this.assertVaultRelativePath(path, "文件路径");
    if (clean.toLowerCase().endsWith(".md") && !clean.startsWith("_moxu/")) {
      let aliases: unknown;
      try { aliases = parseFrontmatter(content)?.aliases; } catch { /* YAML safety is checked by the editor; create still checks basename. */ }
      this.assertUniqueLinkNames([clean.split("/").pop()?.replace(/\.md$/i, ""), ...normalizeStringList(aliases)], clean);
    }
    const parent = clean.split("/").slice(0, -1).join("/");
    if (parent) await this.createFolder(parent);
    return this.vault.create(clean, content);
  }

  resolveLink(value: unknown, sourcePath: string): string | undefined {
    if (typeof value !== "string") return undefined;
    const target = value.trim().replace(/^\[\[|\]\]$/g, "").split("|")[0].split("#")[0].trim();
    if (!target) return undefined;
    if (this.isAmbiguousShortLink(target)) return `ambiguous:${linkTarget(target)}`;
    return this.metadata.getFirstLinkpathDest(target, sourcePath)?.path;
  }

  frontmatter(file: TFile): Record<string, unknown> {
    return this.metadata.getFileCache(file)?.frontmatter ?? {};
  }

  private relationForm(
    file: TFile,
    fm: Record<string, unknown>,
    keys: string[],
    resolve: (value: unknown) => string | undefined = (value) => this.resolveLink(value, file.path),
  ) {
    const formValues: Record<string, unknown> = { ...fm };
    const origins: Record<string, import("../domain/types").RelationOrigin[]> = {};
    for (const key of keys) {
      const rawValue = fm[key];
      const scalar = typeof rawValue === "string" || typeof rawValue === "number" || typeof rawValue === "boolean";
      const values = Array.isArray(rawValue) ? rawValue : [rawValue];
      // Unsafe shapes stay in frontmatter for read-only rendering. Do not
      // flatten or filter them into a smaller editable list.
      if (!scalar && rawValue !== null && rawValue !== undefined && !Array.isArray(rawValue)) continue;
      if (Array.isArray(rawValue) && !values.every((item) => typeof item === "string")) continue;
      if (rawValue === null || rawValue === undefined) continue;
      const entries = values.filter((value): value is string => typeof value === "string").map((raw) => {
        const resolvedPath = resolve(raw);
        return {
          raw,
          resolved: resolvedPath && !resolvedPath.startsWith("missing:") && !resolvedPath.startsWith("ambiguous:") ? resolvedPath : undefined,
        };
      });
      origins[key] = entries;
      formValues[key] = entries.map((origin, originIndex) => ({
        ...origin,
        originIndex,
        value: origin.resolved ? propertyTargetPath(origin.resolved) : propertyLinkKey(origin.raw),
      }));
      if (!Array.isArray(rawValue)) {
        formValues[key] = entries[0]
          ? entries[0].resolved ? propertyTargetPath(entries[0].resolved) : propertyLinkKey(entries[0].raw)
          : "";
      }
    }
    return { formValues, relationOrigins: origins };
  }

  isInside(path: string, folder: string): boolean {
    const root = normalizePath(folder);
    return root === "" || path.startsWith(`${root}/`);
  }

  markdownFiles(folder: string): TFile[] {
    return this.vault.getMarkdownFiles().filter((f) => this.isInside(f.path, folder));
  }

  /** Every folder path in the vault, root included as "". */
  folderPaths(): string[] {
    return this.vault.getAllLoadedFiles()
      .filter((item): item is TFolder => item instanceof TFolder)
      .map((folder) => normalizePath(folder.path));
  }

  /** Folders that directly contain Markdown, with their file counts. */
  folderCandidates(): FolderCandidate[] {
    const counts = new Map<string, number>();
    for (const file of this.vault.getMarkdownFiles()) {
      const parent = normalizePath(file.parent?.path ?? "");
      counts.set(parent, (counts.get(parent) ?? 0) + 1);
    }
    return [...counts.entries()].map(([path, markdownCount]) => ({ path, markdownCount }));
  }

  async findProjects(freshPaths: readonly string[] = []): Promise<ProjectRecord[]> {
    const projects: ProjectRecord[] = [];
    for (const file of this.vault.getMarkdownFiles()) {
      let fm = this.frontmatter(file);
      let freshRaw: string | undefined;
      if (freshPaths.includes(file.path)) {
        const versionBefore = file.stat.mtime;
        const raw = await this.vault.read(file);
        freshRaw = raw;
        if (file.stat.mtime !== versionBefore) {
          // A changed mtime is not evidence of deletion. Skipping the project
          // here makes reloadSnapshot clear the user's current workbench and
          // can hide a transient save as "project not found". Fail the refresh
          // so the previous snapshot remains installed and the user can retry.
          throw new Error(`项目索引 ${file.path} 在读取期间发生变化；为避免混用新旧配置，已取消本次刷新，请重试。`);
        }
        try {
          // A successful fresh read with no frontmatter means the old project
          // metadata was removed; do not resurrect it from the cache.
          fm = parseFrontmatter(raw) ?? {};
        } catch {
          // Keep the previous behavior for a malformed project index: show
          // the cached record and let the user repair it, not fail all views.
          fm = this.frontmatter(file);
        }
      }
      if (fm.type !== "project") continue;
      const folder = file.parent?.path ?? "";
      const chapterFolder = scalarString(fm.chapterFolder) ?? `${folder}/正文`;
      const wordTarget = finiteOrder(fm.wordTarget);
      projects.push({
        path: file.path,
        folder,
        title: scalarString(fm.title) ?? file.basename,
        chapterFolder: normalizePath(chapterFolder),
        dailyGoal: finiteOrder(fm.dailyGoal) ?? 1000,
        // 只接受正数；缺失或非法时保持“未设置”，不写回默认值。
        wordTarget: wordTarget !== undefined && wordTarget > 0 ? wordTarget : undefined,
        deadline: scalarString(fm.deadline),
        premise: scalarString(fm.premise),
        frontmatter: fm,
        mtime: file.stat.mtime,
        contentSha256: freshRaw !== undefined ? sha256Hex(freshRaw) : undefined,
        metadataSha256: freshRaw !== undefined ? this.metadataHashOrContent(freshRaw) : undefined,
      });
    }
    return projects;
  }

  private snapshotProjectFiles(allFiles: readonly TFile[], project: ProjectRecord): TFile[] {
    return allFiles.filter((file) =>
      file.path !== project.path && (
        this.isInside(file.path, project.folder) ||
        this.isInside(file.path, project.chapterFolder)
      ),
    );
  }

  private nativeLinksValue(files: readonly TFile[]): unknown {
    return files.map((file) => [
      file.path,
      this.metadata.getFileCache(file)?.links?.map((link) => [link.link, link.original, link.displayText]),
    ]);
  }

  private allVaultFilesValue(allFiles: readonly TFile[]): unknown {
    return allFiles.map((file) => [
      file.path, file.stat.mtime, file.stat.size, this.metadata.getFileCache(file)?.frontmatter?.aliases,
    ]);
  }

  private vaultFilesSignature(allFiles: readonly TFile[]): string {
    return signatureJson(this.allVaultFilesValue(allFiles));
  }

  private computeSnapshotSignature(
    signaturePrefix: string,
    allVaultFilesJson: string,
    nativeFallback: ReadonlyArray<readonly [string, Record<string, unknown>]>,
    chapters: readonly ChapterRecord[],
    entities: readonly EntityRecord[],
    threads: readonly ForeshadowRecord[],
    arcs: readonly ArcRecord[],
    changes: readonly ChangeRecord[],
    invalid: readonly VaultIssue[],
  ): string {
    const recordsJson = (items: ReadonlyArray<SnapshotRecord>) =>
      signatureJson(items.map((item) => snapshotSignatureRecord(item as unknown as Record<string, unknown>)));
    return `[${signaturePrefix}${signatureJson(nativeFallback)},${allVaultFilesJson},`
      + `${recordsJson(chapters)},${recordsJson(entities)},${recordsJson(threads)},`
      + `${recordsJson(arcs)},${recordsJson(changes)},${signatureJson(invalid)}]`;
  }

  /** 项目/版本/链接名等签名公共前缀只序列化一次，同时供 signatureInputsKey 与完整签名复用。 */
  private signatureInputsParts(
    project: ProjectRecord,
    includeBodies: boolean,
    versionBeforeAll: ReadonlyArray<readonly [string, number, number]>,
    nativeLinks: unknown,
    globalLinkNames: ReadonlyArray<readonly [string, number]>,
    allVaultFiles: unknown,
    allVaultFilesJson = signatureJson(allVaultFiles),
  ): { signaturePrefix: string; allVaultFilesJson: string; signatureInputsKey: string } {
    const headJson = signatureJson([
      projectSignatureRecord(project), includeBodies, versionBeforeAll, nativeLinks, globalLinkNames,
    ]);
    const headWithoutClose = headJson.slice(0, -1);
    return {
      signaturePrefix: `${headWithoutClose},`,
      allVaultFilesJson,
      signatureInputsKey: `${headWithoutClose},[],${allVaultFilesJson}]`,
    };
  }

  /**
   * 桌面端优先用 Node 并发读取绕过逐文件 IPC；任何失败（权限、不可读、路径
   * 不可定位）都回退 Obsidian 读取链，保持既有错误文本与缓存语义。
   */
  private directSnapshotReader(fallback: "cached" | "read" = "cached"): ((file: TFile) => Promise<string>) | undefined {
    const adapter = (this.vault as unknown as { adapter?: { getFullPath?: (path: string) => string } }).adapter;
    if (!adapter || typeof adapter.getFullPath !== "function") return undefined;
    const getFullPath = adapter.getFullPath.bind(adapter);
    const fallbackRead = (file: TFile) => fallback === "read" ? this.vault.read(file) : this.vault.cachedRead(file);
    return async (file: TFile) => {
      let fullPath: string | undefined;
      try { fullPath = getFullPath(file.path); }
      catch { fullPath = undefined; }
      if (!fullPath) return fallbackRead(file);
      try {
        return await readFileUtf8(fullPath, "utf8");
      } catch {
        return fallbackRead(file);
      }
    };
  }

  /** 读取并解析单个文件；只做文件级派生，不解析跨文件链接，供全量与增量共用。 */
  private async parseSnapshotFile(
    file: TFile,
    project: ProjectRecord,
    includeBodies: boolean,
    freshReads: boolean,
    readRaw?: (file: TFile) => Promise<string>,
  ): Promise<ParsedSnapshotFile> {
    let raw: string | undefined;
    let parsed: Record<string, unknown> | null = null;
    let parsedFromRaw = false;
    let parseError: string | undefined;
    let readError: string | undefined;
    let usedNativeFallback = false;
    let detail: FrontmatterReadDetail | undefined;
    const versionBefore = file.stat.mtime;
    let cached: SnapshotRawCacheValue | undefined;
    try {
      raw = includeBodies
        ? await (readRaw ? readRaw(file) : freshReads ? this.vault.read(file) : this.vault.cachedRead(file))
        : "";
      if (file.stat.mtime !== versionBefore) {
        throw new Error("读取期间文件发生变化；为避免把旧内容用于写入保护，已要求重新刷新。");
      }
      cached = this.snapshotRawCache.get(file.path, raw);
      if (cached) {
        parsed = cached.fm;
        parsedFromRaw = true;
      } else {
        const read = parseFrontmatterForReadDetailed(raw, nativeYamlParser());
        detail = read;
        parsed = read.frontmatter;
        parsedFromRaw = true;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (raw === undefined) readError = message;
      else if (message.startsWith("读取期间")) readError = message;
      else parseError = message;
      parsed = this.frontmatter(file);
      usedNativeFallback = true;
    }
    // 成功的原文读取才是标量字段的完整来源；只有读取/解析失败才回退 Obsidian 元数据缓存。
    const fm = parsedFromRaw ? parsed ?? {} : this.frontmatter(file);
    const consistentRaw = includeBodies && raw !== undefined && file.stat.mtime === versionBefore ? raw : undefined;
    const declaredType = parseError ? declaredTypeFromUnsafeRaw(raw) : undefined;
    const recordType = scalarString(fm.type) ?? declaredType;
    const chapterLike = isChapterNote(recordType, file.path, project.chapterFolder);
    let contentSha256: string | undefined = consistentRaw !== undefined ? cached?.contentSha256 : undefined;
    let metadataSha256: string | undefined = cached?.metadataSha256;
    let extractedBodyLinks: { targets: string[]; links: string[] } | undefined;
    let wordCount: number | undefined;
    let bodySha256: string | undefined;
    if (cached) {
      wordCount = cached.wordCount;
      extractedBodyLinks = consistentRaw !== undefined && chapterLike && cached.bodyLinksForChapter
        ? cached.bodyLinks
        : undefined;
      if (consistentRaw !== undefined && chapterLike && !cached.bodyLinksForChapter) {
        // 同一原文在项目范围变化后首次被识别为章节：按需补算并回写缓存。
        extractedBodyLinks = this.extractBodyLinkTargets(consistentRaw);
        cached.bodyLinks = extractedBodyLinks;
        cached.bodyLinksForChapter = true;
      }
      if (consistentRaw !== undefined && chapterLike && wordCount === undefined) {
        wordCount = raw ? countWords(raw) : 0;
        cached.wordCount = wordCount;
      }
      if (consistentRaw !== undefined) {
        bodySha256 = cached.bodySha256;
        if (chapterLike && cached.bodyShaSkipped) {
          const body = reviewBodyFromRaw(consistentRaw);
          bodySha256 = body.ok ? `sha256:${sha256Hex(body.body)}` : undefined;
          cached.bodyShaSkipped = false;
          if (bodySha256 !== undefined) cached.bodySha256 = bodySha256;
        }
      }
    } else if (consistentRaw !== undefined && parsedFromRaw) {
      // 一次解析内复用切分文档：正文/字数/正文链接/复核哈希只在原文变化时计算一次，
      // 并让内容/元数据/正文哈希并发等待，减少逐文件微任务让出。
      const document = detail?.document;
      let strictSafe = Boolean(document);
      if (document && detail && !detail.audited && !detail.fastValidated) {
        try { parseFrontmatter(consistentRaw); }
        catch { strictSafe = false; }
      }
      let manuscript = consistentRaw;
      if (document) {
        if (document.frontmatter === null) manuscript = consistentRaw;
        else manuscript = strictSafe ? document.body : consistentRaw;
      }
      if (chapterLike) {
        wordCount = countWordsFromManuscript(manuscript);
        extractedBodyLinks = this.extractBodyLinkTargetsFromManuscript(manuscript);
      }
      const contentPromise = sha256HexAsync(consistentRaw);
      // 复用已切分文档定位元数据前缀，避免再次对整篇原文做 splitDocument。
      let metadataPrefixInput: string | undefined;
      if (document) {
        metadataPrefixInput = document.frontmatter === null
          ? document.bom
          : consistentRaw.slice(0, document.bom.length + document.contentStart);
      } else {
        try { metadataPrefixInput = metadataPrefix(consistentRaw); }
        catch { metadataPrefixInput = undefined; }
      }
      const metadataPromise = metadataPrefixInput === undefined
        ? undefined
        : metadataPrefixInput === consistentRaw
          ? contentPromise
          : metadataPrefixInput === "" || metadataPrefixInput === "\uFEFF"
            ? Promise.resolve(metadataPrefixInput === "" ? EMPTY_SHA256 : BOM_SHA256)
            : sha256HexAsync(metadataPrefixInput);
      const skipBodySha = !chapterLike || !document || !strictSafe;
      const bodySource = document && document.body.includes("\r")
        ? document.body.replace(/\r\n?/g, "\n")
        : document?.body;
      const bodyPromise = skipBodySha
        ? undefined
        : sha256HexAsync(bodySource!);
      const [resolvedContent, resolvedMetadata, resolvedBody] = await Promise.all([
        contentPromise,
        metadataPromise ?? Promise.resolve(undefined),
        bodyPromise ?? Promise.resolve(undefined),
      ]);
      contentSha256 = resolvedContent;
      metadataSha256 = metadataPrefixInput === undefined || metadataPrefixInput === consistentRaw
        ? resolvedContent
        : resolvedMetadata;
      if (!skipBodySha && resolvedBody !== undefined) bodySha256 = `sha256:${resolvedBody}`;
      // 一次统计后写入原文缓存；后续相同原文不再重复解析/计数/提取链接/哈希。
      this.snapshotRawCache.set(file.path, consistentRaw, {
        fm, contentSha256, metadataSha256,
        ...(wordCount !== undefined ? { wordCount } : {}),
        bodyLinks: extractedBodyLinks ?? { targets: [], links: [] },
        ...(chapterLike ? { bodyLinksForChapter: true } : {}),
        ...(bodySha256 !== undefined ? { bodySha256 } : {}),
        ...(skipBodySha ? { bodyShaSkipped: true } : {}),
      });
    } else if (consistentRaw !== undefined) {
      // 解析失败仍需完整内容/元数据哈希用于写入保护；不写入解析缓存。
      contentSha256 = await sha256HexAsync(consistentRaw);
      try { metadataSha256 = await sha256HexAsync(metadataPrefix(consistentRaw)); }
      catch { metadataSha256 = contentSha256; }
    }
    return {
      path: file.path,
      raw,
      fm,
      parsedFromRaw,
      consistentRaw,
      contentSha256,
      metadataSha256,
      wordCount,
      bodyLinks: extractedBodyLinks,
      bodySha256,
      parseError,
      readError,
      usedNativeFallback,
      recordType,
      chapterLike,
      mtime: versionBefore,
      size: file.stat.size,
      ctime: Number.isFinite(file.stat.ctime) ? file.stat.ctime : undefined,
    };
  }

  /** 由已解析的文件级派生与当前跨文件解析结果构建记录；不读盘、不再解析 YAML。 */
  private buildSnapshotRecord(
    file: TFile,
    parsed: ParsedSnapshotFile,
    project: ProjectRecord,
  ): { bucket: SnapshotRecordBucket; record?: SnapshotRecord; invalid?: VaultIssue } {
    let parseError = parsed.parseError;
    const type = parsed.recordType;
    const fm = parsed.fm;
    const raw = parsed.raw;
    const contentSha256 = parsed.contentSha256;
    const metadataSha256 = parsed.metadataSha256;
    const readError = parsed.readError;
    const versionBefore = parsed.mtime;
    const isChapter = parsed.chapterLike;
    // 开头单独的 --- 可能只是正文水平线；已有既有处理保持兼容。
    if (parseError?.startsWith("frontmatter 缺少单独的 --- 结束行")) parseError = undefined;
    const invalid = isChapter && parseError ? { path: file.path, message: parseError } : undefined;
    // 同一文件的属性/列表常重复引用同一实体；缓存本次记录构建内的链接解析结果。
    const resolveCache = new Map<string, string | undefined>();
    const resolveLinkCached = (value: unknown): string | undefined => {
      if (typeof value !== "string") return this.resolveLink(value, file.path);
      if (resolveCache.has(value)) return resolveCache.get(value);
      const resolved = this.resolveLink(value, file.path);
      resolveCache.set(value, resolved);
      return resolved;
    };
    const resolveProperty = (value: unknown): string | undefined => {
      const resolved = resolveLinkCached(value);
      if (resolved || !linkTarget(value)) return resolved;
      return `missing:${linkTarget(value)}`;
    };
    if (isChapter && this.isInside(file.path, project.chapterFolder)) {
      const relationForm = this.relationForm(file, fm, ["pov", "characters", "location", "arc"], resolveLinkCached);
      // 提取按原文寻址；目标与歧义判断每次刷新都基于当前 vault 重算。
      const bodyLinks = this.resolveBodyLinks(raw, file.path, parsed.bodyLinks);
      const links = bodyLinks.links;
      const cacheLinks = this.metadata.getFileCache(file)?.links ?? [];
      const bodyTargetSet = new Set(links);
      const unresolved = cacheLinks
        .filter((link) => bodyTargetSet.has(wikilinkTarget(link.link || link.original)))
        .filter((link) => !this.metadata.getFirstLinkpathDest(link.link, file.path))
        .map((link) => link.displayText ?? link.original);
      const record: ChapterRecord = {
        path: file.path,
        title: scalarString(fm.title) ?? file.basename,
        order: finiteOrder(fm.order),
        status: scalarString(fm.status) ?? "draft",
        pov: resolveProperty(fm.pov),
        characters: normalizeStringList(fm.characters).map((value) => resolveProperty(value) ?? linkTarget(value)),
        location: resolveProperty(fm.location),
        summary: scalarString(fm.summary),
        outline: scalarString(fm.outline),
        goal: scalarString(fm.goal),
        conflict: scalarString(fm.conflict),
        outcome: scalarString(fm.outcome),
        hook: scalarString(fm.hook),
        unsupportedProperties: unsupportedTextProperties(fm),
        arc: resolveProperty(fm.arc),
        information: scalarString(fm.information),
        plannedWordCount: finiteOrder(fm.plannedWordCount),
        links,
        linkedPaths: bodyLinks.linkedPaths,
        ambiguousLinks: bodyLinks.ambiguousLinks,
        unresolvedLinks: [...new Set(unresolved)],
        wordCount: raw ? (parsed.wordCount ?? countWords(raw)) : 0,
        body: raw ?? "",
        readError,
        parseError: parseError,
        bodySha256: !parseError ? parsed.bodySha256 : undefined,
        fileCreatedTime: parsed.ctime,
        frontmatter: fm,
        ...relationForm,
        mtime: versionBefore,
        size: parsed.size,
        contentSha256,
        metadataSha256,
      };
      return { bucket: "chapter", record, invalid };
    }
    if (type === "foreshadow") {
      const relationForm = this.relationForm(file, fm, ["planted", "payoff"], resolveLinkCached);
      const record: ForeshadowRecord = {
        path: file.path,
        title: scalarString(fm.title) ?? file.basename,
        status: scalarString(fm.status) ?? "open",
        planted: resolveLinkCached(fm.planted),
        payoff: resolveLinkCached(fm.payoff),
        deadline: scalarString(fm.deadline),
        links: extractWikilinks(raw ?? ""),
        summary: scalarString(fm.summary),
        frontmatter: fm,
        ...relationForm,
        mtime: versionBefore,
        contentSha256,
        metadataSha256,
        readError,
        parseError,
        fileCreatedTime: parsed.ctime,
      };
      return { bucket: "foreshadow", record, invalid };
    }
    if (type === "character" || type === "location" || type === "background" || type === "entity" || type === "faction" || type === "item" || type === "rule") {
      const record: EntityRecord = {
        path: file.path,
        title: scalarString(fm.title) ?? file.basename,
        kind: type,
        aliases: normalizeStringList(fm.aliases),
        summary: scalarString(fm.summary),
        state: scalarString(fm.state),
        desire: scalarString(fm.desire),
        fear: scalarString(fm.fear),
        flaw: scalarString(fm.flaw),
        boundary: scalarString(fm.boundary),
        voice: scalarString(fm.voice),
        rule: scalarString(fm.rule),
        cost: scalarString(fm.cost),
        limit: scalarString(fm.limit),
        status: scalarString(fm.status),
        unsupportedProperties: unsupportedTextProperties(fm),
        frontmatter: fm,
        mtime: versionBefore,
        links: extractWikilinks(raw ?? ""),
        contentSha256,
        metadataSha256,
        readError,
        parseError,
        fileCreatedTime: parsed.ctime,
      };
      return { bucket: "entity", record, invalid };
    }
    if (type === "arc") {
      const record: ArcRecord = {
        path: file.path,
        title: scalarString(fm.title) ?? file.basename,
        order: finiteOrder(fm.order),
        goal: scalarString(fm.goal),
        conflict: scalarString(fm.conflict),
        outcome: scalarString(fm.outcome),
        status: scalarString(fm.status) ?? "planned",
        unsupportedProperties: unsupportedTextProperties(fm, ["goal", "conflict", "outcome"]),
        frontmatter: fm,
        mtime: versionBefore,
        links: extractWikilinks(raw ?? ""),
        contentSha256,
        metadataSha256,
        readError,
        parseError,
        fileCreatedTime: parsed.ctime,
      };
      return { bucket: "arc", record, invalid };
    }
    if (type === "change") {
      const relationForm = this.relationForm(file, fm, ["chapter", "characters", "prior"], resolveLinkCached);
      const chapter = resolveProperty(fm.chapter);
      const characters = normalizeStringList(fm.characters).map((value) => resolveProperty(value) ?? linkTarget(value));
      const prior = normalizeStringList(fm.prior).map((value) => resolveProperty(value) ?? `missing:${linkTarget(value)}`);
      const record: ChangeRecord = {
        path: file.path,
        title: scalarString(fm.title) ?? file.basename,
        status: scalarString(fm.status) ?? "",
        chapter,
        evidence: scalarString(fm.evidence),
        characters,
        pressure: scalarString(fm.pressure),
        options: scalarString(fm.options),
        plan: scalarString(fm.plan),
        choice: scalarString(fm.choice),
        inaction: scalarString(fm.inaction),
        action: scalarString(fm.action),
        consequence: scalarString(fm.consequence),
        cost: scalarString(fm.cost),
        after: scalarString(fm.after),
        prior,
        unsupportedProperties: unsupportedTextProperties(fm),
        frontmatter: fm,
        ...relationForm,
        mtime: versionBefore,
        links: extractWikilinks(raw ?? ""),
        contentSha256,
        metadataSha256,
        readError,
        parseError,
        fileCreatedTime: parsed.ctime,
      };
      return { bucket: "change", record, invalid };
    }
    return { bucket: "none", invalid };
  }

  private alignEntriesWithSnapshot(
    outcomes: ReadonlyArray<{ file: TFile; parsed: ParsedSnapshotFile; built: { bucket: SnapshotRecordBucket; record?: SnapshotRecord; invalid?: VaultIssue } }>,
    snapshot: VaultSnapshot,
  ): Map<string, FileSnapshotEntry> {
    const recordsByPath = new Map<string, SnapshotRecord>();
    for (const record of snapshot.chapters) recordsByPath.set(record.path, record);
    for (const record of snapshot.entities) recordsByPath.set(record.path, record);
    for (const record of snapshot.threads) recordsByPath.set(record.path, record);
    for (const record of snapshot.arcs) recordsByPath.set(record.path, record);
    for (const record of snapshot.changes) recordsByPath.set(record.path, record);
    const invalidByPath = new Map(snapshot.invalid.map((issue) => [issue.path, issue]));
    const entries = new Map<string, FileSnapshotEntry>();
    for (const outcome of outcomes) {
      entries.set(outcome.file.path, {
        path: outcome.file.path,
        bucket: outcome.built.bucket,
        record: recordsByPath.get(outcome.file.path) ?? outcome.built.record,
        invalid: invalidByPath.get(outcome.file.path) ?? outcome.built.invalid,
        parsed: outcome.parsed,
      });
    }
    return entries;
  }

  /** 判断解析结果是否足以复用上一条记录对象（不做跨文件链接解析）。 */
  private sameParsedRecordInput(previous: ParsedSnapshotFile, current: ParsedSnapshotFile): boolean {
    return previous.raw === current.raw
      && previous.consistentRaw === current.consistentRaw
      && previous.contentSha256 === current.contentSha256
      && previous.metadataSha256 === current.metadataSha256
      && previous.wordCount === current.wordCount
      && previous.parseError === current.parseError
      && previous.readError === current.readError
      && previous.usedNativeFallback === current.usedNativeFallback
      && previous.recordType === current.recordType
      && previous.chapterLike === current.chapterLike
      && previous.parsedFromRaw === current.parsedFromRaw
      && previous.bodySha256 === current.bodySha256
      && previous.fm === current.fm
      && previous.bodyLinks === current.bodyLinks
      && previous.mtime === current.mtime
      && previous.size === current.size
      && previous.ctime === current.ctime;
  }

  async loadSnapshot(project: ProjectRecord, includeBodies = true, freshReads = false, signal?: AbortSignal, revalidateReads = false): Promise<VaultSnapshot> {
    const throwIfAborted = () => {
      if (signal?.aborted) throw new DOMException("快照读取已取消", "AbortError");
    };
    throwIfAborted();
    this.rebuildLinkNameIndex();
    const files = this.snapshotProjectFiles(this.vault.getMarkdownFiles(), project);
    this.snapshotRawCache.retainOnly(new Set(files.map((file) => file.path)));
    const versionBeforeAll = files.map((file) => [file.path, file.stat.mtime, file.stat.size] as const);
    // P3-01：用户主动刷新时绕过 stat 复用并重新校验可读性；直读失败回退 vault.read（精确读盘）
    // 而非 cachedRead，确保权限撤销/同 stat 改写不被缓存旧内容掩盖；正常热重载仍保留 stat 复用。
    const directRead = includeBodies && !freshReads
      ? this.directSnapshotReader(revalidateReads ? "read" : "cached")
      : undefined;
    const previousEntries = directRead && !revalidateReads ? this.snapshotState?.entries : undefined;
    // 桌面直读路径：热重载时 stat 完全未变的文件直接复用上次原文，避免重复读盘；
    // freshReads 与无 adapter 环境仍逐文件读取，保持原有精确原文校验。
    const readRaw = directRead
      ? (file: TFile) => {
        const previous = previousEntries?.get(file.path)?.parsed;
        const ctime = Number.isFinite(file.stat.ctime) ? file.stat.ctime : undefined;
        if (previous && previous.raw !== undefined && previous.readError === undefined
          && previous.mtime === file.stat.mtime && previous.size === file.stat.size
          && previous.ctime === ctime) {
          return Promise.resolve(previous.raw);
        }
        return directRead(file);
      }
      : undefined;
    const parsedOutcomes = await Promise.all(files.map(async (file) => {
      throwIfAborted();
      const parsed = await this.parseSnapshotFile(file, project, includeBodies, freshReads, readRaw);
      throwIfAborted();
      return { file, parsed };
    }));
    throwIfAborted();
    const nativeLinks = this.nativeLinksValue(files);
    // 短链歧义依赖全库 Markdown basename 与 aliases，包括作品外笔记。
    const globalLinkNames = [...(this.linkNameIndex ?? new Map<string, number>())]
      .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    const allVaultFiles = this.allVaultFilesValue(this.vault.getMarkdownFiles());
    const signatureParts = this.signatureInputsParts(
      project, includeBodies, versionBeforeAll, nativeLinks, globalLinkNames, allVaultFiles,
    );
    const signatureInputsKey = signatureParts.signatureInputsKey;
    // 热全量无变化快速路径：原文/版本/元数据/链接名全部一致时不重建记录、不序列化大签名。
    if (!freshReads && this.snapshotState) {
      const previousState = this.snapshotState;
      const hasNativeFallback = parsedOutcomes.some((outcome) => outcome.parsed.usedNativeFallback);
      const sameOrder = previousState.order.length === files.length
        && files.every((file, index) => previousState.order[index] === file.path);
      if (!hasNativeFallback
        && sameOrder
        && previousState.projectPath === project.path
        && previousState.folder === project.folder
        && previousState.chapterFolder === project.chapterFolder
        && previousState.includeBodies === includeBodies
        && previousState.signatureInputsKey === signatureInputsKey
        && parsedOutcomes.every(({ file, parsed }) => {
          const entry = previousState.entries.get(file.path);
          if (!entry) return false;
          const previous = entry.parsed;
          return previous.raw === parsed.raw
            && previous.consistentRaw === parsed.consistentRaw
            && previous.contentSha256 === parsed.contentSha256
            && previous.metadataSha256 === parsed.metadataSha256
            && previous.wordCount === parsed.wordCount
            && previous.parseError === parsed.parseError
            && previous.readError === parsed.readError
            && previous.usedNativeFallback === parsed.usedNativeFallback
            && previous.mtime === parsed.mtime
            && previous.size === parsed.size
            && previous.ctime === parsed.ctime;
        })) {
        const sameProject = signatureJson(project) === previousState.projectSignature;
        const snapshot = sameProject ? previousState.snapshot : { ...previousState.snapshot, project };
        if (!sameProject) {
          this.snapshotState = { ...previousState, projectSignature: signatureJson(project), snapshot };
        }
        this.snapshotResultSignature = previousState.signature;
        this.snapshotResult = snapshot;
        return snapshot;
      }
    }
    // 记录级复用：原文派生与链接解析输入均未变时，未变文件直接复用旧记录，
    // 只对变化文件执行 buildSnapshotRecord（冷全量无变化时几乎零构建）。
    const reuseState = this.snapshotState;
    const canReuseRecords = Boolean(reuseState)
      && !parsedOutcomes.some((outcome) => outcome.parsed.usedNativeFallback)
      && reuseState!.projectPath === project.path
      && reuseState!.folder === project.folder
      && reuseState!.chapterFolder === project.chapterFolder
      && reuseState!.includeBodies === includeBodies
      && reuseState!.signatureInputsKey === signatureInputsKey;
    let allRecordsReused = canReuseRecords;
    const outcomes = parsedOutcomes.map(({ file, parsed }) => {
      const previousEntry = canReuseRecords ? reuseState!.entries.get(file.path) : undefined;
      if (previousEntry && this.sameParsedRecordInput(previousEntry.parsed, parsed)) {
        return {
          file,
          parsed,
          built: { bucket: previousEntry.bucket, record: previousEntry.record, invalid: previousEntry.invalid },
        };
      }
      allRecordsReused = false;
      return { file, parsed, built: this.buildSnapshotRecord(file, parsed, project) };
    });
    const chapters: ChapterRecord[] = [];
    const entities: EntityRecord[] = [];
    const threads: ForeshadowRecord[] = [];
    const arcs: ArcRecord[] = [];
    const changes: ChangeRecord[] = [];
    const invalid: VaultSnapshot["invalid"] = [];
    const nativeFallback: Array<[string, Record<string, unknown>]> = [];
    // 记录分桶与状态条目一次遍历完成，避免再次遍历 outcomes 重建 Map。
    const entries = new Map<string, FileSnapshotEntry>();
    for (const outcome of outcomes) {
      if (outcome.parsed.usedNativeFallback) nativeFallback.push([outcome.file.path, outcome.parsed.fm]);
      if (outcome.built.invalid) invalid.push(outcome.built.invalid);
      entries.set(outcome.file.path, {
        path: outcome.file.path,
        bucket: outcome.built.bucket,
        record: outcome.built.record,
        invalid: outcome.built.invalid,
        parsed: outcome.parsed,
      });
      const record = outcome.built.record;
      if (!record) continue;
      switch (outcome.built.bucket) {
        case "chapter": chapters.push(record as ChapterRecord); break;
        case "entity": entities.push(record as EntityRecord); break;
        case "foreshadow": threads.push(record as ForeshadowRecord); break;
        case "arc": arcs.push(record as ArcRecord); break;
        case "change": changes.push(record as ChangeRecord); break;
        default: break;
      }
    }
    const signature = allRecordsReused && reuseState
      ? reuseState.signature
      : this.computeSnapshotSignature(
        signatureParts.signaturePrefix, signatureParts.allVaultFilesJson, nativeFallback,
        chapters, entities, threads, arcs, changes, invalid,
      );
    const signatureInputsKeyWithFallback = nativeFallback.length === 0
      ? signatureInputsKey
      : `${signatureParts.signaturePrefix}${signatureJson(nativeFallback)},${signatureParts.allVaultFilesJson}]`;
    if (!freshReads && this.snapshotResultSignature === signature && this.snapshotResult) {
      // 项目发现可能只更新可选的写入保护哈希；保留旧记录数组与引用。
      const snapshot = { ...this.snapshotResult, project };
      const previousState = this.snapshotState;
      if (previousState && previousState.projectPath === project.path
        && previousState.folder === project.folder && previousState.chapterFolder === project.chapterFolder
        && previousState.includeBodies === includeBodies && previousState.signature === signature) {
        this.snapshotState = { ...previousState, projectSignature: signatureJson(project), snapshot };
      } else {
        this.snapshotState = {
          projectPath: project.path,
          folder: project.folder,
          chapterFolder: project.chapterFolder,
          includeBodies,
          entries: this.alignEntriesWithSnapshot(outcomes, snapshot),
          order: files.map((file) => file.path),
          signature,
          signatureInputsKey: signatureInputsKeyWithFallback,
          projectSignature: signatureJson(project),
          snapshot,
        };
      }
      return snapshot;
    }
    const snapshot: VaultSnapshot = { project, chapters, entities, threads, arcs, changes, invalid };
    if (!freshReads) {
      this.snapshotResultSignature = signature;
      this.snapshotResult = snapshot;
    }
    this.snapshotState = {
      projectPath: project.path,
      folder: project.folder,
      chapterFolder: project.chapterFolder,
      includeBodies,
      entries,
      order: files.map((file) => file.path),
      signature,
      signatureInputsKey: signatureInputsKeyWithFallback,
      projectSignature: signatureJson(project),
      snapshot,
    };
    this.snapshotGeneration += 1;
    return snapshot;
  }

  private normalizeRefreshPaths(changes: readonly SnapshotFileChangeInput[]): Set<string> {
    const paths = new Set<string>();
    for (const change of changes) {
      if (typeof change === "string") {
        const path = change.trim();
        if (path) paths.add(path);
        continue;
      }
      for (const value of [change.path, change.oldPath]) {
        if (typeof value === "string" && value.trim()) paths.add(value.trim());
      }
    }
    return paths;
  }

  private async performIncrementalRefresh(
    project: ProjectRecord,
    eventPaths: ReadonlySet<string>,
    options: SnapshotRefreshOptions,
    state: SnapshotState,
  ): Promise<SnapshotRefreshResult> {
    const throwIfAborted = () => {
      if (options.signal?.aborted) throw new DOMException("快照刷新已取消", "AbortError");
    };
    throwIfAborted();
    if (eventPaths.has(project.path)) throw new SnapshotRefreshFallbackError("project-index-changed");
    const generation = this.snapshotGeneration;
    const allFilesBefore = this.vault.getMarkdownFiles();
    const projectFilesBefore = this.snapshotProjectFiles(allFilesBefore, project);
    const projectFileByPath = new Map(projectFilesBefore.map((file) => [file.path, file]));
    const currentProjectPaths = new Set(projectFilesBefore.map((file) => file.path));
    // 全库文件签名与后续快照签名复用同一份值，避免重复遍历与序列化。
    const allVaultFiles = this.allVaultFilesValue(allFilesBefore);
    const allVaultFilesJson = signatureJson(allVaultFiles);
    const vaultSignatureBefore = allVaultFilesJson;
    const versionBeforeAll = projectFilesBefore.map((file) => [file.path, file.stat.mtime, file.stat.size] as const);

    // 事件路径 + 当前文件集合/stat 差异共同决定重读集合，caller 漏事件也不会漏更新。
    const changed = new Set(eventPaths);
    for (const path of state.entries.keys()) {
      if (!currentProjectPaths.has(path)) changed.add(path);
    }
    for (const path of currentProjectPaths) {
      if (!state.entries.has(path)) changed.add(path);
    }
    for (const file of projectFilesBefore) {
      const entry = state.entries.get(file.path);
      if (entry && (entry.parsed.mtime !== file.stat.mtime || entry.parsed.size !== file.stat.size)) {
        changed.add(file.path);
      }
    }
    for (const path of changed) {
      if (path === project.path) throw new SnapshotRefreshFallbackError("project-index-changed");
    }

    const linkIndexChanged = this.updateLinkNameIndex(allFilesBefore, changed);
    const entries = new Map(state.entries);
    const refreshedPaths = new Set<string>();
    const readFresh = Boolean(options.freshReads);
    const directRead = readFresh ? undefined : this.directSnapshotReader();
    const loadProjectFile = async (file: TFile) => {
      throwIfAborted();
      const parsed = await this.parseSnapshotFile(file, project, true, readFresh, directRead);
      throwIfAborted();
      if (parsed.readError) throw new SnapshotRefreshFallbackError("read-error", parsed.readError);
      const built = this.buildSnapshotRecord(file, parsed, project);
      entries.set(file.path, {
        path: file.path,
        bucket: built.bucket,
        record: built.record,
        invalid: built.invalid,
        parsed,
      });
      refreshedPaths.add(file.path);
    };

    for (const path of changed) {
      if (path === project.path) continue;
      const file = projectFileByPath.get(path);
      if (file) {
        await loadProjectFile(file);
      } else if (entries.has(path)) {
        entries.delete(path);
        this.snapshotRawCache.delete(path);
        refreshedPaths.add(path);
      }
    }
    // 保底：当前项目内每个文件都必须有对应条目。
    for (const file of projectFilesBefore) {
      if (!entries.has(file.path)) await loadProjectFile(file);
    }
    for (const path of [...entries.keys()]) {
      if (!currentProjectPaths.has(path)) {
        entries.delete(path);
        this.snapshotRawCache.delete(path);
      }
    }

    // 链接名/路径集合变化会影响已有记录的关系/正文链接解析；复用已解析正文，
    // 只重建受解析结果影响的记录，不重新读盘或重复解析 YAML。
    if (linkIndexChanged) {
      for (const file of projectFilesBefore) {
        if (refreshedPaths.has(file.path)) continue;
        const entry = entries.get(file.path);
        if (!entry) continue;
        if (entry.bucket !== "chapter" && entry.bucket !== "foreshadow" && entry.bucket !== "change") continue;
        const built = this.buildSnapshotRecord(file, entry.parsed, project);
        entries.set(file.path, {
          path: file.path,
          bucket: built.bucket,
          record: built.record,
          invalid: built.invalid,
          parsed: entry.parsed,
        });
      }
    }

    throwIfAborted();
    // 刷新期间 vault 文件集合/版本/元数据缓存签名若变化，回退全量，不返回混合状态。
    const allFilesAfter = this.vault.getMarkdownFiles();
    if (this.vaultFilesSignature(allFilesAfter) !== vaultSignatureBefore) {
      throw new SnapshotRefreshFallbackError("vault-signature-mismatch");
    }
    if (this.snapshotGeneration !== generation || this.snapshotState !== state) {
      throw new SnapshotRefreshFallbackError("concurrent-refresh");
    }

    const chapters: ChapterRecord[] = [];
    const entities: EntityRecord[] = [];
    const threads: ForeshadowRecord[] = [];
    const arcs: ArcRecord[] = [];
    const changes: ChangeRecord[] = [];
    const invalid: VaultIssue[] = [];
    const nativeFallback: Array<[string, Record<string, unknown>]> = [];
    for (const file of projectFilesBefore) {
      const entry = entries.get(file.path);
      if (!entry) continue;
      if (entry.parsed.usedNativeFallback) nativeFallback.push([file.path, entry.parsed.fm]);
      if (entry.invalid) invalid.push(entry.invalid);
      if (!entry.record) continue;
      switch (entry.bucket) {
        case "chapter": chapters.push(entry.record as ChapterRecord); break;
        case "entity": entities.push(entry.record as EntityRecord); break;
        case "foreshadow": threads.push(entry.record as ForeshadowRecord); break;
        case "arc": arcs.push(entry.record as ArcRecord); break;
        case "change": changes.push(entry.record as ChangeRecord); break;
        default: break;
      }
    }
    const nativeLinks = this.nativeLinksValue(projectFilesBefore);
    const globalLinkNames = [...(this.linkNameIndex ?? new Map<string, number>())]
      .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    const signatureParts = this.signatureInputsParts(
      project, true, versionBeforeAll, nativeLinks, globalLinkNames, allVaultFiles, allVaultFilesJson,
    );
    const signature = this.computeSnapshotSignature(
      signatureParts.signaturePrefix, signatureParts.allVaultFilesJson, nativeFallback,
      chapters, entities, threads, arcs, changes, invalid,
    );
    let reusedPaths = 0;
    for (const path of entries.keys()) {
      if (!refreshedPaths.has(path)) reusedPaths += 1;
    }

    if (signature === state.signature && state.snapshot) {
      // 内容签名一致：沿用旧快照与旧记录引用（不把新对象交给派生缓存）。
      const sameProject = signatureJson(project) === state.projectSignature;
      const snapshot = sameProject ? state.snapshot : { ...state.snapshot, project };
      if (!sameProject) {
        this.snapshotState = { ...state, projectSignature: signatureJson(project), snapshot };
      }
      return {
        snapshot,
        mode: "incremental",
        refreshedPaths: [...refreshedPaths],
        reusedPaths,
        unchanged: true,
      };
    }

    const snapshot: VaultSnapshot = { project, chapters, entities, threads, arcs, changes, invalid };
    this.snapshotResultSignature = signature;
    this.snapshotResult = snapshot;
    this.snapshotState = {
      projectPath: project.path,
      folder: project.folder,
      chapterFolder: project.chapterFolder,
      includeBodies: true,
      entries,
      order: projectFilesBefore.map((file) => file.path),
      signature,
      signatureInputsKey: nativeFallback.length === 0
        ? signatureParts.signatureInputsKey
        : `${signatureParts.signaturePrefix}${signatureJson(nativeFallback)},${signatureParts.allVaultFilesJson}]`,
      projectSignature: signatureJson(project),
      snapshot,
    };
    this.snapshotRawCache.retainOnly(new Set(projectFilesBefore.map((file) => file.path)));
    this.snapshotGeneration += 1;
    return {
      snapshot,
      mode: "incremental",
      refreshedPaths: [...refreshedPaths],
      reusedPaths,
      unchanged: false,
    };
  }

  /**
   * 单文件/多文件增量刷新：只重读事件涉及的项目文件，复用未变记录引用；
   * 任一读取失败、并发签名变化或前置条件不满足时记录日志并回退全量 loadSnapshot。
   */
  async refreshSnapshotFiles(
    project: ProjectRecord,
    changes: readonly SnapshotFileChangeInput[] = [],
    options: SnapshotRefreshOptions = {},
  ): Promise<SnapshotRefreshResult> {
    const eventPaths = this.normalizeRefreshPaths(changes);
    const fullFallback = async (reason: string): Promise<SnapshotRefreshResult> => {
      const snapshot = await this.loadSnapshot(project, true, Boolean(options.freshReads), options.signal);
      const refreshedPaths = this.snapshotState?.order ?? [];
      return {
        snapshot,
        mode: "full",
        refreshedPaths: [...refreshedPaths],
        reusedPaths: 0,
        unchanged: false,
        fallbackReason: reason,
      };
    };
    if (!this.incrementalRefreshEnabled || options.forceFull || options.incremental === false) {
      const reason = options.forceFull ? "force-full" : "incremental-disabled";
      return fullFallback(reason);
    }
    const state = this.snapshotState;
    if (!state) return fullFallback("no-baseline");
    if (!state.includeBodies) return fullFallback("include-bodies-required");
    if (state.projectPath !== project.path || state.folder !== project.folder || state.chapterFolder !== project.chapterFolder) {
      return fullFallback("project-scope-changed");
    }
    if (eventPaths.has(project.path)) return fullFallback("project-index-changed");
    try {
      return await this.performIncrementalRefresh(project, eventPaths, options, state);
    } catch (error) {
      if ((error instanceof DOMException && error.name === "AbortError") || options.signal?.aborted) throw error;
      const reason = error instanceof SnapshotRefreshFallbackError
        ? error.reason
        : `incremental-error: ${errorMessage(error)}`;
      console.warn(`Moxu: 快照增量刷新失败，已回退全量重载（${reason}）`, error);
      return fullFallback(reason);
    }
  }

  /** 单文件刷新便捷入口；Git/外部修改事件只需传路径。 */
  async refreshSnapshotFile(
    project: ProjectRecord,
    path: string,
    options: SnapshotRefreshOptions = {},
  ): Promise<SnapshotRefreshResult> {
    return this.refreshSnapshotFiles(project, [path], options);
  }

  async updateProperty(
    path: string,
    key: string,
    value: unknown,
    expected?: number | FileVersion,
  ): Promise<void> {
    await this.updateProperties(path, { [key]: value }, expected);
  }

  private assertVersion(file: TFile, raw: string, expected?: number | FileVersion): void {
    if (expected && typeof expected === "object" && !expected.metadataSha256 && !expected.contentSha256) {
      throw new Error(`《${file.basename}》缺少已校验的读取哈希；为避免覆盖，已停止写入。请刷新作品扫描后重试。`);
    }
    const expectedMtime = typeof expected === "number" ? expected : expected?.mtime;
    const metadataHash = typeof expected === "object" ? expected?.metadataSha256 : undefined;
    const expectedHash = typeof expected === "object"
      ? metadataHash ?? expected?.contentSha256
      : undefined;
    // A metadata hash deliberately permits newer prose saves. mtime remains a
    // guard only for legacy callers that cannot identify the YAML region.
    if (!metadataHash && expectedMtime !== undefined && file.stat.mtime !== expectedMtime) {
      throw new Error(`《${file.basename}》在读取后被修改。请刷新工作台，再执行操作。`);
    }
    if (expectedHash && this.versionHash(raw, typeof expected === "object" ? expected : undefined) !== expectedHash) {
      throw new Error(metadataHash
        ? `《${file.basename}》的属性区在读取后已变化（YAML SHA-256 不一致）。表单草稿仍保留，请载入最新内容后再保存。`
        : `《${file.basename}》的内容在读取后已变化（SHA-256 不一致）。表单草稿仍保留，请载入最新内容后再保存。`);
    }
  }

  async preflightVersion(path: string, expected?: number | FileVersion): Promise<void> {
    if (expected === undefined) return;
    const file = this.vault.getFileByPath(path);
    if (!file) throw new Error(`文件不存在：${path}`);
    this.assertVersion(file, await this.vault.read(file), expected);
  }

  private assertPropertyValues(raw: string, path: string, values: Record<string, unknown>): void {
    const file = this.vault.getFileByPath(path);
    const label = file?.basename ?? path.split("/").pop()?.replace(/\.md$/i, "") ?? path;
    const fm = parseFrontmatter(raw);
    if (fm) assertSupportedProperties(fm, Object.keys(values), label);
    if (Object.hasOwn(values, "aliases")) {
      const beforeAliases = fm?.aliases;
      if (beforeAliases && !Array.isArray(beforeAliases) && typeof beforeAliases !== "string") {
        throw new Error("现有 aliases 是复杂结构；为避免误改，请先在 Obsidian 原生属性面板整理。");
      }
      const oldAliases = new Set(normalizeStringList(beforeAliases).map(normalizeLinkName));
      const added = normalizeStringList(values.aliases)
        .filter((alias) => !oldAliases.has(normalizeLinkName(alias)));
      this.assertUniqueLinkNames(added, path);
    }
  }

  private transformPropertyWrite(raw: string, path: string, values: Record<string, unknown>): string {
    this.assertPropertyValues(raw, path, values);
    return transformProperties(raw, values);
  }

  async updateProperties(
    path: string,
    values: Record<string, unknown>,
    expected?: number | FileVersion,
  ): Promise<void> {
    const file = this.vault.getFileByPath(path);
    if (!file) throw new Error(`文件不存在：${path}`);
    const assertCurrent = (raw?: string) => {
      if (raw !== undefined) this.assertVersion(file, raw, expected);
      else if (typeof expected === "number" && file.stat.mtime !== expected) {
        throw new Error(`《${file.basename}》在读取后被修改。请刷新工作台，再执行操作。`);
      }
    };
    if (expected && typeof expected === "object" && !expected.metadataSha256 && !expected.contentSha256) {
      this.assertVersion(file, await this.vault.read(file), expected);
    }
    assertCurrent();
    // process() supplies the latest editor content; transform only the target
    // properties so a concurrent prose edit is not overwritten by a stale read.
    await this.vault.process(file, (raw) => {
      // Re-check after process queues the write, closing the gap between the
      // first stat check and the actual transform.
      assertCurrent(raw);
      return this.transformPropertyWrite(raw, path, values);
    });
  }

  private async assertBatchWritable(path: string, file: TFile): Promise<void> {
    const adapter = this.vault.adapter as unknown as { getFullPath?: (normalizedPath: string) => string };
    if (typeof adapter.getFullPath !== "function") return;
    let absolutePath: string;
    try {
      absolutePath = adapter.getFullPath(path);
    } catch (error) {
      throw new Error(`《${file.basename}》无法定位磁盘路径，已在写入前停止：${errorMessage(error)}`);
    }
    // 仅对桌面文件系统的真实绝对路径做权限预检；测试/移动适配器没有可检查
    // 的 POSIX 路径时不伪造结果，实际 process 写入仍会检查并可能失败。
    if (!absolutePath || !/^(?:\/|[A-Za-z]:[\\/])/.test(absolutePath)) return;
    try {
      await accessPath(absolutePath, fsConstants.W_OK);
    } catch (error) {
      const code = typeof error === "object" && error !== null && "code" in error
        ? String((error as { code: unknown }).code) : "";
      const reason = code === "EACCES" || code === "EROFS" || code === "EPERM"
        ? "文件只读或当前用户没有写入权限"
        : `写入前权限检查失败${code ? `（${code}）` : ""}`;
      throw new Error(`《${file.basename}》${reason}，整批未写入。`);
    }
  }

  private async readBatchBytes(file: TFile): Promise<Uint8Array> {
    if (typeof this.vault.readBinary === "function") {
      return new Uint8Array(await this.vault.readBinary(file));
    }
    return new TextEncoder().encode(await this.vault.read(file));
  }

  /**
   * 批量单字段属性写入的尽力补偿事务。
   *
   * 边界仅限传入的 Markdown 目标；不写 data.json、不创建持久事务日志。
   * 所有目标先完成读取、完整哈希、字段转换和可写性预检，再顺序写入。
   * 任一写入失败后逆序恢复已尝试文件的原始字节；若发现未知外部修改或恢复
   * 写入失败，则保留现场并列入 rollbackFailures，绝不静默宣称全部恢复。
   */
  updatePropertiesAtomically(
    targets: readonly PropertyBatchTarget[],
    key: string,
    value: unknown,
  ): Promise<PropertyBatchResult> {
    const run = async (): Promise<PropertyBatchResult> => {
      if (!targets.length) return { updated: 0, failed: [], rollbackFailures: [] };
      const uniquePaths = new Set<string>();
      const prepared: PreparedPropertyBatchEntry[] = [];
      let currentTarget = targets[0];
      try {
        for (const target of targets) {
          currentTarget = target;
          if (uniquePaths.has(target.path)) throw new Error(`批量目标重复：${target.path}`);
          uniquePaths.add(target.path);
          const file = this.vault.getFileByPath(target.path);
          if (!file) throw new Error(`文件不存在：${target.path}`);
          if (!target.expected.contentSha256) {
            throw new Error(`《${file.basename}》缺少完整内容哈希；为避免覆盖并发修改，整批未写入。`);
          }
          await this.assertBatchWritable(target.path, file);
          const originalBytes = await this.readBatchBytes(file);
          // ignoreBOM=true 让 BOM 保留在字符串中，后续局部 YAML 改写与回滚
          // 都不会悄悄丢掉文件头。
          const originalRaw = new TextDecoder("utf-8", { ignoreBOM: true }).decode(originalBytes);
          this.assertVersion(file, originalRaw, target.expected);
          const nextRaw = this.transformPropertyWrite(originalRaw, target.path, { [key]: value });
          const nextBytes = new TextEncoder().encode(nextRaw);
          // UTF-8 原文应可无损往返；无法验证字节保真时宁可整批不写。
          if (!sameBytes(new TextEncoder().encode(originalRaw), originalBytes)) {
            throw new Error(`《${file.basename}》不是可无损处理的 UTF-8 Markdown；为避免改变原文字节，整批未写入。`);
          }
          prepared.push({
            file,
            expected: target.expected,
            originalBytes,
            originalRaw,
            writtenBytes: nextBytes,
            writtenRaw: nextRaw,
          });
        }
      } catch (error) {
        const path = currentTarget.path;
        const file = this.vault.getFileByPath(path);
        return {
          updated: 0,
          failed: [{ path, title: file?.basename ?? path, reason: errorMessage(error) }],
          rollbackFailures: [],
        };
      }

      let attempted = 0;
      const rollbackFailures: PropertyBatchFailure[] = [];
      let primaryFailure: PropertyBatchFailure | undefined;
      for (const entry of prepared) {
        try {
          // 保留公共写入口，确保实机故障注入与单章保存走同一校验链。
          await this.updateProperty(entry.file.path, key, value, entry.expected);
          attempted += 1;
        } catch (error) {
          attempted += 1;
          primaryFailure = {
            path: entry.file.path,
            title: entry.file.basename,
            reason: errorMessage(error),
          };
          break;
        }
      }

      if (!primaryFailure) {
        return { updated: attempted, failed: [], rollbackFailures: [] };
      }

      // 包含抛错的当前次：若写入实际已落盘，也必须恢复。是否需要恢复由回滚
      // 前的字节比较决定；失败前未改动的文件不会被多余写一次。
      for (let index = attempted - 1; index >= 0; index -= 1) {
        const entry = prepared[index];
        let current: Uint8Array;
        try {
          current = await this.readBatchBytes(entry.file);
        } catch (error) {
          rollbackFailures.push({
            path: entry.file.path,
            title: entry.file.basename,
            reason: `回滚失败：无法读取当前内容，未覆盖任何新修改；请从备份或原文手动恢复。${errorMessage(error)}`,
          });
          continue;
        }
        if (sameBytes(current, entry.originalBytes)) continue;
        if (!sameBytes(current, entry.writtenBytes)) {
          rollbackFailures.push({
            path: entry.file.path,
            title: entry.file.basename,
            reason: "回滚失败：文件在本批写入后又出现无法确认的外部修改；为避免覆盖新内容，未自动恢复，请人工核对并恢复原始内容。",
          });
          continue;
        }
        try {
          if (typeof this.vault.process === "function") {
            await this.vault.process(entry.file, (latestRaw) => {
              if (latestRaw !== entry.writtenRaw) {
                throw new Error("回滚时发现文件内容已不是本批写入结果，可能存在外部修改");
              }
              return entry.originalRaw;
            });
          } else {
            if (typeof this.vault.modifyBinary !== "function") throw new Error("当前适配器不支持恢复写入");
            await this.vault.modifyBinary(entry.file, entry.originalBytes.slice().buffer);
          }
          const restored = await this.readBatchBytes(entry.file);
          if (!sameBytes(restored, entry.originalBytes)) {
            throw new Error("恢复后读取的字节与原始快照不一致");
          }
        } catch (error) {
          rollbackFailures.push({
            path: entry.file.path,
            title: entry.file.basename,
            reason: `回滚失败：自动恢复原始字节未成功，请立即从备份或原文手动核对恢复。${errorMessage(error)}`,
          });
        }
      }

      const failure = primaryFailure;
      if (rollbackFailures.length) {
        failure.reason = `${failure.reason}；另有 ${rollbackFailures.length} 个文件回滚失败：${rollbackFailures.map((item) => `《${item.title}》${item.reason}`).join("；")}`;
      } else {
        failure.reason = `${failure.reason}；本批已停止并恢复全部已尝试文件的原始字节。`;
      }
      return { updated: 0, failed: [failure], rollbackFailures };
    };

    const previous = this.propertyBatchQueue;
    let release: () => void = () => undefined;
    this.propertyBatchQueue = new Promise<void>((resolve) => { release = resolve; });
    return previous.catch(() => undefined).then(async () => {
      try { return await run(); }
      finally { release(); }
    });
  }

  /** 删除未知旧字段（R-06）：仅删顶层键，保留其它属性与正文；写入前校验版本。 */
  async removePropertyKeys(path: string, keys: readonly string[], expected?: number | FileVersion): Promise<void> {
    const file = this.vault.getFileByPath(path);
    if (!file) throw new Error(`文件不存在：${path}`);
    await this.vault.process(file, (raw) => {
      this.assertVersion(file, raw, expected);
      return removeTopLevelProperties(raw, keys);
    });
  }

  async updateOrder(path: string, order: number, expected?: number | FileVersion): Promise<void> {
    const file = this.vault.getFileByPath(path);
    if (!file) throw new Error(`文件不存在：${path}`);
    await this.vault.process(file, (raw) => {
      this.assertVersion(file, raw, expected);
      return updateOrderProperty(raw, order);
    });
  }

  open(path: string, newLeaf = false): Promise<void> {
    const file = this.vault.getFileByPath(path);
    if (!file) throw new Error(`文件不存在：${path}`);
    return this.app.workspace.getLeaf(newLeaf ? "split" : false).openFile(file);
  }

  displayTitle(path: string): string {
    if (path.startsWith("ambiguous:")) return `歧义：${path.slice("ambiguous:".length)}（需完整路径）`;
    if (path.startsWith("missing:")) return `未解析：${path.slice("missing:".length)}`;
    const file = this.vault.getFileByPath(path);
    return file?.basename ?? plainTitle(path);
  }
}
