"""Synthetic pages and mocked transports only. No network or private songs."""
import io
import socket
import time
import unittest
from email.message import Message
from unittest.mock import patch

import web_lyrics as web


UTATEN = 'https://utaten.com/lyric/ab12345/'
UTANET = 'https://www.uta-net.com/song/12345/'


def page(body):
    return web.parse_page(UTATEN, f'<div class="hiragana">{body}</div>')


def text_lines(result):
    return [''.join(w for w, _ in line['parts']) for line in result['lines']]


class WebLyricsTests(unittest.TestCase):
    def test_canonical_same_page(self):
        self.assertEqual(web.normalize_url('Utaten.Com/lyric/ab12345?from=button#abc'), UTATEN)
        self.assertEqual(web.normalize_url('  https://www.utaten.com:443/lyric/ab12345/  '), UTATEN)
        self.assertEqual(web.normalize_url('uta-net.com/song/12345'), UTANET)
        self.assertEqual(web.normalize_url(UTANET + '#label'), UTANET)

    def test_only_public_lyric_routes(self):
        for url in (None, '', 'http://utaten.com/lyric/ab12345/', 'file:///lyrics',
                    'https://utaten.com:8080/lyric/ab12345/', 'https://127.0.0.1/lyric/ab12345/',
                    'https://utaten.com.example.org/lyric/ab12345/', 'x@utaten.com/lyric/123/',
                    'https://utaten.com@localhost/lyric/123/', 'https://utaten.com/song/123/',
                    'utaten.com/lyric/123/../news', 'utaten.com/lyric/%2e/',
                    'utaten.com/lyric/123/?\r\nX-Test: unsafe', 'uta-net.com/song/ab12345/',
                    'uta-net.com/lyric/123/', 'uta-net.com/song/１２３/', 'uta-net.com/song/123/movie/'):
            with self.subTest(url=url), self.assertRaises(ValueError):
                web.normalize_url(url)

    def test_original_ruby_and_indentation(self):
        result = page("""
            <!-- keep comments out of the lyrics -->
            <span class='ruby other'><span class=rb>青</span>
              <span class='other rt' data-nosnippet>あお</span></span>い
            <ruby>花<rp>(</rp><rt><i>はな</i></rt><rp>)</rp></ruby><br />
            <br> <!-- break -->
            <span class='rb'><strong>空</strong></span> <span class=rt>そら</span> &amp; 星<br/>
            <span class="ruby">猫<span class="rt">ねこ</span>だ</span>
        """)
        self.assertEqual(result['lines'], [
            dict(parts=[['青', 'あお'], ['い', ''], ['花', 'はな']], stanza=False),
            dict(parts=[['空', 'そら'], [' & 星', '']], stanza=True),
            dict(parts=[['猫', 'ねこ'], ['だ', '']], stanza=False),
        ])
        self.assertFalse(result['warnings'])

    def test_many_ruby_pairs_and_grouped_bases(self):
        result = page("""
            <ruby>火<rt>ひ</rt>山<rt>やま</rt>へ</ruby><br>
            <ruby><rb>小</rb><rb>鳥</rb><rtc><rt>こ</rt><rt>とり</rt></rtc></ruby><br>
            <ruby><rb>赤</rb><rb>色</rb><rt>あかいろ</rt></ruby>
        """)
        self.assertEqual([v['parts'] for v in result['lines']], [
            [['火', 'ひ'], ['山', 'やま'], ['へ', '']],
            [['小', 'こ'], ['鳥', 'とり']],
            [['赤色', 'あかいろ']],
        ])

    def test_exact_container_and_extra_text(self):
        result = web.parse_page(UTATEN, """
            <div class="lyrics"><span>not the preferred version</span>
              <div class="abc hiragana c">
                <div>ABC?</div><div>ABC?</div>
                <p><b>雨</b><em>かな</em></p><div class="roma">ame</div>
                <span hidden>other</span><aside>other</aside>
                <script>if(a){"<br>ignore"}</script><style>.x{}</style>
                <div class="foot-note">ignore</div><p>月</p>
                <div>この歌詞へのご意見</div><div>comments</div>
              </div>
            </div><div>outside</div>
        """)
        self.assertEqual(text_lines(result), ['ABC?', 'ABC?', '雨かな', '月'])
        self.assertEqual([line['stanza'] for line in result['lines']], [False] * 4)
        self.assertTrue(result['warnings'])

    def test_nested_blocks_and_repeat(self):
        result = page('<div>声<div>あ</div>き</div><p></p><p>き</p>')
        self.assertEqual(text_lines(result), ['声', 'あ', 'き', 'き'])
        self.assertEqual([v['stanza'] for v in result['lines']], [False, False, False, True])
        raw = page('あ\nい\n\nう')
        self.assertEqual(text_lines(raw), ['あ', 'い', 'う'])
        self.assertTrue(raw['lines'][2]['stanza'])

    def test_romanized_readings_never_cut_the_next_verse(self):
        result = page('<ruby>光<rt>hikari</rt></ruby><br>星<br>星')
        self.assertEqual(text_lines(result), ['光', '星', '星'])
        result = page('<ruby>光<rt>ひかり</rt></ruby><br>星<br><br>'
                      '<ruby>光<rt>hikari</rt></ruby><br>星')
        self.assertEqual(text_lines(result), ['光', '星'])

    def test_ld_graph_and_page_title(self):
        result = web.parse_page(UTATEN, """
            <script type='application/ld+json'>invalid</script>
            <script type='application/ld+json'>
            {"@graph":[{"@type":"MusicComposition","name":"ABC","recordedAs":[
               {"byArtist":[{"name":"Group 1"},{"name":"Group 2"}]}]}]}
            </script><div class="lyricBody"><p>test</p></div>
        """)
        self.assertEqual((result['title'], result['artist']), ('ABC', 'Group 1、Group 2'))
        result = web.parse_page(UTATEN, """
            <meta content="A &amp; B 歌詞 C ふりがな付 - うたてん" property="og:title">
            <div class="lyric-body">声</div>""")
        self.assertEqual((result['title'], result['artist']), ('A & B', 'C'))

    def test_utanet(self):
        result = web.parse_page(UTANET, """
            <title>Group 1 Song Title 歌詞 - 歌ネット</title>
            <a itemprop='byArtist name'>Group 1</a>
            <div class="lyrics">extra</div>
            <div itemprop="text" id="kashi_area">
                <div>一<br />二<br /><br />一</div>
            </div><aside>more</aside>
        """)
        self.assertEqual((result['title'], result['artist']), ('Song Title', 'Group 1'))
        self.assertEqual(text_lines(result), ['一', '二', '一'])
        self.assertTrue(result['lines'][-1]['stanza'])
        self.assertEqual(result['lines'][0]['parts'], [['一', '']])

    def test_utanet_heading_takes_priority_over_social_metadata(self):
        template = """
            <meta property="og:title" content="「Song Name/Group」の歌詞 - 歌ネット">
            <span itemprop="byArtist"><a itemprop="byArtist name">Group</a></span>
            {}<div id="kashi_area">test</div>
        """
        for header, title in (('', 'Song Name'), ('<h2 class="ms-2 kashi-title">News</h2>', 'News')):
            result = web.parse_page(UTANET, template.format(header))
            self.assertEqual((result['title'], result['artist']), (title, 'Group'))

    def test_empty_or_over_limit(self):
        for html in ('<div>missing body</div>', '<div class="hiragana"><br/></div>',
                     '<div class="hiragana">' + 'a<br>' * 651 + '</div>',
                     '<div class="hiragana">' + 'a' * 24001 + '</div>',
                     '<div>' * 102):
            with self.assertRaises(ValueError):
                web.parse_page(UTATEN, html)


class _Response(io.BytesIO):
    status = 200
    length = None

    def __init__(self, body=b'', content_type='text/html'):
        super().__init__(body)
        self.headers = Message()
        self.headers['Content-Type'] = content_type

    def getheader(self, name, default):
        return self.headers.get(name, default)


class WebTransportTests(unittest.TestCase):
    def setUp(self):
        # Never use the host's proxy or access the network during tests.
        self.proxies = self.enterContext(patch('web_lyrics.urllib.request.getproxies', return_value={}))

    @patch('web_lyrics.urllib.request.proxy_bypass', return_value=False)
    @patch('web_lyrics.urllib.request.build_opener')
    def test_system_proxy_connects_with_verified_tls_and_no_redirects(self, build, _):
        self.proxies.return_value = {'https': 'http://proxy.example.invalid:123'}
        opener = build.return_value
        opener.open.return_value = _Response(b'<div id="kashi_area">ABC</div>')
        self.assertEqual(text_lines(web.fetch(UTANET)), ['ABC'])
        self.assertEqual(opener.open.call_args.args[0].full_url, UTANET)
        redirect, = build.call_args.args
        self.assertIsInstance(redirect, web._NoRedirect)
        self.assertTrue(web.ssl._create_default_https_context().check_hostname)
        with self.assertRaisesRegex(ValueError, '跳转'):
            redirect.redirect_request(None, None, 302, '', {}, 'https://example.org/')

    def test_nonpublic_resolution_never_connects(self):
        for ip in ('127.0.0.1', '192.168.0.4', '169.254.169.254', '::1', '::ffff:10.0.1.1'):
            entry = (socket.AF_INET, socket.SOCK_STREAM, 6, '', (ip, 443))
            with patch('web_lyrics.socket.getaddrinfo', return_value=[entry]), \
                    patch('web_lyrics.socket.socket') as connect, self.assertRaisesRegex(ValueError, '公开'):
                web.fetch(UTATEN)
            connect.assert_not_called()

    def test_direct_connection_pins_public_ip_and_verifies_site_name(self):
        address = ('1.1.1.1', 443)
        entry = (socket.AF_INET, socket.SOCK_STREAM, 6, '', address)
        client = web._PublicHTTPS('utaten.com')
        client.until = time.monotonic() + 2
        with patch('web_lyrics.socket.getaddrinfo', return_value=[entry]) as resolve, \
                patch('web_lyrics.socket.socket') as sock, \
                patch.object(client._context, 'wrap_socket') as tls:
            client.connect()
            resolve.assert_called_once()
            sock.return_value.connect.assert_called_once_with(address)
            tls.assert_called_once_with(sock.return_value, server_hostname='utaten.com')
            client.close()

    @patch('web_lyrics._PublicHTTPS')
    def test_fetch_html_only(self, transport):
        client = transport.return_value
        client.getresponse.return_value = _Response('<div class="hiragana">声</div>'.encode('cp932'))
        result = web.fetch(UTATEN + '?extra=1')
        self.assertEqual(text_lines(result), ['声'])
        self.assertEqual(client.request.call_args.args, ('GET', '/lyric/ab12345/'))
        self.assertEqual(result['url'], UTATEN)
        client.close.assert_called_once()

    @patch('web_lyrics._PublicHTTPS')
    def test_refuse_redirects_non_html_and_oversize(self, transport):
        client = transport.return_value
        redirect = _Response()
        redirect.status = 302
        redirect.headers['Location'] = UTANET
        oversized = _Response()
        oversized.length = web._MAX_BYTES + 1
        compressed = _Response()
        compressed.headers['Content-Encoding'] = 'gzip'
        for response in (redirect, _Response(content_type='audio/mpeg'), oversized,
                         _Response(b'x' * (web._MAX_BYTES + 1)), compressed):
            client.reset_mock()
            client.getresponse.return_value = response
            with self.assertRaises(ValueError):
                web.fetch(UTATEN)
            client.request.assert_called_once()
            client.close.assert_called_once()

    @patch('web_lyrics._download', side_effect=TimeoutError)
    def test_timeout(self, _):
        with self.assertRaisesRegex(ValueError, '超时'):
            web.fetch(UTATEN)


if __name__ == '__main__':
    unittest.main()
