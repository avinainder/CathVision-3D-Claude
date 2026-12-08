// Shared render parameters for the GPU and CPU paths.
import { DEFAULT_GEOMETRY } from './geometry.js';
import { DEFAULT_CONTRAST } from './volume.js';

export const DEFAULT_RENDER = Object.freeze({
  ...DEFAULT_GEOMETRY,
  ...DEFAULT_CONTRAST,
  alpha: 0, beta: 0,
  iso: [0, 0, 0],
  width: 512, height: 512,
  // display (log window on the line integral L = −ln I): vessels dark, lungs pale
  windowLo: 1.0,
  windowHi: 7.2,
  gamma: 1.15,
  sharpen: 0.7,       // unsharp-mask strength on L
  noise: 0.018,       // quantum-noise amplitude (× √signal)
  seed: 1,
  body: true,         // synthetic body / lung / spine / heart shadow
  stepMM: 0,          // CT ray-march step; 0 = auto (≈ 0.7 × smallest voxel)
  maskStepMM: 0,      // lumen-mask step; 0 = auto
});

export function resolveParams(p = {}) {
  const q = { ...DEFAULT_RENDER, ...p };
  if (p.width && !p.height) q.height = p.width; // square unless told otherwise
  return q;
}

/** Grey level 0..1 from line integral (shared by GPU/CPU). */
export function windowLevel(L, p) {
  const x = 1 - (L - p.windowLo) / (p.windowHi - p.windowLo);
  return Math.pow(Math.min(1, Math.max(0, x)), p.gamma);
}
