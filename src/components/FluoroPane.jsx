import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createFluoroRenderer, directionToAngles, formatAngles, carmBasis, projectPoint,
  foreshortening, foreshorteningColor, voxelizeMesh, volumeBounds, rasToLps, loadVolumeFromFiles,
} from '../fluoro/index.js';
import { sceneToLPS, sceneDirToLPS } from '../utils/fluoroModel';
import { getSuggestedAngle } from '../utils/suggestedAngle';

const NAMED = ['LM', 'LAD', 'LCx', 'RCA'];
const workerFactory = () => new Worker(new URL('../fluoro/cpuWorker.js', import.meta.url), { type: 'module' });

/**
 * Cath-lab style virtual angiogram that follows the 3D camera live.
 * Mesh-only (STL/demo tree) by default; with a CT loaded it draws a DRR with
 * the STL voxelised into a lumen mask on the CT grid.
 */
export default function FluoroPane({ engineRef, model, measurements, onGoToAngle }) {
  const canvasRef = useRef(null);
  const overlayRef = useRef(null);
  const rendererRef = useRef(null);
  const [view, setView] = useState({ alpha: 0, beta: 0 });
  const [iodine, setIodine] = useState(0.35);
  const [segment, setSegment] = useState('');
  const [ct, setCt] = useState(null); // { volume, name, mask, note }
  const [stlIsRAS, setStlIsRAS] = useState(false);
  const [status, setStatus] = useState('');
  const [kind, setKind] = useState('');
  const versionRef = useRef(0);

  // renderer lifetime
  useEffect(() => {
    const r = createFluoroRenderer(canvasRef.current, { workerFactory });
    rendererRef.current = r;
    setKind(r.kind);
    return () => { r.dispose(); rendererRef.current = null; };
  }, []);

  // mesh
  useEffect(() => {
    const r = rendererRef.current;
    if (!r) return;
    if (model) r.setMesh(model.trisLPS, { heartCenter: model.center }); else r.clearMesh();
    versionRef.current++;
  }, [model]);

  // CT + lumen mask
  useEffect(() => {
    const r = rendererRef.current;
    if (!r) return;
    if (!ct) { if (r.hasVolume) r.clearVolume(); versionRef.current++; return; }
    let mask = null, note = '';
    if (model && !model.isDemo) {
      const tris = stlIsRAS ? rasToLps(model.trisLPS) : model.trisLPS;
      const vb = volumeBounds(ct.volume);
      const mb = model.bounds;
      const overlap = [0, 1, 2].every((a) => mb.max[a] > vb.min[a] && mb.min[a] < vb.max[a]);
      if (!overlap) note = 'STL does not overlap the CT: are they in the same patient frame? Showing the CT without a lumen mask.';
      else {
        const t0 = performance.now();
        mask = voxelizeMesh(tris, ct.volume);
        note = mask ? `Lumen mask ${mask.dims.join('×')} on the CT grid (${(performance.now() - t0).toFixed(0)} ms).` : 'Voxelisation produced an empty mask.';
      }
    } else note = 'The demo tree is not in this CT’s frame, so no lumen mask: load the matching coronary STL.';
    r.setVolume(ct.volume, mask);
    setStatus(note);
    versionRef.current++;
  }, [ct, model, stlIsRAS]);

  // follow the 3D camera
  useEffect(() => {
    let raf, busy = false, lastKey = '';
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const engine = engineRef.current, r = rendererRef.current;
      if (!engine || !r || busy) return;
      const cam = engine.camera.position, tgt = engine.controller.state.target;
      const { alpha, beta } = directionToAngles(sceneDirToLPS({ x: cam.x - tgt.x, y: cam.y - tgt.y, z: cam.z - tgt.z }));
      const iso = ct && (!model || model.isDemo) ? volumeBounds(ct.volume).center : model ? sceneToLPS(model, tgt) : [0, 0, 0];
      const key = [alpha.toFixed(2), beta.toFixed(2), iso.map((v) => v.toFixed(1)).join(','), iodine, versionRef.current].join('|');
      if (key === lastKey) return;
      lastKey = key;
      busy = true;
      r.render({ alpha, beta, iso, iodineMu: iodine, seed: (Math.random() * 1000) | 0 }).then(() => {
        busy = false;
        setView((v) => (Math.round(v.alpha) === Math.round(alpha) && Math.round(v.beta) === Math.round(beta) && v.iso?.join() === iso.join() ? v : { alpha, beta, iso }));
      });
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [engineRef, model, ct, iodine]);

  // segments: named demo vessels + the measure tool's segments
  const segments = useMemo(() => {
    const list = [];
    if (model?.vessels) for (const v of model.vessels) if (NAMED.includes(v.name)) list.push({ id: v.name, label: v.name, points: v.centerline });
    if (model) (measurements || []).forEach((m, i) => list.push({ id: `m${m.id}`, label: `Measurement ${i + 1}`, points: [sceneToLPS(model, m.p1), sceneToLPS(model, m.p2)] }));
    return list;
  }, [model, measurements]);
  const seg = segments.find((s) => s.id === segment) || null;
  const fs = seg ? foreshortening(seg.points, view.alpha, view.beta) : null;
  const suggestion = useMemo(() => getSuggestedAngle({ segment: seg?.points }), [seg]);

  // foreshortening tint overlay
  useEffect(() => {
    const ov = overlayRef.current;
    if (!ov) return;
    const ctx = ov.getContext('2d');
    ctx.clearRect(0, 0, ov.width, ov.height);
    if (!seg || !fs || !view.iso) return;
    const b = carmBasis({ alpha: view.alpha, beta: view.beta, iso: view.iso, width: ov.width, height: ov.height });
    ctx.lineCap = 'round';
    ctx.lineWidth = 5;
    for (let i = 1; i < seg.points.length; i++) {
      const p = projectPoint(b, seg.points[i - 1]), q = projectPoint(b, seg.points[i]);
      ctx.strokeStyle = foreshorteningColor(fs.perSegment[i - 1]) + '99';
      ctx.beginPath(); ctx.moveTo(p.px, p.py); ctx.lineTo(q.px, q.py); ctx.stroke();
    }
  }, [seg, fs, view]);

  const loadCT = async (files) => {
    if (!files?.length) return;
    setStatus('Reading CT…');
    try {
      const volume = await loadVolumeFromFiles(files);
      setCt({ volume, name: files.length > 1 ? `${files.length} DICOM files` : files[0].name });
    } catch (err) {
      setStatus(`Could not read CT: ${err.message}`);
    }
  };

  return (
    <div className="fluoro-pane glass-panel">
      <div className="fluoro-pane__screen">
        <canvas ref={canvasRef} width={512} height={512} className="fluoro-pane__canvas" />
        <canvas ref={overlayRef} width={512} height={512} className="fluoro-pane__canvas" />
        <div className="fluoro-pane__label">{formatAngles(view.alpha, view.beta, { always: true })}</div>
        <div className="fluoro-pane__mode">{ct ? 'DRR · CT' : 'Virtual angio · STL'}</div>
        <div className="fluoro-pane__kind">{kind === 'webgl2' ? 'WebGL2' : 'CPU fallback 256²'}</div>
      </div>
      <div className="fluoro-pane__controls">
        <label className="fluoro-pane__row">
          <span>Iodine</span>
          <input type="range" min="0" max="1" step="0.01" value={iodine} onChange={(e) => setIodine(+e.target.value)} />
          <span className="fluoro-pane__val">μ {iodine.toFixed(2)}</span>
        </label>
        <label className="fluoro-pane__row">
          <span>Segment</span>
          <select value={segment} onChange={(e) => setSegment(e.target.value)}>
            <option value="">None</option>
            {segments.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
          {fs && <span className="fluoro-pane__val" style={{ color: foreshorteningColor(fs.percent) }}>FS {fs.percent.toFixed(0)}%</span>}
        </label>
        <div className="fluoro-pane__row">
          <span>Suggested</span>
          <span className="fluoro-pane__sug">{suggestion ? formatAngles(suggestion.alpha, suggestion.beta, { always: true }) : 'pick a segment'}</span>
          <button className="preset-btn" disabled={!suggestion} onClick={() => suggestion && onGoToAngle(suggestion.alpha, suggestion.beta)}>Go</button>
        </div>
        <div className="fluoro-pane__row fluoro-pane__ct">
          <label className="preset-btn">CT file<input type="file" accept=".nrrd,.nii,.gz" hidden onChange={(e) => { loadCT([...e.target.files]); e.target.value = ''; }} /></label>
          <label className="preset-btn">DICOM folder<input type="file" webkitdirectory="" multiple hidden onChange={(e) => { loadCT([...e.target.files]); e.target.value = ''; }} /></label>
          {ct && <button className="preset-btn" onClick={() => { setCt(null); setStatus(''); }}>Clear CT</button>}
          {ct && <label className="fluoro-pane__check"><input type="checkbox" checked={stlIsRAS} onChange={(e) => setStlIsRAS(e.target.checked)} /> STL is RAS</label>}
        </div>
        {(ct || status) && <div className="fluoro-pane__status">{ct ? `${ct.name} · ${ct.volume.dims.join('×')}. ` : ''}{status}</div>}
      </div>
    </div>
  );
}
