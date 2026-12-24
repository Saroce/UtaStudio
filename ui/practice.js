'use strict';
const Practice=(()=>{
 let doc={rows:[]},items=[],isOn=false,index=-1,focus=null,slider=26,gap=0,pre=0,post=0;
 let follow='auto',followTimer=null,draggingScroll=false;
 let pending=null,waiting=false,held=false,lastPaint='',response=false;
 const rows=()=>doc.rows, inside=(i)=>i>=0&&i<rows().length;
 const active=()=>isOn&&rows().length;
 const number=i=>String(i+1).padStart(2,'0');
 function clear(){
  clearTimeout(pending);waiting=false;held=false;response=false;focus=null;lastPaint='';
  if(isOn&&audio)sync(pos())
 }
 function reset(){Melody.reset();isOn=false;clear();doc={rows:[]};items=[];index=-1;setFollow('auto')}
 function load(data,practice){
  clear();doc=data;index=-1;setFollow('auto');
  render();
  show(practice??(!!rows().length&&localStorage.getItem('uta-page-'+d.id)!=='pitch'));
 }
 function show(on,keepScroll=false){
  if(!d)return;
  isOn=on;clear();
  if(!on&&follow==='browse')setFollow('auto');
  if(on){if(loop)toggleLoop();region=null;rangeUI()}
  document.body.classList.toggle('practicing',on);
  $('analysisPage').classList.toggle('on',!on);$('lyricPage').classList.toggle('on',on);
  localStorage.setItem('uta-page-'+d.id,on?'lyrics':'pitch');
  if(on){if(!keepScroll)window.scrollTo(0,0);index=-1;lastPaint='';Melody.drawGraph();sync(pos());scrollToLine(false)}
  else changeView();
  drawWave();playIcon()
 }
 function scrollToLine(smooth=true){
  if(!active()||follow!=='auto'||!items[index]||items[index].hidden)return;
  const area=$('songLines'),el=items[index];
  let mid=el.offsetTop+el.offsetHeight/2;
  area.scrollTo({top:mid-area.clientHeight*.41,behavior:smooth?'smooth':'instant'})
 }
 function setFollow(mode){
  clearTimeout(followTimer);
  follow=mode;
  const on=mode==='auto';
  $('follow').classList.toggle('enabled',on);$('follow').textContent=on?'自动跟随':'回到当前句';
  if(on)scrollToLine()
 }
 // Manual scrolling only suspends following. Only the toolbar can turn it off.
 function scheduleFollow(){
  if(follow!=='browse')return;
  clearTimeout(followTimer);
  if(!draggingScroll&&!audio.paused)followTimer=setTimeout(()=>{
   if(!audio.paused)setFollow('auto')
  },2500)
 }
 function browse(){
  if(!active()||follow==='off')return;
  if(follow==='auto')setFollow('browse');
  scheduleFollow()
 }
 function find(t){
  let l=0,h=rows().length;
  while(l<h){let m=(l+h)>>1;if(rows()[m].a<=t)l=m+1;else h=m}
  return Math.max(0,l-1)
 }
 function sync(t){
  if(!isOn)return;
  const k=focus?clamp(find(t),focus.i,focus.j):find(t);
  if(!inside(k))return;
  if(d.hasPitch)Melody.sync(t,k);
  const r=rows()[k],live=t>=r.a&&t<r.b;
  let state=waiting?'准备中':focus?focus.mode==='duet'?(response?'轮到你唱':'示范'):(focus.i!==focus.j?'多句循环':focus.mode==='loop'?'单句循环':'单句试听'):live?'':t<r.a?'前奏':k===rows().length-1?'尾奏':'间奏';
  let sig=[k,state,live,audio.paused,focus?.i,focus?.j,focus?.mode].join('-');
  if(sig===lastPaint)return;
  lastPaint=sig;
  const moved=k!==index;
  const old=index;index=k;
  $('counter').textContent=number(k)+' / '+rows().length;
  $('practiceState').textContent=state;
  Melody.navigation(k);
  const repeating=!!focus&&focus.mode!=='once';
  $('lineRepeat').classList.toggle('enabled',repeating);
  $('lineRepeat').innerHTML=icon('loop')+(focus?.mode==='duet'?'交替跟唱':focus?.i!==focus?.j?'多句循环':'单句循环');
  for(const i of new Set([old,k])){
   if(!items[i])continue;
   const el=items[i],playing=i===k&&!audio.paused&&(live||!!focus);
   el.classList.toggle('current',i===k);
   el.classList.toggle('sounding',playing);
   const btn=el.querySelector('.single');
   btn.innerHTML=icon(playing?'pause':'play');
   btn.title=playing?'暂停':i===k&&focus&&t>focus.a&&t<focus.b?'继续':'只播放这一句';
   btn.setAttribute('aria-label',btn.title)
  }
  items.forEach((el,i)=>el.classList.toggle('repeating',repeating&&i>=focus.i&&i<=focus.j));
  if(moved)scrollToLine()
 }
 function icons(){if(isOn)sync(pos())}
 function cancelWait(){
  if(!waiting)return false;
  clearTimeout(pending);waiting=false;sync(pos());return true
 }
 function resume(){
  if(isOn&&follow==='browse')setFollow('auto');
  if(!focus||!isOn)return;
  cancelWait();
  if(held||pos()>=focus.b-.001||pos()<focus.a-.005){held=false;audio.currentTime=focus.a}
 }
 function seek(t){
  if(!isOn)return;
  if(focus&&(t<focus.a||t>=focus.b))clear();
  else{cancelWait();held=false}
 }
 function finish(){
  if(!isOn||!focus||held||waiting||pos()<focus.b-.006)return false;
  audio.pause();held=true;
  if(focus.mode==='once'){audio.currentTime=focus.b;paint();return true}
  const again=()=>{
   waiting=false;
   if(focus.mode==='duet'){
    response=!response;chooseTrack(response?'backing':focus.guide)
   }
   held=false;jump(focus.a);play()
  };
  if(gap>0){waiting=true;pending=setTimeout(again,gap*1000);paint()}else again();
  return true
 }
 function segment(i,mode='once',j=i){
  if(!inside(i)||!inside(j))return;
  clear();audio.pause();
  if(mode==='duet'&&!players.backing)mode='loop';
  const guide=track==='backing'?'vocals':track;
  focus={i,j,mode,guide,a:Math.max(0,rows()[i].a-pre),b:Math.min(d.duration,rows()[j].b+post)};
  if(mode==='duet')chooseTrack(guide);
  jump(focus.a);play();sync(pos())
 }
 function next(dir){
  if(!active())return;
  let i=index+dir;
  while(inside(i)&&items[i].hidden)i+=dir;
  if(!inside(i))return;
  setFollow('auto');
  if(focus)segment(i,focus.mode);else continuous(i)
 }
 function continuous(i){clear();jump(rows()[i].a);play()}
 function repeat(i){
  if(focus?.mode==='loop'&&focus.i===i&&focus.j===i){clear();return}
  segment(i,'loop')
 }
 function single(i){
  if(index===i&&!audio.paused&&(focus||pos()>=rows()[i].a&&pos()<rows()[i].b)){audio.pause();return}
  if(index===i&&audio.paused&&!held&&pos()>rows()[i].a&&pos()<rows()[i].b){
   if(!focus)focus={i,j:i,mode:'once',a:rows()[i].a,b:Math.min(d.duration,rows()[i].b+post)};
   play();return
  }
  if(index===i&&held&&focus){play();return}
  segment(i)
 }
 function render(){
  const area=$('songLines');area.replaceChildren();items=[];lastPaint='';index=-1;
  $('noLines').hidden=!!rows().length;area.hidden=!rows().length;
  $('counter').textContent='';$('practiceState').textContent='';
  $('export').hidden=!d.hasPitch&&!d.hasStems&&!rows().length;
  $('addText').textContent=rows().length?'管理歌词':'导入歌词';
  $('how').disabled=!rows().length;$('lineRepeat').disabled=!rows().length;
  $('lineRepeat').classList.remove('enabled');$('lineRepeat').innerHTML=icon('loop')+'单句循环';
  $('prevLine').disabled=$('nextLine').disabled=true;
  rows().forEach((r,i)=>{
   const el=document.createElement('article');
   el.className='phrase';
   el.innerHTML='<button class="seq" title="从这里连续播放"><span>'+number(i)+'</span></button><button class="words" lang="ja" title="从这句开始连续播放"></button><div class="rightPart"><span class="stamp">'+fmt(r.a)+'</span><button class="bare cycle" title="循环这句" aria-label="循环这句">'+icon('loop')+'</button><button class="bare single" title="只播放这一句" aria-label="只播放这一句">'+icon('play')+'</button><button class="bare tune" title="编辑、校时或查看音高" aria-label="编辑、校时或查看音高">•••</button></div>';
   const body=el.querySelector('.words'),txt=document.createElement('span');
   for(const [base,small] of r.parts){
    if(!small){txt.append(document.createTextNode(base));continue}
    const ruby=document.createElement('ruby'),rt=document.createElement('rt');
    ruby.textContent=base;rt.textContent=small;ruby.append(rt);txt.append(ruby)
   }
   body.append(txt);
   if(r.review){el.querySelector('.stamp').classList.add('review');el.querySelector('.stamp').title='时间或文字需复核'}
   el.querySelector('.seq').onclick=body.onclick=()=>continuous(i);
   el.querySelector('.cycle').onclick=()=>repeat(i);
   el.querySelector('.single').onclick=()=>single(i);
   el.querySelector('.tune').onclick=()=>edit(i);
   area.append(el);items.push(el)
  });
  Melody.load(rows(),items,()=>index)
 }
 function settings(){
  if(!active())return;
  modal('练习设置','<div class="group"><label>开始句<select id="fromLine"></select></label><label>结束句<select id="untilLine"></select></label></div>'+
   '<div class="group"><label>提前进入<select id="padA"></select></label><label>延后结束<select id="padB"></select></label><label>循环间隔<select id="delay"></select></label></div>'+
   '<button id="playMany" class="green">循环选中歌词</button>'+
   (players.backing?'<button id="duet">交替跟唱 · 示范一次，伴奏一次</button>':'')+
   '<button id="whole">退出选段，连续播放</button><p>点击序号或日文可从那一句继续播放。↑ ↓ 切换上一句、下一句。橙点表示建议复核，点该行的 ••• 可以校时。</p>');
  for(const id of ['fromLine','untilLine']){
   const select=$(id);
   rows().forEach((r,i)=>select.add(new Option(number(i)+'　'+r.parts.map(x=>x[0]).join('').slice(0,11),i)));
   select.value=(id==='fromLine'?focus?.i:focus?.j)??index
  }
  $('fromLine').onchange=()=>{if(+$('untilLine').value<+$('fromLine').value)$('untilLine').value=$('fromLine').value};
  for(const [id,val] of [['padA',pre],['padB',post],['delay',gap]]){
   for(const v of id==='delay'?[0,.5,1,2,3,4,5]:[0,.05,.1,.2,.3,.5])$(id).add(new Option(v+' 秒',v));
   $(id).value=val;
  }
  function start(type){
   const a=+$('fromLine').value,b=+$('untilLine').value;
   if(b<a){$('untilLine').value=a;return}
   pre=+$('padA').value;post=+$('padB').value;gap=+$('delay').value;
   localStorage.setItem('uta-padding',JSON.stringify([pre,post,gap]));
   $('modal').close();setFollow('auto');segment(a,type,b)
  }
  $('playMany').onclick=()=>start('loop');
  if($('duet'))$('duet').onclick=()=>start('duet');
  $('whole').onclick=()=>{$('modal').close();clear();play()}
 }

 async function write(rowsToSave){
  const id=d.id;
  const res=await fetch('/lyrics/'+id+'?kind=save',{method:'POST',headers:{'X-VocalScope':'1'},body:JSON.stringify({...doc,rows:rowsToSave})});
  const body=await res.json();
  if(!res.ok)throw Error(body.message);
  if(d.id===id)load(body,true);
  $('modal').close();toast('已保存歌词与时间')
 }
 function parseTime(text){
  const value=text.normalize('NFKC').trim();
  if(/^\d{1,4}(?:\.\d{1,2})?$/.test(value))return Number(value);
  const m=value.match(/^(\d{1,2}):([0-5]?\d)(?:\.(\d{1,2}))?$/);
  if(!m)return NaN;
  return (Number(m[1])*6000+Number(m[2])*100+Number((m[3]||'').padEnd(2,'0')))/100
 }
 function edit(i){
  audio.pause();cancelWait();const r=rows()[i];
  const bounds=['startTime','endTime'].map((id,n)=>{
   const label=n?'结束':'开始';
   return '<div><label for="'+id+'">'+label+'</label><div class="fine"><button aria-label="'+label+'时间提前 0.05 秒" data-bump="'+id+'" data-step="-1">−</button><input id="'+id+'" type="text" placeholder="00:00.00" autocomplete="off" spellcheck="false"><button aria-label="'+label+'时间推后 0.05 秒" data-bump="'+id+'" data-step="1">＋</button></div></div>'
  }).join('');
  modal('第 '+number(i)+' 句 · 校准','<textarea id="editLine" lang="ja" rows="3" aria-label="歌词和读音"></textarea><p>可用 [漢字|かんじ] 修改读音。时间格式如 02:34.62，每次微调 0.05 秒。保存后同步到本曲的所有版本。</p><div class="group timeFields">'+bounds+'</div><label><input type="checkbox" id="shiftAll"> 将起点的改动应用到整首歌</label><div id="bad" class="gold" role="alert"></div><div class="row"><button id="previewLine">试听</button><button id="watchPitch">查看音高</button><button id="saveTime" class="green">保存</button></div>');
  $('editLine').value=r.parts.map(([w,k])=>k?'['+w+'|'+k+']':w).join('');
  const start=$('startTime'),end=$('endTime'),shift=$('shiftAll'),bad=$('bad');
  start.value=fmt(r.a);end.value=fmt(r.b);
  let manualEnd=end.value;
  // Preserve the original milliseconds when the displayed time hasn't changed.
  const readTime=(field,original)=>field.value===fmt(original)?original:parseTime(field.value);
  function changed(){
   bad.textContent='';
   if(!shift.checked)return;
   const a=readTime(start,r.a);
   end.value=Number.isFinite(a)?fmt(r.b+(a-r.a)):''
  }
  shift.onchange=()=>{
   if(shift.checked)manualEnd=end.value;else end.value=manualEnd;
   end.disabled=shift.checked;
   for(const button of all('[data-bump="endTime"]'))button.disabled=shift.checked;
   changed()
  };
  const invalid='请输入有效时间，例如 02:34.62。';
  function bump(field,step){
   const value=parseTime(field.value);
   if(!Number.isFinite(value)){bad.textContent=invalid;return}
   field.value=fmt(clamp(value+.05*step,0,d.duration));changed()
  }
  for(const button of all('[data-bump]'))button.onclick=()=>bump($(button.dataset.bump),+button.dataset.step);
  for(const field of [start,end]){
   field.oninput=changed;
   field.onblur=()=>{
    const value=parseTime(field.value);
    if(Number.isFinite(value))field.value=fmt(value)
   };
   field.onkeydown=e=>{
    if(e.key!=='ArrowUp'&&e.key!=='ArrowDown')return;
    e.preventDefault();bump(field,e.key==='ArrowUp'?1:-1)
   }
  }
  function times(){
   const a=readTime(start,r.a),b=shift.checked?r.b+(a-r.a):readTime(end,r.b);
   if(!Number.isFinite(a)||!Number.isFinite(b)){bad.textContent=invalid;return}
   if(!(a>=0&&b>a+.05&&b<=d.duration+.005)){bad.textContent='请检查起止时间';return}
   return [a,b]
  }
  $('previewLine').onclick=()=>{
   if(!audio.paused){audio.pause();return}
   const t=times();if(!t)return;clear();focus={i,j:i,mode:'once',a:t[0],b:t[1]};jump(t[0]);play()
  };
  $('watchPitch').hidden=!d.hasPitch;
  $('watchPitch').onclick=()=>{
   const t=times();if(!t)return;$('modal').close();show(false);$('zoom').value=t[1]-t[0]<7?'8':'16';changeView();select(...t,true)
  };
  $('saveTime').onclick=async()=>{
   const t=times();if(!t)return;
   const [a,b]=t,line=$('editLine').value.trim();
   if(!line){$('bad').textContent='请输入日文歌词';return}
   const parts=[];let at=0;
   for(const m of line.matchAll(/\[([^\[\]|]+)\|([^\[\]|]+)\]/g)){
    if(m.index>at)parts.push([line.slice(at,m.index),'']);
    parts.push([m[1],m[2]]);at=m.index+m[0].length
   }
   if(at<line.length)parts.push([line.slice(at),'']);
   const edited=structuredClone(rows());
   if($('shiftAll').checked){
    for(const v of edited){v.a=Math.max(0,v.a+a-r.a);v.b=Math.min(d.duration,v.b+a-r.a)}
   }
   edited[i]={a,b,parts,review:false};
   try{audio.pause();await write(edited);jump(a);setFollow('auto')}catch(e){$('bad').textContent=e.message}
  }
 }
 function exportButton(){
  if(!rows().length)return;
  let text=rows().map(r=>'['+fmt(r.a)+']'+r.parts.map(p=>p[0]).join('')).join('\r\n');
  let a=document.createElement('a');a.textContent='同步日文歌词 · LRC';
  const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));
  a.href=url;a.download=d.name.replace(/\.[^.]+$/,'')+'.lrc';$('content').append(a);
  $('modal').addEventListener('close',()=>URL.revokeObjectURL(url),{once:true})
 }
 function add(file=null,method=null){
  Tasks.options({song:{...d,hasLyrics:!!rows().length},lyrics:file,method:method||(d.hasStems&&d.mode==='fast'?'fast':'quality')})
 }
 async function submit(file,queued=false,method='quality'){
  if(busy)return;
  const kind=file?file.name.split('.').pop().toLowerCase():'auto';
  $('modal').close();
  if(!['pdf','txt','lrc','auto'].includes(kind)||file?.size>12*1024**2)return notice('请选择 12 MB 以内的 PDF、TXT 或 LRC。');
  if(rows().length&&queued)return add(file,method);
  busy=true;lastId='';notice();$('progress').hidden=false;$('working').textContent='读取歌词';$('meter').value=0;
  clearTimeout(pollTimer);
  try{
   const res=await fetch('/lyrics/'+d.id+'?kind='+kind+'&method='+method,{method:'POST',headers:{'X-VocalScope':'1'},body:file});
   if(!res.ok)throw Error((await res.json()).message);
   await statusCheck(true)
  }catch(e){busy=false;notice(e.message);$('progress').hidden=true}
  clearTimeout(pollTimer);pollTimer=setTimeout(poll,800)
 }
 function setup(){
  $('analysisPage').onclick=()=>isOn&&show(false);$('lyricPage').onclick=()=>!isOn&&show(true,true);
  $('prevLine').onclick=()=>next(-1);$('nextLine').onclick=()=>next(1);
  $('lineRepeat').onclick=()=>{if(focus&&focus.mode!=='once')clear();else repeat(index)};
  $('follow').onclick=()=>setFollow(follow==='auto'?'off':'auto');
  const area=$('songLines');
  area.addEventListener('wheel',e=>{if(e.deltaY&&!e.ctrlKey)browse()},{passive:true});
  area.addEventListener('touchmove',browse,{passive:true});
  area.addEventListener('scroll',scheduleFollow);
  area.onpointerdown=e=>{if(e.target===area&&e.pointerType==='mouse'){draggingScroll=true;browse()}};
  function endScroll(){
   if(!draggingScroll)return;
   draggingScroll=false;scheduleFollow()
  }
  for(const ev of ['pointerup','pointercancel','blur'])window.addEventListener(ev,endScroll);
  $('how').onclick=settings;$('addText').onclick=$('emptyLyrics').onclick=()=>add();
  function font(delta){
   slider=clamp(slider+delta,18,40);$('songLines').style.setProperty('--jp',slider+'px');
   localStorage.setItem('uta-font',slider);scrollToLine(false)
  }
  slider=+localStorage.getItem('uta-font')||26;font(0);
  $('smaller').onclick=()=>font(-2);$('larger').onclick=()=>font(2);
  try{[pre,post,gap]=JSON.parse(localStorage.getItem('uta-padding')||'[0,0,0]')}catch{}
 }
 return {get active(){return !!active()},setup,reset,load,icons,finish,resume,seek,clear,sync,next,submit,add,exportButton,cancelWait,scrollToLine}
})();
