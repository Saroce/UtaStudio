"""Group analyses by original file, independently of the separation mode."""
import json, math, os, re, tempfile, time
from pathlib import Path

MODES = ('quality', 'fast', 'solo')
ID = re.compile('[a-f0-9]{24}')
GENERATED = {'data.json','info.json','lyrics.json','lyrics.previous.json','notes.csv','pitch.csv',
             'mix.wav','vocals.wav','backing.wav','audio.json','vocals.flac','backing.flac','kana-v1.npz','phones-v1.npz'}

def read(lib):
    file=lib/'_catalog.json'
    if not file.exists():return {}
    return json.loads(file.read_text('utf8'))

def atomic(file, data):
    with tempfile.NamedTemporaryFile(dir=file.parent,delete=False) as f:
        f.write(data)
    try:os.replace(f.name,file)
    finally:Path(f.name).unlink(missing_ok=True)

def write(lib,meta):
    atomic(lib/'_catalog.json',json.dumps(meta,indent=2).encode())

def keys(original):
    # Same keys as the original audio cache. Existing analyses need no renaming.
    out={}
    for mode in MODES:
        h=original.copy()
        h.update(mode.encode())
        out[mode]=h.hexdigest()[:24]
    return out

def link(lib, ids, restore=None):
    meta=read(lib)
    for uid in ids.values():
        if (lib/uid/'info.json').is_file():
            row=meta.setdefault(uid,{})
            row['song']=ids['quality']
            if uid==restore:row.pop('removed',None)
    write(lib,meta)

def song(meta,uid):
    return meta.get(uid,{}).get('song',uid)

def visible(folder):
    return (folder/'info.json').is_file() and not read(folder.parent).get(folder.name,{}).get('removed')

def siblings(folder,meta):
    key=song(meta,folder.name)
    ids={uid for uid in meta if ID.fullmatch(uid) and song(meta,uid)==key}
    ids.update((folder.name,key))
    return [folder.parent/i for i in sorted(ids) if ID.fullmatch(i) and (folder.parent/i/'info.json').is_file()]

def lyric_file(folder,meta=None):
    # Keep legacy files in place, even if their analysis is in Recently Deleted.
    peers=siblings(folder,read(folder.parent) if meta is None else meta)
    files=[f/'lyrics.json' for f in peers if (f/'lyrics.json').is_file()]
    return max(files,key=lambda f:f.stat().st_mtime_ns,default=folder/'lyrics.json')

def audio_spec(folder):
    path=folder/'audio.json'
    if not path.is_file():return None
    spec=json.loads(path.read_text('utf8'))
    if (not isinstance(spec,dict) or not isinstance(spec.get('source'),str)
            or not re.fullmatch(r'[a-f0-9]{24}\.(?:mp3|flac)',spec['source'])
            or type(spec.get('frames')) is not int or spec['frames']<=0
            or type(spec.get('gain')) not in (int,float) or not 0 < spec['gain'] < math.inf
            or not isinstance(spec.get('solo',False),bool)):
        raise ValueError('原曲索引无效。')
    spec.setdefault('solo',False)
    return spec

def original(folder,spec):
    base=folder.parent/'_originals'
    path=base/spec['source']
    if base.is_symlink() or base.is_junction() or path.is_symlink() or path.parent!=base:
        raise ValueError('无效的原曲路径。')
    return path

def items(lib,include_removed=False):
    meta=read(lib)
    rows=[]
    from features import audit
    lyrics={}
    for file in lib.glob('*/info.json'):
        uid=file.parent.name
        if not ID.fullmatch(uid):continue
        try:
            row=json.loads(file.read_text('utf8'))
            if (not isinstance(row,dict) or row['id']!=uid or row['mode'] not in (*MODES,'original')
                    or type(row.get('duration')) not in (float,int) or not 0<row['duration']<=1200
                    or type(row.get('created')) not in (float,int) or not math.isfinite(row['created'])):continue
            key=song(meta,uid)
            if (file.parent/'lyrics.json').is_file():
                doc=json.loads((file.parent/'lyrics.json').read_text('utf8'))
                if key not in lyrics or str(doc.get('revision',''))>lyrics[key].get('revision',''):
                    lyrics[key]=dict(revision=str(doc.get('revision','')),lines=len(doc['rows']),method=doc.get('method','lrc' if doc.get('source')=='lrc' else 'saved'))
            removed=meta.get(uid,{}).get('removed',0)
            if removed and not include_removed:continue
            size=sum(f.stat().st_size for f in file.parent.iterdir() if f.name in GENERATED)
            try:
                spec=audio_spec(file.parent)
                src=original(file.parent,spec) if spec else None
                status=audit(file.parent,row,spec,key)
            except (OSError,KeyError,ValueError):
                src=None
                status=dict(hasStems=False,hasPitch=False,issues={'mapping':'原曲索引无效，请检查曲库备份。'})
            shared=src.stat().st_size if src and src.is_file() else 0
            if shared and src.suffix=='.flac':
                cover=src.with_suffix('.cover')
                if not cover.is_symlink() and cover.is_file():shared+=cover.stat().st_size
            rows.append(dict(row,songId=key,removed=removed,bytes=size,**status,
                             sharedBytes=shared,sourceFile=src.name if src else ''))
        except (OSError,KeyError,ValueError):continue
    for row in rows:
        row['lyrics']=lyrics.get(row['songId'])
        row['hasLyrics']=bool(row['lyrics'])
    return sorted(rows,key=lambda x:-x['created'])

def purge(lib,folder,meta):
    if folder.resolve()!=lib.resolve()/folder.name or folder.is_junction() or folder.is_symlink():
        raise ValueError('无法清理链接目录。')
    files=list(folder.iterdir())
    if any(f.name not in GENERATED or not f.is_file() or f.is_symlink() for f in files):
        raise ValueError('目录中有其他文件，已停止清理。')
    # Preserve the shared timeline, including edits, before freeing the owning version.
    others=[p for p in siblings(folder,meta) if p!=folder]
    current=lyric_file(folder,meta)
    if others and current.parent==folder and current.is_file():
        dest=min(others,key=lambda p:bool(meta.get(p.name,{}).get('removed')))
        target=dest/'lyrics.json'
        backup=target if target.exists() else folder/'lyrics.previous.json'
        if backup.exists():atomic(dest/'lyrics.previous.json',backup.read_bytes())
        atomic(target,current.read_bytes())
    # Also count references in Recently Deleted before removing a shared source.
    spec=audio_spec(folder)
    src=original(folder,spec) if spec else None
    if src:
        if src.stem!=song(meta,folder.name):raise ValueError('原曲关联异常，请检查曲库。')
        for f in lib.glob('*/audio.json'):
            if f.parent!=folder and audio_spec(f.parent)['source']==src.name:
                src=None
                break
    # A held audio handle on Windows can prevent deletion. Keep info.json until last.
    for f in sorted(files,key=lambda p:(p.name=='info.json',p.suffix!='.wav')):
        f.unlink()
    folder.rmdir()
    if src:
        src.unlink(missing_ok=True)
        if src.suffix=='.flac':src.with_suffix('.cover').unlink(missing_ok=True)

def change(lib,body):
    action=body.get('action')
    ids=body.get('ids')
    if action not in ('remove','restore','purge') or not isinstance(ids,list) or not 1<=len(ids)<=4:
        raise ValueError('无效的曲库操作。')
    if not all(isinstance(i,str) and ID.fullmatch(i) for i in ids) or len(set(ids))!=len(ids):
        raise ValueError('版本编号无效。')
    meta=read(lib)
    if len({song(meta,i) for i in ids})!=1:raise ValueError('只能操作同一首歌的版本。')
    for uid in ids:
        folder=lib/uid
        removed=meta.get(uid,{}).get('removed',0)
        if not (folder/'info.json').is_file() or bool(removed)!=(action!='remove'):
            raise ValueError('曲库已变化，请重新打开曲库。')
        if action=='purge' and (len(ids)!=1 or body.get('removed')!=removed):
            raise ValueError('请重新确认要彻底删除的版本。')
    if action=='purge':
        purge(lib,folder,meta)
        meta.pop(ids[0],None)
    else:
        for uid in ids:
            row=meta.setdefault(uid,{})
            if action=='restore':row.pop('removed',None)
            else:row['removed']=int(time.time()*1000)
    write(lib,meta)
