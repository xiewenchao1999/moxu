import { KNOWLEDGE_KINDS, VOCABULARY_SCHEMA, type KnowledgeKind, type Vocabulary } from "./types";

/**
 * Closed vocabulary for mechanical checks. Unknown legacy values stay valid;
 * they are reported as "unregistered", never rewritten or treated as errors.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Validate every container consumed with Object.entries/iteration before merge. */
export function parseVocabulary(raw: string): Vocabulary {
  const parsed = JSON.parse(raw) as unknown;
  if (!isRecord(parsed) || parsed.schema !== VOCABULARY_SCHEMA || parsed.version !== 1) {
    throw new Error("vocabulary schema/version 不匹配");
  }
  const stringMap = (value: unknown, name: string): Record<string, string> => {
    if (!isRecord(value) || Object.entries(value).some(([key, item]) => !key || typeof item !== "string")) {
      throw new Error(`vocabulary.${name} 必须是字符串映射`);
    }
    return value as Record<string, string>;
  };
  const stringArray = (value: unknown, name: string): string[] => {
    if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item)) {
      throw new Error(`vocabulary.${name} 必须是非空字符串数组`);
    }
    return value;
  };
  const kindSet = new Set<string>(KNOWLEDGE_KINDS);
  const defaults = defaultVocabulary();
  const parsePatterns = (value: unknown, name: string): string[] => {
    const patterns = value === undefined ? defaults[name as "excludedPaths"] : stringArray(value, name);
    for (const source of patterns) {
      try { new RegExp(source, "i"); } catch { throw new Error(`vocabulary.${name} 含非法正则：${source}`); }
    }
    return patterns;
  };
  const types = parsed.types === undefined
    ? defaults.types as Record<string, string>
    : stringMap(parsed.types, "types");
  if (Object.values(types).some((kind) => !kindSet.has(kind))) {
    throw new Error("vocabulary.types 含有未登记的 KnowledgeKind");
  }
  const kindTypes = types as Record<string, KnowledgeKind>;
  const parseMapOfArrays = (value: unknown, name: string): Record<string, string[]> | undefined => {
    if (value === undefined) return undefined;
    if (!isRecord(value)) throw new Error(`vocabulary.${name} 必须是字段数组映射`);
    return Object.fromEntries(Object.entries(value).map(([key, items]) => [key, stringArray(items, `${name}.${key}`)]));
  };
  const states = parseMapOfArrays(parsed.states, "states");
  const requiredProperties = parseMapOfArrays(parsed.requiredProperties, "requiredProperties");
  if (requiredProperties) for (const key of Object.keys(requiredProperties)) {
    if (!kindSet.has(key)) throw new Error(`vocabulary.requiredProperties.${key} 不是已登记类型`);
  }
  const allowedValues = parseMapOfArrays(parsed.allowedValues, "allowedValues");
  return {
    schema: VOCABULARY_SCHEMA,
    version: 1,
    types: { ...defaults.types, ...kindTypes },
    states: { ...defaults.states, ...states },
    requiredProperties: { ...defaults.requiredProperties, ...requiredProperties } as Partial<Record<KnowledgeKind, string[]>>,
    allowedValues: { ...defaults.allowedValues, ...allowedValues },
    excludedPaths: parsePatterns(parsed.excludedPaths, "excludedPaths"),
    archivePaths: parsePatterns(parsed.archivePaths, "archivePaths"),
    inboxPaths: parsePatterns(parsed.inboxPaths, "inboxPaths"),
    prosePaths: parsePatterns(parsed.prosePaths, "prosePaths"),
  };
}

export function defaultVocabulary(): Vocabulary {
  return {
    schema: VOCABULARY_SCHEMA,
    version: 1,
    types: {
      project: "project",
      chapter: "chapter",
      "chapter-outline": "chapter-outline",
      scene: "scene",
      character: "character",
      location: "location",
      world: "world",
      background: "world",
      faction: "faction",
      item: "item",
      rule: "rule",
      entity: "world",
      arc: "arc",
      foreshadow: "foreshadow",
      change: "change",
      source: "reference",
      reference: "reference",
      material: "material",
      inbox: "inbox",
      "章纲": "chapter-outline",
      "章节": "chapter",
      "场景": "scene",
      "人物": "character",
      "地点": "location",
      "伏笔": "foreshadow",
      "卷": "arc",
      "变化": "change",
      "资料": "reference",
      "素材": "material",
      "灵感": "inbox",
    },
    states: {
      chapter: ["outlined", "draft", "revising", "final", "archived", "待写", "写作中", "初稿", "定稿", "已归档"],
      foreshadow: ["open", "paid", "abandoned", "未收", "已收", "已回收", "废弃"],
      arc: ["planned", "drafting", "completed", "abandoned", "规划中", "写作中", "已完成"],
      scene: ["待写", "写作中", "初稿", "定稿"],
      character: ["active", "dormant", "inactive", "deceased", "主角", "常驻", "反派", "已退场", "在世", "退场"],
      change: ["planned", "actual"],
    },
    requiredProperties: {
      "chapter-outline": ["章", "状态"],
      scene: ["所属章", "地点", "人物", "状态"],
      character: ["定位"],
      foreshadow: ["编号", "状态"],
    },
    allowedValues: {
      "章纲.状态": ["待写", "写作中", "初稿", "定稿"],
      "场景.状态": ["待写", "写作中", "初稿", "定稿"],
      "伏笔.状态": ["未收", "已收", "废弃"],
      "人物.定位": ["主角", "常驻", "反派", "已退场"],
      "人物.阵营": ["主角方", "敌对", "中立"],
      "人物.状态": ["在世", "退场"],
      "伏笔.层级": ["卷内", "跨卷", "全书"],
      "chapter.status": ["outlined", "draft", "revising", "final", "archived"],
      "foreshadow.status": ["open", "paid", "abandoned"],
    },
    excludedPaths: [
      "(^|/)\\.obsidian/", "(^|/)\\.git/", "(^|/)\\.trash/", "(^|/)_moxu/",
      "(^|/)_模板/", "(^|/)_tools?/", "(^|/)_工具/", "(^|/)node_modules/",
      "(^|/)导出/", "(^|/)exports?/", "(^|/)\\.screenshots/",
      "(^|/)_共享资料/教练记忆\\.md$", "(^|/)_共享资料/作者偏好\\.md$",
    ],
    archivePaths: ["(^|/)_归档/", "(^|/)_archive/", "(^|/)Archive/"],
    inboxPaths: ["(^|/)00-收件箱/", "(^|/)Inbox/", "(^|/)收集/", "(^|/)剪藏/"],
    prosePaths: ["(^|/)正文/", "(^|/)02-正文/", "(^|/)02-正文/场景/"],
  };
}
