// Run with node --test tests/compare.cjs. No browser, microphone or models.
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {series,hold,phrases}=require('../ui/compare.js');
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

function example(frames,reference,voice,delay=0){
 const song=sample(frames),t=take();
 song.curve=song.curve.map((_,i)=>reference(i));
 t.a=0;t.b=frames/100;t.result=sample(frames+100);
 t.result.curve=t.result.curve.map((_,i)=>voice(i-50));
 return series(song,t,delay)
}
test('separate timing from pitch and retain the unaligned curves',()=>{
 const steps=i=>i<0||i>=400?0:60+Math.floor(i/50)%2*4;
 const out=example(400,steps,i=>steps(i-20));
 assert.equal(out.timing,.2);assert.equal(out.onset,.2);assert.equal(out.tail,.2);
 assert.equal(out.rawDeviation,140);assert.equal(out.deviation,0);
 assert.equal(out.ref[54],64);assert.equal(out.voice[54],60);
 assert.equal(out.coverage,1);assert.deepEqual(out.spans,[]);
 const fixed=example(400,steps,i=>steps(i-20),.2);
 assert.equal(fixed.timing,0);assert.equal(fixed.rawDeviation,0);
 const early=example(400,steps,i=>steps(i+14)?steps(i+14)+.8:0);
 assert.equal(early.timing,-.14);assert.equal(early.deviation,80);
 assert.ok(early.spans.length>0)
});
test('do not award a perfect deviation for mostly missing audio',()=>{
 const out=example(500,()=>69,i=>i>=0&&i<25||i>=475&&i<500?69:0);
 assert.equal(out.coverage,.1);assert.equal(out.matched,.42);
 assert.equal(out.deviation,null);assert.deepEqual(out.missing,[{a:.25,b:4.75}]);
 assert.deepEqual(out.uncertain,[]);assert.equal(out.timing,null)
});
test('low-confidence tracking and truncation are not labelled missing',()=>{
 const t=take();
 t.result.flags.fill(1,100,125);t.result.curve.length=225;
 const out=series(sample(300),t);
 assert.deepEqual(out.missing,[]);assert.equal(out.coverage,.75);
 assert.deepEqual(out.uncertain,[{a:.5,b:.75},{a:1.75,b:2}]);
 const empty=series(sample(300),{...t,result:null});
 assert.equal(empty.coverage,null);assert.deepEqual(empty.uncertain,[]);
 assert.deepEqual(phrases(empty,[{a:1,b:3}]),[])
});
test('pre-roll and post-roll expose early attacks and held releases',()=>{
 const out=example(200,()=>69,i=>i>=-20&&i<220?69:0);
 assert.equal(out.onset,-.2);assert.equal(out.tail,.2);
 const clipped=example(200,()=>69,()=>69);
 assert.equal(clipped.onset,null);assert.equal(clipped.tail,null)
});
test('ambiguous repeated pulses do not produce a latency suggestion',()=>{
 const pulse=i=>Math.floor(i/20)%2===0?63:60;
 const out=example(400,pulse,pulse);
 assert.equal(out.timing,null);assert.equal(out.deviation,0)
});
test('brief fluctuations near the threshold keep a sustained error together',()=>{
 const out=example(120,()=>69,i=>69+(i%11?.6:.49));
 assert.equal(out.spans.length,1);assert.equal(out.spans[0].diff,59);
 const interrupted=example(120,()=>69,i=>i===60?0:69.6);
 assert.equal(interrupted.spans.length,2)
});
test('regular vibrato and a slow pitch drift of similar variance are distinct',()=>{
 for(const fps of [40,100]){
  const curve=Array.from({length:fps*2},(_,i)=>69+.45*Math.sin(2*Math.PI*5*i/fps));
  const steady=hold(curve,[],69,fps);
  assert.equal(steady.vibratoHz,5);assert.ok(Math.abs(steady.vibratoDepth-45)<=1);
  assert.equal(steady.drift,0);assert.equal(steady.offset,0);
  const slide=hold(curve.map((_,i)=>69+(i/fps-1)*.55),[],69,fps);
  assert.equal(slide.vibratoHz,null);assert.equal(slide.vibratoDepth,null);
  assert.ok(slide.drift>100);assert.ok(Math.abs(slide.scatter-steady.scatter)<2);
  const combined=hold(curve.map((v,i)=>v+.3+(i/fps-1)*.4),[],69,fps);
  assert.equal(combined.vibratoHz,5);assert.ok(Math.abs(combined.drift-80)<=2);
  assert.ok(Math.abs(combined.offset-30)<=1)
 }
});
test('longest reliable sustain excludes silence and flagged frames',()=>{
 assert.equal(hold(Array(39).fill(69)),null);
 assert.equal(hold(Array(40).fill(0)),null);
 const out=hold([...Array(50).fill(63),0,...Array(90).fill(65)],Array(61).fill(1));
 assert.equal(out.duration,.8);assert.equal(out.center,65);
 assert.equal(out.offset,null);assert.equal(out.vibratoHz,null)
});
test('phrase boundaries use song seconds while errors use take seconds',()=>{
 const t=take();t.rate=.5;t.key=-1;t.result=sample(500,68);
 t.result.curve.fill(69,250,350);t.result.curve.fill(0,350,450);
 const data=series(sample(300),t);
 const out=phrases(data,[{a:0,b:.8},{a:.8,b:2},{a:2,b:2.5},{a:2.5,b:3},{a:3,b:4}]);
 assert.deepEqual(out.map(x=>[x.i,x.a,x.b,x.partial]),[[1,1,2,true],[2,2,2.5,false],[3,2.5,3,false]]);
 assert.equal(out[0].deviation,0);assert.equal(out[1].deviation,100);
 assert.ok(out[1].spans[0].a>=2);assert.ok(out[1].spans[0].b<=3);
 assert.equal(out[2].deviation,null);assert.deepEqual(out[2].missing,[{a:3,b:4}])
});
test('a full-length 20 minute take can be partitioned by lyric',()=>{
 const n=120000,ref=i=>i<0||i>=n?0:60+Math.floor(i/50)*7%11;
 const data=example(n,ref,i=>ref(i-20));
 assert.equal(data.timing,.2);assert.equal(data.deviation,0);
 const rows=Array.from({length:600},(_,i)=>({a:i*2,b:i*2+2}));
 const parts=phrases(data,rows);
 assert.equal(parts.length,600);
 assert.ok(parts.every(p=>p.deviation===0&&p.coverage===1))
});
