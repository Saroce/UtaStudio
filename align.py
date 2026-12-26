"""Ordered CTC matching, matched on both kana and Japanese phones."""
from kana import VOC, BLANK, infer, ROOT, np, json
from rubytext import pdf_lines,reading,auto,norm
import re,jaconv
from scipy.ndimage import maximum_filter1d,uniform_filter1d
PHONE=json.loads((ROOT/'models/phones.vocab.json').read_text(encoding='utf-8'))
def pronunciations(lines,phones):
    result=[]
    for parts in lines:
        kana=reading(parts)
        kana=re.sub('[^ぁ-ゖー]','',kana)
        if phones:
            seq=jaconv.hiragana2julius(kana).replace(':','').replace('q','cl').split()
            result.append([PHONE[c] for c in seq if c in PHONE])
        else:result.append([VOC[c] for c in kana if c in VOC])
    return result

def align_ctc(lp,db,seqs,phones=False):
    # Each symbol consumes at least one frame, insertion and substitution
    # scores are bounded to tolerate missing morae and fast singing.
    ids=np.array([v for seq in seqs for v in seq],int)
    n=len(lp); L=len(ids)
    if not L or L>n*.84: raise ValueError('歌词过多或缺少可对齐的日语读音。')
    if phones:
        for x,y in [('i','I'),('u','U'),('o','u'),('j','z'),('w','h')]:
            lp[:,PHONE[x]]=np.maximum(lp[:,PHONE[x]],lp[:,PHONE[y]]-1.4)
    else:
        for x,y in [('は','わ'),('へ','え'),('を','お'),('う','ー'),('い','ー')]:
            lp[:,VOC[x]]=np.maximum(lp[:,VOC[x]],lp[:,VOC[y]]-.65)
    blank=0 if phones else BLANK
    active=maximum_filter1d(db,5)>-31
    v=np.maximum(lp-lp.max(1)[:,None],-7.5)
    gain=np.clip(v-0.65*v[:,blank,None]+2,-5.5,6)
    gain[~active]=-16
    # Use only a band around the accumulated amount of singing for long inputs.
    total=np.cumsum(active)+np.arange(n)*.03
    width=max(700,int(L*.26))
    ptr=[];prev=np.full(L+1,-1e8,'f');prev[0]=0
    for i in range(n):
        center=int(total[i]/total[-1]*L)
        a=max(0,center-width);b=min(L,center+width)
        nxt=prev[a:b]+gain[i,ids[a:b]]
        better=nxt>prev[a+1:b+1]
        prev[a+1:b+1]=np.maximum(prev[a+1:b+1],nxt)
        ptr.append((a,np.packbits(better,bitorder='little')))
    if prev[L]<-1e7:raise ValueError('未能匹配整段歌词，请检查音频版本或改用 LRC。')
    path=np.empty(L,int);k=L-1
    for i in range(n-1,-1,-1):
        a,bits=ptr[i];j=k-a
        if 0<=j<len(bits)*8 and int(bits[j//8])&(1<<(j%8)):
            path[k]=i;k-=1
            if k<0:break
    if k>=0:raise ValueError('未能定位全部歌词，请检查版本。')
    scores=v[path,ids]
    r=[];k=0
    for seq in seqs:
        end=k+len(seq)
        r.append((path[k:end],float(np.mean(scores[k:end]>-2.8)) if seq else 0))
        k=end
    return r

def match(folder,lines,progress,*,with_events=False):
    lp,db=infer(folder,progress)
    ph,_=infer(folder,progress,'phones')
    progress(77,'匹配日语假名')
    a=align_ctc(lp,db,pronunciations(lines,False))
    progress(84,'核对每句起止音素')
    if with_events:
        # Keep the unforced peaks as evidence of repeated sounds that are
        # sung more often than the printed lyric represents them.
        events=ph.argmax(1)
        events[1:]=np.where(events[1:]==events[:-1],0,events[1:])
    b=align_ctc(ph,db,pronunciations(lines,True),True)
    if with_events:return a,b,db,events
    return a,b,db
