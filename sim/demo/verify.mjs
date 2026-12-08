// Headless-Chromium check of the wire lab page: no console errors with and
// without WebGL, wire visible on the core-rendered fluoro, roadmap overlay, CT
// DRR background from the synthetic CT phantom + sample tree. Saves screenshots.
// Playwright is preinstalled in the dev container (not a project dependency).
// Usage: node sim/demo/build.mjs && node sim/demo/verify.mjs [outDir]
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(process.argv[2] || path.join(here, 'screenshots'));
fs.mkdirSync(outDir, { recursive: true });
function loadPlaywright() {
  const require = createRequire(import.meta.url);
  try { return require('playwright'); } catch { return require(path.join(execSync('npm root -g').toString().trim(), 'playwright')); }
}
const { chromium } = loadPlaywright();
const url = pathToFileURL(path.join(here, 'index.html')).href;
const fails = [];
const check = (ok, msg) => { console.log(ok ? 'ok  ' : 'FAIL', msg); if (!ok) fails.push(msg); };

async function open(browser, label) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  const errors = [];
  // THREE_JS=path/to/three.min.js (r128, e.g. from `npm pack three@0.128.0`) serves the CDN file locally
  // where cdnjs is unreachable; it is the same file the page loads from cdnjs.
  if (process.env.THREE_JS) await page.route('**/three.js/r128/three.min.js', (r) => r.fulfill({ path: process.env.THREE_JS, contentType: 'text/javascript' }));
  page.on('requestfailed', (r) => errors.push('request failed: ' + r.url()));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.wireLab && window.wireLab.frame, null, { timeout: 30000 });
  return { page, errors, label };
}
// advance the wire `n` steps toward the target with the scripted policy (no UI timers)
const advance = (page, n) => page.evaluate((n) => {
  const { env } = window.wireLab; const memo = {};
  for (let i = 0; i < n; i++) { const a = scriptedPolicyForPage(env.observe(), memo); if (!a) break; env.step(a); }
  window.wireLab.state.contrast = 0; window.wireLab.draw();
  return env.observe();
}, n);
const setView = (page, v) => page.evaluate((v) => { window.wireLab.env.setView(v); window.wireLab.state.contrast = 0; window.wireLab.draw(); }, v);
// pixels the wire, tip and guide darken by > 8 grey levels (same frame with devices off, no noise)
const wireStats = (page) => page.evaluate(() => {
  const { fluoro, env, frame } = window.wireLab;
  const a = fluoro.frame(env, { size: frame.size, noise: 0 }), b = fluoro.frame(env, { size: frame.size, noise: 0, devices: false });
  let dark = 0; for (let i = 0; i < a.rgba.length; i += 4) if (b.rgba[i] - a.rgba[i] > 8) dark++;
  return { size: frame.size, dark };
});

// the CDN (three.js) and Google Fonts go through the environment's HTTPS proxy, if any
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const launch = (args = []) => chromium.launch({ args, ...(proxy ? { proxy: { server: proxy, bypass: '127.0.0.1,localhost' } } : {}) });
const browser = await launch();
try {
  // 1) default (WebGL 3D pane if the browser has it)
  const A = await open(browser, 'webgl');
  await A.page.addScriptTag({ content: 'window.scriptedPolicyForPage = (o, m) => { /* same as sim scriptedPolicy */ return window.__sp(o, m); };' });
  await A.page.evaluate(() => { window.__sp = (o, m) => window.wireLab.policy(o, m); });
  await A.page.evaluate(() => { window.wireLab.env.reset({ target: 'mid LAD', view: 'RAO 20 CRA 35' }); });
  const o1 = await advance(A.page, 16);
  check(o1.tip.segment === 'LAD' && !o1.reached, `wire mid-advance in the LAD (${o1.tip.location}, ${o1.distance_to_target_mm} mm to go)`);
  await setView(A.page, 'RAO 20 CRA 35');
  const s1 = await wireStats(A.page);
  check(s1.dark > 20, `RAO 20 CRA 35 frame shows the wire, tip and guide (${s1.dark} px darkened)`);
  await A.page.locator('.mons').screenshot({ path: path.join(outDir, 'lab_rao20_cra35.png') });
  await setView(A.page, 'LAO 45 CAU 30');
  await A.page.locator('.mons').screenshot({ path: path.join(outDir, 'lab_lao45_cau30.png') });
  // roadmap: inject + hold at RAO 20 CRA 35, then advance the wire further under it
  await setView(A.page, 'RAO 20 CRA 35');
  await A.page.click('#bRoad');
  await advance(A.page, 6);
  const rm = await A.page.evaluate(() => ({ on: window.wireLab.state.roadmapOn, tag: getComputedStyle(document.getElementById('rmTag')).display }));
  check(rm.on && rm.tag === 'block', 'roadmap held and shown over live fluoro');
  await A.page.locator('.mons').screenshot({ path: path.join(outDir, 'lab_roadmap_rao20_cra35.png') });
  await setView(A.page, 'LAO 45 CAU 30');
  const rm2 = await A.page.evaluate(() => window.wireLab.state.roadmapOn);
  check(!rm2, 'moving the C-arm clears the roadmap');
  // TAVR mode
  await A.page.click('#mTav');
  await A.page.evaluate(() => { const { env } = window.wireLab; for (let i = 0; i < 45; i++) env.step([1, 0]); window.wireLab.state.contrast = 0.6; window.wireLab.draw(); });
  await A.page.locator('.mons').screenshot({ path: path.join(outDir, 'lab_tavr_ap_cau10.png') });
  // CT DRR: synthetic CT phantom + matching sample tree
  await A.page.click('#bSynCT');
  await A.page.waitForFunction(() => window.wireLab.state.ct, null, { timeout: 60000 });
  await A.page.evaluate(() => { window.wireLab.env.reset({ target: 'mid LAD', view: 'RAO 20 CRA 35' }); });
  const o3 = await advance(A.page, 10);
  check(o3.tip.segment === 'LAD' || o3.tip.segment === 'LM', `CT mode: wire in ${o3.tip.location}`);
  await A.page.evaluate(() => { window.wireLab.state.contrast = 0.8; window.wireLab.draw(); });
  await A.page.locator('.mons').screenshot({ path: path.join(outDir, 'lab_ct_phantom_rao20_cra35.png') });
  console.log('3D pane on WebGL:', await A.page.evaluate(() => window.wireLab.hasGL));
  check(A.errors.length === 0, `no console errors (WebGL run): ${A.errors.join(' | ')}`);
  await A.page.close();

  // 2) no WebGL at all
  const ctx = await launch(['--disable-webgl', '--disable-webgl2', '--disable-3d-apis']);
  try {
    const B = await open(ctx, 'no-webgl');
    await B.page.evaluate(() => { window.__sp = (o, m) => window.wireLab.policy(o, m); window.scriptedPolicyForPage = window.__sp; });
    await B.page.evaluate(() => { window.wireLab.env.reset({ target: 'mid RCA', view: 'LAO 30' }); });
    await advance(B.page, 15);
    const s2 = await wireStats(B.page);
    check(s2.dark > 20, `no-WebGL: fluoro renders with a visible wire (${s2.dark} px)`);
    await B.page.locator('.mons').screenshot({ path: path.join(outDir, 'lab_nowebgl_lao30.png') });
    check(B.errors.length === 0, `no console errors (no-WebGL run): ${B.errors.join(' | ')}`);
  } finally { await ctx.close(); }
} finally { await browser.close(); }
console.log(fails.length ? `${fails.length} check(s) failed` : 'all checks passed', '→', outDir);
process.exit(fails.length ? 1 : 0);
