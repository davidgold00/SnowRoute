"""Offline station-hour HRRR visibility calibration; no live app changes."""
import argparse
import csv
import io
import json
import math
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
import run as archive

HERE = Path(__file__).parent
STATIONS = [
    ("KCLE", "72524014820", 41.406, -81.852, "Lake Erie"),
    ("KERI", "72526014860", 42.080, -80.182, "Lake Erie"),
    ("KBUF", "72528014733", 42.940, -78.736, "Lake Erie"),
    ("KORD", "72530094846", 41.978, -87.904, "Upper Midwest"),
    ("KMKE", "72640014839", 42.947, -87.897, "Upper Midwest"),
    ("KMSP", "72658014922", 44.883, -93.229, "Upper Midwest"),
    ("KBOS", "72509014739", 42.365, -71.009, "New England"),
    ("KBDL", "72508014740", 41.939, -72.683, "New England"),
    ("KALB", "72518014735", 42.749, -73.802, "New England"),
]
STATIONS = [dict(zip(("code", "isd", "lat", "lon", "region"), s)) for s in STATIONS]
YEARS = (2023, 2024, 2025)
LEADS = (2, 4, 6)
HOUR = timedelta(hours=1)
LIMIT = 1609.344
OBS_LIMIT = 1609  # ISD is integer metres; exactly one mile rounds to 1609.

def targets(year):
    # Fixed calendar, not selected on observed weather or forecast errors.
    start = datetime(year, 1, 1, tzinfo=timezone.utc)
    return [start + timedelta(days=d, hours=(0, 6, 12, 18)[i % 4])
            for i, d in enumerate(range(0, 59, 2))]

def match(rows, mark, speci=False):
    kinds = {"FM-15", "FM-16"} if speci else {"FM-15"}
    valid = [r for r in rows if r[3] in kinds and abs(r[0]-mark) <= HOUR/2]
    return min(valid, key=lambda r: (abs(r[0]-mark), r[0], r[3] != "FM-15", r[1]), default=None)

def observations(task):
    st, year, *requested = task
    marks = requested[0] if requested else targets(year)
    key = f"{year}/{st['isd']}.csv"
    try:
        with archive.get(f"{archive.OBS_ROOT}/{key}") as response:
            body = response.content
        rows = []
        for row in csv.DictReader(io.StringIO(body.decode("utf-8-sig"))):
            v = row["VIS"].split(",")
            # ISD quality code 1/5: passed all QC; reject suspect/unchecked.
            if len(v)>1 and v[0].isdigit() and v[1] in {"1", "5"} and int(v[0])<=160000:
                rows.append((archive.timestamp(row["DATE"]), int(v[0]), v[1], row["REPORT_TYPE"]))
        def selected(special):
            return {t.isoformat(): [r[0].isoformat(), *r[1:]]
                    for t in marks if (r:=match(rows,t,special))}
        return key, {"sha256":archive.sha(body),"routine":selected(False),"inclusive":selected(True)}
    except Exception as exc:
        return key, {"error": str(exc)}

def acquire(workers):
    archive.STATIONS = STATIONS
    tasks = [(t-HOUR*l,l) for y in YEARS for t in targets(y) for l in LEADS]
    with ThreadPoolExecutor(max_workers=workers) as pool:
        obs = dict(pool.map(observations, [(s,y) for s in STATIONS for y in YEARS]))
        forecast = {}
        for k,v in pool.map(archive.fetch_forecast,tasks):
            forecast[k]=v
            if len(forecast)%30==0: print(f"{len(forecast)}/{len(tasks)} fields",flush=True)
    return {"forecast": forecast, "observation":obs}

def pairs(packet, special=False, sample=None):
    data=[]
    sample = {y: targets(y) for y in YEARS} if sample is None else sample
    for year, marks in sample.items():
        for t in marks:
            for st in STATIONS:
                o=packet["observation"].get(f"{year}/{st['isd']}.csv",{}).get("inclusive" if special else "routine",{}).get(t.isoformat())
                for lead in LEADS:
                    run=t-HOUR*lead
                    f=packet["forecast"].get(archive.archive_key(run,lead),{})
                    if not o or "stations" not in f or archive.timestamp(f["available_at_utc"])>run+2*HOUR:
                        continue
                    data.append(dict(year=year,date=t.date().isoformat(),time=t.isoformat(),station=st["code"],region=st["region"],lead=lead,forecast=f["stations"][st["code"]]["visibility_m"],observed=o[1]))
    return data

def coverage(packet, special=False, sample=None):
    from collections import Counter
    counts={}
    sample = {y: targets(y) for y in YEARS} if sample is None else sample
    for year, marks in sample.items():
        c=Counter()
        for t in marks:
            for st in STATIONS:
                obs=packet["observation"].get(f"{year}/{st['isd']}.csv",{}).get("inclusive" if special else "routine",{}).get(t.isoformat())
                for lead in LEADS:
                    run=t-HOUR*lead
                    f=packet["forecast"].get(archive.archive_key(run,lead),{})
                    if not obs: c["missing_observation"]+=1
                    elif "stations" not in f: c["missing_forecast"]+=1
                    elif archive.timestamp(f["available_at_utc"])>run+2*HOUR: c["late_archive_receipt"]+=1
                    else: c["matched"]+=1
        counts[str(year)]=dict(c)
    return counts

def features(row):
    return [math.log1p(row["forecast"]),row["lead"],int(row["region"]=="Lake Erie"),int(row["region"]=="Upper Midwest")]

def metrics(rows, selected):
    tp=sum(r["observed"]<OBS_LIMIT and i in selected for i,r in enumerate(rows))
    positives=sum(r["observed"]<OBS_LIMIT for r in rows)
    return dict(rows=len(rows), positives=positives, alerts=len(selected), hits=tp, missed=positives-tp, false_alerts=len(selected)-tp)

def rank(scores,k):
    return set(sorted(range(len(scores)), key=lambda i:(-scores[i],i))[:k])

def evaluate(packet, special=False):
    from sklearn.linear_model import LogisticRegression
    from sklearn.preprocessing import StandardScaler
    from sklearn.pipeline import make_pipeline
    import numpy as np
    rows=pairs(packet,special)
    train=[r for r in rows if r["year"]<2025]
    test=[r for r in rows if r["year"]==2025]
    if not train or not test or len({r["observed"]<OBS_LIMIT for r in train})<2:
        return {"status":"insufficient_data","train_rows":len(train),"test_rows":len(test)}
    model=make_pipeline(StandardScaler(),LogisticRegression(C=1,max_iter=2000))
    model.fit([features(r) for r in train],[r["observed"]<OBS_LIMIT for r in train])
    p=model.predict_proba([features(r) for r in test])[:,1]
    raw={i for i,r in enumerate(test) if r["forecast"]<LIMIT}
    selected=rank(p,len(raw))
    # Select a simple scalar cutoff on 2023, validate on 2024 (not 2025).
    development=[r for r in train if r["year"]==2023]
    validation=[r for r in train if r["year"]==2024]
    def balanced(rs,threshold):
        a=metrics(rs,{i for i,r in enumerate(rs) if r["forecast"]<threshold})
        return (a["hits"]/max(a["positives"],1)+(a["rows"]-a["positives"]-a["false_alerts"])/max(a["rows"]-a["positives"],1))/2
    cutoff=max((500,1000,1609.344,2500,4000,6000,10000),key=lambda c:balanced(development,c))
    a,b=metrics(test,raw),metrics(test,selected)
    # Resample calendar-week clusters, retaining correlated stations and leads.
    dates=sorted({r["date"] for r in test})
    def week(r): return datetime.fromisoformat(r["date"]).isocalendar().week
    weeks=sorted({week(r) for r in test})
    delta=np.array([sum((int(i in selected)-int(i in raw)) for i,r in enumerate(test) if week(r)==w and r["observed"]<OBS_LIMIT) for w in weeks])
    rng=np.random.default_rng(20251226)
    boot=rng.choice(delta,size=(3000,len(delta)),replace=True).sum(axis=1)
    return {"train_rows":len(train),"train_positives":sum(r["observed"]<OBS_LIMIT for r in train),
            "test_days":len(dates),"test_expected_pairs":len(targets(2025))*len(STATIONS)*len(LEADS),
            "raw":a,"calibrated_equal_budget":b,"miss_reduction":(a["missed"]-b["missed"])/a["missed"] if a["missed"] else None,
            "hit_gain_week_bootstrap_95":list(map(float,np.quantile(boot,[.025,.975]))),
            "simple_threshold_m":cutoff,"simple_2024":metrics(validation,{i for i,r in enumerate(validation) if r["forecast"]<cutoff}),
            "simple_2025":metrics(test,{i for i,r in enumerate(test) if r["forecast"]<cutoff}),
            "regions":{region:{name:metrics([r for r in test if r["region"]==region],{j for j,i in enumerate([i for i,r in enumerate(test) if r["region"]==region]) if i in idx}) for name,idx in [("raw",raw),("calibrated",selected)]} for region in sorted({r["region"] for r in test})},
            "gate_met":bool(a["missed"] and (a["missed"]-b["missed"])/a["missed"]>=.25 and np.quantile(boot,.025)>0 and a["positives"]>=30 and len({r["date"] for r in test if r["observed"]<OBS_LIMIT})>=5)}

def main():
    p=argparse.ArgumentParser(); p.add_argument("--fetch",action="store_true"); p.add_argument("--workers",type=int,default=12); p.add_argument("--packet",type=Path,default=HERE/"calibration_packet.json")
    args=p.parse_args()
    if args.fetch:
        packet=acquire(args.workers)
        args.packet.write_text(json.dumps(packet,sort_keys=True,separators=(",",":"))+"\n")
    packet=json.loads(args.packet.read_text())
    print(json.dumps({"routine":evaluate(packet),"speci_inclusive":evaluate(packet,True),"coverage_routine":coverage(packet),"coverage_speci_inclusive":coverage(packet,True)},indent=2,sort_keys=True))
if __name__=="__main__": main()
