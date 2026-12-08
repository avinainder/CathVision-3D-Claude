// Web worker entry for the CPU fallback renderer (used when WebGL2 or float
// render targets are unavailable). Messages:
//   { type:'mesh', tris, heartCenter } | { type:'volume', vol, mask } | { type:'clear' }
//   { type:'render', id, params }  →  { type:'frame', id, rgba, width, height }
import { renderCPU, prepareVolumeScene } from './cpuRender.js';
import { fitVolume } from './volume.js';

let meshScene = null, volScene = null;
self.onmessage = (e) => {
  const m = e.data;
  try {
    if (m.type === 'mesh') meshScene = { mesh: m.tris, heartCenter: m.heartCenter };
    else if (m.type === 'volume') volScene = prepareVolumeScene(fitVolume(m.vol, m.maxVoxels || 12e6), m.mask || null);
    else if (m.type === 'clear') { if (m.what !== 'mesh') volScene = null; if (m.what !== 'volume') meshScene = null; }
    else if (m.type === 'render') {
      const r = renderCPU(volScene || meshScene || {}, m.params);
      self.postMessage({ type: 'frame', id: m.id, rgba: r.rgba, width: r.width, height: r.height }, [r.rgba.buffer]);
    }
  } catch (err) {
    self.postMessage({ type: 'error', id: m.id, message: String(err && err.message || err) });
  }
};
