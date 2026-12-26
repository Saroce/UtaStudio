'use strict';
// One shared stereo bus. Only the mixer needs the on-demand quad stream.
const Sound=(()=>{
 let ctx,bus,effect,loading,outputs=[],sources=new Map(),key=0,target=0,epoch=0;
 function resume(){if(ctx?.state==='suspended')ctx.resume().catch(()=>toast('请点击播放以启用声音'))}
 function context(){
  if(!ctx){
   ctx=new AudioContext({latencyHint:'interactive'});
   bus=ctx.createGain();bus.connect(ctx.destination)
  }
  resume();return ctx
 }
 function release(){
  epoch++;key=target=0;
  for(const nodes of sources.values())for(const n of nodes)n.disconnect();
  sources.clear();outputs=[];
  if(bus){bus.disconnect();bus.connect(ctx.destination)}
  if(effect){effect.disconnect();effect.stop()}
  document.body.classList.remove('mixing')
 }
 function route(player,name,force=false){
  if(name!=='mixer'&&!force&&!key)return;
  context();
  if(sources.has(player))return;
  const src=ctx.createMediaElementSource(player),nodes=[src];
  sources.set(player,nodes);
  if(name!=='mixer'){src.connect(bus);return}
  const split=ctx.createChannelSplitter(4);
  nodes.push(split);src.connect(split);
  outputs=['voiceGain','musicGain'].map((id,i)=>{
   const merge=ctx.createChannelMerger(2),gain=ctx.createGain();
   nodes.push(merge,gain);
   split.connect(merge,2*i,0);split.connect(merge,2*i+1,1);
   gain.gain.value=+$(id).value/100;
   merge.connect(gain);gain.connect(bus);return gain
  })
 }
 function mix(v,b){
  if(v!==undefined){$('voiceGain').value=v;$('musicGain').value=b}
  ;['voiceGain','musicGain'].forEach((id,i)=>{
   const el=$(id);
   el.nextElementSibling.textContent=el.value+'%';
   if(outputs[i])outputs[i].gain.setTargetAtTime(+el.value/100,ctx.currentTime,.008)
  })
 }
 function controls(){
  $('lower').disabled=target<=-12;$('higher').disabled=target>=12;
  const label=target?(target>0?'+':'−')+Math.abs(target):'原调';
  $('keyValue').textContent=target===key?label:'…';
  $('keyValue').title=target?label+' 个半音 · 点击恢复原调':'原调 · 每次调整一个半音';
  $('keyValue').classList.toggle('changed',!!target)
 }
 function load(){controls();mix(20,100)}
 async function processor(){
  if(effect)return effect;
  if(!loading){
   SignalsmithStretch.moduleUrl='/SignalsmithStretch.js';
   loading=SignalsmithStretch(context()).then(async node=>{
    await node.configure({blockMs:80,intervalMs:20,splitComputation:true});
    node.onprocessorerror=()=>{effect=null;loading=null;shift(0);toast('变调中断，已恢复原调')};
    return node
   })
  }
  let timer;
  try{return await Promise.race([loading,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),5000)})])}
  finally{clearTimeout(timer)}
 }
 async function shift(n){
  const ticket=++epoch;
  target=clamp(n,-12,12);controls();
  try{
   if(target){
    const node=await processor();
    if(ticket!==epoch)return;
    effect=node;route(audio,track,true);
    effect.schedule({active:true,semitones:target});
    if(!key){bus.disconnect();bus.connect(effect);effect.connect(ctx.destination)}
   }else if(bus){
    bus.disconnect();bus.connect(ctx.destination);
    if(effect){effect.disconnect();effect.stop()}
   }
   key=target
  }catch(e){
   if(ticket!==epoch)return;
   console.error(e);loading=null;target=key;
   toast('无法启用升降调，请重新启动 UtaStudio 并使用新版 Chrome 或 Edge。')
  }
  controls();updateRangeLabel();draw();renderList();Melody.refresh();paint()
 }
 // A short decaying harmonic tone, independent of the song's pitch shifter.
 function reference(midi){
  const ac=context(),t=ac.currentTime,f=440*2**((midi-69)/12);
  for(const [harmonic,level] of [[1,.22],[2,.072],[3,.035],[4,.015]]){
   const o=ac.createOscillator(),g=ac.createGain();
   o.frequency.value=f*harmonic;
   g.gain.setValueAtTime(0,t);
   g.gain.linearRampToValueAtTime(level*+$('vol').value,t+.007);
   g.gain.exponentialRampToValueAtTime(.00001,t+1.6/Math.sqrt(harmonic));
   o.connect(g);g.connect(ac.destination);o.start(t);o.stop(t+1.65);
   o.onended=()=>{o.disconnect();g.disconnect()}
  }
 }
 function setup(){
  $('lower').onclick=()=>shift(target-1);$('higher').onclick=()=>shift(target+1);
  $('keyValue').onclick=()=>shift(0);
  $('voiceGain').oninput=$('musicGain').oninput=()=>mix();
  $('mixEven').onclick=()=>mix(100,100);$('mixGuide').onclick=()=>mix(20,100)
 }
 return {get key(){return key},get target(){return target},setup,load,route,release,resume,reference,shift,mix,context}
})();
