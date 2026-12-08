# Lumen extension: coronary and aortic root anatomy

Runs the CathVision synthetic anatomy through **Lumen** (github.com/SeldingerMed/seldinger-lumen, Apache-2.0): Lumen's Cosserat-rod wire solver, run recording and WebGL viewer (3D plus C-arm fluoro), on coronary trees and an aortic root with a stenotic valve.

**Research and education use only. Not a medical device. Anatomy is synthetic, not patient data.**

Lumen is used as an installed dependency; no Lumen source is copied into this repository. Nothing here needs a fork of Lumen.

## Files

| Path | What it is |
| --- | --- |
| `export_anatomy.mjs` | Dumps `buildAnatomy()` from `sim/core/sim.js` to `anatomy.json`. |
| `anatomy.json` | The synthetic anatomy, in mm (generated). |
| `cathvision_lumen.py` | Converts it to Lumen assets (`lumen-asset/0`, LPS frame): `coronary-left` (spawn at the LM ostium), `coronary-right` (spawn at the RCA ostium), `aortic-root` (spawn in the descending aorta) and `aortic-root-crossing` (spawn in the ascending aorta). The valve is an eccentric orifice in the lumen field R(s, θ): radius 4 mm (about 50 mm²), offset 2.6 mm, over the first 8 mm past the annulus. Writes `asset.json`, `names.json`, `case.json` per asset. |
| `build_demo.py` | Bundles Lumen viewer pages and the interactive sim into one demo folder with a picker page, and ships Lumen's NOTICE and licence with them. Adds phone CSS and a portrait pane split to the copied viewer pages. |

## Run it

```bash
# Lumen and its solver (Python 3.12): Warp, Newton, Gymnasium
git clone https://github.com/SeldingerMed/seldinger-lumen && cd seldinger-lumen
# install per Lumen's README; where pypi.nvidia.com is unreachable, install warp-lang==1.16.0
# from PyPI first, then Newton and Lumen with uv's --no-sources

# assets
node sim/lumen/export_anatomy.mjs
PYTHONPATH=path/to/seldinger-lumen python3 sim/lumen/cathvision_lumen.py --out out/assets

# a run, recorded, with its viewer page
lumen view out/assets/coronary-left --target "LAD" --run --steps 500 \
  --save-run out/runs/coronary-left-LAD.json --out out/runs/coronary-left-LAD.html > out/runs/coronary-left-LAD.log

# the demo folder
python3 sim/lumen/build_demo.py out/runs out/demo path/to/seldinger-lumen
```

## Results so far (CPU solver, Warp 1.16, Lumen 40969cd)

| Run | Outcome |
| --- | --- |
| LM to LAD | Reached in 58 steps, no wall overlap, peak wall force 306 mN |
| LM to circumflex | Stopped 104 mm short |
| LAD to first diagonal | Stopped 63 mm short |
| RCA to PDA | Stopped 76 mm short |
| Ascending aorta to LV apex | Crossed the valve, stopped about 15 mm into the LV (72 mm short); 1200 steps did no better |
| Descending aorta to LV apex | Stopped in the arch, 178 mm short |

The wire stalls at sharp take-offs and at the arch. Likely causes, not yet separated: Lumen's follow policy and wire presets were tuned on head and neck anatomy; the synthetic centrelines have tighter bends than real vessels; and `lumen doctor` flags this CPU Warp build as not the validated combination. Next steps: real CT centrelines, a GPU run, and a policy tuned for coronary take-offs.
