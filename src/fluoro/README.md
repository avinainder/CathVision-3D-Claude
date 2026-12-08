# Virtual fluoro core (`src/fluoro/`)

Dependency-free ES modules for virtual X-ray (fluoroscopy / angiography) from a
coronary mesh (STL) and optionally a CT volume. No npm dependencies; copy the
folder into another project as-is. Browser features used: WebGL2 +
`EXT_color_buffer_float` (GPU path), Web Workers (CPU fallback),
`DecompressionStream` (gzip NRRD / NIfTI). Everything except the renderers also
runs in Node ≥ 18.

## One angle convention

```
d(α, β) = ( sin α cos β,  −cos α cos β,  sin β )     unit vector isocentre → detector, DICOM LPS
α > 0 = LAO, α < 0 = RAO          β > 0 = CRAN, β < 0 = CAUD
u = ( cos α, sin α, 0 )                  screen right
v = ( −sin α sin β, cos α sin β, cos β ) screen up        (u × v = d)
```

Image head-up, detector rotation 0, viewed from the detector: in AP a marker on
the patient's left is on the screen's right. In LAO the spine moves to the
screen right, in RAO to the left. `formatAngles(-20, 35)` → `"RAO 20° · CRA 35°"`.

## Geometry

Cone beam, SID 1100 mm, SOD 720 mm (magnification 1.53 at the isocentre),
25 cm detector. These defaults follow the SlicerHeart *Virtual Cath Lab*
module (BSD-3-Clause, https://github.com/SlicerHeart/SlicerHeart); only the
numbers are reused, no code was ported.

## Modules

| file | what |
|---|---|
| `angles.js` | angles ↔ direction, view axes, labels, parsing |
| `geometry.js` | `carmBasis` (source, detector centre, u/v/d), `projectPoint`, `pixelRay` |
| `phantom.js` | analytic chest (body, lungs, spine, heart shadow): exact line integrals in JS and GLSL |
| `mesh.js` | capped tubes, cylinder phantom, built-in demo coronary tree, STL → triangle soup |
| `volume.js` | volume container, affines, HU → μ (water 0.019/mm, air 0), downsampling, half floats |
| `voxelize.js` | closed mesh → anti-aliased lumen mask on a CT grid (winding-number scan lines) |
| `readers/` | NRRD (raw/gzip), NIfTI-1 (.nii/.nii.gz, RAS → LPS), uncompressed DICOM series |
| `glRenderer.js` | WebGL2 renderer (mesh thickness and CT DRR) |
| `cpuRender.js`, `cpuWorker.js`, `renderer.js` | same physics on the CPU; worker fallback at 256×256 |
| `foreshortening.js` | segment foreshortening and the minimum-foreshortening angle search |
| `syntheticCT.js` | synthetic contrast-CT chest phantom with the demo tree as vessels |

## Rendering model

* **Mesh path (no CT).** Each triangle is projected through the cone beam and
  writes ±(distance from the source) into a float target with additive
  blending (back faces +, front faces −). The sum is the path length through
  the lumen per ray. `L = (μ_iodine − μ_water)·thickness + body`, where *body*
  is the analytic chest phantom centred on the mesh.
* **CT path (DRR).** Ray-march source → detector pixel through the CT in a
  3-D texture: `μ = μ_water·(1 + HU/1000)`, ≥ 0. Contrast-enhanced blood
  (150–650 HU) is clamped to soft tissue (40 HU); calcium and cortical bone
  stay. Inside the optional lumen mask μ is replaced by the iodine level.
  The mask is ray-marched separately at its own (finer) step. Voxels below
  −1500 HU (outside the reconstruction circle) and the parts of each ray
  outside the CT box get a synthetic body.
* **Display.** Unsharp mask on L, log window `g = (1 − (L − lo)/(hi − lo))^γ`
  (vessels dark on a pale field), quantum noise ∝ √signal.

**Same frame required.** For the CT path the STL and the CT must be in the same
patient coordinate frame (LPS mm), e.g. a coronary model segmented from that
CT and exported from 3D Slicer (Slicer's default model export is LPS). Models
exported in RAS can be flipped with `rasToLps`.

## Usage

```js
import { createFluoroRenderer, demoCoronaryTree, loadVolumeFromFiles, voxelizeMesh } from './fluoro/index.js';
const r = createFluoroRenderer(canvas, { workerFactory: () => new Worker(new URL('./fluoro/cpuWorker.js', import.meta.url), { type: 'module' }) });
const { triangles } = demoCoronaryTree();
r.setMesh(triangles);
await r.render({ alpha: -20, beta: 35, iso: [6, -2, 1], iodineMu: 0.35 });
// with a CT in the same frame
const ct = await loadVolumeFromFiles(fileList);
r.setVolume(ct, voxelizeMesh(triangles, ct));
```

## Tests

`npm test` (Node built-in runner): angle round trips, `carmAngles` sign fix,
AP left/right and LAO/RAO sides, cylinder phantom path length 2√(r²−d²) on the
mesh and CT paths, voxeliser volume, readers. `npm run test:gpu` repeats the
cylinder and CT checks on the WebGL2 path in headless Chromium.
