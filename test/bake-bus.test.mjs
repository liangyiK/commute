// 公車打包工具。全部是照欄位表做的小型假資料，不連網路，也不寫進 public/data。
import test from 'node:test';
import assert from 'node:assert/strict';
import { ALL, bake, readStops, packBus, packRuns, bySub, byOpen, splitInterCity, weekMask, readArgs, pathOf, points, inOrder } from '../tools/bake-bus.mjs';

const name = s => ({ Zh_tw: s, En: s });
const stop = (uid, seq, lat, lng, county) => ({ StopUID: uid, StopName: name('站' + uid), StopSequence: seq, StopPosition: { PositionLat: lat, PositionLon: lng }, LocationCityCode: county });
const route = (uid, sub, dir, stops, routeName = '紅1', subName = routeName) => ({ RouteUID: uid, RouteName: name(routeName), SubRouteUID: sub, SubRouteName: name(subName), Direction: dir, Stops: stops });
const line = (uids, lat = 22.6, lng = 120.3, county) => uids.map((u, i) => stop(u, i + 1, lat + i * .005, lng, county));
const day = (days, holiday = 0) => Object.fromEntries(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map(d => [d, days.includes(d.slice(0, 2)) ? 1 : 0]).concat([['NationalHolidays', holiday]]));
const WORK = day(['Mo', 'Tu', 'We', 'Th', 'Fr']), END = day(['Sa', 'Su'], 1);
// times 是 [站牌代碼, 站序, 時間]
const trip = (service, ...times) => ({ ServiceDay: service, StopTimes: times.map(([u, seq, t]) => ({ StopUID: u, StopSequence: seq, ArrivalTime: t, DepartureTime: t })) });
const sched = (uid, sub, dir, Timetables, Frequencys) => ({ RouteUID: uid, SubRouteUID: sub, Direction: dir, Timetables, Frequencys });
const freq = (service, a, b, lo, hi) => ({ ServiceDay: service, StartTime: a, EndTime: b, MinHeadwayMins: lo, MaxHeadwayMins: hi });
const runsFor = (stops, rows) => packRuns(rows, bySub(readStops(stops)));

// 記憶體版的 TDX 和檔案
function world(replies, files = {}, size = () => 1000) {
  const usage = { calls: 0, bytes: 0 }, asked = [], out = new Map(Object.entries(files).map(([k, v]) => [k, JSON.stringify(v)])), logs = [];
  return {
    asked, logs, usage, out,
    file: n => out.has(n) ? JSON.parse(out.get(n)) : null,
    opt: {
      usage, log: s => logs.push(s), now: () => 123,
      get: async (path, query) => { asked.push([path, query.$select]); usage.calls++; usage.bytes += size(path); const r = replies[path.split('/Bus/')[1]]; if (r instanceof Error) throw r; return r ?? [] },
      io: { read: async n => out.has(n) ? JSON.parse(out.get(n)) : null, write: async (n, t) => { out.set(n, t) } },
    },
  };
}

test('站牌：依站序排、環狀線放去程、支線名和路線名一樣就空字串、box 由座標算', () => {
  const p = packBus([...readStops([
    route('KHH1', 'KHH1001', 2, line(['KHH1', 'KHH2', 'KHH3']).reverse(), '環狀168'),
    route('KHH2', 'KHH2001', 0, line(['KHH4', 'KHH1']), '紅2', '紅2繞駛'),
    route('KHH2', 'KHH2001', 1, line(['KHH1', 'KHH4']), '紅2', '紅2繞駛'),
    route('KHH3', 'KHH3001', 255, line(['KHH9'])),
    route('KHH4', 'KHH4001', 0, [stop('KHH8', 1, 0, 0)]),
  ]).values()], 'Kaohsiung', 5);
  assert.equal(p.routes.length, 2);
  const [loop, red] = p.routes;
  assert.deepEqual(loop.slice(0, 4), ['KHH1', '環狀168', 'KHH1001', '']);
  assert.deepEqual(loop[4].map(s => s[0]), ['KHH1', 'KHH2', 'KHH3']);
  assert.deepEqual(loop[5], []);
  assert.deepEqual(red.slice(2, 4), ['KHH2001', '紅2繞駛']);
  assert.deepEqual(loop[4][0], ['KHH1', 0, 2260000, 12030000]);
  assert.equal(p.names.filter(n => n === '站KHH1').length, 1);
  assert.deepEqual(p.box, [22.6, 120.3, 22.61, 120.3]);
});

test('班表：同一支線同方向多筆合併，星期相加；只有第一站時間就沒有 m', () => {
  const { runs } = runsFor([route('K1', 'K11', 0, line(['a', 'b', 'c']))], [
    sched('K1', 'K11', 0, [trip(WORK, ['a', 1, '06:40']), trip(WORK, ['a', 1, '06:00'])]),
    sched('K1', 'K11', 0, [trip(END, ['a', 1, '06:00']), trip(END, ['a', 1, '07:00'])]),
  ]);
  assert.deepEqual(runs['K11|0'], { t: [[255, [360]], [31, [400]], [224, [420]]] });
});

test('班表：過午夜繼續加，中途站時間換成離第一站的分鐘數', () => {
  const { runs } = runsFor([route('K1', 'K11', 0, line(['a', 'b', 'c', 'd']))], [sched('K1', 'K11', 0, [
    trip(WORK, ['a', 1, '23:55'], ['b', 2, '00:02'], ['d', 4, '00:15']),
    trip(WORK, ['a', 1, '00:30'], ['b', 2, '00:39'], ['d', 4, '00:50']),
    trip(WORK, ['a', 1, '24:10']),
  ])]);
  assert.deepEqual(runs['K11|0'].t, [[31, [1435, 1450, 1470]]]);
  // b 是中位數 8 分；c 沒寫時間，等距所以在 b、d 中間
  assert.deepEqual(runs['K11|0'].m, [0, 8, 14, 20]);
});

test('班表：只有頭幾站寫時間，後面按距離估；中途發車的班次不收', () => {
  const { runs, stats } = runsFor([route('K1', 'K11', 0, line(['a', 'b', 'c']))], [sched('K1', 'K11', 0, [
    trip(WORK, ['a', 1, '08:00'], ['b', 2, '08:03']),
    trip(WORK, ['b', 2, '09:00'], ['c', 3, '09:05']),
  ])]);
  assert.deepEqual(runs['K11|0'], { t: [[31, [480]]], m: [0, 3, 5] });
  assert.equal(stats.partial, 1);
});

test('班表：環狀線頭尾同一個站牌，方向 2 併到去程', () => {
  const { runs } = runsFor([route('K1', 'K11', 2, line(['a', 'b', 'a']))], [sched('K1', 'K11', 2, [trip(WORK, ['a', 1, '10:00'], ['b', 2, '10:04'], ['a', 3, '10:10'])])]);
  assert.deepEqual(runs['K11|0'], { t: [[31, [600]]], m: [0, 4, 10] });
});

test('班表：只有班距沒有時刻，跨午夜和重複的班距', () => {
  const { runs } = runsFor([route('K1', 'K11', 0, line(['a', 'b']))], [
    sched('K1', 'K11', 0, undefined, [freq(WORK, '06:00', '09:00', 10, 15), freq(END, '06:00', '09:00', 10, 15), freq(WORK, '22:00', '00:30', 20, 20)]),
    sched('K1', 'K11', 0, [], [freq(WORK, '00:00', '01:00', 30), freq(WORK, '09:00', '10:00', 0, 0)]),
  ]);
  assert.deepEqual(runs['K11|0'], { f: [[255, 360, 540, 10, 15], [31, 1320, 1470, 20, 20], [31, 1440, 1500, 30, 30]] });
});

test('星期遮罩；整條路線沒寫國定假日時照星期日', () => {
  assert.equal(weekMask(WORK), 31);
  assert.equal(weekMask(END), 32 + 64 + 128);
  assert.equal(weekMask(undefined), 255);
  assert.equal(weekMask(undefined, [{}]), 0);
  const { runs } = runsFor([route('K1', 'K11', 0, line(['a', 'b']))], [sched('K1', 'K11', 0, [trip(day(['Su']), ['a', 1, '08:00']), trip(WORK, ['a', 1, '07:00'])])]);
  assert.deepEqual(runs['K11|0'].t, [[31, [420]], [192, [480]]]);
});

test('班表的支線代碼對不上時：整條路線只有一條支線才併過去', () => {
  const stops = [route('K1', 'K11', 0, line(['a', 'b'])), route('K2', 'K21', 0, line(['a', 'b'])), route('K2', 'K22', 0, line(['a', 'c']))];
  const t = [trip(WORK, ['a', 1, '07:00'])];
  const { runs, stats } = runsFor(stops, [sched('K1', undefined, 0, t), sched('K2', 'K29', 0, t), sched('K2', 'K22', 255, t)]);
  assert.deepEqual(Object.keys(runs), ['K11|0']);
  assert.deepEqual(stats, { unmatched: 1, partial: 0, unknownDir: 1 });
});

const OPEN = { at: 1, city: 'Taipei', names: ['甲', '乙'], routes: [[810, '敦化幹線', [[18101, 0, 2501000, 12150000], [18102, 1, 2501500, 12150000]], []]] };
const openRow = { RouteID: '810', Direction: 0, Timetables: [trip(WORK, ['TPE18101', 1, '07:00'], ['TPE18102', 2, '07:06'])] };

test('雙北：鍵用 RouteID，站序照公開檔', () => {
  const { runs } = packRuns([openRow], byOpen(OPEN));
  assert.deepEqual(runs['810|0'], { t: [[31, [420]]], m: [0, 6] });
});

test('公路客運依起站縣市分組，整條路線放一起，認不得的代碼用位置判斷', () => {
  const { groups, guessed } = splitInterCity(readStops([
    route('THB1', 'THB101', 0, line(['a', 'b'], 22.62, 120.31, 'KHH'), '9117'),
    route('THB1', 'THB102', 0, line(['c', 'b'], 22.68, 120.49, 'PIF'), '9117'),
    route('THB2', 'THB201', 1, line(['c', 'a'], 22.68, 120.49), '9189'),
  ]));
  assert.deepEqual([...groups].map(([c, v]) => [c, v.map(o => o.sub)]), [['Kaohsiung', ['THB101', 'THB102']], ['PingtungCounty', ['THB201']]]);
  assert.equal(guessed, 1);
});

const REPLIES = {
  'StopOfRoute/City/Kaohsiung': [route('KHH1', 'KHH11', 0, line(['KHH1', 'KHH2']))],
  'Schedule/City/Kaohsiung': [sched('KHH1', 'KHH11', 0, [], [freq(WORK, '06:00', '22:00', 10, 12)])],
  'StopOfRoute/City/PingtungCounty': [route('PIF1', 'PIF11', 0, line(['PIF1', 'PIF2'], 22.67, 120.49), '屏東1')], // 沒有班表
  'StopOfRoute/InterCity': [route('THB1', 'THB11', 0, line(['a', 'b'], 22.62, 120.31, 'KHH'), '9117'), route('THB2', 'THB21', 0, line(['c', 'd'], 22.67, 120.49, 'PIF'), '9189')],
  'Schedule/InterCity': [sched('THB1', 'THB11', 0, [trip(WORK, ['a', 1, '06:00'], ['b', 2, '06:20'])]), sched('THB2', 'THB21', 0, [trip(END, ['c', 1, '07:00'])]), sched('THB9', 'THB91', 0, [])],
  'Schedule/City/Taipei': [openRow],
};

test('整個流程：高雄、屏東、公路客運拆檔、雙北只補班表', async () => {
  const w = world(REPLIES, { 'bus-Taipei.json': OPEN });
  const r = await bake({ ...w.opt, want: ['Taipei', 'Kaohsiung', 'PingtungCounty', 'InterCity'] });
  assert.deepEqual(r.failed, []);
  assert.deepEqual(r.done.sort(), ['bus-InterCity-Kaohsiung', 'bus-InterCity-PingtungCounty', 'bus-Kaohsiung', 'bus-PingtungCounty', 'sched-InterCity-Kaohsiung', 'sched-InterCity-PingtungCounty', 'sched-Kaohsiung', 'sched-PingtungCounty', 'sched-Taipei'].map(n => n + '.json'));
  assert.ok(!w.asked.some(([p]) => p === pathOf('StopOfRoute', 'Taipei')));
  assert.ok(w.asked.every(([, s]) => s && !s.includes('UpdateTime')));
  assert.deepEqual(w.file('sched-Kaohsiung.json'), { v: 2, at: 123, city: 'Kaohsiung', box: [22.6, 120.3, 22.605, 120.3], runs: { 'KHH11|0': { f: [[31, 360, 1320, 10, 12]] } } });
  assert.deepEqual(w.file('sched-PingtungCounty.json').runs, {});
  assert.equal(w.file('bus-PingtungCounty.json').routes.length, 1);
  assert.deepEqual(Object.keys(w.file('sched-InterCity-Kaohsiung.json').runs), ['THB11|0']);
  assert.deepEqual(Object.keys(w.file('sched-InterCity-PingtungCounty.json').runs), ['THB21|0']);
  assert.equal(w.file('bus-InterCity-PingtungCounty.json').city, 'InterCity-PingtungCounty');
  assert.deepEqual(w.file('sched-Taipei.json').box, [25.01, 121.5, 25.015, 121.5]);
  assert.ok(w.logs.some(s => /壓縮後/.test(s)) && w.logs.some(s => /2 次.*累計/.test(s)));
});

test('站牌少超過三成不覆蓋，班表也不動；一個縣市失敗不影響其他', async () => {
  const old = packBus([...readStops([route('KHH1', 'KHH11', 0, line(['a', 'b', 'c']))]).values()], 'Kaohsiung', 1);
  const w = world({ ...REPLIES, 'StopOfRoute/City/Tainan': new Error('代碼 500') }, { 'bus-Kaohsiung.json': old });
  const r = await bake({ ...w.opt, want: ['Tainan', 'Kaohsiung', 'PingtungCounty'] });
  assert.equal(r.failed.length, 2);
  assert.equal(w.file('bus-Kaohsiung.json').at, 1);
  assert.equal(w.file('sched-Kaohsiung.json'), null);
  assert.ok(w.file('bus-PingtungCounty.json'));
});

test('班表抓不到時站牌照樣保留；班表明顯變少不覆蓋', async () => {
  const oldRuns = { runs: Object.fromEntries([1, 2, 3, 4].map(i => ['x' + i, {}])) };
  const w = world({ ...REPLIES, 'Schedule/City/PingtungCounty': new Error('代碼 500') }, { 'sched-Kaohsiung.json': oldRuns });
  const r = await bake({ ...w.opt, want: ['Kaohsiung', 'PingtungCounty'] });
  assert.equal(r.failed.length, 2);
  assert.ok(w.file('bus-PingtungCounty.json'));
  assert.deepEqual(w.file('sched-Kaohsiung.json'), oldRuns);
});

test('雙北班表的路線代碼大多對不上時不寫檔；沒有站牌的縣市跳過', async () => {
  const w = world({ 'Schedule/City/Taipei': [{ ...openRow, RouteID: '999' }] }, { 'bus-Taipei.json': OPEN });
  const r = await bake({ ...w.opt, want: ['Taipei', 'LienchiangCounty'] });
  assert.equal(r.failed.length, 1);
  assert.match(r.failed[0], /Taipei/);
  assert.deepEqual(r.done, []);
});

test('流量快到上限就停下，列出還沒做的', async () => {
  const w = world(REPLIES, {}, () => 60e6); // 每次 60 MB，第三次之前就該停
  const r = await bake({ ...w.opt, want: ['Kaohsiung', 'PingtungCounty', 'InterCity'] });
  assert.equal(r.stopped, true);
  assert.equal(w.asked.length, 2);
  assert.deepEqual(r.left, ['PingtungCounty', 'InterCity']);
  assert.ok(r.points <= 1);
  assert.ok(w.logs.some(s => s.includes('node tools/bake-bus.mjs PingtungCounty InterCity')));
});

test('站牌抓完才發現快到上限：站牌保留，班表下次做', async () => {
  const w = world(REPLIES, {}, () => 80e6);
  const r = await bake({ ...w.opt, want: ['Kaohsiung'] });
  assert.equal(w.asked.length, 1);
  assert.ok(w.file('bus-Kaohsiung.json'));
  assert.deepEqual(r.left, ['Kaohsiung']);
});

test('參數和點數', () => {
  assert.equal(ALL.length, 23);
  assert.deepEqual(readArgs([]), { want: ALL, max: 1, raw: false });
  assert.deepEqual(readArgs(['Kaohsiung', '--max-points=0.5', '--raw']), { want: ['Kaohsiung'], max: .5, raw: true });
  assert.throws(() => readArgs(['kaohsiung']), /看不懂/);
  assert.throws(() => readArgs(['--max-points=x']));
  assert.equal(points({ calls: 1500, bytes: 150e6 }), 2);
});

test('順序：高雄、屏東、公路客運最先，其餘沒做過的先做，再來是最久沒更新的', async () => {
  const at = { Taipei: 300, NewTaipei: 100, Kaohsiung: 900, Taichung: 200 };
  const read = async f => { const v = at[f.slice(6, -5)]; return v ? { at: v } : null };
  assert.deepEqual(await inOrder(ALL.filter(c => ['Taipei', 'NewTaipei', 'Taichung', 'Tainan', 'Kaohsiung', 'PingtungCounty', 'InterCity', 'Keelung'].includes(c)), read),
    ['Kaohsiung', 'PingtungCounty', 'InterCity', 'Tainan', 'Keelung', 'NewTaipei', 'Taichung', 'Taipei']);
  assert.equal(new Set(await inOrder(ALL, async () => null)).size, ALL.length);
  assert.deepEqual(await inOrder(['Taipei', 'NewTaipei', 'Kaohsiung', 'Tainan'], read, 250), ['Tainan', 'NewTaipei'], '最近更新過的跳過，高雄也一樣');
});

test('公路客運很大，不影響縣市的流量估算；最近更新過的不再抓', async () => {
  const w = world(REPLIES, {}, path => path.endsWith('/InterCity') ? 40e6 : 1e6);
  const r = await bake({ ...w.opt, want: ['InterCity', 'PingtungCounty', 'Kaohsiung', 'Tainan', 'Taichung'] });
  assert.equal(r.stopped, false); assert.deepEqual(r.left, []);
  const n = w.asked.length;
  await bake({ ...w.opt, want: ['Kaohsiung', 'PingtungCounty'], fresh: 1000, now: () => 500 });
  assert.equal(w.asked.length, n);
});
