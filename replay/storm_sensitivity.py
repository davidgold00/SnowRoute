"""Event-enriched diagnostic; no model retuning or deployment."""
import argparse
import json
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from pathlib import Path
import visibility_calibration as cal
import run as archive

HERE = Path(__file__).parent
EVENTS = [
    ("Lake Erie lake effect", "2025-01-01", "2025-01-05", "https://www.weather.gov/cle/event_20250105_LES"),
    ("New England snow and ice", "2025-02-08", "2025-02-09", "https://www.weather.gov/okx/20250208_09"),
    ("Southern Wisconsin storm", "2025-02-12", "2025-02-12", "https://www.weather.gov/media/mkx/FebWinterEventsReview.pdf#page=1"),
    ("Regional winter storm", "2025-02-15", "2025-02-17", "https://www.weather.gov/index.php/btv/Strong-Winter-Storm-Produces-Plenty-Of-Snow-And-Wind-February-15th-16th-2025"),
]

def event_marks():
    marks = {}
    primary = set(cal.targets(2025))
    for name, start, end, _ in EVENTS:
        d = datetime.fromisoformat(start).replace(tzinfo=timezone.utc)
        end = datetime.fromisoformat(end).replace(tzinfo=timezone.utc)
        while d <= end:
            for hour in (0, 6, 12, 18):
                t = d + hour * cal.HOUR
                if t not in primary:
                    if t in marks:
                        raise ValueError("Overlapping event hours")
                    marks[t] = name
            d += timedelta(days=1)
    return marks

def save(path, packet):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(packet, sort_keys=True, separators=(",", ":")) + "\n")
    tmp.replace(path)

def acquire(path, workers):
    marks = sorted(event_marks())
    archive.STATIONS = cal.STATIONS
    packet = json.loads(path.read_text()) if path.exists() else {"forecast": {}, "observation": {}}
    tasks = [(t - lead * cal.HOUR, lead) for t in marks for lead in cal.LEADS]
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = {}
        for s in cal.STATIONS:
            key = f"2025/{s['isd']}.csv"
            if "sha256" not in packet["observation"].get(key, {}):
                futures[pool.submit(cal.observations, (s, 2025, marks))] = "observation"
        for run, lead in tasks:
            key = archive.archive_key(run, lead)
            if "stations" not in packet["forecast"].get(key, {}):
                futures[pool.submit(archive.fetch_forecast, (run, lead))] = "forecast"
        for future in as_completed(futures):
            kind = futures[future]
            key, result = future.result()
            packet[kind][key] = result
            save(path, packet)
            if len(packet["forecast"]) % 10 == 0:
                print(f"{len(packet['forecast'])}/{len(tasks)} fields; {len(packet['observation'])}/9 observations", flush=True)
    return packet

def fit(primary, special=False):
    from sklearn.linear_model import LogisticRegression
    from sklearn.pipeline import make_pipeline
    from sklearn.preprocessing import StandardScaler
    train = cal.pairs(primary, special, {y: cal.targets(y) for y in cal.YEARS if y < 2025})
    m = make_pipeline(StandardScaler(), LogisticRegression(C=1, max_iter=2000))
    m.fit([cal.features(r) for r in train], [r["observed"] < cal.OBS_LIMIT for r in train])
    return m, len(train)

def evaluate(primary, packet, special=False):
    import numpy as np
    marks = event_marks()
    sample = {2025: sorted(marks)}
    rows = cal.pairs(packet, special, sample)
    model, n = fit(primary, special)
    if not rows:
        raise ValueError("No matched observations")
    raw = {i for i, r in enumerate(rows) if r["forecast"] < cal.LIMIT}
    selected = cal.rank(model.predict_proba([cal.features(r) for r in rows])[:, 1], len(raw))
    a, b = cal.metrics(rows, raw), cal.metrics(rows, selected)
    blocks = {}
    deltas = []
    for name, *_ in EVENTS:
        indices = [i for i, r in enumerate(rows) if marks[archive.timestamp(r["time"])] == name]
        block = [rows[i] for i in indices]
        block_raw = cal.metrics(block, {j for j, i in enumerate(indices) if i in raw})
        block_cal = cal.metrics(block, {j for j, i in enumerate(indices) if i in selected})
        blocks[name] = {"raw": block_raw, "calibrated": block_cal}
        deltas.append(block_cal["hits"] - block_raw["hits"])
    rng = np.random.default_rng(20251227)
    boot = rng.choice(deltas, size=(3000, len(deltas)), replace=True).sum(axis=1)
    return {
        "train_rows": n, "expected_pairs": len(marks)*len(cal.STATIONS)*len(cal.LEADS),
        "coverage": cal.coverage(packet, special, sample)["2025"],
        "raw": a, "calibrated_equal_budget": b,
        "miss_reduction": (a["missed"]-b["missed"])/a["missed"] if a["missed"] else None,
        "unique_positive_station_hours": len({(r["station"],r["time"]) for r in rows if r["observed"] < cal.OBS_LIMIT}),
        "positive_event_blocks": sum(v["raw"]["positives"] > 0 for v in blocks.values()),
        "event_blocks": blocks, "hit_gain_event_bootstrap_95": list(map(float,np.quantile(boot,[.025,.975]))),
        "leave_one_event_out_hit_gain": {name: sum(deltas)-d for (name,*_),d in zip(EVENTS,deltas)},
    }

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--fetch", action="store_true")
    p.add_argument("--workers", type=int, default=12)
    p.add_argument("--packet", type=Path, default=HERE/"storm_packet.json")
    args = p.parse_args()
    if args.fetch:
        acquire(args.packet, args.workers)
        return
    packet = json.loads(args.packet.read_text())
    primary = json.loads((HERE/"calibration_packet.json").read_text())
    print(json.dumps({"event_hours": dict(Counter(event_marks().values())), "routine": evaluate(primary,packet), "speci_inclusive": evaluate(primary,packet,True)}, indent=2, sort_keys=True))

if __name__ == "__main__":
    main()
