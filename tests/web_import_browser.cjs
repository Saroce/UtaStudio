// Offline, disposable library. Only site transport and aligner model calls
// are replaced. Use the real parsers, submission, storage and PDF routes.
'use strict';
const {chromium}=require('playwright');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const root=path.resolve(__dirname,'..');
const fixture=String.raw`
import tempfile, threading, sys, json, time, logging
from contextlib import contextmanager
from pathlib import Path
import numpy as np
import soundfile as sf
logging.basicConfig(handlers=[logging.NullHandler()])
import demand, lyrics, server, web_lyrics
with tempfile.TemporaryDirectory() as td:
    work=Path(td)
    lib=server.LIB=work/'library'
    lib.mkdir()
    source=work/'Example.wav'
    sf.write(source,.1*np.sin(2*np.pi*440*np.arange(44100*9)/44100),44100)
    def download(url, until):
        if 'bad' in url: raise ValueError('测试获取失败')
        if 'slow' in url: time.sleep(1)
        return """<html><head><title>テスト 歌詞</title></head><body>
        <div class="hiragana"><!-- sample --><ruby>宇宙<rt>そら</rt></ruby>と空<br/>
        雨の午後<br/><br/><span class="rb">本</span><span class="rt">ほん</span>と花<br/>
        &lt;img onerror=alert(1)&gt;<br/>雨の午後</div></body></html>"""
    web_lyrics._download=download
    @contextmanager
    def audio(folder,method,progress,recognizer):
        yield folder,'mix',progress
    demand.lyric_audio=audio
    def match(folder,lines,progress,duration,**kw):
        if any('失敗' in ''.join(w for w,k in row) for row in lines):raise ValueError('测试对齐失败')
        return [dict(a=i+.2,b=i+1.,parts=line,review=False) for i,line in enumerate(lines)]
    lyrics.segment_from_audio=match
    with server.LocalServer((server.HOST,0),server.Handler) as http:
        server.PORT=http.server_port
        server.BASE=f'http://{server.HOST}:{server.PORT}'
        threading.Thread(target=http.serve_forever,daemon=True).start()
        print(json.dumps([server.BASE,str(source)]),flush=True)
        sys.stdin.readline()
        http.shutdown()
`;
(async()=>{
 const py=spawn(path.join(root,'.venv','Scripts','python.exe'),['-B','-X','utf8','-c',fixture],
  {cwd:root,windowsHide:true,stdio:['pipe','pipe','inherit']});
 let browser;
 try{
  const [base,file]=JSON.parse((await Promise.race([once(py.stdout,'data'),once(py,'exit').then(()=>{throw Error('fixture failed')})]))[0].toString());
  browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio']});
  const p=await browser.newPage({viewport:{width:1180,height:960},locale:'zh-CN'});
  const errors=[];let downloads=0;
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
  p.on('request',r=>{if(r.url()===base+'/lyrics/preview')downloads++});
  p.setDefaultTimeout(15000);
  const click=id=>p.locator('#'+id).click();
  const tab=mode=>p.click('[data-source="'+mode+'"]');
  // Context routing covers the first request of a newly opened tab.
  const context=p.context();
  await context.route(u=>/^https?:$/.test(u.protocol)&&u.origin!==base,route=>{
   const dest=new URL(route.request().url());
   if(dest.origin!=='https://utaten.com'||!route.request().isNavigationRequest())return route.abort();
   return route.fulfill({contentType:'text/html',body:'<!doctype html><p id="mockSearch">Offline</p>'})
  });
  const checkSearch=async title=>{
   const [popup,request]=await Promise.all([
    context.waitForEvent('page',{timeout:15000}),
    context.waitForEvent('request',r=>r.isNavigationRequest()&&r.url().startsWith('https://utaten.com/')),
    click('songSearch')
   ]);
   try{
    await popup.waitForSelector('#mockSearch',{timeout:15000});
    assert.equal(await request.headerValue('referer'),base+'/');
    assert.ok(await popup.evaluate(()=>window.opener===null));
    const landing=new URL(popup.url());
    assert.equal(landing.origin,'https://utaten.com');
    assert.equal(landing.pathname,'/search');
    assert.equal(landing.hash,'');
    assert.deepEqual([...landing.searchParams],title?
     [['layout_search_text',title],['layout_search_type','title']]:[])
   }finally{await popup.close()}
  };
  const status=()=>p.evaluate(()=>get('/lyrics/'+d.id));
  const shot=async name=>{if(process.env.UTA_SHOTS)await p.screenshot({path:'build/web-'+name+'.png'})};
  const narrow=async name=>{
   await p.setViewportSize({width:390,height:800});
   assert.ok(await p.evaluate(()=>{const e=$('modal');return e.scrollWidth<=e.clientWidth+1}));
   await shot(name);await p.setViewportSize({width:1180,height:960})
  };
  const pdf=async id=>{
   const [dl]=await Promise.all([p.waitForEvent('download'),click(id)]);
   assert.ok(dl.suggestedFilename().endsWith('.pdf'));
   assert.ok(fs.readFileSync(await dl.path()).subarray(0,5).equals(Buffer.from('%PDF-')))
  };
  const url='https://utaten.com/lyric/tt00001/';
  const read=async value=>{
   await p.fill('#lyricUrl',value);await click('fetchLyrics');await p.waitForSelector('#draftLines>div')
  };
  await p.goto(base+'/?local=private');await click('first');
  // A printable practice sheet does not require any song in the library.
  await p.check('#withLyrics');await tab('web');
  assert.equal(await p.getAttribute('#songSearch','href'),'https://utaten.com/search');
  await checkSearch('');
  await read(url);assert.ok(await p.isDisabled('#start'));
  await pdf('previewPdf');
  assert.deepEqual(await p.evaluate(()=>get('/library')),[]);
  await click('close');await click('first');
  const fictionalTitle='雲色の計算機 & 空箱+7#実験';
  const sampleName='【架空の歌手】　'+fictionalTitle+'.wav';
  await p.setInputFiles('#file',{name:sampleName,mimeType:'audio/wav',buffer:fs.readFileSync(file)});
  await p.check('#withLyrics');await tab('web');
  await checkSearch(fictionalTitle);
  assert.equal(await p.innerText('#drop'),sampleName);
  await click('close');await click('first');
  await p.setInputFiles('#file',file);await p.check('#withLyrics');await tab('web');
  assert.equal(await p.getAttribute('#songSearch','href'),'https://utaten.com/search?layout_search_text=Example&layout_search_type=title');
  await p.fill('#lyricUrl','https://localhost/lyric/tt00001/');
  await click('fetchLyrics');await p.waitForSelector('#sourceNotice.gold');
  assert.ok(await p.isDisabled('#start'));
  await read(url+'?test=1');
  assert.equal(await p.inputValue('#lyricUrl'),url);
  assert.equal(await p.locator('#draftLines>div').count(),5);
  assert.equal(await p.locator('#draftLines img').count(),0);
  assert.equal(await p.locator('#draftLines rt').first().innerText(),'そら');
  await shot('new');await narrow('new-small');
  await p.fill('#lyricArtist','サンプル');
  await click('editDraft');
  assert.match(await p.inputValue('#draftInput'),/\[宇宙\|そら\]/);
  await p.fill('#draftInput','[宇宙|そら]と空\n本と花\n\n手動テスト');
  await click('applyDraft');await p.waitForSelector('#sourceResult');
  assert.equal(await p.locator('#draftLines>div').count(),3);
  await pdf('previewPdf');
  await p.route('**/analyze?*',route=>route.fulfill({status:409,json:{message:'模拟音频导入失败'}}),{times:1});
  await click('start');await click('retryDraft');
  assert.equal(await p.inputValue('#lyricArtist'),'サンプル');
  assert.equal(await p.locator('#draftLines>div').count(),3);
  assert.equal(await p.innerText('#drop'),'Example.wav');
  await click('start');
  await p.waitForFunction(()=>!busy&&Practice.rows().length===3);
  const doc=await status();
  assert.equal(downloads,3);
  assert.equal(doc.origin.url,url);assert.equal(doc.origin.artist,'サンプル');assert.equal(doc.source,'web');
  assert.equal(doc.rows[0].parts[0][1],'そら');assert.ok(doc.rows[2].stanza);
  await click('export');await pdf('exportLyricsPdf');await click('close');
  await p.reload();await click('addText');
  assert.equal(await p.inputValue('#lyricUrl'),url);assert.ok(await p.isDisabled('#start'));
  await click('fetchLyrics');await p.waitForSelector('#sourceResult');
  assert.ok(await p.isDisabled('#start'));
  await shot('existing');await narrow('existing-small');
  await p.check('#allowReplace');assert.ok(await p.isEnabled('#start'));
  await p.fill('#lyricUrl','utaten.com/lyric/bad/');assert.ok(await p.isDisabled('#start'));
  await click('fetchLyrics');await p.waitForSelector('#sourceNotice.gold');
  assert.equal((await status()).revision,doc.revision);
  // Preserve the edited text after an asynchronous aligner error. Retry
  // requires fresh confirmation and never triggers another web request.
  await read(url);await click('editDraft');
  await p.fill('#draftInput','[宇宙|そら]と空\n\n失敗');
  await click('applyDraft');await p.waitForSelector('#sourceResult');
  await p.check('#allowReplace');await click('start');
  await p.waitForSelector('#retryDraft');
  assert.match(await p.innerText('#notice'),/测试对齐失败/);
  assert.equal((await status()).revision,doc.revision);
  const beforeRetry=downloads;
  await click('retryDraft');await p.waitForSelector('#allowReplaceRow');
  assert.ok(await p.isDisabled('#start'));
  assert.equal(await p.locator('#draftLines>div').count(),2);
  assert.equal(await p.locator('#draftLines rt').first().innerText(),'そら');
  assert.equal(await p.locator('#draftLines .stanza').count(),1);
  await click('editDraft');await p.fill('#draftInput','[宇宙|そら]と空\n\n風');
  await click('applyDraft');await p.check('#allowReplace');
  // Simulate a second tab saving while the confirmation dialog is open.
  const concurrent=await p.evaluate(async()=>{
   const url='/lyrics/'+d.id,body=await get(url);
   body.rows[0].translation='其他页面保存';
   return (await fetch(url+'?kind=save',{method:'POST',headers:{'X-VocalScope':'1'},body:JSON.stringify(body)})).json()
  });
  assert.notEqual(concurrent.revision,doc.revision);
  await click('start');await p.waitForSelector('#retryDraft');
  assert.match(await p.innerText('#notice'),/其他页面更新/);
  assert.equal((await status()).revision,concurrent.revision);
  await click('retryDraft');await p.waitForSelector('#allowReplaceRow');
  assert.ok(await p.isDisabled('#start'));
  await p.check('#allowReplace');await click('start');
  await p.waitForFunction(()=>!busy&&Practice.rows().length===2);
  assert.equal(downloads,beforeRetry);
  assert.equal((await status()).origin.url,url);
  await click('addText');
  await p.fill('#lyricUrl','utaten.com/lyric/slow/');
  await click('fetchLyrics');await click('fetchLyrics');await tab('manual');
  await p.fill('#draftInput','赤い風船\n\n[宇宙|そら]');
  await click('applyDraft');await p.waitForSelector('#sourceResult');await shot('manual');
  await p.check('#allowReplace');await p.check('#withPdf');await pdf('start');
  await p.waitForFunction(()=>!busy&&Practice.rows().length===2&&Practice.rows()[1].parts[0][0]==='宇宙');
  const after=await status();
  assert.equal(after.source,'manual');assert.equal(after.origin.url,'');
  assert.equal(after.rows[1].parts[0][1],'そら');
  await click('addText');await tab('auto');assert.equal(await p.innerText('#start'),'开始听写');
  await tab('file');assert.ok(await p.isDisabled('#start'));await tab('web');
  await read(url);await p.check('#allowReplace');await click('start');
  await p.waitForFunction(()=>!busy&&Practice.rows().length===5);
  assert.equal((await status()).origin.url,url);
  await click('import');await p.setInputFiles('#file',file);await p.check('#withLyrics');await tab('web');
  await read(url);await click('start');
  await p.waitForSelector('#allowReplaceRow');
  assert.ok(await p.isDisabled('#start'));assert.equal(await p.locator('#draftLines>div').count(),5);
  await click('close');
  assert.deepEqual(errors,[]);
  console.log('Web preview, editing, PDF, new and saved song, update, manual and duplicate checks passed')
 }finally{
  if(browser)await browser.close();
  py.stdin.end()
 }
})().catch(e=>{console.error(e);process.exitCode=1});
