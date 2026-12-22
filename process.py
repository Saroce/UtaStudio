from engine import *
import audio_store, catalog
from pitch import track,segments,runs

def measure(x,v,mode,folder,progress):
    curve,flags,alt,pdev=track(v,progress)
    other=np.zeros_like(curve)
    if mode=='quality':
        progress(94,'用第二种分离模型复核八度')
        ref,_=separate(x,'fast',lambda p,msg: progress(94+p*.04,'复核八度 · '+msg))
        candidate,_,_,_=track(ref,lambda p,msg: progress(94+p*.04,'复核八度 · '+msg))
        ambiguous=(np.abs(np.abs(candidate-curve)-12)<.65)&(curve>0)&(candidate>0)
        for a,b in runs(ambiguous):
            if ambiguous[a] and b-a>=6:
                flags[a:b]=True
                other[a:b]=candidate[a:b]
    progress(98,'整理音符和回听片段')
    events=segments(curve,flags,alt,folder,other)
    return dict(other=other.round(2).tolist(),curve=curve.round(2).tolist(),flags=flags.astype(int).tolist(),notes=events),pdev

def process(src,name,mode,folder,progress,source_id=None):
    started=time.monotonic()
    progress(1,'正在解码音乐')
    x=decode(src)
    duration=x.shape[-1]/RATE
    progress(4,'载入 '+MODES[mode])
    v,device=separate(x,mode,progress)
    progress(76,'对齐三轨音量')
    # Global headroom preserves the relation vocals + backing = original.
    gain=.987/max(.987,abs(x).max(),abs(v).max(),abs(x-v).max())
    peaks=np.max(abs(x),axis=0)
    wave=np.maximum.reduceat(peaks,np.linspace(0,len(peaks),1800,endpoint=False,dtype=int))
    fields,pdev=measure(x,v,mode,folder,progress)
    summary=dict(id=folder.name,name=name,duration=duration,mode=mode,model=MODES[mode],device=device,
                 pitchDevice=pdev,created=int(time.time()),seconds=round(time.monotonic()-started,1))
    data=dict(summary,**fields,wave=(wave/wave.max()*100).round().astype(int).tolist())
    (folder/'data.json').write_text(json.dumps(data,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
    progress(99,'保存无损音轨')
    audio_store.write_tracks(folder,src,mode,x,v,gain,source_id or audio_store.source_key(src))
    catalog.atomic(folder/'info.json',json.dumps(summary,ensure_ascii=False).encode())
    return summary

def ident(src,mode):
    with open(src,'rb') as f:h=hashlib.file_digest(f,'sha256')
    h.update(mode.encode())
    return h.hexdigest()[:24]

if __name__=='__main__':
    import sys
    src=Path(sys.argv[1]); mode=sys.argv[2]
    folder=ROOT/'library'/ident(src,mode)
    folder.mkdir(exist_ok=True)
    def show(n,text):
        if int(n)%10<2:print(round(n),text,flush=True)
    print(process(src,src.name,mode,folder,show))
    with src.open('rb') as f:catalog.link(folder.parent,catalog.keys(hashlib.file_digest(f,'sha256')),folder.name)
