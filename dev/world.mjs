// 測試共用：用假時鐘跑 feed.js，配假的 TDX 和公車公開檔。放在 dev 裡，免得被當成測試檔執行
import { plan, clock } from '../public/js/core.js';
import { feeder } from '../public/js/feed.js';
import { QUERIES } from '../public/_worker.js';
import { sample, fakeTdx } from './fake.mjs';

export const START = Date.parse('2026-12-23T08:00:00+08:00'); // 星期三
export const BANQIAO = { lat: 25.0143, lng: 121.4635 }, T101 = { lat: 25.0330, lng: 121.5637 }, DAPING = { lat: 24.9829, lng: 121.5414 };
export const settings = () => ({ max: 15, buf: 2, om: true, ob: true, ot: true, pin: [], walk: {} });

// 照後端的查詢網址問假的 TDX
async function tdx(q, p, now) {
  const def = QUERIES[q](p), u = new URL('https://tdx.transportdata.tw' + def.path);
  for (const [k, v] of Object.entries(def.q || {})) u.searchParams.set(k, v);
  return { raw: await fakeTdx(u, now).json(), at: now };
}
let stamps = {};
export function etaFile(D, city, now) {
  const UpdateTime = new Date(now + 288e5).toISOString().slice(0, 19).replace('T', ' ').replaceAll('-', '/');
  stamps[city] ||= D.bus[city].routes.flatMap(r => r.stops.map((s, i) => ({ StopID: s.id, EstimateTime: String((i % 12) * 90 + 60), GoBack: '0' })));
  return { EssentialInfo: { UpdateTime }, BusInfo: stamps[city] };
}
// 用假時鐘每 5 秒跑一次，跟網站一樣
export function world({ A = BANQIAO, B = T101, reply, eta, S = settings() } = {}) {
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
export const min = (w, x) => (x.t - START) / 6e4;
export const perMinute = (w, from, to) => w.calls.filter(x => min(w, x) >= from && min(w, x) < to).length / (to - from);

// 四組起訖點各跑 40 分鐘，看穩定之後最忙的那組每分鐘問 TDX 幾次。down 是公車公開檔掛掉
export async function busiest(down) {
  let worst = 0;
  for (const [A, B] of [[BANQIAO, T101], [DAPING, T101], [{ lat: 25.0143, lng: 121.4635 }, { lat: 25.0522, lng: 121.6070 }], [{ lat: 24.9936, lng: 121.5050 }, { lat: 25.0630, lng: 121.5190 }]]) {
    const w = world({ A, B, ...down && { eta: () => { throw new Error('掛了') } } });
    await w.run(40 * 6e4);
    worst = Math.max(worst, perMinute(w, 10, 40));
  }
  return worst;
}
