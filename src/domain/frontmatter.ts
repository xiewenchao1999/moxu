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
  return stringify(value, {
    defaultStringType: "QUOTE_DOUBLE",
    defaultKeyType: "PLAIN",
    lineWidth: 0,
  }).trimEnd();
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
