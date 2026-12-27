'use strict';
// Capture 25 ms chunks on the audio clock. Keep the periodicity search off
// both the audio thread and the UI thread. No input is sent to the speakers.
const LivePitch=(()=>{
 const fps=40,lowHz=48,highHz=1450;
 function detector(rate){
  const stride=Math.max(1,Math.floor(rate/12000)),hz=rate/stride;
  const half=Math.round(rate/fps),size=Math.floor(2*half/stride);
  const max=Math.ceil(hz/lowHz),min=Math.floor(hz/highHz),width=size-max-1;
  const input=new Float32Array(half*2),x=new Float32Array(size),corr=new Float32Array(max+2);
  let primed=false;
  // Normalized autocorrelation, with equal support for every period. Looking
  // for the earliest strong maximum avoids most subharmonics of a single tone.
  function sample(block){
   if(block.length!==half)throw Error('Invalid pitch window');
   input.copyWithin(0,half);input.set(block,half);
   if(!primed){primed=true;return null}
   let mean=0,peak=0;
   for(let i=0,k=0;i<size;i++){
    let s=0;
    for(let j=0;j<stride;j++){
     const v=input[k++];peak=Math.max(peak,Math.abs(v));s+=v
    }
    x[i]=s/stride;mean+=x[i]
   }
   mean/=size;
   let power=0;
   for(let i=0;i<size;i++){x[i]-=mean;power+=x[i]*x[i]}
   const rms=Math.sqrt(power/size),empty={midi:0,peak,rms};
   if(!(rms>.002))return empty;
   let energy=0;
   for(let i=0;i<width;i++)energy+=x[i]*x[i];
   let shifted=energy,best=0;
   for(let lag=1;lag<=max+1;lag++){
    shifted+=x[width+lag-1]**2-x[lag-1]**2;
    if(lag<min-1)continue;
    let dot=0;
    for(let i=0;i<width;i++)dot+=x[i]*x[i+lag];
    corr[lag]=2*dot/(energy+shifted+1e-12);
    if(lag>min&&corr[lag-1]>=corr[lag-2]&&corr[lag-1]>corr[lag])
     best=Math.max(best,interpolatedPeak(lag-1))
   }
   if(best<.76)return empty;
   for(let i=min;i<=max;i++){
    const l=corr[i-1],m=corr[i],r=corr[i+1];
    if(m<l||m<=r||interpolatedPeak(i)<Math.max(best*.94,.76))continue;
    const lag=i+.5*(l-r)/(l+r-2*m),freq=hz/lag;
    if(freq<lowHz||freq>highHz)return empty;
    return {midi:69+12*Math.log2(freq/440),peak,rms}
   }
   return empty
  }
  function interpolatedPeak(i){
   const l=corr[i-1],m=corr[i],r=corr[i+1];
   return m-(r-l)**2/(8*(l+r-2*m))
  }
  return sample
 }
 // Confirm extremes only after half a second near a single stable pitch.
 // Brief pitch-tracking spikes and glissandi should not set range records.
 function stable(curve){
  const n=fps/2;
  if(curve.length<n)return null;
  const window=curve.slice(-n).filter(v=>v>0).sort((a,b)=>a-b);
  if(window.length<n*.9)return null;
  const middle=window[window.length>>1];
  if(window.filter(x=>Math.abs(x-middle)<=.65).length<n*.85)return null;
  return Math.round(middle)
 }
 return {fps,detector,stable}
})();
if(typeof module!=='undefined')module.exports=LivePitch;
if(typeof AudioWorkletProcessor!=='undefined'){
 class PitchInput extends AudioWorkletProcessor{
  constructor(){
   super();this.block=new Float32Array(Math.round(sampleRate/LivePitch.fps));this.index=0;
   this.port.onmessage=()=>{this.done=true}
  }
  process(inputs){
   if(this.done)return false;
   const input=inputs[0][0];
   if(!input)return true;
   for(let i=0;i<input.length;i++){
    this.block[this.index++]=input[i];
    if(this.index===this.block.length){
     const block=this.block;
     this.block=new Float32Array(block.length);this.index=0;
     this.port.postMessage({time:(currentFrame+i+1-block.length)/sampleRate,block},[block.buffer])
    }
   }
   return true
  }
 }
 registerProcessor('uta-pitch-input',PitchInput)
}else if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope){
 let detect;
 self.onmessage=({data})=>{
  if(data.rate){detect=LivePitch.detector(data.rate);return}
  const result=detect(data.block);
  if(result)self.postMessage({...result,time:data.time})
 }
}
