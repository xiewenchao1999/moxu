/**
 * R-15：写作模式退出后的焦点回落。
 *
 * 优先回到进入前的触发控件；控件已被重渲染销毁，或入口是命令面板（面板已关闭，
 * 焦点框仍在 .prompt 容器里）时，回落到写作页 Hero 主按钮（「打开正文 / 回到光标」），
 * 再退到当前页签，最后退到视图容器本身——任何路径都不允许把焦点留在 BODY。
 */
export function resolveWritingModeFocus(container: HTMLElement, trigger?: HTMLElement | null): HTMLElement | null {
  if (trigger && trigger.isConnected && !trigger.closest(".prompt")) return trigger;
  return container.querySelector<HTMLElement>(".moxu-write-hero .moxu-write-actions .moxu-primary")
    ?? container.querySelector<HTMLElement>(".moxu-write-hero button")
    ?? container.querySelector<HTMLElement>(".moxu-tab.is-active")
    ?? container;
}
