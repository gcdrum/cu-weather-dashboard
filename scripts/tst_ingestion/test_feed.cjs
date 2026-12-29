const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const src=fs.readFileSync(__dirname+'/../tst_ingestion_feed.js','utf8');
async function run(manifest){
 const requests=[];
 const win={fetch:async (input,init)=>{const url=String(input);requests.push(url);if(url.includes('manifest.json'))return {ok:!!manifest,json:async()=>manifest};return {ok:true};}};
 vm.runInNewContext(src,{window:win,URL,location:{href:'https://example.com/cu/tst.html',origin:'https://example.com'},document:{readyState:'loading',addEventListener(){}},Date,Number,Set});
 await win.fetch('./hrrr_wind.json?t=13');
 await win.fetch('rrfs_reflectivity.json');
 await win.fetch('tst_soundings.json');
 await win.fetch('https://other.example/hrrr_wind.json');
 return requests;
}
(async()=>{
 const active=await run({schema:1,checked_at:'2026-12-29T20:00:00Z',files:{'hrrr_wind.json':true,'rrfs_reflectivity.json':true}});
 assert.equal(active.filter(x=>x.includes('manifest.json')).length,1);
 assert.match(active[1],/\/tst-data\/hrrr_wind\.json\?t=13&snapshot=/);
 assert.match(active[2],/\/tst-data\/rrfs_reflectivity\.json/);
 assert.equal(active[3],'tst_soundings.json');
 assert.equal(active[4],'https://other.example/hrrr_wind.json');
 const fallback=await run(null);
 assert.equal(fallback[1],'./hrrr_wind.json?t=13');
 assert.equal(fallback[2],'rrfs_reflectivity.json');
 console.log('TST isolated feed routing and shared fallback verified');
})().catch(e=>{console.error(e);process.exit(1)});
