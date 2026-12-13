export class Notice {
  constructor(public message: string, public timeout?: number) {}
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
