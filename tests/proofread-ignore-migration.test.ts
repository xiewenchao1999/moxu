import { describe, expect, it, vi } from "vitest";
import MoxuPlugin from "../main";

const LEGACY = "章节/第一章.md\u0000repeated-word\u0000转身转身\u00000";
const KEY = "章节/第一章.md\u0000repeated-word\u0000转身转身\u0000aabc:2:0";

function harness(initialKeys: string[] = []) {
  const plugin = Object.create(MoxuPlugin.prototype) as MoxuPlugin;
  const saveSettings = vi.fn(async () => undefined);
  const notifyProjectChanged = vi.fn();
  Object.assign(plugin, {
    proofreadIgnores: new Set(initialKeys),
    saveSettings,
    notifyProjectChanged,
  });
  return { plugin, saveSettings, notifyProjectChanged };
}

describe("校对忽略键的旧键迁移", () => {
  it("忽略同一条时把旧键升级为新键，只落盘一次", async () => {
    const h = harness([LEGACY]);
    await h.plugin.ignoreProofreadIssue(KEY, LEGACY);

    expect(h.plugin.proofreadIgnores.has(KEY)).toBe(true);
    expect(h.plugin.proofreadIgnores.has(LEGACY)).toBe(false);
    expect(h.saveSettings).toHaveBeenCalledTimes(1);
    expect(h.notifyProjectChanged).toHaveBeenCalledTimes(1);
  });

  it("恢复忽略同时清除新键与遗留旧键", async () => {
    const h = harness([LEGACY, KEY]);
    await h.plugin.restoreProofreadIssue(KEY, LEGACY);

    expect(h.plugin.proofreadIgnores.size).toBe(0);
    expect(h.saveSettings).toHaveBeenCalledTimes(1);
    expect(h.notifyProjectChanged).toHaveBeenCalledTimes(1);
  });

  it("重复忽略同一条时不重复落盘", async () => {
    const h = harness([KEY]);
    await h.plugin.ignoreProofreadIssue(KEY, LEGACY);

    expect(h.plugin.proofreadIgnores.has(KEY)).toBe(true);
    expect(h.saveSettings).not.toHaveBeenCalled();
    expect(h.notifyProjectChanged).not.toHaveBeenCalled();
  });
});
