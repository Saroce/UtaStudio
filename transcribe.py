"""Optional local Japanese draft lyrics. No network at runtime."""
from engine import ROOT,sf,np,signal,json,logging
from scipy.ndimage import uniform_filter1d
import re
def mel(x):
    # Whisper uses a periodic Hann window and Slaney-normalized filters.
    z=np.pad(x[:480000],(0,max(0,480000-len(x))))
    z=np.pad(z,200,mode='reflect')
    segments=np.lib.stride_tricks.sliding_window_view(z,400)[::160][:3000]
    spec=np.abs(np.fft.rfft(segments*np.hanning(401)[:-1]))**2
    bands=np.linspace(0,15+np.log(8)*27/np.log(6.4),130)
    hz=np.where(bands<15,bands*200/3,1000*np.exp((bands-15)*np.log(6.4)/27))
    ramps=hz[:,None]-np.arange(201)*40
    diff=np.diff(hz)
    filt=np.maximum(0,np.minimum(-ramps[:-2]/diff[:-1,None],ramps[2:]/diff[1:,None]))*2/(hz[2:]-hz[:-2])[:,None]
    y=np.log10(np.maximum(1e-10,filt@spec.T))
    return np.ascontiguousarray((np.maximum(y,y.max()-8)+4)/4,dtype='f')[None]

def recognize(folder,progress):
    from model_files import require
    require('dictation')
    import ctranslate2 as ct,tokenizers
    path=ROOT/'models'/'kotoba'
    tk=tokenizers.Tokenizer.from_file(str(path/'tokenizer.json'))
    if hasattr(tk,'compile'):tk=tk.compile()
    prompt=[tk.token_to_id(i) for i in ('<|startoftranscript|>','<|ja|>','<|transcribe|>','<|notimestamps|>')]
    progress(4,'载入 Kotoba-Whisper 日语模型')
    try:net=ct.models.Whisper(str(path),device='cuda',compute_type='float16')
    except Exception:net=ct.models.Whisper(str(path),device='cpu',compute_type='int8',intra_threads=6)
    from audio_store import path_for
    x,sr=sf.read(path_for(folder,'vocals'),dtype='float32',always_2d=True)
    x=signal.resample_poly(x.mean(1),16000,sr)
    x/=max(.01,abs(x).max())
    env=10*np.log10(1e-12+np.mean(x[:len(x)//320*320].reshape(-1,320)**2,axis=1))
    db=uniform_filter1d(env,4)
    active=np.flatnonzero(db>max(-47,np.percentile(db,93)-27))
    out=[]
    for span in np.split(active,np.flatnonzero(np.diff(active)>24)+1):
        if len(span)<15:continue
        a=max(0,span[0]-5);end=min(len(db),span[-1]+8)
        while a<end-14:
            b=end
            if end-a>440:
                l=a+180;r=min(end-80,a+385);b=l+np.argmin(db[l:r])
            progress(9+83*a/len(db),'本机听写 · '+str(a//50)+' 秒')
            wave=x[a*320:b*320]
            feats=ct.StorageView.from_array(mel(wave))
            res=net.generate(feats,[prompt],beam_size=4,no_repeat_ngram_size=12,repetition_penalty=1.05,max_length=165)[0]
            text=tk.decode(res.sequences_ids[0],skip_special_tokens=True).strip()
            if text and not re.search('ご視聴ありがとう|チャンネル登録|字幕をご覧',text):
                out.append((float(a)/50,float(b)/50,text))
            a=b
    if not out:raise ValueError('未识别出清晰日语人声，请导入歌词文件。')
    return out
