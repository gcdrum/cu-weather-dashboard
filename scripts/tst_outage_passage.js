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
const baseline=mph=>Math.max(0,.2431*Math.expm1(.5216*Math.max(0,(mph-15)/5)));
const MPH=2.2369362920544;
// Same location order as scripts/update_hrrr.py, which samples both gust and REFC.
const POINTS=[[37.258,-93.405],[37.290,-93.310],[37.258,-93.190],[37.221,-93.395],[37.209,-93.292],[37.215,-93.210],[37.170,-93.392],[37.150,-93.292],[37.155,-93.220],[37.095,-93.405],[37.088,-93.300],[37.095,-93.220]];
const validPoints=w=>w?.model==='hrrr'&&Array.isArray(w.points)&&w.points.length===12&&w.points.every((p,i)=>finite(p.lat)&&finite(p.lon)&&Math.abs(p.lat-POINTS[i][0])<.00001&&Math.abs(p.lon-POINTS[i][1])<.00001);
const validSites=r=>Array.isArray(r?.site_dbz)&&r.site_dbz.length===12&&r.site_dbz.every(finite);
const cycleOf=r=>r.source_cycle||r.cycle;
function pointRows(r,wind){
 if(!validSites(r)||!validPoints(wind))return null;
 const h=(wind.hours||[]).find(h=>ms(h.time)===ms(r.time)&&ms(h.source_cycle)===ms(cycleOf(r)));
 if(!h||!Array.isArray(h.gust_ms)||h.gust_ms.length!==12||!h.gust_ms.every(x=>finite(x)&&x>=0))return null;
 return h.gust_ms.map((g,i)=>{
  const mph=g*MPH,dbz=r.site_dbz[i],base=baseline(mph),echo=dbz>=35;
  // Use existing possible-wind threshold. Echo alone is not damaging wind.
  const qualified=echo&&mph>=30,convective=qualified?analogue(mph):null;
  return {name:wind.points[i].name,mph,dbz,echo,qualified,base:base/12,impact:Math.max(base,convective??0)/12};
 });
}
const sum=(points,key)=>points.reduce((n,p)=>n+p[key],0);
function stormRows(soundings,refl,now,wind){
 const profiles=soundings?.sites?.ksgf?.hours||[],rows={};
 for(const r of refl||[]){
  const t=ms(r.time),cycle=ms(cycleOf(r));
  if(r.model!=='hrrr'||!fresh(cycleOf(r),now)||!finite(t)||t<now-3600000||t>now+18*3600000||!finite(r.zones?.springfield_area))continue;
  const candidates=profiles.filter(p=>ms(p.time)===t&&fresh(p.cycle,now)&&Math.abs(ms(p.cycle)-cycle)<=2*3600000).sort((a,b)=>Math.abs(ms(a.cycle)-cycle)-Math.abs(ms(b.cycle)-cycle));
  const p=candidates[0]; if(!p||!['HSLC signal','Sheared unstable'].includes(p.screen)||r.zones.springfield_area<35)continue;
  const points=pointRows(r,wind);
  const sites=validSites(r)?r.site_dbz.filter(x=>x>=35).length:null;
  const row={time:r.time,screen:p.screen,cape:p.metrics?.sbcape,dbz:r.zones.springfield_area,sites,same:ms(p.cycle)===cycle,profileCycle:p.cycle,reflectivityCycle:cycleOf(r),points,impact:points?sum(points,'impact'):null};
  const key=new Date(t).toISOString().slice(0,13);
  if(!rows[key]||cycle>ms(rows[key].reflectivityCycle))rows[key]=row;
 }
 return rows;
}
// Hourly estimate: evaluate each site independently using that site's model gust,
// reflectivity and the existing historical wind fits. Never substitute a regional
// peak gust for a site. Following-hour echoes are storm passage only, not tornado.
function passageRows(soundings,refl,now,wind){
 const anchors=stormRows(soundings,refl,now,wind),rows={};
 for(const anchor of Object.values(anchors)){
  if(!anchor.points||!anchor.sites)continue;
  const start=ms(anchor.time),cycle=anchor.reflectivityCycle;
  const next=(refl||[]).find(r=>r.model==='hrrr'&&ms(r.time)===start+3600000&&ms(cycleOf(r))===ms(cycle)&&r.zones?.springfield_area>=35&&validSites(r)&&r.site_dbz.some(v=>v>=35));
  const second=next?pointRows(next,wind):null;
  const hours=[{time:anchor.time,points:anchor.points},...(second?[{time:next.time,points:second}]:[])];
  const uniqueSites=anchor.points.filter((p,i)=>p.echo||second?.[i].echo).length;
  const eventImpact=anchor.points.reduce((n,p,i)=>n+Math.max(p.impact,second?.[i].impact??0),0);
  for(const h of hours){
   const t=ms(h.time),k=new Date(t).toISOString().slice(0,13);
   const row={time:h.time,start:new Date(start).toISOString(),end:new Date(ms(hours.at(-1).time)).toISOString(),cycle,points:h.points,echoSites:h.points.filter(p=>p.echo).length,qualifiedSites:h.points.filter(p=>p.qualified).length,baseline:sum(h.points,'base'),impact:sum(h.points,'impact'),eventImpact,uniqueSites,anchor:t===start};
   if(!rows[k]||ms(cycle)>ms(rows[k].cycle)||(ms(cycle)===ms(rows[k].cycle)&&row.anchor))rows[k]=row;
  }
 }
 return rows;
}
const api={audit,stormRows,passageRows,pointRows,mean,analogue,baseline,ms,fresh};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
if(!root?.document)return;
const env=root.document.currentScript?.dataset.environment==='PRD'?'PRD':'TST';
root.cuTstOutageReview=api;
let native=null, storms={},passages={};
api.gust=(time,raw)=>audit(native?.hours?.find(r=>ms(r.time)===ms(time)),raw,Date.now());
api.storm=(time)=>storms[String(time).slice(0,13)]||null;
api.passage=(time)=>passages[String(time).slice(0,13)]||null;
const fmt=t=>new Date(ms(t)).toLocaleString('en-US',{timeZone:'America/Chicago',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
function setup(){
 const canvas=document.getElementById('live-forecast-chart');if(!canvas)return;
 const host=document.createElement('div');host.id='cu-tst-outage-review';host.style.cssText='margin:8px 0;padding:10px;border:1px solid #385b70;border-radius:8px;background:#102532;color:#dceaf2;font:12px Segoe UI,Arial';
 host.innerHTML='<b style="color:#8fdcff">'+env+' · 12-point outage forecast review</b><div>Magenta: independent model mean (at least 2). Gold: hourly HRRR storm exposure estimate, excluded from the mean. Matches each CU point’s native hourly gust and reflectivity at the same valid time and model cycle. Existing nonconvective wind fit at every point; where echo ≥35 dBZ and gust ≥30 mph coincide in a screened storm passage, use the larger of the wind fit and historical convective envelope. Equal 1/12 site weighting; no assumed gust or double counting. Experimental, not calibrated to actual feeder exposure.</div><div id="cu-tst-storm-status" style="color:#f4cf84"></div><details><summary>12-point storm exposure detail</summary><div id="cu-tst-point-detail" style="overflow:auto"></div></details><div id="cu-tst-native-status"></div><div id="cu-tst-anomaly-status"></div>';

 canvas.closest('.cu-chart-scroll')?.insertAdjacentElement('beforebegin',host);
 if(!host.isConnected)canvas.parentElement.insertAdjacentElement('beforebegin',host);
 let sounding=null,refl=[],wind=null;
 function repaint(){
  storms=stormRows(sounding,refl,Date.now(),wind);
  passages=passageRows(sounding,refl,Date.now(),wind);
  const events=Object.values(passages).sort((a,b)=>ms(a.time)-ms(b.time));
  const anchors=Object.values(storms);
  host.querySelector('#cu-tst-storm-status').textContent=events.length?events.map(e=>fmt(e.time)+': '+e.echoSites+'/12 echo sites, '+e.qualifiedSites+'/12 echo + ≥30 mph; '+e.baseline.toFixed(1)+' wind-only → '+e.impact.toFixed(1)+' point-based feeders'+(e.anchor?' · screened sounding':' · following storm passage, not a tornado diagnosis')).join(' | '):anchors.length?'Storm signal present; numeric estimate unavailable without matching full 12-site wind/echo data and sampled echo.':'No matching current Springfield HSLC/sheared-unstable profile and ≥35 dBZ signal, or data unavailable.';
  const detail=host.querySelector('#cu-tst-point-detail');detail.replaceChildren();
  for(const e of events){
   const title=document.createElement('div');title.textContent=fmt(e.time)+' · cycle '+fmt(e.cycle)+' · '+e.uniqueSites+'/12 distinct echo sites in passage; '+e.eventImpact.toFixed(1)+' passage feeder-equivalent (max per site across the window; not cumulative or hourly).';detail.append(title);
   const table=document.createElement('table');table.style.cssText='width:100%;text-align:left;font-size:11px';
   for(const vals of [['CU sample','Gust mph','dBZ','Wind fit','Point impact'],...e.points.map(p=>[p.name,p.mph.toFixed(1),p.dbz.toFixed(1),p.base.toFixed(2),p.impact.toFixed(2)])]){
    const tr=table.insertRow();for(const v of vals){const td=tr.insertCell();td.textContent=v;}
   }detail.append(table);
  }
  host.querySelector('#cu-tst-native-status').textContent=native?'Native HRRR 15-min cycle audit: '+native.complete_intervals+'/'+native.hours.length+' intervals with ≥3 cycles (next '+native.target_hours+'h). Updated '+fmt(native.checked_at)+'.':'Native HRRR cycle audit unavailable; no gusts suppressed.';
  root.cuV40UpdateOperationalWind?.();root.drawForecast?.();
 }
 api.renderAnomalies=(rows)=>{
  const e=host.querySelector('#cu-tst-anomaly-status');
  const flags=rows.filter(x=>x.status==='superseded outlier'||x.status.startsWith('newest high'));
  e.textContent=flags.length?flags.map(x=>fmt(x.t)+': '+x.raw.toFixed(1)+' mph → '+x.value.toFixed(1)+' mph ('+x.status+')').join(' | '):'No qualifying superseded anomaly in the loaded API forecast. Raw gusts remain available. Unverified highs are retained.';
 };
 async function get(file){try{const r=await fetch(file+'?t='+Date.now(),{cache:'no-store'});return r.ok?await r.json():null;}catch{return null;}}
 async function refresh(){
  const [n,s,r,w]=await Promise.all([get('tst_gust_review.json'),get('tst_soundings.json'),get('reflectivity.json'),get('hrrr_wind.json')]);
  native=n?.schema===1&&Array.isArray(n.hours)&&fresh(n.checked_at,Date.now(),2)?n:null;
  sounding=s?.schema===1?s:null;refl=Array.isArray(r)?r:[];wind=w;repaint();
 }
 refresh();setInterval(refresh,60000);
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',setup);else setup();
})(typeof window==='undefined'?null:window);
