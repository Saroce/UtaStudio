"""Combine two ordered CTC paths and vocal activity on a 50 Hz time grid."""
from collections import defaultdict
import re

import numpy as np

from lyric_tail import phrase_stop
from rubytext import norm, reading


def _joint_path(kana, phones, minimum):
    """Viterbi over whole lines. Switching models must not consume a neighbour."""
    layers = []
    for i, pair in enumerate(zip(kana, phones)):
        layer = []
        for model, (path, quality) in enumerate(pair):
            if not len(path):
                continue
            score = quality + (.06 if model else 0)
            # An isolated peak can land on the wrong side of an instrumental.
            if len(path) > 3:
                gap = max(path[1] - path[0], path[-1] - path[-2])
                score -= min(.45, max(0, int(gap) - 28) / 100)
            parent = None
            if layers:
                j, previous = layers[-1]
                need = sum(minimum[j:i])
                def transition(item):
                    total, prior, _ = item
                    overlap = max(0, int(prior[-1]) - int(path[0]) + 1)
                    shortage = max(0, need - int(path[0] - prior[0]))
                    return total - .1 * overlap - .5 * shortage

                parent = max(previous, key=transition)
                score += transition(parent)
            layer.append((score, path, parent))
        if layer:
            layers.append((i, layer))
    if not layers:
        raise ValueError('未匹配到日语歌词。')
    best = max(layers[-1][1], key=lambda item: item[0])
    selected = [None] * len(kana)
    for i, _ in reversed(layers):
        _, selected[i], best = best
    return selected


def _onset(db, peak):
    # CTC peaks are usually 40–80 ms after the consonant.
    left = max(0, peak - 8)
    quiet = np.flatnonzero(db[left:peak + 2] < -23)
    if len(quiet):
        return max(0, min(peak - 2, left + int(quiet[-1])))
    return max(0, peak - 4)


def _pickup(db, left, peak):
    """Find a separate attack before the Japanese part of a mixed-language line."""
    left = max(0, left, peak - 80)
    quiet = db[left:peak] < -23
    if len(quiet) < 12:
        return None
    rests = np.flatnonzero(np.convolve(quiet, np.ones(4, int), 'valid') == 4)
    for k in reversed(rests):
        t = left + int(k) + 4
        if t <= peak - 8 and db[t] >= -23 and np.median(db[t:t + 6]) > -20:
            return t - 1
    return None


def _repeated_attack(db, events, left, peak):
    """Locate the first pulse of a chant, requiring four regular phone attacks."""
    left = max(left, peak - 85, 0)
    right = min(len(db), peak + 100)
    if right <= left:
        return None
    candidates = []
    for token in np.unique(events[left:right]):
        if not token:
            continue
        hits = np.flatnonzero(events[left:right] == token) + left
        for j in range(len(hits) - 3):
            run = hits[j:j + 4]
            step = np.diff(run)
            if step.min() < 9 or step.max() > 40 or np.ptp(step) > 3:
                continue
            if run[0] >= peak - 8 or run[-1] < peak - 4:
                continue
            # Require a fresh attack near the first token, so a rhythm alone
            # cannot move the line into the previous word.
            first = int(run[0])
            lo = max(left, first - 8)
            dips = np.flatnonzero(db[lo:first] < -21)
            if len(dips) and np.median(db[first:first + 5]) > -18:
                candidates.append(lo + int(dips[-1]))
    return min(candidates) if candidates else None


def _repeat_offsets(groups, phones, starts, pickups, ends, db, reasons):
    """Transfer an onset only when the remainder of the same line keeps time."""
    for group in groups.values():
        if len(group) < 2:
            continue
        # Limit work when a short interjection appears hundreds of times.
        refs = sorted(group, key=lambda j: (j not in pickups, -phones[j][1]))[:8]
        for i in group:
            p, quality = phones[i]
            if len(p) < 6 or quality < .65 or i in pickups:
                continue
            anchors = []
            for j in refs:
                q, ref_quality = phones[j]
                if i == j or len(p) != len(q) or ref_quality < .65:
                    continue
                delta = p[1:] - q[1:]
                lag = int(round(np.median(delta)))
                if np.mean(np.abs(delta - lag) <= 5) < .72:
                    continue
                if j in pickups:
                    anchors.append(pickups[j] + lag)
                elif (p[1] - p[0] >= 16 and q[1] - q[0] <= 10
                      and abs(delta[0] - lag) <= 4 and abs(delta[1] - lag) <= 4):
                    anchors.append(_onset(db, int(q[0]) + lag))
            if not anchors or max(anchors) - min(anchors) > 10:
                continue
            target = int(round(np.median(anchors)))
            floor = ends[i - 1] if i else 0
            if (floor is not None and floor <= target < ends[i] - 4
                    and 7 <= abs(starts[i] - target) <= 80
                    and np.max(db[target:target + 8]) > -23):
                starts[i] = target
                reasons[i] = '已根据相同唱段校准起点'


def _fill_missing(starts, ends, db):
    """Distribute unpronounceable rows over voiced frames between anchors."""
    i = 0
    while i < len(starts):
        if starts[i] is not None:
            i += 1
            continue
        j = i + 1
        while j < len(starts) and starts[j] is None:
            j += 1
        left = ends[i - 1] + 3 if i else 0
        right = starts[j] if j < len(starts) else len(db)
        voiced = np.flatnonzero(db[left:right] >= -25) + left
        if i and len(voiced):
            # Prefer a new attack after the previous vowel has died away.
            release = phrase_stop(db, starts[i - 1], ends[i - 1], right)
            if np.count_nonzero(voiced >= release) >= 5 * (j - i):
                voiced = voiced[voiced >= release]
        if len(voiced) < 5 * (j - i):
            raise ValueError(f'第 {i+1} 句附近缺少可定位的人声，请检查歌词或提供 LRC。')
        phrases = np.split(voiced, np.flatnonzero(np.diff(voiced) > 10) + 1)
        if len(phrases) != j - i or any(len(p) < 5 for p in phrases):
            phrases = np.array_split(voiced, j - i)
        for k, frames in enumerate(phrases, i):
            starts[k], ends[k] = int(frames[0]), int(frames[-1])
        i = j


def _fit_starts(starts, minimum, weights, frames, reasons):
    """Weighted isotonic fit with reserved time for each line, including the last."""
    offsets = np.cumsum([0] + minimum)
    spare = frames - int(offsets[-1])
    if spare < 0:
        raise ValueError('歌词过密，无法分配合理的演唱时长，请检查歌词版本。')
    # Pool only conflicting lines. Reliable neighbours keep their positions.
    pools = []
    for i, (start, w) in enumerate(zip(starts, weights)):
        value = (start - int(offsets[i])) * w
        first = i
        while pools and pools[-1][1] / pools[-1][2] > value / w:
            first, total, weight = pools.pop()
            value += total
            w += weight
        pools.append((first, value, w))
    last = len(starts)
    for first, total, weight in reversed(pools):
        base = max(0, min(spare, round(total / weight)))
        for i in range(first, last):
            fitted = base + int(offsets[i])
            if fitted != starts[i]:
                if abs(fitted - starts[i]) > 75:
                    raise ValueError(f'第 {i+1} 句附近时间冲突，请检查歌词版本或提供 LRC。')
                reasons[i] = '相邻歌词过密，已重新分配时间'
                starts[i] = fitted
        last = first


def timeline(lines, kana, phones, db, events, duration, *, mixed=False):
    texts = [norm(reading(parts)) for parts in lines]
    counts = [len(re.findall('[ぁ-ゖー]', s)) for s in texts]
    minimum = [max(5, min(50, 2 * n)) for n in counts]
    paths = _joint_path(kana, phones, minimum)
    starts = [_onset(db, int(p[0])) if p is not None else None for p in paths]
    ends = [int(p[-1]) if p is not None else None for p in paths]
    reasons = [''] * len(lines)
    groups = defaultdict(list)
    pickups = {}
    weights = []
    for i, (path, text) in enumerate(zip(paths, texts)):
        a, aq = kana[i]
        b, bq = phones[i]
        quality = bq if path is b else aq
        weights.append(.05 + quality ** 2)
        if path is None:
            reasons[i] = '缺少日语读音，按人声区间估计'
            continue
        if quality < .66:
            reasons[i] = '发音匹配较弱，请试听起止位置'
        elif len(a) and len(b) and (abs(a[0] - b[0]) > 18 or abs(a[-1] - b[-1]) > 22):
            reasons[i] = '假名和音素的定位有分歧'
        groups[re.sub('[^ぁ-ゖーA-Za-z0-9]', '', text).casefold()].append(i)
        peak = int(path[0])
        if i and ends[i - 1] is None:
            continue
        left = ends[i - 1] + 1 if i else 0
        if re.match(r'^[^ぁ-ゖー]*[A-Za-z0-9]', text):
            pickup = _pickup(db, left, peak)
            if pickup is not None:
                pickups[i] = starts[i] = pickup
            reasons[i] = '含外语或拟声开头，请核对第一声'
        elif (counts[i] <= 6 and len(path) > 1
              and ends[i] - peak > max(130, counts[i] * 38)):
            if i:
                # An isolated final phone may itself belong to the chant.
                prev = paths[i - 1]
                if len(prev) > 1 and prev[-1] - prev[-2] > 40:
                    left = int(prev[-2]) + 1
            pulse = _repeated_attack(db, events, left, peak)
            if pulse is not None:
                starts[i] = pulse
                reasons[i] = '连续重复发声，已向前定位第一声'
                if i and ends[i - 1] >= pulse:
                    ends[i - 1] = left - 1
    _repeat_offsets(groups, phones, starts, pickups, ends, db, reasons)
    _fill_missing(starts, ends, db)
    frames = min(len(db), int(np.ceil(duration * 50)))
    _fit_starts(starts, minimum, weights, frames, reasons)
    result = []
    for i, parts in enumerate(lines):
        start = starts[i]
        following = starts[i + 1] if i + 1 < len(lines) else frames
        stop = phrase_stop(db, start, ends[i], following)
        # On a full mix an instrumental outro can be just as loud as the
        # singing. Only trust a long release when it comes from a vocal stem.
        if mixed and stop == following and following - ends[i] > 250:
            stop = ends[i] + 143
            reasons[i] = '伴奏持续，句尾为估计值，建议使用高精度对齐'
        stop = max(stop, start + minimum[i])
        if stop - start < max(20, 3 * counts[i]) or stop - start > 600:
            reasons[i] = '句长或演唱速度异常'
        elif not mixed and following - stop > 100 and np.count_nonzero(db[stop:following] > -18) > 75:
            reasons[i] = '句后仍有人声，请核对和声或缺句'
        row = dict(a=start / 50, b=round(min(duration, stop / 50), 3),
                   parts=parts, review=bool(reasons[i]))
        if reasons[i]:
            row['reviewReason'] = reasons[i]
        result.append(row)
    return result
