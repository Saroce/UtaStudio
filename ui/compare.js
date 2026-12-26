'use strict';
// Horizontal time is in sung seconds. Reference frames stay on the original
// 10 ms song clock, even for a slowed and transposed rehearsal.
const TakeCompare=(()=>{
 function series(song,take,delay,octave){
  const {a,b,key,rate,lead,result}=take;
  const duration=(b-a)/rate,n=Math.ceil(duration*100);
  const ref=[],voice=[],valid=[],spans=[];
  let sum=0,count=0,low=Infinity,high=-Infinity,refStart,voiceStart,refEnd,voiceEnd,peak;
  for(let i=0;i<n;i++){
   const j=Math.round(a*100+i*rate),k=Math.round((lead+delay)*100+i);
   const x=song.curve[j],y=result?.curve[k];
   ref.push(x?x+key:0);voice.push(y?y+octave:0);
   for(const v of [ref[i],voice[i]])if(v){low=Math.min(low,v);high=Math.max(high,v)}
   const cleanRef=x&&!song.flags[j],cleanVoice=y&&!result.flags[k];
   if(cleanRef){refStart??=i;refEnd=i}
   if(cleanVoice){voiceStart??=i;voiceEnd=i;peak=Math.max(peak||0,y)}
   valid.push(!!(cleanRef&&cleanVoice))
  }
  // Ignore isolated frames, pitch jumps and ambiguous tracking. Mark only
  // sustained deviations so a transient slide doesn't flood the review list.
  let start=null,hold=0,longest=0,scatter=null;
  function finishHold(i){
   if(i-hold>=40&&i-hold>longest){
    const values=voice.slice(hold,i);
    const mean=values.reduce((n,v)=>n+v,0)/values.length;
    const variance=values.reduce((n,v)=>n+(v-mean)**2,0)/values.length;
    longest=i-hold;scatter=Math.round(Math.sqrt(variance)*100)
   }
  }
  for(let i=0;i<=n;i++){
   const stable=valid[i]&&[ref,voice].every(v=>Math.abs(v[i]-v[i-2])<.75&&Math.abs(v[i]-v[i+2])<.75);
   const diff=stable?(voice[i]-ref[i])*100:0;
   if(stable){sum+=Math.abs(diff);count++}
   if(!stable||Math.abs(ref[i]-ref[hold])>.55){
    finishHold(i);hold=stable?i:i+1
   }
   if(start!==null&&(Math.abs(diff)<50||Math.sign(diff)!==Math.sign(voice[start]-ref[start]))){
    if(i-start>=12){
     let total=0;
     for(let j=start;j<i;j++)total+=voice[j]-ref[j];
     spans.push({a:start/100,b:i/100,diff:Math.round(total*100/(i-start))})
    }
    start=null
   }
   if(Math.abs(diff)>=50)start??=i
  }
  if(!Number.isFinite(low)){low=57;high=69}
  if(high-low<6){const m=(low+high)/2;low=m-3;high=m+3}
  const pairs=refStart!=null&&voiceStart!=null;
  return {ref,voice,duration,spans,peak,scatter,
   low:Math.floor(low)-1,high:Math.ceil(high)+1,
   deviation:count>=12?Math.round(sum/count):null,matched:count/100,
   onset:pairs?(voiceStart-refStart)/100:null,tail:pairs?(voiceEnd-refEnd)/100:null}
 }
 function draw(el,data){
  const g=canvas(el),w=el.clientWidth,h=el.clientHeight;
  const {ref,voice,duration,low,high,spans}=data;
  const x=t=>38+t/duration*(w-54),y=m=>12+(h-40)*(high-m)/(high-low);
  g.font='12px Consolas,monospace';g.textBaseline='middle';g.textAlign='right';
  for(let m=low;m<=high;m+=Math.max(1,Math.ceil(17*(high-low)/(h-40)))){
   g.fillStyle='#24323c';g.fillRect(38,y(m),w-54,1);
   g.fillStyle='#9db0be';g.fillText(pitchName(m),32,y(m))
  }
  const step=[.1,.2,.5,1,2,5,10,20,30,60,90].find(t=>duration/t*60<w-54)||120;
  for(let i=0;i*step<duration;i++){
   const t=i*step;
   g.fillStyle='#25303a';g.fillRect(x(t),12,1,h-40);
   g.fillStyle='#97a9bc';g.textAlign='center';g.fillText(+t.toFixed(1)+'s',x(t),h-12)
  }
  for(const s of spans){
   g.fillStyle='#ffb25825';g.fillRect(x(s.a),11,x(s.b)-x(s.a),h-37);
   g.fillStyle='#ffc177';g.fillRect(x(s.a),9,x(s.b)-x(s.a),2)
  }
  for(const [values,color] of [[ref,'#91f2c6'],[voice,'#79b6ff']]){
   g.beginPath();g.strokeStyle=color;g.lineWidth=2.4;g.lineCap='round';g.lineJoin='round';
   values.forEach((v,i)=>{
    if(!v)return;
    if(!i||!values[i-1]||Math.abs(v-values[i-1])>2)g.moveTo(x(i/100),y(v));
    else g.lineTo(x(i/100),y(v))
   });
   g.stroke()
  }
 }
 return {series,draw}
})();
if(typeof module!=='undefined')module.exports=TakeCompare;
