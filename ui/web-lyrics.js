'use strict';
// A snapshot has only plain text, readings and source information. Once
// fetched, the same snapshot is used for preview, edits, PDF and alignment.
const WebLyrics=(()=>{
 async function post(endpoint,body,signal){
  const r=await fetch('/lyrics/'+endpoint,{method:'POST',signal,
   headers:{'X-VocalScope':'1','Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!r.ok){
   const message=await r.json().catch(()=>null);
   throw Error(message?.message||'无法处理歌词，请检查本机服务是否已更新。')
  }
  return r
 }
 async function fetchPage(url,signal,options={}){
  const r=await post('preview',{url,...options},signal);
  return r.json()
 }
 async function download(body,title){
  const r=await post('pdf',body);
  const url=URL.createObjectURL(await r.blob()),a=document.createElement('a');
  a.href=url;a.download=(title||'UtaStudio').replace(/[\\/:*?"<>|]/g,'').slice(0,110)+' 歌詞.pdf';
  a.click();setTimeout(()=>URL.revokeObjectURL(url),60000)
 }
 function pdfButton(host,doc){
  const id=d.id,title=doc.origin?.title||d.name.replace(/\.[^.]+$/,'');
  const button=document.createElement('button'),status=document.createElement('p');
  button.id='exportLyricsPdf';button.textContent='带振假名歌词 · PDF';
  status.hidden=true;status.setAttribute('role','status');
  button.onclick=async()=>{
   button.disabled=true;status.hidden=false;status.textContent='正在排版日文歌词…';
   try{await download({id,revision:doc.revision},title);status.textContent='已生成 PDF，请查看浏览器下载列表。'}
   catch(e){status.textContent=e.message}
   finally{button.disabled=false}
  };
  host.append(button,status)
 }
 function serialize(lines){
  return lines.map(r=>(r.stanza?'\n':'')+Timing.encode(r.parts)).join('\n')
 }
 function parse(text){
  const lines=[];let gap=false;
  for(const raw of text.split(/\r?\n/)){
   const line=raw.trim();
   if(!line){gap=lines.length>0;continue}
   lines.push({parts:Timing.decode(line),stanza:gap});gap=false
  }
  if(!lines.length||lines.length>650)throw Error('请填写 1 到 650 行歌词。');
  return lines
 }
 const html='<div class="lyricSources" role="group" aria-label="歌词来源">'+
  '<button data-source="file">本地文件</button><button data-source="web">网址导入</button>'+
  '<button data-source="manual">手动输入</button><button data-source="auto">AI 听写</button></div>'+
  '<div id="sourcePanel" hidden>'+
   '<div id="urlSection">'+
    '<div class="urlActions"><label for="lyricUrl">歌词页网址</label><i></i>'+
     '<a id="songSearch" target="_blank" rel="noopener" referrerpolicy="origin">按歌名搜 UtaTen ↗</a></div>'+
    '<div class="urlActions"><input type="text" inputmode="url" autocapitalize="off" spellcheck="false" autocomplete="off" id="lyricUrl" placeholder="https://utaten.com/lyric/…" maxlength="2048">'+
    '<button id="fetchLyrics">获取歌词</button></div>'+
    '<p id="urlGuide">支持 UtaTen 和歌ネット（Uta-Net）的公开歌词页。只访问指定页面，音频留在本机。</p>'+
   '</div>'+
   '<div id="readingOptions"><label><input type="checkbox" checked id="preferRuby">优先网站假名</label>'+
   '<label><input type="checkbox" checked id="fillMissing">补全缺失假名</label></div>'+
   '<p id="sourceNotice" role="status" hidden></p>'+
   '<div id="draftMeta" hidden><input id="lyricTitle" maxlength="240" aria-label="歌词标题" placeholder="歌名（可选）">'+
   '<input id="lyricArtist" maxlength="240" aria-label="演唱者" placeholder="歌手（可选）"></div>'+
   '<section id="sourceEditor" hidden>'+
    '<textarea lang="ja" spellcheck="false" id="draftInput" rows="6" aria-label="编辑歌词与假名" placeholder="粘贴或输入日文歌词，一行一句"></textarea>'+
    '<p>空行分段。用 [漢字|かんじ] 修改读音。只在本机预览修改。</p>'+
    '<div class="urlActions"><button id="discardDraft">取消编辑</button><i></i><button id="applyDraft">应用并预览</button></div></section>'+
   '<section id="sourceResult" hidden><div class="urlActions"><strong id="sourceCount"></strong><i></i><button id="editDraft">编辑歌词</button></div>'+
    '<div id="draftLines" lang="ja" tabindex="0" aria-label="歌词预览"></div>'+
    '<p id="readingInfo"></p><div class="urlActions pdfActions"><button id="previewPdf">下载歌词 PDF</button>'+
     '<label><input id="withPdf" type="checkbox">导入时同时下载</label></div></section>'+
   '<label id="allowReplaceRow" hidden><input type="checkbox" id="allowReplace">替换本曲已有歌词和校时，备份上一版</label>'+
  '</div>';
 function mount({origin,saved,hasLyrics,filename,changed}){
  const panel=$('sourcePanel'),host=$('modal'),input=$('lyricUrl');
  let mode='',request=null,working=false,exporting=false;
  const drafts={web:null,manual:null};
  const settings=()=>({preferRuby:$('preferRuby').checked,fillMissing:$('fillMissing').checked});
  const enabled=()=>mode==='web'||mode==='manual';
  const entry=()=>drafts[mode];
  const reset=()=>{$('allowReplace').checked=false;$('withPdf').checked=false};
  const current=()=>entry()?.page;
  function search(){
   // UtaTen can return an empty 200 for a search without a Referer.
   // The link sends just the app origin, never a local route or query.
   const name=(filename()||'').replace(/\.[^.]+$/,'').replace(/^【[^】]*】\s*/,'').trim();
   const link=$('songSearch');
   const url=new URL('https://utaten.com/search');
   if(name){
    url.searchParams.set('layout_search_text',name);
    url.searchParams.set('layout_search_type','title')
   }
   link.href=url.href;
   link.title=name?'在 UtaTen 搜索「'+name+'」':'打开 UtaTen 歌词搜索';
   link.textContent=name?'按歌名搜 UtaTen ↗':'UtaTen 搜索 ↗'
  }
  function notice(message='',error=false){
   const el=$('sourceNotice');el.hidden=!message;el.textContent=message;el.classList.toggle('gold',error)
  }
  function cancel(){
   request?.abort();request=null;working=false
  }
  function remember(){
   if(!enabled())return;
   const e=entry();
   if(e.editing)e.text=$('draftInput').value;
   e.title=$('lyricTitle').value;e.artist=$('lyricArtist').value
  }
  function value(){
   if(!enabled()||working||entry().editing||!current())return null;
   return {kind:mode,url:current().url||'',title:$('lyricTitle').value.trim(),artist:$('lyricArtist').value.trim(),
    lines:current().lines,warnings:current().warnings,added:current().added,supplied:current().supplied}
  }
  function renderLines(page){
   const rows=$('draftLines');rows.replaceChildren();
   let count=0;
   for(const [i,line] of page.lines.entries()){
    const el=document.createElement('div'),num=document.createElement('span'),text=document.createElement('div');
    if(line.stanza)el.className='stanza';
    num.textContent=String(i+1).padStart(2,'0');el.append(num,text);
    for(const [base,reading] of line.parts){
     if(!reading){text.append(base);continue}
     const ruby=document.createElement('ruby'),rt=document.createElement('rt');
     rt.textContent=reading;ruby.append(base,rt);text.append(ruby);count++
    }
    rows.append(el)
   }
   rows.scrollTop=0;
   $('sourceCount').textContent=page.lines.length+' 行 · '+count+' 处假名';
   $('readingInfo').textContent=[page.added?'自动补全 '+page.added+' 处，请核对特殊读音。':'',...(page.warnings||[])].filter(Boolean).join(' ');
   $('readingInfo').hidden=!$('readingInfo').textContent
  }
  function paint(){
   const web=mode==='web',e=entry();
   for(const btn of host.querySelectorAll('[data-source]')){
    btn.setAttribute('aria-pressed',String(btn.dataset.source===mode))
   }
   $('pickLyrics').hidden=mode!=='file';
   panel.hidden=!enabled();
   if(enabled()){
    $('urlSection').hidden=!web;
    $('fetchLyrics').textContent=working&&web&&!e.editing?'取消':e.page||origin?.url===input.value?'重新获取':'获取歌词';
    $('fetchLyrics').disabled=e.editing||(!working&&!input.value.trim());
    $('preferRuby').parentElement.hidden=!web||e.editing;
    $('readingOptions').hidden=!!e.page&&!e.editing;
    $('fillMissing').disabled=$('preferRuby').disabled=working;
    input.disabled=working||e.editing;
    $('draftMeta').inert=$('sourceResult').inert=$('allowReplaceRow').inert=working;
    $('discardDraft').disabled=working;
    $('previewPdf').disabled=working||exporting;
    $('draftMeta').hidden=!e.page&&!e.editing;
    $('lyricTitle').value=e.title;$('lyricArtist').value=e.artist;
    $('sourceEditor').hidden=!e.editing;
    $('sourceResult').hidden=e.editing||!e.page;
    $('allowReplaceRow').hidden=!hasLyrics||e.editing||!e.page;
    $('discardDraft').hidden=!e.page;
    $('applyDraft').disabled=$('draftInput').disabled=working;
    if(e.editing)$('draftInput').value=e.text;
    if(e.page&&!e.editing)renderLines(e.page);
    $('urlGuide').textContent=origin?.url&&origin.url===input.value?'已填入上次的网址。重新获取只更新预览，确认导入后才替换。':
     '支持 UtaTen 和歌ネット（Uta-Net）的公开歌词页。只访问指定页面，音频留在本机。';
    search()
   }
   changed()
  }
  function choose(next,notify=true){
   if(mode===next)return;
   remember();cancel();notice();reset();mode=next;
   if(!drafts[mode]&&enabled()){
    drafts[mode]={title:mode==='web'?origin?.title||'':filename().replace(/\.[^.]+$/,''),artist:mode==='web'?origin?.artist||'':'',
     editing:mode==='manual',text:'',page:null}
   }
   if(notify)paint()
  }
  async function preview(editing){
   if(working){cancel();notice('已取消获取。');paint();return}
   remember();const e=entry(),op=request=new AbortController();
   working=true;notice(editing?'正在整理读音…':'正在读取歌词网页…');paint();
   try{
    const page=editing?await (await post('prepare',{lines:parse(e.text),fillMissing:settings().fillMissing},op.signal)).json():
     await fetchPage(input.value.trim(),op.signal,settings());
    if(request!==op||!panel.isConnected||!host.open)return;
    if(editing){
     page.url=e.page?.url||'';page.title=e.title;page.artist=e.artist
    }else{
     input.value=page.url;e.title=page.title;e.artist=page.artist
    }
    e.page=page;e.editing=false;reset();notice()
   }catch(err){
    if(request===op&&panel.isConnected)notice(err.message||'获取失败，请检查网址或网络。',true)
   }finally{
    if(request===op){request=null;working=false;if(panel.isConnected&&host.open)paint()}
   }
  }
  for(const btn of host.querySelectorAll('[data-source]'))btn.onclick=()=>choose(btn.dataset.source);
  input.value=saved?.url||origin?.url||'';
  input.oninput=()=>{
   cancel();reset();notice();Object.assign(entry(),{page:null,title:'',artist:''});paint()
  };
  input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();$('fetchLyrics').click()}};
  $('fetchLyrics').onclick=()=>preview(false);
  $('editDraft').onclick=()=>{
   remember();entry().text=serialize(current().lines);entry().editing=true;reset();notice();paint();$('draftInput').focus()
  };
  $('discardDraft').onclick=()=>{remember();entry().editing=false;notice();paint()};
  $('applyDraft').onclick=()=>preview(true);
  $('previewPdf').onclick=async e=>{
   const page=value(),button=e.currentTarget;
   if(!page||exporting)return;
   const same=()=>panel.isConnected&&host.open&&value()?.lines===page.lines;
   exporting=true;button.disabled=true;notice('正在排版…');
   try{await download(page,page.title||filename().replace(/\.[^.]+$/,''));
    if(same())notice('已生成 PDF，请查看浏览器下载列表。')
   }catch(err){if(same())notice(err.message,true)}
   finally{exporting=false;button.disabled=working}
  };
  host.addEventListener('close',cancel,{once:true});
  if(saved)drafts[saved.kind]={title:saved.title,artist:saved.artist,editing:false,page:saved,text:''};
  choose(saved?.kind||(origin?.url?'web':'file'),false);
  return {paint,choose,value,search,enabled,
   get mode(){return mode},get ready(){return !!value()&&(!hasLyrics||$('allowReplace').checked)}}
 }
 return {html,mount,fetchPage,download,pdfButton}
})();
