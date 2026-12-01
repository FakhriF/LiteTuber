import { describe, expect, it } from "vitest";
import { LEAN_LIMIT, clampLean, leanFromDelta, translationX } from "../src/lean.js";

describe("translationX", () => {
  it("reads the x translation from a column-major matrix", () => {
    const elements = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -0.12, 0.03, 0.4, 1];
    expect(translationX(elements)).toBe(-0.12);
  });

  it("returns zero for missing or invalid matrices", () => {
    expect(translationX(null)).toBe(0);
    expect(translationX([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, NaN])).toBe(0);
  });
});

describe("leanFromDelta", () => {
  it("follows the selfie convention when mirrored", () => {
    expect(leanFromDelta(0.1, 1, true)).toBeCloseTo(-0.1, 5);
    expect(leanFromDelta(0.1, 1, false)).toBeCloseTo(0.1, 5);
  });

  it("applies invert and sensitivity", () => {
    expect(leanFromDelta(0.1, 1, true, true)).toBeCloseTo(0.1, 5);
    expect(leanFromDelta(0.1, 2, false)).toBeCloseTo(0.2, 5);
    expect(leanFromDelta(0.1, 0, false)).toBe(0);
  });

  it("clamps jumps and ignores invalid input", () => {
    expect(leanFromDelta(10, 1, false)).toBe(LEAN_LIMIT);
    expect(leanFromDelta(-10, 1, false)).toBe(-LEAN_LIMIT);
    expect(leanFromDelta(NaN)).toBe(0);
    expect(clampLean("0.2")).toBe(0.2);
  });
});
