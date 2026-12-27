'use strict';
// Live singing, range testing and steady notes share a pitch display and a
// local-only detector. The recorder can lend us its existing microphone.
const VoiceStudio=(()=>{
 const {fps}=LivePitch,modules=new WeakMap();
 let dock,dialog,overlay,session,mode='range',lastRange,lastHold;
 const blue='#79b6ff',mint='#91f2c6',amber='#ffc177',panel='#10161c';
 const signed=n=>n>0?'+'+n:String(n);
 const cents=n=>n==null?'—':signed(n)+' 音分';
 const historyKey='uta-voice-tests-v1';
 const chart=()=>`<div class="vsPlot">
   <div class="vsReadout">
    <span class="vsCurrent">我 <b>—</b></span>
    <span class="vsTarget"><span>目标</span> <b>—</b></span>
    <strong>等待声音</strong><span class="vsHertz"></span>
    <i></i><span class="vsMeter" title="输入音量"><i></i></span>
   </div>
   <canvas aria-label="实时音高，蓝色为演唱，绿色为目标"></canvas>
  </div>`;
 function setup(){
  dock=document.createElement('section');dock.id='voiceDock';dock.hidden=true;
  dock.setAttribute('aria-label','实时演唱音高');
  dock.innerHTML=`<div class="vsBar">
    <strong>实时音高</strong>
    <select id="vsScope" aria-label="选择播放区间"></select>
    <button id="vsPlay">播放</button>
    <select id="vsOctave" aria-label="演唱八度"><option value="0">同八度</option><option value="12">我低八度唱</option><option value="-12">我高八度唱</option></select>
    <label title="与录音对比一致，正数将人声向前对齐">补偿 <input id="vsDelay" aria-label="实时补偿毫秒" type="number" min="-500" max="500" step="10"> ms</label>
    <i></i>
    <button class="green" id="vsTrack">开始跟踪</button><button class="bare" id="vsClose" aria-label="关闭实时音高">`+icon('close')+`</button>
   </div>`+chart()+`<p id="vsLiveInfo" role="status"></p>`;
  document.querySelector('#studio .panel').after(dock);
  dialog=document.createElement('dialog');dialog.id='voiceDialog';dialog.setAttribute('aria-label','练声');
  dialog.innerHTML=`<div class="vsBar">
    <div class="switch"><button id="vsRange">个人音域测试</button><button id="vsHold">长音专项练习</button></div>
    <i></i><button id="vsExit" class="bare" aria-label="关闭练声">`+icon('close')+`</button>
   </div>
   <p id="vsTip"></p>
   <div class="vsBar">
    <label><span id="vsGoalLabel"></span> <select id="vsNote" aria-label="选择参考音"></select></label>
    <button id="vsListen">`+icon('sound')+`听参考音</button>
    <label id="vsSecondsLabel">目标时长 <select id="vsSeconds"><option value="3">3 秒</option><option value="5" selected>5 秒</option><option value="8">8 秒</option><option value="10">10 秒</option><option value="15">15 秒</option><option value="20">20 秒</option><option value="30">30 秒</option></select></label>
    <i></i><button class="green" id="vsStart">开始测试</button>
   </div>`+chart()+`
   <div id="vsProgress" hidden><i></i></div>
   <div id="vsScores"></div>
   <div class="vsBar"><p id="vsStatus" role="status"></p><button id="vsSave" disabled>保存结果</button></div>
   <details id="vsHistory"><summary>最近记录</summary><div></div></details>
   <p class="vsPrivacy">请戴耳机。声音仅在本机实时分析，关闭或切到后台即停麦。保存结果只记录数值，最近 20 次保留在本浏览器。</p>`;
  document.body.append(dialog);
  for(let m=31;m<=88;m++)$('vsNote').add(new Option(pitchName(m),String(m),false,m===60));
  $('voiceOpen').onclick=()=>open('range');
  $('voiceLive').onclick=()=>dock.hidden?open('live'):close();
  $('voiceLive').setAttribute('aria-controls','voiceDock');
  $('voiceLive').setAttribute('aria-expanded','false');
  $('vsRange').onclick=()=>switchTest('range');$('vsHold').onclick=()=>switchTest('hold');
  $('vsExit').onclick=$('vsClose').onclick=close;
  dialog.oncancel=e=>{e.preventDefault();close()};
  $('vsTrack').onclick=()=>session?endSession():begin('live');
  $('vsPlay').onclick=playSelection;
  $('vsScope').onfocus=fillScope;
  $('vsScope').onchange=()=>{
   const v=$('vsScope').value;
   $('vsPlay').textContent=v==='ab'?'循环 A/B':v?'播放选句':'播放 / 暂停'
  };
  $('vsOctave').onchange=()=>{if(session)session.points=[]};
  $('vsDelay').onchange=()=>{
   $('vsDelay').value=clamp(Math.round(+$('vsDelay').value||0),-500,500);
   $('vsDelay').dataset.custom='1';
   if(session)session.points=[]
  };
  $('vsNote').onchange=$('vsSeconds').onchange=()=>switchTest(mode);
  $('vsListen').onclick=()=>Sound.reference(+$('vsNote').value);
  $('vsStart').onclick=()=>session?endSession():begin(mode);
  $('vsSave').onclick=saveResult;
  window.addEventListener('resize',()=>{
   if(session?.latest)draw(session);
   else if(!dock.hidden&&dock.querySelector('.vsPlot').hasAttribute('data-idle'))resetChart(dock)
  });
  window.addEventListener('pagehide',close);
  document.addEventListener('keydown',e=>{
   if(e.key==='Escape'&&!dock.hidden&&!document.querySelector('dialog[open]'))close()
  });
  document.addEventListener('visibilitychange',()=>{
   if(!document.hidden)return;
   if(session?.mode==='take')detachTake();
   else if(session)endSession('页面已隐藏，麦克风已停止。')
  });
  // A different modal can cover the stop button. Never leave the mic running
  // behind an import, editing or library window.
  const guard=new MutationObserver(()=>{
   if(session?.mode==='live'&&document.querySelector('dialog[open]'))endSession('已暂停跟踪，点击开始可重新打开麦克风。')
  });
  guard.observe(document.body,{subtree:true,attributes:true,attributeFilter:['open']})
 }
 function fillScope(){
  const selector=$('vsScope'),v=selector.value;
  selector.replaceChildren(new Option('跟随播放器',''));
  if(region?.b)selector.add(new Option('A/B · '+fmt(region.a,false)+' – '+fmt(region.b,false),'ab'));
  if(Practice.active)Practice.rows().forEach((r,i)=>selector.add(new Option('第 '+(i+1)+' 句 · '+fmt(r.a,false),String(i))));
  selector.value=v;if(selector.selectedIndex<0)selector.selectedIndex=0;
  selector.onchange()
 }
 function playSelection(){
  const v=$('vsScope').value;
  if(!v){toggle();return}
  if(v==='ab'&&region?.b){
   if(!loop)toggleLoop();
   jump(region.a);play();return
  }
  if(v!=='ab'&&Practice.active&&Practice.rows()[+v]){
   Practice.segment(+v);return
  }
  fillScope();toast('选段已变化，请重新选择。')
 }
 function open(next='range'){
  if(Recording.active)return;
  close();
  if(next==='live'){
   if(!audio)return;
   dock.hidden=false;$('voiceLive').setAttribute('aria-expanded','true');
   fillScope();
   $('vsOctave').disabled=!d.hasPitch;
   delete $('vsDelay').dataset.custom;
   try{$('vsDelay').value=clamp(+localStorage.getItem('uta-latency')||0,-500,500)}catch{$('vsDelay').value=0}
   $('vsLiveInfo').textContent=d.hasPitch?'请戴耳机。绿线为原唱，蓝线为演唱。开始跟踪后按播放，或直接跟随当前练习。':'这首歌没有音高分析，暂时只显示你的音高与最近音名。';
   resetChart(dock);
   if(Practice.active)dock.closest('.workspace').scrollIntoView({block:'start'});
   else dock.scrollIntoView({block:'nearest'});
   return
  }
  Practice.stopDrill?.();Practice.cancelWait();audio?.pause();
  dialog.showModal();dialog.scrollTop=0;
  switchTest(next==='hold'?'hold':'range')
 }
 function close(){
  if(session)release(session);
  if(dialog?.open)dialog.close();
  if(dock){
   dock.hidden=true;$('voiceLive').setAttribute('aria-expanded','false');
   buttons(false)
  }
 }
 function switchTest(next){
  if(session)endSession();
  mode=next;
  const range=next==='range';
  $('vsRange').classList.toggle('on',range);$('vsHold').classList.toggle('on',!range);
  $('vsRange').setAttribute('aria-pressed',String(range));$('vsHold').setAttribute('aria-pressed',String(!range));
  $('vsGoalLabel').textContent=range?'起始参考':'目标音';
  $('vsTip').textContent=range?'从舒适音开始，逐步唱低或唱高，每个音保持约半秒。只记录连续稳定的音，感到不适时立即停止。':'先听参考音，再用同一元音舒适地唱出长音。绿色带为目标音上下各 50 音分。无需憋气，随时可提前结束。';
  $('vsSecondsLabel').hidden=range;$('vsProgress').hidden=range;
  $('vsProgress').firstElementChild.style.width='0';
  $('vsStatus').textContent=range?'准备好后点击开始，唱完点击结束测试。':'检测到持续发声后开始计时，目标时间到后自动结束。';
  lastRange=lastHold=null;
  buttons(false);resetChart(dialog);scores(next);history()
 }
 function buttons(running,pending=false){
  $('vsTrack').textContent=running?(pending?'取消':'停止跟踪'):'开始跟踪';
  $('vsStart').textContent=running?(pending?'取消':mode==='range'?'结束测试':'结束练习'):mode==='range'?'开始测试':'开始练习';
  $('vsTrack').classList.toggle('vsStop',running);$('vsStart').classList.toggle('vsStop',running);
  for(const id of ['vsNote','vsSeconds','vsListen'])$(id).disabled=running;
  $('vsSave').disabled=running||!(mode==='range'?lastRange:lastHold)
 }
 function resetChart(host){
  const box=host.querySelector('.vsPlot');
  box.setAttribute('data-idle','');
  box.querySelector('.vsCurrent b').textContent='—';box.querySelector('.vsTarget b').textContent='—';
  box.querySelector('.vsTarget span').textContent=host===dialog&&mode==='hold'?'目标':'就近音';
  box.querySelector('strong').textContent='等待声音';box.querySelector('strong').style.color='';
  box.querySelector('.vsHertz').textContent='';box.querySelector('.vsMeter i').style.width='0';
  if(host===dialog&&mode==='hold')box.querySelector('.vsTarget b').textContent=pitchName(+$('vsNote').value);
  const c=box.querySelector('canvas'),g=canvas(c);
  g.fillStyle='#8696a9';g.textAlign='center';g.font='13px "Microsoft YaHei",sans-serif';
  g.fillText('开启麦克风后显示实时音高',c.clientWidth/2,c.clientHeight/2+4)
 }
 function scores(kind,result){
  const fields=kind==='range'?
   [['稳定最低音',pitchName(result?.low)],['稳定最高音',pitchName(result?.high)],['跨度',result?(result.high-result.low)+' 半音':'—']]:
   [['最长连续发声',result?result.duration.toFixed(2)+' 秒':'—'],['音高中心',cents(result?.offset)],['长音漂移',cents(result?.drift)],
    ['音高波动',result?result.scatter+' 音分':'—'],['颤音频率',result?.vibratoHz?result.vibratoHz.toFixed(1)+' Hz':'—'],['颤音半幅',result?.vibratoHz?'±'+result.vibratoDepth+' 音分':'—']];
  $('vsScores').replaceChildren(...fields.map(([label,value])=>{
   const div=document.createElement('div'),b=document.createElement('b');
   b.textContent=value;div.append(label,b);return div
  }))
 }
 function readHistory(){
  try{
   const data=JSON.parse(localStorage.getItem(historyKey)||'[]');
   return Array.isArray(data)?data.filter(r=>r&&Number.isFinite(r.at)&&['hold','range'].includes(r.kind)).slice(0,20):[]
  }catch{return []}
 }
 function writeHistory(items){
  try{localStorage.setItem(historyKey,JSON.stringify(items.slice(0,20)));history();return true}
  catch{$('vsStatus').textContent='当前浏览器无法保存练声结果。';return false}
 }
 function history(){
  const wrap=$('vsHistory'),rows=readHistory().filter(r=>r.kind===mode);
  wrap.querySelector('summary').textContent='最近记录 · '+rows.length;
  const items=wrap.querySelector('div');items.replaceChildren();
  if(!rows.length){items.textContent='保存后可在这里对照历次结果。';return}
  for(const r of rows){
   const row=document.createElement('div'),time=document.createElement('span'),value=document.createElement('b'),del=document.createElement('button');
   row.className='vsBar';
   time.textContent=new Date(r.at).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
   value.textContent=r.kind==='range'?pitchName(r.low)+' – '+pitchName(r.high)+' · '+(r.high-r.low)+' 半音':
    pitchName(r.target)+' · '+Number(r.duration).toFixed(2)+' 秒 · 中心 '+cents(r.offset)+' · 漂移 '+cents(r.drift)+
    (r.inside!=null?' · 目标内 '+Number(r.inside).toFixed(2)+' 秒':'')+
    (r.vibratoHz?' · '+r.vibratoHz+' Hz · ±'+r.vibratoDepth+' 音分':'');
   del.className='bare';del.textContent='删除';
   del.onclick=()=>{
    if(del.textContent==='删除'){del.textContent='确认删除';return}
    writeHistory(readHistory().filter(v=>v.at!==r.at))
   };
   row.append(time,value,del);items.append(row)
  }
 }
 function saveResult(){
  const result=mode==='range'?lastRange:lastHold;
  if(!result||session)return;
  if(writeHistory([{...result,at:Date.now(),kind:mode},...readHistory()])){
   $('vsSave').disabled=true;$('vsStatus').textContent='本次结果已保存到当前浏览器。';$('vsHistory').open=true
  }
 }
 // A worklet sends short mono blocks to a dedicated worker. Its timestamp
 // points to the centre of the window, not the time the UI received it.
 function message(s,text){
  if(s.mode!=='take')$(s.mode==='live'?'vsLiveInfo':'vsStatus').textContent=text
 }
 function release(s){
  if(session!==s)return;
  session=null;clearTimeout(s.limit);clearTimeout(s.watch);cancelAnimationFrame(s.frame);
  s.source?.disconnect();s.input?.port.postMessage('stop');s.input?.disconnect();s.input?.port.close();
  s.worker?.terminate();
  if(s.track)s.track.removeEventListener('ended',s.loss);
  if(s.mode!=='take')s.stream?.getTracks().forEach(t=>t.stop());
  else{overlay?.remove();overlay=null}
 }
 function endSession(text){
  const s=session;
  if(!s)return;
  release(s);
  if(s.mode==='take')return;
  s.box.querySelector('.vsMeter i').style.width='0';
  if(s.mode==='range'){
   lastRange=s.range?{...s.range}:null;
   scores('range',lastRange);
   text??=lastRange?(lastRange.low===lastRange.high?'本次仅识别到一个稳定音。可重测并逐步扩大音域。':'测试完成。测得的范围只反映本次稳定发声。'):'没有听到持续半秒的稳定音，请重试。'
  }else if(s.mode==='hold'){
   const result=TakeCompare.hold(s.curve,[],s.target,fps);
   const inside=s.curve.filter(m=>m&&Math.abs(m-s.target)<=.5).length/fps;
   lastHold=result?{...result,target:s.target,goal:s.goal,inside}:null;
   scores('hold',lastHold);
   text??=result?'目标音 ±50 音分内累计 '+inside.toFixed(2)+' 秒。上方指标按最长发声段分析。漂移表示升降趋势，无清晰颤音时显示「—」。':'未检测到连续 0.4 秒以上的声音，请重试。'
  }
  message(s,text||'麦克风已关闭。');buttons(false)
 }
 async function begin(kind,take){
  if(session)return;
  const host=kind==='live'?dock:kind==='take'?overlay:dialog;
  const s=session={mode:kind,box:host.querySelector('.vsPlot'),points:[],curve:[],take,
   target:+$('vsNote').value,goal:+$('vsSeconds').value,current:0,at:0};
  if(!take){
   if(kind!=='live'){
    lastRange=lastHold=null;scores(kind);$('vsProgress').firstElementChild.style.width='0'
   }
   resetChart(host);buttons(true,true);message(s,'正在连接麦克风…')
  }
  try{
   const ac=s.ac=take?.ac||Sound.context();
   if(!ac.audioWorklet||!window.Worker||(!take&&!navigator.mediaDevices?.getUserMedia))
    throw Error('请用新版 Edge 或 Chrome 打开本机工作台，并允许访问麦克风。');
   if(!modules.has(ac))modules.set(ac,ac.audioWorklet.addModule('/live-pitch.js').catch(e=>{modules.delete(ac);throw e}));
   await Promise.all([ac.resume(),modules.get(ac)]);
   if(session!==s)return;
   const stream=take?.stream||await navigator.mediaDevices.getUserMedia({audio:{
    channelCount:1,echoCancellation:false,noiseSuppression:false,autoGainControl:false
   }});
   if(session!==s||document.hidden){
    if(!take)stream.getTracks().forEach(t=>t.stop());
    if(session===s)endSession('页面已隐藏，麦克风已停止。');
    return
   }
   s.stream=stream;s.track=stream.getAudioTracks()[0];
   if(!s.track||s.track.readyState==='ended')throw Error('麦克风已断开。');
   if(kind==='live'&&!$('vsDelay').dataset.custom){
    try{
     const key='uta-latency-'+(s.track.getSettings().deviceId||'default');
     $('vsDelay').value=clamp(+localStorage.getItem(key)||0,-500,500)
    }catch{}
   }
   s.loss=()=>{if(session===s)endSession('麦克风已断开。')};
   s.track.addEventListener('ended',s.loss);
   const worker=s.worker=new Worker('/live-pitch.js');
   const input=s.input=new AudioWorkletNode(ac,'uta-pitch-input',{channelCount:1,channelCountMode:'explicit',outputChannelCount:[1]});
   worker.onerror=input.onprocessorerror=()=>{if(session===s)endSession('实时检测未能启动，请刷新后重试。')};
   worker.onmessage=({data})=>{if(session===s)receive(s,data)};
   worker.postMessage({rate:ac.sampleRate});
   input.port.onmessage=({data})=>{if(session===s)worker.postMessage(data,[data.block.buffer])};
   s.source=ac.createMediaStreamSource(stream);s.source.connect(input);input.connect(ac.destination);
   s.watch=setTimeout(()=>{if(session===s&&!s.latest)endSession('未收到麦克风数据，请检查设备。')},4500);
   if(!take){
    buttons(true);
    if(kind==='live')message(s,d.hasPitch?'绿线为原唱，蓝线为演唱。橙色为偏差超过 50 音分或参考音不确定。':'暂时只显示你的音高与最近音名。可在曲库追加音高分析。')
    else if(kind==='range')message(s,'请逐个唱出舒适的低音和高音。测试最多持续 90 秒。')
    else message(s,'等待起音，保持一个舒适的声音。')
   }
   if(kind==='range'||kind==='hold')s.limit=setTimeout(()=>{
    if(session===s)endSession(kind==='range'?'测试已满 90 秒，已停止。':'未能完成，请检查麦克风后重试。')
   },kind==='range'?90000:1000*(s.goal+16))
  }catch(e){
   if(session===s)endSession(({NotAllowedError:'麦克风权限被拒绝，请在地址栏中允许访问。',NotFoundError:'未找到麦克风。',NotReadableError:'麦克风不可用，请检查设备。'})[e.name]||e.message||'实时检测启动失败。')
  }
 }
 function attachTake(stream,ac,t,anchor){
  // The recorder owns the stream and its lifecycle. A detector failure must
  // never cancel a take or request a second microphone permission.
  detachTake();
  if(!stream||!ac||!t||!Number.isFinite(anchor)||!$('takePlot')||session)return;
  overlay=document.createElement('div');overlay.id='vsRecording';overlay.innerHTML=chart();
  $('takePlot').append(overlay);
  begin('take',{stream,ac,t,anchor})
 }
 function detachTake(){if(session?.mode==='take')release(session)}
 function reference(s,time){
  const song=d;
  if(!song?.hasPitch||time<0||time>=song.duration||s.take&&(time<s.take.t.a||time>=s.take.t.b))return 0;
  const i=Math.round(time*100),m=song.curve[i];
  return m?m+s.key:0
 }
 function receive(s,p){
  const {time,midi}=p;
  s.at++;
  let target=0,weak=false,octave=0;
  if(s.mode==='live'||s.mode==='take'){
   const take=s.take,clock=take?.t;
   s.rate=clock?.rate||audio.playbackRate;s.key=clock?.key??Sound.key;
   const delay=clamp(+$(take?'takeDelay':'vsDelay').value||0,-500,500)/1000;
   octave=d.hasPitch?+$(take?'takeOctave':'vsOctave').value||0:0;
   const t=take?clock.a+(time-take.anchor-delay)*s.rate:
    pos()-(audio.paused?0:(s.ac.currentTime-time+delay)*s.rate);
   if(s.songTime!=null&&(t<s.songTime-.04||t>s.songTime+.3||s.prevKey!==s.key))s.points=[];
   s.songTime=t;s.prevKey=s.key;s.moving=!!take||!audio.paused;
   target=reference(s,t);weak=!!target&&!!d.flags?.[Math.round(t*100)]
  }else if(s.mode==='range'){
   s.curve.push(midi);
   const stable=LivePitch.stable(s.curve);
   if(stable!=null&&(!s.range||stable<s.range.low||stable>s.range.high)){
    s.range={low:Math.min(s.range?.low??stable,stable),high:Math.max(s.range?.high??stable,stable)};
    scores('range',s.range)
   }
  }else{
   target=s.target;
   // A microphone can produce one partial, badly pitched first window.
   // Start the clock at three adjoining voiced frames near the same pitch.
   if(!s.started&&(!midi||Math.abs(s.curve.at(-1)-midi)>1.5)){
    s.curve.length=0;s.points=[];s.current=0;s.scale=null
   }
   if(s.started||midi)s.curve.push(midi);
   s.current=midi?s.current+1:0;
   if(!s.started&&s.current===3)s.started=s.at-2;
   if(!s.started&&s.at>=12*fps){endSession('没有检测到持续发声，请检查麦克风后重试。');return}
   const elapsed=s.started?(s.at-s.started+1)/fps:0;
   if(s.started&&s.at%5===0){
    $('vsProgress').firstElementChild.style.width=Math.min(100,elapsed/s.goal*100)+'%';
    message(s,'已练习 '+elapsed.toFixed(1)+' / '+s.goal+' 秒 · 当前连续发声 '+(s.current/fps).toFixed(1)+' 秒')
   }
   if(s.at%20===0)scores('hold',TakeCompare.hold(s.curve,[],target,fps));
   if(elapsed>=s.goal){$('vsProgress').firstElementChild.style.width='100%';endSession();return}
  }
  const voice=midi?midi+octave:0;
  s.latest={time,voice,target,weak,midi,peak:p.peak};
  s.points.push(s.latest);
  while(s.points.length&&s.points[0].time<time-5.5)s.points.shift();
  if(!s.frame)s.frame=requestAnimationFrame(()=>{s.frame=0;if(session===s)draw(s)})
 }
 function draw(s){
  const box=s.box,{midi,voice,target,time,peak,weak}=s.latest;
  box.removeAttribute('data-idle');
  const nearest=!target&&(s.mode==='range'||!d?.hasPitch);
  const goal=nearest?Math.round(midi):target;
  const diff=goal&&midi&&!weak?Math.round(((nearest?midi:voice)-goal)*100):null;
  box.querySelector('.vsCurrent b').textContent=pitchName(midi);
  box.querySelector('.vsTarget span').textContent=nearest?'就近音':s.mode==='hold'?'目标':'原唱';
  box.querySelector('.vsTarget b').textContent=pitchName(goal);
  box.querySelector('.vsHertz').textContent=midi?(440*2**((midi-69)/12)).toFixed(1)+' Hz':'';
  box.querySelector('.vsMeter i').style.width=Math.min(100,Math.sqrt(peak)*100)+'%';
  box.querySelector('.vsMeter i').style.background=peak>.98?'#ff8b89':blue;
  const score=box.querySelector('strong');
  score.textContent=!midi?'等待声音':weak?'参考待核对':diff==null?'无参考音':Math.abs(diff)<=10?'接近 · '+cents(diff):(diff<0?'偏低 ':'偏高 ')+Math.abs(diff)+' 音分';
  score.style.color=weak||Math.abs(diff)>50?amber:diff!=null?mint:'#9daec1';
  const c=box.querySelector('canvas'),g=canvas(c),width=c.clientWidth,height=c.clientHeight;
  if(width<80||height<45)return;
  const upcoming=s.moving&&d?.hasPitch?1.6:0,span=5.5,highTime=time+upcoming,lowTime=highTime-span;
  const ref=[],sing=[];
  let bottom=Infinity,top=-Infinity;
  function add(line,t,m,uncertain){
   if(t<lowTime)return;
   line.push({t,m,uncertain});
   if(m){bottom=Math.min(m,bottom);top=Math.max(m,top)}
  }
  for(const pt of s.points){
   add(ref,pt.time,pt.target,pt.weak);add(sing,pt.time,pt.voice)
  }
  if(s.mode==='hold')add(ref,lowTime,target);
  for(let i=1;i<=upcoming*fps;i++){
   const t=s.songTime+i*s.rate/fps;
   add(ref,time+i/fps,reference(s,t),d.flags?.[Math.round(t*100)])
  }
  if(!Number.isFinite(top)){bottom=57;top=69}
  const mid=Math.round((top+bottom)/2),half=Math.max(3,Math.ceil((top-bottom)/2)+1);
  // Keep the scale quiet when a held note hovers on a semitone boundary.
  if(!s.scale||top>s.scale.max-.5||bottom<s.scale.min+.5||s.scale.max-s.scale.min>half*2+4)
   s.scale={min:mid-half,max:mid+half};
  const {min,max}=s.scale;
  const x=t=>37+(t-lowTime)*(width-48)/span,y=m=>7+(max-m)*(height-14)/(max-min);
  g.fillStyle=panel;g.fillRect(0,0,width,height);
  if(s.mode==='hold'){
   g.fillStyle='#91f2c61a';g.fillRect(37,y(target+.5),width-48,y(target-.5)-y(target+.5))
  }
  g.font='11px Consolas,monospace';g.textAlign='right';
  for(let m=min;m<=max;m+=Math.max(1,Math.ceil((max-min)*15/(height-14)))){
   g.fillStyle='#24323c';g.fillRect(37,y(m),width-48,1);
   g.fillStyle='#99acbe';g.fillText(pitchName(m),31,y(m)+4)
  }
  g.fillStyle='#26303a';
  for(let i=-5;i<=1;i++)if(time+i>=lowTime&&time+i<=highTime)g.fillRect(x(time+i),1,1,height-2);
  g.lineCap='round';g.lineWidth=2.5;
  for(const [line,color] of [[ref,mint],[sing,blue]]){
   let last,stroke;
   g.beginPath();
   for(const pt of line){
    const next=pt.uncertain?amber:color;
    if(stroke!==next){if(stroke){g.stroke();g.beginPath()}stroke=next;g.strokeStyle=stroke;last=null}
    if(pt.m){
     if(last&&Math.abs(pt.m-last.m)<=2)g.lineTo(x(pt.t),y(pt.m));
     else g.moveTo(x(pt.t),y(pt.m));
     last=pt
    }else last=null
   }
   g.stroke()
  }
  if(s.moving){g.fillStyle='#d9e6f6aa';g.fillRect(x(time),1,1.5,height-2)}
  if(voice){g.fillStyle=blue;g.beginPath();g.arc(x(time),y(voice),4,0,Math.PI*2);g.fill()}
 }
 return {setup,open,close,attachTake,detachTake,get active(){return !!dialog?.open||!!dock&&!dock.hidden},get modal(){return !!dialog?.open},
  get profile(){return readHistory().find(r=>r.kind==='range')||null}}
})();
