"""Synthetic 20 ms CTC paths. No downloads, models or library required."""
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np

import lyrics
from lyric_alignment import timeline


def path(frames, quality=.95):
    return np.asarray(frames, dtype=int), quality


def align(words, kana, phones, db, events=None):
    lines = [[[word, '']] for word in words]
    if events is None:
        events = np.zeros(len(db), dtype=int)
    return timeline(lines, kana, phones, db, events, len(db) / 50)


class JointAlignmentTest(unittest.TestCase):
    def test_disagreeing_paths_cannot_collapse_a_line(self):
        # The middle kana candidate scores higher in isolation but would
        # consume most of the much more reliable following phone match.
        kana = [path([8, 30, 70]), path([240, 265, 300], .35), path([306, 320, 343], .2)]
        phones = [path([8, 30, 70]), path([75, 130, 148], 0), path([153, 171, 210])]
        rows = align(['あい', 'うえお', 'かきく'], kana, phones, np.full(360, -4.))
        self.assertEqual([r['a'] for r in rows], [.08, 1.42, 2.98])
        self.assertEqual(rows[1]['b'], rows[2]['a'])
        self.assertIn('匹配', rows[1]['reviewReason'])

    def test_credible_kana_can_replace_a_weak_phone_path(self):
        rows = align(['かな'], [path([40, 70, 96])], [path([5, 70, 96], .3)], np.zeros(120))
        self.assertEqual(rows[0]['a'], .72)

    def test_english_pickup_and_contiguous_repeat(self):
        db = np.zeros(440)
        db[5:40] = -50
        p = np.array([90, 94, 98, 109, 117, 136, 140])
        paths = [path(p), path([170, 208, 229]), path(p + 220)]
        rows = align(['Hey! あいう', 'えお', 'Hey! あいう'], paths, paths, db)
        self.assertEqual(rows[0]['a'], .78)
        self.assertEqual(rows[2]['a'], 5.18)
        self.assertEqual(rows[1]['b'], rows[2]['a'])

    def test_repeat_corrects_only_an_isolated_first_peak(self):
        base = np.array([30, 34, 39, 46, 57, 61, 65, 69, 75, 85])
        repeat = base + 200
        repeat[0] -= 17
        paths = [path(base), path(repeat)]
        words = ['かきくけこ'] * 2
        rows = align(words, paths, paths, np.zeros(300))
        self.assertAlmostEqual(rows[1]['a'] - rows[0]['a'], 4.)
        repeat[1] -= 17
        paths[1] = path(repeat)
        rows = align(words, paths, paths, np.zeros(300))
        self.assertEqual(rows[1]['a'], 4.18)

    def test_repeated_pulses_can_precede_the_first_forced_peak(self):
        db = np.zeros(425)
        db[80:102] = -45
        events = np.zeros(len(db), dtype=int)
        events[102:280:17] = 12
        paths = [path([6, 30, 60, 110]), path([153, 160, 270, 315])]
        rows = align(['あおい', 'はは'], paths, paths, db, events)
        self.assertEqual(rows[1]['a'], 2.02)
        self.assertLess(rows[0]['b'], rows[1]['a'])
        rows = align(['あおい', 'はは'], paths, paths, db)
        self.assertEqual(rows[1]['a'], 2.98)

    def test_unmatched_lines_use_voice_not_an_instrumental_intro(self):
        db = np.full(500, -50.)
        db[200:245] = db[260:288] = db[388:443] = -3
        paths = [path([], 0), path([262, 280]), path([], 0)]
        rows = align(['Hello', 'うえ', 'OK'], paths, paths, db)
        self.assertEqual([r['a'] for r in rows], [4., 5.18, 7.76])
        self.assertTrue(rows[0]['review'] and rows[2]['review'])
        with self.assertRaisesRegex(ValueError, '可定位的人声'):
            align(['Hello', 'うえ', 'OK'], paths, paths, np.full(500, -50.))

    def test_unmatched_line_after_sustained_note(self):
        db = np.full(300, -60.)
        db[10:100] = db[180:220] = db[243:265] = -2
        paths = [path([15, 25]), path([], 0), path([247, 265])]
        rows = align(['ええ', 'Hello', 'ああ'], paths, paths, db)
        self.assertAlmostEqual(rows[0]['b'], 2.06)
        self.assertEqual(rows[1]['a'], 3.6)

    def test_separate_english_lines_follow_unequal_voiced_sections(self):
        db = np.full(400, -60.)
        db[12:37] = db[170:290] = db[345:375] = -4
        paths = [path([], 0), path([], 0), path([349, 370])]
        rows = align(['Yo', 'Come on', 'おい'], paths, paths, db)
        self.assertEqual(rows[1]['a'], 3.4)
        self.assertLess(rows[0]['b'], 1.)

    def test_continuous_instrumental_does_not_consume_whole_outro_in_mix(self):
        paths = [path([20, 50])]
        args = ([[['かな', '']]], paths, paths, np.zeros(1050), np.zeros(1050), 21.)
        mixed = timeline(*args, mixed=True)[0]
        self.assertLess(mixed['b'], 6)
        self.assertIn('伴奏', mixed['reviewReason'])
        self.assertEqual(timeline(*args)[0]['b'], 21.)

    def test_inconsistent_density_is_flagged_without_moving_reliable_neighbours(self):
        paths = [path([10, 12], .05), path([13, 23], .9), path([80, 91])]
        rows = align(['かなかな', 'さし', 'すせ'], paths, paths, np.zeros(100))
        self.assertGreaterEqual(rows[0]['b'] - rows[0]['a'], .16)
        self.assertTrue(rows[0]['review'])
        self.assertEqual(rows[2]['a'], 1.52)
        for left, right in zip(rows, rows[1:]):
            self.assertLessEqual(left['b'], right['a'])

    def test_empty_and_impossible_paths_fail_cleanly(self):
        with self.assertRaisesRegex(ValueError, '未匹配'):
            align(['Hello'], [path([], 0)], [path([], 0)], np.zeros(100))
        with self.assertRaisesRegex(ValueError, '过密'):
            align(['あいうえお'], [path([0, 2])], [path([0, 2])], np.zeros(8))

    def test_reason_round_trip_and_manual_confirmation(self):
        with TemporaryDirectory() as tmp:
            folder = Path(tmp) / ('a' * 24)
            folder.mkdir()
            (folder / 'info.json').write_text('{"duration":2}', encoding='utf8')
            paths = [path([5, 45], .2)]
            rows = align(['あい'], paths, paths, np.zeros(100))
            doc = lyrics.save(folder, dict(source='txt', rows=rows))
            self.assertEqual(doc['rows'], rows)
            doc['rows'][0]['review'] = False
            saved = lyrics.save(folder, doc)
            self.assertNotIn('reviewReason', saved['rows'][0])
