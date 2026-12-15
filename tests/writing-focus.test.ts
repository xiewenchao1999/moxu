import { describe, expect, it } from "vitest";
import { resolveWritingModeFocus, shouldRestoreWritingFocus } from "../src/ui/focus";

/**
 * 最小 DOM 替身：只实现焦点回落判断用到的 isConnected / closest / querySelector。
 * 排除了 jsdom 依赖，保持测试环境为 node（仓库现状）。
 */
class FakeEl {
  isConnected = true;
  parent: FakeEl | null = null;
  classNames: string[];
  children = new Map<string, FakeEl>();
  tagName = "DIV";
  contained: FakeEl[] = [];

  constructor(name: string, classNames: string[] = [], parent: FakeEl | null = null) {
    this.name = name;
    this.classNames = classNames;
    this.parent = parent;
  }

  name: string;

  contains(el: FakeEl | null): boolean {
    return !!el && this.contained.includes(el);
  }

  closest(selector: string): FakeEl | null {
    if (selector !== ".prompt") return null;
    for (let node: FakeEl | null = this; node; node = node.parent) {
      if (node.classNames.includes("prompt")) return node;
    }
    return null;
  }

  querySelector<T>(selector: string): T | null {
    return (this.children.get(selector) as T | undefined) ?? null;
  }

  with(selector: string, child: FakeEl): FakeEl {
    this.children.set(selector, child);
    child.parent = this;
    return this;
  }
}

const as = (element: FakeEl) => element as unknown as HTMLElement;

describe("写作模式退出焦点（R-15）", () => {
  it("触发控件仍可用时回到触发控件", () => {
    const container = new FakeEl("container");
    const trigger = new FakeEl("header-writing-button");
    expect(resolveWritingModeFocus(as(container), as(trigger))).toBe(as(trigger));
  });

  it("命令面板入口（控件在 .prompt 内）回落到 Hero 主按钮", () => {
    const heroPrimary = new FakeEl("hero-primary", ["moxu-primary"]);
    const container = new FakeEl("container").with(".moxu-write-hero .moxu-write-actions .moxu-primary", heroPrimary);
    const prompt = new FakeEl("prompt", ["prompt"]);
    const input = new FakeEl("prompt-input", [], prompt);
    expect(resolveWritingModeFocus(as(container), as(input))).toBe(as(heroPrimary));
  });

  it("触发控件已被重渲染销毁时回落到 Hero 主按钮", () => {
    const heroPrimary = new FakeEl("hero-primary", ["moxu-primary"]);
    const container = new FakeEl("container").with(".moxu-write-hero .moxu-write-actions .moxu-primary", heroPrimary);
    const trigger = new FakeEl("destroyed");
    trigger.isConnected = false;
    expect(resolveWritingModeFocus(as(container), as(trigger))).toBe(as(heroPrimary));
  });

  it("没有主按钮时依次回落到 Hero 其他按钮与活动页签", () => {
    const heroButton = new FakeEl("hero-more", ["moxu-icon-button"]);
    const container = new FakeEl("container").with(".moxu-write-hero button", heroButton);
    expect(resolveWritingModeFocus(as(container), undefined)).toBe(as(heroButton));

    const activeTab = new FakeEl("tab", ["moxu-tab", "is-active"]);
    const bare = new FakeEl("container").with(".moxu-tab.is-active", activeTab);
    expect(resolveWritingModeFocus(as(bare), undefined)).toBe(as(activeTab));
  });

  it("任何兜底都返回可聚焦元素，不返回 null（不得落 BODY）", () => {
    const container = new FakeEl("container");
    expect(resolveWritingModeFocus(as(container), undefined)).toBe(as(container));
    const detachedTrigger = new FakeEl("gone");
    detachedTrigger.isConnected = false;
    expect(resolveWritingModeFocus(as(container), as(detachedTrigger))).toBe(as(container));
  });
});

describe("D-32 异步 reveal 后的补焦判断", () => {
  const scope = new FakeEl("view");
  const target = new FakeEl("exit-button");

  it("焦点掉到 BODY 时补焦（真实鼠标进入写作模式的 30ms 现象）", () => {
    const body = new FakeEl("body");
    body.tagName = "BODY";
    expect(shouldRestoreWritingFocus({ target: as(target), active: as(body), scope: as(scope) })).toBe(true);
    expect(shouldRestoreWritingFocus({ target: as(target), active: null, scope: as(scope) })).toBe(true);
  });

  it("焦点已被宿主移到墨序视图之外时补焦", () => {
    const editor = new FakeEl("cm-editor");
    expect(shouldRestoreWritingFocus({ target: as(target), active: as(editor), scope: as(scope) })).toBe(true);
  });

  it("焦点已在目标上或仍在视图内时不抢焦点", () => {
    expect(shouldRestoreWritingFocus({ target: as(target), active: as(target), scope: as(scope) })).toBe(false);
    const inside = new FakeEl("tab");
    scope.contained = [inside];
    expect(shouldRestoreWritingFocus({ target: as(target), active: as(inside), scope: as(scope) })).toBe(false);
  });

  it("目标已被重渲染销毁时不补焦", () => {
    const gone = new FakeEl("gone");
    gone.isConnected = false;
    const body = new FakeEl("body");
    body.tagName = "BODY";
    expect(shouldRestoreWritingFocus({ target: as(gone), active: as(body), scope: as(scope) })).toBe(false);
  });
});
