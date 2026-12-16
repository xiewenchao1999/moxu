/**
 * V0411-D01：跨页返回焦点身份的 DOM 安全编码。
 * 只编码 data-return-focus，不改变扫描、忽略、排序或结果签名中的原始键。
 */
export function encodeReturnFocus(focus: string): string {
  // 调用方可能传入已规范化的返回键；保持幂等，避免二次编码。
  if (focus.startsWith("v1:")) return focus;
  return `v1:${encodeURIComponent(focus)}`;
}

/** 兼容旧的未编码身份；只解码一次，不能对测量 JSON 再次转义/解码。 */
export function decodeReturnFocus(value: string): string {
  if (!value.startsWith("v1:")) return value;
  try {
    return decodeURIComponent(value.slice(3));
  } catch {
    return value;
  }
}

/**
 * R-15：写作模式退出后的焦点回落。
 *
 * 优先回到进入前的触发控件；控件已被重渲染销毁，或入口是命令面板（面板已关闭，
 * 焦点框仍在 .prompt 容器里）时，回落到写作页 Hero 主按钮（「打开正文 / 回到光标」），
 * 再退到当前页签，最后退到视图容器本身——任何路径都不允许把焦点留在 BODY。
 */
export function resolveWritingModeFocus(container: HTMLElement, trigger?: HTMLElement | null): HTMLElement | null {
  const tag = trigger?.tagName?.toUpperCase?.() ?? "";
  if (trigger && trigger.isConnected && tag !== "BODY" && tag !== "HTML" && !trigger.closest(".prompt")) return trigger;
  return container.querySelector<HTMLElement>(".moxu-write-hero .moxu-write-actions .moxu-primary")
    ?? container.querySelector<HTMLElement>(".moxu-write-hero button")
    ?? container.querySelector<HTMLElement>(".moxu-tab.is-active")
    ?? container;
}

export interface WritingTriggerIdentity {
  selector: string;
  label?: string;
  tab?: string;
}

/** 记录进入前入口的稳定语义；重绘后按钮节点本身可能已被销毁。 */
export function writingTriggerIdentity(trigger?: HTMLElement | null): WritingTriggerIdentity | undefined {
  if (!trigger || !trigger.isConnected || trigger.closest(".prompt")) return undefined;
  const tab = trigger.closest<HTMLElement>("[data-tab]")?.dataset.tab;
  const label = trigger.getAttribute("aria-label")
    ?? trigger.textContent?.replace(/\s+/g, " ").trim().slice(0, 80)
    ?? "";
  if (trigger.classList.contains("moxu-writing-button")) return { selector: ".moxu-writing-button", label: "写作模式", tab };
  if (trigger.closest(".moxu-exit-bar")) return { selector: ".moxu-exit-bar button", label, tab };
  if (tab || trigger.classList.contains("moxu-tab")) return { selector: ".moxu-tab", tab, label };
  return undefined;
}

/** 只替换同一语义入口，避免把焦点送到另一个同名但不同动作的按钮。 */
export function findWritingTriggerReplacement(
  container: HTMLElement,
  identity: WritingTriggerIdentity,
): HTMLElement | null {
  if (identity.tab && identity.selector === ".moxu-tab") {
    return container.querySelector<HTMLElement>(`.moxu-tab[data-tab="${identity.tab}"]`);
  }
  const candidates = [...container.querySelectorAll<HTMLElement>(identity.selector)];
  return candidates.find((candidate) => {
    const label = candidate.getAttribute("aria-label")
      ?? candidate.textContent?.replace(/\s+/g, " ").trim().slice(0, 80)
      ?? "";
    return !identity.label || label === identity.label;
  }) ?? null;
}

/**
 * D-32：进入写作模式时 `activateView()` 的异步 reveal 常把焦点收回 BODY 或正文叶子。
 * reveal 落地后是否要补一次焦点：只有目标仍连着、焦点不在目标上、且已经掉到 BODY
 * 或离开了墨序视图时才补；用户已主动点到别的控件时不动，避免抢焦点。
 */
export function shouldRestoreWritingFocus(input: {
  target: HTMLElement | null;
  active: Element | null;
  scope: HTMLElement;
}): boolean {
  const { target, active, scope } = input;
  if (!target || !target.isConnected) return false;
  if (!active) return true;
  if (active === target) return false;
  if (!active.isConnected) return true;
  const tag = active.tagName?.toUpperCase?.() ?? "";
  if (tag === "BODY" || tag === "HTML") return true;
  return !scope.contains(active);
}
