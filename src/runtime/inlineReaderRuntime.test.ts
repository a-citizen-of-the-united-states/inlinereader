import { describe, it, expect } from "vitest";
import { normalizeHoldMs } from "./inlineReaderRuntime.js";

/**
 * The runtime is mostly DOM/RAF/canvas-bound. We unit-test only the small
 * pure helper normalizeHoldMs. Full runtime behavior is better covered by
 * integration or E2E tests (e.g. mount in a real document, play, assert on
 * canvas or DOM).
 */
describe("normalizeHoldMs", () => {
  it("returns null for null or undefined", () => {
    expect(normalizeHoldMs(null)).toBeNull();
    expect(normalizeHoldMs(undefined)).toBeNull();
  });

  it("returns null for non-finite values", () => {
    expect(normalizeHoldMs(NaN)).toBeNull();
    expect(normalizeHoldMs(Infinity)).toBeNull();
    expect(normalizeHoldMs(-Infinity)).toBeNull();
  });

  it("returns null for zero", () => {
    expect(normalizeHoldMs(0)).toBeNull();
  });

  it("returns positive value unchanged", () => {
    expect(normalizeHoldMs(1)).toBe(1);
    expect(normalizeHoldMs(200)).toBe(200);
  });

  it("clamps negative to zero and returns null (0 is not > 0)", () => {
    expect(normalizeHoldMs(-100)).toBeNull();
  });
});
