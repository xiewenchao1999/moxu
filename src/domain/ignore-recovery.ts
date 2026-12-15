/**
 * FR-28：从既有 data.json 忽略键恢复“可识别信息”。
 * 这些键不是扫描结果快照：只解析键本身，不要求对应命中已加载，也不伪造位置。
 * 集合归属由调用方传入，因为敏感词新键与部分校对键都使用 NUL 分段。
 */

export type IgnoreRuleGroup = "proofread" | "frequency" | "sensitive";

export interface RecoveredIgnore {
  key: string;
  group: IgnoreRuleGroup;
  path?: string;
  rule?: string;
  match?: string;
  /** 键内锚点/序号，仅用于展示，不代表当前行号。 */
  anchor?: string;
  legacy: boolean;
}

function partsOf(key: string): string[] {
  return key.split("\0");
}

export function recoverIgnoreKey(key: string, collection: "proofread" | "sensitive" = "proofread"): RecoveredIgnore {
  const parts = partsOf(key);
  if (collection === "sensitive") {
    if (parts.length >= 2 && parts[0]) {
      return {
        key, group: "sensitive", path: parts[0], match: parts[1],
        anchor: parts.slice(2).join("\0"), legacy: false,
      };
    }
    return { key, group: "sensitive", legacy: true };
  }

  // 旧校对键：path \0 rule \0 match \0 occurrence
  if (parts.length === 4 && parts[0] && parts[1] && /^\d+$/.test(parts[3])) {
    return {
      key, group: "proofread", path: parts[0], rule: parts[1], match: parts[2],
      anchor: `第 ${parts[3]} 次出现`, legacy: true,
    };
  }
  if (parts.length >= 3 && parts[0] && parts[1]) {
    const group: IgnoreRuleGroup = parts[1] === "high-frequency-word" || parts[1] === "repeated-phrase"
      ? "frequency"
      : "proofread";
    return {
      key, group, path: parts[0], rule: parts[1], match: parts[2],
      anchor: parts.slice(3).join("\0"), legacy: false,
    };
  }
  return { key, group: "proofread", legacy: true };
}

export function recoverIgnoreKeys(
  keys: readonly string[],
  collection: "proofread" | "sensitive" = "proofread",
): RecoveredIgnore[] {
  return keys.map((key) => recoverIgnoreKey(key, collection));
}

export function ignoreGroupLabel(group: IgnoreRuleGroup): string {
  if (group === "frequency") return "高频词/重复短语";
  if (group === "sensitive") return "敏感词";
  return "文本校对";
}
