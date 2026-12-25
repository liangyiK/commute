import test from 'node:test'; import assert from 'node:assert/strict';
import { plan, clock, foundWays } from '../public/js/core.js';
import { feeder } from '../public/js/feed.js';
import { ask as realAsk } from '../public/js/api.js';
import { QUERIES } from '../public/_worker.js';
import { sample, fakeTdx } from '../dev/fake.mjs';

const START = Date.parse('2026-12-23T08:00:00+08:00'); // 星期三
const BANQIAO = { lat: 25.0143, lng: 121.4635 }, T101 = { lat: 25.0330, lng: 121.5637 }, DAPING = { lat: 24.9829, lng: 121.5414 };
const settings = () => ({ max: 15, buf: 2, om: true, ob: true, ot: true, pin: [], walk: {} });

// 照後端的查詢網址問假的 TDX
async function tdx(q, p, now) {
  const def = QUERIES[q](p), u = new URL('https://tdx.transportdata.tw' + def.path);
  for (const [k, v] of Object.entries(def.q || {})) u.searchParams.set(k, v);
  return { raw: await fakeTdx(u, now).json(), at: now };
}
let stamps = {};
function etaFile(D, city, now) {
  const UpdateTime = new Date(now + 288e5).toISOString().slice(0, 19).replace('T', ' ').replaceAll('-', '/');
  stamps[city] ||= D.bus[city].routes.flatMap(r => r.stops.map((s, i) => ({ StopID: s.id, EstimateTime: String((i % 12) * 90 + 60), GoBack: '0' })));
  return { EssentialInfo: { UpdateTime }, BusInfo: stamps[city] };
}
// 用假時鐘每 5 秒跑一次，跟網站一樣
function world({ A = BANQIAO, B = T101, reply, eta, S = settings() } = {}) {
  const D = sample(), calls = [], opens = [], locks = [], kept = [];
  let t = START;
  const ask = async (q, p) => { calls.push({ q, p, t }); return reply ? reply(q, p, t) : tdx(q, p, t) };
  const openEta = async city => { opens.push({ city, t }); return eta ? eta(city, t) : etaFile(D, city, t) };
  const F = feeder({ D, ask, openEta, now: () => t, look: () => ({ S, A, B, hidden: false }), locked: w => locks.push(w), keepRoutes: v => kept.push(v) });
  F.ready = true;
  const settle = async () => { for (let i = 0; i < 500; i++) { await new Promise(setImmediate); if (!F.fly.size && !Object.values(D.open).some(o => o.busy)) return } };
  const run = async ms => { for (const end = t + ms; t < end; t += 5000) { F.pump(); await settle() } };
  return { D, F, S, A, B, calls, opens, locks, kept, run, settle, now: () => t, skip: ms => { t += ms }, plan: () => plan(D, S, A, B, 'x', clock(t)) };
}
const min = (w, x) => (x.t - START) / 6e4;
const perMinute = (w, from, to) => w.calls.filter(x => min(w, x) >= from && min(w, x) < to).length / (to - from);

test('找走法不會自己呼叫，按了才查一次並記住', async () => {
  const w = world({ A: DAPING });
  await w.run(10 * 6e4);
  assert.equal(w.calls.filter(x => x.q === 'route').length, 0);
  await w.F.find(w.A, w.B); await w.settle();
  assert.equal(w.calls.filter(x => x.q === 'route').length, 1);
  assert.equal(w.F.finding, null); assert.equal(w.kept.at(-1).length, 1); assert.ok(foundWays(w.D, w.A, w.B).length);
  w.skip(30 * 864e5); await w.run(6e4);
  assert.ok(foundWays(w.D, w.A, w.B).length, '不過期'); assert.equal(w.calls.filter(x => x.q === 'route').length, 1);
});
test('找走法的查不到和失敗狀態；忙線時等一下，不再打後端', async () => {
  let answer = { raw: { data: { routes: [] } } };
  const w = world({ reply: q => q === 'route' ? answer : { error: 'tdx' } });
  await w.F.find(w.A, w.B); assert.equal(w.F.finding.state, 'none');
  answer = { error: 'tdx', status: 500 }; await w.F.find(w.A, w.B); assert.equal(w.F.finding.state, 'fail');
  answer = { error: 'busy', wait: 30 }; await w.F.find(w.A, w.B); assert.match(w.F.finding.msg, /30 秒/);
  const n = w.calls.length; await w.F.find(w.A, w.B); assert.equal(w.calls.length, n); assert.equal(w.F.finding.state, 'fail');
  assert.equal(w.kept.length, 0);
});

test('公開檔連續失敗兩次改問 TDX，五分鐘後再試公開檔', async () => {
  let broken = true;
  const w = world({ S: { ...settings(), om: false, ot: false }, A: DAPING, eta: (city, t) => { if (broken) throw new Error('掛了'); return etaFile(w.D, city, t) } });
  await w.run(45e3); assert.equal(w.calls.filter(x => x.q === 'bus-eta').length, 0, '只失敗一次還不問 TDX');
  await w.run(4 * 6e4);
  const eta = w.calls.filter(x => x.q === 'bus-eta'), city = w.opens[0].city;
  assert.ok(eta.length); assert.ok(eta.every(x => x.p.routes.split(',').length <= 12 && /^(TPE|NWT)\d+(,(TPE|NWT)\d+)*$/.test(x.p.routes)));
  assert.equal(w.opens.filter(x => x.city === city).length, 2, '停五分鐘');
  assert.ok(w.plan().all.some(o => o.live === '即時' && o.kind === '公車'), 'TDX 的到站時間有用上');
  broken = false; await w.run(3 * 6e4); assert.equal(w.D.open[city].fails, 0);
  const n = w.calls.length; await w.run(10 * 6e4); assert.equal(w.calls.length, n, '公開檔好了就不再問 TDX');
});
test('改問 TDX 後路線換了又查不到，不會每 5 秒重打', async () => {
  const w = world({ S: { ...settings(), om: false, ot: false }, A: DAPING, eta: () => { throw new Error('掛了') }, reply: () => ({ error: 'tdx' }) });
  await w.run(6e4);
  w.D.put('bus-eta', { city: w.opens[0].city, routes: 'TPE1' }, { N1Datas: [] }, w.now() - 6e5); // 之前別組路線抓成功過
  const n = w.calls.length; await w.run(10 * 6e4);
  assert.ok(w.calls.length - n <= 10, '呼叫了 ' + (w.calls.length - n) + ' 次');
});
test('公開檔每 50 秒最多一次，只抓有候選路線的城市，TDX 忙線時照常', async () => {
  const w = world({ A: DAPING, reply: () => ({ error: 'busy', wait: 60 }) });
  w.F.hold = START + 36e5;
  await w.run(10 * 6e4);
  assert.equal(w.calls.length, 0);
  const cities = [...new Set(w.opens.map(x => x.city))]; assert.ok(cities.length);
  for (const c of cities) { const t = w.opens.filter(x => x.city === c).map(x => x.t); assert.ok(t.length >= 10); assert.ok(t.every((v, i) => !i || v - t[i - 1] >= 5e4)) }
  const none = world({ A: { lat: 25.3, lng: 121.9 }, B: T101 }); await none.run(6e4); assert.equal(none.opens.length, 0);
});

test('倒數整份是 0：半小時後才再試，期間看時刻表', async () => {
  const dead = { LiveBoards: Array.from({ length: 30 }, () => ({ StationID: 'BL07', EstimateTime: 0 })) };
  const w = world({ S: { ...settings(), ob: false, ot: false }, reply: (q, p, t) => ({ raw: dead, at: t }) });
  await w.run(29 * 6e4);
  const sys = w.calls.map(x => x.p.sys); assert.ok(sys.length); assert.equal(sys.length, new Set(sys).size, '每個系統只問一次');
  assert.ok(w.plan().ok.some(o => o.live === '時刻表'));
  await w.run(3 * 6e4); assert.equal(w.calls.length, sys.length * 2);
});

for (const why of ['pass', 'nopass', 'nokey', 'key', 'noapi']) test(`TDX 用不了（${why}）：公車和捷運照常有建議，不一直打後端`, async t => {
  // noapi 走真的 api.js：後端回 404 網頁
  if (why === 'noapi') t.mock.method(globalThis, 'fetch', async () => new Response('<h1>Not found</h1>', { status: 404 }));
  const w = world({ A: DAPING, reply: why === 'noapi' ? (q, p) => realAsk(q, p) : () => ({ error: why, msg: '壞了' }) });
  await w.run(60 * 6e4);
  const v = w.plan();
  assert.ok(v.best); assert.ok(v.ok.some(o => o.kind === '捷運' && o.live === '時刻表')); assert.ok(v.ok.some(o => o.kind === '公車' && o.live === '即時'));
  assert.equal(w.F.waiting(), false);
  if (why === 'noapi') { assert.ok(w.F.noapi); assert.ok(w.calls.length <= 8, '呼叫了 ' + w.calls.length + ' 次') }
  else { assert.equal(w.F.stop, why); assert.ok(w.calls.length <= 3); assert.deepEqual(w.locks, [why]) }
});

for (const [name, down] of [['平常', false], ['公開檔掛掉', true]]) test(`穩定狀態每分鐘 TDX 呼叫不超過 2.5 次（${name}）`, async t => {
  let worst = 0;
  for (const [A, B] of [[BANQIAO, T101], [DAPING, T101], [{ lat: 25.0143, lng: 121.4635 }, { lat: 25.0522, lng: 121.6070 }], [{ lat: 24.9936, lng: 121.5050 }, { lat: 25.0630, lng: 121.5190 }]]) {
    const w = world({ A, B, ...down && { eta: () => { throw new Error('掛了') } } });
    await w.run(40 * 6e4);
    worst = Math.max(worst, perMinute(w, 10, 40));
  }
  t.diagnostic('最多每分鐘 ' + worst.toFixed(2) + ' 次');
  assert.ok(worst > 0 && worst <= 2.5, String(worst));
});
