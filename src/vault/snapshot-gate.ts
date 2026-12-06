export class SnapshotGate {
  private sequence = 0;
  private current?: { projectPath: string; request: number };

  begin(projectPath: string): number {
    const request = ++this.sequence;
    this.current = { projectPath, request };
    return request;
  }

  isCurrent(projectPath: string, request: number): boolean {
    return this.current?.projectPath === projectPath && this.current.request === request;
  }
}
