import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LIST, parseList, parseDay, pack, bake, taiwanDay, typeName } from '../tools/bake-tra.mjs';

// 全部是照格式做的假資料
const sid = i => String(1000 + i * 10);
const stations = { Stations: Array.from({ length: 220 }, (_, i) => ({ StationID: sid(i), StationName: { Zh_tw: '站' + i }, StationPosition: { PositionLat: 22 + i / 100, PositionLon: 120 + i / 200 } })) };
const stop = (i, order, a, d = a) => ({ Station: sid(i), Order: String(order), ARRTime: a, DEPTime: d });
const day = (n, extra = '10:00:00') => ({ TrainInfos: Array.from({ length: n }, (_, i) => ({ Train: String(i + 1), CarClass: '1131', TimeInfos: [stop(i % 220, 1, '08:00:00'), stop((i + 1) % 220, 2, i ? '09:00:00' : extra)] })) });
const now = Date.parse('2026-12-25T20:00:00Z'); // 臺灣時間 26 日 04:00
const listPage = n => '<table>' + Array.from({ length: n }, (_, i) => { const d = taiwanDay(now, i).replaceAll('-', ''); return `<tr><td>${d}.json</td><td><a href="/tra-ods-web/ods/download/dataResource/abc${i}">下載</a></td></tr>` }).join('') + '</table>';

async function run(t, { pages = listPage(31), reply = () => day(600), old } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'tra-')), out = pathToFileURL(join(dir, 'tra.json'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  if (old) await writeFile(out, old);
  const seen = [], go = async url => { seen.push(url); return new Response('\uFEFF' + (url === LIST ? pages : JSON.stringify(reply(+url.split('abc')[1])))) };
  const done = bake({ go, now, out, stations, sleep: async () => {}, log: () => {} });
  return { done, seen, read: () => readFile(out, 'utf8') };
}

test('臺灣日期和清單頁解析，只收臺鐵網域', () => {
  assert.equal(taiwanDay(now), '2026-12-26');
  const m = parseList('<ul><li><a href="/x/1">20261226.json</a></li><li><a href="https://example.com/2">20261227.json</a></li><li><a href="/x/0a20261230f" title="20261228.json">下載</a></li></ul>');
  assert.deepEqual([...m], [['2026-12-26', 'https://ods.railway.gov.tw/x/1'], ['2026-12-28', 'https://ods.railway.gov.tw/x/0a20261230f']]);
  assert.equal(parseList(listPage(3)).size, 3);
});

test('照 Order 排序，過午夜繼續加，停站跨午夜也對', () => {
  const [t] = parseDay({ TrainInfos: [{ Train: '1', CarClass: '1131', TimeInfos: [stop(2, 3, '00:20:00'), stop(0, 1, '23:30:00'), stop(1, 2, '23:59:00', '00:01:00')] }] });
  assert.deepEqual(t.stops, [['1000', 1410, 1410], ['1010', 1439, 1441], ['1020', 1460, 1460]]);
  assert.throws(() => parseDay({}), /TrainInfos/);
});

test('同車次同時刻合併，時刻不同分兩筆，查不到的站略過', () => {
  const a = parseDay(day(2)), b = parseDay(day(2, '10:05:00'));
  b[1].stops.push(['9999', 700, 700]);
  const { data, lost, counts } = pack([a, b, a], stations, '2026-12-26', 1);
  assert.deepEqual(data.trains.map(x => [x[0], x[2]]), [['1', '101'], ['2', '111'], ['1', '010']]);
  assert.deepEqual(lost, ['9999']); assert.deepEqual(counts, [2, 2, 2]);
  assert.deepEqual(data.types, { 1131: '區間' });
  assert.deepEqual(data.stations[0], ['1000', '站0', 2200000, 12000000]);
  assert.deepEqual(data.box, [22, 120, 22.02, 120.01]);
  assert.equal(typeName('110G'), '自強(3000)'); assert.equal(typeName('1199'), '車種1199'); assert.equal(typeName('110K'), '自強(3000)'); assert.equal(typeName('1106'), '觀光列車');
});

test('抓 30 天並寫檔', async t => {
  const r = await run(t); await r.done;
  const d = JSON.parse(await r.read());
  assert.equal(r.seen.length, 31);
  assert.equal(d.from, '2026-12-26'); assert.equal(d.n, 30); assert.equal(d.at, now);
  assert.equal(d.trains.length, 600); assert.equal(d.trains[0][2], '1'.repeat(30));
});

test('清單只有 20 天就做 20 天，太少天不寫', async t => {
  const a = await run(t, { pages: listPage(20) });
  assert.equal((await a.done).data.n, 20);
  const b = await run(t, { pages: listPage(5), old: '舊' });
  await assert.rejects(b.done, /連續 5 天/); assert.equal(await b.read(), '舊');
});

test('某天車次太少、比舊檔少很多或下載失敗，都不覆蓋舊檔', async t => {
  const a = await run(t, { reply: i => day(i === 7 ? 10 : 600), old: '舊' });
  await assert.rejects(a.done, /第 8 天只有 10 班/); assert.equal(await a.read(), '舊');
  const before = JSON.stringify(pack([parseDay(day(1000))], stations, '2026-12-01', 0).data);
  const b = await run(t, { old: before });
  await assert.rejects(b.done, /比舊檔少很多/); assert.equal(await b.read(), before);
  const c = await run(t, { old: '舊', reply: () => ({}) });
  await assert.rejects(c.done, /TrainInfos/); assert.equal(await c.read(), '舊');
});
