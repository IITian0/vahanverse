# VahanVerse — Analytical methodology

Challenge 1: EV Infra Map India · Techfest 2026-27, IIT Bombay

This document explains how VahanVerse integrates the data layers, assesses charging gaps, and estimates future charging requirements. Every formula here is implemented in `pipeline/build_data.py` (data) and `web/model.js` (estimation and siting), and every assumption is editable in the platform.

---

## 1. Users and decisions

| User | Decision the platform supports |
|---|---|
| MHI / PM E-DRIVE scheme team | Which states and districts to prioritise for subsidised public charging |
| ICAT | Benchmarking coverage against the MoP 2024 norms; technology mix (AC/DC) |
| State transport and energy departments, DISCOMs | How many points, where, and the grid load they add |
| Urban local bodies | Where inside a city the 1 km × 1 km norm is not met |
| NHAI / highway authorities | Which corridor stretches break the 20 km and 100 km rules |

## 2. Data layers and integration

| Layer | Source | Status | How it is joined |
|---|---|---|---|
| EV registrations 2025, by state | VAHAN (MoRTH) | real | State name key |
| Official public charging stations, Dec 2025, by state | Ministry of Power / BEE | real | State name key; used for reconciliation |
| Public charging stations, geolocated (30,601) | 12 sources merged and deduplicated: Kia/Numocity, MG eHUB, ChargeZone, Ather Grid, Bolt.Earth, chargeMOD (incl. KSEB), OpenChargeMap, OpenStreetMap, Electriva, BESCOM EV Mithra, MeeTicket, Relux | real | Point-in-polygon to district |
| District boundaries (726 after cleaning) | Census 2011 district polygons, updated for new districts | real | Base geometry |
| District population 2025, 2030 | Census 2011 + MoHFW projections | modelled | Area-weighted overlay, calibrated to state totals |
| Urban share | Census 2011 PCA (data.gov.in, GODL) | real | Census district code, then name |
| Highway corridors (10) | NH waypoint cities | approximate | Polyline with 5 km service buffer |
| Policy benchmarks | MoP Guidelines for EV Charging Infrastructure 2024 | real | Thresholds |

### 2.1 Stations: from 55,331 listings to 30,594 sites

The station layer starts from 55,331 raw listings across 12 networks. Spatial deduplication (sites within 75 m, or within 150 m with matching name or operator, are one site) collapses them to 30,601 unique stations. 15,168 of them are listed by two or more independent sources, which is our confidence signal. VahanVerse then:

- assigns every station to a district by point-in-polygon (it does not trust the source's district text);
- drops 7 points more than 5 km outside India's land boundary;
- classifies each station as **AC only**, **DC under 50 kW** or **DC 50 kW and above**, from published power and gun counts.

Power and gun counts are published for 79% of stations. Where missing, a station counts as one charge point.

### 2.2 Population

The projection layer has holes (58 districts, including Hyderabad, carry no figure). VahanVerse fills them in order: Census 2011 district population × the state's projected growth; then the state's mean density. Each state is then rescaled so its total equals Census 2011 × projected growth 2011→2025. India's 2025 total comes to **141.3 crore**, in line with the MoHFW projection. Two districts inside India's official boundary but outside Indian administrative data (Muzaffarabad, Mirpur) are kept on the map with no population, EVs or rank.

### 2.3 EVs by district (modelled)

VAHAN publishes registrations by RTO; the open data we could use is by state. Until RTO data is mapped to districts, each state's 2025 total is split across its districts:

> EV_district = EV_state × w_d ÷ Σ w,  with  w_d = population_d × (1 + 2 × urban share_d)

The urban weight reflects that EV adoption concentrates in towns. The pipeline accepts a `vahan_district_2025.csv` file; any district it contains switches from modelled to real.

### 2.4 One grid

India is tiled into **12,686 H3 hexagons** (resolution 5, ~252 km²). Each cell carries its population (district density × cell area, rescaled to the district total), its station count, and the straight-line distance from its centre to the nearest station and the nearest DC station. Cities use resolution 8 (~0.74 km² per cell), close to the MoP 1 km × 1 km urban grid.

## 3. Gap assessment

### 3.1 Indicators

| # | Indicator | Weight | Direction |
|---|---|---|---|
| 1 | EVs registered (2025) per public station | 0.30 | higher is worse |
| 2 | Share of people more than 10 km from any public station | 0.25 | higher is worse |
| 3 | Public stations per lakh people | 0.20 | lower is worse |
| 4 | Public stations per 1,000 km² | 0.15 | lower is worse |
| 5 | Share of stations with DC charging | 0.10 | lower is worse |

### 3.2 Score

> Gap score = 100 × Σ wᵢ · rᵢ ÷ Σ wᵢ

rᵢ is the district's percentile rank on indicator i (0 = best in India, 1 = worst). Ranks make indicators with very different units comparable and stop a single outlier from compressing everyone else. The score is **relative**: it orders districts, it does not certify compliance. Districts in states without a VAHAN figure are scored on indicators 2–5 only. Bands: 0–20 well served, 20–40 adequate, 40–60 watch, 60–80 underserved, 80–100 critical.

State scores are the population-weighted mean of their districts.

**Robustness.** Weights are editable on the Dashboard; the platform reports how many of the top 20 districts change. Districts that stay in the top 20 under any reasonable weighting are the robust priorities.

**Change from Round 1.** The Round 1 index had six indicators including a utilisation proxy, grid readiness and chargers per 100 km of road. Those need data we could not obtain openly at district level (operator utilisation logs, substation headroom, a complete road network). Rather than fill them with invented numbers, we dropped them and added DC share and spatial density, both computed from real data. They return in the roadmap when the data does.

## 4. Requirement estimation

### 4.1 Fleet

> Fleet(Y) = k × Reg₂₀₂₅ + Σ_{t=2026}^{Y} Reg₂₀₂₅ × (1 + g)^{t−2025}

- **k = 4.2**, the ratio of registered fleet to 2025 registrations, calibrated on VAHAN: Uttar Pradesh 17.7 lakh registered EVs (Aug 2026) vs 4.05 lakh registered in 2025 (4.4×); Maharashtra 11.3 lakh vs 2.66 lakh (4.2×).
- **g** = annual growth of registrations, default 20%, slider 0–50%.
- Scrappage is ignored: the fleet is young.

### 4.2 Energy

> Public kWh/day = Σ_segments Fleet × mix × km/day × kWh/km × public share

| Segment | Share of EVs | km/day | kWh/km | Public share | DC share of public energy |
|---|---|---|---|---|---|
| Two-wheelers | 57% | 30 | 0.035 | 10% | 10% |
| Three-wheelers | 35% | 80 | 0.060 | 25% | 10% |
| Cars | 7% | 35 | 0.140 | 25% | 60% |
| Buses & goods | 1% | 150 | 0.500 | 30% | 90% |

Segment shares follow VAHAN 2025 (e-2W ~57%, e-3W ~35% of EV registrations). The other values are planning assumptions and are editable.

### 4.3 Charge points

> AC points = AC kWh ÷ (7.4 kW × h_AC)    DC points = DC kWh ÷ (50 kW × h_DC)

Defaults h_AC = 5 h/day (21% utilisation) and h_DC = 4 h/day (17%), typical of viable public sites. Installed points are counted from the station layer (a DC station contributes one DC gun, its other guns count as AC). **To add = max(0, needed − installed)**, separately for AC and DC.

### 4.4 What else is reported

- **Range**: growth ±5 points and public-charging share ±20%, a sensitivity band around every estimate.
- **Indicative cost**: ₹1.2 lakh per AC point, ₹18 lakh per DC point, installed.
- **Peak load**: new installed power × 0.35 coincidence, so DISCOMs can check headroom.

### 4.5 Worked example: Lucknow district, 2030

13,650 EVs registered in 2025 (modelled) → 1.79 lakh on the road by 2030 → 1.42 lakh kWh/day of public charging → 2,368 AC + 271 DC points needed → 201 AC + 82 DC installed → **add 2,167 AC and 189 DC** (range 1,639–3,203 points), about ₹60 crore and 8.9 MW at peak.

### 4.6 India, 2030

3.7 lakh AC + 32,000 DC points to add on a fleet of ~3.1 crore EVs; range 3.3–6.0 lakh points; ~₹10,200 crore; ~1.5 GW at peak. Three-wheelers drive over half of public energy demand.

## 5. Recommendation: where to put them

Two questions, answered separately and never averaged together.

**Access-led (where are people too far from any charger?).** A greedy maximum-coverage model over the grid. Each candidate cell is scored by the people it would newly bring within reach (10 km nationally; 1 km in cities, the MoP urban norm). The best cell is taken, scores are updated, repeat. Greedy selection is provably within 63% of the optimum for the same number of sites (the bound for submodular coverage) and is near-optimal in practice. Output: the number of new locations to reach a target share of people (default 90%), and each site's coordinates, nearest town and people reached.

**Demand-led (where do existing sites need more guns?).** Each district's EVs are spread over its cells half by population and half by where stations already stand; operators build where EVs are, so existing stations reveal demand that a flat population grid misses. Required points follow that demand, minus what is installed, rounded by largest remainder so the totals match exactly.

The planner states which constraint binds. Where access dominates (rural districts, Bihar, the North East), the first points go to new locations. Where demand dominates (metros), they go to existing clusters.

## 6. Highway corridors

Ten corridors (Delhi–Mumbai, Delhi–Kolkata, Mumbai–Bengaluru–Chennai, Chennai–Kolkata, Delhi–Amritsar, Bengaluru–Hyderabad–Nagpur, Mumbai–Nagpur Samruddhi, Bengaluru–Kochi, Delhi–Agra–Lucknow expressways, Kolkata–Siliguri–Guwahati) are drawn through their waypoint cities, with length × 1.08 to match road distance. A station within 5 km of the line serves the corridor. Stations are projected onto the line by chainage, and:

- every stretch longer than **20 km** with no station is a gap (MoP 2024: a station every 20 km on both sides);
- every stretch longer than **100 km** without DC at 50 kW+ is a fast-charging gap (MoP 2024: long-range and heavy EVs);
- sites needed = Σ(⌈gap ÷ spacing⌉ − 1) × 2 sides; proposed sites are spaced evenly inside each gap.

Worst performer: **Kolkata–Siliguri–Guwahati**, 903 km, 61% of the route in gaps over 20 km and only 10 fast chargers; 44 regular and 14 fast sites needed to meet the norm.

## 7. Validation

| Check | Result |
|---|---|
| Geolocated vs official station count | 30,594 vs 28,725 nationally. Of the 24 states with both figures, 16 have more stations in open data than in the official count. Eight have fewer, led by Karnataka (official 6,096 vs 2,834 geolocated) and Delhi (1,957 vs 1,059), where official counts may include guns or captive sites. Shown state by state on the Dashboard. |
| Population after calibration | 141.3 crore for 2025, consistent with MoHFW |
| VAHAN state totals | Match published 2025 figures (UP > 4 lakh, Maharashtra 2.66 lakh, Karnataka 2.04 lakh) |
| Model tests (`tests/model.test.js`) | Fleet grows with time; range brackets estimate; zero growth needs fewer points; greedy gains never increase; coverage never falls; browser score reproduces pipeline score (max diff 0.05); corridor proposals equal the per-side need |
| City coverage vs MoP 1 km grid | Thiruvananthapuram 73%, Bengaluru 68%, Chennai 66% of area within 1 km of a station; Patna and Ranchi 17% |

## 8. Limitations

- District EVs are modelled from state totals. RTO-level VAHAN data replaces them via a drop-in file.
- Distances are straight-line from cell centres, not along roads.
- City population keeps the district-density total but is spread with a Clark density gradient (density ∝ e^(−r/r₀), r₀ = radius/3) from the city centre; a 100 m population grid (e.g. GHS-POP, WorldPop) would sharpen city plans.
- Corridor geometry is approximate (±8% in length).
- Grid capacity is reported (peak MW), not yet a constraint.
- Private, home and fleet-depot charging, and battery swapping, are out of scope.
- 12 states and UTs have no published 2025 VAHAN figure (Telangana's comes from state transport data); they are scored on access only.

## 9. Tools

Python (Shapely, H3, SciPy, NumPy) for the pipeline; Leaflet and h3-js in the browser; no proprietary data or services. AI-assisted coding tools were used during development, as the competition rules require us to disclose. All data and results are reproducible from the pipeline.
