// CPU reference renderer: identical physics to the WebGL2 path, used as the
// fallback (inside a worker, 256×256) and by the node tests. Dependency-free.

import { carmBasis, pixelRay } from './geometry.js';
import { chestPhantom, phantomLineIntegral, phantomMuAt } from './phantom.js';
import { volumeAffine, applyAffine, sampleTrilinear, huToMu, estimateBody } from './volume.js';
import { resolveParams, windowLevel } from './render-params.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Per-pixel path length (mm) through a closed mesh: Σ(back-face distance) −
 * Σ(front-face distance) along each source→pixel ray, i.e. what the GPU does
 * with additive blending. Rows are top-to-bottom (canvas order).
 */
export function meshThickness(tris, b) {
  const W = b.width, H = b.height;
  const out = new Float32Array(W * H);
  const S = b.source;
  const proj = (p) => {
    const r = sub(p, S);
    const z = dot(r, b.d), k = b.sid / z;
    return [(dot(r, b.u) * k / b.detW + 0.5) * W, (0.5 - dot(r, b.v) * k / b.detH) * H, z];
  };
  for (let t = 0; t < tris.length; t += 9) {
    const A = [tris[t], tris[t + 1], tris[t + 2]], B = [tris[t + 3], tris[t + 4], tris[t + 5]], C = [tris[t + 6], tris[t + 7], tris[t + 8]];
    const n = cross(sub(B, A), sub(C, A));
    const pa = proj(A), pb = proj(B), pc = proj(C);
    if (pa[2] <= 0 || pb[2] <= 0 || pc[2] <= 0) continue;
    const area = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0]);
    if (area === 0) continue;
    const x0 = Math.max(0, Math.floor(Math.min(pa[0], pb[0], pc[0]))), x1 = Math.min(W - 1, Math.ceil(Math.max(pa[0], pb[0], pc[0])));
    const y0 = Math.max(0, Math.floor(Math.min(pa[1], pb[1], pc[1]))), y1 = Math.min(H - 1, Math.ceil(Math.max(pa[1], pb[1], pc[1])));
    const nA = dot(n, sub(A, S));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      const w0 = ((pb[0] - px) * (pc[1] - py) - (pb[1] - py) * (pc[0] - px)) / area;
      const w1 = ((pc[0] - px) * (pa[1] - py) - (pc[1] - py) * (pa[0] - px)) / area;
      const w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const ray = pixelRay(b, px, py);
      const dn = dot(n, ray.dir);
      if (dn === 0) continue;
      const dist = nA / dn; // distance from source to the triangle along the ray
      out[x + y * W] += dn > 0 ? dist : -dist; // leaving (+) / entering (−)
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = Math.abs(out[i]);
  return out;
}

// intersect ray with index-space box [-0.5, n-0.5]^3 → [t0,t1] in mm
function boxInterval(w2i, dims, o, d) {
  const oi = applyAffine(w2i, o);
  const di = [w2i[0] * d[0] + w2i[1] * d[1] + w2i[2] * d[2], w2i[4] * d[0] + w2i[5] * d[1] + w2i[6] * d[2], w2i[8] * d[0] + w2i[9] * d[1] + w2i[10] * d[2]];
  let t0 = -Infinity, t1 = Infinity;
  for (let a = 0; a < 3; a++) {
    const lo = -0.5, hi = dims[a] - 0.5;
    if (Math.abs(di[a]) < 1e-12) { if (oi[a] < lo || oi[a] > hi) return [1, 0, oi, di]; continue; }
    let ta = (lo - oi[a]) / di[a], tb = (hi - oi[a]) / di[a];
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
  }
  return [t0, t1, oi, di];
}

/** Prepare a CT scene (shared by GPU + CPU): affines, steps, body phantom. */
export function prepareVolumeScene(vol, mask) {
  const A = volumeAffine(vol);
  const body = estimateBody(vol);
  return {
    vol, mask,
    w2i: A.w2i,
    maskW2i: mask ? volumeAffine(mask).w2i : null,
    phantom: chestPhantom([0, 0, 0], { mode: 'body', body: body || undefined }),
    step: 0.7 * Math.min(...vol.spacing),
    maskStep: mask ? 0.5 * Math.min(...mask.spacing) : 0,
  };
}

/** Line integral image (Float32, rows top→bottom) for the current params. */
export function lineIntegralImage(scene, params) {
  const p = resolveParams(params);
  const b = carmBasis(p);
  const W = b.width, H = b.height;
  const L = new Float32Array(W * H);
  let thick = null, ph = null;
  if (scene.mesh) {
    thick = meshThickness(scene.mesh, b);
    ph = p.body ? chestPhantom(scene.heartCenter || p.iso) : null;
  } else if (scene.vol) {
    ph = p.body ? scene.phantom : null;
  } else if (p.body) {
    ph = chestPhantom(p.iso);
  }
  const step = p.stepMM || scene.step, mstep = p.maskStepMM || scene.maskStep;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const ray = pixelRay(b, x + 0.5, y + 0.5);
    let sum = 0;
    if (scene.vol) {
      const v = scene.vol;
      const [t0, t1, oi, di] = boxInterval(scene.w2i, v.dims, ray.origin, ray.dir);
      if (ph) sum += phantomLineIntegral(ph, ray.origin, ray.dir, ray.length, t1 > t0 ? [t0, t1] : undefined);
      if (t1 > t0) {
        for (let t = t0 + step * 0.5; t < t1; t += step) {
          const hu = sampleTrilinear(v, oi[0] + di[0] * t, oi[1] + di[1] * t, oi[2] + di[2] * t);
          if (hu < p.paddingHU) { if (ph) sum += phantomMuAt(ph, [ray.origin[0] + ray.dir[0] * t, ray.origin[1] + ray.dir[1] * t, ray.origin[2] + ray.dir[2] * t]) * step; }
          else sum += huToMu(hu, p) * step;
        }
      }
      if (scene.mask) {
        const m = scene.mask;
        const [m0, m1, mo, md] = boxInterval(scene.maskW2i, m.dims, ray.origin, ray.dir);
        if (m1 > m0) {
          for (let t = m0 + mstep * 0.5; t < m1; t += mstep) {
            const f = sampleTrilinear(m, mo[0] + md[0] * t, mo[1] + md[1] * t, mo[2] + md[2] * t, 0) / 255;
            if (f <= 0) continue;
            const pt = [ray.origin[0] + ray.dir[0] * t, ray.origin[1] + ray.dir[1] * t, ray.origin[2] + ray.dir[2] * t];
            const ii = applyAffine(scene.w2i, pt);
            const hu = sampleTrilinear(v, ii[0], ii[1], ii[2]);
            const muCT = hu < p.paddingHU ? 0 : huToMu(hu, p);
            sum += f * (p.iodineMu - muCT) * mstep;
          }
        }
      }
    } else if (ph) {
      sum += phantomLineIntegral(ph, ray.origin, ray.dir, ray.length);
    }
    if (thick) sum += (p.iodineMu - p.muWater) * thick[x + y * W];
    L[x + y * W] = sum;
  }
  return { L, thickness: thick, basis: b };
}

// small deterministic hash noise in [-1, 1]
function hashNoise(x, y, seed) {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return ((h & 0xffff) / 0xffff) * 2 - 1;
}

/** Display post-process: unsharp mask on L, log window, quantum noise → RGBA bytes. */
export function postProcess(L, W, H, params) {
  const p = resolveParams(params);
  const out = new Uint8ClampedArray(W * H * 4);
  const at = (x, y) => L[Math.min(W - 1, Math.max(0, x)) + Math.min(H - 1, Math.max(0, y)) * W];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const c = at(x, y);
    const blur = (at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1) + at(x - 1, y - 1) + at(x + 1, y + 1) + at(x - 1, y + 1) + at(x + 1, y - 1)) / 8;
    const Ls = c + p.sharpen * (c - blur);
    let g = windowLevel(Ls, p);
    const n = (hashNoise(x, y, p.seed) + hashNoise(x + 7, y + 3, p.seed + 1)) * 0.5;
    g += p.noise * Math.sqrt(Math.max(g, 0.02)) * n * 1.7;
    const v = Math.round(Math.min(1, Math.max(0, g)) * 255);
    const o = (x + y * W) * 4;
    out[o] = v; out[o + 1] = v; out[o + 2] = v; out[o + 3] = 255;
  }
  return out;
}

/** One-shot CPU render → { rgba, L, width, height }. scene: { mesh?, heartCenter? } or prepareVolumeScene(). */
export function renderCPU(scene, params) {
  const { L, basis } = lineIntegralImage(scene, params);
  const rgba = postProcess(L, basis.width, basis.height, params);
  return { rgba, L, width: basis.width, height: basis.height };
}
