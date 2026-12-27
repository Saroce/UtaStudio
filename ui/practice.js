'use strict';
const Practice=(()=>{
 let doc={rows:[]},items=[],isOn=false,index=-1,focus=null,slider=26,gap=0,pre=0,post=0;
 let follow='auto',followTimer=null,draggingScroll=false;
 let pending=null,waiting=false,held=false,lastPaint='',response=false;
 let autoTrim=false,undo=[],redo=[],saving=false,stopEditing=null;
 let training=null,closePlan=null;
 const padding=[0,.05,.1,.2,.3,.5],delays=[0,.5,1,2,3,4,5];
 const plain=r=>r.parts.map(p=>p[0]).join('');
 const reviewHint=r=>!r.review?'':r.reviewReason?'建议复核 · '+r.reviewReason:'建议复核时间或文字';
 const rows=()=>doc.rows, inside=(i)=>i>=0&&i<rows().length;
 const active=()=>isOn&&rows().length;
 const number=i=>String(i+1).padStart(2,'0');
 function clear(){
  clearTimeout(pending);waiting=false;held=false;response=false;focus=null;lastPaint='';
  if(training){
   const {before}=training;
   training=null;audio.pause();
   speed.value=String(before.rate);Sound.mix(before.voice,before.music);chooseTrack(before.track);
   Drill.display(null);
  }
  if(isOn&&audio)sync(pos())
 }
 function stopDrill(){
  if(closePlan){closePlan();closePlan=null;$('modal').close()}
  if(training)clear()
 }
 function reset(){
  stopDrill();
  if(stopEditing){stopEditing();$('modal').close()}
  Melody.reset();isOn=false;clear();doc={rows:[]};items=[];index=-1;setFollow('auto');
  undo=[];redo=[];readOptions()
 }
 function load(data,practice,editing=false){
  if(!editing){
   stopDrill();
   if(stopEditing){stopEditing();$('modal').close()}
   undo=[];redo=[]
  }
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
  $('analysisPage').setAttribute('aria-pressed',!on);$('lyricPage').setAttribute('aria-pressed',on);
  document.querySelector('.workspaceBody').scrollTop=0;
  localStorage.setItem('uta-page-'+d.id,on?'lyrics':'pitch');
  if(on){if(!keepScroll)window.scrollTo(0,0);index=-1;lastPaint='';Melody.drawGraph();sync(pos());scrollToLine(false)}
  else changeView();
  drawWave();playIcon()
 }
 function scrollToLine(smooth=true){
  if(!active()||follow!=='auto'||!items[index]||items[index].hidden)return;
  const area=$('songLines'),el=items[index];
  const top=el.offsetTop+el.offsetHeight/2-area.clientHeight*.41;
  // Prefer a complete line of ruby text at the top without moving a tall
  // translation or an expanded pitch graph away from its reading position.
  let aligned=top,distance=Math.min(42,area.clientHeight*.17);
  for(let i=index;i>=0&&top>0;i--){
   const row=items[i];
   if(row.hidden)continue;
   const y=row.offsetTop;
   if(Math.abs(y-top)<distance){aligned=y;distance=Math.abs(y-top)}
   if(y<=top)break
  }
  area.scrollTo({top:aligned,behavior:smooth?'smooth':'instant'})
 }
 function setFollow(mode){
  clearTimeout(followTimer);
  follow=mode;
  const on=mode==='auto';
  $('follow').classList.toggle('enabled',on);$('follow').setAttribute('aria-pressed',on);
  $('follow').querySelector('span').textContent=on?'自动跟随':'回到当前句';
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
  // Selection follows line starts. The actual end still controls the
  // interlude label and whether the single-line button pauses or replays.
  const r=rows()[k],started=t>=r.a,live=started&&t<r.b;
  let state=waiting?'准备中':training?'渐进跟唱':focus?focus.mode==='duet'?(response?'轮到你唱':'示范'):(focus.i!==focus.j?'多句循环':focus.mode==='loop'?'单句循环':'单句试听'):live?'':t<r.a?'前奏':k===rows().length-1?'尾奏':'间奏';
  let sig=[k,state,started,held,audio.paused,focus?.i,focus?.j,focus?.mode].join('-');
  if(training)sig+='-'+[track,speed.value,$('voiceGain').value].join('-');
  if(sig===lastPaint)return;
  lastPaint=sig;
  const moved=k!==index;
  const old=index;index=k;
  $('counter').textContent=number(k)+' / '+rows().length;
  $('practiceState').textContent=state;
  if(training)Drill.display(training,waiting);
  Melody.navigation(k);
  if(training){
   $('prevLine').disabled=training.line===0;
   $('nextLine').disabled=training.line===training.selected.length-1
  }
  const repeating=!!focus&&focus.mode!=='once';
  $('lineRepeat').classList.toggle('enabled',repeating);
  $('lineRepeat').innerHTML=icon('loop')+(training?'结束跟唱':focus?.mode==='duet'?'交替跟唱':focus?.i!==focus?.j?'多句循环':'单句循环');
  for(const i of new Set([old,k])){
   if(!items[i])continue;
   const el=items[i],playing=i===k&&!audio.paused&&(live||!!focus);
   const selected=i===k&&started;
   if(i===k)el.setAttribute('aria-current','location');else el.removeAttribute('aria-current');
   el.classList.toggle('current',selected);
   el.classList.toggle('sounding',selected&&!audio.paused&&!waiting&&!held);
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
  if(!isOn||!focus||held||waiting)return false;
  const t=pos();
  if(t<focus.b-.006){
   if(focus.skips){
    const skip=focus.skips.get(find(t));
    if(skip&&t>=skip.from&&t<skip.to){jump(skip.to);return true}
   }
   return false
  }
  audio.pause();held=true;
  if(training){
   advanceTraining();return true
  }
  if(focus.mode==='once'){
   audio.currentTime=focus.b;paint();focus.finished?.();return true
  }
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
 // Neither the pitch estimate nor a manual practice stop changes the lyric time axis.
 function practiceEnd(r,trim=autoTrim){
  if(r.practiceEnd>r.a&&r.practiceEnd<=r.b)return r.practiceEnd;
  if(!trim||!d.hasPitch||r.b-r.a<2)return r.b;
  let last=0;
  for(const [a,b,,,weak] of d.notes){
   if(!weak&&b-a>=12&&Math.min(b,r.b*100)-Math.max(a,r.a*100)>=8)last=Math.max(last,b/100)
  }
  if(!last||r.b-last<2)return r.b;
  // Retain a connected voiced tail even if it was not classified as a stable note.
  let run=0;
  for(let k=Math.round(last*100);k<Math.min(d.curve.length,r.b*100);k++){
   run=d.curve[k]?run+1:0;
   if(run>=10)last=(k+1)/100
  }
  return r.b-last>=2?Math.round((last+.35)*100)/100:r.b
 }
 function makeFocus(i,mode,j){
  if(mode==='duet'&&!players.backing)mode='loop';
  const guide=track==='backing'?'vocals':track;
  const skips=new Map();
  for(let k=i;k<j;k++){
   const r=rows()[k],from=practiceEnd(r)+post,to=rows()[k+1].a-pre;
   if(to>from&&(r.practiceEnd||autoTrim&&to-from>=1.5))skips.set(k,{from,to})
  }
  return {i,j,mode,guide,skips,a:Math.max(0,rows()[i].a-pre),b:Math.min(d.duration,practiceEnd(rows()[j])+post)}
 }
 function snapshot(){
  const state={pre,post,gap,autoTrim};
  if(focus&&focus.mode!=='once'&&!training){
   const {i,j,mode}=focus;
   Object.assign(state,{i,j,mode,a:rows()[i].a,b:rows()[j].b,guide:focus.guide,response})
  }
  return state
 }
 function restore(state){
  if(!state)return;
  if(padding.includes(state.pre))pre=state.pre;
  if(padding.includes(state.post))post=state.post;
  if(delays.includes(state.gap))gap=state.gap;
  if(typeof state.autoTrim==='boolean')autoTrim=state.autoTrim;
  const {i,j,mode,a,b}=state;
  if(!active()||!Number.isInteger(i)||!Number.isInteger(j)||!inside(i)||!inside(j)||j<i||
     !['loop','duet'].includes(mode)||a!=null&&a!==rows()[i].a||b!=null&&b!==rows()[j].b)return;
  clear();focus=makeFocus(i,mode,j);
  if(focus.mode==='duet'){
   response=state.response??(track==='backing');
   if(['mix','vocals','mixer'].includes(state.guide)&&players[state.guide])focus.guide=state.guide
  }
  sync(pos())
 }
 function segment(i,mode='once',j=i){
  if(!inside(i)||!inside(j))return;
  clear();audio.pause();
  focus=makeFocus(i,mode,j);
  if(focus.mode==='duet')chooseTrack(focus.guide);
  jump(focus.a);play();sync(pos())
 }
 function next(dir){
  if(!active())return;
  if(training){skipTraining(dir);return}
  let i=index+dir;
  while(inside(i)&&items[i].hidden)i+=dir;
  if(!inside(i))return;
  setFollow('auto');
  if(focus)segment(i,focus.mode);else playFrom(rows()[i].a)
 }
 function playFrom(t){clear();jump(t);play()}
 function repeat(i){
  if(focus?.mode==='loop'&&focus.i===i&&focus.j===i){clear();return}
  segment(i,'loop')
 }
 function single(i){
  if(index===i&&!audio.paused&&(focus||pos()>=rows()[i].a&&pos()<rows()[i].b)){audio.pause();return}
  if(index===i&&audio.paused&&!held&&pos()>rows()[i].a&&pos()<practiceEnd(rows()[i])){
   if(!focus)focus=makeFocus(i,'once',i);
   play();return
  }
  if(index===i&&held&&focus){play();return}
  segment(i)
 }
 function drill(indices){
  if(!rows().length)return toast('请先添加歌词。');
  if(Recording.active)return toast('请先退出录音对比。');
  if(stopEditing)return toast('请先完成歌词校准。');
  const chosen=Array.isArray(indices)?[...new Set(indices.filter(i=>Number.isInteger(i)&&inside(i)))]:[];
  stopDrill();audio.pause();clear();
  if(!isOn)show(true);
  const song=d;
  closePlan=Drill.open({
   rows:rows(),indices:chosen.length?chosen:[Math.max(0,index)],
   closed:()=>{closePlan=null},
   start:plan=>{
    if(song!==d||Recording.active)return;
    if(+$('highFilter').value){$('highFilter').value='0';$('highFilter').onchange()}
    setFollow('auto');
    const before={track,rate:+speed.value,voice:+$('voiceGain').value,music:+$('musicGain').value};
    training={...plan,line:0,step:0,repeat:0,before};
    playTraining()
   }
  })
 }
 function playTraining(delay=0){
  const plan=training,i=plan.selected[plan.line],stage=plan.steps[plan.step];
  clearTimeout(pending);audio.pause();held=false;waiting=delay>0;lastPaint='';
  focus=makeFocus(i,'drill',i);
  speed.value=String(stage.rate);
  const target=!players.mixer||stage.voice===100?'mix':stage.voice===0?'backing':'mixer';
  if(target==='mixer')Sound.mix(stage.voice,100);
  chooseTrack(target);
  if(track!==target){stopDrill();toast('混音不可用，请检查音频设备。');return}
  jump(focus.a);
  if(waiting){
   pending=setTimeout(()=>{
    if(plan!==training||!waiting)return;
    waiting=false;play()
   },delay*1000)
  }else play()
 }
 function advanceTraining(){
  const plan=training,stage=plan.steps[plan.step];
  if(++plan.repeat>=stage.times){
   plan.repeat=0;
   if(++plan.step===plan.steps.length){plan.step=0;plan.line++}
  }
  if(plan.line===plan.selected.length){
   const i=plan.selected.at(-1),r=rows()[i];
   stopDrill();
   if(plan.record)Recording.open({a:r.a,b:practiceEnd(r),label:'第 '+number(i)+' 句',text:plain(r),i});
   else toast('已完成 '+plan.selected.length+' 句跟唱，已恢复原播放设置。');
   return
  }
  playTraining(stage.gap)
 }
 function skipTraining(dir){
  if(!training)return;
  const line=training.line+dir;
  if(line<0||line>=training.selected.length)return;
  Object.assign(training,{line,step:0,repeat:0});playTraining()
 }
 function render(){
  const area=$('songLines');area.replaceChildren();items=[];lastPaint='';index=-1;
  $('showTranslation').parentElement.hidden=!rows().some(r=>r.translation);
  area.classList.toggle('translated',$('showTranslation').checked);
  $('noLines').hidden=!!rows().length;area.hidden=!rows().length;
  $('counter').textContent='';$('practiceState').textContent='';
  $('export').hidden=!d.hasPitch&&!d.hasStems&&!rows().length;
  $('addText').querySelector('span').textContent=rows().length?'管理歌词':'导入歌词';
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
   if(r.translation){
    const sub=document.createElement('span');sub.className='translation';sub.lang='';sub.textContent=r.translation;
    body.append(sub)
   }
   const mic=document.createElement('button');
   mic.className='bare recordLine';mic.title='录音对比';mic.setAttribute('aria-label',mic.title);mic.innerHTML=icon('mic');
   mic.onclick=()=>Recording.open({a:r.a,b:practiceEnd(r),label:'第 '+number(i)+' 句',text:plain(r),i});
   el.querySelector('.tune').before(mic);
   if(r.review){
    const stamp=el.querySelector('.stamp'),tune=el.querySelector('.tune');
    stamp.classList.add('review');stamp.title=reviewHint(r);
    tune.title+=' · '+stamp.title;tune.setAttribute('aria-label',tune.title)
   }
   el.querySelector('.seq').onclick=body.onclick=()=>playFrom(r.a);
   el.querySelector('.cycle').onclick=()=>repeat(i);
   el.querySelector('.single').onclick=()=>single(i);
   el.querySelector('.tune').onclick=()=>edit(i);
   area.append(el);items.push(el)
  });
  Melody.load(rows(),items,()=>index)
 }
 function settings(){
  if(!active())return;
  stopDrill();
  modal('练习设置','<div class="group"><label>开始句<select id="fromLine"></select></label><label>结束句<select id="untilLine"></select></label></div>'+
   '<div class="group"><label>提前进入<select id="padA"></select></label><label>延后结束<select id="padB"></select></label><label>循环间隔<select id="delay"></select></label></div>'+
   '<label class="rangeToggle"><input id="autoTrim" type="checkbox">自动跳过长间奏</label>'+
   '<p>仅影响逐句练习。'+(d.hasPitch?'末尾至少两秒没有持续人声时，保留约 0.35 秒余音。':'未分析音高时，按已标记的句尾跳过句间停顿。')+'手动练习结束点优先。</p>'+
   '<button id="playMany" class="green">循环选中歌词</button>'+
   (players.backing?'<button id="duet">交替跟唱 · 示范一次，伴奏一次</button>':'')+
   '<button id="practiceDrill">逐句渐进跟唱</button><button id="practiceReview">集中复核歌词</button>'+
   '<button id="savePractice">仅保存设置</button><button id="whole">退出选段，连续播放</button><p>点击序号或日文可从那一句继续播放。↑ ↓ 切换上一句、下一句。橙点表示建议复核，点该行的 ••• 可以校时。</p>');
  $('autoTrim').checked=autoTrim;
  for(const id of ['fromLine','untilLine']){
   const select=$(id);
   rows().forEach((r,i)=>select.add(new Option(number(i)+'　'+r.parts.map(x=>x[0]).join('').slice(0,11),i)));
   select.value=(id==='fromLine'?focus?.i:focus?.j)??index
  }
  $('fromLine').onchange=()=>{if(+$('untilLine').value<+$('fromLine').value)$('untilLine').value=$('fromLine').value};
  for(const [id,val] of [['padA',pre],['padB',post],['delay',gap]]){
   for(const v of id==='delay'?delays:padding)$(id).add(new Option(v+' 秒',v));
   $(id).value=val;
  }
  function storeOptions(){
   pre=+$('padA').value;post=+$('padB').value;gap=+$('delay').value;
   autoTrim=$('autoTrim').checked;
   localStorage.setItem('uta-padding',JSON.stringify([pre,post,gap,autoTrim]))
  }
  function start(type){
   const a=+$('fromLine').value,b=+$('untilLine').value;
   if(b<a){$('untilLine').value=a;return}
   storeOptions();
   $('modal').close();setFollow('auto');segment(a,type,b)
  }
  $('savePractice').onclick=()=>{
   storeOptions();
   if(focus){const {i,j,mode,guide}=focus;focus=makeFocus(i,mode,j);focus.guide=guide}
   $('modal').close();toast('已保存练习设置')
  };
  $('playMany').onclick=()=>start('loop');
  $('practiceDrill').onclick=()=>{
   const a=+$('fromLine').value,b=+$('untilLine').value;
   if(b<a){$('untilLine').value=a;return}
   storeOptions();drill(Array.from({length:b-a+1},(_,j)=>a+j))
  };
  $('practiceReview').onclick=()=>openReview();
  if($('duet'))$('duet').onclick=()=>start('duet');
  $('whole').onclick=()=>{$('modal').close();clear();play()}
 }
 function readOptions(){
  pre=post=gap=0;autoTrim=false;
  try{
   const [p,q,g,t]=JSON.parse(localStorage.getItem('uta-padding')||'[]');
   restore({pre:p,post:q,gap:g,autoTrim:t})
  }catch{}
 }

 async function write(action,edited,i,next,review=null){
  if(saving)return;
  const before=doc,back=action==='undo',forward=action==='redo';
  const history=(back?undo:forward?redo:[]).at(-1);
  const change=action==='restore'?{restorePrevious:true}:history?.doc||{...doc,rows:edited};
  const options={method:'POST',headers:{'X-VocalScope':'1'},body:JSON.stringify({...change,revision:before.revision})};
  saving=true;
  try{
   const res=await fetch('/lyrics/'+d.id+'?kind=save',options);
   const body=await res.json();
   if(!res.ok)throw Error(body.message||'歌词保存失败');
   if(doc!==before)return;
   if(back)undo.pop();else if(forward)redo.pop();else redo=[];
   const stack=back?redo:undo;
   stack.push({doc:before,i});if(stack.length>20)stack.shift();
   const message={save:'已保存歌词与时间',undo:'已撤销',redo:'已重做',restore:'已恢复上一版'}[action];
   const at=clamp(history?.i??next??i,0,body.rows.length-1);
   const reopen=!!stopEditing&&$('modal').open;
   stopEditing?.();
   const filter=$('highFilter').value;
   load(body,true,true);jump(body.rows[at].a);setFollow('auto');
   if(filter!=='0'&&Array.from($('highFilter').options).some(o=>o.value===filter)){
    $('highFilter').value=filter;$('highFilter').onchange()
   }
   if(reopen&&review!==null)openReview(at,message,review);
   else if(reopen&&next!==null)edit(at,message);
   else{if(reopen)$('modal').close();toast(message)}
  }finally{saving=false}
 }
 function endEditor(){
  stopEditing=null;if(audio)audio.pause();clear()
 }
 function openReview(at=index,message='',only=true){
  if(!rows().length)return toast('请先添加歌词。');
  if(!inside(at))at=0;
  stopEditing?.();audio.pause();clear();
  stopEditing=Review.open({
   rows:rows(),revision:doc.revision,at,message,only,
   canUndo:!!undo.length,canRedo:!!redo.length,
   save:(action,edited,next,pendingOnly)=>write(action,edited,at,next,pendingOnly),
   preview:(i,a,b,finished)=>{
    if(!isOn)show(true);
    clear();focus={i,j:i,mode:'once',a,b,finished};jump(a);play()
   },
   edit:(i,pendingOnly)=>edit(i,'',pendingOnly),close:endEditor
  })
 }
 function edit(i,message='',review=null){
  if(!inside(i))return;
  stopEditing?.();audio.pause();clear();
  stopEditing=Timing.open({
   i,rows:rows(),message,reviewHint:reviewHint(rows()[i]),canUndo:!!undo.length,canRedo:!!redo.length,
   estimate:r=>practiceEnd(r,true),
   save:(action,edited,next)=>write(action,edited,i,next,next===null?review:null),
   review:()=>openReview(i,'',review??true),
   preview:(a,b)=>{clear();focus={i,j:i,mode:'once',a,b};jump(a);play()},
   seek:t=>{audio.pause();clear();jump(t)},
   close:endEditor,
   watch:(a,b)=>{
    stopEditing?.();$('modal').close();show(false);$('zoom').value=b-a<7?'8':'16';changeView();select(a,b,true)
   }
  })
 }
 function exportButton(){
  if(!rows().length)return;
  function link(bilingual){
   const lines=[];
   rows().forEach((r,i)=>{
    const stamp='['+fmt(r.a)+']';
    lines.push(stamp+plain(r));
    if(bilingual&&r.translation)for(const t of r.translation.split('\n'))lines.push(stamp+t);
    if(r.b+.005<(rows()[i+1]?.a??d.duration))lines.push('['+fmt(r.b)+']')
   });
   const a=document.createElement('a');a.textContent=bilingual?'双语歌词 · LRC':'同步日文歌词 · LRC';
   const url=URL.createObjectURL(new Blob([lines.join('\r\n')],{type:'text/plain;charset=utf-8'}));
   a.href=url;a.download=d.name.replace(/\.[^.]+$/,'')+(bilingual?'.bilingual':'')+'.lrc';$('content').append(a);
   $('modal').addEventListener('close',()=>URL.revokeObjectURL(url),{once:true})
  }
  link(false);if(rows().some(r=>r.translation))link(true);
  WebLyrics.pdfButton($('content'),doc)
 }
 function add(file=null,method=null,dictate=false){
  Tasks.options({song:{...d,hasLyrics:!!rows().length,origin:doc.origin,expected:doc.revision||''},lyrics:file,dictate,
   method:method||(d.hasStems&&d.mode==='fast'?'fast':'quality')})
 }
 async function submit(file,queued=false,method='quality'){
  if(busy)return;
  const structured=['web','manual'].includes(file?.kind);
  const kind=structured?file.kind:file?file.name.split('.').pop().toLowerCase():'auto';
  $('modal').close();
  if(!structured&&!['pdf','txt','lrc','auto'].includes(kind)||file?.size>12*1024**2)return notice('请选择 12 MB 以内的 PDF、TXT 或 LRC。');
  if(rows().length&&queued)return add(file,method,!file);
  const body=structured?JSON.stringify({...file,expected:file.expected??doc.revision??''}):file;
  Tasks.remember(file,method,{id:d.id});
  busy=true;lastId='';notice();$('progress').hidden=false;$('working').textContent='读取歌词';$('meter').value=0;
  clearTimeout(pollTimer);
  try{
   const res=await fetch('/lyrics/'+d.id+'?kind='+kind+'&method='+method,{method:'POST',headers:{'X-VocalScope':'1'},body});
   if(res.status===409&&!structured){
    busy=false;$('progress').hidden=true;
    Tasks.finish();
    add(file,method,!file);
    $('taskSummary').textContent='当前任务尚未结束，已保留选择。请在任务完成后重试。'
   }else if(!res.ok)throw Error((await res.json()).message);
   else await statusCheck(true)
  }catch(e){busy=false;Tasks.finish(e.message);$('progress').hidden=true}
  clearTimeout(pollTimer);pollTimer=setTimeout(poll,800)
 }
 function setup(){
  Drill.setup({stop:stopDrill,next:()=>skipTraining(1)});
  $('highFilter').insertAdjacentHTML('beforebegin','<label class="rangeToggle" hidden><input id="showTranslation" type="checkbox">译文</label>');
  $('showTranslation').checked=localStorage.getItem('uta-translation')!=='0';
  $('showTranslation').onchange=()=>{
   localStorage.setItem('uta-translation',$('showTranslation').checked?'1':'0');
   $('songLines').classList.toggle('translated',$('showTranslation').checked);
   scrollToLine(false)
  };
  $('analysisPage').onclick=()=>isOn&&show(false);$('lyricPage').onclick=()=>!isOn&&show(true,true);
  $('prevLine').onclick=()=>next(-1);$('nextLine').onclick=()=>next(1);
  $('lineRepeat').onclick=()=>{if(focus&&focus.mode!=='once')clear();else repeat(index)};
  $('follow').onclick=()=>setFollow(follow==='auto'?'off':'auto');
  const area=$('songLines');
  new ResizeObserver(()=>{if(area.clientHeight)scrollToLine(false)}).observe(area);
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
  readOptions()
 }
 return {get active(){return !!active()},get editing(){return !!stopEditing},get drilling(){return !!training||!!closePlan},
  rows,openReview,segment,playFrom,drill,stopDrill,beforeDrill:()=>training?.before,
  setup,reset,load,icons,finish,resume,seek,clear,sync,next,submit,add,exportButton,cancelWait,scrollToLine,snapshot,restore}
})();
