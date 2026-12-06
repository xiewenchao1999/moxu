import { describe, expect, it } from "vitest";
import { SnapshotGate } from "../src/vault/snapshot-gate";

describe("SnapshotGate", () => {
  it("ignores an older project read that resolves after a newer selection", async () => {
    const gate = new SnapshotGate();
    const slow = gate.begin("A");
    gate.begin("B");
    expect(gate.isCurrent("A", slow)).toBe(false);
    expect(gate.isCurrent("B", slow)).toBe(false);
    const latestB = gate.begin("B");
    expect(gate.isCurrent("B", latestB)).toBe(true);
  });
});
