# VahanVerse — Scalability roadmap

From a working prototype to a national charging-planning platform for MHI, ICAT, states and DISCOMs.

## Where the prototype stands

| Capability | Today |
|---|---|
| Coverage | All of India: 726 districts, 12,686 national grid cells, 28 cities at 1 km resolution, 10 highway corridors |
| Stations | 30,594 geolocated public stations from 12 merged sources |
| EVs | State-level VAHAN 2025; district split modelled |
| Analysis | Gap score (5 indicators, editable weights), requirement estimate with sensitivity range, access- and demand-led siting, MoP 2024 corridor check |
| Delivery | Static web platform, works offline; CSV and plan exports; one Python pipeline rebuilds everything in about 10 seconds |

The design choices that make it scale are already in: a single hexagonal grid (H3) that every layer is projected onto, a pipeline that treats each source as a replaceable input, and a model kept in pure functions separate from the interface.

## Phase 1 — Official data in (0–3 months)

| Step | What changes | Effect |
|---|---|---|
| RTO-level VAHAN feed | Map each RTO to its district(s); load through the existing `vahan_district_2025.csv` drop-in | District EVs become real, not modelled; segment mix (2W/3W/4W/bus) per district instead of national |
| Official PCS registry | Ingest the MoP/BEE public charging station list and PM E-DRIVE sanctioned sites as two more sources in the merge | Every official site reconciled against open listings; "official but not findable" and "findable but not registered" flagged |
| Population grid | Replace district-average density with a 100 m population raster | City and district siting follows where people actually live |
| Road network | NH and state highway geometry from NHAI / OpenStreetMap | Corridor gaps measured on the real road; network distance instead of straight line |

## Phase 2 — Live platform (3–9 months)

- **Scheduled ingestion.** Nightly pulls from operator APIs and OCPI roaming hubs; deduplication runs automatically, with a review queue for conflicts.
- **Database and API.** PostGIS for geometry, the H3 grid as the join key, a read API for states and DISCOMs. The current static build stays as a cached public view.
- **Operator status and utilisation.** OCPP/OCPI session data, where operators share it, brings back the utilisation indicator dropped in Round 1 and replaces assumed hours of use with measured ones.
- **Accounts by role.** MHI and ICAT see national; a state sees its districts and can upload its own sanctioned and planned sites.

## Phase 3 — Planning engine (9–18 months)

- **Grid-aware siting.** DISCOM substation and feeder headroom as a constraint in the siting model: a site is only proposed where the grid can take it, or it is tagged with the upgrade needed.
- **Optimisation upgrade.** Move from greedy coverage to a capacitated facility-location model (integer programming) that sites and sizes stations together, under budget.
- **Scenario library.** Saved, comparable scenarios (PM E-DRIVE allocation, state EV policy targets, e-bus tenders) with automatic tracking of planned vs installed.
- **Segment depth.** Separate models for e-buses (depot and opportunity charging), e-trucks (freight corridors, 250 kW+), and 2W/3W battery swapping.

## Phase 4 — National rollout

- Hosted by ICAT or an MHI-designated agency, with open data downloads under the original licences.
- A public map for drivers built from the same data.
- Hand-off kit for states: training, a data-sharing template for DISCOMs and ULBs, and the API.

## How it extends

| Dimension | How |
|---|---|
| Geography | Already national. Any new boundary set (ULB wards, assembly constituencies) is one more polygon file joined to the H3 grid. Finer cities: raise the H3 resolution. |
| Data | Every source is an adapter in the pipeline that outputs the common schema. Adding a source does not change the model. |
| Vehicle categories | Segments are a parameter table; adding hydrogen or e-truck segments is a new row with its own km/day, kWh/km and charger type. |
| Users | The model runs in the browser for one user, or server-side for many; the same functions are used in both. |
| Cost | Open-source stack (Python, PostGIS, Leaflet/MapLibre, H3). Estimated hosting for a national deployment: a single mid-size cloud VM plus object storage. |

## Risks and how we handle them

| Risk | Mitigation |
|---|---|
| Operators do not share data | Open listings already cover more than the official count in 16 of 24 states; status data is a bonus, not a dependency |
| Boundary changes (new districts) | H3 grid is boundary-independent; districts are re-joined, history is preserved on the grid |
| Model assumptions disputed | Every assumption is visible and editable in the interface; results show a range, not a point |
| Licence obligations | Station data stays ODbL with attribution; derived databases are shared alike |
