// Horizontal body lean from MediaPipe's face transformation matrix.
// The matrix already carries translation in roughly scene units (metres), so no
// extra model or marker is needed: the same frame that drives the head also
// tells us whether the user slid left or right.

// Keeps the avatar inside the frame even if tracking jumps for a moment.
export const LEAN_LIMIT = 0.25;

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
  const flip = (mirror ? -1 : 1) * (invert ? -1 : 1);
  return clampLean(d * s * flip);
}
