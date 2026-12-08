import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anglesToDirection, directionToAngles, viewAxes, formatAngles, parseAngles, angleLabels } from '../src/fluoro/angles.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

test('AP points the detector anteriorly (LPS −y)', () => {
  const d = anglesToDirection(0, 0);
  close(d[0], 0); close(d[1], -1); close(d[2], 0);
});

test('LAO puts the detector to patient left (+x); CRAN tilts it superior (+z)', () => {
  assert.ok(anglesToDirection(30, 0)[0] > 0);
  assert.ok(anglesToDirection(-30, 0)[0] < 0);
  assert.ok(anglesToDirection(0, 25)[2] > 0);
  assert.ok(anglesToDirection(0, -25)[2] < 0);
  const d = anglesToDirection(90, 0); close(d[0], 1); close(d[1], 0, 1e-12);
});

test('round trip angles → direction → angles over the C-arm range', () => {
  for (let a = -179; a <= 180; a += 7) for (let b = -89; b <= 89; b += 6) {
    const r = directionToAngles(anglesToDirection(a, b));
    close(r.alpha, a, 1e-9); close(r.beta, b, 1e-9);
  }
});

test('round trip direction → angles → direction for random unit vectors', () => {
  let s = 7;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647 * 2 - 1; };
  for (let i = 0; i < 500; i++) {
    const v = [rnd(), rnd(), rnd()]; const n = Math.hypot(...v); const d = v.map((x) => x / n);
    const { alpha, beta } = directionToAngles(d);
    const e = anglesToDirection(alpha, beta);
    for (let k = 0; k < 3; k++) close(e[k], d[k], 1e-9);
  }
});

test('view axes are orthonormal and right-handed (u × v = d)', () => {
  for (const [a, b] of [[0, 0], [-20, 35], [85, 5], [45, -30], [-120, 60]]) {
    const { u, v, d } = viewAxes(a, b);
    const dot = (x, y) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
    close(dot(u, v), 0); close(dot(u, d), 0); close(dot(v, d), 0);
    close(dot(u, u), 1); close(dot(v, v), 1);
    const c = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (let k = 0; k < 3; k++) close(c[k], d[k]);
  }
  const ap = viewAxes(0, 0);
  [1, 0, 0].forEach((x, k) => close(ap.u[k], x)); // screen right = patient left
  [0, 0, 1].forEach((x, k) => close(ap.v[k], x)); // screen up = head
});

test('label formatting matches the cath-lab monitor', () => {
  assert.equal(formatAngles(-20, 35), 'RAO 20° · CRA 35°');
  assert.equal(formatAngles(45, -30), 'LAO 45° · CAU 30°');
  assert.equal(formatAngles(85.4, 4.6), 'LAO 85° · CRA 5°');
  assert.equal(formatAngles(0, 0), 'AP');
  assert.equal(formatAngles(0, 0, { always: true }), 'AP · CAU 0°');
  assert.equal(formatAngles(30, 0), 'LAO 30°');
  assert.equal(formatAngles(0, 25), 'AP · CRA 25°');
  assert.deepEqual(parseAngles('RAO 20° · CRA 35°'), { alpha: -20, beta: 35 });
  assert.deepEqual(parseAngles('LAO 45 CAU 30'), { alpha: 45, beta: -30 });
  assert.equal(angleLabels(-5, 10).primary.label, 'RAO');
  assert.equal(angleLabels(-5, 10).secondary.label, 'CRA');
});
