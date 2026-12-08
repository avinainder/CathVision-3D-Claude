# Wire navigation lab (research prototype)

A browser-native guidewire navigation simulator for **coronaries** and the **aortic root (TAVR valve crossing)**, with a synthetic fluoroscopy view at any C-arm angle, a 3D roadmap, replayable runs and an MCP server so an agent can drive the wire.

**Research and education use only. Not a medical device. Anatomy is synthetic.**

## What's here

| Path | What it is |
| --- | --- |
| `core/sim.js` | Dependency-free simulator: synthetic anatomy, wire environment (`reset`, `step([insertion, twist])`, `observe`), C-arm projection, best-view search, scripted policy, run fingerprint and replay. Runs in Node and the browser. |
| `core/fluoro2d.js` | Software synthetic-fluoro renderer (no WebGL) and a tiny PNG encoder, for the MCP server and tests. |
| `demo/template.html` → `demo/index.html` | The interactive page (three.js r128 from cdnjs). `node sim/demo/build.mjs` inlines the core into one self-contained file. |
| `mcp/server.mjs` | stdio MCP server: `reset`, `step`, `observe`, `set_view`, `best_view`, `fluoro_frame` (PNG), `get_run`, `replay_check`, `list_targets`. |
| `test/sim.test.mjs` | `npm run sim:test` |
| `lumen/` | The same anatomy run through Lumen's wire physics, recorder and viewer. See `lumen/README.md`. |

## Model

- **Anatomy (synthetic):** a parametric heart (LV long axis toward left, inferior, anterior), aortic root with three sinus lobes, ostia at 13 mm (LCA) and 15 mm (RCA) above the annulus, and a coronary tree (LM, LAD, D1, D2, LCx, OM1, OM2, RCA, AM, PDA, PLV) laid on the epicardium. Annulus normal set so the coplanar line runs LAO-cranial to RAO-caudal (AP CAU 10 and RAO 20 CAU 25 are coplanar). Built from textbook dimensions, not a scan.
- **Wire:** centreline-following body with a shaped tip. Torque rotates the tip in a parallel-transported frame; at each fork the tip enters the branch whose take-off best matches where the tip points. Pull back past a fork to re-choose. Insertion is 3 mm/step in coronaries, 6 mm/step in the aorta; twist is 30°/step (same action space as Lumen).
- **Valve crossing:** an eccentric stenotic orifice that opens and closes with the cycle. The tip crosses only when aimed into it; otherwise it bounces off a leaflet and prolapses into the sinus.
- **Readouts:** tip location label, tree distance to target, on-route, next fork with the option the tip points to, tip clock on screen, target foreshortening and overlap at the current view, valve state. `hints: false` hides the roadmap hints.
- **Runs:** every action is recorded; the fingerprint covers version, target, seed, actions and outcome, and `replay()` re-runs and checks it.

## Not modelled (yet)

Forces, wire stiffness, vessel deformation, catheter back-up, lesions, cardiac and respiratory motion, contrast flow dynamics, and anything patient-specific. Next step for real anatomy: load a CT-derived centreline tree (for example from TotalSegmentator or a public CCTA dataset such as ImageCAS or ASOCA, respecting their licences) in place of `buildAnatomy()`; everything else works on any tree of segments with `pts`, `radius`, `parent` and `attachIdx`.

## Credits

Inspired by and built on **Lumen** by Seldinger (github.com/SeldingerMed/seldinger-lumen, Apache-2.0, Copyright 2026 Colin Son / Seldinger, Inc.). `core/` is an independent implementation of its insert/twist actions, replayable episodes and agent tools. `lumen/` uses Lumen as an installed dependency (no Lumen source in this repository); demo bundles built from it ship Lumen's NOTICE and licence. three.js is MIT. The C-arm angle convention follows `src/utils/carmAngles.js` (3D Slicer positioner convention).
