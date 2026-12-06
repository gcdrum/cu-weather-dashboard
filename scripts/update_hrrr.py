"""NOAA HRRR numerical reflectivity and 10-m gust/velocity for CU dashboard.
Uses NOAA's public HRRR S3 GRIB2 byte ranges; no rendered map imagery.
Requires: requests, numpy, eccodes, system libeccodes.
"""
import json, re, tempfile, time
from datetime import datetime, timedelta, timezone
from pathlib import Path
import numpy as np
import requests
from eccodes import (codes_grib_new_from_file, codes_get_array, codes_release, codes_get,
                     codes_new_from_message, codes_grib_find_nearest)



def merge_model_records(path, model, fresh, min_count):
    """Preserve other models, reject malformed or regressive same-cycle updates."""
    if len(fresh) < min_count:
        raise RuntimeError(f'{model}: only {len(fresh)} records, minimum {min_count}')
    existing = json.loads(path.read_text()) if path.exists() else []
    if not isinstance(existing, list):
        raise RuntimeError('Existing reflectivity.json is not a list')
    def check(r):
        if not isinstance(r,dict) or not isinstance(r.get('time'),str) or not isinstance(r.get('model'),str):
            raise RuntimeError('Malformed reflectivity record')
        if r['model'] in ('gfs','hrrr'):
            zones=r.get('zones')
            if not isinstance(zones,dict) or not all(k in zones for k in ('upstream_west','approach_west','springfield_area','downstream_east')):
                raise RuntimeError(f'Missing geographic zones in {r["model"]} record {r["time"]}')
            if not isinstance(r.get('peak'),dict) or not all(k in r['peak'] for k in ('lat','lon')):
                raise RuntimeError(f'Missing peak coordinates in {r["model"]} record {r["time"]}')
    for r in fresh: check(r)
    # Older files may contain legacy GFS records. Do not preserve them as if they were validated.
    other=[r for r in existing if isinstance(r,dict) and r.get('model') != model]
    for r in other: check(r)
    old=[r for r in existing if isinstance(r,dict) and r.get('model') == model]
    old_valid=[r for r in old if isinstance(r.get('zones'),dict) and isinstance(r.get('peak'),dict)]
    # Never regress to an older model cycle. Same-cycle partial retries retain full coverage.
    if old_valid and fresh[0]['time'] < old_valid[0]['time']:
        print(f'{model}: rejecting older cycle {fresh[0]["time"]}',flush=True)
        fresh=old_valid
    if old_valid and fresh[0]['time'] == old_valid[0]['time'] and len(fresh) < len(old_valid):
        print(f'{model}: retaining {len(old_valid)} existing records rather than {len(fresh)} incomplete same-cycle records',flush=True)
        fresh=old_valid
    combined=sorted(other+fresh,key=lambda r:(r['time'],r['model']))
    # Do not write until every model has passed validation.
    for r in combined: check(r)
    tmp=path.with_suffix('.json.tmp')
    tmp.write_text(json.dumps(combined,indent=2)+'\n')
    tmp.replace(path)
    print(f'Merged {len(fresh)} {model} + {len(other)} other-model records',flush=True)

ROOT='https://noaa-hrrr-bdp-pds.s3.amazonaws.com'
ZONES={'upstream_west':(-95.5,-94.0,35.5,39.0),'approach_west':(-94.0,-93.3,36.2,38.3),'springfield_area':(-93.6,-92.9,36.9,37.6),'downstream_east':(-92.9,-91.5,35.5,39.0)}
POINTS=[('NW / Willard side',37.258,-93.405),('North',37.290,-93.310),('NE / Strafford side',37.258,-93.190),('West',37.221,-93.395),('Central Springfield',37.209,-93.292),('East',37.215,-93.210),('SW / Republic side',37.170,-93.392),('South / Battlefield',37.150,-93.292),('SE',37.155,-93.220),('Far South / West',37.095,-93.405),('Far South / Central',37.088,-93.300),('Far South / East',37.095,-93.220)]
S=requests.Session(); S.headers['User-Agent']='CU-Weather-Dashboard/1.0 (public NOAA research)'
def get(url,**kw):
    for attempt in range(3):
        try:
            r=S.get(url,timeout=50,**kw);r.raise_for_status();return r
        except (requests.RequestException,ValueError):
            if attempt==2:raise
            time.sleep(2*(attempt+1))
def index_fields(root):
    lines=get(root+'.idx').text.splitlines();out=[]
    for i,line in enumerate(lines):
        parts=line.split(':',3)
        if len(parts)<4:continue
        try: start=int(parts[1])
        except ValueError:continue
        out.append((start,line))
    return out

def choose(fields,token):
    for i,(start,line) in enumerate(fields):
        # idx entries use :REFC:entire atmosphere: and :GUST:surface: etc.
        if re.search(r':'+re.escape(token)+r':',line):
            end=fields[i+1][0]-1 if i+1<len(fields) else None
            return start,end
    return None

def read_field(root,span):
    start,end=span
    if end is None:raise ValueError('Cannot range-fetch final GRIB field without an end offset')
    r=get(root,headers={'Range':f'bytes={start}-{end}'})
    if r.status_code!=206 or not r.content.startswith(b'GRIB'):raise ValueError('No GRIB byte-range response')
    with tempfile.NamedTemporaryFile(suffix='.grib2') as tmp:
        tmp.write(r.content);tmp.flush()
        with open(tmp.name,'rb') as fh:
            handle=codes_grib_new_from_file(fh)
            if handle is None:raise ValueError('GRIB decoder returned no field')
            try:
                lat=codes_get_array(handle,'latitudes');lon=codes_get_array(handle,'longitudes');val=codes_get_array(handle,'values')
                lon=np.where(lon>180,lon-360,lon)
                return lat,lon,val
            finally:codes_release(handle)

def read_field_metadata(root,span):
    """Inspect GRIB metadata rather than assuming a web-map color scale's units."""
    start,end=span
    if end is None: raise ValueError('Missing GRIB byte-range end')
    r=get(root,headers={'Range':f'bytes={start}-{end}'})
    if r.status_code!=206 or not r.content.startswith(b'GRIB'):
        raise ValueError('Invalid lightning GRIB byte-range response')
    with tempfile.NamedTemporaryFile(suffix='.grib2') as tmp:
        tmp.write(r.content);tmp.flush()
        with open(tmp.name,'rb') as fh:
            handle=codes_grib_new_from_file(fh)
            if handle is None: raise ValueError('Missing lightning GRIB message')
            try:
                metadata={}
                for key in ('shortName','name','units','stepType','stepRange','typeOfStatisticalProcessing'):
                    try: metadata[key]=str(codes_get(handle,key))
                    except Exception: pass
                return metadata
            finally: codes_release(handle)

def reflectivity(lat,lon,v):
    valid=(lat>=35.5)&(lat<=39)&(lon>=-95.5)&(lon<=-91.5)&np.isfinite(v)&(v>=-35)&(v<=90)
    # Negative dBZ denotes weak/no echoes, not a missing GRIB grid.\n    if not np.any(valid):raise ValueError('No valid regional REFC grid cells')
    ids=np.flatnonzero(valid);peak=ids[int(np.argmax(v[valid]))]
    zones={}
    for name,(w,e,s,n) in ZONES.items():
        m=valid&(lon>=w)&(lon<=e)&(lat>=s)&(lat<=n)
        zones[name]=round(max(0.0,float(np.max(v[m]))),1) if np.any(m) else None
    return {'dbz':round(max(0.0,float(np.max(v[valid]))),1),'zones':zones,'peak':{'lat':round(float(lat[peak]),3),'lon':round(float(lon[peak]),3)},'site_dbz':sample(lat,lon,v)}

def sample(lat,lon,v):
    out=[]
    for name,y,x in POINTS:
        distance=(lat-y)**2+((lon-x)*np.cos(np.deg2rad(y)))**2
        j=int(np.argmin(distance))
        z=float(v[j]);out.append(round(z,2) if np.isfinite(z) and abs(z)<1e6 else None)
    return out

def cycle_root(cycle,lead):
    return f'{ROOT}/hrrr.{cycle:%Y%m%d}/conus/hrrr.t{cycle:%H}z.wrfsfcf{lead:02d}.grib2'

def process(cycle,lead):
    root=cycle_root(cycle,lead);fields=index_fields(root)
    ref=choose(fields,'REFC');gust=choose(fields,'GUST');u=next((choose(fields,'UGRD') for _ in [0]),None);v=choose(fields,'VGRD')
    # Disambiguate 10-m winds from other levels.
    def wind_span(var):
        for i,(start,line) in enumerate(fields):
            if f':{var}:10 m above ground:' in line:
                return start,fields[i+1][0]-1 if i+1<len(fields) else None
        return None
    u=wind_span('UGRD');v=wind_span('VGRD')
    if not ref or not gust or not u or not v:raise ValueError('Missing REFC/GUST/10-m UGRD/VGRD in HRRR index')
    a,b,c=read_field(root,ref);rf=reflectivity(a,b,c)
    a,b,g=read_field(root,gust);gusts=sample(a,b,g)
    a,b,uu=read_field(root,u);upts=sample(a,b,uu)
    a,b,vv=read_field(root,v);vpts=sample(a,b,vv)
    winds=[round((x*x+y*y)**.5,2) if x is not None and y is not None else None for x,y in zip(upts,vpts)]
    valid=cycle+timedelta(hours=lead)
    return ({'model':'hrrr','time':valid.isoformat(),'dbz':rf['dbz'],'zone':'regional','zones':rf['zones'],'peak':rf['peak'],'site_dbz':rf['site_dbz'],'cycle':cycle.isoformat(),'lead':lead},
            {'time':valid.strftime('%Y-%m-%dT%H:%M'),'gust_ms':gusts,'wind_ms':winds})

def read_qlcs_cape(root, fields):
    """Optional native elevated CAPE at the central Springfield sounding point."""
    span = choose(fields, 'CAPE:255-0 mb above ground')
    if span is None or span[1] is None:
        return None
    start, end = span
    response = S.get(root, headers={'Range': f'bytes={start}-{end}'}, timeout=8)
    if response.status_code != 206 or len(response.content) != end-start+1:
        return None
    handle = codes_new_from_message(response.content)
    try:
        point = codes_grib_find_nearest(handle, 37.209, -93.292)[0]
        cape = point['value']
        missing = codes_get(handle, 'missingValue') if codes_get(handle, 'bitmapPresent') else None
        return float(cape) if cape != missing and np.isfinite(cape) and cape >= 0 else None
    finally:
        codes_release(handle)


def process_reflectivity(cycle, lead):
    """Decode REFC independently of wind, with optional QLCS CAPE."""
    root=cycle_root(cycle,lead)
    fields=index_fields(root)
    span=choose(fields,'REFC')
    if span is None: raise ValueError('REFC missing from index')
    lat,lon,values=read_field(root,span)
    rf=reflectivity(lat,lon,values)
    row = {'model':'hrrr','time':(cycle+timedelta(hours=lead)).isoformat(),
            'dbz':rf['dbz'],'zone':'regional','zones':rf['zones'],
            'peak':rf['peak'],'site_dbz':rf['site_dbz'],
            'cycle':cycle.isoformat(),'lead':lead}
    if rf['zones']['springfield_area'] is not None and rf['zones']['springfield_area'] >= 35:
        try:
            cape = read_qlcs_cape(root, fields)
        except Exception as exc:
            print(f'WARNING HRRR {cycle:%HZ} f{lead:02d} native QLCS CAPE unavailable: {exc}', flush=True)
        else:
            if cape is not None:
                row['qlcs_native'] = {'cycle': cycle.isoformat(), 'cape': cape, 'zones': rf['zones']}
    return row

def recent_qlcs_runs(previous, current, cycle):
    """Keep paired CAPE and reflectivity from the preceding three hours of runs."""
    earliest = cycle - timedelta(hours=3)
    runs = {}
    for row in (previous, current):
        for evidence in [*row.get('qlcs_recent', []), row.get('qlcs_native')]:
            if not isinstance(evidence, dict):
                continue
            try:
                initialized = datetime.fromisoformat(evidence['cycle'])
                if earliest <= initialized < cycle:
                    runs[initialized] = evidence
            except (KeyError, TypeError, ValueError):
                continue
    return [runs[t] for t in sorted(runs, reverse=True)]


def atomic_json(path,obj):
    path=Path(path)
    tmp=path.with_suffix(path.suffix+'.tmp')
    tmp.write_text(json.dumps(obj,indent=2)+'\n')
    tmp.replace(path)

def main():
    now=datetime.now(timezone.utc)
    hour=now.replace(minute=0,second=0,microsecond=0)
    errors=[]
    chosen=None
    first=None
    # Probe newest cycles using available forecast leads, not only f00.
    # NOAA may publish f01/f02 before the f00 REFC index becomes accessible.
    # Prefer the newest cycle with a successfully decoded lead.
    first_lead=None
    for back in range(7):
        cycle=hour-timedelta(hours=back)
        for lead in (0,1,2,3):
            try:
                first=process_reflectivity(cycle,lead)
                chosen=cycle
                first_lead=lead
                break
            except Exception as exc:
                errors.append(f'{cycle:%HZ} f{lead:02d} REFC: {exc}')
        if chosen is not None:
            break
    if chosen is None:
        raise RuntimeError('No recent HRRR REFC available: '+'; '.join(errors))

    # Keep a separate extended-cycle lightning forecast for f19-f48.
    # The latest short-cycle lightning sample must not erase this horizon.
    extended=hour.replace(hour=18)
    if extended>hour: extended-=timedelta(days=1)
    if extended!=chosen:
        try:
            extended_leads=range(19,49)
            update_lightning_density(extended,extended_leads,
                                     output='hrrr_lightning_extended.json')
        except Exception as exc:
            print('WARNING extended 18Z lightning: '+str(exc),flush=True)

    dest=Path('reflectivity.json')
    existing=json.loads(dest.read_text()) if dest.exists() else []
    old=[r for r in existing if isinstance(r,dict) and r.get('model')=='hrrr']
    old_cycle=max((r.get('cycle','') for r in old),default='')
    if old_cycle and old_cycle>chosen.isoformat():
        print('Existing published HRRR cycle is newer; refusing regression',flush=True)
        return
    candidate_path=Path('hrrr_reflectivity_pending.json')
    candidate=json.loads(candidate_path.read_text()) if candidate_path.exists() else {}
    same=[r for r in old if r.get('cycle')==chosen.isoformat()]
    if not same and candidate.get('cycle')==chosen.isoformat():
        same=candidate.get('records',[])
    bylead={int(r['lead']):r for r in same if isinstance(r.get('lead'),int)}
    bylead[first_lead]=first
    maxlead=48 if chosen.hour%6==0 else 18
    # Bound per-run work: publish the first new hours quickly, fill remaining hours next run.
    missing=[lead for lead in range(1,maxlead+1) if lead not in bylead]
    # Prioritize the actual overnight Springfield storm window instead of
    # spending the entire incremental budget on early forecast hours.
    target_start=(hour+timedelta(days=1)).replace(hour=7)
    target_end=(hour+timedelta(days=1)).replace(hour=14)
    missing.sort(key=lambda lead:(0 if target_start<=chosen+timedelta(hours=lead)<=target_end else 1,lead))
    # Try the prioritized leads, but do not let one unpublished hour block the cycle.
    for lead in missing[:18]:
        try:
            bylead[lead]=process_reflectivity(chosen,lead)
            print(f'HRRR {chosen:%HZ} f{lead:02d}: REFC decoded',flush=True)
        except Exception as exc:
            errors.append(f'f{lead:02d} REFC: {exc}')
            print('WARNING',errors[-1],flush=True)
            # Individual forecast hours can be delayed or absent; try the next lead.
            continue
    records=[bylead[k] for k in sorted(bylead)]
    atomic_json(candidate_path,{'cycle':chosen.isoformat(),'updated':now.isoformat(),'records':records})
    # Merge atomically, preserving GFS and never replacing newer/same-cycle coverage with less.
    others=[r for r in existing if isinstance(r,dict) and r.get('model')!='hrrr']
    # Do not publish a sparse new cycle over a more useful prior cycle.
    # A future revision should persist candidate cycles separately until complete.
    # Retain previous-cycle reflectivity for valid hours not supplied by new run.
    # Each hour retains its actual cycle; missing forecast hours are never zeroed.
    merged={}
    for row in old:
        if isinstance(row,dict) and row.get('time'):
            merged[row['time']]=dict(row,source_cycle=row.get('source_cycle',row.get('cycle','')))
    for row in records:
        if isinstance(row,dict) and row.get('time'):
            stamp = row['time']
            row = dict(row, source_cycle=chosen.isoformat())
            recent = recent_qlcs_runs(merged.get(stamp, {}), row, chosen)
            if recent:
                row['qlcs_recent'] = recent
            else:
                row.pop('qlcs_recent', None)
            merged[stamp] = row
    cutoff=(now-timedelta(hours=1)).isoformat()
    retained=[merged[k] for k in sorted(merged) if k>=cutoff]
    combined=sorted(others+retained,key=lambda r:(r['time'],r['model']))
    atomic_json(dest,combined)
    print(f'Published HRRR reflectivity {len(records)} current-cycle hours; '
          f'{len(retained)-len(records)} previous-cycle hours retained',flush=True)

    # Wind decoding is independent and optional. Keep the last usable wind cache on failure.
    windpath=Path('hrrr_wind.json')
    prior=json.loads(windpath.read_text()) if windpath.exists() else {}
    pending_path=Path('hrrr_pending.json')
    pending=json.loads(pending_path.read_text()) if pending_path.exists() else {}
    source=prior if prior.get('cycle')==chosen.isoformat() else pending if pending.get('cycle')==chosen.isoformat() else {}
    wind_hours={h['time']:h for h in source.get('hours',[]) if isinstance(h,dict) and 'time' in h}
    # Wind is independent of REFC. Prioritize overnight coverage before
    # filling early hours so a fresh cycle cannot leave the next storm window blank.
    # Short cycles extend through f18; 00/06/12/18Z cycles extend through f48.
    available_leads=range(0,maxlead+1)
    missing_wind=[]
    for lead in available_leads:
        stamp=(chosen+timedelta(hours=lead)).strftime('%Y-%m-%dT%H:%M')
        if stamp not in wind_hours: missing_wind.append(lead)
    # Prioritize storm-window valid times through 13Z tomorrow, then near-term.
    storm_start=(hour+timedelta(days=1)).replace(hour=7)
    storm_end=(hour+timedelta(days=1)).replace(hour=13)
    wind_leads=sorted(missing_wind,key=lambda lead:(0 if storm_start<=chosen+timedelta(hours=lead)<=storm_end else 1,lead))
    # Probe additional leads when a preferred storm-window hour is unavailable.
    wind_successes=0
    for lead in wind_leads:
        try:
            _,wind=process(chosen,lead)
            wind_hours[wind['time']]=wind
            wind_successes+=1
            print(f'HRRR {chosen:%HZ} f{lead:02d}: 12-site wind decoded',flush=True)
            if wind_successes>=12: break
        except Exception as exc:
            errors.append(f'f{lead:02d} wind: {exc}')
            print('WARNING',errors[-1],flush=True)
            continue
    if wind_hours:
        atomic_json('hrrr_pending.json',{'model':'hrrr','cycle':chosen.isoformat(),
            'updated':now.isoformat(),'hours':[wind_hours[k] for k in sorted(wind_hours)]})
        payload={'model':'hrrr','cycle':chosen.isoformat(),'updated':now.isoformat(),
                 'source':'NOAA HRRR wrfsfc GRIB2, 10-m U/V and surface gust (m/s)',
                 'points':[{'name':n,'lat':y,'lon':x} for n,y,x in POINTS],
                 'hours':[wind_hours[k] for k in sorted(wind_hours)],'errors':errors}
        # Per-valid-hour replacement: never replace missing hours with zero.
        prior_hours=prior.get('hours',[]) if isinstance(prior,dict) else []
        merged={}
        for row in prior_hours:
            if isinstance(row,dict) and row.get('time'):
                merged[row['time']]=dict(row,source_cycle=row.get('source_cycle',prior.get('cycle','')))
        for row in payload['hours']:
            if isinstance(row,dict) and row.get('time'):
                merged[row['time']]=dict(row,source_cycle=chosen.isoformat())
        # Short HRRR cycles stop at f18. Fill the overnight window from the
        # latest available 00/06/12/18Z extended cycle, without overwriting
        # newer-cycle values already decoded for the same valid hour.
        long_cycle=chosen.replace(hour=(chosen.hour//6)*6)
        if long_cycle==chosen:
            long_cycle-=timedelta(hours=6)
        target_start=(now+timedelta(days=1)).replace(hour=7,minute=0,second=0,microsecond=0)
        target_end=target_start+timedelta(hours=6)
        for offset in range(7):
            valid=target_start+timedelta(hours=offset)
            stamp=valid.strftime('%Y-%m-%dT%H:%M')
            lead=int((valid-long_cycle).total_seconds()//3600)
            if stamp in merged or not 0<=lead<=48: continue
            try:
                _,wind=process(long_cycle,lead)
                merged[stamp]=dict(wind,source_cycle=long_cycle.isoformat())
                print(f'HRRR extended {long_cycle:%HZ} f{lead:02d}: overnight wind decoded',flush=True)
            except Exception as exc:
                errors.append(f'extended f{lead:02d} wind: {exc}')
                print('WARNING',errors[-1],flush=True)
                break
        cutoff=(now-timedelta(hours=1)).strftime('%Y-%m-%dT%H:%M')
        payload['hours']=[merged[k] for k in sorted(merged) if k>=cutoff]
        payload['coverage_policy']='latest available value for each valid hour; source_cycle per hour'
        atomic_json(windpath,payload)
    update_lightning_density(chosen, bylead.keys())
    atomic_json('hrrr_status.json',{'cycle':chosen.isoformat(),'updated':now.isoformat(),
                'hours':len(records),'expected_hours':maxlead+1,
                'last_lead':max(bylead),'wind_hours':len(wind_hours),
                'complete':len(records)==maxlead+1 and len(wind_hours)==maxlead+1,
                'reflectivity_complete':len(records)==maxlead+1,
                'wind_complete':len(wind_hours)==maxlead+1,
                'percent_complete':round(100*min(len(records),len(wind_hours))/(maxlead+1),1),'errors':errors})


def update_lightning_density(cycle, leads, output='hrrr_lightning.json'):
    """Experimental HRRR LTNG/LITNG extraction. Do not convert unknown units."""
    dest=Path(output)
    hours=[]
    for lead in sorted(leads)[:24]:
        try:
            root=cycle_root(cycle,lead)
            fields=index_fields(root)
            span=choose(fields,'LTNG') or choose(fields,'LITNG')
            if span is None:
                continue
            metadata=read_field_metadata(root,span)
            lat,lon,values=read_field(root,span)
            mask=(lat>=36.85)&(lat<=37.65)&(lon>=-94.2)&(lon<=-92.8)&np.isfinite(values)&(values>=0)
            if not np.any(mask):
                continue
            hours.append({'time':(cycle+timedelta(hours=lead)).isoformat(),
                          'peak_raw':round(float(np.max(values[mask])),5),
                          'field':'LTNG/LITNG','grib_metadata':metadata,'units_verified':False})
        except Exception as exc:
            print(f'HRRR lightning f{lead:02d}: {exc}',flush=True)
    prior=json.loads(dest.read_text()) if dest.exists() else {}
    merged={}
    for row in prior.get('hours',[]):
        if isinstance(row,dict) and row.get('time'):
            merged[row['time']]=dict(row,source_cycle=row.get('source_cycle',prior.get('cycle','')))
    for row in hours:
        merged[row['time']]=dict(row,source_cycle=cycle.isoformat())
    cutoff=(datetime.now(timezone.utc)-timedelta(hours=1)).isoformat()
    hours=[merged[k] for k in sorted(merged) if k>=cutoff]
    atomic_json(dest,{'model':'hrrr','cycle':cycle.isoformat(),
          'units':'unverified native GRIB field; not yet flashes/km2/5min',
          'status':'validation_required' if hours else 'field_unavailable',
          'hours':hours,'checked_leads':sorted(leads)[:24],
          'note':'Do not use raw values for operational threat classification until field and units are verified.'})
    print(f'HRRR lightning diagnostic: {len(hours)} hours extracted; status '+('validation_required' if hours else 'field_unavailable'),flush=True)

if __name__=='__main__':main()
