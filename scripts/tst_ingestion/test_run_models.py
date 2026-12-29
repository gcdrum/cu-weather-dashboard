import tempfile, unittest, sys
from pathlib import Path
from datetime import datetime, timezone
from unittest.mock import patch
from types import SimpleNamespace
import run_models as app

class Isolated(unittest.TestCase):
 def test_only_test_data_written_and_failed_rrfs_retained(self):
  with tempfile.TemporaryDirectory() as folder:
   root=Path(folder);dest=root/'tst-data'; old='2026-12-29T18:00:00+00:00'
   for model in ('hrrr','rrfs'):
    app.write(root/(model+'_wind.json'),{'model':model,'updated':old,'points':[{}]*12,'hours':[{'time':old}]})
    app.write(root/(model+'_status.json'),{'cycle':old,'updated':old,'hours':1})
   app.write(root/'reflectivity.json',[{'model':'hrrr'},{'model':'gfs'}])
   app.write(root/'rrfs_reflectivity.json',{'hours':[{}]})
   original={p.name:p.read_bytes() for p in root.glob('*.json')}
   def fake(args,cwd,timeout):
    stage=Path(cwd)
    if args[1].endswith('update_rrfs.py'):return SimpleNamespace(returncode=1)
    now=datetime.now(timezone.utc).isoformat()
    app.write(stage/'hrrr_status.json',{'cycle':old,'updated':now,'hours':2,'rolling_18h':{'wind_hours':2,'reflectivity_hours':2}})
    wind=app.read(stage/'hrrr_wind.json',{});wind['updated']=now;app.write(stage/'hrrr_wind.json',wind)
    return SimpleNamespace(returncode=0)
   with patch.object(app,'ROOT',root),patch.object(app,'DEST',dest),patch.object(app.subprocess,'run',side_effect=fake):app.main()
   self.assertEqual(original,{p.name:p.read_bytes() for p in root.glob('*.json')})
   result=app.read(dest/'manifest.json',{})
   self.assertEqual(result['models']['hrrr']['source'],'TST native update')
   self.assertEqual(result['models']['rrfs']['source'],'shared seed')
   self.assertEqual(result['models']['rrfs']['attempt'],'updater failed')
   self.assertTrue(result['files']['rrfs_wind.json'])
   self.assertEqual((dest/'rrfs_wind.json').read_bytes(),original['rrfs_wind.json'])
if __name__=='__main__':unittest.main()
