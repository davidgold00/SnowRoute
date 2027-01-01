#!/usr/bin/env python3
"""Rebuild or score a frozen real-data departure-window replay."""
import argparse
import csv
import hashlib
import io
import json
import math
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
PROTOCOL = json.loads((HERE / "protocol.json").read_text())
STATIONS = PROTOCOL["stations"]
EVENTS = PROTOCOL["events"]
DELAYS = PROTOCOL["delay_hours"]
FORECAST_ROOT = "https://noaa-hrrr-bdp-pds.s3.amazonaws.com"
OBS_ROOT = "https://noaa-global-hourly-pds.s3.amazonaws.com"
HOUR = timedelta(hours=1)
UTC = timezone.utc


def timestamp(raw):
    value = datetime.fromisoformat(raw)
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def decisions(event):
    start = timestamp(event["first_utc_day"])
    return [start + timedelta(days=day, hours=hour) for day in range(event["days"])
            for hour in PROTOCOL["decision_hours_utc"]]


def archive_key(run, lead):
    return f"hrrr.{run:%Y%m%d}/conus/hrrr.t{run:%H}z.wrfsfcf{lead:02d}.grib2"


def visibility_range(index):
    records = [line.split(":") for line in index.splitlines() if line]
    for cur, nxt in zip(records, records[1:]):
        if cur[3:5] == ["VIS", "surface"]:
            return int(cur[1]), int(nxt[1]) - 1
    raise ValueError("No bounded surface VIS field in model index")


def get(url, headers=None, stream=False):
    import requests
    from time import sleep
    for attempt in range(3):
        try:
            response = requests.get(url, headers=headers, stream=stream, timeout=(15, 40))
            response.raise_for_status()
            return response
        except requests.RequestException as exc:
            if isinstance(exc, requests.HTTPError) and exc.response.status_code in (403, 404):
                raise
            if attempt == 2:
                raise
            sleep(2 ** attempt)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def fetch_forecast(task, lookup=None):
    run, lead = task
    key = archive_key(run, lead)
    url = f"{FORECAST_ROOT}/{key}"
    try:
        import eccodes as codes
        with get(url + ".idx") as response:
            first, last = visibility_range(response.text)
        with get(url, headers={"Range": f"bytes={first}-{last}"}, stream=True) as response:
            if response.status_code != 206 or not response.headers.get("Content-Range", "").startswith(f"bytes {first}-{last}/"):
                raise ValueError("Archive response does not match the VIS byte range")
            available_at = parsedate_to_datetime(response.headers["Last-Modified"])
            body = response.content
        if len(body) != last - first + 1:
            raise ValueError("Invalid VIS record length")
        grib = codes.codes_new_from_message(body)
        try:
            valid = run + HOUR * lead
            if (codes.codes_get(grib, "dataDate"), codes.codes_get(grib, "dataTime"),
                codes.codes_get(grib, "validityDate"), codes.codes_get(grib, "validityTime")) != (
                    int(run.strftime("%Y%m%d")), int(run.strftime("%H%M")),
                    int(valid.strftime("%Y%m%d")), int(valid.strftime("%H%M"))):
                raise ValueError("GRIB run or valid time does not match")
            if (codes.codes_get(grib, "discipline"),
                codes.codes_get(grib, "parameterCategory"),
                codes.codes_get(grib, "parameterNumber")) != (0, 19, 0):
                raise ValueError("GRIB parameter does not match visibility")
            rows = {}
            if lookup is not None:
                rows = lookup(codes, grib)
            else:
                for st in STATIONS:
                    grid = codes.codes_grib_find_nearest(grib, st["lat"], st["lon"], npoints=1)[0]
                    value = float(grid.value)
                    if not math.isfinite(value) or not 0 <= value <= 160000 or grid.distance > 5:
                        raise ValueError("Invalid station-grid visibility or distance")
                    rows[st["code"]] = {"visibility_m": round(value, 3), "grid_km": round(grid.distance, 3)}
        finally:
            codes.codes_release(grib)
        return key, {"available_at_utc": available_at.isoformat(), "sha256": sha(body), "stations": rows}
    except Exception as exc:
        return key, {"error": str(exc)}


def choose_observation(rows, mark):
    tolerance = timedelta(minutes=PROTOCOL["observation_tolerance_minutes"])
    candidates = [row for row in rows if abs(row[0] - mark) <= tolerance]
    # Earliest report on equal offset, then favor routine aviation records.
    return min(candidates, key=lambda r: (abs(r[0] - mark), r[0], r[3] != "FM-15",
               r[3] != "FM-16", r[2] not in {"1", "5"}, r[1]), default=None)


def fetch_observations(task):
    station, year, targets = task
    key = f"{year}/{station['isd']}.csv"
    try:
        with get(f"{OBS_ROOT}/{key}") as response:
            raw = response.content
        event_days = {(mark + offset * HOUR).date().isoformat()
                      for mark in targets for offset in (-1, 0, 1)}
        rows = []
        for row in csv.DictReader(io.StringIO(raw.decode("utf-8-sig"))):
            if row["DATE"][:10] not in event_days:
                continue
            vis = row["VIS"].split(",")
            if len(vis) > 1 and vis[0].isdigit() and vis[1] in {"0", "1", "4", "5"} and 0 <= int(vis[0]) <= 160000:
                rows.append((timestamp(row["DATE"]), int(vis[0]), vis[1], row["REPORT_TYPE"]))
        selected = {}
        for mark in sorted(targets):
            match = choose_observation(rows, mark)
            if match is not None:
                time, metres, quality, kind = match
                selected[mark.isoformat()] = {"reported_at_utc": time.isoformat(), "visibility_m": metres,
                    "quality": quality, "report_type": kind}
        return key, {"sha256": sha(raw), "matches": selected}
    except Exception as exc:
        return key, {"error": str(exc)}


def rebuild(events, workers):
    model_tasks = set()
    observation_tasks = {}
    for event in events:
        for dt in decisions(event):
            run = dt - PROTOCOL["issuance_buffer_hours"] * HOUR
            for st in STATIONS:
                for delay in DELAYS:
                    eta = dt + HOUR * (st["eta_hours"] + delay)
                    model_tasks.add((run, int((eta - run) / HOUR)))
                    observation_tasks.setdefault((st["code"], eta.year), set()).add(eta)
    stations = {st["code"]: st for st in STATIONS}
    with ThreadPoolExecutor(max_workers=workers) as pool:
        model = dict(pool.map(fetch_forecast, sorted(model_tasks)))
        obs = dict(pool.map(fetch_observations, [(stations[code], year, targets)
                   for (code, year), targets in sorted(observation_tasks.items())]))
    return {"forecast": model, "observation": obs}


def choose_departure(forecast_windows, threshold=PROTOCOL["forecast_low_visibility_m"]):
    if len(forecast_windows) != len(DELAYS) or any(
            len(window) != len(STATIONS) or any(value is None for value in window)
            for window in forecast_windows):
        return None
    return min(range(len(DELAYS)), key=lambda i: (sum(val < threshold for val in forecast_windows[i]), DELAYS[i]))


def forecast_value(packet, run, eta, decision, code):
    doc = packet["forecast"].get(archive_key(run, int((eta - run) / HOUR)), {})
    if "stations" not in doc:
        return None, "missing_forecast"
    if timestamp(doc["available_at_utc"]) > decision:
        return None, "late_archive_receipt"
    return doc["stations"][code]["visibility_m"], None


def summarize(events, packet):
    outcomes = []
    for event in events:
        row = Counter(requested=0, paired=0, baseline_low=0, selected_low=0, plus_one_low=0, plus_two_low=0,
                      delayed=0, delay_hours=0, improved=0, worsened=0, unchanged=0,
                      missing_forecast=0, late_archive_receipt=0, missing_observation=0,
                      low_true_positive=0, low_false_positive=0, low_false_negative=0, low_true_negative=0)
        for dt in decisions(event):
            row["requested"] += 1
            run = dt - PROTOCOL["issuance_buffer_hours"] * HOUR
            forecast, observations, errors = [], [], set()
            for delay in DELAYS:
                fwin, owin = [], []
                for st in STATIONS:
                    eta = dt + HOUR * (st["eta_hours"] + delay)
                    val, reason = forecast_value(packet, run, eta, dt, st["code"])
                    fwin.append(val)
                    if reason:
                        errors.add(reason)
                    doc = packet["observation"].get(f"{eta.year}/{st['isd']}.csv", {})
                    obs = doc.get("matches", {}).get(eta.isoformat())
                    if obs is None:
                        errors.add("missing_observation")
                    owin.append(obs and obs["visibility_m"])
                forecast.append(fwin)
                observations.append(owin)
            for reason in errors:
                row[reason] += 1
            index = choose_departure(forecast)  # Observations never affect the selection.
            if index is None or "missing_observation" in errors:
                continue
            counts = [sum(val < PROTOCOL["observation_low_visibility_m"] for val in win) for win in observations]
            for fwin, owin in zip(forecast, observations):
                for model, observed in zip(fwin, owin):
                    f_low = model < PROTOCOL["forecast_low_visibility_m"]
                    o_low = observed < PROTOCOL["observation_low_visibility_m"]
                    key = ("low_true_positive" if o_low else "low_false_positive") if f_low else (
                        "low_false_negative" if o_low else "low_true_negative")
                    row[key] += 1
            row["paired"] += 1
            row["baseline_low"] += counts[0]
            row["plus_one_low"] += counts[1]
            row["plus_two_low"] += counts[2]
            row["selected_low"] += counts[index]
            row["delayed"] += int(DELAYS[index] > 0)
            row["delay_hours"] += DELAYS[index]
            row["improved" if counts[index] < counts[0] else "worsened" if counts[index] > counts[0] else "unchanged"] += 1
        outcomes.append({"name": event["name"], "split": event["split"], **row})
    return outcomes


def pool(outcomes):
    total = Counter()
    for row in outcomes:
        total.update({key: val for key, val in row.items() if isinstance(val, int)})
    baseline = total["baseline_low"]
    if baseline:
        fraction = (baseline - total["selected_low"]) / baseline
    else:
        fraction = None
    tp = total["low_true_positive"]
    return {**total, "visibility_detection_precision": (
                tp / (tp + total["low_false_positive"]) if tp + total["low_false_positive"] else None),
            "visibility_detection_recall": (
                tp / (tp + total["low_false_negative"]) if tp + total["low_false_negative"] else None),
            "matched_checkpoints_per_policy": total["paired"] * len(STATIONS),
            "relative_improvement": fraction, "point_target_met": (
                fraction is not None and fraction >= PROTOCOL["improvement_target"])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--packet", type=Path, default=HERE / "visibility_packet.json")
    parser.add_argument("--refresh", action="store_true", help="rebuild the packet from public NOAA archives")
    parser.add_argument("--development", action="store_true", help="run only the separate development storm")
    parser.add_argument("--workers", type=int, default=12)
    args = parser.parse_args()
    events = [e for e in EVENTS if not args.development or e["split"] == "development"]
    if args.refresh:
        packet = rebuild(events, args.workers)
        args.packet.write_text(json.dumps(packet, sort_keys=True, separators=(",", ":")) + "\n")
    else:
        packet = json.loads(args.packet.read_text())
    outcomes = summarize(events, packet)
    holdout = [row for row in outcomes if row["split"] == "holdout"]
    print(json.dumps({"event_results": outcomes, "holdout": pool(holdout),
                      "holdout_omit_one_event": {row["name"]: pool([r for r in holdout if r is not row])["relative_improvement"]
                                                for row in holdout}}, indent=2))


if __name__ == "__main__":
    main()
