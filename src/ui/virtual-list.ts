/**
 * 轻量固定行高虚拟列表：只挂载视口内行 + overscan，滚动时按 key 复用节点。
 * 不依赖第三方库；未布局环境（测试/隐藏视图）按 scrollTop 与 fallbackRows 估算。
 */

export interface VirtualSpacerOptions {
  /** 上下占位元素（例如表格 tbody 的 spacer tr）；缺省用容器 padding 占位。 */
  create(height: number, edge: "top" | "bottom"): HTMLElement;
}

export interface VirtualListOptions<T> {
  container: HTMLElement;
  items: readonly T[];
  keyOf(item: T): string;
  render(item: T): HTMLElement;
  rowHeight: number;
  maxMounted: number;
  fallbackRows?: number;
  overscan?: number;
  scroller?: () => HTMLElement | null;
  spacer?: VirtualSpacerOptions;
  afterSync?: () => void;
}

interface FocusIntent {
  key: string;
  selector?: string;
  returnFocus?: string;
  ariaLabel?: string;
  className?: string;
}

export class VirtualList<T> {
  private readonly nodes = new Map<string, HTMLElement>();
  private readonly options: VirtualListOptions<T>;
  private range = { start: -1, end: -1 };
  private topSpacer?: HTMLElement;
  private bottomSpacer?: HTMLElement;
  private pinnedKey?: string;

  constructor(options: VirtualListOptions<T>) {
    this.options = options;
    this.sync(true);
  }

  get mountedCount(): number {
    return this.nodes.size;
  }

  get mountedKeys(): string[] {
    return [...this.nodes.keys()];
  }

  isConnected(): boolean {
    return this.options.container.isConnected;
  }

  /**
   * H3：快照增量刷新后按 key 局部更新。
   * 未变 key 的已挂载行保留原节点；changedKeys 指定的行与新增行按当前 renderer 重建。
   */
  updateItems(
    items: readonly T[],
    options: { changedKeys?: Iterable<string>; rerenderAll?: boolean } = {},
  ): void {
    const changed = options.changedKeys ? new Set(options.changedKeys) : undefined;
    const rerenderAll = !!options.rerenderAll;
    this.options.items = items;
    const itemByKey = new Map(items.map((item) => [this.options.keyOf(item), item]));
    const focusIntent = this.captureFocus();
    for (const [key, node] of [...this.nodes]) {
      if (!rerenderAll && !changed?.has(key)) continue;
      const item = itemByKey.get(key);
      if (!item) {
        node.remove();
        this.nodes.delete(key);
        continue;
      }
      const next = this.options.render(item);
      next.dataset.virtualKey = key;
      node.replaceWith(next);
      this.nodes.set(key, next);
    }
    this.sync(true);
    this.restoreFocus(focusIntent, this.nodes);
  }

  /** 刷新 renderer（例如搜索匹配/标题映射变化）后，配合 updateItems 重建改动行。 */
  setRenderer(render: (item: T) => HTMLElement): void {
    this.options.render = render;
  }

  /** 只刷新当前已挂载的指定 key 行。 */
  refreshKeys(keys: Iterable<string>): void {
    this.updateItems(this.options.items, { changedKeys: keys });
  }

  /** 若目标行当前不在窗口内（焦点返回/定位），先把它纳入挂载范围。 */
  revealKey(key: string): void {
    this.pinnedKey = key;
    this.sync(true);
  }

  private resolveScroller(): HTMLElement | null {
    if (this.options.scroller) return this.options.scroller();
    return this.options.container.closest<HTMLElement>(".moxu-main")
      ?? this.options.container.ownerDocument?.querySelector<HTMLElement>(".moxu-main")
      ?? null;
  }

  private computeRange(): { start: number; end: number } {
    const { items, rowHeight, maxMounted } = this.options;
    const total = items.length;
    if (total === 0) return { start: 0, end: 0 };
    const fallback = Math.max(1, this.options.fallbackRows ?? 24);
    const overscan = Math.max(0, this.options.overscan ?? 6);
    const height = Math.max(1, rowHeight);
    if (total <= Math.min(maxMounted, fallback)) return { start: 0, end: total };

    const scroller = this.resolveScroller();
    let start = 0;
    let end = Math.min(total, fallback + overscan);
    if (scroller) {
      const scrollTop = Number.isFinite(scroller.scrollTop) ? Math.max(0, scroller.scrollTop) : 0;
      const clientHeight = scroller.clientHeight || 0;
      const scRect = typeof scroller.getBoundingClientRect === "function" ? scroller.getBoundingClientRect() : undefined;
      const cRect = typeof this.options.container.getBoundingClientRect === "function"
        ? this.options.container.getBoundingClientRect()
        : undefined;
      const hasLayout = !!scRect && !!cRect && scRect.height > 0 && cRect.height > 0 && clientHeight > 0;
      if (hasLayout) {
        const containerTop = cRect.top - scRect.top + scrollTop;
        const visibleTop = Math.max(0, scrollTop - containerTop);
        const visibleBottom = Math.max(visibleTop, scrollTop + clientHeight - containerTop);
        start = Math.floor(visibleTop / height) - overscan;
        end = Math.ceil(visibleBottom / height) + overscan;
      } else if (scrollTop > 0) {
        start = Math.floor(scrollTop / height) - overscan;
        end = start + overscan * 2 + fallback;
      }
    }
    start = Math.max(0, Math.min(total, start));
    end = Math.max(start, Math.min(total, end));
    if (end - start > maxMounted) {
      end = start + maxMounted;
      if (end > total) {
        end = total;
        start = Math.max(0, end - maxMounted);
      }
    }
    const pinned = this.pinnedKey;
    if (pinned) {
      const index = items.findIndex((item) => this.options.keyOf(item) === pinned);
      if (index >= 0 && (index < start || index >= end)) {
        if (index < start) {
          start = index;
          end = Math.min(total, start + maxMounted);
        } else {
          end = index + 1;
          start = Math.max(0, end - maxMounted);
        }
      }
    }
    return { start, end };
  }

  private captureFocus(): FocusIntent | undefined {
    if (typeof document === "undefined") return undefined;
    const active = document.activeElement as HTMLElement | null;
    if (!active || !this.options.container.contains(active)) return undefined;
    const holder = active.closest<HTMLElement>("[data-virtual-key]");
    const key = holder?.dataset.virtualKey;
    if (!key) return undefined;
    const intent: FocusIntent = { key };
    if (active !== holder) {
      intent.returnFocus = active.dataset?.returnFocus;
      intent.ariaLabel = active.getAttribute?.("aria-label") ?? undefined;
      intent.className = active.className;
    }
    return intent;
  }

  private restoreFocus(intent: FocusIntent | undefined, nodes: Map<string, HTMLElement>): void {
    if (!intent || typeof document === "undefined") return;
    const active = document.activeElement as HTMLElement | null;
    const node = nodes.get(intent.key);
    if (!node) return;
    if (active && active.isConnected && this.options.container.contains(active)) return;
    let target: HTMLElement | null = node;
    if (intent.returnFocus !== undefined) {
      target = node.querySelector<HTMLElement>(`[data-return-focus="${intent.returnFocus.replace(/["\\]/g, "\\$&")}"]`);
    } else if (intent.className) {
      for (const name of intent.className.split(/\s+/).filter(Boolean)) {
        const candidate = node.querySelector<HTMLElement>(`.${name}`);
        if (candidate) { target = candidate; break; }
      }
    } else if (intent.ariaLabel) {
      target = [...node.querySelectorAll<HTMLElement>("[aria-label]")]
        .find((item) => item.getAttribute("aria-label") === intent.ariaLabel) ?? null;
    }
    if (!target) target = node;
    target.focus({ preventScroll: true });
  }

  sync(force = false): void {
    const { container, items, keyOf, render, rowHeight } = this.options;
    const total = items.length;
    if (total === 0) {
      for (const node of this.nodes.values()) node.remove();
      this.nodes.clear();
      this.topSpacer?.remove();
      this.bottomSpacer?.remove();
      this.topSpacer = undefined;
      this.bottomSpacer = undefined;
      container.style.paddingTop = "";
      container.style.paddingBottom = "";
      container.dataset.virtualTotal = "0";
      container.dataset.virtualMounted = "0";
      this.range = { start: 0, end: 0 };
      this.options.afterSync?.();
      return;
    }
    const { start, end } = this.computeRange();
    if (!force && start === this.range.start && end === this.range.end) return;
    const focusIntent = this.captureFocus();
    const desiredItems = items.slice(start, end);
    const desiredKeys = desiredItems.map(keyOf);
    const desiredSet = new Set(desiredKeys);

    for (const [key, node] of [...this.nodes]) {
      if (desiredSet.has(key)) continue;
      node.remove();
      this.nodes.delete(key);
    }
    const desiredNodes: HTMLElement[] = [];
    for (const item of desiredItems) {
      const key = keyOf(item);
      let node = this.nodes.get(key);
      if (!node) {
        node = render(item);
        node.dataset.virtualKey = key;
        this.nodes.set(key, node);
      }
      desiredNodes.push(node);
    }

    const leading: HTMLElement[] = [];
    const trailing: HTMLElement[] = [];
    if (this.options.spacer) {
      const topHeight = start * rowHeight;
      const bottomHeight = Math.max(0, total - end) * rowHeight;
      if (topHeight > 0) {
        if (!this.topSpacer) {
          this.topSpacer = this.options.spacer.create(topHeight, "top");
        } else {
          const next = this.options.spacer.create(topHeight, "top");
          this.topSpacer.replaceWith(next);
          this.topSpacer = next;
        }
        leading.push(this.topSpacer);
      } else {
        this.topSpacer?.remove();
        this.topSpacer = undefined;
      }
      if (bottomHeight > 0) {
        if (!this.bottomSpacer) {
          this.bottomSpacer = this.options.spacer.create(bottomHeight, "bottom");
        } else {
          const next = this.options.spacer.create(bottomHeight, "bottom");
          this.bottomSpacer.replaceWith(next);
          this.bottomSpacer = next;
        }
        trailing.push(this.bottomSpacer);
      } else {
        this.bottomSpacer?.remove();
        this.bottomSpacer = undefined;
      }
    } else {
      container.style.paddingTop = start > 0 ? `${start * rowHeight}px` : "";
      container.style.paddingBottom = total > end ? `${(total - end) * rowHeight}px` : "";
    }

    const desiredChildren = [...leading, ...desiredNodes, ...trailing];
    for (let index = 0; index < desiredChildren.length; index += 1) {
      const node = desiredChildren[index];
      if (container.children[index] !== node) {
        container.insertBefore(node, container.children[index] ?? null);
      }
    }
    // 清理多余节点（例如切换 spacer 模式后残留的占位）。
    while (container.children.length > desiredChildren.length) {
      container.lastElementChild?.remove();
    }
    container.dataset.virtualStart = String(start);
    container.dataset.virtualEnd = String(end);
    container.dataset.virtualTotal = String(total);
    container.dataset.virtualMounted = String(desiredNodes.length);
    container.dataset.virtualRowHeight = `${rowHeight}px`;
    this.range = { start, end };
    if (this.pinnedKey && this.nodes.has(this.pinnedKey)) this.pinnedKey = undefined;
    this.restoreFocus(focusIntent, this.nodes);
    this.options.afterSync?.();
  }
}
