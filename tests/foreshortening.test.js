import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foreshortening, suggestAngle } from '../src/fluoro/foreshortening.js';
import { anglesToDirection } from '../src/fluoro/angles.js';

test('segment along the beam is fully foreshortened; perpendicular is not', () => {
  const d = anglesToDirection(30, 20);
  const along = [[0, 0, 0], d.map((x) => x * 40)];
  assert.ok(Math.abs(foreshortening(along, 30, 20).percent - 100) < 1e-6);
  const perp = [[0, 0, 0], [0, 0, 40]];
  assert.ok(foreshortening(perp, 0, 0).percent < 1e-9);
});

test('suggestAngle finds a view with ~0 % foreshortening', () => {
  const seg = [[0, 0, 0], [10, -20, -15], [18, -38, -32]];
  const s = suggestAngle(seg);
  assert.ok(s.percent < 3, JSON.stringify(s));
});
