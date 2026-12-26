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
 function wav(samples){
  const data=new ArrayBuffer(44+2*samples.length),v=new DataView(data);
  const text=(i,s)=>{for(const c of s)v.setUint8(i++,c.charCodeAt(0))};
  const int=(i,x)=>v.setUint32(i,x,true),short=(i,x)=>v.setInt16(i,x,true);
  text(0,'RIFF');int(4,data.byteLength-8);text(8,'WAVEfmt ');int(16,16);
  short(20,1);short(22,1);int(24,rate);int(28,rate*2);short(32,2);short(34,16);
  text(36,'data');int(40,data.byteLength-44);
  samples.forEach((x,i)=>short(44+i*2,Math.round(clamp(x,-1,1)*32767)));
  return new Blob([data],{type:'audio/wav'})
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
    chunks.push(data);
    let peak=0;
    for(const part of data.parts)for(const x of part)peak=Math.max(peak,Math.abs(x));
    onLevel(peak)
   };
   src.connect(node);node.connect(ac.destination)
  }
  async function finish(anchor,seconds){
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
   if(duration<.08||duration>125)throw Error('没有录到足够的声音，请重试。');
   const offline=new OfflineAudioContext(1,Math.ceil(rate*duration),rate);
   const buffer=offline.createBuffer(1,Math.ceil(ac.sampleRate*duration),ac.sampleRate);
   const dst=buffer.getChannelData(0);
   for(const chunk of chunks){
    let i=chunk.start-Math.round(start*ac.sampleRate);
    for(const part of chunk.parts){
     const a=Math.max(0,-i),b=Math.min(part.length,dst.length-i);
     if(b>a)dst.set(part.subarray(a,b),i+a);
     i+=part.length
    }
   }
   chunks.length=0;
   const sound=offline.createBufferSource();sound.buffer=buffer;sound.connect(offline.destination);sound.start();
   const rendered=await offline.startRendering();
   return {blob:wav(rendered.getChannelData(0)),lead:anchor-start}
  }
  return {begin,finish,release}
 }
 return {create}
})();
