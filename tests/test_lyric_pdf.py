"""Synthetic Japanese text only. No network, library or browser required."""
import io
import unittest
from unittest.mock import patch

from pdfminer.high_level import extract_pages, extract_text

import lyric_pdf as pdf
from rubytext import chars, pdf_lines


class Monospace:
    @staticmethod
    def measure(text, size):
        return len(text) * size


class LayoutTests(unittest.TestCase):
    def test_opening_quote_and_closing_punctuation_at_wrap(self):
        for source, expected in [
            ("あ" * 22 + "「い」", "「い」"),
            ("あ" * 22 + "い。", "い。"),
            ("あ" * 22 + "いっ！", "いっ！"),
        ]:
            lines = list(pdf._wrap(Monospace, [(source, "")]))
            text = ["".join(a[0] for a in line) for line in lines]
            self.assertEqual(text, ["あ" * 22, expected])
            self.assertEqual("".join(text), source)

    def test_wrap_keeps_readings_together_and_reserves_extra_width(self):
        parts = [("あ" * 22, ""), ("机", "つくえ"), ("机", "つくえ")]
        first, second = pdf._wrap(Monospace, parts)
        self.assertEqual(len(first), 22)
        self.assertEqual([atom[:2] for atom in second], parts[1:])
        self.assertGreater(second[0][2], pdf.BODY)
        with self.assertRaisesRegex(ValueError, "拆成短词"):
            list(pdf._wrap(Monospace, [("あ" * 40, "い" * 80)]))

    def test_invalid_rows_rejected_before_opening_fonts(self):
        for rows in ([], None, [{}], [{"parts": []}], [{"parts": ["あい"]}],
                     [{"parts": [["", "ね"]]}], [{"parts": [["あ", 0]]}],
                     [{"parts": [["あ" * 601, ""]]}], [{"parts": [["あ", ""]]}] * 651,
                     [{"parts": [["あ" * 600, ""]]}] * 41):
            with self.assertRaises(ValueError):
                pdf.render("", "", rows)

    def test_missing_fonts_gives_actionable_error(self):
        with patch.object(pdf, "_font_paths", return_value=[]):
            with self.assertRaisesRegex(RuntimeError, "日文字体"):
                pdf.render("", "", [{"parts": [["い", ""]]}])


@unittest.skipUnless(pdf._font_paths(), "Requires an installed Windows CJK font")
class RenderTests(unittest.TestCase):
    def test_a4_embedded_subset_and_ruby_round_trip(self):
        parts = [["机", "つくえ"], ["の", ""], ["横", "よこ"], ["に", ""]]
        data = pdf.render("かなのついたれんしゅうノート", "Uta Studio", [
            {"parts": parts, "a": 1.25, "b": 3.5, "review": False},
            {"parts": parts, "stanza": True},
        ])
        self.assertTrue(data.startswith(b"%PDF-"))
        self.assertTrue(data.endswith(b"%%EOF\n"))
        self.assertIn(b"/FontFile2", data)
        self.assertIn(b"/ToUnicode", data)
        self.assertLess(len(data), 400_000)
        page, = extract_pages(io.BytesIO(data))
        self.assertAlmostEqual(page.width, 595.28)
        self.assertAlmostEqual(page.height, 841.89)
        body = [c for c in chars(page) if c[3] == pdf.BODY and c[4] == "机"]
        self.assertEqual(len(body), 2)
        self.assertAlmostEqual(abs(body[0][2] - body[1][2]), pdf.PITCH + pdf.STANZA)
        self.assertEqual(pdf_lines(data), [parts, parts])

    def test_other_scripts_symbols_metadata_and_long_header_fit(self):
        title = "ABC 123 練習ノート " * 6
        data = pdf.render(title, "练习室", [{"parts": [["音楽室", "おんがくしつ"],
                                                    [" recording 🎤 \U000f0001", ""]]}])
        text = extract_text(io.BytesIO(data))
        self.assertIn("练习室", text)
        self.assertIn("🎤", text)
        self.assertIn("\U000f0001", text)  # unrenderable glyph retains its source
        page, = extract_pages(io.BytesIO(data))
        for x0, x1, *_ in chars(page):
            self.assertGreaterEqual(x0, pdf.MARGIN - 0.1)
            self.assertLessEqual(x1, page.width - pdf.MARGIN + 0.1)

    def test_reimport_contiguous_kanji_and_compatibility_characters(self):
        parts = [["月", "つき"], ["火", "ひ"], ["水", "みず"], ["木", "き"],
                 ["金", "きん"], ["土", "つち"], ["日", "にち"]]
        data = pdf.render("Sample", "", [{"parts": parts},
                                        {"parts": [["㍿ ", ""], ["机", "つくえ"]]}])
        first, second = pdf_lines(data)
        self.assertEqual(first, [["月火水木金土日", "つきひみずききんつちにち"]])
        self.assertEqual(second[-1], ["机", "つくえ"])

    def test_pagination_after_long_plain_text(self):
        source = "あいうえお" * 100
        data = pdf.render("Sample", "", [{"parts": [[source, ""]]}])
        pages = list(extract_pages(io.BytesIO(data)))
        self.assertEqual(len(pages), 2)
        self.assertEqual(sum(c[3] == pdf.BODY for p in pages for c in chars(p)), len(source))
        for page in pages:
            self.assertTrue(all(c[2] > 80 for c in chars(page)))

    def test_no_51st_page(self):
        with self.assertRaisesRegex(ValueError, "50 页"):
            pdf.render("", "", [{"parts": [["あ" * 600, ""]]}] * 40)


if __name__ == "__main__":
    unittest.main()
