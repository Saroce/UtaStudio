'use strict';
// All edits go through the same revision-checked save/undo path as calibration.
const Review=(()=>{
 const text=r=>r.parts.map(p=>p[0]).join('');
 const stamp=r=>fmt(r.a)+' – '+fmt(r.b);
 const number=i=>String(i+1).padStart(2,'0');
 const overlap=(prev,next)=>prev&&next?Math.max(0,Math.round(1000*(prev.b-next.a))):0;
 function issue(rows,i){
  const r=rows[i],ms=overlap(r,rows[i+1]);
  return [r.review?r.reviewReason||'请核对时间或文字':'',ms?'与下句重叠 '+ms+' 毫秒':''].filter(Boolean).join(' · ')
 }
 function open({rows,revision,at,message,edit,preview,close,save,canUndo,canRedo,only=true}){
  const host=$('modal'),song=d,abort=new AbortController();
  const issues=rows.map((_,i)=>issue(rows,i));
  const count=issues.filter(Boolean).length;
  let proposal=null,request=null,playing=null,stopped=false;
  modal('歌词复核 · '+count+' 处',
   '<div class="row reviewTools"><label><input type="checkbox" id="pendingOnly"> 只看待复核</label><i></i>'+
   '<button id="reviewUndo">撤销</button><button id="reviewRedo">重做</button><button id="reviewListen">连续试听</button></div>'+
   '<details id="regionReview"><summary>选几句重新对齐</summary>'+
   '<p>保留选区外的歌词与时间。含留白最多 120 秒，使用本机日语对齐模型。先生成预览，确认后再写入。</p>'+
   '<div class="group"><label>开始句<select id="reviewFirst"></select></label><label>结束句<select id="reviewLast"></select></label></div>'+
   '<div class="row reviewTools"><button id="reviewPreview">生成预览</button><button id="reviewApply" class="green" hidden>保存新时间</button><button id="reviewDiscard" hidden>放弃预览</button></div></details>'+
   '<p id="reviewStatus" class="gold" role="status"></p><div id="reviewRows"></div>'+
   '<p>试听会带上前后各 0.5 秒。确认仅清除当前句的复核标记，重叠的时间仍将提示。</p>');
  host.classList.add('reviewPanel');host.scrollTop=0;
  const status=$('reviewStatus'),list=$('reviewRows'),filter=$('pendingOnly'),chain=$('reviewListen');
  const first=$('reviewFirst'),last=$('reviewLast'),go=$('reviewPreview'),apply=$('reviewApply'),discard=$('reviewDiscard');
  const selected=()=>rows.map((_,i)=>i).filter(i=>proposal?i>=proposal.first&&i<=proposal.last:!filter.checked||issues[i]);
  const candidate=i=>proposal?.rows[i-proposal.first]||rows[i];
  const home=issues[at]||!count?at:issues.findIndex(Boolean);
  status.textContent=message;filter.checked=only&&!!count;
  for(const el of [first,last]){
   rows.forEach((r,i)=>el.add(new Option(number(i)+'　'+text(r).slice(0,15),String(i))));
   el.value=String(home)
  }
  first.onchange=()=>{if(+last.value<+first.value)last.value=first.value};
  last.onchange=()=>{if(+first.value>+last.value)first.value=last.value};
  function stopAudio(){
   playing=null;
   if(audio)audio.pause();
   chain.textContent='连续试听';
   for(const btn of list.querySelectorAll('.listening')){btn.classList.remove('listening');btn.textContent='试听'}
  }
  function listen(indices,continuous=false){
   stopAudio();
   let k=0;
   function next(){
    if(stopped||!host.open||d!==song||k===indices.length){stopAudio();return}
    const i=indices[k++],r=candidate(i);
    stopAudio();playing=i;
    const button=$('reviewPlay'+i);
    button.classList.add('listening');button.textContent='停止';
    if(continuous)chain.textContent='停止连听';
    button.closest('.reviewLine').scrollIntoView({block:'nearest'});
    preview(i,Math.max(0,r.a-.5),Math.min(song.duration,r.b+.5),()=>{
     if(playing===i&&!stopped)next()
    })
   }
   next()
  }
  async function commit(action,edited,next){
   stopAudio();
   const root=$('content');
   root.inert=true;
   try{await save(action,edited,next,filter.checked)}catch(e){status.textContent=e.message}
   finally{root.inert=false}
  }
  function render(){
   stopAudio();list.replaceChildren();
   const subset=selected(),locked=!!proposal||!!request;
   first.disabled=last.disabled=filter.disabled=go.disabled=locked;
   $('reviewUndo').disabled=locked||!canUndo;$('reviewRedo').disabled=locked||!canRedo;
   apply.hidden=discard.hidden=!proposal;
   chain.disabled=!subset.length||!!request;
   if(!subset.length){list.textContent='待复核的句子已全部处理。';return}
   for(const i of subset){
    const row=candidate(i),item=document.createElement('article');
    item.className='reviewLine';
    const body=document.createElement('div'),title=document.createElement('strong'),time=document.createElement('span');
    title.textContent=number(i)+'　'+text(row);
    time.textContent=(proposal?stamp(rows[i])+' → ':'')+stamp(row);
    body.append(title,time);
    const reason=proposal?row.reviewReason:issues[i];
    if(reason){const small=document.createElement('small');small.textContent=reason;body.append(small)}
    item.append(body);
    function button(label,fn){
     const btn=document.createElement('button');
     btn.textContent=label;btn.onclick=fn;btn.disabled=!!request;
     item.append(btn);return btn
    }
    button('试听',()=>playing===i?stopAudio():listen([i])).id='reviewPlay'+i;
    if(!proposal){
     button('校准',()=>{stop();edit(i,filter.checked)}).id='reviewEdit'+i;
     if(row.review){
      button('确认',()=>{
       const updated=structuredClone(rows);
       updated[i].review=false;delete updated[i].reviewReason;
       const next=subset.find(k=>k>i&&issues[k])??subset.find(k=>k!==i&&issues[k])??i;
       commit('save',updated,next)
      }).id='reviewConfirm'+i
     }
    }
    if(i===home)item.dataset.anchor='1';
    list.append(item)
   }
   const anchor=list.querySelector('[data-anchor]');
   if(anchor)list.scrollTop=anchor.offsetTop-6
  }
  filter.onchange=render;
  $('reviewUndo').onclick=()=>commit('undo',null,at);
  $('reviewRedo').onclick=()=>commit('redo',null,at);
  chain.onclick=()=>playing==null?listen(selected(),true):stopAudio();
  go.onclick=async()=>{
   if(request||proposal)return;
   request={revision,first:+first.value,last:+last.value};
   status.textContent='正在核对选区，请稍候…';render();
   try{
    const res=await fetch('/lyrics/'+song.id+'?kind=realign',{
     method:'POST',headers:{'X-VocalScope':'1','Content-Type':'application/json'},
     body:JSON.stringify(request),signal:abort.signal
    });
    const candidate=await res.json();
    if(stopped||d!==song)return;
    if(!res.ok)throw Error(candidate.message||'选区对齐失败。');
    if(candidate.revision!==revision||candidate.first!==request.first||candidate.last!==request.last||
       candidate.rows?.length!==request.last-request.first+1)throw Error('预览已过期，请重新打开。');
    proposal=candidate;
    status.textContent=(proposal.source==='mix'?'原曲对齐，伴奏可能影响定位。':'人声对齐。')+' 以下显示原时间 → 新时间，尚未保存。'
   }catch(e){if(!stopped)status.textContent=e.message}
   finally{request=null;if(!stopped)render()}
  };
  discard.onclick=()=>{proposal=null;status.textContent='预览已放弃。';render()};
  apply.onclick=()=>{
   if(!proposal)return;
   const edited=rows.slice();
   edited.splice(proposal.first,proposal.rows.length,...proposal.rows);
   commit('save',edited,proposal.first)
  };
  function stop(){
   if(stopped)return;
   stopped=true;abort.abort();stopAudio();host.classList.remove('reviewPanel');close()
  }
  host.addEventListener('close',stop,{signal:abort.signal});
  render();return stop
 }
 return {open,overlap}
})();
