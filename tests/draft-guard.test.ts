import { describe, expect, it, vi } from "vitest";
import { Modal } from "obsidian";
import { guardDraftClose } from "../src/ui/draft-guard";

type Listener = (event: FakeEvent) => void;

class FakeClassList {
  constructor(private values: Set<string>) {}
  contains(name: string): boolean { return this.values.has(name); }
}

class FakeElement {
  readonly children: FakeElement[] = [];
  readonly classList: FakeClassList;
  private readonly listeners = new Map<string, Listener[]>();
  private readonly classes = new Set<string>();
  parentElement?: FakeElement;
  textContent = "";
  isConnected = true;

  constructor(_tag = "div", className = "") {
    this.classList = new FakeClassList(this.classes);
    for (const name of className.split(/\s+/).filter(Boolean)) this.classes.add(name);
  }

  addClass(name: string): void { this.classes.add(name); }
  scrollIntoView(): void {}
  focus(): void {}
  /** 与 HTMLElement.prepend 对齐：确认条要插到滚动内容区顶部（D-20）。 */
  prepend(child: FakeElement): void {
    child.parentElement = this;
    this.children.unshift(child);
  }
  contains(other: FakeElement | null): boolean {
    for (let current: FakeElement | undefined = other ?? undefined; current; current = current.parentElement) {
      if (current === this) return true;
    }
    return false;
  }
  querySelector(): null { return null; }
  closest<T extends FakeElement>(selector: string): T | null {
    const wanted = selector.split(",").map((item) => item.trim().replace(/^\./, ""));
    for (let current: FakeElement | undefined = this; current; current = current.parentElement) {
      if (wanted.some((name) => current!.classes.has(name))) return current as T;
    }
    return null;
  }
  addEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }
  dispatch(type: string, event: FakeEvent): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
  createDiv(options?: { cls?: string }): FakeElement { return this.create("div", options?.cls); }
  createEl(tag: string, options?: { cls?: string; text?: string }): FakeElement {
    const child = this.create(tag, options?.cls);
    child.textContent = options?.text ?? "";
    return child;
  }
  private create(tag: string, className?: string): FakeElement {
    const child = new FakeElement(tag, className);
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
}

class FakeEvent {
  defaultPrevented = false;
  stopped = false;
  constructor(public target: FakeElement) {}
  preventDefault(): void { this.defaultPrevented = true; }
  stopImmediatePropagation(): void { this.stopped = true; }
}

class FakeModal {
  containerEl = new FakeElement("div", "modal-container");
  modalEl = this.containerEl.createDiv({ cls: "modal" });
  contentEl = this.modalEl.createDiv({ cls: "modal-content" });
  titleEl = this.modalEl.createDiv({ cls: "modal-title" });
  closed = 0;
  close(): void { this.closed += 1; }
  onHistoryBack(): void {}
}

function setup(dirty: boolean) {
  const modal = new FakeModal();
  const discard = vi.fn();
  guardDraftClose(modal as unknown as Modal, () => dirty, () => false, discard);
  const close = modal.modalEl.createDiv({ cls: "modal-header-button" });
  close.querySelector = ((selector: string) => selector === "svg.lucide-x" ? {} : null) as FakeElement["querySelector"];
  const event = new FakeEvent(close);
  modal.containerEl.dispatch("click", event);
  return { modal, close, event, discard };
}

describe("guardDraftClose header button", () => {
  it("intercepts the native X and asks before discarding a dirty draft", () => {
    const { modal, event, discard } = setup(true);
    expect(event.defaultPrevented).toBe(true);
    expect(event.stopped).toBe(true);
    expect(modal.closed).toBe(0);
    expect(modal.contentEl.children[0]?.classList.contains("moxu-close-confirm")).toBe(true);
    expect(discard).not.toHaveBeenCalled();
  });

  it("uses the normal close path when there is no draft", () => {
    const { modal, event } = setup(false);
    expect(event.defaultPrevented).toBe(true);
    expect(modal.closed).toBe(1);
  });
});

type KeyEvent = FakeEvent & { key: string; isComposing?: boolean };

function escapeEvent(): KeyEvent {
  const event = new FakeEvent(new FakeElement("div")) as KeyEvent;
  event.key = "Escape";
  return event;
}

/** D-40：Esc 现在挂在 document 捕获阶段，测试需要一个最小 document 替身。 */
class FakeDocument {
  private listeners: Listener[] = [];
  modals: FakeElement[] = [];

  addEventListener(type: string, listener: Listener): void {
    if (type === "keydown") this.listeners.push(listener);
  }

  removeEventListener(type: string, listener: Listener): void {
    if (type !== "keydown") return;
    this.listeners = this.listeners.filter((item) => item !== listener);
  }

  querySelectorAll(): FakeElement[] {
    return this.modals.filter((item) => item.isConnected);
  }

  dispatchKey(event: KeyEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }

  get keydownCount(): number {
    return this.listeners.length;
  }
}

function withDocument(run: (doc: FakeDocument, modal: FakeModal) => void): void {
  const doc = new FakeDocument();
  const modal = new FakeModal();
  doc.modals.push(modal.modalEl);
  (globalThis as unknown as { document?: unknown }).document = doc;
  (globalThis as unknown as { window?: unknown }).window = doc;
  try {
    run(doc, modal);
  } finally {
    delete (globalThis as unknown as { document?: unknown }).document;
    delete (globalThis as unknown as { window?: unknown }).window;
  }
}

describe("guardDraftClose Escape（D-35 / D-40）", () => {
  it("有脏数据时 Esc 先出确认条，不直接关闭表单", () => {
    withDocument((doc, modal) => {
      const discard = vi.fn();
      guardDraftClose(modal as unknown as Modal, () => true, () => false, discard);
      const event = escapeEvent();
      doc.dispatchKey(event);
      expect(event.defaultPrevented).toBe(true);
      expect(event.stopped).toBe(true);
      expect(modal.closed).toBe(0);
      expect(modal.contentEl.children[0]?.classList.contains("moxu-close-confirm")).toBe(true);
      expect(discard).not.toHaveBeenCalled();
    });
  });

  it("无脏数据时 Esc 与 X 同路径，直接关闭", () => {
    withDocument((doc, modal) => {
      guardDraftClose(modal as unknown as Modal, () => false, () => false);
      const event = escapeEvent();
      doc.dispatchKey(event);
      expect(event.defaultPrevented).toBe(true);
      expect(modal.closed).toBe(1);
    });
  });

  it("输入法组字中的 Esc 不当作关闭", () => {
    withDocument((doc, modal) => {
      guardDraftClose(modal as unknown as Modal, () => false, () => false);
      const event = escapeEvent();
      event.isComposing = true;
      doc.dispatchKey(event);
      expect(event.defaultPrevented).toBe(false);
      expect(modal.closed).toBe(0);
    });
  });

  it("嵌套弹窗只有最上层处理 Esc，底层不抢", () => {
    withDocument((doc, modal) => {
      const child = new FakeModal();
      doc.modals.push(child.modalEl);
      const parentDiscard = vi.fn();
      guardDraftClose(modal as unknown as Modal, () => true, () => false, parentDiscard);
      guardDraftClose(child as unknown as Modal, () => false, () => false);
      const event = escapeEvent();
      doc.dispatchKey(event);
      expect(child.closed).toBe(1);
      expect(modal.closed).toBe(0);
      expect(parentDiscard).not.toHaveBeenCalled();
    });
  });

  it("弹窗关闭（onClose）后立刻摘掉 window 监听，不再长期持有实例", () => {
    withDocument((doc, modal) => {
      guardDraftClose(modal as unknown as Modal, () => false, () => false);
      expect(doc.keydownCount).toBe(1);
      (modal as unknown as { onClose: () => void }).onClose();
      expect(doc.keydownCount).toBe(0);
      const event = escapeEvent();
      doc.dispatchKey(event);
      expect(event.defaultPrevented).toBe(false);
    });
  });

  it("宿主直接调用 close()（Esc 被宿主抢前）时，脏数据仍出确认条", () => {
    withDocument((_doc, modal) => {
      const discard = vi.fn();
      guardDraftClose(modal as unknown as Modal, () => true, () => false, discard);
      // 模拟宿主 Esc：它先拿到事件，直接调 close()，插件的键盘监听来不及执行。
      modal.close();
      expect(modal.closed).toBe(0);
      expect(modal.contentEl.children[0]?.classList.contains("moxu-close-confirm")).toBe(true);
      expect(discard).not.toHaveBeenCalled();
      // 再次 close() 不会叠加第二条确认条（FakeElement.prepend 不去重，用 Set 计唯一节点）。
      modal.close();
      const bars = new Set(modal.contentEl.children.filter((child) => child.classList.contains("moxu-close-confirm")));
      expect(bars.size).toBe(1);
      expect(modal.closed).toBe(0);
    });
  });

  it("干净状态下宿主调用 close() 正常关闭", () => {
    withDocument((_doc, modal) => {
      guardDraftClose(modal as unknown as Modal, () => false, () => false);
      modal.close();
      expect(modal.closed).toBe(1);
    });
  });

  it("点「放弃修改并关闭」绕过脏数据判断，真正关闭", () => {
    withDocument((_doc, modal) => {
      const discard = vi.fn();
      guardDraftClose(modal as unknown as Modal, () => true, () => false, discard);
      modal.close();
      const bar = modal.contentEl.children[0];
      const actions = bar.children.find((child) => child.classList.contains("moxu-inline-actions"));
      const giveUp = actions?.children.find((child) => child.classList.contains("mod-warning"));
      expect(giveUp).toBeTruthy();
      giveUp?.dispatch("click", new FakeEvent(giveUp));
      expect(discard).toHaveBeenCalledTimes(1);
      expect(modal.closed).toBe(1);
    });
  });

  it("组字过程中 close() 不关闭（宿主 Esc 在输入法组字时被吞掉）", () => {
    withDocument((_doc, modal) => {
      guardDraftClose(modal as unknown as Modal, () => true, () => false);
      modal.contentEl.dispatch("compositionstart", new FakeEvent(modal.contentEl));
      modal.close();
      expect(modal.closed).toBe(0);
      expect(modal.contentEl.children.some((child) => child.classList.contains("moxu-close-confirm"))).toBe(false);
    });
  });
});
