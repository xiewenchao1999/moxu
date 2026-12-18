// @vitest-environment happy-dom
/**
 * v0.5.1 第一批验证缺陷回归：V050-03/04/10/11/12 的样式、弹窗与样例库数据契约。
 * 页头真实像素几何由 Chrome 布局夹具与实机复验覆盖，这里锁住样式合同与关键 DOM 行为。
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { PropertyCenterModal } from "../src/ui/property-modal";
import { ChecksController } from "../src/ui/checks-ui";
import { chapterRawVersion } from "../src/domain/scan-session";
import { hashReviewBody } from "../src/domain/review-fingerprint";
import type { ChapterRecord } from "../src/domain/types";

beforeAll(() => {
  const window = new Window();
  for (const key of [
    "document", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLButtonElement",
    "HTMLSelectElement", "HTMLOptionElement", "HTMLDetailsElement", "Event", "MouseEvent",
    "KeyboardEvent", "InputEvent", "Node", "requestAnimationFrame", "window",
  ] as const) {
    Object.assign(globalThis, { [key]: window[key as keyof Window] });
  }
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.empty = function (this: HTMLElement) { this.replaceChildren(); };
  proto.addClass = function (this: HTMLElement, ...classes: string[]) { this.classList.add(...classes); };
  proto.removeClass = function (this: HTMLElement, ...classes: string[]) { this.classList.remove(...classes); };
  proto.toggleClass = function (this: HTMLElement, name: string, force?: boolean) { this.classList.toggle(name, force); };
  proto.setText = function (this: HTMLElement, text: string) { this.textContent = text; };
  proto.createDiv = function (this: HTMLElement, options?: CreateOptions) { return createEl.call(this, "div", options); };
  proto.createSpan = function (this: HTMLElement, options?: CreateOptions) { return createEl.call(this, "span", options); };
  proto.createEl = function (this: HTMLElement, tag: string, options?: CreateOptions) { return createEl.call(this, tag, options); };
  proto.scrollIntoView = function () {};

  interface CreateOptions {
    cls?: string;
    text?: string;
    value?: string;
    attr?: Record<string, string>;
  }

  function createEl(this: HTMLElement, tag: string, options?: CreateOptions) {
    const el = this.ownerDocument.createElement(tag);
    if (options?.cls) el.className = options.cls;
    if (options?.text !== undefined) el.textContent = options.text;
    if (options?.value !== undefined && "value" in el) (el as HTMLInputElement).value = options.value;
    for (const [key, value] of Object.entries(options?.attr ?? {})) {
      if (value !== undefined && value !== null) el.setAttribute(key, value);
    }
    this.append(el);
    if (tag === "option" && options?.attr && "selected" in options.attr) {
      (el as HTMLOptionElement).selected = true;
    }
    return el;
  }
});

beforeEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const { DomSetting } = vi.hoisted(() => {
class DomSetting {
  settingEl: HTMLElement;
  controlEl: HTMLElement;
  nameEl: HTMLElement;
  constructor(container: HTMLElement) {
    this.settingEl = container.createDiv({ cls: "setting-item" });
    this.nameEl = this.settingEl.createDiv({ cls: "setting-item-info" })
      .createDiv({ cls: "setting-item-name" });
    this.controlEl = this.settingEl.createDiv({ cls: "setting-item-control" });
  }
  setName(name: string) { this.nameEl.textContent = name; return this; }
  setDesc(_desc: string) { return this; }
  addText(callback: (text: { inputEl: HTMLInputElement; setValue(value: string): unknown; setPlaceholder(value: string): unknown; onChange(fn: (value: string) => void): unknown }) => void) {
    const input = this.controlEl.createEl("input", { attr: { type: "text" } });
    const api = {
      inputEl: input,
      setValue(value: string) { input.value = value; return this; },
      setPlaceholder(value: string) { input.placeholder = value; return this; },
      onChange(fn: (value: string) => void) { input.addEventListener("change", () => fn(input.value)); return this; },
    };
    callback(api);
    return this;
  }
  addTextArea(callback: (text: { inputEl: HTMLTextAreaElement; setValue(value: string): unknown; onChange(fn: (value: string) => void): unknown }) => void) {
    const input = this.controlEl.createEl("textarea");
    const api = {
      inputEl: input,
      setValue(value: string) { input.value = value; return this; },
      onChange(fn: (value: string) => void) { input.addEventListener("change", () => fn(input.value)); return this; },
    };
    callback(api);
    return this;
  }
  addDropdown(callback: (dropdown: {
    selectEl: HTMLSelectElement;
    addOption(value: string, label: string): unknown;
    setValue(value: string): unknown;
    onChange(fn: (value: string) => void): unknown;
  }) => void) {
    const select = this.controlEl.createEl("select");
    const api = {
      selectEl: select,
      addOption(value: string, label: string) {
        const option = select.createEl("option", { text: label, attr: { value } });
        option.value = value;
        return this;
      },
      setValue(value: string) { select.value = value; return this; },
      onChange(fn: (value: string) => void) { select.addEventListener("change", () => fn(select.value)); return this; },
    };
    callback(api);
    return this;
  }
  addToggle(callback: (toggle: { toggleEl: HTMLInputElement; setValue(value: boolean): unknown; onChange(fn: (value: boolean) => void): unknown }) => void) {
    const input = this.controlEl.createEl("input", { attr: { type: "checkbox" } });
    const api = {
      toggleEl: input,
      setValue(value: boolean) { input.checked = value; return this; },
      onChange(fn: (value: boolean) => void) { input.addEventListener("change", () => fn(input.checked)); return this; },
    };
    callback(api);
    return this;
  }
  addExtraButton(_callback: unknown) { return this; }
}
return { DomSetting };
});

vi.mock("obsidian", async (importOriginal) => {
  const actual = await importOriginal<typeof import("obsidian")>();
  return { ...actual, Setting: DomSetting };
});

const CSS = readFileSync(resolve(process.cwd(), "styles.css"), "utf8");
const V0501_START = CSS.indexOf("v0.5.1 验证轮修复");
const V0501_CSS = V0501_START >= 0 ? CSS.slice(V0501_START) : "";

describe("V050-10 作品属性弹窗保存按钮", () => {
  it("无改动时禁用并显示“保存修改”，有改动才启用并显示“保存修改（N）”", () => {
    const values = { type: "chapter", title: "一章", summary: "旧摘要" };
    const modal = new PropertyCenterModal({} as never, {
      target: {
        path: "书/正文/一章.md", title: "一章", kind: "chapter",
        values: { ...values }, originalValues: { ...values },
      },
      onSave: vi.fn(async () => undefined),
    });
    modal.open();
    const save = () => [...modal.contentEl.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent?.startsWith("保存修改"))!;
    expect(save().disabled).toBe(true);
    expect(save().textContent).toBe("保存修改");

    const field = modal.contentEl.querySelector<HTMLElement>(".moxu-property-field[data-property-key='summary']")!;
    const input = field.querySelector<HTMLTextAreaElement>("textarea")!;
    input.value = "新的摘要";
    input.dispatchEvent(new Event("change"));
    expect(save().disabled).toBe(false);
    expect(save().textContent).toBe("保存修改（1）");

    modal.close();
  });

  it("V051-03 / DR-V0501-05：字段改回原值后回收 dirty 计数，全部还原时恢复禁用", () => {
    const values = { type: "project", title: "雾港", dailyGoal: 500, wordTarget: 5000 };
    const modal = new PropertyCenterModal({} as never, {
      target: {
        path: "雾港/雾港.md", title: "雾港", kind: "project",
        values: { ...values }, originalValues: { ...values },
      },
      onSave: vi.fn(async () => undefined),
    });
    modal.open();
    const save = () => [...modal.contentEl.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent?.startsWith("保存修改"))!;
    const input = (key: string) => modal.contentEl
      .querySelector<HTMLElement>(`.moxu-property-field[data-property-key='${key}']`)
      ?.querySelector<HTMLInputElement>("input")!;
    const titleInput = input("title");
    const goalInput = input("dailyGoal");

    titleInput.value = "雾港·改";
    titleInput.dispatchEvent(new Event("change"));
    goalInput.value = "800";
    goalInput.dispatchEvent(new Event("change"));
    expect(save().disabled).toBe(false);
    expect(save().textContent).toBe("保存修改（2）");

    goalInput.value = "500";
    goalInput.dispatchEvent(new Event("change"));
    expect(save().disabled).toBe(false);
    expect(save().textContent).toBe("保存修改（1）");

    titleInput.value = "雾港";
    titleInput.dispatchEvent(new Event("change"));
    expect(save().disabled).toBe(true);
    expect(save().textContent).toBe("保存修改");

    modal.close();
  });
});

describe("V050-03 / V050-04 / V050-11 / v0.5.2 样式合同", () => {
  it("页头 ≥701 单行 44px，≤700 两行 56px（≤56）并隐藏标题行今日", () => {
    expect(V0501_CSS).toContain("@container moxu (min-width: 701px)");
    expect(V0501_CSS).toContain("@container moxu (max-width: 700px)");
    const wide = V0501_CSS.slice(
      V0501_CSS.indexOf("@container moxu (min-width: 701px)"),
      V0501_CSS.indexOf("@container moxu (max-width: 700px)"),
    );
    expect(wide).toMatch(/\.moxu-view \.moxu-header[\s\S]*?height: 44px;/);
    expect(wide).toMatch(/\.moxu-view \.moxu-compact-stats\s*\{\s*display:\s*none;/);
    const narrow = V0501_CSS.slice(
      V0501_CSS.indexOf("@container moxu (max-width: 700px)"),
      V0501_CSS.indexOf("v0.5.2 界面与设计修复"),
    );
    expect(narrow).toMatch(/\.moxu-view \.moxu-header[\s\S]*?height: 56px;[\s\S]*?min-height: 56px;[\s\S]*?max-height: 56px;/);
    expect(narrow).toMatch(/padding: 6px 10px 2px;/);
    expect(narrow).toMatch(/\.moxu-view \.moxu-header-today\s*\{\s*display:\s*none;/);
    expect(narrow).toMatch(/\.moxu-view \.moxu-compact-stats\s*\{[\s\S]*?height: 20px;/);
    // 同一数据唯一主位：≤700 隐藏标题行今日；≥701 隐藏紧凑统计。
    expect(narrow).toMatch(/\.moxu-view \.moxu-title-row\s*\{[\s\S]*?height: 28px;/);
    expect(narrow).toMatch(/\.moxu-view \.moxu-title-row \.moxu-button\s*\{\s*height: 28px;/);
  });

  it("V051-02 / DR-V0501-01/04/06：写作模式隐藏页头，紧凑行全书内联进度且标题行不换行", () => {
    const v0502 = CSS.slice(CSS.indexOf("v0.5.2 界面与设计修复"));
    expect(v0502).toMatch(/@container moxu \(max-width: 700px\)[\s\S]*?\.moxu-view:not\(\.moxu-view-sidebar\) \.moxu-title-row\s*\{[\s\S]*?flex-wrap:\s*nowrap;/);
    expect(CSS).not.toMatch(/\.moxu-view:not\(\.moxu-view-sidebar\)\s+\.moxu-title-row\s*\{\s*flex-wrap:\s*wrap;/);
    expect(v0502).toMatch(/\.moxu-compact-book-progress\s*\{[\s\S]*?height:\s*3px;/);
    expect(CSS).not.toContain("moxu-goal-compact");
    const writingRule = v0502.lastIndexOf(".moxu-view.is-writing-mode .moxu-header");
    expect(writingRule).toBeGreaterThan(v0502.indexOf("@container moxu (max-width: 700px)"));
    expect(v0502.slice(writingRule)).toMatch(/display:\s*none;/);
  });

  it("DR-V0501-02 / DR-V0502-01/02：Hero 元信息行真实 24px，链接无负外边距且侧栏焦点环不被 meta 裁切", () => {
    const meta = /\.moxu-view \.moxu-write-hero \.moxu-write-meta\s*\{([^}]*)\}/.exec(CSS)?.[1] ?? "";
    expect(meta).toContain("min-height: 24px");
    const rule = /\.moxu-view \.moxu-write-hero \.moxu-write-meta \.moxu-link,\s*\.moxu-view \.moxu-write-hero \.moxu-write-meta button\s*\{([^}]*)\}/.exec(CSS)?.[1] ?? "";
    expect(rule).toContain("height: 24px");
    expect(rule).toContain("min-height: 24px");
    expect(rule).toContain("min-width: 24px");
    expect(rule).toContain("line-height: 24px");
    expect(rule).toContain("margin: 0");
    expect(rule).not.toContain("-4px");
    expect(CSS).toMatch(/\.moxu-view\.moxu-view-sidebar \.moxu-write-hero \.moxu-write-meta\s*\{[^}]*margin:\s*0 -4px;[\s\S]*?padding:\s*0 4px 3px;[\s\S]*?overflow-x:\s*clip;[\s\S]*?overflow-y:\s*visible;/);
  });
});

describe("H3 核对新鲜度复用快照正文哈希", () => {
  it("bodySha256 存在时与 chapterRawVersion 判定一致，缺失时回退原有哈希", () => {
    const body = "---\ntype: chapter\ntitle: 一章\n---\n第一版正文。";
    const nextBody = `${body}\n补写。`;
    const base = (overrides: Partial<ChapterRecord> = {}): ChapterRecord => ({
      path: "书/正文/一章.md", title: "一章", order: 10, status: "draft", characters: [], links: [],
      linkedPaths: [], unresolvedLinks: [], wordCount: 20, body, mtime: 1, size: body.length,
      contentSha256: "content-1", metadataSha256: "meta-1",
      ...overrides,
    });
    const make = (chapters: ChapterRecord[]) => {
      const controller = new ChecksController({ currentProject: { path: "书/书.md" } } as never);
      (controller as unknown as Record<string, unknown>).context = { snapshot: { chapters }, currentChapter: undefined };
      (controller as unknown as Record<string, unknown>).session = {
        fresh: true,
        versions: new Map([[chapters[0].path, chapterRawVersion(chapters[0])]]),
        structureSignature: `${chapters[0].path}:${chapters[0].metadataSha256}`,
      };
      return controller;
    };
    const original = base({ bodySha256: hashReviewBody(body)! });
    const changed = base({ body: nextBody, bodySha256: hashReviewBody(nextBody)! });
    const controller = make([original]);
    controller.updateSnapshot({ chapters: [changed] } as never);
    expect([...(controller as unknown as { stalePaths: Set<string> }).stalePaths]).toEqual([original.path]);
    controller.updateSnapshot({ chapters: [original] } as never);
    expect([...(controller as unknown as { stalePaths: Set<string> }).stalePaths]).toEqual([]);

    // 有 bodySha256 时不读取正文、不重新做 SHA-256：body 访问即抛错也应正常完成。
    const trapped = base({ bodySha256: hashReviewBody(body)! });
    Object.defineProperty(trapped, "body", {
      configurable: true,
      get() { throw new Error("不应重算正文哈希"); },
    });
    const trappedController = make([original]);
    expect(() => trappedController.updateSnapshot({ chapters: [trapped] } as never)).not.toThrow();
    expect([...(trappedController as unknown as { stalePaths: Set<string> }).stalePaths]).toEqual([]);

    // 旧记录没有 bodySha256 时回退 chapterRawVersion，结果仍正确。
    const legacyOriginal = base();
    const legacyChanged = base({ body: nextBody });
    const legacy = make([legacyOriginal]);
    legacy.updateSnapshot({ chapters: [legacyChanged] } as never);
    expect([...(legacy as unknown as { stalePaths: Set<string> }).stalePaths]).toEqual([legacyOriginal.path]);
  });
});

describe("V050-12 example-vault 旧导出残留清理", () => {
  const root = resolve(process.cwd(), "example-vault");
  const markdownFiles = (folder: string): string[] => {
    const found: string[] = [];
    for (const name of readdirSync(folder)) {
      const full = join(folder, name);
      if (name === ".obsidian") continue;
      if (statSync(full).isDirectory()) found.push(...markdownFiles(full));
      else if (name.endsWith(".md")) found.push(full);
    }
    return found;
  };

  it("雾港作品索引与正文不含 exportFolder 或导出注释残留", () => {
    const index = readFileSync(resolve(root, "雾港/雾港.md"), "utf8");
    expect(index).not.toContain("exportFolder");
    expect(index).not.toContain("雾港/导出");
    const chapter = readFileSync(resolve(root, "雾港/正文/第1章 雨夜归港.md"), "utf8");
    expect(chapter).not.toContain("不应出现在导出中");
    for (const file of markdownFiles(root)) {
      const content = readFileSync(file, "utf8");
      expect(content, file).not.toContain("exportFolder");
      expect(content, file).not.toContain("不应出现在导出中");
      expect(content, file).not.toContain("雾港/导出");
    }
  });
});
