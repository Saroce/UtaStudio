'use strict';
const Tasks=(()=>{
 const analysisUI='<div class="optionBody" id="analysisOptions">'+
  '<select id="splitMode" aria-label="分析模式"><option value="quality">精细分离 · BS-RoFormer</option><option value="fast">快速分离 · Kim Vocal 2</option><option value="solo">已有纯人声 · 只分析音高</option></select>'+
  '<label class="checkLine"><input type="checkbox" id="withPitch" checked>同时分析音高</label><p id="splitInfo"></p></div>';
 const lyricUI='<div class="optionBody" id="lyricOptions">'+
  '<button id="pickLyrics">＋ 选择 PDF、TXT 或 LRC</button><input id="attached" type="file" hidden accept=".pdf,.txt,.lrc">'+
  '<label class="checkLine"><input id="listenDraft" type="checkbox">没有歌词，用本机 AI 听写</label>'+
  '<select id="alignMode" aria-label="歌词对齐方式"><option value="quality">高精度对齐 · 优先使用精细人声</option><option value="fast">快速对齐 · 不额外分离</option></select>'+
  '<p id="alignInfo"></p></div>';
 const toggle=(id,title,desc)=>'<label class="taskLabel"><input type="checkbox" id="'+id+'"><span><b>'+title+'</b><small>'+desc+'</small></span></label>';
 const cleanName=v=>v.name.replace(/\.[^.]+$/,'');
 const blocked=()=>{if(!busy)return false;if($('modal').open)$('modal').close();toast('请等待当前任务完成');return true};
 function options({song=null,lyrics=null,file=null,method='quality',versions=null,preferred=null}={}){
  if(blocked())return;
  const adding=!!versions,importing=!song&&!adding;
  const audioUI='<button id="drop">选择或拖入音乐文件</button><p>支持 MP3、FLAC、WAV、M4A 等，最长 20 分钟，最大 1 GB。</p>';
  const canLyrics=!adding,canAnalyze=!song;
  modal(importing?'导入音乐':adding?'追加分析':'歌词练习',
   (importing?audioUI:'<strong id="taskSong"></strong>')+
   (canLyrics?'<section class="taskOption">'+(importing?toggle('withLyrics','歌词练习','添加歌词、假名与逐句时间轴'):'')+lyricUI+'</section>':'')+
   (canAnalyze?'<section class="taskOption">'+(importing?toggle('withAnalysis','保存人声与伴奏','可选音高分析，导入后也能追加'):'')+analysisUI+'</section>':'')+
   '<p id="taskSummary"></p><button class="green" id="start"></button>');
  $('modal').classList.add('tasks');
  if(!importing)$('taskSong').textContent=cleanName(song||versions[0]);
  const withText=()=>canLyrics&&(!importing||$('withLyrics').checked);
  const withAnalysis=()=>canAnalyze&&(!importing||$('withAnalysis').checked);
  const analysisMode=()=>withAnalysis()?$('splitMode').value:'original';
  const isAuto=()=>withText()&&$('listenDraft').checked;
  let source=file,lyric=lyrics;
  if(importing){
   $('withLyrics').checked=!!lyric;
   $('drop').onclick=()=>$('file').click();
   $('file').value='';$('file').onchange=()=>{if($('file').files[0]){source=$('file').files[0];paintOptions()}};
  }
  if(canAnalyze){
   if(preferred)$('splitMode').value=preferred;
   if(adding&&!preferred){
    const missing=versions.find(v=>v.hasStems&&!v.hasPitch);
    if(missing)$('splitMode').value=missing.mode
   }
  }
  if(canLyrics){
   $('alignMode').value=method;
   $('pickLyrics').onclick=()=>$('attached').click();
   $('attached').onchange=()=>{if($('attached').files[0]){lyric=$('attached').files[0];$('listenDraft').checked=false;paintOptions()}};
  }
  function paintOptions(){
   const mode=analysisMode(),split=withAnalysis(),text=withText(),auto=isAuto();
   const lrc=text&&!auto&&/\.lrc$/i.test(lyric?.name||'');
   let error='',summary='',doingPitch=false,exists=false;
   if(importing){
    $('drop').textContent=source?source.name:'选择或拖入音乐文件';
    if(source&&(!source.size||source.size>1024**3))error='音乐文件为空或超过 1 GB。';
   }
   if(canAnalyze){
    $('analysisOptions').hidden=!split;
    const old=versions?.find(v=>v.mode===mode);
    const solo=mode==='solo';
    if(importing)$('withAnalysis').nextElementSibling.querySelector('b').textContent=solo?'分析已有纯人声':'保存人声与伴奏';
    $('withPitch').disabled=solo||!!old?.hasPitch;
    if(solo||old?.hasPitch)$('withPitch').checked=true;
    doingPitch=$('withPitch').checked;
    exists=adding&&old?.hasPitch&&(old.hasStems||solo);
    if(old?.hasStems&&!old.hasPitch){$('withPitch').checked=true;$('withPitch').disabled=true;doingPitch=true}
    $('splitInfo').textContent=exists?'已完成此模式的分析，可直接打开。':old?.hasStems?'复用已保存的人声，补充音高分析。':
     solo?'适合清唱或干声录音，不生成伴奏。':old?.hasPitch?'已保留音高，只重新生成人声和伴奏。':
     mode==='quality'?'精细提取人声和伴奏，分析音高时会复核八度。':'更快提取人声和伴奏，适合试听。';
   }
   if(canLyrics){
    $('lyricOptions').hidden=!text;
    $('pickLyrics').textContent=lyric&&!auto?lyric.name:'＋ 选择 PDF、TXT 或 LRC';
    $('alignMode').hidden=lrc||split;
    if(text&&!auto&&lyric&&(!/\.(pdf|txt|lrc)$/i.test(lyric.name)||!lyric.size||lyric.size>12*1024**2))error='请选择 12 MB 以内的 PDF、TXT 或 LRC。';
    const hasVocals=song?.hasStems||song?.mode==='solo';
    const useFine=$('alignMode').value==='quality';
    const reuse=hasVocals&&(song.mode!=='fast'||!useFine);
    $('alignInfo').textContent=lrc?'直接使用 LRC 时间轴，跳过歌词识别。':
     (auto?'听写可能漏字，请复核。':'')+(split?'直接使用本次选择的人声，不重复提取。':reuse?'直接复用已保存的人声。':
     useFine?'优先复用精细人声。没有时临时提取，对齐后自动清理。':'优先复用已有分轨，否则直接用原曲对齐。');
   }
   summary=importing?(!split&&!text?'只保存原曲和波形，不运行 AI。':text&&!split?'保留原曲与歌词，不新增分轨和音高。':'各项处理均在本机完成。'):
    adding?'使用曲库原曲，不改动歌词和校时。':song.hasLyrics?'保存后将替换本曲所有版本的歌词和校时，并备份上一版。':'歌词与校时在本曲所有版本间共享。';
   $('taskSummary').classList.toggle('gold',!!error||!!song?.hasLyrics);
   $('taskSummary').textContent=error||summary;
   $('start').textContent=importing?'确认导入':adding?(exists?'打开已有分析':'开始分析'):auto?'开始听写':lrc?'导入时间轴':'开始对齐';
   $('start').disabled=!!error||(importing&&!source)||(text&&!auto&&!lyric);
   $('start').onclick=async()=>{
    if(busy)return;
    const how=split?(mode==='quality'?'quality':'fast'):$('alignMode').value;
    if(song)return Practice.submit(auto?null:lyric,false,how);
    if(exists){$('modal').close();return openSong(versions.find(v=>v.mode===mode).id,false)}
    const id=versions?.[0].id;
    Practice.queued=text?{file:auto?null:lyric,method:how}:null;
    $('modal').close();notice();busy=true;lastId='';$('progress').hidden=false;$('meter').value=0;$('percent').textContent='';$('working').textContent='正在读取文件';$('cancel').disabled=true;
    clearTimeout(pollTimer);
    try{
     const path=adding?'/append/'+id:'/analyze';
     const url=path+'?mode='+mode+'&pitch='+(doingPitch?'1':'0')+(adding?'':'&name='+encodeURIComponent(source.name));
     const r=await fetch(url,{method:'POST',headers:{'X-VocalScope':'1'},body:adding?null:source});
     if(!r.ok)throw Error((await r.json()).message||'导入失败');
     $('cancel').disabled=false;await statusCheck(true)
    }catch(e){notice(e.message);busy=false;Practice.queued=null;$('progress').hidden=true}
    clearTimeout(pollTimer);pollTimer=setTimeout(poll,700)
   }
  }
  $('content').onchange=paintOptions;
  paintOptions()
 }
 return {options}
})();
