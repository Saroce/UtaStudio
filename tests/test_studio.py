"""只用临时目录和合成音，不读取个人曲库。"""
import base64
import hashlib
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import threading
import unittest
from urllib.request import Request, urlopen

import numpy as np
import soundfile as sf

import artwork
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

    def test_embedded_cover_and_cleanup(self):
        # Attach a one-pixel PNG to the existing temporary test recording.
        png = base64.b64decode(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk'
            '+A8AAQUBAScY42YAAAAASUVORK5CYII=')
        image = self.root / 'cover.png'
        image.write_bytes(png)
        for extension in ('mp3', 'flac'):
            with self.subTest(extension=extension):
                tagged = self.root / ('tagged.' + extension)
                subprocess.run([artwork.get_ffmpeg_exe(), '-nostdin', '-v', 'error',
                                '-i', str(self.src), '-i', str(image), '-map', '0:a',
                                '-map', '1:v', '-c:v', 'copy', '-disposition:v',
                                'attached_pic', str(tagged)], check=True, timeout=15)
                ids = catalog.keys(hashlib.sha256(tagged.read_bytes()))
                uid = demand.add(self.lib, tagged, tagged.name, 'original', ids, lambda *_: None)
                folder = self.lib / uid
                src = catalog.original(folder, catalog.audio_spec(folder))
                self.assertEqual(artwork.load(src), ('image/png', png))
                sidecar = src.with_suffix('.cover')
                self.assertEqual(sidecar.exists(), extension == 'flac')
                item = next(row for row in catalog.items(self.lib) if row['id'] == uid)
                expected = src.stat().st_size + (len(png) if sidecar.exists() else 0)
                self.assertEqual(item['sharedBytes'], expected)
                catalog.change(self.lib, dict(action='remove', ids=[uid]))
                self.assertEqual(artwork.load(src), ('image/png', png))
                removed = catalog.read(self.lib)[uid]['removed']
                catalog.change(self.lib, dict(action='purge', ids=[uid], removed=removed))
                self.assertFalse(src.exists())
                self.assertFalse(sidecar.exists())
                self.assertTrue(tagged.is_file())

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
                cover_url = server.BASE + '/music/' + self.uid + '/cover'
                with urlopen(cover_url, timeout=5) as res:
                    self.assertEqual(res.status, 204)
                src = catalog.original(self.folder, catalog.audio_spec(self.folder))
                image = b'\xff\xd8\xff\xe0test'
                src.with_suffix('.cover').write_bytes(image)
                with urlopen(cover_url, timeout=5) as res:
                    self.assertEqual(res.headers.get_content_type(), 'image/jpeg')
                    self.assertEqual(res.read(), image)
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
