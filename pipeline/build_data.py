"""
VahanVerse data pipeline.

Turns the open source layers in data/raw/ into the compact files the web
platform reads (web/data/*.js). Every modelled number is tagged as modelled,
and every assumption is written to web/data/meta.js so the UI can show it.

Run from the repo root:
    bash pipeline/fetch_sources.sh      # once
    python3 pipeline/build_data.py

Needs: shapely>=2, h3>=4, scipy, numpy
"""
import csv, json, math, os, re, sys, time
from collections import defaultdict, Counter

import numpy as np
import h3
from scipy.spatial import cKDTree
from shapely.geometry import shape, Point, Polygon, mapping
from shapely.ops import unary_union
from shapely import STRtree

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, "data", "raw")
REPOS = os.path.join(RAW, "sources", "_repos")
OUT = os.path.join(ROOT, "web", "data")
os.makedirs(OUT, exist_ok=True)
T0 = time.time()

def log(*a):
    print(f"[{time.time()-T0:6.1f}s]", *a, flush=True)

# ---------------------------------------------------------------- assumptions
# Every number the model uses that is not read from a dataset lives here, and
# is copied into meta.js so the platform can show it next to the result.
A = {
    "fleet_to_2025_reg_ratio": 4.2,   # UP 1.77M fleet (Aug-2026) / 4.05L 2025 regs = 4.4; MH 1.13M / 2.66L = 4.2 (DTE, VAHAN)
    "urban_weight_k": 2.0,            # district EV share ~ population x (1 + k x urban share)
    "access_km_rural": 10.0,          # a hex counts as served if a public station is within this distance
    "city_access_km": 1.0,            # MoP 2024: one station per 1 km x 1 km grid in urban areas by 2030
    "corridor_buffer_km": 5.0,        # a station within this distance of the corridor line serves it
    "corridor_spacing_km": 20.0,      # MoP 2024: a station every 20 km on highways
    "corridor_fast_spacing_km": 100.0,# MoP 2024: fast charging every 100 km for long-range / heavy EVs
    "fast_kw": 50.0,                  # DC at or above this counts as fast for corridor analysis
    "hex_res": 5,                     # national grid, ~252 km2 per cell
    "city_hex_res": 8,                # city grid, ~0.74 km2 per cell (close to the MoP 1 km2 grid)
    "city_radius_km": 18.0,
    "city_density_r0": "radius / 3 (Clark gradient)",
}

def norm(s):
    s = (s or "").lower().replace("&", "and")
    s = re.sub(r"\(.*?\)", " ", s)
    s = re.sub(r"[^a-z]", "", s)
    return s

STATE_FIX = {  # charger-dataset / census spellings -> boundary spellings
    "jammuandkashmir": "Jammu and Kashmir", "nctofdelhi": "Delhi", "delhi": "Delhi",
    "arunanchalpradesh": "Arunachal Pradesh", "tamilnadu": "Tamil Nadu",
    "andamanandnicobarisland": "Andaman and Nicobar Islands",
    "andamanandnicobarislands": "Andaman and Nicobar Islands",
    "dadaraandnagarhavelli": "Dadra and Nagar Haveli and Daman and Diu",
    "dadraandnagarhaveli": "Dadra and Nagar Haveli and Daman and Diu",
    "damananddiu": "Dadra and Nagar Haveli and Daman and Diu",
    "dadraandnagarhavelianddamananddiu": "Dadra and Nagar Haveli and Daman and Diu",
    "dadraandnagarhavelianddamandiu": "Dadra and Nagar Haveli and Daman and Diu",
}

def km2(geom):
    """Approximate area in km2 for a lon/lat geometry (local equirectangular)."""
    if geom.is_empty:
        return 0.0
    lat = geom.centroid.y
    return geom.area * 111.32 * 111.32 * math.cos(math.radians(lat))

def hav(lat1, lon1, lat2, lon2):
    R = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp/2)**2 + math.cos(p1)*math.cos(p2)*math.sin(dl/2)**2
    return 2*R*math.asin(math.sqrt(a))

def xy(lat, lon):
    """Project to km on a local plane (good enough for nearest-neighbour inside India)."""
    lat = np.asarray(lat, float); lon = np.asarray(lon, float)
    return np.c_[lon * 111.32 * np.cos(np.radians(22.0)) , lat * 110.57]

def rnd(v, n=3):
    return None if v is None else round(float(v), n)

# ---------------------------------------------------------------- 1. states (VAHAN)
vahan = {}
with open(os.path.join(RAW, "state_vahan_2025.csv")) as f:
    for r in csv.DictReader(f):
        vahan[r["state"]] = {
            "ev2025": int(r["ev_registrations_2025"]) if r["ev_registrations_2025"] else None,
            "pcs_official": int(r["public_charging_stations_mop_dec2025"]) if r["public_charging_stations_mop_dec2025"] else None,
        }
STATES = sorted(vahan)
log("states", len(STATES))

# ---------------------------------------------------------------- 2. districts
U = json.load(open(os.path.join(REPOS, "udit-001__india-maps-data", "geojson", "india.geojson")))["features"]
census = json.load(open(os.path.join(REPOS, "shrinivas-sn__india-census-2011-api", "data", "census", "districts.json")))
census_by_code = {c["district_code"]: c for c in census}

dists = []
for f in U:
    p = f["properties"]
    g = shape(f["geometry"]).buffer(0)
    if g.is_empty:
        continue
    st = p.get("st_nm")
    name = p.get("district") or None
    dists.append({"name": name, "state": st, "code": str(p.get("dt_code", "")).zfill(3) if p.get("dt_code") else None,
                  "year": p.get("year"), "geom": g})

# drop unnamed slivers and any polygon that is mostly a duplicate of named ones
named = [d for d in dists if d["name"]]
tree = STRtree([d["geom"] for d in named])
keep = []
for d in dists:
    if d["name"]:
        others = [named[i]["geom"] for i in tree.query(d["geom"]) if named[i] is not d]
        if others:
            ov = d["geom"].intersection(unary_union(others)).area / d["geom"].area
            if ov > 0.6 and km2(d["geom"]) > 1000:   # an aggregate polygon (e.g. whole-state 'Delhi')
                log("  drop aggregate polygon", d["name"], d["state"], f"{ov:.0%} covered")
                continue
        keep.append(d)
    else:
        # unnamed feature: these are whole-state outlines in the source; drop if named districts already cover it
        others = [named[i]["geom"] for i in tree.query(d["geom"])]
        ov = d["geom"].intersection(unary_union(others)).area / d["geom"].area if others else 0
        if ov > 0.5:
            continue
        d["name"] = f"{d['state']} (unnamed)"
        keep.append(d)
dists = keep
# disambiguate duplicate names within a state
cnt = Counter((d["state"], d["name"]) for d in dists)
seen = Counter()
for d in dists:
    k = (d["state"], d["name"])
    if cnt[k] > 1:
        seen[k] += 1
        d["name"] = f"{d['name']} ({seen[k]})"
for i, d in enumerate(dists):
    d["id"] = i
    d["area_km2"] = km2(d["geom"])
log("districts", len(dists), "area sum", round(sum(d["area_km2"] for d in dists)/1e6, 3), "M km2")

# ---------------------------------------------------------------- 3. population
P = json.load(open(os.path.join(REPOS, "nandometzger__india_projected_census", "data", "processed", "india_comprehensive_projections.geojson")))["features"]
popsrc = []
state_pop = defaultdict(lambda: [0.0, 0.0, 0.0])  # 2011, 2025, 2030
for f in P:
    p = f["properties"]
    if not p.get("pop_2025") or not p.get("area_km2"):
        continue
    g = shape(f["geometry"]).buffer(0)
    popsrc.append({"g": g, "d25": p["pop_2025"] / p["area_km2"], "d30": p["pop_2030"] / p["area_km2"],
                   "d11": p["pop_2011"] / p["area_km2"]})
    sn = p.get("state_name")
    if sn:
        sp = state_pop[norm(sn)]
        sp[0] += p["pop_2011"]; sp[1] += p["pop_2025"]; sp[2] += p["pop_2030"]
ptree = STRtree([s["g"] for s in popsrc])
nat_growth25 = sum(v[1] for v in state_pop.values()) / sum(v[0] for v in state_pop.values())
nat_growth30 = sum(v[2] for v in state_pop.values()) / sum(v[0] for v in state_pop.values())

def state_growth(st):
    v = state_pop.get(norm(st)) or state_pop.get(norm(st.replace("Delhi", "Nct Of Delhi")))
    if v and v[0] > 0:
        return v[1] / v[0], v[2] / v[0]
    return nat_growth25, nat_growth30

pop_method = Counter()
for d in dists:
    covered = 0.0; p25 = 0.0; p30 = 0.0
    for i in ptree.query(d["geom"]):
        s = popsrc[i]
        inter = d["geom"].intersection(s["g"])
        if inter.is_empty:
            continue
        a = km2(inter)
        covered += a; p25 += a * s["d25"]; p30 += a * s["d30"]
    gap = max(0.0, d["area_km2"] - covered)
    c = census_by_code.get(d["code"]) if d["code"] else None
    g25, g30 = state_growth(d["state"])
    if gap / max(d["area_km2"], 1e-9) > 0.15 and c:
        # projection layer has a hole here: use Census 2011 x state growth for the uncovered part
        dens11 = c["strata"]["total"]["population"]["persons"] / d["area_km2"]
        p25 += gap * dens11 * g25; p30 += gap * dens11 * g30
        pop_method["census_fill"] += 1
    elif gap / max(d["area_km2"], 1e-9) > 0.15:
        pop_method["state_density_fill"] += 1
        d["_needs_state_fill"] = gap
    else:
        pop_method["projection"] += 1
    d["pop2025"] = p25; d["pop2030"] = p30
# state-mean fill for anything still uncovered
for st in STATES:
    ds = [d for d in dists if d["state"] == st]
    dens = sum(d["pop2025"] for d in ds) / max(1, sum(d["area_km2"] - d.get("_needs_state_fill", 0) for d in ds))
    g25, g30 = state_growth(st)
    for d in ds:
        if d.get("_needs_state_fill"):
            d["pop2025"] += d["_needs_state_fill"] * dens
            d["pop2030"] += d["_needs_state_fill"] * dens * g30 / g25
# districts inside India's official boundary that are not under Indian administration:
# keep the geometry on the map, but they carry no population, EVs or ranking.
NOT_ADMIN = {("Jammu and Kashmir", "Muzaffarabad"), ("Jammu and Kashmir", "Mirpur")}
for d in dists:
    d["na"] = (d["state"], d["name"]) in NOT_ADMIN
    if d["na"]:
        d["pop2025"] = 0.0; d["pop2030"] = 0.0; d.pop("_needs_state_fill", None)
# calibrate: each state's 2025 total = Census 2011 state population x projected state growth
cs = json.load(open(os.path.join(REPOS, "shrinivas-sn__india-census-2011-api", "data", "census", "states.json")))
cs_pop = defaultdict(float)
for c in cs:
    nm = STATE_FIX.get(norm(c.get("name") or c.get("state_name")), None) or (c.get("name") or c.get("state_name")).title()
    cs_pop[norm(nm)] += c["strata"]["total"]["population"]["persons"]
# Telangana & Ladakh did not exist in 2011: split their parents by current model shares
for parent, child in (("Andhra Pradesh", "Telangana"), ("Jammu and Kashmir", "Ladakh")):
    a = sum(d["pop2025"] for d in dists if d["state"] == parent); b = sum(d["pop2025"] for d in dists if d["state"] == child)
    tot = cs_pop[norm(parent)]
    if a + b > 0:
        cs_pop[norm(parent)] = tot * a / (a + b); cs_pop[norm(child)] = tot * b / (a + b)
calib = {}
for st in STATES:
    ds = [d for d in dists if d["state"] == st]
    cur = sum(d["pop2025"] for d in ds)
    g25, g30 = state_growth(st)
    target = cs_pop.get(norm(st), 0) * g25
    if cur > 0 and target > 0:
        f = target / cur
        calib[st] = round(f, 3)
        for d in ds:
            d["pop2025"] *= f; d["pop2030"] *= f
log("calibration factors", calib)
A["population_calibration"] = "state total = Census 2011 x projected state growth (2011->2025)"
log("population methods", dict(pop_method), "India 2025 =", round(sum(d["pop2025"] for d in dists) / 1e7, 2), "crore")

# urban share (Census 2011): by code, then by name inside state, then state average
census_by_name = {(norm(c["state_name"]), norm(c["name"])): c for c in census}
state_urban = defaultdict(lambda: [0, 0])
for c in census:
    t = c["strata"]["total"]["population"]["persons"]; u = c["strata"]["urban"]["population"]["persons"]
    state_urban[norm(c["state_name"])][0] += u; state_urban[norm(c["state_name"])][1] += t
urb_method = Counter()
for d in dists:
    c = census_by_code.get(d["code"]) if d["code"] else None
    if c and norm(c["name"])[:5] != norm(d["name"])[:5]:
        c2 = census_by_name.get((norm(c["state_name"]), norm(d["name"])))
        c = c2 or c
    if not c:
        for (sn, dn), cc in census_by_name.items():
            if dn == norm(d["name"]):
                c = cc; break
    if c:
        t = c["strata"]["total"]["population"]["persons"]; u = c["strata"]["urban"]["population"]["persons"]
        d["urban"] = u / t if t else 0.0
        urb_method["census"] += 1
    else:
        su = state_urban.get(norm(d["state"])) or state_urban.get(norm("NCT OF " + d["state"]))
        d["urban"] = su[0] / su[1] if su and su[1] else 0.3
        urb_method["state_avg"] += 1
for d in dists:
    if d["state"] in ("Delhi", "Chandigarh"):
        d["urban"] = max(d["urban"], 0.9)
log("urban share", dict(urb_method))

# ---------------------------------------------------------------- 4. chargers
rows = list(csv.DictReader(open(os.path.join(RAW, "sources", "charging_stations.csv"), encoding="utf-8")))
dtree = STRtree([d["geom"] for d in dists])
chargers = []
ops = Counter()
for r in rows:
    try:
        lat, lng = float(r["lat"]), float(r["lng"])
    except ValueError:
        continue
    pt = Point(lng, lat)
    hits = [i for i in dtree.query(pt) if dists[i]["geom"].covers(pt)]
    if not hits:
        near = dtree.nearest(pt)
        if dists[near]["geom"].distance(pt) > 0.05:   # > ~5 km off land boundary: drop
            continue
        hits = [int(near)]
    kw = float(r["max_power_kw"]) if r["max_power_kw"] else None
    dc = int(r["dc_points"] or 0); ac = int(r["ac_points"] or 0); n = int(r["n_points"] or 0)
    is_dc = dc > 0 or (kw is not None and kw >= 15)
    chargers.append({"lat": lat, "lng": lng, "d": hits[0], "kw": kw, "dc": is_dc,
                     "fast": (kw is not None and kw >= A["fast_kw"]),
                     "pts": n if n else (ac + dc if ac + dc else None),
                     "op": r["operator"] or "Unknown", "name": r["name"], "city": r["city"],
                     "src": int(r["n_sources"] or 1)})
    ops[r["operator"] or "Unknown"] += 1
log("chargers placed", len(chargers), "of", len(rows))
known_pts = [c["pts"] for c in chargers if c["pts"]]
MED_PTS = float(np.median(known_pts)) if known_pts else 2.0
A["median_points_per_station"] = MED_PTS
log("median charge points per station (where published):", MED_PTS, "from", len(known_pts))

for d in dists:
    d["st_n"] = 0; d["st_dc"] = 0; d["st_fast"] = 0; d["pts"] = 0
for c in chargers:
    d = dists[c["d"]]
    d["st_n"] += 1; d["st_dc"] += int(c["dc"]); d["st_fast"] += int(c["fast"])
    d["pts"] += c["pts"] if c["pts"] else MED_PTS

# ---------------------------------------------------------------- 5. EVs per district (modelled)
for st in STATES:
    ds = [d for d in dists if d["state"] == st]
    ev = vahan[st]["ev2025"]
    w = [d["pop2025"] * (1 + A["urban_weight_k"] * d["urban"]) for d in ds]
    W = sum(w)
    for d, wi in zip(ds, w):
        d["ev2025"] = ev * wi / W if (ev is not None and W > 0) else None
        d["fleet"] = d["ev2025"] * A["fleet_to_2025_reg_ratio"] if d["ev2025"] is not None else None

# Drop-in: district-level VAHAN figures (e.g. RTO data mapped to districts) replace the model
# wherever a row matches. File: data/raw/vahan_district_2025.csv  (state,district,ev_registrations_2025)
override = os.path.join(RAW, "vahan_district_2025.csv")
n_over = 0
if os.path.exists(override):
    idx = {(norm(d["state"]), norm(d["name"])): d for d in dists}
    for r in csv.DictReader(open(override)):
        d = idx.get((norm(r["state"]), norm(r["district"])))
        if d and r.get("ev_registrations_2025"):
            d["ev2025"] = float(r["ev_registrations_2025"]); d["ev_src"] = "vahan"
            d["fleet"] = d["ev2025"] * A["fleet_to_2025_reg_ratio"]; n_over += 1
log("district VAHAN overrides applied:", n_over)
A["district_vahan_overrides"] = n_over

# ---------------------------------------------------------------- 6. national hex grid
log("building national hex grid res", A["hex_res"])
india = unary_union([d["geom"] for d in dists]).buffer(0)
cells = set()
for d in dists:
    g = d["geom"]
    polys = list(g.geoms) if g.geom_type == "MultiPolygon" else [g]
    for pg in polys:
        try:
            shp = h3.LatLngPoly([(y, x) for x, y in pg.exterior.coords])
            cells.update(h3.polygon_to_cells(shp, A["hex_res"]))
        except Exception:
            pass
        cells.add(h3.latlng_to_cell(pg.representative_point().y, pg.representative_point().x, A["hex_res"]))
cells = sorted(cells)
log("hexes", len(cells))
cent = np.array([h3.cell_to_latlng(c) for c in cells])
hex_d = []
for (la, lo) in cent:
    pt = Point(lo, la)
    hits = [i for i in dtree.query(pt) if dists[i]["geom"].covers(pt)]
    hex_d.append(int(hits[0]) if hits else int(dtree.nearest(pt)))
hex_d = np.array(hex_d)
cell_area = np.array([h3.cell_area(c, unit="km^2") for c in cells])
# hex population: district density x hex area, then rescaled so the district total is exact
hex_pop = np.zeros(len(cells))
for i, di in enumerate(hex_d):
    d = dists[di]
    hex_pop[i] = d["pop2025"] / max(d["area_km2"], 1) * cell_area[i]
for d in dists:
    m = hex_d == d["id"]
    s = hex_pop[m].sum()
    if s > 0:
        hex_pop[m] *= d["pop2025"] / s
    d["n_hex"] = int(m.sum())

cxy = xy([c["lat"] for c in chargers], [c["lng"] for c in chargers])
ctree = cKDTree(cxy)
hxy = xy(cent[:, 0], cent[:, 1])
near_km, _ = ctree.query(hxy)
fast_idx = [i for i, c in enumerate(chargers) if c["dc"]]
ftree = cKDTree(cxy[fast_idx])
near_dc_km, _ = ftree.query(hxy)
hex_cnt = Counter(h3.latlng_to_cell(c["lat"], c["lng"], A["hex_res"]) for c in chargers)
cell_index = {c: i for i, c in enumerate(cells)}

for d in dists:
    m = hex_d == d["id"]
    p = hex_pop[m]; nk = near_km[m]
    tot = p.sum()
    d["pop_unserved_share"] = float(p[nk > A["access_km_rural"]].sum() / tot) if tot > 0 else 0.0
    d["median_km_to_station"] = float(np.median(nk)) if len(nk) else None
    d["median_km_to_dc"] = float(np.median(near_dc_km[m])) if len(nk) else None

# ---------------------------------------------------------------- 7. district gap score
def pct_rank(vals, higher_is_worse=True):
    v = np.array([np.nan if x is None else x for x in vals], float)
    ok = ~np.isnan(v)
    out = np.full(len(v), np.nan)
    order = v[ok].argsort().argsort()
    out[ok] = order / max(1, ok.sum() - 1)
    return out if higher_is_worse else 1 - out

for d in dists:
    d["ev_per_station"] = (d["ev2025"] / d["st_n"]) if (d["ev2025"] is not None and d["st_n"] > 0) else (d["ev2025"] if d["ev2025"] is not None else None)
    d["st_per_lakh"] = d["st_n"] / max(d["pop2025"], 1) * 1e5
    d["dc_share"] = d["st_dc"] / d["st_n"] if d["st_n"] else 0.0
    d["st_per_1000km2"] = d["st_n"] / max(d["area_km2"], 1) * 1000

INDICATORS = [  # key, label, weight, higher_is_worse
    ("ev_per_station", "EVs registered (2025) per public station", 0.30, True),
    ("pop_unserved_share", "Share of people >10 km from any public station", 0.25, True),
    ("st_per_lakh", "Public stations per lakh people", 0.20, False),
    ("st_per_1000km2", "Public stations per 1,000 km²", 0.15, False),
    ("dc_share", "Share of stations with DC charging", 0.10, False),
]
norms = {}
for key, _, _, worse in INDICATORS:
    norms[key] = pct_rank([None if d["na"] else d[key] for d in dists], worse)
for i, d in enumerate(dists):
    tot = 0; wsum = 0
    d["n"] = {}
    for key, _, w, _ in INDICATORS:
        v = norms[key][i]
        d["n"][key] = None if np.isnan(v) else round(float(v), 4)
        if not np.isnan(v):
            tot += w * v; wsum += w
    d["gap"] = 100 * tot / wsum if (wsum and not d["na"]) else None

# ---------------------------------------------------------------- 8. corridors
CORRIDORS = [
  ("delhi-mumbai", "Delhi – Mumbai", "NH48", [(28.61,77.21),(28.46,77.03),(27.89,76.29),(26.91,75.79),(26.45,74.64),(25.35,74.63),(24.88,74.63),(24.58,73.71),(23.60,72.97),(23.02,72.57),(22.31,73.18),(21.70,72.98),(21.17,72.83),(20.37,72.90),(19.08,72.88)]),
  ("delhi-kolkata", "Delhi – Kolkata", "NH19", [(28.61,77.21),(28.41,77.32),(27.49,77.67),(27.18,78.01),(26.78,79.02),(26.45,80.33),(25.93,80.81),(25.44,81.85),(25.32,82.97),(25.17,83.62),(24.75,84.37),(23.80,86.43),(23.68,86.98),(23.52,87.31),(23.23,87.86),(22.57,88.36)]),
  ("mumbai-chennai", "Mumbai – Bengaluru – Chennai", "NH48", [(19.08,72.88),(18.52,73.86),(17.68,74.02),(16.70,74.24),(15.85,74.50),(15.36,75.12),(14.46,75.92),(14.23,76.40),(13.34,77.10),(12.97,77.59),(12.52,78.21),(12.92,79.13),(12.83,79.70),(13.08,80.27)]),
  ("chennai-kolkata", "Chennai – Kolkata", "NH16", [(13.08,80.27),(14.44,79.99),(15.50,80.05),(16.51,80.65),(17.00,81.80),(17.69,83.22),(18.30,83.90),(19.31,84.79),(20.30,85.82),(20.46,85.88),(21.49,86.93),(22.35,87.23),(22.57,88.36)]),
  ("delhi-amritsar", "Delhi – Ludhiana – Amritsar", "NH44", [(28.61,77.21),(29.39,76.97),(29.69,76.99),(30.38,76.78),(30.48,76.59),(30.90,75.85),(31.33,75.58),(31.63,74.87)]),
  ("bengaluru-nagpur", "Bengaluru – Hyderabad – Nagpur", "NH44", [(12.97,77.59),(13.43,77.73),(14.68,77.60),(15.83,78.04),(16.76,78.14),(17.39,78.49),(18.32,78.34),(19.10,78.34),(19.66,78.53),(21.15,79.09)]),
  ("mumbai-nagpur", "Mumbai – Nagpur (Samruddhi)", "MSH", [(19.22,73.00),(19.70,73.56),(19.77,74.48),(19.88,75.34),(19.84,75.88),(20.15,76.57),(20.48,77.49),(20.74,78.60),(21.15,79.09)]),
  ("bengaluru-kochi", "Bengaluru – Coimbatore – Kochi", "NH44/544", [(12.97,77.59),(12.74,77.83),(12.52,78.21),(12.13,78.16),(11.66,78.15),(11.34,77.72),(11.02,76.96),(10.79,76.65),(10.53,76.21),(9.93,76.27)]),
  ("delhi-lucknow", "Delhi – Agra – Lucknow (expressways)", "YEW/ALE", [(28.54,77.39),(28.47,77.50),(28.12,77.55),(27.60,77.65),(27.18,78.01),(27.15,78.40),(26.85,79.00),(27.05,79.92),(26.55,80.49),(26.85,80.95)]),
  ("kolkata-guwahati", "Kolkata – Siliguri – Guwahati", "NH12/27", [(22.57,88.36),(23.40,88.50),(24.10,88.25),(24.81,87.92),(25.01,88.14),(25.62,88.12),(26.73,88.40),(26.32,89.45),(26.48,90.56),(26.14,91.74)]),
]
CORR_ROUTE_FACTOR = 1.08  # waypoint line vs real road length
A["corridor_route_factor"] = CORR_ROUTE_FACTOR

def densify(wps, step_km=2.0):
    pts = []
    for (a, b) in zip(wps[:-1], wps[1:]):
        L = hav(a[0], a[1], b[0], b[1]); n = max(1, int(L / step_km))
        for k in range(n):
            t = k / n
            pts.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
    pts.append(wps[-1])
    return pts

corr_out = []
for cid, cname, nh, wps in CORRIDORS:
    pts = densify(wps)
    ch = [0.0]
    for a, b in zip(pts[:-1], pts[1:]):
        ch.append(ch[-1] + hav(a[0], a[1], b[0], b[1]))
    L = ch[-1] * CORR_ROUTE_FACTOR
    ptree = cKDTree(xy([p[0] for p in pts], [p[1] for p in pts]))
    dist, idx = ptree.query(cxy, distance_upper_bound=A["corridor_buffer_km"])
    on = [(ch[idx[i]] * CORR_ROUTE_FACTOR, i) for i in range(len(chargers)) if np.isfinite(dist[i])]
    on.sort()
    def gaps(chain, spacing):
        marks = [0.0] + chain + [L]
        out = []
        for a, b in zip(marks[:-1], marks[1:]):
            if b - a > spacing:
                out.append([round(a, 1), round(b, 1)])
        return out
    all_ch = [c for c, _ in on]
    fast_ch = [c for c, i in on if chargers[i]["fast"]]
    dc_ch = [c for c, i in on if chargers[i]["dc"]]
    g20 = gaps(all_ch, A["corridor_spacing_km"])
    g100 = gaps(fast_ch, A["corridor_fast_spacing_km"])
    # bins of 20 km for the strip chart
    nb = int(math.ceil(L / 20))
    bins = [0] * nb; fbins = [0] * nb
    for c, i in on:
        b = min(nb - 1, int(c // 20)); bins[b] += 1; fbins[b] += int(chargers[i]["fast"])
    need20 = sum(int(math.ceil((b - a) / A["corridor_spacing_km"])) - 1 for a, b in g20) * 2   # both sides
    need100 = sum(int(math.ceil((b - a) / A["corridor_fast_spacing_km"])) - 1 for a, b in g100) * 2
    corr_out.append({
        "id": cid, "name": cname, "nh": nh, "len_km": round(L), "line": [[round(a, 4), round(b, 4)] for a, b in densify(wps, 8)],
        "stations": len(on), "dc": len(dc_ch), "fast": len(fast_ch),
        "gaps20": g20, "gaps100": g100, "bins": bins, "fbins": fbins,
        "gap20_km": round(sum(b - a for a, b in g20)), "gap100_km": round(sum(b - a for a, b in g100)),
        "need_sites_20": need20, "need_fast_100": need100,
        "wp": [[a, b] for a, b in wps],
    })
    log(f"  corridor {cname}: {L:.0f} km, {len(on)} stations, {len(fast_ch)} fast, gaps>20km {len(g20)}, fast gaps>100km {len(g100)}")

# ---------------------------------------------------------------- 9. cities (1 km grid, MoP urban norm)
CITIES = [("Delhi",28.6139,77.2090,24),("Mumbai",19.0760,72.8777,20),("Bengaluru",12.9716,77.5946,20),("Chennai",13.0827,80.2707,18),
          ("Kolkata",22.5726,88.3639,16),("Hyderabad",17.3850,78.4867,20),("Pune",18.5204,73.8567,16),("Ahmedabad",23.0225,72.5714,15),
          ("Jaipur",26.9124,75.7873,14),("Lucknow",26.8467,80.9462,14),("Kanpur",26.4499,80.3319,12),("Patna",25.5941,85.1376,12),
          ("Guwahati",26.1445,91.7362,12),("Bhubaneswar",20.2961,85.8245,12),("Indore",22.7196,75.8577,12),("Bhopal",23.2599,77.4126,12),
          ("Nagpur",21.1458,79.0882,12),("Surat",21.1702,72.8311,13),("Kochi",9.9312,76.2673,12),("Chandigarh",30.7333,76.7794,11),
          ("Varanasi",25.3176,82.9739,10),("Ranchi",23.3441,85.3096,10),("Raipur",21.2514,81.6296,10),("Visakhapatnam",17.6868,83.2185,12),
          ("Coimbatore",11.0168,76.9558,12),("Thiruvananthapuram",8.5241,76.9366,10),("Agra",27.1767,78.0081,10),("Dehradun",30.3165,78.0322,9)]
city_out = []
for name, la, lo, rad in CITIES:
    c0 = h3.latlng_to_cell(la, lo, A["city_hex_res"])
    edge = h3.average_hexagon_edge_length(A["city_hex_res"], unit="km")
    k = int(rad / (edge * 1.5)) + 1
    cc = [c for c in h3.grid_disk(c0, k) if hav(la, lo, *h3.cell_to_latlng(c)) <= rad]
    ll = np.array([h3.cell_to_latlng(c) for c in cc])
    # keep land cells only
    land = [india.covers(Point(b, a)) for a, b in ll]
    cc = [c for c, ok in zip(cc, land) if ok]; ll = ll[land]
    nk, _ = ctree.query(xy(ll[:, 0], ll[:, 1]))
    ndc, _ = ftree.query(xy(ll[:, 0], ll[:, 1]))
    cnt = Counter(h3.latlng_to_cell(c["lat"], c["lng"], A["city_hex_res"]) for c in chargers if hav(la, lo, c["lat"], c["lng"]) <= rad + 1)
    # population per cell from the district that holds the cell
    cpop = []
    for a, b in ll:
        pt = Point(b, a)
        hits = [i for i in dtree.query(pt) if dists[i]["geom"].covers(pt)]
        d = dists[hits[0]] if hits else dists[int(dtree.nearest(pt))]
        cpop.append(d["pop2025"] / max(d["area_km2"], 1) * h3.cell_area(cc[0], unit="km^2"))
    # Inside the circle, spread the people with a Clark (1951) density gradient, density ~ exp(-r / r0),
    # r0 = radius / 3, keeping the district-density total. A flat district average would make every cell equal.
    rr = np.array([hav(la, lo, a, b) for a, b in ll])
    wdec = np.exp(-rr / (rad / 3.0))
    cpop = list(np.array(cpop) * wdec * (sum(cpop) / max(1e-9, float((np.array(cpop) * wdec).sum()))))
    cov1 = float(np.mean(nk <= A["city_access_km"]))
    n_st = sum(1 for c in chargers if hav(la, lo, c["lat"], c["lng"]) <= rad)
    cpt = Point(lo, la)
    chit = [i for i in dtree.query(cpt) if dists[i]["geom"].covers(cpt)]
    city_out.append({"name": name, "lat": la, "lng": lo, "r_km": rad, "cells": cc, "d": int(chit[0]) if chit else int(dtree.nearest(cpt)),
                     "near": [round(float(x), 2) for x in nk], "near_dc": [round(float(x), 2) for x in ndc],
                     "cnt": [cnt.get(c, 0) for c in cc], "pop": [round(p) for p in cpop],
                     "stations": n_st, "cov_1km": round(cov1, 4),
                     "area_km2": round(len(cc) * h3.cell_area(cc[0], unit="km^2"))})
    log(f"  city {name}: {len(cc)} cells, {n_st} stations, {cov1:.0%} of area within 1 km")

# ---------------------------------------------------------------- 10. state roll-up + reconciliation
state_out = []
for st in STATES:
    ds = [d for d in dists if d["state"] == st]
    n = sum(d["st_n"] for d in ds)
    pop = sum(d["pop2025"] for d in ds)
    v = vahan[st]
    unserved = sum(d["pop_unserved_share"] * d["pop2025"] for d in ds) / pop if pop else 0
    state_out.append({"name": st, "ev2025": v["ev2025"], "pcs_official": v["pcs_official"], "stations_open": n,
                      "dc": sum(d["st_dc"] for d in ds), "fast": sum(d["st_fast"] for d in ds),
                      "pop2025": round(pop), "pop2030": round(sum(d["pop2030"] for d in ds)),
                      "area_km2": round(sum(d["area_km2"] for d in ds)),
                      "urban": round(sum(d["urban"] * d["pop2025"] for d in ds) / pop, 4) if pop else None,
                      "unserved": round(unserved, 4),
                      "ev_per_station_open": round(v["ev2025"] / n, 1) if v["ev2025"] and n else None,
                      "ev_per_station_official": round(v["ev2025"] / v["pcs_official"], 1) if v["ev2025"] and v["pcs_official"] else None,
                      "n_districts": len(ds)})

# ---------------------------------------------------------------- 11. write
def geo_simplify(g, tol):
    s = g.simplify(tol, preserve_topology=True)
    def ring(r): return [[round(x, 3), round(y, 3)] for x, y in r.coords]
    polys = list(s.geoms) if s.geom_type == "MultiPolygon" else [s]
    polys = [p for p in polys if not p.is_empty and km2(p) > 2]
    if not polys:
        polys = [max(list(g.geoms) if g.geom_type == "MultiPolygon" else [g], key=lambda p: p.area)]
    return {"type": "MultiPolygon", "coordinates": [[ring(p.exterior)] + [ring(h) for h in p.interiors] for p in polys]}

feat = []
for d in dists:
    feat.append({"type": "Feature", "geometry": geo_simplify(d["geom"], 0.012), "properties": {"id": d["id"]}})
dist_rows = []
for d in dists:
    dist_rows.append({
        "id": d["id"], "name": d["name"], "state": d["state"],
        "pop2025": round(d["pop2025"]), "pop2030": round(d["pop2030"]), "area_km2": round(d["area_km2"], 1),
        "urban": round(d["urban"], 3), "ev2025": rnd(d["ev2025"], 0), "fleet": rnd(d["fleet"], 0),
        "st_n": d["st_n"], "st_dc": d["st_dc"], "st_fast": d["st_fast"], "pts": round(d["pts"]),
        "ev_per_station": rnd(d["ev_per_station"], 1), "st_per_lakh": rnd(d["st_per_lakh"], 3),
        "st_per_1000km2": rnd(d["st_per_1000km2"], 2), "dc_share": rnd(d["dc_share"], 3),
        "pop_unserved_share": rnd(d["pop_unserved_share"], 4), "med_km": rnd(d["median_km_to_station"], 1),
        "med_km_dc": rnd(d["median_km_to_dc"], 1),
        "n": d["n"], "gap": rnd(d["gap"], 1), "na": d["na"], "ev_src": d.get("ev_src", "model"),
        "c": [round(d["geom"].representative_point().y, 3), round(d["geom"].representative_point().x, 3)],
    })
state_geo = []
for st in STATES:
    g = unary_union([d["geom"] for d in dists if d["state"] == st]).buffer(0)
    state_geo.append({"type": "Feature", "geometry": geo_simplify(g, 0.02), "properties": {"name": st}})
outline = {"type": "Feature", "geometry": geo_simplify(india, 0.02), "properties": {}}

op_list = [o for o, _ in ops.most_common()]
op_idx = {o: i for i, o in enumerate(op_list)}
# chargers: columnar for size
chg = {
    "lat": [round(c["lat"], 4) for c in chargers], "lng": [round(c["lng"], 4) for c in chargers],
    "d": [int(c["d"]) for c in chargers], "kw": [c["kw"] if c["kw"] is None else round(c["kw"], 1) for c in chargers],
    "f": [(1 if c["dc"] else 0) | (2 if c["fast"] else 0) for c in chargers],
    "op": [op_idx[c["op"]] for c in chargers], "src": [c["src"] for c in chargers],
    "p": [int(c["pts"]) if c["pts"] else 0 for c in chargers],
    "name": [c["name"][:60] for c in chargers], "city": [c["city"][:30] for c in chargers],
    "ops": op_list,
}
hexes = {"res": A["hex_res"], "cells": cells, "d": hex_d.tolist(), "pop": [round(float(p)) for p in hex_pop],
         "near": [round(float(x), 1) for x in near_km], "near_dc": [round(float(x), 1) for x in near_dc_km],
         "cnt": [hex_cnt.get(c, 0) for c in cells]}

src_counts = Counter()
for r in rows:
    for s in (r["sources"] or "").split(";"):
        if s.strip(): src_counts[s.strip()] += 1

meta = {
    "built": time.strftime("%Y-%m-%d"),
    "assumptions": A,
    "indicators": [{"key": k, "label": l, "w": w, "worse_high": h} for k, l, w, h in INDICATORS],
    "totals": {"stations_open": len(chargers), "stations_raw_rows": len(rows), "districts": len(dists), "hexes": len(cells),
               "ev2025": sum(v["ev2025"] or 0 for v in vahan.values()),
               "pcs_official": sum(v["pcs_official"] or 0 for v in vahan.values()),
               "pop2025": round(sum(d["pop2025"] for d in dists)),
               "dc": sum(1 for c in chargers if c["dc"]), "fast": sum(1 for c in chargers if c["fast"]),
               "multi_source": sum(1 for c in chargers if c["src"] >= 2),
               "with_points": len(known_pts)},
    "pop_methods": dict(pop_method), "urban_methods": dict(urb_method),
    "charger_sources": src_counts.most_common(),
    "sources": [
        {"layer": "EV registrations, 2025, by state", "source": "VAHAN dashboard (MoRTH), compiled by Team VahanVerse", "kind": "real", "licence": "Government data (public)"},
        {"layer": "Official public charging station count, Dec 2025, by state", "source": "Ministry of Power / BEE, compiled by Team VahanVerse", "kind": "real", "licence": "Government data (public)"},
        {"layer": "Public charging stations, geolocated (30,601 sites, Dec 2026)", "source": "reclaimchennai/india-ev-charging-dataset - 12 sources merged (Numocity, MG eHUB, ChargeZone, Ather Grid, Bolt.Earth, chargeMOD, OpenChargeMap, OSM, ...)", "kind": "real", "licence": "ODbL 1.0"},
        {"layer": "District boundaries (760)", "source": "udit-001/india-maps-data (Census 2011 codes, updated districts)", "kind": "real", "licence": "Open repository; verify before official use"},
        {"layer": "District population 2025 / 2030", "source": "nandometzger/india_projected_census (Census 2011 + MoHFW projections), Census 2011 x state growth where missing", "kind": "modelled", "licence": "Open repository; Census of India"},
        {"layer": "Urban share by district", "source": "Census 2011 PCA via data.gov.in (shrinivas-sn/india-census-2011-api)", "kind": "real", "licence": "GODL-India"},
        {"layer": "EVs by district", "source": "State VAHAN total split by population x urban weight", "kind": "modelled", "licence": "-"},
        {"layer": "Highway corridors", "source": "Waypoint lines through NH cities (Team VahanVerse); length x 1.08 route factor", "kind": "approximate", "licence": "-"},
        {"layer": "Policy benchmarks", "source": "MoP Guidelines for EV Charging Infrastructure 2024 (17 Sep 2024)", "kind": "real", "licence": "Government"},
    ],
}

def write(name, obj):
    p = os.path.join(OUT, name + ".js")
    with open(p, "w") as f:
        f.write(f"window.VV=window.VV||{{}};VV.{name}=")
        json.dump(obj, f, separators=(",", ":"), ensure_ascii=False)
        f.write(";\n")
    log(f"wrote {p} {os.path.getsize(p)/1e6:.2f} MB")

write("meta", meta)
write("states", state_out)
write("districts", dist_rows)
write("geo", {"districts": {"type": "FeatureCollection", "features": feat},
              "states": {"type": "FeatureCollection", "features": state_geo}, "outline": outline})
write("chargers", chg)
write("hexes", hexes)
write("corridors", corr_out)
write("cities", city_out)

# a plain CSV of the district table, for the jury / for Excel
with open(os.path.join(ROOT, "data", "district_gap_table.csv"), "w", newline="") as f:
    w = csv.writer(f)
    w.writerow(["state", "district", "pop2025", "urban_share", "ev2025_modelled", "public_stations", "dc_stations",
                "ev_per_station", "stations_per_lakh", "pop_share_over_10km", "median_km_to_station", "gap_score"])
    for d in sorted(dist_rows, key=lambda r: -(r["gap"] or 0)):
        w.writerow([d["state"], d["name"], d["pop2025"], d["urban"], d["ev2025"], d["st_n"], d["st_dc"],
                    d["ev_per_station"], d["st_per_lakh"], d["pop_unserved_share"], d["med_km"], d["gap"]])
log("done")
