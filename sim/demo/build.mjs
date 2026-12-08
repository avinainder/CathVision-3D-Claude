// Inline the simulator core into the demo page so it is one self-contained HTML file.
// Usage: node sim/demo/build.mjs  ->  sim/demo/index.html
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const core = fs.readFileSync(path.join(here, '../core/sim.js'), 'utf8')
  .replace(/^import .*$/gm, '')
  .replace(/^export (const|function|class) /gm, '$1 ');
const tpl = fs.readFileSync(path.join(here, 'template.html'), 'utf8');
if (!tpl.includes('/*__SIM_CORE__*/')) throw new Error('marker missing');
const out = tpl.replace('/*__SIM_CORE__*/', () => core);
fs.writeFileSync(path.join(here, 'index.html'), out);
console.log('wrote sim/demo/index.html', (out.length / 1024).toFixed(0), 'KB');
