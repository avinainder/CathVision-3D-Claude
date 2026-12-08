"""Bundle Lumen viewer pages and the interactive sim into one demo folder.

Usage: python3 sim/lumen/build_demo.py RUNS_DIR OUT_DIR [LUMEN_SRC]

RUNS_DIR holds the ``lumen view --run --save-run X.json --out X.html > X.log`` outputs.
OUT_DIR gets index.html (a picker that frames each page), the viewer pages and sim.html.
Research and education use only. Synthetic anatomy, not patient data.

The Lumen viewer pages are copied with two small changes for phones (see PHONE_CSS and
PORTRAIT_SPLIT): the 3D and C-arm panes stack when the screen is taller than wide, and the
side panel is hidden on narrow screens. Lumen is Apache-2.0 (Seldinger Medical).
"""
import html
import re
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent

# (file stem, group, label, what the run shows)
RUNS = [
    ("coronary-left-LAD", "Coronary", "Left main to LAD", "Wire from the left main ostium to the mid LAD."),
    ("coronary-left-Circumflex", "Coronary", "Left main to circumflex", "Wire has to turn off the LM into the LCx."),
    ("coronary-left-First_diagonal", "Coronary", "LAD to first diagonal", "Wire has to take the D1 branch off the LAD."),
    ("coronary-right-PDA", "Coronary", "RCA to PDA", "Wire down the RCA, around the crux into the PDA."),
    ("aortic-root-crossing-LV_apex", "TAVR", "Crossing the stenotic valve", "Wire from a catheter in the ascending aorta, across a ~50 mm² eccentric orifice. It crosses the valve, then stalls about 15 mm into the LV."),
    ("aortic-root-LV_apex", "TAVR", "Femoral, up and over the arch", "Full route from the descending aorta to the LV apex."),
]


PHONE_CSS = """<style>/* cathvision: phone layout */
@media (max-width: 760px) {
  header { flex-wrap: wrap; gap: 6px; padding: 8px; }
  header .cap, #help, aside { display: none; }
  .brand { flex-basis: 100%; }
  button { padding: 4px 7px; }
  footer { right: 12px; left: 8px; bottom: 8px; flex-wrap: wrap; font-size: 11px; }
  #walltrace { width: 160px; }
}</style>
</head>"""
PORTRAIT_SPLIT = (
    "    const half = Math.floor(w / 2);\n",
    "    if (h > w) { const hh = Math.floor(h / 2); return { d3: [0, hh, w, h - hh], carm: [0, 0, w, hh] }; }\n"
    "    const half = Math.floor(w / 2);\n",
)


def phone_friendly(page: str) -> str:
    assert page.count("</head>") == 1 and page.count(PORTRAIT_SPLIT[0]) == 1, "Lumen viewer changed"
    return page.replace("</head>", PHONE_CSS, 1).replace(*PORTRAIT_SPLIT)


def outcome(log: Path) -> str:
    t = log.read_text() if log.exists() else ""
    m = re.search(r"reached it in (\d+) steps", t)
    if m:
        return f"Reached the target in {m.group(1)} steps"
    m = re.search(r"stopped ([\d.]+) mm short", t)
    if m:
        return f"Stopped {float(m.group(1)):.0f} mm short of the target"
    return "No result"


LUMEN_COMMIT = "40969cd"


def main(runs: Path, out: Path, lumen_src: Path | None = None) -> None:
    out.mkdir(parents=True, exist_ok=True)
    opts = []
    for stem, group, label, what in RUNS:
        src = runs / f"{stem}.html"
        if not src.exists():
            continue
        (out / f"{stem}.html").write_text(phone_friendly(src.read_text()))
        opts.append((f"{stem}.html", group, label, what, outcome(runs / f"{stem}.log")))
    shutil.copy(HERE.parent / "demo" / "index.html", out / "sim.html")
    if lumen_src:   # the viewer pages carry Lumen's code: ship its licence and notice with them
        (out / "NOTICE.txt").write_text(
            "The viewer pages in this folder (all but index.html and sim.html) were written by Lumen\n"
            "(github.com/SeldingerMed/seldinger-lumen, commit " + LUMEN_COMMIT + ") from synthetic anatomy\n"
            "made by CathVision-3D (sim/lumen). Changes: phone layout CSS and a portrait pane split\n"
            "added by sim/lumen/build_demo.py. Lumen's NOTICE and licence follow.\n\n"
            + (lumen_src / "NOTICE").read_text() + "\n\n" + (lumen_src / "LICENSE").read_text())
    opts.append(("sim.html", "Drive it yourself", "Interactive wire sim", "Steer the wire with push and twist, both modes, any C-arm angle.", "Hand driven"))

    groups = {}
    for i, o in enumerate(opts):
        groups.setdefault(o[1], []).append((i, o))
    select = "".join(
        f'<optgroup label="{html.escape(g)}">' + "".join(
            f'<option value="{i}">{html.escape(o[2])}</option>' for i, o in items) + "</optgroup>"
        for g, items in groups.items())
    data = ",".join(
        '{src:%r,what:%r,result:%r}' % (o[0], o[3], o[4]) for o in opts)
    page = TEMPLATE.replace("__SELECT__", select).replace("__DATA__", data)
    (out / "index.html").write_text(page)
    print(f"wrote {out / 'index.html'} with {len(opts)} views")


TEMPLATE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="claude:search" content="wire navigation simulator coronary LAD circumflex RCA TAVR aortic root valve crossing fluoroscopy Lumen">
<title>Wire navigation lab</title>
<style>
:root { color-scheme: dark; --bg:#0e1116; --line:rgba(255,255,255,.1); --text:#dfe5ee; --dim:#8a94a6; --ok:#5fd49a; --warn:#ffb454; }
* { box-sizing: border-box; }
html, body { margin:0; height:100%; background:var(--bg); color:var(--text);
  font:14px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif; }
body { display:flex; flex-direction:column; }
header { padding:10px 12px 8px; border-bottom:1px solid var(--line); display:flex; flex-direction:column; gap:6px; }
.row { display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
h1 { font-size:15px; margin:0; font-weight:600; }
.tag { font-size:11px; color:var(--warn); border:1px solid rgba(255,180,84,.4); border-radius:4px; padding:1px 6px; }
select { font:inherit; color:var(--text); background:#171c24; border:1px solid var(--line); border-radius:6px; padding:6px 8px; min-width:0; flex:1 1 220px; max-width:360px; }
#what { color:var(--dim); font-size:13px; }
#result { font-size:13px; font-weight:600; }
#result.ok { color:var(--ok); } #result.short { color:var(--warn); }
iframe { flex:1; width:100%; border:0; background:#000; }
footer { font-size:11px; color:var(--dim); padding:6px 12px; border-top:1px solid var(--line); }
footer a { color:var(--dim); }
</style>
</head>
<body>
<header>
  <div class="row"><h1>Wire navigation lab</h1><span class="tag">Research and education use only</span></div>
  <div class="row"><select id="pick" aria-label="Choose a view">__SELECT__</select><span id="result"></span></div>
  <div id="what"></div>
</header>
<iframe id="view" title="Simulator view" allow="fullscreen"></iframe>
<footer>Synthetic anatomy, not patient data. Physics, fluoro and viewer pages by
<a href="https://github.com/SeldingerMed/seldinger-lumen" target="_blank" rel="noopener">Lumen</a> (Seldinger, Apache-2.0, <a href="NOTICE.txt" target="_blank">notice</a>), extended here to coronary and aortic root anatomy.
Wire runs on Lumen's CPU solver; outcomes are not validated.</footer>
<script>
const V = [__DATA__];
const pick = document.getElementById('pick'), view = document.getElementById('view');
function show(i) {
  const v = V[i]; view.src = v.src;
  document.getElementById('what').textContent = v.what;
  const r = document.getElementById('result'); r.textContent = v.result;
  r.className = /^Reached/.test(v.result) ? 'ok' : /^Stopped/.test(v.result) ? 'short' : '';
  history.replaceState(null, '', '#' + i);
}
pick.addEventListener('change', () => show(+pick.value));
const start = Math.min(+(location.hash.slice(1)) || 0, V.length - 1);
pick.value = String(start); show(start);
</script>
</body>
</html>
"""

if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]) if len(sys.argv) > 3 else None)
