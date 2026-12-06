import { describe, expect, it } from "vitest";
import { SessionWordTracker } from "../src/domain/word-tracker";

describe("SessionWordTracker", () => {
  it("does not count the initial scan as new writing", () => {
    const tracker = new SessionWordTracker();
    expect(tracker.update("a", 100)).toBe(0);
  });

  it("counts an increase once across repeated refreshes", () => {
    const tracker = new SessionWordTracker();
    tracker.update("a", 100);
    expect(tracker.update("a", 112)).toBe(12);
    expect(tracker.update("a", 112)).toBe(0);
    expect(tracker.update("a", 112)).toBe(0);
  });

  it("tracks chapters independently and ignores deletions", () => {
    const tracker = new SessionWordTracker();
    tracker.update("a", 100);
    tracker.update("b", 50);
    expect(tracker.update("a", 90)).toBe(0);
    expect(tracker.update("a", 105)).toBe(15);
    expect(tracker.update("b", 58)).toBe(8);
  });
});
