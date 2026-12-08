import test from 'node:test';
import assert from 'node:assert/strict';
import { WireEnv, TARGETS, runPolicy, replay, bestView, viewName, carmBasis, parseView, buildAnatomy } from '../core/sim.js';
import { renderFluoro, toPNG } from '../core/fluoro2d.js';

test('anatomy segments are resampled to ~1 mm and branches attach to parents', () => {
  const a = buildAnatomy();
  for (const id of a.order) {
    const s = a.segs[id];
    for (let i = 1; i < s.pts.length - 1; i++) {
      const d = Math.hypot(...[0, 1, 2].map((k) => s.pts[i][k] - s.pts[i - 1][k]));
      assert.ok(Math.abs(d - 1) < (i === 1 ? 0.3 : 0.05), `${id} spacing ${d}`);
    }
    if (s.parent) assert.deepEqual(s.pts[0], a.segs[s.parent].pts[s.attachIdx]);
  }
});

test('scripted agent reaches every target and every run replays exactly', () => {
  const env = new WireEnv();
  for (const t of Object.keys(TARGETS)) {
    env.reset({ target: t });
    const run = runPolicy(env);
    assert.ok(run.outcome.reached, `${t} not reached`);
    assert.equal(replay(run).ok, true, `${t} replay mismatch`);
  }
});

test('wrong torque at the LM bifurcation sends the wire down the circumflex', () => {
  const env = new WireEnv();
  env.reset({ target: 'mid LAD' });
  let o = env.observe();
  while (o.fork_ahead && o.fork_ahead.distance_mm > 3) o = env.step([1, 0]);
  const wrong = o.fork_ahead.options.find((x) => !x.leads_to_target);
  for (let k = 0; k < 12 && !o.fork_ahead.options.find((x) => x.tip_points_here).segment.includes(wrong.segment); k++) o = env.step([0, 0.5]);
  o = env.step([1, 0]); o = env.step([1, 0]);
  assert.equal(o.on_route, false);
  assert.equal(o.tip.segment, 'LCx');
});

test('valve blocks the wire until the tip is aimed at the orifice', () => {
  const env = new WireEnv();
  env.reset({ target: 'LV apex', seed: 3 });
  let o = env.observe();
  for (let i = 0; i < 80 && !o.blocked && !o.valve.crossed; i++) o = env.step([1, 0]);
  if (!o.valve.crossed) {
    assert.equal(o.blocked, true);
    assert.match(o.note, /leaflet/);
  }
});

test('C-arm convention: LAO puts the camera at patient left, CRA above', () => {
  assert.ok(carmBasis('LAO 30').dir[0] > 0.4);
  assert.ok(carmBasis('RAO 30').dir[0] < -0.4);
  assert.ok(carmBasis('AP CRA 30').dir[1] > 0.4);
  assert.deepEqual(parseView('RAO 20 CAU 25'), { primary: -20, secondary: -25 });
  assert.equal(viewName({ primary: 45, secondary: -30 }), 'LAO 45 CAU 30');
});

test('best view for mid LAD is cranial with little foreshortening', () => {
  const env = new WireEnv(); env.reset({ target: 'mid LAD' });
  const { best } = bestView(env.anat, 'LAD', env.iso, [0.1, 0.6]);
  assert.ok(best.secondary > 0, viewName(best));
  assert.ok(best.foreshortening < 0.15);
});

test('software fluoro renders a PNG with a visible wire', async () => {
  const env = new WireEnv(); env.reset({ target: 'mid RCA', view: 'LAO 30' });
  for (let i = 0; i < 10; i++) env.step([1, 0]);
  const f = renderFluoro(env, { contrast: 1, size: 128 });
  let dark = 0; for (const v of f.pixels) if (v < 90) dark++;
  assert.ok(dark > 50);
  const png = await toPNG(f);
  assert.equal(png.slice(1, 4).toString(), 'PNG');
});
