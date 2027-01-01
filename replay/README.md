# SnowRoute departure-window replay

**Question:** At the moment a driver plans to leave, would a visibility-only rule that can wait at most two hours reduce the number of planned checkpoints with observed visibility below one statute mile, compared with leaving now?

The replay uses measured NOAA station visibility, not simulated weather. The replay selects the earliest minimum when counts tie. The live app shows the same low-visibility counts in chronological order without selecting or recommending a departure. The replay tests the decision rule, not the app's production forecast accuracy: it uses archived NOAA HRRR with verifiable availability, while the live app uses Open-Meteo. It does not establish which road conditions were drivable. Route closures, ice, traffic, pavement and drivers' actual decisions or safety are not measured.

## Result: 10% fewer low-visibility checkpoints, short of the 20% target

The frozen holdout retained **18 of 28** scheduled decisions across four storms. At **72 matched checkpoints per policy**, leaving now encountered **10** observed low-visibility checkpoints and the forecast-driven rule encountered **9**. Always waiting +1 hour (7) or +2 hours (8) happened to do better in this sample. Those are descriptive baselines, not recommendations.

| Held-out storm | Decisions retained | Leave now | Forecast rule | Always +1h | Always +2h |
| --- | ---: | ---: | ---: | ---: | ---: |
| Feb 2022 winter storm | 4/8 | 1 | 1 | 1 | 3 |
| Dec 2022 blizzard | 2/8 | 0 | 0 | 0 | 1 |
| Jan 2024 winter storm | 8/8 | 7 | 7 | 5 | 3 |
| Mar 2024 lake effect | 4/4 | 2 | 1 | 1 | 1 |
| **Holdout total** | **18/28** | **10** | **9** | **7** | **8** |

The rule delayed five starts (eight hours of total planned delay). One decision improved, none worsened, and 17 were unchanged. All of the improvement came from one March decision; dropping one storm at a time gave 0% to 33% relative improvement. Ten planned decisions lacked at least one verifying observation; one of those ten also lacked archive receipt by decision time. Attrition was concentrated in the two 2022 storms, so efficacy is unknown for those excluded times.

Across 216 matched station-window checkpoints, HRRR flagged 24 as low visibility, of which seven were observed low (29% precision); it caught seven of the 25 observed lows (28% recall). The large number of clear checkpoints does not compensate for missed lows. This narrow test does **not** justify a recommendation to delay or a claim that the public app has the same forecast performance. Keep the comparison informational and test independently on additional storms, corridors and the live provider before making a stronger claim. The full output is in [results.json](results.json).

## Reproduce

From the project root:

```bash
python3 replay/run.py
cd replay && PYTHONDONTWRITEBYTECODE=1 python3 -m unittest -v
```

No packages or network are needed to score the committed packet. To reconstruct the packet from NOAA's public archives (Linux/macOS, Python 3.10+, internet access; downloads visibility-only byte ranges and eight station-year CSVs, not entire model files):

```bash
python3 -m venv /tmp/snowroute-replay-venv
/tmp/snowroute-replay-venv/bin/pip install -r replay/requirements.txt
/tmp/snowroute-replay-venv/bin/python replay/run.py --refresh --packet /tmp/snowroute-visibility.json > /tmp/snowroute-results.json
```

Archive replacements or outages can alter availability and packet bytes on a future refresh; the checked-in extract preserves exactly what was evaluated. Each forecast record preserves the S3 object timestamp and GRIB message SHA-256, each station-year preserves its source CSV SHA-256, and the packet includes matched observation times, source report types and quality codes. No live API keys are used.

## Method and interpretation

- [Protocol](protocol.json) freezes four stations along the Cleveland–Buffalo I-90 corridor as **proxies**, with a fixed itinerary of 0, 2, 3 and 4 hours. Those times are design assumptions, not live routing results. Score 00/06/12/18 UTC starts across one development event and four separate held-out events selected from National Weather Service event summaries before scoring the holdout. These are event days, not a random sample of all trips or forecasts.
- Use one [NOAA HRRR CONUS run](https://rapidrefresh.noaa.gov/hrrr/) initialized two hours before each putative decision. Read only the indexed surface visibility field from the [NOAA public HRRR archive](https://registry.opendata.aws/noaa-hrrr-pds/), verify the encoded initialization and valid hour, and match each station to the nearest 3 km grid cell. Every required GRIB object must have a public archive `Last-Modified` time at or before the planned decision. This screens releases/reuploads conservatively rather than treating initialization as publication.
- For each of the three candidate departures, count forecast checkpoints below 1.609344 km and choose the earliest minimum. NOAA NCEI [Global Hourly (Integrated Surface Database)](https://www.ncei.noaa.gov/products/land-based-station/integrated-surface-database) supplies the independent checks, using the public [NOAA mirror](https://noaa-global-hourly-pds.s3.amazonaws.com/index.html). Join the nearest quality-accepted report within 30 minutes (earlier report on equal offsets); distance is integer meters, so exclude the encoded one-mile value (1,609 m) from low-visibility counts. This older archive covers the replay years; the app does not use retrospective observations to pick a departure.
- Exclude a decision from **all** alternatives if any station-window forecast or verifying observation is missing/tardy. Coverage categories can overlap. Check each matched decision against leaving now and unconditional +1h/+2h. The target is a 20% relative decrease versus leaving now, calculated on the same checkpoint denominator. A zero baseline cannot establish relative improvement.
- Treat events, not checkpoints or overlapping decision windows, as the stability unit. Leave-one-event-out figures are descriptive; four events are not enough for a precise interval or a general claim. A weaker, tied or worse result is a valid outcome. Do not advise changing departure times on the strength of the replay alone.
