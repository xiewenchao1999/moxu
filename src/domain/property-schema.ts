import { toWikilink } from "./properties";

export type PropertyControl =
  | "text" | "textarea" | "number" | "select" | "relation"
  | "relation-list" | "list" | "folder" | "boolean" | "readonly";

export type PropertyGroup = "basic" | "planning" | "actual" | "advanced";

export interface PropertyOption {
  value: string;
  label: string;
  missing?: boolean;
}

export interface PropertyField {
  key: string;
  label: string;
  help?: string;
  control: PropertyControl;
  group: PropertyGroup;
  options?: PropertyOption[];
  relation?: "character" | "location" | "entity" | "arc" | "chapter";
  rows?: number;
  min?: number;
  max?: number;
  placeholder?: string;
  advanced?: boolean;
  allowCustom?: boolean;
  numericLabel?: string;
  virtual?: boolean;
  complex?: boolean;
}

export type PropertyKind =
  | "project" | "chapter" | "foreshadow" | "arc"
  | "character" | "location" | "background" | "faction" | "item" | "rule" | "entity"
  | "unknown";

const TYPE_OPTIONS: PropertyOption[] = [
  { value: "chapter", label: "章节" },
  { value: "character", label: "人物" },
  { value: "location", label: "地点" },
  { value: "background", label: "故事背景" },
  { value: "faction", label: "势力" },
  { value: "item", label: "物品" },
  { value: "rule", label: "世界规则" },
  { value: "arc", label: "卷 / 故事弧" },
  { value: "foreshadow", label: "伏笔" },
  { value: "project", label: "作品索引" },
  { value: "entity", label: "其他设定" },
];

const TYPE_FIELD: PropertyField = {
  key: "type", label: "笔记类型", control: "readonly", group: "advanced",
  help: "由墨序用于识别笔记；如需改变类型，请在 Obsidian 属性面板操作。",
};

const UNTYPED_TYPE_FIELD: PropertyField = {
  ...TYPE_FIELD,
  group: "basic",
  control: "select",
  options: TYPE_OPTIONS,
  allowCustom: true,
  help: "旧笔记没有类型。可选择一种中文类型，保存后墨序才会按该类型显示和整理它；不确定时先保留空白。",
};

const TITLE_FIELD: PropertyField = {
  key: "title", label: "显示标题", control: "text", group: "basic",
  help: "只影响墨序中的显示；文件名不会随之改变。", placeholder: "留空时使用文件名",
};

const ALIASES_FIELD: PropertyField = {
  key: "aliases", label: "别名 / 曾用名", control: "list", group: "basic",
  help: "可添加当前不存在的新别名；每行一个，保存为原生 YAML 列表。", allowCustom: true,
  complex: true,
};

const STATUS = {
  chapter: [
    { value: "outlined", label: "章纲" },
    { value: "draft", label: "初稿" },
    { value: "revising", label: "修订中" },
    { value: "final", label: "已定稿" },
    { value: "archived", label: "已归档" },
  ],
  foreshadow: [
    { value: "open", label: "未回收" },
    { value: "paid", label: "已回收" },
    { value: "abandoned", label: "已放弃" },
  ],
  arc: [
    { value: "planned", label: "规划中" },
    { value: "drafting", label: "写作中" },
    { value: "completed", label: "已完成" },
    { value: "abandoned", label: "已放弃" },
  ],
  entity: [
    { value: "active", label: "活跃 / 生效" },
    { value: "dormant", label: "潜伏 / 暂停" },
    { value: "inactive", label: "退场 / 失效" },
    { value: "deceased", label: "已故" },
  ],
} satisfies Record<string, PropertyOption[]>;

const TEXT = (key: string, label: string, help?: string, group: PropertyGroup = "basic"): PropertyField =>
  ({ key, label, help, control: "text", group });

const AREA = (key: string, label: string, help: string, group: PropertyGroup = "planning", rows = 3): PropertyField =>
  ({ key, label, help, control: "textarea", group, rows });

const NUMBER = (key: string, label: string, help?: string, min?: number): PropertyField =>
  ({ key, label, help, control: "number", group: "basic", min, numericLabel: label });

const RELATION = (
  key: string, label: string, relation: NonNullable<PropertyField["relation"]>,
  help: string, multiple = false,
): PropertyField => ({
  key, label, help, relation, group: "basic",
  control: multiple ? "relation-list" : "relation",
  allowCustom: true,
  // Relation fields accept either a scalar link or a list only where the
  // control explicitly supports it; the UI marks other legacy shapes read-only.
  complex: true,
});

const CHAPTER_FIELDS: PropertyField[] = [
  TITLE_FIELD,
  { key: "status", label: "写作状态", control: "select", group: "basic", options: STATUS.chapter, allowCustom: true, help: "“章纲”只表示规划状态，不代表正文一定为空。" },
  RELATION("pov", "视角人物", "character", "本章主要由谁的视角展开；可搜索现有人物，也可直接输入新名字。"),
  RELATION("characters", "在场人物", "character", "可多选；保存为人物双链列表。新名字会按你输入的内容创建链接，但不会自动新建人物笔记。", true),
  RELATION("location", "本章地点", "location", "选择或输入地点笔记名称。"),
  RELATION("arc", "所属卷 / 故事弧", "arc", "不选则归入“未分卷”；卷不需要维护章节清单。"),
  NUMBER("order", "章节顺序", "数字越小越靠前；可使用“按当前列表建议”后保存。"),
  NUMBER("plannedWordCount", "计划字数", "只用于本章计划，不会自动修改实际正文。", 0),
  AREA("outline", "本章大纲", "计划：按发生顺序写几个关键转折；可以只写一句。"),
  AREA("goal", "具体目标", "计划：视角人物此刻想完成什么。"),
  AREA("conflict", "阻力", "计划：什么使目标变难；不是强制冲突公式。"),
  AREA("outcome", "结果与代价", "计划：预期结果；写完后以正文和实际摘要为准。"),
  AREA("information", "信息变化", "计划：谁知道了什么、误判了什么、读者知道了什么。"),
  AREA("hook", "章末牵引", "计划：准备留下的问题；不会被当成上一章已经发生的事实。"),
  AREA("summary", "成稿后的实际摘要", "事实：正文实际发生了什么，供下一章回顾；与本章大纲分开。", "actual"),
  { key: "wordCount", label: "实际字数", control: "readonly", group: "actual", virtual: true, help: "由墨序根据当前正文计算，不写入 YAML。" },
  TYPE_FIELD,
];

const PROJECT_FIELDS: PropertyField[] = [
  TITLE_FIELD,
  { key: "folder", label: "作品文件夹", control: "readonly", group: "basic", virtual: true, help: "由作品索引所在位置决定；如需移动，请在 Obsidian 文件树中操作。" },
  AREA("premise", "一句话故事前提", "谁想要什么，被什么阻止，失败会失去什么。", "basic", 3),
  { key: "chapterFolder", label: "正文文件夹", control: "folder", group: "basic", help: "vault 相对路径，例如 小说/雾港/正文；也可以填作品文件夹之外的旧稿目录。", placeholder: "小说/雾港/正文" },
  { key: "exportFolder", label: "导出文件夹", control: "folder", group: "basic", help: "不能与正文文件夹相同；若位于正文目录内，导出稿会自动排除。", placeholder: "小说/雾港/导出" },
  NUMBER("dailyGoal", "每日字数目标", "只影响写作台的今日进度显示。", 1),
  TYPE_FIELD,
];

const FORESHADOW_FIELDS: PropertyField[] = [
  TITLE_FIELD,
  { key: "status", label: "伏笔状态", control: "select", group: "basic", options: STATUS.foreshadow, allowCustom: true, help: "状态与章节链接不一致时，墨序只提醒，不自动更改。" },
  RELATION("planted", "埋设章节", "chapter", "这条线索首次出现的章节。"),
  RELATION("payoff", "兑现章节", "chapter", "回答或回收这条线索的章节。"),
  TEXT("deadline", "计划兑现时间", "可填“第12章前”“第三卷末”等人类可读文字，不强制日期格式。"),
  AREA("summary", "伏笔说明", "向读者承诺了什么，以及兑现时必须回答什么。", "actual", 3),
  TYPE_FIELD,
];

const ARC_FIELDS: PropertyField[] = [
  TITLE_FIELD,
  NUMBER("order", "卷顺序", "数字越小越靠前。"),
  { key: "status", label: "卷状态", control: "select", group: "basic", options: STATUS.arc, allowCustom: true },
  AREA("goal", "本卷目标", "这一段要完成什么。"),
  AREA("conflict", "主要升级", "阻力如何变化、代价如何累积。"),
  AREA("outcome", "卷末结果", "完成、失败或付出代价后，局面如何改变。", "actual"),
  TYPE_FIELD,
];

const ENTITY_COMMON: PropertyField[] = [
  TITLE_FIELD,
  ALIASES_FIELD,
  AREA("summary", "一句话说明", "它与当前故事、人物选择或核心冲突有什么关系。", "basic", 2),
];

const CHARACTER_FIELDS: PropertyField[] = [
  ...ENTITY_COMMON,
  AREA("desire", "外在欲望", "此刻想得到什么、完成什么。", "basic", 2),
  AREA("fear", "恐惧", "害怕失去什么或被看穿什么。", "basic", 2),
  AREA("flaw", "误判 / 缺陷", "会因此做出什么错误选择。", "basic", 2),
  AREA("boundary", "不可越过的边界", "什么事绝不会做；若剧情要打破，需明确改人物或改情节。", "basic", 2),
  AREA("voice", "语言指纹", "句长、回避词、口头禅、愤怒时的变化。", "basic", 2),
  AREA("state", "当前状态", "身体、已知信息、关系、携带物；随正文更新。", "actual", 3),
  { key: "status", label: "人物状态", control: "select", group: "basic", options: STATUS.entity, allowCustom: true },
  TYPE_FIELD,
];

const WORLD_FIELDS: PropertyField[] = [
  ...ENTITY_COMMON,
  AREA("rule", "核心规则", "能做什么、如何运作。", "basic", 3),
  AREA("limit", "边界 / 限制", "不能做什么、在什么条件下失效。", "basic", 2),
  AREA("cost", "使用代价", "违背或使用它会失去什么；没有代价也可留空。", "basic", 2),
  AREA("state", "当前状态 / 局势", "现在由谁掌握、是否生效、发生了什么变化。", "actual", 3),
  { key: "status", label: "设定状态", control: "select", group: "basic", options: STATUS.entity, allowCustom: true },
  TYPE_FIELD,
];

const SIMPLE_ENTITY_FIELDS: PropertyField[] = [
  ...ENTITY_COMMON,
  AREA("state", "当前状态 / 局势", "此刻的权力、位置、掌握者或正在发生的变化。", "actual", 3),
  { key: "status", label: "状态", control: "select", group: "basic", options: STATUS.entity, allowCustom: true },
  TYPE_FIELD,
];

export function kindFromType(type: unknown): PropertyKind {
  if (type === "project" || type === "chapter" || type === "foreshadow" || type === "arc") return type;
  if (type === "character" || type === "location" || type === "background" || type === "faction" || type === "item" || type === "rule" || type === "entity") return type;
  return "unknown";
}

export function propertyFieldsFor(kind: PropertyKind): PropertyField[] {
  if (kind === "project") return PROJECT_FIELDS;
  // Chapter aliases are uncommon but valid; preserve them in the form rather
  // than declaring an existing native list unknown.
  if (kind === "chapter") return [...CHAPTER_FIELDS, ALIASES_FIELD];
  if (kind === "foreshadow") return FORESHADOW_FIELDS;
  if (kind === "arc") return ARC_FIELDS;
  if (kind === "character") return CHARACTER_FIELDS;
  if (kind === "rule" || kind === "faction" || kind === "item") return WORLD_FIELDS;
  if (kind === "location" || kind === "background" || kind === "entity") return SIMPLE_ENTITY_FIELDS;
  return [TITLE_FIELD, ALIASES_FIELD, UNTYPED_TYPE_FIELD];
}

export function isSafePropertyValue(field: PropertyField, value: unknown): boolean {
  if (value === null || value === undefined || value === "") return true;
  if (field.control === "relation-list" || field.control === "list") {
    return Array.isArray(value)
      ? value.every((item) => typeof item === "string")
      : typeof value === "string";
  }
  if (field.control === "relation") {
    return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
  }
  return true;
}

export function ensureCurrentOption(options: PropertyOption[], current: unknown): PropertyOption[] {
  const value = typeof current === "string" || typeof current === "number" || typeof current === "boolean" ? String(current) : "";
  if (!value || options.some((option) => option.value === value)) return options;
  return [...options, { value, label: `旧值：${value}（保留）`, missing: true }];
}

export function canEditPropertyKey(key: string): boolean {
  return /^[A-Za-z][A-Za-z0-9_-]{0,40}$/.test(key) && key !== "__proto__";
}

export function propertyTargetPath(path: string): string {
  return path.split("/").pop()?.replace(/\.md$/i, "") ?? path;
}

export function unknownPropertyFields(
  fm: Record<string, unknown>,
  knownKeys: ReadonlySet<string>,
): PropertyField[] {
  return Object.entries(fm)
    .filter(([key]) => !knownKeys.has(key))
    .map(([key, value]) => {
      const keyWritable = canEditPropertyKey(key);
      // The list editor round-trips text scalars. Numeric/boolean lists need
      // their native types preserved, so they remain read-only here.
      const scalarList = Array.isArray(value) && value.every((item) => typeof item === "string");
      const complex = !keyWritable || (value !== null && typeof value === "object" && (
        !Array.isArray(value) || !scalarList
      )) || (Array.isArray(value) && !scalarList);
      const control: PropertyControl = complex
        ? "readonly"
        : Array.isArray(value) ? "list" : typeof value === "number" ? "number" : typeof value === "boolean" ? "boolean" : "text";
      return {
        key,
        label: `旧字段 · ${key}`,
        help: complex
          ? "这是对象或对象列表，墨序不会覆盖；请在 Obsidian 属性面板或文本模式中编辑。"
          : "这是笔记中原有的属性，保留英文键名，避免破坏你的模板或其他插件。",
        control,
        group: "advanced" as const,
        advanced: true,
        allowCustom: control === "list",
      };
    });
}

export function normalizeListInput(values: unknown[]): string[] {
  return [...new Set(values.map((value) => String(value).trim()).filter(Boolean))];
}

function parseNumber(field: PropertyField, raw: unknown): number | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  const value = Number(text);
  if (!Number.isFinite(value)) throw new Error(`${field.numericLabel ?? field.label}必须是数字；请只填写阿拉伯数字。`);
  if (field.min !== undefined && value < field.min) throw new Error(`${field.label}不能小于 ${field.min}。`);
  if (field.max !== undefined && value > field.max) throw new Error(`${field.label}不能大于 ${field.max}。`);
  return value;
}

export function changedPropertyValues(
  fields: readonly PropertyField[],
  drafts: Record<string, unknown>,
  dirty: ReadonlySet<string>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const field of fields) {
    if (!dirty.has(field.key) || field.control === "readonly" || field.virtual) continue;
    const raw = drafts[field.key];
    if (field.control === "number") {
      result[field.key] = parseNumber(field, raw);
      continue;
    }
    if (field.control === "boolean") {
      if (raw === null || raw === "") result[field.key] = null;
      else result[field.key] = raw === true || raw === "true";
      continue;
    }
    if (field.control === "list" || field.control === "relation-list") {
      const list = normalizeListInput(Array.isArray(raw) ? raw : String(raw ?? "").split(/[,，、;；\n]/));
      result[field.key] = field.control === "relation-list" ? list.map((item) => toWikilink(item)) : list;
      continue;
    }
    if (field.control === "relation") {
      const value = Array.isArray(raw) ? String(raw[0] ?? "").trim() : String(raw ?? "").trim();
      result[field.key] = value ? toWikilink(value) : null;
      continue;
    }
    const value = String(raw ?? "").trim();
    if (field.key === "title" && !value) throw new Error("显示标题不能为空；若想使用文件名，请在 Obsidian 属性面板删除 title。");
    result[field.key] = value || null;
  }
  return result;
}

export function suggestOrder(chapters: readonly { path: string }[], path: string): number | undefined {
  const index = chapters.findIndex((chapter) => chapter.path === path);
  return index < 0 ? undefined : (index + 1) * 10;
}

export function propertyGroupLabel(group: PropertyGroup): string {
  return ({ basic: "基本信息", planning: "本章 / 本卷计划", actual: "成稿事实与当前状态", advanced: "高级与旧字段" })[group];
}
