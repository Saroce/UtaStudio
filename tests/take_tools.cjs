'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
global.Capture=require('../ui/capture.js');
global.TakeCompare=require('../ui/compare.js');
const tools=require('../ui/take-tools.js'),report=require('../ui/report.js');
test('three loopback pulses measure a repeatable round trip and reject silence',()=>{
 const samples=new Float32Array(45000),lead=.35;
 assert.equal(tools.estimate(samples,lead),null);
 for(let i=0;i<3;i++)samples.set(tools.pulse(),Math.round(16000*(lead+i*.7+.18)));
 assert.equal(tools.estimate(samples,lead),180);
 samples.fill(0,0,32000);
 assert.equal(tools.estimate(samples,lead),null)
});
test('long take keeps all frames exactly once across 60 second seams',async t=>{
 const n=16000*125+1;
 const raw=Capture.wav(Float32Array.from({length:n},(_,i)=>Math.floor(i/160)/32767));
 const parts=[];
 t.mock.method(global,'fetch',async(_,{body,headers})=>{
  assert.equal(headers['X-More-Parts'],parts.length<3?'1':'0');
  const data=new Int16Array(await body.arrayBuffer(),44),curve=[];
  for(let i=0;i<data.length;i+=160)curve.push(data[i]);
  return {ok:true,json:async()=>({curve,flags:curve.map(()=>0),engine:'test'})}
 });
 const out=await tools.analyze(raw,new AbortController().signal,(i,n)=>parts.push([i,n]));
 assert.deepEqual(parts,[[1,3],[2,3],[3,3]]);
 assert.deepEqual(out.curve,Array.from({length:12501},(_,i)=>i));
 assert.equal(out.flags.length,out.curve.length)
});
test('an imported excerpt may cover only part of the first and last sung lines',()=>{
 const rows=Array.from({length:5},(_,i)=>({a:i,b:i+1}));
 const song={curve:Array(500).fill(69)};
 const take={a:0,b:5,lead:-1.3,result:{curve:Array(240).fill(71)}};
 const summary=report.summary(TakeCompare.series(song,take),rows);
 assert.deepEqual(summary.map(p=>[p.i,p.partial]),[[1,true],[2,false],[3,true]]);
 assert.deepEqual(report.latest([{id:1,summary}],rows).map(p=>p.i),[2])
});
test('only comparable, complete and current lyric matches update the practice list',()=>{
 const rows=[{a:0,b:2},{a:2,b:4}];
 const model=Array(400).fill(69),flags=Array(400).fill(0);
 const data=TakeCompare.series({curve:model,flags},{a:0,b:4,result:{curve:model.map((v,i)=>i<200?v+1:v),flags}});
 const first={id:100,summary:report.summary(data,rows)};
 assert.deepEqual(report.latest([first],rows).map(p=>p.i),[0]);
 const newer={id:200,summary:[{...first.summary[0],hard:false,partial:true}]};
 assert.equal(report.latest([first,newer],rows).length,1);
 newer.summary[0].partial=false;
 assert.equal(report.latest([first,newer],rows).length,0);
 assert.equal(report.latest([first],[{a:.1,b:2}]).length,0)
});
