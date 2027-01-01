import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clock, Data, plan, network } from '../public/js/core.js';
import { world, DAPING } from '../dev/world.mjs';
import { load } from '../public/js/api.js';
import { sample } from '../dev/fake.mjs';

import * as ui from '../public/js/journey.js';
const a = { n: '府中', lat: 25.01, lng: 121.46 }, b = { n: '松山', lat: 25.05, lng: 121.58 };
const C = clock(Date.parse('2027-01-04T08:55:00+08:00'));
const D = sample({ bus: false });
const station = id => network(D).st.get('TRTC:' + id);
test('未命名的兩端獨立，交換和從儲存空間回來也一樣', () => {
  const state = ui.restore({});
  ui.choose(state, 'from', a); ui.choose(state, 'to', b);
  assert.deepEqual([state.from?.n, state.to?.n], ['府中', '松山']);
  ui.reverse(state); const back = ui.restore(JSON.parse(JSON.stringify(state)));
  assert.deepEqual([back.from.lng, back.to.lng], [121.58, 121.46]);
  ui.choose(back, 'to', a);
  assert.equal(back.from.n, '松山'); assert.deepEqual(Object.keys(back.spots), ['home', 'work']);
});
test('既有家、公司、臨時地點能銜接，不把未授權的定位當已知地點', () => {
  const state = ui.restore({ spots: { home: a, work: b }, from: 'tmp', tmp: b, to: 'home' });
  assert.equal(state.from?.lat, 25.05); assert.equal(state.to?.lng, 121.46);
  assert.equal(ui.restore({ from: 'loc', to: 'work', spots: { work: b } }).from, null);
});
test('同名臺鐵與捷運保留各自的選項，查無站名不會保留舊圖釘', () => {
  const stations = ui.stations(D);
  const list = ui.matchPlaces(stations, '松山站');
  assert.ok(list.some(s => s.kind === 'metro' && s.n === '松山'));
  assert.ok(list.some(s => s.kind === 'rail' && s.n === '松山'));
  const d = new ui.Pick();
  d.select(a); d.search('查無此地'); assert.equal(d.point, null);
  d.select(b); const old = d.revision; d.search('新文字');
  assert.equal(d.accept(a, old), false); assert.equal(d.point, null);
  assert.equal(ui.matchPlaces(stations, '板橋浮洲')[0]?.n, '浮洲');
});
test('回覆順序顛倒及連續 20 次重選都只採用最後一次指定位置', () => {
  assert.equal(typeof ui.Pick, 'function');
  const d = new ui.Pick();
  for (let i = 0; i < 20; i++) {
    d.search('府中'); const revision = d.revision;
    d.select(b); assert.equal(d.accept(a, revision), false);
    assert.equal(d.point.lng, 121.58);
  }
});
test('選定將來日期不擷取當下即時資料，改回現在才恢復', async () => {
  const w = world({ A: DAPING }); w.S.departure = w.now() + 3600000;
  await w.run(60000);
  assert.equal(w.calls.length, 0); assert.equal(w.opens.length, 0);
  w.S.departure = null; await w.run(5000);
  assert.ok(w.calls.length && w.opens.length);
});
test('指定的臺灣時間不受裝置時區影響，午夜顯示正確日期', () => {
  const t = ui.atTaipei('2027-01-01T00:25');
  assert.equal(t, Date.parse('2026-12-31T16:25:00Z'));
  assert.equal(ui.localTime(t), '2027-01-01T00:25');
  assert.equal(ui.atTaipei('2027-02-30T07:00'), null);
  assert.equal(ui.atTaipei('2027-01-01'), null);
});
test('跨線結果總時間要含等車、轉乘和末段步行，三種排序可獨立切換', () => {
  const state = ui.restore({});
  const v = plan(D, state, station('BL06'), station('G19'), 'x', C);
  const lines = v.ok.filter(o => o.cat === 'metro');
  assert.ok(lines.length >= 2);
  const [short, direct] = ui.orderRows(lines, 'arrival');
  assert.equal(short?.legs.length, 2); assert.equal(short.arr - C.now, 35);
  assert.equal(direct.arr - C.now, 45); assert.equal(direct.e, 13);
  assert.equal(ui.orderRows(lines, 'transfer')[0].nm, '板南線');
  assert.equal(ui.orderRows(lines, 'walk')[0].nm, '板南線轉松山新店線');
  assert.equal(ui.minutesOnFoot(short), 4);
  assert.equal(ui.minutesOnFoot(direct), 14);
});
test('找不到班車時顯示下一營運日的真實班表，不用當天的即時訊號', () => {
  const d = new Data();
  const rail = JSON.parse(readFileSync(new URL('../public/data/rail.json', import.meta.url)));
  for (const x of rail.items) d.keep(x.q, x.p, x.v, rail.at);
  const c = clock(Date.parse('2027-01-01T00:45:00+08:00'));
  const next = ui.firstService(d, ui.restore({}), station('BL06'), station('G19'), c);
  assert.equal(next?.date, '2027-01-01');
  assert.ok(next.board >= 350 && next.board < 430);
});
test('載入失敗提示只屬於這次查詢的區域，重試成功會消失', () => {
  const d = new Data();
  d.index = [{f:'bus-Kaohsiung',id:'Kaohsiung',kind:'bus',box:[22,120,23,121]}];
  d.failed.set('bus-Kaohsiung', C.ms);
  const p = {lat:22.64,lng:120.3};
  assert.deepEqual(ui.failedPacks(d, [p, p], false)?.map(x => x.f), ['bus-Kaohsiung']);
  assert.equal(ui.failedPacks(d, [a, b], false).length, 0);
  d.failed.clear();
  assert.equal(ui.failedPacks(d, [p, p], false).length, 0);
});
test('捷運整份為零或過期時明示採用班表', () => {
  const d = sample({ bus:false });
  const settings = { max: 15, buf: 2, om: true, ot: false, ob: false, pin: [], walk: {} };
  const row = { StationID:'BL06', DestinationStationID:'BL23', LineID:'BL', EstimateTime:0, SrcUpdateTime:new Date(C.ms).toISOString() };
  const get = () => plan(d,settings,station('BL06'),station('G19'),'x',C).ok[0].legs[0];
  d.put('metro-live',{sys:'TRTC'},{LiveBoards:Array(25).fill(row)},C.ms);
  assert.equal(get().src, '時刻表'); assert.equal(get().issue,'zero');
  d.put('metro-live',{sys:'TRTC'},{LiveBoards:[{...row, EstimateTime:9, SrcUpdateTime:new Date(C.ms-600000).toISOString()}]},C.ms);
  assert.equal(get().issue,'stale');
});

test('初始資料目錄失敗仍可看其他資料，重試後移除警告', async t => {
  const d = new Data();
  let available = false;
  t.mock.method(globalThis, 'fetch', async path => {
    if (String(path).endsWith('index.json')) return available ? Response.json({ packs:[{ f:'tra',kind:'tra' }] }) : new Response('',{status:503});
    if (String(path).endsWith('rail.json')) return Response.json({items:[],at:C.ms});
    if (String(path).endsWith('days.json')) return Response.json({off:{},work:{}});
    return new Response('',{status:404});
  });
  await load(d);
  assert.ok(d.days); assert.equal(d.failed.has('index'),true);
  available = true; await load(d);
  assert.equal(d.failed.has('index'),false);
});
test('第一次選點能按縣市載入市區及客運並獨立搜尋站牌',()=>{
  const d = new Data();
  const pack = name => JSON.parse(readFileSync(new URL('../public/data/'+name+'.json',import.meta.url)));
  d.index = pack('index').packs;
  const parts = ui.stopPacks(d,'Kaohsiung');
  assert.deepEqual(parts.map(x=>x.id).sort(),['InterCity-Kaohsiung','Kaohsiung']);
  d.stops(pack('bus-Kaohsiung')); d.stops(pack('bus-Taipei'));
  const rows = ui.nearbyStops(d,'Kaohsiung');
  assert.ok(ui.matchPlaces(rows,'郵政總局').some(r=>r.n.includes('美麗島')));
  assert.ok(rows.every(r=>r.detail.includes('高雄')));
  assert.equal(ui.stopPacks(d,'invalid').length,0);
  assert.equal(ui.matchPlaces(rows,'捷運美麗島站').length,0);
});

test('網頁即使遇上雙北公開檔兩次失敗也只重試公開檔，不改扣 TDX 公車', async () => {
  const w=world({ S:{ ...ui.restore({}),om:false,ot:false }, A:DAPING,eta:()=>{ throw Error('測試斷線') } });
  await w.run(7*60000);
  assert.ok(w.opens.length>=3);
  assert.equal(w.calls.filter(x=>x.q==='bus-eta').length,0);
});
test('北捷單一服務失敗或接收時間超過四分鐘時，班表仍可用且說明原因', () => {
  const d = sample({bus:false}), p = {sys:'TRTC'};
  const s = {...ui.restore({}),ot:false,ob:false};
  const ride = (now=C)=>plan(d,s,station('BL06'),station('G19'),'x',now);
  d.miss('metro-live',p,C.ms,120000,'TDX');
  assert.equal(ride().ok[0].legs[0].issue,'failed');
  d.put('metro-live',p,{LiveBoards:[{StationID:'BL06',DestinationStationID:'BL23',LineID:'BL',EstimateTime:5,SrcUpdateTime:new Date(C.ms).toISOString()}]},C.ms-240000,C.ms);
  assert.equal(ride().ok[0].legs[0].src,'時刻表');
  assert.equal(ride().ok[0].legs[0].issue,'stale');
  assert.ok(!ride({...C,scheduled:true}).ok[0].legs[0].issue);
  const night=clock(Date.parse('2027-01-05T01:45:00+08:00'));
  d.put('metro-live',p,{LiveBoards:Array(25).fill({StationID:'BL06',EstimateTime:0})},night.ms);
  const o=ride(night).none[0];
  assert.equal(o.state,'closed');
  assert.equal(o.legs[0].issue,'zero');
});
test('取得空白班次與未開即時資料能分開判斷，指定時間不帶入當下的錯誤',()=>{
  const d=sample({bus:false}),p={sys:'TRTC'};
  const s={...ui.restore({}),ot:false,ob:false};
  const board = (when=C) => plan(d,s,station('BL06'),station('G19'),'x',when).ok[0].legs[0];
  assert.ok(!board().issue);
  d.put('metro-live',p,{LiveBoards:[]},C.ms);
  assert.equal(board().issue,'missing');
  assert.ok(!board({...C,scheduled:true}).issue);
});
test('只重試失敗的基礎檔，不覆蓋已經載入的分區路網', async t=>{
  const d=new Data(), requests=[];
  d.index=[{f:'tra',kind:'tra'}]; d.failed.set('rail',C.ms);
  d.keep('metro-station',{sys:'TRTC'},[{id:'新'}],C.ms);
  d.meta.TRTC={lines:{}};
  t.mock.method(globalThis,'fetch',async path=>{
    requests.push(path);
    return Response.json({at:C.ms,items:[{q:'metro-station',p:{sys:'TRTC'},v:[{id:'舊'}]},{q:'metro-station',p:{sys:'NTMC'},v:[{id:'新增'}]}]});
  });
  await load(d,{retry:true});
  assert.deepEqual(requests,['data/rail.json']);
  assert.equal(d.get('metro-station',{sys:'TRTC'})[0].id,'新');
  assert.equal(d.get('metro-station',{sys:'NTMC'})[0].id,'新增');
  assert.equal(d.index[0].f,'tra');
  assert.equal(d.failed.size,0);
});

test('班表日期越界與高雄即時限定說明只出現在相關行程',()=>{
  const d=new Data(), s=ui.restore({});
  d.days={from:'2026-01-01',to:'2027-12-31'};
  d.trains={from:'2026-12-28',n:30};
  d.sched.Kaohsiung={runs:{}};
  const opts={all:[{legs:[{k:'bus',city:'Kaohsiung'}]},{legs:[{k:'rail'}]}]};
  const note=when=>ui.coverage(d,opts,when).join(' ');
  assert.match(note({...C,scheduled:true}),/高雄市公車.*即時/);
  assert.doesNotMatch(note(C),/2027-01-26/);
  const late={...clock(Date.parse('2028-01-01T08:00+08:00')),scheduled:true};
  assert.match(note(late),/2027-01-26/);assert.match(note(late),/假日/);
  assert.deepEqual(ui.coverage(d,{all:[]},C),[]);
  d.sched.Kaohsiung.runs.yy={};
  assert.doesNotMatch(note(C),/高雄市公車/);
});
test('不記住單次定位的座標或步行設定，手動儲存的地點設定保留',()=>{
  const s=ui.restore({});
  const p={lat:23.05123,lng:121.40987,n:'假位置',gps:true};
  ui.choose(s,'from',p); s.walk[ui.pointKey(p)+'|bus|測試站']=8; s.walk[ui.pointKey(a)+'|bus|甲']=5;
  ui.choose(s,'from',a);
  const stored=ui.savedState(s);
  assert.doesNotMatch(JSON.stringify(stored),/23\.05123|121\.40987|測試站/);
  assert.equal(stored.walk[ui.pointKey(a)+'|bus|甲'],5);
});
test('暫時定位按找更多走法只存在這次工作階段，不寫進裝置上的歷史走法',async()=>{
  const w=world({A:{...DAPING,gps:true}});
  await w.F.find(w.A,w.B); await w.settle();
  assert.ok(w.D.saved.length);
  assert.ok(!w.kept.length||w.kept.every(x=>!x.length));
});
test('舊版常搭沒有站別時仍能看到全部行程，具名設定沿用合理步行值',()=>{
  const s=ui.restore({from:'home',spots:{home:a},pin:['捷運板南線'],show:'pin',walk:{'home|metro|府中':7,'home|rail|府中':-1}});
  assert.equal(s.show,'all'); assert.deepEqual(ui.legacyPins(s),['捷運板南線']);
  assert.equal(s.walk[ui.pointKey(a)+'|metro|府中'],7);
  assert.ok(!Object.values(s.walk).includes(-1));
});

test('金門亦按當地班表實際狀態顯示限制，不把客運或其他城市一併列入',()=>{
  const d=new Data(); d.sched.KinmenCounty={runs:{}}; d.sched.Kaohsiung={runs:{}};
  const leg={k:'bus',city:'KinmenCounty'}, v={all:[{legs:[leg]}]};
  const warnings=ui.coverage(d,v,{...C,scheduled:true}).join(' ');
  assert.match(warnings,/金門縣公車.*即時/);
  assert.doesNotMatch(warnings,/高雄市公車/);
  leg.src='即時';
  assert.deepEqual(ui.coverage(d,v,C),[]);
});
