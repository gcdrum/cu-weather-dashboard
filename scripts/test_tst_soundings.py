"""Offline regression checks; no synthetic data is published."""
import json
import datetime as dt
import unittest
import numpy as np
from update_tst_soundings import parse_bufkit, analyze, screen, UTC, candidate_cycles

class SoundingsTests(unittest.TestCase):
    def test_latest_candidate_cycles(self):
        now=dt.datetime(2026,12,23,1,58,tzinfo=UTC)
        self.assertEqual(candidate_cycles(now)[:3],[dt.datetime(2026,12,23,1,tzinfo=UTC),dt.datetime(2026,12,23,0,tzinfo=UTC),dt.datetime(2026,12,22,23,tzinfo=UTC)])
    def test_wrapped_profile(self):
        content="""SNPARM = PRES;TMPC;DWPC;DRCT;SKNT;HGHT
STID = KSGF TIME = 261222/2100
STIM = 0
PRES TMPC DWPC DRCT
SKNT HGHT
950 15 13 180
15 400
900 12 10 200
25 850
STID = KSGF TIME = 261222/2200
STIM = 1
PRES TMPC DWPC DRCT
SKNT HGHT
950 15 13 180
15 400
"""
        parsed=list(parse_bufkit(content))
        self.assertEqual(len(parsed),2)
        self.assertEqual(parsed[0][2][1]["HGHT"],850)
        self.assertEqual(parsed[1][1],1)
    def test_thresholds(self):
        m=dict(sbcape=150,cin=-10,cape03=30,lcl_m=250,srh01=200,shear01_kt=25,shear06_kt=45)
        self.assertEqual(screen(m),"HSLC signal")
        self.assertEqual(screen(dict(m,sbcape=0)),"Strong shear; surface stable")
        self.assertEqual(screen(dict(m,srh01=None)),"unknown")
        self.assertEqual(screen(dict(m,shear06_kt=10)),"Screen not met")
    def test_profile(self):
        z=np.arange(0,16001,250)
        p=960*np.exp(-z/8000)
        t=18-z*.0068
        rows=[dict(PRES=a,TMPC=b,DWPC=b-2-zz*.001,DRCT=170+min(80,zz/75),SKNT=10+min(50,zz/120),HGHT=400+zz)
              for a,b,zz in zip(p,t,z)]
        result=analyze(rows)
        self.assertGreater(result['metrics']['shear06_kt'],25)
        self.assertEqual(result['profile'][0][3],0)
        json.dumps(result,allow_nan=False)
        with self.assertRaises(ValueError):
            analyze(rows[:10])

if __name__=="__main__": unittest.main()
