// Cone-beam C-arm geometry. Dependency-free ES module.
//
// Defaults follow the SlicerHeart "Virtual Cath Lab" module (BSD-3-Clause,
// https://github.com/SlicerHeart/SlicerHeart): source-to-image distance 1100 mm,
// source-to-object (isocentre) distance 720 mm. Only the numbers are reused; no
// code was ported.

import { viewAxes } from './angles.js';

export const DEFAULT_GEOMETRY = Object.freeze({
  sid: 1100,          // source → detector (image) distance, mm
  sod: 720,           // source → isocentre (object) distance, mm
  detectorSize: 250,  // square active detector edge, mm (≈ 25 cm flat panel)
});

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Full C-arm basis for a view.
 * @param {object} p { alpha, beta, iso=[0,0,0], sid, sod, detectorSize, width, height }
 * @returns {{source, detectorCenter, u, v, d, sid, sod, detW, detH, width, height, iso, alpha, beta}}
 *   source: X-ray focal spot (LPS mm); detectorCenter: centre of the detector;
 *   u, v: detector axes (screen right / screen up); d: unit iso→detector.
 */
export function carmBasis(p = {}) {
  const g = { ...DEFAULT_GEOMETRY, ...p };
  const alpha = p.alpha || 0, beta = p.beta || 0;
  const iso = p.iso || [0, 0, 0];
  const { u, v, d } = viewAxes(alpha, beta);
  const width = p.width || 512, height = p.height || width;
  const detW = g.detectorSize;
  const detH = g.detectorSize * (height / width);
  return {
    alpha, beta, iso, u, v, d,
    sid: g.sid, sod: g.sod,
    source: sub(iso, mul(d, g.sod)),
    detectorCenter: add(iso, mul(d, g.sid - g.sod)),
    detW, detH, width, height,
  };
}

/** Magnification at the isocentre. */
export const magnification = (b) => b.sid / b.sod;

/**
 * Project a 3-D point (LPS mm) through the cone beam onto the detector.
 * @returns {{s, t, px, py, depth}} s,t: mm on detector (right, up);
 *   px,py: pixel coords with origin top-left (canvas convention); depth: mm from source along d.
 */
export function projectPoint(b, X) {
  const r = sub(X, b.source);
  const depth = dot(r, b.d);
  const k = b.sid / depth;
  const s = dot(r, b.u) * k;
  const t = dot(r, b.v) * k;
  const px = (s / b.detW + 0.5) * b.width;
  const py = (0.5 - t / b.detH) * b.height;
  return { s, t, px, py, depth };
}

/**
 * Ray for pixel (px, py) — pixel centres at integer + 0.5, origin top-left.
 * @returns {{origin, dir, length}} dir is unit, length = source→detector pixel distance.
 */
export function pixelRay(b, px, py) {
  const s = (px / b.width - 0.5) * b.detW;
  const t = (0.5 - py / b.height) * b.detH;
  const P = add(b.detectorCenter, add(mul(b.u, s), mul(b.v, t)));
  const r = sub(P, b.source);
  const L = Math.hypot(r[0], r[1], r[2]);
  return { origin: b.source, dir: mul(r, 1 / L), length: L };
}

export const vec = { add, sub, mul, dot };
