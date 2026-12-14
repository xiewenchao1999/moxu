/**
 * FR-24 敏感词词表的只读存储适配。
 *
 * 词表是作者数据，不是插件派生数据：本适配器只读取用户指定的 vault 内文件，
 * 不创建、不改写、不复制到 data.json 或 _moxu。
 */

import type { App } from "obsidian";
import { normalizeSensitiveListPath, parseSensitiveWordList, type SensitiveWordList } from "../domain/sensitive";

export type SensitiveListLoad =
  | { status: "ok"; path: string; text: string; list: SensitiveWordList }
  | { status: "invalid-path"; path: string; message: string }
  | { status: "missing"; path: string; message: string }
  | { status: "read-error"; path: string; message: string };

export class SensitiveWordStore {
  constructor(private app: App) {}

  /** 重新读取词表；路径失效、文件被移动或读取失败都返回可展示的引导状态。 */
  async load(path: unknown): Promise<SensitiveListLoad> {
    const displayed = typeof path === "string" ? path.trim() : "";
    const clean = normalizeSensitiveListPath(path);
    if (!clean) {
      return {
        status: "invalid-path",
        path: displayed,
        message: "词表必须是 vault 内的 .txt 或 .md 文件，且不能放在 _moxu 目录。",
      };
    }
    const file = this.app.vault.getFileByPath(clean);
    if (!file) {
      return {
        status: "missing",
        path: clean,
        message: `找不到词表文件：${clean}。它可能已被移动或删除；请重新选择。`,
      };
    }
    try {
      const text = await this.app.vault.read(file);
      return { status: "ok", path: clean, text, list: parseSensitiveWordList(text) };
    } catch (error) {
      return {
        status: "read-error",
        path: clean,
        message: `无法读取词表：${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }
}
