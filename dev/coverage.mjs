// 以乾淨副本裡的站牌為準，逐站比對，不查外部服務。
import {readFileSync} from 'node:fs';
import {strict as assert} from 'node:assert';
import {Data,busCandidates,walk} from '../public/js/core.js';
import {countStops} from '../public/js/busdata.js';
import {CITIES,coverage} from '../public/js/journey.js';
const load=name=>JSON.parse(readFileSync(new URL('../public/data/'+name+'.json',import.meta.url)));
const index=load('index').packs;
const names = new Set(), gaps=[];
let stops=0,trials=0,checks=0,matches=0;
for (const k of index.filter(k=>k.kind==='bus')) {
  const d=new Data(), pack=load(k.f), sched=load('sched-'+k.id);
  d.stops(pack,k.id); d.schedule(k.id,sched);
  const {routes}=d.bus[k.id];
  const n=pack.routes.reduce((total,row)=>total+row.slice(pack.v===2 ? 4 : 2).reduce((a,b)=>a+b.length,0),0);
  assert.equal(countStops(pack),n,k.id+' 站序筆數');
  stops+=n;
  if(CITIES[k.id])names.add(k.id);
  if(!Object.keys(sched.runs).length) {
    gaps.push(k.id);
    if(CITIES[k.id])assert.ok(coverage(d,{all:[{legs:[{city:k.id,k:'bus'}]}]},{scheduled:true}).some(x=>x.includes(CITIES[k.id]) && x.includes('即時')));
  }
  const sample=routes.filter(r=>r.stops.length>2 && !/^(測試路線|測試用路線|test route)$/i.test(r.name.trim()));
  assert.ok(sample.length,k.id);
  for(const [i,max] of [3,15,30].entries()){
    const r=sample[Math.floor(sample.length*(i+.5)/3)];
    const a=r.stops[0], b=r.stops.at(-1);
    const result=busCandidates(d,a,b,max);
    const expected=[];
    for(const other of routes) {
      if(/^(測試路線|測試用路線|test route)$/i.test(other.name.trim()))continue;
      const on=[],off=[];
      other.stops.forEach((p,j)=>{
        checks++;
        const first=walk(p,a),last=walk(p,b);
        if(first<=max)on.push([j,first]);
        if(last<=Math.max(max,12))off.push([j,last]);
      });
      if(on.length&&off.length&&on[0][0]<off.at(-1)[0])expected.push({r:other,on,off});
    }
    assert.ok(expected.length);
    assert.equal(expected.length,result.length,k.id);
    expected.forEach((v,j)=>{
      const o=result[j];
      assert.equal(o.r,v.r);
      assert.deepEqual(o.on,v.on);
      assert.deepEqual(o.off,v.off);
    });
    matches+=expected.length;
    trials++;
  }
  console.log([k.id,pack.routes.length,n,Object.keys(sched.runs).length,'逐站比對通過'].join('\t'));
}
assert.deepEqual(names,new Set(Object.keys(CITIES)));
console.log(JSON.stringify({cities:names.size,packs:index.filter(k=>k.kind==='bus').length,stopRows:stops,trials,checks,matchedCandidates:matches,emptyTimetables:gaps}));
