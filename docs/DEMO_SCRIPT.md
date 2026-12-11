# Round 2 live demo — run-sheet

Target: 8 minutes of demo, then jury Q&A. Laptop runs fully offline: `python3 -m http.server 8000` in the repo root, open `http://localhost:8000/app.html`. Have `index.html` open in a second tab. Browser zoom 100%, window full screen (F11).

**Before going on stage:** load every tab once (Map, Dashboard, Plan, Highways, Method) so nothing is computed live for the first time. Reset weights on the Dashboard. Planner on *District → Uttar Pradesh → Lucknow → 2030*.

---

## 0:00 — The problem (project page, 30 s)

> "India has 23.5 lakh new EVs a year on VAHAN and chargers listed across a dozen apps. Nobody can answer a simple question: is charging keeping up with EVs, district by district? VahanVerse answers it."

Click **Open the live platform**.

## 0:30 — One map (Map tab, 2 min) · *Data quality & integration*

1. "Every dot is a real public station: **30,594**, merged from 12 networks and deduplicated from 55,000 listings. Half are confirmed by two or more sources." Point at the three colours: AC, DC, 50 kW+.
2. "Every district is coloured by a **gap score**." Hover a dark district in Odisha or the North East.
3. Type **Patna** in the search. Read the panel: score, people, stations, the indicator bars. "Every bar is a published indicator. Nothing is a black box."
4. Switch **Colour areas by → People more than 10 km from a station**. "45 crore Indians are more than 10 km from any public charger."
5. Tick **Access grid**. "This is the 252 km² grid every layer sits on. Red is more than 40 km from a charger."
6. Untick, tick **Highway corridors**.

## 2:30 — Decide (Dashboard, 1.5 min) · *Relevance & practical usability*

1. KPI row: 78 EVs per station nationally; 31 districts with no station.
2. **Two counts of the same chargers**: "The official count and what we can actually geolocate disagree. Karnataka's official figure is twice what any app lists; in 16 states open data finds more. This is the fragmentation the challenge describes, measured."
3. **Weights**: drag *EVs per station* to 0. "The jury can change our weights. The note tells you how many of the top 20 moved. Districts that survive every weighting are where MHI should act first."
4. Reset weights.

## 4:00 — Estimate and recommend (Plan chargers, 2 min) · *Technical & analytical robustness*

1. Lucknow 2030 is loaded. Read the flow left to right: "13,650 EVs registered in 2025, 1.8 lakh on the road by 2030, 1.4 lakh kWh a day of public charging, 2,639 points needed, 283 installed. Add 2,167 AC and 189 DC, about ₹60 crore, 9 MW at the evening peak. Range 1,639 to 3,203."
2. "In Lucknow **demand** is the binding constraint: people are within reach, stations are too few." Show the big circles on the city cluster.
3. Switch to **State → Bihar**. "In Bihar it flips: **access** binds. 84 new locations bring 90% of people within 10 km." Show the numbered yellow sites and the site list with coordinates. Click **Download sites (CSV)**: "ready for a field survey."
4. Switch to **City → Patna**: "Inside cities we check the Ministry of Power's 1 km grid. Only 17% of Patna's area, about a quarter of its people, is within 1 km of a charger today. 60 new locations get 90% of people there."
5. Open **Vehicle and charger assumptions**: "Every assumption is editable. Three-wheelers are over half of public demand."

## 6:00 — Highways (Highways tab, 1 min)

1. Top of the list: **Delhi–Agra–Lucknow** and **Kolkata–Siliguri–Guwahati**, 61% of route in gaps over 20 km.
2. Point at the strip chart: "Each bar is 20 km. The red marks are where a driver has nothing." On the map: red gaps, yellow proposed sites.
3. "Kolkata–Guwahati needs 44 more stations and 14 fast hubs to meet the 2024 norm."

## 7:00 — How it evolved from Round 1 (30 s)

| Round 1 roadmap | Round 2 prototype |
|---|---|
| Ingest, standardise, deduplicate charger lists | Done: 12 sources, 55,331 → 30,594 sites |
| Project everything onto an H3 grid | Done: 12,686 national cells, 0.74 km² city cells |
| Six-indicator Charging Adequacy Index | Five indicators, all from real data. Utilisation and grid readiness dropped until data exists, rather than invented |
| Demand ÷ (power × hours) estimate | Done, by vehicle segment, AC/DC split, with sensitivity range, cost and peak load |
| Map RTO registrations to geography | Drop-in file ready; district EVs modelled and labelled until RTO data is loaded |
| National map + planner dashboard | Done, plus highway corridor checks against MoP 2024 and site recommendations |

## 7:30 — Scale (Method tab, 30 s) · *Scalability & replicability*

"One Python script rebuilds the whole platform from open data in ten seconds. RTO-level VAHAN, the official PCS registry and DISCOM feeder data each plug in as one more input." Scroll to **What it cannot yet claim**: "and we tell you exactly what is modelled."

---

## Jury Q&A — likely questions

**Your district EV numbers are not from VAHAN.**
Correct, and labelled *modelled* in every view. VAHAN gives us state totals openly; we split them by population with an urban weight. The pipeline already accepts a district file: give us RTO data and those numbers become real without touching the model.

**Why is UP's 4 lakh EVs not making it the worst state?**
Most of UP's EVs are e-rickshaws, which charge largely at depots and homes. Our model gives three-wheelers a 25% public-charging share. And UP has 2,436 public stations; EVs per station is 166, high but below Assam or Bihar.

**Why ranks instead of raw values in the score?**
Indicators have different units and heavy tails (Chandigarh has a station every 2 km², Ladakh one per 17,000 km²). Ranks keep one outlier from flattening everyone else. The trade-off: the score is relative, so we never call a district "compliant" from it. Compliance is checked against fixed norms: 10 km access, 1 km urban grid, 20 km highway spacing.

**How do you know 4.2× fleet-to-registrations is right?**
It is calibrated on VAHAN fleet figures for UP (4.4×) and Maharashtra (4.2×). It only scales the 2025 starting fleet; the sensitivity range and the growth slider show how much the answer moves.

**Is greedy siting optimal?**
Not guaranteed optimal, but provably at least 63% of the best possible coverage for the same number of sites, and close to optimal in practice. The roadmap moves to a capacitated facility-location model that also sizes stations.

**What about grid capacity?**
We report the evening-peak load each plan adds (Lucknow 2030: 8.9 MW) so DISCOMs can check it. Using feeder headroom as a hard constraint is Phase 3 of the roadmap.

**Your station count is higher than the government's. Which is right?**
Neither alone. Open data finds more sites in 16 of 24 states; the official count is higher in 8, most in Karnataka and Delhi, likely because it counts guns or captive sites. The platform shows both, state by state, and that reconciliation is itself a deliverable for MHI.

**Is any of the data synthetic?**
No synthetic records. District EVs and population are modelled from real totals, corridors are approximate lines, and each is labelled. The station layer is real, ODbL-licensed, and attributed.

**Does it work without the internet?**
Yes. Everything, including fonts and map libraries, is bundled. Only the optional street basemap needs a connection.

**What did you build vs reuse?**
Reused: the open station dataset, boundaries, census and projections, Leaflet and H3. Built: the integration pipeline, district and grid joins, population calibration, gap score, estimation model, siting, corridor analysis and the whole platform.
