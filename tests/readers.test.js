import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readNRRD, writeNRRD } from '../src/fluoro/readers/nrrd.js';
import { readNIfTI } from '../src/fluoro/readers/nifti.js';
import { readDICOMSeries, writeDICOMSlice } from '../src/fluoro/readers/dicom.js';
import { loadVolumeFromFiles } from '../src/fluoro/readers/index.js';
import { makeVolume, volumeAffine, applyAffine } from '../src/fluoro/volume.js';

const synth = () => {
  const v = makeVolume([7, 5, 4], [0.8, 0.9, 2.5], [-10, 20, -30]);
  for (let i = 0; i < v.data.length; i++) v.data[i] = (i * 37) % 2000 - 1000;
  return v;
};
const gzip = async (u8) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());

test('NRRD raw round trip (LPS)', async () => {
  const v = synth();
  const r = await readNRRD(writeNRRD(v));
  assert.deepEqual(r.dims, v.dims);
  assert.deepEqual([...r.data], [...v.data]);
  r.spacing.forEach((s, i) => assert.ok(Math.abs(s - v.spacing[i]) < 1e-9));
  assert.deepEqual(r.origin, v.origin);
});

test('NRRD gzip + RAS space is converted to LPS', async () => {
  const v = synth();
  const head = `NRRD0004\ntype: short\ndimension: 3\nspace: right-anterior-superior\nsizes: 7 5 4\nspace directions: (0.8,0,0) (0,0.9,0) (0,0,2.5)\nendian: little\nencoding: gzip\nspace origin: (10,-20,-30)\n\n`;
  const body = await gzip(new Uint8Array(v.data.buffer));
  const buf = new Uint8Array(head.length + body.length);
  buf.set(new TextEncoder().encode(head)); buf.set(body, head.length);
  const r = await readNRRD(buf.buffer);
  assert.deepEqual([...r.data], [...v.data]);
  assert.deepEqual(r.origin, [-10, 20, -30]);
  assert.deepEqual(r.direction.map((x) => x + 0), [-1, 0, 0, 0, -1, 0, 0, 0, 1]);
});

function niftiBuffer(v, { gz = false } = {}) {
  const hdr = new DataView(new ArrayBuffer(352));
  hdr.setInt32(0, 348, true);
  [3, ...v.dims, 1, 1, 1, 1].forEach((d, i) => hdr.setInt16(40 + i * 2, d, true));
  hdr.setInt16(70, 4, true); hdr.setInt16(72, 16, true);
  [1, ...v.spacing].forEach((d, i) => hdr.setFloat32(76 + i * 4, d, true));
  hdr.setFloat32(108, 352, true);
  hdr.setFloat32(112, 1, true); hdr.setFloat32(116, 0, true);
  hdr.setInt16(254, 1, true); // sform
  // RAS affine equivalent to LPS volume v (identity directions): negate x,y
  const rows = [[-v.spacing[0], 0, 0, -v.origin[0]], [0, -v.spacing[1], 0, -v.origin[1]], [0, 0, v.spacing[2], v.origin[2]]];
  rows.forEach((r, ri) => r.forEach((x, c) => hdr.setFloat32(280 + ri * 16 + c * 4, x, true)));
  const out = new Uint8Array(352 + v.data.byteLength);
  out.set(new Uint8Array(hdr.buffer)); out.set(new Uint8Array(v.data.buffer), 352);
  return out;
}

test('NIfTI-1 (.nii and .nii.gz) with RAS sform → LPS', async () => {
  const v = synth();
  for (const gz of [false, true]) {
    let buf = niftiBuffer(v);
    if (gz) buf = await gzip(buf);
    const r = await readNIfTI(buf.buffer);
    assert.deepEqual(r.dims, v.dims);
    assert.deepEqual([...r.data], [...v.data]);
    const A = volumeAffine(r).i2w, B = volumeAffine(v).i2w;
    for (const p of [[0, 0, 0], [6, 4, 3]]) {
      const a = applyAffine(A, p), b = applyAffine(B, p);
      a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 1e-4, `${a} vs ${b}`));
    }
  }
});

test('DICOM series (explicit & implicit VR LE), shuffled slices, rescale', () => {
  for (const implicit of [false, true]) {
    const rows = 6, cols = 8, nz = 5;
    const files = [];
    for (let z = 0; z < nz; z++) {
      const px = new Int16Array(rows * cols);
      for (let i = 0; i < px.length; i++) px[i] = 1000 + z * 10 + i; // stored values
      files.push(writeDICOMSlice({ rows, cols, pixelSpacing: [0.7, 0.6], ipp: [-50, -40, 100 + z * 1.25], iop: [1, 0, 0, 0, 1, 0], pixels: px, intercept: -1024, implicit }));
    }
    files.reverse();
    const v = readDICOMSeries(files);
    assert.deepEqual(v.dims, [cols, rows, nz]);
    assert.deepEqual(v.spacing, [0.6, 0.7, 1.25]);
    assert.deepEqual(v.origin, [-50, -40, 100]);
    assert.equal(v.data[0], 1000 - 1024);
    assert.equal(v.data[rows * cols * 2 + 3], 1000 + 20 + 3 - 1024);
  }
});

test('compressed DICOM is rejected with a clear message', () => {
  const buf = writeDICOMSlice({ rows: 2, cols: 2, pixelSpacing: [1, 1], ipp: [0, 0, 0], iop: [1, 0, 0, 0, 1, 0], pixels: new Int16Array(4) });
  // patch transfer syntax to JPEG baseline (same length, padded)
  const u8 = new Uint8Array(buf);
  const ts = new TextEncoder().encode('1.2.840.10008.1.2.4.50');
  const at = u8.findIndex((_, i) => u8[i] === 0x31 && u8[i + 1] === 0x2e && u8[i + 2] === 0x32 && u8[i + 3] === 0x2e && u8[i + 4] === 0x38);
  const len = new DataView(buf).getUint16(at - 2, true);
  const patched = new Uint8Array(u8.length - len + ts.length);
  patched.set(u8.subarray(0, at)); patched.set(ts, at); patched.set(u8.subarray(at + len), at + ts.length);
  new DataView(patched.buffer).setUint16(at - 2, ts.length, true);
  assert.throws(() => readDICOMSeries([patched.buffer]), /transfer syntax/);
});

// Public sample (3D Slicer "CTACardio"), only if downloaded locally. Never committed.
const CTA = process.env.CTACARDIO_NRRD;
test('public sample CTACardio.nrrd loads (optional)', { skip: !CTA || !fs.existsSync(CTA) ? 'set CTACARDIO_NRRD to run' : false }, async () => {
  const buf = fs.readFileSync(CTA);
  const v = await loadVolumeFromFiles([{ name: 'CTACardio.nrrd', arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) }]);
  assert.deepEqual(v.dims, [512, 512, 321]);
  let mx = -1e9; for (let i = 0; i < v.data.length; i += 97) mx = Math.max(mx, v.data[i]);
  assert.ok(mx > 300, 'contrast / bone present');
});
