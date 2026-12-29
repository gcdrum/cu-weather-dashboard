"""Offline integration tests: deterministic source failures and cycle-labelled backfill."""
import json, os, sys, tempfile, types, unittest
from pathlib import Path
from datetime import datetime, timezone, timedelta
from unittest.mock import patch
# The test uses no HTTP or GRIB data; allow minimal local environments.
try: import requests
except ImportError:
    requests=types.ModuleType('requests')
    requests.RequestException=type('RequestException',(Exception,),{})
    requests.Session=lambda:types.SimpleNamespace(headers={})
    requests.get=lambda *a,**k:None
    sys.modules['requests']=requests
try: import eccodes
except ImportError:
    eccodes=types.ModuleType('eccodes')
    for k in ('codes_grib_new_from_file','codes_get_array','codes_release','codes_get','codes_new_from_message','codes_grib_find_nearest'):
        setattr(eccodes,k,lambda *a,**kw:None)
    sys.modules['eccodes']=eccodes

import update_hrrr as hrrr
import update_rrfs as rrfs
from forecast_coverage import utc
NOW=utc('2026-12-29T20:16:00Z')
class Clock(datetime):
    @classmethod
    def now(cls,tz=None):return NOW

def wind(cycle,lead):
    return {'time':(cycle+timedelta(hours=lead)).strftime('%Y-%m-%dT%H:%M'),'gust_ms':[10]*12,'wind_ms':[5]*12,'source_cycle':cycle.isoformat()}
def ref(cycle,lead):
    return {'model':'hrrr','time':(cycle+timedelta(hours=lead)).isoformat(),'cycle':cycle.isoformat(),'lead':lead,'dbz':0,'site_dbz':[-10]*12,'zones':{k:0 for k in hrrr.ZONES},'peak':{'lat':37.2,'lon':-93.3}}
def read(path):return json.loads(Path(path).read_text())
def write(path,d):Path(path).write_text(json.dumps(d))

class Ingestion(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(); self.cwd=os.getcwd(); os.chdir(self.tmp.name)
    def tearDown(self):
        os.chdir(self.cwd);self.tmp.cleanup()

    def test_hrrr_gap_uses_real_prior_cycle(self):
        chosen=utc('2026-12-29T19:00Z')
        past=utc('2026-12-29T08:00Z')
        write('hrrr_wind.json',{'cycle':chosen.isoformat(),'hours':[wind(past,15)]})
        def reflect(c,l):
            if c>chosen or (c==chosen and l==2):raise ValueError('missing index')
            return ref(c,l)
        def winds(c,l):
            if c==chosen and l==2:raise ValueError('missing gust')
            return wind(c,l)
        with patch.object(hrrr,'datetime',Clock),patch.object(hrrr,'process_reflectivity',side_effect=reflect),patch.object(hrrr,'process_wind',side_effect=winds),patch.object(hrrr,'update_lightning_density'):
            hrrr.main()
        w=read('hrrr_wind.json'); r=read('reflectivity.json'); st=read('hrrr_status.json')
        self.assertEqual(next(x['source_cycle'] for x in w['hours'] if x['time']=='2026-12-29T21:00'),utc('2026-12-29T18:00Z').isoformat())
        self.assertEqual(next(x['source_cycle'] for x in r if x['time'].startswith('2026-12-29T21')),utc('2026-12-29T18:00Z').isoformat())
        self.assertEqual(st['wind_hours'],18)
        self.assertEqual(st['hours'],18)
        self.assertFalse(st['complete'])
        self.assertEqual(st['rolling_18h']['both_fields_hours'],19)
        self.assertTrue(all(x['source_cycle']==chosen.isoformat() for x in read('hrrr_pending.json')['hours']))

    def test_rrfs_decode_failure_does_not_block_later_hours(self):
        chosen=utc('2026-12-29T18:00Z')
        source=utc('2026-12-29T15:00Z')
        write('rrfs_wind.json',{'cycle':chosen.isoformat(),'hours':[{**wind(source,8),'site_dbz':[-20]*12}]})
        idx=[(0,'1:0:d:GUST:surface:'),(10,'2:10:d:REFC:entire atmosphere:'),(20,'3:20:d:UGRD:10 m above ground:'),(30,'4:30:d:VGRD:10 m above ground:'),(40,'5:40:d:OTHER:surface:')]
        response=types.SimpleNamespace(status_code=200,text='\\n'.join(x[1] for x in idx))
        # Index parser accepts the complete text from the mock server.
        response.text='\n'.join(x[1] for x in idx)
        def decode(c,l,url,rows):
            if c==chosen and l==3:raise ValueError('missing field')
            return {**wind(c,l),'lead':l,'site_dbz':[-20]*12}
        with patch.object(rrfs,'datetime',Clock),patch.object(rrfs,'fields',return_value=idx),patch.object(rrfs.requests,'get',return_value=response),patch.object(rrfs,'decode_hour',side_effect=decode),patch.object(rrfs,'rrfs_lightning_diagnostic'):
            rrfs.main()
        w=read('rrfs_wind.json'); st=read('rrfs_status.json')
        self.assertEqual(next(x['source_cycle'] for x in w['hours'] if x['time']=='2026-12-29T21:00'),source.isoformat())
        self.assertEqual(next(x['source_cycle'] for x in w['hours'] if x['time']=='2026-12-29T22:00'),chosen.isoformat())
        self.assertEqual(st['hours'],35)
        self.assertFalse(st['complete'])
        self.assertEqual(st['rolling_18h']['matched_hours'],19)
        self.assertTrue(all(x['source_cycle']==chosen.isoformat() for x in read('rrfs_pending.json')['hours']))
if __name__=='__main__':unittest.main()
