export class Notice {
  constructor(public message: string, public timeout?: number) {}
}

export class Plugin {
  app: unknown;
  manifest = {};
  constructor(app?: unknown, manifest?: unknown) { this.app = app; this.manifest = manifest ?? {}; }
  registerView() {}
  registerEvent() {}
  addCommand() {}
  addRibbonIcon() {}
  addSettingTab() {}
  loadData() { return Promise.resolve(null); }
  saveData() { return Promise.resolve(); }
}

export class Modal {
  app: unknown;
  containerEl: HTMLElement;
  modalEl: HTMLElement;
  contentEl: HTMLElement;
  titleEl: HTMLElement;
  scope = {};
  constructor(app?: unknown) {
    this.app = app;
    if (typeof document === "undefined") {
      this.containerEl = {} as HTMLElement;
      this.modalEl = {} as HTMLElement;
      this.contentEl = {} as HTMLElement;
      this.titleEl = {} as HTMLElement;
      return;
    }
    this.containerEl = document.createElement("div");
    this.modalEl = document.createElement("div");
    this.contentEl = document.createElement("div");
    this.titleEl = document.createElement("div");
    this.modalEl.append(this.titleEl, this.contentEl);
    this.containerEl.append(this.modalEl);
    document.body.append(this.containerEl);
  }
  open() { this.onOpen(); }
  close() {
    this.containerEl?.remove?.();
    if (typeof this.onClose === "function") this.onClose();
  }
  onOpen() {}
  onClose() {}
}

export class FuzzySuggestModal<T> extends Modal {
  getItems(): T[] { return []; }
  getItemText(_item: T): string { return ""; }
  onChooseItem(_item: T): void {}
}

export class PluginSettingTab {
  app: unknown;
  containerEl = {};
  constructor(app?: unknown) { this.app = app; }
  display() {}
}

export class Setting {
  constructor(_containerEl?: unknown) {}
  setName() { return this; }
  setDesc() { return this; }
  addText() { return this; }
  addTextArea() { return this; }
  addButton() { return this; }
  addDropdown() { return this; }
  addToggle() { return this; }
  addSlider() { return this; }
  addExtraButton() { return this; }
}

export class ItemView {
  contentEl = {
    addClass() {},
    toggleClass() {},
    clientWidth: 0,
  };

  register(_callback: unknown) {}

  registerEvent(_callback: unknown) {}

  registerDomEvent(_element: unknown, _event: string, _callback: unknown) {}
}

export class Menu {}

export function setTooltip(_element: unknown, _text: string) {}

export function setIcon(element: HTMLElement, icon: string) {
  element.setAttribute("data-icon", icon);
}

export class TFile {
  path = "";
  basename = "";
  stat = { mtime: 0, size: 0 };
}

export class TFolder {
  path = "";
}

export function normalizePath(path: string): string {
  return path.replace(/^\/+|\/+$/g, "").replace(/\/+/g, "/");
}
