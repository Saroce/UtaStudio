"""In-memory microphone analysis for the practice player."""
import logging
import struct
import threading

import numpy as np

import model_files
import pitch


_RATE = 16_000
_HEADER = struct.Struct('<4sI4s4sIHHIIHH4sI')
MIN_BYTES = _HEADER.size + 2 * (_RATE * 80 // 1000)
MAX_BYTES = _HEADER.size + 2 * _RATE * 125


def _decode(raw):
    # The recorder supplies a canonical PCM header. Reject truncated samples,
    # extra chunks and conflicting sizes before giving any data to a decoder.
    if not isinstance(raw, bytes) or len(raw) < MIN_BYTES:
        raise ValueError('录音太短，请至少录制 0.08 秒。')
    if len(raw) > MAX_BYTES:
        raise ValueError('录音超过 125 秒，请缩短练习选段。')
    expected = (b'RIFF', len(raw) - 8, b'WAVE', b'fmt ', 16, 1, 1,
                _RATE, 2 * _RATE, 2, 16, b'data', len(raw) - _HEADER.size)
    if len(raw) % 2 or _HEADER.unpack_from(raw) != expected:
        raise ValueError('录音格式或长度无效，请使用单声道 16 kHz、16 位 PCM WAV。')
    return np.frombuffer(raw, dtype='<i2', offset=_HEADER.size).astype('f') / 32768


# An RMVPE session is hundreds of MB. Reuse it across consecutive takes,
# then release it promptly. The timer never retains any microphone data.
_lock = threading.Lock()
_network = None
_expiry = None


def _expire():
    global _network, _expiry
    with _lock:
        if _expiry is threading.current_thread():
            _network = _expiry = None


def _track(samples):
    global _network, _expiry
    with _lock:
        if _expiry is not None:
            _expiry.cancel()
            _expiry = None
        if np.ptp(samples) and (model_files.ROOT / 'rmvpe.onnx').is_file():
            try:
                if _network is None:
                    _network = pitch.Model('rmvpe.onnx')
                result = pitch.track_16k(samples, lambda *_: None, _network)
            except Exception:
                # A partially installed model or an unavailable runtime should
                # not keep someone from evaluating a take they just recorded.
                logging.warning('录音音高分析无法使用 RMVPE，已切换到 Praat。')
            else:
                _expiry = threading.Timer(30, _expire)
                _expiry.daemon = True
                _expiry.start()
                return result
        _network = None
        return pitch.track_16k(samples, lambda *_: None)


def analyze(raw: bytes) -> dict:
    """Return unshifted MIDI pitches at t = i × 10 ms, keeping silent gaps."""
    curve, flags, _, device = _track(_decode(raw))
    engine = 'Praat' if device == 'Praat' else 'RMVPE + Praat · ' + device
    return dict(curve=curve.round(2).tolist(), flags=flags.astype(int).tolist(), engine=engine)
