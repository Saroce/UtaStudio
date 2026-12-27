"""Read public UtaTen and Uta-Net lyric text without running page scripts."""
import http.client
import ipaddress
import json
import re
import socket
import ssl
import threading
import time
import urllib.error
import urllib.request
from contextlib import contextmanager
from dataclasses import dataclass, field
from html.parser import HTMLParser
from itertools import chain
from urllib.parse import urlsplit


_MAX_BYTES = 3 * 1024**2
_TIMEOUT = 15
_SLOTS = threading.BoundedSemaphore(3)
_BAD_URL = '请填写 UtaTen 的 /lyric/编号/ 或歌ネット的 /song/数字/ 公开歌词页网址。'


def normalize_url(url):
    """Rebuild a fixed destination. Never forward query, fragments or credentials."""
    if not isinstance(url, str) or len(url) > 4096 or re.search(r'[\x00-\x1f\x7f\\]', url):
        raise ValueError(_BAD_URL)
    address = re.split(r'[?#]', url.strip(), 1)[0]
    match = re.fullmatch(r'(?:(?i:https)://)?(?i:(?:www\.)?(utaten\.com|uta-net\.com))'
                         r'(?::443)?/(lyric|song)/([A-Za-z0-9]{1,64})/?', address)
    if match:
        host, path, key = match.groups()
        if host.lower() == 'utaten.com' and path == 'lyric':
            return f'https://utaten.com/lyric/{key}/'
        if host.lower() == 'uta-net.com' and path == 'song' and key.isdigit():
            return f'https://www.uta-net.com/song/{key}/'
    raise ValueError(_BAD_URL)


def _remaining(until):
    seconds = until - time.monotonic()
    if seconds <= 0:
        raise TimeoutError
    return seconds


class _PublicHTTPS(http.client.HTTPSConnection):
    """Connect to a validated IP exactly once, still verifying TLS by hostname."""
    def connect(self):
        addresses = socket.getaddrinfo(self.host, 443, type=socket.SOCK_STREAM)
        for *_, address in addresses:
            ip = ipaddress.ip_address(address[0])
            ip = getattr(ip, 'ipv4_mapped', None) or ip
            if not ip.is_global or ip.is_multicast or ip.is_reserved:
                raise ValueError('歌词网站未解析到公开地址。')
        for family, kind, proto, _, address in addresses:
            s = socket.socket(family, kind, proto)
            try:
                s.settimeout(min(5, _remaining(self.until)))
                s.connect(address)
                s.settimeout(_remaining(self.until))
                self.sock = self._context.wrap_socket(s, server_hostname=self.host)
                return
            except ssl.SSLError:
                raise
            except OSError:
                continue
            finally:
                s.close()
        raise ValueError('无法连接歌词网站。')


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if fp is not None:
            fp.close()
        raise ValueError('歌词页发生跳转，请直接填写最终公开歌词页网址。')


@contextmanager
def _request(url, until):
    target = urlsplit(url)
    context = ssl.create_default_context()
    context.set_alpn_protocols(['http/1.1'])
    headers = {
        'User-Agent': ('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
                       '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'),
        'Accept-Language': 'ja,en-US;q=0.8',
    }
    # A system HTTPS proxy resolves the two fixed destinations itself.
    # urllib tunnels TLS to the original site and checks its certificate.
    proxies = urllib.request.getproxies()
    if proxies.get('https') and not urllib.request.proxy_bypass(target.hostname):
        # Use urllib's standard platform proxy and verified HTTPS handlers.
        opener = urllib.request.build_opener(_NoRedirect())
        try:
            with opener.open(urllib.request.Request(url, headers=headers), timeout=_remaining(until)) as response:
                yield response
        except urllib.error.HTTPError as error:
            error.close()
            raise ValueError(f'歌词网站返回 HTTP {error.code}，请核对网址或改用文件导入。') from None
        return
    client = _PublicHTTPS(target.hostname, context=context)
    client.until = until
    try:
        client.request('GET', target.path, headers=headers)
        with client.getresponse() as response:
            yield response
    finally:
        client.close()


def _download(url, until):
    with _request(url, until) as response:
        if 300 <= response.status < 400:
            raise ValueError('歌词页发生跳转，请直接填写最终公开歌词页网址。')
        if response.status != 200:
            raise ValueError(f'歌词网站返回 HTTP {response.status}，请核对网址或改用文件导入。')
        if (response.headers.get_content_type() != 'text/html'
                or response.getheader('Content-Encoding', 'identity').lower() != 'identity'):
            raise ValueError('网站未返回普通 HTML 歌词页。')
        if response.length is not None and response.length > _MAX_BYTES:
            raise ValueError('歌词网页超过 3 MB。')
        buf = bytearray()
        while len(buf) <= _MAX_BYTES:
            _remaining(until)
            chunk = response.read1(min(65536, _MAX_BYTES + 1 - len(buf)))
            if not chunk:
                break
            buf.extend(chunk)
        if len(buf) > _MAX_BYTES:
            raise ValueError('歌词网页超过 3 MB。')
        if response.length:
            raise ValueError('歌词网页接收不完整。')
    for codec in ('utf-8-sig', 'cp932', 'euc-jp'):
        try:
            return buf.decode(codec)
        except UnicodeDecodeError:
            continue
    raise ValueError('无法识别歌词网页的文字编码。')


def fetch(url):
    url = normalize_url(url)
    # Socket timeouts alone do not bound DNS resolution or a trickling header.
    if not _SLOTS.acquire(False):
        raise ValueError('正在读取其他歌词页，请稍后重试。')
    until = time.monotonic() + _TIMEOUT
    done, outcome = threading.Event(), []

    def read():
        try:
            outcome.append(_download(url, until))
        except (ValueError, OSError, http.client.HTTPException) as exc:
            outcome.append(exc)
        finally:
            _SLOTS.release()
            done.set()

    try:
        threading.Thread(target=read, daemon=True).start()
    except RuntimeError:
        _SLOTS.release()
        raise ValueError('暂时无法读取歌词网页，请稍后重试。') from None
    if not done.wait(_TIMEOUT) or not outcome or isinstance(outcome[0], TimeoutError):
        raise ValueError('读取歌词页超时，请稍后重试。')
    result = outcome[0]
    if isinstance(result, ValueError):
        raise result
    if not isinstance(result, str):
        raise ValueError('无法安全读取歌词页，请检查网络与系统证书。')
    return parse_page(url, result)


_VOID = set('area base br col embed hr img input link meta param source track wbr'.split())
_BLOCKS = set('div p li tr article section dd dt pre'.split())
_IGNORE = set('script style noscript iframe template svg audio video object nav footer aside '
              'button form textarea select rp'.split())
_EXTRA = re.compile(r'(?:^|[-_])(?:roma(?:n?ji)?(?:text)?|romanized|translation|rp|'
                    r'comment|note|ad|ads|share|feedback|copyright|report|sns)(?:$|[-_])')
_ENDING = re.compile(r'この歌詞(?:へのご意見|を(?:シェア|通報|印刷|コピー)|の間違い)|歌詞の間違いを')


@dataclass(slots=True)
class _Tag:
    name: str
    attrs: dict
    children: list = field(default_factory=list)

    @property
    def classes(self):
        return self.attrs.get('class', '').lower().split()

    @property
    def role(self):
        for name in ('rp', 'rt', 'rb', 'ruby'):
            if self.name == name or name in self.classes:
                return name
        return self.name

    def skip(self):
        return (self.name in _IGNORE or 'hidden' in self.attrs
                or re.search(r'display\s*:\s*none', self.attrs.get('style', ''), re.I)
                or any(_EXTRA.search(c) for c in self.classes + [self.attrs.get('id', '').lower()]))

    def text(self):
        return ''.join(c if isinstance(c, str) else c.text()
                       for c in self.children if isinstance(c, str) or not c.skip() and c.role != 'rt')


class _Page(HTMLParser):
    """Small bounded tree for the lyric container and song metadata only."""
    def __init__(self, utaten):
        super().__init__()
        self.utaten = utaten
        self.stack = [_Tag('root', {})]
        self.lyric = None
        self.rank = self.count = 0
        self.meta = {}

    def handle_starttag(self, tag, attrs):
        self.count += 1
        if self.count > 60000 or len(self.stack) > 100:
            raise ValueError('歌词网页结构过于复杂。')
        if tag in ('rt', 'rb', 'rp') and self.stack[-1].name in ('rt', 'rb', 'rp'):
            self.stack.pop()
        attrs = {k: v or '' for k, v in attrs}
        node = _Tag(tag, attrs)
        classes = node.classes
        if self.utaten:
            rank = 3 if 'hiragana' in classes else 2 if any(
                c in ('lyricbody', 'lyric-body', 'lyric_body', 'lyrics') for c in classes) else 0
        else:
            rank = 3 if attrs.get('id') == 'kashi_area' else 0
        if (rank > self.rank and tag in _BLOCKS and not node.skip()
                and not any(p.skip() for p in self.stack)):
            self.rank, self.lyric = rank, node
        prop = attrs.get('itemprop', '')
        if tag == 'script' and attrs.get('type', '').lower() == 'application/ld+json':
            self.meta.setdefault('ld', []).append(node)
        elif tag == 'meta' and attrs.get('property') == 'og:title':
            self.meta['og'] = attrs.get('content')
        elif tag == 'title':
            self.meta.setdefault('page', node)
        elif tag == 'h2' and 'kashi-title' in classes:
            self.meta['title'] = node
        elif (tag in ('h1', 'h2') and prop in ('name', 'recordedAs')) or 'newlyrictitle__main' in classes:
            self.meta.setdefault('title', node)
        elif 'byArtist' in prop.split() or 'newlyrictitle__artist' in classes:
            self.meta.setdefault('artist', node)
        elif tag == 'a' and re.fullmatch(r'/artist/\d+/?', attrs.get('href', '')):
            self.meta.setdefault('singer', node)
        if len(self.stack) > 1:
            self.stack[-1].children.append(node)
        if tag not in _VOID:
            self.stack.append(node)

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, 0, -1):
            if self.stack[i].name == tag:
                del self.stack[i:]
                return

    def handle_data(self, data):
        if len(self.stack) > 1:
            self.stack[-1].children.append(data)


def _metadata(meta, utaten):
    def text(key):
        node = meta.get(key)
        return node.text().strip() if node else ''

    def items(obj):
        return obj if isinstance(obj, list) else [obj]

    def clean(value):
        return ' '.join(value.split())[:200] if isinstance(value, str) else ''

    title = artist = ''
    for node in meta.get('ld', []):
        try:
            docs = json.loads(node.text())
        except (ValueError, RecursionError):
            continue
        for doc in items(docs):
            if not isinstance(doc, dict):
                continue
            for song in items(doc.get('@graph', doc)):
                if not isinstance(song, dict) or song.get('@type') not in ('MusicComposition', 'MusicRecording'):
                    continue
                title = clean(song.get('name'))
                for recording in items(song.get('recordedAs', song)):
                    if isinstance(recording, dict):
                        artist = '、'.join(clean(a.get('name') if isinstance(a, dict) else a)
                                          for a in items(recording.get('byArtist'))).strip('、')
                        if artist:
                            break
                if title:
                    break
            if title:
                break
        if title:
            break
    header = clean(meta.get('og') or text('page'))
    label, _, by = header.partition('歌詞')
    title = title or re.sub(r'\s*歌詞.*$', '', clean(text('title')))
    artist = artist or clean(text('artist') or text('singer'))
    if utaten:
        by = re.split(r'ふりがな付|[-|｜]\s*(?:うたてん|UtaTen)', by)[0]
        artist = artist or by.strip(' |｜「」')
    else:
        # 歌ネット shares a heading such as 「Title/Artist」の歌詞.
        quoted = re.fullmatch(r'「(.+)」の\s*', label)
        if quoted:
            label = quoted[1]
            if artist and label.endswith('/' + artist):
                label = label[:-len(artist) - 1]
            elif not artist and '/' in label:
                label, artist = label.rsplit('/', 1)
        if not artist and title and label.strip().endswith(title):
            artist = label.strip()[:-len(title)]
        if artist and label.startswith(artist + ' '):
            label = label[len(artist):]
    return clean(title or label), clean(artist)


def _tokens(node):
    """Keep explicit line breaks distinct from block boundaries and HTML indentation."""
    plain = all(isinstance(c, str) for c in node.children)
    for child in node.children:
        if isinstance(child, str):
            if node.name == 'pre' or plain and node.name in _BLOCKS:
                for i, line in enumerate(child.strip('\r\n').splitlines()):
                    if i:
                        yield 'br', ''
                    yield 'text', line
            else:
                text = re.sub(r'[ \t]*[\r\n]+[ \t]*', '', child)
                if text:
                    yield 'text', text
        elif child.skip():
            continue
        elif child.name == 'br':
            yield 'br', ''
        elif child.name == 'hr':
            break
        elif child.role in ('rb', 'rt'):
            yield child.role, child.text().strip()
        elif child.role == 'ruby':
            yield 'ruby', child
        elif child.name in _BLOCKS:
            yield 'block', ''
            yield from _tokens(child)
            yield 'block' if child.children else 'br', ''
        else:
            yield from _tokens(child)


def _pairs(tokens, warnings, inside=False):
    """Pair rb/rt siblings, implicit bases, and grouped rb rb rt rt sequences."""
    bases, readings = [], []

    def flush():
        if readings and len(readings) == len(bases):
            yield from zip(bases, readings)
        elif bases:
            yield ''.join(bases), ''.join(readings)
        bases.clear()
        readings.clear()

    for kind, value in tokens:
        if kind == 'ruby':
            yield from flush()
            yield from _pairs(_tokens(value), warnings, True)
        elif kind == 'rt':
            if bases:
                readings.append(value)
            elif value:
                warnings.add('部分网页注音缺少对应的正文，已跳过，请核对读音。')
        elif kind == 'rb' or inside and kind == 'text':
            if not value.strip():
                continue
            if readings:
                yield from flush()
            bases.append(value.strip())
        elif kind == 'text':
            if bases and not readings and not value.strip():
                continue
            yield from flush()
            yield value, ''
    yield from flush()


def _lines(container, warnings):
    lines, tokens = [], []
    stanza = False
    roman = []
    for kind, value in chain(_tokens(container), [('block', '')]):
        if kind not in ('block', 'br'):
            tokens.append((kind, value))
            continue
        if not tokens:
            if kind == 'br':
                stanza = True
            continue
        parts, latin, kana = [], False, False
        for text, reading in _pairs(tokens, warnings):
            text = re.sub(r'[ \t\xa0]+', ' ', text.replace('\u200b', '').replace('\ufeff', ''))
            if not parts:
                text = text.lstrip()
            if not text:
                continue
            reading = ''.join(reading.split())
            if reading:
                if not re.search('[ぁ-ゖァ-ヺｦ-ﾝ]', reading):
                    latin = True
                    reading = ''
                else:
                    kana = True
            if parts and not reading and not parts[-1][1]:
                parts[-1][0] += text
            else:
                parts.append([text, reading])
        tokens.clear()
        if parts:
            parts[-1][0] = parts[-1][0].rstrip()
            if not parts[-1][0]:
                parts.pop()
        if not parts:
            if kind == 'br':
                stanza = True
            continue
        if _ENDING.match(''.join(w for w, _ in parts)):
            break
        if latin:
            warnings.add('已忽略罗马字等非假名注音，请检查特殊读音。')
        roman.append(latin and not kana)
        lines.append(dict(parts=parts, stanza=bool(lines and stanza)))
        stanza = False
        if len(lines) > 1300:
            raise ValueError('网页歌词过长，请检查内容。')
    # Some old pages put a second copy annotated in Latin after the first.
    # Only remove a matching copy. Repeated choruses must survive unchanged.
    if len(lines) % 2 == 0 and any(roman):
        half = len(lines) // 2
        words = [''.join(w for w, _ in row['parts']) for row in lines]
        if not any(roman[:half]) and words[:half] == words[half:]:
            del lines[half:]
    if not lines:
        raise ValueError('未找到可用歌词，请核对网址或导入本地文件。')
    if len(lines) > 650 or sum(len(w) for row in lines for w, _ in row['parts']) > 24000:
        raise ValueError('歌词最多 650 行、24000 字。')
    if not any(r for row in lines for _, r in row['parts']):
        warnings.add('网页没有提供可用的振假名。')
    return lines


def parse_page(url, html):
    url = normalize_url(url)
    if not isinstance(html, str) or len(html) > _MAX_BYTES:
        raise ValueError('歌词网页无效或过大。')
    page = _Page(url.startswith('https://utaten.com/'))
    try:
        page.feed(html)
        page.close()
    except AssertionError:
        raise ValueError('网页标记无效，请检查歌词来源。') from None
    if not page.lyric:
        raise ValueError('未找到公开歌词区域，请核对网址，或改用文件导入。')
    title, artist = _metadata(page.meta, page.utaten)
    warnings = set()
    lines = _lines(page.lyric, warnings)
    return dict(url=url, title=title, artist=artist, lines=lines, warnings=sorted(warnings))
