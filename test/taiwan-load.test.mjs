import test from 'node:test'; import assert from 'node:assert/strict';
import { Data, plan, needs, clock } from '../public/js/core.js';
import { load, loadPacks, refreshStops } from '../public/js/api.js';
import { feeder } from '../public/js/feed.js';
import { QUERIES } from '../public/_worker.js';
import { fakeTdx } from '../dev/fake.mjs';
import { dataFile, PLACES as P } from '../dev/taiwan.mjs';
import { start, env } from '../dev/server.mjs';

const START = Date.parse('2026-12-23T08:00:00+08:00');
const S = { max: 15, buf: 2, om: true, ob: true, ot: true, pin: [], walk: {} };
// data/ 底下的檔案給假資料，回傳要過哪些檔
function serve(t, broken = new Set()) {
  const got = [];
  t.mock.method(globalThis, 'fetch', async u => { const name = String(u).slice(5, -5); got.push(name); const s = !broken.has(name) && dataFile(name); return s ? new Response(s) : new Response('', { status: 404 }) });
  return got;
}
const settle = async F => { for (let i = 0; i < 500; i++) { await new Promise(setImmediate); if (!F.fly.size && !F.loading.size) return } };
async function site(A, B, { reply } = {}) {
  const D = new Data(), calls = [], opens = [];
  let now = START, pair = { A, B };
  const ask = async (q, p) => {
    calls.push({ q, p, t: now });
    if (reply) return reply;
    const def = QUERIES[q](p), u = new URL('https://tdx.transportdata.tw' + def.path);
    for (const [k, v] of Object.entries(def.q || {})) u.searchParams.set(k, v);
    return { raw: await fakeTdx(u, now).json(), at: now };
  };
  await load(D);
  const F = feeder({ D, ask, loadPacks, openEta: async c => { opens.push(c); throw new Error('沒有公開檔') }, now: () => now, look: () => ({ S, ...pair, hidden: false }) });
  F.ready = true;
  return { D, F, calls, opens, settle: () => settle(F), move: (A, B) => { pair = { A, B } }, skip: ms => { now += ms }, now: () => now,
    plan: () => plan(D, S, pair.A, pair.B, 'x', clock(now)), run: async ms => { for (const end = now + ms; now < end; now += 5000) { F.pump(); await settle(F) } } };
}

test('有目錄時開網頁不先載公車；之後只載用得到的，換回同一區不再載', async t => {
  const got = serve(t), w = await site(P.文山里, P.左營);
  assert.deepEqual(got.sort(), ['days', 'index', 'rail']); assert.deepEqual(w.D.bus, {});
  assert.equal(w.F.waiting(), true);
  await w.run(5000);
  assert.ok(got.includes('bus-Kaohsiung') && got.includes('metro-KRTC') && !got.includes('bus-Taipei') && !got.includes('bus-Taichung'));
  const n = got.length; w.move(P.高雄車站前, P.文山里); await w.run(6e4); assert.equal(got.length, n);
  await refreshStops(w.D, START); assert.equal(got.length, n, '沒用到的雙北站牌不更新');
});
test('沒載成的檔一分鐘後再試，期間其他照常', async t => {
  const broken = new Set(['bus-Kaohsiung']), got = serve(t, broken), w = await site(P.文山里, P.左營);
  await w.run(3e4); assert.equal(got.filter(x => x === 'bus-Kaohsiung').length, 1); assert.ok(w.D.loaded.has('metro-KRTC'));
  broken.clear(); await w.run(6e4); assert.equal(got.filter(x => x === 'bus-Kaohsiung').length, 2); assert.ok(w.D.bus.Kaohsiung);
  assert.equal(w.plan().ok[0].nm, '60轉紅線');
});
test('沒有後端時，全台的走法照樣算得出來', async t => {
  serve(t);
  for (const [a, b, want] of [['文山里', '左營', '60轉紅線'], ['高雄車站前', '屏東車站前', '臺鐵'], ['太原路', '台中市政府', '27轉綠線'], ['臺東轉運站', '臺東車站', '鼎東海線']]) {
    const w = await site(P[a], P[b], { reply: { error: 'noapi', msg: '後端沒有回應' } });
    await w.run(20 * 6e4);
    assert.equal(w.plan().ok[0]?.nm, want, a); assert.ok(w.calls.length <= 3, a + ' 呼叫 ' + w.calls.length); assert.equal(w.opens.length, 0);
  }
});
test('有後端時查得到即時到站，穩定狀態每分鐘不超過 2.5 次', async t => {
  serve(t);
  for (const [a, b] of [['文山里', '左營'], ['高雄車站前', '屏東車站前'], ['太原路', '台中市政府'], ['臺東轉運站', '臺東車站'], ['高雄車站前', '左營']]) {
    const w = await site(P[a], P[b]);
    await w.run(3 * 6e4);
    if (b !== '左營' || a === '文山里') assert.ok([...w.D.m.keys()].some(k => k.startsWith('bus-eta?')), a); // 高雄車站到左營只搭捷運
    if (a === '文山里') assert.ok(w.plan().all.some(o => o.live === '即時'), a); // 上車站離得近，趕得上即時那一班
    await w.run(37 * 6e4);
    const n = w.calls.filter(x => x.t >= START + 10 * 6e4).length / 30;
    assert.ok(n <= 2.5, a + ' 每分鐘 ' + n);
    assert.ok(!w.calls.some(x => x.q === 'tra-od' || x.q === 'route'));
  }
});
test('後端只開放白名單裡的系統和縣市，公路客運走另一個端點', () => {
  const path = (q, p) => QUERIES[q](p).path;
  assert.equal(path('bus-eta', { city: 'InterCity', routes: 'THB9117' }), '/api/basic/v2/Bus/EstimatedTimeOfArrival/InterCity');
  assert.equal(path('bus-eta', { city: 'LienchiangCounty', routes: 'a' }), '/api/basic/v2/Bus/EstimatedTimeOfArrival/City/LienchiangCounty');
  assert.equal(path('metro-live', { sys: 'KRTC' }), '/api/basic/v2/Rail/Metro/LiveBoard/KRTC');
  for (const [q, p] of [['bus-eta', { city: '../InterCity', routes: 'a' }], ['bus-eta', { city: 'City/Taipei', routes: 'a' }], ['bus-eta', { city: 'InterCity-Kaohsiung', routes: 'a' }], ['metro-live', { sys: 'THSR' }], ['metro-station', { sys: 'TRTC/..' }]]) assert.throws(() => QUERIES[q](p), /參數不對/, JSON.stringify(p));
});
test('示範伺服器加 taiwan 會給全台假資料', async t => {
  const real = globalThis.fetch;
  env.taiwan = true; t.after(() => { env.taiwan = false });
  const server = await start(0), at = 'http://127.0.0.1:' + server.address().port;
  t.after(() => server.close());
  const get = p => real(at + p, { headers: { connection: 'close' } });
  assert.ok((await (await get('/data/index.json')).json()).packs.length > 5);
  assert.equal((await (await get('/data/bus-Kaohsiung.json')).json()).v, 2);
  assert.equal((await get('/data/bus-Nowhere.json')).status, 404);
});
