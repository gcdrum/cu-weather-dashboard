/* TST-only independent threat display recovery. No outage engine changes. */
(function(root){
'use strict';
const H=3600000, finite=v=>typeof v==='number'&&Number.isFinite(v);
const utc=v=>{const s=String(v||'');return Date.parse(/(?:Z|[+-]\d\d:\d\d)$/i.test(s)?s:s+'Z')};
const usable=(v,n=10)=>Array.isArray(v)&&v.length===12&&v.filter(finite).length>=n;
const start=now=>Math.floor(now/H)*H;
const fresh=(v,now,age)=>Number.isFinite(utc(v))&&utc(v)<=now+H&&now-utc(v)<=age;
const clear=(detail)=>({status:'none',label:'BELOW THRESHOLD',phase:'clear',detail});
const unknown=(detail)=>({status:'unknown',label:'DATA UNAVAILABLE',phase:'unknown',detail});
const timed=(ms,now,detail,status='possible')=>{const n=Math.max(1,Math.ceil((ms-now)/H));return {status,label:ms<=now?'ONGOING':'POSSIBLE - '+n+' hr',phase:ms<=now?'ongoing':'upcoming',detail}};
function contiguous(times,now,n=6){
 for(let i=0;i<n;i++)if(!times.has(start(now)+i*H))return false;
 return true;
}
function nativeQuiet(hrrr,rrfs,now){
 const rows=[Array.isArray(hrrr)?hrrr.filter(r=>r.model==='hrrr'):[],rrfs?.hours||[]];
 const sets=rows.map((q,i)=>q.filter(r=>fresh(r.source_cycle||r.cycle,now,6*H)&&utc(r.time)>=start(now)&&usable(r.site_dbz,12)).map(r=>{
  const region=i===0?['upstream_west','approach_west','springfield_area'].map(k=>r.zones?.[k]):[];
  const values=[...r.site_dbz,...region];
  return {ms:utc(r.time),peak:values.every(finite)?Math.max(...values):null};
 }));
 // Never replace a convective/DCAPE positive or assert "clear" on a radar gap.
 if(sets.some(s=>s.some(r=>finite(r.peak)&&r.peak>=35)))return null;
 const valid=sets.map(s=>new Set(s.filter(r=>finite(r.peak)&&r.peak<35).map(r=>r.ms)));
 if(!valid.every(s=>contiguous(s,now)))return null;
 let n=0;while(valid.every(s=>s.has(start(now)+n*H)))n++;
 return clear('No modeled ≥35 dBZ convection across all 12 CU points in HRRR and RRFS, including HRRR upstream/approach zones, for '+n+' consecutive current/forecast hours. This is a reflectivity-based negative screen; DCAPE qualification remains unavailable. Not a guarantee against storms or damaging winds.');
}
function surfaceRows(feed,now){
 return Object.entries(feed?.models||{}).filter(([,m])=>fresh(m.updated,now,3*H)).flatMap(([model,m])=>(m.hours||[]).map(r=>({...r,ms:utc(r.time),model,source:m.source})).filter(r=>r.ms>=start(now)));
}
function flooding(feed,now){
 const rows=surfaceRows(feed,now).filter(r=>usable(r.precip_in));
 const hits=rows.filter(r=>r.precip_in.some(v=>finite(v)&&v>=.5)).sort((a,b)=>a.ms-b.ms);
 if(hits.length){const r=hits[0];return timed(r.ms,now,'12-point '+r.model.toUpperCase()+' hourly precipitation screen. First ≥0.50 in/hr at '+new Date(r.ms).toISOString()+'. Not a flash-flood guidance or drainage assessment.');}
 const models=[...new Set(rows.map(r=>r.model))];
 let best=0;
 for(const model of models){
  const m=new Set(rows.filter(r=>r.model===model).map(r=>r.ms));
  let n=0;while(m.has(start(now)+n*H))n++;
  best=Math.max(best,n);
 }
 if(best<6)return unknown('No fresh surface precipitation forecast with at least 10/12 valid samples for six consecutive hours. Missing values are not zero.');
 const peak=Math.max(...rows.flatMap(r=>r.precip_in.filter(finite)));
 return clear('Maximum modeled sampled hourly precipitation '+peak.toFixed(2)+' in; below 0.50 in/hr. '+best+' consecutive evaluated hours from a single model; available models: '+models.join(', ')+'. Rainfall-rate screen only, not flash-flood or drainage assessment.');
}
function freeze(feed,now){
 const rows=surfaceRows(feed,now).filter(r=>finite(r.temperature_f?.[4]));
 // Existing ambient light is central Springfield, not minimum across CU.
 const local=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'}).formatToParts(new Date(now));
 const p=Object.fromEntries(local.map(x=>[x.type,x.value]));
 const day=new Date(Date.UTC(+p.year,+p.month-1,+p.day+(+p.hour<8?0:1))).toISOString().slice(0,10);
 const localKey=ms=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(ms)).replace(' ','T');
 const overnight=rows.filter(r=>localKey(r.ms)<=day+'T08:00');
 // Either model can signal freezing. Negative needs a complete central-point series through 8 AM.
 const values=overnight.map(r=>({...r,v:r.temperature_f[4]}));
 if(!values.length)return unknown('No fresh central Springfield temperature forecast.');
 const min=values.reduce((a,b)=>a.v<=b.v?a:b);
 const current=values.filter(r=>r.ms===start(now));
 const low=values.filter(r=>r.v<32).sort((a,b)=>a.ms-b.ms)[0];
 const detail='Central Springfield modeled temperature, through 8 AM local: '+min.v.toFixed(1)+'°F low ('+min.model.toUpperCase()+'). Forecast, not measured temperature.';
 if(low){
  const status=min.v<10?'extreme':min.v<20?'likely':'elevated';
  if(current.some(r=>r.v<32))return {status,label:'FREEZING NOW',phase:'ongoing',detail};
  return {...timed(low.ms,now,detail,status),label:'UPCOMING · ~'+Math.max(1,Math.ceil((low.ms-now)/H))+' hr'};
 }
 for(const model of new Set(values.map(r=>r.model))){
  const t=new Set(values.filter(r=>r.model===model).map(r=>r.ms));
  let ms=start(now);while(localKey(ms)<=day+'T08:00'&&t.has(ms))ms+=H;
  if(localKey(ms)>day+'T08:00')return clear(detail);
 }
 return unknown(detail+' Coverage is incomplete; no modeled freezing signal in available hours.');
}
const api={nativeQuiet,flooding,freeze,usable};
if(typeof module==='object'&&module.exports){module.exports=api;return;}
let feed=null,echoH=null,echoR=null,loading=true;
function apply(name,result){if(!result)return;root.cuTstApplyThreat?.(name,result.status,result.detail,{phase:result.phase,label:result.label});}
function mountFreeze(){
 if(document.getElementById('cu-freezing-temp-row'))return;
 const host=document.querySelector('[data-threat-key="Extreme heat"]')?.closest('.threat-row');
 if(!host)return;
 const row=host.cloneNode(true);row.id='cu-freezing-temp-row';
 row.querySelectorAll('[id]').forEach(el=>el.removeAttribute('id'));
 const heading=row.querySelector('[data-threat-key]');
 if(!heading)return;heading.textContent='Ambient below 32°F';heading.dataset.threatKey='Ambient below 32°F';
 host.parentElement.insertBefore(row,host.nextSibling);
}
function flood(){
 if(loading||!feed)return null;
 const st=flooding(feed,Date.now());
 if(st.status==='unknown')return null; // Let corrected live 12-point controller try.
 apply('Flooding',st);
 const el=document.getElementById('cu-v46-flood-diagnostic');
 if(el)el.textContent='TST · FLOODING DATA STATUS — '+st.label+'. '+st.detail;
 root.cuV46FloodState=st;return st;
}
function convective(){
 const st=nativeQuiet(echoH,echoR,Date.now());
 if(!st)return false;
 apply('Straight-line wind',st);apply('Microburst / downburst',st);return true;
}
root.cuTstThreatRepair={flood,convective};
function render(){
 mountFreeze();
 apply('Ambient below 32°F',loading?{status:'waiting',label:'WAITING FOR DATA',phase:'waiting',detail:'Loading published surface guidance.'}:freeze(feed,Date.now()));
 root.cuV46UpdateFlooding?.();
 root.cuV41UpdateConvectiveHazards?.();
}
async function json(path){const r=await fetch(path+'?t='+Date.now(),{cache:'no-store'});if(!r.ok)throw Error('HTTP '+r.status);return r.json();}
async function refresh(){
 const result=await Promise.allSettled([json('tst-data/surface_threats.json'),json('reflectivity.json'),json('rrfs_reflectivity.json')]);
 if(result[0].status==='fulfilled')feed=result[0].value;
 if(result[1].status==='fulfilled')echoH=result[1].value;
 if(result[2].status==='fulfilled')echoR=result[2].value;
 loading=false;render();
}
render();refresh();setInterval(refresh,60000);setInterval(render,5000);
})(typeof window==='undefined'?globalThis:window);
