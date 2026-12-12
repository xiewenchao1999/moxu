import { App, TFile, TFolder, normalizePath } from "obsidian";
import { metadataPrefix, parseFrontmatter, updateOrderProperty, updateProperties as transformProperties } from "../domain/frontmatter";
import { countWords, extractWikilinks, manuscriptBody, maskNonProseExamples, plainTitle, wikilinkTarget } from "../domain/manuscript";
import { assertSupportedProperties, finiteOrder, linkTarget, normalizeLinkName, normalizeStringList, scalarString, unsupportedTextProperties } from "../domain/properties";
import { propertyLinkKey, propertyTargetPath } from "../domain/property-schema";
import type { ArcRecord, ChapterRecord, EntityRecord, FileVersion, ForeshadowRecord, ProjectRecord, VaultIssue } from "../domain/types";
import type { FolderCandidate } from "../domain/planning";
import type { ChangeRecord } from "../domain/changes";
import { sha256Hex } from "../knowledge/sha256";

export interface VaultSnapshot {
  project: ProjectRecord;
  chapters: ChapterRecord[];
  entities: EntityRecord[];
  threads: ForeshadowRecord[];
  arcs: ArcRecord[];
  changes: ChangeRecord[];
  invalid: VaultIssue[];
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

  private linkNameIndex?: Map<string, number>;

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

  private resolveBodyLinks(raw: string | undefined, sourcePath: string): { linkedPaths: string[]; ambiguousLinks: string[]; links: string[] } {
    const body = raw === undefined ? "" : maskNonProseExamples(manuscriptBody(raw));
    const targets = [...body.matchAll(/(?<!!)\[\[([^\]]+)\]\]/g)].map((match) => match[1].split("|")[0].trim());
    const links = targets.map((target) => wikilinkTarget(target).replace(/\.md$/i, ""));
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
    return { linkedPaths: [...linkedPaths], ambiguousLinks: [...ambiguousLinks], links: [...new Set(links)] };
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
          // Do not pair newly read text with a newer mtime; the next explicit
          // refresh will load a consistent version.
          continue;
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
      projects.push({
        path: file.path,
        folder,
        title: scalarString(fm.title) ?? file.basename,
        chapterFolder: normalizePath(chapterFolder),
        exportFolder: normalizePath(scalarString(fm.exportFolder) ?? `${folder}/导出`),
        dailyGoal: finiteOrder(fm.dailyGoal) ?? 1000,
        premise: scalarString(fm.premise),
        frontmatter: fm,
        mtime: file.stat.mtime,
        contentSha256: freshRaw !== undefined ? sha256Hex(freshRaw) : undefined,
        metadataSha256: freshRaw !== undefined ? this.metadataHashOrContent(freshRaw) : undefined,
      });
    }
    return projects;
  }

  async loadSnapshot(project: ProjectRecord, includeBodies = true, freshReads = false): Promise<VaultSnapshot> {
    this.rebuildLinkNameIndex();
    const chapters: ChapterRecord[] = [];
    const entities: EntityRecord[] = [];
    const threads: ForeshadowRecord[] = [];
    const arcs: ArcRecord[] = [];
    const changes: ChangeRecord[] = [];
    const invalid: VaultSnapshot["invalid"] = [];
    const exportInsideChapters = this.isInside(project.exportFolder, project.chapterFolder);
    if (normalizePath(project.exportFolder) === normalizePath(project.chapterFolder)) {
      throw new Error("导出文件夹不能与正文文件夹相同；否则导出稿会被当成下一章。请在作品索引中把 exportFolder 改为正文目录之外的路径。");
    }
    const files = this.vault.getMarkdownFiles().filter((file) =>
      file.path !== project.path &&
      !(exportInsideChapters && this.isInside(file.path, project.exportFolder)) && (
        this.isInside(file.path, project.folder) ||
        this.isInside(file.path, project.chapterFolder)
      ),
    );

    await Promise.all(files.map(async (file) => {
      let raw: string | undefined;
      let parsed: Record<string, unknown> | null = null;
      let parsedFromRaw = false;
      let parseError: string | undefined;
      let readError: string | undefined;
      const versionBefore = file.stat.mtime;
      try {
        raw = includeBodies ? await (freshReads ? this.vault.read(file) : this.vault.cachedRead(file)) : "";
        if (file.stat.mtime !== versionBefore) {
          throw new Error("读取期间文件发生变化；为避免把旧内容用于写入保护，已要求重新刷新。");
        }
        parsed = parseFrontmatter(raw);
        parsedFromRaw = true;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (raw === undefined) {
          readError = message;
        } else if (message.startsWith("读取期间")) {
          readError = message;
        } else {
          parseError = message;
        }
        parsed = this.frontmatter(file);
      }

      // A successful raw read is the complete source for scalar fields,
      // including a genuinely absent frontmatter ({}). Only failed reads or
      // parse attempts may fall back to Obsidian's metadata cache.
      const fm = parsedFromRaw ? parsed ?? {} : this.frontmatter(file);
      const consistentRaw = includeBodies && raw !== undefined && file.stat.mtime === versionBefore ? raw : undefined;
      const contentSha256 = consistentRaw !== undefined ? sha256Hex(consistentRaw) : undefined;
      let metadataSha256: string | undefined;
      if (consistentRaw !== undefined) {
        try { metadataSha256 = sha256Hex(metadataPrefix(consistentRaw)); }
        catch { metadataSha256 = contentSha256; }
      }
      const type = scalarString(fm.type);
      const resolveProperty = (value: unknown): string | undefined => {
        const resolved = this.resolveLink(value, file.path);
        if (resolved || !linkTarget(value)) return resolved;
        return `missing:${linkTarget(value)}`;
      };
      const isChapter = type === "chapter" || (type === undefined && this.isInside(file.path, project.chapterFolder));
      // An opening `---` with no closing line may simply be a horizontal rule
      // at the start of the prose. The manuscript extractor preserves it as
      // body; do not block export merely because it looked like YAML at first.
      if (parseError?.startsWith("frontmatter 缺少单独的 --- 结束行")) parseError = undefined;
      if (isChapter && parseError) invalid.push({ path: file.path, message: parseError });
      if (isChapter && this.isInside(file.path, project.chapterFolder)) {
        const relationForm = this.relationForm(file, fm, ["pov", "characters", "location", "arc"]);
        const bodyLinks = this.resolveBodyLinks(raw, file.path);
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
          wordCount: raw ? countWords(raw) : 0,
          body: raw ?? "",
          readError,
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
        });
      }
    }));

    return { project, chapters, entities, threads, arcs, changes, invalid };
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
      const fm = parseFrontmatter(raw);
      if (fm) assertSupportedProperties(fm, Object.keys(values), file.basename);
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
      return transformProperties(raw, values);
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
