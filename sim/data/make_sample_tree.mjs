// Writes sim/data/sample-tree.json: the fluoro core's procedural demo coronary
// tree (src/fluoro/mesh.js demoCoronaryTree, seeded, not patient data) as a
// centreline tree. It is the same tree syntheticCTPhantom() puts in its
// synthetic CT, so the pair exercises the CT DRR background end to end.
// Usage: node sim/data/make_sample_tree.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { demoCoronaryTree, catmullRom } from '../../src/fluoro/mesh.js';
import { treeFromVessels, loadTree } from '../core/tree.js';

export function sampleTree() {
  const { vessels } = demoCoronaryTree();
  const tree = treeFromVessels(vessels, {
    skip: ['Aorta'], smooth: (c) => catmullRom(c, 6),
    source: 'Synthetic: src/fluoro demoCoronaryTree (procedural, seed 42), matches syntheticCTPhantom(). Not patient data.',
  });
  tree.targets = {
    'proximal LAD': { seg: 'LAD', frac: 0.2 }, 'mid LAD': { seg: 'LAD', frac: 0.5 }, 'distal LAD': { seg: 'LAD', frac: 0.85 },
    'D1': { seg: 'D1', frac: 0.7 }, 'mid LCx': { seg: 'LCx', frac: 0.5 }, 'OM1': { seg: 'OM1', frac: 0.7 },
    'mid RCA': { seg: 'RCA', frac: 0.5 }, 'distal RCA': { seg: 'RCA', frac: 0.85 }, 'PDA': { seg: 'PDA', frac: 0.6 },
  };
  return tree;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const tree = sampleTree();
  loadTree(tree); // validates
  const out = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sample-tree.json');
  fs.writeFileSync(out, JSON.stringify(tree));
  console.log('wrote', out, tree.segments.length, 'segments', (fs.statSync(out).size / 1024).toFixed(0), 'KB');
  console.log(tree.segments.map((s) => `${s.id}<-${s.parent}@${s.attachIdx}`).join(' '));
}
