// 本機示範和測試共用：讀內建資料、假的 TDX 回應。不連網。
import { readFileSync } from 'node:fs';
import { Data, CITY, clock, busCandidates, tdxCity } from '../public/js/core.js';
import { PACKS, INDEX } from './taiwan.mjs';

const read = n => JSON.parse(readFileSync(new URL(`../public/data/${n}.json`, import.meta.url), 'utf8'));
let files;
export const builtin = () => files ||= { rail: read('rail'), days: read('days'), bus: CITY.map(c => read('bus-' + c)) };
export function sample({ rail = true, bus = true } = {}) {
  const D = new Data(), f = builtin();
  if (rail) for (const x of f.rail.items) D.keep(x.q, x.p, x.v, f.rail.at);
  D.calendar(f.days);
  if (bus) for (const p of f.bus) D.stops(p);
  return D;
}

const PRE = { Taipei: 'TPE', NewTaipei: 'NWT' };
const iso = ms => new Date(ms + 288e5).toISOString().slice(0, 19) + '+08:00';
const zh = s => ({ Zh_tw: s });
let base;
const data = () => base ||= sample();
const rows = (q, sys) => data().get(q, sys ? { sys } : {}) || [];

function liveBoard(sys, now) {
  const name = new Map(rows('metro-station', sys).map(s => [s.id, s.name]));
  return { LiveBoards: rows('metro-s2s', sys).flatMap((q, n) => q.ids.flatMap((id, i) => [q.ids[0], q.ids.at(-1)].filter(z => z !== id).map(z => ({ StationID: id, LineID: q.line, DestinationStationID: z, DestinationStationName: zh(name.get(z) || z), EstimateTime: 1 + (i + n) % 6, ServiceStatus: 0, SrcUpdateTime: iso(now) })))) };
}
function busEta(city, filter, now) {
  const want = new Set([...filter.matchAll(/'([A-Za-z0-9_-]+)'/g)].map(m => m[1])), out = [];
  if (!PRE[city]) return otherEta(city, want, now);
  for (const r of data().bus[city].routes) if (want.has(PRE[city] + r.route)) r.stops.forEach((s, i) => out.push({ RouteUID: PRE[city] + r.route, Direction: r.dir, StopUID: PRE[city] + s.id, StopStatus: 0, EstimateTime: (i % 12) * 90 + 60, SrcUpdateTime: iso(now) }));
  return { N1Datas: out };
}
// 雙北以外照全台版假資料回，格式是 TDX 的陣列
const otherEta = (city, want, now) => INDEX.packs.filter(k => k.kind === 'bus' && !PRE[k.id] && tdxCity(k.id) === city).flatMap(k => PACKS[k.f].routes).filter(r => want.has(r[0]) && r[2] !== 'KHH60A') // 假日才開的支線不回
  .flatMap(r => [r[4], r[5]].flatMap((stops, dir) => stops.map((s, i) => ({ RouteUID: r[0], SubRouteUID: r[2], Direction: dir, StopUID: s[0], StopStatus: 0, EstimateTime: i * 240 + 420, SrcUpdateTime: iso(now) }))));
const two = n => String(n).padStart(2, '0');
const trainTime = m => two(m / 60 % 24 | 0) + ':' + two(m % 60);
const trains = (o, d) => ({ TrainTimetables: Array.from({ length: 54 }, (_, i) => ({ TrainInfo: { TrainNo: String(1000 + i), TrainTypeName: zh('區間'), TrainTypeCode: '6' }, StopTimes: [{ StationID: o, DepartureTime: trainTime(360 + i * 20) }, { StationID: d, ArrivalTime: trainTime(375 + i * 20) }] })) });
// 找走法：回一班起訖點都走得到的公車；沒有直達就回沒有
function routing(url, now) {
  const at = k => { const [lat, lng] = url.searchParams.get(k).split(',').map(Number); return { lat, lng } };
  const [hit] = busCandidates(data(), at('origin'), at('destination'), 15);
  if (!hit) return { data: { routes: [] } };
  const i = hit.on[0][0], [j] = hit.off.find(x => x[0] > i), place = s => ({ place: { name: s.name, location: { lat: s.lat, lng: s.lng } }, time: iso(now + 6e5) });
  const foot = { type: 'pedestrian', travelSummary: { duration: 300 } };
  return { data: { routes: [{ sections: [foot, { type: 'transit', travelSummary: { duration: 1200 }, transport: { mode: 'bus', name: hit.r.name }, departure: place(hit.r.stops[i]), arrival: place(hit.r.stops[j]) }, foot] }] } };
}

// 照 TDX 的網址回資料
export function fakeTdx(input, now = Date.now()) {
  const url = new URL(input), p = url.pathname, json = o => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });
  let m;
  if (p.endsWith('/openid-connect/token')) return json({ access_token: 'demo', expires_in: 3600 });
  if (m = /\/Metro\/LiveBoard\/(\w+)$/.exec(p)) return json(liveBoard(m[1], now));
  if (m = /\/EstimatedTimeOfArrival\/(?:City\/)?(\w+)$/.exec(p)) return json(busEta(m[1], url.searchParams.get('$filter') || '', now));
  if (m = /\/OD\/(\w+)\/to\/(\w+)\//.exec(p)) return json(trains(m[1], m[2]));
  if (p.endsWith('/TrainLiveBoard')) return json({ TrainLiveBoards: Array.from({ length: 54 }, (_, i) => ({ TrainNo: String(1000 + i), DelayTime: (i + clock(now).now) % 7 === 0 ? 3 : 0 })) });
  if (p.endsWith('/routing')) return json(routing(url, now));
  return json({}); // 車站、時刻表這些已經內建
}
