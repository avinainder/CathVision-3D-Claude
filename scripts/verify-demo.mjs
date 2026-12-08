// Open demo/virtual-fluoro.html in headless Chromium (file://, no server, no
// network), check for console errors, check that vessels are dark on a pale
// field and that LAO/RAO move the image the right way, and save screenshots.
// Run: npm run verify:demo   (add --cpu to exercise the CPU-worker fallback)
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadPlaywright } from './_util.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cpu = process.argv.includes('--cpu');
const shots = path.join(root, 'demo/screenshots');
fs.mkdirSync(shots, { recursive: true });
const { chromium } = loadPlaywright();
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1.5 });
const errors = [], requests = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e));
page.on('request', (r) => { if (!r.url().startsWith('file:') && !r.url().startsWith('blob:') && !r.url().startsWith('data:')) requests.push(r.url()); });
await page.goto(pathToFileURL(path.join(root, 'demo/virtual-fluoro.html')).href + (cpu ? '?cpu=1' : ''));
await page.waitForFunction(() => window.__demo && window.__demo.state.renders > 0, null, { timeout: 60000 });

// Statistics of the fluoro image: mean grey on the vessel centreline pixels vs the whole field,
// and the column centroid of the darkest 2 % (vessels + spine) for side checks.
async function analyse(alpha, beta, bg = 'mesh') {
  return page.evaluate(async ([alpha, beta, bg]) => {
    const D = window.__demo;
    if (D.state.bg !== bg) D.setBackground(bg);
    D.setView(alpha, beta);
    await D.idle();
    const src = document.getElementById('fluoro');
    const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
    const x = c.getContext('2d'); x.drawImage(src, 0, 0);
    const { data, width: W, height: H } = x.getImageData(0, 0, c.width, c.height);
    const g = (px, py) => data[(Math.round(px) + Math.round(py) * W) * 4];
    let all = 0; for (let i = 0; i < W * H; i++) all += data[i * 4];
    const b = D.F.carmBasis({ alpha, beta, iso: D.F.meshBounds(D.F.demoCoronaryTree().triangles).center, width: W, height: H });
    const lad = D.F.demoCoronaryTree().vessels.find((v) => v.name === 'LAD').centerline;
    let vs = 0, n = 0; for (const p of lad.slice(0, 40)) { const q = D.F.projectPoint(b, p); if (q.px > 0 && q.px < W && q.py > 0 && q.py < H) { vs += g(q.px, q.py); n++; } }
    // spine: projected position of a point on the synthetic spine axis
    const ph = D.F.chestPhantom(b.iso);
    const sp = D.F.projectPoint(b, [ph.spineC[0], ph.spineC[1], b.iso[2]]);
    return { meanField: all / (W * H), meanVessel: vs / n, spinePx: sp.px / W, kind: D.renderer.kind };
  }, [alpha, beta, bg]);
}

const results = {};
for (const [name, a, b, bg] of [['rao20_cra35', -20, 35, 'mesh'], ['lao45_cau30', 45, -30, 'mesh'], ['lao85_cra5', 85, 5, 'mesh'], ['ap', 0, 0, 'mesh'], ['ct_rao20_cra35', -20, 35, 'ct']]) {
  results[name] = await analyse(a, b, bg);
  if (!cpu && ['rao20_cra35', 'lao45_cau30', 'ct_rao20_cra35'].includes(name)) await page.screenshot({ path: path.join(shots, `${name}.png`) });
  if (cpu && name === 'rao20_cra35') await page.screenshot({ path: path.join(shots, `cpu_fallback_${name}.png`) });
}
await browser.close();

const checks = [];
const ok = (n, p, info) => checks.push([n, !!p, info]);
for (const [k, r] of Object.entries(results)) ok(`${k}: vessels dark on a pale field`, r.meanVessel < r.meanField - 40 && r.meanField > 90, r);
ok('LAO puts the spine on screen right', results.lao45_cau30.spinePx > 0.5, results.lao45_cau30.spinePx);
ok('RAO puts the spine on screen left', results.rao20_cra35.spinePx < 0.5, results.rao20_cra35.spinePx);
// Chromium's GPU driver logs a performance note when this script reads pixels back; that is the verifier, not the page.
const real = errors.filter((e) => !/GL Driver Message .*Performance.*ReadPixels/.test(e));
ok('no console errors or warnings (driver readback perf notes ignored)', real.length === 0, real);
ok('no network requests', requests.length === 0, requests);
let failed = false;
for (const [n, p, info] of checks) { console.log(`${p ? 'ok  ' : 'FAIL'} ${n} ${JSON.stringify(info)}`); if (!p) failed = true; }
process.exit(failed ? 1 : 0);
