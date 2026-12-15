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
