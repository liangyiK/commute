// 手動讀取一次雙北公車公開檔，無 TDX、定位、個人行程與額度。這項有網路的測試不會被 node --test 執行。
import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { openEta } from '../public/js/api.js';
import { openUrl, readEta } from '../public/js/busdata.js';
import { CITY, Data, clock, dist, hm, plan, timely } from '../public/js/core.js';
import { restore, pointKey, localTime, CITIES } from '../public/js/journey.js';
import { card } from '../public/js/cards.js';

const at=t=>localTime(t).replace('T',' ');
for (const city of CITY) {
  try {
    const d = new Data();
    d.stops(JSON.parse(readFileSync(new URL('../public/data/bus-'+city+'.json',import.meta.url))));
    const { rows,at:stamp } = d.eta[city] = readEta(await openEta(city));
    const c=clock(),routes = d.bus[city].routes;
    const ids=new Set(routes.flatMap(r=>r.stops.map(s=>s.id)));
    const match=[...rows].filter(([id])=>ids.has(id)), fresh=timely(stamp,c.ms);
    const running=match.filter(([,x])=>x.st===0 && x.t>=c.ms);
    console.log(JSON.stringify({city,url:openUrl(city,'GetEstimateTime'),time:at(c.ms),source:at(stamp),fresh,rows:rows.size,matched:match.length,valid:fresh?running.length:0}));
    if (!fresh || !running.length) { console.log('當下沒有可驗證的有效倒數，該城市本次未驗。');continue }
    const s={...restore({}),max:4,ot:false,om:false};
    let hit=false;
    for (const r of routes) {
      if (hit) break;
      if (/測試|test route/i.test(r.name)) continue;
      for (const [i,a] of r.stops.entries()) {
        const x=rows.get(a.id);
        if (!x || x.st!==0 || x.t<c.ms+3*60000 || x.t>c.ms+30*60000) continue;
        const b=r.stops.slice(i+3,i+15).find(b=>dist(a,b)>1200);
        if (!b) continue;
        const o=plan(d,s,a,b,pointKey(a),c).ok.find(o=>o.legs[0]?.r===r && o.legs[0].i===i && o.legs[0].src==='即時' && o.arr!=null);
        if (!o) continue;
        const label=card(o,c,true,{...s,to:{n:b.name}},d).replace(/<[^>]*>/g,' ').replace(/\s+/g,' ');
        assert.ok(label.includes('即時') && label.includes('更新'));
        assert.equal(o.legs[0].updated,stamp);
        assert.equal(o.board,Math.floor((x.t-c.day0)/60000));
        assert.ok(x.t>=c.ms+(o.w+s.buf)*60000);
        assert.equal(o.arr,o.board+o.legs[0].d+o.e);
        console.log(JSON.stringify({city:CITIES[city],route:r.name,from:a.name,to:b.name,alight:o.legs[0].y,direction:r.stops.at(-1).name,eta:hm(o.board),approx:hm(o.arr),accessWalk:o.w,ride:o.legs[0].d,egressWalk:o.e,minutes:o.arr-c.now,source:o.legs[0].src}));
        hit=true;break;
      }
    }
    if(!hit)console.log('有公車公開資料，但沒有符合此抽樣條件的直達案例。');
  } catch(e) { console.error(city,e.message);process.exitCode=1 }
}
