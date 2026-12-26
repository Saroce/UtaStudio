"""Test phrase releases using synthetic 50 Hz vocal level envelopes."""
import unittest

import numpy as np

from lyric_tail import phrase_stop


class PhraseStopTest(unittest.TestCase):
    def test_hold_continues_past_last_phone_until_fade(self):
        db = np.r_[np.full(290, -1.), np.linspace(-4, -36, 30), np.full(80, -50.)]
        stop = phrase_stop(db, 0, 25, len(db))
        self.assertGreaterEqual(stop, 290)
        self.assertLess(stop, 310)

    def test_quiet_hold_and_short_dip(self):
        db = np.full(350, -25.)
        db[120:127] = -60
        db[310:] = -60
        self.assertEqual(phrase_stop(db, 40, 70, len(db)), 313)

    def test_separate_backing_phrase_after_pause(self):
        db = np.full(200, -2.)
        db[70:78] = -26
        db[73] = -6
        self.assertEqual(phrase_stop(db, 0, 45, len(db)), 73)

    def test_adjacent_phrase_and_audio_bounds(self):
        db = np.full(180, -3.)
        self.assertEqual(phrase_stop(db, 20, 79, 80), 80)
        self.assertEqual(phrase_stop(db, 20, 60, 130), 130)
        self.assertEqual(phrase_stop(db, 20, 60, 200), len(db))
        db[168:] = -60
        self.assertEqual(phrase_stop(db, 20, 60, 180), 180)

    def test_silence_between_syllables_does_not_end_line(self):
        db = np.full(175, -55.)
        db[10:40] = -7
        db[95:122] = -5
        self.assertEqual(phrase_stop(db, 10, 110, 175), 125)


if __name__ == '__main__':
    unittest.main()
