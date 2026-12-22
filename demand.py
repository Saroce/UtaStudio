"""Independent original import, saved analyses and temporary lyric alignment."""
import hashlib,tempfile,time
from pathlib import Path
from contextlib import contextmanager
import numpy as np
import catalog, audio_store as store
from features import read,dump,flags,publish,PITCH
from decode_audio import decode,RATE

def candidates(lib,key):
    return [v for v in catalog.items(lib,True) if v['songId']==key]

def add(lib,src,name,mode,ids,progress,pitch=True,from_id=None):
    key=ids['quality']
    rows=candidates(lib,key)
    active=[r for r in rows if not r['removed']]
    if from_id and not any(r['id']==from_id for r in active):raise ValueError('歌曲已移除。')
    match=next((r for r in active if r['mode']==mode),None)
    if mode=='original':
        match=next(iter(sorted(active or rows,key=lambda r:(not r['hasStems'],r['mode']!='quality'))),None)
        pitch=False
    if not match:
        old=next((r for r in rows if r['mode']==mode),None)
        if old and from_id:raise ValueError('此版本在最近删除中，请先恢复。')
        # The first analysis upgrades a plain song in place, preserving its ID.
        match=old or next((r for r in active if r['mode']=='original'),None)
    uid=match['id'] if match else ids.get(mode,key)
    if not match and (lib/uid/'info.json').exists():
        uid=hashlib.sha256((key+'-'+mode).encode()).hexdigest()[:24]
    if not match and (lib/uid/'info.json').exists():raise ValueError('该分析已存在，请重新打开曲库。')
    folder=lib/uid
    if folder.is_symlink() or folder.is_junction():raise ValueError('曲库路径无效。')
    meta=catalog.read(lib)
    def bind():
        entry=meta.setdefault(uid,{})
        entry['song']=key
        entry.pop('removed',None)
        catalog.write(lib,meta)
        return uid
    have=flags(folder)
    need_stems=mode in ('fast','quality') and not have['hasStems']
    need_pitch=(pitch or mode=='solo') and not have['hasPitch']
    if match and not need_stems and not need_pitch:return bind()
    started=time.monotonic()
    progress(1,'读取原曲与波形')
    x=decode(src)
    duration=x.shape[1]/RATE
    peaks=np.max(abs(x),axis=0)
    wave=np.maximum.reduceat(peaks,np.linspace(0,len(peaks),1800,endpoint=False,dtype=int))
    gain=.987/max(.987,peaks.max())
    folder.mkdir(exist_ok=True)
    info=read(folder/'info.json') if match else dict(id=uid,name=name,duration=duration,created=int(time.time()),pitchDevice='')
    data=read(folder/'data.json') if match else {k:[] for k in PITCH}
    if abs(info['duration']-duration)>.005:raise ValueError('原曲与现有时间轴长度不符，已停止处理。')
    device=info.get('device','')
    spec=catalog.audio_spec(folder)
    with tempfile.TemporaryDirectory(dir=lib) as tmp:
        work=Path(tmp)
        if mode!='original':
            from engine import separate,MODES
            if need_stems:
                progress(4,'载入 '+MODES[mode])
                v,device=separate(x,mode,progress)
                gain=.987/max(.987,peaks.max(),abs(v).max(),abs(x-v).max())
                progress(76,'保存无损分轨')
                store.flac(work/'vocals.flac',(v*gain).T)
                store.flac(work/'backing.flac',((x-v)*gain).T)
            elif mode=='solo':
                v=x
                device='直接分析'
                if store.sf_is_mp3(src):store.flac(work/'vocals.flac',(v*gain).T)
            else:
                progress(6,'复用已保存的人声')
                v=decode(store.path_for(folder,'vocals'))
            if need_pitch:
                from process import measure
                fields,info['pitchDevice']=measure(x,v,mode,work,progress)
                data.update(fields)
            label=MODES[mode]
        else:
            label='原曲'
        progress(98,'整理本地曲库')
        if not spec or need_stems or mode=='solo':
            spec=store.store_source(src,folder,x,gain,mode,key)
            dump(work/'audio.json',spec)
        info.update(mode=mode,device=device,model=label,seconds=round(time.monotonic()-started,1))
        data.update(info,wave=(wave/wave.max()*100).round().astype(int).tolist())
        dump(work/'data.json',data)
        dump(work/'info.json',info)
        publish(lib,{folder/f.name:f for f in sorted(work.iterdir(),key=lambda f:f.name=='info.json')})
    return bind()

def append(lib,uid,mode,progress,pitch=True):
    folder=lib/uid
    if not catalog.visible(folder):raise ValueError('请先恢复歌曲。')
    spec=catalog.audio_spec(folder)
    if not spec:raise ValueError('缺少原曲，请重新导入。')
    src=catalog.original(folder,spec)
    if not src.is_file():raise ValueError('曲库中的原曲丢失，请重新导入。')
    key=catalog.song(catalog.read(lib),uid)
    if spec['source'].split('.')[0]!=key:raise ValueError('原曲关联不匹配。')
    ids={'quality':key}
    if src.suffix=='.mp3':
        with src.open('rb') as f:ids=catalog.keys(hashlib.file_digest(f,'sha256'))
        if ids['quality']!=key:raise ValueError('原曲校验失败。')
    else:
        for k in ('fast','solo'):ids[k]=hashlib.sha256((key+'-'+k).encode()).hexdigest()[:24]
    return add(lib,src,read(folder/'info.json')['name'],mode,ids,progress,pitch,uid)

@contextmanager
def lyric_audio(folder,method,progress):
    peers=catalog.siblings(folder,catalog.read(folder.parent))
    ready=[]
    for f in peers:
        if not catalog.visible(f):continue
        mode=read(f/'info.json')['mode']
        if flags(f)['hasStems'] or (mode=='solo' and f==folder and store.path_for(f,'vocals').is_file()):
            ready.append((mode,f))
    ready.sort(key=lambda r:(r[0]!='quality',r[1]!=folder))
    for mode,f in ready:
        if method=='quality' and mode=='fast':continue
        progress(4,'复用已保存的人声')
        yield f,mode,progress
        return
    # Temporary audio and recognizer caches are discarded on success, error or cancellation.
    with tempfile.TemporaryDirectory(dir=folder.parent) as temp:
        work=Path(temp)
        x=decode(store.path_for(folder,'mix'))
        if method=='quality':
            from engine import separate
            progress(4,'临时提取人声，完成后自动清理')
            v,_=separate(x,'quality',lambda p,m:progress(4+p*.75,'临时人声 · '+m))
            gain=.987/max(.987,abs(x).max(),abs(v).max(),abs(x-v).max())
            v*=gain
            def step(p,msg):progress(62+p*.35,msg)
        else:
            v=x
            step=progress
        store.sf.write(work/'vocals.wav',v.T,RATE,subtype='FLOAT')
        del v,x
        yield work,method if method=='quality' else 'mix',step
