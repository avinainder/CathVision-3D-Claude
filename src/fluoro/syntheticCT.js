// Synthetic contrast-CT chest phantom with coronary vessels (no patient data).
// Used for tests and as the CT stand-in when a public sample cannot be
// downloaded. Vessels are the built-in demo tree, so the "STL" and the CT
// share one patient frame by construction.
import { chestPhantom } from './phantom.js';
import { demoCoronaryTree, meshBounds } from './mesh.js';
import { voxelizeMesh } from './voxelize.js';
import { makeVolume } from './volume.js';

const inEll = (p, c, r) => {
  const x = (p[0] - c[0]) / r[0], y = (p[1] - c[1]) / r[1], z = (p[2] - c[2]) / r[2];
  return x * x + y * y + z * z < 1;
};
const inCyl = (p, c, r) => {
  const x = (p[0] - c[0]) / r[0], y = (p[1] - c[1]) / r[1];
  return x * x + y * y < 1;
};

/**
 * @param {object} [o] { spacing = 1.25 mm, zHalf = 85 mm, vesselHU = 420, bloodHU = 350, tree }
 * @returns {{ volume, mesh, vessels, heartCenter, calcium }}
 */
export function syntheticCTPhantom(o = {}) {
  const sp = o.spacing || 1.25;
  const tree = o.tree || demoCoronaryTree();
  const heart = meshBounds(tree.triangles).center;
  heart[2] -= 8; // the tree sits on the upper heart; drop the cavity centre slightly
  const ph = chestPhantom(heart);
  const half = [ph.bodyR[0] + 6, ph.bodyR[1] + 6, o.zHalf || 85];
  const origin = [ph.bodyC[0] - half[0], ph.bodyC[1] - half[1], heart[2] - half[2]];
  const dims = [Math.ceil((2 * half[0]) / sp), Math.ceil((2 * half[1]) / sp), Math.ceil((2 * half[2]) / sp)];
  const vol = makeVolume(dims, [sp, sp, sp], origin);
  const [nx, ny, nz] = dims;
  const chamberR = ph.heartR.map((r) => r * 0.62);
  const aortaC = [heart[0] - 10, heart[1] + 10, 0];
  const calcium = [heart[0] + 22, heart[1] - 30, heart[2] + 18];
  const p = [0, 0, 0];
  for (let k = 0; k < nz; k++) {
    p[2] = origin[2] + k * sp;
    for (let j = 0; j < ny; j++) {
      p[1] = origin[1] + j * sp;
      for (let i = 0; i < nx; i++) {
        p[0] = origin[0] + i * sp;
        let hu = -1000;
        if (inCyl(p, ph.bodyC, ph.bodyR)) {
          hu = inCyl(p, ph.bodyC, [ph.bodyR[0] - 14, ph.bodyR[1] - 14]) ? 40 : -90; // fat rim
          const inHeart = inEll(p, ph.heartC, ph.heartR);
          if (!inHeart && (inEll(p, ph.lungRC, ph.lungRR) || inEll(p, ph.lungLC, ph.lungLR))) hu = -820;
          if (inHeart) hu = inEll(p, ph.heartC, chamberR) ? (o.bloodHU ?? 350) : 50;
          if (p[2] > heart[2] + 20 && inCyl(p, aortaC, [14, 14])) hu = o.bloodHU ?? 350;
          if (inCyl(p, ph.spineC, ph.spineR)) hu = 750;
          const dc = Math.hypot(p[0] - calcium[0], p[1] - calcium[1], p[2] - calcium[2]);
          if (dc < 2.5) hu = 950;
        }
        vol.data[i + j * nx + k * nx * ny] = hu;
      }
    }
  }
  // contrast-filled coronary lumen, as a CTA would show it
  const m = voxelizeMesh(tree.triangles, vol, { margin: 1 });
  if (m) {
    const [i0, j0, k0] = m.offset;
    for (let k = 0; k < m.dims[2]; k++) for (let j = 0; j < m.dims[1]; j++) for (let i = 0; i < m.dims[0]; i++) {
      const f = m.data[i + j * m.dims[0] + k * m.dims[0] * m.dims[1]] / 255;
      if (f > 0) {
        const idx = (i + i0) + (j + j0) * nx + (k + k0) * nx * ny;
        vol.data[idx] = Math.round(vol.data[idx] * (1 - f) + (o.vesselHU ?? 420) * f);
      }
    }
  }
  return { volume: vol, mesh: tree.triangles, vessels: tree.vessels, heartCenter: heart, calcium };
}
