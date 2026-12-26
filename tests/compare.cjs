// Run with node --test tests/compare.cjs. No browser, microphone or models.
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {series}=require('../ui/compare.js');
function sample(n,value=69){
 return {curve:Array(n).fill(value),flags:Array(n).fill(0)}
}
function take(voice=69){
 return {a:1,b:3,key:0,rate:1,lead:.5,result:sample(300,voice)}
}
test('slowed song, transposition and delayed microphone use separate clocks',()=>{
 const song=sample(300,0),t=take(0);
 t.rate=.8;t.key=-2;t.result=sample(400,0);
 song.curve.fill(69,140,220);
 t.result.curve.fill(67,115,215);
 const late=series(song,t,0,0);
 assert.equal(late.duration,2.5);assert.equal(late.onset,.15);assert.equal(late.tail,.15);
 const fixed=series(song,t,.15,0);
 assert.equal(fixed.onset,0);assert.equal(fixed.tail,0);
 assert.equal(fixed.deviation,0);assert.equal(fixed.peak,67);
 assert.equal(fixed.scatter,0);assert.equal(fixed.spans.length,0)
});
test('low octave mode moves the comparison, not the reported microphone note',()=>{
 const s=sample(300),t=take(57);
 assert.equal(series(s,t,0,0).deviation,1200);
 const result=series(s,t,0,12);
 assert.equal(result.deviation,0);assert.equal(result.peak,57);
 assert.equal(result.spans.length,0)
});
test('reliable passages, opposite directions and very short pitch events',()=>{
 const s=sample(300),t=take();
 t.result.curve.fill(70,70,110);t.result.curve.fill(68,110,150);
 t.result.curve.fill(71,170,178);t.result.curve.fill(71,190,225);
 t.result.flags.fill(1,190,225);
 const out=series(s,t,0,0);
 assert.deepEqual(out.spans.map(v=>v.diff),[100,-100]);
 assert.ok(out.matched<1.65);
 assert.equal(out.peak,71)
});
test('silence and missing reference never produce an accuracy score',()=>{
 for(const [song,t] of [[sample(300,0),take()],[sample(300),take(0)],[sample(300),{...take(),result:null}]]){
  const data=series(song,t,0,0);
  assert.equal(data.deviation,null);assert.equal(data.onset,null);assert.equal(data.scatter,null);
  assert.deepEqual(data.spans,[])
 }
});
test('held note fluctuation is reported separately from pitch offset',()=>{
 const t=take();
 t.result.curve=t.result.curve.map((x,i)=>x+(i%2?.1:-.1));
 const data=series(sample(300),t,0,0);
 assert.equal(data.scatter,10);assert.equal(data.deviation,10);assert.equal(data.spans.length,0)
});
