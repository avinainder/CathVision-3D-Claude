// Minimal DICOM reader for UNCOMPRESSED CT series (Implicit/Explicit VR Little
// Endian). Compressed transfer syntaxes (JPEG, JPEG-LS, J2K, RLE, deflate) are
// rejected with a clear error. Output volume is in LPS (DICOM's native frame).

const IMPLICIT_LE = '1.2.840.10008.1.2';
const EXPLICIT_LE = '1.2.840.10008.1.2.1';
const LONG_VR = new Set(['OB', 'OD', 'OF', 'OL', 'OW', 'SQ', 'UC', 'UR', 'UT', 'UN', 'OV', 'SV', 'UV']);
const WANT = {
  '00020010': 'transferSyntax', '00080060': 'modality', '0020000E': 'seriesUID',
  '00200032': 'ipp', '00200037': 'iop', '00280010': 'rows', '00280011': 'cols',
  '00280030': 'pixelSpacing', '00280100': 'bitsAllocated', '00280103': 'pixelRep',
  '00281052': 'intercept', '00281053': 'slope', '00280002': 'samples', '00200013': 'instance',
};
const US_TAGS = new Set(['rows', 'cols', 'bitsAllocated', 'pixelRep', 'samples']);

/** Parse one DICOM file → { meta, pixels: Uint8Array view } (pixels undefined if none). */
export function parseDICOM(buffer) {
  const u8 = new Uint8Array(buffer);
  const dv = new DataView(buffer);
  let off = 0;
  if (u8.length > 132 && u8[128] === 0x44 && u8[129] === 0x49 && u8[130] === 0x43 && u8[131] === 0x4d) off = 132;
  const meta = {};
  let explicit = true;
  let switched = false;
  const str = (o, l) => new TextDecoder().decode(u8.subarray(o, o + l)).replace(/[\0 ]+$/, '').trim();

  function readElement(o, expl) {
    const group = dv.getUint16(o, true), elem = dv.getUint16(o + 2, true);
    let vr = null, len, hdr;
    if (group === 0xfffe) return { group, elem, vr, len: dv.getUint32(o + 4, true), hdr: 8 };
    if (expl || group === 0x0002) {
      vr = String.fromCharCode(u8[o + 4], u8[o + 5]);
      if (/^[A-Z]{2}$/.test(vr)) {
        if (LONG_VR.has(vr)) { len = dv.getUint32(o + 8, true); hdr = 12; } else { len = dv.getUint16(o + 6, true); hdr = 8; }
        return { group, elem, vr, len, hdr };
      }
    }
    return { group, elem, vr: null, len: dv.getUint32(o + 4, true), hdr: 8 };
  }
  // skip an undefined-length sequence/item starting at o (content start)
  function skipUndefined(o, expl) {
    let depth = 1;
    while (o < u8.length && depth > 0) {
      const e = readElement(o, expl);
      if (e.group === 0xfffe) {
        if (e.elem === 0xe0dd || e.elem === 0xe00d) { depth--; o += 8; continue; }
        // item start
        o += 8;
        if (e.len === 0xffffffff) depth++; else o += e.len;
        continue;
      }
      o += e.hdr;
      if (e.len === 0xffffffff) { depth++; } else o += e.len;
    }
    return o;
  }

  while (off + 8 <= u8.length) {
    if (!switched && dv.getUint16(off, true) !== 0x0002 && meta.transferSyntax !== undefined) {
      switched = true;
      const ts = meta.transferSyntax;
      if (ts === IMPLICIT_LE) explicit = false;
      else if (ts === EXPLICIT_LE) explicit = true;
      else throw new Error(`DICOM: compressed or unsupported transfer syntax ${ts}; export the series uncompressed`);
    }
    const e = readElement(off, explicit);
    const tag = (e.group.toString(16).padStart(4, '0') + e.elem.toString(16).padStart(4, '0')).toUpperCase();
    const vstart = off + e.hdr;
    if (tag === '7FE00010') {
      if (e.len === 0xffffffff) throw new Error('DICOM: encapsulated (compressed) pixel data is not supported');
      return { meta, pixels: u8.subarray(vstart, vstart + e.len) };
    }
    if (e.len === 0xffffffff) { off = skipUndefined(vstart, explicit); continue; }
    const key = WANT[tag];
    if (key) {
      if (US_TAGS.has(key)) meta[key] = dv.getUint16(vstart, true);
      else {
        const s = str(vstart, e.len);
        meta[key] = ['ipp', 'iop', 'pixelSpacing', 'intercept', 'slope', 'instance'].includes(key) ? s.split('\\').map(Number) : s;
      }
    }
    off = vstart + e.len;
  }
  return { meta, pixels: undefined };
}

/**
 * Assemble a CT volume from DICOM files (ArrayBuffers). Uses the largest series.
 */
export function readDICOMSeries(buffers) {
  const slices = [];
  for (const b of buffers) {
    let p;
    try { p = parseDICOM(b); } catch (err) { if (/transfer syntax|encapsulated/.test(err.message)) throw err; continue; }
    if (p.pixels && p.meta.rows && p.meta.ipp && p.meta.iop) slices.push(p);
  }
  if (!slices.length) throw new Error('DICOM: no readable image slices found');
  const bySeries = new Map();
  for (const s of slices) {
    const k = s.meta.seriesUID || 'default';
    if (!bySeries.has(k)) bySeries.set(k, []);
    bySeries.get(k).push(s);
  }
  const series = [...bySeries.values()].sort((a, b) => b.length - a.length)[0];
  const m0 = series[0].meta;
  const r = m0.iop.slice(0, 3), c = m0.iop.slice(3, 6);
  const nrm = [r[1] * c[2] - r[2] * c[1], r[2] * c[0] - r[0] * c[2], r[0] * c[1] - r[1] * c[0]];
  const pos = (s) => s.meta.ipp[0] * nrm[0] + s.meta.ipp[1] * nrm[1] + s.meta.ipp[2] * nrm[2];
  series.sort((a, b) => pos(a) - pos(b));
  const rows = m0.rows, cols = m0.cols, nz = series.length;
  const gaps = [];
  for (let i = 1; i < nz; i++) gaps.push(pos(series[i]) - pos(series[i - 1]));
  gaps.sort((a, b) => a - b);
  const dz = nz > 1 ? gaps[Math.floor(gaps.length / 2)] || 1 : 1;
  const ps = m0.pixelSpacing || [1, 1]; // [row spacing, column spacing]
  const n = rows * cols;
  let data = new Int16Array(n * nz);
  let useFloat = false;
  for (let z = 0; z < nz; z++) {
    const { meta, pixels } = series[z];
    if ((meta.samples || 1) !== 1) throw new Error('DICOM: colour images are not supported');
    const slope = meta.slope ? meta.slope[0] : 1, inter = meta.intercept ? meta.intercept[0] : 0;
    const bits = meta.bitsAllocated || 16;
    const src = bits === 16
      ? (meta.pixelRep ? new Int16Array(pixels.slice().buffer, 0, n) : new Uint16Array(pixels.slice().buffer, 0, n))
      : new Uint8Array(pixels.slice().buffer, 0, n);
    for (let i = 0; i < n; i++) {
      const v = src[i] * slope + inter;
      if (!useFloat && (v < -32768 || v > 32767 || v !== Math.round(v))) {
        useFloat = true;
        const f = new Float32Array(n * nz); f.set(data); data = f;
      }
      data[z * n + i] = v;
    }
  }
  return {
    dims: [cols, rows, nz],
    spacing: [ps[1], ps[0], Math.abs(dz)],
    origin: series[0].meta.ipp.slice(0, 3),
    direction: [r[0], c[0], nrm[0], r[1], c[1], nrm[1], r[2], c[2], nrm[2]],
    data, unit: 'HU', modality: m0.modality,
  };
}

/** Write one minimal Explicit-VR-LE CT slice (for tests; synthetic data only). */
export function writeDICOMSlice({ rows, cols, pixelSpacing, ipp, iop, pixels, seriesUID = '1.2.3.4', slope = 1, intercept = 0, implicit = false }) {
  const parts = [];
  const pre = new Uint8Array(132); pre.set([0x44, 0x49, 0x43, 0x4d], 128); parts.push(pre);
  const el = (g, e, vr, bytes, forceExplicit) => {
    const expl = forceExplicit || !implicit;
    const long = LONG_VR.has(vr);
    const h = new DataView(new ArrayBuffer(expl ? (long ? 12 : 8) : 8));
    h.setUint16(0, g, true); h.setUint16(2, e, true);
    if (expl) {
      h.setUint8(4, vr.charCodeAt(0)); h.setUint8(5, vr.charCodeAt(1));
      if (long) h.setUint32(8, bytes.length, true); else h.setUint16(6, bytes.length, true);
    } else h.setUint32(4, bytes.length, true);
    parts.push(new Uint8Array(h.buffer), bytes);
  };
  const s = (v) => { let t = String(v); if (t.length % 2) t += ' '; return new TextEncoder().encode(t); };
  const us = (v) => new Uint8Array(new Uint16Array([v]).buffer);
  el(0x0002, 0x0010, 'UI', s(implicit ? IMPLICIT_LE : EXPLICIT_LE), true);
  el(0x0008, 0x0060, 'CS', s('CT'));
  el(0x0020, 0x000e, 'UI', s(seriesUID));
  el(0x0020, 0x0032, 'DS', s(ipp.join('\\')));
  el(0x0020, 0x0037, 'DS', s(iop.join('\\')));
  el(0x0028, 0x0002, 'US', us(1));
  el(0x0028, 0x0010, 'US', us(rows));
  el(0x0028, 0x0011, 'US', us(cols));
  el(0x0028, 0x0030, 'DS', s(pixelSpacing.join('\\')));
  el(0x0028, 0x0100, 'US', us(16));
  el(0x0028, 0x0103, 'US', us(1));
  el(0x0028, 0x1052, 'DS', s(intercept));
  el(0x0028, 0x1053, 'DS', s(slope));
  el(0x7fe0, 0x0010, 'OW', new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength));
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out.buffer;
}
