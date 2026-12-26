// 打包捷運：用照欄位表做的假資料測，不連網。假資料只寫到暫存資料夾。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run, bakeSystem, estimate, worse, SYSTEMS, NEUTRAL, fromPairs, retime } from '../tools/bake-metro.mjs';

const name = s => ({ Zh_tw: s, En: s });
// 沿經線每站約 1.1 公里
const station = (id, i, lng = 120.3) => ({ StationID: id, StationName: name(id + '站'), StationPosition: { PositionLat: 22.6 + i * .01, PositionLon: lng } });
const stations = ids => ids.map((id, i) => station(id, i));
const s2s = (line, ids, type = 1, run = 90) => ({ LineID: line, RouteID: line, TrainType: type, TravelTimes: ids.slice(1).map((to, i) => ({ Sequence: i + 1, FromStationID: ids[i], ToStationID: to, RunTime: run, StopTime: 30 })) });
const order = (line, ids) => ({ LineID: line, RouteID: line, Stations: ids.map((id, i) => ({ Sequence: i + 1, StationID: id, StationName: name(id) })) });
const day = { Monday: true, Sunday: true, NationalHolidays: true };
const times = (id, dest, types = [1]) => ({ LineID: id[0], StationID: id, DestinationStaionID: dest, DestinationStationName: name(dest), ServiceDay: day, Timetables: types.map((t, i) => ({ Sequence: i + 1, DepartureTime: `06:${10 + i}`, TrainType: t })) });
const freq = (line, type = 1) => ({ LineID: line, TrainType: type, ServiceDay: day, OperationTime: { StartTime: '06:00', EndTime: '24:00' }, Headways: [{ StartTime: '06:00', EndTime: '24:00', MinHeadwayMins: 6, MaxHeadwayMins: 8 }] });
const reader = files => async kind => files[kind] ?? null;
const item = (pack, q) => pack.items.find(i => i.q === 'metro-' + q).v;

test('有站間時間的系統：形狀、名稱、顏色、範圍', async () => {
  const ids = ['R3', 'R4', 'R5'];
  const { pack, notes } = await bakeSystem('KRTC', reader({ station: stations(ids), s2s: [s2s('R', ids)], transfer: [{ FromStationID: 'R4', ToStationID: 'O1', TransferTime: 5 }], frequency: [freq('R')], timetable: [times('R3', 'R5')] }), 5);
  assert.deepEqual([pack.at, pack.sys, pack.live, notes], [5, 'KRTC', true, ['站間時間用時刻表推算']]);
  assert.deepEqual(pack.items.map(i => i.q), ['station', 's2s', 'transfer', 'frequency', 'timetable'].map(q => 'metro-' + q));
  assert.deepEqual(item(pack, 'station')[0], { id: 'R3', name: 'R3站', lat: 22.6, lng: 120.3 });
  assert.deepEqual(item(pack, 's2s'), [{ line: 'R', ids, run: [90, 90], stop: [30, 30] }]);
  assert.deepEqual(pack.lines, { R: ['紅線', '#e20b65'] });
  assert.deepEqual(pack.box, [22.6, 120.3, 22.62, 120.3]);
});

test('沒有站間時間：用站序和距離估，漏掉的站依代碼補上', async () => {
  const ids = ['V01', 'V02', 'V03', 'V04', 'V05'];
  // 站序少了 V01（頭）和 V03（中間），反方向的那一筆不重複放
  const route = [order('V', ['V02', 'V04', 'V05']), order('V', ['V05', 'V04', 'V02'])];
  const { pack, notes } = await bakeSystem('NTDLRT', reader({ station: stations(ids), stationofroute: route, transfer: [], timetable: [times('V01', 'V05')] }));
  const [seq, ...more] = item(pack, 's2s');
  assert.equal(more.length, 0);
  assert.deepEqual(seq.ids, ids);
  assert.ok(seq.run.every(r => r > 180 && r < 230), '1.1 公里、每分鐘 330 公尺，約 202 秒：' + seq.run);
  assert.deepEqual(seq.stop, [25, 25, 25, 25]);
  assert.deepEqual(item(pack, 'frequency'), []);
  assert.deepEqual(pack.lines, { V: ['淡海輕軌', NEUTRAL] });
  assert.match(notes[0], /估/);
});

test('沒有站序可以估就跳過，不自己編站序', async () => {
  const r = await bakeSystem('TRTCMG', reader({ station: stations(['G1', 'G2']), stationofroute: [], transfer: [] }));
  assert.match(r.skip, /沒有站序/);
});

test('站間時間漏了一整條支線：只補缺的那一段', async () => {
  const main = ['O1', 'O2', 'O3'], st = [...stations(main), station('OT1', 1, 120.31)];
  const { pack, notes } = await bakeSystem('KRTC', reader({ station: st, s2s: [s2s('O', main)], stationofroute: [order('O', main), order('O', ['O1', 'O2', 'OT1'])], transfer: [], frequency: [], timetable: [] }));
  assert.deepEqual(item(pack, 's2s').map(q => q.ids), [main, ['O2', 'OT1']]);
  assert.match(notes[0], /1 段/);
});

test('環狀輕軌：接回第一站，並多放一份跨過接縫的路段', async () => {
  const ids = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'], pt = [[0, 0], [.005, 0], [.01, 0], [.01, .005], [.005, .005], [0, .005]];
  const st = ids.map((id, i) => ({ StationID: id, StationName: name(id), StationPosition: { PositionLat: 22.6 + pt[i][0], PositionLon: 120.3 + pt[i][1] } }));
  const { pack } = await bakeSystem('KLRT', reader({ station: st, s2s: [s2s('C', ids)], transfer: [], timetable: [] }));
  const [a, b] = item(pack, 's2s');
  assert.deepEqual(a.ids, [...ids, 'C1']);
  assert.deepEqual(b.ids, ['C4', 'C5', 'C6', 'C1', 'C2', 'C3', 'C4']);
  assert.equal(b.run.length, 6);
});

test('機場捷運只留普通車', async () => {
  const ids = ['A1', 'A2', 'A3'];
  const { pack } = await bakeSystem('TYMC', reader({ station: stations(ids), s2s: [s2s('A', ids), s2s('A', ['A1', 'A3'], 2)], transfer: [], frequency: [freq('A', 2), freq('A')], timetable: [times('A1', 'A3', [1, 2, 1]), times('A2', 'A3', [2])] }));
  assert.deepEqual(item(pack, 's2s').map(q => q.ids), [ids]);
  assert.equal(item(pack, 'frequency').length, 1);
  assert.deepEqual(item(pack, 'timetable').map(r => [r.id, r.times]), [['A1', [370, 372]]]);
});

test('台中捷運沒有即時看板和時刻表', async () => {
  const ids = ['G0', 'G3'];
  const { pack } = await bakeSystem('TMRT', reader({ station: stations(ids), s2s: [s2s('G', ids, 1, 3)], transfer: [], frequency: [freq('G')] }));
  assert.equal(pack.live, false);
  assert.deepEqual(item(pack, 'timetable'), []);
  assert.deepEqual(item(pack, 's2s')[0].run, [180], '給分鐘的要換成秒');
});

test('估站間時間不會被當成分鐘', () => {
  const st = [{ id: 'X1', lat: 22.6, lng: 120.3 }, { id: 'X2', lat: 22.6001, lng: 120.3 }];
  assert.deepEqual(estimate('KRTC', st, [order('X', ['X1', 'X2'])])[0].run, [20]);
});

test('新資料明顯變少不覆蓋', () => {
  const p = (n, t) => ({ items: [{ q: 'metro-station', v: Array(n) }, { q: 'metro-timetable', v: Array(t) }] });
  assert.equal(worse(p(10, 5), null), null);
  assert.equal(worse(p(8, 5), p(10, 5)), null);
  assert.match(worse(p(6, 5), p(10, 5)), /車站/);
  assert.match(worse(p(10, 0), p(10, 5)), /timetable/);
});

const temp = async t => { const dir = await mkdtemp(join(tmpdir(), 'metro-')); t.after(() => rm(dir, { recursive: true, force: true })); return dir };

test('沒有金鑰又沒有原始檔：跳過，什麼都不寫', async t => {
  const rawDir = await temp(t), outDir = await temp(t), logs = [];
  const r = await run([], { rawDir, outDir, env: {}, ask: () => assert.fail('不該向 TDX 要'), log: m => logs.push(m) });
  assert.deepEqual(r, { done: [], skipped: SYSTEMS, failed: [] });
  assert.deepEqual(await readdir(outDir), []);
  await assert.rejects(run(['XXX'], { rawDir, outDir }), /不認得/);
});

test('有金鑰：九個系統都打包得出來，欄位挑不到就改拿全部，一個失敗不影響其他', async t => {
  const rawDir = await temp(t), outDir = await temp(t), asked = [];
  const ids = ['K1', 'K2', 'K3'];
  const ask = async (path, q) => {
    const [kind, sys] = path.split('/').slice(-2);
    asked.push([kind, sys, !!q]);
    if (kind === 'StationTimeTable' && q) throw new Error(path + ' 失敗，代碼 400');
    if (kind === 'LineTransfer') throw new Error(path + ' 失敗，代碼 404');
    if (sys === 'NTALRT' && kind === 'Station') throw new Error(path + ' 失敗，代碼 500');
    return { Station: stations(ids), S2STravelTime: [s2s('K', ids)], Frequency: [freq('K')], StationTimeTable: [times('K1', 'K3')], StationOfRoute: [order('K', ids)] }[kind];
  };
  const r = await run([], { rawDir, outDir, env: { TDX_ID: 'a', TDX_SECRET: 'b' }, ask, log: () => {} });
  assert.deepEqual(r.failed, ['NTALRT']);
  assert.equal(r.done.length, 8);
  assert.ok(asked.some(([k, , q]) => k === 'StationTimeTable' && !q));
  assert.ok(!asked.some(([k, s]) => k === 'StationTimeTable' && s === 'TMRT'), '不支援的端點不問');
  assert.ok(!asked.some(([k, s]) => k === 'StationOfRoute' && s === 'KRTC'), '站間時間齊全就不拿站序');
  const pack = JSON.parse(await readFile(join(outDir, 'metro-TRTCMG.json'), 'utf8'));
  assert.deepEqual(item(pack, 's2s')[0].ids, ids);
});

test('原始檔優先，--fresh 才重新抓；變少時舊檔不動', async t => {
  const rawDir = await temp(t), outDir = await temp(t), ids = ['G0', 'G3', 'G4'];
  const files = { station: stations(ids), s2s: [s2s('G', ids)], transfer: [], frequency: [freq('G')] };
  for (const [k, v] of Object.entries(files)) await writeFile(join(rawDir, `metro-${k}.TMRT.json`), '\uFEFF' + JSON.stringify(v));
  const opt = { rawDir, outDir, env: {}, log: () => {} };
  assert.deepEqual((await run(['TMRT'], opt)).done, ['TMRT']);
  const before = await readFile(join(outDir, 'metro-TMRT.json'), 'utf8');
  const ask = async path => path.includes('/Station/') ? stations(['G0']) : path.includes('S2S') ? files.s2s : path.includes('Freq') ? files.frequency : [];
  const r = await run(['TMRT', '--fresh'], { ...opt, env: { TDX_ID: 'a', TDX_SECRET: 'b' }, ask });
  assert.deepEqual(r.failed, ['TMRT']);
  assert.equal(await readFile(join(outDir, 'metro-TMRT.json'), 'utf8'), before);
});

test('用倉庫裡的原始檔打包北捷、新北捷運，和 rail.json 內容一致', async t => {
  const outDir = await temp(t);
  await run(['TRTC', 'NTMC'], { outDir, env: {}, ask: () => assert.fail('不該向 TDX 要'), log: () => {} });
  const read = async f => JSON.parse(await readFile(new URL('../public/data/' + f, import.meta.url), 'utf8'));
  const rail = await read('rail.json');
  for (const sys of ['TRTC', 'NTMC']) {
    const pack = JSON.parse(await readFile(join(outDir, `metro-${sys}.json`), 'utf8'));
    for (const { q, v } of pack.items) assert.deepEqual(v, rail.items.find(i => i.q === q && i.p.sys === sys).v, sys + ' ' + q);
  }
});

test('站間時間列的是任兩站時，只留相鄰站，直達車的站序不收', () => {
  const at = { A1: 0, A2: 120, A3: 300, A4: 390 }, ids = Object.keys(at), pairs = [];
  for (const [i, a] of ids.entries()) for (const b of ids.slice(i + 1)) pairs.push({ line: 'A', ids: [a, b], run: [at[b] - at[a]], stop: [30] });
  const seq = (...x) => ({ line: 'A', ids: x, run: x.slice(1).map(() => 999), stop: x.slice(1).map(() => 25) });
  assert.deepEqual(fromPairs(pairs, [seq('A1', 'A2', 'A3', 'A4'), seq('A1', 'A3')]), [{ line: 'A', ids, run: [120, 180, 90], stop: [30, 30, 30] }]);
  assert.deepEqual(fromPairs(pairs, [seq('A4', 'A3', 'A2')])[0].run, [90, 180]);
  assert.deepEqual(fromPairs(pairs, [seq('A3', 'A4', 'A5')])[0].run, [90, 999]);
});

test('站間時間用時刻表推算；時刻表也不合理時用原本的，再不行用距離估', () => {
  const st = [0, 1, 2, 3].map(i => ({ id: 'C' + (i + 1), lat: 22.6, lng: 120.3 + i * .006 })), day = {}; // 每站約 615 公尺
  const every = (from, gap = 10) => Array.from({ length: 20 }, (_, i) => 400 + from + i * gap), tt = (id, times) => ({ id, line: 'C', dest: 'C4', day, times });
  const seq = [{ line: 'C', ids: ['C1', 'C2', 'C3', 'C4'], run: [5220, 100, 9999], stop: [300, 25, 25] }];
  const [q] = retime('KLRT', st, seq, [tt('C1', every(0)), tt('C2', every(2)), tt('C3', every(11)), tt('C4', every(12))]);
  assert.equal(q.run[0] + q.stop[0], 120, '時刻表差 2 分鐘');
  assert.equal(q.run[1], 100, '差 9 分鐘不合理，留原本的');
  assert.equal(q.run[2] + q.stop[2], 60);
  const [dense] = retime('KLRT', st, [{ line: 'C', ids: ['C1', 'C2'], run: [9999], stop: [25] }], [tt('C1', every(0, 3)), tt('C2', every(2, 3))].map(t => ({ ...t, dest: 'C2' })));
  assert.ok(dense.run[0] > 90 && dense.run[0] < 160, '班次太密就不用時刻表，改用距離估');
});
