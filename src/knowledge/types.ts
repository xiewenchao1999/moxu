export const KNOWLEDGE_INDEX_SCHEMA = "moxu.knowledge-index.v1";
export const RULES_SCHEMA = "moxu.knowledge-rules.v1";
export const VOCABULARY_SCHEMA = "moxu.knowledge-vocabulary.v1";
export const DEFAULT_RULE_VERSION = 1;

export type KnowledgeKind =
  | "chapter-outline" | "chapter" | "scene" | "character" | "location"
  | "rule" | "world" | "faction" | "item" | "arc" | "foreshadow"
  | "change" | "project" | "reference" | "material" | "inbox"
  | "attachment" | "template" | "archive" | "export" | "system" | "unknown";

export const KNOWLEDGE_KINDS: readonly KnowledgeKind[] = [
  "chapter-outline", "chapter", "scene", "character", "location",
  "rule", "world", "faction", "item", "arc", "foreshadow",
  "change", "project", "reference", "material", "inbox",
  "attachment", "template", "archive", "export", "system", "unknown",
];

export type KnowledgeState =
  | "needs-review" | "filed" | "linked" | "used"
  | "archived" | "ignored" | "excluded";

export interface KnowledgeLink {
  raw: string;
  target?: string;
  unresolved?: boolean;
  ambiguous?: boolean;
}

export interface KnowledgeFile {
  path: string;
  raw: string;
  sha256: string;
  size: number;
  extension?: string;
  frontmatter: Record<string, unknown>;
  links: KnowledgeLink[];
  isAttachment?: boolean;
  parseError?: string;
  reasons?: string[];
  mtime?: number;
}

export interface RuleWhen {
  kinds?: KnowledgeKind[];
  pathIncludes?: string[];
  pathRegex?: string;
  properties?: Record<string, string[]>;
  extensions?: string[];
  inboxOnly?: boolean;
}

export interface DestinationRule {
  id: string;
  version: number;
  enabled: boolean;
  priority: number;
  confidence: number;
  when: RuleWhen;
  target: string;
  allowMove: boolean;
  /** When false, this rule is advisory only and cannot be accepted as a move. */
  authorOverride?: boolean;
}

export interface Vocabulary {
  schema: typeof VOCABULARY_SCHEMA;
  version: 1;
  types: Record<string, KnowledgeKind>;
  states: Record<string, string[]>;
  requiredProperties: Partial<Record<KnowledgeKind, string[]>>;
  allowedValues: Record<string, string[]>;
  excludedPaths: string[];
  archivePaths: string[];
  inboxPaths: string[];
  prosePaths: string[];
}

export type ReviewAction = "dismiss" | "restore" | "route" | "archive" | "revoke-mark";

export interface ReviewDecision {
  action: ReviewAction;
  path: string;
  /** For route decisions only: path after a confirmed move. */
  newPath?: string;
  target?: string;
  at?: string;
  ruleId?: string;
}

export interface DestinationCandidate {
  target: string;
  ruleId: string;
  ruleVersion: number;
  priority: number;
  confidence: number;
  authorOverride?: boolean;
}

export interface KnowledgeShardRef {
  path: string;
  label: string;
  kind: "project" | "domain";
  count: number;
}

export interface KnowledgeNote {
  path: string;
  title: string;
  kind: KnowledgeKind;
  state: KnowledgeState;
  summary?: string;
  keyFields: Record<string, string | number | boolean | string[]>;
  evidenceAnchors: string[];
  linkedFrom: string[];
  author?: string;
  updated?: string;
  updatedSource?: "file-mtime" | "frontmatter";
  validAsOf?: string;
  propertyIssues?: string[];
  shard?: string;
  target?: string;
  ruleId?: string;
  ruleVersion?: number;
  confidence?: number;
  confidenceScope?: "destination-and-state" | "state-only" | "author-decision" | "rule-conflict";
  candidates?: DestinationCandidate[];
  moveBlocked?: "allowMove" | "authorOverride";
  reasons: string[];
  sha256: string;
  size: number;
  inboxAgeDays?: number;
  parseError?: string;
  duplicateBasename?: boolean;
}

export interface KnowledgeMetrics {
  active: number;
  needsReview: number;
  filed: number;
  linked: number;
  used: number;
  archived: number;
  ignored: number;
  excluded: number;
  /** Live scans only; null in deterministic index artifacts because it depends on the current date. */
  inboxOverdue: number | null;
  destinationCoverage: number;
  orphans: number;
  unresolvedLinks: number;
  ambiguousLinks: number;
  missingPropertyValues: number;
  vocabularyViolations: number;
  duplicateBasenames: number;
  aliasConflicts: number;
  propertyTypeErrors: number;
  parseErrors: number;
  totalBytes: number;
}

export interface KnowledgeScanResult {
  schema: typeof KNOWLEDGE_INDEX_SCHEMA;
  notes: KnowledgeNote[];
  metrics: KnowledgeMetrics;
  projects: Array<{ folder: string; title: string; bookFolder?: string }>;
  shards: KnowledgeShardRef[];
  /** Effective merged vocabulary used by this scan, for Agent/CLI consumers. */
  vocabulary?: Vocabulary;
  ruleCount: number;
  limits: {
    contextEnabled: boolean;
    externalSearchRecommended: boolean;
    reasons: string[];
  };
}

export interface KnowledgeScanOptions {
  rules: DestinationRule[];
  vocabulary: Vocabulary;
  decisions?: readonly ReviewDecision[];
  inboxDays?: number;
  now?: Date;
}

export interface RuleReplayDiff {
  path: string;
  before?: string;
  after?: string;
  reasons: string[];
}
