import test from 'node:test'; import assert from 'node:assert/strict';
import { Data, clock, plan, needs, network, wantPacks, busTimes, odTrains, busWays, inBox } from '../public/js/core.js';
import { openStops } from '../public/js/busdata.js';
import { sample } from '../dev/fake.mjs';
import { PACKS, INDEX, PLACES as P, busPack, schedPack, ALL } from '../dev/taiwan.mjs';

const S = { max: 15, buf: 2, om: true, ob: true, ot: true, pin: [], walk: {} };
const when = s => clock(Date.parse(s + ':00+08:00'));
const c = when('2026-12-23T08:00'); // 星期三
// 照網站的做法：內建資料加目錄，再載起點終點附近的檔
function world(A, B, { base = sample({ bus: false }) } = {}) {
  const D = base; D.index = INDEX.packs;
  for (const k of wantPacks(D, [A, B])) { if (PACKS[k.f]) D.pack(k, PACKS[k.f]); D.loaded.add(k.f) }
  return D;
}
const go = (a, b, at = c, s = S, D) => { const A = P[a], B = P[b]; D ||= world(A, B); return { D, A, B, v: plan(D, s, A, B, 'x', at), ask: () => needs(D, s, A, B, at) } };
const names = v => v.ok.map(o => o.nm);

test('只載起點或終點 2 公里內的檔案，同一區換起訖點不用再載', () => {
  const D = world(P.文山里, P.左營);
  assert.deepEqual([...D.loaded].sort(), ['bus-InterCity-Kaohsiung', 'bus-Kaohsiung', 'metro-KRTC', 'sched-InterCity-Kaohsiung', 'sched-Kaohsiung', 'tra']);
  assert.deepEqual(wantPacks(D, [P.高雄車站前, P.文山里]), []);
  assert.deepEqual(wantPacks(D, [P.太原路, P.文山里]).map(k => k.f).sort(), ['bus-Taichung', 'metro-TMRT', 'sched-Taichung']);
  assert.ok(inBox([22, 120, 23, 121], { lat: 23.017, lng: 120.5 })); assert.ok(!inBox([22, 120, 23, 121], { lat: 23.02, lng: 120.5 }));
  assert.deepEqual(wantPacks(new Data(), [P.文山里]), [], '沒有目錄就不載');
});
test('高雄市內：公車轉高捷，公車照班表並標明，捷運用自己的路線名稱', () => {
  const { v, D, ask } = go('文山里', '左營'), o = v.ok[0];
  assert.equal(o.nm, '60轉紅線'); assert.equal(o.live, '時刻表');
  assert.deepEqual(o.legs.map(l => [l.k, l.x, l.y, l.src]), [['bus', '文山里', '高雄車站', '時刻表'], ['metro', '高雄車站', '左營', '時刻表']]);
  assert.equal(o.legs[0].note, '時刻表'); assert.equal(o.legs[1].c, '#c8102e');
  assert.equal(o.legs[0].at, c.now + 12); // 8:12 發車
  assert.ok(o.legs[1].at >= o.legs[0].at + o.legs[0].d + o.legs[1].xw);
  assert.deepEqual(ask().filter(n => n.q === 'bus-eta').map(n => n.p), [{ city: 'Kaohsiung', routes: 'KHH60' }]);
  assert.ok(network(D).st.has('KRTC:R10'));
});
test('高雄到屏東：臺鐵直接用臺鐵檔，公路客運照班表；要訂位和沒開的車不列', () => {
  const { v, D, ask } = go('高雄車站前', '屏東車站前');
  assert.deepEqual(names(v), ['臺鐵', '9117']);
  assert.equal(v.ok[0].legs[0].note, '區間3004'); assert.equal(v.ok[0].legs[0].d, 24);
  assert.equal(v.ok[1].legs[0].at, c.now + 10);
  const q = ask(); assert.ok(!q.some(n => n.q === 'tra-od' || n.q === 'tra-station')); assert.ok(q.some(n => n.q === 'tra-live'));
  assert.deepEqual(q.filter(n => n.q === 'bus-eta').map(n => n.p), [{ city: 'InterCity', routes: 'THB9117' }]);
  const day = odTrains(D, '4400', '5000', '2026-12-23'); assert.ok(!day.some(t => t.no === '402' || t.no === '999'));
  D.put('tra-live', {}, { TrainLiveBoards: [{ TrainNo: '3004', DelayTime: 7 }] }, c.ms);
  const late = plan(D, S, P.高雄車站前, P.屏東車站前, 'x', c).ok.find(o => o.nm === '臺鐵');
  assert.equal(late.live, '即時'); assert.match(late.legs[0].note, /誤點 7 分/);
});
test('臺鐵檔超出日期範圍，改向後端要', () => {
  const { ask } = go('高雄車站前', '屏東車站前', when('2027-02-01T08:00'));
  assert.ok(ask().some(n => n.q === 'tra-od' && n.p.o === '4400' && n.p.d === '5000'));
});
test('台中市內：綠線只有班距也排得出來，不問它的倒數', () => {
  const { v, ask } = go('太原路', '台中市政府');
  assert.equal(v.ok[0].nm, '27轉綠線'); assert.equal(v.ok[0].legs[1].src, '推算'); assert.equal(v.ok[0].legs[1].c, '#00704a');
  assert.ok(names(v).includes('300'));
  assert.deepEqual(ask().map(n => n.q), ['bus-eta']);
  const direct = go('太原路', '台中市政府', c, { ...S, ob: false }).v; assert.deepEqual(names(direct), []);
});
test('臺東：只有公車和臺鐵', () => {
  const bus = go('臺東轉運站', '臺東車站');
  assert.deepEqual(names(bus.v), ['鼎東海線']); assert.equal(bus.v.ok[0].live, '時刻表'); assert.equal(network(bus.D).all.length > 0, true);
  const rail = go('臺東車站', '關山');
  assert.deepEqual(names(rail.v), ['臺鐵']); assert.equal(rail.v.ok[0].board, 9 * 60 + 30);
  assert.deepEqual(rail.ask().map(n => n.q), ['tra-live']);
});
test('有即時到站就用即時的，用 StopUID 和 SubRouteUID 對，支線不會混在一起', () => {
  const { D } = go('文山里', '高雄車站前'), eta = (sub, t, dir = 0, st = 0) => ({ RouteUID: 'KHH60', SubRouteUID: sub, Direction: dir, StopUID: 'KHH60-0-0', StopStatus: st, EstimateTime: t, SrcUpdateTime: '2026-12-23T08:00:00+08:00' });
  D.put('bus-eta', { city: 'Kaohsiung', routes: 'KHH60' }, [eta('KHH60A', 60), eta('KHH60', 420)], c.ms);
  const o = plan(D, { ...S, om: false, ot: false }, P.文山里, P.高雄車站前, 'x', c).ok.find(o => o.nm === '60');
  assert.equal(o.live, '即時'); assert.equal(o.board, c.now + 7);
  const later = when('2026-12-23T08:10'); // 超過 5 分鐘就當舊的，看班表
  assert.equal(plan(D, { ...S, om: false, ot: false }, P.文山里, P.高雄車站前, 'x', later).ok.find(o => o.nm === '60').live, '時刻表');
});
test('班表：假日用假日的班次，支線沒開的說明原因，只寫班距的抓一半', () => {
  const D = world(P.文山里, P.高雄車站前), [go60] = D.bus.Kaohsiung.byName.get('60'), [sub] = D.bus.Kaohsiung.byName.get('60副');
  assert.equal(busTimes(D, { r: sub, i: 0 }, c).why, '今天沒有開');
  assert.equal(busTimes(D, { r: sub, i: 0 }, when('2026-12-26T08:00')).times[0].t, 480);
  assert.equal(busTimes(D, { r: go60, i: 0 }, when('2026-12-26T08:05')).times[0].t, 500, '週六 20 分一班');
  assert.equal(busTimes(D, { r: go60, i: 0 }, when('2026-12-23T23:00')).why, '末班車開走了');
  const back = D.bus.Kaohsiung.routes.find(r => r.name === '60' && r.dir === 1), t = busTimes(D, { r: back, i: 1 }, c);
  assert.deepEqual(t.bands, [{ a: 365, b: 1325, m: 12 }]);
  const o = plan(D, { ...S, om: false, ot: false }, P.高雄車站前, P.文山里, 'x', c).ok.find(o => o.nm === '60');
  assert.equal(o.board, c.now + 2 + o.w + 6); assert.equal(o.wait, 1); assert.equal(o.live, '時刻表');
});
test('沒有班表的路線保留站牌，說明沒有時刻表，排在有班次的後面', () => {
  const far = [['甲', 22.64, 120.345], ['乙', 22.6391, 120.303]], D = new Data();
  D.stops(busPack('Kaohsiung', [['K1', '無表', 'K1', '', far], ['K2', '有表', 'K2', '', far]]), 'Kaohsiung');
  D.schedule('Kaohsiung', schedPack('Kaohsiung', [0, 0, 0, 0], { 'K2|0': { t: [[ALL, [500]]] } }));
  assert.deepEqual(busWays(D, P.文山里, P.高雄車站前, 15, c).map(o => o.legs[0].nm), ['有表', '無表']);
  assert.equal(plan(D, S, P.文山里, P.高雄車站前, 'x', c).none[0].why, '沒有這條路線的時刻表');
});
test('環狀線放在去程，TDX 回方向 2 也對得上', () => {
  const D = new Data();
  D.stops(busPack('Keelung', [['L1', '環狀', 'L1', '', [['甲', 22.64, 120.345], ['乙', 22.6391, 120.303]], []]]), 'Keelung');
  D.put('bus-eta', { city: 'Keelung', routes: 'L1' }, [{ RouteUID: 'L1', Direction: 2, StopUID: 'L1-0-0', EstimateTime: 600, SrcUpdateTime: '2026-12-23T08:00:00+08:00' }], c.ms);
  assert.equal(busTimes(D, { r: D.bus.Keelung.routes[0], i: 0 }, c).times[0].t, c.now + 10);
});
test('雙北公開檔抓不到、TDX 也沒有時，用班表頂著', () => {
  const D = new Data(); D.stops(busPack('Taipei', [['1', '一路', '1', '', [['甲', 22.64, 120.345], ['乙', 22.6391, 120.303]]]]), 'Taipei');
  D.schedule('Taipei', schedPack('Taipei', [0, 0, 0, 0], { '1|0': { t: [[ALL, [500]]] } }));
  const leg = { r: openStops(busPack('Taipei', [['1', '一路', '1', '', [['甲', 22.64, 120.345], ['乙', 22.6391, 120.303]]]]), 'Taipei').routes[0], i: 0 };
  leg.r.sub = undefined; leg.r.route = '1';
  assert.equal(busTimes(D, leg, c).times.length, 0, '公開檔還沒壞之前不看班表');
  D.open.Taipei = { fails: 2 }; assert.equal(busTimes(D, leg, c).times[0].t, 500);
});
test('兩個系統都有 R10 不會撞在一起；加上高雄的資料，雙北的走法不變', () => {
  const A = { lat: 25.0143, lng: 121.4635 }, B = { lat: 25.0330, lng: 121.5637 }, s = { ...S, ob: false, ot: false };
  const view = D => plan(D, s, A, B, 'x', c).ok.map(o => [o.nm, o.arr, o.legs.map(l => l.x + l.y).join()]);
  const before = view(sample({ bus: false })), D = sample({ bus: false });
  D.metro(PACKS['metro-KRTC']);
  assert.deepEqual(view(D), before);
  const N = network(D);
  assert.equal(N.st.get('TRTC:R10').name, '台北車站'); assert.equal(N.st.get('KRTC:R10').name, '美麗島');
  assert.ok(N.of.get('KRTC:R10').every(q => q.sys === 'KRTC'));
  assert.ok(N.x.get('TRTC:BL07').has('NTMC:Y16'), '北捷和新北捷運的轉乘還在');
});
test('不同城市的同名車站不算轉乘', () => {
  const D = sample({ bus: false }); D.metro(PACKS['metro-KRTC']); D.metro(PACKS['metro-TMRT']);
  const N = network(D);
  for (const [a, m] of N.x) for (const b of m.keys()) if (N.st.has(a) && N.st.has(b)) assert.ok(Math.abs(N.st.get(a).lat - N.st.get(b).lat) < .05, a + ' ' + b);
});
test('嘉義市和嘉義縣的到站資料不會互相蓋掉', () => {
  const D = new Data();
  D.put('bus-eta', { city: 'ChiayiCounty', routes: 'a' }, [], 1); D.put('bus-eta', { city: 'Chiayi', routes: 'b' }, [], 1);
  D.put('bus-eta', { city: 'Chiayi', routes: 'c' }, [], 1);
  assert.deepEqual([...D.m.keys()].sort(), ['bus-eta?city=Chiayi&routes=c', 'bus-eta?city=ChiayiCounty&routes=a']);
});
test('資料很多時，第一次計算也在 200 毫秒內', t => {
  // 高雄範圍裡 800 條路線、每向 60 站，加上高捷
  let seed = 7; const rnd = () => (seed = seed * 48271 % 2147483647) / 2147483647;
  const routes = Array.from({ length: 800 }, (_, n) => { const lat = 22.58 + rnd() * .12, lng = 120.27 + rnd() * .1; return ['K' + n, '路' + n, 'K' + n, '', Array.from({ length: 60 }, (_, i) => ['站' + i, lat + Math.sin(i / 9) * .02 + i * .0004, lng + i * .0009])] });
  const D = world(P.文山里, P.左營); D.stops(busPack('Kaohsiung', routes), 'Kaohsiung');
  D.schedule('Kaohsiung', schedPack('Kaohsiung', [0, 0, 0, 0], Object.fromEntries(routes.flatMap(r => [0, 1].map(d => [r[0] + '|' + d, { t: [[ALL, Array.from({ length: 80 }, (_, i) => 360 + i * 12)]] }])))));
  const t0 = performance.now(); plan(D, S, P.文山里, P.左營, 'x', c); needs(D, S, P.文山里, P.左營, c); const ms = performance.now() - t0;
  t.diagnostic(ms.toFixed(0) + ' 毫秒'); assert.ok(ms < 200, String(ms));
});

test('臺鐵：只收當班車票、觀光列車和認不得的車種不列出來', () => {
  const D = new Data(), codes = ['1131', '1108', '1101', '1106', '1107', '110G', '110H', '110K', '110M', '1130'];
  D.trains = { from: '2026-12-28', n: 1, types: { 1131: '區間', 1108: '自強', 1130: '車種1130' }, od: new Map(),
    trains: codes.map((c, i) => [c, c, '1', [['4400', 480 + i, 481 + i], ['5000', 510 + i, 511 + i]]]) };
  assert.deepEqual(odTrains(D, '4400', '5000', '2026-12-28').map(t => t.no), ['1131', '1108']);
});
