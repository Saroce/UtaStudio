'use strict';
const Library=(()=>{
 const labels={original:'原曲',quality:'精细',fast:'快速',solo:'纯人声'};
 const rank={quality:0,fast:1,solo:2,original:3};
 const score=r=>(r.hasStems||r.hasPitch?0:10)+rank[r.mode];
 const methodName={quality:'高精度对齐',fast:'快速分离人声',mix:'原曲对齐',solo:'纯人声',lrc:'LRC 时间轴',saved:'已保存时间轴'};
 const bytes=n=>n>=1024**3?(n/1024**3).toFixed(2)+' GB':Math.max(.1,n/1024**2).toFixed(1)+' MB';
 const shared=rows=>[...new Map(rows.filter(x=>x.sourceFile).map(x=>[x.sourceFile,x.sharedBytes])).values()].reduce((a,b)=>a+b,0);
 const sum=rows=>rows.reduce((n,x)=>n+x.bytes,0)+shared(rows);
 const trashSize=rows=>sum(rows)-shared(rows.filter(r=>allRows.some(v=>!v.removed&&v.sourceFile===r.sourceFile)));
 const title=item=>item.name.replace(/\.[^.]+$/,'');
 const shortDate=n=>new Date(n).toLocaleDateString('zh-CN');
 const normal=s=>s.normalize('NFKC').toLowerCase().trim();
 const hasIssues=v=>Object.keys(v.issues||{}).length>0;
 const missingAudio=v=>v.issues?.source||v.issues?.mapping;
 let allRows=[],groups=[],trash=false,query='',sort='new',mutating=false;
 function group(rows){
  const map=new Map();
  for(const row of rows){
   const key=row.songId||row.id;
   if(!map.has(key))map.set(key,[]);
   map.get(key).push(row)
  }
  return [...map.values()].map(v=>v.sort((a,b)=>score(a)-score(b)))
 }
 function elem(tag,cls,text){
  const el=document.createElement(tag);
  el.className=cls;
  if(text!=null)el.textContent=text;
  return el
 }
 function button(cls,text,action,hint){
  const b=elem('button',cls,text);b.onclick=action;
  if(hint){b.title=hint;b.setAttribute('aria-label',hint)}
  return b
 }
 function shell(heading,html){
  modal(heading,html);
  $('modal').classList.add('catalog');
  $('modal').scrollTop=0
 }
 function failure(e){
  if(!$('modal').open)return notice(e.message);
  let p=$('libError');
  if(!p){p=elem('p','gold');p.id='libError';$('content').prepend(p)}
  p.textContent=e.message
 }
 async function refresh(){
  allRows=await get('/library?all=1');
  groups=group(allRows.filter(r=>!r.removed))
 }
 async function open(){
  trash=false;query='';
  try{await refresh();list()}catch(e){notice(e.message)}
 }
 function list(){
  const removed=allRows.filter(r=>r.removed),active=allRows.filter(r=>!r.removed);
  shell(trash?'最近删除':'本地曲库',
   '<div class="libHead"><span id="libStats"></span><button class="bare" id="libTrash"></button></div>'+
   (trash?'<p>移除的版本保留在本机，可随时恢复。彻底删除后才会释放空间。</p>':
   '<div class="libTools"><label><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg><input type="search" id="libSearch" placeholder="搜索歌名或歌手" aria-label="搜索歌名或歌手"></label><select id="libSort" aria-label="曲库排序"><option value="new">最近添加</option><option value="title">歌曲名称</option><option value="size">占用空间</option></select></div>')+
   '<div id="libList"></div>');
  $('libStats').textContent=trash?removed.length+' 个版本　·　'+(removed.length?bytes(trashSize(removed)):'0 MB'):groups.length+' 首歌　·　'+groups.filter(g=>g[0].hasLyrics).length+' 首有歌词　·　'+bytesTotal(active);
  const broken=groups.filter(g=>g.some(hasIssues)).length;
  if(!trash&&broken)$('libStats').append(elem('span','libWarning',' · '+broken+' 首待修复'));
  const bin=$('libTrash');
  bin.innerHTML=trash?'← 返回曲库':'<svg viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.7" stroke-linecap="round"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/></svg>最近删除'+(removed.length?' ('+removed.length+')':'');
  bin.onclick=()=>{trash=!trash;list()};
  if(trash){
   removed.sort((a,b)=>b.removed-a.removed).forEach(r=>{
    const card=elem('div','libCard');
    const body=elem('div','libInfo');
    body.append(elem('strong','',title(r)),elem('small','',labels[r.mode]+'版　·　'+bytes(r.bytes)+'　·　'+shortDate(r.removed)+' 移除'));
    card.append(body,button('','恢复',()=>change('restore',[r])),button('danger bare','彻底删除',()=>confirmChange('purge',[r],list)));
    $('libList').append(card)
   });
   if(!removed.length)$('libList').append(elem('p','libEmpty','最近删除为空'));
   return
  }
  $('libSearch').value=query;$('libSort').value=sort;
  $('libSearch').oninput=e=>{query=e.target.value;render()};
  $('libSort').onchange=e=>{sort=e.target.value;render()};
  render()
 }
 function bytesTotal(rows){return rows.length?bytes(sum(rows)):'0 MB'}
 function render(){
  const list=$('libList');list.replaceChildren();
  const match=groups.filter(v=>v.some(r=>normal(r.name).includes(normal(query))));
  const recent=v=>Math.max(...v.map(r=>r.created));
  match.sort((a,b)=>sort==='title'?a[0].name.localeCompare(b[0].name,'ja'):sort==='size'?sum(b)-sum(a):recent(b)-recent(a));
  for(const versions of match){
   const item=versions[0],current=versions.find(v=>v.id===d?.id);
   const card=elem('article','libCard'+(current?' selected':''));
   const b=button('entry',null,()=>choose(item,versions),'打开'+title(item)+' · '+labels[item.mode]+'版');
   const mark=elem('span','libMark');mark.innerHTML=icon(current?'mix':'music');
   loadCover(mark,item.id,true);
   const info=elem('span','libInfo');
   const meta=elem('small','',fmt(item.duration,false)+'　·　'+bytes(sum(versions)));
   if(item.hasLyrics)meta.append(elem('span','libLyrics','♪ '+item.lyrics.lines+' 句'));
   if(versions.some(x=>x.hasStems))meta.append(elem('span','','分轨'));
   if(versions.some(x=>x.hasPitch))meta.append(elem('span','','音高'));
   if(versions.some(hasIssues))meta.append(elem('span','libWarning','待修复'));
   info.append(elem('strong','',title(item)),meta);b.append(mark,info);
   const controls=elem('div','libModes');
   const results=versions.filter(v=>v.hasPitch||v.hasStems);
   if(!results.length&&!versions.some(hasIssues))controls.append(button('libVersion','＋ 追加分析',()=>Tasks.options({versions})));
   for(const v of results){
    const choice=button('libVersion',labels[v.mode],()=>choose(v,versions),labels[v.mode]+'版 · '+v.model);
    choice.dataset.version=v.mode;
    choice.setAttribute('aria-pressed',String(v===current));
    controls.append(choice)
   }
   const more=button('bare libMore',versions.some(hasIssues)?'管理与修复':'管理',()=>manage(versions),'管理 '+title(item));
   card.append(b,controls,more);list.append(card)
  }
  if(!match.length)list.append(elem('p','libEmpty',groups.length?'没有匹配的歌曲，试试其他关键词。':'曲库为空，可导入音乐或从最近删除中恢复。'))
 }
 async function choose(item,versions){
  if(missingAudio(item))return manage(versions);
  $('modal').close();
  if(d?.id===item.id)return;
  const same=versions.some(v=>v.id===d?.id);
  try{
   await openSong(item.id,same?document.body.classList.contains('practicing'):null,same);
   if(same)toast('已切换到'+labels[item.mode]+'版')
  }catch(e){notice(e.message)}
 }
 async function appendAnalysis(id){
  try{
   await refresh();
   const versions=groups.find(g=>g.some(r=>r.id===id));
   if(!versions)throw Error('曲库已变化，请重新打开曲库');
   if(versions.some(missingAudio))return manage(versions);
   Tasks.options({versions,preferred:versions.find(r=>r.id===id&&r.hasStems)?.mode})
  }catch(e){notice(e.message)}
 }
 async function restoreFile(version,file){
  if(!file)return;
  if(busy||mutating)return failure(Error('请等待当前任务完成。'));
  if(!file.size||file.size>1024**3)return failure(Error('音乐文件为空或超过 1 GB。'));
  const host=$('content');
  host.inert=true;busy=true;lastId='';clearTimeout(pollTimer);
  $('working').textContent='正在读取文件';$('cancel').disabled=true;
  $('progress').hidden=false;$('meter').value=0;$('percent').textContent='';
  try{
   const query=new URLSearchParams({mode:'original',pitch:'0',repair:version.id,name:file.name});
   const res=await fetch('/analyze?'+query,{method:'POST',headers:{'X-VocalScope':'1'},body:file});
   if(!res.ok)throw Error((await res.json()).message||'校验原文件失败。');
   $('modal').close();notice();$('cancel').disabled=false;
   await statusCheck(true)
  }catch(e){busy=false;$('progress').hidden=true;failure(e)}
  finally{
   host.inert=false;$('cancel').disabled=false;
   clearTimeout(pollTimer);pollTimer=setTimeout(poll,700)
  }
 }
 function manage(versions){
  const r=versions.find(v=>v.id===d?.id)||versions[0];
  shell('管理歌曲','<strong id="libName"></strong><p id="libHint"></p><div id="libList" class="featureList"></div><div class="libActions"></div>');
  $('libName').textContent=title(r);
  $('libHint').textContent='原曲 '+(r.sourceFile?.split('.').pop().toUpperCase()||'')+' · '+(missingAudio(r)?'待检查':bytes(shared(versions)))+'　 /　总计 '+bytes(sum(versions))+'　·　'+fmt(r.duration,false);
  const host=$('libList');
  function row(label,details,actions){
   const box=elem('div','libCard featureRow'),body=elem('div','libInfo');
   body.append(elem('strong','',label),elem('small','',details));
   box.append(body,...actions);host.append(box)
  }
  async function practice(){
   await choose(r,versions);
   if(d?.id!==r.id)return;
   $('lyricPage').click();
   if(!r.hasLyrics)Practice.add()
  }
  const remove=(v,part)=>button('bare danger','清理',()=>confirmClear(v,part,versions),'清理'+({lyrics:'歌词',pitch:'音高',stems:'分轨'}[part]));
  const blocked=versions.some(missingAudio);
  const suspect=versions.find(v=>v.issues?.mapping);
  const restore=versions.find(v=>v.issues?.source||v.issues?.wave||v.issues?.solo);
  if(suspect)row('原曲检查',suspect.issues.mapping,[]);
  else if(restore){
   const picker=elem('input');picker.type='file';picker.hidden=true;picker.accept=$('file').accept;
   picker.onchange=()=>restoreFile(restore,picker.files[0]);
   const hint=restore.issues.source||restore.issues.wave||restore.issues.solo;
   row('修复曲库文件',hint+' 仅接受内容一致的原文件，保留歌词、校时和其他分析。',[
    button('','选择原文件修复',()=>{picker.value='';picker.click()}),picker
   ])
  }
  const line=r.lyrics;
  row('歌词练习',line?(methodName[line.method]||'已对齐')+' · '+line.lines+' 句 · 全曲共享':'可选高精度对齐、快速对齐或 LRC',
   blocked?[]:[button('',line?'开始练习':'添加歌词',practice),...(line?[remove(r,'lyrics')]:[])]);
  const ready=versions.filter(v=>v.hasPitch||v.hasStems||v.issues?.pitch||v.issues?.stems);
  for(const v of ready){
   const btns=blocked?[]:[button('','打开',()=>choose(v,versions))];
   if(versions.length>1)btns.push(button('bare danger','移除版本',()=>confirmChange('remove',[v],()=>manage(versions))));
   const groupBox=elem('div','resultBlock');
   const top=elem('div','resultTop'),body=elem('div','libInfo');
   body.append(elem('strong','',labels[v.mode]+'版'+(v.id===d?.id?' · 当前':'')),elem('small','',v.model+' · '+bytes(v.bytes)+' · '+shortDate(v.created*1000)));
   top.append(body,...btns);groupBox.append(top);
   for(const [label,key,part] of [['人声与伴奏','hasStems','stems'],['音高分析','hasPitch','pitch']]){
    if(v.mode==='solo'&&part==='stems')continue;
    const sub=elem('div','resultLine');
    const issue=v.issues?.[part];
    const status=elem('small',issue?'libWarning':v[key]?'libLyrics':'muted',issue?'不完整':v[key]?'已完成':'未保存');
    if(issue)status.title=issue;
    sub.append(elem('span','',label),status);
    if(!blocked)sub.append(v[key]?remove(v,part):button('bare',issue?'重新分析':'追加',()=>Tasks.options({versions,preferred:v.mode})));
    groupBox.append(sub)
   }
   host.append(groupBox)
  }
  if(!ready.length&&!blocked)row('人声分离与音高分析','未保存分轨或音高，可使用曲库原曲追加。',[]);
  const actions=elem('div','featureButtons');
  actions.append(button('green','＋ 追加分析',()=>Tasks.options({versions})));
  if(ready.length&&r.hasLyrics)actions.append(button('','仅保留歌词练习',()=>confirmClear(r,'practice',versions)));
  if(!blocked)host.append(actions);
  document.querySelector('.libActions').append(button('bare','← 返回曲库',list),button('danger','移除整首歌',()=>confirmChange('remove',versions,()=>manage(versions))))
 }
 function confirmClear(r,part,versions){
  const desc={
   stems:['清理分离音轨','仅删除该版本的人声、伴奏和识别缓存。保留原曲、音高与歌词。'],
   pitch:['清理音高分析','仅删除该版本的音高曲线、音符表和分析 CSV。保留原曲、分轨与歌词。'],
   lyrics:['清理歌词','删除本曲所有版本共享的歌词、假名、校时、上一版备份及识别缓存。保留原曲和分析结果。'],
   practice:['仅保留歌词练习','删除本曲所有在用版本的人声、伴奏、音高数据和识别缓存。保留原曲、歌词及校时。']
  }[part];
  shell(desc[0]+'？','<strong id="libName"></strong><p id="libHint"></p><p class="gold">清理会立即释放空间，无法从最近删除恢复。</p><div class="libActions"></div>');
  $('libName').textContent=title(r)+(['stems','pitch'].includes(part)?' · '+labels[r.mode]+'版':'');
  $('libHint').textContent=desc[1];
  const cancel=button('','取消',()=>manage(versions));cancel.focus();
  document.querySelector('.libActions').append(cancel,button('danger confirmChange','确认清理',async()=>{
   if(mutating)return;
   mutating=true;
   const wasPractice=document.body.classList.contains('practicing');
   const playing=versions.find(v=>v.id===d?.id);
   const root=$('content');root.inert=true;
   try{
    if(playing){audio.pause();Practice.clear()}
    const res=await fetch('/library',{method:'POST',headers:{'X-VocalScope':'1','Content-Type':'application/json'},body:JSON.stringify({action:'clear',id:r.id,part,revision:r.lyrics?.revision})});
    if(!res.ok)throw Error((await res.json()).message);
    await refresh();
    if(playing)await openSong(playing.id,part==='lyrics'?false:wasPractice,true);
    if($('modal').open)manage(groups.find(g=>g[0].songId===r.songId));
    $('libHint')?.prepend('已清理　')
   }catch(e){failure(e)}
   finally{mutating=false;root.inert=false}
  }));
  cancel.focus()
 }
 function confirmChange(action,rows,cancel){
  const purge=action==='purge',r=rows[0];
  const last=!allRows.some(v=>v.songId===r.songId&&!rows.includes(v));
  shell(purge?'彻底删除这个版本？':'移到最近删除？','<strong id="libName"></strong><p id="libHint"></p><div class="libActions"></div>');
  $('libName').textContent=title(r)+' · '+rows.map(v=>labels[v.mode]+'版').join('、');
  $('libHint').textContent=purge?
   '将永久删除该版本的分轨和分析数据（'+bytes(r.bytes+(last?r.sharedBytes||0:0))+'）。'+(last&&r.hasLyrics?'这是最后一个版本，歌词与校时将一并删除。':'')+'此操作无法撤销，原始音乐文件会保留。':
   '将移除 '+rows.length+' 个分析版本，可在「最近删除」恢复。原始音乐和歌词均会保留。';
  const first=button('','取消',cancel);
  document.querySelector('.libActions').append(first,button('danger confirmChange',purge?'确认彻底删除':'确认移除',()=>change(action,rows)));
  first.focus()
 }
 async function change(action,rows){
  if(mutating)return;
  mutating=true;
  const current=rows.some(r=>r.id===d?.id);
  const wasPractice=document.body.classList.contains('practicing');
  const root=$('content');
  root.inert=true;
  try{
   const res=await fetch('/library',{method:'POST',headers:{'X-VocalScope':'1','Content-Type':'application/json'},body:JSON.stringify({action,ids:rows.map(v=>v.id),removed:rows[0].removed})});
   if(!res.ok)throw Error((await res.json()).message);
   await refresh();
   if(current&&action==='remove'){
    const same=groups.find(g=>g[0].songId===rows[0].songId);
    if(same)await openSong(same[0].id,wasPractice,true);
    else if(groups.length)await openSong(groups[0][0].id);
    else emptyStudio()
   }else if(!d&&groups.length)await openSong(groups[0][0].id);
   if(action==='restore')trash=false;
   if($('modal').open)list();
   const message=action==='restore'?'版本已恢复':action==='remove'?'已移到最近删除':'已彻底删除';
   if($('modal').open){
    const msg=elem('span','libFeedback',message);
    msg.setAttribute('role','status');$('libStats').prepend(msg);
    setTimeout(()=>msg.remove(),2400)
   }else toast(message)
  }catch(e){failure(e)}
  finally{mutating=false;root.inert=false}
 }
 return {open,group,appendAnalysis}
})();
