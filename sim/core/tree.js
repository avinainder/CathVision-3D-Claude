// Centreline-tree loader: run the wire lab on any vessel tree (for example one
// extracted from a CT) in place of buildAnatomy(). Format: sim/data/TREE_FORMAT.md.
// Dependency-free; runs in Node and the browser.
import { V, resample, frames, TARGETS, simToLps, lpsToSim } from './sim.js';

export const TREE_FORMAT = 'cathvision-centreline-tree/1';
const { sub, len } = V;

// frame of the file -> sim axes (L, S, A)
const FROM = {
  LPS: lpsToSim,
  RAS: (p) => lpsToSim([-p[0], -p[1], p[2]]),
  LSA: (p) => p.slice(),
};
const TO = {
  LPS: simToLps,
  RAS: (p) => { const q = simToLps(p); return [-q[0], -q[1], q[2]]; },
  LSA: (p) => p.slice(),
};

const arcLengths = (pts) => { const s = [0]; for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + len(sub(pts[i], pts[i - 1]))); return s; };
// value of a per-point array at arc length x
function atArc(S, vals, x) {
  if (x <= 0) return vals[0];
  for (let i = 1; i < S.length; i++) if (S[i] >= x) { const f = (x - S[i - 1]) / Math.max(1e-9, S[i] - S[i - 1]); return vals[i - 1] + (vals[i] - vals[i - 1]) * f; }
  return vals[vals.length - 1];
}

/** Check a tree object; returns a list of problems (empty = valid). */
export function validateTree(json) {
  const errs = [];
  if (!json || typeof json !== 'object') return ['not an object'];
  if (json.format && json.format !== TREE_FORMAT) errs.push(`format should be "${TREE_FORMAT}"`);
  if (json.frame && !FROM[json.frame]) errs.push(`frame must be one of ${Object.keys(FROM).join(', ')}`);
  if (!Array.isArray(json.segments) || !json.segments.length) return [...errs, 'segments must be a non-empty array'];
  const ids = new Set();
  for (const [k, s] of json.segments.entries()) {
    const where = `segments[${k}]${s && s.id ? ` (${s.id})` : ''}`;
    if (!s || typeof s.id !== 'string' || !s.id) { errs.push(`${where}: id required`); continue; }
    if (ids.has(s.id)) errs.push(`${where}: duplicate id`);
    ids.add(s.id);
    if (!Array.isArray(s.pts) || s.pts.length < 2 || !s.pts.every((p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite))) errs.push(`${where}: pts must be >= 2 [x,y,z] points`);
    const r = s.radius;
    if (!(Number.isFinite(r) && r > 0) && !(Array.isArray(r) && r.length === (s.pts || []).length && r.every((x) => Number.isFinite(x) && x > 0))) errs.push(`${where}: radius must be a positive number or one per point`);
    if (s.parent != null && !Number.isInteger(s.attachIdx)) errs.push(`${where}: attachIdx (integer) required with parent`);
  }
  for (const s of json.segments) {
    if (s.parent == null) continue;
    const p = json.segments.find((x) => x.id === s.parent);
    if (!p) errs.push(`${s.id}: parent "${s.parent}" not found`);
    else if (s.attachIdx < 0 || s.attachIdx >= p.pts.length) errs.push(`${s.id}: attachIdx out of range for ${p.id}`);
  }
  // cycles
  for (const s of json.segments) {
    const seen = new Set(); let q = s;
    while (q && q.parent != null) { if (seen.has(q.id)) { errs.push(`${s.id}: parent cycle`); break; } seen.add(q.id); q = json.segments.find((x) => x.id === q.parent); }
  }
  return errs;
}

/**
 * Centreline tree JSON -> anatomy object for WireEnv (same shape as buildAnatomy()).
 * Every segment is resampled to 1 mm; attachIdx is remapped by arc length and the
 * child's first point is snapped onto the parent's centreline.
 */
export function loadTree(json) {
  if (typeof json === 'string') json = JSON.parse(json);
  const errs = validateTree(json);
  if (errs.length) throw new Error('invalid tree: ' + errs.join('; '));
  const conv = FROM[json.frame || 'LPS'];
  const raw = new Map(json.segments.map((s) => [s.id, s]));
  // parents first
  const order = [];
  const visit = (id) => { if (order.includes(id)) return; const s = raw.get(id); if (s.parent != null) visit(s.parent); order.push(id); };
  for (const s of json.segments) visit(s.id);
  const segs = {};
  for (const id of order) {
    const r = raw.get(id);
    const P = r.pts.map(conv);
    const S = arcLengths(P);
    const R = Array.isArray(r.radius) ? r.radius : P.map(() => r.radius);
    const pts = resample(P, 1);
    const s = { id, name: r.name || id, parent: r.parent ?? null, tree: r.tree || null, pts };
    if (s.parent) {
      const p = segs[s.parent];
      const parentArc = arcLengths(raw.get(s.parent).pts.map(conv))[r.attachIdx];
      s.attachIdx = Math.max(0, Math.min(p.pts.length - 1, Math.round(parentArc)));
      s.attachFrac = s.attachIdx / Math.max(1, p.pts.length - 1);
      pts[0] = p.pts[s.attachIdx];
      if (!s.tree) s.tree = p.tree;
    } else if (!s.tree) s.tree = id.toLowerCase();
    s.len = pts.length - 1;
    s.radius = pts.map((_, i) => atArc(S, R, Math.min(i, S[S.length - 1])));
    s.r0 = s.radius[0]; s.r1 = s.radius[s.len];
    s.fr = frames(pts);
    s.children = [];
    segs[id] = s;
  }
  for (const id of order) if (segs[id].parent) segs[segs[id].parent].children.push(id);
  // targets: the file's, else the built-in names that exist here, else one per segment
  let targets = {};
  if (json.targets) for (const [k, t] of Object.entries(json.targets)) targets[k] = { mode: 'coronary', frac: 0.6, ...t };
  else {
    for (const [k, t] of Object.entries(TARGETS)) if (t.mode === 'coronary' && segs[t.seg]) targets[k] = t;
    for (const id of order) if (!Object.values(targets).some((t) => t.seg === id)) targets[id] = { mode: 'coronary', seg: id, frac: 0.6 };
  }
  for (const t of Object.values(targets)) if (!segs[t.seg]) throw new Error(`target segment "${t.seg}" not in tree`);
  return {
    segs, order, targets,
    heart: null, root: null,
    synthetic: json.synthetic !== false,
    source: json.source || 'Centreline tree (loaded)',
    frame: json.frame || 'LPS',
  };
}

/** Anatomy -> tree JSON (coronary segments only; pts in `frame`, default LPS). */
export function exportTree(anat, opts = {}) {
  const frame = opts.frame || 'LPS';
  const to = TO[frame];
  const r2 = (x) => Math.round(x * 100) / 100;
  const segments = anat.order.filter((id) => anat.segs[id].tree !== 'aorta').map((id) => {
    const s = anat.segs[id];
    return {
      id, name: s.name, tree: s.tree, parent: s.parent ?? null, attachIdx: s.parent ? s.attachIdx : null,
      pts: s.pts.map((p) => to(p).map(r2)), radius: s.radius.map(r2),
    };
  });
  return { format: TREE_FORMAT, frame, units: 'mm', synthetic: anat.synthetic !== false, source: opts.source || anat.source, segments, ...(opts.targets ? { targets: opts.targets } : {}) };
}

/**
 * Build a tree JSON from loose tubes ({ name, centerline (LPS), r0, r1 }) such as
 * src/fluoro demoCoronaryTree().vessels: parents are inferred from where each
 * tube starts (nearest point on an earlier tube within `tol` mm).
 */
export function treeFromVessels(vessels, opts = {}) {
  const tol = opts.tol ?? 1.5;
  const dense = (c) => (opts.smooth ? opts.smooth(c) : c);
  const list = vessels.filter((v) => !(opts.skip || []).includes(v.name)).map((v) => ({ v, pts: dense(v.centerline) }));
  const segments = [];
  for (const [k, { v, pts }] of list.entries()) {
    let best = null;
    for (const { v: w, pts: q } of list.slice(0, k)) {
      q.forEach((p, i) => { const d = len(sub(p, pts[0])); if (d < tol && (!best || d < best.d)) best = { d, id: w.name, i }; });
    }
    const n = pts.length;
    const radius = pts.map((_, i) => +(v.r0 + (v.r1 - v.r0) * (i / Math.max(1, n - 1))).toFixed(3));
    segments.push({
      id: v.name, name: v.name, parent: best ? best.id : null, attachIdx: best ? best.i : null,
      pts: pts.map((p) => p.map((x) => Math.round(x * 100) / 100)), radius,
    });
  }
  // label trees from the root segment
  for (const s of segments) {
    let q = s; while (q.parent) q = segments.find((x) => x.id === q.parent);
    s.tree = /^(LM|LAD|LCX|LEFT)/i.test(q.id) ? 'left' : /^RCA|RIGHT/i.test(q.id) ? 'right' : q.id.toLowerCase();
  }
  return { format: TREE_FORMAT, frame: 'LPS', units: 'mm', synthetic: true, source: opts.source || 'Synthetic tree', segments };
}

