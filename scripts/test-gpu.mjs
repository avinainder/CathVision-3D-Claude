// GPU (WebGL2) checks in headless Chromium: mesh-path cylinder thickness vs
// 2√(r²−d²) with 32-bit and 16-bit float targets, AP left/right, and GPU-vs-CPU
// agreement of the CT DRR on the synthetic phantom.  Run: npm run test:gpu
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPlaywright, serve } from './_util.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const page = `<!doctype html><meta charset="utf-8"><canvas id="c" width="128" height="128"></canvas>
<script type="module">
import * as F from '/src/fluoro/index.js';
const out = { checks: [] };
const ok = (name, pass, info) => out.checks.push({ name, pass: !!pass, info });
try {
  const axisDist = (ray) => { const o = ray.origin, d = ray.dir; return Math.abs(o[0] * d[1] - o[1] * d[0]) / Math.hypot(d[0], d[1]); };
  const r = 30, cyl = F.cylinderMesh([0, 0, -80], [0, 0, 80], r, 512);
  for (const halfFloat of [false, true]) {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const R = F.createGLRenderer(cv, { halfFloat });
    R.setMesh(cyl, { heartCenter: [0, 0, 0] });
    for (const alpha of [0, 37]) {
      await R.render({ alpha, beta: 0, body: false });
      const th = R.readTarget('thick');
      const b = F.carmBasis({ alpha, beta: 0, width: 128 });
      let worst = 0, n = 0;
      // central row: GL row 64 from the bottom = canvas row 63 from the top; use pixel centres
      for (const y of [63, 64]) for (let x = 0; x < 128; x++) {
        const ray = F.pixelRay(b, x + 0.5, y + 0.5);
        const dd = axisDist(ray);
        if (dd > r - 1.5) continue;
        const elev = Math.hypot(ray.dir[0], ray.dir[1]);
        const exp = 2 * Math.sqrt(r * r - dd * dd) / elev;
        worst = Math.max(worst, Math.abs(th[x + y * 128] - exp) / exp); n++;
      }
      ok('gpu cylinder thickness ' + (halfFloat ? 'RGBA16F' : (R.floatBlend ? 'R32F' : 'RGBA16F')) + ' alpha=' + alpha, worst < (halfFloat ? 0.02 : 0.01) && n > 40, { worst, n });
    }
    R.dispose();
  }
  // AP: marker on patient left → screen right
  {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const R = F.createGLRenderer(cv);
    R.setMesh(F.cylinderMesh([40, 0, -5], [40, 0, 5], 5, 32), { heartCenter: [0, 0, 0] });
    await R.render({ alpha: 0, beta: 0, body: false });
    const th = R.readTarget('thick'); let sx = 0, sy = 0, s = 0;
    for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) { const v = th[x + y * 128]; sx += v * x; sy += v * y; s += v; }
    ok('gpu AP: patient-left marker on screen right', sx / s > 64 && Math.abs(sy / s - 64) < 3, { cx: sx / s, cy: sy / s });
    R.dispose();
  }
  // CT DRR: GPU vs CPU on the synthetic phantom with lumen mask
  {
    const ct = F.syntheticCTPhantom({ spacing: 1.5 });
    const mask = F.voxelizeMesh(ct.mesh, ct.volume);
    const cv = document.createElement('canvas'); cv.width = cv.height = 96;
    const R = F.createGLRenderer(cv);
    R.setVolume(ct.volume, mask);
    const params = { alpha: -20, beta: 35, iso: ct.heartCenter, width: 96 };
    await R.render(params);
    const g = R.readTarget('line');
    const c = F.lineIntegralImage(F.prepareVolumeScene(ct.volume, mask), params).L;
    let num = 0, den = 0, worst = 0;
    for (let i = 0; i < g.length; i++) { num += Math.abs(g[i] - c[i]); den += Math.abs(c[i]); worst = Math.max(worst, Math.abs(g[i] - c[i])); }
    ok('gpu vs cpu DRR (synthetic CT + mask)', num / den < 0.02, { meanRel: num / den, worstAbs: worst });
    R.dispose();
  }
} catch (e) { out.error = String(e && e.stack || e); }
window.__result = out;
</script>`;

const { chromium } = loadPlaywright();
const { server, url } = await serve(root, { '/__gpu_test.html': page });
const browser = await chromium.launch();
const p = await browser.newPage();
const errors = [];
p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
p.on('pageerror', (e) => errors.push(String(e)));
await p.goto(url + '/__gpu_test.html');
await p.waitForFunction(() => window.__result, null, { timeout: 120000 });
const res = await p.evaluate(() => window.__result);
const info = await p.evaluate(() => { const gl = document.createElement('canvas').getContext('webgl2'); return gl ? gl.getParameter(gl.RENDERER) : 'none'; });
await browser.close(); server.close();
console.log('renderer:', info);
let failed = !!res.error || errors.length > 0;
for (const c of res.checks) { console.log(`${c.pass ? 'ok  ' : 'FAIL'} ${c.name} ${JSON.stringify(c.info)}`); if (!c.pass) failed = true; }
if (res.error) console.log('ERROR', res.error);
if (errors.length) console.log('console errors:', errors);
process.exit(failed ? 1 : 0);
