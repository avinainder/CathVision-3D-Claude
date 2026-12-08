// Renderer facade: WebGL2 when available, otherwise the CPU renderer in a web
// worker at 256×256 (or inline if no worker factory is given).
import { createGLRenderer, supportsWebGL2Fluoro } from './glRenderer.js';
import { renderCPU, prepareVolumeScene } from './cpuRender.js';
import { meshBounds } from './mesh.js';
import { fitVolume } from './volume.js';
import { carmBasis } from './geometry.js';
import { resolveParams } from './render-params.js';

/**
 * @param {HTMLCanvasElement} canvas
 * @param {object} [opts] { forceCPU, workerFactory: () => Worker, cpuSize = 256, maxVoxels }
 * @returns renderer with setMesh / setVolume / setMask / clearVolume / render(params) → Promise
 */
export function createFluoroRenderer(canvas, opts = {}) {
  if (!opts.forceCPU && supportsWebGL2Fluoro()) {
    try { return createGLRenderer(canvas, opts); } catch (err) { console.warn('[fluoro] WebGL2 path failed, using CPU fallback:', err.message); }
  }
  return createCPURenderer(canvas, opts);
}

export function createCPURenderer(canvas, opts = {}) {
  const size = opts.cpuSize || 256;
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  let worker = null;
  try { worker = opts.workerFactory ? opts.workerFactory() : null; } catch (err) { console.warn('[fluoro] worker failed, rendering inline:', err.message); }
  let meshScene = null, volScene = null, hasVol = false, hasMesh = false;
  let busy = false, pending = null, nextId = 1;
  const waiters = new Map();

  const draw = (rgba, w, h) => ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer || rgba), w, h), 0, 0);
  if (worker) {
    worker.onmessage = (e) => {
      const m = e.data;
      const done = waiters.get(m.id); waiters.delete(m.id);
      if (m.type === 'frame') draw(m.rgba, m.width, m.height);
      else console.warn('[fluoro] worker:', m.message);
      busy = false;
      if (done) done();
      if (pending) { const p = pending; pending = null; api.render(p.params).then(p.resolve); }
    };
  }

  const api = {
    kind: worker ? 'cpu-worker' : 'cpu-inline',
    setMesh(tris, o = {}) {
      const heartCenter = o.heartCenter || meshBounds(tris).center;
      hasMesh = true;
      if (worker) worker.postMessage({ type: 'mesh', tris, heartCenter });
      else meshScene = { mesh: tris, heartCenter };
    },
    clearMesh() { hasMesh = false; if (worker) worker.postMessage({ type: 'clear', what: 'mesh' }); else meshScene = null; },
    setVolume(vol, mask) {
      hasVol = true;
      if (worker) worker.postMessage({ type: 'volume', vol, mask: mask || null, maxVoxels: opts.cpuMaxVoxels });
      else volScene = prepareVolumeScene(fitVolume(vol, opts.cpuMaxVoxels || 12e6), mask || null);
      this._vol = vol;
    },
    setMask(mask) { if (this._vol) api.setVolume(this._vol, mask); },
    clearVolume() { hasVol = false; this._vol = null; if (worker) worker.postMessage({ type: 'clear', what: 'volume' }); else volScene = null; },
    get hasVolume() { return hasVol; },
    get hasMesh() { return hasMesh; },
    render(params = {}) {
      const p = resolveParams({ ...params, width: size, height: size });
      const b = carmBasis(p);
      if (!worker) {
        const r = renderCPU(volScene || meshScene || {}, p);
        draw(r.rgba, r.width, r.height);
        return Promise.resolve(b);
      }
      if (busy) {
        return new Promise((resolve) => { if (pending) pending.resolve(b); pending = { params, resolve: () => resolve(b) }; });
      }
      busy = true;
      const id = nextId++;
      return new Promise((resolve) => { waiters.set(id, () => resolve(b)); worker.postMessage({ type: 'render', id, params: p }); });
    },
    dispose() { if (worker) worker.terminate(); },
  };
  return api;
}
