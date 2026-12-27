'use strict';
// Summaries stored alongside a kept take contain no waveform or lyric text.
const TrainingReport=(()=>{
 const ms=x=>x==null?'—':(x>0?'+':'')+Math.round(x*1000)+' ms';
 const cents=x=>x==null?'—':Math.round(x)+' 音分';
 const pct=x=>x==null?'—':Math.round(x*100)+'%';
 function summary(data,rows){
  return TakeCompare.phrases(data,rows).map(p=>{
   const {i,a,b,deviation,coverage,matched,partial}=p;
   const timing=p.timing??p.onset;
   const worst=p.spans.reduce((x,y)=>!x||y.b-y.a>x.b-x.a?y:x,null);
   const missing=p.missing.some(v=>v.b-v.a>=.25);
   const weak=p.uncertain.some(v=>v.b-v.a>=.25);
   const issues=[];
   if(coverage==null)issues.push('参考不足');
   else{
    if(weak)issues.push('信号不稳');
    if(missing)issues.push('疑似漏唱');
    if(coverage<.5&&!missing)issues.push('覆盖不足');
    if(Math.abs(timing)>=.12)issues.push(timing>0?'进入偏晚':'进入偏早');
    if(deviation!=null){
     if(worst)issues.push(worst.diff>0?'持续偏高':'持续偏低');
     else if(deviation>=40)issues.push('音准偏差')
    }
   }
   if(!issues.length&&deviation==null)issues.push('可比时长不足');
   const hard=coverage!=null&&(missing||Math.abs(timing)>=.12||deviation>=40||!!(worst&&deviation!=null));
   return {i,a,b,deviation,coverage,matched,timing,partial,hard,issues}
  })
 }
 function latest(takes,rows){
  const found=new Map();
  for(const t of [...takes].sort((a,b)=>b.id-a.id)){
   for(const p of t.summary||[]){
    const row=rows[p.i];
    if(p.partial||found.has(p.i)||!row||row.a!==p.a||row.b!==p.b||p.coverage==null)continue;
    if(!p.hard&&p.deviation==null)continue;
    found.set(p.i,{...p,take:t.id})
   }
  }
  return [...found.values()].filter(p=>p.hard).sort((a,b)=>a.i-b.i)
 }
 function mount(el,items,rows,{retry,drill,hear,book}){
  el.replaceChildren();
  const top=document.createElement('div');top.className='takeRow reportTools';
  const title=document.createElement('strong');
  const weak=items.filter(p=>p.hard);
  const list=document.createElement('div');list.className='reportList';
  title.textContent=book?'本曲难句 · '+weak.length:'逐句报告 · '+items.length+' 句，建议重练 '+weak.length+' 句';
  top.append(title);
  const button=(parent,text,fn)=>{
   const btn=document.createElement('button');btn.textContent=text;btn.onclick=fn;
   parent.append(btn);return btn
  };
  if(weak.length){
   if(!book)button(top,'只看难句',e=>{
    const only=e.currentTarget.textContent==='只看难句';
    e.currentTarget.textContent=only?'全部句子':'只看难句';
    for(const line of list.children)line.hidden=only&&!line.classList.contains('weak')
   });
   const ids=weak.map(p=>p.i);
   button(top,'渐进练这 '+ids.length+' 句',()=>drill(ids)).className='reportTrain'
  }
  el.append(top);
  if(!items.length){
   const hint=document.createElement('p');
   hint.textContent=!rows.length?'添加带时间的歌词后可自动整理难句。':
    '暂无难句。完成单句或整曲录音分析后，会按各句最近一次完整录音更新。';
   el.append(hint);return
  }
  for(const p of items){
   const line=document.createElement('div');line.className='reportLine'+(p.hard?' weak':'');
   const info=document.createElement('div'),title=document.createElement('b'),sub=document.createElement('small');
   title.textContent=String(p.i+1).padStart(2,'0')+'　'+rows[p.i].parts.map(v=>v[0]).join('');
   title.lang='ja';
   sub.textContent=(p.partial?'局部 · ':'')+(p.issues.join('、')||'稳定')+'　'+cents(p.deviation)+'　覆盖 '+pct(p.coverage)+'　时差 '+ms(p.timing);
   info.append(title,sub);line.append(info);
   button(line,'对听',()=>hear(p));
   button(line,'重练',()=>retry(p));
   list.append(line)
  }
  const tip=document.createElement('small');
  tip.textContent=book?'取本曲各句最近一次可评估的完整录音。保留录音后，刷新页面仍能查看。':
   '持续偏差、平均偏差 ≥ 40 音分、时差 ≥ 120 ms 或疑似漏唱会标为难句。时差为正表示偏晚。';
  el.append(list,tip)
 }
 function details(el,data){
  const h=data.hold,fields=[['有效人声覆盖',pct(data.coverage)],['整体时差',ms(data.timing)],['未对齐偏差',cents(data.rawDeviation)]];
  if(h)fields.push(['长音中心偏差',cents(h.offset)],['长音漂移',cents(h.drift)],['颤音频率 / 幅度',h.vibratoHz?Number(h.vibratoHz).toFixed(1)+' Hz / '+cents(h.vibratoDepth):'未检出稳定周期']);
  el.replaceChildren();
  for(const [label,value] of fields){
   const div=document.createElement('div'),b=document.createElement('strong');
   b.textContent=value;div.append(label,b);el.append(div)
  }
 }
 return {summary,latest,mount,details}
})();
if(typeof module!=='undefined')module.exports=TrainingReport;
