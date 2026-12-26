import test from 'node:test'; import assert from 'node:assert/strict';
import { Data, clock, plan, needs, network, busWays, busCandidates, busTimes, along, foundWays, remember, } from '../public/js/core.js';
import { packStops, readEta } from '../public/js/busdata.js';
import { sample } from '../dev/fake.mjs';

const S = { max: 15, buf: 2, om: true, ob: true, ot: true, pin: [], walk: {} };
const c = clock(Date.parse('2026-12-23T08:00:00+08:00')); // 星期三
const A = { lat: 25, lng: 121.5 }, B = { lat: 25, lng: 121.53 };
// 一條路線：站牌緯度相同，經度照給的值。id 從 route * 100 開始
function pack(routes) {
  const stops = [], names = [];
  routes.forEach(([name, lngs, lat = 25], k) => { names.push({ Id: k + 1, nameZh: name }); lngs.forEach((lng, i) => stops.push({ Id: (k + 1) * 100 + i, routeId: k + 1, seqNo: i, goBack: '0', nameZh: name + '-' + i, latitude: lat, longitude: lng })) });
  return packStops(stops, names, 'Taipei', Date.now());
}
const data = routes => { const D = new Data(); D.stops(pack(routes)); return D };
const eta = list => readEta({ EssentialInfo: { UpdateTime: '2026/12/23 08:00:00' }, BusInfo: list.map(([StopID, s]) => ({ StopID, EstimateTime: String(s), GoBack: '0' })) });

test('直達公車：走得少、車程短的排前面，反方向不列，最多 8 種，超過 12 條也看得到', () => {
  const far = [121.5, 121.51, 121.52, 121.53], D = data([...Array.from({ length: 14 }, (_, i) => ['慢' + i, far, 25.004]), ['快', far], ['反向', [...far].reverse()]]);
  const w = busWays(D, A, B, 15);
  assert.equal(w.length, 8); assert.equal(w[0].legs[0].nm, '快'); assert.ok(!w.some(x => x.legs[0].nm === '反向'));
  assert.deepEqual(w.map(x => x.est), w.map(x => x.est).sort((a, b) => a - b));
});
test('直達公車：走到站的上限只看設定，不限 660 公尺；今天沒開的排後面', () => {
  const D = data([['遠', [121.5, 121.53], 25.007], ['停駛', [121.5, 121.53]]]); // 約 780 公尺，走 14 分鐘
  D.eta.Taipei = eta([[200, -4]]);
  assert.deepEqual(busWays(D, A, B, 15).map(x => x.legs[0].nm), ['遠', '停駛']);
  assert.deepEqual(busWays(D, A, B, 10).map(x => x.legs[0].nm), ['停駛']);
});
test('候選路線依起訖點和走路上限記住，換了才重掃', () => {
  const D = data([['甲', [121.5, 121.53]]]), one = busCandidates(D, A, B, 15);
  assert.equal(busCandidates(D, { ...A }, { ...B }, 15), one); assert.notEqual(busCandidates(D, A, B, 16), one);
  D.stops(pack([['乙', [121.5, 121.53]]])); assert.equal(busCandidates(D, A, B, 15)[0].r.name, '乙');
});
test('站間時間：相鄰兩站都有倒數且差值合理才用，否則用距離估', () => {
  const D = data([['甲', [121.5, 121.505, 121.51, 121.515, 121.52, 121.525]]]), r = D.bus.Taipei.routes[0];
  const guess = along(D, r); assert.ok(Math.abs(guess[1] - 2.19) < .1); // 約 504 公尺，每分鐘 230 公尺
  D.eta.Taipei = eta([[100, 60], [101, 360], [102, 300], [103, 2000], [104, -1], [105, 100]]);
  const cum = along(D, r), step = i => cum[i] - cum[i - 1];
  assert.equal(step(1), 5);                                   // 差 5 分鐘，在上限內
  for (const i of [2, 3, 4, 5]) assert.ok(Math.abs(step(i) - (guess[i] - guess[i - 1])) < 1e-9, '第 ' + i + ' 段'); // 倒退、差太多、還沒發車
});
test('到站倒數用公開檔，後面的班次從上游推算', () => {
  const D = data([['甲', [121.5, 121.505, 121.51, 121.515]]]), r = D.bus.Taipei.routes[0];
  D.eta.Taipei = eta([[100, 600], [101, 780], [102, 120]]);
  const t = busTimes(D, { r, i: 2 }, c);
  assert.deepEqual(t.times.map(x => [x.t - c.now, x.src]), [[2, '即時'], [13 + Math.round(along(D, r)[2] - along(D, r)[1]), '推算']]);
});

test('R01 接回淡水信義線，往信義方向有時刻表', () => {
  const D = sample(), N = network(D);
  assert.ok(N.of.get('TRTC:R01')?.length);
  assert.ok(N.of.get('TRTC:R01').every(q => q.run.length === q.ids.length - 1 && q.stop.length === q.run.length));
  assert.ok(!D.get('metro-s2s', { sys: 'TRTC' }).some(q => q.ids.includes('R01')), '不可改到原始資料');
  const v = plan(D, { ...S, ob: false, ot: false }, { lat: 24.9829, lng: 121.5414 }, { lat: 25.0330, lng: 121.5637 }, 'x', c);
  const leg = v.all.flatMap(o => o.legs || []).find(l => l.line === 'R');
  assert.ok(leg, '要有信義線那一段'); assert.equal(leg.src, '時刻表');
});
test('內建資料不會過期，不向 TDX 要；沒載到時才照舊要', () => {
  const later = clock(c.ms + 400 * 864e5), P = { lat: 25.0143, lng: 121.4635 }, Q = { lat: 25.0330, lng: 121.5637 };
  const asked = needs(sample(), S, P, Q, later).map(n => n.q);
  assert.ok(asked.length); assert.deepEqual(asked.filter(q => !['metro-live', 'tra-od', 'tra-live'].includes(q)), []);
  const none = needs(sample({ rail: false }), S, P, Q, c).map(n => n.q);
  for (const q of ['metro-station', 'metro-s2s', 'metro-transfer', 'tra-station']) assert.ok(none.includes(q), q);
});

const spot = (name, p) => ({ name, lat: p.lat, lng: p.lng });
const way = legs => ({ w: 3, e: 4, legs: legs.map(([k, nm, from, to]) => ({ k, nm, from, to, d: 10, xw: 0, dep: 1 })) });
test('存下來的走法：150 公尺內沿用不過期，對不上的整條不列，臺鐵換成車站代碼', () => {
  const D = sample(), T = D.get('tra-station'), ban = T.find(s => s.name === '板橋'), tpe = T.find(s => s.name === '臺北');
  const P = { lat: 25.0143, lng: 121.4635 }, Q = { lat: 25.0478, lng: 121.5170 };
  D.saved = [{ a: P, b: Q, at: 0, v: [way([['rail', '區間', spot('板橋車站', ban), spot('台北車站', tpe)]]), way([['rail', '區間', spot('板橋', ban), spot('火星', tpe)]]), way([['bus', '不存在的公車', spot('甲', P), spot('乙', Q)]]), way([['metro', '板南線', spot('板橋', P), spot('西門', Q)], ['metro', '怪線', spot('不存在', P), spot('西門', Q)]])] }];
  const got = foundWays(D, { lat: 25.0150, lng: 121.4640 }, Q);
  assert.equal(got.length, 1); assert.deepEqual([got[0].legs[0].o, got[0].legs[0].to], [ban.id, tpe.id]);
  assert.equal(foundWays(D, { lat: 25.02, lng: 121.4635 }, Q).length, 0);
  assert.ok(needs(D, { ...S, om: false, ob: false }, P, Q, c).some(n => n.q === 'tra-od' && n.p.o === ban.id && n.p.d === tpe.id));
});
test('存下來的公車走法對到內建站牌', () => {
  const D = data([['甲', [121.5, 121.53]]]), [r] = D.bus.Taipei.routes;
  D.saved = [{ a: A, b: B, at: 0, v: [way([['bus', '甲', r.stops[0], r.stops[1]]])] }];
  assert.equal(foundWays(D, A, B)[0].legs[0].r, r);
});
test('最多記 6 組起訖點，同一組蓋掉舊的', () => {
  let list = [];
  for (let i = 0; i < 8; i++) list = remember(list, { a: { lat: 25 + i / 100, lng: 121.5 }, b: B, at: i });
  list = remember(list, { a: { lat: 25.0701, lng: 121.5 }, b: B, at: 99 });
  assert.deepEqual(list.map(f => f.at), [99, 6, 5, 4, 3, 2]);
});
