// Render DRRs of a local CT file (e.g. 3D Slicer's public "CTACardio" sample)
// with the WebGL2 path in headless Chromium. The CT is read from disk at run
// time and never copied into the repo.
//   node scripts/render-ct-sample.mjs /path/to/CTACardio.nrrd [outDir] [--demo-tree]
// --demo-tree drops the procedural demo tree at the heart as an ILLUSTRATIVE
// lumen mask (it is not that patient's anatomy) to exercise the mask path at scale.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPlaywright, serve } from './_util.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [ctPath, outDir = path.join(root, 'demo/screenshots')] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const demoTree = process.argv.includes('--demo-tree');
if (!ctPath) { console.error('usage: node scripts/render-ct-sample.mjs CT.nrrd|CT.nii.gz [outDir] [--demo-tree]'); process.exit(2); }
const page = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#000">
<canvas id="c" width="512" height="512"></canvas>
<script type="module">
import * as F from '/src/fluoro/index.js';
const buf = await (await fetch('/__ct')).arrayBuffer();
const vol = await F.loadVolumeFromFiles([{ name: ${JSON.stringify(path.basename(ctPath))}, arrayBuffer: async () => buf }]);
const vb = F.volumeBounds(vol);
// heart centre: the CT's centre shifted ~2 cm anterior-left is close enough for framing
const iso = [vb.center[0] + 15, vb.center[1] - 15, vb.center[2] + 20];
let mask = null;
if (${demoTree}) {
  const t = F.demoCoronaryTree();
  const c = F.meshBounds(t.triangles).center;
  mask = F.voxelizeMesh(F.mapVertices(t.triangles, (p) => [p[0] - c[0] + iso[0], p[1] - c[1] + iso[1], p[2] - c[2] + iso[2]]), vol);
}
const R = F.createGLRenderer(document.getElementById('c'));
const used = R.setVolume(vol, mask);
window.__render = async (alpha, beta) => { await R.render({ alpha, beta, iso }); return { dims: vol.dims, used: used.dims, mask: mask && mask.dims }; };
window.__ready = true;
</script>`;
const { chromium } = loadPlaywright();
const { server, url } = await serve(root, { '/__ct.html': page, '/__ct': fs.readFileSync(ctPath) });
const browser = await chromium.launch();
const p = await browser.newPage({ viewport: { width: 512, height: 512 } });
const errors = [];
p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
p.on('pageerror', (e) => errors.push(String(e)));
await p.goto(url + '/__ct.html');
await p.waitForFunction(() => window.__ready, null, { timeout: 180000 });
const tag = demoTree ? '_demotree' : '';
for (const [name, a, b] of [['rao20_cra35', -20, 35], ['lao45_cau30', 45, -30]]) {
  const info = await p.evaluate(([a, b]) => window.__render(a, b), [a, b]);
  await p.screenshot({ path: path.join(outDir, `ctacardio${tag}_${name}.png`) });
  console.log(name, info);
}
await browser.close(); server.close();
if (errors.length) { console.error(errors); process.exit(1); }
