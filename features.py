"""Song capabilities and reversible publication of prepared file changes."""
import json, math, os, tempfile
from functools import lru_cache
from pathlib import Path
import catalog

PITCH=('curve','notes','flags','other')
PITCH_FILES=('notes.csv','pitch.csv')
STEMS=('vocals.flac','backing.flac','vocals.wav','backing.wav')
CACHES=('kana-v1.npz','phones-v1.npz')

def read(f):return json.loads(f.read_text('utf8'))
def dump(path,obj):path.write_text(json.dumps(obj,ensure_ascii=False,separators=(',',':')),'utf8')

def signature(path):
    """Cache only the verdict. Never retain song or analysis contents."""
    try:
        if not path.is_symlink() and path.is_file():
            st=path.stat()
            return st.st_mtime_ns,st.st_size,st.st_ino
    except OSError:
        pass
    return None

@lru_cache(maxsize=1024)
def track_ok(path,stamp,frames):
    if not stamp:return False
    import soundfile as sf
    try:
        with sf.SoundFile(path) as reader:
            if path.suffix=='.mp3':
                return reader.channels<=2 and (reader.frames*44100+reader.samplerate-1)//reader.samplerate==frames
            if reader.channels!=2 or reader.samplerate!=44100 or reader.frames!=frames:
                return False
            # FLAC metadata can still advertise the original length after a
            # truncated copy. Check that the last sample is actually readable.
            reader.seek(frames-1)
            return len(reader.read(1))==1
    except (OSError,RuntimeError,ValueError):
        return False

def _numbers(seq):
    return isinstance(seq,list) and all(type(v) in (float,int) and math.isfinite(v) for v in seq)

@lru_cache(maxsize=512)
def _analysis(folder,duration,stamps):
    # Both the CSV exports and the on-screen data must be available. A song
    # without detected notes can legitimately have a header-only notes.csv.
    try:
        data=read(folder/'data.json') if stamps[0] else {}
        if not isinstance(data,dict):data={}
    except (OSError,ValueError):
        data={}
    wave=data.get('wave')
    waveform=bool(wave) and _numbers(wave)
    curve=data.get('curve')
    expected=bool(curve or any(stamps[1:]))
    valid=(_numbers(curve) and abs(len(curve)-duration*100)<=1.1
           and isinstance(data.get('notes'),list) and _numbers(data.get('flags'))
           and len(data['flags'])==len(curve) and _numbers(data.get('other',[]))
           and all(_numbers(n) and len(n)>=5 for n in data['notes']))
    if valid and all(stamps[1:]):
        try:
            for name,rows in zip(PITCH_FILES,(len(data['notes']),len(curve))):
                with (folder/name).open('rb') as stream:
                    if sum(1 for _ in stream)!=rows+1:
                        valid=False
        except OSError:
            valid=False
    else:valid=False
    return waveform,expected,valid

def audit(folder,info,spec,key):
    """Distinguish intentional cleanup from a missing half of a saved result."""
    issues={}
    frames=round(info['duration']*44100)
    source=catalog.original(folder,spec) if spec else folder/'mix.wav'
    if spec and (source.stem!=key or spec['frames']!=frames):
        issues['mapping']='原曲关联或时长不符，请核对曲库备份。'
    elif not source.is_file():
        issues['source']='原曲缺失，请选择首次导入的音乐文件。'
    elif not track_ok(source,signature(source),frames):
        issues['mapping']='原曲无法读取或时长不符，请检查曲库备份。'
    ext='.flac' if spec else '.wav'
    stems=[folder/(track+ext) for track in ('vocals','backing')]
    saved=[signature(p) for p in stems]
    has_stems=all(saved) and all(track_ok(p,s,frames) for p,s in zip(stems,saved))
    if info['mode'] in ('quality','fast') and not has_stems and (any(saved) or info.get('savedStems')):
        issues['stems']='人声或伴奏缺失、无法读取或长度不符。'
    waveform,expected,has_pitch=_analysis(folder,info['duration'],tuple(signature(folder/n) for n in ('data.json',*PITCH_FILES)))
    if not waveform:issues['wave']='波形数据缺失或无法读取。'
    if not has_pitch and (expected or info.get('pitchDevice') or info.get('savedPitch')):
        issues['pitch']='音高曲线或导出表不完整。'
    if info['mode']=='solo' and spec and source.suffix=='.mp3' and has_pitch and not track_ok(stems[0],saved[0],frames):
        issues['solo']='纯人声导出音轨缺失。'
    return dict(hasStems=has_stems,hasPitch=has_pitch,issues=issues)

def flags(folder):
    if not (folder/'info.json').is_file():return dict(hasStems=False,hasPitch=False)
    info=read(folder/'info.json')
    status=audit(folder,info,catalog.audio_spec(folder),catalog.song(catalog.read(folder.parent),folder.name))
    return {k:status[k] for k in ('hasStems','hasPitch')}

def player_data(folder):
    """Keep playback and the repair UI accessible if data.json is incomplete."""
    info=read(folder/'info.json')
    try:
        data=read(folder/'data.json')
        if not isinstance(data,dict):data={}
    except (OSError,ValueError):
        data={}
    if not flags(folder)['hasPitch']:data.update({k:[] for k in PITCH})
    if not data.get('wave') or not _numbers(data['wave']):data['wave']=[0]*1800
    return dict(data,**info)

def publish(lib,updates):
    # Readers see either the old or new copy of each file. Roll back on a
    # sharing violation, e.g. another browser tab still reading an audio stem.
    with tempfile.TemporaryDirectory(dir=lib) as td:
        saved=[]
        try:
            for dst,src in updates.items():
                if dst.name not in catalog.GENERATED or dst.parent.resolve().parent!=lib.resolve() or dst.parent.is_junction() or dst.parent.is_symlink() or dst.is_symlink():
                    raise ValueError('曲库路径无效。')
                old=None
                if dst.exists():
                    old=Path(td)/str(len(saved))
                    if src is not None:
                        import shutil
                        shutil.copyfile(dst,old)
                    else:os.replace(dst,old)
                saved.append((dst,old))
                if src is not None:os.replace(src,dst)
        except Exception:
            for dst,old in reversed(saved):
                if old:os.replace(old,dst)
                else:dst.unlink(missing_ok=True)
            raise

def clear(lib,body):
    uid=body.get('id','')
    part=body.get('part')
    if not isinstance(uid,str) or not catalog.ID.fullmatch(uid) or part not in ('stems','pitch','lyrics','practice'):
        raise ValueError('无效的清理选项。')
    base=lib/uid
    if not catalog.visible(base):raise ValueError('曲库已变化，请重新打开。')
    meta=catalog.read(lib)
    peers=catalog.siblings(base,meta)
    if part=='lyrics':
        current=catalog.lyric_file(base,meta)
        if not current.exists() or read(current).get('revision')!=body.get('revision'):
            raise ValueError('歌词已变化，请重新确认。')
    with tempfile.TemporaryDirectory(dir=lib) as td:
        updates={}
        for folder in peers:
            shared=part=='lyrics'
            if not shared and ((part!='practice' and folder!=base) or not catalog.visible(folder)):continue
            info=read(folder/'info.json')
            if part=='lyrics':
                for n in ('lyrics.json','lyrics.previous.json',*CACHES):updates[folder/n]=None
                continue
            if part in ('stems','practice'):
                if not catalog.audio_spec(folder):raise ValueError('请先迁移旧版原曲。')
                for n in (*STEMS,*CACHES):updates[folder/n]=None
                info['savedStems']=False
            if part in ('pitch','practice'):
                for n in PITCH_FILES:updates[folder/n]=None
                data=player_data(folder)
                for k in PITCH:data[k]=[]
                data['pitchDevice']=''
                info['pitchDevice']=''
                info['savedPitch']=False
                staged=Path(td)/(folder.name+'data.json')
                dump(staged,dict(data,**info))
                updates[folder/'data.json']=staged
            staged=Path(td)/(folder.name+'info.json')
            dump(staged,info)
            updates[folder/'info.json']=staged
        publish(lib,updates)
