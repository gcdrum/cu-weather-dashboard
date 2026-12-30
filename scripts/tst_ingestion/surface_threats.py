"""Fetch independent TST surface guidance, never replace missing values with zero."""
import json
import math
import os
from datetime import datetime, timezone
from pathlib import Path
import requests

POINTS = [(37.258,-93.405),(37.290,-93.310),(37.258,-93.190),
          (37.221,-93.395),(37.209,-93.292),(37.215,-93.210),
          (37.170,-93.392),(37.150,-93.292),(37.155,-93.220),
          (37.095,-93.405),(37.088,-93.300),(37.095,-93.220)]
OUT = Path("tst-data/surface_threats.json")
MODELS = {"hrrr":"ncep_hrrr_conus","gfs":"gfs_global"}

def numeric(v):
    return v if type(v) in (int,float) and math.isfinite(v) else None

def decode(payload):
    if not isinstance(payload,list) or len(payload)!=len(POINTS):
        raise ValueError("expected all 12 point responses in request order")
    rows = {}
    for i,point in enumerate(payload):
        units = point.get("hourly_units") or {}
        if units.get("temperature_2m")!="°F" or units.get("precipitation")!="inch":
            raise ValueError("unexpected temperature/precipitation units")
        h = point.get("hourly") or {}
        ts,temps,precip = (h.get(k) or [] for k in ("time","temperature_2m","precipitation"))
        if not ts or len(ts)!=len(temps) or len(ts)!=len(precip):
            raise ValueError("missing/misaligned hourly values")
        for t,temp,p in zip(ts,temps,precip):
            row=rows.setdefault(t,{"time":t,"temperature_f":[None]*12,"precip_in":[None]*12})
            row["temperature_f"][i]=numeric(temp)
            row["precip_in"][i]=numeric(p) if numeric(p) is not None and p>=0 else None
    return sorted(rows.values(),key=lambda r:r["time"])

def main():
    try: previous=json.loads(OUT.read_text()).get("models",{})
    except (OSError,ValueError): previous={}
    models=dict(previous)
    errors={}
    for name,api in MODELS.items():
        try:
            r=requests.get("https://api.open-meteo.com/v1/gfs",params={
                "latitude":",".join(str(p[0]) for p in POINTS),
                "longitude":",".join(str(p[1]) for p in POINTS),
                "hourly":"temperature_2m,precipitation","models":api,
                "temperature_unit":"fahrenheit","precipitation_unit":"inch",
                "timezone":"UTC","forecast_days":3},timeout=(5,30))
            r.raise_for_status()
            rows=decode(r.json())
            now=datetime.now(timezone.utc)
            if not any(sum(v is not None for v in row["temperature_f"])>=10 and
                       sum(v is not None for v in row["precip_in"])>=10 and
                       datetime.fromisoformat(row["time"]).replace(tzinfo=timezone.utc)>=now
                       for row in rows): raise ValueError("no future rows with usable coverage")
            models[name]={"updated":now.isoformat(),"source":"Open-Meteo "+api+" forecast (cycle unverified)","hours":rows}
        except (ValueError,requests.RequestException,TypeError,KeyError) as e:
            errors[name]=str(e)[:300]
            print(name,errors[name])
    if not models: raise RuntimeError("no valid surface guidance; no file published")
    OUT.parent.mkdir(parents=True,exist_ok=True)
    temp=OUT.with_suffix(".tmp")
    temp.write_text(json.dumps({"schema":1,"checked_at":datetime.now(timezone.utc).isoformat(),"models":models,"errors":errors},allow_nan=False)+"\n")
    os.replace(temp,OUT)
if __name__=="__main__": main()
