"""Refresh full HRRR profiles in TST only. Retain last known test data on failure."""
import json, shutil, subprocess, sys, tempfile
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
DEST=ROOT/'tst-data'
def main():
    manifest_path=DEST/'manifest.json'
    manifest=json.loads(manifest_path.read_text())
    final=DEST/'tst_soundings.json'
    with tempfile.TemporaryDirectory(prefix='cu-tst-soundings-') as tmp:
        candidate=Path(tmp)/'tst_soundings.json'
        seed=final if final.exists() else ROOT/'tst_soundings.json'
        if seed.exists():shutil.copy2(seed,candidate)
        try:
            result=subprocess.run([sys.executable,str(ROOT/'scripts/update_tst_soundings.py'),'--output',str(candidate)],timeout=240)
            data=json.loads(candidate.read_text())
            if result.returncode or data.get('schema')!=1 or not data.get('sites',{}).get('ksgf',{}).get('hours'):
                raise ValueError('No valid Springfield profile returned')
            shutil.copy2(candidate,final)
            manifest['soundings']={'checked_at':data['checked_at'],'status':data.get('status'),'attempt':'completed'}
        except (OSError,ValueError,subprocess.TimeoutExpired) as exc:
            print('TST profile refresh retained previous feed:',exc)
            manifest['soundings']={**(manifest.get('soundings') or {}),'attempt':'retained / unavailable'}
    if final.exists():
        manifest['files']['tst_soundings.json']=True
        data=json.loads(final.read_text())
        manifest['soundings']['checked_at']=data.get('checked_at')
    tmp=manifest_path.with_suffix('.tmp');tmp.write_text(json.dumps(manifest,indent=2)+'\n');tmp.replace(manifest_path)
if __name__=='__main__':main()
