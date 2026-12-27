'use strict';
// Keyboard bindings are local to this browser. Use the same controls as a
// pointer so disabled actions and microphone permission checks still apply.
const Shortcuts=(()=>{
 const storage='uta-shortcuts-v1';
 const sections=[
  ['播放控制',[
   ['play','播放或暂停','Space'],['mute','静音或恢复'],
   ['back','后退 3 秒','ArrowLeft'],['next','前进 3 秒','ArrowRight'],
   ['toStart','回到开头','Home'],['toEnd','结尾并暂停','End'],
   ['slower','减速 0.1×','KeyX'],['faster','加速 0.1×','KeyC'],
   ['lower','降一个半音'],['higher','升一个半音']
  ]],
  ['歌词练习',[
   ['prevLine','上一句','ArrowUp'],['nextLine','下一句','ArrowDown'],
   ['lineRepeat','单句循环'],['how','练习设置'],
   ['drillOpen','渐进跟唱'],['weakLines','难句本'],
   ['reviewOpen','歌词复核'],['lyricPage','歌词练习页']
  ]],
  ['音高分析',[
   ['markA','设置 A 起点'],['markB','设置 B 终点'],
   ['repeat','循环选段或全曲'],['replay','回听选段'],
   ['bookmark','收藏选段'],['clear','清除选段'],
   ['analysisPage','分析或播放页']
  ]],
  ['演唱与录音',[
   ['recordRange','录音对比'],['wholeTake','整曲录音'],
   ['fileTake','导入录音'],['voiceLive','实时音高'],['voiceOpen','练声']
  ]]
 ];
 const actions=sections.flatMap(([,items])=>items);
 const labels=new Map(actions);
 const defaults=Object.fromEntries(actions.map(([id,,key=''])=>[id,key]));
 const symbols={Space:'空格',Home:'Home',End:'End',ArrowLeft:'←',ArrowRight:'→',ArrowUp:'↑',ArrowDown:'↓',
  Equal:'=',Minus:'−',Comma:',',Period:'.',Slash:'/',Semicolon:';',BracketLeft:'[',BracketRight:']'};
 const repeatable=new Set(['back','next','prevLine','nextLine']);
 const lyricOnly=new Set(['prevLine','nextLine','lineRepeat','how']);
 const analysisOnly=new Set(['markA','markB','repeat','replay','bookmark','clear']);
 let bindings={...defaults},installed=false;
 function valid(code){
  return /^(Key[A-Z]|Digit[0-9])$/.test(code)||Object.hasOwn(symbols,code)
 }
 function describe(key,aria=false){
  if(!key)return '';
  const code=key.replace(/^Shift\+/,'');
  const name=aria&&!['Equal','Comma','Period','Slash','Semicolon','BracketLeft','BracketRight'].includes(code)
   ?code==='Minus'?'-':code.replace(/^(Key|Digit)/,'')
   :symbols[code]||code.replace(/^(Key|Digit)/,'');
  return (code===key?'':'Shift+')+name
 }
 function combination(event){
  if(event.ctrlKey||event.altKey||event.metaKey||!valid(event.code))return '';
  return (event.shiftKey?'Shift+':'')+event.code
 }
 function read(){
  try{
   const obj=JSON.parse(localStorage.getItem(storage));
   const result={...defaults},used=new Set();
   for(const [id] of actions){
    const key=obj[id]??defaults[id];
    if(typeof key!=='string'||key&&(!valid(key.replace(/^Shift\+/,''))||used.has(key)))return {...defaults};
    result[id]=key;
    if(key)used.add(key)
   }
   return result
  }catch{return {...defaults}}
 }
 function hints(){
  const annotate=(el,title,keys)=>{
   if(!el)return;
   el.title=title;
   if(keys.length)el.setAttribute('aria-keyshortcuts',keys.map(k=>describe(k,true)).join(' '));
   else el.removeAttribute('aria-keyshortcuts')
  };
  for(const [id,label] of actions){
   const key=bindings[id];
   annotate($(id),key?label+'（'+describe(key)+'）':label,key?[key]:[])
  }
  const summary=ids=>ids.filter(id=>bindings[id]).map(id=>describe(bindings[id])+' '+labels.get(id)).join('，');
  const change=summary(['slower','faster']);
  annotate($('speed'),(change||'播放速度')+'（0.2× 至 2.0×）',[bindings.slower,bindings.faster].filter(Boolean));
  const main=summary(['toStart','toEnd','play','back','next','slower','faster']);
  $('help').textContent=(main?main+'。':'')+'音高始终跟随人声。橙色表示两种检测结果不一致或信号偏弱，叠唱时可能出现八度误判。'
 }
 function open(){
  const draft={...bindings};
  let editing=null,conflict=null;
  modal('自定义快捷键',
   '<div id="shortcutEditor"><p>点击按键后按下新键。可选字母、数字、方向键或常用符号，也可加 Shift。按 Esc 取消录入。</p>'+
   '<div id="shortcutActions">'+sections.map(([heading,items])=>
    '<section><h3>'+heading+'</h3><div>'+items.map(([id,label])=>
     '<div class="shortcutPair"><span>'+label+'</span><button data-bind="'+id+'"></button>'+
     '<button class="bare" data-clear="'+id+'" title="清除绑定" aria-label="清除'+label+'快捷键">×</button></div>').join('')+'</div></section>').join('')+'</div>'+
   '<div class="row shortcutStatus"><p role="status" id="shortcutHint"></p><button id="shortcutMove" hidden>改绑</button></div>'+
   '<div class="row shortcutFooter"><button class="bare" id="shortcutReset">恢复默认</button><i></i>'+
   '<button id="shortcutCancel">取消</button><button class="green" id="shortcutSave">保存</button></div></div>');
  const editor=$('shortcutEditor'),hint=$('shortcutHint'),move=$('shortcutMove');
  const refresh=(message='快捷键保存在当前浏览器。输入文字和录音对比期间暂停使用。')=>{
   hint.textContent=message;hint.classList.toggle('gold',!!conflict);
   move.hidden=!conflict;
   $('shortcutSave').disabled=!!editing;
   for(const button of editor.querySelectorAll('[data-bind]')){
    const id=button.dataset.bind,armed=editing===id;
    button.textContent=armed?'请按键…':describe(draft[id])||'未设置';
    button.setAttribute('aria-label',labels.get(id)+' · '+button.textContent);
    button.setAttribute('aria-pressed',String(armed));
    button.classList.toggle('empty',!armed&&!draft[id]);
    button.nextElementSibling.disabled=!draft[id]
   }
  };
  function release(message){
   conflict=editing=null;refresh(message)
  }
  for(const button of editor.querySelectorAll('[data-bind]')){
   const id=button.dataset.bind;
   button.onclick=()=>{
    if(editing===id)return release();
    conflict=null;editing=id;
    refresh('正在设置「'+labels.get(id)+'」。按 Backspace 可清除绑定。')
   };
   button.nextElementSibling.onclick=()=>{draft[id]='';release()}
  }
  editor.onkeydown=e=>{
   if(!editing||e.isComposing)return;
   if(e.key==='Tab')return release();
   e.preventDefault();
   if(e.repeat||['Shift','Alt','Control','Meta'].includes(e.key))return;
   if(e.key==='Escape')return release();
   if(e.key==='Backspace'||e.key==='Delete'){draft[editing]='';return release()}
   const key=combination(e);
   conflict=null;
   if(!key)return refresh('请选择单键或 Shift 组合。Ctrl、Alt 和系统快捷键留给浏览器。');
   const other=Object.keys(draft).find(id=>draft[id]===key&&id!==editing);
   if(other){
    conflict={other,key};
    return refresh(describe(key)+' 已用于「'+labels.get(other)+'」。可换一个键，或改绑到「'+labels.get(editing)+'」。')
   }
   draft[editing]=key;release()
  };
  move.onclick=()=>{
   if(!conflict)return;
   draft[conflict.other]='';draft[editing]=conflict.key;release('已改绑。点击保存后生效。')
  };
  $('shortcutReset').onclick=()=>{Object.assign(draft,defaults);release('已恢复默认键位。点击保存后生效。')};
  $('shortcutCancel').onclick=()=>$('modal').close();
  $('shortcutSave').onclick=()=>{
   if(editing)return;
   bindings=draft;hints();$('modal').close();
   try{localStorage.setItem(storage,JSON.stringify(bindings));toast('快捷键已保存')}
   catch{toast('无法写入浏览器存储，快捷键仅本页有效')}
  };
  refresh()
 }
 function handle(e){
  if(!d||e.defaultPrevented||e.isComposing||e.target.isContentEditable||
    Recording.active||VoiceStudio.modal||$('modal').open||document.querySelector('dialog[open]'))return;
  const key=combination(e);
  if(!key)return;
  const id=Object.keys(bindings).find(id=>bindings[id]===key);
  if(!id||lyricOnly.has(id)&&!Practice.active||analysisOnly.has(id)&&Practice.active)return;
  const speedChange=id==='slower'||id==='faster';
  if(/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)&&
     !(speedChange&&(e.target===$('speed')||e.target.matches('input[type=range],input[type=checkbox]'))))return;
  e.preventDefault();
  if(e.repeat&&!repeatable.has(id))return;
  if(speedChange)return changeSpeed(id==='slower'?-1:1);
  if(id==='recordRange'&&Practice.active){
   const mic=document.querySelector('#songLines .phrase[aria-current]:not([hidden]) .recordLine');
   if(mic)mic.click();else toast('请先定位到想录的歌词。');
   return
  }
  const control=$(id);
  if(control&&!control.hidden&&!control.disabled)control.click()
 }
 function setup(){
  if(installed)return;
  installed=true;bindings=read();hints();
  $('shortcuts').onclick=open;
  document.addEventListener('keydown',handle)
 }
 return {setup}
})();
