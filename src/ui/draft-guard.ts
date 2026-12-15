import { Modal, Notice } from "obsidian";

interface CloseRequester {
  requestMoxuClose?: () => void;
}

/** Confirm user-initiated dismissal without replacing Modal.close(). */
export function guardDraftClose(
  modal: Modal,
  isDirty: () => boolean,
  isSaving: () => boolean,
  onDiscard?: () => void,
): void {
  let confirming = false;
  let composing = false;

  const requestClose = () => {
    if (isSaving() || composing) return;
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
    }).addEventListener("click", () => { onDiscard?.(); modal.close(); });
    bar.scrollIntoView({ block: "nearest" });
    keep.focus();
  };

  // Obsidian routes Escape and history-back through this public HistoryHandler
  // method. Replacing close() instead broke Modal.open()'s own cleanup.
  modal.onHistoryBack = requestClose;

  // D-35 / §7.2：Esc 必须与 X、遮罩、取消走同一条 requestClose，
  // 有脏数据时先出确认条，不能静默关闭丢掉草稿。
  modal.containerEl.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.isComposing) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    requestClose();
  }, true);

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
