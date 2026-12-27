'use strict';
// Both sides share the AudioContext clock. The worklet produces no monitor
// signal; only the microphone's mono input is transferred to the main thread.
if(typeof AudioWorkletProcessor!=='undefined'){
 class MicCapture extends AudioWorkletProcessor{
  constructor(){
   super();this.parts=[];this.done=false;
   this.port.onmessage=()=>{this.send();this.port.postMessage(null);this.done=true}
  }
  send(){
   if(!this.parts.length)return;
   this.port.postMessage({start:this.start,parts:this.parts});
   this.parts=[]
  }
  process(inputs){
   if(this.done)return false;
   const input=inputs[0][0];
   if(input){
    if(!this.parts.length)this.start=currentFrame;
    this.parts.push(input.slice());
    if(this.parts.length===16)this.send()
   }
   return true
  }
 }
 registerProcessor('uta-capture',MicCapture)
}
const Capture=(()=>{
 const rate=16000;
 let ready;
 function header(count){
  const data=new ArrayBuffer(44),v=new DataView(data);
  const text=(i,s)=>{for(const c of s)v.setUint8(i++,c.charCodeAt(0))};
  const int=(i,x)=>v.setUint32(i,x,true),short=(i,x)=>v.setInt16(i,x,true);
  text(0,'RIFF');int(4,36+2*count);text(8,'WAVEfmt ');int(16,16);
  short(20,1);short(22,1);int(24,rate);int(28,rate*2);short(32,2);short(34,16);
  text(36,'data');int(40,2*count);
  return data
 }
 function pcm(samples){
  const data=new Int16Array(samples.length);
  for(let i=0;i<samples.length;i++)data[i]=Math.round(Math.max(-1,Math.min(1,samples[i]))*32767);
  return data
 }
 function wav(samples){
  return new Blob([header(samples.length),pcm(samples)],{type:'audio/wav'})
 }
 function create(ac,onLevel,onLoss){
  let stream,src,node,closed=false,flush;
  const chunks=[];
  function release(){
   closed=true;
   stream?.getTracks().forEach(t=>t.stop());
   src?.disconnect();node?.disconnect();node?.port.close();
   flush?.()
  }
  async function begin(){
   if(!navigator.mediaDevices?.getUserMedia||!ac.audioWorklet)
    throw Error('浏览器无法录音，请用新版 Edge 或 Chrome 打开本机工作台。');
   ready??=ac.audioWorklet.addModule('/capture.js').catch(e=>{ready=null;throw e});
   await ready;
   if(closed)return;
   stream=await navigator.mediaDevices.getUserMedia({audio:{
    channelCount:1,echoCancellation:false,noiseSuppression:false,autoGainControl:false
   }});
   if(closed){release();return}
   stream.getAudioTracks()[0].onended=()=>{if(!closed)onLoss()};
   src=ac.createMediaStreamSource(stream);
   node=new AudioWorkletNode(ac,'uta-capture',{channelCount:1,channelCountMode:'explicit',outputChannelCount:[1]});
   node.port.onmessage=({data})=>{
    if(!data){flush?.();return}
    const samples=new Float32Array(data.parts.reduce((n,p)=>n+p.length,0));
    let peak=0,offset=0;
    for(const part of data.parts){
     samples.set(part,offset);offset+=part.length;
     for(const x of part)peak=Math.max(peak,Math.abs(x))
    }
    chunks.push({start:data.start,samples});
    onLevel(peak)
   };
   src.connect(node);node.connect(ac.destination)
  }
  async function finish(anchor,seconds,signal){
   const end=ac.currentTime;
   await new Promise(resolve=>{
    const timer=setTimeout(resolve,400);
    flush=()=>{clearTimeout(timer);resolve()};
    node.port.postMessage('flush')
   });
   release();
   if(!chunks.length)throw Error('未收到麦克风信号，请检查设备。');
   // Include a little pre/post-roll to permit manual latency corrections.
   const start=Math.max(chunks[0].start/ac.sampleRate,anchor-.55);
   const duration=Math.min(seconds+.65+anchor-start,end-start);
   if(duration<.08||duration>1202)throw Error('录制时长无效，请重试。');
   // Bound resampling memory on whole-song takes. Each block is placed
   // against the same AudioContext clock, including gaps in mic input.
   const total=Math.ceil(rate*duration),out=[header(total)];
   let index=0;
   for(let n=0;n<total;n+=rate*30){
    signal?.throwIfAborted();
    const count=Math.min(total-n,rate*30);
    const first=Math.round((start+n/rate)*ac.sampleRate);
    const offline=new OfflineAudioContext(1,count,rate);
    const buffer=offline.createBuffer(1,Math.ceil(ac.sampleRate*count/rate),ac.sampleRate);
    const dst=buffer.getChannelData(0);
    while(index<chunks.length){
     const {start:stamp,samples}=chunks[index],i=stamp-first;
     if(i>=dst.length)break;
     const a=Math.max(0,-i),b=Math.min(samples.length,dst.length-i);
     if(b>a)dst.set(samples.subarray(a,b),i+a);
     if(i+samples.length>dst.length)break;
     chunks[index++]=null
    }
    const sound=offline.createBufferSource();sound.buffer=buffer;sound.connect(offline.destination);sound.start();
    const rendered=await offline.startRendering();
    out.push(pcm(rendered.getChannelData(0)))
   }
   chunks.length=0;
   return {blob:new Blob(out,{type:'audio/wav'}),lead:anchor-start}
  }
  return {begin,finish,release,get stream(){return stream}}
 }
 return {create,wav,header}
})();
if(typeof module!=='undefined')module.exports=Capture;
