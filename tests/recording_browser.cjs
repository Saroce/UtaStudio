// Optional end-to-end check. Requires Playwright and Edge. The browser can
// only see a temporary library and a synthetic, repeating microphone tone.
'use strict';
const {chromium}=require('playwright');
const {spawn}=require('node:child_process');
const path=require('node:path');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const root=path.resolve(__dirname,'..');
const fixture=String.raw`
import tempfile, threading, hashlib, json, sys
import soundfile as sf
import numpy as np
from pathlib import Path
import demand, lyrics, server, catalog, pitch, features
with tempfile.TemporaryDirectory() as temp:
    base=Path(temp)
    lib=base/'library'
    lib.mkdir()
    server.LIB=lib
    raw=base/'probe.wav'
    sf.write(raw,.12*np.sin(2*np.pi*440*np.arange(44100*6)/44100),44100)
    mic=base/'mic.wav'
    sf.write(mic,.2*np.sin(2*np.pi*440*np.arange(48000*5)/48000),48000)
    uid=demand.add(lib,raw,raw.name,'original',catalog.keys(hashlib.sha256(raw.read_bytes())),lambda *_:None)
    folder=lib/uid
    lyrics.create(folder,'lrc','[00:00.50]テスト\n[00:02.50]\n[00:04.00]テスト'.encode(),lambda *_:None)
    info=features.read(folder/'info.json')
    info.update(mode='fast',model='Test')
    features.dump(folder/'info.json',info)
    stereo=sf.read(catalog.original(folder,catalog.audio_spec(folder)))[0]
    sf.write(folder/'vocals.flac',stereo,44100)
    sf.write(folder/'backing.flac',stereo*.5,44100)
    data=features.read(folder/'data.json')
    curve=np.full(600,69.)
    notes=pitch.segments(curve,np.zeros(600),np.full(600,440.),folder)
    data.update(curve=curve.tolist(),notes=notes,flags=[0]*600)
    features.dump(folder/'data.json',data)
    with server.LocalServer((server.HOST,0),server.Handler) as http:
        server.PORT=http.server_port
        server.BASE=f'http://{server.HOST}:{server.PORT}'
        threading.Thread(target=http.serve_forever,daemon=True).start()
        print(json.dumps([server.BASE,str(mic)]),flush=True)
        sys.stdin.readline()
        http.shutdown()
`;
(async()=>{
 const py=spawn(path.join(root,'.venv','Scripts','python.exe'),['-B','-X','utf8','-c',fixture],{cwd:root,windowsHide:true,stdio:['pipe','pipe','inherit']});
 let browser;
 try{
  const [base,mic]=JSON.parse((await Promise.race([once(py.stdout,'data'),once(py,'exit').then(()=>{throw Error('fixture failed')})]))[0].toString());
  browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-file-for-fake-audio-capture='+mic]});
  const p=await browser.newPage({viewport:{width:1260,height:890},locale:'zh-CN'});
  p.setDefaultTimeout(14000);
  const errors=[];
  p.on('pageerror',e=>{console.error(e);errors.push(e)});
  p.on('console',m=>{if(m.type()==='error')console.error(m.text())});
  await p.addInitScript(()=>{
   const get=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
   navigator.mediaDevices.getUserMedia=async opts=>{
    window.micStream=await get(opts);return window.micStream
   }
  });
  await p.goto(base);
  const text=id=>p.locator('#'+id).innerText();
  const open=()=>p.locator('.recordLine').first().click();
  const click=id=>p.click('#'+id);
  const run=async()=>{
   await click('takeStart');
   await p.waitForFunction(()=>document.querySelector('#takeState').textContent.includes('已完成')||!document.querySelector('#takeStart').disabled);
   console.log(await text('takeState'),await text('takeEngine'),await text('takeMetrics'));
   assert.match(await text('takeState'),/已完成/);
   assert.equal(await p.evaluate(()=>window.micStream.getTracks()[0].readyState),'ended')
  };
  await open();
  assert.equal(await p.evaluate(()=>!!window.micStream),false);
  await run();
  const metrics=()=>p.evaluate(()=>Array.from(document.querySelectorAll('#takeMetrics strong'),b=>b.innerText));
  assert.ok(parseInt((await metrics())[0])<5);
  assert.equal((await metrics())[2],'A4');
  await click('hearBoth');
  await p.waitForFunction(()=>document.querySelector('#takeState').textContent.includes('录音回听'));
  await click('takeStop');
  const [download]=await Promise.all([p.waitForEvent('download'),click('takeDownload')]);
  const raw=require('node:fs').readFileSync(await download.path());
  assert.equal(raw.toString('ascii',0,4),'RIFF');assert.equal(raw.readUInt32LE(24),16000);
  assert.equal(raw.length,raw.readUInt32LE(40)+44);
  await p.selectOption('#takeOctave','12');
  assert.ok(Math.abs(parseInt((await metrics())[0])-1200)<5);
  await p.selectOption('#takeOctave','0');
  await p.locator('#takeDelay').press('ArrowRight');
  assert.equal(await text('delayText'),'10 ms');
  await click('delayReset');
  await click('takeKeep');
  await p.waitForFunction(()=>document.querySelector('#takeKeep').textContent==='已保留');
  await click('takeClose');
  await p.reload();await open();
  await p.waitForFunction(()=>document.querySelector('#takeHistory').options.length===2);
  await p.selectOption('#takeHistory',{index:1});assert.equal((await metrics())[2],'A4');
  await click('takeClose');
  await p.selectOption('#speed','0.8');
  await click('lower');await p.waitForFunction(()=>document.querySelector('#keyValue').textContent==='−1');
  await open();await run();
  assert.ok(Math.abs(parseInt((await metrics())[0])-100)<6);
  assert.match(await text('takeSpans'),/偏高/);
  assert.match(await text('takeState'),/2.50/);
  if(process.env.UTA_SHOTS)await p.screenshot({path:'build/take-desktop.png'});
  await p.setViewportSize({width:390,height:800});
  assert.ok(await p.evaluate(()=>{const el=document.querySelector('#takeDialog');return el.scrollWidth<=el.clientWidth+1}));
  if(process.env.UTA_SHOTS)await p.screenshot({path:'build/take-mobile.png'});
  await p.selectOption('#takeHistory',{index:2});
  // A saved take can use a different key and rate than the studio.
  await click('hearOriginal');
  await p.waitForFunction(()=>document.querySelector('#keyValue').textContent==='原调');
  await click('takeStop');
  await click('takeDelete');await click('takeDelete');
  await p.waitForFunction(()=>document.querySelector('#takeHistory').options.length===2);
  await p.selectOption('#takeHistory',{index:1});await p.click('#takeSpans .again');
  assert.match(await text('takeLine'),/难点/);
  await click('takeClose');
  await p.waitForFunction(()=>document.querySelector('#keyValue').textContent==='−1');
  assert.equal(await p.inputValue('#speed'),'0.8');
  await p.setViewportSize({width:1260,height:890});
  await click('analysisPage');await click('recordRange');
  await click('takeStart');
  await p.waitForFunction(()=>window.micStream.getTracks()[0].readyState==='live');
  await click('takeClose');
  assert.equal(await p.evaluate(()=>window.micStream.getTracks()[0].readyState),'ended');
  await p.route('**/music/*/data.json',async route=>{
   const response=await route.fetch(),data=await response.json();
   await route.fulfill({response,json:{...data,hasStems:false,hasPitch:false,curve:[],notes:[],other:[],flags:[]}})
  });
  await p.reload();await click('lyricPage');await open();
  await p.waitForTimeout(250);
  assert.equal(await p.locator('#takeHistory option').count(),1);
  await p.selectOption('#takeGuide','dry');
  await run();assert.equal((await metrics())[0],'—');assert.equal((await metrics())[2],'A4');
  assert.match(await text('takeHint'),/追加音高/);
  await p.evaluate(()=>{navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('denied','NotAllowedError')}});
  await click('takeStart');await p.waitForFunction(()=>document.querySelector('#takeState').textContent.includes('权限'));
  await click('takeClose');
  assert.deepEqual(errors,[]);
  // Simulate updating the files while the old Python server is still running.
  const missing=/\/(recording|timing|capture|compare|resume)\.js$/;
  await p.route(missing,route=>route.fulfill({status:404}));
  await p.reload();
  await p.waitForSelector('#startup.failed');
  assert.match(await text('startup'),/旧服务/);
  assert.deepEqual(errors,[]);
  await p.unroute(missing);await p.click('#startup a');
  await p.waitForSelector('#studio');
  await p.waitForSelector('#startup',{state:'hidden'});
  assert.deepEqual(errors,[]);
  console.log('Recording browser checks passed')
 }finally{
  if(browser)await browser.close();
  py.stdin.end()
 }
})().catch(e=>{console.error(e);process.exitCode=1});
