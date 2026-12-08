// Build output smoke test: serve dist/, open the app in headless Chromium,
// check the Fluoro pane renders the demo tree with no console errors, then
// load a synthetic coronary STL + matching synthetic CT (generated on the fly
// into a temp dir, never committed) and check the DRR + lumen mask path.
// Run after `npm run build`:  node scripts/verify-app.mjs [outDir]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPlaywright, serve } from './_util.mjs';
import { syntheticCTPhantom, writeNRRD } from '../src/fluoro/index.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = process.argv[2] || path.join(root, 'demo/screenshots');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fluoro-'));
// synthetic CT + the same tree as a binary STL (LPS mm)
const ph = syntheticCTPhantom({ spacing: 1.25 });
fs.writeFileSync(path.join(tmp, 'synthetic_ct.nrrd'), Buffer.from(writeNRRD(ph.volume)));
const n = ph.mesh.length / 9, stl = Buffer.alloc(84 + n * 50);
stl.writeUInt32LE(n, 80);
for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) stl.writeFloatLE(ph.mesh[t * 9 + k], 84 + t * 50 + 12 + k * 4);
fs.writeFileSync(path.join(tmp, 'synthetic_tree.stl'), stl);

const { chromium } = loadPlaywright();
const { server, url } = await serve(path.join(root, 'dist'), { '/': fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8') });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(url + '/');
await page.waitForTimeout(1500);
const label = async () => page.textContent('.fluoro-pane__label');
const results = { initialLabel: await label() };
await page.click('.preset-btn:has-text("RAO CRA")');
await page.waitForTimeout(1200);
results.raoCraLabel = await label();
await page.selectOption('.fluoro-pane select', 'LAD');
await page.waitForTimeout(300);
results.suggested = await page.textContent('.fluoro-pane__sug');
await page.screenshot({ path: path.join(out, 'app_demo_tree.png') });

// STL + CT
await page.setInputFiles('#stl-file-input', path.join(tmp, 'synthetic_tree.stl'));
await page.waitForTimeout(800);
await page.setInputFiles('.fluoro-pane__ct input[accept]', path.join(tmp, 'synthetic_ct.nrrd'));
await page.waitForFunction(() => /Lumen mask|overlap|Could not/.test(document.querySelector('.fluoro-pane__status')?.textContent || ''), null, { timeout: 60000 });
await page.click('.preset-btn:has-text("RAO CRA")');
await page.waitForTimeout(1500);
results.ctStatus = await page.textContent('.fluoro-pane__status');
results.ctMode = await page.textContent('.fluoro-pane__mode');
await page.screenshot({ path: path.join(out, 'app_stl_plus_ct.png') });
await browser.close(); server.close();
fs.rmSync(tmp, { recursive: true, force: true });

console.log(results);
const fail = [];
if (!/RAO 30° · CRA 25°/.test(results.raoCraLabel)) fail.push('label after RAO CRA preset');
if (!/Lumen mask/.test(results.ctStatus)) fail.push('lumen mask not built');
if (!/DRR/.test(results.ctMode)) fail.push('not in DRR mode');
if (errors.length) fail.push('console errors: ' + errors.join(' | '));
console.log(fail.length ? 'FAIL ' + fail.join('; ') : 'ok app verified');
process.exit(fail.length ? 1 : 0);
