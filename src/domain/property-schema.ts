import { toWikilink } from "./properties";
import type { RelationOrigin } from "./types";
import { defaultVocabulary } from "../knowledge/vocabulary";
import type { Vocabulary } from "../knowledge/types";
import {
  CHAPTER_FIELD_LABELS,
  CHANGE_FIELD_LABELS,
  ENTITY_KIND_LABELS,
  FORESHADOW_STATUS_LABELS,
  CHAPTER_STATUS_LABELS,
  CHARACTER_FIELD_LABELS,
} from "./labels";

export type PropertyControl =
  | "text" | "textarea" | "number" | "date" | "select" | "relation"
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
  relation?: "character" | "location" | "entity" | "arc" | "chapter" | "change";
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
  | "project" | "chapter" | "foreshadow" | "arc" | "change"
  | "character" | "location" | "background" | "faction" | "item" | "rule" | "entity"
  | "unknown";

const TYPE_LABELS: Record<string, string> = {
  chapter: "章节", character: ENTITY_KIND_LABELS.character, location: ENTITY_KIND_LABELS.location,
  background: ENTITY_KIND_LABELS.background, faction: ENTITY_KIND_LABELS.faction,
  item: ENTITY_KIND_LABELS.item, rule: ENTITY_KIND_LABELS.rule, arc: "卷",
  foreshadow: "伏笔", change: "人物变化", project: "作品", entity: ENTITY_KIND_LABELS.entity,
};
const TYPE_ORDER = ["chapter", "character", "location", "background", "faction", "item", "rule", "arc", "foreshadow", "change", "project", "entity"];

const TYPE_FIELD: PropertyField = {
  key: "type", label: "笔记类型", control: "readonly", group: "advanced",
  help: "由墨序用于识别笔记；如需改变类型，请在 Obsidian 属性面板操作。",
};

function typeOptions(vocabulary: Vocabulary): PropertyOption[] {
  return TYPE_ORDER.filter((value) => vocabulary.types[value])
    .map((value) => ({ value, label: TYPE_LABELS[value] ?? value }));
}

const UNTYPED_TYPE_FIELD: PropertyField = {
  ...TYPE_FIELD,
  group: "basic",
  control: "select",
  options: typeOptions(defaultVocabulary()),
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

const AUTHOR_FIELD: PropertyField = {
  key: "author", label: "内容作者", control: "select", group: "advanced",
  options: [{ value: "human", label: "作者本人（human）" }, { value: "agent", label: "Agent（agent）" }],
  help: "权威字段。human 表示禁止 Agent 改写；未设置时按仓库契约处理，不自动猜测来源。",
};

const VALID_AS_OF_FIELD: PropertyField = {
  key: "valid_as_of", label: "事实确认日期", control: "date", group: "advanced",
  help: "作者最后确认该设定/事实仍有效的日期；不同于文件修改时间 updated。",
};

const STATUS_LABELS: Record<string, string> = {
  ...CHAPTER_STATUS_LABELS,
  ...FORESHADOW_STATUS_LABELS,
  planned: "计划中", drafting: "写作中", completed: "已完成",
  actual: "成稿事实",
  open: FORESHADOW_STATUS_LABELS.open,
  active: "活跃 / 生效", dormant: "潜伏 / 暂停", inactive: "退场 / 失效", deceased: "已故",
};
export function canonicalStatusValues(vocabulary: Vocabulary, kind: string): string[] {
  // Forms and menus write canonical English values; legacy Chinese values are
  // preserved separately when already present.
  return (vocabulary.states[kind] ?? []).filter((value) => /^[a-z][a-z-]*$/.test(value));
}

const statusOptions = (vocabulary: Vocabulary, kind: string, labels: Record<string, string> = {}): PropertyOption[] =>
  canonicalStatusValues(vocabulary, kind)
    .map((value) => ({ value, label: labels[value] ?? STATUS_LABELS[value] ?? value }));
function statusFields(vocabulary: Vocabulary) {
  return {
    chapter: statusOptions(vocabulary, "chapter"),
    foreshadow: statusOptions(vocabulary, "foreshadow"),
    arc: statusOptions(vocabulary, "arc"),
    change: statusOptions(vocabulary, "change", { planned: "计划中", actual: "成稿事实" }),
    entity: statusOptions(vocabulary, "character"),
  };
}
const STATUS = statusFields(defaultVocabulary());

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
  RELATION("pov", "视角", "character", "本章主要由谁的视角展开；可搜索现有人物，也可直接输入新名字。"),
  RELATION("characters", "在场", "character", "可多选；保存为人物双链列表。新名字会按你输入的内容创建链接，但不会自动新建人物笔记。", true),
  RELATION("location", "本章地点", "location", "选择或输入地点笔记名称。"),
  RELATION("arc", "所属卷", "arc", "不选则归入“未分卷”；卷不需要维护章节清单。"),
  NUMBER("order", "章节顺序", "数字越小越靠前；可使用“按当前列表建议”后保存。"),
  NUMBER("plannedWordCount", "计划字数", "只用于本章计划，不会自动修改实际正文。", 0),
  AREA("outline", CHAPTER_FIELD_LABELS.outline, "计划：按发生顺序写几个关键转折；可以只写一句。"),
  AREA("goal", CHAPTER_FIELD_LABELS.goal, "计划：视角此刻想完成什么。"),
  AREA("conflict", CHAPTER_FIELD_LABELS.conflict, "计划：什么使目标变难；不是强制冲突公式。"),
  AREA("outcome", CHAPTER_FIELD_LABELS.outcome, "计划：预期结果；写完后以正文和成稿摘要为准。"),
  AREA("information", CHAPTER_FIELD_LABELS.information, "计划：谁知道了什么、误判了什么、读者知道了什么。"),
  AREA("hook", CHAPTER_FIELD_LABELS.hook, "计划：准备留下的问题；不会被当成上一章已经发生的事实。"),
  AREA("summary", CHAPTER_FIELD_LABELS.summary, "事实：正文实际发生了什么，供下一章回顾；与章纲分开。", "actual"),
  { key: "wordCount", label: "实际字数", control: "readonly", group: "actual", virtual: true, help: "由墨序根据当前正文计算，不写入 YAML。" },
  TYPE_FIELD,
];

const PROJECT_FIELDS: PropertyField[] = [
  TITLE_FIELD,
  { key: "folder", label: "作品文件夹", control: "readonly", group: "basic", virtual: true, help: "由作品索引所在位置决定；如需移动，请在 Obsidian 文件树中操作。" },
  AREA("premise", "一句话故事前提", "谁想要什么，被什么阻止，失败会失去什么。", "basic", 3),
  { key: "chapterFolder", label: "正文文件夹", control: "folder", group: "basic", help: "vault 相对路径，例如 小说/雾港/正文；也可以填作品文件夹之外的旧稿目录。", placeholder: "小说/雾港/正文" },
  NUMBER("dailyGoal", "每日字数目标", "只影响页头的「今日 X / Y」进度；与全书目标、截止日折算互相独立。", 1),
  NUMBER("wordTarget", "全书目标字数", "用于页头全书进度与作品页截止日折算；不会写入章节或修改正文。", 1),
  TEXT("deadline", "交稿截止日期", "可填 YYYY-MM-DD；只有可解析日期且未逾期时，作品页才显示按截止日折算。"),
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
  AREA("summary", CHARACTER_FIELD_LABELS.summary, "它与当前故事、人物选择或核心冲突有什么关系。", "basic", 2),
];

const CHANGE_FIELDS: PropertyField[] = [
  TITLE_FIELD,
  { key: "status", label: "记录性质", control: "select", group: "basic", options: STATUS.change, allowCustom: true, help: "计划中只用于构思；成稿事实需正文证据核验，只有正文确实写出后才标为“成稿事实”。" },
  RELATION("chapter", "来源章节", "chapter", "这条选择或变化发生在哪一章；不要求每章只有一条记录。"),
  TEXT("evidence", CHANGE_FIELD_LABELS.evidence, "可填写场景名、小标题、段落关键词或块 ID；只用于人工回溯，插件不会据此自动验证正文。"),
  RELATION("characters", "相关人物", "character", "可选择一个或多个受到影响、作出选择的人物。", true),
  AREA("pressure", CHANGE_FIELD_LABELS.pressure, "什么使选择变得困难；安静章节也可以只记录认知或关系的细微变化。", "basic", 2),
  AREA("options", CHANGE_FIELD_LABELS.options, "当时实际存在的两个或多个方向；不构成“必须两难”的要求。", "planning", 2),
  AREA("plan", CHANGE_FIELD_LABELS.plan, "只写准备怎么写；不会作为已发生事实进入后续上下文。", "planning", 2),
  AREA("choice", CHANGE_FIELD_LABELS.choice, "正文已经写出的选择；也可以记录有意的不行动。", "actual", 2),
  AREA("inaction", CHANGE_FIELD_LABELS.inaction, "如果人物没有行动，记录他/她回避了什么、默认接受了什么。", "actual", 2),
  AREA("action", CHANGE_FIELD_LABELS.action, "人物具体做了或说了什么，使读者能够辨认这个选择。", "actual", 2),
  AREA("consequence", CHANGE_FIELD_LABELS.consequence, "行动立即改变了什么；不必推断主题或人物弧光。", "actual", 2),
  AREA("cost", CHANGE_FIELD_LABELS.cost, "失去、牺牲或承担了什么；没有明确代价可留空。", "actual", 2),
  AREA("after", CHANGE_FIELD_LABELS.after, "此后哪些信息、关系、资源、位置或边界已经不同。", "actual", 3),
  RELATION("prior", "显式前因记录", "change", "只链接确实影响本条的先前变化；不按章节顺序自动猜测，支持插叙和多线叙事。", true),
  TYPE_FIELD,
];

const CHARACTER_FIELDS: PropertyField[] = [
  ...ENTITY_COMMON,
  AREA("desire", CHARACTER_FIELD_LABELS.desire, "此刻想得到什么、完成什么。", "basic", 2),
  AREA("fear", CHARACTER_FIELD_LABELS.fear, "害怕失去什么或被看穿什么。", "basic", 2),
  AREA("flaw", CHARACTER_FIELD_LABELS.flaw, "会因此做出什么错误选择。", "basic", 2),
  AREA("boundary", CHARACTER_FIELD_LABELS.boundary, "什么事绝不会做；若剧情要打破，需明确改人物或改情节。", "basic", 2),
  AREA("voice", CHARACTER_FIELD_LABELS.voice, "句长、回避词、口头禅、愤怒时的变化。", "basic", 2),
  AREA("state", CHARACTER_FIELD_LABELS.state, "身体、已知信息、关系、携带物；随正文更新。", "actual", 3),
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
  if (type === "project" || type === "chapter" || type === "foreshadow" || type === "arc" || type === "change") return type;
  if (type === "character" || type === "location" || type === "background" || type === "faction" || type === "item" || type === "rule" || type === "entity") return type;
  return "unknown";
}

/**
 * 笔记是否被当前作品识别为章节：显式 `type: chapter`，或正文目录内没有 `type` 的旧稿。
 *
 * 与 vault 扫描共用同一口径；只做判定，不读取或写入任何属性，也不会补写 `type`。
 */
export function isChapterNote(type: unknown, path: string, chapterFolder: string): boolean {
  if (type === "chapter") return true;
  if (type !== undefined && type !== null) return false;
  const root = chapterFolder.replace(/^\/+|\/+$/g, "");
  return !root || path === root || path.startsWith(`${root}/`);
}

export function propertyFieldsFor(kind: PropertyKind, vocabulary: Vocabulary = defaultVocabulary()): PropertyField[] {
  const withAuthority = (fields: PropertyField[]): PropertyField[] => [...fields, AUTHOR_FIELD, VALID_AS_OF_FIELD];
  let fields: PropertyField[];
  if (kind === "project") fields = PROJECT_FIELDS;
  // Chapter aliases are uncommon but valid; preserve them in the form rather
  // than declaring an existing native list unknown.
  else if (kind === "chapter") fields = [...CHAPTER_FIELDS, ALIASES_FIELD];
  else if (kind === "foreshadow") fields = FORESHADOW_FIELDS;
  else if (kind === "arc") fields = ARC_FIELDS;
  else if (kind === "change") fields = CHANGE_FIELDS;
  else if (kind === "character") fields = CHARACTER_FIELDS;
  else if (kind === "rule" || kind === "faction" || kind === "item") fields = WORLD_FIELDS;
  else if (kind === "location" || kind === "background" || kind === "entity") fields = SIMPLE_ENTITY_FIELDS;
  else fields = [TITLE_FIELD, ALIASES_FIELD, UNTYPED_TYPE_FIELD];

  const statuses = statusFields(vocabulary);
  const statusKind = kind === "chapter" || kind === "foreshadow" || kind === "arc" || kind === "change"
    ? kind : ["character", "location", "background", "faction", "item", "rule", "entity"].includes(kind) ? "entity" : undefined;
  return withAuthority(fields).map((field) => {
    if (field.key === "status" && statusKind) return { ...field, options: statuses[statusKind] };
    if (field.key === "type" && field.control === "select") return { ...field, options: typeOptions(vocabulary) };
    return field;
  });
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
  return path.replace(/\.md$/i, "");
}

export function propertyLinkKey(value: unknown): string {
  let text = String(value ?? "").trim();
  const wiki = /^\[\[([^\]]+)\]\]$/.exec(text);
  if (wiki) text = wiki[1];
  return text.split("|")[0].split("#")[0].trim().replace(/\.md$/i, "");
}

interface CandidateValue {
  value: string;
}

export function relationInputKey(value: unknown): string {
  let text = String(value ?? "").trim();
  const wiki = /^\[\[([^\]]+)\]\]$/.exec(text);
  if (wiki) text = wiki[1];
  return text.trim().replace(/\.md(?=[#|]|$)/i, "");
}

export function relationValueMatches(value: unknown, candidate: unknown): boolean {
  const actual = propertyLinkKey(value);
  const expected = propertyLinkKey(candidate);
  if (!actual || !expected) return false;
  if (actual === expected) return true;
  // A basename is only a legacy fallback when both sides are bare names. Once
  // a full vault path is known, never merge same-named notes.
  return !actual.includes("/") && !expected.includes("/") && actual === expected.split("/").pop();
}

function relationDisplayValue(value: unknown): string {
  if (isEditableRelationItem(value)) return value.value ?? value.resolved ?? value.raw;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const origin = value as RelationOrigin;
    return origin.resolved ?? origin.raw;
  }
  return String(value ?? "");
}

function candidateMatches(value: unknown, candidate: CandidateValue): boolean {
  return relationValueMatches(relationDisplayValue(value), candidate.value);
}

export function candidateSelected(values: readonly unknown[], candidate: CandidateValue, _all: readonly CandidateValue[] = [candidate]): boolean {
  return values.some((value) => candidateMatches(value, candidate));
}

export function removeCandidateValue(values: readonly unknown[], candidate: CandidateValue, _all: readonly CandidateValue[] = [candidate]): unknown[] {
  return values.filter((value) => !candidateMatches(value, candidate));
}

/** Apply shape protection to the ORIGINAL YAML, never to normalized form values. */
export function safeKnownFields(
  fields: readonly PropertyField[],
  original: Record<string, unknown>,
  blocked: readonly string[],
): PropertyField[] {
  const blockedSet = new Set(blocked);
  return fields.map((field) => {
    const value = original[field.key];
    const wrongShape = field.complex && !isSafePropertyValue(field, value);
    if (!blockedSet.has(field.key) && !wrongShape) return field;
    return {
      ...field,
      control: "readonly" as const,
      help: "旧值的结构不能安全转换为当前控件；为避免删除其中内容，此项只读。请在 Obsidian 属性面板或文本模式整理。",
    };
  });
}

export function unknownPropertyFields(
  fm: Record<string, unknown>,
  knownKeys: ReadonlySet<string>,
): PropertyField[] {
  return Object.entries(fm)
    .filter(([key]) => !knownKeys.has(key))
    .map(([key, value]) => {
      // v0.3 R-06：未知旧字段一律只读，避免表单保存时把别的插件/模板字段
      // 误写成墨序的语义；删除走表单外的“移除未知字段”确认，不在这里提供入口。
      void value;
      return {
        key,
        label: `旧字段 · ${key}`,
        help: "旧字段只读：墨序不会覆盖、也不会在保存时复活已删除的字段。需要清理请使用表单外的“移除未知字段”（需确认）。",
        control: "readonly" as PropertyControl,
        group: "advanced" as const,
        advanced: true,
      };
    });
}

function originValue(origin: RelationOrigin): string {
  const raw = origin.raw.trim();
  // Existing scalar links may be quoted in YAML; the writer will quote the
  // emitted string as needed. Preserve wiki syntax, not YAML quote characters.
  return raw.replace(/^(["'])(.*)\1$/s, "$2");
}

export interface EditableRelationItem extends RelationOrigin {
  originIndex: number;
  value?: string;
}

function isEditableRelationItem(value: unknown): value is EditableRelationItem {
  return !!value && typeof value === "object" && !Array.isArray(value)
    && Number.isInteger((value as EditableRelationItem).originIndex);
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
  origins: Readonly<Record<string, RelationOrigin[]>> = {},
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
      if (field.control === "relation-list") {
        const previous = origins[field.key] ?? [];
        const rawItems = Array.isArray(raw) ? raw : String(raw ?? "").split(/[,，、;；\n]/);
        const emitted: string[] = [];
        const newKeys = new Set<string>();
        for (const item of rawItems) {
          if (isEditableRelationItem(item)) {
            const origin = previous[item.originIndex];
            if (origin) emitted.push(originValue(origin));
            continue;
          }
          const text = String(item ?? "").trim();
          if (!text) continue;
          const key = relationInputKey(text);
          if (newKeys.has(key)) continue;
          newKeys.add(key);
          emitted.push(toWikilink(text));
        }
        result[field.key] = emitted;
      } else {
        result[field.key] = normalizeListInput(Array.isArray(raw) ? raw : String(raw ?? "").split(/[,，、;；\n]/));
      }
      continue;
    }
    if (field.control === "relation") {
      const value = Array.isArray(raw) ? String(raw[0] ?? "").trim() : String(raw ?? "").trim();
      const previous = origins[field.key] ?? [];
      const origin = previous.find((item) => relationValueMatches(item.resolved ?? item.raw, value));
      const unchangedTarget = origin && propertyLinkKey(origin.resolved ?? origin.raw) === propertyLinkKey(value)
        && !relationInputKey(value).includes("#") && !relationInputKey(value).includes("|");
      result[field.key] = value ? (origin && unchangedTarget ? originValue(origin) : toWikilink(value)) : null;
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
  return ({ basic: "基本信息", planning: "本章计划", actual: "成稿事实", advanced: "高级与旧字段" })[group];
}
