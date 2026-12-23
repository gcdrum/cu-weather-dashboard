"""Experimental HRRR station soundings for TST only. Never writes PRD inputs."""
import argparse
import concurrent.futures
import datetime as dt
import json
import math
import re
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

UTC = dt.timezone.utc
STATIONS = {
    "ksgf": ("Springfield", 37.235, -93.389),
    "kjln": ("Joplin", 37.151, -94.498),
    "kbbg": ("Branson", 36.532, -93.200),
    "krog": ("Rogers", 36.372, -94.107),
    "kfyv": ("Fayetteville", 36.005, -94.170),
    "kaiz": ("Lake of the Ozarks", 38.096, -92.549),
    "kvih": ("Rolla / Vichy", 38.127, -91.769),
    "ktbn": ("Fort Leonard Wood", 37.741, -92.141),
}
# Fayetteville is ~98 miles from central Springfield; stations outside 100mi
# are filtered at runtime; missing station products are reported, never inferred.
CENTER = (37.209, -93.292)
ARCHIVE = "https://mtarchive.geol.iastate.edu"
SPC = "https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/SPC_wx_outlks/MapServer/3/query"


def distance(lat, lon):
    a, b = map(math.radians, (lat, CENTER[0]))
    d = math.sin((a-b)/2)**2 + math.cos(a)*math.cos(b)*math.sin(math.radians(lon-CENTER[1])/2)**2
    return 3958.8*2*math.asin(math.sqrt(d))


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "CU-TST-weather-soundings/1.0"})
    with urllib.request.urlopen(req, timeout=12) as response:
        return response.read().decode("utf-8")


def parse_bufkit(body):
    """Read wrapped BUFKIT sounding rows using declared SNPARM field order."""
    match = re.search(r"SNPARM\s*=\s*([^\r\n]+)", body)
    if not match:
        raise ValueError("No SNPARM header")
    fields = [x.strip() for x in match[1].split(";") if x.strip()]
    required = {"PRES", "TMPC", "DWPC", "DRCT", "SKNT", "HGHT"}
    if not required.issubset(fields):
        raise ValueError(f"Missing sounding fields: {required-set(fields)}")
    for block in re.split(r"(?m)^\s*STID\s*=", body)[1:]:
        stamp = re.search(r"\bTIME\s*=\s*(\d{6}/\d{4})", block)
        lead = re.search(r"\bSTIM\s*=\s*(\d+)", block)
        if not stamp or not lead:
            continue
        # Find column header (possibly wrapped); then consume only numeric lines.
        header = re.search(r"(?m)^\s*PRES\s+TMPC\b", block)
        # Some products use PRES TMPC TMWC..., others PRES THTA TMPC...
        if header is None:
            header = re.search(r"(?m)^\s*PRES\s+\w+", block)
        if header is None:
            continue
        tokens = block[header.start():].split()
        if tokens[:len(fields)] != fields:
            continue
        vals = []
        for token in tokens[len(fields):]:
            try:
                vals.append(float(token))
            except ValueError:
                break
        rows = [dict(zip(fields, vals[i:i+len(fields)]))
                for i in range(0, len(vals)-len(fields)+1, len(fields))]
        valid = dt.datetime.strptime(stamp[1], "%y%m%d/%H%M").replace(tzinfo=UTC)
        if rows:
            yield valid, int(lead[1]), rows


def screen(m):
    # Conditional environment screen only, not a probability or a warning.
    if any(m.get(k) is None for k in ("sbcape", "cin", "cape03", "lcl_m", "srh01", "shear01_kt", "shear06_kt")):
        return "unknown"
    if (0 < m["sbcape"] <= 500 and m["shear06_kt"] >= 35
            and m["shear01_kt"] >= 15 and m["srh01"] >= 100):
        return "HSLC signal"
    if m["sbcape"] > 0 and m["srh01"] >= 100 and m["shear06_kt"] >= 35:
        return "Sheared unstable"
    if m["sbcape"] == 0 and m["shear06_kt"] >= 35:
        return "Strong shear; surface stable"
    return "Screen not met"


def analyze(rows):
    import numpy as np
    import metpy.calc as mp
    from metpy.units import units
    cols = ["PRES","TMPC","DWPC","DRCT","SKNT","HGHT"]
    values = np.asarray([[r[k] for k in cols] for r in rows], dtype=float)
    if not len(values) or not np.all(np.isfinite(values[0])) or np.any(values[0] <= -9000):
        raise ValueError("Missing surface profile")
    values = values[np.all(np.isfinite(values) & (values > -9000), axis=1)]
    p,t,td,d,s,z = values.T
    # Reject invalid/non-monotonic data rather than silently computing from it.
    keep = np.r_[True, (np.diff(p)<0)&(np.diff(z)>0)]
    p,t,td,d,s,z = (v[keep] for v in (p,t,td,d,s,z))
    z = z-z[0]
    if len(p)<20 or np.any(np.diff(p)>=0) or np.any(np.diff(z)<=0) or z[-1]<6000 or p[-1]>300 or np.any(s<0) or np.any((d<0)|(d>360)):
        raise ValueError("Incomplete vertical profile")
    P=p*units.hPa; T=t*units.degC; TD=np.minimum(td,t)*units.degC
    Z=z*units.m
    U,V=mp.wind_components(s*units.knots,d*units.degrees)
    U=U.to("m/s"); V=V.to("m/s")
    cape,cin=mp.surface_based_cape_cin(P,T,TD)
    parcel=mp.parcel_profile(P,T[0],TD[0]).to("degC")
    lp,_=mp.lcl(P[0],T[0],TD[0])
    lcl=float(np.interp(np.log(lp.magnitude),np.log(p[::-1]),z[::-1])) if p[-1]<=lp.magnitude<=p[0] else None
    # Positive buoyancy integral from surface to 3 km AGL, including virtual
    # temperature correction; label explicitly as a layer approximation.
    env=mp.virtual_temperature_from_dewpoint(P,T,TD).to("kelvin")
    r0=mp.saturation_mixing_ratio(P[0],TD[0])
    rparcel=np.where(p>=lp.magnitude,r0.magnitude,mp.saturation_mixing_ratio(P,parcel).magnitude)*units.dimensionless
    pv=mp.virtual_temperature(parcel,rparcel).to("kelvin")
    buoy=9.80665*((pv-env)/env).magnitude
    zz=np.r_[z[z<3000],3000.]
    ll=float(np.trapezoid(np.maximum(0,np.interp(zz,z,buoy)),zz))
    rm,_,mean=mp.bunkers_storm_motion(P,U,V,Z)
    def srh(depth):
        return mp.storm_relative_helicity(Z,U,V,depth*units.m,storm_u=rm[0],storm_v=rm[1])[2].magnitude
    def shear(depth):
        u,v=mp.bulk_shear(P,U,V,height=Z,depth=depth*units.m)
        return mp.wind_speed(u,v).to("knots").magnitude
    def clean(n):
        return round(float(n),1) if n is not None and math.isfinite(float(n)) else None
    m={k:clean(v) for k,v in dict(sbcape=cape.magnitude,cin=cin.magnitude,cape03=ll,lcl_m=lcl,
        srh01=srh(1000),srh03=srh(3000),shear01_kt=shear(1000),shear03_kt=shear(3000),shear06_kt=shear(6000),
        storm_u=rm[0].magnitude,storm_v=rm[1].magnitude,mean_u=mean[0].magnitude,mean_v=mean[1].magnitude).items()}
    return {"metrics":m,"screen":screen(m),"profile":[[clean(v) for v in row] for row in
        zip(p,t,td,z,U.magnitude,V.magnitude,parcel.magnitude)]}


def candidate_cycles(now):
    # The archive may publish the prior hourly run before the old two-hour delay.
    # Try every recent cycle, newest first; the file itself determines availability.
    base=now.replace(minute=0,second=0,microsecond=0)
    return [base-dt.timedelta(hours=back) for back in range(9)]


def station_run(code, now, horizon):
    best={}
    errors=[]
    for cycle in candidate_cycles(now):
        url=f"{ARCHIVE}/{cycle:%Y/%m/%d}/bufkit/{cycle:%H}/hrrr/hrrr_{code}.buf"
        try:
            profiles=list(parse_bufkit(fetch(url)))
            if not profiles:
                raise ValueError("No parsed profiles")
            for valid,lead,rows in profiles:
                if valid-dt.timedelta(hours=lead)!=cycle or not now-dt.timedelta(hours=1)<=valid<=now+dt.timedelta(hours=horizon):
                    continue
                stamp=valid.isoformat()
                if stamp in best:
                    continue
                try:
                    best[stamp]=dict(analyze(rows),time=stamp,cycle=cycle.isoformat(),lead=lead,source=url)
                except Exception as exc:
                    errors.append(f"{cycle:%HZ} f{lead}: {exc}")
            if len(best)>=horizon:
                break
        except urllib.error.HTTPError as exc:
            errors.append(f"{cycle:%HZ}: {exc}")
            if exc.code == 429:
                # Do not hammer the archive; retain previous valid hours on throttling.
                break
        except Exception as exc:
            errors.append(f"{cycle:%HZ}: {exc}")
    return {"hours":[best[k] for k in sorted(best)],"errors":errors[:8]}


def outlook(lat,lon):
    query=urllib.parse.urlencode(dict(f="json",where="1=1",geometry=f"{lon},{lat}",
        geometryType="esriGeometryPoint",inSR=4326,spatialRel="esriSpatialRelIntersects",
        outFields="*",returnGeometry="false"))
    try:
        d=json.loads(fetch(SPC+"?"+query))
        if not isinstance(d.get("features"),list):
            raise ValueError(str(d)[:150])
        return {"status":"ok","features":[x["attributes"] for x in d["features"]]}
    except Exception as exc:
        return {"status":"unavailable","error":str(exc)}


def retain_recent_hours(previous, incoming, now):
    """Retain compact, verified cycle-specific metrics without duplicating profiles."""
    kept={}
    for r in [*previous.get("recent_hours",[]),*previous.get("hours",[]),*incoming]:
        try:
            valid=dt.datetime.fromisoformat(r["time"])
            cycle=dt.datetime.fromisoformat(r["cycle"])
            if not now-dt.timedelta(hours=6)<=cycle<=now or not now-dt.timedelta(hours=1)<=valid<=now+dt.timedelta(hours=18):
                continue
            if not isinstance(r.get("metrics"),dict):continue
            kept[(r["time"],r["cycle"])]= {k:r[k] for k in ("time","cycle","lead","screen","metrics","source") if k in r}
        except (ValueError,KeyError,TypeError):continue
    return [kept[k] for k in sorted(kept)]


def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--as-of", help="Historical UTC time; writes separate file, no current SPC query")
    ap.add_argument("--output",default="tst_soundings.json")
    args=ap.parse_args()
    now=dt.datetime.fromisoformat(args.as_of).astimezone(UTC) if args.as_of else dt.datetime.now(UTC)
    if args.as_of and args.output=="tst_soundings.json":
        ap.error("Historical runs require separate --output")
    path=Path(args.output)
    prior=json.loads(path.read_text()) if path.exists() else {}
    sites={}
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        jobs={pool.submit(station_run,k,now,18):k for k,v in STATIONS.items() if distance(*v[1:])<=100}
        for job in concurrent.futures.as_completed(jobs):
            k=jobs[job];name,lat,lon=STATIONS[k]
            d=job.result()
            merged={r["time"]:r for r in prior.get("sites",{}).get(k,{}).get("hours",[])
                    if now-dt.timedelta(hours=1)<=dt.datetime.fromisoformat(r["time"])<=now+dt.timedelta(hours=18)}
            for r in d["hours"]:
                if r["time"] not in merged or r["cycle"]>=merged[r["time"]]["cycle"]:
                    merged[r["time"]]=r
            d.update(name=name,lat=lat,lon=lon,distance_mi=round(distance(lat,lon)),
                     hours=[merged[t] for t in sorted(merged)],
                     recent_hours=retain_recent_hours(prior.get("sites",{}).get(k,{}),d["hours"],now),
                     spc={"status":"historical not queried"} if args.as_of else outlook(lat,lon))
            sites[k]=d
    payload={"schema":1,"checked_at":now.isoformat(),"source":"HRRR BUFKIT via IEM MTArchive",
             "sites":sites,"profile_columns":["pressure_hPa","temperature_C","dewpoint_C","height_AGL_m","u_ms","v_ms","parcel_C"],
             "status":"partial" if any(not s["hours"] for s in sites.values()) else "available"}
    if not any(s["hours"] for s in sites.values()):
        payload["status"]="unavailable"
    tmp=path.with_suffix(".tmp");tmp.write_text(json.dumps(payload,allow_nan=False,separators=(",",":"))+"\n");tmp.replace(path)
    print(payload["status"],{k:len(v["hours"]) for k,v in sites.items()})
    if payload["status"]=="unavailable":
        raise SystemExit("No valid HRRR sounding available; inspect station errors")


if __name__=="__main__":
    main()
