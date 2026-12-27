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

def realign(folder,body):
    """Preview local alignment. Never write the source song or its caches."""
    import audio_store,catalog,soundfile as sf,tempfile
    from pathlib import Path
    if not isinstance(body,dict) or not catalog.visible(folder):
        raise ValueError('曲库已变化，请重新打开歌曲。')
    path=catalog.lyric_file(folder)
    doc=json.loads(path.read_text('utf8')) if path.is_file() else {}
    if not doc.get('revision') or body.get('revision')!=doc['revision']:
        raise ValueError('歌词已更新，请刷新后再试。')
    rows=doc['rows']
    i,j=body.get('first'),body.get('last')
    if type(i)!=int or type(j)!=int or not 0<=i<=j<len(rows):
        raise ValueError('请选择连续的有效歌词。')
    duration=json.loads((folder/'info.json').read_text('utf8'))['duration']
    # Never borrow a neighbour's time. Include a few seconds of unlabelled
    # audio so that early/late first and last sounds can be recovered.
    left=max(0,rows[i-1]['b'] if i else 0,rows[i]['a']-4)
    right=min(duration,rows[j+1]['a'] if j+1<len(rows) else duration,rows[j]['b']+4)
    if right-left<max(.2,.1*(j-i+1)):
        raise ValueError('前后歌词间可用时间不足，请把相邻歌词一起选中。')
    if right-left>120:
        raise ValueError('选区含前后留白最多 120 秒，请分段重对齐。')
    source=None
    peers=catalog.siblings(folder,catalog.read(folder.parent))
    for peer in sorted(peers,key=lambda p:p!=folder):
        if not catalog.visible(peer):continue
        candidate=audio_store.path_for(peer,'vocals')
        if candidate.is_file():
            source=candidate
            break
    mixed=source is None
    if mixed:source=audio_store.path_for(folder,'mix')
    if not source.is_file():raise ValueError('缺少音频，请先修复原曲。')
    with tempfile.TemporaryDirectory() as td:
        work=Path(td)
        try:
            with sf.SoundFile(source) as reader:
                sr=reader.samplerate
                start,end=round(left*sr),round(right*sr)
                reader.seek(start)
                x=reader.read(end-start,dtype='float32',always_2d=True)
            if len(x)<end-start-1:raise ValueError('选区音频不完整，请检查曲库。')
            if np.max(np.abs(x))<1e-5:raise ValueError('选区没有清晰声音，请扩大重对齐范围。')
            sf.write(work/'vocals.wav',x,sr,subtype='FLOAT')
        except sf.SoundFileError as exc:
            raise ValueError('本段音频无法读取，请检查曲库。') from exc
        old=rows[i:j+1]
        new=segment_from_audio(work,[r['parts'] for r in old],lambda *_:None,right-left,mixed=mixed)
    if len(new)!=len(old):raise ValueError('对齐后的歌词数量有误，请调整范围。')
    result=[]
    previous=left
    for before,after in zip(old,new):
        a,b=round(left+after['a'],3),round(min(right,left+after['b']),3)
        if a<previous-.0001 or not round(b-a,3)>=.05 or b>right+.0005:
            raise ValueError('无法在选区内分配足够的时间，请扩大重对齐范围。')
        previous=b
        row={**before,'a':a,'b':b}
        if after.get('review'):
            row.update(review=True,reviewReason=after.get('reviewReason') or '请复听新时间')
        if 'practiceEnd' in row and not (round(row['practiceEnd']-a,3)>=.05 and row['practiceEnd']<=b):
            del row['practiceEnd']
            row.update(review=True,reviewReason='原练习结束点超出新句范围，已改用自动句尾')
        result.append(row)
    return dict(revision=doc['revision'],first=i,last=j,rows=result,source='mix' if mixed else 'vocals')

def create(folder,kind,raw,progress,method='quality'):
    from demand import lyric_audio
    duration=json.loads((folder/'info.json').read_text('utf8'))['duration']
    progress(2,'读取歌词')
    snapshot = None
    extra = {}
    if kind in ('web', 'manual'):
        from web_import import validate
        payload = json.loads(raw)
        snapshot = validate(payload, manual=kind == 'manual')
        if 'expected' in payload:
            extra['expected'] = payload['expected']
            _check_version(folder, extra['expected'])
        extra['origin'] = {k:snapshot[k] for k in ('url', 'title', 'artist')}
    if kind=='auto':
        from transcribe import recognize
        with lyric_audio(folder,method,progress,'dictation') as (work,method,step):
            items=recognize(work,step)
        rows=[dict(a=a,b=min(duration,b),parts=auto(text),review=True) for a,b,text in items]
    elif kind=='lrc':
        method='lrc'
        rows=timed_lines(raw.decode('utf-8-sig'),duration)
    else:
        if snapshot is not None:
            parts = [line['parts'] for line in snapshot['lines']]
        elif kind == 'pdf':
            parts = pdf_lines(raw)
        elif kind == 'txt':
            parts = [auto(s.strip()) for s in raw.decode('utf-8-sig').splitlines() if s.strip()]
        else:
            raise ValueError('不支持的歌词来源。')
        if not 1<=len(parts)<=650:raise ValueError('请提供 1 到 650 行日文歌词。')
        if sum(len(t) for p in parts for t,r in p)>24000:raise ValueError('歌词过长。')
        with lyric_audio(folder,method,progress,'align') as (work,method,step):
            rows=segment_from_audio(work,parts,step,duration,mixed=method=='mix')
    if snapshot is not None:
        for row, line in zip(rows, snapshot['lines'], strict=True):
            if line['stanza']:
                row['stanza'] = True
    progress(96,'保存时间轴与假名')
    return save(folder,dict(source=kind,rows=rows,method=method,**extra))


def _check_version(folder, expected):
    import catalog
    path = catalog.lyric_file(folder)
    actual = json.loads(path.read_text('utf8')).get('revision') if path.is_file() else ''
    if not isinstance(expected,str) or expected != actual:
        raise ValueError('歌词已在其他页面更新。请刷新后重新核对，当前版本未覆盖。')


def save(folder,doc):
    import catalog
    path=catalog.lyric_file(folder)
    backup=path.with_name('lyrics.previous.json')
    if 'expected' in doc:
        _check_version(folder, doc['expected'])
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
        if i and r.get('stanza') is True:
            row['stanza'] = True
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
    if doc.get('origin') is not None and doc['source'] in ('web','manual'):
        from web_import import metadata
        clean_doc['origin'] = metadata(doc['origin'], manual=doc['source']=='manual')
    encoded=json.dumps(clean_doc,ensure_ascii=False).encode()
    if path.exists():
        previous=backup.read_bytes() if backup.exists() else None
        catalog.atomic(backup,path.read_bytes())
        try:
            catalog.atomic(path,encoded)
        except OSError:
            # A locked file can reject the final rename on Windows. Keep
            # the previous restore point when no replacement took place.
            if previous is not None:
                catalog.atomic(backup,previous)
            else:
                backup.unlink(missing_ok=True)
            raise
    else:
        catalog.atomic(path,encoded)
    return clean_doc
