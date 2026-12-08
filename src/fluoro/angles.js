// C-arm angle core. Dependency-free ES module.
//
// ONE convention for the whole fluoro package (DICOM patient frame, LPS, mm):
//
//   d(α, β) = ( sin α · cos β,  −cos α · cos β,  sin β )
//
// is the unit vector from the isocentre towards the DETECTOR.
//   α > 0 = LAO, α < 0 = RAO   (primary angle, rotation about the patient S axis)
//   β > 0 = CRAN, β < 0 = CAUD (secondary angle, tilt towards the head)
// AP (α = β = 0) puts the detector anterior: d = (0, −1, 0).
//
// The image is displayed head-up, as seen from the detector, detector rotation 0:
//   u = ∂d/∂α / cos β = ( cos α,  sin α,  0 )                  → screen right
//   v = ∂d/∂β         = ( −sin α sin β,  cos α sin β,  cos β ) → screen up
// (u, v, d) is right-handed (u × v = d). In AP, u = +L, so a marker on the
// patient's left appears on the screen's right, as on a cath-lab monitor.

export const DEG = Math.PI / 180;

/** Primary/secondary angles in degrees → unit direction isocentre→detector (LPS). */
export function anglesToDirection(alphaDeg, betaDeg) {
  const a = alphaDeg * DEG;
  const b = betaDeg * DEG;
  return [Math.sin(a) * Math.cos(b), -Math.cos(a) * Math.cos(b), Math.sin(b)];
}

/**
 * Unit (or any non-zero) direction isocentre→detector (LPS) → { alpha, beta } in degrees.
 * alpha in (−180, 180], beta in [−90, 90]. At the poles (β = ±90) alpha is 0.
 */
export function directionToAngles(d) {
  const n = Math.hypot(d[0], d[1], d[2]) || 1;
  const x = d[0] / n, y = d[1] / n, z = d[2] / n;
  const beta = Math.asin(Math.max(-1, Math.min(1, z))) / DEG;
  const h = Math.hypot(x, y);
  const alpha = h < 1e-9 ? 0 : Math.atan2(x, -y) / DEG;
  return { alpha, beta };
}

/** Screen axes for a C-arm view: u = screen right, v = screen up, d = towards detector. */
export function viewAxes(alphaDeg, betaDeg) {
  const a = alphaDeg * DEG;
  const b = betaDeg * DEG;
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
  return {
    d: [sa * cb, -ca * cb, sb],
    u: [ca, sa, 0],
    v: [-sa * sb, ca * sb, cb],
  };
}

/** Split signed angles into cath-lab labels. */
export function angleLabels(alphaDeg, betaDeg) {
  return {
    primary: { label: alphaDeg < 0 ? 'RAO' : 'LAO', value: Math.abs(alphaDeg) },
    secondary: { label: betaDeg > 0 ? 'CRA' : 'CAU', value: Math.abs(betaDeg) },
  };
}

/**
 * Monitor-style label, e.g. "RAO 20° · CRA 35°". Rounds to whole degrees.
 * Zero primary is shown as "AP"; zero secondary is omitted ("LAO 30°") unless
 * opts.always is set.
 */
export function formatAngles(alphaDeg, betaDeg, opts = {}) {
  const a = Math.round(alphaDeg);
  const b = Math.round(betaDeg);
  const p = a === 0 ? 'AP' : `${a < 0 ? 'RAO' : 'LAO'} ${Math.abs(a)}°`;
  if (b === 0 && !opts.always) return p;
  const s = `${b > 0 ? 'CRA' : 'CAU'} ${Math.abs(b)}°`;
  return `${p} · ${s}`;
}

/**
 * Parse "RAO 20 CRA 35", "LAO 45° · CAU 30°", "AP" → { alpha, beta } (degrees).
 */
export function parseAngles(text) {
  let alpha = 0, beta = 0;
  const re = /(RAO|LAO|CRA|CRAN|CAU|CAUD)\s*(-?\d+(?:\.\d+)?)/gi;
  let m;
  while ((m = re.exec(text))) {
    const v = parseFloat(m[2]);
    const k = m[1].toUpperCase();
    if (k === 'RAO') alpha = -v;
    else if (k === 'LAO') alpha = v;
    else if (k.startsWith('CRA')) beta = v;
    else beta = -v;
  }
  return { alpha, beta };
}
