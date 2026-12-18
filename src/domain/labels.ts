/**
 * v0.5 裁定 E：同一含义唯一措辞。
 * 这些常量只影响显示文案；YAML 键名与值保持不变。
 */

export const CHAPTER_STATUS_LABELS: Record<string, string> = {
  outlined: "章纲",
  draft: "初稿",
  revising: "修订中",
  final: "定稿",
  archived: "归档",
};

export const CHANGE_STATUS_LABELS: Record<string, string> = {
  actual: "成稿事实",
  planned: "计划中",
};

export const FORESHADOW_STATUS_LABELS: Record<string, string> = {
  open: "未兑现",
  paid: "已兑现",
  abandoned: "已放弃",
};

export const ENTITY_KIND_LABELS: Record<string, string> = {
  character: "人物",
  background: "故事背景",
  location: "地点",
  faction: "势力",
  item: "物品",
  rule: "世界规则",
  entity: "其他设定",
};

export const ENTITY_KIND_ORDER = ["character", "background", "location", "faction", "item", "rule", "entity"] as const;

/** 章节计划/事实字段：写作卡、规划详情与属性弹窗共用同一标签。 */
export const CHAPTER_FIELD_LABELS = {
  outline: "章纲",
  goal: "目标",
  conflict: "阻力",
  outcome: "结果与代价",
  information: "信息变化",
  hook: "章末牵引",
  summary: "成稿摘要",
} as const;

export type ChapterFieldKey = keyof typeof CHAPTER_FIELD_LABELS;

/** 写作卡与规划详情默认展示的五个计划字段顺序。 */
export const CHAPTER_PLAN_FIELD_ORDER: ChapterFieldKey[] = [
  "goal",
  "conflict",
  "outcome",
  "information",
  "hook",
];

/** 规划详情七个字段顺序。 */
export const CHAPTER_DETAIL_FIELD_ORDER: ChapterFieldKey[] = [
  "outline",
  "goal",
  "conflict",
  "outcome",
  "information",
  "hook",
  "summary",
];

/** 人物变化的可编辑字段标签（与属性弹窗一致）。 */
export const CHANGE_FIELD_LABELS = {
  pressure: "具体压力 / 处境",
  options: "可选做法",
  plan: "计划中的选择",
  choice: "实际选择",
  inaction: "有意不行动",
  action: "可观察行动",
  consequence: "直接后果",
  cost: "付出的代价",
  after: "之后的局面 / 状态",
  evidence: "正文定位",
} as const;

/** 人物要点标签（与属性弹窗一致）。 */
export const CHARACTER_FIELD_LABELS = {
  summary: "一句话说明",
  state: "当前状态",
  desire: "欲望",
  fear: "恐惧",
  flaw: "误判",
  boundary: "边界",
  voice: "语言",
} as const;

export function chapterStatusLabel(status: string | undefined): string {
  if (!status) return "初稿";
  return CHAPTER_STATUS_LABELS[status] ?? status;
}

export function changeStatusLabel(status: string | undefined): string {
  if (!status) return "未设置状态";
  return CHANGE_STATUS_LABELS[status] ?? status;
}

export function foreshadowStatusLabel(status: string | undefined): string {
  if (!status) return "未兑现";
  return FORESHADOW_STATUS_LABELS[status] ?? status;
}
