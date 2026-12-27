"""Exercise the recording endpoint's analyzer with synthetic in-memory WAVs."""
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import threading
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import wave

import numpy as np

import model_files
import pitch
import recording
import server


def wav(samples):
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as writer:
        writer.setparams((1, 2, 16000, 0, 'NONE', ''))
        writer.writeframes((samples * 32767).astype('<i2').tobytes())
    return buf.getvalue()


def tone(rate=16000):
    # 200 ms rests around a 600 ms A4. Keep all rests on the timeline.
    return np.pad(.3 * np.sin(np.arange(3 * rate // 5) * 440 * 2 * np.pi / rate),
                  rate // 5)


class RecordingTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.enterContext(patch.object(model_files, 'ROOT', self.root))
        self.enterContext(patch.object(recording, '_network', None))
        self.enterContext(patch.object(recording, '_expiry', None))

    def test_strict_pcm_format(self):
        raw = wav(tone())
        for idx in [0, 4, 8, 12, 16, 20, 22, 24, 28, 32, 34, 36, 40]:
            changed = bytearray(raw)
            changed[idx] ^= 1
            with self.subTest(offset=idx), self.assertRaisesRegex(ValueError, '格式'):
                recording.analyze(bytes(changed))
        for value in [b'', raw[:-2], raw + b'X', wav(np.zeros(1279)),
                      wav(np.zeros(125 * 16000 + 1))]:
            with self.subTest(length=len(value)), self.assertRaises(ValueError):
                recording.analyze(value)

    def test_silent_takes_and_boundaries(self):
        for count in [1280, 1281, 125 * 16000]:
            result = recording.analyze(wav(np.zeros(count)))
            frames = (count + 159) // 160
            self.assertEqual(result['curve'], [0] * frames)
            self.assertEqual(result['flags'], [0] * frames)

    def assert_a4(self, result):
        json.dumps(result, allow_nan=False)
        self.assertEqual(len(result['curve']), 100)
        self.assertEqual(len(result['flags']), 100)
        self.assertTrue(set(result['flags']).issubset({0, 1}))
        self.assertAlmostEqual(np.median(result['curve'][25:75]), 69, delta=.1)
        self.assertFalse(any(result['flags'][25:75]))
        self.assertFalse(any(result['curve'][:15] + result['curve'][85:]))

    def test_praat_without_model(self):
        result = recording.analyze(wav(tone()))
        self.assert_a4(result)
        self.assertEqual(result['engine'], 'Praat')

    def test_recording_endpoint(self):
        library = self.root / 'library'
        library.mkdir()
        http = self.enterContext(server.LocalServer((server.HOST, 0), server.Handler))
        base = f'http://{server.HOST}:{http.server_port}'
        self.enterContext(patch.multiple(server, LIB=library, PORT=http.server_port,
                                         BASE=base, busy=threading.Lock()))
        self.enterContext(patch.object(server, 'queue_slot', server.QueueSlot(server.busy)))
        worker = threading.Thread(target=http.serve_forever, args=(.02,), daemon=True)
        worker.start()
        self.addCleanup(worker.join, 2)
        self.addCleanup(http.shutdown)
        raw = wav(tone())

        def post(body=raw, mime='audio/wav', more='0'):
            request = Request(base + '/recording/analyze', data=body,
                              headers={'X-VocalScope': '1', 'Content-Type': mime, 'X-More-Parts': more})
            with urlopen(request, timeout=5) as response:
                return json.load(response)

        with server.busy, self.assertRaises(HTTPError) as exc:
            post()
        self.assertEqual(exc.exception.code, 409)
        for data, mime in [(raw, 'audio/mpeg'), (raw[:-2], 'audio/wav'), (b'', 'audio/wav')]:
            with self.assertRaises(HTTPError) as exc:
                post(data, mime)
            self.assertEqual(exc.exception.code, 400)
        self.assert_a4(post(more='1'))
        self.assertFalse(server.queue_slot.acquire(False))
        self.assert_a4(post())
        self.assertTrue(server.queue_slot.acquire(False))
        server.queue_slot.release()
        self.assertFalse(server.busy.locked())
        self.assertEqual(list(library.iterdir()), [])

    def test_abandoned_foreground_request_releases_queue(self):
        mutex = threading.Lock()
        slot = server.QueueSlot(mutex)
        with patch.object(server.time, 'monotonic', return_value=15):
            with mutex:
                slot.defer(5)
            self.assertFalse(slot.acquire())
            self.assertFalse(mutex.locked())
        with patch.object(server.time, 'monotonic', return_value=21):
            self.assertTrue(slot.acquire())
            self.assertTrue(mutex.locked())
            slot.release()

    def test_failed_model_falls_back(self):
        (self.root / 'rmvpe.onnx').touch()
        with patch.object(pitch, 'Model', side_effect=RuntimeError('unavailable')), self.assertLogs():
            result = recording.analyze(wav(tone()))
        self.assert_a4(result)
        self.assertEqual(result['engine'], 'Praat')

    def test_reuse_and_original_track(self):
        (self.root / 'rmvpe.onnx').touch()
        with patch.object(pitch, 'Model') as factory:
            net = factory.return_value
            net.device = 'CPU'
            net.return_value = np.full((1, 1000), 440.)
            try:
                for _ in range(2):
                    result = recording.analyze(wav(tone()))
                    self.assert_a4(result)
                    self.assertIn('RMVPE', result['engine'])
                factory.assert_called_once_with('rmvpe.onnx')
            finally:
                if recording._expiry is not None:
                    recording._expiry.cancel()
            # Traditional 44.1 kHz stereo analysis still checks the same times.
            stereo = np.stack([tone(44100)] * 2)
            curve, flags, _, device = pitch.track(stereo, lambda *_: None)
            self.assertEqual(device, 'CPU')
            self.assert_a4(dict(curve=curve.tolist(), flags=flags.tolist()))


if __name__ == '__main__':
    unittest.main()
