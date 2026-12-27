// No browser, microphone, recordings or models are needed.
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {detector,fps,stable}=require('../ui/live-pitch.js');
const {hold}=require('../ui/compare.js');

function sample(sr,seconds,make){
 const count=Math.round(sr/fps),read=detector(sr),curve=[];
 for(let j=0;j<=seconds*fps;j++){
  const result=read(Float32Array.from({length:count},(_,i)=>make((i+count*j)/sr)));
  if(result)curve.push(result.midi)
 }
 return curve
}
test('pitch detector tracks harmonics across input rates and octaves',()=>{
 for(const sr of [16000,44100,48000,96000])for(let m=31;m<=89;m++){
  const f=440*2**((m-69)/12);
  const curve=sample(sr,.05,t=>{
   const a=2*Math.PI*f*t;
   return .2*(Math.sin(a)+.5*Math.sin(2*a)+.25*Math.sin(3*a))
  });
  for(const p of curve)assert.ok(Math.abs(m-p)<.08,'input '+sr+' Hz, target '+m+' got '+p)
 }
});
test('noise, DC and silence are unvoiced',()=>{
 let seed=1;
 const random=()=>((seed=seed*16807%2147483647)/2147483647-.5);
 for(const signal of [()=>0,()=>.25,random,t=>.001*Math.sin(t*440*2*Math.PI)])
  assert.ok(sample(48000,.5,signal).every(p=>!p))
});
test('a brief octave spike does not extend the stable range',()=>{
 const a=Array(fps/2).fill(61.92);
 assert.equal(stable(a.slice(1)),null);
 assert.equal(stable([...a,74]),62);
 assert.equal(stable([...a,0,0,0,0]),null);
 assert.equal(stable(a.map((_,i)=>60+i*.25)),null)
});
test('a modulated test tone can be analysed using the live frame rate',()=>{
 const curve=sample(44100,2,t=>.2*Math.sin(2*Math.PI*440*t+1.8*Math.sin(2*Math.PI*5*t)));
 const result=hold(curve,[],69,fps);
 assert.ok(result.duration>1.8);
 assert.ok(Math.abs(result.center-69)<.05);
 assert.ok(Math.abs(result.vibratoHz-5)<.2);
 assert.ok(result.vibratoDepth>20&&result.vibratoDepth<50)
});
