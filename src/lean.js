// Horizontal body lean from MediaPipe's face transformation matrix.
// The matrix already carries translation in roughly scene units (metres), so no
// extra model or marker is needed: the same frame that drives the head also
// tells us whether the user slid left or right.

// Keeps the avatar inside the frame even if tracking jumps for a moment.
export const LEAN_LIMIT = 0.25;

// Tiny shifts near neutral are tracker noise, not an intentional lean.
export const LEAN_DEADZONE = 0.015;

// Translation at which the response has eased most of the way toward the
// limit. A soft curve replaces the old linear mapping, which hit the hard
// 0.25 wall after only a small head movement and looked like a snap.
export const LEAN_SPAN = 0.3;

// Critically damped follow, with a speed cap so a tracker jump cannot throw
// the avatar across the frame in one frame. `smoothTime` grows with the
// existing Smoothing slider: 0.12s at 0, 0.46s at 0.9.
export const LEAN_MIN_SMOOTH_TIME = 0.12;
export const LEAN_SMOOTH_TIME_SPAN = 0.38;
export const LEAN_MAX_SPEED = 0.6;

// Column-major Matrix4: the translation lives in elements 12, 13 and 14.
export function translationX(elements) {
  const x = Number(elements?.[12]);
  return Number.isFinite(x) ? x : 0;
}

export function clampLean(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-LEAN_LIMIT, Math.min(LEAN_LIMIT, n));
}

// `delta` is the translation relative to the calibrated neutral pose. Mirror
// follows the same selfie convention as head yaw; `invert` is the escape hatch
// when a camera setup reports the opposite sign.
export function leanFromDelta(delta, sens = 1, mirror = true, invert = false) {
  const d = Number(delta);
  if (!Number.isFinite(d)) return 0;
  const s = Number.isFinite(sens) ? Math.max(0, Math.min(3, sens)) : 1;
  if (s === 0) return 0;
  const flip = (mirror ? -1 : 1) * (invert ? -1 : 1);
  const magnitude = Math.abs(d) - LEAN_DEADZONE;
  if (magnitude <= 0) return 0;
  const shifted = magnitude * Math.sign(d);
  const eased = Math.tanh((shifted * s * flip) / LEAN_SPAN);
  return LEAN_LIMIT * eased;
}

export function leanSmoothTime(smooth = 0.42) {
  const s = Number.isFinite(smooth) ? Math.max(0, Math.min(0.9, smooth)) : 0.42;
  return LEAN_MIN_SMOOTH_TIME + s * LEAN_SMOOTH_TIME_SPAN;
}

// Stateful follower for the render loop. It returns a new value without
// allocating an object each frame. The panel owns one follower and relays its
// output; OBS viewers receive that value as-is.
export function createLeanFollower(initial = 0) {
  let value = clampLean(initial);
  let velocity = 0;

  function reset(next = 0) {
    value = clampLean(next);
    velocity = 0;
    return value;
  }

  function step(target, dt, smooth = 0.42) {
    const goal = clampLean(target);
    const stepDt = Number(dt);
    if (!Number.isFinite(stepDt) || stepDt <= 0) return value;

    const delta = Math.min(0.1, stepDt);
    const smoothTime = leanSmoothTime(smooth);
    const omega = 2 / smoothTime;
    const x = omega * delta;
    const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);

    // Clamp the requested change so even a sudden tracker jump starts as a
    // steady glide. When the goal is farther away, aim for the farthest point
    // reachable this step instead of the goal itself.
    let change = value - goal;
    const maxChange = LEAN_MAX_SPEED * smoothTime;
    change = Math.max(-maxChange, Math.min(maxChange, change));
    const stepGoal = value - change;

    const temp = (velocity + omega * change) * delta;
    velocity = (velocity - omega * temp) * decay;
    let next = stepGoal + (change + temp) * decay;

    // Guard against tiny overshoots from the approximation and never pass the
    // current step goal (or, once close enough, the real goal).
    if ((stepGoal - value) * (next - stepGoal) > 0) {
      next = stepGoal;
      velocity = 0;
    }
    value = clampLean(next);
    return value;
  }

  return {
    get value() {
      return value;
    },
    reset,
    step,
  };
}
