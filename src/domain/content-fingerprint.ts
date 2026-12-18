/**
 * 内存派生缓存的内容指纹工具。
 *
 * 只用于判断“内容是否变化”，不承担加密或持久化安全；不读写任何 YAML/data.json。
 * 双 32 位 FNV-1a + 长度计数足以在进程内避免常见碰撞，并保持内容变化必换指纹。
 */
import { signatureJson } from "./signature";

export class FingerprintBuilder {
  private h1 = 0x811c9dc5;
  private h2 = 0x9e3779b9;
  private length = 0;
  private tokens = 0;

  private hashText(text: string): void {
    this.length += text.length;
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      this.h1 = Math.imul(this.h1 ^ code, 0x01000193) >>> 0;
      this.h2 = Math.imul(this.h2 ^ code, 0x85ebca6b) >>> 0;
    }
  }

  private token(text: string): void {
    this.tokens += 1;
    this.hashText(text);
  }

  add(value: unknown): this {
    if (value === undefined) {
      this.token("u");
      return this;
    }
    if (value === null) {
      this.token("n");
      return this;
    }
    if (typeof value === "string") {
      this.token(`s${value.length}:`);
      this.hashText(value);
      return this;
    }
    if (typeof value === "number") {
      this.token(Number.isFinite(value) ? `d${value};` : `d${String(value)};`);
      return this;
    }
    if (typeof value === "boolean") {
      this.token(value ? "t" : "f");
      return this;
    }
    if (Array.isArray(value)) {
      this.token(`a${value.length}[`);
      for (const item of value) this.add(item);
      this.token("]");
      return this;
    }
    let text: string;
    try {
      text = signatureJson(value);
    } catch {
      text = String(value);
    }
    this.token(`j${text.length}:`);
    this.hashText(text);
    return this;
  }

  digest(): string {
    return `${this.tokens}:${this.length}:${this.h1.toString(36)}:${this.h2.toString(36)}`;
  }
}

/** 直接对长文本（如正文）计算指纹，不额外构造中间字符串。 */
export function fingerprintText(text: string): string {
  return new FingerprintBuilder().add(text).digest();
}

/** 原始 Markdown（含 YAML）指纹：优先使用写入保护哈希，否则对原文求指纹。 */
export function fingerprintFullSource(record: { contentSha256?: string; body?: string }): string {
  if (record.contentSha256) return `c:${record.contentSha256}`;
  return `t:${fingerprintText(record.body ?? "")}`;
}

/** 正文区指纹：用于只依赖正文的文字统计类派生数据。 */
export function fingerprintProse(record: { bodySha256?: string; body?: string }): string {
  if (record.bodySha256) return `b:${record.bodySha256}`;
  return `t:${fingerprintText(record.body ?? "")}`;
}
