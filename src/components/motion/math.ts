export const MOTION_COLORS = ['#2563eb', '#059669', '#d97706', '#7c3aed'] as const;
export const SALT_COLORS = MOTION_COLORS;

export function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function easeInOut(t: number): number {
  const u = clamp01(t);
  return u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
}

export function lerp(a: number, b: number, u: number): number {
  return a + (b - a) * u;
}

export function cubicPoint(
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  p3: [number, number],
  rawU: number,
): [number, number] {
  const u = clamp01(rawU);
  const m = 1 - u;
  const x = m * m * m * p0[0] + 3 * m * m * u * p1[0] + 3 * m * u * u * p2[0] + u * u * u * p3[0];
  const y = m * m * m * p0[1] + 3 * m * m * u * p1[1] + 3 * m * u * u * p2[1] + u * u * u * p3[1];
  return [x, y];
}
