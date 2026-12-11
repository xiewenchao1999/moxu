import { KNOWLEDGE_KINDS, RULES_SCHEMA, type DestinationRule } from "./types";

const WHEN_KEYS = new Set(["kinds", "pathIncludes", "pathRegex", "properties", "extensions", "inboxOnly"]);
const KINDS = new Set<string>(KNOWLEDGE_KINDS);
const TARGET_PLACEHOLDERS = /\{\{(projectFolder|bookFolder|chapterFolder|characterFolder|locationFolder|ruleFolder|arcFolder|threadFolder|changeFolder|materialFolder|referenceFolder|attachmentFolder|sharedFolder|inbox|vaultRoot)\}\}/g;

export function validateRuleTarget(target: string): boolean {
  if (!target.trim() || target.includes("\\") || /^[A-Za-z]:|^[\\/]/.test(target)) return false;
  const withoutPlaceholders = target.replace(TARGET_PLACEHOLDERS, "root");
  if (withoutPlaceholders.includes("{{") || withoutPlaceholders.includes("}}")) return false;
  return !withoutPlaceholders.split("/").some((part) => part === "..");
}

export interface RulesEnvelope {
  version: number;
  rules: DestinationRule[];
  document: Record<string, unknown>;
}

/** Validate both JSON shape and semantic types used by the matcher. */
export function parseRulesEnvelope(raw: string): RulesEnvelope {
  const parsed = JSON.parse(raw) as { schema?: string; version?: number; rules?: DestinationRule[] } & Record<string, unknown>;
  if (parsed.schema !== RULES_SCHEMA || !Array.isArray(parsed.rules)) throw new Error("rules schema 不匹配");
  if (!Number.isInteger(parsed.version) || (parsed.version ?? 0) < 1) throw new Error("rules version 必须是正整数");
  const ids = new Set<string>();
  const valid = parsed.rules.every((rule) => {
    if (!rule || typeof rule !== "object" || Array.isArray(rule)) return false;
    if (typeof rule.id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(rule.id) || ids.has(rule.id)) return false;
    ids.add(rule.id);
    if (typeof rule.target !== "string" || !validateRuleTarget(rule.target)) return false;
    if (!rule.when || typeof rule.when !== "object" || Array.isArray(rule.when)) return false;
    if (!Number.isInteger(rule.version) || rule.version < 1) return false;
    if (!Number.isFinite(rule.priority)) return false;
    if (!Number.isFinite(rule.confidence) || rule.confidence < 0 || rule.confidence > 1) return false;
    if (typeof rule.enabled !== "boolean" || typeof rule.allowMove !== "boolean") return false;
    if ("authorOverride" in rule && typeof rule.authorOverride !== "boolean") return false;
    const when = rule.when;
    if (Object.keys(when).some((key) => !WHEN_KEYS.has(key))) return false;
    const arrayFields = ["kinds", "pathIncludes", "extensions"] as const;
    if (arrayFields.some((key) => key in when
      && (!Array.isArray(when[key]) || !(when[key] as unknown[]).every((value) => typeof value === "string" && value.length > 0)))) return false;
    if (when.kinds?.some((kind) => !KINDS.has(kind))) return false;
    if ("pathRegex" in when && typeof when.pathRegex !== "string") return false;
    if ("inboxOnly" in when && typeof when.inboxOnly !== "boolean") return false;
    if ("properties" in when && (when.properties === null || typeof when.properties !== "object" || Array.isArray(when.properties)
      || Object.entries(when.properties).some(([key, values]) => !key.trim()
        || !Array.isArray(values) || !values.every((value) => typeof value === "string")))) return false;
    if (typeof when.pathRegex === "string") {
      try { new RegExp(when.pathRegex); } catch { return false; }
    }
    return true;
  });
  if (!valid) throw new Error("rules 字段类型、ID、target 或 when 条件不合法");
  return { version: parsed.version!, rules: parsed.rules, document: parsed };
}

export function parseRulesDocument(raw: string): DestinationRule[] {
  return parseRulesEnvelope(raw).rules;
}

export function serializeRulesDocument(rules: DestinationRule[], version = 1, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...extra, schema: RULES_SCHEMA, version, rules }, null, 2) + "\n";
}
