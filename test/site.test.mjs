import test from 'node:test'; import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs'; import { gzipSync } from 'node:zlib';
import { Data } from '../public/js/core.js';
import { load, refreshStops, wipe } from '../public/js/api.js';
import { packStops } from '../public/js/busdata.js';
import { fakeTdx } from '../dev/fake.mjs';
import { start } from '../dev/server.mjs';

const read = p => readFileSync(new URL('../public/' + p, import.meta.url), 'utf8');
// 假的瀏覽器儲存空間
function browser() {
  const boxes = new Map(), kv = new Map();
  globalThis.location = { origin: 'http://x' };
  globalThis.localStorage = { getItem: k => kv.get(k) ?? null, setItem: (k, v) => kv.set(k, String(v)), removeItem: k => kv.delete(k) };
  globalThis.caches = { open: async n => { if (!boxes.has(n)) boxes.set(n, new Map()); const b = boxes.get(n); return { put: async (r, res) => b.set(r.url, { r, res }), match: async r => b.get(r.url)?.res.clone(), keys: async () => [...b.values()].map(x => x.r), delete: async r => b.delete(r.url) } }, delete: async n => boxes.delete(n) };
  return boxes;
}
// 這幾個測試看的是沒有資料目錄時的做法，就算倉庫裡已經有 index.json 也當作沒有
const files = async path => /data\/(index|tra)\.json$/.test(String(path)) ? new Response('', { status: 404 }) : new Response(read(String(path)));

test('啟動時載入內建資料；某個檔載不到，其他照樣可用', async t => {
  browser();
  let serve = files;
  t.mock.method(globalThis, 'fetch', p => serve(p));
  const D = new Data(); await load(D);
  assert.ok(D.row('metro-timetable', { sys: 'TRTC' }).keep); assert.ok(D.get('tra-station').length); assert.ok(D.bus.Taipei.routes.length && D.bus.NewTaipei.routes.length); assert.ok(Object.keys(D.days.off).length > 10);
  serve = async p => String(p).includes('rail') ? new Response('', { status: 404 }) : files(p);
  const E = new Data(); await load(E);
  assert.equal(E.row('metro-station', { sys: 'TRTC' }), undefined); assert.ok(E.bus.Taipei);
  serve = async p => String(p).includes('days') ? new Response('', { status: 404 }) : files(p);
  const G = new Data(); await load(G);
  assert.equal(G.days, null, '沒有假日表就照星期幾'); assert.ok(G.row('metro-timetable', { sys: 'TRTC' }));
});

test('站牌超過 30 天才更新，一天最多試一次，失敗沿用舊的，全部清除也清掉', async t => {
  const boxes = browser(), day = 864e5, now = Date.now();
  const old = c => packStops([{ Id: 1, routeId: 1, seqNo: 0, goBack: '0', nameZh: '舊', latitude: 25, longitude: 121.5 }, { Id: 2, routeId: 1, seqNo: 1, goBack: '0', nameZh: '舊2', latitude: 25, longitude: 121.51 }], [{ Id: 1, nameZh: '舊路線' }], c, now - 31 * day);
  const BusInfo = f => f === 'GetRoute' ? [{ Id: 7, nameZh: '新路線' }] : Array.from({ length: 10000 }, (_, i) => ({ Id: i + 1, routeId: 7, seqNo: i, goBack: '0', nameZh: '新', latitude: '25.01', longitude: '121.56' }));
  let ok = false; const got = [];
  let gone = false;
  t.mock.method(globalThis, 'fetch', async u => { if (gone) return new Response('', { status: 404 }); got.push(String(u)); if (!ok) return new Response('', { status: 500 }); return new Response(gzipSync(JSON.stringify({ BusInfo: BusInfo(/(\w+)\.gz$/.exec(u)[1]) }))) });
  const D = new Data(); D.stops(old('Taipei')); D.stops(old('NewTaipei'));
  await refreshStops(D, now);
  assert.equal(got.length, 4); assert.equal(D.bus.Taipei.routes[0].name, '舊路線');
  ok = true; await refreshStops(D, now + 3600e3); assert.equal(got.length, 4, '同一天不再試');
  await refreshStops(D, now + day + 1);
  assert.equal(D.bus.Taipei.routes[0].name, '新路線'); assert.equal(boxes.get('commute-bus-1').size, 2);
  await refreshStops(D, now + 3 * day); assert.equal(got.length, 8, '新的不用再抓');
  gone = true;
  const E = new Data(); await load(E); assert.equal(E.bus.Taipei.routes[0].name, '新路線', '下次開網頁用存下來的');
  await wipe(); assert.equal(boxes.has('commute-bus-1'), false);
});

test('示範伺服器：真的後端配假的 TDX，拿掉的公車查詢不再開放', async t => {
  delete globalThis.caches;
  const real = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (u, o) => String(u).startsWith('https://tdx.transportdata.tw/') ? fakeTdx(u) : real(u, o));
  const server = await start(0), at = 'http://127.0.0.1:' + server.address().port;
  t.after(() => server.close());
  const get = (p, pass = 'demo') => real(at + p, { headers: { 'x-pass': pass, connection: 'close' } });
  assert.match(await (await get('/')).text(), /通勤建議/);
  assert.equal((await get('/js/feed.js')).headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.equal((await get('/_worker.js')).status, 404);
  assert.equal((await get('/api/metro-live?sys=TRTC', 'no')).status, 401);
  const j = await (await get('/api/metro-live?sys=TRTC')).json(); assert.ok(j.LiveBoards.length > 100);
  for (const q of ['bus-near', 'bus-stops', 'bus-name', 'bus-s2s']) assert.equal((await get('/api/' + q + '?city=Taipei')).status, 404, q);
});

test('兩個網頁都允許連公車公開檔', () => {
  for (const f of ['index.html', 'check.html']) assert.match(read(f), /connect-src 'self' https:\/\/tcgbusfs\.blob\.core\.windows\.net;/);
});
