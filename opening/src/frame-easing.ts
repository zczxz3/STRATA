export function ramp(x: number, a: number, b: number) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
export function windowAt(
  x: number,
  a: number,
  b: number,
  c: number,
  d: number,
) {
  return ramp(x, a, b) * (1 - ramp(x, c, d));
}
