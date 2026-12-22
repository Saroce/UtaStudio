from pathlib import Path
import subprocess
import soundfile as sf
import numpy as np
from scipy import signal
ROOT=Path(__file__).resolve().parent
RATE=44100
from imageio_ffmpeg import get_ffmpeg_exe
FF=get_ffmpeg_exe()
def decode(src):
    args=[
        str(FF),'-nostdin','-v','error','-protocol_whitelist','file,pipe','-format_whitelist',
        'mov,mp4,m4a,3gp,3g2,mj2,mp3,flac,ogg,wav,aac,asf,matroska,webm,aiff,ape,wv','-i',str(src),
        '-map','0:a:0','-vn','-ar','44100','-ac','2','-t','1201','-f','f32le','pipe:1']
    # Prefer seekable libsndfile for gapless MP3. MP4 needs seeking too.
    try:
        with sf.SoundFile(src) as f:
            if f.frames/f.samplerate>1200:raise ValueError('请先将超过 20 分钟的录音分段。')
            if f.channels>2:raise sf.SoundFileError('multi')
            x=f.read(dtype='float32',always_2d=True).T
            if f.samplerate!=RATE:x=signal.resample_poly(x,RATE,f.samplerate,axis=1)
            if x.shape[0]==1:x=np.repeat(x,2,axis=0)
    except sf.SoundFileError:
        p=subprocess.run(args,stdout=subprocess.PIPE,stderr=subprocess.PIPE,creationflags=0x08000000,timeout=130)
        if p.returncode:raise ValueError('无法解码音频。请选择有效的音乐文件。')
        x=np.frombuffer(p.stdout,'<f4').reshape(-1,2).T
    if x.shape[1]>1200*RATE:raise ValueError('请先将超过 20 分钟的录音分段。')
    if x.shape[1]<RATE//2 or not np.isfinite(x).all():raise ValueError('音频太短或数据无效。')
    if np.max(np.abs(x))<1e-6:raise ValueError('这段音频是静音。')
    return np.ascontiguousarray(x)
