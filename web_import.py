"""Typed plain-text snapshots for preview, local alignment and PDF export."""
from __future__ import annotations

import re
import rubytext
from web_lyrics import normalize_url

_KANJI = re.compile(rubytext.KANJI)
_KANA = re.compile(r'[ぁ-ゖァ-ヺー]')
_BAD = re.compile(r'[\x00-\x08\x0a-\x1f\x7f\ud800-\udfff]')


def _string(value, limit=600):
    if not isinstance(value, str) or len(value) > limit or _BAD.search(value):
        raise ValueError('文字或读音格式无效，请检查换行、特殊字符或过长的片段。')
    return value


def metadata(value, *, manual=False):
    if not isinstance(value, dict):
        raise ValueError('请先预览歌词。')
    url = '' if manual else normalize_url(_string(value.get('url'), 2048))
    return dict(url=url, title=_string(value.get('title', ''), 240).strip(),
                artist=_string(value.get('artist', ''), 240).strip())


def validate(body, *, manual=False):
    """Accept text and readings only. Discard any client-supplied timing."""
    result = metadata(body, manual=manual)
    source = body.get('lines')
    if not isinstance(source, list) or not 1 <= len(source) <= 650:
        raise ValueError('请提供 1 到 650 行歌词。')
    lines = []
    total = readings = 0
    for i, line in enumerate(source, 1):
        pairs = line.get('parts') if isinstance(line, dict) else None
        if not isinstance(pairs, list) or not 1 <= len(pairs) <= 500:
            raise ValueError(f'第 {i} 行歌词格式错误。')
        parts = []
        for pair in pairs:
            if not isinstance(pair, list) or len(pair) != 2:
                raise ValueError(f'第 {i} 行读音格式错误。')
            text, kana = map(_string, pair)
            if not text:
                raise ValueError(f'第 {i} 行缺少正文。')
            parts.append([text, kana])
            total += len(text)
            readings += len(kana)
        if not any(t.strip() for t, _ in parts):
            raise ValueError(f'第 {i} 行缺少正文。')
        if total > 24000 or readings > 48000:
            raise ValueError('歌词或注音过长，正文最多 24000 字。')
        lines.append(dict(parts=parts, stanza=i > 1 and line.get('stanza') is True))
    result['lines'] = lines
    return result


def _supplement(word):
    """Add dictionary readings without silently changing display characters."""
    converted = rubytext.auto(word)
    if ''.join(t for t, _ in converted) == word:
        return converted
    # Dictionary input is NFKC-normalized. Keep the original punctuation,
    # spaces and width variants even if normalization changes their length.
    pieces = []
    for s in re.split(r'([一-鿿々〆ヶぁ-んァ-ヺー]+)', word):
        if not s:
            continue
        partial = rubytext.auto(s) if _KANJI.search(s) else []
        pieces.extend(partial if ''.join(t for t, _ in partial) == s else [[s, '']])
    return pieces


def preview(body, *, fetch_page=False):
    """Fetching is a separate action. Editing, importing and retrying stay local."""
    if not isinstance(body, dict):
        raise ValueError('无效的歌词预览请求。')
    if fetch_page:
        import web_lyrics
        raw = web_lyrics.fetch(normalize_url(_string(body.get('url'), 2048)))
    else:
        raw = body
    page = validate(raw, manual=not fetch_page)
    warnings = list(raw.get('warnings', [])) if fetch_page else []
    supplied = added = foreign = 0
    for line in page['lines']:
        parts = []
        for word, kana in line['parts']:
            if kana and body.get('preferRuby', True):
                supplied += 1
                parts.append([word, kana])
            elif body.get('fillMissing', True) and _KANJI.search(word):
                converted = _supplement(word)
                added += sum(bool(r) for _, r in converted)
                parts.extend(converted)
            else:
                parts.append([word, ''])
        if not _KANA.search(rubytext.reading(parts)):
            foreign += 1
        line['parts'] = parts
    if foreign:
        warnings.append(f'有 {foreign} 行缺少日语读音，外语或特殊唱法可能需要手动复核。')
    checked = validate(page, manual=not fetch_page)
    return dict(checked, supplied=supplied, added=added, warnings=warnings)
