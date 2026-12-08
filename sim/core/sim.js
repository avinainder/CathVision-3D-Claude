// CathVision wire-navigation simulator core (no dependencies; runs in browser and Node).
// Research and education use only. Not a medical device. Not validated for clinical use.
//
// Ideas (insert/twist action space, replayable runs, agent-facing readouts) follow
// Lumen by Seldinger (github.com/SeldingerMed/seldinger-lumen, Apache-2.0). No Lumen
// code is copied here; this is an independent, browser-native implementation.
//
// Units: millimetres. Patient axes: +x patient Left, +y Superior, +z Anterior
// (same as the CathVision-3D viewer after its RAS transform).
//
// Anatomy: SYNTHETIC. A parametric heart, aortic root and coronary tree built from
// textbook dimensions. It is not derived from any patient scan. Swap in a CT-derived
// centreline tree with loadTree() (see README) to run on real anatomy.

import { viewAxes } from '../../src/fluoro/angles.js';
import { DEFAULT_GEOMETRY } from '../../src/fluoro/geometry.js';

export const SIM_VERSION = 'cathvision-wire-sim/0.1.0';
const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

// ---------- vector helpers ----------
export const V = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
  lerp: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
};
const { add, sub, mul, dot, cross, len, norm, lerp } = V;

// Catmull-Rom through control points, then resample to exactly 1 mm spacing.
function spline(ctrl, perSeg = 24) {
  const pts = [];
  const P = [ctrl[0], ...ctrl, ctrl[ctrl.length - 1]];
  for (let i = 1; i < P.length - 2; i++) {
    for (let k = 0; k < perSeg; k++) {
      const t = k / perSeg, t2 = t * t, t3 = t2 * t;
      const p = [0, 1, 2].map((j) => 0.5 * (2 * P[i][j] + (-P[i - 1][j] + P[i + 1][j]) * t +
        (2 * P[i - 1][j] - 5 * P[i][j] + 4 * P[i + 1][j] - P[i + 2][j]) * t2 +
        (-P[i - 1][j] + 3 * P[i][j] - 3 * P[i + 1][j] + P[i + 2][j]) * t3));
      pts.push(p);
    }
  }
  pts.push(ctrl[ctrl.length - 1]);
  return resample(pts, 1);
}

export function resample(pts, step = 1) {
  const out = [pts[0]];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const L = len(sub(b, a));
    let pos = step - carry;
    while (pos <= L) { out.push(lerp(a, b, pos / L)); pos += step; }
    carry = L - (pos - step);
  }
  const last = pts[pts.length - 1];
  if (len(sub(last, out[out.length - 1])) > 0.25) out.push(last);
  return out;
}

// Parallel-transport frames (tangent t, normals n1, n2) along a polyline.
export function frames(pts, n0) {
  const T = pts.map((p, i) => norm(sub(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)])));
  let n = n0 ? norm(sub(n0, mul(T[0], dot(n0, T[0])))) : null;
  if (!n || !isFinite(n[0])) {
    const ref = Math.abs(T[0][1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    n = norm(cross(T[0], ref));
  }
  const N1 = [n], N2 = [norm(cross(T[0], n))];
  for (let i = 1; i < pts.length; i++) {
    const m = N1[i - 1];
    const n1 = norm(sub(m, mul(T[i], dot(m, T[i]))));
    N1.push(n1); N2.push(norm(cross(T[i], n1)));
  }
  return { T, N1, N2 };
}

// ---------- synthetic anatomy ----------
export function buildAnatomy() {
  const O = [20, 0, 0]; // heart centre (left of midline)
  const L = norm([0.61, -0.5, 0.61]); // LV long axis, base -> apex (left, inferior, anterior)
  const B = add(O, mul(L, -40)); // base centre
  const e1 = norm(sub([0, 0, 1], mul(L, L[2]))); // anterior surface direction
  let e2 = norm(cross(e1, L)); if (e2[0] < 0) e2 = mul(e2, -1); // left lateral direction
  const RB = 46, H = 92;
  const rAt = (s) => RB * (0.9 + 0.4 * s) * Math.sqrt(Math.max(0, 1 - s * s));
  const surf = (s, phi, out = 2) => {
    const p = phi * D2R, r = rAt(Math.min(s, 1)) + out;
    return add(add(B, mul(L, s * H)), add(mul(e1, Math.cos(p) * r), mul(e2, Math.sin(p) * r)));
  };

  // Aortic root. Annulus normal chosen so the coplanar line runs LAO-cranial to RAO-caudal.
  const a = norm([-0.655, 0.743, 0.131]);
  const A0 = add(add(add(B, mul(e1, 14)), mul(e2, 12)), mul(L, -6)); // annulus centre (top of the base)
  const uAnt = norm(sub([0, 0, 1], mul(a, a[2])));
  let uLeft = norm(cross(a, uAnt)); if (uLeft[0] < 0) uLeft = mul(uLeft, -1);
  const cuspDir = (psi) => add(mul(uAnt, Math.cos(psi * D2R)), mul(uLeft, Math.sin(psi * D2R)));
  const CUSPS = { RCC: 0, LCC: 120, NCC: 240 };
  const rootR = (h) => { // radius vs height above annulus
    if (h <= 0) return 11 + Math.max(0, -h) * 0.02;
    if (h < 12) return 11.5 + 4 * Math.sin((h / 12) * Math.PI / 2);
    if (h < 22) return 15.5 - (h - 12) * 0.25;
    return Math.min(15.5, 13 + (h - 22) * 0.12);
  };

  // Aorta centreline from proximal descending aorta, over the arch, down to the annulus.
  const asc = [mul(a, 0), mul(a, 12), mul(a, 24)].map((p) => add(A0, p));
  const ascTop = add(asc[2], [6, 42, 8]);
  const aortaCtrl = [
    [20, -60, -78], [20, -10, -78], [20, 40, -76], [19, 78, -66], [12, 100, -48], [-2, 108, -28],
    [-14, 100, -10], ascTop, add(asc[2], [3, 18, 4]), asc[2], asc[1], asc[0],
  ];
  const aorta = spline(aortaCtrl);
  // Height above annulus for each aorta sample (for radius + sinus lobes).
  // Height above the annulus, only meaningful on the ascending part (descending aorta gets 999).
  let ascIdx = 0, bestD = 1e9;
  aorta.forEach((p, i) => { const dd = len(sub(p, ascTop)); if (dd < bestD) { bestD = dd; ascIdx = i; } });
  const archStart = aorta.findIndex((p) => p[1] > 70);
  const aortaH = aorta.map((p, i) => (i >= ascIdx ? dot(sub(p, A0), a) : 999));
  const aortaRadius = (i, dirVec) => {
    const h = aortaH[i];
    if (h > 34) return 13.5;
    let r = rootR(h);
    if (h > 1 && h < 20 && dirVec) { // three sinus lobes
      const d = norm(sub(dirVec, mul(a, dot(dirVec, a))));
      let best = -1; for (const k in CUSPS) best = Math.max(best, dot(d, cuspDir(CUSPS[k])));
      r *= 1 + 0.12 * Math.sin((h / 20) * Math.PI) * (best * 2 - 1) * 0.5 + 0.04;
    }
    return r;
  };

  // LV cavity path: annulus -> LVOT -> apex (interior).
  const lvApex = add(B, mul(L, H * 0.82));
  const lv = spline([A0, add(A0, mul(a, -14)), add(add(B, mul(L, 35)), mul(e2, 6)), lvApex]);

  // Coronary ostia on the sinus wall.
  const ostL = add(add(A0, mul(a, 13)), mul(cuspDir(120), rootR(13) + 1.2));
  const ostR = add(add(A0, mul(a, 15)), mul(cuspDir(0), rootR(15) + 1.2));

  const S = (s, phi) => surf(s, phi);
  const lmEnd = lerp(ostL, S(0.03, 48), 0.7);
  const segs = {};
  const def = (id, name, ctrl, r0, r1, parent = null, attachFrac = null, extra = {}) => {
    segs[id] = { id, name, ctrl, r0, r1, parent, attachFrac, ...extra };
  };
  def('LM', 'Left main', [ostL, lerp(ostL, lmEnd, 0.5), lmEnd], 2.3, 2.1, null, null, { tree: 'left' });
  def('LAD', 'LAD', [lmEnd, S(0.07, 44), S(0.2, 37), S(0.4, 34), S(0.6, 34), S(0.8, 36), S(0.94, 42), S(1.02, 120)], 1.9, 0.7, 'LM', 1, { tree: 'left' });
  def('LCx', 'Circumflex', [lmEnd, S(0.01, 68), S(0.0, 95), S(0.02, 125), S(0.03, 155), S(0.06, 185), S(0.1, 200)], 1.7, 0.8, 'LM', 1, { tree: 'left' });
  def('D1', 'First diagonal', [null, S(0.3, 62), S(0.5, 78), S(0.68, 86)], 1.2, 0.6, 'LAD', 0.2, { tree: 'left' });
  def('D2', 'Second diagonal', [null, S(0.55, 58), S(0.72, 70), S(0.85, 76)], 1.0, 0.55, 'LAD', 0.45, { tree: 'left' });
  def('OM1', 'First obtuse marginal', [null, S(0.2, 112), S(0.45, 116), S(0.66, 118)], 1.2, 0.6, 'LCx', 0.3, { tree: 'left' });
  def('OM2', 'Second obtuse marginal', [null, S(0.25, 160), S(0.5, 160), S(0.7, 158)], 1.1, 0.6, 'LCx', 0.62, { tree: 'left' });
  def('RCA', 'RCA', [ostR, add(ostR, mul(cuspDir(-10), 9)), S(0.02, 345), S(0.03, 318), S(0.04, 290), S(0.04, 262), S(0.04, 238), S(0.04, 216)], 2.0, 1.3, null, null, { tree: 'right' });
  def('PDA', 'PDA', [null, S(0.15, 214), S(0.4, 213), S(0.65, 212), S(0.8, 210)], 1.1, 0.6, 'RCA', 1, { tree: 'right' });
  def('PLV', 'Posterolateral branch', [null, S(0.08, 200), S(0.2, 186), S(0.4, 178)], 1.0, 0.55, 'RCA', 1, { tree: 'right' });
  def('AM', 'Acute marginal', [null, S(0.25, 272), S(0.5, 276), S(0.66, 278)], 0.9, 0.5, 'RCA', 0.55, { tree: 'right' });
  def('AO', 'Aorta', aortaCtrl, 13, 11.5, null, null, { tree: 'aorta' });
  def('LV', 'LV cavity', null, 3, 3, 'AO', 1, { tree: 'aorta' });

  const order = ['LM', 'LAD', 'LCx', 'D1', 'D2', 'OM1', 'OM2', 'RCA', 'PDA', 'PLV', 'AM', 'AO', 'LV'];
  for (const id of order) {
    const s = segs[id];
    if (id === 'AO') s.pts = aorta;
    else if (id === 'LV') s.pts = lv;
    else {
      if (s.ctrl[0] === null) {
        const p = segs[s.parent];
        const idx = Math.round(s.attachFrac * (p.pts.length - 1));
        s.ctrl[0] = p.pts[idx];
      }
      s.pts = spline(s.ctrl);
    }
    if (s.parent) {
      const p = segs[s.parent];
      s.attachIdx = Math.round(s.attachFrac * (p.pts.length - 1));
      // branch takes off from the parent's point exactly
      s.pts[0] = p.pts[s.attachIdx];
    }
    const n = s.pts.length;
    s.len = n - 1;
    s.radius = s.pts.map((_, i) => s.r0 + (s.r1 - s.r0) * (i / Math.max(1, n - 1)));
    if (id === 'AO') s.radius = s.pts.map((_, i) => aortaRadius(i));
    if (id === 'LV') s.radius = s.pts.map((_, i) => 4 + 14 * Math.sin(Math.min(1, i / (n - 1)) * Math.PI) );
    s.fr = frames(s.pts);
    s.children = [];
    delete s.ctrl;
  }
  for (const id of order) if (segs[id].parent) segs[segs[id].parent].children.push(id);

  const heart = { O, L, B, e1, e2, RB, H, surf, rAt };
  const root = { A0, a, uAnt, uLeft, cuspDir, CUSPS, rootR, ostL, ostR, aortaH, aortaRadius, ascIdx, archStart };
  return { segs, order, heart, root, synthetic: true, source: 'Synthetic parametric anatomy (textbook dimensions), not patient data' };
}

// ---------- targets ----------
export const TARGETS = {
  'left main': { mode: 'coronary', seg: 'LM', frac: 0.85 },
  'proximal LAD': { mode: 'coronary', seg: 'LAD', frac: 0.15 },
  'mid LAD': { mode: 'coronary', seg: 'LAD', frac: 0.45 },
  'distal LAD': { mode: 'coronary', seg: 'LAD', frac: 0.8 },
  'D1': { mode: 'coronary', seg: 'D1', frac: 0.6 },
  'D2': { mode: 'coronary', seg: 'D2', frac: 0.6 },
  'proximal LCx': { mode: 'coronary', seg: 'LCx', frac: 0.15 },
  'mid LCx': { mode: 'coronary', seg: 'LCx', frac: 0.45 },
  'distal LCx': { mode: 'coronary', seg: 'LCx', frac: 0.8 },
  'OM1': { mode: 'coronary', seg: 'OM1', frac: 0.6 },
  'OM2': { mode: 'coronary', seg: 'OM2', frac: 0.6 },
  'proximal RCA': { mode: 'coronary', seg: 'RCA', frac: 0.15 },
  'mid RCA': { mode: 'coronary', seg: 'RCA', frac: 0.45 },
  'distal RCA': { mode: 'coronary', seg: 'RCA', frac: 0.8 },
  'acute marginal': { mode: 'coronary', seg: 'AM', frac: 0.6 },
  'PDA': { mode: 'coronary', seg: 'PDA', frac: 0.6 },
  'PLV': { mode: 'coronary', seg: 'PLV', frac: 0.6 },
  'LV apex': { mode: 'tavr', seg: 'LV', frac: 0.9 },
};

export function segLabel(segId, frac, anat) {
  const s = anat.segs[segId];
  if (['LAD', 'LCx', 'RCA'].includes(segId)) {
    const z = frac < 0.33 ? 'proximal' : frac < 0.66 ? 'mid' : 'distal';
    return `${z} ${segId}`;
  }
  if (segId === 'AO') {
    const i = Math.round(frac * s.len), R = anat.root, h = R.aortaH[i];
    if (i < R.archStart) return 'descending aorta';
    if (i < R.ascIdx) return 'aortic arch';
    if (h < 2) return 'aortic annulus';
    if (h < 20) return 'aortic root (sinus)';
    return 'ascending aorta';
  }
  if (segId === 'LV') return frac > 0.75 ? 'LV apex' : 'LV cavity';
  return s.name;
}

// ---------- C-arm geometry ----------
// primary: LAO positive, RAO negative. secondary: CRA positive, CAU negative.
export function parseView(view) {
  if (typeof view === 'object' && view) return { primary: +view.primary || 0, secondary: +view.secondary || 0 };
  const s = String(view || 'AP').toUpperCase();
  let primary = 0, secondary = 0;
  const m1 = s.match(/(LAO|RAO)\s*(-?\d+(\.\d+)?)/); if (m1) primary = (m1[1] === 'LAO' ? 1 : -1) * +m1[2];
  const m2 = s.match(/(CRA|CRAN|CAU|CAUD)\w*\s*(-?\d+(\.\d+)?)/); if (m2) secondary = (m2[1].startsWith('CRA') ? 1 : -1) * +m2[2];
  return { primary, secondary };
}
export function viewName({ primary, secondary }) {
  const p = Math.round(primary), q = Math.round(secondary);
  const a = p === 0 ? 'AP' : `${p > 0 ? 'LAO' : 'RAO'} ${Math.abs(p)}`;
  const b = q === 0 ? '' : ` ${q > 0 ? 'CRA' : 'CAU'} ${Math.abs(q)}`;
  return a + b;
}
// Patient frames. The sim works in L-S-A (+x Left, +y Superior, +z Anterior); the
// fluoro core (src/fluoro/) works in DICOM LPS. Both are right-handed.
export const simToLps = (p) => [p[0], -p[2], p[1]];
export const lpsToSim = (p) => [p[0], p[2], -p[1]];

// Detector-side basis for a C-arm view. ONE angle convention, taken from the fluoro
// core (src/fluoro/angles.js): d = (sin a cos b, -cos a cos b, sin b) in LPS,
// isocentre -> detector, a > 0 LAO, b > 0 CRAN; u = screen right, v = screen up.
// Returned in sim axes: dir = d (iso -> detector), right = u, up = v.
// dist defaults to the core's source-isocentre distance (720 mm).
export function carmBasis(view, dist = DEFAULT_GEOMETRY.sod) {
  const { primary, secondary } = parseView(view);
  const { d, u, v } = viewAxes(primary, secondary);
  const dir = lpsToSim(d);
  return { dir, fwd: mul(dir, -1), right: lpsToSim(u), up: lpsToSim(v), dist };
}
// Project a 3D point to image-plane mm at the isocentre: cone beam from the X-ray
// source at iso - dir * dist (the side opposite the detector), as in src/fluoro/geometry.js.
// Returns [right, up, distance from the source].
export function project(p, basis, iso) {
  const d = sub(p, iso);
  const depth = basis.dist + dot(d, basis.dir);
  const k = basis.dist / depth;
  return [dot(d, basis.right) * k, dot(d, basis.up) * k, depth];
}

// Foreshortening and overlap of a segment in a given view.
export function viewQuality(anat, segId, view, iso, range = [0, 1]) {
  const b = carmBasis(view);
  const s = anat.segs[segId];
  const i0 = Math.round(range[0] * s.len), i1 = Math.round(range[1] * s.len);
  let true3 = 0, proj = 0;
  const P = [];
  for (let i = i0; i <= i1; i++) P.push(project(s.pts[i], b, iso));
  for (let i = i0 + 1; i <= i1; i++) {
    true3 += len(sub(s.pts[i], s.pts[i - 1]));
    proj += Math.hypot(P[i - i0][0] - P[i - i0 - 1][0], P[i - i0][1] - P[i - i0 - 1][1]);
  }
  const fore = 1 - Math.min(1, proj / Math.max(true3, 1e-6));
  // overlap with other vessels of the same tree
  const others = [];
  for (const id of anat.order) {
    const o = anat.segs[id];
    if (id === segId || o.tree !== s.tree) continue;
    const skipNear = (id === s.parent) ? s.attachIdx : null;
    for (let i = 0; i < o.pts.length; i += 2) {
      if (skipNear !== null && Math.abs(i - skipNear) < 8) continue;
      if (o.parent === segId && i < 8) continue;
      if (s.parent && o.id === s.parent) { /* handled */ }
      if (o.parent && o.parent === s.parent && o.attachIdx === s.attachIdx && i < 8) continue; // sibling at same fork
      const q = project(o.pts[i], b, iso); q.push(o.radius[i]); others.push(q);
    }
  }
  let hits = 0;
  P.forEach((p, k) => {
    const r = s.radius[i0 + k];
    for (const q of others) {
      if (Math.hypot(p[0] - q[0], p[1] - q[1]) < r + q[3] + 1) { hits++; break; }
    }
  });
  return { foreshortening: fore, overlap: hits / P.length };
}

export function bestView(anat, segId, iso, range) {
  let best = null;
  const table = [];
  for (let pr = -60; pr <= 60; pr += 10) for (let se = -40; se <= 40; se += 10) {
    const q = viewQuality(anat, segId, { primary: pr, secondary: se }, iso, range);
    const score = q.foreshortening + 1.2 * q.overlap + 0.0015 * (Math.abs(pr) + Math.abs(se));
    const row = { primary: pr, secondary: se, ...q, score };
    table.push(row);
    if (!best || score < best.score) best = row;
  }
  return { best, table };
}

// ---------- seeded RNG ----------
function rng(seed) { let s = (seed >>> 0) || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 1e6) / 1e6; }; }

export function fingerprint(obj) {
  const str = typeof obj === 'string' ? obj : JSON.stringify(obj);
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}

// ---------- wire environment ----------
export class WireEnv {
  constructor(anat = buildAnatomy()) { this.anat = anat; this.reset(); }

  reset(opts = {}) {
    const target = opts.target || 'mid LAD';
    const targets = this.anat.targets || TARGETS;
    const T = targets[target];
    if (!T) throw new Error(`unknown target "${target}". Known: ${Object.keys(targets).join(', ')}`);
    this.target = target; this.T = T; this.mode = T.mode;
    this.seed = opts.seed ?? 7;
    this.view = parseView(opts.view || (this.mode === 'tavr' ? 'LAO 5 CAU 10' : 'RAO 30 CRA 25'));
    this.hints = opts.hints !== false;
    this.stepMm = this.mode === 'tavr' ? 6 : 3;
    this.twistDeg = 30;
    const tgtTree = this.anat.segs[T.seg].tree;
    let rootSeg = T.seg; while (this.anat.segs[rootSeg].parent) rootSeg = this.anat.segs[rootSeg].parent;
    this.rootSeg = this.mode === 'tavr' ? 'AO' : rootSeg;
    this.route = [{ seg: this.rootSeg, from: 0, startD: 0, rollOffset: 0 }];
    this.d = this.mode === 'tavr' ? Math.max(5, this.anat.root.archStart - 25) : 2;
    this.roll = (opts.rollDeg ?? 0) * D2R;
    this.stepCount = 0;
    this.blocked = false; this.blockReason = '';
    this.prolapse = 0; this.valveCrossed = false;
    const r = rng(this.seed * 9973 + 11);
    this.orificePsi = -65 + 50 * r(); // eccentric stenotic orifice, between RCC and NCC
    this.actions = [];
    this.reachedAt = null;
    this.iso = this.mode === 'tavr' ? add(this.anat.root.A0, mul(this.anat.root.a, 10)) : this.treeCentroid(tgtTree);
    return this.observe();
  }

  treeCentroid(tree) {
    let c = [0, 0, 0], n = 0;
    for (const id of this.anat.order) {
      const s = this.anat.segs[id]; if (s.tree !== tree) continue;
      for (const p of s.pts) { c = add(c, p); n++; }
    }
    return mul(c, 1 / n);
  }

  get tipPiece() { return this.route[this.route.length - 1]; }
  tipIdx() { const p = this.tipPiece; return p.from + (this.d - p.startD); }

  // Fork options at index i of segment segId (children attached there + continuation).
  optionsAt(segId, i) {
    const s = this.anat.segs[segId];
    const opts = [];
    for (const c of s.children) if (this.anat.segs[c].attachIdx === i) opts.push({ kind: 'child', seg: c });
    if (i < s.len && opts.length) opts.unshift({ kind: 'cont', seg: segId });
    return opts;
  }

  tipBendDir(segId, i, rollOffset) {
    const fr = this.anat.segs[segId].fr;
    const k = Math.max(0, Math.min(fr.T.length - 1, Math.round(i)));
    const th = this.roll + rollOffset;
    return add(mul(fr.N1[k], Math.cos(th)), mul(fr.N2[k], Math.sin(th)));
  }

  optionDir(segId, i, opt) {
    const s = this.anat.segs[opt.seg];
    if (opt.kind === 'child') return norm(sub(s.pts[Math.min(5, s.len)], s.pts[0]));
    return norm(sub(s.pts[Math.min(i + 5, s.len)], s.pts[i]));
  }

  // Which option the tip currently points to at a fork.
  choose(segId, i, rollOffset, opts) {
    const t = this.anat.segs[segId].fr.T[i];
    const b = this.tipBendDir(segId, i, rollOffset);
    const tip = norm(add(t, mul(b, 1.1))); // ~48 deg shaped tip
    let best = null, bestScore = -9;
    for (const o of opts) {
      const sc = dot(tip, this.optionDir(segId, i, o));
      if (sc > bestScore) { bestScore = sc; best = o; }
    }
    return best;
  }

  // Valve crossing test (TAVR mode): tip aim lands in the eccentric orifice?
  aimPoint() {
    const R = this.anat.root;
    const p = this.tipPiece;
    const i = Math.min(this.tipIdx(), this.anat.segs[p.seg].len);
    const b = this.tipBendDir(p.seg, i, p.rollOffset);
    const bp = norm(sub(b, mul(R.a, dot(b, R.a))));
    return mul(bp, 6.5);
  }
  orifice() {
    const R = this.anat.root;
    const radius = 3.2 + 1.3 * Math.max(0, Math.sin(this.stepCount * 1.7)); // opens and closes with the cycle
    return { center: mul(R.cuspDir(this.orificePsi), 5.5), radius };
  }
  aimCusp() {
    const R = this.anat.root, aim = norm(this.aimPoint());
    let best = 'RCC', bv = -2;
    for (const k in R.CUSPS) { const v = dot(aim, R.cuspDir(R.CUSPS[k])); if (v > bv) { bv = v; best = k; } }
    return best;
  }

  step(action) {
    let ins = 0, tw = 0;
    if (Array.isArray(action)) { ins = +action[0] || 0; tw = +action[1] || 0; }
    else if (action && typeof action === 'object') { ins = +action.insertion || 0; tw = +action.twist || 0; }
    ins = Math.max(-1, Math.min(1, ins)); tw = Math.max(-1, Math.min(1, tw));
    this.actions.push([+ins.toFixed(3), +tw.toFixed(3)]);
    this.stepCount++;
    this.roll += tw * this.twistDeg * D2R;
    this.blocked = false; this.blockReason = '';
    const delta = ins * this.stepMm;
    if (delta > 0) this.advance(delta); else if (delta < 0) this.retract(-delta);
    const o = this.observe();
    if (o.reached && this.reachedAt === null) this.reachedAt = this.stepCount;
    return o;
  }

  advance(delta) {
    let rem = delta;
    let guard = 0;
    while (rem > 1e-6 && guard++ < 50) {
      const p = this.tipPiece, s = this.anat.segs[p.seg];
      const ti = this.tipIdx();
      let next = s.len;
      for (const c of s.children) { const ai = this.anat.segs[c].attachIdx; if (ai > ti + 1e-9 && ai < next) next = ai; }
      if (ti + rem < next - 1e-9) { this.d += rem; rem = 0; break; }
      rem -= (next - ti); this.d = p.startD + (next - p.from);
      // decision at `next`
      if (p.seg === 'AO' && next === s.len) { // at the aortic valve
        const lvAvail = s.children.includes('LV');
        const aim = this.aimPoint(), or = this.orifice();
        const miss = len(sub(aim, or.center));
        if (lvAvail && miss <= or.radius) {
          this.valveCrossed = true; this.prolapse = 0;
          this.pushPiece('LV', next);
          continue;
        }
        this.blocked = true; this.blockReason = 'tip against a leaflet; wire prolapsing into the sinus';
        this.prolapse = Math.min(4, this.prolapse + rem / this.stepMm + 0.5);
        rem = 0; break;
      }
      const opts = this.optionsAt(p.seg, next);
      if (!opts.length) {
        this.blocked = true;
        this.blockReason = next === s.len ? (p.seg === 'LV' ? 'wire curled at the LV apex' : 'tip at the distal end of the vessel') : 'resistance';
        if (p.seg === 'LV') this.prolapse = Math.min(4, this.prolapse + 1);
        rem = 0; break;
      }
      const pick = this.choose(p.seg, next, p.rollOffset, opts);
      if (pick.kind === 'child') this.pushPiece(pick.seg, next);
      // continuation: loop continues past `next`
    }
  }

  pushPiece(childId, attachIdx) {
    const p = this.tipPiece, s = this.anat.segs[p.seg], c = this.anat.segs[childId];
    // carry the wire's roll across the junction
    const th = this.roll + p.rollOffset;
    const k = Math.min(attachIdx, s.len);
    const bParent = add(mul(s.fr.N1[k], Math.cos(th)), mul(s.fr.N2[k], Math.sin(th)));
    const bc = norm(sub(bParent, mul(c.fr.T[0], dot(bParent, c.fr.T[0]))));
    const ang = Math.atan2(dot(bc, c.fr.N2[0]), dot(bc, c.fr.N1[0]));
    p.to = attachIdx;
    this.route.push({ seg: childId, from: 0, startD: this.d, rollOffset: ang - this.roll });
  }

  retract(delta) {
    this.prolapse = Math.max(0, this.prolapse - delta / this.stepMm);
    this.d = Math.max(0, this.d - delta);
    while (this.route.length > 1 && this.d < this.tipPiece.startD - 1e-9) {
      this.route.pop(); delete this.tipPiece.to;
      if (this.tipPiece.seg === 'AO') this.valveCrossed = false;
    }
    if (this.d < this.tipPiece.startD) this.d = this.tipPiece.startD;
  }

  // Tree-path distance (mm) between two (seg, idx) locations.
  treeDistance(a, b) {
    const chain = (seg, idx) => { const out = []; let s = seg, i = idx; while (s) { out.push([s, i]); const S = this.anat.segs[s]; if (!S.parent) break; i = S.attachIdx; s = S.parent; } return out; };
    const ca = chain(...a), cb = chain(...b);
    if (ca[ca.length - 1][0] !== cb[cb.length - 1][0]) return Infinity;
    let da = 0;
    for (let x = 0; x < ca.length; x++) {
      const y = cb.findIndex((e) => e[0] === ca[x][0]);
      if (y >= 0) {
        let db = 0; for (let k = 0; k < y; k++) db += cb[k][1];
        return da + db + Math.abs(ca[x][1] - cb[y][1]);
      }
      da += ca[x][1];
    }
    return Infinity;
  }

  // Does the current route lead toward the target segment?
  onRoute() {
    const want = new Set(); let s = this.T.seg;
    while (s) { want.add(s); s = this.anat.segs[s].parent; }
    return this.route.every((p) => want.has(p.seg));
  }

  tipPosition() {
    const p = this.tipPiece, s = this.anat.segs[p.seg];
    const ti = Math.min(this.tipIdx(), s.len);
    const i0 = Math.floor(ti), f = ti - i0;
    return lerp(s.pts[i0], s.pts[Math.min(i0 + 1, s.len)], f);
  }

  // Polyline of the wire (centreline + shaped tip) for rendering.
  wirePolyline() {
    const pts = [];
    for (const piece of this.route) {
      const s = this.anat.segs[piece.seg];
      const end = piece.to !== undefined ? piece.to : Math.min(this.tipIdx(), s.len);
      const startI = piece.from;
      for (let i = Math.ceil(startI); i <= Math.floor(end); i++) pts.push(s.pts[i]);
    }
    const tip = this.tipPosition();
    if (!pts.length || len(sub(pts[pts.length - 1], tip)) > 0.05) pts.push(tip);
    // shaped tip deflection inside the lumen
    const p = this.tipPiece, s = this.anat.segs[p.seg];
    const ti = Math.min(this.tipIdx(), s.len);
    const b = this.tipBendDir(p.seg, ti, p.rollOffset);
    const r = s.radius[Math.round(ti)] || 1;
    let off, nBend;
    if (p.seg === 'AO' && this.anat.root.aortaH[Math.round(ti)] < 40) { off = 6.5; nBend = 14; }
    else if (p.seg === 'AO') { off = Math.min(r * 0.5, 5); nBend = 10; }
    else if (p.seg === 'LV') { off = 3; nBend = 8; }
    else { off = Math.min(r * 0.75, 1.6); nBend = 5; }
    const n = pts.length;
    for (let k = 0; k < Math.min(nBend, n - 1); k++) {
      const idx = n - 1 - k, w = 1 - k / nBend;
      pts[idx] = add(pts[idx], mul(b, off * w * w));
    }
    // prolapse loop in the sinus, or curl at the LV apex
    if (this.prolapse > 0.01) {
      const last = pts[pts.length - 1];
      const t = p.seg === 'LV' ? this.anat.segs.LV.fr.T[this.anat.segs.LV.len] : mul(this.anat.root.a, -1);
      const loopR = p.seg === 'LV' ? 9 : 5.5;
      const u = norm(sub(b, mul(t, dot(b, t))));
      const turns = Math.min(1, this.prolapse / 2.5) * 1.6 * Math.PI + 0.3;
      for (let k = 1; k <= 24; k++) {
        const a = (k / 24) * turns;
        pts.push(add(last, add(mul(t, Math.sin(a) * loopR), mul(u, (1 - Math.cos(a)) * loopR))));
      }
    }
    return pts;
  }

  // Catheter polyline: coronary guide (JL4/JR4-like) or AL1 in the root.
  catheterPolyline() {
    const A = this.anat.segs.AO;
    const out = [];
    if (this.mode === 'coronary' && (!A || !this.anat.root)) {
      // loaded tree without an aorta: a straight guide stub backing out of the ostium
      const s = this.anat.segs[this.rootSeg], back = mul(s.fr.T[0], -1);
      for (let k = 60; k >= 0; k -= 3) out.push(add(s.pts[0], mul(back, k)));
      return out;
    }
    if (this.mode === 'coronary') {
      const ost = this.anat.segs[this.rootSeg].pts[0];
      const H = this.anat.root.aortaH, R = this.anat.root;
      let k = Math.round(A.len * 0.5); while (k < A.len && H[k] > 48) k++;
      for (let i = 0; i <= k; i += 2) out.push(A.pts[i]);
      // guide rests on the opposite wall of the root, then turns into the ostium
      const h = dot(sub(ost, R.A0), R.a);
      const toOst = norm(sub(ost, add(R.A0, mul(R.a, h))));
      const opp = add(add(R.A0, mul(R.a, h + 14)), mul(toOst, -9));
      const tail = spline([A.pts[k], opp, add(add(R.A0, mul(R.a, h + 4)), mul(toOst, -2)), ost]);
      for (const p of tail.slice(1)) out.push(p);
      return out;
    }
    // TAVR: AL1 follows the wire to ~18 mm behind the tip
    const wp = this.wirePolyline();
    const stop = Math.max(2, wp.length - 18 - Math.round(this.prolapse * 6) - 14);
    for (let i = 0; i < stop; i++) out.push(wp[i]);
    return out;
  }

  observe() {
    const p = this.tipPiece, s = this.anat.segs[p.seg];
    const ti = Math.min(this.tipIdx(), s.len);
    const frac = ti / Math.max(1, s.len);
    const T = this.T, tS = this.anat.segs[T.seg];
    const tIdx = Math.round(T.frac * tS.len);
    const dist = this.treeDistance([p.seg, Math.round(ti)], [T.seg, tIdx]);
    const onRoute = this.onRoute();
    const reached = p.seg === T.seg && frac >= T.frac - 0.05;
    // next fork ahead
    let fork = null;
    let next = s.len;
    for (const c of s.children) { const ai = this.anat.segs[c].attachIdx; if (ai > ti + 1e-9 && ai < next) next = ai; }
    const opts = p.seg === 'AO' && next === s.len ? [] : this.optionsAt(p.seg, next);
    if (opts.length) {
      const pick = this.choose(p.seg, next, p.rollOffset, opts);
      const want = new Set(); let q = T.seg; while (q) { want.add(q); q = this.anat.segs[q].parent; }
      fork = {
        distance_mm: +(next - ti).toFixed(1),
        options: opts.map((o) => ({
          name: o.kind === 'cont' ? `${this.anat.segs[o.seg].name} (continue)` : this.anat.segs[o.seg].name,
          segment: o.seg, tip_points_here: o === pick,
          ...(this.hints ? { leads_to_target: this.optionLeads(p.seg, next, o, want) } : {}),
        })),
      };
    }
    // screen clock of the tip in the current view
    const b = carmBasis(this.view);
    const bend = this.tipBendDir(p.seg, ti, p.rollOffset);
    const t = s.fr.T[Math.round(ti)];
    const tipDir = norm(add(t, mul(bend, 1.1)));
    const sx = dot(tipDir, b.right), sy = dot(tipDir, b.up);
    const clock = ((Math.round((Math.atan2(sx, sy) * R2D + 360) % 360 / 30) + 11) % 12) + 1;
    const vq = this.mode === 'coronary' ? viewQuality(this.anat, T.seg, this.view, this.iso) : null;
    const o = {
      step: this.stepCount,
      mode: this.mode,
      target: this.target,
      view: viewName(this.view),
      insertion_mm: +this.d.toFixed(1),
      tip: {
        segment: p.seg, location: segLabel(p.seg, frac, this.anat), fraction: +frac.toFixed(3),
        roll_deg: +(((this.roll * R2D) % 360 + 360) % 360).toFixed(0),
        screen_clock: clock,
        position_mm: this.tipPosition().map((x) => +x.toFixed(1)),
      },
      distance_to_target_mm: isFinite(dist) ? +dist.toFixed(1) : null,
      on_route: onRoute,
      reached,
      blocked: this.blocked,
      note: this.blockReason || (reached ? 'target reached' : onRoute ? '' : 'off route: wrong branch'),
      fork_ahead: fork,
    };
    if (vq) o.target_view = { foreshortening_pct: Math.round(vq.foreshortening * 100), overlap_pct: Math.round(vq.overlap * 100) };
    if (this.mode === 'tavr') {
      const R = this.anat.root;
      const aimC = this.aimCusp();
      o.valve = {
        crossed: this.valveCrossed,
        tip_aims_at: aimC,
        prolapse: +this.prolapse.toFixed(2),
        lca_height_mm: +dot(sub(R.ostL, R.A0), R.a).toFixed(1),
        rca_height_mm: +dot(sub(R.ostR, R.A0), R.a).toFixed(1),
        annulus_diameter_mm: 23,
      };
      if (this.hints) {
        // roll change (deg) that would aim the tip at the orifice centre
        const pc = this.tipPiece, fr = this.anat.segs[pc.seg].fr, k = Math.min(Math.round(this.tipIdx()), fr.T.length - 1);
        const oc = this.orifice().center;
        const want = Math.atan2(dot(oc, fr.N2[k]), dot(oc, fr.N1[k]));
        let dpsi = (want - (this.roll + pc.rollOffset)) * R2D; dpsi = ((dpsi % 360) + 540) % 360 - 180;
        o.valve.orifice_offset_deg = Math.round(dpsi);
      }
    }
    return o;
  }

  // Does taking option o at index i of seg lead toward the target?
  optionLeads(seg, i, o, want) {
    if (o.kind === 'child') return want.has(o.seg);
    if (!want.has(seg)) return false;
    if (this.T.seg === seg) return Math.round(this.T.frac * this.anat.segs[seg].len) > i;
    const c = this.anat.segs[seg].children.find((x) => want.has(x));
    return !!c && this.anat.segs[c].attachIdx > i;
  }

  setView(view) { this.view = parseView(view); return viewName(this.view); }

  getRun() {
    const o = this.observe();
    const run = {
      version: SIM_VERSION, anatomy: this.anat.source, mode: this.mode, target: this.target,
      seed: this.seed, view: viewName(this.view), actions: this.actions.slice(),
      outcome: { reached: o.reached, reached_at_step: this.reachedAt, steps: this.stepCount, final_location: o.tip.location, distance_to_target_mm: o.distance_to_target_mm },
    };
    run.fingerprint = fingerprint({ v: run.version, m: run.mode, t: run.target, s: run.seed, a: run.actions, o: run.outcome });
    return run;
  }
}

// Re-run a saved run and check it reproduces. Returns { ok, run, env }.
export function replay(run, uptoStep = Infinity, anat) {
  const env = new WireEnv(anat);
  env.reset({ target: run.target, seed: run.seed, view: run.view });
  const n = Math.min(run.actions.length, uptoStep);
  for (let i = 0; i < n; i++) env.step(run.actions[i]);
  const again = env.getRun();
  return { ok: n === run.actions.length ? again.fingerprint === run.fingerprint : null, env, run: again };
}

// A scripted, readout-driven policy (not AI): spins the wire at forks until the tip
// points down the branch that leads to the target, backs out of wrong branches,
// and probes the valve orifice in TAVR mode. Uses roadmap hints.
export function scriptedPolicy(obs, memo = {}) {
  if (obs.reached) return null;
  if (obs.mode === 'tavr' && !obs.valve.crossed) {
    if (obs.blocked) { memo.back = 1; return [-0.5, 0]; }
    if (memo.back) { memo.back = 0; const o = obs.valve.orifice_offset_deg ?? 30; return [0, Math.sign(o || 1) * 0.5]; } // probe 15 deg at a time
    return [1, 0];
  }
  if (obs.blocked && obs.mode === 'tavr') return null;
  if (!obs.on_route) return [-1, 0];
  const f = obs.fork_ahead;
  if (f && f.distance_mm <= 3.2) {
    const good = f.options.find((o) => o.leads_to_target);
    const pointing = f.options.find((o) => o.tip_points_here);
    if (good && pointing && !good.tip_points_here) {
      memo.spins = (memo.spins || 0) + 1;
      return [0, 0.5];
    }
    memo.spins = 0;
  }
  if (obs.blocked) return null;
  return [1, 0];
}

export function runPolicy(env, policy = scriptedPolicy, maxSteps = 400) {
  const memo = {};
  let obs = env.observe();
  for (let k = 0; k < maxSteps; k++) {
    const a = policy(obs, memo);
    if (!a) break;
    obs = env.step(a);
    if (obs.reached && obs.mode === 'coronary') break;
    if (obs.reached && obs.mode === 'tavr' && obs.blocked) break;
  }
  return env.getRun();
}
