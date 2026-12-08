# Centreline tree format (`cathvision-centreline-tree/1`)

Lets the wire lab run on any vessel tree, for example one extracted from a coronary CT, in place of the built-in synthetic heart. Load it in the lab ("Anatomy and CT" → Tree JSON) or in code with `loadTree(json)` from `sim/core/tree.js`.

```json
{
  "format": "cathvision-centreline-tree/1",
  "frame": "LPS",
  "units": "mm",
  "synthetic": true,
  "source": "where the tree came from (dataset, licence, method)",
  "segments": [
    { "id": "LM",  "name": "Left main", "tree": "left", "parent": null, "attachIdx": null,
      "pts": [[x, y, z], ...], "radius": 2.2 },
    { "id": "LAD", "name": "LAD", "parent": "LM", "attachIdx": 17,
      "pts": [[x, y, z], ...], "radius": [1.9, 1.9, 1.8, ...] }
  ],
  "targets": { "mid LAD": { "seg": "LAD", "frac": 0.5 } }
}
```

| field | required | meaning |
|---|---|---|
| `format` | no | `cathvision-centreline-tree/1` |
| `frame` | no (default `LPS`) | patient frame of `pts`: `LPS` (DICOM, 3D Slicer model export), `RAS` (NIfTI / Slicer RAS), or `LSA` (the sim's own axes) |
| `segments[].id` | yes | unique id. Ids that match the built-in names (LM, LAD, LCx, D1, OM1, RCA, PDA, …) pick up the built-in targets |
| `segments[].pts` | yes | centreline points, ostium/proximal end first, ≥ 2 points, mm. Any spacing; the loader resamples to 1 mm |
| `segments[].radius` | yes | lumen radius in mm: one number, or one per point |
| `segments[].parent` | no | parent segment id; `null` for a root (one root per ostium) |
| `segments[].attachIdx` | with `parent` | index into the **parent's `pts`** where this branch takes off. The loader remaps it by arc length and snaps the branch's first point onto the parent |
| `segments[].tree` | no | `left` / `right` / any label. Inherited from the parent; roots default to their id. The engaged tree fills with contrast |
| `segments[].name` | no | display name |
| `targets` | no | `{ label: { seg, frac } }`, `frac` 0–1 along the segment. Without it: built-in targets whose segment exists, plus one per segment at 0.6 |

Rules: parents may appear in any order; no cycles; a branch that continues a vessel past a fork is the parent's own continuation, not a child. Loaded trees run in coronary mode only (the aortic valve model needs the built-in root). Without an aorta segment the guide catheter is drawn as a straight stub backing out of the ostium.

## With a CT

A CT volume (NRRD, NIfTI or a DICOM series, read by `src/fluoro/readers/`) supplies the DRR background: spine, heart, lungs and calcium from the scan, with contrast-enhanced blood clamped to soft tissue. Contrast in the vessels comes from the tree's tube meshes, so **the tree must be in the same patient frame as the CT** (e.g. both from the same 3D Slicer scene, exported in LPS).

## Files here

* `sample-tree.json`: synthetic. The fluoro core's procedural demo coronary tree (`demoCoronaryTree()`, seeded), which is also the vessel tree inside `syntheticCTPhantom()`; together they test the CT path end to end. Regenerate with `node sim/data/make_sample_tree.mjs`.
* No CT volumes are committed. Public CCTA datasets with centrelines (ImageCAS, ASOCA) need their licences cleared before use; nothing from them is included.
