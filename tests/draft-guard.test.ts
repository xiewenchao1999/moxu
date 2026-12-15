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

describe("guardDraftClose Escape (D-35)", () => {
  it("有脏数据时 Esc 先出确认条，不直接关闭表单", () => {
    const modal = new FakeModal();
    const discard = vi.fn();
    guardDraftClose(modal as unknown as Modal, () => true, () => false, discard);
    const event = escapeEvent();
    modal.containerEl.dispatch("keydown", event);
    expect(event.defaultPrevented).toBe(true);
    expect(event.stopped).toBe(true);
    expect(modal.closed).toBe(0);
    expect(modal.contentEl.children[0]?.classList.contains("moxu-close-confirm")).toBe(true);
    expect(discard).not.toHaveBeenCalled();
  });

  it("无脏数据时 Esc 与 X 同路径，直接关闭", () => {
    const modal = new FakeModal();
    guardDraftClose(modal as unknown as Modal, () => false, () => false);
    const event = escapeEvent();
    modal.containerEl.dispatch("keydown", event);
    expect(event.defaultPrevented).toBe(true);
    expect(modal.closed).toBe(1);
  });

  it("输入法组字中的 Esc 不当作关闭", () => {
    const modal = new FakeModal();
    guardDraftClose(modal as unknown as Modal, () => false, () => false);
    const event = escapeEvent();
    event.isComposing = true;
    modal.containerEl.dispatch("keydown", event);
    expect(event.defaultPrevented).toBe(false);
    expect(modal.closed).toBe(0);
  });
});
