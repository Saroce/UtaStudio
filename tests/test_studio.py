"""只用临时目录和合成音，不读取个人曲库。"""
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import threading
import unittest
from urllib.request import Request, urlopen

import numpy as np
import soundfile as sf

import catalog
import demand
import features
import lyrics
import model_files
import models
import server


class StudioTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.lib = self.root / 'library'
        self.lib.mkdir()
        self.src = self.root / '短音.wav'
        t = np.arange(44100 * 3) / 44100
        sf.write(self.src, .3 * np.sin(2 * np.pi * 440 * t), 44100)
        self.ids = catalog.keys(hashlib.sha256(self.src.read_bytes()))
        self.uid = demand.add(self.lib, self.src, self.src.name, 'original', self.ids, lambda *_: None)
        self.folder = self.lib / self.uid

    def test_original_and_reimport(self):
        self.assertEqual(features.flags(self.folder), {'hasPitch': False, 'hasStems': False})
        self.assertEqual(self.uid, demand.add(self.lib, self.src, '改名.wav', 'original', self.ids, lambda *_: None))
        self.assertEqual(len(catalog.items(self.lib)), 1)
        self.assertEqual(len(features.read(self.folder/'data.json')['wave']), 1800)

    def test_timed_lyrics_and_backup(self):
        doc = lyrics.create(self.folder, 'lrc', '[00:00.00]青い空\n[00:01.50]光'.encode(), lambda *_: None)
        self.assertEqual(doc['rows'][0]['b'], 1.5)
        self.assertEqual(doc['rows'][1]['b'], 3)
        doc['rows'][0]['a'] = .05
        lyrics.save(self.folder, doc)
        self.assertEqual(features.read(self.folder/'lyrics.previous.json')['rows'][0]['a'], 0)

    def test_restore(self):
        catalog.change(self.lib, dict(action='remove', ids=[self.uid]))
        self.assertFalse(catalog.visible(self.folder))
        catalog.change(self.lib, dict(action='restore', ids=[self.uid]))
        self.assertTrue(catalog.visible(self.folder))
        self.assertTrue(self.src.exists())

    def test_model_manifest(self):
        self.assertEqual(set(models.FILES), {f for group in model_files.GROUPS.values() for f in group})
        old = model_files.ROOT
        self.addCleanup(setattr, model_files, 'ROOT', old)
        model_files.ROOT = self.root
        with self.assertRaisesRegex(ValueError, 'models.py pitch'):
            model_files.require('pitch')

    def test_local_playback(self):
        for k in ('LIB', 'PORT', 'BASE'):
            self.addCleanup(setattr, server, k, getattr(server, k))
        server.LIB = self.lib
        with server.LocalServer((server.HOST, 0), server.Handler) as http:
            server.PORT = http.server_port
            server.BASE = f'http://{server.HOST}:{server.PORT}'
            threading.Thread(target=http.serve_forever, daemon=True).start()
            try:
                with urlopen(server.BASE + '/status', timeout=5) as res:
                    self.assertEqual(json.load(res)['app'], 'UtaStudio')
                url = server.BASE + '/music/' + self.uid + '/mix.wav'
                with urlopen(Request(url, headers={'Range': 'bytes=0-99'}), timeout=5) as res:
                    self.assertEqual(res.status, 206)
                    data = res.read()
                    self.assertEqual(len(data), 100)
                    self.assertEqual(data[:4], b'RIFF')
            finally:
                http.shutdown()


if __name__ == '__main__':
    unittest.main()
