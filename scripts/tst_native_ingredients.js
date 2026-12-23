/* Direct NOAA diagnostics, independent of official watch/forecast controllers. */
(function(root){
'use strict';
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const ms=x=>Date.parse(x);
const fresh=(cycle,now)=>finite(ms(cycle))&&ms(cycle)<=now&&now-ms(cycle)<=6*3600000;
const ready=m=>m&&['sbcape','cin','cape03','srh01','srh03'].every(k=>finite(m[k]));
const supports=m=>ready(m)&&m.sbcape>0&&m.sbcape<=500&&m.srh01>=100;
function compare(feed,refl,site,now=Date.now()){
 const rows=[];
 for(const h of feed?.hours||[]){
  const t=ms(h.time);
  if(!finite(t)||t<Math.floor(now/3600000)*3600000||t>now+18*3600000)continue;
  for(const r of (h.cycles||[]).filter(r=>fresh(r.cycle,now)).sort((a,b)=>ms(b.cycle)-ms(a.cycle))){
   const m=r.sites?.[site];
   if(!ready(m))continue;
   const echo=(refl||[]).find(e=>e.model==='hrrr'&&ms(e.time)===t&&ms(e.source_cycle||e.cycle)===ms(r.cycle));
   const dbz=finite(echo?.zones?.springfield_area)?echo.zones.springfield_area:null;
   rows.push({time:h.time,cycle:r.cycle,lead:r.lead,m,dbz,supports:supports(m),local:feed.sites?.[site]?.local===true});
  }
 }
 return rows.sort((a,b)=>ms(a.time)-ms(b.time)||ms(b.cycle)-ms(a.cycle));
}
function firstMatch(feed,refl,now){
 const hits=Object.entries(feed?.sites||{}).filter(([,s])=>s.local).flatMap(([site])=>compare(feed,refl,site,now).filter(r=>r.supports&&r.dbz>=35).map(r=>({...r,site})));
 return hits.sort((a,b)=>ms(a.time)-ms(b.time)||ms(b.cycle)-ms(a.cycle));
}
if(typeof module!=='undefined'&&module.exports)module.exports={compare,firstMatch,supports};
if(!root?.document)return;
const env=root.document.currentScript?.dataset.environment==='PRD'?'PRD':'TST';
const central=x=>new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}).format(new Date(x));
const fmt=v=>finite(v)?v.toFixed(0):'—';
let data=null,refl=[];
function setup(){
 const el=document.createElement('section');el.className='panel';el.id='cu-native-ingredients';
 el.innerHTML='<h2>Native HRRR ingredient fallback <span class="pill">'+env+' · direct NOAA</span></h2><p id="ni-status" class="muted">Waiting for direct NOAA data.</p><div class="controls"><label>Sample location <select id="ni-site"></select></label><button id="ni-refresh">Refresh</button></div><p id="ni-timing" style="color:#f4cf84"></p><div style="overflow:auto"><table id="ni-table" style="width:100%;text-align:left;border-collapse:collapse"></table></div><p class="muted">Native model GRIB parameters, not a reconstructed Skew-T or hodograph. Supporting ingredients = surface CAPE 0–500 J/kg (strictly positive) and 0–1 km SRH ≥100 m²/s². Full HSLC/tornado screening also requires verified bulk shear and sounding information. Reflectivity is the Springfield area maximum, not an echo at the selected point. Nearby regional stations are contextual only. Official NWS alerts and outage calculations are unchanged.</p>';
 const sound=document.getElementById('cu-tst-soundings');if(sound)sound.insertAdjacentElement('afterend',el);else document.body.append(el);
 const $=k=>el.querySelector('#ni-'+k);
 function render(){
  const now=Date.now();
  if(!data||!finite(ms(data.checked_at))||ms(data.checked_at)>now||now-ms(data.checked_at)>2*3600000){
   $('status').textContent='Direct NOAA feed unavailable or stale. BUFKIT and official alert sources remain separate.';
   $('timing').textContent='No current native ingredient assessment.';$('table').replaceChildren();return;
  }
  const prior=$('site').value||'east_profile';
  $('site').replaceChildren(...Object.entries(data.sites||{}).map(([k,v])=>new Option(v.name,k)));if([...$('site').options].some(o=>o.value===prior))$('site').value=prior;
  $('status').textContent='Native wrfsfc GRIB2 · retrieved '+central(data.checked_at)+' CT · '+data.complete_hours+'/'+data.target_hours+' requested valid hours · '+data.status+' · cycles older than 6 hours excluded.';
  const matches=firstMatch(data,refl,now),first=matches[0];
  $('timing').textContent=first?'Supporting local CAPE/SRH ingredients and same-cycle ≥35 dBZ area echo: '+central(first.time)+' CT (in ~'+Math.max(0,Math.ceil((ms(first.time)-now)/3600000))+' hr), '+first.dbz.toFixed(1)+' dBZ; '+data.sites[first.site].name+'. Partial ingredient screen only, not a full tornado prediction.':'No qualifying same-cycle native ingredient/reflectivity overlap in available rows; incomplete coverage is not a clearance.';
  const table=$('table');table.replaceChildren();
  const th=table.insertRow();for(const name of ['Valid (CT)','Cycle (UTC)','SBCAPE (J/kg)','CIN (J/kg)','0–3 km CAPE','0–1 km SRH','0–3 km SRH','Area dBZ','Screen']){const c=document.createElement('th');c.textContent=name;c.style.padding='5px';th.appendChild(c);}
  for(const r of compare(data,refl,$('site').value,now)){
   const tr=table.insertRow(),vals=[central(r.time),new Date(r.cycle).toISOString().slice(11,13)+'Z',fmt(r.m.sbcape),fmt(r.m.cin),fmt(r.m.cape03),fmt(r.m.srh01),fmt(r.m.srh03),fmt(r.dbz),r.supports?'CAPE/SRH support':'Screen not met'];
   for(const [i,v] of vals.entries()){const c=tr.insertCell();c.textContent=v;c.style.padding='5px';if(i===8&&r.supports)c.style.color='#ffc569';}
  }
 }
 async function get(f){try{const r=await fetch(f+'?t='+Date.now(),{cache:'no-store'});return r.ok?await r.json():null;}catch{return null;}}
 async function refresh(){const [n,r]=await Promise.all([get('tst_native_ingredients.json'),get('reflectivity.json')]);data=n?.schema===1?n:null;refl=Array.isArray(r)?r:[];render();}
 $('site').addEventListener('change',render);$('refresh').addEventListener('click',refresh);refresh();setInterval(refresh,60000);
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',setup);else setup();
})(typeof window==='undefined'?null:window);
