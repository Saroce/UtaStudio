"""Find the end of a sung phrase from the vocal stem's 20 ms RMS frames."""
import numpy as np


def phrase_stop(db, start, last, following):
    """Return an exclusive frame, staying within the next onset and the audio."""
    following = min(int(following), len(db))
    tail = max(int(start) + 5, int(last) + 3)
    # Keep the existing 60 ms release and join gaps shorter than 200 ms.
    release, join = 3, 10
    if following - tail < release + join:
        return following

    # The stem is normalized to its 95th percentile. A local reference also
    # lets quieter phrases sustain below the cutoff used for a loud chorus.
    levels = np.asarray(db)
    reference = levels[max(int(start), tail - 25):tail]
    gate = np.clip(np.percentile(reference, 75) - 23, -28, -23)
    quiet = levels[tail:following] < gate
    # Ignore isolated clicks in a pause, but bridge brief dips in a vowel.
    quiet[1:-1] |= quiet[:-2] & quiet[2:]
    pauses = np.flatnonzero(np.convolve(quiet, np.ones(8, dtype=int), 'valid') == 8)
    if not pauses.size:
        return following

    # Only trim the last 300 ms of a fade into a confirmed pause. A sustained
    # quiet note can last arbitrarily long before falling below the gate.
    end = tail + int(pauses[0])
    left = max(tail, end - 15)
    audible = np.flatnonzero(levels[left:end] >= gate + 6)
    if audible.size:
        end = left + int(audible[-1]) + 1
    stop = end + release
    return following if following - stop < join else stop
