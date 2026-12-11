#!/usr/bin/env bash
# Pulls the open source datasets VahanVerse is built on into data/raw/sources/.
# Run from the repo root:  bash pipeline/fetch_sources.sh
set -euo pipefail
DEST="data/raw/sources/_repos"
mkdir -p "$DEST"

grab () {   # grab <owner/repo>
  local name="${1//\//__}"
  if [ -d "$DEST/$name/.git" ]; then
    echo "have $1"
  else
    git clone --depth 1 "https://github.com/$1" "$DEST/$name"
  fi
}

# 1. Public EV charging stations, 12 sources merged + deduplicated (ODbL 1.0)
grab reclaimchennai/india-ev-charging-dataset
# 2. District boundaries, 760 districts with Census 2011 codes
grab udit-001/india-maps-data
# 3. District population projections 2011-2036 (Census 2011 + MoHFW projections)
grab nandometzger/india_projected_census
# 4. Census 2011 Primary Census Abstract, urban/rural by district (GODL-India, via data.gov.in)
grab shrinivas-sn/india-census-2011-api

cp "$DEST/reclaimchennai__india-ev-charging-dataset/data/charging_stations.csv" data/raw/sources/charging_stations.csv
echo "done - now run: python3 pipeline/build_data.py"
