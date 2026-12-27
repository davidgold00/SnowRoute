# Offline visibility calibration
The original departure-window replay identified a weakness in the raw HRRR visibility threshold. This extension asks whether an explicitly restricted statistical correction can identify more observed airport low-visibility reports without increasing the retrospective alert budget. It does not select departures, rank road safety, or change the app.

## Frozen sampling and sources
- Fixed calendar: every second UTC day from January 1 through February 28 in 2023, 2024 and 2025 (30 dates per year; a rotating 00, 06, 12, 18 UTC valid hour). No low-visibility observations were used to select dates.
- Nine airports in three regional groups: Cleveland–Erie–Buffalo, Chicago–Milwaukee–Minneapolis, and Boston–Hartford–Albany. These are proxies, not road measurements.
- NOAA [HRRR public archive](https://noaa-hrrr-bdp-pds.s3.amazonaws.com/index.html): surface visibility fields at lead 2, 4 and 6 hours, nearest grid cell within 5 km. The model initial time plus two hours is the hypothetical decision time. The archived object must have a recorded Last-Modified no later than decision time; this conservative receipt proxy is not a guarantee of contemporaneous provider availability. No later forecast enters the row. Exact archive keys, byte-range hashes and receipt times are saved.
- NOAA [Global Hourly ISD](https://noaa-global-hourly-pds.s3.amazonaws.com/index.html): only QC codes 1 and 5 for visibility, routine FM-15 reports within 30 minutes of valid hour. Nearest report wins, earliest on tied offset; SPECI/FM-16 inclusive selection is sensitivity only. Reports can correspond to multiple lead-specific forecasts; observations are not independent across leads. The raw annual CSV is not redistributed; selected reports, types, QC, and source hashes are saved.
- Missing or late data are excluded identically for all candidates; they are not assumed clear. The label is reported visibility below one mile (forecast cutoff 1609.344 m; ISD integer cutoff strictly below 1609 m, consistent with prior replay), all causes, not solely snowfall.

## Comparison
Model specification is fixed: logistic regression with standard scaling, C=1, log visibility, lead and two region indicators. Fit on 2023–24 rows; 2025 is not used in fitting. A scalar threshold is selected from a predeclared seven-cutoff grid by balanced accuracy on 2023 and separately reported on 2024 and 2025. At the raw threshold's 2025 alert count, compare its selected records with the same number of highest model scores. For a monotonic scalar forecast ranking, matching the raw count reproduces the raw threshold selection (ties excepted). The tuned threshold can have a different alert count, so is reported separately, not claimed as a same-budget improvement. Matching an observed annual count is an offline ranking benchmark, not an online threshold or feasible decision policy. No past-observation persistence is used because contemporaneous report availability is not verified.

Report counts, coverage and region variation. Resample whole calendar weeks jointly to respect within-week date/station/lead dependence; only nine week clusters make uncertainty exploratory. Predeclared gate: at least 25% fewer missed positive forecast/observation pairs at equal alert count, lower 95% resampling bound for hit gain above zero, at least 30 positive pairs across at least five days. Passing this gate would not qualify for live rollout: Open-Meteo currently uses an unpinned forecast blend, not this archived HRRR feed. Model calibration is specific to the source, lead, sites and sample years. The uncertainty is descriptive for the sampled calendar, not all storms or routes.

## Reproduction
From repository root:
```sh
python -m pip install -r replay/requirements.txt scikit-learn==1.8.0
python replay/visibility_calibration.py
python -m unittest discover -s replay -v
# Optional network refresh of the exact fixed acquisition, save separately:
python replay/visibility_calibration.py --fetch --packet /tmp/calibration-packet.json
```
The network replay downloads only visibility GRIB byte ranges and annual observation CSVs. Publisher revisions or receipt metadata changes may change acquisition coverage. The saved packet allows offline re-scoring without downloading the archives.

## Frozen result: keep the uncorrected benchmark
All 270 forecast fields and 27 observation files were successfully archived and hashed. Routine matching retained 1,554/1,620 fit pairs and 780/810 holdout pairs (96.3%); all unmatched holdout pairs lacked a routine observation. The holdout contains 15 low-visibility pairs from just five distinct station-hours on five days, so it is a small positive sample.

| 2025 routine holdout | Alert pairs | Correct low-visibility alerts | Missed low-visibility pairs | False alerts |
|---|---:|---:|---:|---:|
| Raw HRRR below one mile | 13 | 5 | 10 | 8 |
| Calibrated ranking, equal budget | 13 | 4 | 11 | 9 |
| Scalar threshold tuned to 2023 (1000 m; different budget) | 4 | 2 | 13 | 2 |

The calibrated ranking missed **10% more** positive pairs, rather than 25% fewer. The paired week-block hit-gain interval was -3 to 0 pairs. Lake Erie was unchanged (4 hits), New England had no hits from either, and the Upper Midwest lost the one raw hit. With SPECI included, the raw/calibrated counts were 8/7 hits at 16 alerts; the miss count went from 13 to 14. The gate fails both on performance and sample support. These counts are forecast-observation pairs, not unique incidents, checkpoint warnings, or travel outcomes.

**Recommendation:** do not promote the calibration, infer a departure improvement, or change the live provider. This is a reproducible negative finding. A further study would need a prospectively broader, independent event sample and separately verified matching live source, not retuning these dates. Saved packet and exact offline scores: [calibration_packet.json](calibration_packet.json), [calibration_results.json](calibration_results.json).
