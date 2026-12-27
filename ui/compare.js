'use strict';
// Song and recording curves use MIDI numbers at 100 Hz (0 is unvoiced).
// The horizontal axis and every span use seconds from the start of the take.
const TakeCompare=(()=>{
 const HZ=100,PAD=50,MIN_COVERAGE=.5;
 const sources=new WeakMap();

 // Fit a straight trend, then look for periodic motion in the residual.
 // Short blocks allow a singer's vibrato rate to change over a long sustain.
 function sustain(curve,start,end,target,fps){
  const n=end-start;
  if(n<Math.ceil(.4*fps))return null;
  let sum=0,trend=0;
  for(let i=0;i<n;i++){
   sum+=curve[start+i];
   trend+=curve[start+i]*(i-(n-1)/2)
  }
  const center=sum/n,slope=12*trend/(n*(n*n-1));
  const residual=new Float64Array(n);
  let variance=0,energy=0;
  for(let i=0;i<n;i++){
   const delta=curve[start+i]-center;
   variance+=delta*delta;
   const y=residual[i]=delta-slope*(i-(n-1)/2);
   energy+=y*y
  }
  const out={duration:n/fps,center,offset:target==null?null:Math.round((center-target)*100),
   drift:Math.round(slope*(n-1)*100),scatter:Math.round(Math.sqrt(variance/n)*100),
   vibratoHz:null,vibratoDepth:null};
  if(fps<20||n<.75*fps||energy/n<.002)return out;
  const blocks=Math.max(1,Math.round(n/(2*fps)));
  let best=0,hz=0;
  for(let f=35;f<=85;f++){
   if(n*f<30*fps)continue; // at least three full periods
   const w=2*Math.PI*f/(10*fps),cs=Math.cos(w),sn=Math.sin(w);
   let power=0;
   for(let part=0;part<blocks;part++){
    const a=Math.round(n*part/blocks),b=Math.round(n*(part+1)/blocks);
    let x=1,y=0,re=0,im=0;
    for(let i=a;i<b;i++){
     re+=x*residual[i];im+=y*residual[i];
     const next=x*cs-y*sn;
     y=x*sn+y*cs;x=next
    }
    power+=2*(re*re+im*im)/(b-a)
   }
   if(power>best){best=power;hz=f/10}
  }
  const depth=Math.round(Math.sqrt(2*best/n)*100);
  if(best>=energy*.55&&depth>=8){
   out.vibratoHz=hz;out.vibratoDepth=depth;
   // Refit the drift to one-cycle averages. Otherwise simply ending on
   // the low half of a regular vibrato can look like a downward trend.
   const period=Math.round(fps/hz),m=n-period+1;
   let rolling=0,linear=0;
   for(let i=0;i<n;i++){
    rolling+=curve[start+i];
    if(i>=period)rolling-=curve[start+i-period];
    if(i+1>=period)linear+=rolling/period*(i+1-period-(m-1)/2)
   }
   out.drift=Math.round(1200*linear*(n-1)/(m*(m*m-1)))||0
  }
  return out
 }

 // Standalone exercise: only use the longest uninterrupted reliable hold.
 function hold(curve,flags=[],target=null,fps=HZ){
  if(!curve||!Number.isFinite(fps)||fps<5)return null;
  let start=0,left=0,right=0;
  for(let i=0;i<curve.length;i++){
   if(!Number.isFinite(curve[i])||curve[i]<=0||flags[i])start=i+1;
   else if(i+1-start>right-left){left=start;right=i+1}
  }
  return sustain(curve,left,right,target,fps)
 }

 // Match attacks, releases and the direction of note changes. Only a
 // consistent set of transitions can support a time correction. Absolute
 // pitch is deliberately not optimized: a genuine wrong note must remain.
 function transitions(values,flags,from,to,offset){
  const changes=[];
  let kind=0,left,level=0;
  for(let i=from+4;i<=to-4;i++){
   const a=i-4+offset,b=i+3+offset,x=values[a],y=values[b];
   let next=0;
   if(i<to-4&&!flags[a]&&!flags[b]){
    if(Boolean(x)!==Boolean(y))next=y?2:-2;
    else if(Math.abs(y-x)>=.9)next=y>x?1:-1
   }
   if(next!==kind){
    if(kind&&i-left>=3)changes.push({at:Math.round((i+left-1)/2),kind,level});
    left=i;kind=next;level=0
   }
   if(kind)level=Math.max(level,Math.abs(y-x))
  }
  return changes
 }
 function estimate(s,lo,hi){
  if(!s.hasTake||hi-lo<35)return null;
  const ref=transitions(s.ref,s.badRef,lo,hi,0);
  if(ref.length<2)return null;
  const voice=transitions(s.mic,s.badMic,lo-PAD,hi+PAD,PAD);
  const votes=new Float64Array(2*PAD+1);
  let first=0;
  for(const r of ref){
   while(first<voice.length&&voice[first].at<r.at-PAD)first++;
   for(let j=first;j<voice.length;j++){
    const v=voice[j],lag=v.at-r.at;
    if(lag>PAD)break;
    if(r.kind!==v.kind)continue;
    if(Math.abs(r.kind)===1&&Math.abs(r.level-v.level)>Math.max(1.5,r.level*.5))continue;
    // A triangular vote tolerates a few frames of articulation jitter.
    for(let k=Math.max(-PAD,lag-5);k<=Math.min(PAD,lag+5);k++)
     votes[k+PAD]+=1-Math.abs(k-lag)/6
   }
  }
  let best=0;
  for(let i=1;i<votes.length;i++)if(votes[i]>votes[best])best=i;
  if(votes[best]<Math.max(1.45,.32*ref.length))return null;
  // Periodic material can have multiple equally good solutions.
  for(let i=0;i<votes.length;i++)if(Math.abs(i-best)>8&&votes[i]>=votes[best]*.9)return null;
  return best-PAD
 }

 function stable(values,i){
  return Math.abs(values[i]-values[i-2])<.75&&Math.abs(values[i]-values[i+2])<.75
 }
 function edges(s,lo,hi,first,last,refStart,refEnd){
  if(first==null||refStart==null)return {onset:null,tail:null};
  const voiced=i=>s.mic[i+PAD]&&!s.badMic[i+PAD];
  // The recorder has pre/post-roll. Follow a note over the edge only
  // when it is continuous, never attach a disconnected neighbouring note.
  let start=first,end=last;
  const previous=lo===0?lo-PAD:lo;
  const next=hi===s.ref.length?hi+PAD:hi;
  if(first===lo)while(start>previous&&voiced(start-1))start--;
  if(last===hi-1)while(end+1<next&&voiced(end+1))end++;
  const clippedStart=start<=s.recordStart||start===previous&&(lo===0||voiced(start-1));
  const clippedEnd=end>=s.recordEnd-1||end===next-1&&(hi===s.ref.length||voiced(end+1));
  return {onset:clippedStart?null:(start-refStart)/HZ,tail:clippedEnd?null:(end-refEnd)/HZ}
 }

 function summarize(s,lo,hi,fallback=null,details=false){
  const {ref,badRef,mic,badMic}=s;
  const timing=estimate(s,lo,hi),lag=timing??fallback??0;
  const spans=[],missing=[],uncertain=[];
  let refStart,refEnd,first,last,refCount=0,covered=0,matched=0,rawCount=0,sum=0,rawSum=0;
  let errorStart=null,errorEnd,errorTotal,direction,missingStart=null,weakStart=null;
  let holdStart=lo,mean=0,bestFrom=lo,bestTo=lo,bestTarget;
  function finishError(){
   if(errorStart==null)return;
   const length=errorEnd-errorStart;
   if(length>=12&&Math.abs(errorTotal)>=50*length)
    spans.push({a:errorStart/HZ,b:errorEnd/HZ,diff:Math.round(errorTotal/length)});
   errorStart=null
  }
  function finishNote(i){
   if(i-holdStart>bestTo-bestFrom){bestFrom=holdStart;bestTo=i;bestTarget=mean}
  }
  for(let i=lo;i<hi;i++){
   const raw=i+PAD,k=raw+lag;
   const cleanRef=ref[i]&&!badRef[i],cleanVoice=mic[k]&&!badMic[k];
   if(cleanRef){refStart??=i;refEnd=i;refCount++}
   if(mic[raw]&&!badMic[raw]){first??=i;last=i}
   if(cleanRef&&cleanVoice)covered++;
   const weak=s.hasTake&&ref[i]&&(badRef[i]||badMic[k]);
   if(weak)weakStart??=i;
   else if(weakStart!=null){
    if(i-weakStart>=12)uncertain.push({a:weakStart/HZ,b:i/HZ});
    weakStart=null
   }
   if(cleanRef&&!mic[k]&&!badMic[k])missingStart??=i;
   else if(missingStart!=null){
    if(i-missingStart>=12)missing.push({a:missingStart/HZ,b:i/HZ});
    missingStart=null
   }
   const fixed=cleanRef&&stable(ref,i);
   if(fixed&&mic[raw]&&!badMic[raw]&&stable(mic,raw)){
    rawSum+=Math.abs(mic[raw]-ref[i])*100;rawCount++
   }
   const valid=fixed&&cleanVoice&&stable(mic,k);
   if(details){
    if(!valid||i>holdStart&&Math.abs(ref[i]-mean)>.7){
     finishNote(i);holdStart=valid?i:i+1;mean=0
    }
    if(valid)mean+=(ref[i]-mean)/(i-holdStart+1)
   }
   const diff=valid?(mic[k]-ref[i])*100:0;
   if(valid){sum+=Math.abs(diff);matched++}
   // Two borderline frames may belong to a sustained error. Do not bridge
   // zero crossings, unvoiced regions or uncertain tracking.
   if(errorStart!=null&&(Math.sign(diff)!==direction||Math.abs(diff)<40||i-errorEnd>2))finishError();
   if(Math.abs(diff)>=50){
    if(errorStart==null){errorStart=i;errorTotal=0;errorEnd=i;direction=Math.sign(diff)}
    for(let j=errorEnd;j<=i;j++)errorTotal+=(mic[j+PAD+lag]-ref[j])*100;
    errorEnd=i+1
   }
  }
  finishError();
  if(missingStart!=null&&hi-missingStart>=12)missing.push({a:missingStart/HZ,b:hi/HZ});
  if(weakStart!=null&&hi-weakStart>=12)uncertain.push({a:weakStart/HZ,b:hi/HZ});
  const coverage=refCount&&s.hasTake?covered/refCount:null;
  const enough=count=>coverage>=MIN_COVERAGE&&count>=Math.max(12,refCount*.25);
  const result={...edges(s,lo,hi,first,last,refStart,refEnd),coverage,missing,uncertain,spans,
   timing:timing==null?null:timing/HZ,matched:matched/HZ,
   rawDeviation:enough(rawCount)?Math.round(rawSum/rawCount):null,
   deviation:enough(matched)?Math.round(sum/matched):null};
  if(details){
   finishNote(hi);
   result.hold=sustain(mic,bestFrom+PAD+lag,bestTo+PAD+lag,bestTarget,HZ);
   result.scatter=result.hold?.scatter??null
  }
  return result
 }

 function series(song,take,delay=0,octave=0){
  const {a,b,key=0,rate=1,lead=0,result}=take;
  const duration=(b-a)/rate,n=Math.ceil(duration*HZ-1e-8),origin=Math.round((lead+delay)*HZ);
  const ref=[],voice=[],badRef=new Uint8Array(n),mic=new Float64Array(n+2*PAD),badMic=new Uint8Array(mic.length);
  const recorded=result?.curve?.length||0,lastFrame=Math.ceil(b*HZ-1e-8)-1;
  let low=Infinity,high=-Infinity,peak;
  for(let i=-PAD;i<n+PAD;i++){
   const k=origin+i,y=result?.curve?.[k];
   mic[i+PAD]=y?y+octave:0;
   badMic[i+PAD]=k<0||k>=recorded||!!result?.flags?.[k];
   if(i<0||i>=n)continue;
   // At reduced speed the final bin can round up into the next lyric.
   const j=Math.min(lastFrame,Math.round(a*HZ+i*rate)),x=song.curve?.[j];
   ref.push(x?x+key:0);voice.push(y?y+octave:0);
   for(const v of [ref[i],voice[i]])if(v){low=Math.min(low,v);high=Math.max(high,v)}
   badRef[i]=!!song.flags?.[j];
   if(y&&!badMic[i+PAD])peak=Math.max(peak||0,y)
  }
  if(!Number.isFinite(low)){low=57;high=69}
  if(high-low<6){const m=(low+high)/2;low=m-3;high=m+3}
  const source={a,b,rate,ref,badRef,mic,badMic,recordStart:-origin,recordEnd:recorded-origin,hasTake:recorded>0};
  const data={ref,voice,duration,peak,low:Math.floor(low)-1,high:Math.ceil(high)+1,...summarize(source,0,n,null,true)};
  sources.set(data,source);
  return data
 }

 // Reuse the curves prepared once by series(). A phrase needs its own
 // timing evidence; otherwise use the global lag for pitch pairing only.
 function phrases(data,rows){
  const s=sources.get(data),out=[];
  if(!s?.hasTake)return out;
  const frame=t=>Math.round((t-s.a)*HZ/s.rate);
  const lag=data.timing==null?null:Math.round(data.timing*HZ);
  for(const [i,row] of rows.entries()){
   const a=Math.max(s.a,row.a),b=Math.min(s.b,row.b);
   if(b<=a||frame(b)<=frame(a))continue;
   const start=frame(a),end=frame(b);
   if(start>=s.recordEnd||end<=s.recordStart)continue;
   const partial=a!==row.a||b!==row.b||start<s.recordStart||end>s.recordEnd;
   out.push({i,a,b,partial,...summarize(s,start,end,lag)})
  }
  return out
 }
 function draw(el,data){
  const g=canvas(el),w=el.clientWidth,h=el.clientHeight;
  const {ref,voice,duration,low,high,spans}=data;
  const x=t=>38+t/duration*(w-54),y=m=>12+(h-40)*(high-m)/(high-low);
  g.font='12px Consolas,monospace';g.textBaseline='middle';g.textAlign='right';
  for(let m=low;m<=high;m+=Math.max(1,Math.ceil(17*(high-low)/(h-40)))){
   g.fillStyle='#24323c';g.fillRect(38,y(m),w-54,1);
   g.fillStyle='#9db0be';g.fillText(pitchName(m),32,y(m))
  }
  const step=[.1,.2,.5,1,2,5,10,20,30,60,90].find(t=>duration/t*60<w-54)||120;
  for(let i=0;i*step<duration;i++){
   const t=i*step;
   g.fillStyle='#25303a';g.fillRect(x(t),12,1,h-40);
   g.fillStyle='#97a9bc';g.textAlign='center';g.fillText(+t.toFixed(1)+'s',x(t),h-12)
  }
  for(const s of spans){
   g.fillStyle='#ffb25825';g.fillRect(x(s.a),11,x(s.b)-x(s.a),h-37);
   g.fillStyle='#ffc177';g.fillRect(x(s.a),9,x(s.b)-x(s.a),2)
  }
  for(const [values,color] of [[ref,'#91f2c6'],[voice,'#79b6ff']]){
   g.beginPath();g.strokeStyle=color;g.lineWidth=2.4;g.lineCap='round';g.lineJoin='round';
   values.forEach((v,i)=>{
    if(!v)return;
    if(!i||!values[i-1]||Math.abs(v-values[i-1])>2)g.moveTo(x(i/100),y(v));
    else g.lineTo(x(i/100),y(v))
   });
   g.stroke()
  }
 }
 return {series,draw,hold,phrases}
})();
if(typeof module!=='undefined')module.exports=TakeCompare;
