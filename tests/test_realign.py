"""Local lyric correction only touches disposable source data."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import numpy as np
import soundfile as sf

import catalog
import lyrics


class RealignTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.song = Path(temp.name) / ('a' * 24)
        self.song.mkdir()
        (self.song / 'info.json').write_text('{"duration":200}', encoding='utf8')
        sf.write(self.song / 'mix.wav', np.full(16000 * 12, .1), 16000)
        self.doc = lyrics.save(self.song, dict(source='txt', rows=[
            dict(a=1, b=3, parts=[['あ', '']]),
            dict(a=4, b=6, parts=[['空', 'そら']], translation='测试', practiceEnd=5.8, review=True),
            dict(a=6, b=7, parts=[['え', '']], practiceEnd=6.8),
            dict(a=8, b=160, parts=[['お', '']]),
        ]))
        self.req = dict(revision=self.doc['revision'], first=1, last=2)

    def test_anchored_preview_with_stem_and_commit(self):
        sf.write(self.song / 'vocals.wav', np.full(16000 * 12, .2), 16000)
        source = catalog.lyric_file(self.song)
        before = source.read_bytes()
        def align(work, lines, progress, duration, *, mixed):
            self.assertNotEqual(work, self.song)
            self.assertFalse(mixed)
            clip, sr = sf.read(work / 'vocals.wav')
            self.assertEqual(len(clip), 5 * sr)
            self.assertAlmostEqual(float(clip[0]), .2, places=4)
            self.assertEqual(duration, 5)
            self.assertEqual(lines, [[['空', 'そら']], [['え', '']]])
            return [dict(a=.3, b=2), dict(a=2, b=4.99)]
        with patch('lyrics.segment_from_audio', side_effect=align):
            preview = lyrics.realign(self.song, self.req)
        self.assertEqual(source.read_bytes(), before)
        self.assertFalse(source.with_name('lyrics.previous.json').exists())
        self.assertEqual(preview['source'], 'vocals')
        a, b = preview['rows']
        self.assertEqual((a['a'], a['b'], b['a'], b['b']), (3.3, 5., 5., 7.99))
        self.assertTrue(a['review'])
        self.assertNotIn('practiceEnd', a)
        self.assertEqual(a['translation'], '测试')
        self.assertEqual(b['practiceEnd'], 6.8)
        rows = self.doc['rows'][:]
        rows[1:3] = preview['rows']
        saved = lyrics.save(self.song, {**self.doc, 'rows': rows})
        for i in (0, 3):
            self.assertEqual(saved['rows'][i], self.doc['rows'][i])
        self.assertEqual(json.loads(source.with_name('lyrics.previous.json').read_text('utf8')), self.doc)
        with self.assertRaisesRegex(ValueError, '更新'):
            lyrics.realign(self.song, self.req)

    def test_mixed_preview_and_boundaries(self):
        with patch('lyrics.segment_from_audio', return_value=[dict(a=0,b=1),dict(a=1,b=4)]) as align:
            preview = lyrics.realign(self.song, self.req)
            self.assertEqual(preview['source'], 'mix')
            self.assertTrue(align.call_args.kwargs['mixed'])
            self.assertFalse(align.call_args.args[0].exists())
        for result in ([dict(a=0,b=1)], [dict(a=0,b=2),dict(a=1,b=4)]):
            with patch('lyrics.segment_from_audio', return_value=result):
                with self.assertRaises(ValueError):
                    lyrics.realign(self.song, self.req)

    def test_bad_or_unbounded_request(self):
        for req in (None, {}, {'first':-1}, {'first':True}, {'first':2,'last':1}, {'last':4}, {'last':3}):
            with self.subTest(req=req), self.assertRaises(ValueError):
                lyrics.realign(self.song, {**self.req,**req} if req else req)
        sf.write(self.song / 'mix.wav', np.zeros(16000 * 12), 16000)
        with self.assertRaisesRegex(ValueError, '清晰声音'):
            lyrics.realign(self.song, self.req)
