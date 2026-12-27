'use strict';
// Microphone and imported takes use the same mono PCM clock. Keep analysis
// requests small and give the trackers one second of context at each seam.
const TakeTools=(()=>{
 const rate=16000;
 async function analyze(blob,signal,progress){
  const frames=Math.ceil((blob.size-44)/320);
  const curve=[],flags=[],engines=new Set();
  for(let first=0;first<frames;first+=6000){
   signal.throwIfAborted();
   const end=Math.min(frames,first+6000);
   const left=Math.max(0,first-100),right=Math.min(frames,end+100);
   const pcm=blob.slice(44+left*320,44+right*320);
   const part=new Blob([Capture.header(pcm.size/2),pcm],{type:'audio/wav'});
   progress(Math.floor(first/6000)+1,Math.ceil(frames/6000));
   const r=await fetch('/recording/analyze',{method:'POST',headers:{'X-VocalScope':'1','X-More-Parts':end<frames?'1':'0'},body:part,signal});
   const data=await r.json();
   if(!r.ok)throw Error(data.message||'分段分析失败。');
   if(data.curve.length!==right-left||data.flags.length!==right-left)throw Error('录音分析长度不符，请重试。');
   curve.push(...data.curve.slice(first-left,end-left));
   flags.push(...data.flags.slice(first-left,end-left));
   engines.add(data.engine)
  }
  return {curve,flags,engine:[...engines].join(' / ')}
 }
 async function decode(file,signal){
  if(!file?.size||file.size>256*1024**2)throw Error('请选择 256 MB 以内的录音文件。');
  const context=new OfflineAudioContext(1,1,rate);
  let buffer;
  try{buffer=await context.decodeAudioData(await file.arrayBuffer())}
  catch{throw Error('无法解码此录音。请使用 WAV、MP3 或浏览器支持的音频。')}
  signal.throwIfAborted();
  if(buffer.duration<.08||buffer.duration>1200)throw Error('录音应在 0.08 秒到 20 分钟之间。');
  const mono=new Float32Array(buffer.length);
  for(let j=0;j<buffer.numberOfChannels;j++){
   const ch=buffer.getChannelData(j);
   for(let i=0;i<ch.length;i++)mono[i]+=ch[i]/buffer.numberOfChannels
  }
  return {blob:Capture.wav(mono),duration:buffer.duration}
 }
 // Short chirp for a user-initiated speaker-to-microphone loopback test.
 function pulse(){
  return Float32Array.from({length:640},(_,i)=>{
   const t=i/rate;
   return .14*Math.sin(Math.PI*i/640)**2*Math.sin(2*Math.PI*(500*t+21000*t*t))
  })
 }
 function estimate(samples,lead){
  const ref=pulse(),hits=[];
  for(let repeat=0;repeat<3;repeat++){
   const base=Math.round(rate*(lead+.7*repeat));
   let best=0,lag=0;
   for(let k=0;k<=rate/2;k++){
    if(base+k<0||base+k+ref.length>samples.length)continue;
    let cross=0,energy=0;
    for(let j=0;j<ref.length;j+=2){
     const v=samples[base+k+j];cross+=ref[j]*v;energy+=v*v
    }
    const q=Math.abs(cross)/Math.sqrt(energy+1e-6);
    if(q>best){best=q;lag=k}
   }
   if(best>.28)hits.push(lag/rate*1000)
  }
  hits.sort((a,b)=>a-b);
  if(hits.length<2||hits.at(-1)-hits[0]>35)return null;
  return Math.round(hits[Math.floor(hits.length/2)]/10)*10
 }
 async function calibrate(ac,mic,signal){
  await ac.resume();signal.throwIfAborted();
  await mic.begin();signal.throwIfAborted();
  const p=pulse(),buf=ac.createBuffer(1,p.length,rate);
  buf.copyToChannel(p,0);
  const at=ac.currentTime+.4,nodes=[];
  const cancel=()=>{for(const n of nodes){n.stop();n.disconnect()}};
  signal.addEventListener('abort',cancel,{once:true});
  try{
   for(let i=0;i<3;i++){
    const n=ac.createBufferSource();n.buffer=buf;n.connect(ac.destination);
    n.start(at+.7*i);nodes.push(n)
   }
   await new Promise(r=>setTimeout(r,2500));signal.throwIfAborted();
   const {blob,lead}=await mic.finish(at,2,signal);
   const view=new Int16Array(await blob.arrayBuffer(),44);
   return estimate(Float32Array.from(view,x=>x/32768),lead)
  }finally{signal.removeEventListener('abort',cancel);cancel()}
 }
 return {decode,analyze,calibrate,pulse,estimate}
})();
if(typeof module!=='undefined')module.exports=TakeTools;
