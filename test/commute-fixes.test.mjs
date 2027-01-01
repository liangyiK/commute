import test from 'node:test';
import assert from 'node:assert/strict';
import { clock, Data, plan, needs, busTimes, wantPacks, time } from '../public/js/core.js';
import { sample } from '../dev/fake.mjs';
import { PACKS, INDEX, PLACES as P, busPack, schedPack, ALL } from '../dev/taiwan.mjs';

const c = clock(Date.parse('2026-12-23T08:00:00+08:00'));
const settings = { max: 15, buf: 2, om: false, ot: false, ob: true, pin: [], walk: {} };
const city = 'Kaohsiung', A = { lat: 22.64, lng: 120.345 }, B = { lat: 22.6391, lng: 120.303 };
const make = (count = 1, testLine = false) => {
  const d = new Data();
  const rows = Array.from({ length: count }, (_, i) => ['KHH' + i, testLine && !i ? '測試路線' : '公車' + i, 'KHH' + i, '', [['甲', A.lat, A.lng], ['乙', B.lat, B.lng]]]);
  d.stops(busPack(city, rows));
  d.schedule(city, schedPack(city, [22, 120, 23, 121], {}));
  return d;
};
function eta(d, minutes, age = 0, status = 0) {
  const r = d.bus[city].routes[0];
  d.put('bus-eta', { city, routes: r.route }, [{ RouteUID: r.route, SubRouteUID: r.sub,
    Direction: 0, StopUID: r.stops[0].id, StopStatus: status, EstimateTime: minutes * 60,
    SrcUpdateTime: new Date(c.ms - age * 60000).toISOString() }], c.ms);
}
const trip = (d, s = settings, at = c) => plan(d, s, A, B, 'a', at);
test('唯一已知班車趕不上仍顯示倒數，不可承諾抵達時間', () => {
  const d = make(); eta(d, 8);
  const s = { ...settings, walk: { 'a|bus|甲': 11 } };
  const o = trip(d, s).ok[0];
  assert.equal(o.w, 11); assert.equal(o.soon, 488);
  assert.equal(o.times[0].arr, null);
  assert.equal(o.times[0].catchable, false);
  assert.ok(o.arr == null && o.board == null);
  assert.equal(o.state, 'missed');
});
test('剛好能趕上包含緩衝的班次，稍早到站的那班仍標上提醒', () => {
  const d = make(); eta(d, 2);
  d.schedule(city, schedPack(city, [22, 120, 23, 121], { 'KHH0|0': { t: [[ALL, [490]]], m: [0, 8] } }));
  const o = trip(d).ok[0];
  assert.deepEqual(o.times.map(x => [x.t, x.arr, x.catchable]), [[482, null, false], [490, 499, true]]);
  assert.equal(o.board, 490); assert.equal(o.arr, 499);
  assert.equal(o.live, '時刻表');
  eta(d, 3); const p = trip(d).ok[0];
  assert.equal(p.board, 483); assert.equal(p.legs[0].updated, c.ms);
});
test('逾時的末班車訊號不能當成確認收班，新鮮末班才可以', () => {
  const d = make(); eta(d, 0, 90, 3);
  assert.equal(trip(d).none[0].state, 'stale');
  eta(d, 0, 0, 3); assert.equal(trip(d).none[0].state, 'closed');
});
test('資料未查、已查無回覆及檔案失敗分開，不併入停駛', () => {
  const d = make(2);
  d.put('bus-eta', { city, routes: 'KHH0' }, [], c.ms);
  const items = trip(d).none;
  assert.equal(items.find(o => o.nm === '公車0').state, 'missing');
  assert.equal(items.find(o => o.nm === '公車1').state, 'unchecked');
  d.miss('bus-eta', { city, routes: 'KHH1' }, c.ms, 60000, '查詢失敗');
  assert.equal(trip(d).none.find(o => o.nm === '公車1').state, 'failed');
});
test('超過 24 條優先查指定路線，批次大小與間隔不增加', () => {
  const d = make(31);
  const q = s => needs(d, s, A, B, c).find(n => n.q === 'bus-eta');
  const s = { ...settings, priority: { Kaohsiung: 'KHH30' } };
  assert.ok(!q(settings).p.routes.split(',').includes('KHH30'));
  const chosen = q(s).p;
  assert.equal(chosen.routes.split(',').length, 24);
  assert.ok(chosen.routes.split(',').includes('KHH30'));
  d.put('bus-eta', chosen, [], c.ms);
  assert.equal(q(settings), undefined);
});
test('資料中的測試路線不可進入旅客清單或占用即時查詢', () => {
  const d = make(2, true);
  assert.deepEqual(trip(d).all.map(o => o.nm), ['公車1']);
  assert.equal(needs(d, settings, A, B, c).find(n => n.q === 'bus-eta').p.routes, 'KHH1');
});
test('指定時間用班表，當下的到站訊號不能污染未來行程', () => {
  const d = make(); eta(d, 8);
  d.schedule(city, schedPack(city, [22, 120, 23, 121], { 'KHH0|0': { t: [[ALL, [500]]], m: [0, 8] } }));
  const future = { ...clock(c.ms + 60000), scheduled: true };
  assert.equal(trip(d, settings, future).ok[0].board, 500);
  assert.equal(needs(d, settings, A, B, future).length, 0);
  d.index = [{ kind: 'sched', id: 'Taipei', box: [22,120,23,121], f: 'sched-Taipei' }];
  assert.deepEqual(wantPacks(d, [A, B], true).map(k => k.f), ['sched-Taipei']);
});
test('臺鐵用車次來源時間判斷逾時，不能以較新的下載時間掩蓋', () => {
  const d = sample({ bus: false }); d.index = INDEX.packs;
  const a = P.高雄車站前, b = P.屏東車站前;
  for (const k of wantPacks(d, [a, b])) if (PACKS[k.f]) d.pack(k, PACKS[k.f]);
  const byRail = (at = c) => plan(d, { ...settings, ob: false, ot: true }, a, b, 'home', at).ok.find(o => o.nm === '臺鐵');
  const timetable = byRail().board;
  const set = (age, at = c.ms) => d.put('tra-live', {}, { TrainLiveBoards: [{ TrainNo: '3004', DelayTime: 7, SrcUpdateTime: new Date(c.ms - age * 60000).toISOString() }] }, at);
  d.put('tra-live', {}, { TrainLiveBoards: [{ TrainNo: '3004', DelayTime: 7, SrcUpdateTime: 'invalid' }] }, c.ms);
  assert.equal(byRail().board, timetable, '來源時間格式錯誤時不能以下載時間替代');
  set(90);
  assert.equal(byRail().board, timetable); assert.equal(byRail().live, '時刻表');
  assert.equal(byRail().legs[0].issue, 'stale');
  set(1);
  assert.equal(byRail().board, timetable + 7); assert.equal(byRail().legs[0].updated, c.ms - 60000);
  assert.equal(byRail({ ...c, scheduled: true }).board, timetable);
  set(0, c.ms - 600000);
  assert.equal(byRail().board, timetable);
});
test('常搭依乘車路段區分，換上車站不能自動帶入', () => {
  const d = make(); eta(d, 10);
  const a = trip(d).ok[0]; const s = { ...settings, pin: [a.pinKey] };
  assert.ok(trip(d, s).ok[0].pinned);
  d.bus[city].routes[0].stops[0].name = '另一站';
  assert.ok(!trip(d, s).ok[0].pinned);
});

test('臺鐵即時來源錯誤與沒有誤點資料分開呈現，不影響行程班表',()=>{
  const d=sample({bus:false}); d.index=INDEX.packs;
  const a=P.高雄車站前,b=P.屏東車站前;
  for (const k of wantPacks(d,[a,b])) if (PACKS[k.f]) d.pack(k,PACKS[k.f]);
  const get=(at=c)=>plan(d,{...settings,ob:false,ot:true},a,b,'home',at).ok.find(o=>o.nm==='臺鐵').legs[0];
  d.miss('tra-live',{},c.ms,60000,'TDX');
  assert.equal(get().issue,'failed');
  assert.equal(get().src,'時刻表');
  d.put('tra-live',{},{TrainLiveBoards:[]},c.ms);
  assert.equal(get().issue,'missing');
  assert.ok(!get({...c,scheduled:true}).issue);
});
test('公車代理舊快取不能以站牌時間較新為由繼續標記即時',()=>{
  const d=make(); eta(d,8);
  const row=d.row('bus-eta',{city,routes:'KHH0'}); row.at=c.ms-300000;
  assert.equal(trip(d).none[0]?.state,'stale');
});

test('班距推算超過公告營運區間時不捏造末班車',()=>{
  const d=make();d.schedule(city,schedPack(city,[22,120,23,121],{'KHH0|0':{f:[[ALL,460,484,12,12]],m:[0,8]}}));
  const v=trip(d,settings,{...c,scheduled:true});
  assert.ok(!v.ok.some(o=>o.board>484));
  assert.ok(v.none.length>0);
});

test('出發秒數也要計入步行緩衝，當分鐘稍早的車不能列為可搭',()=>{
  const d=make();
  d.schedule(city,schedPack(city,[22,120,23,121],{'KHH0|0':{t:[[ALL,[483,490]]],m:[0,8]}}));
  const later=clock(c.ms+59000);
  const x=trip(d,settings,later).ok[0];
  assert.equal(x.board,490);
  assert.deepEqual(x.times.map(e=>e.catchable),[false,true]);
  eta(d,3+58/60);
  assert.equal(trip(d,settings,later).ok[0].board,490);
  eta(d,3+59/60);
  assert.equal(trip(d,settings,later).ok[0].board,483);
});
test('轉乘時保留前段到站秒數，錯過的接駁車不會算入全程',()=>{
  const d=make(); eta(d,4.5);
  const r=d.bus[city].routes[0], a={k:'bus',nm:'公車0',city,r,i:0,j:1,d:5,x:'甲',y:'乙',xw:0};
  d.keep('tra-od',{o:'B',d:'C',date:c.date},[491,499].map((dep,n)=>({dep,arr:dep+6,no:String(n),type:'區間'})),c.ms);
  const b={k:'rail',nm:'臺鐵',o:'B',to:'C',x:'乙',y:'丙',d:6,xw:2};
  const o=time(d,{legs:[a,b],w:1,e:1},settings,'a',c);
  assert.deepEqual(o.legs.map(l=>l.at),[484,499]);
  assert.equal(o.arr,506);
});
test('同名同站的不同縣市公車可各自比較，不共用按鈕',()=>{
  const d=make();
  const other='PingtungCounty';
  d.stops(busPack(other,[['P1','公車0','P1','',[['甲',A.lat,A.lng],['乙',B.lat,B.lng]]]]));
  for (const [area,id] of [[other,'P1'],[city,'KHH0']]) {
    d.schedule(area,schedPack(area,[22,120,23,121],{[id+'|0']:{t:[[ALL,[490]]],m:[0,8]}}));
  }
  const options=trip(d).ok;
  assert.equal(options.length,2);
  assert.equal(new Set(options.map(o=>o.key)).size,2);
});
function sparseMetro(heads) {
  const d=new Data(), put=(q,v)=>d.keep(q,{sys:'TRTC'},v,c.ms);
  put('metro-station',[{id:'R05',name:'甲',...A},{id:'R06',name:'乙',...B}]);
  put('metro-s2s',[{line:'R',ids:['R05','R06'],run:[600],stop:[25]}]);
  put('metro-timetable',[]);
  put('metro-frequency',[{line:'R',day:{},heads}]);
  return d;
}
test('只有路網沒有倒數或適用班距的捷運，不能每七分鐘憑空增班',()=>{
  const s={...settings,ob:false,om:true};
  for(const heads of [[],[{a:420,b:484,m:10}],[{a:400,b:465,m:5}]]){
    const v=trip(sparseMetro(heads),s);
    assert.equal(v.ok.length,0);
    assert.ok(v.none.some(o=>o.state==='missing' || o.state==='closed'));
  }
  const leg=trip(sparseMetro([{a:420,b:510,m:10}]),s).ok[0].legs[0];
  assert.equal(leg.at,488);assert.equal(leg.src,'推算');
});
test('雙北公開檔即使下載成功但時間過期，也要能載入區域班表備援',()=>{
  const d=make();
  d.index=[{kind:'sched',id:'Taipei',box:[22,120,23,121],f:'sched-Taipei'}];
  d.eta.Taipei={at:c.ms-5*60000,rows:new Map()};
  assert.equal(wantPacks(d,[A,B],false,c.ms).length,1);
  d.eta.Taipei.at=c.ms;
  assert.equal(wantPacks(d,[A,B],false,c.ms).length,0);
});

test('手機清單與比較都要標出採用的車次及有效誤點，無資料時不能聲稱準點',async()=>{
  const {card,compareTable}=await import('../public/js/cards.js');
  const d=sample({bus:false});d.index=INDEX.packs;
  const a=P.高雄車站前,b=P.屏東車站前;
  for(const k of wantPacks(d,[a,b]))if(PACKS[k.f])d.pack(k,PACKS[k.f]);
  const rail={...settings,ob:false,ot:true};
  const get=()=>plan(d,rail,a,b,'home',c).ok.find(o=>o.nm==='臺鐵');
  const summary=o=>card(o,c,false,rail,d).replace(/<[^>]+>/g,' ');
  const set=(n,date=c.date,age=1)=>d.put('tra-live',{}, {TrainLiveBoards:[{TrainDate:date,TrainNo:'3004',DelayTime:n,SrcUpdateTime:new Date(c.ms-age*6e4).toISOString()}]},c.ms);
  const base=get().board;
  set(7);const row=get();
  assert.equal(row.board,base+7);
  assert.match(summary(row),/3004，誤點 7 分/);
  assert.match(summary(row),/07:59 更新/);
  assert.match(compareTable([row,row],c),/3004，誤點 7 分/);
  set(0);assert.match(summary(get()),/3004，準點/);
  set(7,c.date,8);assert.doesNotMatch(summary(get()),/誤點 7 分|準點/);
  set(7,'2026-12-22');assert.equal(get().board,base);
  for(const value of [null,'  ',false,-1,'NaN']){set(value);assert.equal(get().board,base);assert.doesNotMatch(summary(get()),/準點|誤點 -1/)}
  set(6);assert.doesNotMatch(summary(plan(d,rail,a,b,'home',{...c,scheduled:true}).ok.find(o=>o.nm==='臺鐵')),/誤點 6 分|準點/);
});
test('空白與布林到站秒數不可冒充進站中，數值 0 仍可用',async()=>{
  const {PARSE}=await import('../public/js/core.js');
  const {readEta}=await import('../public/js/busdata.js');
  for(const v of ['',' ',false,null,'-1',{},'x']){
    assert.equal(PARSE['bus-eta']([{EstimateTime:v,SrcUpdateTime:new Date(c.ms).toISOString()}])[0].t,null);
  }
  assert.equal(PARSE['bus-eta']([{EstimateTime:'0',SrcUpdateTime:new Date(c.ms).toISOString()}])[0].t,c.ms);
  const raw={EssentialInfo:{UpdateTime:'2026/12/23 08:00:00'},BusInfo:[{StopID:1,EstimateTime:' '},{StopID:2,EstimateTime:false},{StopID:3,EstimateTime:'0'}]};
  assert.deepEqual([...readEta(raw).rows.keys()],[3]);
});
