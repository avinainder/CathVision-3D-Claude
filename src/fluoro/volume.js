// CT volume container and helpers. Dependency-free ES module.
//
// A volume is a plain object:
//   { dims:[nx,ny,nz], spacing:[sx,sy,sz], origin:[x,y,z],
//     direction:[9]  (row-major 3×3; COLUMNS are the i, j, k axes in LPS),
//     data: TypedArray (x fastest), unit?: 'HU' }
// World (LPS mm) = origin + direction · (spacing ⊙ index).

import { MU_WATER } from './phantom.js';

export const IDENTITY3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function makeVolume(dims, spacing, origin, direction = IDENTITY3, data) {
  const n = dims[0] * dims[1] * dims[2];
  return { dims: dims.slice(), spacing: spacing.slice(), origin: origin.slice(), direction: direction.slice(), data: data || new Int16Array(n), unit: 'HU' };
}

function inv3(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) throw new Error('singular direction matrix');
  const s = 1 / det;
  return [A * s, -(b * i - c * h) * s, (b * f - c * e) * s,
    B * s, (a * i - c * g) * s, -(a * f - c * d) * s,
    C * s, -(a * h - b * g) * s, (a * e - b * d) * s];
}

/** Row-major 3×4 affine maps: index→world and world→index. */
export function volumeAffine(vol) {
  const D = vol.direction, s = vol.spacing, o = vol.origin;
  const M = [D[0] * s[0], D[1] * s[1], D[2] * s[2], D[3] * s[0], D[4] * s[1], D[5] * s[2], D[6] * s[0], D[7] * s[1], D[8] * s[2]];
  const Mi = inv3(M);
  const t = [-(Mi[0] * o[0] + Mi[1] * o[1] + Mi[2] * o[2]), -(Mi[3] * o[0] + Mi[4] * o[1] + Mi[5] * o[2]), -(Mi[6] * o[0] + Mi[7] * o[1] + Mi[8] * o[2])];
  return {
    i2w: [M[0], M[1], M[2], o[0], M[3], M[4], M[5], o[1], M[6], M[7], M[8], o[2]],
    w2i: [Mi[0], Mi[1], Mi[2], t[0], Mi[3], Mi[4], Mi[5], t[1], Mi[6], Mi[7], Mi[8], t[2]],
  };
}
export const applyAffine = (A, p) => [
  A[0] * p[0] + A[1] * p[1] + A[2] * p[2] + A[3],
  A[4] * p[0] + A[5] * p[1] + A[6] * p[2] + A[7],
  A[8] * p[0] + A[9] * p[1] + A[10] * p[2] + A[11],
];

/**
 * World (LPS) → normalised texture coords, as a column-major mat4 for WebGL
 * (tex = (index + 0.5) / dims).
 */
export function worldToTexMat4(vol) {
  const { w2i } = volumeAffine(vol);
  const [nx, ny, nz] = vol.dims;
  const r = [1 / nx, 1 / ny, 1 / nz];
  const m = new Float32Array(16);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 4; col++) {
      let v = w2i[row * 4 + col] * r[row];
      if (col === 3) v += 0.5 * r[row];
      m[col * 4 + row] = v;
    }
  }
  m[15] = 1;
  return m;
}

/** World-space corners and centre of the voxel-centre box. */
export function volumeBounds(vol) {
  const { i2w } = volumeAffine(vol);
  const [nx, ny, nz] = vol.dims;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const i of [-0.5, nx - 0.5]) for (const j of [-0.5, ny - 0.5]) for (const k of [-0.5, nz - 0.5]) {
    const p = applyAffine(i2w, [i, j, k]);
    for (let a = 0; a < 3; a++) { min[a] = Math.min(min[a], p[a]); max[a] = Math.max(max[a], p[a]); }
  }
  return { min, max, center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2] };
}

/** Trilinear sample at continuous index (i,j,k); outside → `outside`. */
export function sampleTrilinear(vol, i, j, k, outside = -1024) {
  const [nx, ny, nz] = vol.dims;
  if (i < -0.5 || j < -0.5 || k < -0.5 || i > nx - 0.5 || j > ny - 0.5 || k > nz - 0.5) return outside;
  i = Math.min(Math.max(i, 0), nx - 1); j = Math.min(Math.max(j, 0), ny - 1); k = Math.min(Math.max(k, 0), nz - 1);
  const i0 = Math.min(Math.floor(i), nx - 2 < 0 ? 0 : nx - 2), j0 = Math.min(Math.floor(j), ny - 2 < 0 ? 0 : ny - 2), k0 = Math.min(Math.floor(k), nz - 2 < 0 ? 0 : nz - 2);
  const fi = nx > 1 ? i - i0 : 0, fj = ny > 1 ? j - j0 : 0, fk = nz > 1 ? k - k0 : 0;
  const i1 = Math.min(i0 + 1, nx - 1), j1 = Math.min(j0 + 1, ny - 1), k1 = Math.min(k0 + 1, nz - 1);
  const d = vol.data, sx = nx, sxy = nx * ny;
  const v = (a, b, c) => d[a + b * sx + c * sxy];
  const c00 = v(i0, j0, k0) * (1 - fi) + v(i1, j0, k0) * fi;
  const c10 = v(i0, j1, k0) * (1 - fi) + v(i1, j1, k0) * fi;
  const c01 = v(i0, j0, k1) * (1 - fi) + v(i1, j0, k1) * fi;
  const c11 = v(i0, j1, k1) * (1 - fi) + v(i1, j1, k1) * fi;
  return (c00 * (1 - fj) + c10 * fj) * (1 - fk) + (c01 * (1 - fj) + c11 * fj) * fk;
}

/** Default virtual-contrast model. */
export const DEFAULT_CONTRAST = Object.freeze({
  muWater: MU_WATER,
  iodineMu: 0.35,      // 1/mm inside the lumen (slider)
  clampLo: 150,        // HU: contrast-enhanced blood in chambers/aorta …
  clampHi: 650,        // … between these is clamped to soft tissue
  softTissueHU: 40,
  paddingHU: -1500,    // below this = outside the reconstruction FOV
});

/** HU → μ (1/mm), linear, water ≈ 0.019, air 0, with blood clamp (calcium kept). */
export function huToMu(hu, c = DEFAULT_CONTRAST) {
  if (hu > c.clampLo && hu < c.clampHi) hu = c.softTissueHU;
  return Math.max(0, c.muWater * (1 + hu / 1000));
}

/** Box-average downsample by integer factors. */
export function downsampleVolume(vol, fx, fy = fx, fz = 1) {
  const [nx, ny, nz] = vol.dims;
  const mx = Math.floor(nx / fx), my = Math.floor(ny / fy), mz = Math.floor(nz / fz);
  const out = new (vol.data.constructor)(mx * my * mz);
  const inv = 1 / (fx * fy * fz);
  for (let k = 0; k < mz; k++) for (let j = 0; j < my; j++) for (let i = 0; i < mx; i++) {
    let s = 0;
    for (let c = 0; c < fz; c++) for (let b = 0; b < fy; b++) {
      const base = (i * fx) + (j * fy + b) * nx + (k * fz + c) * nx * ny;
      for (let a = 0; a < fx; a++) s += vol.data[base + a];
    }
    out[i + j * mx + k * mx * my] = s * inv;
  }
  const D = vol.direction;
  // new voxel (0,0,0) centre sits at old index ((f-1)/2)
  const off = [(fx - 1) / 2 * vol.spacing[0], (fy - 1) / 2 * vol.spacing[1], (fz - 1) / 2 * vol.spacing[2]];
  const origin = [0, 1, 2].map((r) => vol.origin[r] + D[r * 3] * off[0] + D[r * 3 + 1] * off[1] + D[r * 3 + 2] * off[2]);
  return { ...vol, dims: [mx, my, mz], spacing: [vol.spacing[0] * fx, vol.spacing[1] * fy, vol.spacing[2] * fz], origin, data: out };
}

/** Pick integer in-plane/through-plane factors so voxel count ≤ maxVoxels. */
export function fitVolume(vol, maxVoxels = 48e6) {
  let f = 1, fz = 1;
  const n = () => Math.floor(vol.dims[0] / f) * Math.floor(vol.dims[1] / f) * Math.floor(vol.dims[2] / fz);
  while (n() > maxVoxels) { if (f <= fz) f++; else fz++; }
  return f === 1 && fz === 1 ? vol : downsampleVolume(vol, f, f, fz);
}

/**
 * Rough body ellipse (LPS x/y centre and radii) from the middle axial slice,
 * used to continue a synthetic body outside the CT field of view.
 */
export function estimateBody(vol, threshold = -400) {
  const [nx, ny, nz] = vol.dims;
  const k = Math.floor(nz / 2);
  const { i2w } = volumeAffine(vol);
  let n = 0, sx = 0, sy = 0, minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
  for (let j = 0; j < ny; j += 2) for (let i = 0; i < nx; i += 2) {
    if (vol.data[i + j * nx + k * nx * ny] > threshold) {
      const p = applyAffine(i2w, [i, j, k]);
      n++; sx += p[0]; sy += p[1];
      minx = Math.min(minx, p[0]); maxx = Math.max(maxx, p[0]);
      miny = Math.min(miny, p[1]); maxy = Math.max(maxy, p[1]);
    }
  }
  if (!n) return null;
  return { center: [(minx + maxx) / 2, (miny + maxy) / 2], radii: [Math.max(40, (maxx - minx) / 2), Math.max(40, (maxy - miny) / 2)] };
}

/** Convert numbers to IEEE half floats (for R16F textures). */
export function toHalfFloat(src, scale = 1) {
  const out = new Uint16Array(src.length);
  const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
  for (let i = 0; i < src.length; i++) {
    f32[0] = src[i] * scale;
    const x = u32[0];
    const sign = (x >>> 16) & 0x8000;
    let e = ((x >>> 23) & 0xff) - 127 + 15;
    let m = x & 0x7fffff;
    if (e <= 0) { out[i] = sign; continue; }
    if (e >= 31) { out[i] = sign | 0x7bff; continue; }
    m += 0x1000; // round
    if (m & 0x800000) { m = 0; e++; if (e >= 31) { out[i] = sign | 0x7bff; continue; } }
    out[i] = sign | (e << 10) | (m >>> 13);
  }
  return out;
}
