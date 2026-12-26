from rubytext import pdf_lines,auto
import re,json,time,math
import numpy as np

def timed_lines(source,duration):
    """Collect lines at the same millisecond in file order, including blank cues."""
    cues={}
    offset=re.search(r'\[offset:([+-]?\d+)\]',source,re.I)
    offset=int(offset[1]) if offset else 0
    for line in source.splitlines():
        text=re.sub(r'\[[^\]]*\]|<\d+:\d+[^>]*>','',line).strip()
        for m,s in re.findall(r'\[(\d+):(\d+(?:[.:]\d+)?)\]',line):
            ms=max(0,int(m)*60000+round(float(s.replace(':','.'))*1000)+offset)
            if ms>=duration*1000:continue
            group=cues.setdefault(ms,{})
            if text:group[text]=None
    rows=[]
    for ms,group in sorted(cues.items()):
        a=ms/1000
        if rows and rows[-1]['b']==duration:
            # Ignore a redundant blank marker immediately after the onset.
            if group or ms-round(rows[-1]['a']*1000)>=50:rows[-1]['b']=a
        if not group:continue
        main,*translations=group
        row=dict(a=a,b=duration,parts=auto(main),review=False)
        if translations:row['translation']='\n'.join(translations)
        rows.append(row)
    return rows

def timing_wave(folder,a,b):
    """Read a local waveform envelope without decoding or caching the whole song."""
    import audio_store
    import soundfile as sf
    if not (0<=a<b<=1201 and b-a<=120):raise ValueError('波形时间范围无效。')
    path=audio_store.path_for(folder,'vocals')
    source='vocals'
    if not path.is_file():
        path=audio_store.path_for(folder,'mix')
        source='mix'
    with sf.SoundFile(path) as reader:
        sr=reader.samplerate
        first=round(a*sr)
        end=min(reader.frames,round(b*sr))
        if first>=end:raise ValueError('未找到该段音频。')
        reader.seek(first)
        stride=math.ceil((end-first)/1600)
        peaks=[]
        while reader.tell()<end:
            block=reader.read(min(stride*64,end-reader.tell()),dtype='float32',always_2d=True)
            if not len(block):raise ValueError('音频不完整。')
            values=np.abs(block).max(axis=1)
            peaks.extend(np.maximum.reduceat(values,np.arange(0,len(values),stride)))
        wave=np.asarray(peaks)
        wave=(wave/max(1e-6,wave.max())*100).round().astype(int).tolist()
        return dict(a=first/sr,b=(first+len(wave)*stride)/sr,source=source,wave=wave)

def segment_from_audio(folder,lines,progress,duration,*,mixed=False):
    from model_files import require
    require('align')
    from align import match
    from lyric_alignment import timeline
    kana,phones,db,events=match(folder,lines,progress,with_events=True)
    progress(91,'联合校准重复唱段与句尾')
    return timeline(lines,kana,phones,db,events,duration,mixed=mixed)

def create(folder,kind,raw,progress,method='quality'):
    from demand import lyric_audio
    duration=json.loads((folder/'info.json').read_text('utf8'))['duration']
    progress(2,'读取歌词')
    if kind=='auto':
        from transcribe import recognize
        with lyric_audio(folder,method,progress,'dictation') as (work,method,step):
            items=recognize(work,step)
        rows=[dict(a=a,b=min(duration,b),parts=auto(text),review=True) for a,b,text in items]
    elif kind=='lrc':
        method='lrc'
        rows=timed_lines(raw.decode('utf-8-sig'),duration)
    else:
        parts=pdf_lines(raw) if kind=='pdf' else [auto(s.strip()) for s in raw.decode('utf-8-sig').splitlines() if s.strip()]
        if not 1<=len(parts)<=650:raise ValueError('请提供 1 到 650 行日文歌词。')
        if sum(len(t) for p in parts for t,r in p)>24000:raise ValueError('歌词过长。')
        with lyric_audio(folder,method,progress,'align') as (work,method,step):
            rows=segment_from_audio(work,parts,step,duration,mixed=method=='mix')
    progress(96,'保存时间轴与假名')
    return save(folder,dict(source=kind,rows=rows,method=method))

def save(folder,doc):
    import catalog
    path=catalog.lyric_file(folder)
    backup=path.with_name('lyrics.previous.json')
    revision=doc.get('revision')
    if revision and (not path.exists() or json.loads(path.read_text('utf8')).get('revision')!=revision):
        raise ValueError('其他页面已修改歌词，请刷新后再试。')
    if doc.get('restorePrevious'):
        if not revision or not backup.is_file():raise ValueError('没有可恢复的上一版歌词。')
        doc=json.loads(backup.read_text('utf8'))
    duration=json.loads((folder/'info.json').read_text('utf8'))['duration']
    rows=doc.get('rows',[])
    if not isinstance(rows,list) or not 1<=len(rows)<=650:raise ValueError('没有找到有效歌词。')
    clean=[];last=-1
    for i,r in enumerate(rows):
        a=round(float(r['a']),3);b=round(float(r['b']),3)
        if not (0<=a<b<=duration+.005 and a>last and round(b-a,3)>=.05):
            raise ValueError(f'第 {i+1} 句时间无效，请检查起点顺序和结束时间。')
        last=a
        parts=r['parts']
        # A translated line promoted to the main lyric has no readings yet.
        if r.get('autoRuby') and isinstance(parts,list) and len(parts)==1 and isinstance(parts[0],list) and len(parts[0])==2:
            word,kana=parts[0]
            if isinstance(word,str) and not kana and 0<len(word)<=2400:
                parts=auto(word)
        if not isinstance(parts,list) or not parts or len(parts)>500 or not all(isinstance(p,list) and len(p)==2 and all(isinstance(x,str) and len(x)<=600 for x in p) for p in parts):raise ValueError('歌词格式错误。')
        row=dict(a=a,b=b,parts=parts,review=bool(r.get('review')))
        reason=r.get('reviewReason')
        if row['review'] and isinstance(reason,str) and reason.strip():
            row['reviewReason']=reason.strip()[:100]
        translation=r.get('translation','')
        if not isinstance(translation,str) or len(translation)>2400:raise ValueError(f'第 {i+1} 句译文无效或超过 2400 字。')
        if translation.strip():row['translation']=translation.strip()
        if 'practiceEnd' in r:
            end=round(float(r['practiceEnd']),3)
            if not (a<end<=b and round(end-a,3)>=.05):raise ValueError(f'第 {i+1} 句练习结束点超出范围。')
            row['practiceEnd']=end
        clean.append(row)
    clean_doc=dict(source=doc['source'],method=doc.get('method','saved'),revision=str(time.time_ns()),rows=clean)
    if path.exists():catalog.atomic(backup,path.read_bytes())
    catalog.atomic(path,json.dumps(clean_doc,ensure_ascii=False).encode())
    return clean_doc
