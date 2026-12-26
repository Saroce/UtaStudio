import csv, json
from engine import np,pm,signal,ndimage,Model,RATE

def note(m):
    n=int(round(m))
    return 'C C# D D# E F F# G G# A A# B'.split()[n%12]+str(n//12-1)
def stamp(i):
    return '%02d:%02d.%02d'%(i//6000,(i//100)%60,i%100)
def runs(a):
    k=np.flatnonzero(a[1:]!=a[:-1])+1
    return zip(np.r_[0,k],np.r_[k,len(a)])
def midi(f):
    return 69+12*np.log2(np.maximum(f,1)/440)
def track(voc,progress):
    x=signal.resample_poly(voc.mean(axis=0),160,441)
    return track_16k(x,progress,Model('rmvpe.onnx'))

def track_16k(x,progress,net=None):
    """Mono 16 kHz input. Microphone recordings can use Praat alone."""
    x=signal.sosfilt(signal.butter(3,45,fs=16000,btype='highpass',output='sos'),x).astype('f')
    peak=np.max(abs(x))
    x/=max(peak,0.03)
    length=(len(x)+159)//160
    if net is not None:
        nn=np.zeros(length)
        # Run with one second of context on each edge and a fixed GPU input size.
        buf=np.pad(x,(16000,160000))
        for i in range(0,length,800):
            progress(77+11*i/length,net.device+' · RMVPE 跟踪歌声音高')
            f=net(buf[None,i*160:i*160+160000],threshold=np.array(.055,'f'))[0]
            k=min(800,length-i)
            nn[i:i+k]=f[100:100+k]
    amp=np.lib.stride_tricks.sliding_window_view(np.pad(x,320),640)[::160][:length]
    db=10*np.log10(np.mean(amp**2,axis=1)+1e-12)
    alt=np.zeros(length)
    strength=np.zeros(length)
    for i in range(0,length,2000):
        progress(88+6*i/length,'Praat · 核对基频与八度')
        start=max(0,i-20);end=min(length,i+2020)
        snd=pm.Sound(x[start*160:end*160],sampling_frequency=16000)
        p=snd.to_pitch_ac(time_step=.01,pitch_floor=55,pitch_ceiling=2000,voicing_threshold=.52,silence_threshold=.035,octave_cost=.03)
        sl=slice(i,min(i+2000,length))
        ids=np.clip(np.rint(np.arange(i,sl.stop)-start-p.x1*100).astype(int),0,p.n_frames-1)
        alt[sl]=p.selected_array['frequency'][ids]
        strength[sl]=p.selected_array['strength'][ids]
    if net is None:
        nn=alt
    freq=midi(nn)
    voiced=(db>max(-52,np.percentile(db,93)-32))&(nn>=44)&(nn<2100)
    # Preserve the neural tracker in harmonies. A disagreement lowers confidence.
    diff=abs(midi(alt)-freq)
    uncertain=(diff>.7)|(strength<.6)|(db<np.percentile(db,93)-24)
    raw=np.where(voiced,freq,0.)
    for l,r in runs(raw>0):
        if raw[l]==0 and l and r<length and r-l<=3 and abs(raw[l-1]-raw[r])<.7:
            raw[l:r]=np.linspace(raw[l-1],raw[r],r-l+2)[1:-1]
            uncertain[l:r]=True
    curve=ndimage.median_filter(raw,5)
    for l,r in runs(curve>0):
        if curve[l]>0 and r-l<5:curve[l:r]=0
    return curve,uncertain&(curve>0),alt,net.device if net is not None else 'Praat'

def segments(curve,flag,alt,folder,other=None):
    if other is None:other=np.zeros_like(curve)
    # Treat brief semitone boundary crossings as vibrato, retain longer slides.
    labels=ndimage.median_filter(np.rint(curve).astype(int),7)
    for l,r in list(runs(labels)):
        if l and r<len(labels) and r-l<=5 and labels[l-1]==labels[r] and abs(labels[l]-labels[r])==1:
            labels[l:r]=labels[r]
    events=[]
    for l,r in runs(labels):
        if not labels[l] or r-l<8:continue
        m=float(np.median(curve[l:r]))
        if m<25:continue
        hz=round(440*2**((m-69)/12),1)
        events.append([int(l),int(r),round(m,2),hz,int(np.mean(flag[l:r])>.45)])
    with open(folder/'notes.csv','w',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f)
        w.writerow(['开始','结束','时长(秒)','音名','中位频率(Hz)','相对最近音(音分)','两种算法'])
        for l,r,m,hz,flagged in events:
            w.writerow([stamp(l),stamp(r),round((r-l)/100,2),note(m),hz,round((m-round(m))*100),'需复核' if flagged else '基本一致'])
    with open(folder/'pitch.csv','w',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f)
        w.writerow(['时间(秒)','音名','主音高(Hz)','Praat 参考(Hz)','需复核','另一分离结果的八度候选'])
        for i,m in enumerate(curve):
            w.writerow([i/100,note(m) if m else '',round(440*2**((m-69)/12),2) if m else '',round(alt[i],2) if alt[i] else '',int(flag[i]),note(other[i]) if other[i] else ''])
    return events
