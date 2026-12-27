// Exercise the real HTML, scripts and styles without a server, library or microphone.
'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const rows=Array.from({length:44},(_,i)=>({
 a:i,b:i+.8,parts:[['練習','れんしゅう'],['のテストフレーズ','']],translation:'测试译文',review:i===1
}));
const song={
 id:'sample',name:'练习曲 · 界面布局与长标题测试.wav',duration:rows.length,hasPitch:true,hasStems:true,
 wave:Array(1800).fill(60),curve:Array(rows.length*100).fill(69),flags:[],
 notes:rows.map((_,i)=>[i*100,i*100+80,69,440,0])
};
const data={'/library':[song],'/music/sample/data.json':song,'/lyrics/sample':{rows},'/status':{status:'idle'},'/queue':{jobs:[]}};
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio']});
 try{
  const p=await browser.newPage({locale:'zh-CN'});
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.setDefaultTimeout(5000);
  // Keep real media elements and their controls, but skip audio downloads.
  await p.addInitScript(()=>{window.Audio=class extends Audio{set src(value){}}});
  await p.route('**/*',route=>{
   const url=new URL(route.request().url()).pathname;
   if(data[url])return route.fulfill({json:data[url]});
   if(url==='/'||/^\/[\w.-]+\.(js|css)$/.test(url))
    return route.fulfill({path:path.join(__dirname,'..','ui',url==='/'?'index.html':url)});
   return route.fulfill({status:404})
  });
  await p.goto('http://uta.test/');
  const lines=p.locator('#songLines');
  await lines.waitFor();
  for(const [width,height] of [[2560,1229],[1600,940],[1366,768],[1024,768],[768,900],[390,844],[360,740]]){
   await p.setViewportSize({width,height});
   const fits=async()=>assert.deepEqual(await p.evaluate(()=>
    [...document.querySelectorAll('html,.songRail,.workspaceBody,.controls,#songLines')].filter(el=>el.scrollWidth>el.clientWidth+1)
     .map(el=>el.id||el.tagName)),[],`Horizontal overflow at ${width}px`);
   await fits();
   if(width>=1000){
    for(const id of ['play','wave','songLines','how','voiceLive','drillOpen','weakLines','reviewOpen']){
     assert.ok(await p.locator('#'+id).evaluate(el=>{
      const r=el.getBoundingClientRect();
      return r.top>=0&&r.bottom<=innerHeight+1&&el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
     }),`#${id} off screen or obscured at ${width}px`)
    }
    await lines.hover();await p.mouse.wheel(0,540);
    await p.waitForFunction(()=>document.getElementById('songLines').scrollTop>0);
    assert.equal(await p.evaluate(()=>scrollY),0);
    await p.click('#follow');
    await p.waitForFunction(()=>document.getElementById('songLines').scrollTop===0)
   }
   await p.check('#showRanges');
   await lines.locator('.lineRange').first().click();
   await lines.locator('.graph canvas').waitFor();
   await fits();
   await p.uncheck('#showRanges');
   await p.click('#voiceLive');
   await p.waitForSelector('#voiceDock');await fits();
   await p.click('#vsClose');
   await p.click('#analysisPage');await p.waitForSelector('#pitch');await fits();
   await p.click('#lyricPage');await lines.waitFor()
  }
  await p.setViewportSize({width:1440,height:900});
  const wave=await p.locator('#wave').boundingBox();
  await p.mouse.move(wave.x+wave.width/2,wave.y+wave.height/2);
  assert.match(await p.innerText('#seekHint'),/^00:(21\.9|22\.0)/);
  await p.mouse.click(wave.x+wave.width/2,wave.y+wave.height/2);
  assert.ok(Math.abs(await p.evaluate(()=>pos())-22)<.1);
  assert.deepEqual(errors,[]);
  console.log('Practice layout, independent scrolling, follow and pitch views passed')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
