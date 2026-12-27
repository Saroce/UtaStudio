'use strict';
const Melody=(()=>{
 let rows=[],items=[],ranges=[],current=()=>-1,detail=null;
 // Draw, seek and position the playhead against the same time axis.
 const plotLeft=38,plotWidth=graph=>Math.max(1,graph.clientWidth-plotLeft-10);
 function reset(){rows=[];items=[];ranges=[];current=()=>-1;detail=null}
 function setup(){
  const toggle=$('showRanges');
  toggle.checked=localStorage.getItem('uta-show-ranges')==='1';
  toggle.onchange=()=>{
   localStorage.setItem('uta-show-ranges',toggle.checked?'1':'0');
   if(!toggle.checked)collapse();
   for(const el of items)el.querySelector('.lineRange').hidden=!toggle.checked;
   Practice.scrollToLine(false)
  };
  $('highFilter').onchange=filter;
  $('lineAnalysis').onclick=()=>Library.appendAnalysis(d.id)
 }
 function summarize(r){
  const a=Math.round(r.a*100),b=Math.round(r.b*100);
  // Clip to the phrase first. Do not count the tail of a neighbouring note.
  const notes=d.notes.filter(n=>Math.min(b,n[1])-Math.max(a,n[0])>=8);
  const stable=notes.filter(n=>!n[4]&&n[1]-n[0]>=12);
  const used=stable.length?stable:notes;
  if(!used.length)return null;
  const values=used.map(n=>Math.round(n[2]));
  return {low:Math.min(...values),high:Math.max(...values),weak:!stable.length}
 }
 function load(lines,nodes,idx){
  reset();rows=lines;items=nodes;current=idx;
  const available=d.hasPitch&&rows.length>0;
  $('showRanges').parentElement.hidden=!available;
  $('lineLive').hidden=$('highFilter').hidden=!available;
  $('lineAnalysis').hidden=(!rows.length||d.hasPitch&&d.hasStems||d.mode==='solo'&&d.hasPitch);
  $('lineAnalysis').textContent=d.hasStems?'＋ 分析音高':d.hasPitch?'＋ 添加分轨':'＋ 追加分析';
  $('highFilter').value='0';
  $('lineLive').textContent='—';
  $('noHigh').hidden=true;
  if(!available){updateThresholds();return}
  ranges=rows.map(summarize);
  items.forEach((el,i)=>{
   const btn=document.createElement('button');
   btn.hidden=!$('showRanges').checked;
   btn.className='lineRange';btn.setAttribute('aria-expanded','false');
   btn.onclick=()=>expand(i);
   el.querySelector('.rightPart').prepend(btn)
  });
  refresh()
 }
 function updateThresholds(){
  const select=$('highFilter'),previous=+select.value;
  // Only a phrase maximum can change the result of an inclusive high-note filter.
  const peaks=new Set(ranges.filter(Boolean).map(r=>r.high+Sound.key));
  select.options.length=1;
  for(const m of [...peaks].sort((a,b)=>a-b)){
   select.add(new Option(pitchName(m)+' 及以上',String(m)))
  }
  select.value=peaks.has(previous)?String(previous):'0';
  select.hidden=!peaks.size
 }
 function refresh(){
  if(!ranges.length)return;
  updateThresholds();
  ranges.forEach((r,i)=>{
   const btn=items[i].querySelector('.lineRange');
   btn.textContent=r?(r.weak?'≈ ':'')+note(r.low)+(r.low!==r.high?' – '+note(r.high):''):'—';
   btn.classList.toggle('peak',!!r&&!r.weak&&r.high+Sound.key>=72);
   btn.classList.toggle('uncertain',!!r?.weak);
   btn.title=(r?(r.weak?'短音或待复核音符，音域仅供参考':'较稳定音域 · 红色表示最高音达到 C5'):'未找到足够清晰的音符')+' · 点击查看曲线';
   btn.setAttribute('aria-label','第 '+(i+1)+' 句音域 '+btn.textContent+'，展开或收起音高')
  });
  if(detail)drawGraph();
  filter()
 }
 function navigation(i){
  $('prevLine').disabled=!items.some((el,j)=>j<i&&!el.hidden);
  $('nextLine').disabled=!items.some((el,j)=>j>i&&!el.hidden)
 }
 function filter(){
  const cutoff=+$('highFilter').value;
  items.forEach((el,i)=>el.hidden=!!cutoff&&(!ranges[i]||ranges[i].high+Sound.key<cutoff));
  $('noHigh').hidden=items.some(el=>!el.hidden);
  $('songLines').hidden=!$('noHigh').hidden;
  navigation(current());
  if(detail&&items[detail.i].hidden)collapse();
  if(!cutoff&&$('follow').classList.contains('enabled')&&items[current()]){
   const node=items[current()],area=$('songLines');
   if(node.offsetTop>area.scrollTop+area.clientHeight||node.offsetTop+node.offsetHeight<area.scrollTop)
    area.scrollTop=node.offsetTop-area.clientHeight*.35
  }
 }
 function collapse(){
  if(!detail)return;
  items[detail.i].querySelector('.lineRange').setAttribute('aria-expanded','false');
  detail.box.remove();detail=null
 }
 function expand(i){
  const same=detail?.i===i;collapse();
  if(same)return;
  const box=document.createElement('div');
  box.className='melodyDetail';
  box.innerHTML='<div class="graph"><canvas aria-label="本句人声音高曲线，点击从对应位置连续播放"></canvas><i hidden></i></div>'+
   '<div class="graphFooter"><span>点图从该处播放 · 点音名听参考音 · 橙色待复核</span><div></div></div>';
  items[i].append(box);
  items[i].querySelector('.lineRange').setAttribute('aria-expanded','true');
  const graph=box.querySelector('canvas'),cursor=box.querySelector('i'),buttons=box.querySelector('.graphFooter div');
  detail={i,box,graph,cursor,buttons};
  graph.onclick=e=>{
   const {a,b}=rows[i],fraction=clamp((e.offsetX-plotLeft)/plotWidth(graph),0,1);
   Practice.playFrom(a+(b-a)*fraction)
  };
  drawGraph();sync(pos(),current());
  const area=$('songLines'),diff=box.getBoundingClientRect().bottom-area.getBoundingClientRect().bottom;
  if(diff>0)area.scrollTop+=diff+10
 }
 function hear(m){
  Sound.reference(m+Sound.key);toast('参考音  '+note(m))
 }
 function drawGraph(){
  if(!detail||!detail.graph.clientWidth)return;
  const {graph,i,buttons}=detail,r=rows[i],range=ranges[i];
  const start=Math.round(r.a*100),end=Math.round(r.b*100);
  const values=d.curve.slice(start,end).filter(Boolean);
  const g=canvas(graph),width=plotWidth(graph),h=graph.clientHeight;
  buttons.replaceChildren();
  if(!values.length){g.fillStyle='#99a4b5';g.fillText('本句未检出清晰的音高',16,h/2);return}
  let low=Math.floor(Math.min(...values)),high=Math.ceil(Math.max(...values));
  if(high-low<5){low-=2;high+=3}
  const x=k=>plotLeft+width*(k-start)/(end-start),y=m=>13+(h-26)*(high-m)/(high-low);
  g.font='12px Consolas,monospace';g.textAlign='right';g.textBaseline='middle';
  for(let m=low;m<=high;m+=Math.max(1,Math.ceil((high-low)*17/(h-26)))){
   g.fillStyle='#2b393f';g.fillRect(plotLeft,y(m),width,1);
   g.fillStyle='#adbfcc';g.fillText(note(m),32,y(m))
  }
  g.lineCap='round';g.lineWidth=2.5;
  for(let k=start;k<end;k++){
   const v=d.curve[k],n=d.curve[k+1];if(!v)continue;
   g.beginPath();g.moveTo(x(k),y(v));
   g.lineTo(x(k+1),y(n&&k+1<end&&Math.abs(v-n)<2?n:v));
   g.strokeStyle=d.flags[k]?'#ffc177':'#91f2c6';g.stroke()
  }
  if(range)for(const m of new Set([range.low,range.high])){
   const btn=document.createElement('button');
   btn.innerHTML=icon('sound')+note(m);btn.title='试听 '+note(m)+' 参考音';
   btn.onclick=()=>hear(m);buttons.append(btn)
  }
 }
 function sync(t,i){
  const k=Math.round(t*100),el=$('lineLive');
  const v=rows[i]&&t>=rows[i].a&&t<rows[i].b?d.curve[k]:0;
  const name=note(v);
  if(el.textContent!==name)el.textContent=name;
  el.classList.toggle('uncertain',!!v&&!!d.flags[k]);
  if(!detail)return;
  const {a,b}=rows[detail.i],cursor=detail.cursor;
  cursor.hidden=t<a||t>=b;
  if(!cursor.hidden)cursor.style.left=(plotLeft+plotWidth(detail.graph)*(t-a)/(b-a))+'px'
 }
 window.addEventListener('resize',drawGraph);
 return {setup,load,refresh,reset,sync,navigation,drawGraph}
})();
