"""Native HRRR surface-ingredient fallback, independent of BUFKIT/PRD.
Only unambiguous physical units are decoded. No reconstructed vertical sounding.
"""
import argparse
import concurrent.futures
import datetime as dt
import json
import math
import urllib.request
from pathlib import Path
from eccodes import codes_new_from_message, codes_get, codes_grib_find_nearest_multiple, codes_release

UTC=dt.timezone.utc
BASE='https://noaa-hrrr-bdp-pds.s3.amazonaws.com'
# Fields validated in the NOAA index and actual GRIB messages.
FIELDS={
    'sbcape':('CAPE:surface','J kg**-1'),
    'cin':('CIN:surface','J kg**-1'),
    'cape03':('CAPE:0-3000 m above ground','J kg**-1'),
    'srh01':('HLCY:1000-0 m above ground','m**2 s**-2'),
    'srh03':('HLCY:3000-0 m above ground','m**2 s**-2'),
}
SITES=[
    ('east_profile','East Springfield sounding point',37.18,-93.21,True),
    ('ksgf','Springfield airport',37.235,-93.389,True),
    ('nw','NW / Willard',37.258,-93.405,True),('n','North',37.290,-93.310,True),
    ('ne','NE / Strafford',37.258,-93.190,True),('w','West',37.221,-93.395,True),
    ('central','Central Springfield',37.209,-93.292,True),('e','East',37.215,-93.210,True),
    ('sw','SW / Republic',37.170,-93.392,True),('s','South / Battlefield',37.150,-93.292,True),
    ('se','SE',37.155,-93.220,True),('fsw','Far South / West',37.095,-93.405,True),
    ('fsc','Far South / Central',37.088,-93.300,True),('fse','Far South / East',37.095,-93.220,True),
    ('kjln','Joplin',37.151,-94.498,False),('kbbg','Branson',36.532,-93.200,False),
    ('krog','Rogers',36.372,-94.107,False),('kfyv','Fayetteville',36.005,-94.170,False),
    ('kaiz','Lake of the Ozarks',38.096,-92.549,False),('ktbn','Fort Leonard Wood',37.741,-92.141,False),
]
def get(url,headers=None):
    with urllib.request.urlopen(urllib.request.Request(url,headers=headers or {}),timeout=16) as r:
        return r.status,r.read()

def find_ranges(index,lead):
    lines=index.splitlines()
    out={}
    for i,line in enumerate(lines[:-1]):
        for k,(field,unit) in FIELDS.items():
            if f':{field}:' in line and (f':{lead} hour fcst:' in line or (lead==0 and ':anl:' in line)):
                out[k]=(int(line.split(':')[1]),int(lines[i+1].split(':')[1])-1)
    return out

def fetch_run(cycle,valid):
    lead=int((valid-cycle).total_seconds()/3600)
    if not 0<=lead<=18:return None
    url=f'{BASE}/hrrr.{cycle:%Y%m%d}/conus/hrrr.t{cycle:%H}z.wrfsfcf{lead:02d}.grib2'
    try:
        _,index=get(url+'.idx')
        ranges=find_ranges(index.decode(),lead)
        if len(ranges)!=len(FIELDS):return None
        values={}
        for k,(a,b) in ranges.items():
            status,buf=get(url,{'Range':f'bytes={a}-{b}'})
            if status!=206 or len(buf)!=b-a+1:return None
            g=codes_new_from_message(buf)
            try:
                if codes_get(g,'units')!=FIELDS[k][1]:return None
                if int(codes_get(g,'dataDate'))!=int(cycle.strftime('%Y%m%d')) or int(codes_get(g,'dataTime'))!=int(cycle.strftime('%H%M')):return None
                if int(codes_get(g,'validityDate'))!=int(valid.strftime('%Y%m%d')) or int(codes_get(g,'validityTime'))!=int(valid.strftime('%H%M')):return None
                vals={}
                nearest=codes_grib_find_nearest_multiple(g,False,[s[2] for s in SITES],[s[3] for s in SITES])
                for (code,name,lat,lon,local),v in zip(SITES,nearest):
                    if math.isfinite(float(v['value'])) and abs(float(v['value']))<100000:
                        vals[code]=round(float(v['value']),1)
                values[k]=vals
            finally:codes_release(g)
        rows={}
        for code,name,lat,lon,local in SITES:
            if all(code in values[k] for k in FIELDS):
                m={k:values[k][code] for k in FIELDS}
                if m['sbcape']>=0 and m['cape03']>=0:rows[code]=m
        return {'cycle':cycle.isoformat(),'lead':lead,'source':url,'sites':rows} if rows else None
    except Exception as e:
        print(f'{cycle:%HZ} valid {valid:%H}Z: {str(e)[:160]}',flush=True)
        return None

def select(valid,now,echo_cycle):
    base=now.replace(minute=0,second=0,microsecond=0)
    cycles=[base-dt.timedelta(hours=i) for i in range(5) if base-dt.timedelta(hours=i)<=valid]
    rows=[]
    for c in cycles:
        r=fetch_run(c,valid)
        if r:
            rows.append(r)
            break
    if echo_cycle and echo_cycle<=valid and now-dt.timedelta(hours=6)<=echo_cycle<=now and all(r['cycle']!=echo_cycle.isoformat() for r in rows):
        r=fetch_run(echo_cycle,valid)
        if r:rows.append(r)
    return {'time':valid.isoformat(),'cycles':rows}

def main():
    p=argparse.ArgumentParser()
    p.add_argument('--now')
    p.add_argument('--hours',type=int,default=8)
    p.add_argument('--cycle')
    p.add_argument('--valid')
    p.add_argument('--output',default='tst_native_ingredients.json')
    a=p.parse_args()
    now=dt.datetime.fromisoformat(a.now).astimezone(UTC) if a.now else dt.datetime.now(UTC)
    if bool(a.cycle)!=bool(a.valid):p.error('--cycle and --valid required together')
    echo={}
    try:
        for r in json.loads(Path('reflectivity.json').read_text()):
            if r.get('model')=='hrrr':
                v=dt.datetime.fromisoformat(r['time'])
                c=dt.datetime.fromisoformat(r.get('source_cycle') or r['cycle'])
                echo[v]=max(c,echo.get(v,c))
    except Exception:pass
    if a.cycle:
        c=dt.datetime.fromisoformat(a.cycle).astimezone(UTC);v=dt.datetime.fromisoformat(a.valid).astimezone(UTC)
        r=fetch_run(c,v);rows=[{'time':v.isoformat(),'cycles':[r] if r else []}]
    else:
        start=now.replace(minute=0,second=0,microsecond=0)
        times=[start+dt.timedelta(hours=i) for i in range(a.hours+1)]
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            rows=list(pool.map(lambda v:select(v,now,echo.get(v)),times))
    out={'schema':1,'checked_at':now.isoformat(),'source':'NOAA HRRR native wrfsfc GRIB2','status':'partial' if any(not r['cycles'] for r in rows) or a.cycle else 'available','target_hours':len(rows),'complete_hours':sum(bool(r['cycles']) for r in rows),'sites':{c:{'name':n,'lat':lat,'lon':lon,'local':local} for c,n,lat,lon,local in SITES},'hours':rows}
    path=Path(a.output);tmp=path.with_suffix('.tmp');tmp.write_text(json.dumps(out,separators=(',',':'),allow_nan=False)+'\n');tmp.replace(path)
    print(f"{out['complete_hours']}/{len(rows)} hourly records")
    if not out['complete_hours']:raise SystemExit(1)
if __name__=='__main__':main()
