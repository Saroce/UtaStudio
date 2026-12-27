'use strict';
const $=id=>document.getElementById(id), all=q=>Array.from(document.querySelectorAll(q));
const icons={
 mixing:'M3 7h4m4 0h10M3 17h10m4 0h4M9 4v6m6 4v6',
 library:'M4 4v16M9 4v16M14 5l5 14',
 plus:'M12 4v16M4 12h16',
 save:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
 mix:'M3 10v4m4-9v14m5-17v20m5-15v10m4-7v4',
 mic:'M9 6a3 3 0 116 0v5a3 3 0 11-6 0ZM5 10v1a7 7 0 0014 0v-1m-7 8v3m-4 0h8',
 music:'M9 18V6l11-3v12M9 18a3 3 0 11-6 0 3 3 0 016 0M20 15a3 3 0 11-6 0 3 3 0 016 0',
 back:'M4 5v14m15-13L9 12l10 6Z',
 next:'M20 5v14M5 6l10 6-10 6Z',
 play:'M7 4l13 8-13 8Z',
 pause:'M6 5h4v14H6zm8 0h4v14h-4Z',
 loop:'M17 2l4 4-4 4m4-4H7a4 4 0 00-4 4v2m4 10-4-4 4-4m-4 4h14a4 4 0 004-4v-2',
 sound:'M3 9v6h4l5 4V5L7 9ZM16 8a6 6 0 010 8m3-11a10 10 0 010 14',
 close:'M5 5l14 14M5 19L19 5',
 tasks:'M9 6h12M9 12h12M9 18h12M3 5.5 4.5 7 7 4M3 11.5 4.5 13 7 10M3 18h3',
 keyboard:'M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2ZM6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M8 15.5h8',
 clock:'M21 12a9 9 0 11-18 0 9 9 0 0118 0M12 7v5l3 2',
 key:'M10 3 6 21M18 3l-4 18M4 9h17M3 15h17',
 pitch:'M2 12h4l3-9 5 18 3-12 2 3h3',
 steps:'M3 20h6v-6h6V8h6M4 9l6-6M4 3h6v6',
 record:'M21 12a9 9 0 11-18 0 9 9 0 0118 0M15.5 12a3.5 3.5 0 11-7 0 3.5 3.5 0 017 0',
 upload:'M12 15V3m-5 5 5-5 5 5M4 15v5h16v-5',
 bookmark:'M6 3h12a1 1 0 011 1v17l-7-4-7 4V4a1 1 0 011-1Z',
 review:'M13 21H5V3h14v9M9 8h6m-6 4h3m2 5 3 3 5-6',
 lyrics:'M3 5h13M3 11h9M3 17h6m10-1V8l3 1m-3 7a3 3 0 11-6 0 3 3 0 016 0',
 settings:'M3 6h3m4 0h11M3 12h11m4 0h3M3 18h3m4 0h11M10 6a2 2 0 11-4 0 2 2 0 014 0M18 12a2 2 0 11-4 0 2 2 0 014 0M10 18a2 2 0 11-4 0 2 2 0 014 0',
 edit:'M12 4H4v16h16v-8m-10-2 7-7a2.8 2.8 0 014 4l-7 7-5 1Z',
 focus:'M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M16 12a4 4 0 11-8 0 4 4 0 018 0',
 start:'M3 5v14M20 6l-7 6 7 6ZM12 6l-7 6 7 6Z',
 end:'M21 5v14M4 6l7 6-7 6ZM12 6l7 6-7 6Z',
 muted:'M3 9v6h4l5 4V5L7 9ZM16 10l5 5m0-5-5 5'
};
function icon(n){return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="'+(['play','pause','back','next'].includes(n)?'currentColor':'none')+'" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[n]+'"/></svg>'}
all('[data-icon]').forEach(b=>b.insertAdjacentHTML('afterbegin',icon(b.dataset.icon)));
const fmt=(s,full=true)=>{let v=Math.round(Math.max(0,s)*100);return String(Math.floor(v/6000)).padStart(2,'0')+':'+String(Math.floor(v/100)%60).padStart(2,'0')+(full?'.'+String(v%100).padStart(2,'0'):'')};
const pitchName=v=>v?'C C♯ D D♯ E F F♯ G G♯ A A♯ B'.split(' ')[Math.round(v)%12]+(Math.floor(Math.round(v)/12)-1):'—';
const note=v=>v?pitchName(v+Sound.key):'—';
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const get=async url=>{const r=await fetch(url);if(!r.ok)throw Error('无法加载本地数据');return r.json()};
let pollTimer;
let audio=null,d=null,track='mix',players={},tab='auto',saved=[],region=null,loop=false,view=0,span=8,lo=48,hi=84,drag=null,previous=-1,tipTimer,busy=false,lastId='',w,h,base,loaded=0;
const pos=()=>audio?.currentTime||0;
function toast(s){$('toast').textContent=s;$('toast').hidden=false;clearTimeout(tipTimer);tipTimer=setTimeout(()=>$('toast').hidden=true,3300)}
function notice(s=''){$('notice').hidden=!s;$('notice').textContent=s}
function modal(title,body){$('content').onchange=null;$('modal').classList.remove('catalog','tasks');$('dialogTitle').textContent=title;$('content').innerHTML=body;if(!$('modal').open)$('modal').showModal()}
$('close').onclick=()=>$('modal').close();
$('modal').onclick=e=>{if(e.target===$('modal')&&e.offsetX<0)$('modal').close()};
function loadSaved(){try{return JSON.parse(localStorage.getItem('clips-'+d.id)||'[]')}catch{return []}}
function save(){try{localStorage.setItem('clips-'+d.id,JSON.stringify(saved))}catch{toast('浏览器未允许保存')}}
function releasePlayers(){
 VoiceStudio.close();Recording.close();Practice.stopDrill();Rehearsal.leave();
 Practice.reset();Sound.release();
 $('songCover').hidden=true;$('songCover').replaceChildren();
 $('songCover').parentElement.style.removeProperty('--cover');
 const old=Object.values(players);
 players={};audio=null;
 for(const a of old){a.onplay=a.onpause=a.onended=a.onerror=a.ontimeupdate=null;a.pause();a.removeAttribute('src');a.load()}
}
function loadCover(host,id,thumbnail=false){
 const image=new Image();
 image.alt='';image.decoding='async';
 if(thumbnail)image.loading='lazy';
 image.onload=()=>{
  if(image.parentElement!==host)return;
  if(!thumbnail)host.parentElement.style.setProperty('--cover','url("'+image.src+'")');
  host.replaceChildren(image);host.hidden=false
 };
 image.onerror=()=>image.remove();
 host.append(image);
 image.src='/music/'+id+'/cover'
}
$('songCover').onclick=()=>{
 modal('歌曲封面','');
 const image=$('songCover').firstElementChild.cloneNode();
 image.alt=$('title').textContent+' 封面';image.className='coverPreview';
 $('content').append(image)
};
function emptyStudio(){
 ++loaded;releasePlayers();d=null;region=null;drag=null;loop=false;previous=-1;
 $('studio').hidden=true;$('empty').hidden=false;
 document.body.classList.remove('practicing');
 document.title='UtaStudio';
 localStorage.removeItem('vs-last')
}
async function openSong(id,practice=null,keepPosition=false){
 const serial=++loaded;
 const path='/music/'+id+'/';
 const [song,lyrics]=await Promise.all([get(path+'data.json'),get('/lyrics/'+id)]);
 if(serial!==loaded)return;
 const resume=keepPosition&&audio?{time:pos(),running:!audio.paused,track}:null;
 releasePlayers();
 d=song;Sound.load();d.other??=[];base=path;players={};track='mix';view=0;region=null;loop=false;drag=null;tab='auto';saved=loadSaved();
 $('title').textContent=d.name.replace(/\.[^.]+$/,'');document.title=$('title').textContent+' · UtaStudio';
 $('title').title=$('title').textContent;
 $('duration').textContent=fmt(d.duration,false);
 $('songLength').innerHTML=icon('clock')+fmt(d.duration,false);
 loadCover($('songCover'),id);
 document.body.classList.toggle('noPitch',!d.hasPitch);
 $('model').textContent=d.hasPitch?d.model+'　 /　 RMVPE + Praat　 /　 '+d.pitchDevice+'　 ·　 '+d.seconds+' s':d.hasStems?d.model+' · 已分离人声与伴奏':'原曲播放';
 $('analysisPage').querySelector('span').textContent=d.hasPitch?'音高分析':'原曲播放';
 $('noPitch').hidden=d.hasPitch;
 $('noPitch').querySelector('h2').textContent=d.hasStems?'已保存分轨':'用原曲练习';
 $('noPitch').querySelector('p').textContent=d.hasStems?'可切换音轨回听，或用已保存的人声分析音高。':'可标记 A、B 反复回听，或添加歌词逐句练习。';
 $('export').hidden=!d.hasPitch&&!d.hasStems&&!lyrics.rows.length;
 if(!d.hasPitch)tab='saved';
 $('studio').hidden=false;$('empty').hidden=true;
 all('[data-track]').forEach(b=>{
  let key=b.dataset.track;b.hidden=!d.hasStems&&key!=='mix';
  if(b.hidden)return;
  let player=new Audio();players[key]=player;player.preload=key==='mix'?'auto':'none';
  player.onplay=player.onpause=()=>{if(player===audio)playIcon()};
  player.ontimeupdate=()=>{if(Recording.active)return;if(player===audio&&!player.paused){Rehearsal.mark();if(document.hidden&&Practice.active)Practice.finish()}};
  player.onended=()=>{if(Recording.active)return;if(player===audio&&Practice.finish())return;if(player===audio&&loop){jump(region?.a||0);play()}};
  player.onerror=()=>{
   if(players[key]!==player||!player.getAttribute('src'))return;
   if(key==='mixer'&&track==='mixer'){chooseTrack('mix');toast('此浏览器无法读取混音，已切回原曲。')}
   else notice('音轨加载失败，请重新打开曲库。')
  };
  player.src=path+key+'.wav';
 });
 audio=players.mix;chooseTrack('mix');$('repeat').classList.remove('on');
 let low=120,high=0;
 for(const a of [d.curve,d.other])for(let n of a)if(n){low=Math.min(low,n);high=Math.max(high,n)}
 lo=high?Math.floor(low)-2:48;hi=high?Math.ceil(high)+2:81;
 if(hi-lo<14){hi+=Math.ceil((14-(hi-lo))/2);lo=hi-14}
 updateRangeLabel();
 localStorage.setItem('vs-last',id);changeView();rangeUI();renderList();previous=-1;Practice.load(lyrics,practice);paint();
 await Rehearsal.restore(resume,practice)
}
function updateRangeLabel(){
 const good=d.notes.filter(n=>!n[4]&&n[1]-n[0]>=12).map(n=>n[2]).sort((a,b)=>a-b);
 $('stat').innerHTML=good.length?'较稳定音域 <strong>'+note(good[0])+' – '+note(good.at(-1))+'</strong>':'未找到足够稳定的音符';
 $('stat').title='持续至少 0.12 秒且两种算法基本一致的音符范围。短音和八度候选请查看曲线。';
}
function playIcon(){$('play').innerHTML=icon(audio.paused?'play':'pause');$('play').ariaLabel=audio.paused?'播放':'暂停';Practice.icons()}
const speed=$('speed');
for(let i=2;i<=20;i++){
 const rate=i/10;
 speed.add(new Option(rate.toFixed(1)+'×',String(rate),i===10,i===10))
}
function changeSpeed(step){
 speed.selectedIndex=clamp(speed.selectedIndex+step,0,speed.options.length-1);
 settings()
}
function settings(){audio.volume=+$('vol').value;audio.playbackRate=+speed.value;audio.preservesPitch=true}
function chooseTrack(key){
 const t=pos(),run=audio&&!audio.paused;
 if(!players[key])return;
 try{Sound.route(players[key],key)}catch{toast('无法连接音频设备，请尝试使用新版 Chrome 或 Edge。');return}
 if(audio!==players[key]){audio.pause();audio=players[key];audio.preload='auto';audio.currentTime=t}
 $('mixDesk').hidden=key!=='mixer';document.body.classList.toggle('mixing',key==='mixer');
 track=key;settings();all('[data-track]').forEach(b=>{
  b.classList.toggle('on',b.dataset.track===key);
  b.setAttribute('aria-pressed',b.dataset.track===key)
 });
 playIcon();if(run)play()
}
all('[data-track]').forEach(b=>b.onclick=()=>chooseTrack(b.dataset.track));
speed.onchange=settings;
$('vol').oninput=()=>{
 settings();
 $('mute').innerHTML=icon(+$('vol').value?'sound':'muted');
 $('vol').style.setProperty('--level',$('vol').value*100+'%')
};
let volume=.85;$('mute').onclick=()=>{if(+$('vol').value){volume=+$('vol').value;$('vol').value=0}else $('vol').value=volume;$('vol').oninput()};
function play(){if(!audio)return;Sound.resume();Practice.resume();if(loop&&region?.b&&(pos()<region.a||pos()>=region.b))jump(region.a);audio.play().catch(e=>{if(e.name!=='AbortError')toast('浏览器无法播放该音频。')})}
function toggle(){if(!audio)return;if(Practice.cancelWait())return;if(audio.paused)play();else audio.pause()}
$('play').onclick=toggle;
function jump(t){audio.currentTime=clamp(t,0,d.duration);paint()}
function moveTo(t){Practice.seek(t);if(region?.b&&(t<region.a||t>=region.b)){region=null;rangeUI();if(loop)toggleLoop()}jump(t)}
function seekEdge(end){
 if(!audio||drag)return;
 Practice.clear();if(end)audio.pause();
 if(loop&&(end||region?.b))toggleLoop();
 // Keep a pending A marker so End followed by B can select the outro.
 if(region?.b||(!end&&region)){
  region=null;
  all('.card.active').forEach(card=>card.classList.remove('active'));
  rangeUI()
 }
 jump(end&&Number.isFinite(audio.duration)?audio.duration:end?d.duration:0)
}
$('toStart').onclick=()=>seekEdge(false);
$('toEnd').onclick=()=>seekEdge(true);
$('back').onclick=()=>moveTo(pos()-3);$('next').onclick=()=>moveTo(pos()+3);
function toggleLoop(){loop=!loop;$('repeat').classList.toggle('on',loop);if(loop&&region?.b&&(pos()<region.a||pos()>=region.b))jump(region.a)}
$('repeat').onclick=toggleLoop;
function rangeUI(){
 $('range').textContent=region?fmt(region.a)+' → '+(region.b?fmt(region.b):'…'):'未选段';
 for(let id of ['bookmark','replay'])$(id).disabled=!region?.b;
 $('clear').disabled=!region;draw();drawWave()
}
function select(a,b,run=false){
 if(b-a<.08)return;
 region={a:Math.max(0,a),b:Math.min(d.duration,b)};
 if(span<d.duration)view=clamp(region.a-Math.max(.15,(span-(b-a))/2),0,d.duration-span);
 rangeUI();jump(region.a);if(run)play()
}
$('markA').onclick=()=>{region={a:pos()};rangeUI()};
$('markB').onclick=()=>{let a=region?.a??0;if(pos()-a<.08)return toast('请在起点后设置终点');select(a,pos())};
$('clear').onclick=()=>{region=null;rangeUI();if(loop)toggleLoop()};
$('replay').onclick=()=>{jump(region.a);play()};
$('bookmark').onclick=()=>{
 if(!region?.b)return;
 if(!saved.some(p=>Math.abs(p.a-region.a)<.01&&Math.abs(p.b-region.b)<.01)){saved.push({...region});save()}
 tab='saved';renderList();toast('已收藏在当前浏览器')
};
function canvas(el){const scale=devicePixelRatio||1;let x=el.clientWidth,y=el.clientHeight;
 if(el.width!==Math.round(x*scale)||el.height!==Math.round(y*scale)){el.width=x*scale;el.height=y*scale}
 const ctx=el.getContext('2d');ctx.setTransform(scale,0,0,scale,0,0);ctx.clearRect(0,0,x,y);return ctx}
const X=t=>38+(t-view)/span*(w-56), Y=v=>8+(hi-v)/(hi-lo)*(h-36);
function draw(){
 if(!d||!d.hasPitch)return;const el=$('pitch'),g=canvas(el);w=el.clientWidth;h=el.clientHeight;
 g.font='12px Consolas';g.textAlign='right';g.textBaseline='middle';
 let prev=1e6;
 for(let j=lo;j<=hi;j++){
   const label=!note(j).includes('♯')&&prev-Y(j)>12;
   g.fillStyle=(j+Sound.key)%12===0?'#384650':label?'#2b333d':'#222931';g.fillRect(38,Y(j),w-56,1);
   if(label){g.fillStyle=(j+Sound.key)%12===0?'#cfd9e5':'#92a1b4';g.fillText(note(j),31,Y(j));prev=Y(j)}
 }
 let grid=[.5,1,2,5,10,15,30,60,120,300,600].find(n=>n>=(span*64)/(w-56))||600;
 g.textAlign='center';
 for(let j=Math.ceil(view/grid)*grid;j<=view+span+.0001;j+=grid){
   g.fillStyle='#303640';g.fillRect(X(j),8,1,h-36);g.fillStyle='#929ead';g.fillText(fmt(j,grid<1),X(j),h-11)
 }
 g.save();g.beginPath();g.rect(38,3,w-56,h-27);g.clip();
 if(region){let a=X(region.a),b=X(region.b||region.a);g.fillStyle='#73ebba15';g.fillRect(a,4,b-a,h-28);g.fillStyle='#79d7b9';for(const x of [a,b])g.fillRect(x,5,1.3,h-29)}
 for(const arr of [d.curve,d.other]){
   let alt=arr===d.other;
   g.lineWidth=alt?2:span>45?1.5:3;g.lineCap='round';
   for(let k=Math.floor(view*100);k<Math.min(arr.length,(view+span)*100);k++){
     let v=arr[k];if(!v||alt&&k%4>=2)continue;
     let next=arr[k+1];g.strokeStyle=alt?'#ffb058':d.flags[k]?'#ffc177':'#91f2c6';g.beginPath();g.moveTo(X(k/100),Y(v));
     g.lineTo(X((k+1)/100),Y(next&&Math.abs(next-v)<2?next:v));g.stroke()
   }
 }
 g.restore();$('head').style.left=X(pos())+'px'
}
let waveCache;
function waveLayers(width,height,scale){
 if(waveCache?.wave===d.wave&&waveCache.width===width&&waveCache.height===height&&waveCache.scale===scale)return waveCache;
 const [idle,played]=['#556071','#78e9be'].map(color=>{
  const layer=document.createElement('canvas');
  layer.width=Math.round(width*scale);layer.height=Math.round(height*scale);
  const g=layer.getContext('2d'),mid=height/2;
  g.scale(scale,scale);g.fillStyle=color;
  g.beginPath();
  for(let x=0;x<width;x+=4){
   const v=Math.max(1,(d.wave[Math.floor(x/width*d.wave.length)]/100)**.85*(mid-3));
   g.roundRect(x,mid-v,2.5,v*2,1.25)
  }
  g.fill();
  return layer
 });
 return waveCache={idle,played,width,height,scale,wave:d.wave}
}
function drawWave(){
 if(!d)return;const el=$('wave'),g=canvas(el),width=el.clientWidth,H=el.clientHeight;
 if(!width||!H)return;
 const f=t=>width*t/d.duration;
 g.fillStyle='#ffffff0e';if(d.hasPitch&&!document.body.classList.contains('practicing'))g.fillRect(f(view),0,f(span),H);
 if(region){g.fillStyle='#76eab333';g.fillRect(f(region.a),0,f((region.b||region.a)-region.a),H)}
 const scale=devicePixelRatio||1,{idle,played}=waveLayers(width,H,scale);
 const cut=clamp(Math.round(f(pos())*scale),0,idle.width);
 g.save();g.resetTransform();
 if(cut)g.drawImage(played,0,0,cut,played.height,0,0,cut,played.height);
 if(cut<idle.width)g.drawImage(idle,cut,0,idle.width-cut,idle.height,cut,0,idle.width-cut,idle.height);
 g.restore();g.fillStyle='#fff';g.fillRect(f(pos()),0,1.5,H)
}
function changeView(){if(!d)return;span=Math.min(+$('zoom').value||d.duration,d.duration);view=clamp(pos()-span*.35,0,d.duration-span);draw();drawWave()}
$('zoom').onchange=changeView;window.addEventListener('resize',()=>{draw();drawWave()});
function paint(){
 if(!audio)return;
 let t=pos();previous=t;Practice.sync(t);
 if(!drag&&(t<view||t>view+span)){view=clamp(t-span*.15,0,d.duration-span);draw()}
 const k=Math.round(t*100),v=d.curve[k],alt=d.other[k];
 $('time').textContent=fmt(t);
 $('live').textContent=note(v);$('live').style.color=d.flags[k]?'#ffc177':'#91f2c6';
 $('hz').textContent=v?(440*2**((v+Sound.key-69)/12)).toFixed(1)+' Hz':'';
 $('warn').hidden=!d.flags[k];$('warn').textContent=alt?'或 '+note(alt):'待复核';
 if(d.hasPitch)$('head').style.left=clamp(X(t),38,w-18)+'px';drawWave()
}
function frame(){
 if(audio&&!drag&&!Recording.active){
   if(Practice.active&&!audio.paused)Practice.finish();
   if(!audio.paused&&region?.b&&pos()>=region.b){if(loop)audio.currentTime=region.a;else{audio.pause();audio.currentTime=region.b}}
   if(previous!==pos())paint()
 }
 requestAnimationFrame(frame)
}
frame();
function chartT(e){return view+clamp((e.clientX-$('pitch').getBoundingClientRect().left-38)/(w-56),0,1)*span}
$('pitch').onpointerdown=e=>{
 drag={start:chartT(e),x:e.clientX,run:!audio.paused};audio.pause();$('pitch').setPointerCapture(e.pointerId)
};
$('pitch').onpointermove=e=>{
 const t=chartT(e),k=Math.round(t*100),alt=d.other[k],v=d.curve[k];
 if(drag&&Math.abs(t-drag.start)>=.08&&Math.abs(e.clientX-drag.x)>4){region={a:Math.min(t,drag.start),b:Math.max(t,drag.start)};rangeUI()}
 const tip=$('tip');tip.hidden=false;tip.textContent=fmt(t)+' · '+note(v)+(alt?' / '+note(alt):'');
 tip.style.left=clamp(X(t)+10,0,w-tip.offsetWidth)+'px';tip.style.top=clamp(e.clientY-$('pitch').getBoundingClientRect().top-34,0,h-30)+'px'
};
$('pitch').onpointerup=e=>{
 if(!drag)return;const {start,x,run}=drag,t=chartT(e);drag=null;$('tip').hidden=true;
 if(Math.abs(e.clientX-x)>4&&Math.abs(t-start)>=.08)select(Math.min(t,start),Math.max(t,start));else moveTo(t);
 if(run)play()
};
$('pitch').onpointercancel=()=>{drag=null};$('pitch').onpointerleave=()=>$('tip').hidden=true;
const waveTime=e=>clamp(e.offsetX/$('wave').clientWidth,0,1)*d.duration;
$('wave').onpointermove=e=>{
 if(e.pointerType==='touch'||!d)return;
 const hint=$('seekHint');
 hint.style.left=e.offsetX+'px';
 hint.style.setProperty('--wave-height',$('wave').clientHeight+'px');
 hint.textContent=fmt(waveTime(e));hint.hidden=false
};
$('wave').onpointerleave=()=>$('seekHint').hidden=true;
$('wave').onclick=e=>moveTo(waveTime(e));

function clips(){
 let out=[],conf=d.notes.filter(n=>!n[4]&&n[1]-n[0]>=12);
 const add=(n,label,force=false)=>{
  if(!n||!force&&(out.some(p=>Math.abs(p.i-n[0])<330)||out.filter(p=>Math.round(p.m)===Math.round(n[2])).length>=2))return;
  out.push({a:Math.max(0,n[0]/100-1.45),b:Math.min(d.duration,n[1]/100+1.2),i:n[0],label,m:n[2],flag:n[4]})
 };
 let highest=conf.slice().sort((a,b)=>b[2]-a[2])[0];add(highest,'高音');
 let peak=Math.max(0,...d.notes.map(v=>v[2])),idx=-1,best=peak+.45;
 d.other.forEach((m,i)=>{if(m>best){best=m;idx=i}});
 if(idx!==-1)add([idx,idx+15,best,0,1],'八度候选',true);
 else if(peak>(highest?.[2]||0)+.45)add(d.notes.find(v=>v[2]===peak),'短音 / 待核',true);
 const stable=conf.filter(n=>n[1]-n[0]>=18);
 add((stable.length?stable:conf).slice().sort((a,b)=>a[2]-b[2])[0],'低音',true);
 const long=conf.slice().sort((a,b)=>(b[1]-b[0])-(a[1]-a[0]));
 if(long.length)add(long[0],'长音');
 for(let n of d.notes.slice().sort((a,b)=>b[2]-a[2]+(a[4]-b[4])*.5)){
  if(out.length>=8)break;
  add(n,n[4]?'高音 · 待核':'高音')
 }
 return out
}
function spark(a,b){
 let start=Math.floor(a*100),end=Math.floor(b*100);
 let arr=d.curve.slice(start,end),path='',x=0;
 for(let i=0;i<arr.length;i++){
   if(!arr[i])continue;
   x=200*i/arr.length;
   let y=34-32*(arr[i]-lo)/(hi-lo);
   path+=(i&&arr[i-1]&&Math.abs(arr[i-1]-arr[i])<2?'L':'M')+x.toFixed(2)+','+y.toFixed(2);
 }
 return '<svg class="mini" viewBox="0 0 200 36" preserveAspectRatio="none"><path d="'+path+'" stroke="#74d8b1" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg>'
}
function renderList(){
 all('[data-tab]').forEach(b=>b.classList.toggle('on',b.dataset.tab===tab));
 const el=$('list');el.innerHTML='';
 if(tab==='notes'){
  el.className='table';
  el.innerHTML='<table><thead><tr><th>时间</th><th>音名</th><th>频率</th><th>时长</th><th>复核</th></tr></thead><tbody>'+d.notes.map(([a,b,m,hz,f],i)=>'<tr data-index="'+i+'"><td>'+fmt(a/100)+'</td><td>'+note(m)+'</td><td>'+(Sound.key?(hz*2**(Sound.key/12)).toFixed(1):hz)+' Hz</td><td>'+((b-a)/100).toFixed(2)+' s</td><td class="'+(f?'gold':'muted')+'">'+(f?'待复核':'基本一致')+'</td></tr>').join('')+'</tbody></table>';
  all('tr[data-index]').forEach(row=>row.onclick=()=>{let [a,b]=d.notes[+row.dataset.index];select(a/100-.45,b/100+.45,true)});
  return
 }
 el.className='cards';const items=tab==='saved'?saved:clips();
 if(!items.length){el.className='';el.innerHTML='<p>'+(tab==='saved'?(d.hasPitch?'在曲线上拖动选择范围，再点击「收藏选段」。':'点 A 起点和 B 终点后，即可收藏选段。'):'没有检测到清晰的歌声音符。')+'</p>';return}
 items.forEach((p,index)=>{
  const card=document.createElement('div');card.className='card';card.tabIndex=0;card.role='button';
  let heading=p.m?note(p.m):'选段 '+(index+1);
  card.innerHTML='<div class="row"><strong '+(p.flag?'style="color:#ffc177"':'')+'>'+heading+'</strong><small>'+(p.label||'收藏')+'</small></div>'+spark(p.a,p.b)+'<div class="row"><span class="mono">'+fmt(p.i!==undefined?p.i/100:p.a)+'</span><span class="muted">'+(p.b-p.a).toFixed(1)+' s　▶</span></div>';
  card.onclick=()=>{all('.card').forEach(n=>n.classList.remove('active'));card.classList.add('active');select(p.a,p.b,true)};
  card.onkeydown=e=>{if(e.key==='Enter')card.click()};
  if(tab==='saved'){const del=document.createElement('button');del.className='bare';del.textContent='移除收藏';del.onclick=e=>{e.stopPropagation();saved.splice(index,1);save();renderList()};card.append(del)}
  el.append(card)
 })
}
all('[data-tab]').forEach(el=>el.onclick=()=>{tab=el.dataset.tab;renderList()});
$('export').onclick=()=>{
 modal('导出音轨与数据',!d.hasStems&&!d.hasPitch?'<p>导出日文歌词与逐句时间轴。</p>':'<p>立体声 · 44.1 kHz / 24 bit'+(d.hasFlac&&d.hasStems?'　FLAC 无损压缩，WAV 兼容更多软件。':'')+'</p>');
 for(let [file,title] of [['vocals.wav','人声 WAV'],['backing.wav','伴奏 WAV'],['vocals.flac','人声 FLAC'],['backing.flac','伴奏 FLAC'],['notes.csv','音符明细 CSV'],['pitch.csv','逐帧音高 CSV · 10 ms']]){
  if(file.endsWith('.csv')?!d.hasPitch:!d.hasStems&&!(d.mode==='solo'&&d.hasPitch))continue;
  if((file.startsWith('backing.')&&d.mode==='solo')||(file.endsWith('.flac')&&!d.hasFlac))continue;
  let a=document.createElement('a');a.href=base+file+'?download';a.download='';a.innerHTML=icon('save')+title;$('content').append(a)
 }
 if(Sound.key||track==='mixer')$('content').insertAdjacentHTML('afterbegin','<p>升降调和混音只作用于试听。导出的文件保留原调和原始分轨。</p>');
 Practice.exportButton()
};
$('library').onclick=()=>Library.open();
$('drillOpen').onclick=()=>Practice.drill();
$('reviewOpen').onclick=()=>Practice.openReview();
function importDialog(file=null,lyric=null){Tasks.options({file,lyrics:lyric})}
$('addAnalysis').onclick=()=>Library.appendAnalysis(d.id);
$('import').onclick=$('first').onclick=()=>importDialog();
document.addEventListener('dragover',e=>e.preventDefault());
document.addEventListener('drop',e=>{
 e.preventDefault();if(Recording.active||VoiceStudio.modal||Practice.editing)return;
 const files=Array.from(e.dataTransfer.files),texts=files.filter(f=>/\.(pdf|txt|lrc)$/i.test(f.name));
 if(files.length-texts.length>1||texts.length>1)return Batch.open(files);
 const lyrics=texts[0],song=files.find(f=>f!==lyrics);
 if(lyrics&&!song&&d)Practice.add(lyrics);else if(files.length)importDialog(song,lyrics)
});
$('cancel').onclick=async()=>{$('cancel').disabled=true;await fetch('/cancel',{method:'POST',headers:{'X-VocalScope':'1'}})};
async function statusCheck(force=false){
 if($('cancel').disabled&&busy&&!force&&$('working').textContent==='正在读取文件')return;
 const s=await get('/status');
 // Do not replace players or release the microphone during active practice.
 if(s.status==='done'&&busy&&(Recording.active||VoiceStudio.active||Practice.drilling||Practice.editing))return;
 const pending=busy;busy=s.status==='running';$('progress').hidden=!busy;
 if(busy){
  $('working').textContent=s.name+'　·　'+s.message;$('meter').value=s.progress;$('percent').textContent=s.progress+'%';
 }else{
  $('cancel').disabled=false;
  if(s.status==='error'&&pending){Tasks.finish(s.message);Practice.queued=null}
  if(s.status==='idle'&&pending){Tasks.finish('已取消导入。',true);Practice.queued=null}
  if(s.status==='done'&&s.id!==lastId&&pending){
   lastId=s.id;
   if(s.job==='lyrics'){
    if(s.id===d?.id)Practice.load(await get('/lyrics/'+s.id),true);
    else await openSong(s.id,true);
    Tasks.finish();
    toast('歌词已保存到本地曲库')
   }else{
    const queued=Practice.queued;Practice.queued=null;
    const same=s.job==='append'&&(await get('/library')).some(r=>r.id===s.id&&r.songId===d?.songId);
    await openSong(s.id,s.job==='append'?false:null,same);
    Tasks.finish();
    if(s.id!==d?.id)return;
    if(queued)await Practice.submit(queued.file,true,queued.method);else toast(s.job==='append'?'已更新歌曲分析':d.hasPitch||d.hasStems?'已载入曲库':'已保存原曲')
   }
  }
 }
}
async function init(){
 // A running older server may serve the new app.js but reject newer scripts.
 if([typeof Sound,typeof Melody,typeof Library,typeof Tasks,typeof Practice,
     typeof Timing,typeof Recording,typeof Rehearsal,typeof Capture,typeof TakeCompare,typeof TakeTools,
     typeof WebLyrics,typeof TrainingReport,typeof Review,typeof Drill,typeof VoiceStudio,typeof Shortcuts,typeof Batch].includes('undefined')){
  throw Error('部分工作台脚本没有加载。更新后旧服务可能仍在运行。请关闭所有 UtaStudio 标签页，待后台服务退出后重新启动（通常约 5 分钟）。')
 }
 Sound.setup();Melody.setup();Practice.setup();Recording.setup();Rehearsal.setup();
 VoiceStudio.setup();Shortcuts.setup();Batch.setup();
 const songs=await get('/library');
 const showLibrary=location.hash==='#library',showImport=location.hash==='#import';
 const target=location.hash.match(/^#practice\/([a-f0-9]{24})$/)?.[1];
 let id=target||localStorage.getItem('vs-last');
 if(target||showLibrary||showImport)history.replaceState(null,'','/');
 if(songs.length){
  const groups=Library.group(songs);
  const current=groups.find(g=>g.some(r=>r.id===id))||groups[0];
  const pick=current.find(r=>r.id===id)||current[0];
  if(pick.issues?.source||pick.issues?.mapping){
   $('empty').hidden=false;
   if(!showImport&&!showLibrary)await Library.open()
  }else await openSong(pick.id,target?true:null);
 }else $('empty').hidden=false;
 if(showLibrary)await Library.open();
 await statusCheck();if(showImport)importDialog();poll()
}
async function poll(){
 try{await statusCheck()}catch{notice('与本地工具的连接已断开，请重新启动 UtaStudio。')}
 clearTimeout(pollTimer);pollTimer=setTimeout(poll,busy?800:12000)
}
window.addEventListener('hashchange',async()=>{
 if(location.hash==='#import'){history.replaceState(null,'','/');return importDialog()}
 if(location.hash==='#library'){history.replaceState(null,'','/');return Library.open()}
 const id=location.hash.match(/^#practice\/([a-f0-9]{24})$/)?.[1];
 if(!id)return;
 history.replaceState(null,'','/');
 try{await openSong(id,true)}catch(e){notice(e.message)}
});
init().then(()=>{$('startup').hidden=true}).catch(e=>{
 const panel=$('startup');
 panel.classList.add('failed');
 panel.querySelector('span').textContent='工作台启动失败。'+(e.name==='SecurityError'?'请允许此站点使用浏览器本地存储。':e.message);
 console.error(e)
})
