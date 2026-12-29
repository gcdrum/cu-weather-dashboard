/* Isolated model feed for TST pages only. PRD never loads this script. */
(function(){
'use strict';
const original=window.fetch.bind(window);
const names=new Set(['reflectivity.json','hrrr_wind.json','hrrr_status.json','rrfs_wind.json','rrfs_status.json','rrfs_reflectivity.json','forecast_health.json','hrrr_lightning.json','hrrr_lightning_extended.json','rrfs_lightning.json','tst_soundings.json']);
let manifest=null, manifestAt=0, inFlight=null, banner=null;
const local=t=>Number.isFinite(Date.parse(t))?new Date(t).toLocaleString('en-US',{timeZone:'America/Chicago',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}):'not available';
function render(){
 if(!banner)return;
 const status=manifest?'ISOLATED TEST FEED':'SHARED DATA FALLBACK · test feed not published yet';
 banner.querySelector('strong').textContent='TST · HRRR / RRFS ingestion — '+status;
 const lines=manifest?['Last test attempt: '+local(manifest.checked_at),'Full soundings: '+(manifest.files['tst_soundings.json']?'isolated '+local(manifest.soundings?.checked_at):'shared feed until isolated refresh'),...['hrrr','rrfs'].map(name=>{
  const m=manifest.models?.[name]||{},cov=m.rolling_18h||{};
  const coverage=name==='hrrr'?(Number.isFinite(cov.wind_hours)?cov.wind_hours+'/19 wind, '+cov.reflectivity_hours+'/19 reflectivity':'rolling coverage not yet available'):(Number.isFinite(cov.matched_hours)?cov.matched_hours+'/19 matched wind + echo':'rolling coverage not yet available');
  return name.toUpperCase()+' · '+(m.source||'unknown source')+' · cycle '+local(m.cycle)+' · '+coverage+' · '+(m.attempt||'waiting');
 })]:['The current chart uses the existing shared forecast until a test snapshot is published. PRD is not changed.'];
 banner.querySelector('div').textContent=lines.join(' | ');
}
async function getManifest(){
 if(Date.now()-manifestAt<30000)return manifest;
 if(inFlight)return inFlight;
 inFlight=(async()=>{
  try{
   const r=await original(new URL('tst-data/manifest.json',location.href),{cache:'no-store'});
   const d=r.ok?await r.json():null;
   manifest=d?.schema===1&&d.files&&typeof d.files==='object'?d:null;
  }catch(e){manifest=null;}
  manifestAt=Date.now();render();return manifest;
 })();
 try{return await inFlight;}finally{inFlight=null;}
}
window.fetch=async function(input,init){
 if(typeof input!=='string'&&!(input instanceof URL))return original(input,init);
 let url;try{url=new URL(input,location.href);}catch{return original(input,init);}
 if(url.origin!==location.origin)return original(input,init);
 const base=new URL('.',location.href);
 if(!url.pathname.startsWith(base.pathname))return original(input,init);
 const file=url.pathname.slice(base.pathname.length);
 if(!names.has(file))return original(input,init);
 const m=await getManifest();
 // Fall back only until the isolated snapshot exists. Missing isolated files
 // are errors, not silent substitutions of production data.
 if(!m||(file==='tst_soundings.json'&&m.files[file]!==true))return original(input,init);
 const target=new URL('tst-data/'+file,base);
 target.search=url.search;
 target.searchParams.set('snapshot',String(m.checked_at||''));
 return original(target,init);
};
function mount(){
 banner=document.createElement('section');banner.id='cu-tst-ingestion-status';banner.style.cssText='margin:10px 0;padding:10px 12px;background:#102532;border:1px solid #456b83;border-radius:8px;color:#dceaf2;font:12px Segoe UI,Arial';
 const label=document.createElement('strong');label.style.color='#8fdcff';
 const details=document.createElement('div');details.style.marginTop='5px';
 banner.append(label,details);const top=document.querySelector('.top');if(top)top.insertAdjacentElement('afterend',banner);else document.body.prepend(banner);
 render();getManifest();setInterval(getManifest,60000);
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount);else mount();
})();
