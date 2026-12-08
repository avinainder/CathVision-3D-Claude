// Build demo/virtual-fluoro.html: one self-contained file with the src/fluoro
// core inlined (no build tool, no network). Run: npm run build:demo
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundleCore, workerGlue } from './bundle-core.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tpl = fs.readFileSync(path.join(root, 'scripts/demo-template.html'), 'utf8');
const core = bundleCore();
if (/<\/script/i.test(core + workerGlue)) throw new Error('core contains </script>');
const html = tpl.replace('/*__FLUORO_CORE__*/', () => core).replace('/*__WORKER_GLUE__*/', () => workerGlue);
fs.mkdirSync(path.join(root, 'demo'), { recursive: true });
fs.writeFileSync(path.join(root, 'demo/virtual-fluoro.html'), html);
console.log(`demo/virtual-fluoro.html written (${(html.length / 1024).toFixed(0)} kB)`);
