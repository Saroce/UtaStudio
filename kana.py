"""16 kHz Japanese CTC emissions. Each output bin spans 20 ms."""
from engine import ROOT,np,sf,signal,ort,os,json
from scipy.special import log_softmax
VOC=json.loads((ROOT/'models/kana.json').read_text(encoding='utf8'))
ID={v:k for k,v in VOC.items()}
BLANK=VOC['[PAD]']
def infer(folder,progress,model="kana"):
    cache=folder/(model+'-v1.npz')
    if cache.exists():
        with np.load(cache,allow_pickle=False) as z:return z['lp'].astype('f'),z['db']
    o=ort.SessionOptions();o.intra_op_num_threads=min(6,os.cpu_count() or 4);o.log_severity_level=3
    sess=ort.InferenceSession(str(ROOT/f'models/{model}.onnx'),sess_options=o,providers=['CPUExecutionProvider'])
    from audio_store import path_for
    x,sr=sf.read(path_for(folder,'vocals'),dtype='float32',always_2d=True)
    x=signal.resample_poly(x.mean(1),16000,sr)
    n=(len(x)+319)//320
    vol=np.pad(x,(0,n*320-len(x))).reshape(n,320)
    db=10*np.log10(np.mean(vol**2,axis=1)+1e-12)
    db-=np.percentile(db,95)
    lp=np.empty((n,48 if model=='phones' else len(ID)),np.float32)
    for i in range(0,n,600):
        progress((40 if model=='phones' else 6)+34*i/n,'日语语音识别 · '+str(i//50)+' / '+str(n//50)+' 秒')
        start=max(0,i-90);stop=min(n,i+690)
        z=np.pad(x[start*320:stop*320],(0,400))
        z=(z-z.mean())/max(z.std(),.005)
        out=sess.run(None,{'input_values':z[None].astype('f')})[0][0]
        m=min(600,n-i)
        lp[i:i+m]=log_softmax(out[i-start:i-start+m],axis=1)
    np.savez_compressed(cache,lp=lp.astype('float16'),db=db)
    return lp,db

def tokens(lp):
    prev=-1
    for i,x in enumerate(lp.argmax(1)):
        if x!=prev and x not in [BLANK,84,9]:yield i,ID[x]
        prev=x
