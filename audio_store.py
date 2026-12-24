"""Compact library tracks with a seekable 44.1 kHz PCM view for the player."""
import hashlib, io, json, math, os, shutil, struct, tempfile
from pathlib import Path
import numpy as np
import soundfile as sf
import catalog

RATE=44100
STRIDE=6

def pcm(samples):
    # Preserve libsndfile's PCM_24 conversion, including its rounding at 0.
    out=io.BytesIO()
    sf.write(out,samples,RATE,format='RAW',subtype='PCM_24',endian='LITTLE')
    return out.getvalue()

def packed(samples):
    return np.ascontiguousarray(samples,dtype='<i4').view('u1').reshape(-1,4)[:,1:].tobytes()

def source_key(src):
    with open(src,'rb') as f:
        return catalog.keys(hashlib.file_digest(f,'sha256'))['quality']

def flac(dest,samples):
    sf.write(dest,samples,RATE,format='FLAC',subtype='PCM_24')

def store_source(src,folder,x,gain,mode,key):
    # Keep one self-contained source per song. Non-MP3 input is normalized
    # independently of the separation mode so all versions can use it.
    try:
        info=sf.info(src)
        mp3=info.subtype=='MPEG_LAYER_III' and info.channels<=2 and math.ceil(info.frames*RATE/info.samplerate)==x.shape[1]
    except sf.SoundFileError:
        mp3=False
    base=folder.parent/'_originals'
    base.mkdir(exist_ok=True)
    target=base/(key+('.mp3' if mp3 else '.flac'))
    scale=1.0 if mp3 else float(.987/max(.987,abs(x).max()))
    if not target.is_file():
        with tempfile.NamedTemporaryFile(dir=base,delete=False) as f:tmp=Path(f.name)
        try:
            if mp3:
                shutil.copyfile(src,tmp)
                if source_key(tmp)!=key:raise ValueError('原曲校验失败。')
            else:
                import artwork
                flac(tmp,(x*scale).T)
                cover=artwork.extract(src)
                if cover:catalog.atomic(target.with_suffix('.cover'),cover[1])
            os.replace(tmp,target)
        finally:tmp.unlink(missing_ok=True)
    elif mp3 and source_key(target)!=key:
        raise ValueError('曲库内的原曲文件校验失败，请检查备份。')
    return dict(source=target.name,gain=float(gain)/scale,frames=int(x.shape[1]),solo=mode=='solo')

def write_tracks(folder,src,mode,x,v,gain,key):
    if mode!='solo':
        flac(folder/'vocals.flac',(v*gain).T)
        flac(folder/'backing.flac',((x-v)*gain).T)
    elif sf_is_mp3(src):
        flac(folder/'vocals.flac',(v*gain).T)
    spec=store_source(src,folder,x,gain,mode,key)
    catalog.atomic(folder/'audio.json',json.dumps(spec).encode())

def sf_is_mp3(src):
    try:return sf.info(src).subtype=='MPEG_LAYER_III'
    except sf.SoundFileError:return False

def path_for(folder,track):
    spec=catalog.audio_spec(folder)
    if spec:
        if track=='mix' or (track=='vocals' and spec['solo'] and spec['source'].endswith('.flac')):
            return catalog.original(folder,spec)
        return folder/(track+'.flac')
    return folder/(track+'.wav')

def wav_header(n):
    return struct.pack('<4sI4s4sIHHIIHH4sI',b'RIFF',36+n,b'WAVE',b'fmt ',16,1,2,RATE,RATE*STRIDE,STRIDE,24,b'data',n)

def samples(path,gain,first,end):
    with sf.SoundFile(path) as reader:
        if reader.format=='FLAC' and gain==1.0:
            reader.seek(first)
            while first<end:
                frames=reader.read(min(end-first,44100),dtype='int32',always_2d=True)
                if not len(frames):raise IOError('FLAC 音轨不完整')
                first+=len(frames)
                yield packed(frames)
            return
        # Keep starts on a rational resampling boundary and retain filter context.
        sr=reader.samplerate
        if sr!=RATE:from scipy.signal import resample_poly
        common=math.gcd(sr,RATE)
        q=RATE//common
        pad=max(1,math.ceil(64/q))
        while first<end:
            last=min(first+RATE*3,end)
            left=max(0,first//q-pad) if sr!=RATE else first
            right=(last+q-1)//q+pad if sr!=RATE else last
            pos=left*(sr//common)
            if reader.tell()!=pos:reader.seek(pos)
            raw=reader.read((right-left)*(sr//common),dtype='float32',always_2d=True)
            if sr!=RATE:raw=resample_poly(raw,RATE,sr,axis=0)
            start=first-left*q
            raw=raw[start:start+last-first]
            if len(raw)!=last-first:raise IOError('原曲长度与分析记录不符')
            if raw.shape[1]==1:raw=np.repeat(raw,2,axis=1)
            yield pcm(raw*np.float32(gain))
            first=last

def wave_range(path,spec,track,lo,hi):
    """Inclusive HTTP byte range, even if unaligned to a PCM frame."""
    if lo<44:
        yield wav_header(spec['frames']*STRIDE)[lo:hi+1]
        lo=44
    if lo>hi:return
    first,skip=divmod(lo-44,STRIDE)
    end=(hi-44)//STRIDE+1
    remain=hi-lo+1
    for data in samples(path,spec['gain'] if track=='mix' else 1.,first,end):
        part=data[skip:skip+remain]
        yield part
        remain-=len(part)
        skip=0


def pair_frames(paths):
    a,b=map(sf.info,paths)
    if a.frames!=b.frames or any(t.channels!=2 or t.samplerate!=RATE for t in (a,b)):
        return 0
    return a.frames

def mixer_range(paths,frames,lo,hi):
    """Seekable 24-bit quad WAV. FL/FR = vocals, BL/BR = backing on the same clock."""
    stride=12
    size=frames*stride
    if lo<68:
        header=struct.pack('<4sI8sIHHIIHHHHI16s4sI',b'RIFF',size+60,b'WAVEfmt ',40,
            0xfffe,4,RATE,RATE*stride,stride,24,22,24,0x33,
            bytes.fromhex('0100000000001000800000aa00389b71'),b'data',size)
        yield header[lo:hi+1]
        lo=68
    if lo>hi:return
    first,skip=divmod(lo-68,stride)
    remaining=hi-lo+1
    with sf.SoundFile(paths[0]) as voice,sf.SoundFile(paths[1]) as backing:
        voice.seek(first)
        backing.seek(first)
        while remaining:
            n=min(16384,(remaining+skip+stride-1)//stride)
            block=np.empty((n,4),dtype='int32')
            for start,reader in ((0,voice),(2,backing)):
                data=reader.read(n,dtype='int32',always_2d=True)
                if len(data)!=n:raise IOError('混音音轨长度异常')
                block[:,start:start+2]=data
            chunk=packed(block)[skip:skip+remaining]
            yield chunk
            skip=0
            remaining-=len(chunk)
