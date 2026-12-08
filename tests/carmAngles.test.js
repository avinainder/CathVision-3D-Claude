import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeAngles, presetToSpherical, PRESETS } from '../src/utils/carmAngles.js';
import { directionToAngles } from '../src/fluoro/angles.js';

// Camera placement used by src/engine/controls.js (scene frame: x = L, y = S, z = A)
const cam = (theta, phi, r = 30) => ({ x: r * Math.sin(phi) * Math.sin(theta), y: r * Math.cos(phi), z: r * Math.sin(phi) * Math.cos(theta) });
const O = { x: 0, y: 0, z: 0 };

// The pre-fix implementation, kept verbatim here to prove labels are unchanged.
const RAD_TO_DEG = 180 / Math.PI;
function legacy(c, t) {
  const cx = c.x - t.x, cy = c.y - t.y, cz = c.z - t.z;
  const dist = Math.sqrt(cx * cx + cy * cy + cz * cz) || 1;
  const nx = -cx / dist, ny = -(-cz / dist), nz = -cy / dist;
  const p = Math.abs(ny) > 1e-6 ? Math.atan(-nx / ny) * RAD_TO_DEG : (nx >= 0 ? 90 : -90);
  const s = Math.asin(Math.max(-1, Math.min(1, nz))) * RAD_TO_DEG;
  return { h: [Math.abs(p), p < 0 ? 'RAO' : 'LAO'], v: [Math.abs(s), s < 0 ? 'CRA' : 'CAU', s < 0 ? 'Cranial' : 'Caudal'], vraw: s };
}

test('cranial views now give a POSITIVE raw secondary angle', () => {
  const { theta, phi } = presetToSpherical(0, 25); // AP CRA 25
  const a = computeAngles(cam(theta, phi), O);
  assert.ok(a.vertical.raw > 0, `raw=${a.vertical.raw}`);
  assert.ok(Math.abs(a.vertical.raw - 25) < 1e-9);
  assert.equal(a.vertical.label, 'CRA');
  const c = computeAngles(cam(...Object.values(presetToSpherical(30, -25))), O);
  assert.ok(c.vertical.raw < 0); assert.equal(c.vertical.label, 'CAU');
  assert.ok(c.horizontal.raw < 0); assert.equal(c.horizontal.label, 'RAO');
});

test('every displayed label and value is identical to the pre-fix version', () => {
  for (let th = -3.1; th <= 3.1; th += 0.07) for (let ph = 0.1; ph <= Math.PI - 0.1; ph += 0.05) {
    const c = cam(th, ph);
    const n = computeAngles(c, O), o = legacy(c, O);
    assert.equal(n.horizontal.label, o.h[1]);
    assert.equal(n.horizontal.value, o.h[0]);
    assert.equal(n.vertical.label, o.v[1]);
    assert.equal(n.vertical.fullName, o.v[2]);
    assert.equal(n.vertical.value, o.v[0]);
    assert.equal(n.vertical.raw, -o.vraw);
  }
});

test('raw angles agree with the fluoro core convention', () => {
  for (const p of PRESETS) {
    const { theta, phi } = presetToSpherical(p.rao, p.cra);
    const c = cam(theta, phi);
    const a = computeAngles(c, O);
    // scene (x=L, y=S, z=A) → LPS
    const core = directionToAngles([c.x, -c.z, c.y]);
    assert.ok(Math.abs(a.horizontal.raw - core.alpha) < 1e-9, p.name);
    assert.ok(Math.abs(a.vertical.raw - core.beta) < 1e-9, p.name);
    assert.ok(Math.abs(core.alpha + p.rao) < 1e-9 && Math.abs(core.beta - p.cra) < 1e-9, p.name);
  }
});
