import unittest
from datetime import datetime, timezone
from forecast_coverage import utc, lead_order, rows_for_cycle, samples_ok, wind_ok, rrfs_ok, gap_times, backfill_candidates

NOW=utc('2026-12-29T20:16:00Z')
CYCLE=utc('2026-12-29T19:00:00Z')
def row(time,cycle,partial=False):
    return {'time':time,'source_cycle':cycle,'gust_ms':[12]*12,'wind_ms':[5]*12,'site_dbz':[None if partial else -20]*12}

class Coverage(unittest.TestCase):
    def test_no_fixed_overnight_priority(self):
        order=lead_order(CYCLE,NOW,18)
        self.assertEqual(order,list(range(1,19))+[0])
        self.assertEqual(lead_order(utc('2026-12-29T18:00:00Z'),NOW,60,1)[:5],[2,3,4,5,6])

    def test_mixed_cache_not_relabelled(self):
        past=row('2026-12-30T05:00','2026-12-29T08:00:00Z')
        current=row('2026-12-29T21:00','2026-12-29T19:00:00Z')
        invalid=row('2026-12-29T22:00','2026-12-29T19:00:00Z',True)
        old={'cycle':CYCLE.isoformat(),'hours':[past,current,invalid]}
        pending={'cycle':CYCLE.isoformat(),'hours':[row('2026-12-29T19:00',CYCLE.isoformat())]}
        got=rows_for_cycle(CYCLE,pending,old,valid=rrfs_ok)
        self.assertEqual(set(got),{'2026-12-29T19:00','2026-12-29T21:00'})
        self.assertEqual(got[current['time']]['source_cycle'],CYCLE.isoformat())
        self.assertEqual(len(rows_for_cycle(CYCLE,old,valid=wind_ok)),2)

    def test_gaps_and_zero_values(self):
        self.assertTrue(samples_ok([0]*12))
        self.assertTrue(samples_ok([-20]*12))
        self.assertFalse(samples_ok([-1]*12,True))
        self.assertFalse(samples_ok([float('nan')]*12))
        self.assertFalse(samples_ok([None]*12))
        rows={'2026-12-29T20:00':row('2026-12-29T20:00',CYCLE.isoformat()),
              '2026-12-29T21:00':row('2026-12-29T21:00','2026-12-29T08:00:00Z'),
              '2026-12-29T22:00':row('2026-12-29T22:00',CYCLE.isoformat(),True)}
        missing=gap_times(NOW,rows,rrfs_ok,horizon=2)
        self.assertEqual(missing,[utc('2026-12-29T21:00'),utc('2026-12-29T22:00')])

    def test_model_horizons_and_age(self):
        hr=list(backfill_candidates(CYCLE,utc('2026-12-30T13:00'),NOW,'hrrr'))
        self.assertEqual(hr[0],(utc('2026-12-29T18:00'),19))
        rr=list(backfill_candidates(utc('2026-12-29T18:00'),utc('2026-12-30T05:00'),NOW,'rrfs'))
        self.assertEqual(rr,[(utc('2026-12-29T15:00'),14)])
        self.assertEqual(list(backfill_candidates(CYCLE,utc('2026-12-31T20:00'),NOW,'hrrr')),[])
if __name__=='__main__':unittest.main()
