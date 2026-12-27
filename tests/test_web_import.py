"""Offline lyric previews and snapshot imports against disposable song folders."""
import copy
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

import catalog
import lyrics
import web_import
import web_lyrics


URL = 'https://utaten.com/lyric/test123/'


def snapshot():
    return dict(url=URL + '?ref=ignored#anchor', title=' 練習 ', artist=' テスト ',
                lines=[dict(parts=[['宇宙', 'そら'], ['Ａ　猫？', '']], stanza=True),
                       dict(parts=[['ABC', '']], stanza=True)])


class PreviewTests(unittest.TestCase):
    def setUp(self):
        self.fetch = self.enterContext(patch('web_lyrics.fetch', side_effect=AssertionError('unexpected fetch')))

    def test_site_readings_and_dictionary_are_independent(self):
        page = web_lyrics.parse_page(URL, """
            <div class="hiragana"><ruby>宇宙<rt>そら</rt></ruby>Ａ　猫？<br><br>ABC</div>
        """)
        page['warnings'].append('注意')
        self.fetch.side_effect = None
        self.fetch.return_value = page
        before = copy.deepcopy(page)
        for prefer, fill, expected_readings, counts in (
            (True, True, ['そら', 'ねこ'], (1, 1)),
            (True, False, ['そら'], (1, 0)),
            (False, True, ['うちゅう', 'ねこ'], (0, 2)),
            (False, False, [], (0, 0)),
        ):
            with self.subTest(prefer=prefer, fill=fill):
                req = dict(url='utaten.com/lyric/test123?ref=unused', preferRuby=prefer, fillMissing=fill)
                result = web_import.preview(req, fetch_page=True)
                self.fetch.assert_called_once_with(URL)
                self.fetch.reset_mock()
                self.assertEqual((result['supplied'], result['added']), counts)
                first, second = result['lines']
                self.assertEqual(''.join(w for w, _ in first['parts']), '宇宙Ａ　猫？')
                self.assertEqual([k for _, k in first['parts'] if k], expected_readings)
                self.assertFalse(first['stanza'])
                self.assertTrue(second['stanza'])
                self.assertIn('注意', result['warnings'])
                self.assertTrue(any('日语读音' in w for w in result['warnings']))
                self.assertEqual(page, before)

    def test_manual_input_is_local_and_discards_untrusted_fields(self):
        raw = snapshot()
        raw.update(warnings=['do not trust'], url='https://example.invalid/', expected='abc')
        raw['lines'][1].update(a=3, b=7, stanza='true', review=True, translation='unknown')
        checked = web_import.preview(raw)
        self.assertEqual(checked['url'], '')
        self.assertEqual((checked['title'], checked['artist']), ('練習', 'テスト'))
        self.assertNotIn('expected', checked)
        self.assertNotIn('do not trust', checked['warnings'])
        self.assertFalse(checked['lines'][0]['stanza'])
        self.assertEqual(checked['lines'][1], dict(parts=[['ABC', '']], stanza=False))
        self.assertEqual(checked['lines'][0]['parts'][0], ['宇宙', 'そら'])
        self.fetch.assert_not_called()

    def test_bad_url_rejected_before_fetch(self):
        for req in (None, {}, {'url': 'https://example.invalid/'}, {'url': URL + '?x=' + 'x' * 2048}):
            with self.subTest(req=str(req)[:60]), self.assertRaises(ValueError):
                web_import.preview(req, fetch_page=True)
        self.fetch.assert_not_called()

    def test_invalid_input_types_and_characters(self):
        for extra in ({'artist': 1}, {'title': 'x' * 241}, {'artist': '\x00'}, {'lines': None},
                      {'lines': []}, {'lines': ['x']}, {'lines': [dict(parts=[])]}):
            with self.subTest(extra=extra), self.assertRaises(ValueError):
                web_import.validate({**snapshot(), **extra})
        for pair in ('ab', ['x'], [1, ''], ['', 'あ'], ['　', ''], ['a\nb', ''], ['a', '\r'],
                     ['a', '\ud800'], ['a' * 601, ''], ['a', 'あ' * 601]):
            with self.subTest(pair=repr(pair)[:40]), self.assertRaises(ValueError):
                web_import.validate(dict(url=URL, lines=[dict(parts=[pair])]))

    def test_limits_and_validation_after_dictionary_expansion(self):
        one = ['あ', '']
        for lines in ([dict(parts=[one])] * 651, [dict(parts=[one] * 501)],
                      [dict(parts=[['a' * 600, '']] * 40 + [one])],
                      [dict(parts=[['a', 'あ' * 600]] * 80 + [['a', 'あ']])]):
            with self.assertRaises(ValueError):
                web_import.validate(dict(url=URL, lines=lines))
        limit = [dict(parts=[['a' * 600, 'あ' * 600]] * 40)]
        self.assertEqual(web_import.validate(dict(url=URL, lines=limit))['lines'][0]['parts'],
                         limit[0]['parts'])
        raw = dict(lines=[dict(parts=[['猫' * 501, '']])])
        with patch('rubytext.auto', return_value=[['猫', 'ねこ']] * 501):
            with self.assertRaises(ValueError):
                web_import.preview(raw)


class SnapshotImportTests(unittest.TestCase):
    def setUp(self):
        self.lib = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.song = self.lib / ('1' * 24)
        self.peer = self.lib / ('2' * 24)
        for folder in (self.song, self.peer):
            folder.mkdir()
            (folder / 'info.json').write_text('{"duration":4,"mode":"original"}', encoding='utf8')
        catalog.write(self.lib, {self.peer.name: {'song': self.song.name}})
        self.current = self.song / 'lyrics.json'
        self.previous = self.song / 'lyrics.previous.json'
        self.enterContext(patch('web_lyrics.fetch', side_effect=AssertionError('unexpected fetch')))
        self.enterContext(patch('demand.model_files.require_all'))
        self.enterContext(patch('demand.decode', return_value=np.full((2, 44100 * 4), .1, dtype='f')))
        self.align = self.enterContext(patch('lyrics.segment_from_audio', side_effect=self.synthetic_alignment))

    def synthetic_alignment(self, work, lines, progress, duration, *, mixed):
        self.assertEqual(work.parent, self.lib)
        self.assertNotIn(work, (self.song, self.peer))
        self.assertTrue((work / 'vocals.wav').is_file())
        self.assertTrue(mixed)
        self.assertEqual(duration, 4)
        return [dict(a=i + .15, b=i + .95, parts=parts, review=i == 1)
                for i, parts in enumerate(lines)]

    def load(self, expected, *, kind='web', payload=None, progress=lambda *_: None):
        raw = {**(payload if payload is not None else snapshot()), 'expected': expected}
        return lyrics.create(self.song, kind, json.dumps(raw).encode('utf8'), progress, method='fast')

    def saved_bytes(self):
        return self.current.read_bytes(), self.previous.read_bytes()

    def test_import_uses_confirmed_pairs_and_model_timing_only(self):
        payload = snapshot()
        payload['lines'][0].update(a=3.7, b=4, practiceEnd=4, review=True)
        payload['lines'].append(copy.deepcopy(payload['lines'][0]))
        doc = self.load('', payload=payload)
        self.assertEqual(doc['source'], 'web')
        self.assertEqual(doc['method'], 'mix')
        self.assertEqual(doc['origin'], dict(url=URL, title='練習', artist='テスト'))
        self.assertNotIn('expected', doc)
        self.assertEqual([r['parts'] for r in doc['rows']], [r['parts'] for r in payload['lines']])
        self.assertEqual([r.get('stanza', False) for r in doc['rows']], [False, True, True])
        self.assertEqual([r['review'] for r in doc['rows']], [False, True, False])
        self.assertEqual(doc['rows'][0]['a'], .15)
        self.assertNotIn('practiceEnd', doc['rows'][0])
        self.assertEqual(json.loads(self.current.read_bytes()), doc)
        self.assertFalse(self.previous.exists())
        self.assertFalse(self.align.call_args.args[0].exists())

    def test_shared_edit_manual_replace_and_restore_preserve_origin(self):
        web = self.load('')
        web['rows'][1].update(translation='练习', practiceEnd=1.8)
        edited = lyrics.save(self.peer, web)
        manual = self.load(edited['revision'], kind='manual')
        self.assertEqual(manual['origin'], dict(url='', title='練習', artist='テスト'))
        self.assertEqual(manual['source'], 'manual')
        self.assertTrue(manual['rows'][1]['stanza'])
        self.assertEqual(json.loads(self.previous.read_bytes()), edited)
        self.assertFalse((self.peer / 'lyrics.json').exists())
        restored = lyrics.save(self.peer, dict(revision=manual['revision'], restorePrevious=True))
        self.assertEqual(restored['origin'], web['origin'])
        self.assertEqual(restored['rows'], web['rows'])
        self.assertEqual(json.loads(self.previous.read_bytes()), manual)

    def test_stale_revision_refused_before_alignment(self):
        first = self.load('')
        self.load(first['revision'])
        before = self.saved_bytes()
        self.align.reset_mock()
        for expected in (first['revision'], '', None, 0):
            with self.subTest(expected=expected), self.assertRaisesRegex(ValueError, '更新'):
                self.load(expected)
        self.align.assert_not_called()
        self.assertEqual(self.saved_bytes(), before)

    def test_change_during_alignment_keeps_concurrent_edit_and_backup(self):
        first = self.load('')
        current = copy.deepcopy(first)
        current['rows'][0]['translation'] = '其他页面'
        committed = []

        def concurrent_save(*args, **kwargs):
            result = self.synthetic_alignment(*args, **kwargs)
            committed.append(lyrics.save(self.peer, current))
            return result

        self.align.side_effect = concurrent_save
        with self.assertRaisesRegex(ValueError, '更新'):
            self.load(first['revision'], kind='manual')
        self.assertEqual(json.loads(self.current.read_bytes()), committed[0])
        self.assertEqual(json.loads(self.previous.read_bytes()), first)

    def test_errors_and_cancellation_never_publish_partial_results(self):
        first = self.load('')
        current = self.load(first['revision'], kind='manual')
        version = current['revision']
        before = self.saved_bytes()
        with self.assertRaises(ValueError):
            self.load(version, payload={**snapshot(), 'url': 'https://example.invalid/'})
        self.assertEqual(self.saved_bytes(), before)
        for failure in (ValueError('model unavailable'), InterruptedError()):
            self.align.side_effect = failure
            with self.assertRaises(type(failure)):
                self.load(version)
            self.assertEqual(self.saved_bytes(), before)
            self.assertFalse(self.align.call_args.args[0].exists())
        self.align.side_effect = None
        for rows in ([], [dict(a=0, b=1, parts=[['あ', '']])] * 2):
            self.align.return_value = rows
            with self.assertRaises(ValueError):
                self.load(version)
            self.assertEqual(self.saved_bytes(), before)

    def failed_write(self, revision):
        atomic = catalog.atomic

        def fail_primary(path, data):
            if path == self.current:
                raise OSError('simulated primary write failure')
            atomic(path, data)

        with patch('catalog.atomic', side_effect=fail_primary):
            with self.assertRaises(OSError):
                self.load(revision)

    def test_failed_primary_write_preserves_previous_backup(self):
        first = self.load('')
        second = self.load(first['revision'], kind='manual')
        before = self.saved_bytes()
        self.assertNotEqual(*before)
        self.failed_write(second['revision'])
        self.assertEqual(self.saved_bytes(), before)
        restored = lyrics.save(self.song, dict(revision=second['revision'], restorePrevious=True))
        self.assertEqual(restored['origin'], first['origin'])
        self.assertEqual(restored['source'], first['source'])

    def test_failed_primary_write_does_not_invent_a_restore_point(self):
        first = self.load('')
        self.failed_write(first['revision'])
        self.assertFalse(self.previous.exists())
        self.assertEqual(json.loads(self.current.read_bytes()), first)


if __name__ == '__main__':
    unittest.main()
