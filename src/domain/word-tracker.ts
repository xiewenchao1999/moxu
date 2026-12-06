export class SessionWordTracker {
  private baselines = new Map<string, number>();

  /** Returns only growth observed since the previous settled reading. */
  update(path: string, words: number): number {
    const previous = this.baselines.get(path);
    this.baselines.set(path, words);
    if (previous === undefined || words <= previous) return 0;
    return words - previous;
  }

  reset(path?: string) {
    if (path) this.baselines.delete(path);
    else this.baselines.clear();
  }
}
