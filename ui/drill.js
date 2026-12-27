'use strict';
// The plan is saved independently of any song, selected lines or microphone.
const Drill=(()=>{
 const storage='uta-drill-v1';
 const defaults=()=>[
  {rate:.7,voice:100,times:1,gap:1},
  {rate:.8,voice:50,times:2,gap:1},
  {rate:.9,voice:20,times:1,gap:1},
  {rate:1,voice:0,times:1,gap:1}
 ];
 function valid(v){
  return v&&Number.isInteger(v.rate*10)&&v.rate>=.2&&v.rate<=2&&
   Number.isInteger(v.voice)&&v.voice>=0&&v.voice<=100&&
   Number.isInteger(v.times)&&v.times>=1&&v.times<=20&&
   Number.isFinite(v.gap)&&v.gap>=0&&v.gap<=15
 }
 function read(){
  try{
   const stages=JSON.parse(localStorage.getItem(storage));
   if(Array.isArray(stages)&&stages.length&&stages.length<=8&&stages.every(valid))return stages
  }catch{}
  return defaults()
 }
 function parse(value,length){
  const all=new Set();
  for(const group of value.normalize('NFKC').trim().split(/[,，、;；\s]+/)){
   const m=group.match(/^(\d+)(?:[-–~](\d+))?$/);
   if(!m)return [];
   const a=+m[1],b=+(m[2]||m[1]);
   if(!(a>=1&&a<=b&&b<=length))return [];
   for(let i=a;i<=b;i++)all.add(i-1)
  }
  return [...all]
 }
 function open({rows,indices,start,closed}){
  const stems=!!players.mixer;
  const host=$('modal');
  modal('渐进跟唱',
   '<label for="drillLines">练习行号 · 依次练完每一句的全部阶段</label>'+
   '<div class="row reviewTools"><input id="drillLines" type="text" placeholder="例如 1,3,5-8" autocomplete="off">'+
   '<button id="drillAll">全选</button><button id="drillSelection">恢复选择</button></div>'+
   '<p id="drillSelected"></p>'+
   '<div id="drillStages"><div class="drillStep drillHeader"><span>阶段</span><span>倍速</span><span>原唱 %</span><span>遍数</span><span>间隔 秒</span></div></div>'+
   '<div class="row reviewTools"><button id="drillAdd">＋ 加一档</button><button id="drillDefault">恢复默认</button><i></i><span id="drillCount"></span></div>'+
   '<p>'+(stems?'原唱 100% 播放原曲，0% 仅放伴奏，中间各档按比例混入人声。':'未保存分轨，所有阶段使用原曲。可在曲库管理追加分离。')+
   '开始后记住阶段设置，退出时恢复之前的速度、音轨和混音。</p>'+
   '<label class="reviewTools"><input type="checkbox" id="drillRecord"> 完成后打开最后一句的录音对比</label>'+
   '<p id="drillError" class="gold" role="alert"></p><button id="drillGo" class="green">开始跟唱</button>');
  host.classList.add('drillPanel');host.scrollTop=0;
  const field=$('drillLines'),box=$('drillStages'),go=$('drillGo');
  function readSteps(){
   return Array.from(box.querySelectorAll('.drillStage'),el=>{
    const values={};
    for(const input of el.querySelectorAll('[data-field]')){
     values[input.dataset.field]=input.value===''?NaN:Number(input.value)
    }
    return values
   })
  }
  function update(){
   const selected=parse(field.value,rows.length),steps=readSteps();
   const ok=steps.every(valid);
   $('drillSelected').textContent=selected.length?selected.length+' 句 · 首句 '+rows[selected[0]].parts.map(p=>p[0]).join('').slice(0,45):'';
   $('drillCount').textContent=ok?'共 '+(steps.reduce((n,s)=>n+s.times,0)*selected.length)+' 遍':'';
   $('drillError').textContent=!selected.length?'请填写已有的行号，可用逗号分隔或用短横线连成范围。':
    !ok?'原唱为 0～100 的整数，遍数为 1～20 的整数，间隔为 0～15 秒。':'';
   go.disabled=!selected.length||!ok;
   $('drillAdd').disabled=steps.length>=8
  }
  function render(steps){
   for(const el of box.querySelectorAll('.drillStage'))el.remove();
   steps.forEach((step,i)=>{
    const el=document.createElement('div');
    el.className='drillStep drillStage';
    el.innerHTML='<b>'+(i+1)+'</b><select data-field="rate" aria-label="倍速"></select>'+
     '<input data-field="voice" aria-label="原唱百分比" type="number" min="0" max="100">'+
     '<input data-field="times" aria-label="遍数" type="number" min="1" max="20">'+
     '<input data-field="gap" aria-label="间隔秒数" type="number" min="0" max="15" step=".1">'+
     '<button class="bare" aria-label="删除阶段 '+(i+1)+'">×</button>';
    const rates=el.querySelector('select');
    for(let n=2;n<=20;n++)rates.add(new Option((n/10).toFixed(1)+'×',n/10));
    for(const field of el.querySelectorAll('[data-field]')){
     const v=step[field.dataset.field];
     field.value=Number.isFinite(v)?v:'';
    }
    el.querySelector('[data-field=voice]').disabled=!stems;
    const del=el.querySelector('button');
    del.disabled=steps.length===1;
    del.onclick=()=>render(readSteps().filter((_,j)=>j!==i));
    box.append(el)
   });
   update()
  }
  const original=indices.map(i=>i+1).join(', ');
  field.value=original;
  box.oninput=field.oninput=update;
  $('drillAll').onclick=()=>{field.value='1-'+rows.length;update()};
  $('drillSelection').onclick=()=>{field.value=original;update()};
  $('drillAdd').onclick=()=>{
   const steps=readSteps();
   if(steps.length<8)render([...steps,{...steps.at(-1)}])
  };
  $('drillDefault').onclick=()=>render(defaults());
  render(read());
  function dispose(){
   host.classList.remove('drillPanel');host.removeEventListener('close',dispose);closed()
  }
  host.addEventListener('close',dispose);
  go.onclick=()=>{
   update();if(go.disabled)return;
   const selected=parse(field.value,rows.length),steps=readSteps();
   try{localStorage.setItem(storage,JSON.stringify(steps))}catch{toast('浏览器未允许保存阶段设置')}
   const record=$('drillRecord').checked;
   dispose();host.close();start({selected,steps,record})
  };
  return dispose
 }
 function setup({stop,next}){
  $('songLines').insertAdjacentHTML('beforebegin',
   '<div class="row" id="drillBar" hidden><div><strong id="drillStatus" role="status"></strong><small id="drillHint"></small></div><i></i>'+
   '<button id="drillPause">暂停</button><button id="drillNext">下一句</button><button id="drillStop">结束跟唱</button></div>');
  $('drillPause').onclick=toggle;
  $('drillStop').onclick=stop;
  $('drillNext').onclick=next
 }
 function display(plan,waiting){
  $('drillBar').hidden=!plan;
  if(!plan)return;
  const {selected,steps,line,step,repeat}=plan;
  const source={mix:'原曲',backing:'伴奏',vocals:'人声',mixer:'原唱 '+$('voiceGain').value+'%'};
  $('drillStatus').textContent='第 '+(selected[line]+1)+' 句（'+(line+1)+'/'+selected.length+'） · 第 '+(step+1)+'/'+steps.length+' 档 · 第 '+(repeat+1)+'/'+steps[step].times+' 遍';
  $('drillHint').textContent=(waiting?'间隔中':audio.paused?'已暂停':'正在练习')+' · '+Number(speed.value).toFixed(1)+'× · '+source[track];
  $('drillPause').textContent=waiting||!audio.paused?'暂停':'继续';
  $('drillNext').disabled=line+1>=selected.length
 }
 return {open,setup,display}
})();
