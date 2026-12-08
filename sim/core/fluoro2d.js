// Software fluoro frame for the MCP server and tests (no WebGL): the wire lab's
// virtual-fluoro scene (sim/core/vfluoro.js, built on src/fluoro/) as an 8-bit
// grey image with the round detector field.
import { LabFluoro, FOV_MM } from './vfluoro.js';

const cache = new WeakMap();
export function labFluoroFor(anat, size) {
  let f = cache.get(anat);
  if (!f) { f = new LabFluoro(anat, { size }); cache.set(anat, f); }
  return f;
}

/** opts: { size = 256, contrast 0..1, roadmap 0..1 (faint drawn vessels), fov } → { size, pixels, fov } */
export function renderFluoro(env, opts = {}) {
  const N = opts.size || 256;
  const fov = opts.fov || FOV_MM[env.mode] || 150;
  const f = labFluoroFor(env.anat, N).frame(env, { size: N, fov, contrast: opts.contrast ?? 0, hint: opts.roadmap ?? 0 });
  const out = new Uint8ClampedArray(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const k = y * N + x;
    const rr = Math.hypot((x + 0.5 - N / 2) / (N / 2), (y + 0.5 - N / 2) / (N / 2));
    out[k] = rr > 0.98 ? 5 : f.rgba[k * 4] * (1 - 0.18 * rr * rr);
  }
  return { size: N, pixels: out, fov };
}

// Minimal grayscale PNG encoder (Node only; needs zlib).
export async function toPNG({ size, pixels }) {
  const zlib = await import('node:zlib');
  const raw = Buffer.alloc((size + 1) * size);
  for (let y = 0; y < size; y++) { raw[y * (size + 1)] = 0; Buffer.from(pixels.buffer, pixels.byteOffset + y * size, size).copy(raw, y * (size + 1) + 1); }
  const crcTable = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = (buf) => { let c = -1; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (type, data) => {
    const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, data])));
    return Buffer.concat([len, t, data, c]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
