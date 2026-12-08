// Foreshortening of a vessel segment for a given view, and a simple
// "suggested angle" search (minimum foreshortening, mild penalty for steep
// angulation). Dependency-free ES module.
import { anglesToDirection } from './angles.js';

/**
 * Foreshortening = 1 − (projected length ⟂ to the beam) / (true 3-D length),
 * in percent. Uses the central-ray (parallel) approximation for the direction.
 * @returns {{ percent, trueLength, projectedLength, perSegment: number[] }}
 */
export function foreshortening(points, alpha, beta) {
  const d = anglesToDirection(alpha, beta);
  let Lt = 0, Lp = 0;
  const per = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const v = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const l = Math.hypot(v[0], v[1], v[2]);
    const along = v[0] * d[0] + v[1] * d[1] + v[2] * d[2];
    const lp = Math.sqrt(Math.max(0, l * l - along * along));
    Lt += l; Lp += lp;
    per.push(l > 0 ? 100 * (1 - lp / l) : 0);
  }
  return { percent: Lt > 0 ? 100 * (1 - Lp / Lt) : 0, trueLength: Lt, projectedLength: Lp, perSegment: per };
}

/** Colour for a foreshortening percentage: green < 10 %, amber < 25 %, red beyond. */
export function foreshorteningColor(pct) {
  return pct < 10 ? '#3ddc84' : pct < 25 ? '#ffb020' : '#ff4d4d';
}

/**
 * Suggested-angle hook: grid search for the view that best shows `points`.
 * Default objective = foreshortening % + 0.04 × (|α| + |β|), within typical
 * C-arm limits. Pass opts.cost(alpha, beta, fsPercent) to plug in a smarter
 * objective (e.g. overlap with other vessels).
 * @returns {{ alpha, beta, percent }}
 */
export function suggestAngle(points, opts = {}) {
  const [a0, a1] = opts.alphaRange || [-90, 90];
  const [b0, b1] = opts.betaRange || [-40, 40];
  const step = opts.step || 1;
  const cost = opts.cost || ((a, b, fs) => fs + 0.04 * (Math.abs(a) + Math.abs(b)));
  let best = null;
  for (let a = a0; a <= a1; a += step) for (let b = b0; b <= b1; b += step) {
    const fs = foreshortening(points, a, b).percent;
    const c = cost(a, b, fs);
    if (!best || c < best.c) best = { alpha: a, beta: b, percent: fs, c };
  }
  return { alpha: best.alpha, beta: best.beta, percent: best.percent };
}
