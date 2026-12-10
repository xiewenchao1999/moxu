import { Modal, Notice } from "obsidian";

interface CloseRequester {
  requestMoxuClose?: () => void;
}

/** Confirm user-initiated dismissal without replacing Modal.close(). */
export function guardDraftClose(
  modal: Modal,
  isDirty: () => boolean,
  isSaving: () => boolean,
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
    const bar = modal.modalEl.createDiv({ cls: "moxu-close-confirm", attr: { role: "alert" } });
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
    }).addEventListener("click", () => modal.close());
    bar.scrollIntoView({ block: "nearest" });
    keep.focus();
  };

  // Obsidian routes Escape and history-back through this public HistoryHandler
  // method. Replacing close() instead broke Modal.open()'s own cleanup.
  modal.onHistoryBack = requestClose;

  modal.contentEl.addEventListener("compositionstart", () => { composing = true; }, true);
  modal.contentEl.addEventListener("compositionend", () => { composing = false; }, true);

  modal.containerEl.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    if (!target.classList.contains("modal-bg")) return;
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

export async function copyTextToClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    new Notice("已复制当前草稿。");
  } catch {
    new Notice("无法访问剪贴板，请在下方草稿框中手动选择并复制。", 9000);
    throw new Error("clipboard-unavailable");
  }
}
