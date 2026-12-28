import unittest
from datetime import timedelta
from visibility_calibration import targets, match, rank, metrics, pairs, STATIONS

class Tests(unittest.TestCase):
    def test_calendar_and_split(self):
        self.assertEqual(len(targets(2025)),30)
        self.assertTrue(all(t.year==2025 for t in targets(2025)))
    def test_special_never_primary(self):
        mark=targets(2025)[0]
        routine=(mark-timedelta(minutes=5),2000,"1","FM-15")
        special=(mark,100,"1","FM-16")
        self.assertEqual(match([routine,special],mark),routine)
        self.assertEqual(match([routine,special],mark,True),special)
    def test_tie_and_tolerance(self):
        t=targets(2025)[0]
        a=(t-timedelta(minutes=15),100,"1","FM-15")
        b=(t+timedelta(minutes=15),100,"1","FM-15")
        self.assertEqual(match([b,a],t),a)
        self.assertIsNone(match([(t+timedelta(minutes=31),100,"1","FM-15")],t))
    def test_budget_metrics(self):
        rows=[{"observed":100},{"observed":2000},{"observed":100}]
        selected=rank([.8,.9,.8],2)
        self.assertEqual(selected,{0,1})
        self.assertEqual(metrics(rows,selected),dict(rows=3,positives=2,alerts=2,hits=1,missed=1,false_alerts=1))
    def test_missing_data_not_clear(self):
        self.assertEqual(pairs({"forecast":{},"observation":{}}),[])
if __name__=="__main__": unittest.main()
