// Software synthetic-fluoro projector (no WebGL). Used by the MCP server, tests and
// thumbnails. Beer-Lambert style: each object adds path length through a tube of its
// radius; the image is exp(-mu * thickness) per object, multiplied together.
import { carmBasis, project, V } from './sim.js';

export function renderFluoro(env, opts = {}) {
  const N = opts.size || 256;
  const fov = opts.fov || (env.mode === 'tavr' ? 190 : 150); // mm across at isocentre
  const contrast = opts.contrast ?? 0; // 0..1 vessel opacification
  const roadmap = opts.roadmap ?? 0;
  const basis = carmBasis(env.view);
  const iso = env.iso;
  const img = new Float32Array(N * N).fill(1);
  const px = N / fov;
  const toPx = (p) => { const q = project(p, basis, iso); return [N / 2 + q[0] * px, N / 2 - q[1] * px, q[2]]; };

  function tube(pts, radii, mu) {
    const th = new Float32Array(N * N);
    const P = pts.map(toPx);
    for (let i = 1; i < P.length; i++) {
      const a = P[i - 1], b = P[i];
      const r = (Array.isArray(radii) ? radii[i] : radii) * px;
      const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0]) - r - 1)), x1 = Math.min(N - 1, Math.ceil(Math.max(a[0], b[0]) + r + 1));
      const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1]) - r - 1)), y1 = Math.min(N - 1, Math.ceil(Math.max(a[1], b[1]) + r + 1));
      const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1e-9;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        let t = ((x + 0.5 - a[0]) * dx + (y + 0.5 - a[1]) * dy) / L2; t = Math.max(0, Math.min(1, t));
        const ex = a[0] + t * dx - x - 0.5, ey = a[1] + t * dy - y - 0.5;
        const d2 = ex * ex + ey * ey;
        const rr = Math.max(r, 0.6);
        if (d2 < rr * rr) {
          const chord = 2 * Math.sqrt(rr * rr - d2) / px; // mm
          const k = y * N + x; if (chord > th[k]) th[k] = chord;
        }
      }
    }
    for (let k = 0; k < N * N; k++) if (th[k] > 0) img[k] *= Math.exp(-mu * th[k]);
  }

  // body background: spine column and heart shadow
  const spine = [];
  for (let y = -160; y <= 160; y += 4) spine.push([0, y, -100]);
  tube(spine, 18, 0.012);
  const H = env.anat.heart;
  const hs = [];
  for (let s = -0.1; s <= 1.0; s += 0.05) hs.push(V.add(H.B, V.mul(H.L, s * H.H)));
  tube(hs, hs.map((_, i) => H.rAt(Math.min(1, Math.max(0, i * 0.05 - 0.1))) * 0.95 + 4), 0.0028);

  const tree = env.mode === 'tavr' ? 'aorta' : env.anat.segs[env.rootSeg].tree;
  for (const id of env.anat.order) {
    const s = env.anat.segs[id];
    if (id === 'LV') continue;
    const own = s.tree === tree;
    const level = own ? Math.max(contrast, roadmap) : roadmap * 0.5;
    if (level <= 0.001) continue;
    tube(s.pts, s.radius, (id === 'AO' ? 0.018 : 0.32) * level);
  }
  // calcified valve (TAVR)
  if (env.mode === 'tavr') {
    const R = env.anat.root;
    for (let k = 0; k < 18; k++) {
      const psi = k * 20 + 7 * Math.sin(k * 3.1);
      const c = V.add(V.add(R.A0, V.mul(R.a, 2 + 3 * Math.abs(Math.sin(k)))), V.mul(R.cuspDir(psi), 7 + 3 * Math.cos(k * 1.7)));
      tube([c, V.add(c, V.mul(R.a, 2.5))], 1.3, 0.35);
    }
  }
  tube(env.catheterPolyline(), 1.0, 0.5);
  const w = env.wirePolyline();
  tube(w, 0.22, 3.0);
  const tipN = Math.min(w.length, env.mode === 'tavr' ? 8 : 30);
  tube(w.slice(w.length - tipN), 0.3, 6.0);

  // detector look: lift blacks, noise, circular field
  const out = new Uint8ClampedArray(N * N);
  let seed = (env.stepCount * 7919 + 13) >>> 0;
  const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return ((seed >>> 0) % 10000) / 10000; };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const k = y * N + x;
    const rx = (x - N / 2) / (N / 2), ry = (y - N / 2) / (N / 2), rr = Math.hypot(rx, ry);
    let v = 0.12 + 0.78 * img[k];
    v *= 1 - 0.25 * rr * rr;
    v += (rnd() - 0.5) * 0.06;
    if (rr > 0.98) v = 0.02;
    out[k] = Math.max(0, Math.min(255, v * 255));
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
