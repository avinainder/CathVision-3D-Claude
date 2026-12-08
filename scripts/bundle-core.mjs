// Bundle src/fluoro/*.js into one classic-script string with a tiny module
// registry (no dependencies, no build tool). Used to inline the core into the
// single-file demo page and its CPU-fallback worker.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/fluoro');

export function bundleCore(entry = 'index.js') {
  const order = [];
  const seen = new Set();
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
  const deps = (rel, src) => [...src.matchAll(/^(?:import|export)[^;]*?from\s+'(\.[^']+)';/gm)].map((m) => path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1])));
  const visit = (rel) => {
    if (seen.has(rel)) return; seen.add(rel);
    const src = read(rel);
    for (const d of deps(rel, src)) visit(d);
    order.push(rel);
  };
  visit(entry);
  let out = '"use strict";\nconst __m = {};\n';
  for (const rel of order) {
    if (rel === 'cpuWorker.js') continue;
    let src = read(rel);
    const exported = [];
    const pre = [];
    const resolve = (spec) => path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
    // re-exports
    src = src.replace(/^export \* from '([^']+)';$/gm, (_, s) => { pre.push(`Object.assign(__e, __m[${JSON.stringify(resolve(s))}]);`); return ''; });
    src = src.replace(/^export \{([^}]+)\} from '([^']+)';$/gm, (_, names, s) => {
      for (const n of names.split(',').map((x) => x.trim()).filter(Boolean)) {
        const [a, b] = n.split(/\s+as\s+/); pre.push(`__e[${JSON.stringify(b || a)}] = __m[${JSON.stringify(resolve(s))}][${JSON.stringify(a)}];`);
      }
      return '';
    });
    src = src.replace(/^import \{([^}]+)\} from '([^']+)';$/gm, (_, names, s) => `const {${names.replace(/\s+as\s+/g, ': ')}} = __m[${JSON.stringify(resolve(s))}];`);
    src = src.replace(/^export (async function|function|const|let|class) ([A-Za-z0-9_$]+)/gm, (_, kw, name) => { exported.push(name); return `${kw} ${name}`; });
    if (/^\s*(import|export)\s/m.test(src)) throw new Error(`bundle: unhandled import/export in ${rel}`);
    out += `__m[${JSON.stringify(rel)}] = (() => {\nconst __e = {};\n${src}\n${pre.join('\n')}\n${exported.map((n) => `__e.${n} = ${n};`).join('\n')}\nreturn __e;\n})();\n`;
  }
  return out;
}

export const workerGlue = fs.readFileSync(path.join(root, 'cpuWorker.js'), 'utf8')
  .replace(/^import \{([^}]+)\} from '\.\/cpuRender\.js';$/m, 'const {$1} = __m["cpuRender.js"];')
  .replace(/^import \{([^}]+)\} from '\.\/volume\.js';$/m, 'const {$1} = __m["volume.js"];');
