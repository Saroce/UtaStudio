"""Read embedded cover art locally, without decoding or changing the audio."""
from functools import lru_cache
from imageio_ffmpeg import get_ffmpeg_exe
import subprocess
import tempfile

MAX_BYTES=8*1024*1024

def picture(data):
    if len(data)>MAX_BYTES:return None
    if data.startswith(b'\x89PNG\r\n\x1a\n'):return 'image/png',data
    if data.startswith(b'\xff\xd8\xff'):return 'image/jpeg',data
    if data.startswith(b'RIFF') and data[8:12]==b'WEBP':return 'image/webp',data
    return None

def extract(src):
    # Match only attached pictures, never a music video's first frame.
    try:ff=get_ffmpeg_exe()
    except (RuntimeError,OSError):return None
    args=[str(ff),'-nostdin','-v','error','-protocol_whitelist','file,pipe',
          '-format_whitelist','mov,mp4,m4a,3gp,3g2,mj2,mp3,flac,ogg,wav,aac,asf,matroska,webm,aiff,ape,wv',
          '-i',str(src),'-map','0:v:disp:attached_pic:0','-frames:v','1',
          '-c:v','copy','-f','image2pipe','pipe:1']
    try:
        with tempfile.TemporaryFile() as out:
            result=subprocess.run(args,stdout=out,stderr=subprocess.DEVNULL,
                                  timeout=8,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
            if result.returncode:return None
            out.seek(0)
            return picture(out.read(MAX_BYTES+1))
    except (OSError,subprocess.TimeoutExpired):
        return None

@lru_cache(maxsize=12)
def _cached(src,mtime,size):
    return extract(src)

def load(src):
    try:
        if src.suffix=='.flac':
            # Normalizing to FLAC discards tags. Keep its picture separately.
            cover=src.with_suffix('.cover')
            if cover.is_symlink() or not cover.is_file():return None
            with cover.open('rb') as f:return picture(f.read(MAX_BYTES+1))
        stat=src.stat()
        return _cached(src,stat.st_mtime_ns,stat.st_size)
    except OSError:
        return None
