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
  containerEl = {};
  modalEl = {};
  contentEl = {};
  titleEl = {};
  scope = {};
  constructor(app?: unknown) { this.app = app; }
  open() {}
  close() {}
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
}

export class Menu {}

export function setTooltip(_element: unknown, _text: string) {}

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
