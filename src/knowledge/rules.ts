import { sha256Hex } from "./sha256";
import { RawContentCache } from "../domain/raw-content-cache";
import type {
  DestinationRule, KnowledgeFile, KnowledgeKind, KnowledgeNote,
  KnowledgeScanOptions, KnowledgeScanResult, KnowledgeShardRef,
  ReviewDecision, RuleReplayDiff,
} from "./types";
import { DEFAULT_RULE_VERSION, RULES_SCHEMA } from "./types";
import { defaultVocabulary } from "./vocabulary";
import { normalizeLinkName } from "../domain/properties";

export { defaultVocabulary } from "./vocabulary";

export function defaultRules(): DestinationRule[] {
  const rule = (
    id: string, priority: number, confidence: number,
    when: DestinationRule["when"], target: string, allowMove = false,
  ): DestinationRule => ({ id, version: DEFAULT_RULE_VERSION, enabled: true, priority, confidence, when, target, allowMove, authorOverride: true });
  return [
    rule("sync-conflict", 1000, 1, { pathRegex: "(sync-conflict|conflicted copy|冲突副本|同步冲突)" }, "{{inbox}}", false),
    rule("english-chapter", 900, 0.98, { kinds: ["chapter"] }, "{{chapterFolder}}", false),
    rule("english-character", 800, 0.95, { kinds: ["character"] }, "{{characterFolder}}", true),
    rule("english-location", 800, 0.95, { kinds: ["location"] }, "{{locationFolder}}", true),
    rule("english-rule", 800, 0.95, { kinds: ["rule", "world", "faction", "item"] }, "{{ruleFolder}}", true),
    rule("english-arc", 800, 0.95, { kinds: ["arc"] }, "{{arcFolder}}", true),
    rule("english-foreshadow", 800, 0.95, { kinds: ["foreshadow"] }, "{{threadFolder}}", true),
    rule("english-change", 800, 0.95, { kinds: ["change"] }, "{{changeFolder}}", true),
    rule("chinese-scene", 850, 0.98, { kinds: ["scene"] }, "{{bookFolder}}/02-正文/场景", true),
    rule("chinese-outline", 840, 0.98, { kinds: ["chapter-outline"] }, "{{bookFolder}}/01-大纲/章纲", true),
    rule("chinese-foreshadow", 830, 0.95, { kinds: ["foreshadow"] }, "{{bookFolder}}/01-大纲/伏笔", true),
    rule("chinese-character", 820, 0.95, { kinds: ["character"], properties: { 定位: [] } }, "{{bookFolder}}/00-设定/人物", true),
    rule("reference", 500, 0.7, { kinds: ["reference"] }, "{{referenceFolder}}", true),
    rule("material", 450, 0.65, { kinds: ["material"] }, "{{materialFolder}}", true),
    rule("attachment", 700, 0.9, { kinds: ["attachment"] }, "{{attachmentFolder}}", true),
  ];
}

export const DEFAULT_RULES_DOCUMENT = {
  schema: RULES_SCHEMA,
  version: 1,
  rules: defaultRules(),
};

function baseName(path: string): string {
  return path.split("/").pop()?.replace(/\.[^.]+$/, "") ?? path;
}

function folder(path: string): string {
  return path.split("/").slice(0, -1).join("/");
}

function normalizeFolder(path: string): string {
  return path.replace(/^\/+|\/+$/g, "");
}

function isInside(path: string, root: string): boolean {
  return !!root && (path === root || path.startsWith(`${root}/`));
}

const propertyValueCache = new WeakMap<object, Map<string, { source: unknown; values: string[] }>>();
const NO_PROPERTY_VALUES: readonly string[] = Object.freeze([]);

function propertyValues(file: KnowledgeFile, key: string): readonly string[] {
  const value = file.frontmatter[key];
  // Arrays are never cached by reference: a caller may mutate them in place.
  // The common empty array needs no allocation, but a later non-empty value
  // is still observed because its current length is checked on every call.
  if (Array.isArray(value)) {
    return value.length === 0
      ? NO_PROPERTY_VALUES
      : value.filter((item) => ["string", "number", "boolean"].includes(typeof item)).map(String);
  }
  let cache = propertyValueCache.get(file.frontmatter);
  if (!cache) {
    cache = new Map();
    propertyValueCache.set(file.frontmatter, cache);
  }
  const cached = cache.get(key);
  // Scalar edits replace the value in the parsed frontmatter object.
  if (cached && Object.is(cached.source, value)) return cached.values;
  const values = typeof value === "string" || typeof value === "number" || typeof value === "boolean"
    ? [String(value)]
    : [];
  cache.set(key, { source: value, values });
  return values;
}

function inferKind(file: KnowledgeFile, vocabulary: ReturnType<typeof defaultVocabulary>): KnowledgeKind {
  const path = file.path;
  for (const [key, mapped] of Object.entries(vocabulary.types)) {
    const field = key === "type" ? "type" : key === "章纲" ? "类型" : key;
    // Avoid allocating/filtering an empty value list for every absent field.
    if (!(field in file.frontmatter)) continue;
    const values = propertyValues(file, field);
    if (values.includes(key)) return mapped;
  }
  const type = propertyValues(file, "type")[0];
  if (type && vocabulary.types[type]) return vocabulary.types[type];
  if (/(^|\/)(CLAUDE|AGENTS|README|STYLE)\.md$/i.test(path) || /(^|\/)(说明|章节写法|知识索引)\.md$/i.test(path)) return "system";
  if (/^SC\d+/i.test(baseName(path)) || ("所属章" in file.frontmatter && "地点" in file.frontmatter)) return "scene";
  if (/^F\d{3,}/i.test(baseName(path)) || file.frontmatter["计划收束章"] !== undefined || file.frontmatter["埋点章"] !== undefined) return "foreshadow";
  if (/(^|\/)01-大纲\/章纲\//.test(path) || ("章" in file.frontmatter && "状态" in file.frontmatter)) return "chapter-outline";
  if (/(^|\/)00-设定\/人物\//.test(path) || "定位" in file.frontmatter || "阵营" in file.frontmatter) return "character";
  if (/(^|\/)00-设定\/(地点|场景)\//.test(path)) return "location";
  if (/(^|\/)00-设定\//.test(path) || "金手指" in file.frontmatter) return "world";
  if (/(^|\/)01-大纲\//.test(path)) return "reference";
  if (/\.(base|canvas)$/i.test(path)) return "system";
  if (/\.(png|jpe?g|gif|webp|svg|pdf|mp3|mp4|webm|zip|docx?|xlsx?)$/i.test(path)) return "attachment";
  if (/(^|\/)(参考资料|参考文献|参考|资料|文献|拆解|类型研究)\//.test(path)) return "reference";
  if (/(^|\/)(素材|灵感)\//.test(path)) return "material";
  if (/(^|\/)(伏笔台账|人物|世界观|总纲)\.md$/i.test(path)
    && propertyValues(file, "type").length === 0
    && !("定位" in file.frontmatter) && !("所属章" in file.frontmatter)) return "system";
  return "unknown";
}

interface ProjectScope {
  projectFolder: string;
  chapterFolder: string;
  bookFolder: string;
  sharedFolder: string;
  characterFolder: string;
  locationFolder: string;
  ruleFolder: string;
  arcFolder: string;
  threadFolder: string;
  changeFolder: string;
  materialFolder: string;
  referenceFolder: string;
  attachmentFolder: string;
  chineseLayout: boolean;
}

function scopeFolders(projectFolder: string, bookFolder: string, chapterFolder: string, sharedFolder: string, chinese = bookFolder !== projectFolder, hasOutline = false): ProjectScope {
  const setting = chinese ? `${bookFolder}/00-设定` : projectFolder;
  return {
    projectFolder, chapterFolder, bookFolder, sharedFolder,
    characterFolder: `${setting}/人物`,
    locationFolder: `${setting}/地点`,
    ruleFolder: `${chinese ? `${setting}/世界观` : `${projectFolder}/世界观`}`,
    arcFolder: chinese ? `${bookFolder}/01-大纲` : `${projectFolder}/卷弧`,
    threadFolder: chinese && hasOutline ? `${bookFolder}/01-大纲/伏笔` : `${projectFolder}/伏笔`,
    changeFolder: chinese ? `${bookFolder}/01-大纲/变化` : `${projectFolder}/变化`,
    materialFolder: sharedFolder ? `${sharedFolder}/素材` : "素材",
    referenceFolder: sharedFolder ? `${sharedFolder}/参考文献` : "参考文献",
    attachmentFolder: projectFolder ? `${projectFolder}/附件` : "附件",
    chineseLayout: chinese,
  };
}

function detectScopes(files: readonly KnowledgeFile[]): Map<string, ProjectScope> {
  const scopes = new Map<string, ProjectScope>();
  const settingRoots = new Set<string>();
  const outlineRoots = new Set<string>();
  for (const file of files) {
    const parts = file.path.split("/");
    const setting = parts.indexOf("00-设定");
    const outline = parts.indexOf("01-大纲");
    if (setting > 0) settingRoots.add(parts.slice(0, setting).join("/"));
    if (outline > 0) outlineRoots.add(parts.slice(0, outline).join("/"));
  }
  const bookRoots = new Set([...settingRoots].filter((root) => outlineRoots.has(root)));
  for (const file of files) {
    if (propertyValues(file, "type").includes("project")
      && (propertyValues(file, "chapterFolder").length > 0 || propertyValues(file, "exportFolder").length > 0)) {
      const projectFolder = folder(file.path);
      const chapterFolder = propertyValues(file, "chapterFolder")[0]
        ?? `${projectFolder}/正文`;
      const bookFolder = [...bookRoots].filter((root) => isInside(file.path, root)).sort((a, b) => b.length - a.length)[0] ?? projectFolder;
      const sharedFolder = projectFolder.split("/").slice(0, -1).join("/") || projectFolder;
      const chineseLayout = settingRoots.has(bookFolder) || outlineRoots.has(bookFolder);
      const hasOutline = outlineRoots.has(bookFolder);
      scopes.set(projectFolder, scopeFolders(projectFolder, bookFolder, chapterFolder, sharedFolder, chineseLayout, hasOutline));
      if (bookFolder !== projectFolder) {
        scopes.set(bookFolder, scopeFolders(projectFolder, bookFolder, `${bookFolder}/02-正文`, sharedFolder, chineseLayout, hasOutline));
      }
    }
  }
  for (const root of bookRoots) {
    if (![...scopes.values()].some((scope) => isInside(root, scope.projectFolder))) {
      scopes.set(root, scopeFolders(root, root, `${root}/02-正文`, root.split("/").slice(0, -1).join("/") || root, true, true));
    }
  }
  return scopes;
}

function renderTarget(template: string, scope: ProjectScope, inbox: string): string {
  return template
    .replaceAll("{{projectFolder}}", scope.projectFolder)
    .replaceAll("{{bookFolder}}", scope.bookFolder || scope.projectFolder)
    .replaceAll("{{chapterFolder}}", scope.chapterFolder)
    .replaceAll("{{characterFolder}}", scope.characterFolder)
    .replaceAll("{{locationFolder}}", scope.locationFolder)
    .replaceAll("{{ruleFolder}}", scope.ruleFolder)
    .replaceAll("{{arcFolder}}", scope.arcFolder)
    .replaceAll("{{threadFolder}}", scope.threadFolder)
    .replaceAll("{{changeFolder}}", scope.changeFolder)
    .replaceAll("{{materialFolder}}", scope.materialFolder)
    .replaceAll("{{referenceFolder}}", scope.referenceFolder)
    .replaceAll("{{attachmentFolder}}", scope.attachmentFolder)
    .replaceAll("{{sharedFolder}}", scope.sharedFolder)
    .replaceAll("{{vaultRoot}}", "")
    .replaceAll("{{inbox}}", inbox)
    .replaceAll("//", "/")
    .replace(/^\/+|\/+$/g, "");
}

function latestDecisions(decisions: readonly ReviewDecision[]): Map<string, ReviewDecision> {
  const map = new Map<string, ReviewDecision>();
  for (const decision of decisions) map.set(decision.path, decision);
  return map;
}

const KEY_FIELDS = [
  "type", "status", "state", "order", "章", "编号", "层级", "定位", "所属章",
  "chapter", "planted", "payoff", "deadline", "evidence", "valid_as_of", "author",
] as const;
const LIST_FIELDS = new Set(["aliases", "characters", "人物", "相关人物", "prior"]);
const NUMBER_FIELDS = new Set(["order", "章", "plannedWordCount", "dailyGoal", "wordCount"]);
const DATE_FIELDS = new Set(["updated", "valid_as_of"]);

function keyFieldsOf(file: KnowledgeFile): KnowledgeNote["keyFields"] {
  const fields: KnowledgeNote["keyFields"] = {};
  for (const key of [...KEY_FIELDS, ...LIST_FIELDS, "updated"]) {
    const value = file.frontmatter[key];
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") fields[key] = value;
    else if (Array.isArray(value)) {
      const values = value.filter((item): item is string | number | boolean => ["string", "number", "boolean"].includes(typeof item));
      if (values.length === value.length) fields[key] = values.map(String);
    }
  }
  return fields;
}

function evidenceAnchorsOf(file: KnowledgeFile): string[] {
  return [...new Set(["章", "所属章", "chapter", "evidence", "编号", "场景", "原文摘录"]
    .flatMap((key) => propertyValues(file, key).map((value) => `${key}:${value}`)))].slice(0, 12);
}

function propertyIssuesOf(file: KnowledgeFile, kind: KnowledgeKind): string[] {
  if (file.isAttachment || file.parseError) return [];
  const issues: string[] = [];
  for (const key of NUMBER_FIELDS) {
    if (!(key in file.frontmatter)) continue;
    const value = file.frontmatter[key];
    if (typeof value !== "number" || !Number.isFinite(value)) issues.push(`${key} 应为数字；请在原生属性面板改为数字类型，不要用批量替换。`);
  }
  for (const key of LIST_FIELDS) {
    if (!(key in file.frontmatter)) continue;
    if (!Array.isArray(file.frontmatter[key])) issues.push(`${key} 应为列表；请在原生属性面板改为列表，避免关系查询静默漏掉单值。`);
  }
  for (const key of DATE_FIELDS) {
    if (!(key in file.frontmatter)) continue;
    const value = file.frontmatter[key];
    if (value === null || value === undefined || value === "") continue;
    const valid = typeof value === "string" && (key === "valid_as_of"
      ? /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
      : /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(value));
    if (!valid) {
      issues.push(`${key} 应为 ${key === "valid_as_of" ? "YYYY-MM-DD" : "YYYY-MM-DD 或 ISO 日期时间"}；请由作者确认后在原生属性面板修正。`);
    }
  }
  if (file.frontmatter.author !== null && file.frontmatter.author !== undefined && file.frontmatter.author !== ""
    && !["human", "agent"].includes(String(file.frontmatter.author))) {
    issues.push("author 只允许 human|agent；未知值保留并报告，不自动改写。");
  }
  if (kind === "change" && propertyValues(file, "status").includes("actual")) {
    if (propertyValues(file, "chapter").length === 0) issues.push("actual 变化缺少 chapter 证据锚点；请补来源章节。");
    if (propertyValues(file, "evidence").length === 0) issues.push("actual 变化缺少 evidence 原文定位；请补场景、小标题或摘录。");
  }
  return issues;
}

const summaryCache = new RawContentCache<string | undefined>();

function summaryOf(file: KnowledgeFile): string | undefined {
  for (const key of ["summary", "摘要", "一句话定位", "一句话说明"]) {
    const value = propertyValues(file, key)[0];
    if (value) return value.slice(0, 180);
  }
  const cached = summaryCache.get(file.path, file.raw);
  if (cached !== undefined) return cached || undefined;
  const body = file.raw
    .replace(/^(?:\uFEFF)?---[\s\S]*?^---[ \t]*(?:\r?\n|$)/m, "")
    .replace(/^#{1,6}\s+.*$/gm, "")
    .replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, "$2")
    .replace(/[>*_`#-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const summary = body ? body.slice(0, 180) : undefined;
  summaryCache.set(file.path, file.raw, summary ?? "");
  return summary;
}

export function analyzeKnowledge(files: readonly KnowledgeFile[], options: KnowledgeScanOptions): KnowledgeScanResult {
  summaryCache.retainOnly(new Set(files.map((file) => file.path)));
  const vocabulary = options.vocabulary;
  const scopes = detectScopes(files);
  const decisions = latestDecisions(options.decisions ?? []);
  const decisionByNewPath = new Map<string, ReviewDecision>();
  for (const decision of options.decisions ?? []) if (decision.newPath) decisionByNewPath.set(decision.newPath, decision);
  const now = options.now ?? new Date();
  const basenames = new Map<string, number>();
  const inboxPatterns = vocabulary.inboxPaths.map((source) => new RegExp(source, "i"));
  const excludedPatterns = vocabulary.excludedPaths.map((source) => new RegExp(source, "i"));
  const archivePatterns = vocabulary.archivePaths.map((source) => new RegExp(source, "i"));
  const isInboxPath = (slashPath: string) => inboxPatterns.some((pattern) => pattern.test(slashPath));
  const allIncoming = new Map<string, Set<string>>();
  const incoming = new Map<string, Set<string>>();
  for (const file of files) {
    const sourceDecision = decisions.get(file.path) ?? decisionByNewPath.get(file.path);
    const sourceExcluded = excludedPatterns.some((pattern) => pattern.test(`/${file.path}`));
    const sourceArchived = archivePatterns.some((pattern) => pattern.test(`/${file.path}`));
    const restored = sourceDecision?.action === "restore";
    const inactiveDecision = sourceDecision?.action === "archive" || sourceDecision?.action === "dismiss";
    const activeSource = !sourceExcluded && (restored || (!sourceArchived && !inactiveDecision));
    for (const link of file.links) {
      if (!link.target) continue;
      if (!allIncoming.has(link.target)) allIncoming.set(link.target, new Set());
      allIncoming.get(link.target)!.add(file.path);
      if (!activeSource) continue;
      if (!incoming.has(link.target)) incoming.set(link.target, new Set());
      incoming.get(link.target)!.add(file.path);
    }
  }
  const creationPattern = /(^|\/)(正文|02-正文|01-大纲|02-正文\/场景|变化)\//;
  const usageState = (path: string): "used" | "linked" | undefined => {
    const inbound = incoming.get(path);
    if (!creationPattern.test(`/${path}`) && !inbound?.size) return undefined;
    const used = inbound && [...inbound].some((source) => creationPattern.test(`/${source}`));
    return used ? "used" : "linked";
  };
  const compiledRules = options.rules.map((rule) => ({
    rule,
    pathRegex: rule.when.pathRegex ? (() => {
      try { return new RegExp(rule.when.pathRegex!, "i"); } catch { return undefined; }
    })() : undefined,
    properties: Object.entries(rule.when.properties ?? {}),
  }));
  const scopeEntries = [...scopes.entries()]
    .map(([root, scope]) => ({ root, scope }))
    .sort((a, b) => b.root.length - a.root.length);
  const uniqueScopes = new Map<string, ProjectScope>();
  for (const scope of scopes.values()) uniqueScopes.set(scope.projectFolder || scope.bookFolder, scope);
  const fallbackScope = uniqueScopes.size === 1
    ? [...uniqueScopes.values()][0]
    : scopeFolders("", "", "", "");
  const scopeForPath = (path: string): ProjectScope => {
    for (const candidate of scopeEntries) if (isInside(path, candidate.root)) return candidate.scope;
    return fallbackScope;
  };
  const kindByPath = new Map<string, KnowledgeKind>();
  const notes: KnowledgeNote[] = files.map((file) => {
    const path = file.path;
    const slashPath = `/${path}`;
    const reasons = new Set<string>(file.reasons ?? []);
    const excluded = excludedPatterns.some((pattern) => pattern.test(slashPath));
    const archived = archivePatterns.some((pattern) => pattern.test(slashPath));
    const inInbox = isInboxPath(slashPath);
    const kind = /\.(base|canvas)$/i.test(path) ? "system" : file.isAttachment ? "attachment" : inferKind(file, vocabulary);
    kindByPath.set(path, kind);
    if (file.parseError) reasons.add("invalid-yaml");
    if (archived) reasons.add("archive-path");
    if (/sync-conflict|conflicted copy|冲突副本|同步冲突/i.test(path)) reasons.add("sync-conflict");
    const scope = scopeForPath(path);
    const matched = compiledRules.filter(({ rule, pathRegex, properties }) => {
      if (!rule.enabled) return false;
      if (!Number.isFinite(rule.priority) || !Number.isFinite(rule.confidence)) return false;
      if (kind === "system" && rule.id !== "sync-conflict") return false;
      if (rule.id.startsWith("chinese-") && !scope.chineseLayout) return false;
      const when = rule.when;
      if (when.kinds && !when.kinds.includes(kind)) return false;
      if (when.extensions && !when.extensions.some((ext) => path.toLowerCase().endsWith(ext.toLowerCase()))) return false;
      if (when.pathIncludes && !when.pathIncludes.some((part) => path.includes(part))) return false;
      if (when.pathRegex && (pathRegex === undefined || !pathRegex.test(path))) return false;
      if (when.inboxOnly && !inInbox) return false;
      if (/\{\{(projectFolder|bookFolder|chapterFolder|sharedFolder|characterFolder|locationFolder|ruleFolder|arcFolder|threadFolder|changeFolder)\}\}/.test(rule.target)
        && !scope.projectFolder && !scope.bookFolder && !scope.sharedFolder) return false;
      for (const [key, allowed] of properties) {
        const values = propertyValues(file, key);
        if (allowed.length === 0 ? values.length === 0 : !allowed.some((value) => values.includes(value))) return false;
      }
      return true;
    }).map(({ rule }) => ({
      target: renderTarget(rule.target, scope, "00-收件箱"), allowMove: rule.allowMove,
      ruleId: rule.id, ruleVersion: rule.version, priority: rule.priority, confidence: rule.confidence,
      authorOverride: rule.authorOverride,
    })).sort((a, b) => b.priority - a.priority || a.ruleId.localeCompare(b.ruleId));
    const distinctTargets = [...new Set(matched.map((candidate) => candidate.target))];
    let target: string | undefined = matched[0]?.target;
    const currentFolder = folder(path);
    const externalTargets = distinctTargets.filter((candidate) => normalizeFolder(candidate) !== normalizeFolder(currentFolder));
    if (target && normalizeFolder(target) === normalizeFolder(currentFolder)) target = externalTargets[0];
    const effectiveTargets = externalTargets;
    if (effectiveTargets.length > 1) {
      reasons.add("rule-conflict");
      // Never offer the highest-priority target as an implicit winner.
      target = undefined;
    }
    if (matched[0]?.allowMove === false && inInbox) target = undefined;
    const selectedTarget = target;
    const selectedRule = selectedTarget
      ? matched.find((candidate) => normalizeFolder(candidate.target) === normalizeFolder(selectedTarget)) ?? matched[0]
      : undefined;
    const moveBlocked = selectedRule?.authorOverride === false
      ? "authorOverride" as const
      : selectedRule?.allowMove === false ? "allowMove" as const : undefined;
    if (!target && kind !== "unknown") target = undefined;
    if (!target && inInbox) reasons.add("unclassified");
    // A later decision on the current path always wins over the historical
    // route record that brought the file here.
    const decision = decisions.get(path) ?? decisionByNewPath.get(path);
    if (decision?.action === "revoke-mark" || decision?.action === "restore") {
      target = undefined;
      if (decision.action === "revoke-mark") reasons.add("mark-revoked");
      else reasons.delete("mark-revoked");
    }
    const authorRouted = decision?.action === "route" && !!decision.target;
    if (authorRouted) {
      const routedTarget = decision.target!.replace(/\/$/, "");
      // route is evidence that the author chose this location, not a permanent
      // suggestion to move the note into the folder where it already lives.
      target = normalizeFolder(routedTarget) === normalizeFolder(folder(path)) ? undefined : routedTarget;
      reasons.add("author-route");
    }
    const usage = usageState(path);
    let state: KnowledgeNote["state"];
    if (excluded) state = "excluded";
    else if (archived) state = "archived";
    else if (decision?.action === "restore") state = "needs-review";
    else if (decision?.action === "archive") state = "archived";
    else if (decision?.action === "dismiss") state = "ignored";
    else if (decision?.action === "revoke-mark") state = "needs-review";
    else if (!authorRouted && (reasons.has("rule-conflict") || reasons.has("sync-conflict") || reasons.has("invalid-yaml") || (inInbox && !target))) {
      state = "needs-review";
    } else if (inInbox && !authorRouted) {
      state = "needs-review";
      reasons.add("inbox");
    } else if (usage) {
      state = usage;
    } else if (authorRouted || kind === "system") state = "filed";
    else if (target || kind !== "unknown") state = "filed";
    else state = "needs-review";
    const inboxAgeDays = file.mtime && inInbox ? Math.max(0, Math.floor((now.getTime() - file.mtime) / 86400000)) : undefined;
    const propertyIssues = propertyIssuesOf(file, kind);
    const authorValue = file.frontmatter.author;
    const updatedValue = file.frontmatter.updated;
    const validAsOf = propertyValues(file, "valid_as_of")[0];
    return {
      path, title: baseName(path), kind, state, summary: summaryOf(file),
      keyFields: keyFieldsOf(file), evidenceAnchors: evidenceAnchorsOf(file),
      linkedFrom: [...(allIncoming.get(path) ?? [])].sort().slice(0, 30),
      author: typeof authorValue === "string" ? authorValue : undefined,
      updated: typeof updatedValue === "string" || typeof updatedValue === "number"
        ? String(updatedValue)
        : file.mtime && Number.isFinite(file.mtime) ? new Date(file.mtime).toISOString() : undefined,
      updatedSource: typeof updatedValue === "string" || typeof updatedValue === "number"
        ? "frontmatter"
        : file.mtime ? "file-mtime" : undefined,
      validAsOf,
      propertyIssues: propertyIssues.length ? propertyIssues : undefined,
      target,
      ...(decision?.action === "route" && decision.target ? {
        ruleId: "author:route", ruleVersion: 1, confidence: 1, confidenceScope: "author-decision" as const,
      } : target && selectedRule ? {
        ruleId: selectedRule.ruleId,
        ruleVersion: selectedRule.ruleVersion,
        confidence: selectedRule.confidence,
        confidenceScope: "destination-and-state" as const,
      } : reasons.has("rule-conflict") ? {
        ruleId: "builtin:rule-conflict", ruleVersion: 1, confidence: 0, confidenceScope: "rule-conflict" as const,
      } : {
        ruleId: undefined, ruleVersion: undefined, confidence: undefined, confidenceScope: "state-only" as const,
      }),
      candidates: effectiveTargets.length > 1 ? matched.filter((candidate) => effectiveTargets.includes(candidate.target)) : undefined,
      moveBlocked,
      reasons: [...reasons, ...propertyIssues.map((issue) => issue.startsWith("author ") ? "invalid-author" : issue.startsWith("actual ") ? "missing-evidence" : "property-type")],
      sha256: file.sha256, size: file.size,
      inboxAgeDays, parseError: file.parseError,
      duplicateBasename: (basenames.get(normalizeLinkName(path)) ?? 0) > 1,
    };
  });

  const active = notes.filter((note) => !["excluded", "archived"].includes(note.state));
  const orphanExempt = /(^|\/)(说明|README|CLAUDE|AGENTS|知识索引|伏笔台账|人物|世界观|势力|金手指|总纲|STYLE)\.md$/i;
  const orphans = active.filter((note) => note.kind !== "system" && note.kind !== "project"
    && !orphanExempt.test(note.path) && !(incoming.get(note.path)?.size));
  const activePaths = new Set(active.map((note) => note.path));
  const activeFiles = files.filter((file) => activePaths.has(file.path));
  const aliasOwners = new Map<string, Set<string>>();
  for (const file of activeFiles) {
    const names = [baseName(file.path), ...propertyValues(file, "aliases")]
      .map((name) => normalizeLinkName(name)).filter(Boolean);
    for (const name of new Set(names)) {
      if (!aliasOwners.has(name)) aliasOwners.set(name, new Set());
      aliasOwners.get(name)!.add(file.path);
    }
  }
  const aliasConflictPaths = new Set<string>();
  for (const owners of aliasOwners.values()) {
    if (owners.size > 1) for (const path of owners) aliasConflictPaths.add(path);
  }
  for (const note of active) {
    if (!aliasConflictPaths.has(note.path)) continue;
    if (!note.reasons.includes("alias-conflict")) note.reasons.push("alias-conflict");
  }
  for (const note of active) {
    if (note.kind === "attachment") {
      if (!incoming.has(note.path)) note.reasons.push("attachment-unlinked");
      continue;
    }
    const name = normalizeLinkName(note.path);
    const count = (basenames.get(name) ?? 0) + 1;
    basenames.set(name, count);
  }
  for (const note of active) {
    if ((basenames.get(normalizeLinkName(note.path)) ?? 0) > 1) {
      note.duplicateBasename = true;
      if (!note.reasons.includes("duplicate-basename")) note.reasons.push("duplicate-basename");
    }
  }
  const unresolvedLinks = activeFiles.reduce((sum, file) => sum + file.links.filter((link) => link.unresolved).length, 0);
  const ambiguousLinks = activeFiles.reduce((sum, file) => sum + file.links.filter((link) => link.ambiguous).length, 0);
  let missingPropertyValues = 0;
  let vocabularyViolations = 0;
  for (const file of activeFiles) {
    const kind = kindByPath.get(file.path) ?? (/\.(base|canvas)$/i.test(file.path) ? "system" : file.isAttachment ? "attachment" : inferKind(file, vocabulary));
    const rawType = String(file.frontmatter.type ?? "");
    const englishTyped = /^[a-z][a-z-]*$/.test(rawType)
      && Object.prototype.hasOwnProperty.call(vocabulary.types, rawType);
    for (const key of vocabulary.requiredProperties[kind] ?? []) {
      // English Moxu notes use status/characters/location and do not carry
      // Chinese-only numbering fields such as 编号/定位/所属章.
      if (englishTyped && ["编号", "定位", "所属章"].includes(key)) continue;
      const englishEquivalent: Record<string, string[]> = { 状态: ["status"], 人物: ["characters"], 地点: ["location"], 章: ["order", "chapter"] };
      if (englishTyped && englishEquivalent[key]?.some((englishKey) => propertyValues(file, englishKey).length > 0)) continue;
      if (propertyValues(file, key).length === 0) missingPropertyValues++;
    }
    for (const [field, allowed] of Object.entries(vocabulary.allowedValues)) {
      const [propertyKind, key] = field.split(".");
      if (propertyKind === "章纲" && kind !== "chapter-outline") continue;
      if (propertyKind === "场景" && kind !== "scene") continue;
      if (propertyKind === "伏笔" && kind !== "foreshadow") continue;
      if (propertyKind === "人物" && kind !== "character") continue;
      if (["chapter", "foreshadow"].includes(propertyKind) && kind !== propertyKind) continue;
      // English status enums have one runtime source: vocabulary.states.
      // allowedValues owns Chinese field-specific enums (定位/层级/etc.).
      if (key === "status" && ["chapter", "foreshadow"].includes(propertyKind)) continue;
      for (const value of propertyValues(file, key)) if (!allowed.includes(value)) vocabularyViolations++;
    }
    const stateKind = kind === "world" || kind === "faction" || kind === "item" || kind === "rule" ? "character" : kind;
    const stateAllowed = vocabulary.states[stateKind];
    if (stateAllowed && file.frontmatter.status != null) {
      for (const value of propertyValues(file, "status")) if (!stateAllowed.includes(value)) vocabularyViolations++;
    }
  }
  for (const file of activeFiles) {
    if (file.frontmatter.author === null || file.frontmatter.author === undefined || file.frontmatter.author === "") continue;
    const author = String(file.frontmatter.author);
    if (author !== "human" && author !== "agent") vocabularyViolations++;
  }
  const count = (state: KnowledgeNote["state"]) => notes.filter((note) => note.state === state).length;
  const inboxOverdue = active.filter((note) => note.inboxAgeDays !== undefined && note.inboxAgeDays >= options.inboxDays!).length;
  const filedLike = active.filter((note) => ["filed", "linked", "used"].includes(note.state)).length;
  const propertyTypeErrors = active.reduce((sum, note) => sum + (note.propertyIssues?.filter((issue) =>
    !issue.startsWith("actual ") && !issue.startsWith("author ")).length ?? 0), 0);
  const projectRoots = [...new Set([
    ...scopes.keys(),
    ...[...scopes.values()].map((scope) => scope.projectFolder),
  ].filter(Boolean))].sort((a, b) => b.length - a.length);
  const projectFor = (path: string) => projectRoots.find((root) => isInside(path, root));
  const domainFor = (note: KnowledgeNote): string => {
    if (note.kind === "reference") return "reference";
    if (note.kind === "material" || note.kind === "inbox") return "material";
    if (note.kind === "attachment") return "attachment";
    if (note.kind === "character" || note.kind === "location" || note.kind === "world" || note.kind === "faction" || note.kind === "item" || note.kind === "rule") return "setting";
    if (note.kind === "chapter-outline") return "outline";
    if (note.kind === "chapter" || note.kind === "scene") return "chapter";
    if (note.kind === "foreshadow") return "thread";
    if (note.kind === "change") return "change";
    if (note.kind === "arc") return "arc";
    if (note.state === "needs-review") return "inbox";
    return "other";
  };
  const activeNotes = notes.filter((note) => !["excluded", "archived"].includes(note.state));
  const shardCounts = new Map<string, KnowledgeShardRef>();
  for (const root of projectRoots) {
    const count = activeNotes.filter((note) => projectFor(note.path) === root).length;
    if (!count) continue;
    const identity = sha256Hex(root).slice(0, 10);
    const label = root.split("/").pop() || root;
    shardCounts.set(`project:${root}`, {
      path: `_moxu/indexes/projects/${label.replace(/[\\/:*?"<>|]/g, "-")}-${identity}.json`,
      label, kind: "project", count,
    });
  }
  for (const domain of ["reference", "material", "attachment", "setting", "outline", "chapter", "thread", "change", "arc", "inbox", "other"]) {
    // Create the domain ref only for vault-outside notes. Project-owned notes
    // belong to exactly one project shard; counting them here as well would
    // make shard.count disagree with the notes actually written to the file.
    const count = activeNotes.filter((note) => !projectFor(note.path) && domainFor(note) === domain).length;
    if (!count) continue;
    shardCounts.set(`domain:${domain}`, { path: `_moxu/indexes/domains/${domain}.json`, label: domain, kind: "domain", count });
  }
  for (const note of activeNotes) {
    const project = projectFor(note.path);
    const shard = (project ? shardCounts.get(`project:${project}`) : undefined)
      ?? shardCounts.get(`domain:${domainFor(note)}`);
    note.shard = shard?.path;
  }
  return {
    schema: "moxu.knowledge-index.v1",
    notes: notes.sort((a, b) => a.path.localeCompare(b.path, "zh-CN")),
    metrics: {
      active: active.length,
      needsReview: count("needs-review"), filed: count("filed"), linked: count("linked"), used: count("used"),
      archived: count("archived"), ignored: count("ignored"), excluded: count("excluded"),
      inboxOverdue,
      destinationCoverage: active.length ? Math.round(filedLike / active.length * 1000) / 10 : 100,
      orphans: orphans.length,
      unresolvedLinks,
      ambiguousLinks,
      missingPropertyValues,
      vocabularyViolations,
      duplicateBasenames: active.filter((note) => note.duplicateBasename).length,
      aliasConflicts: active.filter((note) => note.reasons.includes("alias-conflict")).length,
      propertyTypeErrors,
      parseErrors: activeFiles.filter((file) => file.parseError).length,
      totalBytes: activeFiles.reduce((sum, file) => sum + file.size, 0),
    },
    projects: [...scopes.entries()].sort(([a], [b]) => a.localeCompare(b, "zh-CN")).map(([folder, scope]) => ({
      folder, title: folder.split("/").pop() || folder,
      bookFolder: scope.bookFolder || undefined,
    })),
    shards: [...shardCounts.values()].sort((a, b) => a.path.localeCompare(b.path)),
    vocabulary,
    ruleCount: options.rules.filter((rule) => rule.enabled).length,
    limits: (() => {
      const reasons: string[] = [];
      const contextEnabled = files.length <= 5000 && active.reduce((sum, note) => sum + note.size, 0) <= 20_000_000;
      if (files.length > 5000) reasons.push("files>5000");
      if (active.reduce((sum, note) => sum + note.size, 0) > 20_000_000) reasons.push("text>20MB");
      const externalSearchRecommended = files.length > 20000;
      if (externalSearchRecommended) reasons.push("files>20000");
      return { contextEnabled, externalSearchRecommended, reasons };
    })(),
  };
}

export function previewRuleReplay(
  files: readonly KnowledgeFile[], before: DestinationRule[], after: DestinationRule[],
  vocabulary: ReturnType<typeof defaultVocabulary> = defaultVocabulary(),
  decisions: readonly ReviewDecision[] = [],
): RuleReplayDiff[] {
  const analyzeWith = (rules: DestinationRule[]) => new Map(analyzeKnowledge(files, {
    rules, vocabulary, decisions, inboxDays: 7,
  }).notes.map((note) => [note.path, ["ignored", "archived", "excluded"].includes(note.state) ? { ...note, target: undefined } : note]));
  const oldNotes = analyzeWith(before);
  const newNotes = analyzeWith(after);
  const paths = new Set([...oldNotes.keys(), ...newNotes.keys()]);
  const diffs: RuleReplayDiff[] = [];
  for (const path of [...paths].sort()) {
    const oldTarget = oldNotes.get(path)?.target;
    const newTarget = newNotes.get(path)?.target;
    if (oldTarget === newTarget) continue;
    diffs.push({ path, before: oldTarget, after: newTarget, reasons: newNotes.get(path)?.reasons ?? [] });
  }
  return diffs;
}

export function contentHash(raw: string): string {
  return sha256Hex(raw);
}
