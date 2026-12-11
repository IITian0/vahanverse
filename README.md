# VahanVerse

**A national platform for planning EV charging in India, built on VAHAN registrations and every public charger we could geolocate.**

Techfest 2026-27, IIT Bombay · EV Infra & Green Mobility AI Challenge · **Challenge 1: EV Infra Map India**
Team VahanVerse · Team ID TM-6A0329C5D68 · Bundelkhand University, Jhansi

---

## What it does

India's public chargers are listed across a dozen apps and networks. VAHAN knows where EVs are registered. Nobody has put the two on one map at district level. VahanVerse does, and then answers three planning questions:

1. **Where is charging short?** A gap score for all 726 districts, built from five published indicators, with weights a planner can change.
2. **How many chargers are needed, and where?** For any state, district or city and any year to 2032: demand in kWh/day, AC and DC charge points needed, what is installed, what to add, cost, peak load, and a ranked list of sites with coordinates.
3. **Are the highways covered?** Ten national corridors checked against the Ministry of Power's 2024 norm (a station every 20 km, fast charging every 100 km), with the exact gaps and proposed sites.

| | |
|---|---|
| Public stations geolocated | **30,594** (12 sources merged, 15,168 confirmed by two or more) |
| EVs registered in 2025 (VAHAN) | **23.5 lakh** across 24 states/UTs |
| EVs per public station, national | **78** |
| People more than 10 km from any public station | **45.3 crore** (32%) |
| Districts with no public station | **31** |
| Charge points to add by 2030 (India, default assumptions) | **3.7 lakh AC + 32,000 DC** (range 3.3–6.0 lakh points) |

## Screenshots

**National map.** All 726 districts coloured by gap score, with 30,594 public stations by charger type.

![National GIS map](docs/screenshots/map.png)

**District breakdown.** Click any district to see its score, indicators and why it ranks where it does.

![District breakdown](docs/screenshots/district.png)

**Decision dashboard.** KPIs, a priority list and a live weight editor for the gap score.

![Decision dashboard](docs/screenshots/dashboard.png)

**Charger planner.** Demand, AC/DC points needed, cost, peak load and proposed sites for any state, district or city.

![Charger planner](docs/screenshots/planner.png)

**Highway corridors.** Ten national corridors checked against the Ministry of Power's 20 km norm.

![Highway corridor analysis](docs/screenshots/corridors.png)

**Method & data.** Assumptions, sources and limits, inside the product.

![Method and data](docs/screenshots/method.png)

**Project page.**

![Project page](docs/screenshots/home.png)

## Open it

The platform is static HTML. No server, no build step, no internet needed for the demo.

```bash
# from the repo root
python3 -m http.server 8000
# then open http://localhost:8000/        (project page)
#           http://localhost:8000/app.html (platform)
```

Opening `app.html` directly from disk also works. The street basemap toggle is the only feature that needs internet.

| Page | What it shows |
|---|---|
| `index.html` | Project page from Round 1, now linking to the platform |
| `app.html#map` | National GIS map: districts or states coloured by gap score or any indicator, 30,594 stations by charger type, a 10 km access grid, highway corridors. Click any district for its breakdown. |
| `app.html#dash` | Decision dashboard: KPIs, priority list, live weight editor, state comparisons, official-vs-open reconciliation, operator and DC mix, CSV downloads |
| `app.html#plan` | Charger requirement estimator and site recommender for any state, district or 28 major cities |
| `app.html#corr` | Highway corridor gap analysis |
| `app.html#method` | Method, assumptions, sources and limits, inside the product |

## Rebuild the data

```bash
pip install shapely h3 scipy numpy
bash pipeline/fetch_sources.sh     # clones the four open source datasets
python3 pipeline/build_data.py     # ~10 s; writes web/data/*.js and data/district_gap_table.csv
node tests/model.test.js           # checks the model against the built data
```

To use real district-level VAHAN figures (RTO data mapped to districts), fill `data/raw/vahan_district_2025.TEMPLATE.csv`, save it as `data/raw/vahan_district_2025.csv` and rebuild. Matching districts switch from *modelled* to *VAHAN* everywhere in the platform.

## Repository layout

```
index.html                  project page (Round 1 concept, updated)
app.html                    the platform
web/
  app.js  app.css           interface
  model.js                  estimation, siting, scoring (pure functions, tested)
  data/*.js                 built data (generated, do not edit)
  vendor/                   Leaflet, h3-js, fonts (bundled for offline demo)
pipeline/
  fetch_sources.sh          pulls the open datasets
  build_data.py             the whole data pipeline
data/
  raw/state_vahan_2025.csv  VAHAN 2025 registrations + MoP official station counts, by state
  district_gap_table.csv    every district, every indicator, the gap score
tests/model.test.js         model checks
docs/
  METHODOLOGY.md            analytical methodology (deliverable)
  SCALABILITY_ROADMAP.md    path to a national planning platform (deliverable)
  DEMO_SCRIPT.md            live demo run-sheet and jury Q&A preparation
  DATA_SOURCES.md           every source, licence and attribution
```

## Data, honestly labelled

Every number in the platform is tagged **real** (read from a dataset), **modelled** (estimated by VahanVerse) or **approximate**. The main modelled layer is district EV counts, split from state VAHAN totals until RTO data is loaded. See [`docs/DATA_SOURCES.md`](docs/DATA_SOURCES.md) and the *Method & data* tab.

Charging station data © its contributors, from [reclaimchennai/india-ev-charging-dataset](https://github.com/reclaimchennai/india-ev-charging-dataset), licensed [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Derived station files in `web/data/` are shared under the same licence.
