export class Notice {
  constructor(public message: string, public timeout?: number) {}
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
