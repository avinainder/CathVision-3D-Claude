import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carmBasis, projectPoint, pixelRay, DEFAULT_GEOMETRY, magnification } from '../src/fluoro/geometry.js';
import { chestPhantom } from '../src/fluoro/phantom.js';
import { lineIntegralImage } from '../src/fluoro/cpuRender.js';

test('SlicerHeart Virtual Cath Lab defaults: SID 1100, SOD 720', () => {
  assert.equal(DEFAULT_GEOMETRY.sid, 1100);
  assert.equal(DEFAULT_GEOMETRY.sod, 720);
  const b = carmBasis({});
  assert.ok(Math.abs(magnification(b) - 1100 / 720) < 1e-12);
  const dsrc = Math.hypot(...b.source.map((x, i) => x - b.iso[i]));
  assert.ok(Math.abs(dsrc - 720) < 1e-9);
});

test('AP: a marker on the patient LEFT appears on the screen RIGHT; head is up', () => {
  const b = carmBasis({ alpha: 0, beta: 0, width: 512 });
  const left = projectPoint(b, [40, 0, 0]);  // LPS +x = patient left
  const right = projectPoint(b, [-40, 0, 0]);
  const head = projectPoint(b, [0, 0, 40]);
  assert.ok(left.px > 256 && right.px < 256);
  assert.ok(head.py < 256);
  // magnified by SID/SOD at the isocentre
  assert.ok(Math.abs(left.s - 40 * 1100 / 720) < 1e-9);
});

test('LAO vs RAO move the image the correct way (spine right in LAO, left in RAO)', () => {
  const spine = [0, 90, 0]; // posterior of the isocentre
  assert.ok(projectPoint(carmBasis({ alpha: 45 }), spine).px > 256, 'LAO: spine on screen right');
  assert.ok(projectPoint(carmBasis({ alpha: -30 }), spine).px < 256, 'RAO: spine on screen left');
  // an anterior structure moves the opposite way
  assert.ok(projectPoint(carmBasis({ alpha: 45 }), [0, -60, 0]).px < 256);
  // tilting cranially views the heart from above: structures farther from the
  // detector (posterior) move UP the screen, anterior ones move down
  assert.ok(projectPoint(carmBasis({ beta: 30 }), [0, 60, 0]).py < 256, 'CRA: posterior structures move up');
  assert.ok(projectPoint(carmBasis({ beta: -30 }), [0, 60, 0]).py > 256, 'CAU: posterior structures move down');
});

test('pixelRay and projectPoint are inverse', () => {
  const b = carmBasis({ alpha: -20, beta: 35, iso: [5, -3, 12], width: 300, height: 200 });
  for (const [px, py] of [[10.5, 20.5], [150, 100], [299.5, 0.5]]) {
    const r = pixelRay(b, px, py);
    const X = r.origin.map((o, i) => o + r.dir[i] * 650);
    const p = projectPoint(b, X);
    assert.ok(Math.abs(p.px - px) < 1e-6 && Math.abs(p.py - py) < 1e-6);
  }
});

test('rendered image: spine shadow sits on the expected side for LAO and RAO', () => {
  const colMeans = (alpha) => {
    const { L } = lineIntegralImage({}, { alpha, beta: 0, width: 96, detectorSize: 420, body: true, iso: [0, 0, 0] });
    const m = new Float64Array(96);
    for (let y = 30; y < 66; y++) for (let x = 0; x < 96; x++) m[x] += L[x + y * 96];
    return m;
  };
  const ph = chestPhantom([0, 0, 0]);
  const b = (alpha) => projectPoint(carmBasis({ alpha, width: 96, detectorSize: 420 }), ph.spineC.map((v, i) => (i === 2 ? 0 : v))).px;
  assert.ok(b(45) > 48 && b(-30) < 48);
  // the projected spine column is more attenuating than its mirror column
  for (const a of [45, -30]) {
    const m = colMeans(a); const x = Math.round(b(a)); const mirror = 96 - x;
    assert.ok(m[x] > m[mirror] - 1e-6, `alpha ${a}: ${m[x]} vs ${m[mirror]}`);
  }
});
