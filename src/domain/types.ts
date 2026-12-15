export interface FileVersion {
  mtime?: number;
  /** Complete source hash, used by context/knowledge operations. */
  contentSha256?: string;
  /** BOM + YAML delimiters + YAML only; prose saves do not invalidate forms. */
  metadataSha256?: string;
}

export interface RelationOrigin {
  /** Original scalar YAML text, retained verbatim when an item is not removed. */
  raw: string;
  /** Obsidian-resolved vault path when the link exists. */
  resolved?: string;
}

export type ChapterStatus = "outlined" | "draft" | "revising" | "final" | "archived";
export type ForeshadowStatus = "open" | "paid" | "abandoned";

export interface ProjectRecord {
  path: string;
  folder: string;
  title: string;
  chapterFolder: string;
  dailyGoal: number;
  /** 全书目标字数；可选，只用于进度与每日配额推导，不写入章节。 */
  wordTarget?: number;
  /** 交稿截止日期；YYYY-MM-DD 时可推导每日配额，否则仅展示原文。 */
  deadline?: string;
  premise?: string;
  frontmatter?: Record<string, unknown>;
  mtime?: number;
  contentSha256?: string;
  metadataSha256?: string;
}

export interface ChapterRecord {
  path: string;
  title: string;
  order?: number;
  status: string;
  pov?: string;
  characters: string[];
  location?: string;
  summary?: string;
  outline?: string;
  goal?: string;
  conflict?: string;
  outcome?: string;
  hook?: string;
  arc?: string;
  information?: string;
  plannedWordCount?: number;
  links: string[];
  /** Unique Obsidian-resolved targets from body prose only. */
  linkedPaths?: string[];
  /** Basenames whose body wikilink is ambiguous in this vault. */
  ambiguousLinks?: string[];
  unresolvedLinks?: string[];
  wordCount: number;
  body: string;
  readError?: string;
  /** 原文 YAML 解析失败；供 FR-26/28 覆盖清单使用，不代表 metadata cache 成功。 */
  parseError?: string;
  /** 精确原文正文区的运行时哈希；不写入 YAML。 */
  bodySha256?: string;
  fileCreatedTime?: number;
  unsupportedProperties?: string[];
  frontmatter?: Record<string, unknown>;
  formValues?: Record<string, unknown>;
  relationOrigins?: Record<string, RelationOrigin[]>;
  mtime: number;
  size: number;
  issues?: string[];
  contentSha256?: string;
  metadataSha256?: string;
}

export interface ForeshadowRecord {
  path: string;
  title: string;
  status: string;
  planted?: string;
  payoff?: string;
  deadline?: string;
  links: string[];
  summary?: string;
  frontmatter?: Record<string, unknown>;
  formValues?: Record<string, unknown>;
  relationOrigins?: Record<string, RelationOrigin[]>;
  mtime?: number;
  contentSha256?: string;
  metadataSha256?: string;
  readError?: string;
  parseError?: string;
  fileCreatedTime?: number;
}

export interface EntityRecord {
  path: string;
  title: string;
  kind: "character" | "location" | "background" | "entity" | "faction" | "item" | "rule";
  aliases: string[];
  summary?: string;
  state?: string;
  desire?: string;
  fear?: string;
  flaw?: string;
  boundary?: string;
  voice?: string;
  rule?: string;
  cost?: string;
  limit?: string;
  status?: string;
  unsupportedProperties?: string[];
  frontmatter?: Record<string, unknown>;
  formValues?: Record<string, unknown>;
  relationOrigins?: Record<string, RelationOrigin[]>;
  mtime: number;
  links: string[];
  contentSha256?: string;
  metadataSha256?: string;
  readError?: string;
  parseError?: string;
  fileCreatedTime?: number;
}

export interface ArcRecord {
  path: string;
  title: string;
  order?: number;
  goal?: string;
  conflict?: string;
  outcome?: string;
  status: string;
  unsupportedProperties?: string[];
  frontmatter?: Record<string, unknown>;
  formValues?: Record<string, unknown>;
  relationOrigins?: Record<string, RelationOrigin[]>;
  mtime: number;
  links: string[];
  contentSha256?: string;
  metadataSha256?: string;
  readError?: string;
  parseError?: string;
  fileCreatedTime?: number;
}

export interface VaultIssue {
  path: string;
  message: string;
}

export interface ContinuityIssue {
  code:
    | "foreshadow-overdue"
    | "payoff-status"
    | "missing-payoff"
    | "missing-plant"
    | "payoff-before-plant"
    | "broken-link"
    | "missing-order"
    | "duplicate-order"
    | "invalid-yaml"
    | "missing-entity"
    | "ambiguous-property-link"
    | "missing-change-chapter"
    | "broken-change-prior"
    | "change-cycle";
  severity: "info" | "warning";
  path: string;
  message: string;
  evidence?: string;
  chapterPath?: string;
}

export interface ReorderUpdate {
  path: string;
  from: number | null;
  to: number;
}

export interface ReorderPlan {
  updates: ReorderUpdate[];
  unchanged: number;
}

export interface WordCountOptions {
  mode: "mixed" | "characters";
}
