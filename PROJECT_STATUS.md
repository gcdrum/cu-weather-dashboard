# CU Weather Dashboard — Project Status

Updated: 2026-10-31 (America/Chicago)

## Source of truth
Repository: gcdrum/cu-weather-dashboard. Read current repository files before modifying; do not rely on prior chat attachments. Main dashboard: index.html. Workflow: .github/workflows/main.yml.

## Confirmed
- GitHub connector read access works; repository has recent commits for RRFS live data, cycle/completion indicators, and responsive comparison charts.
- Workflow schedule: minutes 7,17,27,37,47,57 UTC, with workflow_dispatch; permissions contents: write.
- Workflow runs scripts/update_hrrr.py and scripts/update_rrfs.py; RRFS step is non-blocking.
- At inspection, rrfs_status.json: cycle 2026-11-01T00:00Z, 6/84 hours (7.1%), status partial, no errors.
- At inspection, hrrr_status.json: cycle 2026-11-01T01:00Z, 11/19 hours (57.9%), incomplete, newer 02Z retrieval returned 404.
- These status files do NOT establish whether subsequent workflow runs succeeded.

## Forecast design requirements
- Include HRRR, GFS, NAM where available, and RRFS. RRFS is not AI-supplemented.
- Separate nonconvective gradient-wind gusts from thunderstorm-driven convective gust risk. Use reflectivity to inform convective risk; avoid double counting.
- Threat outlook thresholds: Possible 30–39 mph; Possible Elevated 40–49; Likely 50–59; Extreme >=60 mph.
- Outage stages prioritize feeder count: stage 1 <=10; stage 2 10–30; stage 3 30–50; stage 4 50–80; stage 5 >=80 feeders. Historical calibration points: 40 mph ~5 feeders; 55 mph ~15; 60 mph ~20 for nonconvective winds.
- Display cycle (Z) and percent complete; keep model data updating without overwriting unrelated wind traces.

## Next checks
1. Verify GitHub Actions latest run status, timing, and logs; schedule declaration alone does not guarantee execution.
2. Confirm RRFS cycle and forecast-hour progress in published JSON; verify browser charts consume it correctly.
3. Investigate HRRR 404 cycle availability and avoid treating an unavailable new cycle as a failure of older valid data.
4. Validate live dashboard and forecasting risk logic before changing production.

## Working method
Use small commits and read the latest files directly from GitHub. Update this file after meaningful changes. Do not claim successful execution until runs/data confirm it.

## 2026-12-05 QLCS timing
TST (tst.html) and PRD (index.html) use the earliest valid time from the qualifying sounding and corroborated reflectivity screens for QLCS lead time and compare 0–6 km sounding shear against 30 knots after converting the threshold to m/s. Run node scripts/test_qlcs_timing.cjs to check both dashboards with synthetic forecasts.

The QLCS screen also accepts native HRRR elevated CAPE paired with persistent reflectivity from the same cycle and HRRR shear at the same valid hour. The 23Z Dec 5 HRRR run provides 670 J/kg elevated CAPE at 2 AM CST in central Springfield, while its surface CAPE is 0 J/kg.
Paired HRRR CAPE and reflectivity for each valid hour remain available for the preceding three hours of runs. The QLCS details show the qualifying cycle when runs differ.

## 2026-12-22 TST sounding experiment
- Added independent hourly HRRR BUFKIT station-profile ingestion via IEM MTArchive, MetPy diagnostics, SPC Day 1 tornado contours and TST-only charts. Main/index.html and existing outage inputs are unchanged.
- Real 22Z Springfield Dec 22 cycle produced HSLC signals around 05–07Z Dec 23; 07Z SBCAPE 206 J/kg, 0–1 km SRH 267.6 m²/s², 0–6 km shear 47.4 kt. SPC Day 1 returned 2% at KSGF and 5% at KJLN. Existing HRRR reflectivity showed 51 dBZ Springfield zone at 07Z and 56.1 at 08Z. Forecast, not observation.
- Five stations returned valid profiles; Rogers and Fort Leonard Wood station files unavailable. Stations are discrete samples, not continuous regional coverage. HSLC screen is heuristic, not a probability or warning; low-level CAPE is a positive-buoyancy integral approximation and right-moving Bunkers motion may not represent QLCS motion. Offline parser/diagnostics tests passed. Verify live workflow and browser before PRD consideration.

## 2026-12-22 PRD sounding promotion
User approved promotion of the verified sounding panel. index.html now loads the same hourly HRRR BUFKIT feed and shared sounding renderer as TST, with a PRD label. No existing outage logic, forecast inputs, legacy tornado tile thresholds, or QLCS classification were changed. The legacy tornado tile remains independent and may disagree with the advisory diagnostic. Data availability limitations and research-screen caveats above still apply.

## 2026-12-22 Tornado tile timing
User requested local storm model corroboration, not an immediate environmental alarm. Both TST and PRD now require a fresh KSGF qualifying HRRR sounding and same-hour/same-cycle Springfield-area composite reflectivity ≥35 dBZ. Forecast hours are explicitly labeled FORECAST; current forecast hour MODELED, not observed. Missing pair coverage is incomplete. Dec 22 22Z cycle first qualified at 07Z Dec 23 (1 AM CST), 51 dBZ area maximum with zero CU point samples ≥35 dBZ; this is a regional forecast, not an exact local arrival. Existing outage and other hazard logic unchanged.
