import { Modal, Notice } from "obsidian";

interface CloseRequester {
  requestMoxuClose?: () => void;
}

/**
 * 统一弹窗的关闭路径：X / 遮罩 / 取消 / Esc / 历史返回都先经过脏数据确认。
 * close() 以「包装 + 委托原始实现」的方式接管，保证 Modal 自身清理不被破坏（D-40）。
 */
export function guardDraftClose(
  modal: Modal,
  isDirty: () => boolean,
  isSaving: () => boolean,
  onDiscard?: () => void,
  options: { closeWhileSaving?: () => boolean } = {},
): void {
  let confirming = false;
  let composing = false;
  const saveBlocksClose = () => isSaving() && options.closeWhileSaving?.() !== true;

  const requestClose = () => {
    if (saveBlocksClose() || composing) return;
    if (!isDirty()) {
      modal.close();
      return;
    }
    if (confirming) return;
    confirming = true;
    // I3 / D-20：确认条放进内容区顶部（内容区才是滚动容器），保证窄屏也看得见。
    const host = modal.contentEl;
    const bar = host.createDiv({ cls: "moxu-close-confirm", attr: { role: "alert" } });
    host.prepend(bar);
    bar.scrollIntoView({ block: "nearest" });
    bar.createEl("strong", { text: "放弃尚未保存的修改？" });
    bar.createEl("p", { text: "当前输入还没有写入笔记。继续编辑会保留草稿；放弃后关闭表单，不改动文件。" });
    const buttons = bar.createDiv({ cls: "moxu-inline-actions" });
    const keep = buttons.createEl("button", { cls: "mod-cta", text: "继续编辑" });
    keep.addEventListener("click", () => {
      confirming = false;
      bar.remove();
      const focusable = modal.contentEl.querySelector<HTMLElement>("input:not([disabled]), textarea:not([disabled]), select:not([disabled])");
      focusable?.focus();
    });
    buttons.createEl("button", {
      cls: "mod-warning",
      text: "放弃修改并关闭",
    }).addEventListener("click", () => {
      onDiscard?.();
      // 已明确放弃，绕过 close() 包装里的脏数据判断（D-40）。
      forceClose = true;
      modal.close();
      forceClose = false;
      (modal as Modal & { restoreMoxuReturnFocus?: () => void }).restoreMoxuReturnFocus?.();
    });
    bar.scrollIntoView({ block: "nearest" });
    keep.focus();
  };

  // Obsidian routes Escape and history-back through this public HistoryHandler
  // method. Replacing close() instead broke Modal.open()'s own cleanup.
  modal.onHistoryBack = requestClose;

  // D-40：宿主的 Escape 监听同样挂在 window 捕获、且启动时先注册，实测插件监听
  // 执行时弹窗已被关掉——所以不能只靠键盘监听。这里把实例的 close() 包一层：
  // 宿主（或任何内部调用）触发关闭时，脏数据先走确认条，干净数据才真正关闭；
  // 真正的关闭始终委托给原始的 close()，Modal.open() 的清理逻辑不受影响。
  const originalClose = modal.close.bind(modal);
  let forceClose = false;
  const closeAndRestoreFocus = (): void => {
    originalClose();
    // 属性表单覆盖此钩子，在宿主真正移除弹窗前把焦点还给入口；其他弹窗无副作用。
    (modal as Modal & { restoreMoxuReturnFocus?: () => void }).restoreMoxuReturnFocus?.();
  };
  modal.close = () => {
    if (forceClose) {
      closeAndRestoreFocus();
      return;
    }
    if (saveBlocksClose() || composing) return;
    if (!isDirty()) {
      closeAndRestoreFocus();
      return;
    }
    requestClose();
  };

  // D-35 / D-40：Esc 仍需在插件先拿到事件时立刻拦下（宿主菜单之外的弹层不受影响）。
  // 监听改挂 window 捕获（捕获链最外层），只处理「最上层的墨序弹窗」。
  const root: (Window & typeof globalThis) | undefined = typeof window === "undefined" ? undefined : window;
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape") return;
    if (typeof document === "undefined") return;
    const modals = document.querySelectorAll<HTMLElement>(".modal-container .modal");
    if (modals.length && modals[modals.length - 1] !== modal.modalEl) return;
    if (event.isComposing) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    requestClose();
  };
  const cleanupKeyDown = (): void => {
    root?.removeEventListener("keydown", onKeyDown, true);
  };
  root?.addEventListener("keydown", onKeyDown, true);

  // UI36-01：监听的生命周期跟随弹窗，关闭时立刻摘掉，不再长期持有 modal 实例。
  const previousOnClose = modal.onClose;
  modal.onClose = function (this: Modal) {
    cleanupKeyDown();
    previousOnClose?.call(this);
  };

  modal.contentEl.addEventListener("compositionstart", () => { composing = true; }, true);
  modal.contentEl.addEventListener("compositionend", () => { composing = false; }, true);

  modal.containerEl.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    if (target.classList.contains("modal-bg")) {
      event.preventDefault();
      event.stopImmediatePropagation();
      requestClose();
      return;
    }
    // Obsidian's own header close button calls close() directly instead of
    // going through onHistoryBack. Intercept it before the native handler.
    const closeButton = target.closest<HTMLElement>(".modal-close-button, .modal-header-button");
    if (!closeButton || !modal.modalEl.contains(closeButton)) return;
    const isLegacyClose = closeButton.classList.contains("modal-close-button");
    const isHeaderClose = closeButton.classList.contains("modal-header-button") && !!closeButton.querySelector("svg.lucide-x");
    if (!isLegacyClose && !isHeaderClose) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    requestClose();
  }, true);

  (modal as Modal & CloseRequester).requestMoxuClose = requestClose;
}

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "a[href]",
  "summary",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

/**
 * 仅补齐 Obsidian 宿主未提供的首尾循环；宿主仍负责阻止焦点离开最上层弹窗。
 * 嵌套确认框打开时，底层弹窗的监听自动让路。
 */
export function trapModalFocus(modal: Modal): () => void {
  if (typeof window === "undefined") return () => undefined;
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Tab" || event.isComposing) return;
    const containers = document.querySelectorAll<HTMLElement>(".modal-container .modal");
    if (containers.length && containers[containers.length - 1] !== modal.modalEl) return;
    const focusable = [...modal.modalEl.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)]
      .filter((element) => !element.closest("[hidden], [inert]")
        && element.getAttribute("aria-hidden") !== "true"
        && element.style.display !== "none"
        && !(element instanceof HTMLInputElement && element.type === "hidden"));
    if (!focusable.length) {
      event.preventDefault();
      if (!modal.modalEl.hasAttribute("tabindex")) modal.modalEl.setAttribute("tabindex", "-1");
      modal.modalEl.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    const outside = !(active instanceof HTMLElement) || !modal.modalEl.contains(active);
    if (event.shiftKey && (active === first || outside)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || outside)) {
      event.preventDefault();
      first.focus();
    }
  };
  window.addEventListener("keydown", onKeyDown, true);
  return () => window.removeEventListener("keydown", onKeyDown, true);
}

export function requestModalClose(modal: Modal): void {
  const requester = (modal as Modal & CloseRequester).requestMoxuClose;
  if (requester) requester();
  else modal.close();
}

export async function copyTextToClipboard(text: string, successMessage = "已复制当前草稿。"): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    new Notice(successMessage);
  } catch {
    new Notice("无法访问剪贴板，请在下方草稿框中手动选择并复制。", 9000);
    throw new Error("clipboard-unavailable");
  }
}
