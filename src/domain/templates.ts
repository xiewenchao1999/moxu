/**
 * FR-16 字段模板：只影响新建，只允许 schema 内字段，未知字段忽略。
 *
 * 模板文本存 `data.json › templates`；本模块只做归一化、解析与预览，
 * 不创建文件、不修改既有笔记，也不新增 YAML 键。
 */

import { parseFrontmatter } from "./frontmatter";
import { propertyFieldsFor, type PropertyField, type PropertyKind } from "./property-schema";
import type { Vocabulary } from "../knowledge/types";

export type TemplateKind = "chapter" | "character" | "location" | "rule" | "foreshadow";

export const TEMPLATE_KINDS: readonly TemplateKind[] = [
  "chapter", "character", "location", "rule", "foreshadow",
];

export type TemplateTexts = Partial<Record<TemplateKind, string>>;

/** 模板正文上限，避免异常 data.json 拖慢新建流程。 */
const MAX_TEMPLATE_LENGTH = 20_000;

function isTemplateKind(value: string): value is TemplateKind {
  return (TEMPLATE_KINDS as readonly string[]).includes(value);
}

/** 容错读取 data.json 中的模板：只保留非空字符串；删除即恢复默认 schema。 */
export function normalizeTemplates(saved: unknown): TemplateTexts {
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
  const source = saved as Record<string, unknown>;
  const result: TemplateTexts = {};
  for (const kind of TEMPLATE_KINDS) {
    const value = source[kind];
    if (typeof value !== "string") continue;
    const text = value.trim();
    if (!text || text.length > MAX_TEMPLATE_LENGTH) continue;
    result[kind] = text;
  }
  return result;
}

export interface TemplateFieldPreview {
  key: string;
  label: string;
  value: unknown;
  /** 预览块用的单行文本。 */
  display: string;
}

export interface TemplatePreview {
  kind: TemplateKind;
  /** 只包含允许写入的 schema 字段。 */
  values: Record<string, unknown>;
  /** 按 schema 顺序排列，用于“将创建 N 个字段”。 */
  fields: TemplateFieldPreview[];
  /** 被忽略的未知/复杂字段，预览块给出 warning，不写入 YAML。 */
  ignoredKeys: string[];
  empty: boolean;
  error?: string;
}

/** 允许由模板填充的字段：排除只读、虚拟字段与由新建流程管理的 type/title。 */
function templateFields(kind: TemplateKind, vocabulary?: Vocabulary): PropertyField[] {
  const propertyKind = kind as PropertyKind;
  return propertyFieldsFor(propertyKind, vocabulary).filter((field) =>
    !field.virtual
    && field.control !== "readonly"
    && field.key !== "type"
    && field.key !== "title");
}

function displayValue(value: unknown): string {
  if (Array.isArray(value)) return value.map((item) => String(item)).join("、");
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  return String(value);
}

function isEmptyValue(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim().length === 0;
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

/**
 * 解析模板并生成新建前预览。
 *
 * 模板可以是完整的 `---` frontmatter 文本，也可以只写 `key: value` 行。
 * YAML 非法时返回 error，界面应回退默认 schema 并提示，不继续创建。
 */
export function previewTemplate(
  kind: TemplateKind,
  template: string,
  vocabulary?: Vocabulary,
): TemplatePreview {
  const text = template.trim();
  const base: TemplatePreview = { kind, values: {}, fields: [], ignoredKeys: [], empty: !text };
  if (!text || !isTemplateKind(kind)) return base;
  const fields = templateFields(kind, vocabulary);
  const allowed = new Map(fields.map((field) => [field.key, field]));
  const wrapped = text.startsWith("---") ? text : `---\n${text}\n---`;
  let parsed: Record<string, unknown> | null;
  try {
    parsed = parseFrontmatter(wrapped);
  } catch (error) {
    return {
      ...base,
      empty: false,
      error: `模板不是有效的 YAML 键值文本：${error instanceof Error ? error.message : String(error)}`,
    };
  }
  if (!parsed) {
    return { ...base, empty: false, error: "模板不是有效的 YAML 键值文本。" };
  }

  const values: Record<string, unknown> = {};
  const ignoredKeys: string[] = [];
  // type/title/wordCount 由新建流程或墨序计算，模板里出现时静默忽略，不算“未知字段”。
  const managedKeys = new Set(["type", "title", "wordCount"]);
  for (const [rawKey, value] of Object.entries(parsed)) {
    const key = rawKey.trim();
    if (managedKeys.has(key)) continue;
    if (!allowed.has(key) || isEmptyValue(value)) {
      if (!allowed.has(key)) ignoredKeys.push(rawKey);
      continue;
    }
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      if (!ignoredKeys.includes(rawKey)) ignoredKeys.push(rawKey);
      continue;
    }
    if (Array.isArray(value) && !value.every((item) => typeof item === "string" || typeof item === "number")) {
      if (!ignoredKeys.includes(rawKey)) ignoredKeys.push(rawKey);
      continue;
    }
    values[key] = value;
  }

  return {
    kind,
    values,
    fields: fields
      .filter((field) => Object.hasOwn(values, field.key))
      .map((field) => ({
        key: field.key,
        label: field.label,
        value: values[field.key],
        display: displayValue(values[field.key]),
      })),
    ignoredKeys,
    empty: false,
  };
}
