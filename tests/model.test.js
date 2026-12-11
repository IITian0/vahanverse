// Smoke test for web/model.js against the built data. Run: node tests/model.test.js
const fs = require("fs"), path = require("path"), vm = require("vm");
const root = path.join(__dirname, "..");
const ctx = { console };
ctx.window = ctx; ctx.self = ctx;
vm.createContext(ctx);
const h3path = [path.join(root, "web/vendor/h3-js.umd.js")];
vm.runInContext(fs.readFileSync(h3path[0], "utf8"), ctx);
for (const f of ["meta","states","districts","geo","chargers","hexes","corridors","cities"])
  vm.runInContext(fs.readFileSync(path.join(root, "web/data", f + ".js"), "utf8"), ctx);
vm.runInContext(fs.readFileSync(path.join(root, "web/model.js"), "utf8"), ctx);
const VV = ctx.window.VV, M = ctx.window.VVM;
if (!ctx.window.h3) throw new Error("h3 not loaded");
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };

const pune = VV.districts.find(d => d.name === "Pune");
const e = M.estimate(VV, { type: "district", id: pune.id }, { year: 2030 });
console.log("Pune 2030:", Math.round(e.fleetY), "EVs,", Math.round(e.kwhDay), "kWh/day, need", e.needAC, "AC", e.needDC, "DC; have", e.base.haveAC, e.base.haveDC, "band", e.band);
ok(e.fleetY > e.fleet2025, "fleet grows");
ok(e.band[0] <= e.needAC + e.needDC && e.band[1] >= e.needAC + e.needDC, "sensitivity band brackets the estimate");
const e0 = M.estimate(VV, { type: "district", id: pune.id }, { year: 2030, g: 0 });
ok(e0.needAC < e.needAC, "zero growth needs fewer points");

const s = M.siteAccess(VV, { type: "state", id: "Bihar" }, {});
console.log("Bihar access", s.before.toFixed(3), "->", s.after.toFixed(3), "sites", s.sites.length, "to target", s.sitesToTarget);
ok(s.after >= s.before, "siting never lowers coverage");
ok(s.sites.every((x, i, a) => i === 0 || a[i - 1].gain >= x.gain - 1e-6), "greedy gains are non-increasing");

const ci = VV.cities.findIndex(c => c.name === "Patna");
const sc = M.siteAccess(VV, { type: "city", id: ci }, {});
console.log("Patna 1 km coverage", sc.before.toFixed(3), "->", sc.after.toFixed(3), "sites to 90%", sc.sitesToTarget);
ok(sc.sitesToTarget > 0, "Patna needs sites to reach 90% at 1 km");
const ec = M.estimate(VV, { type: "city", id: ci }, {});
const cap = M.siteCapacity(VV, { type: "city", id: ci }, ec);
console.log("Patna capacity cells", cap.length, cap[0]);

const nat = VV.districts.filter(d => !d.na);
const w = Object.fromEntries(VV.meta.indicators.map(i => [i.key, i.w]));
const r = M.rescore(VV, w);
const maxDiff = Math.max(...nat.map(d => Math.abs((r[d.id] ?? 0) - (d.gap ?? 0))));
ok(maxDiff < 0.06, "rescore with published weights reproduces pipeline score (max diff " + maxDiff.toFixed(3) + ")");

const c = VV.corridors.find(c => c.id === "kolkata-guwahati");
const cs = M.corridorSites(VV, c);
console.log(c.name, c.len_km, "km; chainage end", cs.chainage[cs.chainage.length - 1].toFixed(0), "; proposed", cs.sites.length, "(need", c.need_sites_20 / 2 + c.need_fast_100 / 2, "per side)");
ok(Math.abs(cs.chainage[cs.chainage.length - 1] - c.len_km) / c.len_km < 0.03, "corridor chainage matches pipeline length");
ok(cs.sites.length === c.need_sites_20 / 2 + c.need_fast_100 / 2, "corridor sites match the per-side need");

// India total
let tot = 0; for (const st of VV.states) if (st.ev2025) tot += st.ev2025;
const ind = M.estimate(VV, { type: "all" }, {});
console.log("India 2030 need", ind.needAC, "AC +", ind.needDC, "DC; fleet", Math.round(ind.fleetY / 1e6) + "M");
console.log(fails ? fails + " FAILED" : "all passed");
process.exit(fails ? 1 : 0);
