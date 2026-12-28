import json
import unittest
import run as archive
from collections import Counter
from pathlib import Path
import visibility_calibration as cal
import storm_sensitivity as storm

class StormTests(unittest.TestCase):
    def test_calendar(self):
        marks = storm.event_marks()
        self.assertEqual(len(marks), 38)
        self.assertFalse(set(marks) & set(cal.targets(2025)))
        self.assertEqual(list(Counter(marks.values()).values()), [17,7,3,11])

    def test_empty_sample(self):
        self.assertEqual(cal.pairs({}, sample={}), [])

    def test_prior_year_fit(self):
        primary = json.loads((Path(__file__).parent/"calibration_packet.json").read_text())
        self.assertEqual(storm.fit(primary)[1], 1554)
        self.assertEqual(storm.fit(primary, True)[1], 1575)

    def test_frozen_packet(self):
        packet = json.loads((Path(__file__).parent/"storm_packet.json").read_text())
        marks = storm.event_marks()
        expected = {archive.archive_key(t-lead*cal.HOUR,lead) for t in marks for lead in cal.LEADS}
        self.assertEqual(set(packet["forecast"]), expected)
        self.assertEqual(set(packet["observation"]), {f"2025/{s['isd']}.csv" for s in cal.STATIONS})
        for f in packet["forecast"].values():
            self.assertRegex(f["sha256"], r"^[0-9a-f]{64}$")
            self.assertEqual(set(f["stations"]), {s["code"] for s in cal.STATIONS})
            for r in f["stations"].values():
                self.assertTrue(0 <= r["visibility_m"] <= 160000)
                self.assertTrue(0 <= r["grid_km"] <= 5)
        for o in packet["observation"].values():
            self.assertRegex(o["sha256"], r"^[0-9a-f]{64}$")
            for typ, allowed in [("routine", {"FM-15"}), ("inclusive", {"FM-15", "FM-16"})]:
                for t, (rep, val, q, kind) in o[typ].items():
                    self.assertIn(archive.timestamp(t), marks)
                    self.assertLessEqual(abs(archive.timestamp(rep)-archive.timestamp(t)),cal.HOUR/2)
                    self.assertIn(q, {"1","5"})
                    self.assertIn(kind, allowed)
                    self.assertTrue(0 <= val <= 160000)

if __name__ == "__main__":
    unittest.main()
