/* Reviewed advisory diagnostics. No inferred tornado gusts or changes to historical fit. */
(function(root){
'use strict';
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const ms=x=>Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/i.test(String(x))?x:String(x)+'Z');
const fresh=(t,now,h=6)=>finite(ms(t))&&ms(t)<=now&&now-ms(t)<=h*3600000;
const mean=a=>a.length>=2?a.reduce((s,x)=>s+x,0)/a.length:null;
const analogue=mph=>{const p=[[20,2],[25,3.5],[30,8],[35,8],[40,8],[45,8],[50,15],[55,40],[70,49.3333]];
 if(!finite(mph)||mph<20)return null;
 for(let i=1;i<p.length;i++)if(mph<=p[i][0])return p[i-1][1]+(p[i][1]-p[i-1][1])*(mph-p[i-1][0])/(p[i][0]-p[i-1][0]);
 return p.at(-1)[1]; };
function audit(row,raw,now){
 const cycles=(row?.cycles||[]).filter(r=>fresh(r.cycle,now)&&finite(r.peak_mph)).sort((a,b)=>ms(b.cycle)-ms(a.cycle));
 const distinct=cycles.filter((r,i)=>cycles.findIndex(s=>ms(s.cycle)===ms(r.cycle))===i);
 if(distinct.length<3||!finite(raw))return {value:raw,status:'unverified',cycles:distinct};
 // Only suppress a raw high that matches an older verified outlier and is
 // superseded by a newer run and corroborated by another distinct run at this exact time.
 const a=distinct[0],b=distinct[1];
 const c=distinct.slice(1).find(x=>Math.abs(x.peak_mph-raw)<=2&&x.peak_mph-a.peak_mph>=15);
 const support=c&&distinct.slice(1).find(x=>x!==c&&Math.abs(a.peak_mph-x.peak_mph)<=10&&c.peak_mph-x.peak_mph>=15);
 if(c&&support&&raw-Math.max(a.peak_mph,support.peak_mph)>=13)
   return {value:Math.max(a.peak_mph,support.peak_mph),status:'superseded outlier',cycles:distinct,outlier:c.cycle};
 if(a.peak_mph-Math.max(b.peak_mph,distinct[2].peak_mph)>=15&&Math.abs(b.peak_mph-distinct[2].peak_mph)<=10&&Math.abs(raw-a.peak_mph)<=2)
   return {value:raw,status:'newest high — unconfirmed; retained',cycles:distinct};
 return {value:raw,status:'retained',cycles:distinct};
}
function stormRows(soundings,refl,now,assumed=55){
 const profiles=soundings?.sites?.ksgf?.hours||[];
 const rows={};
 for(const r of refl||[]){
  const t=ms(r.time),cycle=ms(r.source_cycle||r.cycle);
  if(r.model!=='hrrr'||!fresh(r.source_cycle||r.cycle,now)||!finite(t)||t<now-3600000||t>now+18*3600000||!finite(r.zones?.springfield_area))continue;
  const candidates=profiles.filter(p=>ms(p.time)===t&&fresh(p.cycle,now)&&Math.abs(ms(p.cycle)-cycle)<=2*3600000).sort((a,b)=>Math.abs(ms(a.cycle)-cycle)-Math.abs(ms(b.cycle)-cycle));
  const p=candidates[0]; if(!p||!['HSLC signal','Sheared unstable'].includes(p.screen)||r.zones.springfield_area<35)continue;
  const sites=Array.isArray(r.site_dbz)&&r.site_dbz.length===12&&r.site_dbz.every(finite)?r.site_dbz.filter(x=>x>=35).length:null;
  const key=new Date(t).toISOString().slice(0,13),same=ms(p.cycle)===cycle;
  // An illustrative sensitivity only: proportional to sampled echo coverage,
  // not a calibrated feeder footprint. No value when there is no sampled echo.
  const row={time:r.time,screen:p.screen,cape:p.metrics?.sbcape,dbz:r.zones.springfield_area,sites,same,profileCycle:p.cycle,reflectivityCycle:r.source_cycle||r.cycle,impact:sites>0?analogue(assumed)*sites/12:null};
  if(!rows[key]||cycle>ms(rows[key].reflectivityCycle))rows[key]=row;
 }
 return rows;
}
// Event-passage sensitivity: union of distinct sampled echo locations across the
// qualifying hour and at most one contiguous following same-cycle hour.
// This is a conditional planning scenario, not an expected number of outages;
// post-passage echoes do not extend the HSLC/tornado environmental classification.
function passageRows(soundings,refl,now,assumed=55){
 const anchors=stormRows(soundings,refl,now,assumed), rows={};
 const validSites=r=>Array.isArray(r?.site_dbz)&&r.site_dbz.length===12&&r.site_dbz.every(finite);
 const matches=(time,cycle)=>(refl||[]).find(r=>r.model==='hrrr'&&ms(r.time)===time&&ms(r.source_cycle||r.cycle)===ms(cycle)&&finite(r.zones?.springfield_area)&&r.zones.springfield_area>=35&&validSites(r));
 for(const anchor of Object.values(anchors)){
  const start=ms(anchor.time),cycle=anchor.reflectivityCycle,first=matches(start,cycle);
  if(!first)continue;
  const next=matches(start+3600000,cycle);
  const union=first.site_dbz.map((v,i)=>v>=35||(next&&next.site_dbz[i]>=35));
  const exposure=union.filter(Boolean).length;
  if(!exposure)continue;
  const end=start+(next?3600000:0),impact=analogue(assumed)*exposure/12;
  const event={start:new Date(start).toISOString(),end:new Date(end).toISOString(),instantSites:anchor.sites,nextSites:next?next.site_dbz.filter(v=>v>=35).length:null,uniqueSites:exposure,impact,assumed,cycle,timing:'Conditional event-window sensitivity, not hourly outage forecast'};
  // Repeat the same conditional event-window estimate on its covered hours;
  // no summation of outages or duplicate sites.
  for(let t=start;t<=end;t+=3600000){
   const k=new Date(t).toISOString().slice(0,13);
   if(!rows[k]||rows[k].impact<impact)rows[k]=event;
  }
 }
 return rows;
}
const api={audit,stormRows,passageRows,mean,analogue,ms,fresh};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
if(!root?.document)return;
const env=root.document.currentScript?.dataset.environment==='PRD'?'PRD':'TST';
root.cuTstOutageReview=api;
let native=null, storms={},passages={},assumed=55;
api.gust=(time,raw)=>audit(native?.hours?.find(r=>ms(r.time)===ms(time)),raw,Date.now());
api.storm=(time)=>storms[String(time).slice(0,13)]||null;
api.passage=(time)=>passages[String(time).slice(0,13)]||null;
api.assumed=()=>assumed;
const fmt=t=>new Date(ms(t)).toLocaleString('en-US',{timeZone:'America/Chicago',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
function setup(){
 const canvas=document.getElementById('live-forecast-chart');if(!canvas)return;
 const host=document.createElement('div');host.id='cu-tst-outage-review';host.style.cssText='margin:8px 0;padding:10px;border:1px solid #385b70;border-radius:8px;background:#102532;color:#dceaf2;font:12px Segoe UI,Arial';
 host.innerHTML='<b style="color:#8fdcff">'+env+' · Outage forecast review</b><div>Magenta: independent model mean (at least 2). Conditional storm curve is excluded from the mean.</div><div>Wind fit unchanged pending historical CU event calibration: 40 mph → 3.1 feeders (target ~5); 55 → 15.5 (~15); 60 → 26.3 (~20), if all sites have the same gust. Gold curve: conditional storm-passage sensitivity (historical convective envelope × unique sampled echo fraction across ≤2 consecutive same-cycle hours). Assumes selected gust affects those locations. Not a forecast, probability, feeder GIS footprint, or additive total. The possible tornado timing remains independent.</div><label>Assumed convective gust: <select id="cu-tst-assumption" style="background:#213c4e;color:#fff;border:1px solid #547b91;border-radius:4px"><option>45</option><option selected>55</option><option>60</option><option>65</option></select> mph</label><div id="cu-tst-storm-status" style="color:#f4cf84"></div><div id="cu-tst-native-status"></div><div id="cu-tst-anomaly-status"></div>';
 canvas.closest('.cu-chart-scroll')?.insertAdjacentElement('beforebegin',host);
 if(!host.isConnected)canvas.parentElement.insertAdjacentElement('beforebegin',host);
 let sounding=null,refl=[];
 function repaint(){
  storms=stormRows(sounding,refl,Date.now(),assumed);
  passages=passageRows(sounding,refl,Date.now(),assumed);
  const a=Object.values(storms).sort((a,b)=>ms(a.time)-ms(b.time));
  host.querySelector('#cu-tst-storm-status').textContent=a.length?a.map(r=>fmt(r.time)+': '+r.screen+', '+r.dbz.toFixed(0)+' dBZ, '+(r.sites===null?'site coverage unknown':r.sites+'/12 CU points ≥35 dBZ')+', '+(r.same?'same cycle':'mixed cycles ≤2h')+(finite(r.impact)?' · '+r.impact.toFixed(1)+' feeder sensitivity':' · regional watch only / no numeric scenario')).join(' | '):'No matched current Springfield HSLC/sheared-unstable profile and ≥35 dBZ signal, or data unavailable.';
  const seen=new Set();const eventRows=Object.values(passages).filter(e=>{const k=e.start+'|'+e.end+'|'+e.cycle;if(seen.has(k))return false;seen.add(k);return true;});
  if(eventRows.length)host.querySelector('#cu-tst-storm-status').textContent+=' | '+eventRows.map(e=>fmt(e.start)+(e.end!==e.start?' – '+fmt(e.end):'')+': '+e.uniqueSites+'/12 distinct echo sites across passage; '+e.impact.toFixed(1)+' feeder CONDITIONAL sensitivity at '+e.assumed+' mph (not expected outages). Following-hour echoes do not extend the HSLC diagnosis.').join(' | ');
  host.querySelector('#cu-tst-native-status').textContent=native?'Native HRRR 15-min cycle audit: '+native.complete_intervals+'/'+native.hours.length+' intervals with ≥3 cycles (next '+native.target_hours+'h). Updated '+fmt(native.checked_at)+'.':'Native HRRR cycle audit unavailable; no gusts suppressed.';
  root.cuV40UpdateOperationalWind?.();root.drawForecast?.();
 }
 api.renderAnomalies=(rows)=>{
  const e=host.querySelector('#cu-tst-anomaly-status');
  const flags=rows.filter(x=>x.status==='superseded outlier'||x.status.startsWith('newest high'));
  e.textContent=flags.length?flags.map(x=>fmt(x.t)+': '+x.raw.toFixed(1)+' mph → '+x.value.toFixed(1)+' mph ('+x.status+')').join(' | '):'No qualifying superseded anomaly in the loaded API forecast. Raw gusts remain available. Unverified highs are retained.';
 };
 host.querySelector('select').addEventListener('change',e=>{assumed=Number(e.target.value);repaint();});
 async function get(file){try{const r=await fetch(file+'?t='+Date.now(),{cache:'no-store'});return r.ok?await r.json():null;}catch{return null;}}
 async function refresh(){
  const [n,s,r]=await Promise.all([get('tst_gust_review.json'),get('tst_soundings.json'),get('reflectivity.json')]);
  native=n?.schema===1&&Array.isArray(n.hours)&&fresh(n.checked_at,Date.now(),2)?n:null;
  sounding=s?.schema===1?s:null;refl=Array.isArray(r)?r:[];repaint();
 }
 refresh();setInterval(refresh,60000);
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',setup);else setup();
})(typeof window==='undefined'?null:window);
