'use strict';
// One session per original song, shared by its analysis versions.
const Rehearsal=(()=>{
 let ready=false,dirty=false;
 const key=()=> 'uta-resume-'+(d.songId||d.id);
 function read(){
  try{
   const v=JSON.parse(localStorage.getItem(key()));
   if(v && v.duration===d.duration && Number.isFinite(v.time))return v
  }catch{}
  return null
 }
 function save(){
  if(!ready||!audio||!d||Recording.active)return;
  const state={
   time:pos(),duration:d.duration,track,rate:+speed.value,key:Sound.key,
   voice:+$('voiceGain').value,music:+$('musicGain').value,
   practice:document.body.classList.contains('practicing'),
   settings:Practice.snapshot(),region,loop
  };
  Object.assign(state,Practice.beforeDrill()||{});
  try{localStorage.setItem(key(),JSON.stringify(state));dirty=false}catch{}
 }
 function leave(){
  $('continuePractice').hidden=true;
  if(dirty)save();
  ready=false;dirty=false
 }
 // Keep two idle tabs from continually overwriting one another.
 function mark(){if(ready&&!Recording.active){dirty=true;$('continuePractice').hidden=true}}
 async function restore(keep,explicitPage){
  const state=read(),song=d;
  const time=keep?.time??state?.time??0;
  const activePage=document.body.classList.contains('practicing');
  speed.value=String(state?.rate||1);
  if(!speed.value)speed.value='1';
  if(state)Sound.mix(state.voice??20,state.music??100);
  const id=keep?.track||state?.track;
  chooseTrack(players[id]?id:'mix');
  if(state?.key)await Sound.shift(clamp(Math.round(+state.key||0),-12,12));
  if(d!==song)return;
  if(!keep&&state&&activePage===state.practice&&explicitPage==null){
   const r=state.region;
   if(!activePage&&r&&r.a>=0&&r.a<d.duration&&(!r.b||r.b>r.a&&r.b<=d.duration)){
    region={a:r.a,b:r.b};rangeUI()
   }
   if(!activePage&&state.loop&&!loop)toggleLoop()
  }
  jump(clamp(time,0,d.duration));
  if(state&&state.settings){
   const options={...state.settings};
   if(!activePage||!state.practice||keep||explicitPage!=null)delete options.mode;
   Practice.restore(options)
  }else Practice.restore({pre:0,post:0,gap:0,autoTrim:false});
  changeView();Practice.scrollToLine(false);
  ready=true;
  if(keep?.running)play();
  else if(time>.05&&time<d.duration-.05){
   const b=$('continuePractice');b.hidden=false;
   b.textContent='继续练习 · '+fmt(time,false);b.onclick=play
  }
 }
 function setup(){
  for(const ev of ['click','change','input','keydown','pointerup']){
   document.addEventListener(ev,e=>{
    if(e.target===$('continuePractice'))return;
    if(e.target.closest?.('#studio,#content')||ev==='keydown'&&!$('modal').open)mark()
   },true)
  }
  setInterval(()=>{if(dirty)save()},1500);
  window.addEventListener('pagehide',()=>{if(dirty)save()});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&dirty)save()})
 }
 return {restore,leave,mark,setup,save}
})();
