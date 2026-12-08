// NRRD reader (attached header; raw or gzip encoding; 3-D scalar). Output is LPS.
import { gunzip } from './gunzip.js';

const TYPES = {
  'signed char': Int8Array, 'int8': Int8Array, 'int8_t': Int8Array, 'char': Int8Array,
  'uchar': Uint8Array, 'unsigned char': Uint8Array, 'uint8': Uint8Array, 'uint8_t': Uint8Array,
  'short': Int16Array, 'short int': Int16Array, 'signed short': Int16Array, 'signed short int': Int16Array, 'int16': Int16Array, 'int16_t': Int16Array,
  'ushort': Uint16Array, 'unsigned short': Uint16Array, 'unsigned short int': Uint16Array, 'uint16': Uint16Array, 'uint16_t': Uint16Array,
  'int': Int32Array, 'signed int': Int32Array, 'int32': Int32Array, 'int32_t': Int32Array,
  'uint': Uint32Array, 'unsigned int': Uint32Array, 'uint32': Uint32Array, 'uint32_t': Uint32Array,
  'float': Float32Array, 'double': Float64Array,
};

const vecs = (s) => [...s.matchAll(/\(([^)]*)\)|none/g)].map((m) => (m[1] === undefined ? null : m[1].split(',').map(Number)));

export async function readNRRD(buffer) {
  const u8 = new Uint8Array(buffer);
  // header ends at first blank line
  let end = -1;
  for (let i = 0; i < Math.min(u8.length - 1, 1 << 20); i++) {
    if (u8[i] === 10 && u8[i + 1] === 10) { end = i + 2; break; }
    if (u8[i] === 10 && u8[i + 1] === 13 && u8[i + 2] === 10) { end = i + 3; break; }
  }
  if (end < 0) throw new Error('NRRD: header terminator not found');
  const header = new TextDecoder().decode(u8.subarray(0, end));
  if (!header.startsWith('NRRD')) throw new Error('not a NRRD file');
  const f = {};
  for (const line of header.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^([^:]+):=?\s*(.*)$/);
    if (m) f[m[1].trim().toLowerCase()] = m[2].trim();
  }
  if (f['data file'] || f['datafile']) throw new Error('NRRD: detached data files (.nhdr) are not supported; save as a single .nrrd');
  const T = TYPES[(f.type || '').toLowerCase()];
  if (!T) throw new Error(`NRRD: unsupported type "${f.type}"`);
  const dim = +f.dimension;
  const sizes = f.sizes.split(/\s+/).map(Number);
  if (dim !== 3) throw new Error(`NRRD: expected a 3-D scalar volume, got dimension ${dim}`);
  const enc = (f.encoding || 'raw').toLowerCase();
  let body = u8.subarray(end);
  if (enc === 'gzip' || enc === 'gz') body = await gunzip(body);
  else if (enc !== 'raw') throw new Error(`NRRD: unsupported encoding "${enc}"`);
  const n = sizes[0] * sizes[1] * sizes[2];
  const bytes = n * T.BYTES_PER_ELEMENT;
  if (body.length < bytes) throw new Error('NRRD: data shorter than header says');
  const copy = body.slice(body.length - bytes); // skip any 'byte skip' prefix
  if (T.BYTES_PER_ELEMENT > 1 && (f.endian || 'little') === 'big') {
    const s = T.BYTES_PER_ELEMENT;
    for (let i = 0; i < copy.length; i += s) copy.subarray(i, i + s).reverse();
  }
  const data = new T(copy.buffer, copy.byteOffset, n);

  let dirs = f['space directions'] ? vecs(f['space directions']) : null;
  let spacing, direction;
  if (dirs && dirs.length === 3 && dirs.every(Boolean)) {
    spacing = dirs.map((d) => Math.hypot(...d));
    direction = [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => dirs[c][r] / spacing[c]));
  } else {
    spacing = (f.spacings || '1 1 1').split(/\s+/).map(Number);
    direction = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  }
  let origin = f['space origin'] ? vecs(f['space origin'])[0] : [0, 0, 0];
  const space = (f.space || 'left-posterior-superior').toLowerCase();
  if (space === 'right-anterior-superior' || space === 'ras') {
    origin = [-origin[0], -origin[1], origin[2]];
    for (let c = 0; c < 3; c++) { direction[c] = -direction[c]; direction[3 + c] = -direction[3 + c]; }
  } else if (!(space === 'left-posterior-superior' || space === 'lps')) {
    throw new Error(`NRRD: unsupported space "${f.space}"`);
  }
  return { dims: sizes, spacing, origin, direction, data, unit: 'HU' };
}

/** Minimal NRRD writer (raw, little endian, LPS) — used by tests and export. */
export function writeNRRD(vol) {
  const typeName = { Int16Array: 'short', Uint8Array: 'uchar', Float32Array: 'float', Int32Array: 'int', Uint16Array: 'ushort' }[vol.data.constructor.name];
  const D = vol.direction, s = vol.spacing;
  const col = (c) => `(${[0, 1, 2].map((r) => D[r * 3 + c] * s[c]).join(',')})`;
  const head = `NRRD0004\ntype: ${typeName}\ndimension: 3\nspace: left-posterior-superior\nsizes: ${vol.dims.join(' ')}\nspace directions: ${col(0)} ${col(1)} ${col(2)}\nkinds: domain domain domain\nendian: little\nencoding: raw\nspace origin: (${vol.origin.join(',')})\n\n`;
  const h = new TextEncoder().encode(head);
  const d = new Uint8Array(vol.data.buffer, vol.data.byteOffset, vol.data.byteLength);
  const out = new Uint8Array(h.length + d.length);
  out.set(h); out.set(d, h.length);
  return out.buffer;
}
