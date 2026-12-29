"""Run both experimental ingesters in temporary dirs; publish only tst-data/."""
import json, shutil, subprocess, sys, tempfile
from pathlib import Path
from datetime import datetime, timezone

ROOT=Path(__file__).resolve().parents[2]
HERE=Path(__file__).resolve().parent
DEST=ROOT/'tst-data'
FILES={
 'hrrr':('reflectivity.json','hrrr_wind.json','hrrr_status.json','hrrr_pending.json','hrrr_reflectivity_pending.json','hrrr_lightning.json','hrrr_lightning_extended.json'),
 'rrfs':('rrfs_wind.json','rrfs_status.json','rrfs_pending.json','rrfs_reflectivity.json','rrfs_lightning.json')
}
def read(path,default):
    try:return json.loads(path.read_text())
    except (OSError,ValueError):return default
def write(path,data):
    tmp=path.with_suffix('.tmp');tmp.write_text(json.dumps(data,indent=2)+'\n');tmp.replace(path)
def utc(v):return datetime.fromisoformat(v.replace('Z','+00:00'))
def usable(path,model):
    wind=read(path/(model+'_wind.json'),{})
    status=read(path/(model+'_status.json'),{})
    if not isinstance(wind,dict) or not isinstance(wind.get('hours'),list) or len(wind.get('points',[]))!=12 or not status.get('updated'):return False
    if model=='hrrr':
        ref=read(path/'reflectivity.json',[])
        return isinstance(ref,list) and any(isinstance(x,dict) and x.get('model')=='hrrr' for x in ref)
    ref=read(path/'rrfs_reflectivity.json',{})
    return isinstance(ref,dict) and isinstance(ref.get('hours'),list)
def main():
    DEST.mkdir(exist_ok=True)
    previous=read(DEST/'manifest.json',{})
    results={}
    for model,names in FILES.items():
        with tempfile.TemporaryDirectory(prefix='cu-tst-'+model+'-') as folder:
            stage=Path(folder)
            for name in names:
                src=DEST/name
                if not src.exists():src=ROOT/name
                if src.exists():shutil.copy2(src,stage/name)
            if model=='hrrr':
                # Keep non-HRRR records from the existing production GFS/NAM feed,
                # not from a stale isolated snapshot.
                prod=read(ROOT/'reflectivity.json',[])
                prior=read(stage/'reflectivity.json',[])
                if isinstance(prod,list) and isinstance(prior,list):
                    write(stage/'reflectivity.json',[x for x in prod if x.get('model')!='hrrr']+[x for x in prior if x.get('model')=='hrrr'])
            before=read(stage/(model+'_status.json'),{}).get('updated')
            before_wind=read(stage/(model+'_wind.json'),{}).get('updated')
            prior_source=previous.get('models',{}).get(model,{}).get('source','shared seed')
            start=datetime.now(timezone.utc)
            try:
                run=subprocess.run([sys.executable,str(HERE/('update_'+model+'.py'))],cwd=stage,timeout=400)
                outcome='completed' if run.returncode==0 else 'updater failed'
            except subprocess.TimeoutExpired:outcome='timed out'
            status=read(stage/(model+'_status.json'),{})
            wind=read(stage/(model+'_wind.json'),{})
            updated=False
            try:updated=(utc(status['updated'])>=start-timedelta_allow() and status['updated']!=before)
            except (KeyError,TypeError,ValueError):pass
            # Never pass failure-generated or half-written files as a new snapshot.
            # If the updater succeeded and persisted fresh status, keep its actual
            # data (including partial/missing coverage). Otherwise retain prior data.
            if outcome=='completed' and updated and usable(stage,model):
                for name in names:
                    if (stage/name).exists():shutil.copy2(stage/name,DEST/name)
                source='TST native update' if wind.get('updated')!=before_wind and status.get('hours',0)>0 else 'TST attempt; retained wind'
            else:
                for name in names:
                    if not (DEST/name).exists() and (ROOT/name).exists():shutil.copy2(ROOT/name,DEST/name)
                source=prior_source
                if outcome=='completed':outcome='no new verified status'
            published=read(DEST/(model+'_status.json'),{})
            results[model]={**published,'source':source,'attempt':outcome}
    checked=datetime.now(timezone.utc)
    health_models={}
    for name,st in results.items():
        try:age=round((checked-utc(st['updated'])).total_seconds()/60,1)
        except (KeyError,TypeError,ValueError):age=None
        state='stale' if age is None or not -5<=age<=90 or not st.get('hours') else 'current' if st.get('complete') else 'partial'
        health_models[name]={**st,'age_minutes':age,'state':state}
    overall='current' if all(v['state']=='current' for v in health_models.values()) else 'partial' if all(v['state'] in ('current','partial') for v in health_models.values()) else 'degraded'
    write(DEST/'forecast_health.json',{'checked_at':checked.isoformat(),'overall':overall,'models':health_models})
    manifest={'schema':1,'checked_at':checked.isoformat(),'models':results,'files':{p.name:True for p in DEST.glob('*.json') if p.name!='manifest.json'}}
    write(DEST/'manifest.json',manifest)
    print(json.dumps({'checked_at':manifest['checked_at'],'models':{k:{x:v.get(x) for x in ('cycle','source','attempt','rolling_18h')} for k,v in results.items()}},indent=2))
def timedelta_allow():
    from datetime import timedelta
    return timedelta(seconds=2)
if __name__=='__main__':main()
