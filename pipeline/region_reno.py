"""리노(네바다) 지역 데이터: 공개 자료만으로 docs/data/reno/ 를 만든다. 나중에 더 나은 자료가 오면 같은 스크립트로 다시 만든다.

  python -m pipeline.region_reno            # data/raw/reno/ 에 캐시가 없으면 받아서 만든다
  python -m pipeline.region_reno --fetch    # 캐시를 다시 받는다

자료(모두 공개):
 - Washoe County Regional Parks tree inventory 2009–2010 (ArcGIS Online, Washoe_Parks_Tree_Locator_WFL1): 수종·흉고 등급(6인치 단위)·상태
 - UNR arboretum tree points 2013 (ArcGIS Online, UNR_Arboretum_Trees_WFL1): 위치만. 속성은 코드라 수종은 '미상'
 - UNR Valley Road survey 2026 (ArcGIS Online, Trees_Tdilts3): 121그루 수종. 8m 안의 UNR 점에 수종을 붙인다
 - OpenStreetMap natural=tree (ODbL): 위 자료와 5m 안에서 겹치지 않는 것만
 - City of Reno city limits & wards 2021 (ArcGIS Online), UNR 캠퍼스 경계(OSM via Nominatim)
출력은 전주와 같은 파일 구성(trees.json, summary.json, params.json, places.json, gazetteer.json, dongs.geojson, boundary.geojson …)이고
'동' 자리에 리노 시의회 Ward(5개)와 UNR 캠퍼스, '법정동' 자리에 공원 경계를 쓴다.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import shutil
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd

from . import carbon
from .schema import CONFIG_DIR, RAW_DIR, ROOT

RAW = RAW_DIR / "reno"
OUT = ROOT / "docs" / "data" / "reno"
UA = "my-little-forest-data/0.1 (research prototype)"
GRADES = ["A", "B", "C", "X"]
PCT = (10, 50, 90)
UNKNOWN = "Other"
DUP_RADIUS_M = 5.0
SURVEY_MATCH_M = 8.0
EDGE_M = 30.0

ARCGIS = {
    "washoe_trees": ("https://services.arcgis.com/iCGWaR7ZHc5saRIl/arcgis/rest/services/Washoe_Parks_Tree_Locator_WFL1/FeatureServer", 1),
    "washoe_parks": ("https://services.arcgis.com/iCGWaR7ZHc5saRIl/arcgis/rest/services/Washoe_Parks_Tree_Locator_WFL1/FeatureServer", 2),
    "unr_trees": ("https://services3.arcgis.com/QCH1Le0vwRIyplqB/arcgis/rest/services/UNR_Arboretum_Trees_WFL1/FeatureServer", 0),
    "tdilts_trees": ("https://services3.arcgis.com/QCH1Le0vwRIyplqB/arcgis/rest/services/Trees_Tdilts3/FeatureServer", 0),
}
RENO_WARDS = "https://services5.arcgis.com/RjM4BJrv5ZkqP4XC/arcgis/rest/services/Reno_City_Limits_and_Wards_2021/FeatureServer"
BBOX = "39.37,-120.01,39.73,-119.69"  # Overpass: south,west,north,east. regions/reno.js의 bbox와 같다
REGION_BBOX = (-120.01, 39.37, -119.69, 39.73)  # 서, 남, 동, 북. 리노 시 경계 밖 카운티 공원(Rancho San Rafael 등)도 들어온다
OVERPASS = ["https://overpass-api.de/api/interpreter", "https://lz4.overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]

SOURCES = {
    "washoe": {"label": "Washoe County Regional Parks tree inventory (2009–2010)", "license": "Washoe County GIS, public ArcGIS Online layer",
               "url": "https://www.arcgis.com/home/item.html?id=" , "year": 2010},
    "unr": {"label": "UNR campus tree points (2013 survey) and Valley Road survey (2026)", "license": "University of Nevada, Reno, public ArcGIS Online layers",
            "url": "https://services3.arcgis.com/QCH1Le0vwRIyplqB/arcgis/rest/services/UNR_Arboretum_Trees_WFL1/FeatureServer", "year": 2013},
    "osm": {"label": "OpenStreetMap tree points (natural=tree)", "license": "ODbL 1.0, © OpenStreetMap contributors",
            "url": "https://www.openstreetmap.org/copyright", "year": None},
}


# ---------- 내려받기 ----------
def _get(url: str, **q):
    q.setdefault("f", "json")
    req = urllib.request.Request(url + "?" + urllib.parse.urlencode(q), headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read().decode("utf-8"))


def fetch_arcgis(base: str, layer: int, where: str = "1=1", fmt: str = "json"):
    feats, offset = [], 0
    while True:
        d = _get(f"{base}/{layer}/query", where=where, outFields="*", outSR=4326, resultOffset=offset, resultRecordCount=2000, f=fmt)
        page = d.get("features", [])
        feats += page
        if not d.get("exceededTransferLimit") and len(page) < 2000:
            break
        offset += len(page)
    return {"type": "FeatureCollection", "features": feats} if fmt == "geojson" else feats


def fetch_overpass(query: str):
    last = None
    for m in OVERPASS:
        try:
            req = urllib.request.Request(m, data=urllib.parse.urlencode({"data": query}).encode(), headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=300) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(5)
    raise last


FETCHERS = {
    "washoe_trees": lambda: fetch_arcgis(*ARCGIS["washoe_trees"]),
    "washoe_parks": lambda: fetch_arcgis(*ARCGIS["washoe_parks"]),
    "unr_trees": lambda: fetch_arcgis(*ARCGIS["unr_trees"]),
    "tdilts_trees": lambda: fetch_arcgis(*ARCGIS["tdilts_trees"]),
    "reno_limits": lambda: fetch_arcgis(RENO_WARDS, 1, fmt="geojson"),
    "reno_wards": lambda: fetch_arcgis(RENO_WARDS, 0, fmt="geojson"),
    "osm_trees_reno": lambda: fetch_overpass(f'[out:json][timeout:240];node["natural"="tree"]({BBOX});out body;'),
    "osm_neighbourhoods_reno": lambda: fetch_overpass(f'[out:json][timeout:120];(node["place"~"neighbourhood|suburb|quarter"]({BBOX});way["place"~"neighbourhood|suburb"]({BBOX});relation["place"~"neighbourhood|suburb"]({BBOX}););out center tags;'),
    "nominatim_unr": lambda: _get("https://nominatim.openstreetmap.org/search", q="University of Nevada, Reno", format="json", polygon_geojson=1, limit=3),
}


def load_raw(name: str, refresh: bool = False):
    RAW.mkdir(parents=True, exist_ok=True)
    ext = ".geojson" if name.startswith("reno_") else ".json"
    path = RAW / f"{name}{ext}"
    if refresh or not path.exists():
        print(f"  fetching {name} …", file=sys.stderr)
        data = FETCHERS[name]()
        path.write_text(json.dumps(data), encoding="utf-8")
        time.sleep(1)
    return json.loads(path.read_text(encoding="utf-8"))


# ---------- 기하 ----------
def _rings(geom: dict):
    """GeoJSON Polygon/MultiPolygon → [(outer, [holes…]), …] (numpy 배열)."""
    polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
    return [(np.asarray(p[0], float), [np.asarray(h, float) for h in p[1:]]) for p in polys]


def _ring_contains(px: np.ndarray, py: np.ndarray, ring: np.ndarray) -> np.ndarray:
    """여러 점에 대해 한 고리의 안/밖(짝홀수 규칙). 고리의 bbox 밖 점은 바로 거른다."""
    out = np.zeros(len(px), dtype=bool)
    x0, y0 = ring.min(axis=0)
    x1, y1 = ring.max(axis=0)
    sel = np.flatnonzero((px >= x0) & (px <= x1) & (py >= y0) & (py <= y1))
    if not len(sel):
        return out
    sx, sy = px[sel], py[sel]
    inside = np.zeros(len(sel), dtype=bool)
    xs, ys = ring[:, 0], ring[:, 1]
    xj, yj = xs[-1], ys[-1]
    for xi, yi in zip(xs, ys):
        if yi != yj:
            cond = (yi > sy) != (yj > sy)
            if cond.any():
                xint = (xj - xi) * (sy - yi) / (yj - yi) + xi
                inside ^= cond & (sx < xint)
        xj, yj = xi, yi
    out[sel] = inside
    return out


def contains(geom: dict, px: np.ndarray, py: np.ndarray) -> np.ndarray:
    out = np.zeros(len(px), dtype=bool)
    for outer, holes in _rings(geom):
        m = _ring_contains(px, py, outer)
        for h in holes:
            m &= ~_ring_contains(px, py, h)
        out |= m
    return out


def centroid(geom: dict) -> tuple[float, float]:
    pts = np.concatenate([outer for outer, _ in _rings(geom)])
    return round(float(pts[:, 0].mean()), 5), round(float(pts[:, 1].mean()), 5)


def round_geom(geom: dict, digits: int = 5) -> dict:
    def rr(c):
        return [rr(x) for x in c] if isinstance(c[0], (list, tuple)) else [round(c[0], digits), round(c[1], digits)]
    return {"type": geom["type"], "coordinates": rr(geom["coordinates"])}


def assign_areas(areas: list[tuple[str, dict]], lon: np.ndarray, lat: np.ndarray, edge_m: float = EDGE_M):
    """점마다 처음 맞는 구역 이름과, 30m 옆이 다른 구역이면 edge=1."""
    name = np.full(len(lon), None, dtype=object)
    for n, g in areas:
        m = contains(g, lon, lat) & (name == None)  # noqa: E711
        name[m] = n
    edge = np.zeros(len(lon), dtype=int)
    k = np.cos(np.radians(float(np.nanmean(lat)))) * 111320
    for dx, dy in ((edge_m, 0), (-edge_m, 0), (0, edge_m), (0, -edge_m)):
        other = np.full(len(lon), None, dtype=object)
        lon2, lat2 = lon + dx / k, lat + dy / 111320
        for n, g in areas:
            m = contains(g, lon2, lat2) & (other == None)  # noqa: E711
            other[m] = n
        edge |= (other != name).astype(int)
    return name, edge


def meters(lat0: float):
    return np.cos(np.radians(lat0)) * 111320, 111320.0


def near(base_lon, base_lat, q_lon, q_lat, radius_m: float):
    """q의 각 점에서 radius_m 안에 base 점이 있으면 그 base 인덱스(가장 가까운 것), 없으면 -1."""
    kx, ky = meters(float(np.mean(base_lat)))
    bx, by = np.asarray(base_lon) * kx, np.asarray(base_lat) * ky
    cell = radius_m
    grid: dict[tuple[int, int], list[int]] = {}
    for i, (x, y) in enumerate(zip(bx, by)):
        grid.setdefault((int(x // cell), int(y // cell)), []).append(i)
    out = np.full(len(q_lon), -1, dtype=int)
    for j, (x, y) in enumerate(zip(np.asarray(q_lon) * kx, np.asarray(q_lat) * ky)):
        cx, cy = int(x // cell), int(y // cell)
        best, bd = -1, radius_m
        for gx in (cx - 1, cx, cx + 1):
            for gy in (cy - 1, cy, cy + 1):
                for i in grid.get((gx, gy), ()):
                    d = float(np.hypot(bx[i] - x, by[i] - y))
                    if d <= bd:
                        best, bd = i, d
        out[j] = best
    return out


# ---------- 수종·흉고 ----------
def load_species() -> pd.DataFrame:
    t = pd.read_csv(CONFIG_DIR / "species_reno.csv", keep_default_na=False)
    return t.set_index("species_ko")


def alias_map(table: pd.DataFrame) -> dict[str, str]:
    m = {}
    for sp, r in table.iterrows():
        m[_norm(sp)] = sp
        for a in str(r["aliases"]).split("|"):
            if a.strip():
                m[_norm(a)] = sp
    return m


def _norm(s: str) -> str:
    return re.sub(r"\s+", " ", str(s or "").strip().lower())


def species_of(name: str, aliases: dict[str, str]) -> str:
    n = _norm(name)
    if not n:
        return UNKNOWN
    if n in aliases:
        return aliases[n]
    n2 = n.replace("-", " ").replace("  ", " ")
    return aliases.get(n2, UNKNOWN)


DBH_CLASS = re.compile(r"(\d+)\s*t?o?\s*(\d+)\s*in")


def dbh_from_class(s: str):
    """'6 to 12 in' → (중앙값 cm, 표기). '>42 in' → 48인치로 본다."""
    t = str(s or "").strip().lower().replace('"', " in")
    if not t:
        return None, None
    if t.startswith(">"):
        return round(48 * 2.54, 1), ">42 in"
    m = DBH_CLASS.search(t)
    if not m:
        return None, None
    lo, hi = int(m.group(1)), int(m.group(2))
    if hi - lo > 6:  # '12 to 28 in' 같은 오타
        return None, None
    return round((lo + hi) / 2 * 2.54, 1), f"{lo}–{hi} in"


def title_name(s: str) -> str:
    s = re.sub(r"\s+", " ", str(s or "").strip())
    s = s.replace("REG. PARK", "REGIONAL PARK").replace("Reg. Park", "Regional Park")
    small = {"of", "at", "the", "and", "de"}
    words = []
    for i, w in enumerate(s.lower().split(" ")):
        if i and w in small:
            words.append(w)
        else:
            words.append(w[:1].upper() + w[1:])  # "ellen's park" → "Ellen's Park"
    return " ".join(words)


# ---------- 만들기 ----------
def build(refresh: bool = False) -> dict:
    print("리노 지역 데이터 만들기", file=sys.stderr)
    raw = {n: load_raw(n, refresh) for n in FETCHERS}
    table = load_species()
    aliases = alias_map(table)
    city = raw["reno_limits"]["features"][0]["geometry"]
    wards = [(f"Ward {int(f['properties']['WARD_NUM'])}", f["geometry"]) for f in raw["reno_wards"]["features"]]
    wards.sort(key=lambda w: w[0])
    unr_rel = next((r for r in raw["nominatim_unr"] if r.get("osm_type") == "relation" and r.get("geojson", {}).get("type") in ("Polygon", "MultiPolygon")), None)
    unr_geom = unr_rel["geojson"] if unr_rel else None
    areas = ([("University of Nevada, Reno", unr_geom)] if unr_geom else []) + wards

    rows = []
    # 1) Washoe County parks
    for f in raw["washoe_trees"]:
        g, a = f.get("geometry"), f["attributes"]
        if not g:
            continue
        dbh, cls = dbh_from_class(a.get("DBH"))
        sp = species_of(a.get("Common_Name"), aliases)
        issues = []
        if dbh is None:
            issues.append("dbh_missing")
        else:
            issues.append("dbh_class")
        if sp == UNKNOWN and _norm(a.get("Common_Name")) not in aliases and _norm(a.get("Common_Name")):
            issues.append("species_unmapped")
        if _norm(a.get("Condition")) == "poor":
            issues.append("condition_poor")
        rows.append({"tree_id": f"W{a['OBJECTID']}", "src": "washoe", "lon": g["x"], "lat": g["y"], "species_ko": sp,
                     "species_raw": (a.get("Common_Name") or "").strip(), "dbh_cm": dbh, "dbh_class": cls,
                     "road_section": title_name(a.get("Park_name")), "park": title_name(a.get("Park_name")),
                     "condition": (a.get("Condition") or "").strip().lower() or None, "year": a.get("Inventory_Year"),
                     "grade": "A" if dbh is not None else "C", "issues": issues, "dbh_block": dbh is not None})
    # 2) UNR campus points (+ Valley Road survey species)
    unr = [f for f in raw["unr_trees"] if f.get("geometry")]
    td = [f for f in raw["tdilts_trees"] if f.get("geometry")]
    ulon = np.array([f["geometry"]["x"] for f in unr]); ulat = np.array([f["geometry"]["y"] for f in unr])
    match = near(ulon, ulat, [f["geometry"]["x"] for f in td], [f["geometry"]["y"] for f in td], SURVEY_MATCH_M) if td else np.array([], int)
    survey_sp = {}
    for f, i in zip(td, match):
        sp = species_of(f["attributes"].get("Species"), aliases)
        if i >= 0 and sp != UNKNOWN and i not in survey_sp:
            survey_sp[i] = sp
    stumps = 0
    for i, f in enumerate(unr):
        g, a = f["geometry"], f["attributes"]
        sp = survey_sp.get(i, UNKNOWN)
        comment = (a.get("site_comme") or "").strip()
        if "stump" in comment.lower():  # 2013년에 이미 그루터기
            stumps += 1
            continue
        rows.append({"tree_id": f"U{a['site_ID']}", "src": "unr", "lon": g["x"], "lat": g["y"], "species_ko": sp,
                     "species_raw": comment, "dbh_cm": None, "dbh_class": None, "road_section": "UNR campus", "park": None,
                     "condition": None, "year": a.get("site_year"), "grade": "C",
                     "issues": ["dbh_missing", "species_from_survey" if i in survey_sp else "species_coded"] + (["stump"] if "stump" in comment.lower() else []),
                     "dbh_block": False})
    for f, i in zip(td, match):
        if i >= 0:
            continue
        g, a = f["geometry"], f["attributes"]
        rows.append({"tree_id": f"V{a['FID']}", "src": "unr", "lon": g["x"], "lat": g["y"], "species_ko": species_of(a.get("Species"), aliases),
                     "species_raw": (a.get("Species") or "").strip(), "dbh_cm": None, "dbh_class": None, "road_section": "Valley Road", "park": None,
                     "condition": None, "year": 2026, "grade": "C", "issues": ["dbh_missing", "survey_2026"], "dbh_block": False})
    df = pd.DataFrame(rows)
    # 3) 지역 범위(bbox) 안만. 시 경계는 표시용이고, 경계 밖 카운티 공원(Rancho San Rafael 등)도 리노 생활권이라 넣는다
    def in_bbox(d):
        w, s_, e, n = REGION_BBOX
        return (d["lon"] >= w) & (d["lon"] <= e) & (d["lat"] >= s_) & (d["lat"] <= n)
    inside = in_bbox(df).to_numpy()
    dropped_outside = int((~inside).sum())
    df = df[inside].reset_index(drop=True)
    # 4) OSM 나무: 5m 안에 다른 자료의 나무가 없을 때만
    osm_rows = []
    for e in raw["osm_trees_reno"].get("elements", []):
        if e.get("type") != "node":
            continue
        tags = e.get("tags") or {}
        sp = species_of(tags.get("species:en") or tags.get("species") or tags.get("genus") or "", aliases)
        osm_rows.append({"tree_id": f"osm-{e['id']}", "src": "osm", "lon": e["lon"], "lat": e["lat"], "species_ko": sp, "species_raw": tags.get("species:en") or "",
                         "dbh_cm": None, "dbh_class": None, "road_section": None, "park": None, "condition": None, "year": None, "grade": "C",
                         "issues": ["dbh_missing"], "dbh_block": False})
    osm = pd.DataFrame(osm_rows)
    osm = osm[in_bbox(osm).to_numpy()].reset_index(drop=True)
    dup = near(df["lon"], df["lat"], osm["lon"], osm["lat"], DUP_RADIUS_M) >= 0
    osm_dropped = int(dup.sum())
    df = pd.concat([df, osm[~dup]], ignore_index=True)
    df["issues"] = df["issues"].map(lambda x: ";".join(x))

    # 5) 구역(Ward·캠퍼스)과 공원. Ward 밖(카운티 땅)에 있는 공원은 그 공원이 곧 구역이 된다
    park_polys = {}
    for f in raw["washoe_parks"]:
        a, g = f["attributes"], f.get("geometry")
        if g and g.get("rings"):
            park_polys[title_name(a.get("ParkName"))] = {"type": "Polygon" if len(g["rings"]) == 1 else "MultiPolygon",
                                                          "coordinates": g["rings"] if len(g["rings"]) == 1 else [[r] for r in g["rings"]]}
    parks_with_trees = [p for p in sorted(df["park"].dropna().unique()) if p in park_polys]
    lon_a, lat_a = df["lon"].to_numpy(float), df["lat"].to_numpy(float)
    ward_name, _ = assign_areas(areas, lon_a, lat_a, edge_m=0.0)
    park_as_area, park_features = [], []
    for pk in parks_with_trees:
        rows_pk = (df["park"] == pk).to_numpy()
        if (ward_name[rows_pk] == None).mean() > 0.5:  # noqa: E711  공원 나무 대부분이 Ward 밖
            park_as_area.append((pk, park_polys[pk]))
        else:
            park_features.append({"type": "Feature", "properties": {"name": pk, "kind": "jibun", "gu": "Reno"}, "geometry": round_geom(park_polys[pk])})
    areas = areas + park_as_area
    dong, edge = assign_areas(areas, lon_a, lat_a)
    # 아직 구역이 없는 점(Ward 틈·시 경계 밖)은 가장 가까운 구역 중심으로
    centers = {n: centroid(g) for n, g in areas}
    kx, ky = meters(float(np.mean(lat_a)))
    for i in np.flatnonzero(dong == None):  # noqa: E711
        if df.at[i, "park"] in centers:
            dong[i] = df.at[i, "park"]
        else:
            dong[i] = min(centers, key=lambda n: np.hypot((centers[n][0] - lon_a[i]) * kx, (centers[n][1] - lat_a[i]) * ky))
        edge[i] = 1
    df["dong"], df["dong_edge"] = dong, edge

    # 6) 탄소
    params = json.loads((CONFIG_DIR / "carbon_params_reno.json").read_text(encoding="utf-8"))
    for col in ("jenkins_group", "alt_group", "growth_class", "mature_height_class", "scientific_name"):
        df[col] = df["species_ko"].map(table[col])
    df["carbon_eligible"] = df["dbh_cm"].notna() & df["grade"].isin(["A", "B"])
    elig = df[df["carbon_eligible"]].assign(area="all")
    per_tree, acc = carbon.simulate(elig, params, group_cols=("area", "road_section", "species_ko"))
    point = carbon.point_estimate(elig, params)
    df = df.join(per_tree).join(point)
    groups = carbon.summarize_groups(acc, PCT)
    counts = {col: elig[col].value_counts() for col in ("road_section", "species_ko")}
    for col in ("road_section", "species_ko"):
        for row in groups[col]:
            row["count"] = int(counts[col].get(row["key"], 0))

    species_summary = []
    for sp, g in elig.groupby("species_ko"):
        rep_dbh = float(g["dbh_cm"].median())
        rep = pd.DataFrame([{"species_ko": sp, "dbh_cm": rep_dbh, "jenkins_group": table.loc[sp, "jenkins_group"], "alt_group": table.loc[sp, "alt_group"],
                             "growth_class": table.loc[sp, "growth_class"], "mature_height_class": table.loc[sp, "mature_height_class"], "dbh_block": True}])
        sim, _ = carbon.simulate(rep, params, n=4000)
        total = next(r for r in groups["species_ko"] if r["key"] == sp)
        species_summary.append({"species": sp, "scientific_name": table.loc[sp, "scientific_name"], "count": int(len(g)), "median_dbh": rep_dbh,
                                "total_seq_t": total["seq_t"], "total_storage_t": total["storage_t"],
                                "rep_seq": [round(float(sim[f"seq_co2_p{q}"].iloc[0]), 1) for q in PCT], "dbh_block_share": 1.0})
    species_summary.sort(key=lambda r: -r["count"])
    big = elig["dbh_cm"] >= 60
    seq50 = df.loc[elig.index, "seq_co2_p50"]
    model_notes = {"large_tree": {"threshold_cm": 60.0, "count": int(big.sum()), "share_trees": round(float(big.mean()), 4) if len(elig) else 0,
                                  "share_seq_p50": round(float(seq50[big].sum() / seq50.sum()), 4) if seq50.sum() else 0}}

    # 7) 웹 파일
    species = sorted(df["species_ko"].unique())
    roads = sorted(df["road_section"].dropna().astype(str).unique())
    dongs = sorted(df["dong"].dropna().unique())
    sp_idx = {s: i for i, s in enumerate(species)}; rd_idx = {r: i for i, r in enumerate(roads)}; dong_idx = {d: i for i, d in enumerate(dongs)}

    def rl(series, digits):
        return [None if pd.isna(v) else round(float(v), digits) for v in series]

    trees = {
        "species": species, "roads": roads, "dongs": dongs, "sections": [], "grades": GRADES,
        "id": df["tree_id"].tolist(),
        "dong": [None if d is None else dong_idx[d] for d in df["dong"]],
        "sec": [None] * len(df), "dong_edge": df["dong_edge"].astype(int).tolist(),
        "lon": rl(df["lon"], 6), "lat": rl(df["lat"], 6), "dbh": rl(df["dbh_cm"], 1),
        "sp": df["species_ko"].map(sp_idx).tolist(),
        "rd": [None if pd.isna(r) else rd_idx[str(r)] for r in df["road_section"]],
        "srcs": list(SOURCES), "src": df["src"].map(list(SOURCES).index).tolist(),
        "grade": df["grade"].map(GRADES.index).tolist(),
        "block": df["dbh_block"].astype(int).tolist(),
        "seq": [rl(df[f"seq_co2_p{q}"], 1) for q in PCT], "stor": [rl(df[f"storage_co2_p{q}"], 0) for q in PCT],
        "point_seq": rl(df["point_seq_co2"], 1),
    }
    issue_labels = {"dbh_class": ("DBH recorded as a 6-inch class; midpoint used", True), "dbh_missing": ("No trunk diameter → no carbon estimate", False),
                    "species_unmapped": ("Species not in the table → Other", False), "species_coded": ("Species stored as a code without a key → unknown", False),
                    "species_from_survey": ("Species taken from the 2026 Valley Road survey point within 8 m", True), "condition_poor": ("Condition rated poor in the inventory", True),
                    "stump": ("Noted as a stump in 2013", False), "survey_2026": ("Point from the 2026 Valley Road survey", True)}
    issue_counts = df["issues"].str.split(";").explode().value_counts()
    quality = {"rows": int(len(df)), "grades": {g: int((df["grade"] == g).sum()) for g in GRADES}, "on_map": int((df["grade"] != "X").sum()),
               "issues": [{"code": c, "label": issue_labels.get(c, (c, False))[0], "count": int(n), "share": round(float(n) / len(df), 4), "info_only": issue_labels.get(c, (c, False))[1]}
                          for c, n in issue_counts.items() if c],
               "dropped_outside_city": dropped_outside, "osm_dropped_as_duplicate": osm_dropped}
    species_info = {s: {k: table.loc[s, k] for k in ("scientific_name", "jenkins_group", "alt_group", "growth_class", "mature_height_class", "crown_shape",
                                                      "leaf_habit", "autumn_color", "autumn_color_name", "mapping_note")} for s in species}
    summary = {
        "meta": {"input": "public ArcGIS Online layers + OpenStreetMap", "kind": "real", "label": "Reno park and campus trees (public data, 2010–2026)",
                 "param_version": params.get("version"), "n_draws": params["n_draws"], "interval": list(PCT), "built": dt.date.today().isoformat(),
                 "notes": ["Washoe County parks inventory covers county parks, not street trees. The City of Reno street-tree inventory (TreeKeeper) is not public yet.",
                           "UNR campus points have no species or diameter in the public layer; species codes need the university's key."]},
        "extraction": None, "quality": quality,
        "totals": next((r for r in groups["area"]), {"key": "all", "storage_t": [0, 0, 0], "seq_t": [0, 0, 0]}),
        "model_notes": model_notes, "species": species_summary,
        "roads": sorted(groups["road_section"], key=lambda r: -r["count"])[:30],
        "species_info": species_info,
        "sources": [{"key": k, **v, "count": int((df["src"] == k).sum())} for k, v in SOURCES.items()],
        "trees_total": int(len(df)), "trees_without_dbh": int(df["dbh_cm"].isna().sum()),
    }
    # 지명 사전: 시 → Ward·캠퍼스 → 공원(jibun) → OSM 동네 이름(poi)
    def area_center(g):
        return centroid(g)
    gaz = [{"kind": "gu", "name": "Reno", "gu": "Reno", "lon": -119.8138, "lat": 39.5296, "alias": ["Reno, NV", "City of Reno"]}]
    for n, g in areas:
        c = area_center(g)
        cat = "Park" if n in park_polys else ("Campus" if n.startswith("University") else None)
        gaz.append({"kind": "dong", "name": n, "dongName": n, "gu": "Reno", "hjd": n, "lon": c[0], "lat": c[1], **({"cat": cat} if cat else {})})
    ward_of = {}
    for feat in park_features:
        c = centroid(feat["geometry"])
        w, _ = assign_areas(areas, np.array([c[0]]), np.array([c[1]]), edge_m=0.0)
        ward_of[feat["properties"]["name"]] = w[0]
        gaz.append({"kind": "jibun", "name": feat["properties"]["name"], "dongName": feat["properties"]["name"], "gu": "Reno", "hjd": w[0] or "Reno", "lon": c[0], "lat": c[1]})
    for e in raw["osm_neighbourhoods_reno"].get("elements", []):
        t = e.get("tags") or {}
        lon = e.get("lon") or (e.get("center") or {}).get("lon"); lat = e.get("lat") or (e.get("center") or {}).get("lat")
        if t.get("name") and lon and lat and contains(city, np.array([lon]), np.array([lat]))[0]:
            w, _ = assign_areas(areas, np.array([lon]), np.array([lat]), edge_m=0.0)
            gaz.append({"kind": "poi", "cat": "Neighborhood", "name": t["name"], "lon": round(lon, 5), "lat": round(lat, 5), "gu": "Reno", "hjd": w[0] or "Reno", "rank": 2})
    places = []
    for kind, col in (("dong", "dong"), ("road", "road_section")):
        for name, g in df.dropna(subset=[col]).groupby(col):
            places.append({"kind": kind, "name": str(name), "count": int(len(g)), "lon": round(float(g["lon"].mean()), 5), "lat": round(float(g["lat"].mean()), 5)})
    places.sort(key=lambda p: (p["kind"], -p["count"]))
    dongs_geo = {"type": "FeatureCollection", "features":
                 [{"type": "Feature", "properties": {"name": n, "kind": "dong", "gu": "Reno"}, "geometry": round_geom(g)} for n, g in areas] + park_features}
    boundary = {"type": "FeatureCollection", "features": [{"type": "Feature", "properties": {
        "name": "Reno", "source": "City of Reno GIS, Reno City Limits and Wards 2021 (public ArcGIS Online layer)", "license": "City of Reno open data",
        "retrieved": dt.date.today().isoformat()}, "geometry": round_geom(city)}]}

    OUT.mkdir(parents=True, exist_ok=True)
    compact = {"separators": (",", ":"), "ensure_ascii": False}
    (OUT / "trees.json").write_text(json.dumps(trees, **compact), encoding="utf-8")
    (OUT / "summary.json").write_text(json.dumps(summary, **compact), encoding="utf-8")
    (OUT / "params.json").write_text(json.dumps(params, **compact), encoding="utf-8")
    (OUT / "places.json").write_text(json.dumps(places, **compact), encoding="utf-8")
    (OUT / "gazetteer.json").write_text(json.dumps(gaz, **compact), encoding="utf-8")
    (OUT / "dongs.geojson").write_text(json.dumps(dongs_geo, **compact), encoding="utf-8")
    (OUT / "boundary.geojson").write_text(json.dumps(boundary, **compact), encoding="utf-8")
    shutil.copyfile(CONFIG_DIR / "tree_form.json", OUT / "tree_form.json")
    shutil.copyfile(CONFIG_DIR / "activities.json", OUT / "activities.json")
    if not (OUT / "backend.json").exists():
        (OUT / "backend.json").write_text(json.dumps({"url": "", "key": "", "note": "US Supabase project for the online layer. Only the project URL and the publishable (anon) key go here; never the secret/service_role key. Empty = this device only."}, indent=1), encoding="utf-8")
    if not (OUT / "leafid.json").exists():
        (OUT / "leafid.json").write_text(json.dumps({"note": "Leaf-photo species recognition is not built for Reno yet (run pipeline/leafid.mjs with the Reno species list).",
                                                      "model": "Xenova/mobileclip_s0", "dtype": "q8", "logit_scale": 100, "prior_strength": 0.5, "tta": False, "built": None,
                                                      "classes": [], "other": UNKNOWN}, indent=1), encoding="utf-8")
    df.to_csv(RAW_DIR.parent / "out" / "reno_trees.csv", index=False, encoding="utf-8-sig") if (RAW_DIR.parent / "out").exists() else None
    return {"trees": int(len(df)), "by_source": df["src"].value_counts().to_dict(), "dropped_outside_city": dropped_outside, "osm_dropped_as_duplicate": osm_dropped,
            "carbon_eligible": int(df["carbon_eligible"].sum()), "species": len(species), "dongs": dongs, "parks": len(park_features),
            "unr_species_from_survey": len(survey_sp), "unr_stumps_dropped": stumps, "totals": summary["totals"], "top_species": [(s["species"], s["count"]) for s in species_summary[:8]],
            "unmapped_names": df.loc[df["issues"].str.contains("species_unmapped"), "species_raw"].value_counts().head(15).to_dict(),
            "bytes": {p.name: p.stat().st_size for p in OUT.iterdir()}}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--fetch", action="store_true", help="원자료를 다시 받는다")
    args = ap.parse_args()
    print(json.dumps(build(args.fetch), ensure_ascii=False, indent=1, default=str))


if __name__ == "__main__":
    main()
