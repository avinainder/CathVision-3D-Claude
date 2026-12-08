// Analytic chest phantom: soft synthetic body, lungs, spine and heart shadow,
// used behind mesh-only angiograms and to extend a CT beyond its field of view.
// Every structure is a quadric, so the line integral along a ray is exact and
// it rotates correctly with the C-arm. Dependency-free ES module.

export const MU_WATER = 0.019; // 1/mm, effective ~70 keV fluoro beam

/**
 * Build phantom parameters around a heart centre (LPS mm).
 * opts.mode: 'chest' (body + lungs + spine + heart) or 'body' (body + spine only,
 * used for the part of a ray outside a CT volume).
 * opts.body: { center:[x,y], radii:[rx,ry] } to override the body ellipse.
 */
export function chestPhantom(heart = [0, 0, 0], opts = {}) {
  const [hx, hy, hz] = heart;
  const bodyC = opts.body?.center || [hx - 25, hy + 35];
  const bodyR = opts.body?.radii || [165, 112];
  const spineC = [bodyC[0], bodyC[1] + bodyR[1] * 0.62, 0];
  return {
    mode: opts.mode || 'chest',
    muWater: MU_WATER,
    bodyC: [bodyC[0], bodyC[1], 0],
    bodyR: [bodyR[0], bodyR[1], 1],
    lungRC: [bodyC[0] - 78, bodyC[1] - 8, hz + 55],
    lungRR: [62, 78, 125],
    lungLC: [bodyC[0] + 80, bodyC[1] - 8, hz + 60],
    lungLR: [58, 76, 120],
    heartC: [hx, hy, hz],
    heartR: [66, 56, 62],
    spineC,
    spineR: [17, 17, 1],
    lungMu: -0.78 * MU_WATER,   // lung ≈ 0.22 × water
    spineMu: 0.85 * MU_WATER,   // cortical/trabecular mix above water
  };
}

// Ray/quadric chord helpers. Return [t0, t1] (t0 > t1 means empty).
function ellipsoidInterval(c, r, o, d) {
  const ox = (o[0] - c[0]) / r[0], oy = (o[1] - c[1]) / r[1], oz = (o[2] - c[2]) / r[2];
  const dx = d[0] / r[0], dy = d[1] / r[1], dz = d[2] / r[2];
  const a = dx * dx + dy * dy + dz * dz;
  const b = ox * dx + oy * dy + oz * dz;
  const cc = ox * ox + oy * oy + oz * oz - 1;
  const disc = b * b - a * cc;
  if (disc <= 0 || a < 1e-12) return [1, 0];
  const s = Math.sqrt(disc);
  return [(-b - s) / a, (-b + s) / a];
}
function cylinderInterval(c, r, o, d) {
  // elliptic cylinder along S (z), infinite
  const ox = (o[0] - c[0]) / r[0], oy = (o[1] - c[1]) / r[1];
  const dx = d[0] / r[0], dy = d[1] / r[1];
  const a = dx * dx + dy * dy;
  const b = ox * dx + oy * dy;
  const cc = ox * ox + oy * oy - 1;
  if (a < 1e-12) return cc < 0 ? [-1e9, 1e9] : [1, 0];
  const disc = b * b - a * cc;
  if (disc <= 0) return [1, 0];
  const s = Math.sqrt(disc);
  return [(-b - s) / a, (-b + s) / a];
}
const ilen = (I, lo, hi) => Math.max(0, Math.min(I[1], hi) - Math.max(I[0], lo));
const ioverlap = (A, B, lo, hi) =>
  Math.max(0, Math.min(A[1], B[1], hi) - Math.max(A[0], B[0], lo));

/**
 * Line integral ∫μ dl of the phantom along o + t·d, t ∈ [0, tmax].
 * If `exclude` = [b0, b1] is given, the part of the ray inside that interval
 * is skipped (used when a CT volume covers it).
 */
export function phantomLineIntegral(ph, o, d, tmax, exclude) {
  const seg = (I) => {
    const full = ilen(I, 0, tmax);
    return exclude ? full - ioverlap(I, exclude, 0, tmax) : full;
  };
  const segOv = (A, B) => {
    const full = ioverlap(A, B, 0, tmax);
    if (!exclude) return full;
    const lo = Math.max(A[0], B[0]), hi = Math.min(A[1], B[1]);
    return full - ioverlap([lo, hi], exclude, 0, tmax);
  };
  const body = cylinderInterval(ph.bodyC, ph.bodyR, o, d);
  let L = ph.muWater * seg(body);
  L += ph.spineMu * seg(cylinderInterval(ph.spineC, ph.spineR, o, d));
  if (ph.mode === 'chest') {
    const heart = ellipsoidInterval(ph.heartC, ph.heartR, o, d);
    const lr = ellipsoidInterval(ph.lungRC, ph.lungRR, o, d);
    const ll = ellipsoidInterval(ph.lungLC, ph.lungLR, o, d);
    L += ph.lungMu * (seg(lr) - segOv(lr, heart) + seg(ll) - segOv(ll, heart));
  }
  return L;
}

/** GLSL source of the same integral (WebGL2 / GLSL ES 3.00). */
export const PHANTOM_GLSL = /* glsl */ `
uniform vec3 uPhBodyC, uPhBodyR, uPhSpineC, uPhSpineR;
uniform vec3 uPhLungRC, uPhLungRR, uPhLungLC, uPhLungLR, uPhHeartC, uPhHeartR;
uniform float uPhMuWater, uPhLungMu, uPhSpineMu;
uniform int uPhMode; // 0 none, 1 chest, 2 body+spine
vec2 phEll(vec3 c, vec3 r, vec3 o, vec3 d) {
  vec3 oo = (o - c) / r, dd = d / r;
  float a = dot(dd, dd), b = dot(oo, dd), cc = dot(oo, oo) - 1.0;
  float disc = b * b - a * cc;
  if (disc <= 0.0) return vec2(1.0, 0.0);
  float s = sqrt(disc);
  return vec2((-b - s) / a, (-b + s) / a);
}
vec2 phCyl(vec3 c, vec3 r, vec3 o, vec3 d) {
  vec2 oo = (o.xy - c.xy) / r.xy, dd = d.xy / r.xy;
  float a = dot(dd, dd), b = dot(oo, dd), cc = dot(oo, oo) - 1.0;
  if (a < 1e-12) return cc < 0.0 ? vec2(-1e9, 1e9) : vec2(1.0, 0.0);
  float disc = b * b - a * cc;
  if (disc <= 0.0) return vec2(1.0, 0.0);
  float s = sqrt(disc);
  return vec2((-b - s) / a, (-b + s) / a);
}
float phLen(vec2 I, float tmax, vec2 ex) {
  float full = max(0.0, min(I.y, tmax) - max(I.x, 0.0));
  float ov = max(0.0, min(min(I.y, ex.y), tmax) - max(max(I.x, ex.x), 0.0));
  return full - ov;
}
vec2 phAnd(vec2 A, vec2 B) { return vec2(max(A.x, B.x), min(A.y, B.y)); }
// ex = excluded interval (vec2(1,0) for none)
float phantomIntegral(vec3 o, vec3 d, float tmax, vec2 ex) {
  if (uPhMode == 0) return 0.0;
  float L = uPhMuWater * phLen(phCyl(uPhBodyC, uPhBodyR, o, d), tmax, ex);
  L += uPhSpineMu * phLen(phCyl(uPhSpineC, uPhSpineR, o, d), tmax, ex);
  if (uPhMode == 1) {
    vec2 h = phEll(uPhHeartC, uPhHeartR, o, d);
    vec2 lr = phEll(uPhLungRC, uPhLungRR, o, d);
    vec2 ll = phEll(uPhLungLC, uPhLungLR, o, d);
    L += uPhLungMu * (phLen(lr, tmax, ex) - phLen(phAnd(lr, h), tmax, ex)
                    + phLen(ll, tmax, ex) - phLen(phAnd(ll, h), tmax, ex));
  }
  return L;
}
// density at a point (for padding voxels outside the CT reconstruction circle)
float phantomMuAt(vec3 p) {
  if (uPhMode == 0) return 0.0;
  vec2 q = (p.xy - uPhBodyC.xy) / uPhBodyR.xy;
  return dot(q, q) < 1.0 ? uPhMuWater : 0.0;
}
`;

/** Upload phantom uniforms. `ph` may be null (no background). */
export function setPhantomUniforms(gl, prog, ph) {
  const loc = (n) => gl.getUniformLocation(prog, n);
  gl.uniform1i(loc('uPhMode'), !ph ? 0 : ph.mode === 'chest' ? 1 : 2);
  if (!ph) return;
  for (const [u, k] of [
    ['uPhBodyC', 'bodyC'], ['uPhBodyR', 'bodyR'], ['uPhSpineC', 'spineC'], ['uPhSpineR', 'spineR'],
    ['uPhLungRC', 'lungRC'], ['uPhLungRR', 'lungRR'], ['uPhLungLC', 'lungLC'], ['uPhLungLR', 'lungLR'],
    ['uPhHeartC', 'heartC'], ['uPhHeartR', 'heartR'],
  ]) gl.uniform3fv(loc(u), ph[k]);
  gl.uniform1f(loc('uPhMuWater'), ph.muWater);
  gl.uniform1f(loc('uPhLungMu'), ph.lungMu);
  gl.uniform1f(loc('uPhSpineMu'), ph.spineMu);
}

export function phantomMuAt(ph, p) {
  if (!ph) return 0;
  const qx = (p[0] - ph.bodyC[0]) / ph.bodyR[0], qy = (p[1] - ph.bodyC[1]) / ph.bodyR[1];
  return qx * qx + qy * qy < 1 ? ph.muWater : 0;
}
