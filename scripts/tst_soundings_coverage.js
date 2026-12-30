/* Shared independent forecast diagnostics; no outage model mutations. */
(() => {
  'use strict';
  const env = document.currentScript?.dataset.environment === 'PRD' ? 'PRD' : 'TST';
  const host = document.createElement('section');
  host.id = 'cu-tst-soundings'; host.className = 'panel';
  host.innerHTML = `<h2>HRRR Soundings &amp; Tornado Environment <span class="pill">${env} · advisory diagnostic</span></h2>
    <p id="ts-status" role="status">Loading hourly model profiles…</p>
    <p class="muted">Conditional environment screen, not a tornado probability or warning. The Tornado tile is independent model screening: qualifying local HRRR soundings plus Springfield-area reflectivity ≥35 dBZ at the same valid hour. Partial status separately reports fresh HRRR native fields and RRFS sampled echo coverage. The below-threshold coverage window is in the information tooltip; adjacent cycles may be used for mutually negative evidence. Exact cycle preferred; newer-cycle native CAPE/SRH may corroborate a qualifying sounding within 2 hours. Other stations remain contextual. <a href="https://www.weather.gov/sgf/">NWS Springfield</a> · <a href="https://www.spc.noaa.gov/products/outlook/">SPC official outlooks</a></p>
    <div class="controls"><label>Location <select id="ts-site"></select></label><label>Valid hour (Central) <select id="ts-hour"></select></label><button id="ts-reload">Refresh</button></div>
    <p id="ts-meta" class="muted"></p><p id="ts-spc"></p><p id="ts-timing"></p>
    <div id="ts-metrics" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px"></div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,330px),1fr));gap:12px;margin-top:12px">
      <div><h3>Skew-T / log-P</h3><canvas id="ts-skew" width="480" height="470" style="width:100%;max-width:600px" aria-label="Forecast temperature, dewpoint and surface parcel sounding"></canvas></div>
      <div><h3>Hodograph (m/s)</h3><canvas id="ts-hodo" width="480" height="470" style="width:100%;max-width:600px" aria-label="Forecast wind vectors by height and Bunkers right-moving storm motion"></canvas></div>
    </div>
    <h3>Regional hour-by-hour screening</h3><div style="overflow:auto"><table id="ts-table" style="width:100%;text-align:left;border-collapse:collapse"></table></div>
    <p class="muted">HSLC screen: 0 &lt; SBCAPE ≤ 500 J/kg, 0–1 km shear ≥ 15 kt, 0–6 km shear ≥ 35 kt, 0–1 km SRH ≥ 100 m²/s². Other sheared unstable environments are also flagged. Low-level buoyancy is an approximate positive virtual-temperature buoyancy integral through 3 km AGL. Bunkers right-moving storm motion is an estimate, not a QLCS motion prediction. A screen not met does not mean no tornado threat.</p>`;
  document.body.appendChild(host);
  const jump=document.createElement('a');jump.href='#cu-tst-soundings';jump.textContent='Tornado soundings ('+env+')';jump.style.color='#85d4fd';jump.style.marginLeft='12px';(document.querySelector('.top')||document.body).append(jump);
  const $ = id => host.querySelector('#ts-'+id);
  const central = x => new Date(x).toLocaleString('en-US',{timeZone:'America/Chicago',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'});
  const validNum = v => typeof v==='number' && Number.isFinite(v);
  const fmt = v => validNum(v)?String(v):'—';
  const age = r => (Date.now()-Date.parse(r.cycle))/3600000;
  const fresh = r => age(r)>=0 && age(r)<=6 && Date.parse(r.time)>=Date.now()-3600000;
  const opts = (sel, entries, previous) => {sel.replaceChildren(...entries.map(([v,l])=>new Option(l,v))); if(entries.some(e=>e[0]===previous))sel.value=previous;};
  let data=null, refl=[], native=null, rrfs=null;
  function tornadoForecastState(data, reflectivity, now=Date.now(), nativeData=null, rrfsData=null, allowNativeQuiet=false){
    const H=3600000,current=Math.floor(now/H)*H,end=now+18*H;
    const num=v=>typeof v==='number'&&Number.isFinite(v),stamp=v=>Date.parse(v);
    const cycleOK=v=>Number.isFinite(stamp(v))&&stamp(v)<=now&&now-stamp(v)<=6*H;
    const site=data?.sites?.ksgf||{};
    const unique=new Map();
    for(const p of [...(site.recent_hours||[]),...(site.hours||[])])if(cycleOK(p.cycle)&&stamp(p.time)>=current&&stamp(p.time)<=end)unique.set(stamp(p.time)+'|'+stamp(p.cycle),p);
    const hours=[...unique.values()];
    const latestProfile=new Map();
    for(const p of hours)if(!latestProfile.has(stamp(p.time))||stamp(p.cycle)>stamp(latestProfile.get(stamp(p.time)).cycle))latestProfile.set(stamp(p.time),p);
    const support=p=>['HSLC signal','Sheared unstable'].includes(p?.screen)&&['sbcape','cin','cape03','lcl_m','srh01','shear01_kt','shear06_kt'].every(k=>num(p?.metrics?.[k]));
    const echoes=(Array.isArray(reflectivity)?reflectivity:[]).filter(e=>e.model==='hrrr'&&cycleOK(e.source_cycle||e.cycle)&&stamp(e.time)>=current&&stamp(e.time)<=end&&num(e.zones?.springfield_area));
    const pairs=[];
    for(const p of hours){
      const m=p.metrics||{};
      if(!['sbcape','cin','cape03','lcl_m','srh01','shear01_kt','shear06_kt'].every(k=>num(m[k])))continue;
      const atHour=echoes.filter(e=>stamp(e.time)===stamp(p.time)).sort((a,b)=>stamp(b.source_cycle||b.cycle)-stamp(a.source_cycle||a.cycle));
      const latest=atHour[0], exact=atHour.find(e=>stamp(e.source_cycle||e.cycle)===stamp(p.cycle));
      // NOAA ingestion retains older same-hour zone maxima in qlcs_recent.
      // They carry their own initialization cycle; never borrow latest-cycle site counts.
      const archived=!exact&&atHour.flatMap(e=>Array.isArray(e.qlcs_recent)?e.qlcs_recent:[]).find(e=>cycleOK(e.cycle)&&stamp(e.cycle)===stamp(p.cycle)&&num(e.zones?.springfield_area));
      const e=exact||archived;
      if(!e)continue;
      const latestPositive=latest&&latest.zones.springfield_area>=35;
      // The older matched echo remains usable only when the latest available
      // simulated echo still supports local convection at the identical hour.
      const sites=Array.isArray(e.site_dbz)&&e.site_dbz.length===12&&e.site_dbz.every(num)?e.site_dbz.filter(v=>v>=35).length:null;
      pairs.push({ms:stamp(p.time),cycle:p.cycle,m,dbz:e.zones.springfield_area,sites,archived:!!archived,latestCycle:latest?.source_cycle||latest?.cycle,latestDbz:latest?.zones.springfield_area,latestProfileCycle:latestProfile.get(stamp(p.time))?.cycle,qualifies:support(p)&&support(latestProfile.get(stamp(p.time)))&&e.zones.springfield_area>=35&&!!latestPositive});
    }
    // Adjacent-cycle corroboration: full qualifying local profile plus current
    // native CAPE/SRH and reflectivity from the same newer cycle/valid hour.
    // Never infer shear from the native fields; note its full-profile cycle.
    const nativeFresh=Number.isFinite(stamp(nativeData?.checked_at))&&stamp(nativeData.checked_at)<=now&&now-stamp(nativeData.checked_at)<=2*H;
    if(nativeFresh){
      for(const [time,p] of latestProfile){
        if(!support(p)||pairs.some(q=>q.ms===time&&q.qualifies))continue;
        const latest=echoes.filter(e=>stamp(e.time)===time).sort((a,b)=>stamp(b.source_cycle||b.cycle)-stamp(a.source_cycle||a.cycle))[0];
        if(!latest||latest.zones.springfield_area<35)continue;
        const nc=stamp(latest.source_cycle||latest.cycle),pc=stamp(p.cycle);
        if(nc<pc||nc-pc>2*H)continue;
        const run=nativeData.hours?.find(h=>stamp(h.time)===time)?.cycles?.find(r=>stamp(r.cycle)===nc&&cycleOK(r.cycle));
        const nm=run?.sites?.ksgf;
        if(!nm||!['sbcape','cin','cape03','srh01','srh03'].every(k=>num(nm[k]))||!(nm.sbcape>0&&nm.sbcape<=500&&nm.srh01>=100))continue;
        const sites=Array.isArray(latest.site_dbz)&&latest.site_dbz.length===12&&latest.site_dbz.every(num)?latest.site_dbz.filter(v=>v>=35).length:null;
        pairs.push({ms:time,cycle:p.cycle,m:p.metrics,dbz:latest.zones.springfield_area,sites,nearby:true,nativeM:nm,latestCycle:latest.source_cycle||latest.cycle,latestDbz:latest.zones.springfield_area,latestProfileCycle:p.cycle,qualifies:true});
      }
    }
    const hits=pairs.filter(p=>p.qualifies).sort((a,b)=>a.ms-b.ms||stamp(b.cycle)-stamp(a.cycle));
    const fmt=ms=>new Date(ms).toLocaleString('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit',month:'short',day:'numeric'});
    const base='Conditional tornado environment, not an observation, probability, or warning. Requires a qualifying KSGF HRRR sounding and Springfield-area simulated composite reflectivity ≥35 dBZ at the same valid hour. Exact-cycle pairs are preferred; newer-cycle native CAPE/SRH plus reflectivity may corroborate a full sounding within 2 hours. Upstream echoes and SPC outlook alone do not activate this light. ';
    if(hits.length){const p=hits[0],inHour=p.ms===current;return {status:'possible',timing:{phase:inHour?'ongoing':'upcoming',label:'POSSIBLE - '+Math.max(0,Math.ceil((p.ms-now)/H))+' hr'},detail:base+'First qualifying forecast: '+fmt(p.ms)+' CT; '+(p.nearby?'full sounding cycle ':'matched cycle ')+p.cycle+'; area maximum '+p.dbz+' dBZ; '+(p.sites===null?'matched-cycle CU site coverage unavailable':p.sites+'/12 CU sample points ≥35 dBZ')+'. Latest reflectivity cycle '+p.latestCycle+' also supports local convection ('+p.latestDbz+' dBZ). '+(p.archived?'Matched using retained same-cycle zone evidence. ':'')+(p.nearby?'Adjacent-cycle corroboration, not an identical-cycle full sounding: native SBCAPE '+p.nativeM.sbcape+' J/kg, SRH01 '+p.nativeM.srh01+' m²/s². Shear is from the older full sounding. ':'')+'Latest sounding cycle '+p.latestProfileCycle+' also meets the environment screen. SBCAPE '+p.m.sbcape+' J/kg; 0–1 km SRH '+p.m.srh01+' m²/s²; 0–6 km shear '+p.m.shear06_kt+' kt. '+new Set(hits.map(h=>h.ms)).size+' qualifying hourly interval(s). A zone maximum is not proof of arrival at individual CU assets. Check NWS for official warnings.',first:p.ms};}
    const coverage=new Set(pairs.map(p=>p.ms)).size,complete=coverage>=19;
    // Negative evidence is advisory only; a partial snapshot cannot establish a
    // complete 18-hour clear screen. RRFS sampled reflectivity is independent
    // context, never a tornado solver or veto of the HRRR positive path.
    const echoByHour=new Map();
    for(const e of echoes){const k=stamp(e.time),prev=echoByHour.get(k);if(!prev||stamp(e.source_cycle||e.cycle)>stamp(prev.source_cycle||prev.cycle))echoByHour.set(k,e);}
    const profiles=[...latestProfile.values()].filter(p=>['sbcape','cin','cape03','lcl_m','srh01','shear01_kt','shear06_kt'].every(k=>num(p.metrics?.[k])));
    const nativeHours=[];
    if(nativeFresh)for(const h of nativeData.hours||[]){
      const t=stamp(h.time);if(!Number.isFinite(t)||t<current||t>end)continue;
      const candidates=(h.cycles||[]).filter(r=>cycleOK(r.cycle)&&['sbcape','cin','cape03','srh01','srh03'].every(k=>num(r.sites?.ksgf?.[k]))).sort((a,b)=>stamp(b.cycle)-stamp(a.cycle));
      if(candidates.length)nativeHours.push({t,m:candidates[0].sites.ksgf});
    }
    const asUTC=v=>stamp(/(?:Z|[+-]\d{2}:\d{2})$/i.test(String(v))?v:String(v)+'Z');
    const rrfsByHour=new Map();
    for(const e of rrfsData?.hours||[]){
      const t=asUTC(e.time);
      if(!Number.isFinite(t)||t<current||t>end||!cycleOK(e.source_cycle||e.cycle)||!Array.isArray(e.site_dbz)||e.site_dbz.length!==12||!e.site_dbz.every(num))continue;
      const prev=rrfsByHour.get(t);if(!prev||stamp(e.source_cycle||e.cycle)>stamp(prev.source_cycle||prev.cycle))rrfsByHour.set(t,e);
    }
    const hEcho=[...echoByHour.values()].some(e=>e.zones.springfield_area>=35);
    const rEcho=[...rrfsByHour.values()].some(e=>Math.max(...e.site_dbz)>=35);
    const profileSignal=profiles.some(support),nativeSignal=nativeHours.some(p=>p.m.sbcape>0&&p.m.srh01>=100);
    const usable=!!(echoByHour.size||profiles.length||nativeHours.length||rrfsByHour.size);
    const noSignal=usable&&!hEcho&&!rEcho&&!profileSignal&&!nativeSignal;
    const details=coverage+'/19 exact/retained-cycle full-profile matches; '+profiles.length+'/19 fresh full sounding hours; '+nativeHours.length+'/19 fresh native CAPE/SRH hours; '+echoByHour.size+'/19 HRRR reflectivity hours; '+rrfsByHour.size+'/19 RRFS 12-site echo hours. RRFS '+(rrfsByHour.size?(rEcho?'has sampled ≥35 dBZ echoes':'has no sampled ≥35 dBZ echoes'):'unavailable')+'; no RRFS vertical profile is used. ';
    // For a negative assessment, allow adjacent runs only where BOTH the full
    // sounding and local echo independently fail the screen at the same valid
    // hour. A supportive or contradictory field anywhere blocks this shortcut.
    // The positive path above is unchanged. Never bridge a missing valid hour.
    const negativeHours=new Set();
    const nativeQuietHours=new Set();
    for(const p of profiles){
      const t=stamp(p.time),e=echoByHour.get(t);
      if(!e||!['Strong shear; surface stable','Screen not met'].includes(p.screen)||e.zones.springfield_area>=35)continue;
      const pc=stamp(p.cycle),ec=stamp(e.source_cycle||e.cycle);
      if(Math.abs(pc-ec)<=H){negativeHours.add(t);continue;}
      // TST: a two-hour BUFKIT publication lag can be bridged only by
      // fully numeric, fresh native HRRR zero SBCAPE + zero 0–3 km CAPE
      // and independent RRFS quiet echoes in the identical valid hour.
      // No relaxation of the positive tornado pathway.
      if(!allowNativeQuiet||!noSignal||!nativeFresh||ec<pc||ec-pc>2*H||!rrfsByHour.has(t))continue;
      if(!num(e.zones?.upstream_west)||!num(e.zones?.approach_west)||e.zones.upstream_west>=35||e.zones.approach_west>=35||
         !Array.isArray(e.site_dbz)||e.site_dbz.length!==12||!e.site_dbz.every(num)||Math.max(...e.site_dbz)>=35)continue;
      const candidates=(nativeData.hours||[]).find(x=>stamp(x.time)===t)?.cycles||[];
      const near=candidates.filter(r=>cycleOK(r.cycle)&&stamp(r.cycle)>=pc&&Math.abs(stamp(r.cycle)-ec)<=H&&
          ['sbcape','cin','cape03','srh01','srh03'].every(k=>num(r.sites?.ksgf?.[k]))).sort((a,b)=>stamp(b.cycle)-stamp(a.cycle));
      const m=near[0]?.sites.ksgf;
      if(!m||m.sbcape!==0||m.cape03!==0||p.metrics.sbcape!==0)continue;
      nativeQuietHours.add(t);negativeHours.add(t);
    }
    let last=null;
    for(let t=current;t<=current+18*H;t+=H){if(!negativeHours.has(t))break;last=t;}
    const contiguous=last===null?0:Math.round((last-current)/H)+1;
    // A minimum six full forward hours is the dashboard's preparation window.
    // Floor the displayed horizon so it never promises coverage beyond the last
    // actual forecast timestamp. Require no contradictory available evidence.
    const screenedHours=last===null?0:Math.max(0,Math.floor((last-now)/H));
    const adjacentComplete=noSignal&&contiguous===19;
    const limitedClear=noSignal&&screenedHours>=6&&!adjacentComplete&&!complete;
    const clear=complete||adjacentComplete||limitedClear;
    const label=clear?'BELOW THRESHOLD':!usable?'WAITING FOR DATA':'INCOMPLETE DATA';
    const horizon=contiguous+'/19 consecutive current/forward valid hours independently below threshold'+(nativeQuietHours.size?' (including '+nativeQuietHours.size+' hours corroborated by fresh zero-CAPE native HRRR and quiet HRRR/RRFS echoes; full profile lag up to two hours)':' (full sounding and HRRR echo from cycles no more than one hour apart)')+'. ';
    const outcome=complete?'No qualifying overlap in the screened HRRR forecast.':adjacentComplete?horizon+'Full screening window covered; no qualifying signal.':limitedClear?horizon+'Below threshold through '+fmt(last)+' CT only. Later hours remain unassessed; this is not a guarantee of tornado absence.':noSignal?'No qualifying signal in available fresh fields, but insufficient consecutive coverage for the preparation window.':'Incomplete or contradictory evidence; cannot rule out a threat.';
    return {status:clear?'none':'waiting',timing:{phase:clear?'clear':'unknown',label},detail:base+details+outcome};
  }
  // Independent model timing: official alerts remain separate context, never
  // promote, suppress, or replace the operational model-screen countdown.
  window.cuGetTimedTornadoState=()=>tornadoForecastState(data,refl,Date.now(),native,rrfs,env==='TST');
  function publishTornado(){window.cuApplyTornadoForecastState?.(window.cuGetTimedTornadoState());}
  const labels=[['sbcape','SBCAPE','J/kg'],['cin','SBCIN','J/kg'],['cape03','0–3 km buoyancy','J/kg'],['lcl_m','Surface LCL','m AGL'],['srh01','0–1 km SRH','m²/s²'],['srh03','0–3 km SRH','m²/s²'],['shear01_kt','0–1 km shear','kt'],['shear03_kt','0–3 km shear','kt'],['shear06_kt','0–6 km shear','kt']];
  function line(c,points,color,width=1){if(!points.length)return;c.strokeStyle=color;c.lineWidth=width;c.beginPath();points.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.stroke();}
  function init(canvas){const c=canvas.getContext('2d');c.fillStyle='#101b23';c.fillRect(0,0,480,470);c.font='12px sans-serif';c.fillStyle='#c3d4dd';return c;}
  function plot(r){
    const c=init($('skew')), h=init($('hodo'));
    if(!r||!fresh(r)){c.fillText('No current verified profile',24,35);h.fillText('No current verified profile',24,35);return;}
    const profile=r.profile.filter(x=>x.every(validNum));
    const ymin=100,ymax=1050;
    const y=p=>420-390*Math.log(ymax/p)/Math.log(ymax/ymin);
    const x=(t,p)=>45+(t+80)*3.2+(420-y(p))*.40;
    c.save();c.beginPath();c.rect(45,30,390,390);c.clip();
    for(let t=-100;t<=50;t+=10)line(c,[[x(t,ymax),y(ymax)],[x(t,ymin),y(ymin)]],t===0?'#8ba9be':'#294250');
    for(let theta=250;theta<=440;theta+=20){let pts=[];for(let p=ymax;p>=ymin;p-=10)pts.push([x(theta*Math.pow(p/1000,.286)-273.15,p),y(p)]);line(c,pts,'#526044');}
    for(let p of [1000,925,850,700,500,400,300,200,100])line(c,[[45,y(p)],[435,y(p)]],'#405564');
    [[1,'#ff7774'],[2,'#68dd92'],[6,'#ffc569']].forEach(([i,col])=>line(c,profile.map(a=>[x(a[i],a[0]),y(a[0])]),col,2.5));c.restore();
    c.fillStyle='#c3d4dd';for(let p of [1000,925,850,700,500,400,300,200,100])c.fillText(p,8,y(p)+4);
    for(let t=-60;t<=40;t+=20)c.fillText(t+'°',x(t,ymax)-9,438);
    c.fillStyle='#ff7774';c.fillText('Temperature',45,458);c.fillStyle='#68dd92';c.fillText('Dewpoint',160,458);c.fillStyle='#ffc569';c.fillText('Surface parcel',255,458);
    const wind=profile.filter(a=>a[3]<=12000), m=r.metrics;
    let range=Math.max(20,Math.ceil(Math.max(...wind.flatMap(a=>[Math.abs(a[4]),Math.abs(a[5])]),Math.abs(m.storm_u||0),Math.abs(m.storm_v||0))/10)*10+10);
    const hx=u=>240+u*190/range,hy=v=>225-v*190/range;
    h.strokeStyle='#314c5c';for(let i=10;i<=range;i+=10){h.beginPath();h.arc(240,225,i*190/range,0,Math.PI*2);h.stroke();h.fillText(i,hx(i)+2,220);}
    line(h,[[50,225],[430,225]],'#728695');line(h,[[240,35],[240,415]],'#728695');
    const colors=['#f37171','#f4c66c','#71d9ae','#79adff'];
    for(let i=1;i<wind.length;i++){let a=wind[i-1],b=wind[i],z=b[3];line(h,[[hx(a[4]),hy(a[5])],[hx(b[4]),hy(b[5])]],colors[z<=1000?0:z<=3000?1:z<=6000?2:3],3);}
    if(validNum(m.storm_u)&&validNum(m.storm_v)){h.fillStyle='#fff';h.beginPath();h.arc(hx(m.storm_u),hy(m.storm_v),5,0,Math.PI*2);h.fill();h.fillText('RM',hx(m.storm_u)+7,hy(m.storm_v));}
    ['0–1 km','1–3 km','3–6 km','6–12 km'].forEach((s,i)=>{h.fillStyle=colors[i];h.fillText(s,40+i*105,450);});
  }
  function render(){
    if(!data)return;
    const site=data.sites[$('site').value];if(!site)return;
    const hours=site.hours.filter(fresh);
    const old=$('hour').value;opts($('hour'),hours.map(r=>[r.time,central(r.time)]),old);
    const row=hours.find(r=>r.time===$('hour').value);
    $('meta').textContent=site.name+' · '+site.distance_mi+' mi from Springfield center · '+hours.length+' current profile hours'+(row?' · HRRR initialized '+central(row.cycle):' · no current profile')+(site.errors?.length?' · some source requests failed':'');
    const spc=site.spc;const features=spc?.features||[];
    const spcTime = v => typeof v==='string'&&/^\d{12}$/.test(v)?Date.parse(v.slice(0,4)+'-'+v.slice(4,6)+'-'+v.slice(6,8)+'T'+v.slice(8,10)+':'+v.slice(10,12)+':00Z'):NaN;
    const currentFeatures=features.filter(f=>spcTime(f.valid)<=Date.now() && spcTime(f.expire)>Date.now());
    const percent=currentFeatures.map(f=>Number(f.dn??f.DN)).filter(x=>[2,5,10,15,30,45,60].includes(x));
    $('spc').textContent=spc?.status==='ok'&&Date.now()-Date.parse(data.checked_at)<3*3600000&&(!features.length||currentFeatures.length) ? 'SPC Day 1 tornado outlook at this station: '+(percent.length?Math.max(...percent)+'% within 25 miles':'no probability contour returned (not zero risk)')+(currentFeatures.length?' · valid through '+central(spcTime(currentFeatures[0].expire)):'')+' · retrieved '+central(data.checked_at) : 'SPC Day 1 tornado outlook unavailable or stale; open official outlook.';
    const upcoming=refl.filter(r=>r.model==='hrrr'&&Date.parse(r.time)>=Date.now()-3600000&&Date.parse(r.time)<=Date.now()+18*3600000&&age({cycle:r.source_cycle||r.cycle})<=6&&age({cycle:r.source_cycle||r.cycle})>=0);
    const local=upcoming.filter(r=>r.zones?.springfield_area>=35).sort((a,b)=>Date.parse(a.time)-Date.parse(b.time));
    const west=upcoming.filter(r=>r.zones?.approach_west>=35).sort((a,b)=>Date.parse(a.time)-Date.parse(b.time));
    const matched=row&&upcoming.find(r=>Date.parse(r.time)===Date.parse(row.time)&&Date.parse(r.source_cycle||r.cycle)===Date.parse(row.cycle));
    const retained=row&&!matched&&upcoming.filter(r=>Date.parse(r.time)===Date.parse(row.time)).flatMap(r=>r.qlcs_recent||[]).find(e=>Date.parse(e.cycle)===Date.parse(row.cycle)&&validNum(e.zones?.springfield_area));
    $('timing').textContent=(upcoming.length?'HRRR ≥35 dBZ zone maxima: west approach '+(west.length?central(west[0].time):'not shown')+' · Springfield '+(local.length?central(local[0].time):'not shown')+'. Not an arrival guarantee.':'Storm timing unavailable: no current HRRR reflectivity.')+(row?' Selected profile: '+(matched?'same-cycle Springfield zone '+fmt(matched.zones?.springfield_area)+' dBZ.':retained?'retained same-cycle Springfield zone '+fmt(retained.zones.springfield_area)+' dBZ (site coverage unavailable).':'no same-cycle echo comparison.'):'');
    $('metrics').replaceChildren(...[['screen','Environment',''],...labels].map(([k,label,unit])=>{const d=document.createElement('div');d.className='model';const a=document.createElement('div');a.className='muted';a.textContent=label;const b=document.createElement('strong');b.textContent=(k==='screen'?row?.screen||'Unavailable':fmt(row?.metrics?.[k]))+' '+unit;d.append(a,b);return d;}));
    plot(row);
    const table=$('table');table.replaceChildren();const header=table.insertRow();
    for(const s of ['Valid (CT)',...Object.values(data.sites).map(s=>s.name)]){const th=document.createElement('th');th.textContent=s;th.style.padding='6px';header.append(th);}
    const times=[...new Set(Object.values(data.sites).flatMap(s=>s.hours.filter(fresh).map(r=>r.time)))].sort();
    for(const t of times){const tr=table.insertRow();tr.insertCell().textContent=central(t);for(const s of Object.values(data.sites)){const r=s.hours.find(r=>r.time===t&&fresh(r)),td=tr.insertCell();td.textContent=r?.screen||'Unavailable';td.style.padding='5px';td.style.color=r?.screen==='HSLC signal'?'#ffc569':r?.screen==='Sheared unstable'?'#ff9b70':'#c3d4dd';}}
  }
  async function refresh(){
    try{
      const get=(file,fallback)=>fetch(file,{cache:'no-store'}).then(x=>x.ok?x.json():fallback).catch(()=>fallback);
      const [d,r,n,q]=await Promise.all([get('tst_soundings.json',null),get('reflectivity.json',[]),get('tst_native_ingredients.json',null),get('rrfs_reflectivity.json',null)]);
      refl=r;native=n?.schema===1?n:null;rrfs=q;
      if(d?.schema!==1||!d.sites)throw Error('Full sounding unavailable; independent native and echo evidence retained');data=d;
      opts($('site'),Object.entries(data.sites).sort(([a],[b])=>a==='ksgf'?-1:b==='ksgf'?1:a.localeCompare(b)).map(([k,s])=>[k,s.name]),$('site').value||'ksgf');
      $('status').textContent='HRRR / IEM BUFKIT · checked '+central(d.checked_at)+' · '+d.status+' · model profiles older than 6 hours excluded';
      render();publishTornado();
    }catch(e){data=null;$('status').textContent='Sounding feed unavailable: '+e.message+'; do not interpret as low risk.';for(const k of ['meta','spc','timing','metrics','table'])$(k).replaceChildren();opts($('site'),[]);opts($('hour'),[]);plot(null);publishTornado();}
  }
  $('site').addEventListener('change',render);$('hour').addEventListener('change',render);$('reload').addEventListener('click',refresh);
  publishTornado();refresh();setInterval(refresh,120000);setInterval(publishTornado,60000);
})();
