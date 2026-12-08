// Dump the synthetic anatomy from sim/core/sim.js as plain JSON for the Lumen builder.
// Usage: node sim/lumen/export_anatomy.mjs > sim/lumen/anatomy.json
import { buildAnatomy, SIM_VERSION } from '../core/sim.js';
const a = buildAnatomy();
const r3 = (p) => p.map((v) => Math.round(v * 1000) / 1000);
const segs = {};
for (const id of a.order) {
  const s = a.segs[id];
  segs[id] = { name: s.name, tree: s.tree, parent: s.parent ?? null, attach_idx: s.parent ? s.attachIdx ?? null : null,
    points_mm: s.pts.map(r3), radius_mm: s.radius.map((v) => Math.round(v * 1000) / 1000) };
}
const R = a.root;
console.log(JSON.stringify({
  generator: SIM_VERSION, synthetic: true, source: a.source,
  segments: segs,
  root: { annulus_centre_mm: r3(R.A0), annulus_normal: r3(R.a), lca_ostium_mm: r3(R.ostL), rca_ostium_mm: r3(R.ostR),
    ascending_start_idx: R.ascIdx, arch_start_idx: R.archStart },
}));
