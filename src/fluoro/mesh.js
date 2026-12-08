// Triangle-mesh helpers: closed tubes, cylinder phantom, the built-in demo
// coronary tree and a tiny STL reader. Meshes are flat Float32Array triangle
// soups (9 floats per triangle) in LPS millimetres, outward (CCW) winding.
// Dependency-free ES module.

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Uniform Catmull–Rom resampling of a polyline (k samples per span). */
export function catmullRom(points, k = 8) {
  if (points.length < 2) return points.slice();
  const out = [];
  const P = (i) => points[Math.max(0, Math.min(points.length - 1, i))];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    for (let s = 0; s < k; s++) {
      const t = s / k, t2 = t * t, t3 = t2 * t;
      const f = (j) => 0.5 * ((2 * p1[j]) + (-p0[j] + p2[j]) * t +
        (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3);
      out.push([f(0), f(1), f(2)]);
    }
  }
  out.push(points[points.length - 1].slice());
  return out;
}

/**
 * Closed (capped) tube along a centreline with a linearly tapering radius.
 * @returns {Float32Array} triangle soup, outward winding.
 */
export function tubeMesh(centerline, r0, r1 = r0, radial = 12, opts = {}) {
  const pts = opts.smooth === false ? centerline : catmullRom(centerline, opts.samples || 6);
  const n = pts.length;
  const T = pts.map((p, i) => norm(sub(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)])));
  // parallel-transport frames
  let a = Math.abs(T[0][0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  let N = norm(cross(cross(T[0], a), T[0]));
  const rings = [];
  for (let i = 0; i < n; i++) {
    const t = T[i];
    N = norm(sub(N, [t[0] * dot(N, t), t[1] * dot(N, t), t[2] * dot(N, t)]));
    const B = cross(t, N);
    const r = r0 + (r1 - r0) * (n > 1 ? i / (n - 1) : 0);
    const ring = [];
    for (let j = 0; j < radial; j++) {
      const th = (j / radial) * Math.PI * 2, c = Math.cos(th) * r, s = Math.sin(th) * r;
      ring.push([pts[i][0] + c * N[0] + s * B[0], pts[i][1] + c * N[1] + s * B[1], pts[i][2] + c * N[2] + s * B[2]]);
    }
    rings.push(ring);
  }
  const tris = [];
  const push = (p, q, r) => tris.push(p[0], p[1], p[2], q[0], q[1], q[2], r[0], r[1], r[2]);
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < radial; j++) {
      const jn = (j + 1) % radial;
      const A = rings[i][j], Bv = rings[i][jn], C = rings[i + 1][j], D = rings[i + 1][jn];
      push(A, Bv, C);
      push(Bv, D, C);
    }
  }
  const c0 = pts[0], c1 = pts[n - 1];
  for (let j = 0; j < radial; j++) {
    const jn = (j + 1) % radial;
    push(c0, rings[0][jn], rings[0][j]);
    push(c1, rings[n - 1][j], rings[n - 1][jn]);
  }
  return new Float32Array(tris);
}

/** Straight capped cylinder from p0 to p1 (test phantom). */
export function cylinderMesh(p0, p1, r, radial = 256) {
  return tubeMesh([p0, p1], r, r, radial, { smooth: false });
}

/** Concatenate triangle soups. */
export function mergeMeshes(list) {
  const total = list.reduce((s, m) => s + m.length, 0);
  const out = new Float32Array(total);
  let o = 0;
  for (const m of list) { out.set(m, o); o += m.length; }
  return out;
}

/** Axis-aligned bounds { min, max, center, size }. */
export function meshBounds(tris) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tris.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = tris[i + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }
  return {
    min, max,
    center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2],
    size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
  };
}

/** Apply p' = f(p) to each vertex, returning a new array. */
export function mapVertices(tris, f) {
  const out = new Float32Array(tris.length);
  for (let i = 0; i < tris.length; i += 3) {
    const p = f([tris[i], tris[i + 1], tris[i + 2]]);
    out[i] = p[0]; out[i + 1] = p[1]; out[i + 2] = p[2];
  }
  return out;
}

/** Flip x and y (RAS ↔ LPS). Reflection count is 2, so winding is preserved. */
export const rasToLps = (tris) => mapVertices(tris, (p) => [-p[0], -p[1], p[2]]);

/** Binary or ASCII STL → Float32Array triangle soup (file coordinates). */
export function parseSTLTriangles(buffer) {
  const view = new DataView(buffer);
  if (buffer.byteLength >= 84) {
    const n = view.getUint32(80, true);
    if (84 + n * 50 === buffer.byteLength) {
      const out = new Float32Array(n * 9);
      let off = 84;
      for (let i = 0; i < n; i++) {
        off += 12;
        for (let k = 0; k < 9; k++) { out[i * 9 + k] = view.getFloat32(off, true); off += 4; }
        off += 2;
      }
      return out;
    }
  }
  const text = new TextDecoder().decode(buffer);
  const v = [];
  const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
  let m;
  while ((m = re.exec(text))) v.push(+m[1], +m[2], +m[3]);
  return new Float32Array(v);
}

// ---------------------------------------------------------------------------
// Built-in demo coronary tree. Same branching recipe and seed as
// src/utils/demoTree.js (procedural, not patient data). Generated in the
// viewer's "scene units" (x = L, y = S, z = A) and mapped to LPS mm.
// ---------------------------------------------------------------------------
export const DEMO_TREE_MM_PER_UNIT = 6;

function seeded(seed) {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}
function branch(start, dir, segments, jitter, rng) {
  const pts = [start.slice()];
  const d = norm(dir);
  for (let i = 0; i < segments; i++) {
    const p = pts[pts.length - 1];
    pts.push([
      p[0] + d[0] * 0.8 + (rng() - 0.5) * jitter * 0.3,
      p[1] + d[1] * 0.8 + (rng() - 0.5) * jitter * 0.15,
      p[2] + d[2] * 0.8 + (rng() - 0.5) * jitter * 0.3,
    ]);
  }
  return pts;
}

/**
 * @returns {{ triangles: Float32Array, vessels: Array<{name, centerline, radius}> }}
 *   LPS millimetres, centred near the origin. `vessels` lists every tube with
 *   its centreline; the named main vessels are LM, LAD, LCx and RCA.
 */
export function demoCoronaryTree(opts = {}) {
  const k = opts.mmPerUnit || DEMO_TREE_MM_PER_UNIT;
  const radial = opts.radial || 12;
  const toLps = (p) => [p[0] * k, -p[2] * k, p[1] * k];
  const rng = seeded(42);
  const vessels = [];
  const add = (name, pts, r0, r1) => vessels.push({ name, centerline: pts.map(toLps), r0: r0 * k, r1: r1 * k });

  // Aortic root stub
  add('Aorta', [[0, 6, 0], [0, 4.5, 0], [0, 3, 0]], 1.2, 0.9);
  const lm = [[0, 3, 0], [0.8, 2.4, 0.3], [1.8, 2.0, 0.5], [2.8, 1.6, 0.4]];
  add('LM', lm, 0.7, 0.55);
  const base = lm[lm.length - 1];
  const lad = branch(base, [0.3, -0.6, 0.5], 12, 0.7, rng);
  add('LAD', lad, 0.45, 0.2);
  for (let i = 3; i < lad.length; i += 3) {
    if (i + 2 < lad.length) add(`D${i / 3}`, branch(lad[i], [0.5, -0.3, 0.3], 4, 0.5, rng), 0.2, 0.08);
  }
  const lcx = branch(base, [0.5, -0.3, -0.5], 10, 0.6, rng);
  add('LCx', lcx, 0.4, 0.18);
  for (let i = 3; i < lcx.length; i += 3) add(`OM${i / 3}`, branch(lcx[i], [0.3, -0.5, -0.2], 4, 0.4, rng), 0.18, 0.07);
  const rca = branch([-0.3, 2.8, 0.2], [-0.5, -0.5, -0.4], 12, 0.6, rng);
  add('RCA', rca, 0.45, 0.2);
  for (let i = 4; i < rca.length; i += 4) add(`RV${i / 4}`, branch(rca[i], [-0.2, -0.5, -0.3], 3, 0.4, rng), 0.15, 0.06);
  add('PDA', branch(rca[rca.length - 1], [0.3, -0.4, 0.4], 5, 0.5, rng), 0.2, 0.08);

  const triangles = mergeMeshes(vessels.map((v) => tubeMesh(v.centerline, v.r0, v.r1, radial)));
  return { triangles, vessels };
}
