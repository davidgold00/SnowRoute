import unittest

from checkpoint_replay import N, THRESHOLD, adaptive, lead_at, misses, segments, transect, uniform


class CheckpointReplayTests(unittest.TestCase):
    def test_equal_budget_endpoints_and_no_extra_reads(self):
        points, budget = transect()
        self.assertEqual(len(points), N)
        self.assertEqual(budget, 16)
        seen = []
        def read(i):
            self.assertNotIn(i, seen)
            seen.append(i)
            return 1000 if i < N // 2 else 5000
        selected = adaptive(N, budget, read)
        self.assertEqual(sorted(seen), selected)
        self.assertEqual(len(selected), len(uniform(N, budget)))
        self.assertEqual((selected[0], selected[-1]), (0, N - 1))

    def test_low_runs_at_endpoints_and_singletons(self):
        low = THRESHOLD - 1
        runs = segments([low, low, THRESHOLD, low, THRESHOLD, low])
        self.assertEqual(runs, [[0,1],[3,3],[5,5]])
        self.assertEqual(misses(runs, [0,2,5]), 1)

    def test_valid_time_span(self):
        self.assertEqual([lead_at(i) for i in [0, N // 2, N - 1]], [2,4,6])
