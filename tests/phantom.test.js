import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carmBasis, pixelRay } from '../src/fluoro/geometry.js';
import { cylinderMesh } from '../src/fluoro/mesh.js';
import { meshThickness, lineIntegralImage, prepareVolumeScene } from '../src/fluoro/cpuRender.js';
import { makeVolume } from '../src/fluoro/volume.js';
import { MU_WATER, chestPhantom, phantomLineIntegral } from '../src/fluoro/phantom.js';

// Distance from the cylinder axis (S axis through the isocentre) to a ray.
function axisDistance(ray) {
  // axis: x = 0, y = 0, any z; ray o + t d. Distance between skew lines.
  const o = ray.origin, d = ray.dir;
  const n = [d[1], -d[0], 0]; // d × ẑ
  const nn = Math.hypot(n[0], n[1]);
  return Math.abs(o[0] * n[0] + o[1] * n[1]) / nn;
}
// Chord of an infinite vertical cylinder for a non-horizontal ray: 2√(r²−d²)/cos(elevation)
function chord(ray, r) {
  const d = axisDistance(ray);
  if (d >= r) return 0;
  const horiz = Math.hypot(ray.dir[0], ray.dir[1]);
  return (2 * Math.sqrt(r * r - d * d)) / horiz;
}

test('mesh path: cylinder phantom thickness = 2√(r²−d²)', () => {
  const r = 30;
  const cyl = cylinderMesh([0, 0, -80], [0, 0, 80], r, 512);
  for (const alpha of [0, 37, -60]) {
    const b = carmBasis({ alpha, beta: 0, width: 128 });
    const th = meshThickness(cyl, b);
    const y = 64; // central row (horizontal rays → chord is exactly 2√(r²−d²))
    let worst = 0, checked = 0;
    for (let x = 0; x < 128; x++) {
      const ray = pixelRay(b, x + 0.5, y + 0.5);
      const d = axisDistance(ray);
      if (d > r - 1.5) continue; // skip the tessellated rim
      const exp = 2 * Math.sqrt(r * r - d * d);
      worst = Math.max(worst, Math.abs(th[x + y * 128] - exp) / exp);
      checked++;
    }
    assert.ok(checked > 20);
    assert.ok(worst < 0.005, `alpha ${alpha}: worst relative error ${worst}`);
  }
});

test('CT path: DRR line integral of a water cylinder = μ_water · 2√(r²−d²)', () => {
  const r = 30, sp = 1;
  const n = 80;
  const vol = makeVolume([n, n, 60], [sp, sp, sp], [-(n - 1) / 2, -(n - 1) / 2, -29.5]);
  for (let k = 0; k < 60; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = -(n - 1) / 2 + i, y = -(n - 1) / 2 + j;
    vol.data[i + j * n + k * n * n] = x * x + y * y < r * r ? 0 : -1000;
  }
  const scene = prepareVolumeScene(vol, null);
  const b = carmBasis({ alpha: 20, beta: 10, width: 64 });
  const { L } = lineIntegralImage(scene, { alpha: 20, beta: 10, width: 64, body: false, stepMM: 0.25 });
  let worst = 0, checked = 0;
  for (let y = 24; y < 40; y++) for (let x = 0; x < 64; x++) {
    const ray = pixelRay(b, x + 0.5, y + 0.5);
    if (axisDistance(ray) > r - 3) continue;
    const exp = MU_WATER * chord(ray, r);
    worst = Math.max(worst, Math.abs(L[x + y * 64] - exp) / exp); checked++;
  }
  assert.ok(checked > 100);
  assert.ok(worst < 0.04, `worst relative error ${worst}`); // voxelised edge, 1 mm grid
});

test('analytic body: central AP ray through the body crosses 2·ry of water', () => {
  const ph = chestPhantom([0, 0, 500]); // move heart/lungs far away
  const o = [ph.bodyC[0], -2000, 0], d = [0, 1, 0];
  const L = phantomLineIntegral({ ...ph, spineR: [1e-6, 1e-6, 1] }, o, d, 4000);
  assert.ok(Math.abs(L - MU_WATER * 2 * ph.bodyR[1]) < 1e-9);
  // excluding an interval removes exactly that part
  const Lx = phantomLineIntegral({ ...ph, spineR: [1e-6, 1e-6, 1] }, o, d, 4000, [2000 - 20, 2000 + 30]);
  assert.ok(Math.abs(L - Lx - MU_WATER * 50) < 1e-9);
});
