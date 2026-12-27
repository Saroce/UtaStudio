// Offline browser regression. Only a disposable library and synthetic tones
// are used. The test opens the recording dialog without requesting a mic.
'use strict';
const {chromium}=require('playwright');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const fixture=String.raw`
import hashlib, tempfile, threading, sys
from pathlib import Path
import numpy as np
import soundfile as sf
import catalog, demand, features, lyrics, server
with tempfile.TemporaryDirectory() as td:
    work=Path(td)
    lib=work/'library'
    lib.mkdir()
    server.LIB=lib
    source=work/'sample.wav'
    sf.write(source,.1*np.sin(2*np.pi*440*np.arange(44100*8)/44100),44100)
    uid=demand.add(lib,source,source.name,'original',catalog.keys(hashlib.sha256(source.read_bytes())),lambda *_:None)
    song=lib/uid
    rows=[dict(a=i+.5,b=i+1.2,parts=[['かなかな','']],review=i in [1,3]) for i in range(5)]
    lyrics.save(song,dict(source='txt',rows=rows))
    data=features.read(song/'info.json')
    data.update(mode='fast',model='Test')
    features.dump(song/'info.json',data)
    audio=sf.read(catalog.original(song,catalog.audio_spec(song)))[0]
    for name in ['vocals','backing']:sf.write(song/(name+'.flac'),audio,44100)
    # Model outputs are synthetic. Use the real HTTP handler and preview bounds.
    def stub(work,lines,progress,duration,**options):
        step=duration/len(lines)
        return [dict(a=i*step+.1,b=i*step+.7) for i in range(len(lines))]
    lyrics.segment_from_audio=stub
    with server.LocalServer((server.HOST,0),server.Handler) as http:
        server.PORT=http.server_port
        server.BASE=f'http://{server.HOST}:{server.PORT}'
        threading.Thread(target=http.serve_forever,daemon=True).start()
        print(server.BASE,flush=True)
        sys.stdin.readline()
        http.shutdown()
`;
(async()=>{
 const py=spawn(path.join(root,'.venv','Scripts','python.exe'),['-B','-X','utf8','-c',fixture],
  {cwd:root,windowsHide:true,stdio:['pipe','pipe','inherit']});
 let browser;
 try{
  const base=(await Promise.race([once(py.stdout,'data'),once(py,'exit').then(()=>{throw Error('fixture failed')})]))[0].toString().trim();
  browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio']});
  const p=await browser.newPage({viewport:{width:1180,height:850},locale:'zh-CN'});
  const errors=[];
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
  p.setDefaultTimeout(9000);
  const click=id=>p.locator('#'+id).click();
  const rows=()=>p.evaluate(()=>Practice.rows());
  const current=()=>p.evaluate(()=>({track,rate:+speed.value,voice:+$('voiceGain').value,music:+$('musicGain').value}));
  const closed=()=>p.locator('#modal').waitFor({state:'hidden'});
  const narrow=async()=>{
   await p.setViewportSize({width:390,height:810});
   assert.ok(await p.evaluate(()=>{const e=$('modal');return e.scrollWidth<=e.clientWidth+1}));
   await p.setViewportSize({width:1180,height:850})
  };
  await p.goto(base);
  await p.locator('#songLines .phrase').first().waitFor();
  await click('play');await p.waitForFunction(()=>!audio.paused);
  // Sample exact lyric boundaries in one task, before the next playback frame.
  const highlights=await p.evaluate(()=>{
   const lines=[...document.querySelectorAll('#songLines .phrase')];
   const selected=cls=>lines.flatMap((el,i)=>el.classList.contains(cls)?[i+1]:[]);
   const sample=t=>{
    Practice.sync(t);
    return [t,selected('current'),selected('sounding'),$('practiceState').textContent]
   };
   const states=[.499,.5,1.2,1.499,1.5,5.2,7.99].map(sample);
   audio.pause();states.push(sample(1.35));
   jump(0);Practice.scrollToLine(false);
   return states
  });
  assert.deepEqual(highlights,[
   [.499,[],[],'前奏'],[.5,[1],[1],''],[1.2,[1],[1],'间奏'],[1.499,[1],[1],'间奏'],
   [1.5,[2],[2],''],[5.2,[5],[5],'尾奏'],[7.99,[5],[5],'尾奏'],[1.35,[1],[],'间奏']
  ]);
  await click('reviewOpen');
  assert.equal(await p.locator('.reviewLine').count(),2);await narrow();
  await click('reviewListen');await p.waitForFunction(()=>!audio.paused);
  await click('reviewListen');await p.waitForFunction(()=>audio.paused);
  await click('reviewEdit1');
  await p.fill('#translation','edited');
  await click('saveTime');await p.waitForSelector('#reviewConfirm1');
  assert.equal((await rows())[1].review,true);
  assert.equal((await rows())[1].translation,'edited');
  await click('reviewConfirm1');await p.waitForFunction(()=>!Practice.rows()[1].review);
  assert.equal(await p.locator('.reviewLine').count(),1);
  await p.locator('#regionReview summary').click();
  await p.selectOption('#reviewFirst','1');await p.selectOption('#reviewLast','2');
  await click('reviewPreview');await p.waitForSelector('#reviewApply');
  assert.equal((await rows())[1].a,1.5);
  await click('reviewDiscard');assert.equal((await rows())[1].a,1.5);
  await click('reviewPreview');await click('reviewApply');
  await p.waitForFunction(()=>Practice.rows()[1].a===1.3);
  assert.equal((await rows())[3].a,3.5);
  await click('reviewUndo');await p.waitForFunction(()=>Practice.rows()[1].a===1.5);
  await click('close');await closed();
  const tune=()=>p.locator('.phrase .tune').first().click();
  await tune();await p.fill('#endTime','1.64');
  await click('saveTime');assert.match(await p.innerText('#bad'),/重叠/);
  await p.fill('#endTime','1.2');await p.locator('#structure summary').click();
  await p.selectOption('#lineAction','split');
  await p.evaluate(()=>$('editLine').setSelectionRange(2,2));await click('splitHere');
  assert.equal(await p.inputValue('#extraText'),'かな');await narrow();
  await click('saveTime');await closed();
  assert.equal((await rows()).length,6);assert.equal((await rows())[1].a,.85);
  await tune();await p.locator('#structure summary').click();await p.selectOption('#lineAction','merge');
  await click('saveTime');await closed();assert.equal((await rows()).length,5);
  await tune();await p.locator('#structure summary').click();await p.selectOption('#lineAction','after');
  await p.fill('#extraText','かな');await click('saveTime');await closed();
  assert.equal((await rows())[1].a,1.2);assert.equal((await rows())[1].b,1.5);
  await p.selectOption('#speed','1.2');
  const prior=await current();
  await click('drillOpen');await narrow();
  await p.fill('#drillLines','0');assert.ok(await p.isDisabled('#drillGo'));
  await p.fill('#drillLines','1, 4');
  await p.locator('.drillStage button').last().click();await p.locator('.drillStage button').last().click();
  await p.locator('[data-field=gap]').first().fill('1');
  await p.locator('[data-field=voice]').last().fill('0');
  await p.locator('[data-field=times]').last().fill('1');
  await click('drillGo');await p.waitForFunction(()=>!audio.paused);
  await click('drillPause');assert.ok(await p.evaluate(()=>audio.paused));
  await click('drillPause');await p.waitForFunction(()=>track==='backing'&&audio.paused);
  await click('drillPause');await p.waitForTimeout(1100);
  assert.ok(await p.evaluate(()=>audio.paused));
  await click('drillNext');await p.waitForFunction(()=>!audio.paused&&track==='mix');
  assert.match(await p.innerText('#drillStatus'),/第 4 句/);
  await click('drillStop');assert.deepEqual(await current(),prior);
  await p.evaluate(()=>Practice.drill([0,3]));
  assert.equal(await p.inputValue('#drillLines'),'1, 4');
  await p.locator('[data-field=voice]').first().fill('35');
  for(const el of await p.locator('[data-field=gap]').all())await el.fill('0');
  await click('drillRecord');await click('drillGo');
  await p.waitForFunction(()=>track==='mixer'&&+$('voiceGain').value===35);
  await p.waitForFunction(()=>track==='backing'&&$('drillStatus').textContent.includes('第 4 句'));
  await p.waitForSelector('#takeDialog[open]');
  assert.deepEqual(await current(),prior);
  assert.match(await p.innerText('#takeLine'),/04/);
  await click('takeClose');
  assert.deepEqual(errors,[]);
  console.log('Review, timing structure and progressive singing browser checks passed')
 }finally{
  if(browser)await browser.close();
  py.stdin.end()
 }
})().catch(e=>{console.error(e);process.exitCode=1});
