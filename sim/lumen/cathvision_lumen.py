"""Coronary and aortic root (TAVR) anatomy for Lumen.

Turns the synthetic anatomy in ``anatomy.json`` (exported from ``sim/core/sim.js``) into Lumen
assets (``lumen-asset/0``: a centreline graph with a lumen field R(s, theta) and a device spawn),
so Lumen's own solver, C-arm renderer, run recorder and viewer can drive a wire through them.

Three assets:

* ``coronary-left``: left main to LAD (D1, D2) and circumflex (OM1, OM2), spawn at the LM ostium.
* ``coronary-right``: RCA with acute marginal, PDA and PLV, spawn at the RCA ostium.
* ``aortic-root``: descending aorta, arch, ascending aorta and sinuses, a calcified stenotic
  aortic valve with an eccentric orifice, and the LV cavity; short LM and RCA stubs at their
  ostia so a wire can wrongly take a coronary. Spawn in the descending aorta.

Research and education use only. All anatomy is synthetic (textbook dimensions), not a scan.
Lumen is (c) Seldinger and contributors, Apache-2.0 (github.com/SeldingerMed/seldinger-lumen).

Usage (with Lumen importable)::

    python sim/lumen/cathvision_lumen.py --out sim/lumen/assets
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np

from lumen.assets.schema import Asset, DeviceSpawn, Edge, Frame, Node
from lumen.core.frame import CenterlineFrame
from lumen.core.lumen_field import LumenField

HERE = Path(__file__).resolve().parent
N_THETA = 24
VALVE_LEN_MM = 8.0          # leaflet zone at the start of the LV edge
VALVE_ORIFICE_R_MM = 4.0    # orifice ~50 mm^2: severe aortic stenosis
VALVE_OFFSET_MM = 2.6       # how far the orifice sits off the annulus centre (eccentric)
VALVE_OFFSET_DEG = 200.0    # direction of that offset in the edge's centreline frame


def _lps(p):
    """sim.js axes (+x left, +y superior, +z anterior) to Lumen's LPS (x left, y posterior,
    z superior), so Lumen's C-arm LAO/RAO and CRA/CAU angles mean what they do in the lab."""
    p = np.asarray(p, float)
    return np.stack([p[..., 0], -p[..., 2], p[..., 1]], -1).round(3).tolist()


SMOOTH_MM = {"AO": 8.0, "RCA": 3.0}   # sim.js follows the centreline exactly, so a kink there
# (the arch meeting the ascending aorta turns 76 degrees in one millimetre) costs nothing; a
# real wire in Lumen jams on it. Smooth those centrelines, keeping both ends where they are.


def _smooth(pts, sigma_mm):
    p = np.asarray(pts, float)
    k = np.arange(-int(3 * sigma_mm), int(3 * sigma_mm) + 1)
    w = np.exp(-0.5 * (k / sigma_mm) ** 2)
    out = p.copy()
    for i in range(1, len(p) - 1):
        j = np.clip(i + k, 0, len(p) - 1)
        out[i] = (w[:, None] * p[j]).sum(0) / w.sum()
    # pin the ends and blend back to them over 3 sigma so attachments do not move
    n = len(p)
    ramp = np.clip(np.minimum(np.arange(n), np.arange(n)[::-1]) / (3 * sigma_mm), 0, 1)[:, None]
    return ramp * out + (1 - ramp) * p


def load(path: Path = HERE / "anatomy.json") -> dict:
    data = json.loads(Path(path).read_text())
    for sid, s in data["segments"].items():
        if sid in SMOOTH_MM:
            s["points_mm"] = _smooth(s["points_mm"], SMOOTH_MM[sid]).tolist()
        s["points_mm"] = _lps(s["points_mm"])
    root = data["root"]
    for k in ("annulus_centre_mm", "annulus_normal", "lca_ostium_mm", "rca_ostium_mm"):
        root[k] = _lps(root[k])
    return data


def _arclen(pts: np.ndarray) -> np.ndarray:
    return np.r_[0.0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]


def _axisym(pts, radii) -> LumenField:
    return LumenField(_arclen(pts), np.array([0.0]), np.asarray(radii, float)[:, None])


def _edge(eid, a, b, pts, lf) -> Edge:
    return Edge(id=eid, node_a=a, node_b=b, centerline_mm=np.round(pts, 3).tolist(),
                s_grid=lf.s.tolist(), theta_grid=lf.theta.tolist(), R=np.round(lf.R, 3).tolist())


def _thin(pts, radii, step=1.0):
    """Keep points about ``step`` mm apart (always the ends)."""
    s = _arclen(pts)
    keep = [0]
    for i in range(1, len(pts) - 1):
        if s[i] - s[keep[-1]] >= step:
            keep.append(i)
    keep.append(len(pts) - 1)
    return pts[keep], np.asarray(radii)[keep]


def _tree_asset(data: dict, root_seg: str, tree: str, spawn: str) -> tuple[Asset, dict]:
    """Split each segment at its children's attachment points so every branch point is a node."""
    segs = {k: v for k, v in data["segments"].items() if v["tree"] == tree}
    nodes: dict[str, np.ndarray] = {}
    edges: list[Edge] = []
    names = {"edges": {}, "vessels": {}}

    def node(nid, p):
        nodes.setdefault(nid, np.asarray(p, float))
        return nid

    def build(sid, start_node):
        s = segs[sid]
        pts = np.asarray(s["points_mm"], float)
        rad = np.asarray(s["radius_mm"], float)
        kids = sorted([(v["attach_idx"], k) for k, v in segs.items() if v["parent"] == sid])
        cuts = sorted({i for i, _ in kids if 0 < i < len(pts) - 1})
        bounds = [0, *cuts, len(pts) - 1]
        at_node = {0: start_node}
        for i in cuts:
            at_node[i] = node(f"{sid}_{i}", pts[i])
        end = node(f"{sid}_out", pts[-1])
        at_node[len(pts) - 1] = end
        for k, (i0, i1) in enumerate(zip(bounds[:-1], bounds[1:])):
            p, r = _thin(pts[i0:i1 + 1], rad[i0:i1 + 1])
            eid = sid if len(bounds) == 2 else f"{sid}_{k + 1}"
            edges.append(_edge(eid, at_node[i0], at_node[i1], p, _axisym(p, r)))
            names["edges"][eid] = s["name"]
        names["vessels"][s["name"]] = {"target_node": end}
        for i, kid in kids:
            build(kid, at_node[min(max(i, 0), len(pts) - 1)])

    first = np.asarray(segs[root_seg]["points_mm"][0], float)
    build(root_seg, node(spawn, first))
    asset = Asset(frame=Frame(name="LPS"), nodes=[Node(k, tuple(np.round(v, 3).tolist())) for k, v in nodes.items()],
                  edges=edges, device_spawn=DeviceSpawn(node_id=spawn))
    return asset, names


def _valve_field(pts, radii) -> LumenField:
    """LV edge lumen: an eccentric stenotic orifice for the first VALVE_LEN_MM, then the cavity.

    A circular orifice of radius r whose centre sits d off the centreline has, at angle phi from
    the offset direction, R(phi) = d cos(phi) + sqrt(r^2 - d^2 sin^2(phi))."""
    s = _arclen(pts)
    th = np.linspace(0.0, 2 * np.pi, N_THETA, endpoint=False)
    phi = th - np.radians(VALVE_OFFSET_DEG)
    d, r = VALVE_OFFSET_MM, VALVE_ORIFICE_R_MM
    orifice = d * np.cos(phi) + np.sqrt(r * r - (d * np.sin(phi)) ** 2)
    R = np.empty((len(s), N_THETA))
    for i, si in enumerate(s):
        cav = np.full(N_THETA, radii[i])
        if si <= VALVE_LEN_MM:
            w = 1.0 - 0.5 * (1 - np.cos(np.pi * si / VALVE_LEN_MM)) if si > VALVE_LEN_MM * 0.6 else 1.0
            R[i] = np.minimum(cav if w < 1 else np.inf, orifice) if w == 1.0 else w * orifice + (1 - w) * cav
        else:
            R[i] = cav
    return LumenField(s, th, np.maximum(R, 0.3))


def aortic_root_asset(data: dict, spawn: str = "femoral") -> tuple[Asset, dict]:
    segs, root = data["segments"], data["root"]
    ao = np.asarray(segs["AO"]["points_mm"], float)
    ao_r = np.asarray(segs["AO"]["radius_mm"], float)
    lv = np.asarray(segs["LV"]["points_mm"], float)
    lv_r = np.asarray(segs["LV"]["radius_mm"], float)
    # leaflet zone keeps the annulus radius; the cavity widens after it
    lv_r = np.where(_arclen(lv) <= VALVE_LEN_MM, ao_r[-1], np.maximum(lv_r, 4.0))
    lv_r[0] = ao_r[-1]

    def nearest(p):
        return int(np.argmin(np.linalg.norm(ao - np.asarray(p), axis=1)))
    i_l, i_r = nearest(root["lca_ostium_mm"]), nearest(root["rca_ostium_mm"])
    cuts = sorted({i_l, i_r, int(root["arch_start_idx"]), int(root["ascending_start_idx"])})
    labels = {int(root["arch_start_idx"]): "arch", int(root["ascending_start_idx"]): "ascending"}
    bounds = [0, *cuts, len(ao) - 1]
    nodes = {"femoral": ao[0]}
    at = {0: "femoral"}
    for i in cuts:
        nid = labels.get(i) or ("lca_origin" if i == i_l else "rca_origin")
        if i == i_l == i_r:
            nid = "ostia"
        nodes[nid] = ao[i]
        at[i] = nid
    nodes["annulus"] = ao[-1]
    at[len(ao) - 1] = "annulus"
    edge_names = ["descending aorta", "aortic arch", "ascending aorta", "sinus of Valsalva", "sinus of Valsalva", "aortic root"]
    edges, names = [], {"edges": {}, "vessels": {}}
    for k, (i0, i1) in enumerate(zip(bounds[:-1], bounds[1:])):
        p, r = _thin(ao[i0:i1 + 1], ao_r[i0:i1 + 1], 2.0)
        eid = f"aorta_{k + 1}"
        edges.append(_edge(eid, at[i0], at[i1], p, _axisym(p, r)))
        names["edges"][eid] = edge_names[min(k, len(edge_names) - 1)]
    # valve + LV
    p, r = _thin(lv, lv_r, 1.0)
    nodes["lv_apex"] = lv[-1]
    edges.append(_edge("valve_lv", "annulus", "lv_apex", p, _valve_field(p, r)))
    names["edges"]["valve_lv"] = "stenotic aortic valve and LV"
    names["vessels"]["LV apex"] = {"target_node": "lv_apex"}
    # coronary stubs: centreline point -> ostium -> first 15 mm of the artery
    for key, seg, i in (("lca", "LM", i_l), ("rca", "RCA", i_r)):
        art = np.asarray(segs[seg]["points_mm"], float)
        art_r = np.asarray(segs[seg]["radius_mm"], float)
        n15 = int(np.searchsorted(_arclen(art), 15.0)) + 1
        bridge = np.linspace(ao[i], art[0], 6)[:-1]
        pts = np.vstack([bridge, art[:n15]])
        rr = np.r_[np.linspace(4.0, art_r[0] * 1.3, len(bridge)), art_r[:n15]]
        out = f"{key}_stub"
        nodes[out] = pts[-1]
        eid = f"{key}_ostium"
        edges.append(_edge(eid, at[i], out, pts, _axisym(pts, rr)))
        names["edges"][eid] = "left main ostium" if key == "lca" else "RCA ostium"
        names["vessels"]["left main" if key == "lca" else "RCA"] = {"target_node": out}
    asset = Asset(frame=Frame(name="LPS"),
                  nodes=[Node(k, tuple(np.round(v, 3).tolist())) for k, v in nodes.items()],
                  edges=edges, device_spawn=DeviceSpawn(node_id=spawn))
    names["valve"] = {"orifice_radius_mm": VALVE_ORIFICE_R_MM, "orifice_offset_mm": VALVE_OFFSET_MM,
                      "orifice_area_mm2": round(np.pi * VALVE_ORIFICE_R_MM ** 2, 1),
                      "lca_height_mm": round(float(np.dot(np.subtract(root["lca_ostium_mm"], root["annulus_centre_mm"]), root["annulus_normal"])), 1),
                      "rca_height_mm": round(float(np.dot(np.subtract(root["rca_ostium_mm"], root["annulus_centre_mm"]), root["annulus_normal"])), 1)}
    return asset, names


def build_all(data: dict | None = None) -> dict:
    data = data or load()
    return {
        "coronary-left": (*_tree_asset(data, "LM", "left", "lm_ostium"), "Synthetic left coronary tree (LM, LAD, LCx)"),
        "coronary-right": (*_tree_asset(data, "RCA", "right", "rca_ostium"), "Synthetic right coronary tree (RCA, AM, PDA, PLV)"),
        "aortic-root": (*aortic_root_asset(data), "Synthetic aortic root with a stenotic valve, for TAVR wire crossing"),
        # crossing starts where a TAVR crossing does: a catheter already parked in the ascending aorta
        "aortic-root-crossing": (*aortic_root_asset(data, "ascending"), "Synthetic aortic root, wire from the ascending aorta across the stenotic valve"),
    }


def check(asset: Asset) -> None:
    """Every edge's centreline and lumen are valid for Lumen and the graph is connected."""
    ids = {n.id for n in asset.nodes}
    for e in asset.edges:
        assert e.node_a in ids and e.node_b in ids, e.id
        pts, lf = asset.edge_arrays(e)
        CenterlineFrame(pts)
        assert abs(lf.s[-1] - _arclen(pts)[-1]) < 1e-6, e.id
    adj = {}
    for e in asset.edges:
        adj.setdefault(e.node_a, []).append(e.node_b)
        adj.setdefault(e.node_b, []).append(e.node_a)
    seen, todo = set(), [asset.device_spawn.node_id]
    while todo:
        n = todo.pop()
        if n not in seen:
            seen.add(n)
            todo += adj.get(n, [])
    assert seen == ids, f"disconnected: {ids - seen}"


def write(out: Path) -> list[Path]:
    """Write each asset as a folder Lumen can read: asset.json, names.json, case.json."""
    written = []
    for key, (asset, names, title) in build_all().items():
        check(asset)
        d = Path(out) / key
        d.mkdir(parents=True, exist_ok=True)
        asset.save(str(d / "asset.json"))
        (d / "names.json").write_text(json.dumps(names, indent=1))
        (d / "case.json").write_text(json.dumps({
            "title": title, "modality": "synthetic", "licence": "Apache-2.0",
            "provenance": "procedural", "note": "Research and education use only. Synthetic anatomy, not patient data.",
            "derived": {"by": "sim/lumen/cathvision_lumen.py", "from": "sim/core/sim.js", "edges": len(asset.edges)},
        }, indent=1))
        written.append(d)
    return written


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--out", default=str(HERE / "assets"))
    for d in write(Path(ap.parse_args().out)):
        print("wrote", d)
