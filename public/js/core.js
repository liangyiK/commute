// 純計算：把各處的資料整理好，找走法、算幾點到。不碰畫面也不連網，方便測試。
import { openStops, validNumber } from './busdata.js';
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
export const hm = m => { m = ((Math.round(m) % 1440) + 1440) % 1440; return String(m / 60 | 0).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') };
export const by = n => '搭' + (/^[A-Za-z0-9]/.test(n) ? ' ' : '') + n + (/[A-Za-z0-9]$/.test(n) ? ' ' : '');
const rad = Math.PI / 180;
export const dist = (a, b) => { const k = Math.cos((a.lat + b.lat) / 2 * rad), x = (a.lng - b.lng) * k, y = a.lat - b.lat; return Math.hypot(x, y) * 111195 };
export const walk = (a, b) => Math.max(1, Math.round(dist(a, b) * 1.3 / 75)); // 直線距離乘 1.3，每分鐘 75 公尺

// 臺北時間。凌晨三點前算前一天的班次，分鐘數從 1440 往上加
export function clock(ms = Date.now()) {
  const d = new Date(ms + 288e5);
  const dayMs = ((ms + 288e5) % 864e5 + 864e5) % 864e5;
  let min = dayMs / 6e4, day0 = ms - dayMs;
  if (min < 180) { min += 1440; day0 -= 864e5 }
  const s = new Date(day0 + 288e5);
  return { ms, min, now: Math.floor(min), day0, dow: s.getUTCDay(), date: s.toISOString().slice(0, 10) };
}
const abs = s => { if (!s) return null; const t = Date.parse(/(Z|[+-]\d\d:?\d\d)$/.test(s) ? s : s + '+08:00'); return Number.isNaN(t) ? null : t };
const toMin = (ms, c) => (ms - c.day0) / 6e4;
const hhmm = t => { const m = /^(\d\d?):(\d\d)/.exec(t || ''); if (!m) return null; const v = m[1] * 60 + +m[2]; return v < 180 ? v + 1440 : v };
const zh = n => typeof n === 'string' ? n : n?.Zh_tw ?? n?.Zh_TW ?? n?.zh_tw ?? '';
const list = (x, k) => Array.isArray(x) ? x : Array.isArray(x?.[k]) ? x[k] : [];
const pos = p => ({ lat: Number(p?.PositionLat), lng: Number(p?.PositionLon) });
export const bare = s => zh(s).replace(/[（(].*?[)）]/g, '').replace(/^(捷運|臺鐵|台鐵)/, '').replace(/臺/g, '台').replace(/\s/g, '').replace(/(捷運站|火車站|車站|站)$/, '');

// 來源時間比現在超前超過一分鐘，不能確認資料有效。
export const timely = (at, ms, minutes = 5) => Number.isFinite(at) && at > 0 && ms >= at - 60000 && ms - at < minutes * 60000;
export function trainUpdates(raw, received) {
  const stamps = Object.create(null);
  for (const row of list(raw, 'TrainLiveBoards')) {
    const value = row.SrcUpdateTime || row.UpdateTime || raw.SrcUpdateTime || raw.UpdateTime;
    stamps[row.TrainNo] = value ? abs(value) : received;
  }
  return stamps;
}

/* ---- 讀 TDX 的回應 ---- */
export const PARSE = {
  'metro-station': raw => list(raw, 'Stations').map(s => ({ id: s.StationID, name: zh(s.StationName), ...pos(s.StationPosition) })).filter(s => s.id && s.lat && s.lng),
  'metro-s2s': raw => {
    const out = [], seen = new Set();
    for (const r of list(raw, 'S2STravelTimes')) {
      const tt = [...list(r.TravelTimes)].sort((a, b) => a.Sequence - b.Sequence), k = Math.max(0, ...tt.map(t => t.RunTime)) < 15 ? 60 : 1; // 有的系統用分鐘
      let q = null; const mine = [];
      for (const t of tt) {
        if (!q || q.ids.at(-1) !== t.FromStationID) mine.push(q = { line: r.LineID, ids: [t.FromStationID], run: [], stop: [] });
        q.ids.push(t.ToStationID); q.run.push(t.RunTime * k); q.stop.push(t.StopTime ?? 25);
      }
      for (const s of mine) { const a = s.ids.join(), b = [...s.ids].reverse().join(); if (!seen.has(a) && !seen.has(b)) { seen.add(a); out.push(s) } }
    }
    return out;
  },
  'metro-transfer': raw => list(raw, 'LineTransfers').map(r => ({ a: r.FromStationID, b: r.ToStationID, m: r.TransferTime })),
  'metro-frequency': raw => list(raw, 'Frequencies').map(r => ({ line: r.LineID, day: r.ServiceDay, open: hhmm(r.OperationTime?.StartTime), shut: hhmm(r.OperationTime?.EndTime), heads: list(r.Headways).map(h => ({ a: hhmm(h.StartTime), b: hhmm(h.EndTime), m: (h.MinHeadwayMins + h.MaxHeadwayMins) / 2 })).filter(h => h.m > 0) })),
  'metro-timetable': raw => list(raw, 'StationTimeTables').map(r => ({ id: r.StationID, line: r.LineID, dest: r.DestinationStaionID ?? r.DestinationStationID, destName: zh(r.DestinationStationName), day: r.ServiceDay, times: list(r.Timetables).map(t => hhmm(t.DepartureTime || t.ArrivalTime)).filter(t => t != null) })),
  'metro-live': (raw,p) => {
    const rows = list(raw, 'LiveBoards').map(r => ({ id: r.StationID, line: r.LineID, dest: r.DestinationStationID ?? r.DestinationStaionID, destName: zh(r.DestinationStationName) || String(r.TripHeadSign || '').replace(/^往/, ''), min: validNumber(r.EstimateTime) ? Number(r.EstimateTime) : null, at: abs(r.SrcUpdateTime || r.UpdateTime || raw.SrcUpdateTime || raw.UpdateTime), st: r.ServiceStatus ?? 0 }));
    // 北捷 LiveBoard 的零值可能是到站事件，不能當成下一班倒數。其他系統沿用既有判定。
    return { rows, dead: rows.length >= (p?.sys === 'TRTC' ? 1 : 20) && rows.every(r => !r.min) };
  },
  'bus-eta': raw => list(raw, 'N1Datas').map(r => { const at = abs(r.SrcTransTime || r.SrcUpdateTime || r.DataTime || r.UpdateTime); return { route: r.RouteUID, sub: r.SubRouteUID, dir: r.Direction, uid: r.StopUID, st: r.StopStatus ?? 0, at, t: validNumber(r.EstimateTime) && r.EstimateTime >= 0 && at ? at + r.EstimateTime * 1000 : null, next: abs(r.NextBusTime) } }),
  'tra-station': raw => list(raw, 'Stations').map(s => ({ id: s.StationID, name: zh(s.StationName), ...pos(s.StationPosition) })).filter(s => s.lat),
  // 太魯閣、普悠瑪、自強3000 要先訂位，不適合臨時搭
  'tra-od': (raw, p) => list(raw, 'TrainTimetables').map(r => { const f = id => list(r.StopTimes).find(s => s.StationID === id), a = f(p.o), b = f(p.d); return { no: r.TrainInfo?.TrainNo, type: zh(r.TrainInfo?.TrainTypeName), code: String(r.TrainInfo?.TrainTypeCode ?? ''), dep: hhmm(a?.DepartureTime || a?.ArrivalTime), arr: hhmm(b?.ArrivalTime || b?.DepartureTime) } }).filter(t => t.dep != null && t.arr != null && !['1', '2', '11'].includes(t.code) && !/太魯閣|普悠瑪|3000|觀光|團體/.test(t.type)).map(t => t.arr < t.dep ? { ...t, arr: t.arr + 1440 } : t).sort((a, b) => a.dep - b.dep),
  'tra-live': raw => Object.fromEntries(list(raw, 'TrainLiveBoards').filter(r => r.TrainNo && validNumber(r.DelayTime) && Number(r.DelayTime) >= 0).map(r => [r.TrainNo, Number(r.DelayTime) || 0])),
  'route': raw => {
    const routes = raw?.data?.routes ?? raw?.routes ?? [];
    return routes.map(r => {
      const legs = []; let w = 0, xw = 0;
      for (const s of [].concat(r.sections ?? [])) {
        const sec = s.travelSummary?.duration ?? (abs(s.arrival?.time) - abs(s.departure?.time)) / 1000;
        if (/pedestrian|walk/i.test(s.type)) { const m = Math.max(1, Math.round(sec / 60)); if (legs.length) xw += m; else w += m; continue }
        const t = s.transport;
        if (!t || /wait/i.test(s.type)) continue;
        const all = [t.shortName, t.name, t.longName].filter(Boolean), nm = (/subway|metro|light/i.test(t.mode) && all.find(x => /\p{Script=Han}/u.test(x))) || all[0] || '', say = [t.mode, t.category, t.name, t.longName, nm, zh(s.agency?.name)].join(' ');
        const k = /thsr|highspeed|高鐵/i.test(say) ? 'no' : /bus|公車|客運|幹線/i.test(say) ? 'bus' : /subway|metro|light|mono|捷運|輕軌/i.test(say) ? 'metro' : /train|rail|臺鐵|台鐵|區間|自強|莒光/i.test(say) ? 'rail' : /線$/.test(nm) ? 'metro' : 'bus';
        const spot = e => ({ name: zh(e?.place?.name), lat: Number(e?.place?.location?.lat), lng: Number(e?.place?.location?.lng ?? e?.place?.location?.lon) });
        legs.push({ k, nm, from: spot(s.departure), to: spot(s.arrival), d: Math.max(1, Math.round(sec / 60)), dep: abs(s.departure?.time), xw }); xw = 0;
      }
      return { w: Math.max(1, w), e: Math.max(1, xw), legs };
    }).filter(r => r.legs.length && r.legs.every(l => l.k !== 'no' && l.nm));
  },
};

/* ---- 資料盒：key 對應整理好的資料 ---- */
export const keyOf = (q, p = {}) => q + '?' + new URLSearchParams(Object.entries(p).sort());
export class Data {
  constructor() { this.m = new Map(); this.v = 0; this.cand = new Map(); this.clear() }
  // bus 是站牌，sched 是公車班表，eta 是公開檔的到站時間，open 是公開檔的抓取狀況，saved 是查過的走法，days 是假日表。
  // index 是資料目錄，loaded、failed 記哪些檔載過、哪些沒載成；meta 是各捷運系統的路線名稱和有沒有倒數；trains 是臺鐵時刻
  clear() { this.m.clear(); this.bus = {}; this.sched = {}; this.eta = {}; this.open = {}; this.saved = []; this.days = null; this.index = null; this.loaded = new Set(); this.failed = new Map(); this.meta = {}; this.trains = null; this.net = null; this.cand.clear(); this.v++ }
  put(q, p, raw, at, got = at) { // at 是 TDX 給資料的時間，got 是收到的時間
    if (q === 'bus-eta') for (const k of this.m.keys()) if (etaOf(k) === p.city) this.m.delete(k); // 路線換了，舊的那份就不用了
    const row = { at, got, v: PARSE[q](raw, p) };
    if (q === 'tra-live') {
      row.updates = trainUpdates(raw, at);
      row.trainDates = new Map(list(raw,'TrainLiveBoards').map(r=>[String(r.TrainNo), r.TrainDate || raw.TrainDate]));
      row.receivedOnly = new Set(list(raw,'TrainLiveBoards').filter(r=>!(r.SrcUpdateTime || r.UpdateTime || raw.SrcUpdateTime || raw.UpdateTime)).map(r=>String(r.TrainNo)));
    }
    this.m.set(keyOf(q, p), row); this.v++;
  }
  keep(q, p, v, at) { this.m.set(keyOf(q, p), { at, got: at, v, keep: true }); this.v++ } // 內建資料已經整理好，不會過期
  stops(packed, id = packed.city) { this.bus[id] = openStops(packed, id); this.cand.clear(); this.v++ }
  schedule(id, packed) { this.sched[id] = packed; this.cand.clear(); this.v++ }
  metro(packed) {
    const find = q => packed.items.find(i => i.q === q)?.v;
    if (!SYS.includes(packed.sys) || !find('metro-station')?.length) throw new Error('捷運檔的內容不對');
    for (const q of RAIL_Q) this.keep(q, { sys: packed.sys }, find(q) || [], packed.at); // 沒給的當成空的，不去問 TDX
    this.meta[packed.sys] = { lines: packed.lines || {}, live: packed.live !== false };
  }
  rail(packed) {
    if (!packed.trains?.length || !packed.stations?.length) throw new Error('臺鐵檔的內容不對');
    this.trains = { ...packed, by: null, od: new Map() };
    this.keep('tra-station', {}, packed.stations.map(([id, name, lat, lng]) => ({ id, name, lat: lat / 1e5, lng: lng / 1e5 })), packed.at);
  }
  // 照目錄的種類放進來
  pack(entry, packed) {
    if (entry.kind === 'bus') this.stops(packed, entry.id);
    else if (entry.kind === 'sched') this.schedule(entry.id, packed);
    else if (entry.kind === 'metro') this.metro(packed);
    else if (entry.kind === 'tra') this.rail(packed);
  }
  calendar(days) { this.days = days; this.v++ }
  miss(q, p, at, hold, why) { const o = this.m.get(keyOf(q, p)); this.m.set(keyOf(q, p), { ...o, bad: at + hold, why }); this.v++ }
  row(q, p) { return this.m.get(keyOf(q, p)) }
  get(q, p) { return this.row(q, p)?.v }
}

/* ---- 捷運路網 ---- */
export const SYS = ['TRTC', 'NTMC', 'KRTC', 'KLRT', 'TYMC', 'TMRT', 'NTDLRT', 'NTALRT', 'NTRT', 'TRTCMG'];
export const CITY = ['Taipei', 'NewTaipei']; // 有免金鑰公開檔的城市
const PRE = { Taipei: 'TPE', NewTaipei: 'NWT' }; // 公開檔的代碼加上這個，就是 TDX 的代碼
const RAIL_Q = ['metro-station', 'metro-s2s', 'metro-transfer', 'metro-frequency', 'metro-timetable'];
// 同一個都會區的系統，轉乘表可能寫到對方的車站代碼
const AREA = [['TRTC', 'NTMC', 'TYMC', 'NTDLRT', 'NTALRT', 'NTRT', 'TRTCMG'], ['KRTC', 'KLRT'], ['TMRT']];
export const tdxCity = id => id.startsWith('InterCity') ? 'InterCity' : id; // 公路客運分成好幾個檔，問 TDX 時是同一個端點
export const busAreas = D => [...CITY.filter(c => D.bus[c]), ...Object.keys(D.bus).filter(c => !CITY.includes(c)).sort()]; // 雙北排前面，順序固定
const etaOf = k => k.startsWith('bus-eta?') ? new URLSearchParams(k.slice(8)).get('city') : null; // 不能用子字串比，Chiayi 和 ChiayiCounty 會混在一起
const LINE = { BL: ['板南線', '#0067ae'], R: ['淡水信義線', '#c8102e'], G: ['松山新店線', '#00704a'], O: ['中和新蘆線', '#a85f00'], BR: ['文湖線', '#8a5a16'], Y: ['環狀線', '#7a6200'], LG: ['萬大線', '#5c7300'], K: ['安坑輕軌', '#7a5a2e'], V: ['淡海輕軌', '#b3372f'], LB: ['三鶯線', '#2f7fa8'] };
// 路線名稱和顏色優先用捷運檔裡的；內建的這張表只給雙北
const lineOf = (D, sys, id) => D.meta[sys]?.lines?.[id] || (sys === 'TRTC' || sys === 'NTMC') && LINE[id] || [id + '線', '#51666f'];
// 捷運今天用哪一種班表。國定假日、補假、調整放假看假日欄；補班日用平日的；其他日子和日期表沒有的年份看星期幾
const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const today = (D, c) => D.days?.off?.[c.date] ? 'NationalHolidays' : D.days?.work?.[c.date] ? 'Monday' : WEEK[c.dow];
const runs = (s, k) => (s?.[k] ?? (k === 'NationalHolidays' ? s?.Sunday : null)) !== false; // 沒寫假日的，看星期日

// 有些站有位置卻不在任何路段裡（例如 R01）。代碼剛好接在某一段的頭或尾外側，就接上去
function extend(st, seqs) {
  const on = new Set(seqs.flatMap(q => q.ids)), code = s => /^([A-Z]+)(\d+)$/.exec(s?.code || '');
  for (const s of st.values()) {
    const me = !on.has(s.id) && code(s);
    if (me) seqs.forEach((_, n) => {
      for (const head of [true, false]) {
        const q = seqs[n], from = st.get(q.ids.at(head ? 0 : -1)), end = code(from), next = code(st.get(q.ids.at(head ? 1 : -2)));
        if (q.sys !== s.sys || !end || !next || end[1] !== me[1] || next[1] !== me[1] || +me[2] !== +end[2] + Math.sign(end[2] - next[2])) continue;
        const add = (a, v) => head ? [v, ...a] : [...a, v];
        seqs[n] = { sys: q.sys, line: q.line, ids: add(q.ids, s.id), run: add(q.run, Math.round(dist(from, s) / 550 * 60)), stop: add(q.stop, 25) };
      }
    });
  }
}

// 捷運資料沒換就沿用同一份路網，連同記在上面的走法和站牌索引。即時資料更新不用重建
const railData = D => SYS.flatMap(sys => ['metro-station', 'metro-s2s', 'metro-transfer'].map(q => D.get(q, { sys })));
// 車站代碼前面加上系統名稱，不同系統的 R10 才不會撞在一起。自己系統沒有這一站時，找同一區的其他系統
function stationId(st, sys, code) {
  if (st.has(sys + ':' + code)) return sys + ':' + code;
  for (const other of AREA.find(a => a.includes(sys)) || []) if (st.has(other + ':' + code)) return other + ':' + code;
  return sys + ':' + code;
}
export function network(D) {
  if (D.net?.v === D.v) return D.net;
  const data = railData(D);
  if (D.net && data.every((x, i) => x === D.net.data[i])) { D.net.v = D.v; return D.net }
  const st = new Map(), seqs = [], of = new Map(), x = new Map();
  for (const sys of SYS) {
    for (const s of D.get('metro-station', { sys }) || []) if (!st.has(sys + ':' + s.id)) st.set(sys + ':' + s.id, { ...s, id: sys + ':' + s.id, code: s.id, sys });
  }
  for (const sys of SYS) for (const q of D.get('metro-s2s', { sys }) || []) seqs.push({ ...q, sys, ids: q.ids.map(id => stationId(st, sys, id)) });
  extend(st, seqs);
  for (const q of seqs) for (const id of q.ids) of.set(id, [...(of.get(id) || []), q]);
  const link = (a, b, m) => { if (!x.has(a)) x.set(a, new Map()); if (!x.get(a).has(b)) x.get(a).set(b, m) };
  for (const sys of SYS) for (const t of D.get('metro-transfer', { sys }) || []) { const m = Math.max(1, t.m || 4), a = stationId(st, sys, t.a), b = stationId(st, sys, t.b); link(a, b, m); link(b, a, m) }
  const all = [...st.values()], nm = new Map(all.map(s => [s, bare(s.name)]));
  // 同名的站要夠近才算同一站，全台有不同城市的同名車站
  for (let i = 0; i < all.length; i++) for (let j = i+1; j < all.length; j++) {
    const a = all[i], b = all[j], dy = Math.abs(a.lat-b.lat);
    if (dy > .014 || dy >= .002 && nm.get(a)!==nm.get(b)) continue;
    if (dist(a,b) < (nm.get(a)===nm.get(b) ? 1500 : 150)) {
      link(a.id,b.id,5); link(b.id,a.id,5);
    }
  }
  return D.net = { v: D.v, data, st, seqs, of, x, all, line: (sys, id) => lineOf(D, sys, id), reach: new Map(), grid: null, stops: new WeakMap() };
}
const ride = (q, i, j) => { const [a, b] = i < j ? [i, j] : [j, i]; let s = 0; for (let k = a; k < b; k++) s += q.run[k] + (k > a ? q.stop[k] : 0); return Math.max(1, Math.round(s / 60)) };
const near = (all, p, max, n) => all.map(s => ({ ...s, w: walk(p, s) })).filter(s => s.w <= max).sort((a, b) => a.w - b.w).slice(0, n);

// 從一站出發，最多搭三段，回傳到每一站最快的走法。依起站記住，拿去用的地方不可改內容
function reach(N, start) {
  if (!N.reach.has(start)) N.reach.set(start, spread(N, start));
  return N.reach.get(start);
}
function spread(N, start) {
  const best = new Map([[start, { t: 0, legs: [], xw: 0 }]]);
  let front = [[start, best.get(start)]];
  for (let k = 0; k < 3; k++) {
    const got = new Map();
    for (const [id, L] of front) for (const q of N.of.get(id) || []) {
      const i = q.ids.indexOf(id), last = L.legs.at(-1);
      if (last?.q === q) continue;
      q.ids.forEach((y, j) => {
        if (j === i) return;
        const d = ride(q, i, j), t = L.t + 3 + d;
        if (t < Math.min(best.get(y)?.t ?? 1e9, got.get(y)?.t ?? 1e9)) got.set(y, { t, xw: 0, legs: [...L.legs, { q, sys: q.sys, line: q.line, x: id, y, d, xw: L.xw }] });
      });
    }
    front = [];
    for (const [id, L] of got) best.set(id, L);
    for (const [id, L] of got) {
      front.push([id, { ...L, xw: 1 }]);
      for (const [to, m] of N.x.get(id) || []) if (L.t + m < (best.get(to)?.t ?? 1e9)) { const n = { ...L, t: L.t + m, xw: m }; front.push([to, n]) }
    }
  }
  return best;
}
const metroLeg = (N, l) => ({ k: 'metro', nm: N.line(l.sys, l.line)[0], c: N.line(l.sys, l.line)[1], line: l.line, sys: l.sys, xid: l.x, yid: l.y, x: N.st.get(l.x)?.name || l.x, y: N.st.get(l.y)?.name || l.y, d: l.d, xw: l.xw });

function metroWays(D, A, B, max) {
  const N = network(D), out = [];
  if (!N.seqs.length) return out;
  const to = near(N.all, B, Math.max(max, 15), 4);
  for (const a of near(N.all, A, max, 4)) {
    const best = reach(N, a.id);
    for (const b of to) { const L = best.get(b.id); if (L?.legs.length) out.push({ w: a.w, e: b.w, est: a.w + L.t + b.w, legs: L.legs.map(l => metroLeg(N, l)) }) }
  }
  const seen = new Set();
  return out.sort((a, b) => a.est - b.est).filter(o => { const k = o.legs.map(l => l.sys + l.line).join(); return !seen.has(k) && seen.add(k) }).filter((o, i, a) => o.est < a[0].est + 30)
    .filter((o, i, a) => !a.slice(0, i).some(p => p.legs.length < o.legs.length && p.legs.every(l => o.legs.some(m => m.sys === l.sys && m.line === l.line)))); // 只搭其中幾條就更快到的，不用多繞
}

/* ---- 起點或終點附近有停的公車路線 ---- */
// 每個方向的路線裡，走得到的上車站和下車站。全市站牌很多，依起訖點和走路上限記起來，不重掃
function nearRoutes(D, A, B, max) {
  const key = [A.lat, A.lng, B.lat, B.lng, max].join();
  let hit = D.cand.get(key);
  if (hit) return hit;
  const end = Math.max(max, 12), reachLat = (end + 1) * 75 / 1.3 / 111195; // 緯度差超過這個一定走不到，不用細算
  const reachLng = reachLat / Math.max(.00001, Math.cos(Math.min(90, Math.max(Math.abs(A.lat), Math.abs(B.lat)) + reachLat)*rad));
  const close = (p, s, m) => { if (Math.abs(p.lat - s.lat) > reachLat || Math.abs(p.lng - s.lng)>reachLng) return null; const w = walk(p, s); return w <= m ? w : null };
  const inReach = (p,r)=>r.south===undefined ||
    p.lat+reachLat>=r.south && p.lat-reachLat<=r.north && p.lng+reachLng>=r.west && p.lng-reachLng<=r.east;
  const all = [];
  for (const city of busAreas(D)) for (const r of D.bus[city].routes) {
    const start = inReach(A,r), finish = inReach(B,r);
    if ((!start && !finish) || /^(測試路線|測試用路線|test route)$/i.test(r.name.trim())) continue;
    const on = [], off = [];
    for (let i=0; i<r.stops.length; i++) {
      const s=r.stops[i], a=start ? close(A,s,max) : null, b=finish ? close(B,s,end) : null;
      if (a!==null) on.push([i,a]);
      if (b!==null) off.push([i,b]);
    }
    if (on.length || off.length) all.push({ r, on, off });
  }
  if (D.cand.size >= 8) D.cand.clear();
  D.cand.set(key, hit = { all, direct: all.filter(({ on, off }) => on.length && off.length && on[0][0] < off.at(-1)[0]) });
  return hit;
}
// 直達公車：起點和終點附近都停，而且方向對
export const busCandidates = (D, A, B, max) => nearRoutes(D, A, B, max).direct;
// 這條路線各站的到站資料：公開檔和 TDX 的，哪個新用哪個
function stopRows(D, r) {
  const mine = new Map(), pre = PRE[r.city], open = pre && D.eta[r.city]?.rows;
  if (open) for (const s of r.stops) { const x = open.get(s.id); if (x) mine.set(s.id, x) }
  let ids = null;
  for (const [k, e] of D.m) if (k.startsWith('bus-eta?') && e.v) for (const x of e.v) {
    // 雙北的站牌代碼是公開檔的數字；其他地方直接用 StopUID，支線用 SubRouteUID 分。環狀線的方向 2 放在去程
    if (pre ? x.route !== pre + r.route || x.dir !== r.dir : x.route !== r.route || x.dir !== r.dir && !(x.dir === 2 && r.dir === 0) || x.sub && r.sub && x.sub !== r.sub) continue;
    ids ||= new Set(r.stops.map(s => s.id));
    const id = pre ? Number(String(x.uid).slice(pre.length)) : x.uid, o = mine.get(id);
    if (ids.has(id) && (!o || x.at > o.at || x.at === o.at && x.t != null && (o.t == null || x.t < o.t))) mine.set(id, { ...x, received:e.at });
  }
  return mine;
}
/* ---- 公車班表：沒有即時到站時用 ---- */
const BIT = { Monday: 1, Tuesday: 2, Wednesday: 4, Thursday: 8, Friday: 16, Saturday: 32, Sunday: 64, NationalHolidays: 128 };
function timesOf(D, r) {
  const runs = D.sched[r.city]?.runs, key = (r.sub ?? r.route) + '|';
  return runs?.[key + r.dir] || r.dir === 0 && runs?.[key + 2] || null;
}
const recent = (x, c) => !!x && !c.scheduled && timely(x.at, c.ms) && (x.received === undefined || timely(x.received, c.ms));
const usableRows = (rows, c) => !c ? rows : c.scheduled ? new Map() : new Map([...rows].filter(([, x]) => recent(x, c)));
function busIssue(D, r, me, c) {
  if (c.scheduled) return 'missing';
  if (me && !recent(me, c)) return 'stale';
  if (me) return '';
  const city = tdxCity(r.city), uid = (PRE[r.city] || '') + r.route;
  if (D.open[r.city]?.fails) return 'failed';
  if (PRE[r.city] && D.eta[r.city]) return timely(D.eta[r.city].at, c.ms) ? 'missing' : 'stale';
  for (const [k, row] of D.m) if (etaOf(k) === city) {
    const ids = new URLSearchParams(k.slice(8)).get('routes')?.split(',');
    if (ids?.includes(uid)) return row.bad > c.ms ? 'failed' : timely(row.at, c.ms) ? 'missing' : 'stale';
  }
  return 'unchecked';
}
const noArrivals = new Map(), travelOffsets = new WeakMap();
function serviceBit(D,run,c) {
  const bit = BIT[today(D,c)];
  // 未另行公告假日班次時按週日計算。
  return bit === 128 && !run.t?.some(x=>x[0]&128) && !run.f?.some(x=>x[0]&128) ? 64 : bit;
}
// 候選路線只需知道是否還有車，選定上車站後才建立完整班次清單。
function inService(D,r,i,c) {
  const run = timesOf(D,r);
  if (!run) return false;
  const bit = serviceBit(D,run,c), offset = along(D,r,noArrivals)[i];
  return !!(run.t?.some(([day,times])=>(day&bit) && times.some(t=>Math.round(t+offset)>=c.now))
    || run.f?.some(([day,,end,min,max])=>(day&bit) && max+min>0 && Math.round(end+offset)>=c.now));
}
// 這一站今天還沒過的班次。times 是有發車時間的，bands 是只有班距的時段。
function planned(D, r, i, c) {
  const run = timesOf(D, r);
  if (!run) return null;
  const bit = serviceBit(D,run,c), off = along(D,r,noArrivals)[i];
  const t = (run.t || []).filter(x => x[0] & bit).flatMap(x => x[1]), f = (run.f || []).filter(x => x[0] & bit);
  const times = [...new Set(t)].map(v => ({ t: Math.round(v + off), src: '時刻表', note: '時刻表' })).filter(x => x.t >= c.now).sort((a, b) => a.t - b.t);
  const bands = f.map(([, a, b, min, max]) => ({ a: Math.round(a + off), b: Math.round(b + off), m: (min + max) / 2 })).filter(x => x.b >= c.now && x.m > 0);
  return { times, bands, why: times.length || bands.length ? '後面的班次還不知道' : t.length || f.length ? '末班車開走了' : '今天沒有開' };
}

// 每一站離起站幾分鐘：相鄰兩站都有倒數、差值合理就用差值；否則用班表寫的分鐘數，再沒有就用距離估（每分鐘 230 公尺）
export function along(D, r, rows = stopRows(D, r)) {
  const run = timesOf(D, r), m = run?.m?.length === r.stops.length ? run.m : null;
  const cached = !rows.size && travelOffsets.get(r);
  if (cached && cached.run === run && cached.stops === r.stops) return cached.cum;
  const cum = [0];
  for (let i = 1; i < r.stops.length; i++) {
    const a = rows.get(r.stops[i - 1].id), b = rows.get(r.stops[i].id), guess = m && m[i] >= m[i - 1] ? m[i] - m[i - 1] : dist(r.stops[i - 1], r.stops[i]) / 230;
    const d = a?.st === 0 && b?.st === 0 && a.t != null && b.t != null && Math.abs(a.at - b.at) < 6e4 ? (b.t - a.t) / 6e4 : -1;
    cum.push(cum[i - 1] + (d >= 0 && d <= guess * 4 + 3 ? d : guess));
  }
  if (!rows.size) travelOffsets.set(r,{run,stops:r.stops,cum});
  return cum;
}
const busLeg = (r, i, j, cum) => ({ k: 'bus', nm: r.name, c: '#006d64', x: r.stops[i].name, y: r.stops[j].name, d: Math.max(1, Math.round(cum[j] - cum[i])), xw: 0, city: r.city, r, i, j });
// 同名路線只留一個。雙北兩市一起算；其他地方各縣市分開，不同縣市常有同名的路線
const busName = r => PRE[r.city] ? r.name : r.city + ' ' + r.name;
export function busWays(D, A, B, max, c) {
  const best = new Map(), better = (a, b) => a.gone - b.gone || a.est - b.est; // 末班開走或今天沒開的排後面
  for (const { r, on, off } of busCandidates(D, A, B, max)) {
    const rows = usableRows(stopRows(D, r), c), cum = along(D, r, rows), name = busName(r);
    for (const [i, w] of on) {
      const x = rows.get(r.stops[i].id), gone = c && !PRE[r.city] && !recent(x, c) ? +!inService(D,r,i,c) : x?.st >= 3 ? 1 : 0;
      for (const [j, e] of off) {
        if (j <= i) continue;
        const n = { gone, est: w + e + cum[j] - cum[i] + 4 }, o = best.get(name);
        if (!o || better(n, o) < -.01) best.set(name, { ...n, w, e, legs: [busLeg(r, i, j, cum)] });
      }
    }
  }
  return [...best.values()].sort(better);
}

/* ---- 公車轉捷運、捷運轉公車：一次公車加一段捷運走法 ---- */
const XWALK = 5, DOOR = 2, WAIT = 4; // 站牌到捷運站最多走 5 分鐘；另加 2 分鐘進出車站；公車先抓等 4 分鐘
// 這條路線每個站牌走得到的捷運站：[第幾站, 捷運站, 走幾分鐘]。捷運站先分格，每格記附近的站，站牌查自己那一格就好。
// 每條路線第一次用到才查，查過就跟著路網記住，換起訖點不用重來
const CELL = 250, cell = (y, x) => y * 1e5 + x; // 一格是 1/250 度，約 400 公尺，比最多走的 5 分鐘（約 320 公尺）寬
export function stationsBy(N, r) {
  let out = N.stops.get(r);
  if (out) return out;
  if (!N.grid) {
    N.grid = new Map();
    for (const s of N.all) for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) { const k = cell(Math.floor(s.lat * CELL) + dy, Math.floor(s.lng * CELL) + dx); if (!N.grid.has(k)) N.grid.set(k, []); N.grid.get(k).push(s) }
  }
  out = [];
  for (let n=0; n<r.stops.length; n++) {
    const p=r.stops[n], nearby=N.grid.get(cell(Math.floor(p.lat*CELL), Math.floor(p.lng*CELL)));
    if (!nearby) continue;
    for (const s of nearby) { const x = walk(p,s); if (x <= XWALK) out.push([n,s,x]) }
  }
  N.stops.set(r, out);
  return out;
}
// 只看站牌和路網，跟班次無關，所以和直達公車記在一起；捷運資料換了才重算。每種「公車＋捷運路線」只留最快的上下車站
export function mixCandidates(D, A, B, max) {
  const m = nearRoutes(D, A, B, max), N = network(D);
  if (m.net === N) return m.mix;
  m.net = N; m.mix = [];
  const end = Math.max(max, 15), best = new Map();
  if (!N.seqs.length) return m.mix;
  // 從起點或終點附近的車站，搭捷運到每一站最快的走法。路網兩個方向一樣，終點那邊反過來看就好
  const fastest = list => { const to = new Map(); for (const s of list) for (const [id, L] of reach(N, s.id)) { const est = s.w + L.t; if (L.legs.length && L.legs.length < 3 && !(to.get(id)?.est <= est)) to.set(id, { est, w: s.w, legs: L.legs }) } return to };
  const head = fastest(near(N.all, A, max, 4)), tail = fastest(near(N.all, B, end, 4));
  const turn = legs => [...legs].reverse().map((l, i, a) => ({ ...l, x: l.y, y: l.x, xw: i ? a[i - 1].xw : 0 }));
  for (const { r, on, off } of m.all) {
    if ((!on.length || !tail.size) && (!off.length || !head.size)) continue;
    const first = on[0]?.[0] ?? 1e9, final = off.at(-1)?.[0] ?? -1;
    let cum = null;
    for (const [n, s, x] of stationsBy(N, r)) {
      // last 是最後才搭公車：在第 n 站上車；否則在第 n 站下車轉捷運
      for (let pass=0; pass<2; pass++) {
        const last = pass===1, M = last ? n<final && head.get(s.id) : n>first && tail.get(s.id);
        if (!M) continue;
        const stops = last ? off : on;
        const foot = last ? walk(s, B) : walk(A, s), far = last ? end : max, key = [last, r.city, r.name, ...M.legs.map(l => l.sys + l.line)].join('|');
        cum ||= along(D,r,noArrivals);
        for (const [k, w] of stops) {
          const i = last ? n : k, j = last ? k : n, est = w + WAIT + cum[j] - cum[i] + x + DOOR;
          if (j <= i || foot <= far && foot <= est) continue; // 直接走過去還比較快，不用搭公車
          if (!(best.get(key)?.est <= est + M.est)) best.set(key, { last, r, i, j, w: last ? M.w : w, e: last ? w : M.w, xw: x + DOOR, est: est + M.est, legs: M.legs });
        }
      }
    }
  }
  const cap = Math.min(walk(A, B), ...metroWays(D, A, B, max).map(o => o.est)) + 10; // 比全程捷運或走路慢太多的，班次再好也追不上
  return m.mix = [...best.values()].filter(o => o.est <= cap).sort((a, b) => a.est - b.est).slice(0, 40).map(({ legs, ...o }) => ({ ...o, metro: (o.last ? legs : turn(legs)).map(l => metroLeg(N, l)) }));
}
// 接上現在的到站資料。上車那一站沒開、末班開走，或轉乘的公車還沒有車在跑，就不列
export function mixWays(D, A, B, max, c) {
  return mixCandidates(D, A, B, max).flatMap(({ last, r, i, j, w, e, xw, metro, est }) => {
    const rows = usableRows(stopRows(D, r), c), x = rows.get(r.stops[i].id), live = () => x.st <= 1 && (!last || x.t != null && c.ms - x.at <= 3e5);
    // 雙北照公開檔；公開檔掛掉、什麼都沒有時才看班表。其他地方沒有新的即時資料就看班表
    if (PRE[r.city]) {
      const backup = c.scheduled || D.open[r.city]?.fails >= 2 || (D.eta[r.city] && !timely(D.eta[r.city].at,c.ms));
      if (x ? !live() : !backup || !inService(D,r,i,c)) return [];
    }
    else if (recent(x, c) ? x.st > 1 || !live() && !inService(D,r,i,c) : !inService(D,r,i,c)) return [];
    const bus = busLeg(r, i, j, along(D, r, rows));
    return [{ w, e, est, legs: last ? [...metro, { ...bus, xw }] : [bus, { ...metro[0], xw }, ...metro.slice(1)] }];
  });
}

/* ---- 臺鐵：直達，或搭到有捷運的站再轉 ---- */
export function railPairs(D, A, B, max) {
  const T = D.get('tra-station') || [], N = network(D), a = near(T, A, max, 1)[0], b = near(T, B, Math.max(max, 15), 1)[0], out = [];
  if (!a) return out;
  if (b && b.id !== a.id) out.push({ a, b, w: a.w, e: b.w, more: [], est: a.w + b.w + dist(a, b) / 800 + 8 });
  const to = near(N.all, B, Math.max(max, 15), 2), ways = new Map();
  const straight = Math.min(1e9, ...metroWays(D, A, B, max).map(o => o.est));
  if (N.seqs.length && to.length) for (const h of T) {
    if (h.id === a.id || dist(h, A) > dist(A, B) * 1.3) continue;
    const m = N.all.find(s => Math.abs(s.lat - h.lat) < .004 && dist(s, h) < 380 && bare(s.name) === bare(h.name));
    if (!m) continue;
    if (!ways.has(m.id)) ways.set(m.id, reach(N, m.id));
    for (const t of to) { const L = ways.get(m.id).get(t.id); if (L?.legs.length === 1) out.push({ a, b: h, w: a.w, e: t.w, more: L.legs.map(l => ({ ...metroLeg(N, l), xw: 5 })), est: a.w + dist(a, h) / 800 + 13 + L.t + t.w }) }
  }
  const ok = out.sort((x, y) => x.est - y.est).filter(o => o.est < straight + 15);
  return ok.filter((o, i) => ok.findIndex(p => p.b.id === o.b.id) === i).slice(0, 2);
}
// 有臺鐵檔就直接算某天兩站之間的直達車，格式和 tra-od 一樣。沒有檔案或超出日期範圍回 null
export function odTrains(D, o, d, date) {
  const T = D.trains, day = T ? Math.round((Date.parse(date) - Date.parse(T.from)) / 864e5) : -1;
  if (!(day >= 0 && day < T?.n)) return null;
  const key = [o, d, date].join();
  let out = T.od.get(key);
  if (out) return out;
  if (!T.by) { T.by = new Map(); for (const t of T.trains) for (const s of t[3]) { if (!T.by.has(s[0])) T.by.set(s[0], []); T.by.get(s[0]).push(t) } }
  out = [];
  for (const [no, code, on, stops] of T.by.get(o) || []) {
    if (on[day] !== '1') continue;
    const i = stops.findIndex(s => s[0] === o), j = stops.findIndex((s, n) => n > i && s[0] === d), type = T.types?.[code] || '';
    if (j < 0 || NOSEAT.codes.includes(String(code)) || NOSEAT.names.test(type)) continue;
    let dep = stops[i][2] ?? stops[i][1], arr = stops[j][1] ?? stops[j][2];
    if (dep < 180) { dep += 1440; arr += 1440 }
    out.push({ no, type, code: String(code), dep, arr: arr < dep ? arr + 1440 : arr });
  }
  if (T.od.size >= 64) T.od.clear();
  T.od.set(key, out.sort((a, b) => a.dep - b.dep));
  return out;
}
// 只收當班車票（不能刷悠遊卡、用定期票）、不是一般載客，或認不得的車種（臺鐵公開時刻表的車種代碼和名稱）
const NOSEAT = { codes: ['1101', '1102', '1105', '1106', '1107', '110G', '110H', '110K', '110M'], names: /太魯閣|普悠瑪|3000|觀光|團體|郵輪|^車種/ };
const railWays = (D, A, B, max) => railPairs(D, A, B, max).map(o => ({ w: o.w, e: o.e, est: o.est, legs: [{ k: 'rail', nm: '臺鐵', c: '#4b5563', x: o.a.name, y: o.b.name, d: Math.max(2, Math.round(dist(o.a, o.b) / 800) + 2), xw: 0, o: o.a.id, to: o.b.id }, ...o.more] }));

/* ---- 按按鈕找到的走法，接上內建資料 ---- */
const depart = c => { const t = new Date(c.ms + 288e5 + 3e5 + 59999).toISOString().slice(0, 16) + ':00'; return t };
export const routeAsk = (A, B, c) => ({ o: A.lat.toFixed(4) + ',' + A.lng.toFixed(4), d: B.lat.toFixed(4) + ',' + B.lng.toFixed(4), t: depart(c) });
const samePair = (f, A, B) => dist(f.a, A) < 150 && dist(f.b, B) < 150;
export const foundFor = (list, A, B) => list.find(f => samePair(f, A, B));
export const remember = (list, e) => [e, ...list.filter(f => !samePair(f, e.a, e.b))].slice(0, 6);
// 有任何一段對不上內建資料或臺鐵車站，整個走法就不列（存很久的班次時間沒有意義）
export function foundWays(D, A, B) {
  const hit = foundFor(D.saved, A, B);
  if (!hit) return [];
  const N = network(D), names = new Map(), T = D.get('tra-station') || [];
  for (const s of N.all) names.set(bare(s.name), [...(names.get(bare(s.name)) || []), s.id]);
  const match = l => {
    if (l.k === 'metro') for (const x of names.get(bare(l.from.name)) || []) for (const y of names.get(bare(l.to.name)) || []) for (const q of N.of.get(x) || []) if (x !== y && q.ids.includes(y)) return metroLeg(N, { sys: q.sys, line: q.line, x, y, d: ride(q, q.ids.indexOf(x), q.ids.indexOf(y)), xw: l.xw });
    if (l.k === 'bus') for (const city of busAreas(D)) for (const b of D.bus[city].byName.get(l.nm) || []) {
      if (!l.from.lat || !l.to.lat) continue;
      const pick = p => b.stops.reduce((m, s, i) => { const d = dist(s, p) + (bare(s.name) === bare(p.name) ? 0 : 60); return d < m.d ? { d, i } : m }, { d: 250, i: -1 }).i, i = pick(l.from), j = pick(l.to);
      if (i >= 0 && j > i) return { ...busLeg(b, i, j, along(D, b)), xw: l.xw };
    }
    if (l.k === 'rail') {
      const o = T.find(s => bare(s.name) === bare(l.from.name)), to = T.find(s => bare(s.name) === bare(l.to.name));
      if (o && to && o.id !== to.id) return { k: 'rail', nm: '臺鐵', c: '#4b5563', x: o.name, y: to.name, d: l.d, xw: l.xw, o: o.id, to: to.id };
    }
    return null;
  };
  return hit.v.map(r => ({ w: r.w, e: r.e, est: 0, found: 1, legs: r.legs.map(match) })).filter(o => o.legs.every(Boolean));
}

/* ---- 班次 ---- */
// 這班車的終點在不在我要下車的那一站之後
function heads(N, l, dest, destName) {
  const id = stationId(N.st, l.sys, dest), ends = N.st.has(id) ? [id] : N.all.filter(s => bare(s.name) === bare(destName)).map(s => s.id);
  return ends.some(z => N.seqs.some(q => { const i = q.ids.indexOf(l.xid), j = q.ids.indexOf(l.yid), k = q.ids.indexOf(z); return i >= 0 && j >= 0 && k >= 0 && (i < j ? k >= j : k <= j) }));
}
// 不擅自替無時刻、無班距的路線補班。只在公告的營運區間內推算。
const headways = (D,sys,line,c) => (D.get('metro-frequency',{sys}) || [])
  .filter(f => f.line === line && runs(f.day,today(D,c)))
  .flatMap(f => f.heads.map(h => ({ a:Math.max(h.a,f.open??0), b:Math.min(h.b,f.shut??Infinity), m:h.m })))
  .filter(h=>h.m>0 && h.a<h.b && h.b>c.now);
export const ttAsk = (N, ids) => { const by = {}; for (const s of [...new Set(ids)].map(id => N.st.get(id)).filter(Boolean).sort((a, b) => a.code < b.code ? -1 : a.code > b.code ? 1 : 0)) (by[s.sys] ||= []).push(s.code); return Object.entries(by).map(([sys, a]) => ({ sys, ids: a.join() })) };
const BY = new WeakMap(); // 整份時刻表依車站分好，只分一次
function timetable(D, sys, id) {
  const all = D.get('metro-timetable', { sys });
  if (all) {
    let m = BY.get(all);
    if (!m) { BY.set(all, m = new Map()); for (const r of all) { if (!m.has(r.id)) m.set(r.id, []); m.get(r.id).push(r) } }
    return m.get(id) || [];
  }
  // 內建資料沒載到時，是依車站跟 TDX 要的
  for (const [k, r] of D.m) if (k.startsWith('metro-timetable?') && r.v) { const q = new URLSearchParams(k.split('?')[1]); if (q.get('sys') === sys && q.get('ids')?.split(',').includes(id)) return r.v.filter(x => x.id === id) }
  return null;
}

function metroTimes(D, l, c) {
  const N = network(D), { sys, code } = N.st.get(l.xid) || {}, response = !c.scheduled && D.row('metro-live', { sys });
  const live = response?.v, out = [];
  const stationRows = live && !live.dead ? live.rows.filter(r => r.id === code && r.st === 0 && Number.isFinite(r.min) && (sys === 'TRTC' ? r.min > 0 : r.min >= 0) && heads(N, l, r.dest, r.destName)) : [];
  for (const r of stationRows) if (timely(r.at, c.ms, 4) && timely(response.at, c.ms, 4)) {
    const exact = toMin(r.at, c) + r.min, t = Math.floor(exact);
    if (t >= c.now) out.push({ t, exact, src: '即時', updated: r.at, toward: r.destName });
  }
  const issue = response?.bad > c.ms ? 'failed' : live?.dead && live.rows.some(r => r.min === 0) ? 'zero' : stationRows.length && !out.length ? 'stale' : live && !out.length ? 'missing' : '';
  out.sort((a, b) => a.exact - b.exact);
  const last = out.at(-1)?.t ?? c.now - 1, kind = today(D, c), tt = (timetable(D, sys, code) || []).filter(r => runs(r.day, kind) && heads(N, l, r.dest, r.destName)).flatMap(r => r.times).sort((a, b) => a - b);
  for (const t of tt) if (t > last + (out.length ? 1 : 0)) out.push({ t, src: '時刻表' });
  const bands = tt.length ? [] : headways(D, sys, l.line, c);
  const any = bands.find(h=>c.now>=h.a && c.now<h.b)?.m;
  return { times: out.filter(x => x.t >= c.now), heads:bands, any, issue,
    state: tt.length ? 'closed' : issue || 'missing',
    why: tt.length ? '本營運日已收班' : '此時段沒有可確認的班次或班距，班次待確認' };
}
// 站牌只給最近一班。往上游看，預估時間突然變大的地方就是下一班車的位置，拿它推算後面幾班
export function busTimes(D, l, c) {
  const { r, i } = l, found = c.scheduled ? new Map() : stopRows(D, r);
  const rows = usableRows(found, c), id = r.stops[i].id, me = rows.get(id), out = [], open = !!PRE[r.city];
  const issue = busIssue(D, r, found.get(id), c);
  if (c.scheduled || !me && (!open || issue === 'stale' || D.open[r.city]?.fails >= 2)) {
    const p = planned(D, r, i, c);
    if (p) return { ...p, state: 'closed', issue: c.scheduled ? '' : issue };
  }
  if (!me) return { times: out, state: issue, issue, why: issue === 'stale' ? '到站資料已過期' : issue === 'failed' ? '到站資料暫時無法取得'
    : rows.size ? '本站尚無到站資料' : D.sched[r.city] ? '沒有這條路線的時刻表' : '尚未取得到站時間' };
  if (me.st === 3) return { times: out, state: 'closed', why: '末班車開走了' };
  if (me.st === 4) return { times: out, state: 'closed', why: '今天沒有開' };
  if (me.st === 2) return { times: out, state: 'skipped', why: '交管不停這一站' };
  const cum = along(D, r, rows), fresh = x => x?.t != null && recent(x, c);
  let eta = null;
  if (fresh(me)) {
    eta = toMin(me.t, c);
    out.push({ t: Math.floor(eta), exact:eta, src: me.st === 1 ? '時刻表' : '即時', updated: me.at });
  } else if (me.next) {
    const exact = toMin(me.next,c);
    out.push({t: Math.floor(exact),exact,src:'時刻表',updated:me.at});
  }
  for (let k = i - 1; k >= 0 && out.length < 4; k--) {
    const x = rows.get(r.stops[k].id);
    if (!fresh(x) || x.st > 1) continue;
    const t = toMin(x.t, c);
    if (eta === null || t > eta + 1) { const g = Math.round(t + cum[i] - cum[k]); if (!out.length || g > out.at(-1).t + 1) out.push({ t: g, src: '推算', updated: x.at }) }
    eta = t;
  }
  if (!open) { // 即時只有最近一班，趕不上的話後面接班表
    const p = planned(D, r, i, c), last = out.at(-1)?.t;
    if (p && !out.length) return p;
    if (p) return { times: [...out, ...p.times.filter(x => x.t > last + 3)].filter(x => x.t >= c.now), bands: p.bands.map(b => ({ ...b, a: Math.max(b.a, last + 4) })).filter(b => b.a <= b.b), why: p.why };
  }
  return { times: out.filter(x => x.t >= c.now), why: out.length ? '後面的班次還不知道' : me.st === 1 ? '還沒發車' : '還不知道下一班' };
}
function railTimes(D, l, c) {
  const T = odTrains(D, l.o, l.to, c.date) || D.get('tra-od', { o: l.o, d: l.to, date: c.date });
  const live = !c.scheduled && D.row('tra-live');
  const empty = live?.v && !Object.keys(live.v).length;
  const times = (T || []).map(t => {
    const value = live?.v?.[t.no], at = live?.updates && Object.hasOwn(live.updates,t.no) ? live.updates[t.no] : live?.at;
    const date = live?.trainDates?.get(String(t.no));
    const fresh = value != null && (!date || date===c.date) && timely(at, c.ms) && timely(live.at, c.ms);
    const delay = fresh ? value : 0;
    return { trainId: JSON.stringify([c.date,String(t.no),t.dep]), scheduledAt:t.dep,
      t: t.dep + delay, d: t.arr - t.dep, src: fresh ? '即時' : '時刻表',
      receivedOnly: fresh && live.receivedOnly?.has(String(t.no)), updated: fresh ? at : undefined, issue: live?.bad > c.ms ? 'failed' : !fresh && value != null ? 'stale' : live?.v && value == null ? 'missing' : '',
      delay: fresh ? delay : undefined, note: t.type + t.no + (delay ? '，誤點 ' + delay + ' 分' : fresh ? '，準點' : '') };
  }).filter(t => t.t >= c.now).sort((a, b) => a.t - b.t);
  const issue = live?.bad > c.ms ? 'failed' : empty ? 'missing' : live?.v && !timely(live.at,c.ms) ? 'stale' : '';
  return { times, issue, state: !T ? 'missing' : T.length ? 'closed' : 'no-direct',
    why: !T ? '此日期沒有可用的臺鐵時刻表' : T.length ? '本營運日已收班' : '沒有直達的班次' };
}
const deps = (D, l, c) => l.line ? metroTimes(D, l, c) : l.r ? busTimes(D, l, c) : l.o ? railTimes(D, l, c) : { times: [] };
// 上車那一站接下來三班，不管趕不趕得上。every 是只知道班距時，大約幾分鐘一班
function upcoming(L, c) {
  const b = L.bands?.[0], times = [];
  for (const t of L.times) {
    if (!times.length || t.t > times.at(-1).t) times.push(t);
    if (times.length===3) break;
  }
  if (!times.length && b?.a > c.now) times.push({ t: b.a, src: '時刻表' });
  return { times, every: b ? Math.round(b.m) : times.length ? null : L.any || null };
}
// 顯示以分為單位，能否趕上仍按完整時間判斷，轉乘也沿用前段未取整的時間。
const moment = x => x.exact ?? x.t;
const reachable = (x,ready) => Math.round(moment(x)*60000) >= Math.round(ready*60000);
function board(L, ready) {
  let hit = L.times.find(x => reachable(x,ready));
  // 只寫班距的時段：時段內抓班距的一半，還沒開始就等第一班
  for (const b of L.bands || []) if (ready <= b.b) {
    const t = ready < b.a ? b.a : Math.ceil(ready) + Math.ceil(b.m / 2);
    if (t <= b.b && (!hit || t < hit.t)) hit = { t, src: '時刻表', note: ready < b.a ? '時刻表' : '班距推算', wait: ready < b.a ? 0 : 1 };
  }
  if (hit) return { ...hit, issue: hit.issue || L.issue, first: L.times[0] };
  if (L.heads) {
    const band = L.heads.find(h=>ready>=h.a && ready<h.b);
    const t = band && Math.ceil(ready) + Math.ceil(band.m/2);
    if (band && t<=band.b) return { t, src:'推算', wait:1, first:L.times[0], issue:L.issue };
  }
  if (L.bands?.length) return { issue:L.issue, why:'班距推算已超過營運時段，末班時間待確認', state:'missing' };
  return { issue:L.issue, why: L.why || '沒有可確認的班次', state: L.state || 'missing' };
}

const KIND = { metro: '捷運', bus: '公車', rail: '臺鐵' }, SURE = { metro: 3, rail: 2, bus: 1 };
export const stopKey = (from, l) => from + '|' + l.k + '|' + l.x;
// at 是指定從幾點那班車開始算；沒給就找走得到的第一班
export function time(D, o, S, from, c, at, departures = leg=>deps(D,leg,c)) {
  const key = JSON.stringify(o.legs.map(l=>[l.city || l.sys || l.k,l.r?.route ?? l.line ?? l.k,l.r?.dir,l.nm,l.xid || l.o || l.r?.stops[l.i]?.id || l.x,l.yid || l.to || l.r?.stops[l.j]?.id || l.y]));
  const wk = stopKey(from, o.legs[0]), w = S.walk[wk] ?? o.w, ready = at ?? (c.min ?? c.now) + w + S.buf;
  const base = { ...o, key, wk, w, kind: KIND[o.legs[0].k], kinds: o.legs.map(l => KIND[l.k]), nm: o.legs.map(l => l.nm).join('轉') };
  base.pinKey = JSON.stringify(o.legs.map(l => [l.city || l.sys || l.k, l.r?.route || l.line || l.k, l.nm, l.x, l.y]));
  base.pinned = S.pin.includes(base.pinKey);
  let t = ready, precise = ready, p = null; const legs = [];
  for (const [i, l] of o.legs.entries()) {
    const from = i ? precise + l.xw : precise, q = board(departures(l),from);
    if (q.t == null) return { ...base, why: q.why, state: i ? 'connection' : q.state, incomplete: i > 0,
      board:p?.t, live:p?.src, legs: [...legs, { ...l, issue:q.issue }, ...o.legs.slice(i+1)] };
    const go = q.t;
    if (!i) p = q;
    legs.push({ ...l, d: q.d ?? l.d, at: go, tr: i ? go - t : 0, note: q.note, src: q.src,
      trainId:q.trainId, scheduledAt:q.scheduledAt, delay:q.delay, receivedOnly:q.receivedOnly, updated: q.updated, toward: q.toward, issue: q.issue });
    precise = moment(q) + (q.d ?? l.d);
    t = go + (q.d ?? l.d);
  }
  const busy = legs.filter(l => l.k === 'bus').reduce((s, l) => s + l.d, 0);
  return { ...base, legs, board: p.t, live: p.src, wait: p.wait, next: p.first?.t ?? p.t, off: t, ride: t - p.t, arr: t + o.e, leave: p.t - w - S.buf, pm: busy ? Math.max(2, Math.round(busy * .13)) : 0, sure: Math.min(...legs.map(l => SURE[l.k])) };
}

// 公車和捷運互轉。同一條公車只留最早到的；比最早到的晚超過 20 分鐘就不列
function mixed(D, S, A, B, c, give, first = Infinity) {
  const all = mixWays(D, A, B, S.max, c).map(give).filter(o => (o.arr <= first + 20 || o.incomplete && first === Infinity) && o.w <= S.max).sort((a, b) => (a.arr ?? Infinity) - (b.arr ?? Infinity));
  const known = all.filter(o => o.legs.every(l => l.src)), used = new Set(); // 不承諾尚未確認的接駁時間
  return (known.length || first < Infinity ? known : all).filter(o => { const n = o.legs.findIndex(l => l.k === 'bus'), k = +!n + busName(o.legs[n].r); return !used.has(k) && used.add(k) });
}

const catOf = legs => legs.length > 1 && legs.some(l => l.k === 'bus') ? 'mix' : legs.some(l => l.k === 'rail') ? 'rail' : legs[0].k;
// 完整清單預設按抵達時間排序，仍可檢視即將到站但可能趕不上的班次。
export function plan(D, S, A, B, from, c, { trains, inspect, limit=4 }={}) {
  const all = [...metroWays(D, A, B, S.max), ...busWays(D, A, B, S.max, c), ...railWays(D, A, B, S.max), ...foundWays(D, A, B)];
  const seen = new Set(), rows = [], order = (a, b) => (a.arr ?? Infinity) - (b.arr ?? Infinity) || b.sure - a.sure;
  const once = o => { const k = o.legs.length === 1 && o.legs[0].k === 'bus' ? 'bus' + busName(o.legs[0].r) : o.legs.map(l => (l.city || l.sys || l.k) + '|' + l.nm + bare(l.x) + bare(l.y)).join(); return !seen.has(k) && seen.add(k) };
  // 僅限本次出發時間和這批資料。不同公車接同一段捷運時不再反覆查表。
  const cache = new Map();
  const departures = l => {
    const k = l.line ? [l.sys,l.line,l.xid,l.yid].join('|') : l;
    if (!cache.has(k)) cache.set(k,deps(D,l,c));
    return cache.get(k);
  };
  const give = o => {
    const l = o.legs[0], table = departures(l);
    let r = time(D, o, S, from, c, undefined,departures);
    const ready = (c.min ?? c.now) + r.w + S.buf;
    const pick = trains?.get(r.key);
    let shown = table;
    if (l.k==='rail' && (pick || inspect===r.key)) {
      // 以營運日、車次、原訂時間識別，不隨誤點後的排序改變。只固定首段，逐段重算接駁。
      const available = table.times.filter(x=>reachable(x,ready));
      const take = train => time(D,o,S,from,c,undefined,leg=>leg===l ? {times:[train],issue:table.issue} : departures(leg));
      const index = available.findIndex(x=>x.trainId===pick);
      if (index>=0) {
        r = take(available[index]);
        r.picked = pick;
        shown = {times:available.slice(index)};
      } else if (pick) r.expired = true;
      if (inspect===r.key) {
        const n = Math.max(limit,index+2);
        r.trains = available.slice(0,n).map(x=>{
          const trip = x.trainId===r.legs[0].trainId ? r : take(x);
          return {...x, arr:trip.arr, current:x.trainId===r.legs[0].trainId};
        });
        r.moreTrains = available.length - r.trains.length;
      }
    }
    const { times, every } = upcoming(shown,c);
    const options = times.map(x => {
      const catchable = reachable(x,ready);
      return { ...x, catchable, arr: catchable && o.legs.length === 1 ? Math.round(x.t + (x.d ?? l.d) + o.e) : null };
    });
    // 倒數保留給使用者參考，不能以趕不上的班次計算抵達或淘汰其他轉乘方案。
    const missed = r.arr == null && options.length > 0 && !options.some(x => x.catchable) && !r.incomplete;
    return { ...r, ...(missed ? { state: 'missed', why: '可能趕不上，後班時間未知' } : {}),
      times: options, every, soon: times[0]?.t ?? r.board ?? 1e9, cat: catOf(o.legs) };
  };
  for (const o of all) if (once(o)) rows.push(give(o));
  const foot = walk(A, B);
  if (foot <= Math.max(20, S.max)) rows.push({ key: 'walk', kind: '走路', kinds: [], nm: '走路', legs: [], w: foot, e: 0, arr: c.now + foot, leave: c.now, times: [], soon: 1e9, cat: 'walk', sure: 4, pm: 0, pinned: S.pin.includes('走路走路') });
  const on = { 捷運: S.om, 公車: S.ob, 臺鐵: S.ot }, use = rows.filter(o => o.kinds.every(k => on[k]));
  const far = use.filter(o => o.legs.length && o.w > S.max), rest = use.filter(o => !far.includes(o));
  const show = o => o.arr != null || o.state === 'missed' || o.incomplete || o.trains;
  const ok = rest.filter(show).sort(order), none = rest.filter(o => !show(o)), off = rows.length - use.length;
  if (S.om && S.ob) { const more = mixed(D, S, A, B, c, give, ok[0]?.arr).filter(once); rows.push(...more); ok.push(...more); ok.sort(order) }
  return { all: rows, ok, far, none, off };
}

// 這一段車在地圖上經過的點：公車照站牌連、捷運照車站連、臺鐵只有頭尾兩站
export function shape(D, l) {
  if (l.r) return l.r.stops.slice(l.i, l.j + 1);
  if (l.o) { const T = D.get('tra-station') || []; return [l.o, l.to].map(id => T.find(s => s.id === id)).filter(Boolean) }
  if (!l.line) return [];
  const N = network(D); let best = null;
  for (const q of N.of.get(l.xid) || []) if (q.line === l.line) q.ids.forEach((x, i) => { if (x === l.xid) q.ids.forEach((y, j) => { if (y === l.yid && !(best?.length <= Math.abs(i - j) + 1)) best = i < j ? q.ids.slice(i, j + 1) : q.ids.slice(j, i + 1).reverse() }) });
  return (best || [l.xid, l.yid]).map(id => N.st.get(id)).filter(Boolean);
}

/* ---- 依地區載入：起點或終點 2 公里內有資料的檔案才載 ---- */
const NEAR = 2000, KINDS = ['bus', 'sched', 'metro', 'tra'];
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const inBox = ([s, w, n, e], p, m = NEAR) => dist(p, { lat: clamp(p.lat, s, n), lng: clamp(p.lng, w, e) }) <= m;
export function wantPacks(D, points, scheduled = false, ms = Date.now()) {
  return (D.index || []).filter(k => KINDS.includes(k.kind) && !D.loaded.has(k.f) && k.box && points.some(p => p && inBox(k.box, p))
    && (k.kind !== 'sched' || scheduled || !PRE[k.id] || D.open[k.id]?.fails >= 2 || D.eta[k.id] && !timely(D.eta[k.id].at,ms)));
}

/* ---- 有直達或轉乘路線（或查過的走法要搭公車）的城市，才抓公開檔 ---- */
export function busCities(D, S, A, B) {
  if (!S.ob || !A || !B) return [];
  const has = new Set([...busCandidates(D, A, B, S.max), ...S.om ? mixCandidates(D, A, B, S.max) : []].map(x => x.r.city).concat(...foundWays(D, A, B).flatMap(o => o.legs).filter(l => l.r).map(l => l.city)));
  return CITY.filter(c => has.has(c)); // 只有雙北有公開檔
}

/* ---- 還缺什麼要跟 TDX 拿的資料，依重要程度排 ---- */
const HOUR = 36e5, TTL = { 'metro-live': 5e4, 'bus-eta': 5e4, 'tra-live': 9e4, 'tra-od': 20 * HOUR, 'metro-timetable': 72 * HOUR };
const DEAD = 18e5, SHARE = 25e3; // 倒數整份是 0 就半小時後再看；即時的有 n 種時，每種至少隔 n × 25 秒，合起來每分鐘不到 2.5 次
export const LASTS = q => !['metro-live', 'bus-eta', 'tra-live', 'route'].includes(q);
// 路線清單一變就是另一份，所以抓多久了、要不要先等，都看整個城市的
function cityRow(D, city) {
  let o;
  for (const [k, r] of D.m) if (etaOf(k) === city) o = { v: o?.v || r.v, got: Math.max(o?.got || 0, r.got || 0), bad: Math.max(o?.bad || 0, r.bad || 0) };
  return o;
}
export function needs(D, S, A, B, c) {
  if (c.scheduled) return [];
  const out = [], live = [], feeds = [];
  const want = (q, p, pr, r = D.row(q, p), ttl = r?.v?.dead ? DEAD : TTL[q] || 168 * HOUR) => { if (r?.bad > c.ms || r?.keep) return; if (!r?.v || c.ms - r.got > ttl) (LASTS(q) ? out : live).push({ q, p, pr: r?.v ? pr + (LASTS(q) ? 20 : 4) : pr }) }; // 已經有舊資料的，讓還沒拿到的先抓
  if (S.om || S.ot) { want('metro-station', { sys: 'TRTC' }, 2); want('metro-s2s', { sys: 'TRTC' }, 2); want('metro-transfer', { sys: 'TRTC' }, 8); for (const q of ['metro-station', 'metro-s2s', 'metro-transfer']) want(q, { sys: 'NTMC' }, 12) }
  else want('metro-station', { sys: 'TRTC' }, 14);
  if (!A || !B) return out.filter(n => n.q === 'metro-station').sort((a, b) => a.pr - b.pr);
  const N = network(D), found = foundWays(D, A, B).flatMap(o => o.legs);
  if (S.om || S.ot) {
    const legs = [...(S.om ? metroWays(D, A, B, S.max) : []), ...(S.ot ? railWays(D, A, B, S.max) : [])].flatMap(o => o.legs).concat(found).filter(l => l.line);
    for (const sys of new Set(legs.map(l => N.st.get(l.xid).sys))) if (D.meta[sys]?.live !== false) feeds.push(['metro-live', { sys }, 3]);
    const at = l => N.st.get(l.xid), no = legs.filter(l => !timetable(D, at(l).sys, at(l).code)).map(l => l.xid);
    for (const p of ttAsk(N, no)) want('metro-timetable', p, 7);
    for (const l of legs) { const { sys: s, code } = at(l), t = timetable(D, s, code); if (t && !t.length) want('metro-frequency', { sys: s }, 10) }
  }
  if (S.ob) { // 網站固定使用雙北公車公開檔，其餘地區才問 TDX。舊版離線模擬仍可測雙北備援。
    const far = busAreas(D).filter(city => !PRE[city]);
    const from = S.publicBusOnly ? far : [...CITY.filter(city => D.open[city]?.fails >= 2), ...far];
    const legs = from.length ? [...busWays(D, A, B, S.max, c).flatMap(o => o.legs), ...found, ...far.length && S.om ? mixCandidates(D, A, B, S.max) : []].filter(l => l.r) : [];
    for (const city of new Set(from.map(tdxCity))) {
      const ids = [...new Set(legs.filter(l => tdxCity(l.r.city) === city).map(l => (PRE[city] || '') + l.r.route))];
      const requested = S.priority?.[city];
      if (requested && ids.includes(requested)) ids.unshift(...ids.splice(ids.indexOf(requested), 1));
      const r = ids.slice(0, 24).sort();
      if (r.length) feeds.push(['bus-eta', { city, routes: r.join() }, 5, cityRow(D, city)]);
    }
  }
  if (S.ot) {
    want('tra-station', {}, 8);
    const pairs = new Map([...railPairs(D, A, B, S.max).map(o => [o.a.id, o.b.id]), ...found.filter(l => l.o).map(l => [l.o, l.to])].map(x => [x.join(), x]));
    for (const [o, d] of pairs.values()) if (!odTrains(D, o, d, c.date)) want('tra-od', { o, d, date: c.date }, 9);
    if (pairs.size) feeds.push(['tra-live', {}, 9]);
  }
  const rows = feeds.map(([q, p, , r = D.row(q, p)]) => r), n = rows.filter(r => !r?.v?.dead).length;
  feeds.forEach(([q, p, pr], i) => want(q, p, pr, rows[i], rows[i]?.v?.dead ? DEAD : Math.max(TTL[q], n * SHARE)));
  return [...out, ...live].sort((a, b) => a.pr - b.pr);
}
