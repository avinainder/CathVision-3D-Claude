// Wire-lab fluoro on the shared virtual-fluoro core (src/fluoro/).
//
// Background, once per C-arm view: the core's mesh path. Each vessel tree is a
// closed tube mesh; meshThickness() gives the path length t through the lumen
// per detector pixel; the analytic chest phantom (body, lungs, spine, heart
// shadow) or a CT DRR supplies the rest of the line integral L = ∫μ dl.
// Per step: the wire, its radiopaque tip and the guide catheter are projected
// through the same cone beam and added to L as thin high-attenuation tubes, then
// the core's postProcess() turns L into the monitor image (log window, unsharp
// mask, quantum noise). All CPU, no WebGL needed.
//
// Roadmap: a contrast frame is held for the current C-arm position and laid over
// the live image as a faint vessel map, as cath-lab roadmapping does. Moving the
// C-arm invalidates it.
import { carmBasis, projectPoint } from '../../src/fluoro/geometry.js';
import { chestPhantom } from '../../src/fluoro/phantom.js';
import { meshThickness, lineIntegralImage, postProcess, prepareVolumeScene } from '../../src/fluoro/cpuRender.js';
import { resolveParams } from '../../src/fluoro/render-params.js';
import { fitVolume } from '../../src/fluoro/volume.js';
import { V, frames, simToLps } from './sim.js';

// attenuation used for the devices and calcium (1/mm, on top of what they displace)
export const DEVICE_MU = Object.freeze({ wire: 3.0, wireR: 0.18, tip: 6.0, tipR: 0.22, tipLen: 30, tipLenTavr: 8, cath: 0.45, cathR: 1.0, calcium: 0.06 });
export const AORTA_DILUTION = 0.28; // root-shot iodine level relative to a selective coronary shot
export const FOV_MM = Object.freeze({ coronary: 150, tavr: 190 }); // field across at the isocentre

/** Capped tube with a radius per centreline point (LPS triangle soup, outward winding). */
export function tubeMeshVar(pts, radii, radial = 12, stride = 1) {
  const P = [], R = [];
  for (let i = 0; i < pts.length; i += stride) { P.push(pts[i]); R.push(Array.isArray(radii) ? radii[i] : radii); }
  if ((pts.length - 1) % stride) { P.push(pts[pts.length - 1]); R.push(Array.isArray(radii) ? radii[radii.length - 1] : radii); }
  const n = P.length;
  if (n < 2) return new Float32Array(0);
  const fr = frames(P);
  const rings = P.map((p, i) => {
    const ring = [];
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const d = V.add(V.mul(fr.N1[i], Math.cos(a)), V.mul(fr.N2[i], Math.sin(a)));
      ring.push(V.add(p, V.mul(d, R[i])));
    }
    return ring;
  });
  const out = new Float32Array(((n - 1) * radial * 2 + radial * 2) * 9);
  let o = 0;
  const push = (a, b, c) => { out.set(a, o); out.set(b, o + 3); out.set(c, o + 6); o += 9; };
  // (N1, N2, T) is right-handed, so (ring j, ring j+1, next ring j) faces outward
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < radial; j++) {
    const jn = (j + 1) % radial;
    const A = rings[i][j], B = rings[i][jn], C = rings[i + 1][j], D = rings[i + 1][jn];
    push(A, B, C); push(B, D, C);
  }
  for (let j = 0; j < radial; j++) {
    const jn = (j + 1) % radial;
    push(P[0], rings[0][jn], rings[0][j]);
    push(P[n - 1], rings[n - 1][j], rings[n - 1][jn]);
  }
  return out;
}

const concat = (list) => { const n = list.reduce((s, m) => s + m.length, 0); const out = new Float32Array(n); let o = 0; for (const m of list) { out.set(m, o); o += m.length; } return out; };

/** Lumen meshes per tree (LPS), plus valve calcium for the aortic root. */
export function anatomyMeshes(anat) {
  const byTree = {};
  for (const id of anat.order) {
    const s = anat.segs[id];
    if (id === 'LV') continue;
    const pts = s.pts.map(simToLps);
    const ao = s.tree === 'aorta';
    (byTree[s.tree] ||= []).push(tubeMeshVar(pts, s.radius, ao ? 28 : 12, ao ? 2 : 1));
  }
  const meshes = {};
  for (const [k, list] of Object.entries(byTree)) meshes[k] = concat(list);
  if (anat.root && anat.segs.AO) { // ascending aorta and root: where coronary injections reflux
    const A = anat.segs.AO, i0 = anat.root.ascIdx;
    meshes.aortaRoot = tubeMeshVar(A.pts.slice(i0).map(simToLps), A.radius.slice(i0), 28, 2);
  }
  if (anat.root) {
    const R = anat.root, calc = [];
    for (let k = 0; k < 18; k++) {
      const psi = k * 20 + 7 * Math.sin(k * 3.1);
      const c = V.add(V.add(R.A0, V.mul(R.a, 2 + 3 * Math.abs(Math.sin(k)))), V.mul(R.cuspDir(psi), 7 + 3 * Math.cos(k * 1.7)));
      calc.push(tubeMeshVar([c, V.add(c, V.mul(R.a, 2.5))].map(simToLps), 1.3, 8));
    }
    meshes.calcium = concat(calc);
  }
  return meshes;
}

/** Core render parameters for the env's current view. */
export function viewParams(env, opts = {}) {
  const size = opts.size || 384;
  const fov = opts.fov || FOV_MM[env.mode] || 150;
  const g = resolveParams({});
  return resolveParams({
    alpha: env.view.primary, beta: env.view.secondary,
    iso: simToLps(env.iso), width: size, height: size,
    detectorSize: fov * g.sid / g.sod, // fov mm at the isocentre fills the detector
    noise: opts.noise ?? g.noise, seed: opts.seed ?? 1,
  });
}

function heartCenterLps(anat) {
  if (anat.heart) return simToLps(anat.heart.O);
  let c = [0, 0, 0], n = 0;
  for (const id of anat.order) for (const p of anat.segs[id].pts) { c = V.add(c, p); n++; }
  return simToLps(V.mul(c, 1 / n));
}

/**
 * Rasterise polylines (sim frame) as thin tubes through the cone beam:
 * adds μ·chord to L (max over segments of one polyline, so joints do not double).
 */
export function addPolylineToL(L, b, pts, radiusMm, mu) {
  if (pts.length < 2) return;
  const W = b.width, H = b.height;
  const th = new Map();
  const P = pts.map((p) => projectPoint(b, simToLps(p)));
  const pxPerMmDet = W / b.detW;
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], c = P[i];
    if (a.depth <= 0 || c.depth <= 0) continue;
    const mag = b.sid / ((a.depth + c.depth) / 2);
    const rPx = radiusMm * mag * pxPerMmDet; // tube radius in pixels at its depth
    const rr = Math.max(rPx, 0.75);          // draw at least ~1.5 px wide, keep ∫ by scaling
    const keep = rPx / rr;
    const x0 = Math.max(0, Math.floor(Math.min(a.px, c.px) - rr - 1)), x1 = Math.min(W - 1, Math.ceil(Math.max(a.px, c.px) + rr + 1));
    const y0 = Math.max(0, Math.floor(Math.min(a.py, c.py) - rr - 1)), y1 = Math.min(H - 1, Math.ceil(Math.max(a.py, c.py) + rr + 1));
    const dx = c.px - a.px, dy = c.py - a.py, L2 = dx * dx + dy * dy || 1e-9;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      let t = ((x + 0.5 - a.px) * dx + (y + 0.5 - a.py) * dy) / L2; t = Math.max(0, Math.min(1, t));
      const ex = a.px + t * dx - x - 0.5, ey = a.py + t * dy - y - 0.5, d2 = ex * ex + ey * ey;
      if (d2 >= rr * rr) continue;
      const chordMm = (2 * Math.sqrt(rr * rr - d2) * keep) / (mag * pxPerMmDet);
      const k = x + y * W;
      if (!(th.get(k) >= chordMm)) th.set(k, chordMm);
    }
  }
  for (const [k, t] of th) L[k] += mu * t;
}

/** Display grey (0..1) of the RGBA red channel. */
const toGray = (rgba) => { const g = new Float32Array(rgba.length / 4); for (let i = 0; i < g.length; i++) g[i] = rgba[i * 4] / 255; return g; };

/**
 * Hold a roadmap: the vessel map of a full-contrast frame (contrast frame minus
 * the same frame without contrast, no noise) for this exact C-arm view.
 */
export function makeRoadmap(fluoro, env, opts = {}) {
  const a = fluoro.frame(env, { ...opts, contrast: 1, hint: 0, devices: false, noise: 0 });
  const b = fluoro.frame(env, { ...opts, contrast: 0, hint: 0, devices: false, noise: 0 });
  const ga = toGray(a.rgba), gb = toGray(b.rgba);
  const delta = new Float32Array(ga.length);
  for (let i = 0; i < ga.length; i++) delta[i] = Math.max(0, gb[i] - ga[i]);
  return { key: a.key, size: a.size, delta, view: { ...env.view }, target: env.target };
}

/** Darken the live frame by strength × held vessel map (in place). Returns false if the view no longer matches. */
export function applyRoadmap(frame, roadmap, strength = 0.45) {
  if (!roadmap || roadmap.key !== frame.key || roadmap.size !== frame.size) return false;
  const d = frame.rgba, m = roadmap.delta;
  for (let i = 0; i < m.length; i++) {
    if (m[i] <= 0) continue;
    const v = Math.max(0, d[i * 4] - strength * m[i] * 255);
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v;
  }
  return true;
}

export class LabFluoro {
  constructor(anat, opts = {}) {
    this.anat = anat;
    this.size = opts.size || 384;
    this.meshes = anatomyMeshes(anat);
    this.heart = heartCenterLps(anat);
    this.ct = null; this.ctId = 0;
    this.bg = null;
    this.stats = { backgrounds: 0, lastBackgroundMs: 0 };
  }

  /** Use a CT volume (core volume object, LPS) for the background DRR; null to go back to the phantom. */
  setCT(vol, opts = {}) {
    this.ct = vol ? prepareVolumeScene(fitVolume(vol, opts.maxVoxels || 8e6), null) : null;
    this.ctId++; this.bg = null;
  }

  key(p) { return [p.alpha, p.beta, p.iso.map((x) => x.toFixed(2)).join(','), p.width, p.detectorSize.toFixed(2), this.ctId].join('|'); }

  /** Line-integral layers for the current view (cached until the C-arm, size or CT changes). */
  background(env, opts = {}) {
    const p = viewParams(env, { size: opts.size || this.size, fov: opts.fov });
    const key = this.key(p);
    if (this.bg && this.bg.key === key) return this.bg;
    const t0 = Date.now();
    const b = carmBasis(p);
    // body / CT: the core's line integral with no lumen (scene without mesh = phantom only)
    let body;
    if (this.ct) body = lineIntegralImage(this.ct, { ...p, body: true }).L;
    else body = lineIntegralImage({ mesh: new Float32Array(0), heartCenter: this.heart }, { ...p, body: true }).L;
    if (this.meshes.calcium) { const t = meshThickness(this.meshes.calcium, b); for (let i = 0; i < body.length; i++) body[i] += DEVICE_MU.calcium * t[i]; }
    const trees = {};
    for (const [k, m] of Object.entries(this.meshes)) if (k !== 'calcium') trees[k] = meshThickness(m, b);
    this.bg = { key, params: p, basis: b, body, trees };
    this.stats.backgrounds++; this.stats.lastBackgroundMs = Date.now() - t0;
    return this.bg;
  }

  /**
   * Iodine level per layer. Coronary shot: the engaged tree fills and a little
   * refluxes into the aortic root. Root shot (TAVR): contrast mixes with aortic
   * flow (diluted), and fills both coronary trees from the sinuses.
   */
  levels(env, contrast, hint = 0) {
    const tavr = env.mode === 'tavr';
    const own = tavr ? 'aorta' : this.anat.segs[env.rootSeg].tree;
    const out = {};
    for (const k of Object.keys(this.meshes)) {
      if (k === 'calcium') continue;
      let c;
      if (k === 'aortaRoot') c = tavr ? 0 : 0.12 * contrast;
      else if (k === 'aorta') c = tavr ? AORTA_DILUTION * contrast : 0;
      else c = k === own ? contrast : tavr ? 0.4 * contrast : 0;
      if (k !== 'aortaRoot') c = Math.max(c, hint * (k === own ? 1 : 0.5) * (k === 'aorta' ? AORTA_DILUTION : 1));
      out[k] = c;
    }
    return out;
  }

  /**
   * One monitor frame. opts: { contrast 0..1, hint 0..1 (faint drawn vessels), devices = true,
   * noise, seed, size, fov } → { rgba, L, size, key, params }.
   */
  frame(env, opts = {}) {
    const bg = this.background(env, opts);
    const p = { ...bg.params, noise: opts.noise ?? bg.params.noise, seed: opts.seed ?? env.stepCount + 1 };
    const L = Float32Array.from(bg.body);
    const dmu = p.iodineMu - p.muWater;
    const lv = this.levels(env, opts.contrast || 0, opts.hint || 0);
    for (const [k, t] of Object.entries(bg.trees)) {
      const c = lv[k] * dmu;
      if (c > 0) for (let i = 0; i < L.length; i++) L[i] += c * t[i];
    }
    if (opts.devices !== false) {
      addPolylineToL(L, bg.basis, env.catheterPolyline(), DEVICE_MU.cathR, DEVICE_MU.cath);
      const w = env.wirePolyline();
      addPolylineToL(L, bg.basis, w, DEVICE_MU.wireR, DEVICE_MU.wire);
      const n = Math.min(w.length, env.mode === 'tavr' ? DEVICE_MU.tipLenTavr : DEVICE_MU.tipLen);
      addPolylineToL(L, bg.basis, w.slice(w.length - n), DEVICE_MU.tipR, DEVICE_MU.tip);
    }
    const rgba = postProcess(L, p.width, p.height, p);
    // key: C-arm view + size + CT + which tree is engaged (what a held roadmap must match)
    const own = env.mode === 'tavr' ? 'aorta' : this.anat.segs[env.rootSeg].tree;
    return { rgba, L, size: p.width, key: `${bg.key}|${own}`, params: p };
  }
}
