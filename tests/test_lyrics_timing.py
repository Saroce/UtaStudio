"""Exercise shared timing and local waveform extraction on disposable songs."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import numpy as np
import soundfile as sf

import catalog
import lyrics


class TimingTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.library = Path(temp.name)
        self.folder = self.library / ('1' * 24)
        self.folder.mkdir()
        (self.folder / 'info.json').write_text('{"duration":90}', encoding='utf8')

    def timed(self, text):
        return lyrics.create(self.folder, 'lrc', text.encode('utf8'), lambda *_: None)

    def test_blank_cues_end_both_phrases(self):
        doc = self.timed('[00:05.00]テスト\n[00:09.00]\n[00:30.00]かな\n[00:37.00]\n[00:39.00]')
        self.assertEqual([(r['a'], r['b']) for r in doc['rows']], [(5,9), (30,37)])

    def test_bilingual_same_timestamp_keeps_order_and_deduplicates(self):
        doc = self.timed('[00:01.3]テスト\n[00:01.300]译文\n[00:01.30]译文\n[00:01.30]注释\n'
                         '[00:03.00][00:08.00]かな\n[00:03.00][00:08.00]假名')
        self.assertEqual(len(doc['rows']), 3)
        first, second, last = doc['rows']
        self.assertEqual(''.join(p[0] for p in first['parts']), 'テスト')
        self.assertEqual(first['translation'], '译文\n注释')
        self.assertEqual((first['a'],first['b']), (1.3,3))
        self.assertEqual((second['translation'],last['translation']), ('假名','假名'))
        self.assertEqual(last['b'], 90)

    def test_negative_offset_collision_and_short_cue(self):
        doc = self.timed('[offset:-250]\n[00:00.10]テスト\n[00:00.20]测试\n[00:00.26]\n'
                         '[00:01.25]かな\n[00:01.30]')
        first, last = doc['rows']
        self.assertEqual((first['a'], first['b'], first['translation']), (0,1,'测试'))
        self.assertEqual((last['a'], last['b']), (1,1.05))

    def test_manual_cutoff_and_restore_across_versions(self):
        base = self.timed('[00:01]日文\n[00:01]译文\n[00:08]かな')
        peer = self.library / ('2' * 24)
        peer.mkdir()
        (peer / 'info.json').write_text('{"duration":90}', encoding='utf8')
        catalog.write(self.library, {peer.name: {'song':self.folder.name}})
        base['rows'][0]['practiceEnd'] = 4.37
        edited = lyrics.save(peer, base)
        self.assertEqual(edited['rows'][0]['b'], 8)
        self.assertEqual(edited['rows'][0]['practiceEnd'], 4.37)
        self.assertFalse((peer/'lyrics.json').exists())
        with self.assertRaisesRegex(ValueError, '其他页面'):
            lyrics.save(peer, {'revision':base['revision'], 'restorePrevious':True})
        restored = lyrics.save(self.folder, {'revision':edited['revision'], 'restorePrevious':True})
        self.assertNotIn('practiceEnd', restored['rows'][0])
        self.assertEqual(restored['rows'][0]['translation'], '译文')
        reverted = lyrics.save(peer, {'revision':restored['revision'], 'restorePrevious':True})
        self.assertEqual(reverted['rows'], edited['rows'])

    def test_invalid_cutoff_and_restore_without_backup(self):
        doc = self.timed('[00:02]かな\n[00:06]テスト')
        for end in (2, 2.04, 6.01):
            with self.subTest(end=end):
                doc['rows'][0]['practiceEnd'] = end
                with self.assertRaisesRegex(ValueError,'练习结束点'):
                    lyrics.save(self.folder,doc)
        with self.assertRaisesRegex(ValueError,'没有可恢复'):
            lyrics.save(self.folder, {'revision':doc['revision'], 'restorePrevious':True})
        saved = json.loads((self.folder/'lyrics.json').read_text('utf8'))
        self.assertNotIn('practiceEnd',saved['rows'][0])

    def test_promoted_lyric_regenerates_ruby(self):
        doc = self.timed('[00:01]测试\n[00:01]空')
        doc['rows'][0].update(parts=[['空','']], translation='测试', autoRuby=True)
        updated = lyrics.save(self.folder,doc)
        self.assertTrue(updated['rows'][0]['parts'][0][1])
        self.assertNotIn('autoRuby',updated['rows'][0])

    def test_waveform_bounds_and_vocal_preference(self):
        sample = np.zeros(44100)
        sample[22050] = .64
        sf.write(self.folder/'mix.wav', sample, 44100)
        data = lyrics.timing_wave(self.folder, .25, .75)
        self.assertEqual(data['source'], 'mix')
        self.assertLessEqual(len(data['wave']),1600)
        self.assertEqual(max(data['wave']),100)
        self.assertAlmostEqual(data['wave'].index(100)/len(data['wave']),.5,places=2)
        sf.write(self.folder/'vocals.wav', np.zeros_like(sample), 44100)
        data = lyrics.timing_wave(self.folder, .25, .75)
        self.assertEqual(data['source'],'vocals')
        self.assertEqual(max(data['wave']),0)
        for a,b in ((0,0),(1,2),(-1,0),(0,121),(float('nan'),1)):
            with self.subTest(a=a, b=b):
                with self.assertRaises(ValueError):
                    lyrics.timing_wave(self.folder,a,b)


if __name__ == '__main__':
    unittest.main()
