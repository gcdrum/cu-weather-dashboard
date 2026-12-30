const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const js=fs.readFileSync(path.join(__dirname,'tst_soundings_coverage.js'),'utf8');
const f=new Function(js.slice(js.indexOf('function tornadoForecastState('),js.indexOf('// Independent model timing:'))+'return tornadoForecastState')();
const now=Date.parse('2026-12-29T22:00:22Z'),time='2026-12-29T23:00:00Z',cycle='2026-12-29T20:00:00Z';
const metrics={sbcape:0,cin:0,cape03:0,lcl_m:1500,srh01:0,srh03:110,shear01_kt:10,shear06_kt:50};
const profile={time,cycle,screen:'Strong shear; surface stable',metrics};
const data={sites:{ksgf:{hours:[profile]}}};
const ref={model:'hrrr',time,source_cycle:cycle,zones:{springfield_area:0},site_dbz:Array(12).fill(-10)};
const rr={hours:[{time:time.slice(0,16),source_cycle:cycle,site_dbz:Array(12).fill(-20)}]};
const nat={checked_at:'2026-12-29T21:38:00Z',hours:[{time,cycles:[{cycle,sites:{ksgf:metrics}}]}]};
assert.equal(f(null,[],now).timing.label,'WAITING FOR DATA');
assert.equal(f(data,[ref],now,nat,rr).timing.label,'INCOMPLETE DATA');
assert.equal(f(null,[ref],now,nat,rr).timing.label,'INCOMPLETE DATA');
assert.equal(f(null,[],now,{...nat,checked_at:'2026-12-29T12:00:00Z'},null).timing.label,'WAITING FOR DATA');
assert.equal(f(null,[ref],now,null,{hours:[{...rr.hours[0],site_dbz:Array(12).fill(50)}]}).timing.label,'INCOMPLETE DATA');
assert.equal(f(null,[{...ref,zones:{springfield_area:50}}],now,nat,rr).timing.label,'INCOMPLETE DATA');
assert.equal(f(null,[ref],now,{...nat,hours:[{time,cycles:[{cycle,sites:{ksgf:{...metrics,sbcape:250,srh01:150}}}]}]},rr).timing.label,'INCOMPLETE DATA');
const p={...profile,screen:'HSLC signal',metrics:{...metrics,sbcape:250,cin:-25,cape03:60,lcl_m:220,srh01:250,shear01_kt:30}};
const high={...ref,zones:{springfield_area:55}};
assert.equal(f({sites:{ksgf:{hours:[p]}}},[high],now,nat,rr).status,'possible');
assert.equal(f({sites:{ksgf:{hours:[p]}}},[high],now,nat,rr).timing.label,'POSSIBLE - 1 hr');
const full=Array.from({length:19},(_,i)=>new Date(Date.parse('2026-12-29T22:00:00Z')+i*3600000).toISOString());
assert.equal(f({sites:{ksgf:{hours:full.map(time=>({...profile,time}))}}},full.map(time=>({...ref,time})),now,nat,rr).timing.label,'BELOW THRESHOLD');
// One-hour cycle drift is accepted ONLY when both fields are negative,
// no contradictory data exists, and coverage is contiguous from now.
const newCycle='2026-12-29T21:00:00Z';
const negativeProfiles=full.map(time=>({...profile,time}));
const negativeEchoes=full.map(time=>({...ref,time,source_cycle:newCycle}));
const limited=negativeProfiles.slice(0,15),limitedEcho=negativeEchoes.slice(0,15);
let result=f({sites:{ksgf:{hours:limited}}},limitedEcho,now,nat,rr);
assert.equal(result.status,'none');
assert.equal(result.timing.label,'BELOW THRESHOLD');
assert.equal(result.detail.includes('Later hours remain unassessed'),true);
assert.equal(f({sites:{ksgf:{hours:negativeProfiles}}},negativeEchoes,now,nat,rr).timing.label,'BELOW THRESHOLD');
assert.equal(f({sites:{ksgf:{hours:limited}}},limitedEcho.filter((x,i)=>i!==1),now,nat,rr).timing.label,'INCOMPLETE DATA');
assert.equal(f({sites:{ksgf:{hours:limited}}},limitedEcho.map(x=>({...x,source_cycle:'2026-12-29T22:00:00Z'})),now,nat,rr).timing.label,'INCOMPLETE DATA');
assert.equal(f({sites:{ksgf:{hours:limited}}},limitedEcho,now,nat,{hours:[{...rr.hours[0],site_dbz:Array(12).fill(50)}]}).timing.label,'INCOMPLETE DATA');
assert.equal(f({sites:{ksgf:{hours:limited}}},[...limitedEcho,{...high,time:full[16]}],now,nat,rr).timing.label,'INCOMPLETE DATA');
console.log('TST tornado positive gate, independent partial evidence, RRFS contextual echo, stale data and complete coverage tests passed');

// TST-only two-hour full-profile lag: require fresh native zero CAPE,
// valid local/upstream HRRR echoes, and 12-point RRFS echoes, every hour.
const quietTimes=full.slice(0,9);
const quietProfiles=quietTimes.map(time=>({...profile,time}));
const quietEcho=quietTimes.map(time=>({...ref,time,source_cycle:'2026-12-29T22:00:00Z',zones:{springfield_area:0,upstream_west:0,approach_west:0}}));
const quietNative={checked_at:'2026-12-29T22:00:00Z',hours:quietTimes.map(time=>({time,cycles:[{cycle:newCycle,sites:{ksgf:metrics}}]}))};
const quietRRFS={hours:quietTimes.map(time=>({...rr.hours[0],time}))};
const qdata={sites:{ksgf:{hours:quietProfiles}}};
assert.equal(f(qdata,quietEcho,now,quietNative,quietRRFS,true).timing.label,'BELOW THRESHOLD');
assert.equal(f(qdata,quietEcho,now,quietNative,quietRRFS,false).timing.label,'INCOMPLETE DATA');
assert.equal(f(qdata,quietEcho,now,quietNative,{hours:quietRRFS.hours.filter((_,i)=>i!==1)},true).timing.label,'INCOMPLETE DATA');
assert.equal(f(qdata,quietEcho,now,{...quietNative,hours:quietNative.hours.filter((_,i)=>i!==1)},quietRRFS,true).timing.label,'INCOMPLETE DATA');
assert.equal(f(qdata,quietEcho.map((r,i)=>i===1?{...r,zones:{...r.zones,upstream_west:40}}:r),now,quietNative,quietRRFS,true).timing.label,'INCOMPLETE DATA');
assert.equal(f(qdata,quietEcho,now,{...quietNative,hours:quietNative.hours.map((h,i)=>i===1?{...h,cycles:[{cycle:newCycle,sites:{ksgf:{...metrics,sbcape:50}}}]}:h)},quietRRFS,true).timing.label,'INCOMPLETE DATA');
assert.equal(f(null,quietEcho,now,quietNative,quietRRFS,true).timing.label,'INCOMPLETE DATA');
console.log('TST native negative corroboration tests passed');
