import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cylinderMesh, demoCoronaryTree, mergeMeshes } from '../src/fluoro/mesh.js';
import { voxelizeMesh, maskVolumeVoxels } from '../src/fluoro/voxelize.js';
import { makeVolume } from '../src/fluoro/volume.js';

test('voxelised cylinder volume ≈ πr²h on the CT grid', () => {
  const r = 6, h = 40, sp = 0.8;
  const grid = makeVolume([60, 60, 70], [sp, sp, sp], [-24, -24, -28]);
  const m = voxelizeMesh(cylinderMesh([0, 0, -h / 2], [0, 0, h / 2], r, 128), grid);
  const vol = maskVolumeVoxels(m) * sp ** 3;
  const exp = Math.PI * r * r * h;
  assert.ok(Math.abs(vol - exp) / exp < 0.01, `${vol} vs ${exp}`);
  // centre voxel fully inside, far voxel outside
  const at = (x, y, z) => {
    const i = Math.round((x - m.origin[0]) / sp), j = Math.round((y - m.origin[1]) / sp), k = Math.round((z - m.origin[2]) / sp);
    return m.data[i + j * m.dims[0] + k * m.dims[0] * m.dims[1]];
  };
  assert.equal(at(0, 0, 0), 255);
  assert.equal(at(5.6 + 2, 0, 0), 0);
});

test('overlapping shells (union) fill once, oblique grid works', () => {
  const a = cylinderMesh([0, 0, -10], [0, 0, 10], 4, 64);
  const b = cylinderMesh([0, 0, -10], [0, 0, 10], 4, 64); // identical, overlapping
  const c = Math.SQRT1_2;
  const grid = makeVolume([40, 40, 40], [0.7, 0.7, 0.7], [-14, -14, -14]);
  grid.direction = [c, -c, 0, c, c, 0, 0, 0, 1]; // rotated 45° about S
  grid.origin = [0, -14 * Math.SQRT2, -14];
  const one = maskVolumeVoxels(voxelizeMesh(a, grid));
  const two = maskVolumeVoxels(voxelizeMesh(mergeMeshes([a, b]), grid));
  assert.ok(Math.abs(one - two) < 1e-6);
  const exp = Math.PI * 16 * 20 / 0.7 ** 3;
  assert.ok(Math.abs(one - exp) / exp < 0.02, `${one} vs ${exp}`);
});

test('demo tree voxelises into a non-empty lumen mask', () => {
  const t = demoCoronaryTree();
  const grid = makeVolume([200, 200, 200], [0.6, 0.6, 0.6], [-60, -60, -60]);
  const m = voxelizeMesh(t.triangles, grid);
  assert.ok(maskVolumeVoxels(m) > 1000);
});
