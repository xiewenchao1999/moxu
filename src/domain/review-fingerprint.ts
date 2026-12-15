/**
 * FR-27：复核版本回执的纯领域契约。
 *
 * 只计算规范化字段/正文的 SHA-256，不保存字段原文或正文；不依赖 Obsidian。
 * 回执是版本锚点，不是内容正确性证明，也不记录状态迁移历史。
 */

import { sha256Hex } from "../knowledge/sha256";
import { parseFrontmatter, splitDocument } from "./frontmatter";
import type { ChangeRecord } from "./changes";
import type { ChapterRecord, EntityRecord } from "./types";

export const REVIEW_RECEIPT_VERSION = 1;
export const REVIEW_FINGERPRINT_VERSION = 1;

export type ReviewKind = "chapter-summary" | "entity-state" | "change-actual";
export type ReviewMode = "fields-and-body" | "fields-only";

export interface ReviewBodySource {
  /** vault 相对路径，不是正文内容。 */
  path: string;
  bodySha256: string;
}

export interface ReviewReceipt {
  /** 回执结构版本；无法识别的结构版本会被隔离，算法版本则保留为“需更新”。 */
  version: number;
  /** 字段集合与规范化算法版本；旧版本可能不受当前算法支持。 */
  fingerprintVersion: number;
  kind: ReviewKind;
  reviewedAt: string;
  fileCreatedTime?: number;
  fieldsHash: string;
  mode: ReviewMode;
  bodySources: ReviewBodySource[];
}

export interface ReviewProjectReceipts {
  items: Record<string, ReviewReceipt>;
}

/** reviewReceipts[projectPath] = { items: { [notePath]: receipt } } */
export type ReviewReceipts = Record<string, ReviewProjectReceipts>;

export type ReviewNote = Omit<Partial<ChapterRecord & EntityRecord & ChangeRecord>,
  "summary" | "state" | "status" | "chapter" | "evidence" | "pressure" | "choice"
  | "inaction" | "action" | "consequence" | "cost" | "after"> & {
  path: string;
  // YAML null 必须能与“字段不存在”一样参与指纹，因此这些文本字段允许 null。
  summary?: string | null;
  state?: string | null;
  status?: string | null;
  chapter?: string | null;
  evidence?: string | null;
  pressure?: string | null;
  choice?: string | null;
  inaction?: string | null;
  action?: string | null;
  consequence?: string | null;
  cost?: string | null;
  after?: string | null;
  frontmatter?: Record<string, unknown>;
  relationOrigins?: Record<string, Array<{ raw: string; resolved?: string }>>;
};

export const REVIEW_FIELDS: Record<ReviewKind, readonly string[]> = {
  "chapter-summary": ["summary"],
  "entity-state": ["state", "status"],
  "change-actual": [
    "status", "chapter", "evidence", "characters", "pressure", "choice",
    "inaction", "action", "consequence", "cost", "after", "prior",
  ],
};

const RELATION_FIELDS: ReadonlySet<string> = new Set(["chapter", "characters", "prior"]);
const HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;

function stableText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value.replace(/\r\n?/g, "\n").trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  // 复杂 YAML 形状不能被静默当成“空值”；保留其结构参与指纹。
  return stableValue(value);
}

function stableValue(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(stableValue).join(",")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableValue(record[key])}`).join(",")}}`;
  }
  if (typeof value === "number") return Number.isFinite(value) ? `number:${value}` : "number:non-finite";
  if (typeof value === "bigint") return `bigint:${value}`;
  return `${typeof value}:${String(value)}`;
}

function canonicalRelation(value: string): string {
  const prefix = value.startsWith("missing:") ? "missing:" : value.startsWith("ambiguous:") ? "ambiguous:" : "";
  let target = value.slice(prefix.length).trim();
  const wiki = /^\[\[([^\]]+)\]\]$/.exec(target);
  if (wiki) target = wiki[1];
  target = target.split("|")[0].split("#")[0].trim().replace(/\\/g, "/").replace(/^\.\//, "");
  target = target.replace(/\.md$/i, "");
  return `${prefix}${target}`;
}

function relationValues(note: ReviewNote, field: string, rawValue: unknown): string[] | undefined {
  const origins = note.relationOrigins?.[field];
  if (origins?.length) {
    return [...new Set(origins.map((origin) => canonicalRelation(origin.resolved ?? origin.raw)))].sort();
  }
  const values = Array.isArray(rawValue) ? rawValue : [rawValue];
  if (!values.every((item) => typeof item === "string" || item === null || item === undefined)) return undefined;
  return [...new Set(values
    .filter((item): item is string => typeof item === "string")
    .map(canonicalRelation)
    .filter(Boolean))].sort();
}

/** 提取并规范化纳入字段；返回对象的键顺序固定，可直接序列化。 */
export function canonicalReviewFields(kind: ReviewKind, note: ReviewNote): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  const fm = note.frontmatter;
  for (const key of REVIEW_FIELDS[kind]) {
    const recordValue = note[key as keyof ReviewNote];
    // 关系字段优先使用原始 YAML + relationOrigins：复杂数组/对象不能因解析器
    // 保守返回空列表而被误判为“关系已清空”。普通文本字段以当前记录值为准。
    const raw = RELATION_FIELDS.has(key) && fm && Object.prototype.hasOwnProperty.call(fm, key)
      ? fm[key]
      : recordValue !== undefined
        ? recordValue
        : fm && Object.prototype.hasOwnProperty.call(fm, key) ? fm[key] : recordValue;
    if (RELATION_FIELDS.has(key)) {
      const relations = relationValues(note, key, raw);
      fields[key] = relations ?? stableValue(raw ?? null);
    } else {
      fields[key] = stableText(raw);
    }
  }
  return fields;
}

export function hashReviewFields(
  kind: ReviewKind,
  note: ReviewNote,
  fingerprintVersion = REVIEW_FINGERPRINT_VERSION,
): string {
  if (fingerprintVersion !== 1) throw new Error(`不支持的复核指纹版本：${fingerprintVersion}`);
  const fields = canonicalReviewFields(kind, note);
  // 版本与 kind 同时入哈希，避免跨对象类型复用同名字段集合。
  return `sha256:${sha256Hex(JSON.stringify({ fingerprintVersion, kind, fields }))}`;
}

/** 严格提取正文区：frontmatter 无法解析或边界不清时返回不可用，而不是猜测。 */
export function reviewBodyFromRaw(raw: string): { ok: true; body: string } | { ok: false; reason: string } {
  try {
    // parseFrontmatter 同时执行 YAML 安全警告检查；仅能 split 不等于可复核。
    parseFrontmatter(raw);
    const doc = splitDocument(raw);
    return { ok: true, body: doc.body.replace(/\r\n?/g, "\n") };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

export function hashReviewBody(raw: string): string | undefined {
  const body = reviewBodyFromRaw(raw);
  return body.ok ? `sha256:${sha256Hex(body.body)}` : undefined;
}

const ACTUAL_CONTENT_FIELDS = ["choice", "inaction", "action", "consequence", "after"] as const;

function currentNoteValue(note: ReviewNote, key: string): unknown {
  const recordValue = note[key as keyof ReviewNote];
  // undefined 通常表示复杂 YAML 未被标量解析，此时回退 frontmatter；
  // null 是有效“已清空”，必须保留，不能被当成缺省。
  if (recordValue !== undefined) return recordValue;
  return note.frontmatter && Object.prototype.hasOwnProperty.call(note.frontmatter, key)
    ? note.frontmatter[key]
    : recordValue;
}

export function hasReviewableContent(kind: ReviewKind, note: ReviewNote): boolean {
  const value = (key: string): unknown => currentNoteValue(note, key);
  const nonEmptyText = (key: string) => {
    const raw = value(key);
    return (typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean")
      && String(raw).trim().length > 0;
  };
  if (kind === "chapter-summary") return nonEmptyText("summary");
  if (kind === "entity-state") return nonEmptyText("state");
  if (value("status") !== "actual") return false;
  return ACTUAL_CONTENT_FIELDS.some(nonEmptyText);
}

export function isReviewKindApplicable(kind: ReviewKind, note: ReviewNote): boolean {
  return kind !== "change-actual" || currentNoteValue(note, "status") === "actual";
}

export interface CreateReviewReceiptInput {
  kind: ReviewKind;
  note: ReviewNote;
  mode: ReviewMode;
  reviewedAt?: string;
  fileCreatedTime?: number;
  bodySources?: readonly ReviewBodySource[];
  fingerprintVersion?: number;
}

export function createReviewReceipt(input: CreateReviewReceiptInput): ReviewReceipt {
  const fingerprintVersion = input.fingerprintVersion ?? REVIEW_FINGERPRINT_VERSION;
  if (!Number.isInteger(fingerprintVersion) || fingerprintVersion < 1) {
    throw new Error("回执指纹版本无效");
  }
  if (!hasReviewableContent(input.kind, input.note)) throw new Error("当前没有可复核的实际内容");
  if (input.kind === "change-actual" && currentNoteValue(input.note, "status") !== "actual") {
    throw new Error("planned 变化不能签发 actual 复核回执");
  }
  if (input.mode === "fields-and-body" && !(input.bodySources?.length)) {
    throw new Error("对照正文复核至少需要一个唯一、可读取的来源章");
  }
  const ctime = input.fileCreatedTime;
  return {
    version: REVIEW_RECEIPT_VERSION,
    fingerprintVersion,
    kind: input.kind,
    reviewedAt: input.reviewedAt ?? new Date().toISOString(),
    ...(typeof ctime === "number" && Number.isFinite(ctime) ? { fileCreatedTime: ctime } : {}),
    fieldsHash: hashReviewFields(input.kind, input.note, fingerprintVersion),
    mode: input.mode,
    bodySources: input.mode === "fields-and-body"
      ? (input.bodySources ?? []).map((source) => ({ path: source.path, bodySha256: source.bodySha256 }))
      : [],
  };
}

export interface ReviewCurrentSource {
  path: string;
  /** 最新读取的原始 Markdown；undefined 表示缺失、歧义或读取失败。 */
  raw?: string;
  unavailableReason?: string;
}

export type ReviewEvaluationStatus =
  | "none"
  | "planned"
  | "current"
  | "fields-changed"
  | "body-changed"
  | "source-unavailable"
  | "identity-mismatch"
  | "unsupported-version"
  | "target-unavailable";

export interface ReviewEvaluation {
  status: ReviewEvaluationStatus;
  visible: boolean;
  fieldsChanged: boolean;
  bodyChanged: boolean;
  sourceUnavailable: boolean;
  identityMismatch: boolean;
  unsupportedVersion: boolean;
  emptyContent: boolean;
  /** 可并列展示的原因；不把字段与正文变化压成互相覆盖的一句话。 */
  reasons: Array<"fields" | "body" | "source" | "identity" | "version" | "empty" | "target">;
  receipt?: ReviewReceipt;
}

function evaluation(
  status: ReviewEvaluationStatus,
  values: Partial<Omit<ReviewEvaluation, "status" | "reasons" | "visible">> & { visible?: boolean } = {},
): ReviewEvaluation {
  const reasons: ReviewEvaluation["reasons"] = [];
  if (values.fieldsChanged) reasons.push("fields");
  if (values.bodyChanged) reasons.push("body");
  if (values.sourceUnavailable) reasons.push("source");
  if (values.identityMismatch) reasons.push("identity");
  if (values.unsupportedVersion) reasons.push("version");
  if (values.emptyContent) reasons.push("empty");
  if (status === "target-unavailable") reasons.push("target");
  return {
    status,
    visible: values.visible ?? status !== "planned",
    fieldsChanged: values.fieldsChanged ?? false,
    bodyChanged: values.bodyChanged ?? false,
    sourceUnavailable: values.sourceUnavailable ?? false,
    identityMismatch: values.identityMismatch ?? false,
    unsupportedVersion: values.unsupportedVersion ?? false,
    emptyContent: values.emptyContent ?? false,
    receipt: values.receipt,
    reasons,
  };
}

export interface EvaluateReviewInput {
  kind: ReviewKind;
  notePath: string;
  note: ReviewNote;
  receipt?: ReviewReceipt;
  currentFileCreatedTime?: number;
  sources?: readonly ReviewCurrentSource[];
  /** 目标笔记读取/解析失败时不得使用 metadata cache 冒充当前版本。 */
  targetAvailable?: boolean;
}

/**
 * 判定顺序：planned 隐藏 → 无回执 → 算法 → 目标/身份 → 字段 → 来源正文。
 * 字段与正文差异分别计算；来源不可用不会抹掉 fieldsChanged。
 */
export function evaluateReviewReceipt(input: EvaluateReviewInput): ReviewEvaluation {
  const { receipt, kind, note } = input;
  if (kind === "change-actual" && !isReviewKindApplicable(kind, note)) {
    return evaluation("planned", { visible: false, receipt });
  }
  if (!receipt || receipt.kind !== kind) return evaluation("none");
  if (input.targetAvailable === false) return evaluation("target-unavailable", { receipt });
  if (receipt.fingerprintVersion !== REVIEW_FINGERPRINT_VERSION) {
    return evaluation("unsupported-version", { receipt, unsupportedVersion: true });
  }

  const oldCtime = receipt.fileCreatedTime;
  const currentCtime = input.currentFileCreatedTime;
  const identityMismatch = typeof oldCtime === "number" && Number.isFinite(oldCtime)
    && typeof currentCtime === "number" && Number.isFinite(currentCtime)
    && oldCtime !== currentCtime;
  if (identityMismatch) return evaluation("identity-mismatch", { receipt, identityMismatch: true });

  const fieldsHash = hashReviewFields(kind, note);
  const emptyContent = !hasReviewableContent(kind, note);
  // 即使异常/伪造回执的哈希恰好等于空值，也不允许空内容显示“可复核当前”。
  const fieldsChanged = fieldsHash !== receipt.fieldsHash || emptyContent;
  let bodyChanged = false;
  let sourceUnavailable = false;

  if (receipt.mode === "fields-and-body") {
    const currentSources = new Map((input.sources ?? []).map((source) => [source.path, source]));
    for (const expected of receipt.bodySources) {
      const source = currentSources.get(expected.path);
      if (!source || source.raw === undefined) {
        sourceUnavailable = true;
        continue;
      }
      const body = reviewBodyFromRaw(source.raw);
      if (!body.ok) {
        sourceUnavailable = true;
        continue;
      }
      const actualHash = `sha256:${sha256Hex(body.body)}`;
      if (actualHash !== expected.bodySha256) bodyChanged = true;
    }
    // 回执声明了来源但调用方完全未提供读取结果时，不得默认正文仍一致。
    if (!receipt.bodySources.length) sourceUnavailable = true;
  }

  if (sourceUnavailable) {
    return evaluation("source-unavailable", { receipt, fieldsChanged, bodyChanged, sourceUnavailable, emptyContent });
  }
  if (fieldsChanged) {
    return evaluation("fields-changed", { receipt, fieldsChanged, bodyChanged, emptyContent });
  }
  if (bodyChanged) return evaluation("body-changed", { receipt, fieldsChanged, bodyChanged, emptyContent });
  return evaluation("current", { receipt, emptyContent });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function validHash(value: unknown): value is string {
  return typeof value === "string" && HASH_PATTERN.test(value);
}

function validCtime(value: unknown): value is number | undefined {
  return value === undefined || (typeof value === "number" && Number.isFinite(value));
}

function normalizeReceipt(value: unknown): ReviewReceipt | undefined {
  if (!isRecord(value)) return undefined;
  if (value.version !== REVIEW_RECEIPT_VERSION) return undefined;
  if (value.kind !== "chapter-summary" && value.kind !== "entity-state" && value.kind !== "change-actual") return undefined;
  if (!Number.isInteger(value.fingerprintVersion) || (value.fingerprintVersion as number) < 1) return undefined;
  if (typeof value.reviewedAt !== "string" || !Number.isFinite(Date.parse(value.reviewedAt))) return undefined;
  if (!validHash(value.fieldsHash) || (value.mode !== "fields-only" && value.mode !== "fields-and-body")) return undefined;
  if (!validCtime(value.fileCreatedTime)) return undefined;
  if (!Array.isArray(value.bodySources)) return undefined;
  if (value.mode === "fields-only" && value.bodySources.length !== 0) return undefined;
  if (value.mode === "fields-and-body" && value.bodySources.length === 0) return undefined;
  const bodySources: ReviewBodySource[] = [];
  const seen = new Set<string>();
  for (const source of value.bodySources) {
    if (!isRecord(source) || typeof source.path !== "string" || !source.path.trim() || !validHash(source.bodySha256)) return undefined;
    if (seen.has(source.path)) return undefined;
    seen.add(source.path);
    bodySources.push({ path: source.path, bodySha256: source.bodySha256 });
  }
  return {
    version: REVIEW_RECEIPT_VERSION,
    fingerprintVersion: value.fingerprintVersion as number,
    kind: value.kind,
    reviewedAt: value.reviewedAt,
    ...(typeof value.fileCreatedTime === "number" ? { fileCreatedTime: value.fileCreatedTime } : {}),
    fieldsHash: value.fieldsHash,
    mode: value.mode,
    bodySources,
  };
}

export interface NormalizedReviewReceipts {
  projects: ReviewReceipts;
  discardedItems: number;
  discardedProjects: number;
}

/** 单条损坏只隔离该项；不支持的 fingerprintVersion 保留，由状态层提示更新。 */
export function normalizeReviewReceiptsWithDiagnostics(saved: unknown): NormalizedReviewReceipts {
  const projects: ReviewReceipts = {};
  let discardedItems = 0;
  let discardedProjects = 0;
  if (!isRecord(saved)) {
    if (saved !== undefined && saved !== null) discardedProjects += 1;
    return { projects, discardedItems, discardedProjects };
  }
  for (const [projectPath, rawProject] of Object.entries(saved)) {
    if (projectPath === "__proto__" || projectPath === "constructor" || projectPath === "prototype") continue;
    if (!isRecord(rawProject) || !isRecord(rawProject.items)) {
      discardedProjects += 1;
      continue;
    }
    const items: Record<string, ReviewReceipt> = {};
    for (const [notePath, rawReceipt] of Object.entries(rawProject.items)) {
      if (notePath === "__proto__" || notePath === "constructor" || notePath === "prototype") {
        discardedItems += 1;
        continue;
      }
      const receipt = normalizeReceipt(rawReceipt);
      if (!receipt) {
        discardedItems += 1;
        continue;
      }
      items[notePath] = receipt;
    }
    projects[projectPath] = { items };
  }
  return { projects, discardedItems, discardedProjects };
}

export function normalizeReviewReceipts(saved: unknown): ReviewReceipts {
  return normalizeReviewReceiptsWithDiagnostics(saved).projects;
}

export function getReviewReceipt(
  receipts: ReviewReceipts | undefined,
  projectPath: string,
  notePath: string,
  kind: ReviewKind,
): ReviewReceipt | undefined {
  const receipt = receipts?.[projectPath]?.items[notePath];
  return receipt?.kind === kind ? receipt : undefined;
}
