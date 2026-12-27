// Synthetic whole-song audio and a virtual mic. No library or user profile is shared.
'use strict';
const {chromium}=require('playwright');
const {spawn}=require('node:child_process');
const path=require('node:path');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const root=path.resolve(__dirname,'..');
const fixture=String.raw`
import tempfile, threading, hashlib, json, sys
from pathlib import Path
import soundfile as sf
import numpy as np
import demand, lyrics, server, catalog, pitch, features
with tempfile.TemporaryDirectory() as temp:
    base=Path(temp)
    lib=server.LIB=base/'library'
    lib.mkdir()
    raw=base/'probe.wav'
    def tone(hz,seconds,rate=16000):
        return (.13*np.sin(2*np.pi*hz*np.arange(rate*seconds)/rate)).astype('f')
    sf.write(raw,tone(440,126),16000)
    file=base/'exercise.wav'
    sf.write(file,np.concatenate([np.zeros(3*16000),tone(440,58),tone(493.88,4),tone(440,64)]),16000)
    mic=base/'mic.wav'
    sf.write(mic,tone(440,5,48000),48000)
    uid=demand.add(lib,raw,raw.name,'original',catalog.keys(hashlib.sha256(raw.read_bytes())),lambda *_:None)
    folder=lib/uid
    lyrics.create(folder,'lrc','[00:00.50]テスト一\n[00:03.50]\n[00:58.00]テスト二\n[01:02.00]\n[02:00.00]テスト三\n[02:05.50]'.encode(),lambda *_:None)
    info=features.read(folder/'info.json')
    info.update(mode='fast',model='Test')
    features.dump(folder/'info.json',info)
    stereo,sr=sf.read(catalog.original(folder,catalog.audio_spec(folder)))
    sf.write(folder/'vocals.flac',stereo,sr)
    sf.write(folder/'backing.flac',stereo*.5,sr)
    data=features.read(folder/'data.json')
    curve=np.full(12600,69.)
    notes=pitch.segments(curve,np.zeros(len(curve)),np.full(len(curve),440.),folder)
    data.update(curve=curve.tolist(),notes=notes,flags=[0]*len(curve))
    features.dump(folder/'data.json',data)
    with server.LocalServer((server.HOST,0),server.Handler) as http:
        server.PORT=http.server_port
        server.BASE=f'http://{server.HOST}:{server.PORT}'
        threading.Thread(target=http.serve_forever,daemon=True).start()
        print(json.dumps([server.BASE,str(mic),str(file)]),flush=True)
        sys.stdin.readline()
        http.shutdown()
`;
(async()=>{
 const py=spawn(path.join(root,'.venv','Scripts','python.exe'),['-B','-X','utf8','-c',fixture],{cwd:root,windowsHide:true,stdio:['pipe','pipe','inherit']});
 let browser;
 try{
  const [base,mic,file]=JSON.parse((await Promise.race([once(py.stdout,'data'),once(py,'exit').then(()=>{throw Error('fixture failed')})]))[0].toString());
  browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-file-for-fake-audio-capture='+mic]});
  const p=await browser.newPage({viewport:{width:1320,height:940},locale:'zh-CN'});
  p.setDefaultTimeout(14000);
  const errors=[],requests=[];
  p.on('pageerror',e=>{console.error(e);errors.push(e)});
  p.on('response',r=>{if(r.url().endsWith('/recording/analyze'))requests.push(r.status())});
  const text=id=>p.locator('#'+id).innerText(),click=id=>p.click('#'+id);
  const shot=async name=>{if(process.env.UTA_SHOTS)await p.screenshot({path:'build/full-'+name+'.png'})};
  const complete=async()=>{
   await p.waitForFunction(()=>document.querySelector('#takeState').textContent.includes('已完成')||!document.querySelector('#takeStart').disabled,null,{timeout:230000});
   console.log(await text('takeState'),await text('takeEngine'),await text('takeMetrics'));
   assert.match(await text('takeState'),/已完成/);
   assert.deepEqual(requests.splice(0),[200,200,200])
  };
  await p.goto(base);await p.waitForSelector('.recordLine');
  await shot('studio');
  await click('wholeTake');
  assert.ok(await p.isEnabled('#takeStart'));
  await click('takeStart');
  await p.waitForSelector('#takeDialog.taking');
  await p.waitForFunction(()=>document.querySelector('#takeText').textContent.length>0);
  await shot('recording');
  if(process.env.UTA_FULL_MIC){
   await complete();
   assert.ok(parseInt(await text('takeMetrics').then(s=>s.split('\n')[1]))<8);
  }else{
   await p.setViewportSize({width:390,height:800});
   await p.waitForSelector('#takeFinish');
   assert.ok(await p.evaluate(()=>document.querySelector('#takeFinish').getBoundingClientRect().bottom<=innerHeight));
   await shot('record-small');
   await click('takeFinish');
   await p.waitForFunction(()=>document.querySelector('#takeState').textContent.includes('已完成'),null,{timeout:60000});
   assert.match(await text('takeLine'),/提前结束/);
   assert.deepEqual(requests.splice(0),[200]);
   await p.setViewportSize({width:1320,height:940})
  }
  await click('takeClose');
  await click('fileTake');await p.fill('#fileOffset','1500');
  await p.setInputFiles('#audioTake',file);
  assert.match(await text('takeState'),/有效的起点/);
  await p.fill('#fileOffset','3');await p.setInputFiles('#audioTake',file);
  await complete();
  assert.equal(await p.locator('.reportLine').count(),3);
  assert.equal(await p.locator('.reportLine.weak').count(),1);
  assert.match(await p.innerText('.reportLine.weak'),/02.*\n.*持续偏高/);
  await shot('result');
  await click('jumpReport');
  await p.waitForFunction(()=>document.querySelector('#takeReport').getBoundingClientRect().top<innerHeight*.8);
  await p.click('.reportTools button:text("只看难句")');
  assert.equal(await p.locator('.reportLine:visible').count(),1);
  await click('takeKeep');await p.waitForFunction(()=>document.querySelector('#takeKeep').textContent==='已保留');
  await click('takeClose');await p.reload();await click('weakLines');
  await p.waitForSelector('.reportLine.weak');await shot('book');
  await p.setViewportSize({width:390,height:800});await shot('mobile');
  assert.ok(await p.evaluate(()=>{const el=document.querySelector('#takeDialog');return el.scrollWidth<=el.clientWidth+1}));
  await p.click('.reportLine button:text("对听")');
  await p.waitForFunction(()=>document.querySelector('#takeState').textContent.includes('原唱回听'));
  await click('takeStop');
  await click('allWeak');
  assert.ok(await p.evaluate(()=>document.querySelector('#takeGraph').width>100));
  await click('allWeak');await p.click('.reportLine button:text("重练")');
  assert.match(await text('takeLine'),/第 2 句/);
  await click('takeClose');await click('weakLines');await p.click('.reportTrain');
  assert.equal(await p.inputValue('#drillLines'),'2');
  await click('drillGo');await p.waitForSelector('#drillBar');
  assert.match(await text('drillStatus'),/第 2 句/);await click('drillStop');
  assert.deepEqual(errors,[]);
  console.log('Whole-song checks passed')
 }finally{
  if(browser)await browser.close();
  py.stdin.end()
 }
})().catch(e=>{console.error(e);process.exitCode=1});
