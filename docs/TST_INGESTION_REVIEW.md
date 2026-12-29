# HRRR / RRFS ingestion review (TST branch)

## Why
On Dec 29, the 19Z HRRR cycle published 14/19 reflectivity and 12/19 wind hours. The older fixed overnight download priority could skip earlier valid times. RRFS was also partial (18Z: 36/60), and both merged caches could relabel prior-cycle values as the newest cycle.

## Proposed
- Prioritize current and future valid hours consecutively, rather than a fixed clock-time overnight target.
- HRRR wind and reflectivity decode independently. RRFS requires a complete same-cycle 12-point gust, 10m wind and reflectivity record for a new combined row.
- Keep previous values, never relabel cycles, and use recent older runs (up to six hours old) for bounded missing/stale-hour backfill.
- Report current-cycle completeness separately from rolling 18-hour coverage (19 valid timestamps including the current hour). HRRR both-fields coverage does not imply a same-cycle match; RRFS new combined records have same-cycle fields.
- A failed RRFS hour no longer aborts all later hours. Retain previous extended-horizon rows; no guarantee of full extended coverage.
- Propose two scheduled attempts per hour, with separate sounding/native ingredients attempts. GitHub schedules are best-effort, so no precise synchronization is guaranteed.
- Do not change outage equations or the independent HRRR tornado screen. RRFS currently supplies gust, wind and sampled reflectivity; this work does not create RRFS vertical soundings or an independent RRFS tornado diagnosis.

## Validation
Offline tests use synthetic failures with actual updater main functions, mocked HTTP/GRIB decode, no writes to live forecast files. Live NOAA downloads and workflow duration must be validated before PRD deployment. 
