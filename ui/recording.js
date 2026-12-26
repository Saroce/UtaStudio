'use strict';
// Recordings go to IndexedDB only when the user explicitly keeps a take.
// The analysis service receives a mono WAV in memory, never a library path.
const Recording=(()=>{
 let session=null,dialog;
 const memory=new Map();
 const seconds=t=>t.toFixed(2)+' 秒';
 const tuning=t=>t.rate.toFixed(1)+'× · '+(t.key?(t.key>0?'+':'')+t.key+' 半音':'原调');
 const songKey=()=>d.songId||d.id;
 const current=()=>session.take||session.target;
 const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const active=op=>session&&session.op===op;
 async function store(action,value){
  const db=await new Promise((resolve,reject)=>{
   const req=indexedDB.open('uta-voice',1);
   req.onupgradeneeded=()=>req.result.createObjectStore('takes',{keyPath:'id'}).createIndex('song','song');
   req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)
  });
  try{
   return await new Promise((resolve,reject)=>{
    const tx=db.transaction('takes',action==='list'?'readonly':'readwrite'),table=tx.objectStore('takes');
    const req=action==='list'?table.index('song').getAll(value):table[action](value);
    tx.oncomplete=()=>resolve(req.result);tx.onabort=()=>reject(tx.error)
   })
  }finally{db.close()}
 }
 function setup(){
  dialog=document.createElement('dialog');dialog.id='takeDialog';dialog.setAttribute('aria-labelledby','takeHeading');
  dialog.innerHTML=`
   <div class="row takeTop"><h2 id="takeHeading">录音对比</h2><i></i><button id="takeClose" class="bare" aria-label="关闭录音对比">${icon('close')}</button></div>
   <div class="takeRow takeSelection"><b id="takeLine"></b><span id="takeInfo"></span><i></i><select id="takeHistory" aria-label="本曲录音"></select></div>
   <div id="takeText" lang="ja"></div>
   <div class="takeChart">
    <div class="takeRow takeLegend"><span>原唱</span><span>我的录音</span><span>持续偏差 ≥ 50 音分</span><i></i><small id="takeEngine"></small></div>
    <div id="takePlot"><canvas id="takeGraph" aria-label="原唱和我的音高对比，点击定位回听"></canvas><i id="takeHead" hidden></i><p id="takeNoPitch" hidden></p></div>
    <div id="takeMetrics" hidden></div>
   </div>
   <div id="takeSpans" class="takeRow"></div>
   <div class="takeRow takeListen">
    <button id="hearOriginal">${icon('play')}原唱</button>
    <button id="hearTake">${icon('play')}我的录音</button>
    <button id="hearBoth">${icon('loop')}交替回听</button>
    <button id="takeStop" hidden>停止回听</button>
    <i></i><button id="takeRetry" hidden>重试分析</button><button id="takeKeep">保留录音</button><button id="takeDownload">下载 WAV</button><button id="takeDelete" class="bare">删除</button>
   </div>
   <div class="takeRow takeAdjust" id="takeAdjust" hidden>
    <label title="录音听起来偏晚时，加大补偿值。仅影响对齐。">延迟补偿 <input id="takeDelay" type="range" min="-500" max="500" step="10" value="0"><output id="delayText"></output></label>
    <button id="delayReset" class="bare">重置</button><i></i>
    <label>音高对比 <select id="takeOctave"><option value="0">同八度</option><option value="12">我低八度唱</option><option value="-12">我高八度唱</option></select></label>
   </div>
   <div class="takeRow takeControls">
    <label>跟唱音轨 <select id="takeGuide"></select></label>
    <button id="takeStart" class="green">${icon('mic')}开始录音</button>
    <button id="takeCancel" hidden>取消录制</button>
    <div class="takeLevel" hidden id="takeLevel"><i></i></div>
    <span id="takeState" role="status" aria-live="polite"></span>
   </div>
   <p class="takeHint" id="takeHint"></p>
   <p class="takeHint">建议戴耳机，避免伴奏录入。录音仅在本机分析，临时录音刷新后清除。保留的录音存在此浏览器，可单独删除。</p>`;
  document.body.append(dialog);
  $('takeClose').onclick=close;dialog.oncancel=e=>{e.preventDefault();close()};
  $('recordRange').onclick=()=>{
   const a=region?.a??pos(),b=region?.b??Math.min(d.duration,a+10*audio.playbackRate);
   if(b-a<.08)return toast('请先回到歌曲中间，或选择 A/B 片段。');
   open({a,b,label:region?.b?'A/B 选段':'当前位置',text:''})
  };
  $('takeHistory').onchange=()=>{stop();select($('takeHistory').value)};
  $('takeStart').onclick=record;$('takeCancel').onclick=()=>stop('录制已取消');
  $('takeStop').onclick=()=>stop();
  $('hearOriginal').onclick=()=>listen('ref');$('hearTake').onclick=()=>listen('voice');$('hearBoth').onclick=()=>listen('both');
  $('takeRetry').onclick=()=>analyze(session.take);
  $('takeKeep').onclick=()=>save();$('takeDelete').onclick=()=>remove();
  $('takeDownload').onclick=()=>{
   const t=session.take,a=document.createElement('a');
   a.href=URL.createObjectURL(t.blob);a.download='UtaStudio-'+t.label+'-'+t.id+'.wav';
   a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000)
  };
  $('takeDelay').oninput=$('takeOctave').onchange=()=>{
   try{localStorage.setItem('uta-latency',$('takeDelay').value)}catch{}
   stop();render()
  };
  $('delayReset').onclick=()=>{$('takeDelay').value=0;$('takeDelay').oninput()};
  $('takeGraph').onclick=e=>{
   if(session.op&&!session.playing)return;
   const t=clamp((e.offsetX-38)/(e.currentTarget.clientWidth-54),0,1)*session.data.duration;
   listen(session.take?'both':'ref',Math.max(0,t-.45),Math.min(t+1.4,session.data.duration))
  };
  window.addEventListener('resize',()=>{if(session)draw()});
  window.addEventListener('pagehide',close);
  document.addEventListener('visibilitychange',()=>{
   if(document.hidden&&session?.op&&(session.mic||session.playing))stop('已停止，切回页面后可重新开始')
  })
 }
 async function open(segment){
  if(session||!audio)return;
  if(busy)return toast('请等待当前分析任务完成。');
  Practice.cancelWait();audio.pause();Rehearsal.save();
  const target={...segment,key:Sound.key,rate:audio.playbackRate,lead:0,song:songKey()};
  const s=session={target,original:{track,time:pos(),key:Sound.key},takes:[],op:null};
  const guide=$('takeGuide');guide.replaceChildren();
  for(const [k,label] of [['backing','伴奏'],['mixer','当前混音'],['mix','原曲'],['vocals','人声']])
   if(players[k])guide.add(new Option(label,k));
  guide.add(new Option('清唱','dry'));
  if(track==='mixer')guide.value='mixer';
  dialog.showModal();dialog.scrollTop=0;
  s.takes=[...(memory.get(target.song)||[])];
  select('');
  try{
   const saved=await store('list',target.song);
   if(session!==s)return;
   for(const t of saved)if(!s.takes.some(x=>x.id===t.id))s.takes.push(t);
   historyList()
  }catch{if(session===s)message('浏览器不支持保存，可下载 WAV。')}
 }
 function message(text=''){$('takeState').textContent=text}
 function historyList(){
  const el=$('takeHistory'),s=session;
  el.replaceChildren(new Option('本次选段 · '+s.target.label,''));
  for(const t of [...s.takes].sort((a,b)=>b.id-a.id)){
   const date=new Date(t.id).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'});
   el.add(new Option((t.kept?'已保留':'临时')+' · '+t.label+' · '+date,t.id))
  }
  el.value=s.take?.id||'';el.hidden=!s.takes.length
 }
 function select(id){
  const t=session.take=session.takes.find(v=>v.id===+id);
  const o=current();
  $('takeLine').textContent=o.label;
  $('takeInfo').textContent=fmt(o.a)+' – '+fmt(o.b)+'　'+tuning(o);
  $('takeText').textContent=o.text||'';
  $('takeOctave').value=t?.octave||0;
  $('takeDelay').value=t?.latency??(localStorage.getItem('uta-latency')||0);
  $('takeDelete').textContent='删除';
  historyList();render();controls()
 }
 function controls(){
  const s=session,t=s.take,locked=!!s.op;
  for(const b of dialog.querySelectorAll('button,select,input'))b.disabled=locked;
  $('takeClose').disabled=$('takeStop').disabled=$('takeCancel').disabled=false;
  $('takeStop').hidden=!s.playing;$('takeCancel').hidden=!s.mic;
  $('takeLevel').hidden=!s.mic;
  for(const id of ['hearTake','hearBoth','takeKeep','takeDelete','takeDownload','takeAdjust'])$(id).hidden=!t;
  $('takeKeep').textContent=t?.kept?'已保留':'保留录音';
  $('takeKeep').disabled=locked||!!t?.kept;
  $('takeRetry').hidden=!t||!!t.result;
  $('takeStart').hidden=!!s.mic;
  $('takeStart').innerHTML=icon('mic')+(t?'再录一次':'开始录音');
  const length=(current().b-current().a)/current().rate;
  if(!locked&&(length>120||length<.08)){
   $('takeStart').disabled=true;
   message('请调节倍速或选择实际时长 0.08～120 秒的片段。')
  }
 }
 function render(){
  const s=session,t=current(),delay=+$('takeDelay').value;
  $('delayText').textContent=delay+' ms';
  const data=s.data=TakeCompare.series(d,t,delay/1000,+$('takeOctave').value);
  $('takeEngine').textContent=t.result?.engine||'';
  const hasRef=data.ref.some(Boolean),hasVoice=data.voice.some(Boolean);
  $('takeNoPitch').hidden=hasRef||hasVoice;
  $('takeNoPitch').textContent='暂无音高曲线';
  const box=$('takeMetrics');box.hidden=!t.result;box.replaceChildren();
  const delta=v=>v==null?'—':v===0?'同步':(v>0?'晚 ':'早 ')+seconds(Math.abs(v));
  for(const [label,v] of [['平均绝对偏差',data.deviation==null?'—':data.deviation+' 音分'],['起音',delta(data.onset)],['我的最高音',pitchName(data.peak)],['长音波动',data.scatter==null?'—':data.scatter+' 音分'],['收尾',delta(data.tail)],['可比时长',seconds(data.matched)]]){
   const tile=document.createElement('div'),value=document.createElement('strong');
   if(label==='长音波动')tile.title='原唱维持同一音高至少 0.4 秒时，取最长可比段，计算录音音高的标准差。自然颤音也会产生波动。';
   value.textContent=v;tile.append(label,value);box.append(tile)
  }
  $('takeHint').textContent=!hasRef?'本段没有清晰的原唱音高。可先录音，或在曲库追加音高分析后再对比。':
   !t.result?'绿线为原唱音高。点击曲线试听片段，录音前有两秒准备时间。':
   !hasVoice?'未检出清晰的录音音高，请检查麦克风、音量或补偿设置。':
   '仅统计双方音高较可靠的稳定片段。起音和收尾按可检测的人声估算，设备延迟、滑音和颤音可能影响结果。';
  const links=$('takeSpans');links.replaceChildren();
  const spans=[...data.spans].sort((a,b)=>(b.b-b.a)-(a.b-a.a)).slice(0,4).sort((a,b)=>a.a-b.a);
  if(spans.length)links.append('重点回听');
  for(const p of spans){
   const btn=document.createElement('button');
   btn.textContent=p.a.toFixed(2)+'s · '+(p.diff>0?'偏高 ':'偏低 ')+Math.abs(p.diff)+' 音分';
   const from=Math.max(0,p.a-.4),to=Math.min(data.duration,p.b+.4);
   btn.onclick=()=>listen('both',from,to);
   const again=document.createElement('button');
   again.textContent='重练';again.className='again';again.title='用这段前后各 0.4 秒的范围重新录音';
   again.onclick=()=>{
    const {song,key,rate,text}=t;
    const a=t.a+from*rate,b=t.a+to*rate;
    s.target={song,key,rate,text,a,b,lead:0,label:'难点 '+fmt(a)};
    select('');message('已选中难点，点开始录音重练')
   };
   links.append(btn,again)
  }
  draw()
 }
 function draw(){TakeCompare.draw($('takeGraph'),session.data)}
 function head(time){
  const el=$('takeHead');el.hidden=false;
  el.style.left=(38+($('takeGraph').clientWidth-54)*clamp(time/session.data.duration,0,1))+'px'
 }
 function stop(text=''){
  if(!session)return;
  clearTimeout(session.deadline);
  session.op?.abort();session.op=null;session.playing=false;
  session.mic?.release();session.mic=null;
  session.source?.stop();session.source=null;
  audio.pause();$('takeHead').hidden=true;
  message(text);controls()
 }
 function close(){
  if(!session)return;
  stop();
  const {original}=session;
  chooseTrack(original.track);audio.currentTime=original.time;settings();
  if(Sound.key!==original.key||Sound.target!==original.key)Sound.shift(original.key);
  dialog.close();session=null;paint()
 }
 async function prepare(op,id,t,start){
  const ac=Sound.context();await ac.resume();
  if(!active(op))return;
  if(Sound.key!==t.key)await Sound.shift(t.key);
  if(!active(op))return;
  if(Sound.key!==t.key)throw Error('变调失败，请恢复原调后重试。');
  if(id==='dry')return;
  chooseTrack(id);
  if(track!==id)throw Error('无法切换到指定音轨。');
  audio.playbackRate=t.rate;
  audio.currentTime=t.a+start*t.rate;
  const until=performance.now()+12000;
  while(active(op)&&(audio.seeking||audio.readyState<2)){
   if(audio.error||performance.now()>until)throw Error('音轨加载失败，请检查原曲和分轨。');
   await sleep(30)
  }
 }
 // Return the clock position corresponding to the first sung sample.
 async function runGuide(op,t,from,to,dry=false){
  const ac=Sound.context();
  if(!dry)await audio.play();
  if(!active(op))return;
  const elapsed=()=>dry?ac.currentTime-anchor:(pos()-t.a)/t.rate;
  const anchor=dry?ac.currentTime:ac.currentTime-(pos()-t.a)/t.rate;
  const deadline=performance.now()+1000*(to-from)+4000;
  while(active(op)&&elapsed()<to&&(!audio.ended||dry)){
   if(performance.now()>deadline||(!dry&&audio.error)||
      (session.mic&&Math.abs(ac.currentTime-anchor-elapsed())>.35))
    throw Error('播放中断，无法准确对齐。请重新尝试。');
   head(elapsed());await sleep(12)
  }
  if(active(op))audio.pause();
  return anchor
 }
 async function listen(mode,from=0,to=session.data.duration){
  stop();
  const s=session,t=current(),op=s.op=new AbortController();
  s.playing=true;controls();
  try{
   const ac=Sound.context();await ac.resume();if(!active(op))return;
   if(mode!=='voice'){
    message('原唱回听');
    await prepare(op,players.vocals?'vocals':'mix',t,from);
    if(!active(op))return;
    await runGuide(op,t,from,to);
    if(mode==='both')await sleep(350)
   }
   if(!active(op))return;
   if(mode!=='ref'){
    message('录音回听');
    const buf=await ac.decodeAudioData(await t.blob.arrayBuffer());
    if(!active(op))return;
    const src=s.source=ac.createBufferSource(),gain=ac.createGain();
    src.buffer=buf;gain.gain.value=+$('vol').value;src.connect(gain);gain.connect(ac.destination);
    src.onended=()=>{src.disconnect();gain.disconnect()};
    const offset=t.lead+ +$('takeDelay').value/1000,now=ac.currentTime;
    const start=Math.max(0,-offset-from);
    src.start(now+start,Math.max(0,offset+from),Math.max(0,to-from-start));
    while(active(op)&&ac.currentTime-now<to-from){head(from+ac.currentTime-now);await sleep(15)}
   }
   if(active(op))stop()
  }catch(e){if(active(op))stop(e.message||'回听失败，请重试。')}
 }
 async function record(){
  if(session.op)return;
  const s=session,t=current(),guide=$('takeGuide').value,op=s.op=new AbortController();
  const ac=Sound.context();
  s.mic=Capture.create(ac,peak=>{
   if(!active(op))return;
   const level=$('takeLevel').firstElementChild;
   level.style.width=Math.min(100,Math.sqrt(peak)*100)+'%';level.style.background=peak>.98?'#ff8989':''
  },()=>{if(active(op))stop('麦克风已断开')});
  message('准备麦克风…');controls();
  try{
   await prepare(op,guide,t,0);if(!active(op))return;
   await s.mic.begin();if(!active(op))return;
   const length=(t.b-t.a)/t.rate;
   s.deadline=setTimeout(()=>{if(active(op))stop('录音已超时，请检查音频设备。')},(length+8)*1000);
   for(const i of [2,1]){
    message('准备 · '+i);await sleep(1000);if(!active(op))return
   }
   message('正在录音');
   const anchor=await runGuide(op,t,0,length,guide==='dry');
   if(!active(op))return;
   await sleep(550);if(!active(op))return;
   const {lead,blob}=await s.mic.finish(anchor,length);
   if(!active(op))return;
   const {a,b,key,rate,label,text,song}=t;
   const take={id:Date.now(),song,a,b,key,rate,label,text,lead,blob,latency:+$('takeDelay').value,octave:+$('takeOctave').value};
   s.takes.push(take);memory.set(song,s.takes.filter(v=>!v.kept));
   stop();select(take.id);await analyze(take)
  }catch(e){
   if(active(op))stop(({NotAllowedError:'麦克风权限被拒绝，请在浏览器地址栏中允许录音。',NotFoundError:'没有可用的麦克风。',NotReadableError:'无法打开麦克风，请检查设备是否被占用。'})[e.name]||e.message||'录音失败，请重试。')
  }
 }
 async function analyze(t){
  const op=session.op=new AbortController();message('正在本机分析…');controls();
  try{
   const r=await fetch('/recording/analyze',{method:'POST',headers:{'X-VocalScope':'1'},body:t.blob,signal:op.signal});
   const body=await r.json();if(!active(op))return;
   if(!r.ok)throw Error(body.message);
   t.result=body;
   if(t.kept)await store('put',t);
   if(!active(op))return;
   render();stop('已完成 · '+seconds(session.data.duration))
  }catch(e){if(active(op))stop(e.message||'未能分析，可重试或下载录音。')}
 }
 async function save(){
  const t=session.take,op=session.op=new AbortController();controls();
  try{
   const item={...t,kept:true,octave:+$('takeOctave').value,latency:+$('takeDelay').value};
   await store('put',item);Object.assign(t,item);
   memory.set(t.song,(memory.get(t.song)||[]).filter(v=>v.id!==t.id));
   if(active(op)){historyList();stop('已保留在此浏览器')}
  }catch{if(active(op))stop('保存失败，请检查浏览器存储空间或下载 WAV。')}
 }
 async function remove(){
  const s=session,t=s.take;
  if($('takeDelete').textContent!=='确认删除'){$('takeDelete').textContent='确认删除';return}
  const op=s.op=new AbortController();controls();
  try{
   if(t.kept)await store('delete',t.id);
   memory.set(t.song,(memory.get(t.song)||[]).filter(v=>v.id!==t.id));
   s.takes.splice(s.takes.indexOf(t),1);
   if(active(op)){stop('录音已删除');select('')}
  }catch{if(active(op))stop('删除失败，请重试。')}
 }
 return {setup,open,close,get active(){return !!session}}
})();
