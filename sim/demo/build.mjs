// Inline the simulator core and the shared virtual-fluoro core (src/fluoro/) into the
// demo page so it is one self-contained HTML file (no build tool, no npm deps).
// Usage: node sim/demo/build.mjs  ->  sim/demo/index.html
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');

/**
 * Bundle ES modules (relative imports only) into one classic script with a tiny
 * module registry. Each entry's exports become globals of the page script; other
 * modules stay reachable as __m['<repo-relative path>'].
 */
export function bundle(entries, globals) {
  const order = [], seen = new Set();
  const read = (rel) => fs.readFileSync(path.join(repo, rel), 'utf8');
  const res = (rel, spec) => path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
  const deps = (rel, src) => [...src.matchAll(/^(?:import|export)[^;]*?from\s+'(\.[^']+)';/gm)].map((m) => res(rel, m[1]));
  const visit = (rel) => { if (seen.has(rel)) return; seen.add(rel); for (const d of deps(rel, read(rel))) visit(d); order.push(rel); };
  entries.forEach(visit);
  let out = 'const __m = {};\n';
  for (const rel of order) {
    let src = read(rel);
    const exported = [], post = [];
    src = src.replace(/^export \* from '([^']+)';$/gm, (_, s) => { post.push(`Object.assign(__e, __m[${JSON.stringify(res(rel, s))}]);`); return ''; });
    src = src.replace(/^export \{([^}]+)\} from '([^']+)';$/gm, (_, names, s) => {
      for (const n of names.split(',').map((x) => x.trim()).filter(Boolean)) { const [a, b] = n.split(/\s+as\s+/); post.push(`__e[${JSON.stringify(b || a)}] = __m[${JSON.stringify(res(rel, s))}][${JSON.stringify(a)}];`); }
      return '';
    });
    src = src.replace(/^import \{([^}]+)\} from '([^']+)';$/gm, (_, names, s) => `const {${names.replace(/\s+as\s+/g, ': ')}} = __m[${JSON.stringify(res(rel, s))}];`);
    src = src.replace(/^export (async function|function|const|let|class) ([A-Za-z0-9_$]+)/gm, (_, kw, name) => { exported.push(name); return `${kw} ${name}`; });
    if (/^\s*(import|export)\s/m.test(src)) throw new Error(`bundle: unhandled import/export in ${rel}`);
    out += `__m[${JSON.stringify(rel)}] = (() => {\nconst __e = {};\n${src}\n${post.join('\n')}\n${exported.map((n) => `__e.${n} = ${n};`).join('\n')}\nreturn __e;\n})();\n`;
  }
  for (const [rel, names] of Object.entries(globals)) out += `const {${names.join(', ')}} = __m[${JSON.stringify(rel)}];\n`;
  return out;
}

const exportsOf = (rel) => [...fs.readFileSync(path.join(repo, rel), 'utf8').matchAll(/^export (?:async function|function|const|let|class) ([A-Za-z0-9_$]+)/gm)].map((m) => m[1]);

const SIM = ['sim/core/sim.js', 'sim/core/tree.js', 'sim/core/vfluoro.js', 'sim/core/fluoro2d.js'];
const CORE = ['src/fluoro/readers/index.js', 'src/fluoro/syntheticCT.js'];
const globals = {};
for (const rel of SIM) globals[rel] = exportsOf(rel).filter((n) => n !== 'toPNG');
const code = bundle([...SIM, ...CORE], globals)
  + `const FluoroCore = { ...__m['src/fluoro/readers/index.js'], ...__m['src/fluoro/syntheticCT.js'] };\n`
  + `const SAMPLE_TREE = ${fs.readFileSync(path.join(repo, 'sim/data/sample-tree.json'), 'utf8')};\n`;

const tpl = fs.readFileSync(path.join(here, 'template.html'), 'utf8');
if (!tpl.includes('/*__SIM_CORE__*/')) throw new Error('marker missing');
const out = tpl.replace('/*__SIM_CORE__*/', () => code);
fs.writeFileSync(path.join(here, 'index.html'), out);
console.log('wrote sim/demo/index.html', (out.length / 1024).toFixed(0), 'KB');
