"""Local, stereo 44.1 kHz separation and pitch tracking."""
from pathlib import Path
import subprocess,os,time,csv,json,hashlib,logging
import numpy as np
import onnxruntime as ort
if 'CUDAExecutionProvider' in ort.get_available_providers():
    try:ort.preload_dlls(directory="")
    except Exception:logging.exception('CUDA preload')
import soundfile as sf
import parselmouth as pm
from scipy import signal,ndimage

ROOT=Path(__file__).resolve().parent
RATE=44100
from model_files import require
MODES={'quality':'BS-RoFormer · 317','fast':'Kim Vocal 2','solo':'纯人声'}
from decode_audio import decode

class Model:
    def __init__(self,key):
        require({'quality-full.onnx':'quality','Kim_Vocal_2.onnx':'fast','rmvpe.onnx':'pitch'}[key])
        self.path=str(ROOT/'models'/key)
        self.load('CUDAExecutionProvider' in ort.get_available_providers())
    def load(self,gpu):
        opt=ort.SessionOptions()
        opt.intra_op_num_threads=min(8,os.cpu_count() or 4)
        opt.enable_mem_pattern=False
        opt.log_severity_level=3
        try:
            self.net=ort.InferenceSession(self.path,sess_options=opt,providers=([('CUDAExecutionProvider',{'use_tf32':'0','cudnn_conv_algo_search':'HEURISTIC'})] if gpu else [])+['CPUExecutionProvider'])
            self.gpu='CUDAExecutionProvider' in self.net.get_providers()
        except Exception:
            if not gpu:raise
            logging.exception('CUDA initialization')
            self.load(False)
    def __call__(self,x,**kwargs):
        feed={self.net.get_inputs()[0].name:np.ascontiguousarray(x,dtype='f'),**kwargs}
        try:
            y=self.net.run(None,feed)[0]
            if not np.isfinite(y).all():raise ValueError('模型计算出现非有限值')
            return y
        except Exception:
            if not self.gpu:raise
            logging.exception('CUDA inference')
            self.load(False)
            return self(x,**kwargs)
    @property
    def device(self):return 'GPU' if self.gpu else 'CPU'

def kim(net,x):
    D=signal.stft(x,nperseg=7680,noverlap=6656,boundary='even')[2]*3840
    a=np.stack([D.real,D.imag],1).reshape(1,4,-1,256)[:,:,:3072]
    a[:,:,:3]=0
    y=net(a)[0]
    D[:,3072:]=0
    D[:,:3072]=y[::2]+1j*y[1::2]
    return signal.istft(D/3840,nperseg=7680,noverlap=6656)[1]*1.009

def bs(net,x):
    D=signal.stft(x,nperseg=2048,noverlap=1607,boundary='even',padded=False)[2]*1024
    frames=D.shape[-1]
    a=np.ascontiguousarray(D.transpose(2,1,0)).view('f').reshape(1,frames,4100)
    mask=net(a)
    mask=mask.reshape(1025,2,frames,2)
    V=D*(mask[...,0]+1j*mask[...,1]).transpose(1,0,2)
    return signal.istft(V/1024,nperseg=2048,noverlap=1607)[1]

def separate(x,mode,progress):
    if mode=='solo':return x.copy(),'直接分析'
    hq=mode=='quality'
    net=Model('quality-full.onnx' if hq else 'Kim_Vocal_2.onnx')
    size=352800 if hq else 261120
    step=size//2
    n=x.shape[-1]
    out=np.zeros_like(x)
    weight=np.zeros(n,'f')
    w=signal.windows.hann(size,sym=False).astype('f')
    starts=range(-step,n,step)
    for k,i in enumerate(starts):
        progress(5+71*k/len(starts),f'{net.device} · 分离人声与伴奏   {k+1} / {len(starts)}')
        l=max(0,i);r=min(i+size,n)
        a=np.pad(x[:,l:r],((0,0),(l-i,i+size-r)),mode='reflect')
        y=(bs if hq else kim)(net,a)
        sl=slice(l-i,r-i)
        out[:,l:r]+=y[:,sl]*w[sl]
        weight[l:r]+=w[sl]
    out/=weight
    return out,net.device
