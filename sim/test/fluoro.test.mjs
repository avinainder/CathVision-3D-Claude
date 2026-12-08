import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { WireEnv, carmBasis, project, parseView, simToLps, lpsToSim, buildAnatomy, runPolicy, replay, V } from '../core/sim.js';
import { LabFluoro, makeRoadmap, applyRoadmap, tubeMeshVar } from '../core/vfluoro.js';
import { loadTree, exportTree, validateTree, TREE_FORMAT } from '../core/tree.js';
import { viewAxes, anglesToDirection, parseAngles } from '../../src/fluoro/angles.js';
import { carmBasis as coreBasis, projectPoint } from '../../src/fluoro/geometry.js';
import { meshThickness } from '../../src/fluoro/cpuRender.js';
import { syntheticCTPhantom } from '../../src/fluoro/syntheticCT.js';

const close = (a, b, eps = 1e-9) => a.every((x, i) => Math.abs(x - b[i]) < eps);
const VIEWS = [[0, 0], [-20, 35], [45, -30], [-30, -25], [30, 25], [90, 0], [-60, 40], [10, -45]];

test('angles: sim carmBasis and the fluoro core use one convention', () => {
  for (const [a, b] of VIEWS) {
    const s = carmBasis({ primary: a, secondary: b });
    const { d, u, v } = viewAxes(a, b);
    assert.ok(close(simToLps(s.dir), d), `dir ${a},${b}`);
    assert.ok(close(simToLps(s.right), u), `right ${a},${b}`);
    assert.ok(close(simToLps(s.up), v), `up ${a},${b}`);
    assert.ok(close(simToLps(s.dir), anglesToDirection(a, b)));
  }
  // text parsing agrees too
  for (const t of ['RAO 20 CRA 35', 'LAO 45 CAU 30', 'AP CAU 10']) {
    const p = parseView(t), q = parseAngles(t);
    assert.equal(p.primary, q.alpha); assert.equal(p.secondary, q.beta);
  }
  // LAO: detector on patient left; CRA: detector toward the head; AP: patient left is screen right
  assert.ok(carmBasis('LAO 30').dir[0] > 0.4 && carmBasis('AP CRA 30').dir[1] > 0.4);
  assert.ok(close(carmBasis('AP').right, [1, 0, 0]));
  for (const p of [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]]) assert.ok(close(lpsToSim(simToLps(p)), p));
});

test('angles: sim projection and core cone-beam projection put points on the same screen side', () => {
  const iso = [5, -3, 8];
  for (const [a, b] of VIEWS) {
    const sb = carmBasis({ primary: a, secondary: b });
    const cb = coreBasis({ alpha: a, beta: b, iso: simToLps(iso), width: 512 });
    for (const off of [[20, 0, 0], [0, 20, 0], [0, 0, 20], [-15, 10, 5]]) {
      const P = V.add(iso, off);
      const s = project(P, sb, iso);
      const c = projectPoint(cb, simToLps(P));
      const k = cb.sod / cb.sid; // core is in detector mm, sim in mm at the isocentre plane
      assert.ok(Math.abs(s[0] - c.s * k) < 1e-6 && Math.abs(s[1] - c.t * k) < 1e-6, `${a},${b} ${off}: ${s} vs ${c.s * k},${c.t * k}`);
    }
  }
});

test('tube mesh with per-point radius is closed: thickness of a straight tube = 2r', () => {
  const pts = []; for (let x = -20; x <= 20; x += 1) pts.push([x, 0.05, 0]); // left-right tube, seen side-on in AP
  const tris = tubeMeshVar(pts.map(simToLps), pts.map(() => 3), 48);
  const b = coreBasis({ alpha: 0, beta: 0, width: 128, detectorSize: 100 });
  const t = meshThickness(tris, b);
  const mid = t[64 * 128 + 64];
  assert.ok(Math.abs(mid - 6) < 0.1, `centre ${mid}`);
  let total = 0; for (const v of t) total += v;
  const area = total * (100 / 128) ** 2 / (b.sid / b.sod) ** 2; // ≈ π r² × length (40 mm) at the isocentre
  assert.ok(Math.abs(area / (Math.PI * 9 * 40) - 1) < 0.05, `volume ratio ${area / (Math.PI * 9 * 40)}`);
});

test('fluoro frame: background is cached per view; wire darkens the image; contrast fills the engaged tree', () => {
  const env = new WireEnv(); env.reset({ target: 'mid LAD', view: 'RAO 20 CRA 35' });
  for (let i = 0; i < 15; i++) env.step([1, 0]);
  const f = new LabFluoro(env.anat, { size: 128 });
  const a = f.frame(env, { noise: 0 }); f.frame(env, { noise: 0, contrast: 1 });
  assert.equal(f.stats.backgrounds, 1);
  const nod = f.frame(env, { noise: 0, devices: false });
  let wire = 0; for (let i = 0; i < a.rgba.length; i += 4) if (nod.rgba[i] - a.rgba[i] > 8) wire++;
  assert.ok(wire > 30, `wire px ${wire}`);
  const c = f.frame(env, { noise: 0, contrast: 1, devices: false });
  let vessel = 0; for (let i = 0; i < c.rgba.length; i += 4) if (nod.rgba[i] - c.rgba[i] > 8) vessel++;
  assert.ok(vessel > wire, `vessel px ${vessel}`);
  env.setView('LAO 45 CAU 30'); f.frame(env, {});
  assert.equal(f.stats.backgrounds, 2);
});

test('roadmap: held contrast frame darkens vessel pixels only, and is dropped when the C-arm moves', () => {
  const env = new WireEnv(); env.reset({ target: 'mid LAD', view: 'RAO 20 CRA 35' });
  for (let i = 0; i < 10; i++) env.step([1, 0]);
  const f = new LabFluoro(env.anat, { size: 128 });
  const rm = makeRoadmap(f, env);
  const live = f.frame(env, { noise: 0 });
  const before = Uint8ClampedArray.from(live.rgba);
  assert.equal(applyRoadmap(live, rm, 0.5), true);
  let changed = 0, offVessel = 0;
  for (let i = 0; i < rm.delta.length; i++) {
    const d = before[i * 4] - live.rgba[i * 4];
    assert.ok(d >= 0);
    if (d > 0) changed++;
    if (rm.delta[i] === 0 && d !== 0) offVessel++;
  }
  assert.ok(changed > 100, `changed ${changed}`);
  assert.equal(offVessel, 0);
  // still valid as the wire moves (same C-arm), invalid after a view change or a switch to the RCA
  for (let i = 0; i < 5; i++) env.step([1, 0]);
  assert.equal(applyRoadmap(f.frame(env, {}), rm), true);
  env.setView('RAO 20 CRA 30');
  assert.equal(applyRoadmap(f.frame(env, {}), rm), false);
  env.reset({ target: 'mid RCA', view: 'RAO 20 CRA 35' });
  assert.equal(applyRoadmap(f.frame(env, {}), rm), false);
});

test('tree loader: export -> load round trip reproduces the built-in coronary runs', () => {
  const a = buildAnatomy();
  const json = JSON.parse(JSON.stringify(exportTree(a)));
  assert.equal(json.format, TREE_FORMAT);
  assert.deepEqual(validateTree(json), []);
  const b = loadTree(json);
  for (const id of b.order) {
    assert.ok(Math.abs(b.segs[id].len - a.segs[id].len) <= 1, id);
    if (b.segs[id].parent) assert.equal(b.segs[id].attachIdx, a.segs[id].attachIdx, id);
  }
  const env = new WireEnv(b);
  for (const t of ['mid LAD', 'D1', 'OM2', 'distal RCA']) {
    env.reset({ target: t });
    const run = runPolicy(env);
    assert.ok(run.outcome.reached, t);
    assert.ok(replay(run, Infinity, b).ok, t);
  }
});

test('tree loader rejects bad trees with clear messages', () => {
  assert.match(validateTree({ segments: [{ id: 'A', pts: [[0, 0, 0]], radius: 1 }] }).join(), /pts/);
  assert.match(validateTree({ segments: [{ id: 'A', pts: [[0, 0, 0], [0, 0, 1]], radius: 1, parent: 'X', attachIdx: 0 }] }).join(), /parent "X" not found/);
  assert.throws(() => loadTree({ frame: 'XYZ', segments: [] }), /invalid tree/);
});

test('sample tree + synthetic CT phantom: CT DRR background lines up with the tree', () => {
  const tree = loadTree(fs.readFileSync(new URL('../data/sample-tree.json', import.meta.url), 'utf8'));
  const env = new WireEnv(tree); env.reset({ target: 'mid LAD', view: 'AP' });
  for (let i = 0; i < 8; i++) env.step([1, 0]);
  const { volume } = syntheticCTPhantom({ spacing: 2.5 });
  const f = new LabFluoro(tree, { size: 96 });
  f.setCT(volume, { maxVoxels: 1e6 });
  const fr = f.frame(env, { noise: 0, devices: false });
  // the CT's own (clamped) vessels are not iodine, so contrast must come from the tree layer, at the
  // pixels where the CT has its vessels: compare against the CT frame without contrast
  const fc = f.frame(env, { noise: 0, devices: false, contrast: 1 });
  let n = 0; for (let i = 0; i < fr.rgba.length; i += 4) if (fr.rgba[i] - fc.rgba[i] > 8) n++;
  assert.ok(n > 20, `contrast px ${n}`);
  assert.ok(f.ct && fr.key.includes('|1|'), 'CT background in use');
});
