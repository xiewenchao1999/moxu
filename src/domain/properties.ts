export function normalizeStringList(value: unknown): string[] {
  if (value === null || value === undefined) return [];
  const values = Array.isArray(value) ? value : String(value).split(/[,，、;；]/);
  return values
    .flatMap((item) => typeof item === "string" ? [item] : item && typeof item === "object" && "path" in item ? [String((item as { path: unknown }).path)] : [])
    .map((item) => item.trim())
    .filter(Boolean);
}

export function scalarString(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return undefined;
}

export const EDITABLE_TEXT_PROPERTIES = [
  "summary", "state", "desire", "fear", "flaw", "boundary", "voice",
  "rule", "cost", "limit", "outline", "goal", "conflict", "outcome",
  "hook", "information", "premise", "status", "arc", "planted", "payoff",
  "deadline", "title", "type", "order", "plannedWordCount", "dailyGoal", "wordTarget",
  "chapterFolder", "exportFolder", "chapter", "evidence", "pressure",
  "options", "plan", "choice", "inaction", "action", "consequence", "after",
] as const;

export function unsupportedTextProperties(
  fm: Record<string, unknown>,
  keys: readonly string[] = EDITABLE_TEXT_PROPERTIES,
): string[] {
  return keys.filter((key) => {
    const value = fm[key];
    return value !== null && value !== undefined && typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean";
  });
}

export function assertSupportedProperties(fm: Record<string, unknown>, keys: readonly string[], label: string): void {
  // Only text fields owned by the forms are guarded. Native list/link fields
  // such as `characters` may be updated as arrays by other callers.
  const textKeys = keys.filter((key) => (EDITABLE_TEXT_PROPERTIES as readonly string[]).includes(key));
  const unsupported = unsupportedTextProperties(fm, textKeys);
  if (unsupported.length) {
    throw new Error(`《${label}》的 ${unsupported.join("、")} 是数组或对象。为避免删除其中的旧内容，已停止保存；请先在 Obsidian 属性面板手动整理为文本。`);
  }
}

export function finiteOrder(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

/** Normalize a link/path to Obsidian's link-resolution name. */
export function linkTarget(value: unknown): string {
  if (typeof value !== "string") return "";
  let text = value.trim();
  const wiki = /^\[\[([^\]]+)\]\]$/.exec(text);
  if (wiki) text = wiki[1];
  text = text.split("|")[0].split("#")[0];
  text = text.split("/").pop() ?? text;
  return text.replace(/\.md$/i, "").trim();
}

/** Obsidian resolves wiki links by basename/alias, not by our internal IDs. */
export function normalizeLinkName(value: unknown): string {
  return linkTarget(value).normalize("NFC").toLowerCase();
}

export function toWikilink(value: string, alias?: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("[[") && trimmed.endsWith("]]")) return trimmed;
  const suffix = alias && !trimmed.endsWith(`|${alias}`) ? `|${alias}` : "";
  return `[[${trimmed}${suffix}]]`;
}

export function chapterPathFromValue(value: unknown, resolve: (name: string) => string | undefined): string | undefined {
  const target = linkTarget(value);
  if (!target) return undefined;
  return resolve(target) ?? target;
}
