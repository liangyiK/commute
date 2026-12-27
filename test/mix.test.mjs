import test from 'node:test'; import assert from 'node:assert/strict';
import { Data, clock, plan, needs, busCities, mixCandidates, shape, network, stationsBy, walk, CITY } from '../public/js/core.js';
import { packStops, readEta } from '../public/js/busdata.js';
import { sample } from '../dev/fake.mjs';

const S = { max: 15, buf: 2, om: true, ob: true, ot: false, pin: [], walk: {} };
const c = clock(Date.parse('2026-12-23T08:00:00+08:00')); // 星期三
// 一條往東的捷運，五站，每站 5 分鐘、整天每 5 分鐘一班。家在西邊 3 公里外，公司在最後一站
const LINE = [['R05', '甲', 121.53], ['R06', '乙', 121.55], ['R07', '丙', 121.57], ['R08', '丁', 121.59], ['R09', '戊', 121.62]];
const HOME = { lat: 25, lng: 121.5 }, WORK = { lat: 25, lng: 121.62 };
const EVERY5 = Array.from({ length: 200 }, (_, i) => 360 + i * 5);
function rail(D) {
  const put = (q, v) => D.keep(q, { sys: 'TRTC' }, v, 0), ids = LINE.map(x => x[0]);
  put('metro-station', LINE.map(([id, name, lng]) => ({ id, name, lat: 25, lng })));
  put('metro-s2s', [{ line: 'R', ids, run: ids.slice(1).map(() => 275), stop: ids.map(() => 25) }]);
  put('metro-timetable', ids.flatMap(id => [['R05', '甲'], ['R09', '戊']].map(([dest, destName]) => ({ id, line: 'R', dest, destName, day: {}, times: EVERY5 }))));
}
// 每條路線：[名字, 經度, 緯度, 到第一站的秒數]。之後各站每站加 5 分鐘；-4 是今天沒開，null 是整條沒有資料
function world(routes, { city = 'Taipei', metro = true } = {}) {
  const D = new Data(), stops = [], names = [], BusInfo = [];
  routes.forEach(([name, lngs, lat = 25, s = 300], k) => {
    names.push({ Id: k + 1, nameZh: name });
    lngs.forEach((lng, i) => {
      const Id = (k + 1) * 100 + i; stops.push({ Id, routeId: k + 1, seqNo: i, goBack: '0', nameZh: name + '-' + i, latitude: lat, longitude: lng });
      if (s !== null) BusInfo.push({ StopID: Id, EstimateTime: String(s < 0 ? s : s + i * 300), GoBack: '0' });
    });
  });
  if (metro) rail(D);
  D.stops(packStops(stops, names, city, 0));
  D.eta[city] = readEta({ EssentialInfo: { UpdateTime: '2026/12/23 08:00:00' }, BusInfo });
  return D;
}
const both = o => o.kinds.includes('公車') && o.kinds.includes('捷運');
const mix = (D, A = HOME, B = WORK, s = S, at = c) => plan(D, s, A, B, 'x', at).ok.filter(both);
const names = list => list.map(o => o.legs.map(l => l.nm).join('>'));

test('公車轉捷運：早到的排前面，每條公車都列', () => {
  const D = world([['到乙', [121.5, 121.55], 25, 900], ['到甲慢', [121.5, 121.53], 25, 540], ['到甲快', [121.5, 121.53], 25, 240], ['到丁', [121.5, 121.59], 25, 2400], ['到丙', [121.5, 121.57], 25, 1500]]);
  const list = mix(D);
  assert.deepEqual(names(list), ['到甲快>淡水信義線', '到甲慢>淡水信義線', '到乙>淡水信義線', '到丙>淡水信義線', '到丁>淡水信義線']);
  assert.deepEqual(list.map(o => o.arr), list.map(o => o.arr).sort((a, b) => a - b));
  const [bus, train] = list[0].legs;
  assert.deepEqual([bus.y, train.x, train.y], ['到甲快-1', '甲', '戊']); assert.equal(train.src, '時刻表');
  assert.ok(train.at >= bus.at + bus.d + 3, '下車後要走到月台才搭得到'); assert.equal(list[0].arr, train.at + train.d + list[0].e);
});
test('公車轉捷運：站牌離車站太遠、方向相反、今天沒開、沒有資料的都不列', () => {
  const D = world([['太遠', [121.5, 121.53], 25.0036], ['反向', [121.53, 121.5]], ['沒開', [121.5, 121.53], 25, -4], ['沒資料', [121.5, 121.53], 25, null]]); // 25.0036 離車站約 400 公尺，要走 7 分鐘
  assert.deepEqual(mix(D), []);
  assert.deepEqual(mixCandidates(D, HOME, WORK, 15).map(o => o.r.name).sort(), ['沒資料', '沒開'].sort());
});
test('走路去捷運站就好的，不叫人搭一站公車', () => {
  const near = { lat: 25, lng: 121.524 }, D = world([['一站', [121.524, 121.53]]]); // 離甲站約 600 公尺
  assert.deepEqual(mixCandidates(D, near, WORK, 15), []);
});

test('捷運轉公車：先搭捷運，再搭到得了的公車', () => {
  const D = world([['去家裡', [121.53, 121.5], 25, 2100]]), [o] = mix(D, WORK, HOME);
  assert.deepEqual(o.legs.map(l => [l.k, l.x, l.y]), [['metro', '戊', '甲'], ['bus', '去家裡-0', '去家裡-1']]);
  const [train, bus] = o.legs; assert.equal(bus.at, c.now + 35); assert.equal(bus.src, '即時'); assert.ok(bus.at >= train.at + train.d + bus.xw);
});
test('轉乘的公車查不到班次時是猜的：有別的走法就不列，沒有才列', () => {
  const early = ['早就開走', [121.53, 121.5], 25, 60]; // 一分鐘後就到，等搭完捷運已經走了
  const [guess] = mix(world([early]), WORK, HOME); assert.equal(guess.legs[1].src, undefined);
  assert.deepEqual(names(mix(world([early, ['趕得上', [121.53, 121.5], 25, 2400]]), WORK, HOME)), ['淡水信義線>趕得上']);
  const D = world([early, ['直達', [121.62, 121.5], 25, 1200]]); assert.deepEqual(mix(D, WORK, HOME), []); assert.ok(plan(D, S, WORK, HOME, 'x', c).ok.length);
});

test('比現有最早的走法晚超過 20 分鐘就不列', () => {
  const ride = ['轉車', [121.5, 121.53], 25, 240], [alone] = mix(world([ride])), direct = s => ['直達', [121.5, 121.62], 25, s];
  // 直達車第二站比第一站晚 5 分鐘，算出它幾點到，再挪到剛好差 20 分和 21 分
  const base = plan(world([direct(600)]), S, HOME, WORK, 'x', c).ok.find(o => o.nm === '直達').arr, late = n => 600 + (alone.arr - base - n) * 60, slow = 1500; // 整體往後挪 25 分鐘，才挪得出 20 分的差距
  for (const [n, want] of [[20, 1], [21, 0]]) { const D = world([ride, direct(late(n))]), v = plan(D, S, HOME, WORK, 'x', c); assert.equal(alone.arr - v.ok[0].arr, n); assert.equal(v.ok.filter(both).length, want, '晚 ' + n + ' 分') }
});
test('關掉公車或捷運，就不找轉乘，也不抓公車檔', () => {
  const D = world([['到甲', [121.5, 121.53]]]);
  assert.equal(mix(D).length, 1); assert.deepEqual(busCities(D, S, HOME, WORK), ['Taipei']);
  for (const k of ['om', 'ob']) { const s = { ...S, [k]: false }; assert.deepEqual(mix(D, HOME, WORK, s), []); assert.deepEqual(busCities(D, s, HOME, WORK), []) }
});
test('只抓有候選路線的城市', () => {
  assert.deepEqual(busCities(world([['到甲', [121.5, 121.53]]], { city: 'NewTaipei' }), S, HOME, WORK), ['NewTaipei']);
  assert.deepEqual(busCities(world([['別處', [121.7, 121.75]]]), S, HOME, WORK), []);
});

test('候選結果依起訖點和走路上限記住；到站時間更新不重算，站牌或捷運資料換了才重算', () => {
  const D = world([['到甲', [121.5, 121.53]]]), one = mixCandidates(D, HOME, WORK, 15);
  assert.equal(one.length, 1);
  D.put('tra-live', {}, { TrainLiveBoards: [] }, c.ms); D.put('metro-live', { sys: 'TRTC' }, { LiveBoards: [] }, c.ms); D.eta.Taipei = { at: c.ms, rows: new Map() };
  assert.equal(mixCandidates(D, { ...HOME }, { ...WORK }, 15), one);
  assert.notEqual(mixCandidates(D, HOME, WORK, 14), one); assert.notEqual(mixCandidates(D, WORK, HOME, 15), one);
  rail(D); assert.notEqual(mixCandidates(D, HOME, WORK, 15), one);
  D.stops(packStops([], [], 'Taipei', 0)); assert.deepEqual(mixCandidates(D, HOME, WORK, 15), []);
});
test('捷運資料晚一點才到，到了就會算', () => {
  const D = world([['到甲', [121.5, 121.53]]], { metro: false });
  assert.deepEqual(mixCandidates(D, HOME, WORK, 15), []); rail(D); assert.equal(mixCandidates(D, HOME, WORK, 15).length, 1);
});

test('站牌附近的捷運站：分格查和逐一比對的結果一樣，查過就記住', () => {
  const D = sample(), N = network(D); let found = 0;
  for (const city of CITY) for (const r of D.bus[city].routes) {
    const slow = [];
    r.stops.forEach((p, n) => { for (const s of N.all) if (Math.abs(s.lat - p.lat) < .01) { const x = walk(p, s); if (x <= 5) slow.push([n, s, x]) } });
    const fast = stationsBy(N, r); found += slow.length;
    assert.equal(fast.length, slow.length, r.name); assert.ok(fast.every((x, i) => x.every((v, k) => v === slow[i][k])), r.name);
    assert.equal(stationsBy(N, r), fast);
  }
  assert.ok(found > 1000);
});
test('路網只在捷運資料換了才重建，即時資料更新沿用同一份', () => {
  const D = world([['到甲', [121.5, 121.53]]]), N = network(D);
  D.put('metro-live', { sys: 'TRTC' }, { LiveBoards: [] }, c.ms); D.calendar({ off: {}, work: {} }); assert.equal(network(D), N);
  rail(D); assert.notEqual(network(D), N); D.clear(); assert.equal(network(D).all.length, 0);
});

const REAL = [[{ lat: 25.0890, lng: 121.5010 }, { lat: 25.0330, lng: 121.5637 }], [{ lat: 25.0700, lng: 121.4900 }, { lat: 25.0790, lng: 121.5870 }], [{ lat: 24.9880, lng: 121.5670 }, { lat: 25.0700, lng: 121.4900 }]]; // 社子到 101、三重到內湖、木柵到三重
test('真的資料：找得到轉乘，第二次算在 20 毫秒內', t => {
  const D = sample(), all = { ...S, ot: true };
  for (const [A, B] of REAL) {
    assert.ok(mixCandidates(D, A, B, 15).length);
    const spent = [1, 2, 3, 4].map(() => { const t0 = performance.now(); plan(D, all, A, B, 'x', c); needs(D, all, A, B, c); busCities(D, all, A, B); return performance.now() - t0 }).slice(1);
    t.diagnostic(spent.map(x => x.toFixed(1)).join('、') + ' 毫秒'); assert.ok(Math.min(...spent) < 20);
  }
});
test('多了轉乘，跟 TDX 要的東西一樣', () => {
  const all = { ...S, ot: true }, ask = (D, A, B) => needs(D, all, A, B, c).map(n => n.q + JSON.stringify(n.p));
  for (const [A, B] of REAL) { const D = sample(); plan(D, all, A, B, 'x', c); assert.deepEqual(ask(D, A, B), ask(sample({ bus: false }), A, B)) }
});

test('全部列出來：走過去來不及的那一班也看得到，接下來的班次一起給', () => {
  const D = world([['快來了', [121.5, 121.62], 25, 60], ['晚一點', [121.5, 121.62], 25, 1500]]), v = plan(D, S, { lat: 25, lng: 121.505 }, WORK, 'x', c); // 離站牌約 500 公尺，要走 9 分鐘
  const soon = v.ok.find(o => o.nm === '快來了'), later = v.ok.find(o => o.nm === '晚一點');
  assert.equal(soon.times[0].t, c.now + 1); assert.ok(soon.w > 1); assert.equal(soon.soon, c.now + 1); assert.equal(soon.cat, 'bus');
  assert.equal(later.times[0].t, c.now + 25); assert.equal(later.times[0].arr, later.arr);
  const metro = plan(D, S, { lat: 25, lng: 121.531 }, WORK, 'x', c).ok.find(o => o.cat === 'metro'); assert.ok(metro.times.length > 1 && metro.times.every((x, i, a) => !i || x.t > a[i - 1].t));
  assert.equal(v.best, undefined, '不替人挑');
});
test('地圖上的線：公車照站牌連，捷運照車站連，反方向也對', () => {
  const D = world([['到甲', [121.5, 121.53], 25, 240]]), [o] = mix(D), [bus, train] = o.legs;
  assert.deepEqual(shape(D, bus).map(p => p.lng), [121.5, 121.53]);
  const go = shape(D, train), back = shape(D, { ...train, xid: train.yid, yid: train.xid });
  assert.deepEqual([go[0].name, go.at(-1).name], [train.x, train.y]); assert.ok(go.length > 2);
  assert.deepEqual(back.map(p => p.id), go.map(p => p.id).reverse());
});
