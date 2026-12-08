// NIfTI-1 reader (.nii, .nii.gz). NIfTI world is RAS; output is converted to LPS.
import { gunzip, isGzip } from './gunzip.js';

const DT = { 2: Uint8Array, 4: Int16Array, 8: Int32Array, 16: Float32Array, 64: Float64Array, 256: Int8Array, 512: Uint16Array, 768: Uint32Array };

export async function readNIfTI(buffer) {
  let u8 = new Uint8Array(buffer);
  if (isGzip(u8)) u8 = await gunzip(u8);
  let dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let le = true;
  if (dv.getInt32(0, true) !== 348) { if (dv.getInt32(0, false) === 348) le = false; else throw new Error('not a NIfTI-1 file (NIfTI-2 is not supported)'); }
  const i16 = (o) => dv.getInt16(o, le), f32 = (o) => dv.getFloat32(o, le);
  const ndim = i16(40);
  const dims = [i16(42), i16(44), i16(46)];
  if (ndim < 3 || (ndim > 3 && i16(48) > 1)) throw new Error('NIfTI: expected a 3-D volume');
  const datatype = i16(70);
  const T = DT[datatype];
  if (!T) throw new Error(`NIfTI: unsupported datatype ${datatype}`);
  const pixdim = [f32(80), f32(84), f32(88)];
  const voxOffset = Math.max(352, Math.round(f32(108)));
  let slope = f32(112), inter = f32(116);
  if (!slope) { slope = 1; inter = inter || 0; }
  const qform = i16(252), sform = i16(254);
  let A; // row-major 3×4, index → RAS
  if (sform > 0) {
    A = []; for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) A.push(f32(280 + r * 16 + c * 4));
  } else if (qform > 0) {
    const b = f32(256), c = f32(260), d = f32(264);
    const a = Math.sqrt(Math.max(0, 1 - (b * b + c * c + d * d)));
    const qfac = f32(76) < 0 ? -1 : 1;
    const R = [a * a + b * b - c * c - d * d, 2 * (b * c - a * d), 2 * (b * d + a * c),
      2 * (b * c + a * d), a * a + c * c - b * b - d * d, 2 * (c * d - a * b),
      2 * (b * d - a * c), 2 * (c * d + a * b), a * a + d * d - c * c - b * b];
    const s = [pixdim[0], pixdim[1], pixdim[2] * qfac];
    A = [R[0] * s[0], R[1] * s[1], R[2] * s[2], f32(268), R[3] * s[0], R[4] * s[1], R[5] * s[2], f32(272), R[6] * s[0], R[7] * s[1], R[8] * s[2], f32(276)];
  } else {
    A = [pixdim[0], 0, 0, 0, 0, pixdim[1], 0, 0, 0, 0, pixdim[2], 0];
  }
  // RAS → LPS: negate first two rows
  for (let c = 0; c < 4; c++) { A[c] = -A[c]; A[4 + c] = -A[4 + c]; }
  const spacing = [0, 1, 2].map((c) => Math.hypot(A[c], A[4 + c], A[8 + c]));
  const direction = [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => A[r * 4 + c] / spacing[c]));
  const origin = [A[3], A[7], A[11]];
  const n = dims[0] * dims[1] * dims[2];
  const raw = u8.slice(voxOffset, voxOffset + n * T.BYTES_PER_ELEMENT);
  if (!le && T.BYTES_PER_ELEMENT > 1) for (let i = 0; i < raw.length; i += T.BYTES_PER_ELEMENT) raw.subarray(i, i + T.BYTES_PER_ELEMENT).reverse();
  let data = new T(raw.buffer, 0, n);
  if (slope !== 1 || inter !== 0) {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = data[i] * slope + inter;
    data = out;
  }
  return { dims, spacing, origin, direction, data, unit: 'HU' };
}
