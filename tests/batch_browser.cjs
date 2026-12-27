// Exercise real uploads, file matching and the background worker against a
// disposable library. The page source and aligner use offline fixtures.
'use strict';
const {chromium}=require('playwright');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {readFileSync}=require('node:fs');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const fixture=String.raw`
import hashlib, json, logging, sys, tempfile, threading, time
from contextlib import contextmanager
from pathlib import Path
import numpy as np
import soundfile as sf
logging.basicConfig(handlers=[logging.NullHandler()])
import catalog, demand, server, web_lyrics, lyrics
def fake_page(url):
    if url.endswith('/error/'):
        raise ValueError('模拟获取失败')
    first = 'utaten.com' in url
    return dict(url=url, title='练习 A' if first else '练习 B', artist='测试歌手',
                lines=[dict(parts=[['空','そら'] if first else ['音','おと']]),
                       dict(parts=[['あ','']],stanza=True)], warnings=['校对读音'])
web_lyrics.fetch=fake_page
@contextmanager
def fake_audio(folder,method,progress,recognizer):
    yield folder,method,progress
def fake_alignment(folder,lines,progress,duration,**options):
    return [dict(a=i+.1,b=i+.8,parts=line) for i,line in enumerate(lines)]
demand.lyric_audio=fake_audio
lyrics.segment_from_audio=fake_alignment
with tempfile.TemporaryDirectory() as td:
    work=Path(td)
    lib=work/'library'
    lib.mkdir()
    server.LIB=lib
    for name,hz in [('playing',220),('取消',330),('音 Ａ',440),('next',550)]:
        sf.write(work/(name+'.wav'),.1*np.sin(2*np.pi*hz*np.arange(4*44100)/44100),44100)
    src=work/'playing.wav'
    demand.add(lib,src,src.name,'original',catalog.keys(hashlib.sha256(src.read_bytes())),lambda *_:None)
    (work/'broken.wav').write_bytes(b'Not an audio file')
    (work/'音 a.LRC').write_text('[00:00.50]かな\n[00:01.50]\n[00:02.00]こえ\n[00:03.00]','utf8')
    (work/'音 a.txt').write_text('かな','utf8')
    (work/'unused.lrc').write_text('[00:00.20]あ','utf8')
    (work/'other').mkdir()
    (work/'other'/'音 a.LRC').write_text('[00:00.10]い','utf8')
    with server.LocalServer((server.HOST,0),server.Handler) as http:
        server.PORT=http.server_port
        server.BASE=f'http://{server.HOST}:{server.PORT}'
        threading.Thread(target=http.serve_forever,args=(.05,),daemon=True).start()
        print(json.dumps([server.BASE,td]),flush=True)
        sys.stdin.readline()
        http.shutdown()
        while server.imports.active():
            time.sleep(.02)
`;

(async()=>{
 const py=spawn(path.join(root,'.venv','Scripts','python.exe'),['-B','-X','utf8','-c',fixture],
  {cwd:root,windowsHide:true,stdio:['pipe','pipe','inherit']});
 let browser;
 try{
  const line=await Promise.race([once(py.stdout,'data'),once(py,'exit').then(()=>{throw Error('fixture failed')})]);
  const [base,work]=JSON.parse(line[0].toString());
  browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio']});
  const p=await browser.newPage({viewport:{width:1180,height:850},locale:'zh-CN'});
  p.setDefaultTimeout(12000);
  const errors=[];
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
  const click=id=>p.locator('#'+id).click();
  const choose=(id,...files)=>p.setInputFiles('#'+id,files.map(f=>path.join(work,f)));
  const uiState=label=>p.waitForFunction(value=>$('queuePause')?.textContent===value,label);
  const toggle=async paused=>{await click('queuePause');await uiState(paused?'继续队列':'暂停后续')};
  const queue=()=>p.evaluate(()=>get('/queue'));
  const row=file=>p.locator('#queueRows .jobRow').filter({hasText:file});
  const button=(file,name)=>row(file).getByRole('button',{name,exact:true});
  const waiting=()=>p.waitForFunction(()=>all('#queueRows small').filter(x=>x.textContent==='等待处理').length===4);
  const narrow=async()=>{
   await p.setViewportSize({width:390,height:810});
   assert.ok(await p.evaluate(()=>$('modal').scrollWidth<=$('modal').clientWidth+1));
   await p.setViewportSize({width:1180,height:850})
  };
  await p.goto(base);
  await p.locator('#title').filter({hasText:'playing'}).waitFor();
  await click('import');
  await p.check('#withAnalysis');await p.selectOption('#splitMode','fast');await p.uncheck('#withPitch');
  await choose('file','音 Ａ.wav','音 a.LRC','音 a.txt');
  assert.equal(await p.inputValue('#batchMode'),'fast');
  assert.ok(!await p.isChecked('#batchPitch'));
  assert.ok(await p.isDisabled('#enqueue'));
  assert.match(await p.innerText('#queueFiles'),/同名歌词不止一份/);
  await p.selectOption('#batchMode','solo');
  assert.ok(await p.isDisabled('#batchPitch')&&await p.isChecked('#batchPitch'));
  await p.selectOption('#batchMode','quality');
  assert.ok(!await p.isDisabled('#batchPitch')&&!await p.isChecked('#batchPitch'));
  await p.check('#batchPitch');
  await p.selectOption('#batchMode','original');
  assert.ok(await p.isDisabled('#batchPitch')&&!await p.isChecked('#batchPitch'));
  // Failed controls must remain visible through a successful background poll.
  const nextPoll=()=>p.waitForResponse(r=>r.url()===base+'/queue'&&r.request().method()==='GET');
  const failPause=route=>route.request().method()==='POST'?
   route.fulfill({status:400,json:{message:'测试暂停失败'}}):route.continue();
  await p.route('**/queue',failPause);
  await click('queuePause');await p.locator('#queueError').filter({hasText:'测试暂停失败'}).waitFor();
  await p.unroute('**/queue',failPause);await nextPoll();
  assert.equal(await p.innerText('#queueError'),'测试暂停失败');
  await toggle(true);
  assert.equal(await p.innerText('#queueError'),'');
  await choose('queueInput','broken.wav','音 Ａ.wav','取消.wav','next.wav','音 a.LRC','unused.lrc');
  assert.match(await p.innerText('#queueFiles'),/音 Ａ.wav.*音 a.LRC/);
  assert.match(await p.innerText('#queueFiles'),/跳过.*unused.lrc/);
  assert.equal(await p.locator('#queueFiles .gold').count(),1);
  await narrow();await click('enqueue');await waiting();
  const saved=await queue();
  assert.ok(saved.paused);
  assert.ok(saved.jobs.every(j=>j.mode==='original'));
  assert.deepEqual(saved.jobs.map(j=>[j.name,j.kind,j.state]),[
   ['broken.wav','','waiting'],['音 Ａ.wav','lrc','waiting'],['取消.wav','','waiting'],['next.wav','','waiting']
  ]);
  await p.reload();await p.locator('#title').filter({hasText:'playing'}).waitFor();
  await click('batchOpen');await uiState('继续队列');await waiting();
  assert.deepEqual(await queue(),saved);
  await button('取消.wav','取消').focus();
  await nextPoll();
  assert.ok(await button('取消.wav','取消').evaluate(el=>el===document.activeElement));
  await button('取消.wav','取消').click();await row('取消.wav').getByText('已取消').waitFor();
  await toggle(false);await click('close');
  await p.locator('#batchOpen').filter({hasText:'1 失败'}).waitFor();
  assert.deepEqual((await queue()).jobs.map(j=>j.state),['error','done','cancelled','done']);
  assert.equal(await p.innerText('#title'),'playing');
  assert.deepEqual((await p.evaluate(()=>get('/library'))).map(j=>j.name).sort(),['next.wav','playing.wav','音 Ａ.wav']);
  await click('batchOpen');await button('broken.wav','移除').waitFor();await narrow();
  await toggle(true);await button('broken.wav','重试').click();
  await row('broken.wav').getByText('等待重试').waitFor();
  await toggle(false);await button('broken.wav','移除').click();
  await row('broken.wav').getByText('已取消').waitFor();
  await button('音 Ａ.wav','打开').click();
  await p.locator('#title').filter({hasText:'音 Ａ'}).waitFor();
  const rows=()=>p.evaluate(()=>Practice.rows().map(r=>[r.a,r.b,r.parts.map(t=>t[0]).join('')]));
  const expected=[[.5,1.5,'かな'],[2,3,'こえ']];
  assert.deepEqual(await rows(),expected);
  await click('batchOpen');await click('queueClear');await p.waitForFunction(()=>!$('queueRows').childElementCount);
  assert.deepEqual((await queue()).jobs,[]);
  // Reimporting must preserve timing unless the overwrite box is selected.
  await choose('queueInput','音 Ａ.wav','other/音 a.LRC');
  assert.ok(!await p.isChecked('#batchReplace'));
  await click('enqueue');await row('音 Ａ.wav').getByText(/保留已有歌词/).waitFor();
  await p.reload();await p.locator('#title').filter({hasText:'音 Ａ'}).waitFor();
  assert.deepEqual(await rows(),expected);
  await click('batchOpen');await row('音 Ａ.wav').getByText(/保留已有歌词/).waitFor();
  await click('queueClear');await p.waitForFunction(()=>!$('queueRows').childElementCount);
  await choose('queueInput','音 Ａ.wav','other/音 a.LRC');
  await p.check('#batchReplace');await click('enqueue');
  await button('音 Ａ.wav','打开').click();
  await p.waitForFunction(()=>Practice.rows().length===1);
  assert.deepEqual(await rows(),[[.1,4,'い']]);
  await click('batchOpen');await button('音 Ａ.wav','打开').waitFor();
  await click('queueClear');await p.waitForFunction(()=>!$('queueRows').childElementCount);
  await toggle(true);
  // Hold the actual POST until after the browser has cancelled it. The
  // delayed body must not create a new task after cancellation.
  const addUrl='**/queue/add?*';
  let unblock;
  const gate=new Promise(resolve=>{unblock=resolve});
  const delayed=()=>gate;
  await p.route(addUrl,delayed);
  const intercepted=p.waitForRequest(addUrl);
  await choose('queueInput','取消.wav');await click('enqueue');
  const req=await intercepted;
  await button('取消.wav','取消').click();
  await row('取消.wav').waitFor({state:'detached'});
  unblock();await p.unroute(addUrl,delayed);
  const wav=file=>readFileSync(path.join(work,file));
  const delayedReply=await p.request.post(req.url(),{headers:{'X-VocalScope':'1'},data:wav('取消.wav')});
  assert.ok(delayedReply.ok());
  assert.deepEqual((await queue()).jobs,[]);
  // The service accepts the upload but the browser never sees the reply.
  // Reconciliation should expose just one server-side job.
  let firstKey,secondKey;
  const disconnect=async route=>{
   const key=new URL(route.request().url()).searchParams.get('key');
   if(!firstKey)firstKey=key;
   else{secondKey=key;await route.fetch({postData:wav('next.wav')})}
   await route.abort()
  };
  await p.route(addUrl,disconnect);
  await choose('queueInput','next.wav');await click('enqueue');
  await button('next.wav','重试').click();await row('next.wav').getByText('等待处理').waitFor();
  assert.match(firstKey,/^[a-f0-9]{32}$/);assert.equal(firstKey,secondKey);
  assert.equal(await row('next.wav').count(),1);
  assert.deepEqual((await queue()).jobs.map(j=>j.key),[firstKey]);
  await button('next.wav','取消').click();await row('next.wav').getByText('已取消').waitFor();
  await p.unroute(addUrl,disconnect);
  await click('queueClear');await p.waitForFunction(()=>!$('queueRows').childElementCount);

  // URL previews are attached to individual selected files. Choosing a
  // different list or editing a URL must invalidate the previous approval.
  const pair=file=>p.locator('.batchSong').filter({hasText:file});
  const first=pair('音 Ａ.wav'),second=pair('next.wav');
  const source=el=>el.locator('.batchSource').click();
  const preview=async(el,url)=>{
   await el.locator('input').fill(url);
   await el.locator('.batchFetch').click();
   await el.locator('.batchReview').waitFor()
  };
  const a='https://utaten.com/lyric/demo1/',b='https://www.uta-net.com/song/203/';
  await choose('queueInput','音 Ａ.wav','音 a.LRC');
  assert.ok(await p.isHidden('#batchMethod'));
  await source(first);
  assert.ok(await p.isDisabled('#enqueue'));
  assert.ok(await p.isVisible('#batchMethod'));
  const previewRoute='**/lyrics/preview';
  let resumePreview;
  const pendingPreview=new Promise(resolve=>{resumePreview=resolve});
  const holdPreview=()=>pendingPreview;
  await p.route(previewRoute,holdPreview);
  const sent=p.waitForRequest(previewRoute);
  await first.locator('input').fill(b);await first.locator('.batchFetch').click();await sent;
  await first.locator('input').fill(a);resumePreview();await p.unroute(previewRoute,holdPreview);
  assert.ok(await first.locator('.batchReview').isHidden());
  assert.ok(await p.isDisabled('#enqueue'));
  await preview(first,a);
  assert.match(await first.locator('.batchReview').innerText(),/练习 A.*测试歌手.*2 句/);
  assert.equal(await first.locator('rt').textContent(),'そら');
  assert.match(await first.locator('.batchReview').innerText(),/校对读音/);
  assert.ok(await p.isDisabled('#enqueue'));await narrow();
  await first.locator('.batchAccept').click();assert.ok(await p.isEnabled('#enqueue'));
  await source(first);await first.locator('input').fill('https://utaten.com/lyric/error/');
  assert.ok(await first.locator('.batchReview').isHidden());
  await first.locator('.batchFetch').click();await first.getByText(/模拟获取失败/).waitFor();
  assert.ok(await p.isDisabled('#enqueue'));
  await source(first);assert.match(await first.innerText(),/音 a.LRC/);
  assert.ok(await p.isEnabled('#enqueue'));assert.ok(await p.isHidden('#batchMethod'));
  await source(first);await preview(first,a);await first.locator('.batchAccept').click();
  await p.check('#batchReplace');
  await choose('queueInput','音 Ａ.wav','音 a.LRC','next.wav','playing.wav');
  assert.ok(!await p.isChecked('#batchReplace'));
  assert.doesNotMatch(await first.innerText(),/练习 A/);
  assert.match(await first.innerText(),/音 a.LRC/);
  await source(first);await preview(first,a);await first.locator('.batchAccept').click();
  await source(second);await preview(second,b);assert.equal(await second.locator('rt').textContent(),'おと');
  await p.selectOption('#batchMethod','fast');
  await click('close');await click('batchOpen');
  assert.equal(await p.inputValue('#batchMethod'),'fast');
  assert.match(await first.innerText(),/练习 A/);
  assert.match(await second.innerText(),/练习 B/);
  assert.ok(await p.isDisabled('#enqueue'));
  await second.locator('.batchAccept').click();
  await p.check('#batchReplace');
  await click('enqueue');
  await p.waitForFunction(()=>all('#queueRows small').filter(x=>x.textContent==='等待处理').length===3);
  const jobs=(await queue()).jobs;
  assert.deepEqual(jobs.map(j=>[j.name,j.kind]),[['音 Ａ.wav','web'],['next.wav','web'],['playing.wav','']]);
  await p.reload();await p.locator('#title').filter({hasText:'音 Ａ'}).waitFor();
  await click('batchOpen');await uiState('继续队列');await toggle(false);
  await button('playing.wav','打开').waitFor();
  const complete=(await queue()).jobs;
  assert.deepEqual(complete.map(j=>j.state),['done','done','done']);
  for(const [i,url,kana] of [[0,a,'そら'],[1,b,'おと']]){
   const doc=await p.evaluate(id=>get('/lyrics/'+id),complete[i].id);
   assert.equal(doc.source,'web');assert.equal(doc.origin.url,url);
   assert.equal(doc.rows[0].parts[0][1],kana);assert.equal(doc.rows[1].stanza,true)
  }
  assert.deepEqual(errors,[]);
  console.log('Batch upload, pause/recovery, local pairing and per-song URL preview checks passed')
 }finally{
  if(browser)await browser.close();
  py.stdin.end()
 }
})().catch(e=>{console.error(e);process.exitCode=1});
