// Voxelise a closed triangle mesh (LPS mm) into a lumen mask on a CT grid.
// Scan-line winding-number fill along the grid's i axis with 2×2 sub-rows in
// (j,k) and exact fractional coverage along i, so the mask is anti-aliased
// (0..255). Unions of overlapping, consistently wound shells (e.g. a branching
// tree built from separate tubes) fill correctly. Dependency-free ES module.

import { volumeAffine, applyAffine } from './volume.js';

/**
 * @param {Float32Array} tris triangle soup, LPS mm
 * @param {object} grid a volume (only dims/spacing/origin/direction are used)
 * @param {object} [opts] { margin = 2 voxels, sub = 2 }
 * @returns mask volume on a sub-box of the grid (same spacing/direction),
 *   data Uint8Array 0..255, plus `offset` = [i0,j0,k0] of the sub-box in the grid.
 */
export function voxelizeMesh(tris, grid, opts = {}) {
  const margin = opts.margin ?? 2;
  const sub = opts.sub ?? 2;
  const { w2i, i2w } = volumeAffine(grid);
  const nT = tris.length / 9;
  const P = new Float64Array(tris.length);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < tris.length; v += 3) {
    const p = applyAffine(w2i, [tris[v], tris[v + 1], tris[v + 2]]);
    for (let a = 0; a < 3; a++) { P[v + a] = p[a]; lo[a] = Math.min(lo[a], p[a]); hi[a] = Math.max(hi[a], p[a]); }
  }
  const i0 = Math.max(0, Math.floor(lo[0]) - margin), i1 = Math.min(grid.dims[0] - 1, Math.ceil(hi[0]) + margin);
  const j0 = Math.max(0, Math.floor(lo[1]) - margin), j1 = Math.min(grid.dims[1] - 1, Math.ceil(hi[1]) + margin);
  const k0 = Math.max(0, Math.floor(lo[2]) - margin), k1 = Math.min(grid.dims[2] - 1, Math.ceil(hi[2]) + margin);
  if (i1 < i0 || j1 < j0 || k1 < k0) return null;
  const mx = i1 - i0 + 1, my = j1 - j0 + 1, mz = k1 - k0 + 1;

  // Bin triangles by the (j,k) voxel cells their projection touches.
  const bins = new Array(my * mz);
  for (let t = 0; t < nT; t++) {
    const b = t * 9;
    const ja = Math.min(P[b + 1], P[b + 4], P[b + 7]), jb = Math.max(P[b + 1], P[b + 4], P[b + 7]);
    const ka = Math.min(P[b + 2], P[b + 5], P[b + 8]), kb = Math.max(P[b + 2], P[b + 5], P[b + 8]);
    const ca = Math.max(j0, Math.floor(ja + 0.5)), cb = Math.min(j1, Math.floor(jb + 0.5));
    const da = Math.max(k0, Math.floor(ka + 0.5)), db = Math.min(k1, Math.floor(kb + 0.5));
    for (let k = da; k <= db; k++) for (let j = ca; j <= cb; j++) {
      const idx = (j - j0) + (k - k0) * my;
      (bins[idx] || (bins[idx] = [])).push(t);
    }
  }

  const acc = new Float32Array(mx * my * mz);
  const w = 1 / (sub * sub);
  const hits = [];
  for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) {
    const list = bins[(j - j0) + (k - k0) * my];
    if (!list) continue;
    for (let sk = 0; sk < sub; sk++) for (let sj = 0; sj < sub; sj++) {
      // irrational-ish offsets avoid hitting shared edges exactly
      const y = j - 0.5 + (sj + 0.5) / sub + 1.3e-4, z = k - 0.5 + (sk + 0.5) / sub + 2.7e-4;
      hits.length = 0;
      for (const t of list) {
        const b = t * 9;
        const ay = P[b + 1], az = P[b + 2], by = P[b + 4], bz = P[b + 5], cy = P[b + 7], cz = P[b + 8];
        const d = (by - ay) * (cz - az) - (bz - az) * (cy - ay); // signed area in (y,z)
        if (d === 0) continue;
        const w0 = ((by - y) * (cz - z) - (bz - z) * (cy - y)) / d;
        const w1 = ((cy - y) * (az - z) - (cz - z) * (ay - y)) / d;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const x = w0 * P[b] + w1 * P[b + 3] + w2 * P[b + 6];
        // normal x-component sign = sign(d): >0 → facing +i → leaving the solid
        hits.push(x, d > 0 ? -1 : 1);
      }
      if (hits.length < 4) continue;
      const order = [];
      for (let h = 0; h < hits.length; h += 2) order.push(h);
      order.sort((a, b) => hits[a] - hits[b]);
      let wind = 0;
      for (let q = 0; q < order.length - 1; q++) {
        wind += hits[order[q] + 1];
        if (wind === 0) continue;
        const xa = hits[order[q]], xb = hits[order[q + 1]];
        // fractional coverage of voxels [i-0.5, i+0.5]
        const ia = Math.max(i0, Math.floor(xa + 0.5)), ib = Math.min(i1, Math.floor(xb + 0.5));
        for (let i = ia; i <= ib; i++) {
          const cov = Math.min(xb, i + 0.5) - Math.max(xa, i - 0.5);
          if (cov > 0) acc[(i - i0) + (j - j0) * mx + (k - k0) * mx * my] += cov * w;
        }
      }
    }
  }
  const data = new Uint8Array(acc.length);
  for (let n = 0; n < acc.length; n++) data[n] = Math.min(255, Math.round(acc[n] * 255));
  const origin = applyAffine(i2w, [i0, j0, k0]);
  return { dims: [mx, my, mz], spacing: grid.spacing.slice(), origin, direction: grid.direction.slice(), data, offset: [i0, j0, k0], unit: 'mask' };
}

/** Count of filled voxel-equivalents (sum of mask / 255). */
export function maskVolumeVoxels(mask) {
  let s = 0;
  for (let n = 0; n < mask.data.length; n++) s += mask.data[n];
  return s / 255;
}

/**
 * Make an isotropic grid that encloses a mesh (for meshes without a CT),
 * e.g. to build a synthetic CT around a vessel.
 */
export function gridAround(tris, spacing, pad = 10) {
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < tris.length; v += 3) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], tris[v + a]); hi[a] = Math.max(hi[a], tris[v + a]); }
  lo = lo.map((x) => x - pad); hi = hi.map((x) => x + pad);
  const dims = [0, 1, 2].map((a) => Math.ceil((hi[a] - lo[a]) / spacing) + 1);
  return { dims, spacing: [spacing, spacing, spacing], origin: lo, direction: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
}
