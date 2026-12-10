import unittest
from datetime import timedelta

import run


class ReplayTests(unittest.TestCase):
    def test_minimum_count_and_earliest_tie(self):
        self.assertEqual(run.choose_departure([[0, 3000, 3000, 3000],
                                                [5000, 5000, 5000, 5000],
                                                [9000, 9000, 9000, 9000]]), 1)
        self.assertEqual(run.choose_departure([[1609.344, 3000, 3000, 3000]] * 3), 0)

    def test_missing_window_cannot_win(self):
        self.assertIsNone(run.choose_departure([[0, 3000, 3000, 3000],
                                                 [None, 5000, 5000, 5000],
                                                 [9000, 9000, 9000, 9000]]))

    def test_exact_surface_visibility_byte_range(self):
        index = "1:0:x:VIS:other:some\n2:99:x:VIS:surface:some\n3:200:x:TEMP:surface:some"
        self.assertEqual(run.visibility_range(index), (99, 199))
        with self.assertRaises(ValueError):
            run.visibility_range(index.split("\n")[0])

    def test_archive_timing_and_zero_visibility(self):
        dt = run.timestamp("2024-01-01T01:00:00")
        issue = dt - timedelta(hours=2)
        key = run.archive_key(issue, 2)
        self.assertEqual(key, "hrrr.20231231/conus/hrrr.t23z.wrfsfcf02.grib2")

        def result(availability):
            return run.forecast_value({"forecast": {key: {
                "available_at_utc": availability.isoformat(),
                "stations": {"KCLE": {"visibility_m": 0}},
            }}}, issue, dt, dt, "KCLE")
        self.assertEqual(result(dt), (0, None))
        self.assertEqual(result(dt + timedelta(seconds=1)), (None, "late_archive_receipt"))

    def test_observation_tolerance_and_ties(self):
        dt = run.timestamp("2024-01-01T01:00:00")
        old = dt - timedelta(minutes=10)
        new = dt + timedelta(minutes=10)
        row = (old, 1609, "1", "FM-15")
        self.assertEqual(run.choose_observation([(new, 0, "1", "FM-15"),
                                                 (old, 0, "1", "FM-12"), row], dt), row)
        self.assertIsNone(run.choose_observation([(dt - timedelta(minutes=31), 0, "1", "FM-15")], dt))

    def test_pooled_point_gate_and_zero_baseline(self):
        self.assertIsNone(run.pool([{"baseline_low": 0, "selected_low": 0}])["relative_improvement"])
        self.assertTrue(run.pool([{"baseline_low": 10, "selected_low": 8}])["point_target_met"])
        self.assertFalse(run.pool([{"baseline_low": 10, "selected_low": 9}])["point_target_met"])


if __name__ == "__main__":
    unittest.main()
