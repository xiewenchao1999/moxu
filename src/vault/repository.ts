import { App, TFile, TFolder, normalizePath } from "obsidian";
import { access as accessPath, constants as fsConstants } from "node:fs/promises";
import { metadataPrefix, parseFrontmatter, parseFrontmatterForRead, removeTopLevelProperties, updateOrderProperty, updateProperties as transformProperties } from "../domain/frontmatter";
import { nativeYamlParser } from "../domain/native-yaml";
import { countWords, extractWikilinks, manuscriptBody, maskNonProseExamples, plainTitle, wikilinkTarget } from "../domain/manuscript";
import { assertSupportedProperties, finiteOrder, linkTarget, normalizeLinkName, normalizeStringList, scalarString, unsupportedTextProperties } from "../domain/properties";
import { isChapterNote, propertyLinkKey, propertyTargetPath } from "../domain/property-schema";
import type { ArcRecord, ChapterRecord, EntityRecord, FileVersion, ForeshadowRecord, ProjectRecord, VaultIssue } from "../domain/types";
import type { FolderCandidate } from "../domain/planning";
import type { ChangeRecord } from "../domain/changes";
import { sha256Hex } from "../knowledge/sha256";
import { RawContentCache } from "../domain/raw-content-cache";
import { signatureJson } from "../domain/signature";
import { reviewBodyFromRaw } from "../domain/review-fingerprint";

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
  constructor(private app: App) {}

  private get vault() { return this.app.vault; }
  private get metadata() { return this.app.metadataCache; }

  private metadataHashOrContent(raw: string): string {
    try { return sha256Hex(metadataPrefix(raw)); }
    catch { return sha256Hex(raw); }
  }

  private versionHash(raw: string, expected?: FileVersion): string | undefined {
    return expected?.metadataSha256 ? this.metadataHashOrContent(raw) : sha256Hex(raw);
  }

  private snapshotRawCache = new RawContentCache<{
    fm: Record<string, unknown>;
    contentSha256: string;
    metadataSha256?: string;
    wordCount: number;
    bodyLinks: { targets: string[]; links: string[] };
  }>();
  private linkNameIndex?: Map<string, number>;
  private snapshotResultSignature?: string;
  private snapshotResult?: VaultSnapshot;
  private propertyBatchQueue: Promise<unknown> = Promise.resolve();

  private rebuildLinkNameIndex(): void {
    const index = new Map<string, number>();
    for (const file of this.vault.getMarkdownFiles()) {
      const names = [file.basename, ...normalizeStringList(this.metadata.getFileCache(file)?.frontmatter?.aliases)];
      for (const name of new Set(names.map(normalizeLinkName).filter(Boolean))) {
        index.set(name, (index.get(name) ?? 0) + 1);
      }
    }
    this.linkNameIndex = index;
  }

  private isAmbiguousShortLink(target: string): boolean {
    const destination = target.split("|")[0].split("#")[0].trim().replace(/\.md$/i, "");
    if (!destination || destination.includes("/")) return false;
    return (this.linkNameIndex?.get(normalizeLinkName(destination)) ?? 0) > 1;
  }

  private extractBodyLinkTargets(raw: string): { targets: string[]; links: string[] } {
    const body = maskNonProseExamples(manuscriptBody(raw));
    const targets = [...body.matchAll(/(?<!!)\[\[([^\]]+)\]\]/g)].map((match) => match[1].split("|")[0].trim());
    const links = targets.map((target) => wikilinkTarget(target).replace(/\.md$/i, ""));
    return { targets, links: [...new Set(links)] };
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
    for (const target of targets) {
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

  private relationForm(file: TFile, fm: Record<string, unknown>, keys: string[]) {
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
        const resolvedPath = this.resolveLink(raw, file.path);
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

  async loadSnapshot(project: ProjectRecord, includeBodies = true, freshReads = false, signal?: AbortSignal): Promise<VaultSnapshot> {
    const throwIfAborted = () => {
      if (signal?.aborted) throw new DOMException("快照读取已取消", "AbortError");
    };
    throwIfAborted();
    this.rebuildLinkNameIndex();
    const chapters: ChapterRecord[] = [];
    const entities: EntityRecord[] = [];
    const threads: ForeshadowRecord[] = [];
    const arcs: ArcRecord[] = [];
    const changes: ChangeRecord[] = [];
    const invalid: VaultSnapshot["invalid"] = [];
    const files = this.vault.getMarkdownFiles().filter((file) =>
      file.path !== project.path && (
        this.isInside(file.path, project.folder) ||
        this.isInside(file.path, project.chapterFolder)
      ),
    );

    this.snapshotRawCache.retainOnly(new Set(files.map((file) => file.path)));
    const versionBeforeAll = files.map((file) => [file.path, file.stat.mtime, file.stat.size] as const);
    const nativeFallback = new Map<string, Record<string, unknown>>();
    await Promise.all(files.map(async (file) => {
      throwIfAborted();
      let raw: string | undefined;
      let parsed: Record<string, unknown> | null = null;
      let parsedFromRaw = false;
      let parseError: string | undefined;
      let readError: string | undefined;
      let usedNativeFallback = false;
      const versionBefore = file.stat.mtime;
      let cachedHashes: { contentSha256: string; metadataSha256?: string; wordCount: number; bodyLinks?: { targets: string[]; links: string[] } } | undefined;
      try {
        raw = includeBodies ? await (freshReads ? this.vault.read(file) : this.vault.cachedRead(file)) : "";
        throwIfAborted();
        if (file.stat.mtime !== versionBefore) {
          throw new Error("读取期间文件发生变化；为避免把旧内容用于写入保护，已要求重新刷新。");
        }
        const cached = this.snapshotRawCache.get(file.path, raw);
        if (cached) {
          parsed = cached.fm;
          parsedFromRaw = true;
          if (file.stat.mtime === versionBefore) {
            // Hash reuse is valid because raw matched the exact previous string.
            cachedHashes = cached;
          }
        } else {
          parsed = parseFrontmatterForRead(raw, nativeYamlParser());
          parsedFromRaw = true;
        }
      } catch (error) {
        throwIfAborted();
        const message = error instanceof Error ? error.message : String(error);
        if (raw === undefined) {
          readError = message;
        } else if (message.startsWith("读取期间")) {
          readError = message;
        } else {
          parseError = message;
        }
        parsed = this.frontmatter(file);
        usedNativeFallback = true;
      }

      // A successful raw read is the complete source for scalar fields,
      // including a genuinely absent frontmatter ({}). Only failed reads or
      // parse attempts may fall back to Obsidian's metadata cache.
      const fm = parsedFromRaw ? parsed ?? {} : this.frontmatter(file);
      if (usedNativeFallback) nativeFallback.set(file.path, fm);
      const consistentRaw = includeBodies && raw !== undefined && file.stat.mtime === versionBefore ? raw : undefined;
      const contentSha256 = consistentRaw !== undefined ? (cachedHashes?.contentSha256 ?? sha256Hex(consistentRaw)) : undefined;
      let metadataSha256: string | undefined = cachedHashes?.metadataSha256;
      if (consistentRaw !== undefined && metadataSha256 === undefined) {
        try { metadataSha256 = sha256Hex(metadataPrefix(consistentRaw)); }
        catch { metadataSha256 = contentSha256; }
      }
      const declaredType = parseError ? declaredTypeFromUnsafeRaw(raw) : undefined;
      const recordType = scalarString(fm.type) ?? declaredType;
      const chapterLike = isChapterNote(recordType, file.path, project.chapterFolder);
      const extractedBodyLinks = consistentRaw !== undefined && chapterLike
        ? cachedHashes?.bodyLinks ?? this.extractBodyLinkTargets(consistentRaw)
        : undefined;
      if (consistentRaw !== undefined && contentSha256 && parsedFromRaw && !cachedHashes) {
        const wordCount = raw ? countWords(raw) : 0;
        this.snapshotRawCache.set(file.path, consistentRaw, {
          fm, contentSha256, metadataSha256, wordCount,
          bodyLinks: extractedBodyLinks ?? { targets: [], links: [] },
        });
      }
      const type = recordType;
      const resolveProperty = (value: unknown): string | undefined => {
        const resolved = this.resolveLink(value, file.path);
        if (resolved || !linkTarget(value)) return resolved;
        return `missing:${linkTarget(value)}`;
      };
      const isChapter = isChapterNote(type, file.path, project.chapterFolder);
      // An opening `---` with no closing line may simply be a horizontal rule
      // at the start of the prose. The manuscript extractor preserves it as
      // body; do not block export merely because it looked like YAML at first.
      if (parseError?.startsWith("frontmatter 缺少单独的 --- 结束行")) parseError = undefined;
      if (isChapter && parseError) invalid.push({ path: file.path, message: parseError });
      if (isChapter && this.isInside(file.path, project.chapterFolder)) {
        const relationForm = this.relationForm(file, fm, ["pov", "characters", "location", "arc"]);
        // Extraction is raw-addressed; destination and ambiguity checks still
        // run against the current vault on every refresh.
        const bodyLinks = this.resolveBodyLinks(raw, file.path, extractedBodyLinks);
        const links = bodyLinks.links;
        const cacheLinks = this.metadata.getFileCache(file)?.links ?? [];
        const bodyTargetSet = new Set(links);
        const unresolved = cacheLinks
          .filter((link) => bodyTargetSet.has(wikilinkTarget(link.link || link.original)))
          .filter((link) => !this.metadata.getFirstLinkpathDest(link.link, file.path))
          .map((link) => link.displayText ?? link.original);
        chapters.push({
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
          wordCount: raw ? (cachedHashes?.wordCount ?? countWords(raw)) : 0,
          body: raw ?? "",
          readError,
          parseError: isChapter && parseError ? parseError : undefined,
          bodySha256: consistentRaw && !parseError
            ? (() => { const body = reviewBodyFromRaw(consistentRaw); return body.ok ? `sha256:${sha256Hex(body.body)}` : undefined; })()
            : undefined,
          fileCreatedTime: Number.isFinite(file.stat.ctime) ? file.stat.ctime : undefined,
          frontmatter: fm,
          ...relationForm,
          mtime: versionBefore,
          size: file.stat.size,
          contentSha256,
          metadataSha256,
        });
      } else if (type === "foreshadow") {
        const relationForm = this.relationForm(file, fm, ["planted", "payoff"]);
        threads.push({
          path: file.path,
          title: scalarString(fm.title) ?? file.basename,
          status: scalarString(fm.status) ?? "open",
          planted: this.resolveLink(fm.planted, file.path),
          payoff: this.resolveLink(fm.payoff, file.path),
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
          fileCreatedTime: Number.isFinite(file.stat.ctime) ? file.stat.ctime : undefined,
        });
      } else if (type === "character" || type === "location" || type === "background" || type === "entity" || type === "faction" || type === "item" || type === "rule") {
        entities.push({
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
          fileCreatedTime: Number.isFinite(file.stat.ctime) ? file.stat.ctime : undefined,
        });
      } else if (type === "arc") {
        arcs.push({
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
          fileCreatedTime: Number.isFinite(file.stat.ctime) ? file.stat.ctime : undefined,
        });
      } else if (type === "change") {
        const relationForm = this.relationForm(file, fm, ["chapter", "characters", "prior"]);
        const chapter = resolveProperty(fm.chapter);
        const characters = normalizeStringList(fm.characters).map((value) => resolveProperty(value) ?? linkTarget(value));
        const prior = normalizeStringList(fm.prior).map((value) => resolveProperty(value) ?? `missing:${linkTarget(value)}`);
        changes.push({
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
          fileCreatedTime: Number.isFinite(file.stat.ctime) ? file.stat.ctime : undefined,
        });
      }
    }));

    throwIfAborted();
    const nativeLinks = files.map((file) => [
      file.path,
      this.metadata.getFileCache(file)?.links?.map((link) => [link.link, link.original, link.displayText]),
    ]);
    // Short-link ambiguity depends on every Markdown basename and alias,
    // including notes outside this project. Include the global name index.
    const globalLinkNames = [...(this.linkNameIndex ?? new Map<string, number>())].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    const signature = signatureJson([
      projectSignatureRecord(project),
      includeBodies, versionBeforeAll, nativeLinks, globalLinkNames, [...nativeFallback.entries()],
      this.vault.getMarkdownFiles().map((file) => [file.path, file.stat.mtime, file.stat.size, this.metadata.getFileCache(file)?.frontmatter?.aliases]),
      chapters.map((item) => snapshotSignatureRecord(item as unknown as Record<string, unknown>)),
      entities.map((item) => snapshotSignatureRecord(item as unknown as Record<string, unknown>)),
      threads.map((item) => snapshotSignatureRecord(item as unknown as Record<string, unknown>)),
      arcs.map((item) => snapshotSignatureRecord(item as unknown as Record<string, unknown>)),
      changes.map((item) => snapshotSignatureRecord(item as unknown as Record<string, unknown>)),
      invalid,
    ]);
    if (!freshReads && this.snapshotResultSignature === signature && this.snapshotResult) {
      // Project discovery may carry fresh optional content hashes even when
      // chapter/entity results are unchanged. Keep those write-guard values
      // current without rebuilding the large record arrays.
      return { ...this.snapshotResult, project };
    }
    const snapshot = { project, chapters, entities, threads, arcs, changes, invalid };
    if (!freshReads) {
      this.snapshotResultSignature = signature;
      this.snapshotResult = snapshot;
    }
    return snapshot;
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
