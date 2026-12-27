"""A4 lyric sheets with horizontal Japanese text and ruby above each word.

Adapted from the standalone lyric generator. Only TrueType outlines used in
this document are embedded. All PDF objects and font subsets stay in memory.
"""
import hashlib
import io
import os
import re
import unicodedata
import zlib
from itertools import groupby
from pathlib import Path


WIDTH, HEIGHT, MARGIN = 595.28, 841.89, 28.32
CONTENT = WIDTH - 2 * MARGIN
BODY, RUBY, RISE = 23.4, 12.2, 24.2
TOP, BOTTOM, PITCH, STANZA = 700, 90, 46, 14
NO_START = "、。，．,.：；！？!?）)〕」』】〉》…‥ー～〜ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮ゛゜"
NO_END = "（(〔「『【〈《"
FONT_NAMES = ("YuGothB.ttc", "YuGothM.ttc", "meiryob.ttc", "meiryo.ttc",
              "msgothic.ttc", "msyhbd.ttc", "msyh.ttc", "simsun.ttc",
              "seguisym.ttf", "seguiemj.ttf", "simsunb.ttf")


def _font_paths():
    root = os.environ.get("WINDIR") or os.environ.get("SYSTEMROOT")
    if not root:
        return []
    directory = Path(root) / "Fonts"
    return [directory / name for name in FONT_NAMES if (directory / name).is_file()]


def _unicode_map(chars):
    # Consecutive document CIDs also preserve different Unicode characters
    # sharing one glyph, including symbols outside the BMP.
    lines = [
        "/CIDInit /ProcSet findresource begin", "12 dict begin", "begincmap",
        "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
        "/CMapName /Adobe-Identity-UCS def", "/CMapType 2 def",
        "1 begincodespacerange", "<0000> <FFFF>", "endcodespacerange",
    ]
    for start in range(0, len(chars), 100):
        group = chars[start:start + 100]
        lines.append(f"{len(group)} beginbfchar")
        for cid, ch in enumerate(group, start + 1):
            lines.append(f"<{cid:04X}> <{ch.encode('utf-16-be').hex()}>")
        lines.append("endbfchar")
    lines += ["endcmap", "CMapName currentdict /CMap defineresource pop", "end", "end"]
    return "\n".join(lines).encode("ascii")


class _Document:
    def __init__(self):
        self.objects = [b"<< /Type /Catalog /Pages 2 0 R >>", b""]
        self.pages = [[]]
        self.fonts = []
        self.glyphs = {}

    def add(self, body):
        self.objects.append(body.encode("ascii") if isinstance(body, str) else body)
        return len(self.objects)

    def stream(self, data, extra=""):
        raw = zlib.compress(data)
        head = f"<< /Length {len(raw)} /Filter /FlateDecode {extra} >>\nstream\n"
        return self.add(head.encode("ascii") + raw + b"\nendstream")

    def embed(self, font, chars, fallback):
        from fontTools import subset

        # Keep a visible replacement for a character unsupported by all local
        # fonts. Its text layer still contains the original Unicode character.
        cmap = font.getBestCmap()
        display = [ord(ch) if ord(ch) in cmap else ord(fallback) for ch in chars]
        options = subset.Options()
        options.hinting = False
        options.layout_features = []
        options.drop_tables += ["meta", "MERG", "BASE", "GDEF", "GPOS", "GSUB", "COLR", "CPAL"]
        sub = subset.Subsetter(options=options)
        sub.populate(unicodes=display)
        sub.subset(font)
        buf = io.BytesIO()
        font.save(buf)
        data = buf.getvalue()
        file_id = self.stream(data, f"/Length1 {len(data)}")
        head, hhea = font["head"], font["hhea"]
        scale = 1000 / head.unitsPerEm
        bbox = " ".join(str(round(n * scale)) for n in
                        (head.xMin, head.yMin, head.xMax, head.yMax))
        ascent, descent = round(hhea.ascent * scale), round(hhea.descent * scale)
        name = re.sub("[^a-zA-Z0-9_-]", "", font["name"].getDebugName(6) or "CJK")
        prefix = "".join(chr(65 + v % 26) for v in hashlib.sha256(data).digest()[:6])
        face = f"/{prefix}+{name}"
        descriptor = self.add(
            f"<< /Type /FontDescriptor /FontName {face} /Flags 4 /FontBBox [{bbox}] "
            f"/ItalicAngle 0 /Ascent {ascent} /Descent {descent} /CapHeight {ascent} "
            f"/StemV 80 /FontFile2 {file_id} 0 R >>")
        cmap = font.getBestCmap()
        widths, gid_map = [], bytearray(2)
        key = f"/F{len(self.fonts) + 1}"
        for cid, (ch, code) in enumerate(zip(chars, display), 1):
            glyph = cmap[code]
            gid_map.extend(font.getGlyphID(glyph).to_bytes(2, "big"))
            width = 420 if ch == " " else round(font["hmtx"][glyph][0] * scale)
            widths.append(str(width))
            self.glyphs[ch] = (key, f"{cid:04X}", width / 1000, descent / 1000)
        cidfont = self.add(
            f"<< /Type /Font /Subtype /CIDFontType2 /BaseFont {face} "
            "/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> "
            f"/FontDescriptor {descriptor} 0 R /W [1 [{' '.join(widths)}]] "
            f"/CIDToGIDMap {self.stream(gid_map)} 0 R >>")
        type0 = self.add(
            f"<< /Type /Font /Subtype /Type0 /BaseFont {face} /Encoding /Identity-H "
            f"/DescendantFonts [{cidfont} 0 R] /ToUnicode {self.stream(_unicode_map(chars))} 0 R >>")
        self.fonts.append(f"{key} {type0} 0 R")

    def load_fonts(self, chars):
        try:
            from fontTools.ttLib import TTFont, TTLibError
        except ImportError as error:
            raise RuntimeError("缺少 PDF 字体组件 fonttools，请重新运行启动器安装依赖。") from error
        # Assign every character to the first embeddable face which covers it.
        # Reopen selected faces for subsetting so unused large TTCs are released.
        choices, missing = [], set(chars)
        for path in _font_paths():
            try:
                with TTFont(path, fontNumber=0, lazy=True) as font:
                    if "glyf" not in font or font["OS/2"].fsType & 0x302:
                        continue  # restricted embedding, no subsetting, bitmap-only
                    cmap = font.getBestCmap() or {}
                    covered = {ch for ch in missing if ord(ch) in cmap}
                    if covered:
                        choices.append((path, covered, "□" if ord("□") in cmap else "?"))
                        missing -= covered
                        if not missing:
                            break
            except (OSError, TTLibError, KeyError):
                continue
        if not choices:
            raise RuntimeError("找不到可嵌入的日文字体，请安装游ゴシック、Meiryo 或 MS Gothic。")
        choices[0][1].update(missing)
        for path, selected, fallback in choices:
            with TTFont(path, fontNumber=0, recalcTimestamp=False) as font:
                self.embed(font, sorted(selected), fallback)

    def measure(self, text, size):
        return sum(self.glyphs[ch][2] for ch in text) * size

    def text(self, x, y, size, text, stretch=1):
        # Correct baseline differences so pdfminer groups mixed-font words
        # into one lyric row when the sheet is re-imported.
        for key, group in groupby((self.glyphs[ch] for ch in text), lambda g: g[0]):
            run = list(group)
            adjusted = y - size * (.222 + run[0][3])
            codes = "".join(g[1] for g in run)
            self.pages[-1].append(
                f"BT {key} {size:.3f} Tf {stretch * 100:.3f} Tz "
                f"1 0 0 1 {x:.3f} {adjusted:.3f} Tm <{codes}> Tj ET")
            x += sum(g[2] for g in run) * size * stretch

    def finish(self, title, artist):
        kids = []
        for page in self.pages:
            content = self.stream("\n".join(page).encode("ascii"))
            number = self.add(
                f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {WIDTH} {HEIGHT}] "
                f"/Resources << /Font << {' '.join(self.fonts)} >> >> /Contents {content} 0 R >>")
            kids.append(f"{number} 0 R")
        self.objects[1] = f"<< /Type /Pages /Count {len(kids)} /Kids [{' '.join(kids)}] >>".encode("ascii")
        info = self.add(f"<< /Title <FEFF{title.encode('utf-16-be').hex()}> "
                        f"/Author <FEFF{artist.encode('utf-16-be').hex()}> /Producer (UtaStudio) >>")
        out = io.BytesIO()
        out.write(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
        offsets = []
        for i, obj in enumerate(self.objects, 1):
            offsets.append(out.tell())
            out.write(f"{i} 0 obj\n".encode("ascii") + obj + b"\nendobj\n")
        xref, count = out.tell(), len(offsets) + 1
        out.write(f"xref\n0 {count}\n0000000000 65535 f \n".encode("ascii"))
        for offset in offsets:
            out.write(f"{offset:010d} 00000 n \n".encode("ascii"))
        out.write((f"trailer\n<< /Size {count} /Root 1 0 R /Info {info} 0 R >>\n"
                   f"startxref\n{xref}\n%%EOF\n").encode("ascii"))
        return out.getvalue()


def _clean(text):
    if not isinstance(text, str):
        raise ValueError("歌词和注音应为文字。")
    # Plain monochrome outlines do not implement emoji presentation selectors.
    text = re.sub(r"[\u200b-\u200f\ufe00-\ufe0f\ufeff]", "", text)
    return unicodedata.normalize("NFC", re.sub(r"[\x00-\x1f\x7f]", " ", text))


def _lines(rows):
    if not isinstance(rows, (list, tuple)) or len(rows) > 650:
        raise ValueError("请提供不超过 650 行的歌词。")
    lines, count, readings = [], 0, 0
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("parts"), (list, tuple)):
            raise ValueError("歌词行缺少正文和注音。")
        parts = []
        for pair in row["parts"]:
            if not isinstance(pair, (list, tuple)) or len(pair) != 2:
                raise ValueError("每个片段应包含正文和注音。")
            base, ruby = map(_clean, pair)
            if ruby and not base.strip():
                raise ValueError("注音缺少对应的正文。")
            if max(len(base), len(ruby)) > 600:
                raise ValueError("单个歌词片段不能超过 600 字。")
            count += len(base)
            readings += len(ruby)
            if count > 24000 or readings > 48000:
                raise ValueError("歌词正文不能超过 24000 字，注音不能超过 48000 字。")
            if base:
                parts.append((base, ruby))
        if any(base.strip() for base, _ in parts):
            lines.append((parts, row.get("stanza") is True))
    if not lines:
        raise ValueError("请输入要导出的歌词。")
    return lines


def _wrap(doc, parts):
    # A ruby word stays together. Reserve extra width for long readings
    # instead of overlapping neighbouring labels with negative tracking.
    atoms = []
    for base, ruby in parts:
        if not ruby:
            atoms.extend((ch, "", doc.measure(ch, BODY)) for ch in base)
            continue
        width = max(doc.measure(base, BODY), doc.measure(ruby, RUBY) * .84 + 2)
        if width > CONTENT:
            raise ValueError("单组带注音的歌词超过一行，请将它拆成短词后导出。")
        atoms.append((base, ruby, width))
    start = 0
    while start < len(atoms):
        if atoms[start][0].isspace():
            start += 1
            continue
        width, end = 0, start
        while end < len(atoms) and width + atoms[end][2] <= CONTENT:
            width += atoms[end][2]
            end += 1
        # Backtrack to the last legal break without dropping the character
        # after an opening quote, or stranding punctuation on the next line.
        if end < len(atoms):
            limit = end
            while end > start and (atoms[end - 1][0][-1] in NO_END
                                   or atoms[end][0][0] in NO_START):
                end -= 1
            if end == start:
                end = limit  # No legal break (e.g. a whole row of ellipses).
        line = atoms[start:end]
        while line and line[-1][0].isspace():
            line.pop()
        yield line
        start = end


def _draw_line(doc, line, y):
    x = MARGIN
    for base, ruby, width in line:
        if ruby:
            rw = doc.measure(ruby, RUBY)
            stretch = min(1, (width - 2) / rw) if rw > 0 else 1
            doc.text(x + (width - rw * stretch) / 2, y + RISE, RUBY, ruby, stretch)
        doc.text(x + (width - doc.measure(base, BODY)) / 2, y, BODY, base)
        x += width


def render(title, artist, rows):
    """Render editable lyric rows to a self-contained, searchable A4 PDF."""
    title = _clean(title or "").strip() or "無題"
    artist = _clean(artist or "").strip()
    lines = _lines(rows)
    chars = set(title + artist)
    for parts, _ in lines:
        for base, ruby in parts:
            chars.update(base + ruby)
    doc = _Document()
    doc.load_fonts(chars)
    # The importer ignores coloured metadata when detecting the body size.
    doc.pages[0].append("0.06 0.12 0.17 rg")
    for text, y, maximum in ((title, 786, 30), (artist, 758, 12)):
        if text:
            width = doc.measure(text, 1)
            size = min(maximum, CONTENT / width) if width else maximum
            doc.text((WIDTH - width * size) / 2, y, size, text)
    doc.pages[0].append(f"0 g 0.7 G 0.7 w {MARGIN} 742 m {WIDTH - MARGIN:.2f} 742 l S")
    y = TOP
    for parts, stanza in lines:
        if stanza and y < TOP:
            y -= STANZA
        for line in _wrap(doc, parts):
            if y < BOTTOM:
                if len(doc.pages) == 50:
                    raise ValueError("排版后超过 50 页，请缩短歌词或分批导出。")
                doc.pages.append([])
                y = TOP
            _draw_line(doc, line, y)
            y -= PITCH
    return doc.finish(title, artist)
