import { parseDocument, stringify, Pair, Scalar, YAMLMap, type Document } from "yaml";

export interface RawDocument {
  bom: string;
  eol: "\n" | "\r\n";
  frontmatter: string | null;
  body: string;
  contentStart: number;
  openingEnd: number;
}

/** Split raw markdown without normalizing or rewriting its body. */
export function splitDocument(raw: string): RawDocument {
  const bom = raw.startsWith("\uFEFF") ? "\uFEFF" : "";
  const text = bom ? raw.slice(1) : raw;
  const opening = /^---[ \t]*(?:\r?\n|$)/.exec(text);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";

  if (!opening) {
    return { bom, eol, frontmatter: null, body: text, contentStart: 0, openingEnd: 0 };
  }

  const openingEnd = opening[0].length;
  const rest = text.slice(openingEnd);
  const closing = /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m.exec(rest);
  if (!closing || closing.index === undefined) {
    throw new Error("frontmatter 缺少单独的 --- 结束行；为避免覆盖，已停止写入。");
  }

  const closingStart = openingEnd + closing.index;
  const contentStart = openingEnd + closing.index + closing[0].length;
  return {
    bom,
    eol,
    frontmatter: text.slice(openingEnd, closingStart),
    body: text.slice(contentStart),
    contentStart,
    openingEnd,
  };
}

interface ParsedFm {
  doc: Document;
  root: Record<string, unknown>;
}

function parseFm(frontmatter: string): ParsedFm {
  if (/^\s*\?\s+/m.test(frontmatter)) {
    throw new Error("frontmatter 含复杂键，无法安全定位属性；请先在 Obsidian 属性面板中整理。");
  }
  const doc = parseDocument(frontmatter, { prettyErrors: false });
  if (doc.errors.length > 0) {
    throw new Error(`YAML 无法解析：${doc.errors[0].message.split("\n")[0]}`);
  }
  const value = doc.toJS();
  // An actually empty/comment-only YAML region is safe to treat as {}.
  // An explicit `null`, array or scalar is not a key/value map and must be
  // refused rather than silently replaced.
  if (value === null && doc.contents === null) return { doc, root: {} };
  if (value === null || value === undefined || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("frontmatter 顶层必须是键值对象；为避免覆盖，已停止写入。");
  }
  if (doc.warnings.length > 0) {
    throw new Error(`YAML 存在无法安全改写的警告：${doc.warnings[0].message.split("\n")[0]}`);
  }
  return { doc, root: value as Record<string, unknown> };
}

export function parseFrontmatter(raw: string): Record<string, unknown> | null {
  const doc = splitDocument(raw);
  if (doc.frontmatter === null) return null;
  return parseFm(doc.frontmatter).root;
}

/**
 * The native parser is allowed to accelerate only a deliberately small
 * top-level scalar map. Lists, nested mappings, flow collections, tags,
 * anchors, block scalars and multiline values keep using the audited parser,
 * whose warnings and write-safety rules are part of the author-facing contract.
 */
function simpleScalarEntries(frontmatter: string): Array<[string, unknown]> | undefined {
  const lines = frontmatter.split(/\r?\n/);
  const entries: Array<[string, unknown]> = [];
  const seen = new Set<string>();
  for (const line of lines) {
    if (!line.trim() || /^[ \t]*#/.test(line)) continue;
    // Every content line must start at column zero. This excludes nested
    // collections, continuation lines and block-scalar bodies.
    if (/^[ \t]/.test(line)) return undefined;
    const match = /^([^?#[\]{},&*!|>'"%@`][^:]*?)[ \t]*:(?:[ \t]+(.*?))?[ \t]*$/.exec(line);
    if (!match || match[1] === "<<") return undefined;
    const key = match[1].trim();
    // Quoted/escaped keys need YAML decoding before equality checks; let the
    // audited parser handle them instead.
    if (!key || seen.has(key)) return undefined;
    const value = (match[2] ?? "").trim();
    // Empty collections are common (`characters: []`) and carry no nested
    // values; populated flow collections stay on the audited parser.
    if (/^[[{&*!|>]/.test(value) && value !== "[]" && value !== "{}") return undefined;
    // Quoted values must close on this same line.
    if ((value.startsWith('"') && !value.endsWith('"')) || (value.startsWith("'") && !value.endsWith("'"))) return undefined;
    const expected = stableScalarValue(value);
    if (expected === NO_FAST_SCALAR) return undefined;
    seen.add(key);
    entries.push([key, expected]);
  }
  return entries;
}

export function isSimpleScalarFrontmatter(frontmatter: string): boolean {
  return simpleScalarEntries(frontmatter) !== undefined;
}

function stripYamlComment(value: string): string {
  let quote = "";
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (quote === '"' && char === "\\") { i++; continue; }
    if (char === '"' || char === "'") {
      if (!quote) quote = char;
      else if (quote === char && !(char === "'" && value[i + 1] === "'")) quote = "";
    } else if (char === "#" && !quote && (i === 0 || /\s/.test(value[i - 1]))) {
      return value.slice(0, i).trimEnd();
    }
  }
  return value;
}

const NO_FAST_SCALAR = Symbol("not a stable scalar");
const QUOTED_SCALAR = Symbol("quoted scalar");

/** Only scalar forms whose value can be predicted independently of the app. */
function stableScalarValue(source: string): unknown {
  const value = stripYamlComment(source).trim();
  if (!value || value === "~" || value === "null" || value === "Null" || value === "NULL") return null;
  if (value === "[]") return [];
  if (value === "{}") return {};
  if (/^"(?:[^"\\]|\\.)*"$/.test(value) || /^'(?:[^']|'')*'$/.test(value)) {
    // Any double-quoted escape is left to the audited parser rather than
    // depending on YAML-version-specific escape support.
    return value.startsWith('"') && value.includes("\\") ? NO_FAST_SCALAR : QUOTED_SCALAR;
  }
  if (/^(?:true|false|True|False|TRUE|FALSE)$/.test(value)) return /^true$/i.test(value);
  if (/^-?(?:0|[1-9][0-9]*)$/.test(value)) {
    const number = Number(value);
    return Number.isSafeInteger(number) ? number : NO_FAST_SCALAR;
  }
  // Dates, floats, leading-zero integers, yes/on, tags and multiline
  // indicators stay on the audited parser. Plain strings containing colon-space
  // or a document marker are also refused.
  if (/^[-+]?[0-9]/.test(value)) return NO_FAST_SCALAR;
  if (/^(?:yes|no|on|off|y|n)$/i.test(value)) return NO_FAST_SCALAR;
  // Explicit tags, anchors, aliases, directives and multiline indicators are
  // never treated as plain strings. Unknown punctuation is also refused: the
  // fast path is an allowlist, not a attempt to emulate the YAML grammar.
  if (/^[!&*|>%@`]/.test(value)) return NO_FAST_SCALAR;
  if (/^[-?:](?:[ \t]|$)/.test(value)) return NO_FAST_SCALAR;
  if (/:[ \t]|[ \t]#|^(?:---|\.\.\.)(?:[ \t]|$)/.test(value)) return NO_FAST_SCALAR;
  return value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isPortableReadValue(value: unknown): boolean {
  return value === null || typeof value === "string" || typeof value === "boolean"
    || (typeof value === "number" && Number.isFinite(value))
    || (Array.isArray(value) && value.length === 0)
    || (isPlainObject(value) && Object.keys(value).length === 0);
}

/**
 * Read-only YAML fast path. Any native rejection, unexpected shape or unsafe
 * key falls back to parseFrontmatter so error text and fail-closed behavior do
 * not depend on the Obsidian version. `nativeParse` receives only the YAML
 * region, never the prose.
 */
export interface FrontmatterReadDetail {
  /** 原始文档切分结果；正文与元数据前缀可直接复用，避免再次 split。 */
  document: RawDocument;
  frontmatter: Record<string, unknown> | null;
  /**
   * true 表示本次读取由经过完整校验的解析器（parseFm）完成；读取方若还需要
   * parseFrontmatter 的安全警告检查，可直接信任该结果，无需重复解析 YAML。
   */
  audited: boolean;
  /**
   * true 表示本次读取已由严格的只读快速解析器验证：仅接受能证明与 parseFm
   * 结果、错误与警告语义一致的子集；读取方可直接信任安全结论而无需二次解析。
   */
  fastValidated?: boolean;
}

const FAST_UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const FAST_KEY_LINE = /^([^?#[\]{},&*!|>'"%@`][^:]*?)[ \t]*:(?:[ \t]+(.*?))?[ \t]*$/;
const FAST_LIST_LINE = /^([ \t]*)-(?:[ \t]|$)/;
const FAST_LIST_ITEM = /^([ \t]*)-(?:[ \t]|$)/;

type FastScalarResult = { ok: true; value: unknown } | { ok: false };

function parseFastQuoted(value: string): FastScalarResult {
  if (value.startsWith('"')) {
    // 双引号转义交给审校解析器，避免复刻 YAML 版本差异。
    if (value.includes("\\") || !/^"(?:[^"\\])*"$/.test(value)) return { ok: false };
    return { ok: true, value: value.slice(1, -1) };
  }
  if (!/^'(?:[^']|'')*'$/.test(value)) return { ok: false };
  return { ok: true, value: value.slice(1, -1).replace(/''/g, "'") };
}

/** 只接受可证明与 yaml 核心模式一致的标量；其余形态一律回退 parseFm。 */
function parseFastScalar(source: string): FastScalarResult {
  const value = stripYamlComment(source).trim();
  if (!value || value === "~" || value === "null" || value === "Null" || value === "NULL") {
    return { ok: true, value: null };
  }
  if (value === "[]") return { ok: true, value: [] };
  if (value === "{}") return { ok: true, value: {} };
  if (value.startsWith('"') || value.startsWith("'")) return parseFastQuoted(value);
  if (/^(?:true|false|True|False|TRUE|FALSE)$/.test(value)) {
    return { ok: true, value: /^true$/i.test(value) };
  }
  if (/^-?(?:0|[1-9][0-9]*)$/.test(value)) {
    if (value === "-0") return { ok: false };
    const number = Number(value);
    if (!Number.isSafeInteger(number)) return { ok: false };
    return { ok: true, value: number };
  }
  // YAML 1.2 核心模式不把日期解析为时间对象；其余以数字/符号开头的值回退审校解析器。
  if (/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return { ok: true, value };
  if (/^[-+]?[0-9]/.test(value)) return { ok: false };
  if (/^(?:yes|no|on|off|y|n)$/i.test(value)) return { ok: false };
  if (/^\./.test(value)) return { ok: false };
  if (/^[!&*|>%@`\[\]{}#,&?]/.test(value)) return { ok: false };
  if (/^[-+:]/.test(value)) return { ok: false };
  if (/[:\[\]{},"'\\#\t\r\n]/.test(value)) return { ok: false };
  if (/^(?:---|\.\.\.)(?:[ \t]|$)/.test(value)) return { ok: false };
  return { ok: true, value };
}

function parseFastFlowList(value: string): FastScalarResult {
  if (!value.startsWith("[") || !value.endsWith("]")) return { ok: false };
  const inner = value.slice(1, -1).trim();
  if (!inner) return { ok: true, value: [] };
  if (inner.includes("\n") || inner.includes("\r")) return { ok: false };
  const items: unknown[] = [];
  let index = 0;
  while (index < inner.length) {
    while (index < inner.length && (inner[index] === " " || inner[index] === "\t")) index += 1;
    if (index >= inner.length) return { ok: false };
    const start = index;
    const quote = inner[index];
    let rawItem: string;
    if (quote === '"' || quote === "'") {
      index += 1;
      let closed = false;
      while (index < inner.length) {
        const char = inner[index];
        if (quote === '"') {
          if (char === "\\") return { ok: false };
          if (char === '"') { closed = true; index += 1; break; }
          index += 1;
        } else if (char === "'") {
          if (inner[index + 1] === "'") { index += 2; continue; }
          closed = true; index += 1; break;
        } else {
          index += 1;
        }
      }
      if (!closed) return { ok: false };
      rawItem = inner.slice(start, index);
    } else {
      while (index < inner.length && inner[index] !== ",") {
        const char = inner[index];
        if (char === "[" || char === "]" || char === "{" || char === "}" || char === '"' || char === "'") {
          return { ok: false };
        }
        index += 1;
      }
      rawItem = inner.slice(start, index).trim();
      if (!rawItem) return { ok: false };
    }
    while (index < inner.length && (inner[index] === " " || inner[index] === "\t")) index += 1;
    const parsed = parseFastScalar(rawItem);
    if (!parsed.ok) return { ok: false };
    items.push(parsed.value);
    if (index < inner.length) {
      if (inner[index] !== ",") return { ok: false };
      index += 1;
      if (index >= inner.length) return { ok: false };
    }
  }
  return { ok: true, value: items };
}

/**
 * 只读快速解析器：仅处理顶层标量、标量列表（flow / block）与空集合；
 * 任何超出白名单的形态（嵌套、锚点、标签、转义、多行、复杂键、重复键、危险键等）
 * 返回 undefined，由 parseFm 给出原有错误与警告语义。
 */
export function parseFrontmatterFastRead(frontmatter: string): Record<string, unknown> | undefined {
  if (/\r(?!\n)/.test(frontmatter)) return undefined;
  const lines = frontmatter.split(/\r?\n/);
  const result: Record<string, unknown> = {};
  const seen = new Set<string>();
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim() || /^[ \t]*#/.test(line)) { index += 1; continue; }
    if (/^[ \t]/.test(line)) return undefined;
    if (/^-(?:[ \t]|$)/.test(line)) return undefined;
    const match = FAST_KEY_LINE.exec(line);
    if (!match) return undefined;
    const key = match[1].trim();
    if (!key || seen.has(key) || key === "<<" || key.includes("#") || FAST_UNSAFE_KEYS.has(key)) {
      return undefined;
    }
    const inline = match[2] ?? "";
    const strippedInline = stripYamlComment(inline).trim();
    index += 1;
    if (!strippedInline) {
      let lookahead = index;
      while (lookahead < lines.length) {
        const candidate = lines[lookahead];
        if (!candidate.trim() || /^[ \t]*#/.test(candidate)) { lookahead += 1; continue; }
        break;
      }
      if (lookahead < lines.length && FAST_LIST_LINE.test(lines[lookahead])) {
        const firstIndent = /^([ \t]*)/.exec(lines[lookahead])![1];
        if (firstIndent.includes("\t")) return undefined;
        const baseIndent = firstIndent.length;
        const items: unknown[] = [];
        let cursor = lookahead;
        while (cursor < lines.length) {
          const itemLine = lines[cursor];
          if (!itemLine.trim() || /^[ \t]*#/.test(itemLine)) { cursor += 1; continue; }
          const indent = /^([ \t]*)/.exec(itemLine)![1];
          if (indent.includes("\t")) return undefined;
          if (indent.length < baseIndent) break;
          if (indent.length > baseIndent) return undefined;
          const itemMatch = FAST_LIST_ITEM.exec(itemLine);
          if (!itemMatch) break;
          let itemText = itemLine.slice(indent.length + 1);
          if (itemText.startsWith(" ") || itemText.startsWith("\t")) itemText = itemText.slice(1);
          if (itemText.includes("\t")) return undefined;
          const parsed = parseFastScalar(itemText);
          if (!parsed.ok) return undefined;
          items.push(parsed.value);
          cursor += 1;
        }
        result[key] = items;
        seen.add(key);
        index = cursor;
        continue;
      }
      if (lookahead < lines.length && /^[ \t]/.test(lines[lookahead])) return undefined;
      result[key] = null;
      seen.add(key);
      continue;
    }
    let parsed: FastScalarResult;
    if (strippedInline.startsWith("[")) parsed = parseFastFlowList(strippedInline);
    else if (strippedInline.startsWith("{")) {
      parsed = strippedInline === "{}" ? { ok: true, value: {} } : { ok: false };
    } else {
      parsed = parseFastScalar(inline);
    }
    if (!parsed.ok) return undefined;
    result[key] = parsed.value;
    seen.add(key);
  }
  return result;
}

/**
 * 与 parseFrontmatterForRead 行为完全一致，同时返回切分文档与是否已走完整
 * 校验解析器，供快照读取在一次解析内复用正文/元数据派生。
 */
export function parseFrontmatterForReadDetailed(
  raw: string,
  nativeParse?: (yaml: string) => unknown,
): FrontmatterReadDetail {
  const document = splitDocument(raw);
  if (document.frontmatter === null) {
    return { document, frontmatter: null, audited: true, fastValidated: true };
  }
  const frontmatter = document.frontmatter;
  const simpleEntries = simpleScalarEntries(frontmatter);
  if (nativeParse && simpleEntries?.length) {
    try {
      const value: unknown = nativeParse(frontmatter);
      const entries = isPlainObject(value) ? Object.entries(value) : [];
      const sameKeys = isPlainObject(value) && entries.length === simpleEntries.length
        && simpleEntries.every(([key]) => Object.prototype.hasOwnProperty.call(value, key));
      let safe = isPlainObject(value) && sameKeys && entries.every(([key]) =>
        key !== "__proto__" && key !== "constructor" && key !== "prototype");
      if (safe && isPlainObject(value)) {
        for (const [key, expected] of simpleEntries) {
          const actual = value[key];
          if (!isPortableReadValue(actual)) { safe = false; break; }
          if (expected === QUOTED_SCALAR) {
            if (typeof actual !== "string") { safe = false; break; }
          } else if (JSON.stringify(actual) !== JSON.stringify(expected)) { safe = false; break; }
        }
      }
      if (safe && isPlainObject(value)) {
        return {
          document,
          frontmatter: value,
          audited: false,
          fastValidated: parseFrontmatterFastRead(frontmatter) !== undefined,
        };
      }
    } catch {
      // Duplicate keys and malformed YAML are reported by the audited parser
      // below, preserving the plugin's existing diagnostics.
    }
  }
  const fast = parseFrontmatterFastRead(frontmatter);
  if (fast !== undefined) {
    return { document, frontmatter: fast, audited: true, fastValidated: true };
  }
  return { document, frontmatter: parseFm(frontmatter).root, audited: true };
}

export function parseFrontmatterForRead(
  raw: string,
  nativeParse?: (yaml: string) => unknown,
): Record<string, unknown> | null {
  return parseFrontmatterForReadDetailed(raw, nativeParse).frontmatter;
}

/** Bytes that property edits may change. Prose edits deliberately do not
 * invalidate an open form. Throws when an opening YAML region is unterminated. */
export function metadataPrefix(raw: string): string {
  const doc = splitDocument(raw);
  if (doc.frontmatter === null) return doc.bom;
  const text = doc.bom ? raw.slice(doc.bom.length) : raw;
  const closing = /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m.exec(text.slice(doc.openingEnd));
  if (!closing || closing.index === undefined) throw new Error("无法定位 YAML 结束行");
  return raw.slice(0, doc.bom.length + doc.openingEnd + closing.index + closing[0].length);
}

function pairList(doc: Document): Pair[] {
  if (!(doc.contents instanceof YAMLMap)) return [];
  return doc.contents.items.filter((item): item is Pair => item instanceof Pair);
}

function pairFor(doc: Document, key: string): Pair | undefined {
  return pairList(doc).find((pair) => {
    const k = pair.key as Scalar | string | null;
    return typeof k === "string" ? k === key : k?.value === key;
  });
}

function replacePair(raw: string, key: string, value: unknown, orderMode = false): string {
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,40}$/.test(key) || key === "__proto__") {
    throw new Error("非法属性名。");
  }
  const doc = splitDocument(raw);
  const text = doc.bom ? raw.slice(1) : raw;

  if (doc.frontmatter === null) {
    if (value === null || value === undefined) return raw;
    const rendered = stringifyValue(value);
    return `${doc.bom}---${doc.eol}${formatProperty(key, rendered, doc.eol)}${doc.eol}---${doc.eol}${text}`;
  }

  const fm = doc.frontmatter;
  const parsed = parseFm(fm);
  if (parsed.doc.contents instanceof YAMLMap && parsed.doc.contents.flow) {
    throw new Error("flow 风格的 frontmatter 暂不支持局部改写；请先在 Obsidian 属性面板中修改。");
  }
  if (pairList(parsed.doc).some((item) => !(item.key instanceof Scalar))) {
    throw new Error("frontmatter 含复杂键，无法安全定位属性；请先在 Obsidian 属性面板中整理。");
  }
  const pair = pairFor(parsed.doc, key);
  // Anchors may be referenced by aliases elsewhere. Replacing only one side
  // can leave an unresolved alias, so route these files to Obsidian's editor.
  if (/(?:&[^\s,[\]{}]+|\*[^\s,[\]{}]+)/.test(fm)) {
    throw new Error("frontmatter 含 YAML 锚点或别名，局部改写可能破坏引用；请先在 Obsidian 属性面板中整理。");
  }
  if (orderMode && pair?.value) {
    const node = pair.value;
    if (!(node instanceof Scalar) || node.type !== "PLAIN" || typeof node.value !== "number") {
      throw new Error("order 必须是单行数字标量；多行、数组或对象请先在属性面板手动整理，再使用排序。");
    }
  }

  const rendered = value === null || value === undefined ? null : stringifyValue(value);
  let nextFm = fm;

  if (pair) {
    const keyRange = pair.key instanceof Scalar ? pair.key.range : undefined;
    if (!keyRange || keyRange[0] === undefined) throw new Error(`无法定位属性 ${key} 的范围，已停止写入。`);
    const start = keyRange[0];
    const eol = fm.includes("\r\n") ? "\r\n" : doc.eol;
    const newlineAt = fm.indexOf("\n", start);
    const headerEnd = newlineAt < 0 ? fm.length : newlineAt + 1;
    const valueRange = (pair.value as { range?: [number, number, number] } | undefined)?.range;
    let end = headerEnd;
    if (valueRange && typeof valueRange[2] === "number" && valueRange[2] > headerEnd) {
      const emptyNull = pair.value instanceof Scalar
        && pair.value.value === null
        && valueRange[0] === valueRange[1];
      end = emptyNull ? headerEnd : valueRange[2];
      // Collection/block ranges normally end before their trailing newline.
      // Consume only that newline, never following comment lines.
      const lineEnd = fm.indexOf("\n", end);
      if (lineEnd >= 0 && /^[ \t\r]*$/.test(fm.slice(end, lineEnd))) end = lineEnd + 1;
    }
    end = Math.max(start, Math.min(end, fm.length));
    const before = fm.slice(0, start);
    const after = fm.slice(end);
    let replacement = formatProperty(key, rendered ?? "null", eol);
    // Keep comments attached to any line of a multi-line scalar. Rather than
    // parsing quote escapes ourselves, scan physical lines outside block
    // scalar bodies and preserve trailing `#...` text verbatim.
    const oldValueText = fm.slice(start, end).replace(/\r?\n$/, "");
    const attachedComments = trailingComments(oldValueText, pair.value);
    if (attachedComments.length) replacement += ` ${attachedComments.join(" ")}`;
    nextFm = before + replacement + eol + after;
  } else if (rendered !== null) {
    const eol = fm.includes("\r\n") ? "\r\n" : doc.eol;
    const separator = fm.length > 0 && !fm.endsWith("\n") ? eol : "";
    const property = formatProperty(key, rendered, eol) + eol;
    nextFm = orderMode ? property + fm : `${fm}${separator}${property}`;
  }

  const result = doc.bom + text.slice(0, doc.openingEnd) + nextFm + text.slice(doc.openingEnd + fm.length);
  const resultFm = splitDocument(result).frontmatter;
  if (resultFm !== null) parseFm(resultFm);
  return result;
}

function stringifyValue(value: unknown): string {
  // 保持原生 YAML 风格：普通标量不加多余引号（如 status: revising）；
  // 需要引号的形态（数字样字符串、布尔、wikilink、含特殊标点等）由 yaml 自行判定。
  return stringify(value, {
    defaultStringType: "PLAIN",
    defaultKeyType: "PLAIN",
    lineWidth: 0,
  }).trimEnd();
}

/**
 * 按原生 YAML 风格渲染单个标量（R-18）。
 *
 * 新建笔记模板等自行拼 YAML 的路径复用此函数，避免出现“同一规则两套实现”：
 * 普通中文与可安全直出的字符串不加引号；`[[...]]`、数字样字符串、含特殊标点等
 * 必须引号才能保持字符串语义的值，由 YAML 发射器自动加必要引号。
 */
export function renderScalarValue(value: unknown): string {
  return stringifyValue(value);
}

/** Replace/add only the top-level order property; preserve prose. */
export function updateOrderProperty(raw: string, order: number): string {
  if (!Number.isFinite(order)) throw new Error("order 必须是有限数字。");
  return replacePair(raw, "order", order, true);
}

export function updateProperties(raw: string, values: Record<string, unknown>): string {
  let next = raw;
  for (const [key, value] of Object.entries(values)) next = updateScalarProperty(next, key, value);
  return next;
}

/** Update one known property; preserve every unrelated line and the prose. */
export function updateScalarProperty(raw: string, key: string, value: unknown): string {
  return replacePair(raw, key, value);
}

function findCommentStart(line: string): number {
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quote === '"' && char === "\\") { i++; continue; }
    if (char === '"' || char === "'") {
      if (!quote) quote = char;
      else if (quote === char) quote = "";
    } else if (char === "#" && !quote && (i === 0 || /\s/.test(line[i - 1]))) {
      return i;
    }
  }
  return -1;
}

function trailingComments(oldValueText: string, value: unknown): string[] {
  const lines = oldValueText.split(/\r?\n/);
  const block = value instanceof Scalar && ["BLOCK_FOLDED", "BLOCK_LITERAL"].includes(String(value.type));
  // In a block scalar, only the header line can carry a YAML comment; lines
  // beginning with # inside the body are content.
  const candidates = block ? lines.slice(0, 1) : lines;
  const comments: string[] = [];
  for (const line of candidates) {
    const at = findCommentStart(line);
    if (at >= 0) comments.push(line.slice(at).trim());
  }
  return comments;
}

function formatProperty(key: string, rendered: string, eol: string): string {
  const lines = rendered.trimEnd().split("\n");
  if (lines.length === 1 && !lines[0].startsWith("- ")) return `${key}: ${lines[0]}`;
  return `${key}:${eol}${lines.map((line) => `  ${line}`).join(eol)}`;
}

/**
 * 删除指定的顶层 YAML 键，保留其它行（含注释与顺序）与正文。
 *
 * 只用于“移除未知旧字段”（R-06）：键名必须是简单标量键；对象/列表字段的
 * 缩进行会一并删除，避免留下孤立子行。正文与 BOM、换行风格保持原样。
 */
export function removeTopLevelProperties(raw: string, keys: readonly string[]): string {
  const doc = splitDocument(raw);
  if (doc.frontmatter === null) return raw;
  const removable = new Set(keys.filter((key) => /^[A-Za-z0-9_-]+$/.test(key)));
  if (!removable.size) return raw;
  const lines = doc.frontmatter.split(/\r?\n/);
  const kept: string[] = [];
  let skipping = false;
  for (const line of lines) {
    const top = /^([A-Za-z0-9_-]+)[ \t]*:/.exec(line);
    if (top) skipping = removable.has(top[1]);
    if (!skipping) kept.push(line);
  }
  const original = doc.frontmatter.split(/\r?\n/);
  if (kept.length === original.length) return raw;
  // 删除块之后，把 YAML 末尾多余的空行收掉，避免在结束分隔线前留下空行。
  while (kept.length && kept[kept.length - 1].trim() === "") kept.pop();
  if (!kept.length) return `${doc.bom}${doc.body}`;
  return `${doc.bom}---${doc.eol}${kept.join(doc.eol)}${doc.eol}---${doc.eol}${doc.body}`;
}
