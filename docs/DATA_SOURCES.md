# Data sources, licences and attribution

Every layer used by VahanVerse, whether it is real, modelled or approximate, and its licence. The competition rules require synthetic or modelled data to be identified: in the platform each figure carries a **real**, **modelled** or **approximate** tag.

| Layer | Source | Type | Licence / terms |
|---|---|---|---|
| EV registrations 2025, by state | VAHAN dashboard, Ministry of Road Transport & Highways; compiled by the team (`data/raw/state_vahan_2025.csv`) | real | Government data, public |
| Official public charging stations, Dec 2025, by state | Ministry of Power / Bureau of Energy Efficiency; compiled by the team | real | Government data, public |
| Public charging stations, geolocated (30,601 sites, compiled 1 Dec 2026) | [reclaimchennai/india-ev-charging-dataset](https://github.com/reclaimchennai/india-ev-charging-dataset): Kia/Numocity, MG eHUB, ChargeZone, Ather Grid, Bolt.Earth, chargeMOD (incl. KSEB), OpenChargeMap, OpenStreetMap, Electriva, BESCOM EV Mithra, MeeTicket, Relux Electric | real | ODbL 1.0. OpenChargeMap: CC BY-SA; OpenStreetMap: © OpenStreetMap contributors, ODbL |
| District boundaries | [udit-001/india-maps-data](https://github.com/udit-001/india-maps-data), Census 2011 district polygons with later districts | real | No licence stated in the repository; to be replaced by Survey of India boundaries for official use |
| District population 2011–2036 | [nandometzger/india_projected_census](https://github.com/nandometzger/india_projected_census): Census 2011, India Policy Insights, MoHFW technical-group projections | modelled | Open repository; underlying data Census of India / MoHFW |
| Urban and total population by district, Census 2011 | [shrinivas-sn/india-census-2011-api](https://github.com/shrinivas-sn/india-census-2011-api), from data.gov.in Primary Census Abstract | real | Government Open Data Licence – India (GODL) |
| EVs by district | State VAHAN totals split by population × urban weight (`pipeline/build_data.py`) | modelled | – |
| Highway corridors | Waypoint lines through NH cities, drawn by the team | approximate | – |
| Fleet-to-registration ratio (4.2) | VAHAN fleet figures for Uttar Pradesh and Maharashtra, as reported by Down To Earth (Aug 2026) | real (calibration) | – |
| EV segment mix 2025 | VAHAN 2025 as reported (e-2W ~57%, e-3W ~35% of EV sales) | real (calibration) | – |
| Charging norms | Ministry of Power, Guidelines for Installation and Operation of EV Charging Infrastructure 2024 (17 Sep 2024): one station per 1 km × 1 km urban grid by 2030; every 20 km on highways; fast charging every 100 km for long-range and heavy EVs | real | Government |
| Basemap (optional, online only) | CARTO light tiles, © OpenStreetMap contributors © CARTO | – | CARTO basemap terms |

## Software

Leaflet 1.9.4 (BSD-2-Clause), h3-js (Apache-2.0), Shapely, H3, SciPy, NumPy (BSD/Apache), fonts Barlow Condensed and Public Sans (SIL Open Font License).

## AI tool disclosure

AI-assisted coding tools were used during development of the platform and documentation. All data, formulas and outputs are documented and reproducible from `pipeline/build_data.py`.
