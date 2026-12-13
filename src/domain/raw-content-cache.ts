/**
 * Content-addressed parse reuse. The raw string is re-read on every scan and
 * compared exactly; mtime, size and Obsidian's eventually-consistent metadata
 * cache are never proof by themselves. Strings are immutable, so storing the
 * raw key alongside its derived value does not duplicate the character data.
 */
export class RawContentCache<T> {
  private entries = new Map<string, { raw: string; value: T }>();

  get(path: string, raw: string): T | undefined {
    const entry = this.entries.get(path);
    return entry?.raw === raw ? entry.value : undefined;
  }

  set(path: string, raw: string, value: T): void {
    this.entries.set(path, { raw, value });
  }

  delete(path: string): void {
    this.entries.delete(path);
  }

  retainOnly(activePaths: ReadonlySet<string>): void {
    for (const path of this.entries.keys()) {
      if (!activePaths.has(path)) this.entries.delete(path);
    }
  }

  clear(): void {
    this.entries.clear();
  }
}
