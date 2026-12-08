// Glue between the three.js viewer ("scene units": x = patient L, y = S,
// z = A, centred and scaled to ~15 units) and the fluoro core (LPS mm).
import * as THREE from 'three';
import { meshBounds } from '../fluoro/mesh.js';

export const SCENE_SIZE = 15; // same target size as engine/stlParser.centerAndScale

/** Wrap an LPS-mm triangle soup with the transform used by the 3D view. */
export function modelFromLPS(trisLPS, extra = {}) {
  const b = meshBounds(trisLPS);
  const maxDim = Math.max(...b.size) || 1;
  return { trisLPS, center: b.center, scale: SCENE_SIZE / maxDim, bounds: b, ...extra };
}

/** Scene vector (THREE.Vector3 or {x,y,z}) → LPS mm. */
export function sceneToLPS(model, p) {
  return [model.center[0] + p.x / model.scale, model.center[1] - p.z / model.scale, model.center[2] + p.y / model.scale];
}
/** Scene-space direction → LPS direction (no translation/scale). */
export const sceneDirToLPS = (d) => [d.x, -d.z, d.y];

/** three.js geometry in scene units for an LPS model (matches centerAndScale). */
export function sceneGeometry(model) {
  const t = model.trisLPS, s = model.scale, c = model.center;
  const pos = new Float32Array(t.length);
  for (let i = 0; i < t.length; i += 3) {
    pos[i] = (t[i] - c[0]) * s;
    pos[i + 1] = (t[i + 2] - c[2]) * s;
    pos[i + 2] = -(t[i + 1] - c[1]) * s;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.computeVertexNormals();
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}
