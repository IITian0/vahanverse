/* VahanVerse model: charger requirement estimate, site recommendation and gap scoring.
   Pure functions over window.VV data, so they can be tested outside the page (see tests/model.test.js). */
(function (root) {
  "use strict";

  // Vehicle segments. mix = share of 2025 EV registrations (VAHAN 2025: e-2W ~57%, e-3W ~35%).
  // km = daily distance; kwh = energy per km; pub = share of charging done at public stations;
  // dc = share of that public energy taken at DC chargers. All are editable in the planner.
  const SEGMENTS = [
    { key: "2w", label: "Two-wheelers",        mix: 0.57, km: 30,  kwh: 0.035, pub: 0.10, dc: 0.10 },
    { key: "3w", label: "Three-wheelers",      mix: 0.35, km: 80,  kwh: 0.060, pub: 0.25, dc: 0.10 },
    { key: "4w", label: "Cars",                mix: 0.07, km: 35,  kwh: 0.140, pub: 0.25, dc: 0.60 },
    { key: "cv", label: "Buses & goods",       mix: 0.01, km: 150, kwh: 0.500, pub: 0.30, dc: 0.90 },
  ];
  const DEFAULTS = {
    year: 2030, g: 0.20, cov: 0.90,
    hAC: 5, hDC: 4,          // hours of use per point per day (~21% and ~17% utilisation)
    acKW: 7.4, dcKW: 50,     // delivered power per point
    capexAC: 1.2e5, capexDC: 1.8e6,   // rupees per point, indicative, incl. installation
    coincidence: 0.35,        // share of installed power drawn at the evening peak
    reachKm: 10, cityReachKm: 1,
  };

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  // ------------------------------------------------------------------ scope
  // scope = {type:'state'|'district'|'city', id}
  function scopeDistricts(VV, scope) {
    if (scope.type === "district") return [scope.id];
    if (scope.type === "state") return VV.districts.filter(d => d.state === scope.id).map(d => d.id);
    if (scope.type === "city") return [VV.cities[scope.id].d];
    return VV.districts.map(d => d.id);
  }

  function scopeName(VV, scope) {
    if (scope.type === "district") { const d = VV.districts[scope.id]; return `${d.name}, ${d.state}`; }
    if (scope.type === "state") return scope.id;
    if (scope.type === "city") { const c = VV.cities[scope.id]; return `${c.name} (within ${c.r_km} km of centre)`; }
    return "India";
  }

  // EV registrations (2025) and existing charge points inside the scope
  function scopeBase(VV, scope) {
    const A = VV.meta.assumptions;
    if (scope.type === "city") {
      const c = VV.cities[scope.id], d = VV.districts[c.d];
      const pop = c.pop.reduce((a, b) => a + b, 0);
      const evpc = d.ev2025 != null && d.pop2025 ? d.ev2025 / d.pop2025 : null;
      const ch = chargersNear(VV, c.lat, c.lng, c.r_km);
      return { pop, ev2025: evpc == null ? null : evpc * pop, ...countPoints(VV, ch) };
    }
    const ids = scopeDistricts(VV, scope);
    let pop = 0, ev = 0, evKnown = true, evAny = false;
    for (const id of ids) {
      const d = VV.districts[id];
      pop += d.pop2025;
      if (d.ev2025 == null) evKnown = false; else { ev += d.ev2025; evAny = true; }
    }
    if (scope.type === "all") evKnown = evAny;   // national: states without VAHAN figures are left out
    const set = new Set(ids);
    const ch = [];
    for (let i = 0; i < VV.chargers.lat.length; i++) if (set.has(VV.chargers.d[i])) ch.push(i);
    return { pop, ev2025: evKnown ? ev : null, ...countPoints(VV, ch) };
  }

  function countPoints(VV, idx) {
    const C = VV.chargers;
    let ac = 0, dc = 0, st = 0, stdc = 0;
    for (const i of idx) {
      const p = C.p[i] || 1;
      st++;
      if (C.f[i] & 1) { stdc++; dc += 1; ac += Math.max(0, p - 1); }   // a DC site: one DC gun, rest AC
      else ac += p;
    }
    return { stations: st, stationsDC: stdc, haveAC: ac, haveDC: dc, chargerIdx: idx };
  }

  function chargersNear(VV, lat, lng, rKm) {
    const C = VV.chargers, out = [];
    for (let i = 0; i < C.lat.length; i++) if (hav(lat, lng, C.lat[i], C.lng[i]) <= rKm) out.push(i);
    return out;
  }

  function hav(a1, o1, a2, o2) {
    const R = 6371, r = Math.PI / 180;
    const dp = (a2 - a1) * r, dl = (o2 - o1) * r;
    const x = Math.sin(dp / 2) ** 2 + Math.cos(a1 * r) * Math.cos(a2 * r) * Math.sin(dl / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  }

  // ------------------------------------------------------------------ estimate
  function fleetIn(VV, ev2025, p) {
    const ratio = VV.meta.assumptions.fleet_to_2025_reg_ratio;
    const base = ev2025 * ratio;
    let add = 0;
    for (let t = 2026; t <= p.year; t++) add += ev2025 * Math.pow(1 + p.g, t - 2025);
    return { fleet2025: base, fleetY: base + add, regsY: ev2025 * Math.pow(1 + p.g, p.year - 2025) };
  }

  function demand(fleet, segs) {
    let ac = 0, dc = 0;
    const per = segs.map(s => {
      const n = fleet * s.mix;
      const pubKWh = n * s.km * s.kwh * s.pub;
      ac += pubKWh * (1 - s.dc); dc += pubKWh * s.dc;
      return { key: s.key, label: s.label, vehicles: n, kwh: pubKWh };
    });
    return { ac, dc, per };
  }

  function estimate(VV, scope, p, segs) {
    p = Object.assign(clone(DEFAULTS), p || {});
    segs = segs || SEGMENTS;
    const base = scopeBase(VV, scope);
    if (base.ev2025 == null) return { base, noEV: true };
    const fl = fleetIn(VV, base.ev2025, p);
    const dem = demand(fl.fleetY, segs);
    const needAC = Math.ceil(dem.ac / (p.acKW * p.hAC));
    const needDC = Math.ceil(dem.dc / (p.dcKW * p.hDC));
    const gapAC = Math.max(0, needAC - base.haveAC), gapDC = Math.max(0, needDC - base.haveDC);
    // sensitivity band: growth +/- 5 points and public share x0.8 / x1.2
    const band = [[-0.05, 0.8], [0.05, 1.2]].map(([dg, ps]) => {
      const f2 = fleetIn(VV, base.ev2025, Object.assign({}, p, { g: Math.max(0, p.g + dg) }));
      const d2 = demand(f2.fleetY, segs.map(s => Object.assign({}, s, { pub: Math.min(1, s.pub * ps) })));
      return Math.ceil(d2.ac / (p.acKW * p.hAC)) + Math.ceil(d2.dc / (p.dcKW * p.hDC));
    });
    return {
      base, p, fleet2025: fl.fleet2025, fleetY: fl.fleetY, regsY: fl.regsY,
      kwhDay: dem.ac + dem.dc, kwhAC: dem.ac, kwhDC: dem.dc, perSeg: dem.per,
      needAC, needDC, gapAC, gapDC, band,
      peakMW: (gapAC * p.acKW + gapDC * p.dcKW) * p.coincidence / 1000,
      capexCr: (gapAC * p.capexAC + gapDC * p.capexDC) / 1e7,
    };
  }

  // ------------------------------------------------------------------ siting
  // Access-led siting: greedy maximum coverage. At national resolution each ~250 km2 cell is one
  // candidate and a station serves its own cell (10 km reach); in cities each ~0.74 km2 cell is a
  // candidate and a station serves cells within 1 km (MoP 2024 urban norm).
  function siteAccess(VV, scope, p) {
    p = Object.assign(clone(DEFAULTS), p || {});
    const h3 = root.h3;
    let cells, near, pop, reach, nbr;
    if (scope.type === "city") {
      const c = VV.cities[scope.id];
      cells = c.cells; near = c.near; pop = c.pop; reach = p.cityReachKm;
      const idx = new Map(cells.map((x, i) => [x, i]));
      nbr = i => {
        const [la, lo] = h3.cellToLatLng(cells[i]);
        return h3.gridDisk(cells[i], 2).map(x => idx.get(x)).filter(j => j != null && (j === i || distCells(h3, cells[i], cells[j]) <= reach));
      };
    } else {
      const set = new Set(scopeDistricts(VV, scope));
      const H = VV.hexes, sel = [];
      for (let i = 0; i < H.cells.length; i++) if (set.has(H.d[i])) sel.push(i);
      cells = sel.map(i => H.cells[i]); near = sel.map(i => H.near[i]); pop = sel.map(i => H.pop[i]);
      reach = p.reachKm;
      nbr = i => [i];
    }
    const n = cells.length;
    const covered = new Uint8Array(n);
    let tot = 0, cov = 0;
    for (let i = 0; i < n; i++) { tot += pop[i]; if (near[i] <= reach) { covered[i] = 1; cov += pop[i]; } }
    const before = tot ? cov / tot : 1;
    const nb = new Array(n);
    const sites = [];
    const maxSites = scope.type === "city" ? 600 : 400;
    // lazy greedy
    const gain = i => { let g = 0; for (const j of (nb[i] || (nb[i] = nbr(i)))) if (!covered[j]) g += pop[j]; return g; };
    let heap = [];
    for (let i = 0; i < n; i++) if (!covered[i]) heap.push([gain(i), i]);
    heap.sort((a, b) => b[0] - a[0]);
    let reachedAt = null;
    while (heap.length && sites.length < maxSites) {
      const [g0, i] = heap.shift();
      const g = gain(i);
      if (g <= 0) continue;
      if (heap.length && g < heap[0][0]) { insertSorted(heap, [g, i]); continue; }
      for (const j of nb[i]) if (!covered[j]) { covered[j] = 1; cov += pop[j]; }
      const [la, lo] = h3.cellToLatLng(cells[i]);
      sites.push({ cell: cells[i], lat: la, lng: lo, gain: g, after: cov / tot });
      if (reachedAt == null && cov / tot >= p.cov) reachedAt = sites.length;
    }
    return { before, after: tot ? cov / tot : 1, sites, sitesToTarget: before >= p.cov ? 0 : reachedAt, reach, total: tot, cells: n };
  }
  function insertSorted(arr, item) {
    let lo = 0, hi = arr.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m][0] > item[0]) lo = m + 1; else hi = m; }
    arr.splice(lo, 0, item);
  }
  function distCells(h3, a, b) { const p = h3.cellToLatLng(a), q = h3.cellToLatLng(b); return hav(p[0], p[1], q[0], q[1]); }

  // Capacity-led: split the required new points across cells by demand share (people x EV rate),
  // subtract what each cell already has, and list the largest shortfalls.
  function siteCapacity(VV, scope, est) {
    if (!est || est.noEV) return [];
    const C = VV.chargers, h3 = root.h3;
    let cells, pop;
    const res = scope.type === "city" ? VV.meta.assumptions.city_hex_res : VV.meta.assumptions.hex_res;
    if (scope.type === "city") { const c = VV.cities[scope.id]; cells = c.cells; pop = c.pop; }
    else {
      // Demand inside a district is spread half by people and half by where stations already are:
      // operators site where EVs are, so existing stations reveal demand that a flat population grid misses.
      const set = new Set(scopeDistricts(VV, scope)), H = VV.hexes;
      const dPop = {}, dCnt = {};
      for (let i = 0; i < H.cells.length; i++) if (set.has(H.d[i])) { dPop[H.d[i]] = (dPop[H.d[i]] || 0) + H.pop[i]; dCnt[H.d[i]] = (dCnt[H.d[i]] || 0) + H.cnt[i]; }
      cells = []; pop = [];
      for (let i = 0; i < H.cells.length; i++) if (set.has(H.d[i])) {
        const d = VV.districts[H.d[i]], k = H.d[i];
        const share = dCnt[k] ? 0.5 * H.pop[i] / dPop[k] + 0.5 * H.cnt[i] / dCnt[k] : H.pop[i] / (dPop[k] || 1);
        cells.push(H.cells[i]); pop.push((d.ev2025 || 0) * share);
      }
    }
    const idx = new Map(cells.map((x, i) => [x, i]));
    const haveAC = new Float64Array(cells.length), haveDC = new Float64Array(cells.length);
    for (const i of est.base.chargerIdx) {
      const k = idx.get(h3.latLngToCell(C.lat[i], C.lng[i], res));
      if (k == null) continue;
      if (C.f[i] & 1) { haveDC[k] += 1; haveAC[k] += Math.max(0, (C.p[i] || 1) - 1); } else haveAC[k] += C.p[i] || 1;
    }
    const W = pop.reduce((a, b) => a + b, 0) || 1;
    // shortfall per cell (fractional), rescaled to the scope's total gap, then whole points by largest remainder
    const alloc = (need, have, gapTotal) => {
      const raw = cells.map((_, k) => Math.max(0, need * pop[k] / W - have[k]));
      const S = raw.reduce((a, b) => a + b, 0);
      if (!S || !gapTotal) return raw.map(() => 0);
      const x = raw.map(v => v * gapTotal / S), fl = x.map(Math.floor);
      let left = gapTotal - fl.reduce((a, b) => a + b, 0);
      x.map((v, k) => [v - fl[k], k]).sort((a, b) => b[0] - a[0]).slice(0, left).forEach(([, k]) => fl[k]++);
      return fl;
    };
    const A_ = alloc(est.needAC, haveAC, est.gapAC), D_ = alloc(est.needDC, haveDC, est.gapDC);
    const out = [];
    for (let k = 0; k < cells.length; k++) {
      const ac = A_[k], dc = D_[k];
      if (ac + dc > 0) { const [la, lo] = h3.cellToLatLng(cells[k]); out.push({ cell: cells[k], lat: la, lng: lo, ac, dc, haveAC: haveAC[k], haveDC: haveDC[k] }); }
    }
    out.sort((a, b) => (b.ac * 7.4 + b.dc * 50) - (a.ac * 7.4 + a.dc * 50));
    return out;
  }

  // ------------------------------------------------------------------ corridors
  function corridorSites(VV, c) {
    const A = VV.meta.assumptions, f = A.corridor_route_factor;
    // chainage along the stored line
    const L = c.line, ch = [0];
    for (let i = 1; i < L.length; i++) ch.push(ch[i - 1] + hav(L[i - 1][0], L[i - 1][1], L[i][0], L[i][1]) * f);
    const at = km => {
      let i = 1; while (i < ch.length - 1 && ch[i] < km) i++;
      const t = (km - ch[i - 1]) / Math.max(1e-6, ch[i] - ch[i - 1]);
      return [L[i - 1][0] + (L[i][0] - L[i - 1][0]) * t, L[i - 1][1] + (L[i][1] - L[i - 1][1]) * t];
    };
    const out = [];
    for (const [a, b] of c.gaps20) {
      const n = Math.ceil((b - a) / A.corridor_spacing_km) - 1;
      for (let k = 1; k <= n; k++) { const km = a + (b - a) * k / (n + 1); out.push({ km, pos: at(km), kind: "station" }); }
    }
    for (const [a, b] of c.gaps100) {
      const n = Math.ceil((b - a) / A.corridor_fast_spacing_km) - 1;
      for (let k = 1; k <= n; k++) { const km = a + (b - a) * k / (n + 1); out.push({ km, pos: at(km), kind: "fast" }); }
    }
    out.sort((x, y) => x.km - y.km);
    return { sites: out, at, chainage: ch };
  }

  // ------------------------------------------------------------------ gap score with user weights
  function rescore(VV, weights) {
    const out = new Array(VV.districts.length);
    for (const d of VV.districts) {
      if (d.na) { out[d.id] = null; continue; }
      let t = 0, w = 0;
      for (const k in weights) { const v = d.n[k]; if (v != null) { t += weights[k] * v; w += weights[k]; } }
      out[d.id] = w ? 100 * t / w : null;
    }
    return out;
  }

  function band(score) {
    if (score == null) return { i: -1, label: "No data" };
    const L = ["Well served", "Adequate", "Watch", "Underserved", "Critical"];
    const i = Math.min(4, Math.floor(score / 20));
    return { i, label: L[i] };
  }

  // nearest charger city name as a human label for a site
  function placeLabel(VV, lat, lng) {
    const C = VV.chargers;
    let best = 1e9, bi = -1;
    for (let i = 0; i < C.lat.length; i++) {
      const dl = Math.abs(C.lat[i] - lat); if (dl > 0.4) continue;
      const d = hav(lat, lng, C.lat[i], C.lng[i]);
      if (d < best && C.city[i]) { best = d; bi = i; }
    }
    return bi >= 0 && best < 30 ? { name: C.city[bi], km: best } : null;
  }

  root.VVM = { SEGMENTS, DEFAULTS, estimate, siteAccess, siteCapacity, corridorSites, rescore, band, scopeName, scopeDistricts, placeLabel, hav };
})(typeof window !== "undefined" ? window : globalThis);
