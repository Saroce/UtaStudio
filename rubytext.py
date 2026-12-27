"""Recover word-level ruby pairs from horizontal MARUMARU text PDFs."""
import io,re,unicodedata as ud,collections,functools
import jaconv
from pdfminer.high_level import extract_pages
from pdfminer.layout import LTChar,LTContainer
KANJI=r'[一-鿿々〆ヶ]'
def norm(s):
    return ud.normalize('NFKC',s).replace('⻤','鬼').replace('⻑','長').replace('⻘','青').replace('⻄','西').replace('⻝','食').replace('⻩','黄').replace('⻛','風').replace('⻊','足').replace('⻢','馬')
@functools.lru_cache(1)
def dictionary():
    import pykakasi
    return pykakasi.kakasi()

def auto(s):
    out=[]
    for item in dictionary().convert(norm(s)):
        word,kana=item['orig'],item['hira']
        if not re.search(KANJI,word):
            out.append([word,'']);continue
        tail=''
        while word and kana and word[-1]==kana[-1] and re.match('[ぁ-ん]',word[-1]):
            tail=word[-1]+tail;word=word[:-1];kana=kana[:-1]
        out.append([word,kana if kana!=word else ''])
        if tail:out.append([tail,''])
    return out

def chars(o):
    if isinstance(o,LTChar):
        yield (o.x0,o.x1,round(o.y0,1),round(o.size,1),norm(o.get_text()),o.graphicstate.ncolor)
    elif isinstance(o,LTContainer):
        for c in o:yield from chars(c)

def pair(base,ruby):
    raw=''.join(c[4] for c in base)
    if not ruby:return auto(raw)
    # NFKC may expand one printed glyph (e.g. ㍿) to several characters.
    # Regex offsets must still point at that glyph's original bounds.
    if len(base)!=len(raw):base=[c for c in base for _ in c[4]]
    candidates=list(re.finditer(KANJI+r'+|[ァ-ヺー]+|[A-Za-z0-9]+|[≒∞]',raw))
    groups=[]
    for c in ruby:
        if not c[4].strip():continue
        if not groups or c[0]-groups[-1][-1][1]>1.25:groups.append([])
        groups[-1].append(c)
    mp={}
    for group in groups:
        x=(group[0][0]+group[-1][1])/2
        if not candidates:break
        def distance(m):
            l=base[m.start()][0];r=base[m.end()-1][1]
            # Adjacent annotated words can form a single long kanji run.
            # A label inside that run belongs to it even near either end.
            if l<=x<=r:return 0
            return max(l-x,x-r,0)+abs((l+r)/2-x)*.28
        m=min(candidates,key=distance)
        if distance(m)<base[0][3]*.78:mp[m.start()]=(m.end(),mp.get(m.start(),(0,''))[1]+''.join(c[4] for c in group))
    parts=[];i=0
    while i<len(raw):
        if i in mp:
            j,reading=mp[i];parts.append([raw[i:j],reading]);i=j
        else:
            j=i+1
            while j<len(raw) and j not in mp:j+=1
            parts+=auto(raw[i:j]) if re.search(KANJI,raw[i:j]) else [[raw[i:j],'']]
            i=j
    return parts

def _above(size,y,s,ry):
    return .33*size<=s<=.79*size and .48*size<=ry-y<=1.22*size

def pdf_lines(data):
    pages=[]
    for page in extract_pages(io.BytesIO(data),maxpages=51):
        if len(pages)>=50:raise ValueError('PDF 请限制为 50 页以内。')
        rows=collections.defaultdict(list)
        for c in chars(page):
            if isinstance(c[5],tuple) and max(c[5])-min(c[5])>.08:continue
            rows[c[3],round(c[2])].append(c)
        pages.append(rows)
    sizes=collections.Counter()
    for rows in pages:
        for (size,y),row in rows.items():
            if re.search('[ぁ-ヿ]', ''.join(c[4] for c in row)):sizes[size]+=len(row)
    if not sizes:raise ValueError('未找到日文文本层，请导入带文字的歌词 PDF、TXT 或 LRC。')
    # A sheet of kanji-only words may have kana solely in the ruby layer.
    # Prefer the larger text only when the labels sit directly above it.
    if len(sizes)==1:
        small=next(iter(sizes))
        for rows in pages:
            for (size,y),row in rows.items():
                if size<=small or not re.search(KANJI,''.join(c[4] for c in row)):continue
                for (s,ry),label in rows.items():
                    if s==small and _above(size,y,s,ry) and re.search('[ぁ-ヿ]',''.join(c[4] for c in label)):
                        sizes[size]+=len(label)
    common=max(sizes.values())
    body=max(k for k,v in sizes.items() if v>=common*.30)
    out=[]
    for rows in pages:
        for size,y in sorted(rows,key=lambda k:-k[1]):
            if size!=body:continue
            base=sorted(rows[size,y],key=lambda c:c[0])
            if not re.search('[ぁ-ヿ一-鿿a-zA-Z]', ''.join(c[4] for c in base)):continue
            rub=[c for (s,ry),row in rows.items() if _above(size,y,s,ry) for c in row]
            out.append(pair(base,sorted(rub,key=lambda c:c[0])))
    return out

def reading(parts):
    return jaconv.kata2hira(''.join(r or w for w,r in parts))
if __name__=='__main__':
    import sys,pathlib
    for i,x in enumerate(pdf_lines(pathlib.Path(sys.argv[1]).read_bytes())):
        print(i+1,''.join(a+('('+b+')' if b else '') for a,b in x))
