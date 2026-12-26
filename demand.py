"""Independent original import, saved analyses and temporary lyric alignment."""
import hashlib,tempfile,time
from pathlib import Path
from contextlib import contextmanager
import numpy as np
import catalog, audio_store as store, model_files
from features import read,dump,flags,publish,player_data,PITCH
from decode_audio import decode,RATE

def candidates(lib,key):
    return [v for v in catalog.items(lib,True) if v['songId']==key]

def check_repair(lib,uid,ids):
    """Bind a repair to the selected live song before accepting any changes."""
    if not catalog.ID.fullmatch(uid) or not catalog.visible(lib/uid):
        raise ValueError('曲库已变化，请重新打开管理页面。')
    if catalog.song(catalog.read(lib),uid)!=ids['quality']:
        raise ValueError('文件内容与原曲不符。请选择首次导入的文件，改名不影响匹配。')
    if not any(v['id']==uid and set(v['issues']) & {'source','wave','solo'} for v in candidates(lib,ids['quality'])):
        raise ValueError('该版本无需重新导入，请刷新曲库。')

def _restore(lib,src,key,rows,x,gain,wave):
    """Repair only missing files. Existing audio.json gains can differ by version."""
    if store.source_key(src)!=key:
        raise ValueError('原曲校验失败，请选择首次导入的音乐文件。')
    targets=[r for r in rows if set(r['issues']) & {'source','wave','solo'}]
    for row in targets:
        folder=lib/row['id']
        if folder.is_symlink() or folder.is_junction():
            raise ValueError('曲库路径无效。')
        if abs(row['duration']-x.shape[1]/RATE)>.005:
            raise ValueError('原曲与当前时间轴长度不符，已停止修复。')
        if row['sourceFile'] and Path(row['sourceFile']).stem!=key:
            raise ValueError('原曲关联不匹配。')
    for ext in ('.flac','.mp3'):
        catalog.original(lib/key,{'source':key+ext})
    with tempfile.TemporaryDirectory(dir=lib) as td:
        updates={}
        for row in targets:
            folder=lib/row['id']
            if 'source' in row['issues']:
                old=catalog.audio_spec(folder)
                if old and old['frames']!=x.shape[1]:raise ValueError('原曲采样长度不匹配。')
                spec=store.store_source(src,folder,x,gain,row['mode'],key)
                if old and old['source']!=spec['source']:raise ValueError('原曲格式不匹配。')
                if not old:
                    # A loud separated stem may have forced an extra attenuation.
                    # Keep the original and both stems at the same relative level
                    # even if the per-version playback index itself disappeared.
                    original_gain=row.get('sourceGain')
                    if type(original_gain) in (float,int) and 0<original_gain<float('inf'):
                        spec['gain']=original_gain
                    staged=Path(td)/(folder.name+'.audio')
                    dump(staged,spec)
                    updates[folder/'audio.json']=staged
            if 'wave' in row['issues']:
                data=player_data(folder)
                data['wave']=wave
                staged=Path(td)/(folder.name+'.data')
                dump(staged,data)
                updates[folder/'data.json']=staged
            if 'solo' in row['issues']:
                staged=Path(td)/(folder.name+'.flac')
                store.flac(staged,(x*gain).T)
                updates[folder/'vocals.flac']=staged
        if updates:publish(lib,updates)

def analysis_models(mode,need_stems,need_pitch):
    groups=[mode] if need_stems else []
    if need_pitch:
        if mode=='quality':groups.append('fast')  # octave verification after RMVPE
        groups.append('pitch')
    return groups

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
    have=match or dict(hasStems=False,hasPitch=False)
    need_stems=mode in ('fast','quality') and not have['hasStems']
    need_pitch=(pitch or mode=='solo') and not have['hasPitch']
    if any('mapping' in r['issues'] for r in rows if not r['removed'] or r['id']==uid):
        raise ValueError('原曲或关联信息异常，请在曲库管理中检查。')
    repair=[r for r in rows if not from_id and (not r['removed'] or r['id']==uid)
            and set(r['issues']) & {'source','wave','solo'}]
    reuse=match and not need_stems and not need_pitch
    if reuse and not repair:return bind()
    model_files.require_all(analysis_models(mode,need_stems,need_pitch))
    started=time.monotonic()
    progress(1,'读取原曲与波形')
    x=decode(src)
    duration=x.shape[1]/RATE
    peaks=np.max(abs(x),axis=0)
    wave=np.maximum.reduceat(peaks,np.linspace(0,len(peaks),1800,endpoint=False,dtype=int))
    gain=.987/max(.987,peaks.max())
    waveform=(wave/wave.max()*100).round().astype(int).tolist()
    if repair:
        progress(2,'核对原文件并恢复曲库')
        _restore(lib,src,key,repair,x,gain,waveform)
        if reuse:return bind()
    folder.mkdir(exist_ok=True)
    info=read(folder/'info.json') if match else dict(id=uid,name=name,duration=duration,created=int(time.time()),pitchDevice='')
    data=player_data(folder) if match else {k:[] for k in PITCH}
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
        info.update(savedStems=need_stems or have['hasStems'],savedPitch=need_pitch or have['hasPitch'],
                    sourceGain=spec['gain'])
        data.update(info,wave=waveform)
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
def lyric_audio(folder,method,progress,recognizer=None):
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
        if recognizer:model_files.require(recognizer)
        progress(4,'复用已保存的人声')
        yield f,mode,progress
        return
    groups=['quality'] if method=='quality' else []
    if recognizer:groups.append(recognizer)
    model_files.require_all(groups)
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
