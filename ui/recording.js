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
 const metadata=({id,song,label,summary,kept})=>({id,song,label,summary,kept});
 const deviceKey=mic=>'uta-latency-'+(mic.stream?.getAudioTracks()[0]?.getSettings().deviceId||'default');
 async function store(action,value){
  const db=await new Promise((resolve,reject)=>{
   const req=indexedDB.open('uta-voice',2);
   req.onupgradeneeded=e=>{
    if(!e.oldVersion)req.result.createObjectStore('takes',{keyPath:'id'}).createIndex('song','song');
    const index=req.result.createObjectStore('summaries',{keyPath:'id'});
    index.createIndex('song','song');
    const cursor=req.transaction.objectStore('takes').openCursor();
    cursor.onsuccess=()=>{const c=cursor.result;if(c){index.put(metadata(c.value));c.continue()}}
   };
   req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)
  });
  try{
   return await new Promise((resolve,reject)=>{
    const tx=db.transaction(['takes','summaries'],['list','get'].includes(action)?'readonly':'readwrite');
    const index=tx.objectStore('summaries');
    if(action==='put')index.put(metadata(value));
    if(action==='delete')index.delete(value);
    const req=action==='list'?index.index('song').getAll(value):tx.objectStore('takes')[action](value);
    tx.oncomplete=()=>resolve(req.result);tx.onabort=()=>reject(tx.error)
   })
  }finally{db.close()}
 }
 function setup(){
  dialog=document.createElement('dialog');dialog.id='takeDialog';dialog.setAttribute('aria-labelledby','takeHeading');
  dialog.innerHTML=`
   <div class="row takeTop"><h2 id="takeHeading">录音对比</h2><i></i><button id="jumpReport" hidden>逐句报告</button><button id="takeClose" class="bare" aria-label="关闭录音对比">${icon('close')}</button></div>
   <div class="takeRow takeSelection"><b id="takeLine"></b><span id="takeInfo"></span><i></i><select id="takeHistory" aria-label="本曲录音"></select></div>
   <div id="takeText" lang="ja"></div>
   <div id="takeImportPanel" hidden>
    <div class="takeRow"><button id="chooseTake">选择本地录音</button><input hidden id="audioTake" type="file" accept="audio/*,.wav,.mp3,.flac,.m4a,.ogg,.webm">
     <label>录音起点偏移（秒）<input id="fileOffset" type="number" value="0" step="0.01" min="-1200" max="1200"></label></div>
    <p class="takeHint">选干声效果更好。默认文件开头对应当前选段起点。录音多出 3 秒前奏填 3，晚 3 秒开始填 −3。请在工作台先选好实际速度与调。</p>
   </div>
   <div class="takeChart">
    <div class="takeRow takeLegend"><span>原唱</span><span>我的录音</span><span>持续偏差 ≥ 50 音分</span><i></i><small id="takeEngine"></small></div>
    <div id="takePlot"><canvas id="takeGraph" aria-label="原唱和我的音高对比，点击定位回听"></canvas><i id="takeHead" hidden></i><p id="takeNoPitch" hidden></p></div>
    <div id="takeMetrics" hidden></div>
    <div id="takeExtra" hidden></div>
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
    <button id="useTiming" hidden>试用估计时差</button>
    <label>音高对比 <select id="takeOctave"><option value="0">同八度</option><option value="12">我低八度唱</option><option value="-12">我高八度唱</option></select></label>
   </div>
   <div class="takeRow takeControls">
    <label>跟唱音轨 <select id="takeGuide"></select></label>
    <button id="takeStart" class="green">${icon('mic')}开始录音</button>
    <button id="takeFinish" class="green" hidden>结束并分析</button><button id="takeCancel" hidden>取消录制</button>
    <div class="takeLevel" hidden id="takeLevel"><i></i></div>
    <span id="takeState" role="status" aria-live="polite"></span>
   </div>
   <div class="takeRow takeUtility"><button id="toggleImport">导入此段录音</button>
    <button id="calibrateMic">延迟校准</button><span id="calibrationValue"></span>
    <i></i><button id="allWeak">本曲难句</button></div>
   <div id="confirmPulse" hidden><p>用扬声器外放三声短提示音，由麦克风测量往返延迟。请调低外放音量，不要佩戴耳机。结果仅适用于当前音频设备组合。</p>
    <button id="startPulse">播放提示音并测量</button></div>
   <p class="takeHint" id="takeHint"></p>
   <div id="takeReport" hidden></div>
   <p class="takeHint">建议戴耳机，避免伴奏录入。录音仅在本机分析，临时录音刷新后清除。保留的录音存在此浏览器，可单独删除。</p>`;
  document.body.append(dialog);
  $('wholeTake').onclick=()=>whole();
  $('fileTake').onclick=()=>whole('import');
  $('weakLines').onclick=()=>whole('book');
  $('allWeak').onclick=()=>{session.book=!session.book;report();dialog.scrollTop=0;draw()};
  $('jumpReport').onclick=()=>{$('takeReport').scrollIntoView({block:'start',behavior:'smooth'})};
  $('takeFinish').onclick=()=>{session.finishEarly=true;$('takeFinish').disabled=true};
  $('toggleImport').onclick=()=>{$('takeImportPanel').hidden=!$('takeImportPanel').hidden};
  $('chooseTake').onclick=()=>{$('audioTake').value='';$('audioTake').click()};
  $('audioTake').onchange=()=>{const f=$('audioTake').files[0];$('audioTake').value='';if(f&&session)importAudio(f)};
  $('calibrateMic').onclick=()=>{$('confirmPulse').hidden=!$('confirmPulse').hidden};
  $('startPulse').onclick=calibrate;
  $('useTiming').onclick=()=>{
   const delay=$('takeDelay');delay.value=+delay.value+Math.round(session.data.timing*1000);
   delay.oninput()
  };
  $('takeClose').onclick=close;dialog.oncancel=e=>{e.preventDefault();if(!session?.writing)close()};
  $('recordRange').onclick=()=>{
   const a=region?.a??pos(),b=region?.b??Math.min(d.duration,a+10*audio.playbackRate);
   if(b-a<.08)return toast('请先回到歌曲中间，或选择 A/B 片段。');
   open({a,b,label:region?.b?'A/B 选段':'当前位置',text:''})
  };
  $('takeHistory').onchange=()=>{stop();session.book=false;choose($('takeHistory').value)};
  $('takeStart').onclick=record;$('takeCancel').onclick=()=>{
   const text=session.mic?'录制已取消':'操作已取消';
   stop(text);historyList()
  };
  $('takeStop').onclick=()=>stop();
  $('hearOriginal').onclick=()=>listen('ref');$('hearTake').onclick=()=>listen('voice');$('hearBoth').onclick=()=>listen('both');
  $('takeRetry').onclick=()=>analyze(session.take);
  $('takeKeep').onclick=()=>save();$('takeDelete').onclick=()=>remove();
  $('takeDownload').onclick=()=>{
   const t=session.take,a=document.createElement('a');
   a.href=URL.createObjectURL(t.blob);a.download='UtaStudio-'+t.label+'-'+t.id+'.wav';
   a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000)
  };
  $('takeDelay').oninput=$('takeOctave').onchange=e=>{
   if(e?.target!==$('takeOctave'))session.manualDelay=true;
   if(session.take)session.take.adjusted=true;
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
 function whole(mode){
  return open({a:0,b:d.duration,label:'整首歌曲',text:''},mode)
 }
 async function open(segment,mode){
  if(session||!audio)return;
  VoiceStudio.close();Practice.stopDrill();
  Practice.cancelWait();audio.pause();Rehearsal.save();
  const target={...segment,key:Sound.key,rate:audio.playbackRate,lead:0,song:songKey()};
  const s=session={target,original:{track,time:pos(),key:Sound.key},takes:[],op:null,book:mode==='book'};
  $('takeImportPanel').hidden=mode!=='import';$('confirmPulse').hidden=true;
  $('fileOffset').value='0';$('calibrationValue').textContent='';message();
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
   historyList();if(s.book&&!s.op)report()
  }catch{if(session===s)message('浏览器不支持保存，可下载 WAV。')}
 }
 function message(text=''){$('takeState').textContent=text}
 function safelyReadLatency(key='uta-latency'){
  try{return +localStorage.getItem(key)||0}catch{return 0}
 }
 async function calibrate(){
  if(session.op)return;
  const s=session,op=s.op=new AbortController(),ac=Sound.context();
  $('confirmPulse').hidden=true;
  s.mic=Capture.create(ac,()=>{},()=>{if(active(op))stop('麦克风已断开')});
  controls();message('正在测量设备延迟…');
  try{
   const delay=await TakeTools.calibrate(ac,s.mic,op.signal);
   if(!active(op))return;
   if(delay==null)return stop('提示音不够清楚，请靠近扬声器或手动调整延迟。');
   try{
    localStorage.setItem(deviceKey(s.mic),delay);
    localStorage.setItem('uta-latency',delay)
   }catch{}
   $('calibrationValue').textContent='实测 '+delay+' ms';
   if(!s.take?.imported){$('takeDelay').value=delay;if(s.take)s.take.adjusted=true}
   stop('已校准。更换输入或输出设备后请重新测量。');render()
  }catch(e){if(active(op))stop(e.name==='NotAllowedError'?'麦克风权限被拒绝。':e.message||'校准失败')}
 }
 function accept(take){
  const s=session;
  s.takes.push(take);memory.set(take.song,s.takes.filter(v=>!v.kept));
  s.book=false;$('takeImportPanel').hidden=true;
  stop();select(take.id);return analyze(take)
 }
 async function importAudio(file){
  if(session.op)return;
  const offset=$('fileOffset').valueAsNumber,t=current();
  if(!Number.isFinite(offset)||Math.abs(offset)>1200)return message('请输入有效的起点偏移。');
  const op=session.op=new AbortController();controls();message('正在读取本地录音…');
  try{
   const {blob,duration}=await TakeTools.decode(file,op.signal);
   if(!active(op))return;
   const {a,b,key,rate,label,text,song}=t;
   if(Math.min((b-a)/rate,duration-offset)-Math.max(0,-offset)<.08)
    throw Error('录音与所选时间没有足够重叠，请核对起点偏移。');
   await accept({id:Date.now(),song,a,b,key,rate,label,text,lead:offset,imported:true,
    blob,latency:0,octave:+$('takeOctave').value})
  }catch(e){if(active(op))stop(e.message||'无法导入这份录音。')}
 }
 async function choose(id){
  const s=session,t=s.takes.find(v=>v.id===+id);
  if(t&&!t.blob){
   const op=s.op=new AbortController();message('读取已保留的录音…');controls();
   try{
    const data=await store('get',t.id);
    if(!active(op))return false;
    if(!data)throw Error('录音已在其他页面删除。');
    Object.assign(t,data);stop()
   }catch(e){if(active(op)){stop(e.message);historyList()}return false}
  }
  select(id);return true
 }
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
  session.preview=null;
  const o=current();
  $('takeLine').textContent=o.label;
  $('takeInfo').textContent=fmt(o.a)+' – '+fmt(o.b)+'　'+tuning(o);
  $('takeText').textContent=o.text||'';
  $('takeOctave').value=t?.octave||0;
  $('takeDelay').value=t?.latency??safelyReadLatency();
  session.manualDelay=false;
  $('takeHeading').textContent=session.book?'本曲难句':'录音对比';
  $('takeDelete').textContent='删除';
  historyList();render();controls()
 }
 function controls(){
  const s=session,t=s.take,locked=!!s.op;
  for(const b of dialog.querySelectorAll('button,select,input'))b.disabled=locked;
  $('takeClose').disabled=!!s.writing;
  $('takeStop').disabled=$('takeCancel').disabled=false;
  $('takeFinish').hidden=true;
  $('takeStop').hidden=!s.playing;$('takeCancel').hidden=!locked||!!s.playing||!!s.writing;
  $('takeCancel').textContent=s.mic?'取消录制':'取消';
  $('takeLevel').hidden=!s.mic;
  for(const id of ['hearTake','hearBoth','takeKeep','takeDelete','takeDownload'])$(id).hidden=!t;
  $('takeAdjust').hidden=false;
  $('takeKeep').textContent=t?.kept?(t.adjusted?'保存校准':t.updateReport?'保存报告':'已保留'):'保留录音';
  $('takeKeep').disabled=locked||!!(t?.kept&&!t.adjusted&&!t.updateReport);
  $('takeRetry').hidden=!t||!!t.result;
  $('takeStart').hidden=!!s.mic;
  $('takeStart').innerHTML=icon('mic')+(t?'再录一次':'开始录音');
  const length=(current().b-current().a)/current().rate;
  if(!locked&&(length>1200||length<.08)){
   $('takeStart').disabled=true;
   message('请调节倍速或选择实际时长 0.08 秒至 20 分钟的片段。')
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
  $('takeExtra').hidden=!t.result;
  $('useTiming').hidden=!t.result||data.timing==null||Math.abs(data.timing)<.01||Math.abs(delay+data.timing*1000)>500;
  if(t.result){
   TrainingReport.details($('takeExtra'),data);
   const summary=TrainingReport.summary(data,Practice.rows());
   // A historical recording can predate the report feature, timed lyrics
   // or pitch analysis. Offer an explicit refresh of its saved summary.
   if(t.kept&&!t.adjusted&&summary.some(p=>p.coverage!=null)&&
      JSON.stringify(summary)!==JSON.stringify(t.summary))t.updateReport=true;
   if(t.kept&&!hasRef&&t.summary?.some(p=>p.coverage!=null)){
    s.preview=summary
   }else{
    t.summary=summary;s.preview=null
   }
   t.latency=delay;t.octave=+$('takeOctave').value
  }
  const delta=v=>v==null?'—':v===0?'同步':(v>0?'晚 ':'早 ')+seconds(Math.abs(v));
  for(const [label,v] of [['平均绝对偏差',data.deviation==null?'—':data.deviation+' 音分'],['起音',delta(data.onset)],['我的最高音',pitchName(data.peak)],['长音波动',data.scatter==null?'—':data.scatter+' 音分'],['收尾',delta(data.tail)],['可比时长',seconds(data.matched)]]){
   const tile=document.createElement('div'),value=document.createElement('strong');
   if(label==='长音波动')tile.title='原唱维持同一音高至少 0.4 秒时，取最长可比段，计算录音音高的标准差。自然颤音也会产生波动。';
   value.textContent=v;tile.append(label,value);box.append(tile)
  }
  $('takeHint').textContent=!hasRef?'本段没有清晰的原唱音高。可先录音，或在曲库追加音高分析后再对比。':
   !t.result?'绿线为原唱音高。点击曲线试听片段，录音前有两秒准备时间。':
   !hasVoice?'未检出清晰的录音音高，请检查麦克风、音量或补偿设置。':
   data.coverage!=null&&data.coverage<.5?'有效人声覆盖不足一半，暂不评价音准。请检查是否漏唱、起点偏移或信号过弱。':
   '曲线保留实际时差。音准按可靠的时间匹配计算，时差为正表示偏晚。颤音幅度为半振幅，仅供练习参考。';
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
  if(t.result){
   for(const [name,list] of [['疑似漏唱',data.missing],['信号待核',data.uncertain]]){
    for(const p of list.filter(v=>v.b-v.a>=.25).slice(0,3)){
     const b=document.createElement('button');b.textContent=name+' '+fmt(p.a);
     b.onclick=()=>listen('both',Math.max(0,p.a-.4),Math.min(data.duration,p.b+.4));links.append(b)
    }
   }
  }
  report();draw()
 }
 function report(){
  const s=session,rows=Practice.rows(),target=$('takeReport');
  $('allWeak').textContent=s.book?(s.take?.summary?'返回本次报告':'进入录音对比'):'本曲难句';
  $('takeHeading').textContent=s.book?'本曲难句':'录音对比';
  const items=s.book?TrainingReport.latest(s.takes,rows):s.preview||s.take?.summary||[];
  dialog.classList.toggle('bookMode',s.book);
  const jump=$('jumpReport');
  jump.hidden=s.book||!items.length;
  jump.textContent='逐句报告 · '+items.filter(p=>p.hard).length+' 句待练 ↓';
  target.hidden=!s.book&&!items.length;
  if(target.hidden)return;
  TrainingReport.mount(target,items,rows,{
   book:s.book,
   drill:ids=>{if(!s.op){close();Practice.drill(ids)}},
   retry:p=>{
    const r=rows[p.i];stop();s.book=false;
    s.target={...s.target,a:r.a,b:r.b,lead:0,text:r.parts.map(v=>v[0]).join(''),label:'第 '+(p.i+1)+' 句'};
    select('');dialog.scrollTop=0;message('已选中这一句，可重新录制')
   },
   hear:async p=>{
    stop();
    if(p.take&&!(await choose(p.take)))return;
    if(session!==s||!s.take)return;
    const t=s.take;
    listen('both',Math.max(0,(p.a-t.a)/t.rate),Math.min(s.data.duration,(p.b-t.a)/t.rate))
   }
  });
  if(s.op)for(const b of target.querySelectorAll('button'))b.disabled=true
 }
 function draw(){if(!session.book)TakeCompare.draw($('takeGraph'),session.data)}
 function head(time){
  const el=$('takeHead');el.hidden=false;
  el.style.left=(38+($('takeGraph').clientWidth-54)*clamp(time/session.data.duration,0,1))+'px'
 }
 function stop(text=''){
  if(!session)return;
  VoiceStudio.detachTake();
  clearTimeout(session.deadline);
  session.op?.abort();session.op=null;session.playing=false;
  session.writing=false;session.finishEarly=false;session.cut=null;
  session.mic?.release();session.mic=null;
  session.source?.stop();session.source=null;
  audio.pause();$('takeHead').hidden=true;
  $('takeText').textContent=current().text||'';
  dialog.classList.remove('taking');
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
  if(session.mic){
   dialog.classList.add('taking');
   dialog.scrollTop=0;
   VoiceStudio.attachTake(session.mic.stream,ac,t,anchor)
  }
  const deadline=performance.now()+1000*(to-from)+4000;
  const rows=Practice.rows();
  let line=0,shown=-1,lastSecond=-1;
  while(active(op)&&elapsed()<to&&(!audio.ended||dry)){
   if(performance.now()>deadline||(!dry&&audio.error)||
      (session.mic&&Math.abs(ac.currentTime-anchor-elapsed())>.35))
    throw Error('播放中断，无法准确对齐。请重新尝试。');
   const at=elapsed(),songTime=t.a+at*t.rate;
   if(session.mic&&at>=.25&&to>=5){
    if(session.finishEarly){session.cut=at;break}
    $('takeFinish').hidden=false;$('takeFinish').disabled=false
   }
   if(session.mic&&Math.floor(at)!==lastSecond){
    lastSecond=Math.floor(at);message('正在录音 · '+fmt(at,false)+' / '+fmt(to,false))
   }
   while(rows[line]&&rows[line].b<=songTime)line++;
   const row=rows[line];
   if(row&&row.a<=songTime&&shown!==line){
    const el=$('takeText');el.replaceChildren();
    for(const [word,kana] of row.parts){
     if(!kana){el.append(word);continue}
     const ruby=document.createElement('ruby'),rt=document.createElement('rt');
     rt.textContent=kana;ruby.append(word,rt);el.append(ruby)
    }
    shown=line
   }else if(shown!==-1&&(!row||row.a>songTime)){
    $('takeText').textContent='';shown=-1
   }
   head(at);await sleep(20)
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
    const src=ac.createBufferSource(),gain=ac.createGain();
    src.buffer=buf;gain.gain.value=+$('vol').value;src.connect(gain);gain.connect(ac.destination);
    src.onended=()=>{src.disconnect();gain.disconnect()};
    const offset=t.lead+ +$('takeDelay').value/1000,now=ac.currentTime;
    const start=Math.max(0,-offset-from);
    const begin=Math.max(0,offset+from),amount=Math.min(buf.duration-begin,to-from-start);
    if(amount<=0)throw Error('此处没有对应的录音，请检查起点偏移。');
    src.start(now+start,begin,amount);s.source=src;
    while(active(op)&&ac.currentTime-now<start+amount){head(from+ac.currentTime-now);await sleep(15)}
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
   if(!s.manualDelay&&(!s.take||s.take.imported)){
    $('takeDelay').value=safelyReadLatency(deviceKey(s.mic));
    $('delayText').textContent=$('takeDelay').value+' ms'
   }
   const length=(t.b-t.a)/t.rate;
   s.deadline=setTimeout(()=>{if(active(op))stop('录音已超时，请检查音频设备。')},(length+8)*1000);
   for(const i of [2,1]){
    message('准备 · '+i);await sleep(1000);if(!active(op))return
   }
   message('正在录音');
   const anchor=await runGuide(op,t,0,length,guide==='dry');
   if(!active(op))return;
   $('takeFinish').hidden=true;
   const recorded=s.cut??length;
   message('正在整理录音…');
   await sleep(550);if(!active(op))return;
   VoiceStudio.detachTake();
   const {lead,blob}=await s.mic.finish(anchor,recorded,op.signal);
   if(!active(op))return;
   const {a,key,rate,text,song}=t,b=s.cut==null?t.b:a+recorded*rate;
   const label=s.cut==null?t.label:'提前结束 · '+fmt(a,false)+'–'+fmt(b,false);
   const take={id:Date.now(),song,a,b,key,rate,label,text,lead,blob,latency:+$('takeDelay').value,octave:+$('takeOctave').value};
   await accept(take)
  }catch(e){
   if(active(op))stop(({NotAllowedError:'麦克风权限被拒绝，请在浏览器地址栏中允许录音。',NotFoundError:'没有可用的麦克风。',NotReadableError:'无法打开麦克风，请检查设备是否被占用。'})[e.name]||e.message||'录音失败，请重试。')
  }
 }
 async function analyze(t){
  const op=session.op=new AbortController();message('正在本机分析…');controls();
  try{
   const body=await TakeTools.analyze(t.blob,op.signal,(i,n)=>message('本机分析 · '+i+' / '+n));
   if(!active(op))return;
   t.result=body;
   render();
   if(t.kept){session.writing=true;controls();await store('put',{...t,updateReport:false});t.updateReport=false}
   if(!active(op))return;
   stop('已完成 · '+seconds(session.data.duration))
  }catch(e){if(active(op))stop(e.message||'未能分析，可重试或下载录音。')}
 }
 async function save(){
  if(session.op||!session.take)return;
  const t=session.take,op=session.op=new AbortController();session.writing=true;controls();
  try{
   const item={...t,kept:true,adjusted:false,updateReport:false,octave:+$('takeOctave').value,latency:+$('takeDelay').value};
   await store('put',item);Object.assign(t,item);
   memory.set(t.song,(memory.get(t.song)||[]).filter(v=>v.id!==t.id));
   if(active(op)){historyList();stop('已保留在此浏览器')}
  }catch{if(active(op))stop('保存失败，请检查浏览器存储空间或下载 WAV。')}
 }
 async function remove(){
  const s=session,t=s.take;
  if(s.op||!t)return;
  if($('takeDelete').textContent!=='确认删除'){$('takeDelete').textContent='确认删除';return}
  const op=s.op=new AbortController();s.writing=true;controls();
  try{
   if(t.kept)await store('delete',t.id);
   memory.set(t.song,(memory.get(t.song)||[]).filter(v=>v.id!==t.id));
   s.takes.splice(s.takes.indexOf(t),1);
   if(active(op)){stop('录音已删除');select('')}
  }catch{if(active(op))stop('删除失败，请重试。')}
 }
 return {setup,open,close,get active(){return !!session}}
})();
