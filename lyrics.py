from rubytext import pdf_lines,auto,norm
import re,os,json,time,math,tempfile
import numpy as np
from pathlib import Path

def timed_lines(source,duration):
    rows=[]
    offset=re.search(r'\[offset:([+-]?\d+)\]',source,re.I)
    for line in source.splitlines():
        text=re.sub(r'\[[^\]]*\]|<\d+:\d+[^>]*>','',line).strip()
        if not text:continue
        for m,s in re.findall(r'\[(\d+):(\d+(?:[.:]\d+)?)\]',line):
            sec=int(m)*60+float(s.replace(':','.'))+(int(offset[1])/1000 if offset else 0)
            if sec<duration:rows.append((max(sec,0),text))
    return [(a,auto(t)) for a,t in sorted(rows)]

def segment_from_audio(folder,lines,progress,duration):
    from model_files import require
    require('align')
    from align import match
    a,b,db=match(folder,lines,progress)
    starts=[];ends=[];flags=[]
    for (kan,kq),(ph,pq) in zip(a,b):
        best=ph if len(ph) and pq>=kq-.06 else kan
        if not len(best):best=ph
        if not len(best):
            starts.append(np.nan);ends.append(np.nan);flags.append(True);continue
        conflict=bool(len(ph) and len(kan) and (abs(ph[0]-kan[0])>18 or abs(ph[-1]-kan[-1])>22))
        flags.append(conflict or max(pq,kq)<.66)
        starts.append(int(best[0]));ends.append(int(best[-1]))
    valid=np.flatnonzero(np.isfinite(starts))
    if not len(valid):raise ValueError('未匹配到日语歌词。')
    for i in range(len(lines)):
        if np.isfinite(starts[i]):continue
        before=valid[valid<i];after=valid[valid>i]
        k=int(before[-1]) if len(before) else -1
        j=int(after[0]) if len(after) else len(lines)
        l=ends[k]+5 if k>=0 else 0
        r=starts[j]-3 if j<len(lines) else len(db)
        starts[i]=int(l+(i-k-1)*(r-l)/(j-k-1));ends[i]=int(l+(i-k-.1)*(r-l)/(j-k-1))
    onset=[]
    for i,t in enumerate(starts):
        # CTC peaks usually fall several frames after a consonant.
        l=max(0,t-8);r=min(len(db),t+2)
        quiet=np.flatnonzero(db[l:r]<-23)
        s=min(t-2,l+int(quiet[-1])) if len(quiet) else t-4
        if i and s<=onset[-1]+4:
            flags[i]=True;s=onset[-1]+6
        onset.append(max(0,s))
    result=[]
    for i,parts in enumerate(lines):
        st=onset[i];nxt=onset[i+1] if i+1<len(lines) else len(db)
        tail=min(nxt,max(st+5,ends[i]+3))
        # Leave instrumental breaks out of the selected phrase, while keeping holds.
        stop=min(nxt,tail+140)
        gap=0
        for k in range(tail,stop):
            gap=gap+1 if db[k]<-27 else 0
            if gap>=8:stop=k-4;break
        if nxt-stop<10:stop=nxt
        if stop<=st+4 or st/50>=duration:raise ValueError('有歌词无法定位，请检查歌词版本或提供 LRC。')
        if (stop-st)<20 or (stop-st)>600:flags[i]=True
        result.append(dict(a=round(st/50,2),b=round(min(duration,stop/50),3),parts=parts,review=bool(flags[i])))
    return result

def create(folder,kind,raw,progress,method='quality'):
    from demand import lyric_audio
    duration=json.loads((folder/'info.json').read_text('utf8'))['duration']
    progress(2,'读取歌词')
    if kind=='auto':
        from transcribe import recognize
        with lyric_audio(folder,method,progress) as (work,method,step):
            items=recognize(work,step)
        rows=[dict(a=a,b=min(duration,b),parts=auto(text),review=True) for a,b,text in items]
    elif kind=='lrc':
        method='lrc'
        entries=timed_lines(raw.decode('utf-8-sig'),duration)
        rows=[dict(a=a,b=entries[i+1][0] if i+1<len(entries) else duration,parts=p,review=False) for i,(a,p) in enumerate(entries)]
    else:
        parts=pdf_lines(raw) if kind=='pdf' else [auto(s.strip()) for s in raw.decode('utf-8-sig').splitlines() if s.strip()]
        if not 1<=len(parts)<=650:raise ValueError('请提供 1 到 650 行日文歌词。')
        if sum(len(t) for p in parts for t,r in p)>24000:raise ValueError('歌词过长。')
        with lyric_audio(folder,method,progress) as (work,method,step):
            rows=segment_from_audio(work,parts,step,duration)
    progress(96,'保存时间轴与假名')
    return save(folder,dict(source=kind,rows=rows,method=method))

def save(folder,doc):
    duration=json.loads((folder/'info.json').read_text('utf8'))['duration']
    rows=doc.get('rows',[])
    if not isinstance(rows,list) or not 1<=len(rows)<=650:raise ValueError('没有找到有效歌词。')
    clean=[];last=-1
    for i,r in enumerate(rows):
        a=round(float(r['a']),3);b=round(float(r['b']),3)
        if not (last<a<b<=duration+.005 and b-a>=.05):
            raise ValueError(f'第 {i+1} 句时间无效，请检查起点顺序和结束时间。')
        last=a
        parts=r['parts']
        if not isinstance(parts,list) or not parts or len(parts)>500 or not all(isinstance(p,list) and len(p)==2 and all(isinstance(x,str) and len(x)<=600 for x in p) for p in parts):raise ValueError('歌词格式错误。')
        clean.append(dict(a=a,b=b,parts=parts,review=bool(r.get('review'))))
    import catalog
    path=catalog.lyric_file(folder)
    folder=path.parent
    if doc.get('revision') and (not path.exists() or json.loads(path.read_text('utf8'))['revision']!=doc['revision']):
        raise ValueError('其他页面已修改歌词，请刷新后再试。')
    clean_doc=dict(source=doc['source'],method=doc.get('method','saved'),revision=str(time.time_ns()),rows=clean)
    with tempfile.NamedTemporaryFile('w',dir=folder,encoding='utf-8',delete=False) as f:
        json.dump(clean_doc,f,ensure_ascii=False)
    if path.exists():
        (folder/'lyrics.previous.json').write_bytes(path.read_bytes())
    os.replace(f.name,path)
    return clean_doc
