'use strict';
const Batch=(()=>{
 const words=/\.(lrc|pdf|txt)$/i;
 const stem=file=>file.name.replace(/\.[^.]*$/,'').normalize('NFKC').toLowerCase();
 const invalidAudio=file=>!file.size||file.size>1024**3;
 let draft=pair([]),uploads=[],snapshot={jobs:[],paused:false},timer,poll=0,posting=false;
 let commandError='',pitchPreference=true;
 const openNow=()=>$('modal').open&&!!$('queueRows');
 const pending=()=>snapshot.jobs.filter(j=>['waiting','running'].includes(j.state)).length;
 function pair(files){
  const lyrics=new Map(),out=[];
  for(const f of files.filter(f=>words.test(f.name))){
   const key=stem(f);if(!lyrics.has(key))lyrics.set(key,[]);
   lyrics.get(key).push(f)
  }
  for(const file of files.filter(f=>!words.test(f.name))){
   const key=stem(file),matches=lyrics.get(key)||[],lyric=matches[0];
   const error=invalidAudio(file)?'音频为空或大于 1 GB':
    matches.length>1?'同名歌词不止一份，请只选择一份':
    lyric&&(!lyric.size||lyric.size>12*1024**2)?'歌词为空或大于 12 MB':'';
   out.push({file,lyric,error})
  }
  const leftovers=[...lyrics.entries()].filter(([key])=>!out.some(p=>stem(p.file)===key));
  return {out,unused:leftovers.flatMap(([,v])=>v).map(f=>f.name)}
 }
 function setup(){
  $('batchOpen').onclick=()=>open();
  $('modal').addEventListener('close',()=>{if(!$('modal').open)stopRequests()});
  refresh()
 }
 async function refresh(){
  clearTimeout(timer);
  const ticket=++poll;
  try{
   const data=await get('/queue');
   if(ticket!==poll)return;
   snapshot=data;
   // A response may be lost after the service accepted the file. Prefer
   // the authoritative job to a duplicate local upload or retry button.
   const accepted=new Set(data.jobs.map(j=>j.key));
   uploads=uploads.filter(item=>!accepted.has(item.key));
   display();
   if(openNow())$('queueError').textContent=commandError
  }catch{
   if(openNow())$('queueError').textContent='无法读取任务，请检查本机服务是否已更新。'
  }
  if(ticket===poll)timer=setTimeout(refresh,openNow()||pending()||posting?1100:15000)
 }
 async function command(action,key){
  try{
   const r=await fetch('/queue',{method:'POST',headers:{'X-VocalScope':'1'},body:JSON.stringify({action,key})});
   if(!r.ok)throw Error((await r.json()).message);
   commandError='';await refresh();return true
  }catch(e){
   commandError=e.message||'任务操作失败，请重试。';
   if(openNow())$('queueError').textContent=commandError;
   return false
  }
 }
 async function cancelUpload(item){
  item.cancelling=true;
  item.op?.abort();display();
  if(!item.sent||await command('cancel-upload',item.key)){
   uploads=uploads.filter(v=>v!==item)
  }else{
   item.cancelling=false;item.error='未能确认取消，请检查队列或再次取消。'
  }
  display()
 }
 function display(){
  const n=pending()+uploads.filter(v=>!v.error).length;
  const errors=snapshot.jobs.filter(j=>j.state==='error').length+uploads.filter(v=>v.error).length;
  $('batchOpen').querySelector('span').textContent=n?'任务 '+n:errors?'任务 · '+errors+' 失败':'任务';
  $('batchOpen').classList.toggle('hasJobs',!!n);
  if(!openNow())return;
  $('queuePause').textContent=snapshot.paused?'继续队列':'暂停后续';
  $('queueSummary').textContent='待完成 '+n+'　失败 '+errors+'　已完成 '+snapshot.jobs.filter(j=>j.state==='done').length;
  const list=$('queueRows'),scroll=list.scrollTop;
  const focus=document.activeElement?.dataset.queueAction;
  let restore;
  list.replaceChildren();
  function row(key,name,status,error,percent){
   const el=document.createElement('div');el.className='jobRow';
   const label=document.createElement('div'),title=document.createElement('b'),sub=document.createElement('small');
   title.textContent=name;sub.textContent=status;
   if(error)sub.className='gold';
   label.append(title,sub);
   if(percent!=null){
    const meter=document.createElement('progress');meter.max=100;meter.value=percent;label.append(meter)
   }
   el.append(label);list.append(el);
   return (text,action)=>{
    const b=document.createElement('button');b.textContent=text;
    b.dataset.queueAction=key+text;
    if(b.dataset.queueAction===focus)restore=b;
    b.onclick=()=>{b.disabled=true;action()};el.append(b)
   }
  }
  for(const item of uploads){
   const add=row(item.key,item.file.name,item.cancelling?'正在取消':item.error|| (item.op?'正在传送至本机服务':'等待传送'),!!item.error);
   if(item.cancelling)continue;
   if(item.error)add('重试',()=>{item.error='';send()});
   add('取消',()=>cancelUpload(item))
  }
  for(const j of snapshot.jobs){
   const add=row(j.key,j.name,(j.state==='running'?j.progress+'% · ':'')+j.message,j.state==='error',j.state==='running'?j.progress:null);
   if(j.state==='error')add('重试',()=>command('retry',j.key));
   if(['waiting','running','error'].includes(j.state))add(j.state==='error'?'移除':'取消',()=>command('cancel',j.key));
   if(j.id&&j.state!=='running')add('打开',async()=>{
    $('modal').close();
    try{await openSong(j.id)}catch{notice('无法读取该曲，请从曲库检查。')}
   })
  }
  list.scrollTop=scroll;restore?.focus({preventScroll:true})
 }
 async function send(){
  if(posting)return;
  posting=true;
  try{
   let item;
   while((item=uploads.find(v=>!v.error&&!v.cancelling))){
    item.sent=true;item.op=new AbortController();display();
    try{
     const r=await fetch('/queue/add?'+item.params,{method:'POST',headers:{'X-VocalScope':'1'},
      body:new Blob(item.lyric?[item.lyric,item.file]:[item.file]),signal:item.op.signal});
     if(!r.ok)throw Error((await r.json()).message);
     uploads=uploads.filter(v=>v!==item)
    }catch(e){if(!item.cancelling)item.error=e.message||'传送失败'}
    item.op=null;await refresh()
   }
  }finally{posting=false;display()}
 }
 // Bind previews to the selected File objects. Re-selecting a file, even
 // with the same name, starts a new draft with no previously fetched text.
 function stopRequests(){
  for(const {web} of draft.out)if(web?.op){web.op.abort();web.op=null}
 }
 function ready(item){
  return !invalidAudio(item.file)&&(item.web?!!item.web.confirmed:!item.error)
 }
 function options(){
  const {out}=draft;
  $('enqueue').disabled=!out.length||!out.every(ready);
  $('enqueue').textContent='加入队列 · '+out.length+' 首';
  const count=out.filter(p=>p.web&&!p.web.confirmed).length;
  $('batchPending').textContent=count?'还有 '+count+' 首网址歌词待确认':'';
  $('queuePick').textContent=out.some(p=>p.web)?'重新选择文件并清除本批网址':'＋ 选择音乐和同名歌词';
  const mode=$('batchMode').value;
  $('batchPitch').disabled=mode==='original'||mode==='solo';
  $('batchPitch').checked=mode==='solo'||(mode!=='original'&&pitchPreference);
  $('batchMethod').hidden=mode!=='original'||!out.some(p=>p.web||(p.lyric?!/\.lrc$/i.test(p.lyric.name):$('batchAuto').checked));
  if(out.length)draft.settings={mode,pitch:pitchPreference,auto:$('batchAuto').checked,method:$('batchMethod').value}
 }
 function showLines(box,lines){
  box.replaceChildren();
  for(const line of lines){
   const row=document.createElement('div');
   if(line.stanza)row.className='stanza';
   for(const [text,reading] of line.parts){
    if(!reading){row.append(text);continue}
    const ruby=document.createElement('ruby'),rt=document.createElement('rt');
    rt.textContent=reading;ruby.append(text,rt);row.append(ruby)
   }
   box.append(row)
  }
 }
 function songRow(item){
  const row=document.createElement('div');
  row.className='batchSong';
  row.innerHTML='<div class="batchPair"><span></span><button class="batchSource"></button></div>'+
   '<div class="batchWeb" hidden><div class="batchAddress"><input type="url" autocomplete="off" spellcheck="false" placeholder="UtaTen 或 Uta-Net 歌词网址">'+
   '<button class="batchFetch"></button></div><small role="status"></small>'+
   '<div class="batchReview" hidden><strong></strong><small></small><div class="batchLines" lang="ja" tabindex="0"></div>'+
   '<button class="batchAccept green">使用这份歌词</button></div></div>';
  const find=s=>row.querySelector(s);
  const label=find('.batchPair span'),source=find('.batchSource'),panel=find('.batchWeb');
  const input=find('input'),fetchBtn=find('.batchFetch'),status=find('[role=status]'),review=find('.batchReview');
  input.setAttribute('aria-label',item.file.name+' 的歌词网址');
  source.disabled=invalidAudio(item.file);
  function paint(){
   const w=item.web,doc=w?.doc;
   const selected=w?.confirmed,editing=w&&!selected;
   const info=doc?[doc.title||'网址歌词',doc.artist,doc.lines.length+' 句'].filter(Boolean).join(' · '):'';
   const local=item.error||item.lyric?.name||($('batchAuto').checked?'自动听写':'无歌词');
   label.textContent=item.file.name+'　·　'+(!w?local:selected?info:'待确认网址歌词');
   label.classList.toggle('gold',!!item.error&&!w);
   source.textContent=!w?'网址歌词':selected?'更改网址':item.lyric?'改用本地歌词':'取消网址';
   source.setAttribute('aria-expanded',String(!!editing));
   panel.hidden=!editing;
   if(editing){
    if(input.value!==w.url)input.value=w.url;
    fetchBtn.disabled=!w.url.trim();
    fetchBtn.textContent=w.op?'取消获取':doc?'重新获取':'获取预览';
    status.textContent=w.error||(w.op?'正在获取歌词…':item.lyric?'使用网址后，本首不再采用同名歌词。':'');
    status.classList.toggle('gold',!!w.error);
    review.hidden=!doc;
    if(doc){
     find('.batchReview strong').textContent=info;
     find('.batchReview small').textContent=(doc.warnings||[]).join('　');
     showLines(find('.batchLines'),doc.lines)
    }
   }
   if(!editing||!doc){
    find('.batchReview strong').textContent=find('.batchReview small').textContent='';
    find('.batchLines').replaceChildren()
   }
   if(row.isConnected)options()
  }
  source.onclick=()=>{
   if(item.web?.confirmed)item.web.confirmed=null;
   else if(item.web){item.web.op?.abort();item.web=null}
   else item.web={url:''};
   paint();
   if(item.web)input.focus()
  };
  input.oninput=()=>{
   item.web.op?.abort();
   item.web={url:input.value};
   paint()
  };
  input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();if(!item.web.op)fetchBtn.click()}};
  fetchBtn.onclick=async()=>{
   const w=item.web;
   if(w.op){w.op.abort();w.op=null;paint();return}
   const op=w.op=new AbortController();
   w.doc=null;w.error='';paint();
   try{
    const doc=await WebLyrics.fetchPage(w.url.trim(),op.signal);
    if(op.signal.aborted)return;
    if(!doc?.lines?.length)throw Error('未找到歌词，请更换网址。');
    w.doc=doc
   }catch(e){if(!op.signal.aborted)w.error=e.message||'获取失败，请检查网址。'}
   finally{if(w.op===op&&item.web===w){w.op=null;if(row.isConnected&&openNow())paint()}}
  };
  find('.batchAccept').onclick=()=>{
   const w=item.web;
   if(!w?.doc||w.op||w.url!==input.value)return;
   w.confirmed=new Blob([JSON.stringify(w.doc)],{type:'application/json'});
   paint();source.focus()
  };
  paint();return row
 }
 function preview(files){
  stopRequests();
  if(files)draft=pair(Array.from(files));
  const {out,unused}=draft;
  $('queueDraft').hidden=!out.length&&!unused.length;
  const list=$('queueFiles');list.replaceChildren();
  for(const item of out)list.append(songRow(item));
  if(unused.length){
   const info=document.createElement('div');info.className='gold';
   info.textContent='没有匹配的音乐，将跳过 '+unused.join('、');list.append(info)
  }
  options()
 }
 function open(files=[],defaults={}){
  if(Recording.active||Practice.editing)return;
  modal('批量导入与后台任务',
   '<div id="batchPanel"><div class="takeRow"><button id="queuePick">＋ 选择音乐和同名歌词</button>'+
   '<input type="file" multiple id="queueInput" hidden accept="audio/*,.mp3,.m4a,.flac,.wav,.ogg,.wma,.aac,.aiff,.opus,.ape,.lrc,.txt,.pdf"></div>'+
   '<p>自动配对同名歌词，也可逐首填写 UtaTen 或 Uta-Net 网址。每首最多 20 分钟、1 GB。</p>'+
   '<section id="queueDraft"><div id="queueFiles"></div><small id="batchPending" role="status"></small><div class="takeRow">'+
   '<select id="batchMode" aria-label="批量分析"><option value="original">只保存原曲</option><option value="quality">精细分离</option><option value="fast">快速分离</option><option value="solo">已有纯人声</option></select>'+
   '<label><input type="checkbox" id="batchPitch" checked>分析音高</label><label><input type="checkbox" id="batchAuto">无歌词时听写</label>'+
   '<select id="batchMethod" aria-label="对齐模式"><option value="quality">高精度对齐</option><option value="fast">快速对齐</option></select></div>'+
   '<div class="takeRow"><label><input type="checkbox" id="batchReplace">允许覆盖已有歌词和校时</label><button id="enqueue" class="green"></button></div></section>'+
   '<div class="takeRow"><b id="queueSummary"></b><button id="queuePause"></button><button id="queueClear">清除已结束</button></div>'+
   '<div id="queueError" role="alert" class="gold"></div><div id="queueRows"></div>'+
   '<p>传送时请保持页面打开。后台使用已确认的歌词，无需再次联网。暂停仅影响后续处理。暂存上限 4 GB，临时盘需留 1 GB。服务退出后队列清空。</p></div>');
  const settings=files.length?defaults:draft.settings||defaults;
  if(settings.mode)$('batchMode').value=settings.mode;
  if(settings.method)$('batchMethod').value=settings.method;
  $('batchAuto').checked=!!settings.auto;
  pitchPreference=settings.pitch??true;
  $('batchPitch').onchange=()=>{pitchPreference=$('batchPitch').checked;options()};
  $('queuePick').onclick=()=>{$('queueInput').value='';$('queueInput').click()};
  $('queueInput').onchange=e=>{
   if(!e.target.files.length)return;
   $('batchReplace').checked=false;preview(e.target.files)
  };
  $('batchMode').onchange=$('batchMethod').onchange=options;
  $('batchAuto').onchange=()=>{
   const rows=$('queueFiles').querySelectorAll('.batchPair span');
   draft.out.forEach((p,i)=>{
    if(!p.lyric&&!p.web&&!p.error)rows[i].textContent=p.file.name+'　·　'+($('batchAuto').checked?'自动听写':'无歌词')
   });
   options()
  };
  $('enqueue').onclick=()=>{
   const {out}=draft,mode=$('batchMode').value;
   if(!out.length||!out.every(ready))return;
   for(const item of out){
    const {file,web}=item,lyric=web?.confirmed||item.lyric;
    const key=crypto.randomUUID().replaceAll('-','');
    const params=new URLSearchParams({key,mode,name:file.name,lyrics:lyric?.size||0,
     kind:web?'web':lyric?lyric.name.split('.').pop().toLowerCase():$('batchAuto').checked?'auto':'',
     method:mode==='original'?$('batchMethod').value:mode==='quality'?'quality':'fast',
     pitch:mode!=='original'&&$('batchPitch').checked?1:0,replace:$('batchReplace').checked?1:0});
    uploads.push({key,file,lyric,params})
   }
   $('queueInput').value='';$('batchReplace').checked=false;preview([]);send()
  };
  $('queuePause').onclick=()=>command(snapshot.paused?'resume':'pause');
  $('queueClear').onclick=()=>command('clear');
  preview(files.length?files:null);display();refresh()
 }
 return {setup,open,pair}
})();
if(typeof module!=='undefined')module.exports=Batch;
