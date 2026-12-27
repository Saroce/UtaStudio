'use strict';
const Timing=(()=>{
 function parse(text){
  const value=text.normalize('NFKC').trim();
  if(/^\d{1,4}(?:\.\d{1,2})?$/.test(value))return Number(value);
  const m=value.match(/^(\d{1,2}):([0-5]?\d)(?:\.(\d{1,2}))?$/);
  return m?(Number(m[1])*6000+Number(m[2])*100+Number((m[3]||'').padEnd(2,'0')))/100:NaN
 }
 const encode=parts=>parts.map(([w,k])=>k?'['+w+'|'+k+']':w).join('');
 function decode(line){
  const parts=[];let at=0;
  for(const m of line.matchAll(/\[([^\[\]|]+)\|([^\[\]|]+)\]/g)){
   if(m.index>at)parts.push([line.slice(at,m.index),'']);
   parts.push([m[1],m[2]]);at=m.index+m[0].length
  }
  if(at<line.length)parts.push([line.slice(at),'']);
  return parts
 }
 function field(id,label,key){
  return '<div><label for="'+id+'">'+label+'</label><button class="bare stampTime" data-stamp="'+id+'" title="设为当前播放位置">'+(key?'取当前 · '+key:'取当前')+'</button>'+
   '<div class="fine"><button aria-label="'+label+'时间提前 0.05 秒" data-bump="'+id+'" data-step="-1">−</button>'+
   '<input id="'+id+'" type="text" placeholder="'+(key?'00:00.00':'自动')+'" autocomplete="off" spellcheck="false">'+
   '<button aria-label="'+label+'时间推后 0.05 秒" data-bump="'+id+'" data-step="1">＋</button></div></div>'
 }
 function open({i,rows,message,reviewHint,canUndo,canRedo,estimate,save,preview,seek,close,watch,review}){
  const r=rows[i],song=d,modalEl=$('modal');
  modal('第 '+String(i+1).padStart(2,'0')+' 句 · 校准',
   '<div class="row timingHistory"><button id="undoLyrics">撤销</button><button id="redoLyrics">重做</button>'+
   '<button id="restorePrevious">恢复上一版</button><i></i><button id="allReviews">集中复核</button><button id="watchPitch">查看音高</button></div>'+
   '<div id="restorePanel" hidden><p>恢复本曲上一份共享歌词与校时，当前未保存的修改会丢失。</p><button id="confirmRestore">确认恢复</button></div>'+
   (reviewHint?'<div class="row timingModes"><p id="reviewHint" class="gold"></p><label><input type="checkbox" id="clearReview"> 已复核，保存后清除标记</label></div>':'')+
   '<textarea id="editLine" lang="ja" rows="2" aria-label="歌词和读音"></textarea>'+
   '<div class="row translationEdit"><textarea id="translation" rows="1" placeholder="译文（可选）" aria-label="译文"></textarea>'+
   '<button id="swapLyrics">互换原译</button></div>'+
   '<label id="swapOthers" hidden><input type="checkbox" id="swapAll"> 同时互换本曲其他双语句的前两行</label>'+
   '<p>用 [漢字|かんじ] 标注读音。保存后会同步到本曲的所有版本。</p>'+
   '<section class="waveTiming"><div class="row"><b id="waveSource"></b><span id="timingRange"></span><i></i>'+
   '<button id="listenCursor">从白线听</button><span id="timingClock"></span></div>'+
   '<div class="timingChart"><canvas id="waveTiming" aria-label="拖动绿色边界，点击定位"></canvas><i id="timingCursor"></i></div>'+
   '<p>拖动绿色边界调整起止，点击波形定位。每次微调 0.05 秒。</p></section>'+
   '<div class="group timeFields">'+field('startTime','开始','I')+field('endTime','结束','O')+field('practiceEnd','练习结束','')+'</div>'+
   '<div class="row timingModes"><label><input type="checkbox" id="linkPrevious"> 联动上句结束</label>'+
   '<label><input type="checkbox" id="shiftRest"> 本句及后续平移</label><label><input type="checkbox" id="shiftAll"> 整首平移</label></div>'+
   '<p>练习结束点仅用于练唱和录音，留空则按练习设置处理。<button class="bare" id="useEstimate">填入估计句尾</button></p>'+
   '<details id="structure"><summary>拆句、合句或插入歌词</summary>'+
   '<div class="row timingModes"><select id="lineAction" aria-label="编辑歌词行">'+
   '<option value="">仅编辑本句</option><option value="split">拆分本句</option><option value="merge">合并下一句</option>'+
   '<option value="before">在本句前插入</option><option value="after">在本句后插入</option></select>'+
   '<button id="splitHere" hidden>按歌词光标拆分</button></div>'+
   '<p id="structureHelp"></p><div id="lineExtra" hidden>'+
   '<textarea id="extraText" rows="2" aria-label="新句歌词" placeholder="新句歌词和读音"></textarea>'+
   '<textarea id="extraTranslation" rows="1" aria-label="新句译文" placeholder="新句译文（可选）"></textarea>'+
   '<div class="group timeFields">'+field('extraStart','新句开始','')+field('extraEnd','新句结束','')+'</div>'+
   '</div></details>'+
   '<div id="overlapBox" hidden><p class="gold" id="overlapNote"></p><label><input type="checkbox" id="allowOverlap"> 允许与相邻歌词重叠</label></div>'+
   '<div id="bad" class="gold" role="alert"></div><div class="row timingActions">'+
   '<button id="previewLine">试听</button><button id="previewContext">带前后听</button><i></i><button id="savePrev" title="保存并切换到上一句">保存 · 上一句</button><button id="saveNext" title="保存并切换到下一句">保存 · 下一句</button>'+
   '<button id="saveTime" class="green">保存</button></div>');
  modalEl.classList.add('timing');
  modalEl.scrollTop=0;
  if(reviewHint)$('reviewHint').textContent=reviewHint;
  const start=$('startTime'),end=$('endTime'),cut=$('practiceEnd'),whole=$('shiftAll'),rest=$('shiftRest');
  const link=$('linkPrevious'),bad=$('bad'),line=$('editLine'),translation=$('translation');
  const action=$('lineAction'),extraStart=$('extraStart'),extraEnd=$('extraEnd');
  const extraText=$('extraText'),extraTranslation=$('extraTranslation'),allow=$('allowOverlap');
  const graph=$('waveTiming'),cursor=$('timingCursor'),clock=$('timingClock');
  const abort=new AbortController();
  const shifted=()=>whole.checked||rest.checked;
  const values=new Map([[start,r.a],[end,r.b],[cut,r.practiceEnd]]);
  const read=el=>{
   const initial=values.get(el);
   return initial!=null&&el.value===fmt(initial)?initial:parse(el.value)
  };
  for(const [el,v] of values)el.value=v==null?'':fmt(v);
  line.value=encode(r.parts);translation.value=r.translation||'';
  $('allReviews').onclick=()=>{
   if(line.value!==encode(r.parts)||translation.value!==(r.translation||'')||
      read(start)!==r.a||read(end)!==r.b||cut.value!==(r.practiceEnd==null?'':fmt(r.practiceEnd))||
      action.value||$('clearReview')?.checked||link.checked){
    bad.textContent='请先保存当前修改，或关闭校准窗后再进入集中复核。';return
   }
   review()
  };
  $('swapLyrics').disabled=!translation.value.trim();
  let swapped=false,swappedText='',savedRuby=line.value;
  function validateSwap(){$('swapLyrics').disabled=!line.value.trim()||!translation.value.trim()}
  line.oninput=translation.oninput=validateSwap;
  $('swapLyrics').onclick=()=>{
   const [first,...others]=translation.value.trim().split('\n');
   const previous=decode(line.value.trim()).map(p=>p[0]).join('');
   if(!swapped)savedRuby=line.value;
   line.value=swapped&&first===decode(savedRuby).map(p=>p[0]).join('')?savedRuby:first;
   translation.value=[previous,...others].join('\n');
   swapped=!swapped;swappedText=line.value;
   $('swapOthers').hidden=!swapped||!rows.some((v,k)=>k!==i&&v.translation);
   if(!swapped)$('swapAll').checked=false
  };
  let manualEnd=end.value,manualCut=cut.value;
  let left=Math.max(0,r.a-1.5),right=Math.min(d.duration,r.b+1.5);
  let data={a:0,b:d.duration,wave:d.wave},drag=null,frame=0,done=false;
  const x=t=>clamp((t-left)/(right-left),0,1)*graph.clientWidth;
  const time=e=>left+clamp((e.clientX-graph.getBoundingClientRect().left)/graph.clientWidth,0,1)*(right-left);
  function draw(){
   if(done||!graph.clientWidth)return;
   const g=canvas(graph),w=graph.clientWidth,h=graph.clientHeight,a=read(start),b=read(end);
   const count=data.wave.length,scale=count/(data.b-data.a);
   if(b>a){g.fillStyle='#1a3932';g.fillRect(x(a),0,x(b)-x(a),h)}
   for(let j=0;j<w;j+=2){
    const from=(j/w*(right-left)+left-data.a)*scale,to=from+2*(right-left)/w*scale;
    let amp=0;
    for(let k=Math.max(0,Math.floor(from));k<Math.min(count,to);k++)amp=Math.max(amp,data.wave[k]);
    const size=Math.max(1,amp/100*(h-14));
    g.fillStyle=j>=x(a)&&j<x(b)?'#76d7ae':'#64758b';
    g.fillRect(j,(h-size)/2,1.3,size)
   }
   for(const el of [start,end,cut]){
    const t=read(el);
    if(!(t>=left&&t<=right))continue;
    g.fillStyle=el===cut?'#ffbd6d':'#a6ffe2';
    g.fillRect(x(t)-1,0,2,h);g.fillRect(x(t)-4,el===cut?h-7:0,8,7)
   }
   $('timingRange').textContent=fmt(left,false)+' – '+fmt(right,false);
   progress()
  }
  function progress(){
   const t=pos();
   cursor.hidden=t<left||t>right;
   if(!cursor.hidden)cursor.style.left=x(t)+'px';
   clock.textContent=fmt(t);
   $('listenCursor').textContent=audio.paused?(cursor.hidden?'从左端听':'从白线听'):'暂停';
   $('previewLine').textContent=audio.paused?'试听':'暂停'
  }
  function animate(){
   cancelAnimationFrame(frame);
   if(done)return;
   progress();if(!audio.paused)frame=requestAnimationFrame(animate)
  }
  $('waveSource').textContent='全曲波形';
  if(right-left<=120)fetch('/lyrics/'+song.id+'?timing=1&a='+left+'&b='+right,{signal:abort.signal})
   .then(res=>res.ok?res.json():null).then(result=>{
    if(done||!result?.wave?.length)return;
    data=result;$('waveSource').textContent=result.source==='vocals'?'人声波形':'原曲波形';draw()
   }).catch(()=>{});
  function changed(){
   if(shifted()){
    const delta=read(start)-r.a;
    end.value=Number.isFinite(delta)?fmt(Math.min(d.duration,r.b+delta)):'';
    cut.value=Number.isFinite(delta)&&r.practiceEnd!=null?fmt(Math.min(d.duration,r.practiceEnd+delta)):''
   }
   bad.textContent='';allow.checked=false;checkOverlap();draw()
  }
  function mode(e){
   const was=end.disabled;
   if(e.target.checked)(e.target===whole?rest:whole).checked=false;
   if(!was&&shifted()){manualEnd=end.value;manualCut=cut.value}
   if(was&&!shifted()){end.value=manualEnd;cut.value=manualCut}
   link.disabled=i===0||whole.checked;
   for(const el of [end,cut]){
    el.disabled=shifted();
    for(const btn of all('[data-bump="'+el.id+'"],[data-stamp="'+el.id+'"]'))btn.disabled=el.disabled
   }
   $('useEstimate').disabled=shifted();
   changed()
  }
  whole.onchange=rest.onchange=mode;
  link.disabled=i===0;
  link.onchange=changed;
  const invalid='请输入有效时间，例如 02:34.62。';
  function set(el,t){
   if(el.disabled)return;
   if(!Number.isFinite(t)){bad.textContent=invalid;return}
   el.value=fmt(clamp(t,0,d.duration));changed()
  }
  function bump(el,step){set(el,(el===cut&&!el.value?read(end):read(el))+step*.05)}
  for(const btn of all('[data-bump]'))btn.onclick=()=>bump($(btn.dataset.bump),+btn.dataset.step);
  for(const btn of all('[data-stamp]'))btn.onclick=()=>set($(btn.dataset.stamp),pos());
  for(const el of [...values.keys(),extraStart,extraEnd]){
   el.oninput=changed;
   el.onblur=()=>{const v=read(el);if(Number.isFinite(v))el.value=fmt(v)};
   el.onkeydown=e=>{
    if(!['ArrowUp','ArrowDown'].includes(e.key))return;
    e.preventDefault();bump(el,e.key==='ArrowUp'?1:-1)
   }
  }
  const prev=rows[i-1],nextRow=rows[i+1];
  function checkOverlap(){
   const a=read(start),b=read(end);
   const overPrev=!whole.checked&&!(!link.disabled&&link.checked)&&Review.overlap(prev,{a});
   const overNext=!shifted()&&action.value!=='merge'&&Review.overlap({b},nextRow);
   const warnings=[];
   if(overPrev)warnings.push('与上句重叠 '+overPrev+' 毫秒');
   if(overNext)warnings.push('与下句重叠 '+overNext+' 毫秒');
   $('overlapBox').hidden=!warnings.length;$('overlapNote').textContent=warnings.join(' · ');
   const needsCheck=overPrev>Review.overlap(prev,r)||overNext>Review.overlap(r,nextRow);
   allow.parentElement.hidden=!needsCheck;
   return !needsCheck||allow.checked
  }
  action.querySelector('[value=merge]').disabled=!nextRow;
  let splitDraft=null;
  action.onchange=()=>{
   const op=action.value,split=op==='split',insert=op==='before'||op==='after';
   if(splitDraft&&!split){
    // Leaving a split must never silently discard the second half.
    line.value=line.value===splitDraft.first&&extraText.value===splitDraft.second?
     splitDraft.original:line.value+extraText.value;
    extraText.value='';splitDraft=null;
    if(extraTranslation.value.trim()){
     translation.value=[translation.value,extraTranslation.value].filter(Boolean).join('\n');
     extraTranslation.value='';validateSwap()
    }
   }
   if(op&&shifted()){
    whole.checked=rest.checked=false;mode({target:whole})
   }
   whole.disabled=rest.disabled=!!op;
   $('savePrev').disabled=!!op||i===0;$('saveNext').disabled=!!op||!nextRow;
   $('splitHere').hidden=!split;$('lineExtra').hidden=!split&&!insert;
   extraEnd.closest('.timeFields>div').hidden=split;
   const a=read(start),b=read(end);
   if(split)extraStart.value=fmt((a+b)/2);
   if(insert){
    const t=op==='before'?Math.max(prev?.b||0,a-2):b;
    extraStart.value=fmt(t);extraEnd.value=fmt(op==='before'?a:Math.min(t+2,nextRow?.a??d.duration));
   }
   const help={split:'在上方歌词中放好光标后拆分，或手填两句。新句开始即为拆分时间，原译文留在第一句，可自行分配。',
    merge:'合入下一句的歌词和译文，沿用下一句的练习结束点。下一句为 '+(nextRow?encode(nextRow.parts):''),
    before:'请输入新句并检查起止。若没有空档，可先推迟本句开始。',
    after:'请输入新句并检查起止。若没有空档，可先提前本句结束。'};
   $('structureHelp').textContent=help[op]||'';
   changed()
  };
  $('splitHere').onclick=()=>{
   const j=line.selectionStart,value=line.value;
   if(!value.slice(0,j).trim()||!value.slice(j).trim()){
    bad.textContent='请将光标放在上方歌词的两个词之间。';return
   }
   if(value.slice(0,j).lastIndexOf('[')>value.slice(0,j).lastIndexOf(']')||/[\uD800-\uDBFF]$/.test(value.slice(0,j))){
    bad.textContent='拆分位置应在完整的字与读音标记之间。';return
   }
   if(extraText.value.trim()){bad.textContent='请先清空新句歌词，避免覆盖。';return}
   splitDraft={first:value.slice(0,j).trimEnd(),second:value.slice(j).trimStart(),original:value};
   line.value=splitDraft.first;extraText.value=splitDraft.second;changed()
  };
  function restructure(edited){
   const op=action.value;
   if(!op)return true;
   const row=edited[i],next=edited[i+1];
   const mark=v=>Object.assign(v,{review:true,reviewReason:'行结构已调整，请核对歌词和时间'});
   if(op==='merge'){
    if(!next)return false;
    row.parts.push([' ',''],...next.parts);row.b=Math.max(row.b,next.b);
    row.translation=[row.translation,next.translation].filter(Boolean).join('\n');
    if(next.practiceEnd!=null)row.practiceEnd=next.practiceEnd;else delete row.practiceEnd;
    mark(row);edited.splice(i+1,1);return true
   }
   if(edited.length>=650){bad.textContent='歌词最多 650 句。';return false}
   const split=op==='split',before=op==='before',t=extraText.value.trim();
   if(!t){bad.textContent='请填写新句的歌词。';return false}
   const a=read(extraStart),b=split?row.b:read(extraEnd);
   const lo=split?row.a+.05:before?edited[i-1]?.b||0:row.b;
   const hi=split?row.b:before?row.a:next?.a??song.duration;
   if(!(a>=lo-.000001&&b<=hi+.000001&&b-a>=.049999)){
    bad.textContent='新句时间不足或与相邻歌词重叠，请调整起止时间。';return false
   }
   const added=mark({a,b,parts:decode(t),translation:extraTranslation.value.trim(),autoRuby:!split});
   if(split){
    row.b=a;
    if(row.practiceEnd>a){
     if(row.practiceEnd-a>=.049999)added.practiceEnd=row.practiceEnd;
     delete row.practiceEnd
    }
    mark(row)
   }
   edited.splice(before?i:i+1,0,added);
   return true
  }
  checkOverlap();
  $('useEstimate').hidden=!d.hasPitch;
  $('useEstimate').onclick=()=>{
   const a=read(start),b=read(end);
   if(!(b>a)){bad.textContent=invalid;return}
   const t=estimate({a,b});
   if(t>=b){bad.textContent='没有检测到可跳过的长间奏。';return}
   set(cut,t)
  };
  graph.onpointerdown=e=>{
   if(e.button!==0)return;
   const p=x(time(e));
   const candidates=[start,end,cut].filter(el=>!el.disabled&&read(el)>=left&&read(el)<=right);
   drag=candidates.sort((a,b)=>Math.abs(x(read(a))-p)-Math.abs(x(read(b))-p))[0];
   if(!drag||Math.abs(x(read(drag))-p)>10){drag=null;seek(time(e));progress();return}
   audio.pause();graph.setPointerCapture(e.pointerId)
  };
  graph.onpointermove=e=>{if(drag)set(drag,time(e))};
  graph.onlostpointercapture=()=>{drag=null};
  function times(){
   const a=read(start),b=shifted()?Math.min(d.duration,r.b+a-r.a):read(end);
   if(!Number.isFinite(a)||!Number.isFinite(b)){bad.textContent=invalid;return}
   if(!(a>=0&&b-a>=.049999&&b<=d.duration+.005)){bad.textContent='请检查起止时间';return}
   return [a,b]
  }
  $('listenCursor').onclick=()=>{
   if(!audio.paused)audio.pause();
   else preview(pos()>=left&&pos()<right?pos():left,right);
   animate()
  };
  $('previewLine').onclick=()=>{
   if(!audio.paused){audio.pause();animate();return}
   const t=times();if(!t)return;
   preview(...t);animate()
  };
  $('previewContext').onclick=()=>{
   if(!audio.paused){audio.pause();animate();return}
   const t=times();if(!t)return;
   preview(Math.max(0,t[0]-.5),Math.min(song.duration,t[1]+.5));animate()
  };
  $('watchPitch').hidden=!d.hasPitch;
  $('watchPitch').onclick=()=>{const t=times();if(t)watch(...t)};
  async function submit(action,next){
   let edited;
   if(action==='save'){
    const t=times();if(!t)return;
    const [a,b]=t,text=line.value.trim(),delta=a-r.a;
    if(!text){bad.textContent='请输入日文歌词';return}
    edited=structuredClone(rows);
    if(shifted()){
     for(const v of edited.slice(whole.checked?0:i)){
      v.a=Math.max(0,v.a+delta);v.b=Math.min(d.duration,v.b+delta);
      if(v.practiceEnd!=null)v.practiceEnd=Math.min(v.b,v.practiceEnd+delta)
     }
    }
    if(!link.disabled&&link.checked){
     const prev=edited[i-1];
     prev.b=a;
     if(prev.practiceEnd>a)prev.practiceEnd=a
    }
    const row=edited[i];
    row.a=a;row.b=b;row.translation=translation.value.trim();
    if(text!==encode(row.parts).trim())row.parts=decode(text);
    if($('clearReview')?.checked){row.review=false;delete row.reviewReason}
    if(!shifted()){
     if(!cut.value.trim())delete row.practiceEnd;
     else{
      const v=read(cut);
      if(!(v-a>=.049999&&v<=b)){bad.textContent='练习结束点必须位于本句内。';return}
      row.practiceEnd=v
     }
    }
    if(swapped&&text===swappedText)row.autoRuby=true;
    if(swapped&&$('swapAll').checked){
     edited.forEach((v,k)=>{
      if(k===i||!v.translation)return;
      const [first,...others]=v.translation.split('\n');
      v.translation=[v.parts.map(p=>p[0]).join(''),...others].join('\n');
      v.parts=[[first,'']];v.autoRuby=true
     })
    }
    if(!checkOverlap()){bad.textContent='请消除重叠，或勾选允许重叠。';return}
    if(!restructure(edited))return;
   }
   audio.pause();
   const root=$('content');
   root.inert=true;
   try{await save(action,edited,next)}catch(e){bad.textContent=e.message}
   finally{root.inert=false}
  }
  $('savePrev').disabled=i===0;$('saveNext').disabled=i===rows.length-1;
  $('saveTime').onclick=()=>submit('save',null);
  $('savePrev').onclick=()=>submit('save',i-1);
  $('saveNext').onclick=()=>submit('save',i+1);
  $('undoLyrics').disabled=!canUndo;$('redoLyrics').disabled=!canRedo;
  $('undoLyrics').onclick=()=>submit('undo');
  $('redoLyrics').onclick=()=>submit('redo');
  $('restorePrevious').onclick=()=>{$('restorePanel').hidden=!$('restorePanel').hidden};
  $('confirmRestore').onclick=()=>submit('restore');
  modalEl.addEventListener('keydown',e=>{
   if(e.isComposing||e.ctrlKey||e.altKey||e.metaKey||e.repeat||e.target.matches('input[type=text],textarea'))return;
   if(e.code==='KeyI'||e.code==='KeyO'){e.preventDefault();set(e.code==='KeyI'?start:end,pos())}
  },{signal:abort.signal});
  bad.textContent=message;
  window.addEventListener('resize',draw,{signal:abort.signal});
  draw();
  function stop(){
   if(done)return;
   done=true;abort.abort();cancelAnimationFrame(frame);
   modalEl.classList.remove('timing');close()
  }
  modalEl.addEventListener('close',stop,{signal:abort.signal});
  return stop
 }
 return {open,encode,decode}
})();
