/* VahanVerse platform UI. Data: window.VV (web/data/*.js). Model: window.VVM (web/model.js). */
(function () {
  "use strict";
  const VV = window.VV, M = window.VVM, h3 = window.h3;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ------------------------------------------------------------ number formats (Indian system)
  const fmt = (n, d = 0) => n == null || !isFinite(n) ? "–" : Number(n).toLocaleString("en-IN", { maximumFractionDigits: d, minimumFractionDigits: d });
  function big(n) {
    if (n == null || !isFinite(n)) return "–";
    const a = Math.abs(n);
    if (a >= 1e7) return fmt(n / 1e7, a >= 1e8 ? 1 : 2) + " crore";
    if (a >= 1e5) return fmt(n / 1e5, a >= 1e6 ? 1 : 2) + " lakh";
    return fmt(n);
  }
  // Google Maps links: no API key needed, open in the Google Maps app on phones
  const gmap = (lat, lng) => `https://www.google.com/maps/search/?api=1&query=${(+lat).toFixed(5)},${(+lng).toFixed(5)}`;
  const gdir = (lat, lng) => `https://www.google.com/maps/dir/?api=1&destination=${(+lat).toFixed(5)},${(+lng).toFixed(5)}`;
  const gplace = q => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
  const gmLinks = (lat, lng) => `<span class="gm"><a href="${gmap(lat, lng)}" target="_blank" rel="noopener">Google Maps</a> · <a href="${gdir(lat, lng)}" target="_blank" rel="noopener">Directions</a></span>`;
  const pct = (x, d = 0) => x == null ? "–" : fmt(x * 100, d) + "%";

  const RAMP = ["var(--g1)", "var(--g2)", "var(--g3)", "var(--g4)", "var(--g5)"];
  const RAMP_HEX = ["#FCE3D3", "#F6B48C", "#EC8550", "#CF5A26", "#93330F"];
  const BAND_TEXT = ["#5C2A10", "#5C2A10", "#3D1605", "#fff", "#fff"];
  const NODATA = "#D9DEDB";
  const CAT = { ac: "#2C6DB5", dc: "#0B7A55", fast: "#7B4FC9" };

  // ------------------------------------------------------------ shared state
  const S = {
    level: "district", metric: "gap", sel: null,
    weights: Object.fromEntries(VV.meta.indicators.map(i => [i.key, i.w])),
    gap: VV.districts.map(d => d.gap),
  };
  const T = VV.meta.totals;
  const KNOWN_EV_STATES = VV.states.filter(s => s.ev2025);
  const evStations = KNOWN_EV_STATES.reduce((a, s) => a + s.stations_open, 0);
  const NAT_EV_PER_ST = T.ev2025 / evStations;

  $("#stamp").textContent = `${fmt(T.stations_open)} stations · VAHAN 2025 · built ${VV.meta.built}`;

  // ------------------------------------------------------------ tabs + hash routing
  const views = ["map", "dash", "plan", "corr", "method"];
  const inited = {};
  function show(v) {
    if (!views.includes(v)) v = "map";
    $$(".tabs button").forEach(b => b.setAttribute("aria-selected", String(b.dataset.v === v)));
    $$(".view").forEach(s => s.classList.toggle("on", s.id === "v-" + v));
    if (!inited[v]) { inited[v] = true; ({ map: initMap, dash: initDash, plan: initPlan, corr: initCorr, method: initMethod })[v](); }
    if (v === "map" && map) setTimeout(() => map.invalidateSize(), 0);
    if (v === "plan" && pmap) setTimeout(() => pmap.invalidateSize(), 0);
    if (v === "corr" && cmap) setTimeout(() => cmap.invalidateSize(), 0);
    if (location.hash.slice(1).split("/")[0] !== v) history.replaceState(null, "", "#" + v);
  }
  $$(".tabs button").forEach(b => b.addEventListener("click", () => show(b.dataset.v)));
  window.addEventListener("hashchange", () => show(location.hash.slice(1).split("/")[0]));

  // ------------------------------------------------------------ hover tooltip for SVG charts
  const tip = document.createElement("div");
  tip.className = "vv-tip"; tip.style.cssText = "position:fixed;pointer-events:none;z-index:3000;display:none;max-width:280px";
  document.body.appendChild(tip);
  document.addEventListener("mousemove", e => {
    const t = e.target.closest && e.target.closest("[data-tip]");
    if (!t) { tip.style.display = "none"; return; }
    tip.innerHTML = t.getAttribute("data-tip");
    tip.style.display = "block";
    const w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.min(window.innerWidth - w - 8, e.clientX + 14) + "px";
    tip.style.top = Math.max(8, e.clientY - h - 10) + "px";
  });

  // ------------------------------------------------------------ metrics
  const METRICS = {
    gap: { label: "Charging gap score", unit: "", worseHigh: true, fixed: [20, 40, 60, 80], d: 0,
      dist: d => S.gap[d.id], state: s => stateGap(s.name) },
    ev_per_station: { label: "EVs registered per public station", worseHigh: true, d: 0,
      dist: d => d.ev2025 == null ? null : (d.st_n ? d.ev2025 / d.st_n : null), state: s => s.ev_per_station_open },
    pop_unserved_share: { label: "People more than 10 km from a station", worseHigh: true, d: 0, isPct: true,
      dist: d => d.na ? null : d.pop_unserved_share, state: s => s.unserved },
    st_per_lakh: { label: "Public stations per lakh people", worseHigh: false, d: 1,
      dist: d => d.na ? null : d.st_per_lakh, state: s => s.pop2025 ? s.stations_open / s.pop2025 * 1e5 : null },
    med_km_dc: { label: "Median distance to DC charging", unit: " km", worseHigh: true, d: 0,
      dist: d => d.na ? null : d.med_km_dc, state: s => stateMedDC(s.name) },
  };
  const stateCache = {};
  function stateGap(name) {
    const ds = VV.districts.filter(d => d.state === name && S.gap[d.id] != null);
    const P = ds.reduce((a, d) => a + d.pop2025, 0);
    return P ? ds.reduce((a, d) => a + S.gap[d.id] * d.pop2025, 0) / P : null;
  }
  function stateMedDC(name) {
    if (stateCache["dc" + name] !== undefined) return stateCache["dc" + name];
    const ds = VV.districts.filter(d => d.state === name && !d.na);
    const P = ds.reduce((a, d) => a + d.pop2025, 0);
    return (stateCache["dc" + name] = P ? ds.reduce((a, d) => a + (d.med_km_dc || 0) * d.pop2025, 0) / P : null);
  }
  function breaks(metric, values) {
    const m = METRICS[metric];
    if (m.fixed) return m.fixed;
    const v = values.filter(x => x != null && isFinite(x)).sort((a, b) => a - b);
    if (!v.length) return [0, 0, 0, 0];
    return [0.2, 0.4, 0.6, 0.8].map(q => v[Math.min(v.length - 1, Math.floor(q * v.length))]);
  }
  function binOf(metric, val, br) {
    if (val == null || !isFinite(val)) return -1;
    let i = 0; while (i < 4 && val > br[i]) i++;
    return METRICS[metric].worseHigh ? i : 4 - i;
  }
  const fmtMetric = (metric, v) => {
    const m = METRICS[metric];
    if (v == null || !isFinite(v)) return "no data";
    return m.isPct ? pct(v) : fmt(v, m.d) + (m.unit || "");
  };

  // ------------------------------------------------------------ canvas point layer (fast for 30k points)
  const CanvasLayer = L.Layer.extend({
    initialize(draw, opts) { this._draw = draw; L.setOptions(this, opts); },
    onAdd(map) {
      this._map = map;
      const c = this._c = L.DomUtil.create("canvas", "leaflet-zoom-animated");
      c.style.pointerEvents = "none";
      map.getPane(this.options.pane || "overlayPane").appendChild(c);
      map.on("moveend zoomend resize", this.redraw, this);
      map.on("zoomanim", this._anim, this);
      this.redraw();
    },
    onRemove(map) { L.DomUtil.remove(this._c); map.off("moveend zoomend resize", this.redraw, this); map.off("zoomanim", this._anim, this); },
    _anim(e) { const s = this._map.getZoomScale(e.zoom), o = this._map._latLngBoundsToNewLayerBounds(this._map.getBounds(), e.zoom, e.center).min; L.DomUtil.setTransform(this._c, o, s); },
    redraw() {
      if (!this._map) return;
      const m = this._map, sz = m.getSize(), dpr = window.devicePixelRatio || 1;
      const tl = m.containerPointToLayerPoint([0, 0]);
      L.DomUtil.setPosition(this._c, tl);
      this._c.width = sz.x * dpr; this._c.height = sz.y * dpr;
      this._c.style.width = sz.x + "px"; this._c.style.height = sz.y + "px";
      const ctx = this._c.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this._draw(ctx, m, sz);
    },
  });

  // ------------------------------------------------------------ MAP VIEW
  let map, distLayer, stateLayer, chgLayer, hexLayer, corrLayer, tileLayer, selLayer;
  const C = VV.chargers;
  const chgType = i => (C.f[i] & 2) ? "fast" : (C.f[i] & 1) ? "dc" : "ac";
  const showTypes = { ac: true, dc: true, fast: true };

  function initMap() {
    map = L.map("map", { preferCanvas: true, zoomSnap: 0.25, minZoom: 4, maxZoom: 15, attributionControl: true, zoomControl: false })
      .fitBounds([[7, 68], [36, 97.5]]);
    L.control.zoom({ position: "topright" }).addTo(map);
    map.attributionControl.setPrefix(false).addAttribution("Stations: reclaimchennai/india-ev-charging-dataset (ODbL) · EVs: VAHAN 2025 · Boundaries: Census 2011 districts");
    map.createPane("dist"); map.getPane("dist").style.zIndex = 350;
    map.createPane("hex"); map.getPane("hex").style.zIndex = 380;
    map.createPane("st"); map.getPane("st").style.zIndex = 400; map.getPane("st").style.pointerEvents = "none";
    map.createPane("corr"); map.getPane("corr").style.zIndex = 420;
    map.createPane("pts"); map.getPane("pts").style.zIndex = 450;
    map.createPane("sel"); map.getPane("sel").style.zIndex = 460; map.getPane("sel").style.pointerEvents = "none";

    const renderer = L.canvas({ padding: 0.3, tolerance: 2 });
    distLayer = L.geoJSON(VV.geo.districts, {
      pane: "dist", renderer,
      style: () => ({ weight: 0.5, color: "#fff", fillOpacity: 0.92 }),
      onEachFeature(f, l) {
        l.on("mouseover", e => { l.setStyle({ weight: 2, color: "#16221C" }); hoverTip(e, VV.districts[f.properties.id]); });
        l.on("mousemove", e => hoverTip(e, VV.districts[f.properties.id]));
        l.on("mouseout", () => { l.setStyle({ weight: 0.5, color: "#fff" }); map.closeTooltip(); });
        l.on("click", () => selectDistrict(f.properties.id));
      },
    });
    stateLayer = L.geoJSON(VV.geo.states, { pane: "st", style: { weight: 1.3, color: "#16221C", opacity: 0.55, fill: false }, interactive: false });
    const stateFill = L.geoJSON(VV.geo.states, {
      pane: "dist", renderer, style: () => ({ weight: 0.8, color: "#fff", fillOpacity: 0.92 }),
      onEachFeature(f, l) {
        const s = VV.states.find(x => x.name === f.properties.name);
        l.on("mouseover", e => { l.setStyle({ weight: 2.5, color: "#16221C" }); hoverTipState(e, s); });
        l.on("mousemove", e => hoverTipState(e, s));
        l.on("mouseout", () => { l.setStyle({ weight: 0.8, color: "#fff" }); map.closeTooltip(); });
        l.on("click", () => selectState(s.name));
      },
    });
    distLayer._stateFill = stateFill;
    distLayer.addTo(map); stateLayer.addTo(map);

    chgLayer = new CanvasLayer(drawChargers, { pane: "pts" });
    chgLayer.addTo(map);
    hexLayer = new CanvasLayer(drawHex, { pane: "hex" });
    tileLayer = L.tileLayer("https://{s}.basemaps.cartocdn.com/light_nolabels/{z}/{x}/{y}{r}.png",
      { attribution: "© OpenStreetMap contributors © CARTO", subdomains: "abcd", maxZoom: 19 });

    // corridors overlay
    corrLayer = L.layerGroup();
    for (const c of VV.corridors) {
      L.polyline(c.line, { pane: "corr", color: "#16221C", weight: 6, opacity: 0.85 }).addTo(corrLayer);
      L.polyline(c.line, { pane: "corr", color: "#F2B90C", weight: 3.5, opacity: 1 })
        .bindTooltip(`<b>${esc(c.name)}</b> (${esc(c.nh)})<br>${fmt(c.len_km)} km · ${fmt(c.stations)} stations · ${c.gaps20.length} stretches over 20 km with none`, { className: "vv-tip", sticky: true })
        .on("click", () => { show("corr"); selectCorridor(c.id); })
        .addTo(corrLayer);
    }

    // click on a charger point
    map.on("click", e => {
      if (!map.hasLayer(chgLayer) || map.getZoom() < 8) return;
      const p = map.latLngToContainerPoint(e.latlng);
      let best = 9, bi = -1;
      for (let i = 0; i < C.lat.length; i++) {
        if (!showTypes[chgType(i)]) continue;
        if (Math.abs(C.lat[i] - e.latlng.lat) > 0.2 || Math.abs(C.lng[i] - e.latlng.lng) > 0.2) continue;
        const q = map.latLngToContainerPoint([C.lat[i], C.lng[i]]);
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d < best) { best = d; bi = i; }
      }
      if (bi >= 0) {
        L.popup({ offset: [0, -4] }).setLatLng([C.lat[bi], C.lng[bi]]).setContent(
          `<b>${esc(C.name[bi])}</b><br>${esc(C.ops[C.op[bi]])}${C.city[bi] ? " · " + esc(C.city[bi]) : ""}<br>` +
          `${C.kw[bi] ? fmt(C.kw[bi], 1) + " kW max" : "power not published"} · ${{ ac: "AC", dc: "DC", fast: "DC 50 kW+" }[chgType(bi)]}<br>` +
          `<span style="color:#77827C">Listed by ${C.src[bi]} source${C.src[bi] > 1 ? "s" : ""}</span><br>${gmLinks(C.lat[bi], C.lng[bi])}`).openOn(map);
      }
    });

    // controls
    $$("[data-level]").forEach(b => b.addEventListener("click", () => {
      S.level = b.dataset.level;
      $$("[data-level]").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
      if (S.level === "state") { map.removeLayer(distLayer); stateFill.addTo(map); } else { map.removeLayer(stateFill); distLayer.addTo(map); }
      recolor();
    }));
    $("#metric").addEventListener("change", e => { S.metric = e.target.value; recolor(); });
    $("#l-chg").addEventListener("change", e => e.target.checked ? chgLayer.addTo(map) : map.removeLayer(chgLayer));
    $$(".ctype").forEach(x => x.addEventListener("change", () => { showTypes[x.value] = x.checked; chgLayer.redraw(); }));
    $("#l-hex").addEventListener("change", e => {
      if (e.target.checked) { hexLayer.addTo(map); distLayer.setStyle({ fillOpacity: 0.25 }); distLayer._stateFill.setStyle({ fillOpacity: 0.25 }); }
      else { map.removeLayer(hexLayer); distLayer.setStyle({ fillOpacity: 0.92 }); distLayer._stateFill.setStyle({ fillOpacity: 0.92 }); }
      renderLegend();
    });
    $("#l-corr").addEventListener("change", e => e.target.checked ? corrLayer.addTo(map) : map.removeLayer(corrLayer));
    $("#l-tiles").addEventListener("change", e => {
      if (e.target.checked) { tileLayer.addTo(map); distLayer.setStyle({ fillOpacity: 0.6 }); distLayer._stateFill.setStyle({ fillOpacity: 0.6 }); }
      else { map.removeLayer(tileLayer); distLayer.setStyle({ fillOpacity: 0.92 }); distLayer._stateFill.setStyle({ fillOpacity: 0.92 }); }
    });
    initSearch();
    setTimeout(() => { if (document.activeElement && document.activeElement.classList.contains("leaflet-container")) document.activeElement.blur(); }, 50);
    recolor();
    renderNational();
    const h = location.hash.split("/");
    if (h[0] === "#map" && h[1] === "d" && VV.districts[+h[2]]) selectDistrict(+h[2]);
  }

  function hoverTip(e, d) {
    const v = METRICS[S.metric].dist(d);
    map.openTooltip(`<b>${esc(d.name)}</b>, ${esc(d.state)}<br>${esc(METRICS[S.metric].label)}: <b>${fmtMetric(S.metric, v)}</b><br>${fmt(d.st_n)} public stations · ${big(d.pop2025)} people`,
      e.latlng, { className: "vv-tip", direction: "top", offset: [0, -8] });
  }
  function hoverTipState(e, s) {
    const v = METRICS[S.metric].state(s);
    map.openTooltip(`<b>${esc(s.name)}</b><br>${esc(METRICS[S.metric].label)}: <b>${fmtMetric(S.metric, v)}</b><br>${fmt(s.stations_open)} public stations · ${big(s.pop2025)} people`,
      e.latlng, { className: "vv-tip", direction: "top", offset: [0, -8] });
  }

  let curBreaks = [];
  function recolor() {
    if (!map) return;
    const m = METRICS[S.metric];
    if (S.level === "district") {
      const vals = VV.districts.map(m.dist);
      curBreaks = breaks(S.metric, vals);
      distLayer.eachLayer(l => {
        const b = binOf(S.metric, vals[l.feature.properties.id], curBreaks);
        l.setStyle({ fillColor: b < 0 ? NODATA : RAMP_HEX[b] });
      });
    } else {
      const vals = VV.states.map(m.state);
      curBreaks = breaks(S.metric, vals);
      distLayer._stateFill.eachLayer(l => {
        const i = VV.states.findIndex(s => s.name === l.feature.properties.name);
        const b = binOf(S.metric, vals[i], curBreaks);
        l.setStyle({ fillColor: b < 0 ? NODATA : RAMP_HEX[b] });
      });
    }
    renderLegend();
  }

  function renderLegend() {
    const m = METRICS[S.metric];
    const f = v => m.isPct ? pct(v) : fmt(v, m.fixed ? 0 : (v < 10 ? 1 : 0));
    let labs;
    if (m.fixed) labs = ["0", "20", "40", "60", "80", "100"];
    else { labs = [""].concat(curBreaks.map(f)).concat([""]); }
    const order = m.worseHigh ? labs : labs.slice().reverse();
    let html = `<div class="legend-title">${esc(m.label)}${m.fixed ? "" : " · fifths of all " + (S.level === "state" ? "states" : "districts")}</div>
      <div class="ramp">${RAMP.map(c => `<i style="background:${c}"></i>`).join("")}</div>
      <div class="ramp-lab"><span>${m.worseHigh ? "better" : f(curBreaks[3]) + "+"}</span>${m.fixed ? '<span>40</span><span>60</span>' : `<span>${f(m.worseHigh ? curBreaks[1] : curBreaks[2])}</span><span>${f(m.worseHigh ? curBreaks[2] : curBreaks[1])}</span>`}<span>${m.worseHigh ? "worse" : "under " + f(curBreaks[0])}</span></div>`;
    if (m.fixed) html = html.replace('<span>better</span>', '<span>Well served</span>').replace('<span>worse</span>', '<span>Critical</span>');
    html += `<div style="display:flex;gap:10px;margin-top:6px;font-size:11.5px;color:var(--ink-2);align-items:center"><span><i class="dot" style="background:${NODATA};border-radius:2px"></i> no VAHAN figure</span></div>`;
    if (map && map.hasLayer(hexLayer)) {
      html += `<div class="legend-title" style="margin-top:8px">Access grid: distance to nearest station</div>
      <div class="ramp">${RAMP.map(c => `<i style="background:${c}"></i>`).join("")}</div>
      <div class="ramp-lab"><span>≤5 km</span><span>10</span><span>20</span><span>40</span><span>40+ km</span></div>`;
    }
    $("#legend").innerHTML = html;
    void order;
  }

  function drawChargers(ctx, m, sz) {
    const z = m.getZoom();
    const r = z < 5.5 ? 1.3 : z < 7 ? 1.9 : z < 9 ? 3 : z < 11 ? 4.2 : 5.5;
    const b = m.getBounds().pad(0.05);
    const order = ["ac", "dc", "fast"];
    for (const t of order) {
      if (!showTypes[t]) continue;
      ctx.fillStyle = CAT[t];
      ctx.strokeStyle = "rgba(255,255,255,0.9)"; ctx.lineWidth = r > 2 ? 1 : 0.5;
      ctx.beginPath();
      for (let i = 0; i < C.lat.length; i++) {
        if (chgType(i) !== t) continue;
        const la = C.lat[i], lo = C.lng[i];
        if (la < b.getSouth() || la > b.getNorth() || lo < b.getWest() || lo > b.getEast()) continue;
        const p = m.latLngToContainerPoint([la, lo]);
        ctx.moveTo(p.x + r, p.y); ctx.arc(p.x, p.y, r, 0, 6.2832);
      }
      ctx.fill(); if (r > 1.5) ctx.stroke();
    }
  }

  const H = VV.hexes;
  let hexBounds = null;
  function drawHex(ctx, m) {
    if (!hexBounds) hexBounds = H.cells.map(c => h3.cellToBoundary(c));
    const b = m.getBounds().pad(0.1);
    const cols = RAMP_HEX;
    const bin = km => km <= 5 ? 0 : km <= 10 ? 1 : km <= 20 ? 2 : km <= 40 ? 3 : 4;
    ctx.globalAlpha = 0.82;
    for (let k = 0; k < 5; k++) {
      ctx.fillStyle = cols[k]; ctx.beginPath();
      for (let i = 0; i < H.cells.length; i++) {
        if (bin(H.near[i]) !== k) continue;
        const poly = hexBounds[i];
        if (poly[0][0] < b.getSouth() - 1 || poly[0][0] > b.getNorth() + 1 || poly[0][1] < b.getWest() - 1 || poly[0][1] > b.getEast() + 1) continue;
        poly.forEach((ll, j) => { const p = m.latLngToContainerPoint(ll); j ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); });
        ctx.closePath();
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // ------------------------------------------------------------ side panel
  const scoreBadge = s => {
    const b = M.band(s);
    if (b.i < 0) return `<span class="band" style="background:${NODATA}">No data</span>`;
    return `<span class="band" style="background:${RAMP_HEX[b.i]};color:${BAND_TEXT[b.i]}">${b.label}</span>`;
  };

  function priorityList(n = 10, minPop = 5e5, stateName = null) {
    return VV.districts.filter(d => S.gap[d.id] != null && d.pop2025 >= minPop && (!stateName || d.state === stateName))
      .sort((a, b) => S.gap[b.id] - S.gap[a.id]).slice(0, n);
  }
  const listHTML = arr => `<ol class="toplist">${arr.map((d, i) => `<li data-d="${d.id}" tabindex="0"><span class="rk">${i + 1}</span><span>${esc(d.name)}<small>${esc(d.state)} · ${fmt(d.st_n)} stations · ${big(d.pop2025)} people</small></span><b class="num">${fmt(S.gap[d.id])}</b></li>`).join("")}</ol>`;
  function wireList(el) {
    $$("[data-d]", el).forEach(li => {
      const go = () => { show("map"); selectDistrict(+li.dataset.d); };
      li.addEventListener("click", go); li.addEventListener("keydown", e => { if (e.key === "Enter") go(); });
    });
  }

  function renderNational() {
    S.sel = null; if (selLayer) { map.removeLayer(selLayer); selLayer = null; }
    const unserved = VV.districts.reduce((a, d) => a + (d.na ? 0 : d.pop_unserved_share * d.pop2025), 0);
    const side = $("#side");
    side.innerHTML = `
      <p class="kicker">National view</p>
      <h2>India</h2>
      <p>${fmt(T.stations_open)} public charging stations, geolocated from 12 sources, set against ${big(T.ev2025)} EVs registered on VAHAN in 2025.</p>
      <dl class="kv">
        <dt>EVs registered per public station</dt><dd class="num">${fmt(NAT_EV_PER_ST)}</dd>
        <dt>People more than 10 km from any station</dt><dd class="num">${big(unserved)} (${pct(unserved / T.pop2025)})</dd>
        <dt>Stations with DC charging</dt><dd class="num">${pct(T.dc / T.stations_open)}</dd>
        <dt>Stations at 50 kW and above</dt><dd class="num">${pct(T.fast / T.stations_open)}</dd>
        <dt>Districts with no public station</dt><dd class="num">${fmt(VV.districts.filter(d => !d.na && d.st_n === 0).length)} of ${fmt(VV.districts.filter(d => !d.na).length)}</dd>
      </dl>
      <h3>Districts to act on first</h3>
      <p class="sub" style="font-size:12.5px;color:var(--ink-3);margin:-2px 0 6px">Highest gap score among districts with 5 lakh people or more.</p>
      ${listHTML(priorityList(10))}
      <p class="note">The gap score ranks every district on five indicators. 0 is the best-served district in India, 100 the worst. Click any district on the map for its breakdown.</p>`;
    wireList(side);
  }

  function indicatorRows(d) {
    return VV.meta.indicators.map(ind => {
      const v = d.n[ind.key];
      const raw = d[ind.key];
      const rawTxt = raw == null ? "–" : ind.key.includes("share") ? pct(raw) : fmt(raw, raw < 10 ? 1 : 0);
      return `<div class="ind-row" data-tip="${esc(ind.label)}: ${rawTxt}. Worse than ${v == null ? "–" : pct(v)} of districts. Weight ${fmt(S.weights[ind.key] * 100)}%.">
        <span>${esc(ind.label)}</span><span class="track"><span class="fill" style="width:${v == null ? 0 : v * 100}%"></span></span><b>${rawTxt}</b></div>`;
    }).join("");
  }

  function selectDistrict(id) {
    if (!map) return;
    const d = VV.districts[id];
    S.sel = { type: "district", id };
    if (selLayer) map.removeLayer(selLayer);
    const f = VV.geo.districts.features.find(f => f.properties.id === id);
    selLayer = L.geoJSON(f, { pane: "sel", style: { color: "#F2B90C", weight: 4, fill: false } }).addTo(map);
    const st = VV.states.find(s => s.name === d.state);
    const rank = VV.districts.filter(x => S.gap[x.id] != null && S.gap[x.id] > S.gap[id]).length + 1;
    const nRanked = VV.districts.filter(x => S.gap[x.id] != null).length;
    const side = $("#side");
    side.innerHTML = `
      <p class="kicker"><a href="#map" id="back-nat">India</a> › <a href="#map" id="to-state">${esc(d.state)}</a></p>
      <h2>${esc(d.name)}</h2>
      ${d.na ? `<p>Inside India's official boundary but outside the area covered by Indian administrative data. No population or EV figures are modelled here.</p>` : `
      <div class="score"><div class="big num">${fmt(S.gap[id])}</div><div>${scoreBadge(S.gap[id])}<div style="font-size:12.5px;color:var(--ink-2);margin-top:4px">Gap score · rank ${fmt(rank)} of ${fmt(nRanked)} districts</div></div></div>
      <dl class="kv">
        <dt>People (2025, projected)</dt><dd class="num">${big(d.pop2025)}</dd>
        <dt>Urban share (Census 2011)</dt><dd class="num">${pct(d.urban)}</dd>
        <dt>EVs registered in 2025 ${d.ev_src === "vahan" ? '<span class="tag real">VAHAN</span>' : '<span class="tag model">modelled</span>'}</dt><dd class="num">${d.ev2025 == null ? "no VAHAN figure" : fmt(d.ev2025)}</dd>
        <dt>Public stations <span class="tag real">real</span></dt><dd class="num">${fmt(d.st_n)}</dd>
        <dt>…with DC charging</dt><dd class="num">${fmt(d.st_dc)}${d.st_fast ? ` (${fmt(d.st_fast)} at 50 kW+)` : ""}</dd>
        <dt>Typical distance to a station</dt><dd class="num">${d.med_km == null ? "–" : fmt(d.med_km, 1) + " km"}</dd>
        <dt>Typical distance to DC charging</dt><dd class="num">${d.med_km_dc == null ? "–" : fmt(d.med_km_dc, 1) + " km"}</dd>
      </dl>
      <h3>Why it scores ${fmt(S.gap[id])}</h3>
      <p style="font-size:12.5px">Bar length is how this district ranks against all districts on each indicator. Longer is worse.</p>
      <div class="ind">${indicatorRows(d)}</div>
      <div class="btn-row">
        <button class="btn" id="plan-here">Plan chargers here</button>
        <button class="btn ghost" id="zoom-here">Zoom to district</button>
        <a class="btn ghost" href="${gplace(d.name + " district, " + d.state)}" target="_blank" rel="noopener">Open in Google Maps</a>
      </div>
      <p class="note">${st && st.ev2025 ? `${esc(d.state)} registered ${fmt(st.ev2025)} EVs in 2025. VahanVerse splits that total across districts by population, weighted towards urban areas, until RTO-level VAHAN data is loaded.` : `VAHAN publishes no 2025 EV figure for ${esc(d.state)}, so this district is scored on access indicators only.`}</p>`}`;
    $("#back-nat").addEventListener("click", e => { e.preventDefault(); renderNational(); map.flyToBounds([[7, 68], [36, 97.5]], { duration: 0.6 }); });
    $("#to-state").addEventListener("click", e => { e.preventDefault(); selectState(d.state); });
    const ph = $("#plan-here"); if (ph) ph.addEventListener("click", () => { show("plan"); planScope({ type: "district", id }); });
    const zh = $("#zoom-here"); if (zh) zh.addEventListener("click", () => map.flyToBounds(selLayer.getBounds(), { padding: [30, 30], duration: 0.6, maxZoom: 9 }));
    history.replaceState(null, "", "#map/d/" + id);
  }

  function selectState(name) {
    const s = VV.states.find(x => x.name === name);
    S.sel = { type: "state", id: name };
    if (selLayer) map.removeLayer(selLayer);
    const f = VV.geo.states.features.find(f => f.properties.name === name);
    selLayer = L.geoJSON(f, { pane: "sel", style: { color: "#F2B90C", weight: 4, fill: false } }).addTo(map);
    map.flyToBounds(selLayer.getBounds(), { padding: [30, 30], duration: 0.6, maxZoom: 9 });
    const g = stateGap(name);
    const side = $("#side");
    side.innerHTML = `
      <p class="kicker"><a href="#map" id="back-nat">India</a></p>
      <h2>${esc(name)}</h2>
      <div class="score"><div class="big num">${fmt(g)}</div><div>${scoreBadge(g)}<div style="font-size:12.5px;color:var(--ink-2);margin-top:4px">Population-weighted gap score of its districts</div></div></div>
      <dl class="kv">
        <dt>People (2025, projected)</dt><dd class="num">${big(s.pop2025)}</dd>
        <dt>EVs registered in 2025 <span class="tag real">VAHAN</span></dt><dd class="num">${s.ev2025 ? fmt(s.ev2025) : "not published"}</dd>
        <dt>Public stations, official count (Dec 2025)</dt><dd class="num">${s.pcs_official ? fmt(s.pcs_official) : "–"}</dd>
        <dt>Public stations, geolocated (Dec 2026)</dt><dd class="num">${fmt(s.stations_open)}</dd>
        <dt>EVs per station (geolocated)</dt><dd class="num">${s.ev_per_station_open ? fmt(s.ev_per_station_open) : "–"}</dd>
        <dt>People more than 10 km from a station</dt><dd class="num">${pct(s.unserved)}</dd>
        <dt>Stations with DC / 50 kW+</dt><dd class="num">${fmt(s.dc)} / ${fmt(s.fast)}</dd>
      </dl>
      <h3>Districts to act on first</h3>
      ${listHTML(priorityList(8, 0, name))}
      <div class="btn-row"><button class="btn" id="plan-here">Plan chargers for ${esc(name)}</button></div>`;
    wireList(side);
    $("#back-nat").addEventListener("click", e => { e.preventDefault(); renderNational(); map.flyToBounds([[7, 68], [36, 97.5]], { duration: 0.6 }); });
    $("#plan-here").addEventListener("click", () => { show("plan"); planScope({ type: "state", id: name }); });
  }

  function initSearch() {
    const q = $("#q"), res = $("#qres");
    const items = VV.districts.map(d => ({ t: "d", id: d.id, label: d.name, sub: d.state }))
      .concat(VV.states.map(s => ({ t: "s", id: s.name, label: s.name, sub: "State / UT" })));
    q.addEventListener("input", () => {
      const v = q.value.trim().toLowerCase();
      if (v.length < 2) { res.hidden = true; return; }
      const hits = items.filter(i => i.label.toLowerCase().includes(v)).sort((a, b) => a.label.toLowerCase().indexOf(v) - b.label.toLowerCase().indexOf(v)).slice(0, 10);
      res.innerHTML = hits.length ? hits.map(h => `<button data-t="${h.t}" data-id="${esc(h.id)}">${esc(h.label)} <small>${esc(h.sub)}</small></button>`).join("") : `<div style="padding:8px 11px;color:var(--ink-3)">No district or state matches “${esc(q.value)}”.</div>`;
      res.hidden = false;
      $$("button", res).forEach(b => b.addEventListener("click", () => {
        res.hidden = true; q.value = b.firstChild.textContent.trim();
        if (b.dataset.t === "d") { const id = +b.dataset.id; selectDistrict(id); map.flyToBounds(selLayer.getBounds(), { padding: [40, 40], duration: 0.6, maxZoom: 9 }); }
        else selectState(b.dataset.id);
      }));
    });
    q.addEventListener("keydown", e => { if (e.key === "Enter") { const b = $("button", res); if (b) b.click(); } if (e.key === "Escape") res.hidden = true; });
  }

  // ------------------------------------------------------------ DASHBOARD
  function initDash() {
    const noStation = VV.districts.filter(d => !d.na && d.st_n === 0);
    const unserved = VV.districts.reduce((a, d) => a + (d.na ? 0 : d.pop_unserved_share * d.pop2025), 0);
    $("#kpis").innerHTML = [
      ["sign", fmt(T.stations_open), "public charging stations geolocated", `${fmt(T.multi_source)} confirmed by two or more sources`],
      ["", fmt(NAT_EV_PER_ST), "EVs registered in 2025 per public station", `${big(T.ev2025)} EVs on VAHAN, ${KNOWN_EV_STATES.length} states and UTs`],
      ["", big(unserved), "people more than 10 km from any public station", `${pct(unserved / T.pop2025)} of India's projected 2025 population`],
      ["", fmt(noStation.length), "districts with no public station at all", `home to ${big(noStation.reduce((a, d) => a + d.pop2025, 0))} people`],
    ].map(([c, v, l, s]) => `<div class="card kpi ${c}"><div class="v num">${v}</div><div class="l">${l}</div><div class="s">${s}</div></div>`).join("");
    renderPrio();
    renderWeights();
    chartRatio(); chartRecon(); chartOps(); chartDC();
    renderStateTable();
    $("#dl-states").addEventListener("click", () => downloadCSV("vahanverse_states.csv", stateRows()));
    $("#dl-dists").addEventListener("click", () => downloadCSV("vahanverse_districts.csv", distRows()));
  }

  function renderPrio() {
    const el = $("#prio");
    el.innerHTML = listHTML(priorityList(12));
    wireList(el);
  }

  const baseTop = new Set(priorityList(20).map(d => d.id));
  function renderWeights() {
    const el = $("#weights");
    el.innerHTML = VV.meta.indicators.map(i => `<div class="wsl"><label for="w-${i.key}">${esc(i.label)}</label><input type="range" id="w-${i.key}" min="0" max="100" value="${Math.round(S.weights[i.key] * 100)}"><b class="num" id="wo-${i.key}"></b></div>`).join("");
    const upd = () => {
      const raw = Object.fromEntries(VV.meta.indicators.map(i => [i.key, +$("#w-" + i.key).value]));
      const sum = Object.values(raw).reduce((a, b) => a + b, 0) || 1;
      for (const k in raw) { S.weights[k] = raw[k] / sum; $("#wo-" + k).textContent = fmt(S.weights[k] * 100) + "%"; }
      S.gap = M.rescore(VV, S.weights);
      renderPrio(); recolor();
      if (!S.sel && map) renderNational();
      const now = priorityList(20).map(d => d.id);
      const moved = now.filter(id => !baseTop.has(id)).length;
      $("#wshift").textContent = moved ? `${moved} of the top 20 districts changed against the published weights. Districts that stay in the top 20 under any weighting are the robust priorities.` : "The top 20 districts are the same as under the published weights.";
    };
    $$("input", el).forEach(x => x.addEventListener("input", upd));
    $("#w-reset").addEventListener("click", () => { VV.meta.indicators.forEach(i => $("#w-" + i.key).value = Math.round(i.w * 100)); upd(); });
    upd();
  }

  // horizontal bar chart (SVG)
  function hbar(el, rows, opt) {
    const W = el.clientWidth || 560, rowH = 20, top = 8, lab = opt.labW || 150, right = 60;
    const H = top + rows.length * rowH + 22;
    let max = opt.max || Math.max(...rows.map(r => r.v));
    if (!opt.max) { const st = Math.pow(10, Math.floor(Math.log10(max))); const step = [1, 2, 2.5, 5, 10].map(m => m * st).find(v => max / v <= 5); max = Math.ceil(max / step) * step; opt.ticks = opt.ticks || Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step); }
    const x = v => lab + (W - lab - right) * v / max;
    let s = `<svg class="strip" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opt.aria)}">`;
    // grid
    const ticks = opt.ticks || [0, max / 2, max];
    for (const t of ticks) s += `<line x1="${x(t)}" x2="${x(t)}" y1="${top}" y2="${H - 18}" stroke="#E6EBE8"/><text x="${x(t)}" y="${H - 4}" font-size="11" fill="#77827C" text-anchor="middle">${opt.tickFmt ? opt.tickFmt(t) : fmt(t)}</text>`;
    rows.forEach((r, i) => {
      const y = top + i * rowH;
      s += `<g data-tip="${esc(r.tip)}"><rect x="0" y="${y}" width="${W}" height="${rowH}" fill="transparent"/>`;
      s += `<text x="${lab - 8}" y="${y + 14}" font-size="12" fill="#16221C" text-anchor="end">${esc(r.label)}</text>`;
      if (r.segs) {
        // segments are cumulative: each sg.v is the running total up to the end of that segment
        let prev = 0;
        r.segs.forEach((sg, k) => {
          const x0 = x(prev) + (k ? 2 : 0), w = Math.max(0, x(sg.v) - x0);
          if (w > 0) s += `<rect x="${x0}" y="${y + 4}" width="${w}" height="${rowH - 8}" rx="2" fill="${sg.c}"/>`;
          prev = sg.v;
        });
      } else s += `<rect x="${lab}" y="${y + 4}" width="${Math.max(1, x(r.v) - lab)}" height="${rowH - 8}" rx="2" fill="${r.c || "#CF5A26"}"/>`;
      s += `<text x="${x(r.v) + 6}" y="${y + 14}" font-size="12" fill="#4A5650" class="num">${esc(r.vlab)}</text></g>`;
    });
    if (opt.ref != null) s += `<line x1="${x(opt.ref)}" x2="${x(opt.ref)}" y1="${top - 4}" y2="${H - 18}" stroke="#16221C" stroke-width="1.5" stroke-dasharray="4 3"/><text x="${x(opt.ref) + 4}" y="${top + 6}" font-size="11" fill="#16221C">${esc(opt.refLab)}</text>`;
    el.innerHTML = s + "</svg>";
  }

  function chartRatio() {
    const rows = KNOWN_EV_STATES.filter(s => s.ev_per_station_open).sort((a, b) => b.ev_per_station_open - a.ev_per_station_open).map(s => {
      const r = s.ev_per_station_open, b = r > NAT_EV_PER_ST * 2 ? 4 : r > NAT_EV_PER_ST * 1.4 ? 3 : r > NAT_EV_PER_ST ? 2 : r > NAT_EV_PER_ST * 0.6 ? 1 : 0;
      return { label: s.name, v: r, vlab: fmt(r), c: RAMP_HEX[b], tip: `<b>${esc(s.name)}</b><br>${fmt(s.ev2025)} EVs registered in 2025<br>${fmt(s.stations_open)} public stations<br><b>${fmt(r)}</b> EVs per station` };
    });
    hbar($("#ch-ratio"), rows, { aria: "EVs per public station by state", ref: NAT_EV_PER_ST, refLab: `India ${fmt(NAT_EV_PER_ST)}`, labW: 140 });
  }

  function chartRecon() {
    const el = $("#ch-recon");
    const rows = VV.states.filter(s => s.pcs_official).sort((a, b) => Math.max(b.pcs_official, b.stations_open) - Math.max(a.pcs_official, a.stations_open));
    const W = el.clientWidth || 560, rowH = 20, top = 26, lab = 140, right = 20;
    const H = top + rows.length * rowH + 22;
    const max = Math.max(...rows.map(s => Math.max(s.pcs_official, s.stations_open)));
    const x = v => lab + (W - lab - right) * v / max;
    let s = `<svg class="strip" viewBox="0 0 ${W} ${H}" role="img" aria-label="Official versus geolocated station counts by state">`;
    s += `<g font-size="12" fill="#4A5650"><circle cx="${lab}" cy="10" r="5" fill="#16221C"/><text x="${lab + 10}" y="14">Official count, Dec 2025</text><circle cx="${lab + 190}" cy="10" r="5" fill="#fff" stroke="#0B6E4F" stroke-width="2.5"/><text x="${lab + 200}" y="14">Geolocated, open data</text></g>`;
    for (const t of [0, 2000, 4000, 6000]) if (t <= max) s += `<line x1="${x(t)}" x2="${x(t)}" y1="${top}" y2="${H - 18}" stroke="#E6EBE8"/><text x="${x(t)}" y="${H - 4}" font-size="11" fill="#77827C" text-anchor="middle">${fmt(t)}</text>`;
    rows.forEach((r, i) => {
      const y = top + i * rowH + 10;
      const tipTxt = `<b>${esc(r.name)}</b><br>Official: ${fmt(r.pcs_official)}<br>Geolocated: ${fmt(r.stations_open)}<br>${r.stations_open >= r.pcs_official ? "Open data finds " + fmt(r.stations_open - r.pcs_official) + " more" : "Open data is missing " + fmt(r.pcs_official - r.stations_open)}`;
      s += `<g data-tip="${esc(tipTxt)}"><rect x="0" y="${y - 10}" width="${W}" height="${rowH}" fill="transparent"/><text x="${lab - 8}" y="${y + 4}" font-size="12" text-anchor="end" fill="#16221C">${esc(r.name)}</text>
        <line x1="${x(r.pcs_official)}" x2="${x(r.stations_open)}" y1="${y}" y2="${y}" stroke="#AAB4AF" stroke-width="2"/>
        <circle cx="${x(r.pcs_official)}" cy="${y}" r="5" fill="#16221C"/><circle cx="${x(r.stations_open)}" cy="${y}" r="5" fill="#fff" stroke="#0B6E4F" stroke-width="2.5"/></g>`;
    });
    el.innerHTML = s + "</svg>";
  }

  function chartOps() {
    const cnt = new Map();
    C.op.forEach(o => cnt.set(o, (cnt.get(o) || 0) + 1));
    const top = [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
    const rows = top.map(([o, n]) => ({ label: C.ops[o], v: n, vlab: fmt(n), c: "#0B6E4F", tip: `<b>${esc(C.ops[o])}</b><br>${fmt(n)} stations (${pct(n / T.stations_open, 1)})` }));
    hbar($("#ch-ops"), rows, { aria: "Stations by operator", labW: 170 });
  }

  function chartDC() {
    const rows = VV.states.slice().sort((a, b) => b.stations_open - a.stations_open).slice(0, 15).map(s => {
      const dc = s.dc / s.stations_open, f = s.fast / s.stations_open;
      return { label: s.name, v: dc, vlab: pct(dc), segs: [{ v: f, c: CAT.fast }, { v: dc, c: CAT.dc }],
        tip: `<b>${esc(s.name)}</b><br>${fmt(s.stations_open)} stations<br>DC charging: ${pct(dc)}<br>DC 50 kW+: ${pct(f)}` };
    });
    hbar($("#ch-dc"), rows, { aria: "Share of stations with DC charging", max: 1, ticks: [0, 0.25, 0.5, 0.75, 1], tickFmt: t => pct(t), labW: 140 });
    $("#ch-dc").insertAdjacentHTML("beforeend", `<div style="display:flex;gap:14px;font-size:12px;color:var(--ink-2);margin-top:4px"><span><i class="dot" style="background:${CAT.fast}"></i> DC 50 kW and above</span><span><i class="dot" style="background:${CAT.dc}"></i> DC under 50 kW</span></div>`);
  }

  function stateRows() {
    return [["State", "EVs 2025 (VAHAN)", "Official stations Dec 2025", "Geolocated stations", "EVs per station", "People >10 km from station", "DC stations", "Population 2025", "Gap score"]]
      .concat(VV.states.map(s => [s.name, s.ev2025 ?? "", s.pcs_official ?? "", s.stations_open, s.ev_per_station_open ?? "", (s.unserved * 100).toFixed(1) + "%", s.dc, s.pop2025, (stateGap(s.name) ?? 0).toFixed(1)]));
  }
  function distRows() {
    return [["State", "District", "Population 2025", "Urban share", "EVs 2025 (modelled)", "Stations", "DC stations", "EVs per station", "Stations per lakh", "Share >10 km", "Median km to station", "Gap score"]]
      .concat(VV.districts.filter(d => !d.na).map(d => [d.state, d.name, d.pop2025, d.urban, d.ev2025 ?? "", d.st_n, d.st_dc, d.ev_per_station ?? "", d.st_per_lakh, d.pop_unserved_share, d.med_km ?? "", S.gap[d.id] == null ? "" : S.gap[d.id].toFixed(1)]));
  }
  function downloadCSV(name, rows) {
    const csv = rows.map(r => r.map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(",")).join("\n");
    download(name, csv, "text/csv");
  }
  function download(name, text, type) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: type + ";charset=utf-8" }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  let sortKey = "gap", sortDir = -1;
  function renderStateTable() {
    const cols = [
      ["name", "State / UT", s => esc(s.name), false],
      ["ev2025", "EVs 2025 <span class='tag real'>real</span>", s => s.ev2025 ? fmt(s.ev2025) : "–", true],
      ["pcs_official", "Official stations", s => s.pcs_official ? fmt(s.pcs_official) : "–", true],
      ["stations_open", "Geolocated", s => fmt(s.stations_open), true],
      ["ev_per_station_open", "EVs / station", s => s.ev_per_station_open ? fmt(s.ev_per_station_open) : "–", true],
      ["unserved", "People >10 km", s => pct(s.unserved), true],
      ["dc", "DC stations", s => fmt(s.dc), true],
      ["pop2025", "People 2025 <span class='tag model'>modelled</span>", s => big(s.pop2025), true],
      ["gap", "Gap score", s => { const g = stateGap(s.name); return g == null ? "–" : `<span class="minibar" style="width:${g * 0.6}px;background:${RAMP_HEX[M.band(g).i]}"></span>${fmt(g)}`; }, true],
    ];
    const val = (s, k) => k === "gap" ? stateGap(s.name) : s[k];
    const rows = VV.states.slice().sort((a, b) => {
      const x = val(a, sortKey), y = val(b, sortKey);
      if (typeof x === "string") return sortDir * x.localeCompare(y);
      return sortDir * ((x ?? -1) - (y ?? -1));
    });
    $("#stable").innerHTML = `<table class="t"><thead><tr>${cols.map(c => `<th class="${c[3] ? "r" : ""}" data-k="${c[0]}" aria-sort="${sortKey === c[0] ? (sortDir > 0 ? "ascending" : "descending") : "none"}">${c[1]}${sortKey === c[0] ? (sortDir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead>
      <tbody>${rows.map(s => `<tr>${cols.map(c => `<td class="${c[3] ? "r" : ""}">${c[2](s)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
    $$("#stable th").forEach(th => th.addEventListener("click", () => { const k = th.dataset.k; sortDir = sortKey === k ? -sortDir : -1; sortKey = k; renderStateTable(); }));
  }

  // ------------------------------------------------------------ PLANNER
  let pmap, pLayer, segs = JSON.parse(JSON.stringify(M.SEGMENTS));
  const P = { type: "district", state: "Uttar Pradesh", dist: null, city: 0 };
  function initPlan() {
    const stSel = $("#p-state"), dSel = $("#p-dist"), cSel = $("#p-city");
    const evStates = VV.states.filter(s => s.ev2025).map(s => s.name);
    stSel.innerHTML = evStates.map(n => `<option>${esc(n)}</option>`).join("");
    cSel.innerHTML = VV.cities.map((c, i) => `<option value="${i}">${esc(c.name)}</option>`).join("");
    const fillD = () => {
      const ds = VV.districts.filter(d => d.state === stSel.value && !d.na).sort((a, b) => a.name.localeCompare(b.name));
      dSel.innerHTML = ds.map(d => `<option value="${d.id}">${esc(d.name)}</option>`).join("");
    };
    stSel.value = P.state; fillD();
    const lucknow = VV.districts.find(d => d.name === "Lucknow");
    if (lucknow) dSel.value = lucknow.id;
    stSel.addEventListener("change", () => { fillD(); runPlan(); });
    dSel.addEventListener("change", runPlan); cSel.addEventListener("change", runPlan);
    $$("#scope-type button").forEach(b => b.addEventListener("click", () => setScopeType(b.dataset.s)));
    const sliders = [["p-year", "o-year", v => v], ["p-g", "o-g", v => v + "%"], ["p-cov", "o-cov", v => v + "%"], ["p-hac", "o-hac", v => v + " h"], ["p-hdc", "o-hdc", v => v + " h"]];
    sliders.forEach(([i, o, f]) => { const el = $("#" + i); const u = () => $("#" + o).textContent = f(el.value); el.addEventListener("input", () => { u(); runPlanSoon(); }); u(); });
    renderSegTable();
    $("#p-reset").addEventListener("click", () => {
      segs = JSON.parse(JSON.stringify(M.SEGMENTS)); renderSegTable();
      $("#p-hac").value = 5; $("#p-hdc").value = 4; $("#p-g").value = 20; $("#p-cov").value = 90; $("#p-year").value = 2030;
      sliders.forEach(([i, o, f]) => $("#" + o).textContent = f($("#" + i).value));
      runPlan();
    });
    pmap = L.map("planmap", { preferCanvas: true, zoomControl: true, attributionControl: false }).setView([22, 80], 5);
    pLayer = L.layerGroup().addTo(pmap);
    $("#dl-sites").addEventListener("click", () => downloadCSV("vahanverse_sites.csv", siteRows()));
    $("#dl-plan").addEventListener("click", () => download("vahanverse_plan.md", planSummary(), "text/markdown"));
    if (P.pending) { const p = P.pending; P.pending = null; planScope(p); } else runPlan();
  }
  function renderSegTable() {
    const keys = [["mix", "Share", 100], ["km", "km/day", 1], ["kwh", "kWh/km", 1], ["pub", "Public %", 100], ["dc", "DC %", 100]];
    $("#segtable").innerHTML = `<tr><th>Segment</th>${keys.map(k => `<th>${k[1]}</th>`).join("")}</tr>` +
      segs.map((s, i) => `<tr><td>${esc(s.label)}</td>${keys.map(k => `<td><input type="number" step="any" min="0" data-i="${i}" data-k="${k[0]}" data-m="${k[2]}" value="${+(s[k[0]] * k[2]).toFixed(3)}" aria-label="${esc(s.label)} ${k[1]}"></td>`).join("")}</tr>`).join("");
    $$("#segtable input").forEach(x => x.addEventListener("change", () => { segs[+x.dataset.i][x.dataset.k] = Math.max(0, +x.value / +x.dataset.m); runPlan(); }));
  }
  function setScopeType(t) {
    P.type = t;
    $$("#scope-type button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.s === t)));
    $("#f-state").hidden = t === "city"; $("#f-dist").hidden = t !== "district"; $("#f-city").hidden = t !== "city";
    runPlan();
  }
  function planScope(scope) {
    if (!inited.plan) { P.pending = scope; return; }
    if (scope.type === "district") { const d = VV.districts[scope.id]; $("#p-state").value = d.state; $("#p-state").dispatchEvent(new Event("change")); $("#p-dist").value = scope.id; }
    if (scope.type === "state") { $("#p-state").value = scope.id; $("#p-state").dispatchEvent(new Event("change")); }
    setScopeType(scope.type);
  }
  function curScope() {
    if (P.type === "city") return { type: "city", id: +$("#p-city").value };
    if (P.type === "state") return { type: "state", id: $("#p-state").value };
    return { type: "district", id: +$("#p-dist").value };
  }
  let planTimer, lastPlan = null;
  const runPlanSoon = () => { clearTimeout(planTimer); planTimer = setTimeout(runPlan, 120); };
  function params() {
    return { year: +$("#p-year").value, g: +$("#p-g").value / 100, cov: +$("#p-cov").value / 100, hAC: +$("#p-hac").value, hDC: +$("#p-hdc").value };
  }
  function runPlan() {
    if (!pmap) return;
    const scope = curScope(), p = params();
    const est = M.estimate(VV, scope, p, segs);
    const acc = M.siteAccess(VV, scope, p);
    const cap = M.siteCapacity(VV, scope, est);
    lastPlan = { scope, p, est, acc, cap };
    const name = M.scopeName(VV, scope);
    $("#r-title").textContent = `${name}, ${p.year}`;
    if (est.noEV) {
      $("#r-sub").textContent = "VAHAN publishes no EV figure for this area, so only the access plan is shown.";
      $("#r-flow").innerHTML = ""; $("#r-big").innerHTML = ""; $("#r-why").textContent = "";
    } else {
      const totNeed = est.needAC + est.needDC, have = est.base.haveAC + est.base.haveDC;
      $("#r-sub").innerHTML = `${scope.type === "city" ? "Population in the circle follows a density gradient from the centre (modelled); " : ""}EV figures are <span class="tag model">modelled</span> from VAHAN 2025. Range shown is growth ±5 points and public-charging share ±20%.`;
      $("#r-flow").innerHTML = [
        [big(est.base.ev2025), "EVs registered in 2025"],
        [big(est.fleetY), `EVs on the road by ${p.year}`],
        [big(est.kwhDay) + " kWh", "public charging per day"],
        [fmt(totNeed), "charge points needed"],
        [fmt(have), "installed today"],
      ].map(([v, l]) => `<div><b class="num">${v}</b><span>${l}</span></div>`).join("");
      $("#r-big").innerHTML = [
        [fmt(est.gapAC), "AC points to add", `${fmt(est.needAC)} needed, ${fmt(est.base.haveAC)} installed`],
        [fmt(est.gapDC), "DC points to add", `${fmt(est.needDC)} needed, ${fmt(est.base.haveDC)} installed`],
        [acc.sitesToTarget == null ? "400+" : fmt(acc.sitesToTarget), acc.sitesToTarget === 1 ? "new location for access" : "new locations for access", `to put ${pct(p.cov)} of people within ${acc.reach} km (today ${pct(acc.before)})`],
        ["₹" + fmt(est.capexCr, est.capexCr < 10 ? 1 : 0) + " cr", "indicative cost", `${fmt(est.peakMW, 1)} MW at the evening peak`],
      ].map(([v, l, s], i) => `<div class="card kpi${i === 0 ? " sign" : ""}"><div class="v num">${v}</div><div class="l">${l}</div><div class="s">${s}</div></div>`).join("");
      const lo = Math.max(0, est.band[0] - have), hi = Math.max(0, est.band[1] - have);
      const accessBinding = (acc.sitesToTarget || 0) > (est.gapAC + est.gapDC) * 0.5;
      $("#r-why").innerHTML = `Points to add, sensitivity range: <b class="num">${fmt(lo)} – ${fmt(hi)}</b>. ` +
        (accessBinding ? `<span class="bind">Access is the binding constraint here:</span> demand alone would not justify this many locations, but people are too far from any station. Spread the first points across the new locations before adding guns to existing sites.`
          : `<span class="bind">Demand is the binding constraint here:</span> most people are already within reach, so the priority is adding guns where EVs concentrate. Use the capacity list for where.`) +
        ` Largest demand: ${est.perSeg.slice().sort((a, b) => b.kwh - a.kwh)[0].label.toLowerCase()} (${pct(est.perSeg.slice().sort((a, b) => b.kwh - a.kwh)[0].kwh / est.kwhDay)} of public energy).`;
    }
    renderPlanMap(scope, acc, cap);
    renderSiteTable(acc, cap, est);
  }

  function renderPlanMap(scope, acc, cap) {
    pLayer.clearLayers();
    let bounds;
    if (scope.type === "city") {
      const c = VV.cities[scope.id];
      const circ = L.circle([c.lat, c.lng], { radius: c.r_km * 1000, color: "#16221C", weight: 1.5, fill: false, dashArray: "4 4" }).addTo(pLayer);
      bounds = circ.getBounds();
      // 1 km access cells
      const bin = km => km <= 0.5 ? 0 : km <= 1 ? 1 : km <= 2 ? 2 : km <= 4 ? 3 : 4;
      c.cells.forEach((cell, i) => L.polygon(h3.cellToBoundary(cell), { stroke: false, fillColor: RAMP_HEX[bin(c.near[i])], fillOpacity: 0.55, interactive: false }).addTo(pLayer));
    } else {
      const ids = new Set(M.scopeDistricts(VV, scope));
      const g = L.geoJSON({ type: "FeatureCollection", features: VV.geo.districts.features.filter(f => ids.has(f.properties.id)) },
        { style: { color: "#16221C", weight: 1, fillColor: "#EDF0EE", fillOpacity: 0.6 } }).addTo(pLayer);
      bounds = g.getBounds();
      const set = new Set(M.scopeDistricts(VV, scope));
      H.cells.forEach((cell, i) => { if (set.has(H.d[i]) && H.near[i] > 10) L.polygon(h3.cellToBoundary(cell), { stroke: false, fillColor: RAMP_HEX[H.near[i] > 40 ? 4 : H.near[i] > 20 ? 3 : 2], fillOpacity: 0.6, interactive: false }).addTo(pLayer); });
    }
    // existing stations
    const idx = lastPlan.est.base ? lastPlan.est.base.chargerIdx : [];
    for (const i of idx.slice(0, 6000)) L.circleMarker([C.lat[i], C.lng[i]], { radius: 2.5, stroke: false, fillColor: CAT[chgType(i)], fillOpacity: 0.9, interactive: false }).addTo(pLayer);
    // capacity cells
    cap.slice(0, 40).forEach(c => L.circleMarker([c.lat, c.lng], { radius: 4 + Math.sqrt(c.ac + c.dc * 6) * 0.8, color: "#93330F", weight: 1.5, fillColor: "#CF5A26", fillOpacity: 0.35 })
      .bindTooltip(`Add ${fmt(c.ac)} AC and ${fmt(c.dc)} DC points here`, { className: "vv-tip" })
      .bindPopup(`<b>Add capacity</b><br>${fmt(c.ac)} AC + ${fmt(c.dc)} DC points<br>${gmLinks(c.lat, c.lng)}`).addTo(pLayer));
    // access sites
    acc.sites.slice(0, acc.sitesToTarget || 30).slice(0, 60).forEach((s, i) => L.marker([s.lat, s.lng], {
      icon: L.divIcon({ className: "", html: `<div style="width:22px;height:22px;border-radius:4px;background:#F2B90C;border:2px solid #16221C;font:700 11px/18px 'Public Sans',sans-serif;text-align:center;color:#16221C">${i + 1}</div>`, iconSize: [22, 22], iconAnchor: [11, 11] }),
    }).bindTooltip(`Site ${i + 1}: reaches ${big(s.gain)} more people`, { className: "vv-tip" })
      .bindPopup(`<b>Site ${i + 1}</b>: new station<br>Reaches ${big(s.gain)} more people<br>${gmLinks(s.lat, s.lng)}`).addTo(pLayer));
    if (bounds && bounds.isValid()) pmap.fitBounds(bounds, { padding: [16, 16] });
    $("#s-sub").innerHTML = `<span style="display:inline-block;width:12px;height:12px;background:#F2B90C;border:1.5px solid #16221C;border-radius:2px;vertical-align:-1px"></span> numbered: new locations, in order. <span style="display:inline-block;width:11px;height:11px;border-radius:50%;background:rgba(207,90,38,.4);border:1.5px solid #93330F;vertical-align:-1px"></span> add points to meet demand. Shading: ${scope.type === "city" ? "distance to the nearest station, 1 km cells" : "cells more than 10 km from a station"}.`;
  }

  let siteCache = [];
  function renderSiteTable(acc, cap, est) {
    const nA = Math.min(acc.sitesToTarget || 30, 60);
    const rows = [];
    acc.sites.slice(0, nA).forEach((s, i) => rows.push({ n: i + 1, kind: "New location", lat: s.lat, lng: s.lng, what: "1 station: 2 AC + 1 DC", gain: s.gain, after: s.after }));
    cap.slice(0, 25).forEach(c => rows.push({ n: "", kind: "Add capacity", lat: c.lat, lng: c.lng, what: `${fmt(c.ac)} AC + ${fmt(c.dc)} DC`, gain: null }));
    rows.forEach(r => { const pl = M.placeLabel(VV, r.lat, r.lng); r.place = pl ? (pl.km < 2 ? pl.name : `${fmt(pl.km)} km from ${pl.name}`) : "remote area"; });
    siteCache = rows;
    $("#s-table").innerHTML = rows.length ? `<table class="t"><thead><tr><th>#</th><th>Action</th><th>Near</th><th class="r">Lat, lng</th><th>What</th><th class="r">People reached</th><th>Map</th></tr></thead><tbody>${rows.map(r =>
      `<tr><td>${r.n}</td><td>${r.kind}</td><td>${esc(r.place)}</td><td class="r">${r.lat.toFixed(3)}, ${r.lng.toFixed(3)}</td><td>${r.what}</td><td class="r">${r.gain == null ? "–" : big(r.gain)}</td><td><a href="${gmap(r.lat, r.lng)}" target="_blank" rel="noopener">Open</a></td></tr>`).join("")}</tbody></table>`
      : `<p>Everyone in this area is already within reach of a station, and installed points cover the estimated demand. Raise the target year or growth to test future need.</p>`;
  }
  function siteRows() {
    return [["rank", "action", "near", "lat", "lng", "equipment", "people_newly_within_reach", "google_maps"]]
      .concat(siteCache.map(r => [r.n, r.kind, r.place, r.lat.toFixed(5), r.lng.toFixed(5), r.what, r.gain == null ? "" : Math.round(r.gain), gmap(r.lat, r.lng)]));
  }
  function planSummary() {
    const { scope, p, est, acc } = lastPlan;
    const L_ = [`# VahanVerse charger plan: ${M.scopeName(VV, scope)}, ${p.year}`, "", `Generated ${new Date().toISOString().slice(0, 10)} from VahanVerse (data built ${VV.meta.built}).`, ""];
    if (!est.noEV) L_.push(
      `- EVs registered 2025 (modelled from VAHAN): ${fmt(est.base.ev2025)}`,
      `- EVs on the road by ${p.year}: ${fmt(est.fleetY)} (registrations growing ${pct(p.g)} a year)`,
      `- Public charging demand: ${fmt(est.kwhDay)} kWh/day`,
      `- Charge points needed: ${fmt(est.needAC)} AC, ${fmt(est.needDC)} DC`,
      `- Installed today: ${fmt(est.base.haveAC)} AC, ${fmt(est.base.haveDC)} DC at ${fmt(est.base.stations)} stations`,
      `- To add: ${fmt(est.gapAC)} AC, ${fmt(est.gapDC)} DC (sensitivity range ${fmt(Math.max(0, est.band[0] - est.base.haveAC - est.base.haveDC))} to ${fmt(Math.max(0, est.band[1] - est.base.haveAC - est.base.haveDC))} points)`,
      `- Indicative cost: Rs ${fmt(est.capexCr, 1)} crore; evening peak load ${fmt(est.peakMW, 1)} MW`);
    L_.push(`- Access today: ${pct(acc.before)} of people within ${acc.reach} km of a station; ${acc.sitesToTarget ?? "400+"} new locations reach ${pct(p.cov)}`, "",
      "## Assumptions", "", "| Segment | Share | km/day | kWh/km | Public share | DC share |", "|---|---|---|---|---|---|",
      ...segs.map(s => `| ${s.label} | ${pct(s.mix)} | ${s.km} | ${s.kwh} | ${pct(s.pub)} | ${pct(s.dc)} |`), "",
      `AC point ${M.DEFAULTS.acKW} kW used ${p.hAC} h/day; DC point ${M.DEFAULTS.dcKW} kW used ${p.hDC} h/day. Fleet in 2025 = ${VV.meta.assumptions.fleet_to_2025_reg_ratio} x 2025 registrations.`, "",
      "## Sites", "", "| # | Action | Near | Lat | Lng | Equipment | Map |", "|---|---|---|---|---|---|---|",
      ...siteCache.map(r => `| ${r.n} | ${r.kind} | ${r.place} | ${r.lat.toFixed(4)} | ${r.lng.toFixed(4)} | ${r.what} | [Google Maps](${gmap(r.lat, r.lng)}) |`));
    return L_.join("\n");
  }

  // ------------------------------------------------------------ CORRIDORS
  let cmap, cLayer, curCorr = null;
  function initCorr() {
    const sorted = VV.corridors.slice().sort((a, b) => b.gap20_km / b.len_km - a.gap20_km / a.len_km);
    $("#clist").innerHTML = sorted.map(c => `<button data-c="${c.id}" aria-pressed="false"><span class="nh">${esc(c.nh)}</span><b>${esc(c.name)}</b>
      <small>${fmt(c.len_km)} km · ${fmt(c.stations)} stations · <b style="font-family:var(--body);font-size:12px;color:var(--g5)">${pct(c.gap20_km / c.len_km)} of route in gaps over 20 km</b></small></button>`).join("");
    $$("#clist button").forEach(b => b.addEventListener("click", () => selectCorridor(b.dataset.c)));
    cmap = L.map("corrmap", { preferCanvas: true, attributionControl: false }).setView([22, 80], 5);
    L.geoJSON(VV.geo.outline, { style: { color: "#AAB4AF", weight: 1, fillColor: "#fff", fillOpacity: 1 } }).addTo(cmap);
    L.geoJSON(VV.geo.states, { style: { color: "#D3DAD6", weight: 0.8, fill: false }, interactive: false }).addTo(cmap);
    cLayer = L.layerGroup().addTo(cmap);
    selectCorridor(curCorr || sorted[0].id);
  }
  function selectCorridor(id) {
    curCorr = id;
    if (!inited.corr) return;
    const c = VV.corridors.find(x => x.id === id);
    $$("#clist button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.c === id)));
    const cs = M.corridorSites(VV, c);
    $("#c-title").innerHTML = `<span class="nh" style="background:var(--mile);font-size:15px;padding:0 6px;border-radius:3px;margin-right:6px">${esc(c.nh)}</span>${esc(c.name)}`;
    const wp = c.wp, mid = wp.slice(1, -1), step = Math.max(1, Math.ceil(mid.length / 8));
    const route = `https://www.google.com/maps/dir/?api=1&origin=${wp[0].join(",")}&destination=${wp[wp.length - 1].join(",")}&travelmode=driving` +
      (mid.length ? `&waypoints=${mid.filter((_, i) => i % step === 0).slice(0, 8).map(p => p.join(",")).join("%7C")}` : "");
    $("#c-sub").innerHTML = `${fmt(c.len_km)} km. Stations within ${VV.meta.assumptions.corridor_buffer_km} km of the route count as serving it. <a href="${route}" target="_blank" rel="noopener">Drive this route in Google Maps</a>`;
    $("#c-kpi").innerHTML = [
      [fmt(c.stations), "stations along the route", `${fmt(c.fast)} with DC at 50 kW+`],
      [fmt(c.gaps20.length), "stretches over 20 km with no station", `${fmt(c.gap20_km)} km in total`],
      [fmt(c.gaps100.length), "stretches over 100 km without fast charging", `${fmt(c.gap100_km)} km in total`],
      [fmt(c.need_sites_20 + c.need_fast_100), "sites to meet the MoP 2024 norm", `${fmt(c.need_sites_20)} regular + ${fmt(c.need_fast_100)} fast, both sides of the road`],
    ].map(([v, l, s], i) => `<div class="card kpi${i === 3 ? " sign" : ""}"><div class="v num">${v}</div><div class="l">${l}</div><div class="s">${s}</div></div>`).join("");
    // strip chart
    const el = $("#c-strip"), W = el.clientWidth || 800, H = 150, top = 10, bot = 34, left = 34, right = 10;
    const nb = c.bins.length, bw = (W - left - right) / nb, maxv = Math.max(4, ...c.bins);
    const y = v => top + (H - top - bot) * (1 - Math.sqrt(v / maxv));
    const xk = km => left + (W - left - right) * km / c.len_km;
    let s = `<svg class="strip" viewBox="0 0 ${W} ${H}" role="img" aria-label="Stations per 20 km along ${esc(c.name)}">`;
    for (const t of [0, 1, 5, 20, 50, 100].filter(t => t <= maxv)) s += `<line x1="${left}" x2="${W - right}" y1="${y(t)}" y2="${y(t)}" stroke="#E6EBE8"/><text x="${left - 5}" y="${y(t) + 4}" font-size="10.5" fill="#77827C" text-anchor="end">${t}</text>`;
    c.gaps20.forEach(([a, b]) => s += `<rect x="${xk(a)}" y="${H - bot + 4}" width="${Math.max(2, xk(b) - xk(a))}" height="8" fill="#93330F" rx="1" data-tip="No station from km ${fmt(a)} to km ${fmt(b)}: ${fmt(b - a)} km"/>`);
    c.bins.forEach((v, i) => {
      const x0 = left + i * bw;
      const tipT = `km ${i * 20}–${(i + 1) * 20}: ${v} station${v === 1 ? "" : "s"}, ${c.fbins[i]} fast`;
      s += `<g data-tip="${esc(tipT)}"><rect x="${x0}" y="${top}" width="${bw}" height="${H - top - bot}" fill="transparent"/>`;
      if (v) s += `<rect x="${x0 + 1}" y="${y(v)}" width="${Math.max(1, bw - 2)}" height="${H - bot - y(v)}" rx="1.5" fill="${CAT.dc}"/>`;
      if (c.fbins[i]) s += `<rect x="${x0 + 1}" y="${y(c.fbins[i])}" width="${Math.max(1, bw - 2)}" height="${H - bot - y(c.fbins[i])}" rx="1.5" fill="${CAT.fast}"/>`;
      s += `</g>`;
    });
    const ends = c.name.split(" – ");
    s += `<text x="${left}" y="${H - 6}" font-size="11.5" fill="#16221C">${esc(ends[0])} · km 0</text><text x="${W - right}" y="${H - 6}" font-size="11.5" fill="#16221C" text-anchor="end">${esc(ends[ends.length - 1].replace(/\s*\(.*\)/, ""))} · km ${fmt(c.len_km)}</text>`;
    for (let k = 200; k < c.len_km - 140; k += 200) s += `<text x="${xk(k)}" y="${H - 6}" font-size="10.5" fill="#77827C" text-anchor="middle">${k}</text>`;
    el.innerHTML = s + `</svg><div style="display:flex;gap:14px;font-size:12px;color:var(--ink-2);margin-top:4px;flex-wrap:wrap"><span><i class="dot" style="background:${CAT.dc};border-radius:2px"></i> stations per 20 km (square-root scale)</span><span><i class="dot" style="background:${CAT.fast};border-radius:2px"></i> of which 50 kW+</span><span><i class="dot" style="background:#93330F;border-radius:2px"></i> stretch over 20 km with no station</span></div>`;
    // map
    cLayer.clearLayers();
    const line = L.polyline(c.line, { color: "#16221C", weight: 5 }).addTo(cLayer);
    L.polyline(c.line, { color: "#F2B90C", weight: 2.5 }).addTo(cLayer);
    c.gaps20.forEach(([a, b]) => {
      const pts = []; for (let k = a; k <= b; k += 4) pts.push(cs.at(k)); pts.push(cs.at(b));
      const mp = cs.at((a + b) / 2);
      L.polyline(pts, { color: "#CF5A26", weight: 9, opacity: 0.55 }).bindTooltip(`${fmt(b - a)} km with no station`, { className: "vv-tip", sticky: true })
        .bindPopup(`<b>${fmt(b - a)} km with no station</b><br>km ${fmt(a)} to km ${fmt(b)}<br>${gmLinks(mp[0], mp[1])}`).addTo(cLayer);
    });
    const lb = line.getBounds().pad(0.05);
    for (let i = 0; i < C.lat.length; i++) {
      if (!(C.f[i] & 2) || !lb.contains([C.lat[i], C.lng[i]])) continue;
      let dmin = 1e9; for (let k = 0; k < c.line.length; k += 2) dmin = Math.min(dmin, M.hav(C.lat[i], C.lng[i], c.line[k][0], c.line[k][1]));
      if (dmin <= 8) L.circleMarker([C.lat[i], C.lng[i]], { radius: 4, color: "#fff", weight: 1, fillColor: CAT.fast, fillOpacity: 1 }).bindTooltip(`${esc(C.name[i])}<br>${C.kw[i] ? fmt(C.kw[i]) + " kW" : ""}`, { className: "vv-tip" })
        .bindPopup(`<b>${esc(C.name[i])}</b><br>${esc(C.ops[C.op[i]])}${C.kw[i] ? " · " + fmt(C.kw[i]) + " kW" : ""}<br>${gmLinks(C.lat[i], C.lng[i])}`).addTo(cLayer);
    }
    cs.sites.forEach(sv => L.circleMarker(sv.pos, { radius: sv.kind === "fast" ? 7 : 5, color: "#16221C", weight: 1.5, fillColor: "#F2B90C", fillOpacity: 1 })
      .bindTooltip(`Proposed ${sv.kind === "fast" ? "fast-charging hub (2 × 250 kW for trucks and buses)" : "station"} at km ${fmt(sv.km)}`, { className: "vv-tip" })
      .bindPopup(`<b>Proposed ${sv.kind === "fast" ? "fast-charging hub" : "station"}</b><br>km ${fmt(sv.km)}<br>${gmLinks(sv.pos[0], sv.pos[1])}`).addTo(cLayer));
    setTimeout(() => { cmap.invalidateSize(); cmap.fitBounds(line.getBounds(), { padding: [20, 20] }); }, 0);
  }

  // ------------------------------------------------------------ METHOD
  function initMethod() {
    const A = VV.meta.assumptions;
    const kindTag = k => k === "real" ? '<span class="tag real">real</span>' : k === "modelled" ? '<span class="tag model">modelled</span>' : '<span class="tag approx">approximate</span>';
    $("#method").innerHTML = `
      <h1 style="font-family:var(--display);font-size:40px;margin:0 0 6px">Method and data</h1>
      <p>How every number on this platform is made, where it comes from, and what it cannot yet claim. The same text, with more detail, is in <code>docs/METHODOLOGY.md</code>.</p>

      <h2>1. Joining the layers</h2>
      <ol>
        <li><b>Stations.</b> ${fmt(T.stations_raw_rows)} public stations from a merged, deduplicated open dataset (12 sources, ${fmt(T.multi_source)} confirmed by two or more). Each is placed in a district by point-in-polygon against ${fmt(T.districts)} district boundaries; ${fmt(T.stations_raw_rows - T.stations_open)} fell more than 5 km outside India's land boundary and were dropped.</li>
        <li><b>People.</b> District population for 2025 and 2030 from Census 2011 plus MoHFW projections, overlaid by area onto the district boundaries, then calibrated so each state matches Census 2011 × its projected growth. India total: ${big(T.pop2025)}.</li>
        <li><b>EVs.</b> VAHAN 2025 registrations by state (${big(T.ev2025)} EVs). Split across a state's districts in proportion to population × (1 + ${A.urban_weight_k} × urban share), because EV adoption is concentrated in towns. <span class="tag model">modelled</span> until RTO-level VAHAN data replaces it (the pipeline accepts it as a drop-in file).</li>
        <li><b>Grid.</b> India is tiled into ${fmt(T.hexes)} H3 hexagons of about 252 km² (resolution ${A.hex_res}). Each cell carries people and the distance to the nearest station and nearest DC station. Cities use 0.74 km² cells (resolution ${A.city_hex_res}), close to the Ministry of Power's 1 km × 1 km urban grid.</li>
      </ol>

      <h2>2. The charging gap score</h2>
      <div class="formula">Gap score = 100 × Σ wᵢ · rankᵢ  ÷  Σ wᵢ</div>
      <p>rankᵢ is the district's percentile on indicator i across all districts, oriented so 1 is worst. Using ranks rather than raw values stops one extreme district from flattening the scale. The score is relative: it says which districts are worse served than others, not whether any district meets a fixed norm. Districts with no VAHAN figure are scored on the four access indicators only.</p>
      <table class="t" style="max-width:640px"><thead><tr><th>Indicator</th><th class="r">Weight</th><th>Why</th></tr></thead><tbody>
        ${VV.meta.indicators.map(i => `<tr><td>${esc(i.label)}</td><td class="r">${fmt(i.w * 100)}%</td><td>${{ ev_per_station: "Pressure on existing stations", pop_unserved_share: "Physical access, rural reach", st_per_lakh: "Provision relative to people", st_per_1000km2: "Spatial density, highway and rural cover", dc_share: "Ability to serve cars, buses and trucks" }[i.key]}</td></tr>`).join("")}
      </tbody></table>
      <p>Weights are editable on the Dashboard. Districts that stay in the top 20 under any weighting are the robust priorities.</p>

      <h2>3. How many charge points</h2>
      <div class="formula">Fleet(Y) = ${A.fleet_to_2025_reg_ratio} × Reg₂₀₂₅ + Σₜ₌₂₀₂₆…Y Reg₂₀₂₅ × (1 + g)^(t−2025)</div>
      <p>The ${A.fleet_to_2025_reg_ratio}× ratio of fleet to annual registrations is calibrated on VAHAN: Uttar Pradesh had about 17.7 lakh registered EVs in August 2026 against 4.05 lakh registered in 2025 (4.4×), Maharashtra 11.3 lakh against 2.66 lakh (4.2×).</p>
      <div class="formula">Public kWh/day = Σ segments Fleet × mix × km/day × kWh/km × public share</div>
      <div class="formula">AC points = AC kWh ÷ (7.4 kW × hours used) &nbsp;·&nbsp; DC points = DC kWh ÷ (50 kW × hours used)</div>
      <table class="t"><thead><tr><th>Segment</th><th class="r">Share of 2025 EVs</th><th class="r">km/day</th><th class="r">kWh/km</th><th class="r">Public share</th><th class="r">DC share</th></tr></thead><tbody>
        ${M.SEGMENTS.map(s => `<tr><td>${s.label}</td><td class="r">${pct(s.mix)}</td><td class="r">${s.km}</td><td class="r">${s.kwh}</td><td class="r">${pct(s.pub)}</td><td class="r">${pct(s.dc)}</td></tr>`).join("")}
      </tbody></table>
      <p>Segment shares follow VAHAN 2025 (electric two-wheelers about 57% and three-wheelers about 35% of EV registrations). The other values are planning assumptions, editable in the planner. The result is shown with a range: growth ±5 points and public-charging share ±20%.</p>

      <h2>4. Where to put them</h2>
      <p><b>Access-led.</b> A greedy maximum-coverage model. Each candidate cell is scored by the people it would newly bring within reach (${A.access_km_rural} km nationally, ${A.city_access_km} km in cities), the best is chosen, and the scores are updated. The planner reports how many new locations it takes to reach the access target. Greedy selection is guaranteed to reach at least 63% of the optimal coverage for the same number of sites, and in practice is close to optimal.</p>
      <p><b>Demand-led.</b> Each district's EVs are spread over its cells half by population and half by where stations already stand (operators build where EVs are, so existing stations reveal demand that a flat population grid misses). The required points follow that demand, minus what each cell already has, rounded by largest remainder.</p>
      <p>Both are reported, not averaged. Where access sites dominate, the first points should go to new locations; where demand dominates, to existing clusters.</p>

      <h2>5. Highway corridors</h2>
      <p>Ten national corridors are drawn through their NH waypoint cities, with length scaled by ${A.corridor_route_factor} to match road distance. A station within ${A.corridor_buffer_km} km of the line serves it. Gaps are checked against the Ministry of Power's 2024 guidelines: a station every ${A.corridor_spacing_km} km, and fast charging every ${A.corridor_fast_spacing_km} km for long-range and heavy EVs. Proposed sites are spaced evenly inside each gap.</p>

      <h2>6. Checks</h2>
      <ul>
        <li>Geolocated stations (${fmt(T.stations_open)}) against the official Ministry of Power count (${fmt(T.pcs_official)}) are compared state by state on the Dashboard. In 16 of 24 states open data finds more stations than the official count; Karnataka and Delhi are the clearest exceptions, with official counts roughly double what open sources list.</li>
        <li>India's 2025 population after calibration is ${big(T.pop2025)}, in line with the MoHFW projection.</li>
        <li>An automated test (<code>tests/model.test.js</code>) checks that the estimate grows with the fleet, the range brackets the estimate, greedy gains never rise, the in-browser score reproduces the pipeline score, and corridor proposals match the per-side need.</li>
      </ul>

      <h2>7. What it cannot yet claim</h2>
      <ul>
        <li>District EV counts are modelled from state totals. RTO-level VAHAN data would replace them directly.</li>
        <li>Station power and gun counts are published for about ${pct(T.with_points / T.stations_open)} of stations; where missing, a station counts as one point.</li>
        <li>City population keeps the district-density total but is spread with a standard density gradient falling away from the centre (Clark model). A 100 m population grid would sharpen city plans.</li>
        <li>Corridors follow waypoint lines, not the exact road geometry. Distances carry about ±8% error.</li>
        <li>Grid capacity is not yet a constraint; peak load is reported so DISCOMs can check it. Private and home charging are out of scope.</li>
      </ul>

      <h2>Sources</h2>
      <table class="t"><thead><tr><th>Layer</th><th>Source</th><th>Type</th><th>Licence</th></tr></thead><tbody>
        ${VV.meta.sources.map(s => `<tr><td>${esc(s.layer)}</td><td>${esc(s.source)}</td><td>${kindTag(s.kind)}</td><td>${esc(s.licence)}</td></tr>`).join("")}
      </tbody></table>
      <h3>Station sources inside the merged dataset</h3>
      <p>${VV.meta.charger_sources.map(([n, c]) => `${esc(n)} (${fmt(c)})`).join(", ")}. Counts overlap: one site can be listed by several sources.</p>
      <p class="note">Disclosure, as the competition rules require: open-source libraries Leaflet (BSD-2), h3-js (Apache-2.0), Shapely, SciPy and NumPy; fonts Barlow Condensed and Public Sans (OFL). AI-assisted coding tools were used during development; all data, formulas and results are documented here and reproducible from <code>pipeline/build_data.py</code>.</p>`;
  }

  // ------------------------------------------------------------ boot
  show(location.hash.slice(1).split("/")[0] || "map");
})();
