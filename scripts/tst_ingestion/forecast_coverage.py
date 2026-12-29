"""Shared, UTC-based forecast coverage rules; no network or model dependencies."""
from datetime import datetime, timedelta, timezone
from math import isfinite

def utc(value):
    if isinstance(value, datetime):
        return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)
    return utc(datetime.fromisoformat(str(value).replace('Z', '+00:00')))

def lead_order(cycle, now, maxlead, first=0):
    """Current and future valid hours first, then historical cycle hours."""
    start=utc(now).replace(minute=0,second=0,microsecond=0)
    return sorted(range(first,maxlead+1), key=lambda lead: (utc(cycle)+timedelta(hours=lead)<start,lead))

def samples_ok(values, nonnegative=False):
    return isinstance(values,list) and len(values)==12 and all(
        isinstance(v,(int,float)) and not isinstance(v,bool) and isfinite(v) and
        (not nonnegative or v>=0) for v in values)

def wind_ok(row):
    return samples_ok(row.get('gust_ms'),True) and samples_ok(row.get('wind_ms'),True)

def rrfs_ok(row):
    return wind_ok(row) and samples_ok(row.get('site_dbz'))

def rows_for_cycle(cycle, *payloads, valid=lambda row:True):
    """Merged caches are not all from their envelope cycle. Pending may hold expired leads."""
    rows={}
    for payload in payloads:
        for row in payload.get('hours',[]):
            if not isinstance(row,dict) or not row.get('time') or not valid(row):continue
            try:
                if utc(row.get('source_cycle') or payload.get('cycle'))==utc(cycle):
                    rows[row['time']]=dict(row,source_cycle=utc(cycle).isoformat())
            except (TypeError,ValueError):continue
    return rows

def current_row(row, now, valid, max_age=6):
    try:
        age=(utc(now)-utc(row.get('source_cycle') or row.get('cycle'))).total_seconds()/3600
        return 0<=age<=max_age and valid(row)
    except (AttributeError,TypeError,ValueError):
        return False

def gap_times(now, rows, valid, max_age=6, horizon=18):
    start=utc(now).replace(minute=0,second=0,microsecond=0)
    indexed={}
    for key,row in rows.items():
        try:indexed[utc(key)]=row
        except (TypeError,ValueError):continue
    return [start+timedelta(hours=i) for i in range(horizon+1)
            if not current_row(indexed.get(start+timedelta(hours=i)),now,valid,max_age)]

def backfill_candidates(chosen, valid_time, now, model):
    """Recent older runs only, newest first; respect each cycle's native horizon."""
    step=1 if model=='hrrr' else 3
    for offset in range(step,7,step):
        cycle=utc(chosen)-timedelta(hours=offset)
        if not 0<=(utc(now)-cycle).total_seconds()<=6*3600:continue
        lead=int((utc(valid_time)-cycle).total_seconds()/3600)
        limit=(48 if model=='hrrr' else 60) if cycle.hour%6==0 else 18
        if (0 if model=='hrrr' else 1)<=lead<=limit:yield cycle,lead
