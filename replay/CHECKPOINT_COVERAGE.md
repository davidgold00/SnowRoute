# Checkpoint coverage replay

An evenly sampled weather profile can miss a short patch of reduced visibility.
This experiment checks whether moving some of the same budget of checkpoints
finds more forecast patches. It does not recommend routes or departure times.

## Result: keep the live sampler unchanged

Adaptive spacing missed **21 versus 29** forecast segments at the same 16-point
budget, a **27.6% reduction** on **27 of 28** held-out departures with paired
coverage. This clears the numerical improvement threshold on complete cases,
but not the full release gate. Four lead files for the February 4, 2022 12:00
UTC departure arrived after decision time, so that departure was excluded.
February contributed seven of the eight net gains; omitting it leaves only
a **7.1%** reduction. The March storm worsened from three misses to four.

[Aggregate replay results](checkpoint-results.json). All 160 surface-visibility
message hashes matched the previously archived/source-linked replay packets.
Neither the stronger complete-case result nor those receipts establish that
the forecast was right. The current production sampler is unchanged.

## Method

The benchmark uses the repository's prelisted winter storms and departures,
and the length of the Cleveland-to-Buffalo airport-anchor transect (312 km),
not a routed road polyline. Assign four hours of travel at constant progress.
For each departure, use a NOAA HRRR run initialized two hours earlier. At each
location use the nearest forecast-valid hour, and reject archives unavailable at
decision time. Use 211 evenly spaced reference locations and contiguous runs
below one mile of forecast visibility. The reference is a denser reading of the
same gridded forecast, not an observation or a measurement of road conditions.

The app's distance-based rule yields 16 checkpoints for this proxy. Both
alternatives spend exactly 16 locations and retain both endpoints:

- **Uniform:** place all 16 at equal distances.
- **Adaptive:** start with eight evenly spaced checkpoints, then bisect gaps
  giving priority to longer gaps and larger visibility changes detected by
  samples already read. The selection function does not see the dense profile.

A segment is missed if no checkpoint falls in the below-threshold run. The
predeclared target is at least 20% fewer misses on held-out storms, with paired
forecast coverage for every departure. Per-storm and leave-one-storm-out results
expose concentration. This is a test of the spacing policy, not live latency,
forecast accuracy, or the benefit of changing departure time.

## Reproduce

From the repository root, use a Python environment with the replay requirements.

```sh
python -m pip install -r replay/requirements.txt
python -m unittest discover -s replay -q
python replay/checkpoint_replay.py checkpoint-packet.json --fetch
python replay/checkpoint_replay.py checkpoint-packet.json
```

Fetching the packet reads archived surface visibility messages from [NOAA HRRR](https://registry.opendata.aws/noaa-hrrr-pds/).
The packet records the byte-range message hash and archive receipt. The production
planner is unchanged.
