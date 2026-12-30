import { describe, expect, it } from "vitest";
import {
  LEAN_DEADZONE,
  LEAN_LIMIT,
  LEAN_MAX_SPEED,
  clampLean,
  createLeanFollower,
  leanFromDelta,
  leanSmoothTime,
  translationX,
} from "../src/lean.js";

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
    expect(leanFromDelta(0.2, 1, true)).toBeLessThan(0);
    expect(leanFromDelta(0.2, 1, false)).toBeGreaterThan(0);
    expect(leanFromDelta(0.2, 1, true)).toBeCloseTo(-leanFromDelta(0.2, 1, false), 8);
  });

  it("applies invert and sensitivity", () => {
    expect(leanFromDelta(0.2, 1, true, true)).toBeCloseTo(leanFromDelta(0.2, 1, false), 8);
    expect(leanFromDelta(0.2, 2, false)).toBeGreaterThan(leanFromDelta(0.2, 1, false));
    expect(leanFromDelta(0.2, 0, false)).toBe(0);
  });

  it("ignores small tracker noise around the calibrated centre", () => {
    expect(leanFromDelta(LEAN_DEADZONE, 3, false)).toBe(0);
    expect(leanFromDelta(-LEAN_DEADZONE, 3, false)).toBe(0);
    expect(leanFromDelta(LEAN_DEADZONE + 0.001, 3, false)).toBeGreaterThan(0);
    expect(leanFromDelta(LEAN_DEADZONE + 0.001, 3, false)).toBeLessThan(0.003);
  });

  it("eases toward the limit instead of hitting a hard wall", () => {
    const short = leanFromDelta(0.2, 1, false);
    const long = leanFromDelta(0.4, 1, false);
    const huge = leanFromDelta(50, 1, false);
    expect(short).toBeLessThan(0.15);
    expect(long).toBeGreaterThan(short);
    expect(long).toBeLessThan(LEAN_LIMIT);
    expect(huge).toBeLessThanOrEqual(LEAN_LIMIT);
    expect(huge).toBeGreaterThan(long);
    expect(huge).toBeGreaterThan(LEAN_LIMIT * 0.99);
  });

  it("keeps its sign and handles invalid input", () => {
    expect(leanFromDelta(-0.2, 1, false)).toBeCloseTo(-leanFromDelta(0.2, 1, false), 8);
    expect(leanFromDelta(NaN)).toBe(0);
    expect(leanFromDelta(0.2, NaN, false)).toBeCloseTo(leanFromDelta(0.2, 1, false), 8);
    expect(clampLean("0.2")).toBe(0.2);
    expect(clampLean(99)).toBe(LEAN_LIMIT);
  });
});

describe("leanSmoothTime", () => {
  it("uses the Smoothing slider and tolerates out-of-range values", () => {
    expect(leanSmoothTime(0)).toBeLessThan(leanSmoothTime(0.42));
    expect(leanSmoothTime(0.42)).toBeLessThan(leanSmoothTime(0.9));
    expect(leanSmoothTime(-5)).toBe(leanSmoothTime(0));
    expect(leanSmoothTime(99)).toBe(leanSmoothTime(0.9));
    expect(leanSmoothTime(NaN)).toBe(leanSmoothTime(0.42));
  });
});

describe("createLeanFollower", () => {
  it("eases toward a target and settles without overshooting", () => {
    const follower = createLeanFollower();
    let previous = 0;
    let biggestFrame = 0;
    for (let i = 0; i < 180; i += 1) {
      const value = follower.step(0.2, 1 / 60, 0.42);
      expect(value).toBeGreaterThanOrEqual(previous - 1e-12);
      expect(value).toBeLessThanOrEqual(0.2 + 1e-9);
      biggestFrame = Math.max(biggestFrame, value - previous);
      previous = value;
    }
    expect(previous).toBeCloseTo(0.2, 4);
    expect(biggestFrame).toBeLessThan(0.012);
  });

  it("does not throw the avatar across the frame on a sudden target jump", () => {
    const follower = createLeanFollower(0.2);
    let previous = 0.2;
    for (let i = 0; i < 240; i += 1) {
      const value = follower.step(-0.25, 1 / 60, 0.42);
      expect(Math.abs(value - previous)).toBeLessThanOrEqual(LEAN_MAX_SPEED / 60 + 1e-9);
      expect(value).toBeGreaterThanOrEqual(-0.25 - 1e-9);
      previous = value;
    }
    expect(previous).toBeCloseTo(-0.25, 4);
  });

  it("returns to neutral when follow is disabled or the face is lost", () => {
    const follower = createLeanFollower(0.18);
    const first = follower.step(0, 1 / 60, 0.42);
    expect(first).toBeLessThan(0.18);
    expect(first).toBeGreaterThan(0.17);
    for (let i = 0; i < 180; i += 1) follower.step(0, 1 / 60, 0.42);
    expect(Math.abs(follower.value)).toBeLessThan(0.001);
  });

  it("moves slower with more smoothing and keeps state on invalid steps", () => {
    const fast = createLeanFollower();
    const slow = createLeanFollower();
    for (let i = 0; i < 12; i += 1) {
      fast.step(0.2, 1 / 60, 0.1);
      slow.step(0.2, 1 / 60, 0.8);
    }
    expect(fast.value).toBeGreaterThan(slow.value);
    expect(fast.step(0.25, 0, 0.1)).toBe(fast.value);
    expect(fast.step(0.25, NaN, 0.1)).toBe(fast.value);
  });

  it("resets cleanly", () => {
    const follower = createLeanFollower(0.1);
    expect(follower.reset(0.3)).toBe(LEAN_LIMIT);
    expect(follower.value).toBe(LEAN_LIMIT);
    expect(follower.reset()).toBe(0);
    expect(follower.step(0.1, 1 / 60, 0.42)).toBeGreaterThan(0);
    expect(follower.step(0.1, 1 / 60, 0.42)).toBeLessThan(0.02);
  });
});
