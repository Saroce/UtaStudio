"""Tests only synthetic audio and temporary libraries. No installed models needed."""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import threading
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import numpy as np
import soundfile as sf

import audio_store
import catalog
from decode_audio import FF
import demand
import features
import model_files


def progress(*args):
    pass


def measure(x, v, mode, folder, progress):
    frames = len(x[0]) // 441
    (folder / 'pitch.csv').write_bytes(b'header\n' + b'pitch\n' * frames)
    (folder / 'notes.csv').write_bytes(b'header\n')
    return dict(curve=[60] * frames, notes=[], flags=[0] * frames, other=[]), 'test'


class RepairTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.lib = self.root / 'library'
        self.lib.mkdir()
        self.models = self.root / 'models'
        self.models.mkdir()
        self.enterContext(patch.object(model_files, 'ROOT', self.models))
        self.src = self.root / 'tone.wav'
        self.samples = .25 * np.sin(2 * np.pi * 220 * np.arange(44100) / 44100)
        sf.write(self.src, self.samples, 44100)
        self.ids = catalog.keys(hashlib.sha256(self.src.read_bytes()))
        self.uid = self.add()
        self.folder = self.lib / self.uid
        self.original = catalog.original(self.folder, catalog.audio_spec(self.folder))

    def add(self, mode='original', pitch=True):
        return demand.add(self.lib, self.src, self.src.name, mode, self.ids, progress, pitch)

    def row(self):
        return next(v for v in catalog.items(self.lib) if v['id'] == self.uid)

    def allow(self, *groups):
        for files in model_files.missing(groups).values():
            for name in files:
                path = self.models / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(b'available')

    def stems(self, mode='quality', pitch=False):
        self.allow(mode, 'fast', 'pitch')
        with patch('engine.separate', return_value=(np.tile(self.samples * 6, (2, 1)), 'test')), \
                patch('process.measure', side_effect=measure):
            return self.add(mode, pitch)

    def test_restores_all_versions_without_resetting_gain_lyrics_or_analysis(self):
        self.stems('fast', True)
        second = self.stems('quality')
        self.assertNotEqual(second, self.uid)
        features.dump(self.folder / 'lyrics.json', {'revision': 'before', 'rows': [{'a': .1}]})
        preserved = {f: f.read_bytes() for uid in (self.uid, second) for f in (self.lib / uid).iterdir()}
        original = self.original.read_bytes()
        self.original.unlink()
        self.assertTrue(all('source' in v['issues'] for v in catalog.items(self.lib)))
        demand.check_repair(self.lib, self.uid, self.ids)
        self.assertEqual(second, self.add())
        self.assertEqual(original, self.original.read_bytes())
        self.assertTrue(all(not v['issues'] for v in catalog.items(self.lib)))
        for f, previous in preserved.items():
            self.assertEqual(f.read_bytes(), previous)

    def test_rejects_same_length_wrong_source_and_inconsistent_association(self):
        self.original.unlink()
        sf.write(self.src, -self.samples, 44100)
        different = catalog.keys(hashlib.sha256(self.src.read_bytes()))
        with self.assertRaisesRegex(ValueError, '不符'):
            demand.check_repair(self.lib, self.uid, different)
        with self.assertRaisesRegex(ValueError, '校验失败'):
            self.add()
        self.assertFalse(self.original.exists())
        spec = catalog.audio_spec(self.folder)
        spec['source'] = different['quality'] + '.flac'
        features.dump(self.folder / 'audio.json', spec)
        self.assertIn('mapping', self.row()['issues'])
        with self.assertRaisesRegex(ValueError, '关联'):
            self.add()
        self.assertFalse(catalog.original(self.folder, spec).exists())

    def test_missing_data_and_source_index(self):
        (self.folder / 'data.json').write_bytes(b'{')
        (self.folder / 'audio.json').unlink()
        self.assertEqual(set(self.row()['issues']), {'wave', 'source'})
        self.assertEqual(features.player_data(self.folder)['curve'], [])
        self.assertEqual(self.add(), self.uid)
        self.assertTrue(any(features.player_data(self.folder)['wave']))
        self.assertEqual(self.row()['issues'], {})

    def test_restores_missing_playback_index_with_separation_gain(self):
        self.stems()
        before = catalog.audio_spec(self.folder)
        self.assertLess(before['gain'], 1)
        (self.folder / 'audio.json').unlink()
        self.assertIn('source', self.row()['issues'])
        self.add()
        self.assertEqual(catalog.audio_spec(self.folder), before)
        self.assertEqual(self.row()['issues'], {})

    def test_detect_truncated_audio_and_invalid_curve(self):
        self.stems('quality', True)
        stem = self.folder / 'vocals.flac'
        stem.write_bytes(stem.read_bytes()[:stem.stat().st_size//2])
        data = features.read(self.folder / 'data.json')
        data['curve'][50] = 'invalid'
        features.dump(self.folder / 'data.json', data)
        self.assertEqual(set(self.row()['issues']), {'pitch', 'stems'})
        self.assertEqual(features.player_data(self.folder)['curve'], [])
        self.stems('quality', True)
        self.assertEqual(self.row()['issues'], {})

    def test_http_repair_wrong_file_then_retry(self):
        # Load the handler with a temporary root so its library and log are isolated.
        entry = Path(__file__).resolve().parents[1] / 'server.py'
        spec = importlib.util.spec_from_file_location('repair_server', entry)
        server = importlib.util.module_from_spec(spec)
        server.__file__ = str(self.root / 'server.py')
        with patch('logging.basicConfig'):
            spec.loader.exec_module(server)
        self.original.unlink()
        with server.LocalServer((server.HOST, 0), server.Handler) as http:
            server.PORT = http.server_port
            server.BASE = f'http://{server.HOST}:{server.PORT}'
            thread = threading.Thread(target=http.serve_forever, daemon=True)
            thread.start()
            try:
                def submit(raw):
                    req = Request(server.BASE + '/analyze?mode=original&repair=' + self.uid,
                                  data=raw, headers={'X-VocalScope': '1'})
                    with urlopen(req, timeout=5) as res:
                        return json.load(res)
                with self.assertRaises(HTTPError) as rejected:
                    submit(b'wrong file')
                self.assertEqual(rejected.exception.code, 400)
                self.assertFalse(self.original.exists())
                self.assertFalse(server.busy.locked())
                self.assertTrue(submit(self.src.read_bytes())['ok'])
                self.assertTrue(server.busy.acquire(timeout=5))
                server.busy.release()
                self.assertEqual(server.state['status'], 'done')
                self.assertTrue(self.original.exists())
                with urlopen(server.BASE + '/library', timeout=5) as res:
                    self.assertEqual(json.load(res)[0]['issues'], {})
            finally:
                http.shutdown()
                thread.join(timeout=5)

    def test_mp3_source_restored_without_conversion(self):
        mp3 = self.root / 'tone.mp3'
        subprocess.run([FF, '-nostdin', '-v', 'error', '-i', str(self.src), str(mp3)],
                       check=True, timeout=20)
        ids = catalog.keys(hashlib.sha256(mp3.read_bytes()))
        uid = demand.add(self.lib, mp3, mp3.name, 'original', ids, progress)
        original = catalog.original(self.lib / uid, catalog.audio_spec(self.lib / uid))
        self.assertEqual(original.suffix, '.mp3')
        original.unlink()
        demand.add(self.lib, mp3, 'other-name.audio', 'original', ids, progress)
        self.assertEqual(mp3.read_bytes(), original.read_bytes())
        self.assertTrue(all(not v['issues'] for v in catalog.items(self.lib)))

    def test_detect_and_rebuild_incomplete_results_then_clear(self):
        self.stems('quality', True)
        self.assertEqual(self.row()['issues'], {})
        (self.folder / 'backing.flac').unlink()
        (self.folder / 'pitch.csv').write_bytes(b'incomplete')
        self.assertEqual(set(self.row()['issues']), {'stems', 'pitch'})
        self.assertEqual(features.flags(self.folder), {'hasPitch': False, 'hasStems': False})
        self.stems('quality', True)
        self.assertEqual(self.row()['issues'], {})
        for f in ('vocals.flac', 'backing.flac'):
            (self.folder / f).unlink()
        self.assertIn('stems', self.row()['issues'])
        features.clear(self.lib, dict(id=self.uid, part='practice'))
        self.assertEqual(self.row()['issues'], {})
        self.assertEqual(features.flags(self.folder), {'hasPitch': False, 'hasStems': False})

    def test_preflight_checks_late_dependencies_before_decode(self):
        with patch('demand.decode') as decode:
            with self.assertRaisesRegex(ValueError, 'models.py quality fast pitch'):
                self.add('quality')
            self.allow('quality', 'pitch')
            with self.assertRaisesRegex(ValueError, 'models.py fast '):
                self.add('quality')
            with self.assertRaisesRegex(ValueError, 'models.py align'):
                with demand.lyric_audio(self.folder, 'quality', progress, 'align'):
                    self.fail()
            decode.assert_not_called()
        self.assertEqual(self.uid, self.add())

    def test_saved_results_do_not_require_original_models(self):
        self.stems('quality')
        (self.models / 'quality-full.onnx').unlink()
        self.allow('align')
        with demand.lyric_audio(self.folder, 'quality', progress, 'align') as (work, mode, _):
            self.assertEqual((work, mode), (self.folder, 'quality'))
        with patch('process.measure', side_effect=measure), patch('engine.separate') as separate:
            demand.append(self.lib, self.uid, 'quality', progress, True)
            separate.assert_not_called()
        (self.models / 'rmvpe.onnx').unlink()
        (self.models / 'Kim_Vocal_2.onnx').unlink()
        self.assertEqual(self.uid, self.add('quality'))
