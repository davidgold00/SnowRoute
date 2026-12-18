#!/usr/bin/env python3
"""Offline checkpoint-selection benchmark, not a departure or road-safety policy."""
import argparse
import json
import math
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from functools import partial
from threading import Lock
from pathlib import Path

import run as previous

THRESHOLD = previous.PROTOCOL["forecast_low_visibility_m"]
N = 211
TARGET = .20


def km(a, b):
    lat1, lat2 = map(math.radians, (a["lat"], b["lat"]))
    dy = lat2 - lat1
    dx = math.radians(b["lon"] - a["lon"])
    h = math.sin(dy / 2)**2 + math.cos(lat1) * math.cos(lat2) * math.sin(dx / 2)**2
    return 6371 * 2 * math.asin(math.sqrt(h))


def transect():
    anchors = previous.PROTOCOL["stations"]
    legs = [km(a, b) for a, b in zip(anchors, anchors[1:])]
    total = sum(legs)
    points = []
    for i in range(N):
        distance = total * i / (N - 1)
        left = 0
        for j, size in enumerate(legs):
            if distance <= left + size or j == len(legs) - 1:
                f = (distance - left) / size
                a, b = anchors[j:j + 2]
                points.append({"code": str(i), **{k: a[k] + f * (b[k] - a[k])
                    for k in ("lat", "lon")}})
                break
            left += size
    return points, min(48, max(12, math.ceil(total / 20)))


def uniform(n, budget):
    return [round(i * (n - 1) / (budget - 1)) for i in range(budget)]


def adaptive(n, budget, read):
    if not 3 <= budget <= n:
        raise ValueError("Adaptive selection needs a valid budget of at least three points")
    picks = {i: read(i) for i in uniform(n, (budget + 1) // 2)}
    while len(picks) < budget:
        order = sorted(picks)
        gaps = [(a, b) for a, b in zip(order, order[1:]) if b - a > 1]
        def priority(pair):
            a, b = pair
            va, vb = picks[a], picks[b]
            contrast = min(1, abs(math.log1p(va) - math.log1p(vb)))
            crosses = (va < THRESHOLD) != (vb < THRESHOLD)
            return ((b - a) * (1 + contrast + crosses), b - a, -a)
        a, b = max(gaps, key=priority)
        i = (a + b) // 2
        picks[i] = read(i)
    return sorted(picks)


def segments(values):
    runs = []
    for i, v in enumerate(values):
        if v < THRESHOLD:
            if i and values[i - 1] < THRESHOLD:
                runs[-1][-1] = i
            else:
                runs.append([i, i])
    return runs


def misses(runs, picks):
    return sum(not any(a <= i <= b for i in picks) for a, b in runs)


def lead_at(i):
    return previous.PROTOCOL["issuance_buffer_hours"] + (4*i + (N-1)//2)//(N-1)


def grid_lookup(points):
    """Cache nearest indexes per GRIB grid; unpack the field just once."""
    import numpy as np

    lock = Lock()
    mapping = {}
    min_lat, max_lat = min(p["lat"] for p in points), max(p["lat"] for p in points)
    min_lon, max_lon = min(p["lon"] for p in points), max(p["lon"] for p in points)

    def read(codes, grib):
        signature = codes.codes_get(grib, "md5GridSection")
        with lock:
            if signature not in mapping:
                lat = codes.codes_get_array(grib, "latitudes")
                lon = (codes.codes_get_array(grib, "longitudes") + 180) % 360 - 180
                mask = ((lat >= min_lat - 1) & (lat <= max_lat + 1) &
                        (lon >= min_lon - 1) & (lon <= max_lon + 1))
                ids = np.flatnonzero(mask)
                if not len(ids):
                    raise ValueError("GRIB grid does not cover the transect")
                lat, lon = np.radians(lat[ids]), np.radians(lon[ids])
                selected = []
                for p in points:
                    y, x = math.radians(p["lat"]), math.radians(p["lon"])
                    hav = np.sin((lat-y)/2)**2 + np.cos(lat)*math.cos(y)*np.sin((lon-x)/2)**2
                    i = int(np.argmin(hav))
                    dist = 12742 * math.asin(math.sqrt(float(hav[i])))
                    if dist > 5:
                        raise ValueError("No GRIB grid point within 5 km")
                    selected.append((int(ids[i]), round(dist, 3)))
                # Compare to the original ecCodes nearest API on three fixed points.
                for i in (0, len(points)//2, len(points)-1):
                    p = points[i]
                    nearest = codes.codes_grib_find_nearest(grib, p["lat"], p["lon"], npoints=1)[0]
                    if int(nearest.index) != selected[i][0]:
                        raise ValueError("Cached grid lookup disagrees with ecCodes")
                mapping[signature] = selected
        values = codes.codes_get_array(grib, "values")
        rows = {}
        for p, (index, dist) in zip(points, mapping[signature]):
            v = float(values[index])
            if not math.isfinite(v) or not 0 <= v <= 160000:
                raise ValueError("Invalid transect visibility")
            rows[p["code"]] = {"visibility_m": round(v, 3), "grid_km": dist}
        return rows
    return read


def fetch_packet():
    points, _ = transect()
    tasks = {(dt - previous.PROTOCOL["issuance_buffer_hours"] * previous.HOUR, lead_at(i))
             for event in previous.EVENTS for dt in previous.decisions(event) for i in range(N)}
    fetch = partial(previous.fetch_forecast, lookup=grid_lookup(points))
    with ThreadPoolExecutor(max_workers=12) as pool:
        return dict(pool.map(fetch, sorted(tasks)))


def evaluate(packet):
    _, budget = transect()
    results = []
    for event in previous.EVENTS:
        row = Counter(proposed=0, complete=0, segments=0, uniform_missed=0, adaptive_missed=0)
        for dt in previous.decisions(event):
            row["proposed"] += 1
            issue = dt - previous.PROTOCOL["issuance_buffer_hours"] * previous.HOUR
            values = [previous.forecast_value({"forecast": packet}, issue, issue + timedelta(hours=lead_at(i)),
                                                dt, str(i))[0] for i in range(N)]
            if any(v is None for v in values):
                continue
            row["complete"] += 1
            low = segments(values)
            row["segments"] += len(low)
            row["uniform_missed"] += misses(low, uniform(N, budget))
            row["adaptive_missed"] += misses(low, adaptive(N, budget, values.__getitem__))
        results.append({"event": event["name"], "split": event["split"], **row})
    holdout = [r for r in results if r["split"] == "holdout"]
    total = {k: sum(r[k] for r in holdout) for k in
             ("proposed", "complete", "segments", "uniform_missed", "adaptive_missed")}
    base, new = total["uniform_missed"], total["adaptive_missed"]
    reduction = (base - new) / base if base else None
    leave_one_out = {}
    for r in holdout:
        without = base - r["uniform_missed"]
        adjusted = new - r["adaptive_missed"]
        leave_one_out[r["event"]] = (without - adjusted) / without if without else None
    return {"decision":"forecast fidelity, not comparison to observations or travel advice",
            "threshold_m":THRESHOLD,"dense_points":N,"equal_point_budget":budget,"target":TARGET,
            "held_out":total,"relative_missed_segment_reduction":reduction,
            "target_met": reduction is not None and reduction >= TARGET and total["complete"] == total["proposed"],
            "leave_one_storm_out_relative_reduction": leave_one_out, "events":results}


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("packet", type=Path)
    p.add_argument("--fetch",action="store_true")
    args = p.parse_args()
    if args.fetch:
        packet = fetch_packet()
        args.packet.write_text(json.dumps(packet,sort_keys=True,separators=(",", ":"))+"\n")
    else:
        packet = json.loads(args.packet.read_text())
    print(json.dumps(evaluate(packet),indent=2))
