/**
 * Deterministic-enough JSON for cache signatures. YAML aliases can produce
 * shared/circular object graphs in read-only `formValues`; JSON.stringify must
 * not turn a valid complex note into a scan failure. Ancestor tracking keeps
 * ordinary repeated references intact and only replaces actual cycles.
 */
export function signatureJson(value: unknown): string {
  try {
    // Fast path: ordinary notes never contain cyclic YAML aliases.
    return JSON.stringify(value);
  } catch {
    const ancestors: object[] = [];
    return JSON.stringify(value, function (this: unknown, _key, item) {
      if (typeof item === "bigint") return String(item);
      if (!item || typeof item !== "object") return item;
      while (ancestors.length && ancestors[ancestors.length - 1] !== this) ancestors.pop();
      if (ancestors.includes(item)) return "[Circular]";
      ancestors.push(item);
      return item;
    });
  }
}
