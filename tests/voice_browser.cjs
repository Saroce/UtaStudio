// Optional integration test. Uses a disposable library and a generated
// oscillator stream. No system microphone, desktop interaction or network.
'use strict';
const {chromium}=require('playwright');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const fixture=String.raw`
import tempfile, threading, hashlib, json, sys
import numpy as np
import soundfile as sf
from pathlib import Path
import catalog, demand, features, lyrics, server
with tempfile.TemporaryDirectory() as temp:
    base=Path(temp)
    server.LIB=base/'library'
    server.LIB.mkdir()
    raw=base/'tone.wav'
    sf.write(raw,.08*np.sin(2*np.pi*440*np.arange(44100*6)/44100),44100)
    ident=demand.add(server.LIB,raw,raw.name,'original',catalog.keys(hashlib.sha256(raw.read_bytes())),lambda *_:None)
    lyrics.create(server.LIB/ident,'lrc','[00:00.50]トーン\n[00:02.50]\n[00:04.00]テスト'.encode(),lambda *_:None)
    with server.LocalServer((server.HOST,0),server.Handler) as http:
        server.PORT=http.server_port
        server.BASE=f'http://{server.HOST}:{server.PORT}'
        threading.Thread(target=http.serve_forever,daemon=True).start()
        print(server.BASE,flush=True)
        sys.stdin.readline()
        http.shutdown()
`;
(async()=>{
 const py=spawn(path.join(root,'.venv','Scripts','python.exe'),['-B','-X','utf8','-c',fixture],{cwd:root,windowsHide:true,stdio:['pipe','pipe','inherit']});
 let browser;
 try{
  const base=(await Promise.race([once(py.stdout,'data'),once(py,'exit').then(()=>{throw Error('fixture failed')})]))[0].toString().trim();
  browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio','--use-fake-device-for-media-stream']});
  const p=await browser.newPage({viewport:{width:1250,height:850},locale:'zh-CN'});
  const errors=[];
  p.on('pageerror',e=>{errors.push(e);console.error(e)});
  p.setDefaultTimeout(9000);
  await p.addInitScript(()=>{
   window.requests=0;
   navigator.mediaDevices.getUserMedia=async()=>{
    window.requests++;
    if(window.refuse)throw new DOMException('denied','NotAllowedError');
    const ac=Sound.context(),dest=ac.createMediaStreamDestination(),gain=ac.createGain(),tone=ac.createOscillator();
    window.tone=tone;window.mic=dest.stream;
    tone.frequency.value=440;gain.gain.value=.1;tone.connect(gain);gain.connect(dest);tone.start();
    if(window.pending)await new Promise(resolve=>window.grant=resolve);
    return dest.stream
   }
  });
  await p.route('**/library',r=>r.fulfill({json:[]}));
  await p.goto(base);
  const click=id=>p.locator('#'+id).click();
  const mic=()=>p.evaluate(()=>window.mic.getAudioTracks()[0].readyState);
  const checkWidth=async selector=>assert.ok(await p.locator(selector).evaluate(el=>el.scrollWidth<=el.clientWidth+1),selector);
  await p.waitForSelector('#empty');
  await click('voiceOpen');
  assert.equal(await p.evaluate(()=>window.requests),0);
  await click('vsStart');
  await p.waitForFunction(()=>document.querySelector('#vsScores').textContent.includes('A4'));
  await p.evaluate(()=>{window.tone.frequency.value=220});
  await p.waitForFunction(()=>document.querySelector('#vsScores').textContent.includes('A3'));
  await click('vsStart');
  assert.equal(await mic(),'ended');
  await click('vsSave');
  assert.deepEqual(await p.evaluate(()=>[VoiceStudio.profile.low,VoiceStudio.profile.high]),[57,69]);
  await click('vsHold');await p.selectOption('#vsNote','69');await p.selectOption('#vsSeconds','3');
  await click('vsStart');
  await p.waitForFunction(()=>!document.querySelector('#vsSave').disabled);
  assert.equal(await mic(),'ended');
  assert.match(await p.locator('#vsScores').innerText(),/3\.00 秒/);
  await click('vsSave');
  const held=await p.evaluate(()=>JSON.parse(localStorage.getItem('uta-voice-tests-v1'))[0]);
  assert.equal(held.target,69);
  assert.ok(Math.abs(held.offset)<3&&Math.abs(held.drift)<5&&held.scatter<5);
  assert.ok(held.inside>2.9);
  await p.setViewportSize({width:390,height:800});
  await checkWidth('#voiceDialog');
  await p.locator('#vsHistory button').first().click();
  await p.locator('#vsHistory button').first().click();
  assert.match(await p.locator('#vsHistory summary').innerText(),/0/);
  await p.evaluate(()=>{window.refuse=true});
  await click('vsStart');
  await p.waitForFunction(()=>document.querySelector('#vsStatus').textContent.includes('拒绝'));
  await p.evaluate(()=>{window.refuse=false;window.pending=true});
  await click('vsStart');await p.waitForFunction(()=>window.grant);
  await click('vsExit');await p.evaluate(()=>window.grant());
  await p.waitForFunction(()=>window.mic.getAudioTracks()[0].readyState==='ended');
  await p.unroute('**/library');
  await p.reload();
  await p.waitForSelector('#songLines .phrase');
  await p.evaluate(()=>{d.hasPitch=true;d.curve=Array(600).fill(69);d.flags=Array(600).fill(0)});
  await click('voiceLive');
  assert.equal(await p.evaluate(()=>window.requests),0);
  await checkWidth('#voiceDock');
  await click('vsTrack');
  await p.waitForFunction(()=>document.querySelector('#voiceDock .vsCurrent b').textContent==='A4');
  assert.match(await p.locator('#voiceDock .vsReadout strong').innerText(),/接近/);
  await p.evaluate(()=>{window.tone.frequency.value=220});
  await p.selectOption('#vsOctave','12');
  await p.waitForFunction(()=>document.querySelector('#voiceDock .vsCurrent b').textContent==='A3'&&document.querySelector('#voiceDock .vsReadout strong').textContent.includes('接近'));
  await p.selectOption('#vsScope','0');
  await click('vsPlay');
  await p.waitForFunction(()=>!audio.paused);
  await click('vsClose');
  assert.equal(await mic(),'ended');
  await click('analysisPage');
  await p.evaluate(()=>{audio.pause();select(.8,1.7)});
  await click('voiceLive');await p.selectOption('#vsScope','ab');await click('vsPlay');
  await p.waitForFunction(()=>loop&&!audio.paused&&pos()>=.8&&pos()<1.7);
  await p.keyboard.press('Escape');
  assert.ok(await p.locator('#voiceDock').isHidden());
  await click('lyricPage');
  await p.locator('.recordLine').first().click();
  await click('takeStart');
  await p.waitForFunction(()=>document.querySelector('#vsRecording .vsCurrent b')?.textContent==='A4');
  assert.equal(await p.evaluate(()=>window.requests),2);
  await click('takeCancel');
  assert.equal(await mic(),'ended');
  assert.equal(await p.locator('#vsRecording').count(),0);
  await click('takeClose');
  assert.deepEqual(errors,[]);
  console.log('Voice tests passed: range, hold, live pitch, octave, overlay, permission cancellation and release.')
 } finally {if(browser)await browser.close();py.stdin.end()}
})().catch(e=>{console.error(e);process.exitCode=1});
