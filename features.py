"""Song capabilities and reversible publication of prepared file changes."""
import json, os, tempfile
from pathlib import Path
import catalog

PITCH=('curve','notes','flags','other')
PITCH_FILES=('notes.csv','pitch.csv')
STEMS=('vocals.flac','backing.flac','vocals.wav','backing.wav')
CACHES=('kana-v1.npz','phones-v1.npz')

def read(f):return json.loads(f.read_text('utf8'))
def dump(path,obj):path.write_text(json.dumps(obj,ensure_ascii=False,separators=(',',':')),'utf8')

def flags(folder):
    has=lambda n:(folder/n).is_file()
    stems=any(has('vocals.'+ext) and has('backing.'+ext) for ext in ('flac','wav'))
    return dict(hasStems=stems,hasPitch=all(has(n) for n in PITCH_FILES))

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
            if part in ('pitch','practice'):
                for n in PITCH_FILES:updates[folder/n]=None
                data=read(folder/'data.json')
                for k in PITCH:data[k]=[]
                data['pitchDevice']=''
                info['pitchDevice']=''
                for name,obj in [('data.json',data),('info.json',info)]:
                    staged=Path(td)/(folder.name+name)
                    dump(staged,obj)
                    updates[folder/name]=staged
        publish(lib,updates)
