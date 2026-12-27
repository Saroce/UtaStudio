// Optional Playwright + Edge regression test. Route the entire fake origin
// in memory; the real music library, audio devices and browser are not used.
'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const ui=name=>fs.readFileSync(path.join(__dirname,'..','ui',name),'utf8');
const html=ui('index.html').replace(/<link[^>]*>|<script[^>]*><\/script>/g,'');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio']});
 try{
  const page=await browser.newPage({viewport:{width:1150,height:840}});
  page.setDefaultTimeout(4000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:html}));
  const load=async()=>{
   await page.goto('http://uta.test/');
   await page.addStyleTag({content:ui('style.css')+ui('shortcuts.css')});
   await page.evaluate(()=>{
    window.$=id=>document.getElementById(id);
    window.Recording={active:false};window.VoiceStudio={modal:false};window.Practice={active:false};
    window.d={};window.actions=[];window.changeSpeed=n=>actions.push(n);
    window.toast=()=>{};
    window.modal=(title,body)=>{$('dialogTitle').textContent=title;$('content').innerHTML=body;$('modal').showModal()};
    $('studio').hidden=false;$('startup').hidden=true;
    $('songLines').innerHTML='<article class="phrase" aria-current="location"><button id="mic" class="recordLine"></button></article>';
    document.querySelectorAll('#studio button').forEach(b=>b.onclick=()=>actions.push(b.id));
    document.body.insertAdjacentHTML('beforeend','<textarea id="typing"></textarea><div id="editable" contenteditable="true"></div>')
   });
   await page.addScriptTag({content:ui('shortcuts.js')});
   await page.evaluate(()=>{Shortcuts.setup();Shortcuts.setup()})
  };
  const press=key=>page.keyboard.press(key);
  const check=async expected=>assert.deepEqual(await page.evaluate(()=>actions.splice(0)),expected);
  const bind=async(id,key)=>{await page.click('[data-bind="'+id+'"]');await press(key)};
  await load();
  for(const k of ['Space','ArrowRight','ArrowLeft','ArrowUp','Home','End','x','c','Shift+c','Control+c'])await press(k);
  await check(['play','next','back','toStart','toEnd',-1,1]);
  await page.focus('#speed');await press('x');await press('c');
  await check([-1,1]);
  await page.focus('#typing');await press('x');await press('Space');await press('End');
  await page.focus('#editable');await press('c');await press('Home');
  await check([]);
  await page.focus('#play');
  await page.keyboard.down('x');await page.keyboard.down('x');await page.keyboard.up('x');
  await check([-1]);
  await page.evaluate(()=>{Recording.active=true});await press('ArrowLeft');
  await page.evaluate(()=>{Recording.active=false;VoiceStudio.modal=true});await press('ArrowLeft');
  await page.evaluate(()=>{VoiceStudio.modal=false;VoiceStudio.active=true});await press('ArrowLeft');
  await check(['back']);
  await page.click('#shortcuts');await press('c');await check([]);
  await bind('play','x');
  assert.match(await page.innerText('#shortcutHint'),/减速/);
  assert.ok(await page.isDisabled('#shortcutSave'));
  await press('Escape');
  assert.ok(await page.isVisible('#shortcutEditor'));
  await bind('play','Shift+p');await bind('markA','a');await bind('recordRange','r');
  await bind('drillOpen','g');await bind('voiceLive','v');await bind('higher','Shift+h');
  await page.click('#shortcutSave');
  assert.equal(await page.getAttribute('#play','aria-keyshortcuts'),'Shift+P');
  assert.match(await page.innerText('#help'),/Shift\+P/);
  await load();
  for(const k of ['Space','p','Shift+p','a','r','g','v','Shift+h'])await press(k);
  await check(['play','markA','recordRange','drillOpen','voiceLive','higher']);
  await page.evaluate(()=>{Practice.active=true});
  for(const k of ['ArrowUp','ArrowDown','a','r'])await press(k);
  await check(['prevLine','nextLine','mic']);
  await page.click('#shortcuts');await bind('play','x');await page.click('#shortcutMove');
  await page.click('#shortcutSave');await press('x');await check(['play']);
  assert.equal(await page.getAttribute('#speed','aria-keyshortcuts'),'C');
  await page.click('#shortcuts');await bind('play','Backspace');await page.click('#shortcutCancel');
  await press('x');await check(['play']);
  await page.setViewportSize({width:390,height:810});
  await page.click('#shortcuts');
  assert.equal(await page.evaluate(()=>['modal','shortcutEditor','shortcutActions'].every(id=>$(id).scrollWidth<=$(id).clientWidth+1)),true);
  await page.click('#shortcutReset');await page.click('#shortcutSave');
  await load();await press('x');await press('Space');await check([-1,'play']);
  assert.deepEqual(errors,[]);
  console.log('Shortcut editor and bindings passed')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
