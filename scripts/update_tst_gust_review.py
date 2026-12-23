"""TST-only native HRRR subhourly gust audit. No production inputs are written."""
import argparse
import concurrent.futures
import datetime as dt
import json
import math
import urllib.request
from pathlib import Path
from eccodes import codes_new_from_message, codes_grib_find_nearest, codes_release, codes_get

UTC = dt.timezone.utc
POINTS = [(37.258,-93.405),(37.290,-93.310),(37.258,-93.190),(37.221,-93.395),
          (37.209,-93.292),(37.215,-93.210),(37.170,-93.392),(37.150,-93.292),
          (37.155,-93.220),(37.095,-93.405),(37.088,-93.300),(37.095,-93.220)]

def get(url, headers=None):
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers or {}), timeout=18) as r:
        return r.status, r.read()

def fetch_hour(cycle, hour, target):
    url = f'https://noaa-hrrr-bdp-pds.s3.amazonaws.com/hrrr.{cycle:%Y%m%d}/conus/hrrr.t{cycle:%H}z.wrfsubhf{hour:02d}.grib2'
    try:
        _, raw = get(url+'.idx')
        lines = raw.decode().splitlines()
    except Exception:
        return []
    result = []
    for i, line in enumerate(lines[:-1]):
        if ':GUST:surface:' not in line:
            continue
        label = line.split(':GUST:surface:')[1].split(':')[0].split()
        try:
            lead = int(label[0])*(60 if label[1]=='hour' else 1)
            if label[1] not in ('min','hour'): continue
            valid = cycle+dt.timedelta(minutes=lead)
            if valid not in target: continue
            start,end = int(line.split(':')[1]),int(lines[i+1].split(':')[1])-1
            status,buf = get(url,{'Range':f'bytes={start}-{end}'})
            if status!=206 or len(buf)!=end-start+1: continue
            result.append((cycle,valid,buf))
        except Exception:
            continue
    return result

def main():
    p=argparse.ArgumentParser()
    p.add_argument('--now',help='UTC ISO time for reproducible backtests')
    p.add_argument('--hours',type=int,default=8)
    p.add_argument('--output',default='tst_gust_review.json')
    a=p.parse_args()
    now=dt.datetime.fromisoformat(a.now).astimezone(UTC) if a.now else dt.datetime.now(UTC)
    base=now.replace(minute=0,second=0,microsecond=0)
    first=now.replace(minute=now.minute//15*15,second=0,microsecond=0)
    targets={first+dt.timedelta(minutes=15*i) for i in range(a.hours*4+1)}
    cycles=[base-dt.timedelta(hours=i) for i in range(5)]
    jobs=[]
    for cycle in cycles:
        hs={math.ceil((v-cycle).total_seconds()/3600) for v in targets}
        jobs.extend((cycle,h,targets) for h in hs if 1<=h<=18)
    rows={}
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
        for f in concurrent.futures.as_completed([pool.submit(fetch_hour,*j) for j in jobs]):
            for cycle,valid,buf in f.result():
                g=None
                try:
                    g=codes_new_from_message(buf)
                    if codes_get(g,'units')!='m s**-1': continue
                    # Messages must agree with the indexed forecast run/valid time.
                    if int(codes_get(g,'dataDate'))!=int(cycle.strftime('%Y%m%d')) or int(codes_get(g,'dataTime'))!=int(cycle.strftime('%H%M')): continue
                    if int(codes_get(g,'validityDate'))!=int(valid.strftime('%Y%m%d')) or int(codes_get(g,'validityTime'))!=int(valid.strftime('%H%M')): continue
                    vals=[float(codes_grib_find_nearest(g,y,x)[0]['value'])*2.2369362921 for y,x in POINTS]
                    if not all(math.isfinite(v) and 0<=v<200 for v in vals): continue
                    rows.setdefault(valid.isoformat(),{})[cycle.isoformat()]={'cycle':cycle.isoformat(),'peak_mph':round(max(vals),2),'gust_mph':[round(v,2) for v in vals]}
                except Exception:
                    continue
                finally:
                    if g is not None: codes_release(g)
    hours=[{'time':v.isoformat(),'cycles':sorted(rows.get(v.isoformat(),{}).values(),key=lambda r:r['cycle'],reverse=True)} for v in sorted(targets)]
    out={'schema':1,'checked_at':now.isoformat(),'source':'NOAA HRRR wrfsubhf GRIB2 GUST surface','hours':hours,'target_hours':a.hours,'complete_intervals':sum(len(r['cycles'])>=3 for r in hours)}
    path=Path(a.output); tmp=path.with_suffix('.tmp');tmp.write_text(json.dumps(out,separators=(',',':'))+'\n');tmp.replace(path)
    print(f"{out['complete_intervals']}/{len(hours)} intervals with 3+ verified cycles")
if __name__=='__main__': main()
