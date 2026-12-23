/* Official NWS county watch/warning overlay; independent from model timing and outage estimates. */
(function(root){
'use strict';
const zones={'MOC077':'Greene County','MOC043':'Christian County'};
const fmt=t=>new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit'}).format(new Date(t)).replace(':00 ',' ');
const stamp=t=>Date.parse(t);
const num=Number.isFinite;
function evaluate(records,now=Date.now()){
 const events=[];
 for(const [zone,r] of Object.entries(records||{})){
  if(!zones[zone]||!Array.isArray(r.features)||!num(stamp(r.checked_at))||stamp(r.checked_at)>now+60000)continue;
  for(const f of r.features){
   const p=f?.properties||{};
   const ending=[p.ends,p.expires].map(stamp).filter(num),end=Math.min(...ending);
   const start=stamp(p.effective||p.sent);
   if(!['Tornado Watch','Tornado Warning'].includes(p.event)||p.status!=='Actual'||!['Alert','Update'].includes(p.messageType)||!num(start)||start>now||!num(end)||end<=now)continue;
   const vtec=p.parameters?.VTEC||[];
   if(vtec.length&&vtec.every(v=>/\/O\.(CAN|EXP|UPG)\./.test(v)))continue;
   const ugc=p.geocode?.UGC;
   if(Array.isArray(ugc)&&ugc.length&&!ugc.includes(zone))continue;
   events.push({zone,event:p.event,end,start,id:p.id||f.id,headline:p.headline||p.event,area:p.areaDesc||zones[zone],sender:p.senderName||'NWS',number:vtec.map(v=>v.match(/\.TO\.A\.(\d{4})\./)?.[1]).find(Boolean),checked:stamp(r.checked_at)});
  }
 }
 // Official warning in either monitored county has priority. County inclusion
 // does not imply that an individual asset or all of Springfield is in its polygon.
 events.sort((a,b)=>(b.event==='Tornado Warning')-(a.event==='Tornado Warning')||b.start-a.start);
 const first=events[0];
 const fresh=Object.keys(zones).every(z=>records[z]&&now-stamp(records[z].checked_at)<=180000);
 if(!first)return {active:false,fresh};
 const warning=first.event==='Tornado Warning';
 const included=[...new Set(events.filter(e=>e.id===first.id).map(e=>zones[e.zone]))];
 const old=now-first.checked>180000;
 return {active:true,fresh,warning,old,status:warning?'likely':'possible',label:(warning?'WARNING':'WATCH')+' - '+fmt(first.end)+(old?'*':''),detail:'Official '+first.sender+' '+first.event+(first.number?' '+Number(first.number):'')+' for '+included.join(' / ')+'. '+first.headline+'. Expiration '+fmt(first.end)+' CT; last verified '+fmt(first.checked)+' CT. '+(old?'Last known alert; live refresh unavailable. Check official NWS for current status. ':'')+(warning?'County-level alert; consult the official warning polygon for exact asset location. Take protective action if in the warning area. ':'A watch means conditions are favorable, not a tornado occurrence or warning. '),event:first};
}
function combine(model,official){
 if(!official?.active)return {...model,detail:model.detail+(official?.fresh?' Official NWS county alerts checked; no active tornado watch/warning returned.':' Official NWS alert status not verified; check NWS directly.')};
 return {...model,status:official.status,timing:{phase:'ongoing',label:official.label},detail:official.detail+' Model-only screen: '+model.timing.label+'. '+model.detail};
}
if(typeof module!=='undefined'&&module.exports)module.exports={evaluate,combine};
if(!root?.document)return;
let records={},loading=false;
root.cuNwsTornadoAlertState=()=>evaluate(records);
root.cuCombineOfficialTornadoState=model=>combine(model,evaluate(records));
function publish(){const f=root.cuGetTimedTornadoState;if(typeof f==='function')root.cuApplyTornadoForecastState?.(f());}
function ingest(row){
 if(!row||!zones[row.zone]||!Array.isArray(row.features)||!num(stamp(row.checked_at))||stamp(row.checked_at)>Date.now()+60000)return;
 if(!records[row.zone]||stamp(row.checked_at)>stamp(records[row.zone].checked_at))records[row.zone]=row;
}
async function get(url){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
 try{const r=await fetch(url,{cache:'no-store',signal:controller.signal,headers:{Accept:'application/geo+json'}});if(!r.ok)throw Error('HTTP '+r.status);return await r.json();}
 finally{clearTimeout(timer);}
}
async function refresh(){
 if(loading)return;loading=true;
 try{
  await Promise.all(Object.keys(zones).map(async zone=>{
   try{const r=await get('https://api.weather.gov/alerts/active?zone='+zone);if(!Array.isArray(r.features))throw Error('Invalid NWS response');ingest({zone,features:r.features,checked_at:new Date().toISOString()});}
   catch(e){console.warn('NWS active alert request:',zone,e.message);}
  }));
 }finally{loading=false;publish();}
}
(async()=>{
 try{const r=await get('nws_tornado_alerts_snapshot.json');if(r.schema===1)(r.zones||[]).forEach(ingest);publish();}catch{}
})();
refresh();setInterval(refresh,60000);setInterval(publish,15000);
})(typeof window==='undefined'?null:window);
