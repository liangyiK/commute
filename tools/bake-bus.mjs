// 打包縣市公車和公路客運的站牌、班表到 public/data/。格式見 docs/全台分工.md。
// 用法：node tools/bake-bus.mjs（全部）
//       node tools/bake-bus.mjs Kaohsiung PingtungCounty InterCity（只做其中幾個）
//       --max-points=0.5  這一輪最多用幾點，預設 1
//       --raw             TDX 原始回應存進 tools/raw/，下次直接用，不再扣點（檔案很大，不要提交）
// 臺北、新北的站牌沿用現有的 bus-Taipei.json、bus-NewTaipei.json，只補班表。
//
// 格式沒寫到的地方，這裡這樣決定（還沒用真實資料驗過）：
// - 凌晨三點前發車的算前一天的班次，和網站的 clock() 一致。
// - 只有部分中途站有時間時，中間按距離分配，最後一個有時間的站之後按每分鐘 230 公尺估。
// - 第一站沒有時間的班次（中途發車）不收；只開 SpecialDays 的也不收。
// - 整條路線的班表都沒標國定假日時，照星期日的。
// - 班表條數比舊檔少三成以上，和站牌一樣不覆蓋。
// - 一點的流量以 150,000,000 位元組算；下一次回應至少預留 10 MB。單次回應比預留大時仍可能超過上限。
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { tdx, used, hasKey } from './tdx.mjs';

// [代碼, 三碼簡稱, 縣市政府大約位置]。三碼用來看公路客運起站在哪個縣市，認不得時改用位置找最近的
const CITIES = [
  ['Taipei', 'TPE', 25.04, 121.56], ['NewTaipei', 'NWT', 25.01, 121.46], ['Taoyuan', 'TAO', 24.99, 121.30], ['Taichung', 'TXG', 24.16, 120.65],
  ['Tainan', 'TNN', 22.99, 120.19], ['Kaohsiung', 'KHH', 22.62, 120.31], ['Keelung', 'KEE', 25.13, 121.74], ['Hsinchu', 'HSZ', 24.81, 120.97],
  ['HsinchuCounty', 'HSQ', 24.83, 121.01], ['MiaoliCounty', 'MIA', 24.56, 120.82], ['ChanghuaCounty', 'CHA', 24.08, 120.54], ['NantouCounty', 'NAN', 23.90, 120.69],
  ['YunlinCounty', 'YUN', 23.70, 120.53], ['ChiayiCounty', 'CYQ', 23.46, 120.29], ['Chiayi', 'CYI', 23.48, 120.45], ['PingtungCounty', 'PIF', 22.68, 120.49],
  ['YilanCounty', 'ILA', 24.73, 121.76], ['HualienCounty', 'HUA', 23.99, 121.60], ['TaitungCounty', 'TTT', 22.76, 121.14], ['KinmenCounty', 'KIN', 24.44, 118.32],
  ['PenghuCounty', 'PEN', 23.57, 119.58], ['LienchiangCounty', 'LIE', 26.16, 119.95],
];
export const ALL = [...CITIES.map(c => c[0]), 'InterCity'];
const OPEN = ['Taipei', 'NewTaipei']; // 站牌走免金鑰公開檔的城市
// 順序：常用的先做，其餘從最久沒更新的開始（還沒做過的最前面），流量不夠時下一輪會接著做，不會每次停在同一個縣市
const FIRST = ['Kaohsiung', 'PingtungCounty', 'InterCity'];
const ORDER = [...FIRST, 'Taipei', 'NewTaipei', 'Taoyuan', 'Taichung', 'Tainan', ...CITIES.map(c => c[0]).slice(6).filter(c => !FIRST.includes(c))];
export async function inOrder(want, read, since = Infinity) {
  const at = new Map(), rank = c => FIRST.includes(c) ? -1 : at.get(c);
  for (const c of want) at.set(c, (await read(`sched-${c === 'InterCity' ? 'InterCity-Kaohsiung' : c}.json`))?.at || 0);
  return ORDER.filter(c => want.includes(c) && at.get(c) < since).sort((a, b) => rank(a) - rank(b));
}

const E5 = 1e5, CALLS = 1500, MB150 = 150e6; // 1 點 = 1,500 次，或 150 MB
const RESERVE = 10e6, INTER = 80e6; // 下一次回應多大事先不知道，至少留這麼多。公路客運的班表 2026 年 12 月約 78 MB
const FRESH = 20 * 864e5; // 沒指定縣市時，20 天內更新過的不重抓，一個月分幾次跑才補得齊
export const points = u => u.calls / CALLS + u.bytes / MB150;

const SELECT = {
  stops: 'RouteUID,RouteName,SubRouteUID,SubRouteName,Direction,Stops',
  sched: 'RouteUID,SubRouteUID,Direction,Timetables,Frequencys',
  open: 'RouteID,Direction,Timetables,Frequencys', // 雙北的鍵用 RouteID
};
export const pathOf = (what, city) => `/api/basic/v2/Bus/${what}/${city === 'InterCity' ? 'InterCity' : 'City/' + city}`;

const zh = n => String(typeof n === 'string' ? n : n?.Zh_tw ?? '').trim();
const dirNo = d => d === 1 ? 1 : d === 0 || d === 2 ? 0 : null; // 環狀線（2）放去程
const meters = (a, b) => { const k = Math.cos((a[0] + b[0]) / 2 / E5 * Math.PI / 180); return Math.hypot(a[0] - b[0], (a[1] - b[1]) * k) / E5 * 111195 };

/* ---- 站牌 ---- */
// StopOfRoute 的回應 → Map(SubRouteUID → { uid, name, sub, subName, dirs: [[站], [站]] })，每站是 { id, name, pos: [緯, 經], seq, county }
export function readStops(rows) {
  const subs = new Map();
  for (const r of rows) {
    const dir = dirNo(r.Direction), uid = r.RouteUID, sub = r.SubRouteUID || uid;
    if (dir === null || !uid) continue;
    const stops = [...(r.Stops || [])].sort((a, b) => a.StopSequence - b.StopSequence).map(s => {
      const lat = Number(s.StopPosition?.PositionLat), lng = Number(s.StopPosition?.PositionLon);
      return s.StopUID && lat > 21 && lat < 27 && lng > 117 && lng < 123 ? { id: s.StopUID, name: zh(s.StopName), pos: [Math.round(lat * E5), Math.round(lng * E5)], seq: s.StopSequence, county: s.LocationCityCode } : null;
    }).filter(Boolean);
    if (!stops.length) continue;
    const name = zh(r.RouteName) || uid, subName = zh(r.SubRouteName);
    let o = subs.get(sub);
    if (!o) subs.set(sub, o = { uid, name, sub, subName: subName === name ? '' : subName, dirs: [[], []] });
    if (stops.length > o.dirs[dir].length) o.dirs[dir] = stops;
  }
  return subs;
}

const boxOf = list => {
  if (!list.length) return [0, 0, 0, 0];
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [y, x] of list) { b[0] = Math.min(b[0], y); b[1] = Math.min(b[1], x); b[2] = Math.max(b[2], y); b[3] = Math.max(b[3], x) }
  return b.map(v => v / E5);
};

export function packBus(subs, city, at) {
  const names = [], seen = new Map(), all = [];
  const no = n => { if (!seen.has(n)) { seen.set(n, names.length); names.push(n) } return seen.get(n) };
  const routes = [...subs].map(o => [o.uid, o.name, o.sub, o.subName, ...o.dirs.map(list => list.map(s => { all.push(s.pos); return [s.id, no(s.name), ...s.pos] }))]);
  return { v: 2, at, city, box: boxOf(all), names, routes };
}
export const countStops = p => p.routes.reduce((n, r) => n + r.at(-1).length + r.at(-2).length, 0); // 新舊格式的最後兩格都是去程和返程

// 公路客運：整條路線（RouteUID）依起站所在縣市分組
export function countyOf(stop) {
  const hit = CITIES.find(c => c[1] === stop.county || c[0] === stop.county);
  if (hit) return { city: hit[0], guess: false };
  const p = [stop.pos[0], stop.pos[1]];
  return { city: CITIES.reduce((m, c) => { const d = meters(p, [c[2] * E5, c[3] * E5]); return d < m.d ? { d, c: c[0] } : m }, { d: Infinity }).c, guess: true };
}
export function splitInterCity(subs) {
  const where = new Map(), groups = new Map();
  let guessed = 0;
  // 同一條路線的支線固定看代碼最小的那一條，每次打包才會分到同一個檔
  for (const o of [...subs.values()].sort((a, b) => a.sub < b.sub ? -1 : 1)) {
    if (!where.has(o.uid)) { const w = countyOf((o.dirs[0].length ? o.dirs[0] : o.dirs[1])[0]); guessed += w.guess; where.set(o.uid, w.city) }
    const city = where.get(o.uid);
    if (!groups.has(city)) groups.set(city, []);
    groups.get(city).push(o);
  }
  return { groups, guessed };
}

/* ---- 班表 ---- */
const clockMin = t => { const m = /^(\d\d?):(\d\d)/.exec(t || ''); return m ? m[1] * 60 + +m[2] : null };
const BITS = [['Monday', 1], ['Tuesday', 2], ['Wednesday', 4], ['Thursday', 8], ['Friday', 16], ['Saturday', 32], ['Sunday', 64], ['NationalHolidays', 128]];
export function weekMask(day, special) {
  if (!day) return special?.length ? 0 : 255; // 只開特定日期的不收；完全沒寫的當每天
  return BITS.reduce((w, [k, bit]) => +day[k] ? w | bit : w, 0);
}

// 把時刻表的一班車對到站牌順序上。回傳 [[第幾站, 分鐘], …]，時間過午夜繼續加
function placeTrip(trip, stops) {
  const out = [];
  let from = 0, prev = null;
  for (const s of [...(trip.StopTimes || [])].sort((a, b) => a.StopSequence - b.StopSequence)) {
    let t = clockMin(prev === null ? s.DepartureTime || s.ArrivalTime : s.ArrivalTime || s.DepartureTime);
    if (t === null) continue;
    let i = -1;
    if (stops) { // 環狀線頭尾是同一個站牌，所以先對站序，再往後找
      i = stops.findIndex((x, k) => k >= from && x.id === s.StopUID && x.seq === s.StopSequence);
      if (i < 0) i = stops.findIndex((x, k) => k >= from && x.id === s.StopUID);
      if (i < 0 && !s.StopUID) i = stops.findIndex((x, k) => k >= from && x.seq === s.StopSequence);
    } else if (s.StopSequence === 1) i = 0;
    if (i < 0) { if (stops || out.length) continue; i = Infinity } // 沒有站牌可對時，只認第一站
    if (prev !== null) { while (t < prev - 720) t += 1440; if (t < prev) continue }
    out.push([i, t]); prev = t; from = i + 1;
  }
  return out;
}

const median = a => { a.sort((x, y) => x - y); const n = a.length >> 1; return a.length % 2 ? a[n] : (a[n - 1] + a[n]) / 2 };
// 從第一站到每一站的分鐘數。有寫時間的站取各班的中位數；沒寫的站夾在中間就按距離分配，後面的按每分鐘 230 公尺估
function minutes(seen, stops) {
  if (!seen.some((a, i) => i && a.length && median(a) > 0)) return null;
  const known = seen.map((a, i) => i === 0 ? 0 : a.length ? median(a) : null), far = [0];
  for (let i = 1; i < stops.length; i++) far.push(far[i - 1] + meters(stops[i - 1].pos, stops[i].pos));
  const out = [0];
  for (let i = 1, a = 0; i < stops.length; i++) {
    let v = known[i];
    if (v === null) {
      const b = known.findIndex((x, k) => k > i && x !== null);
      v = b < 0 ? known[a] + (far[i] - far[a]) / 230 : known[a] + (known[b] - known[a]) * (far[b] > far[a] ? (far[i] - far[a]) / (far[b] - far[a]) : (i - a) / (b - a));
    } else a = i;
    out.push(Math.max(out[i - 1], Math.round(v)));
  }
  return out;
}

// Schedule 的回應 → { runs, stats }。stopsOf(row, dir) 回傳 { key, stops }，對不到就回傳 null
export function packRuns(rows, stopsOf) {
  const acc = new Map(), stats = { unmatched: 0, partial: 0, unknownDir: 0 };
  for (const r of rows) {
    const dir = dirNo(r.Direction);
    if (dir === null) { stats.unknownDir++; continue }
    const hit = stopsOf(r, dir);
    if (!hit) { stats.unmatched++; continue }
    let o = acc.get(hit.key);
    if (!o) acc.set(hit.key, o = { t: new Map(), f: new Map(), seen: null, stops: hit.stops });
    for (const trip of r.Timetables || []) {
      const w = weekMask(trip.ServiceDay, trip.SpecialDays), at = placeTrip(trip, hit.stops);
      if (!w || !at.length) continue;
      if (at[0][0] !== 0) { stats.partial++; continue } // 第一站沒有時間（中途發車），推不出從第一站發車的時間
      const first = at[0][1], t = first < 180 ? first + 1440 : first; // 和網站一樣：凌晨三點前算前一天的班次
      o.t.set(t, (o.t.get(t) || 0) | w);
      if (hit.stops && at.length > 1) {
        o.seen ||= hit.stops.map(() => []);
        for (const [i, v] of at) if (v - first < 1440) o.seen[i].push(v - first);
      }
    }
    for (const f of r.Frequencys || []) {
      const w = weekMask(f.ServiceDay, f.SpecialDays);
      let a = clockMin(f.StartTime), b = clockMin(f.EndTime);
      const lo = f.MinHeadwayMins || f.MaxHeadwayMins, hi = f.MaxHeadwayMins || f.MinHeadwayMins;
      if (!w || a === null || b === null || !(lo > 0)) continue;
      if (a < 180 && b <= 180 && a < b) { a += 1440; b += 1440 } else if (b <= a) b += 1440;
      const k = [a, b, lo, hi].join();
      o.f.set(k, (o.f.get(k) || 0) | w);
    }
  }
  const runs = {};
  for (const [key, o] of [...acc].sort((a, b) => a[0] < b[0] ? -1 : 1)) {
    // 整條路線都沒寫國定假日時，多半是沒填，照星期日的
    const fill = [...o.t.values(), ...o.f.values()].some(w => w & 128) ? w => w : w => w & 64 ? w | 128 : w;
    const run = {}, group = new Map();
    for (const [t, w] of [...o.t].sort((a, b) => a[0] - b[0])) { const k = fill(w); if (!group.has(k)) group.set(k, []); group.get(k).push(t) }
    if (group.size) run.t = [...group];
    if (o.f.size) run.f = [...o.f].map(([k, w]) => [fill(w), ...k.split(',').map(Number)]).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    if (!run.t && !run.f) continue;
    const m = o.seen && minutes(o.seen, o.stops);
    if (m) run.m = m;
    runs[key] = run;
  }
  return { runs, stats };
}

// 縣市和公路客運：用 SubRouteUID 對站牌。代碼對不上、但整條路線只有一條支線時，就當成它
export function bySub(subs) {
  const only = new Map();
  for (const o of subs.values()) only.set(o.uid, only.has(o.uid) ? null : o);
  return (r, dir) => {
    const o = subs.get(r.SubRouteUID) || only.get(r.RouteUID);
    return o ? { key: `${o.sub}|${dir}`, stops: o.dirs[dir].length ? o.dirs[dir] : null } : null;
  };
}
// 雙北：用 RouteID 對公開檔的路線代碼，站牌代碼是 TDX 的 StopUID 去掉前三碼
export function byOpen(packed) {
  const pre = CITIES.find(c => c[0] === packed.city)[1];
  const routes = new Map(packed.routes.map(([id, , ...dirs]) => [String(id), dirs.map(list => list.map(([sid, , lat, lng], i) => ({ id: pre + sid, pos: [lat, lng], seq: i + 1 })))]));
  return (r, dir) => {
    if (r.RouteID == null) return null;
    const stops = routes.get(String(r.RouteID))?.[dir];
    return { key: `${r.RouteID}|${dir}`, stops: stops?.length ? stops : null };
  };
}

/* ---- 整個流程 ---- */
class OverBudget extends Error {}
const root = new URL('../', import.meta.url);
const disk = {
  async read(name) { try { return JSON.parse(await readFile(new URL('public/data/' + name, root), 'utf8')) } catch (e) { if (e.code === 'ENOENT') return null; throw e } },
  async write(name, text) { const to = new URL('public/data/' + name, root), tmp = new URL(`public/data/${name}.tmp`, root); await mkdir(new URL('public/data/', root), { recursive: true }); await writeFile(tmp, text); await rename(tmp, to) },
};
// 有存過的原始回應就用存的
export const cached = (get, dir = new URL('tools/raw/', root)) => async (path, query) => {
  const file = new URL(`bus-raw.${path.split('/Bus/')[1].replaceAll('/', '.')}.json`, dir);
  try { return JSON.parse(await readFile(file, 'utf8')) } catch (e) { if (e.code !== 'ENOENT') throw e }
  const rows = await get(path, query);
  await writeFile(file, JSON.stringify(rows));
  return rows;
};

export async function bake({ want = ALL, max = 1, fresh = 0, get = tdx, usage = used, io = disk, log = console.log, now = Date.now } = {}) {
  const start = { ...usage }, done = [], failed = [], left = [];
  const biggest = { city: RESERVE, inter: INTER }; // 分開記，不然抓完公路客運就以為每個縣市都那麼大
  let stopped = false;
  const spent = () => ({ calls: usage.calls - start.calls, bytes: usage.bytes - start.bytes });
  const fetchRows = async (path, select) => {
    const s = spent(), kind = path.endsWith('/InterCity') ? 'inter' : 'city', reserve = biggest[kind];
    if (points({ calls: s.calls + 1, bytes: s.bytes + reserve }) > max) throw new OverBudget();
    const before = usage.bytes, rows = await get(path, { $select: select });
    biggest[kind] = Math.max(biggest[kind], usage.bytes - before);
    if (!Array.isArray(rows)) throw new Error(`${path} 回傳的不是陣列`);
    return rows;
  };

  // 寫檔。回傳 false 代表新資料明顯少很多，舊檔留著
  const save = async (name, data, size, label) => {
    const old = await io.read(name), n = size(data), m = old ? size(old) : 0;
    if (old && n < m * 0.7) { failed.push(`${name}：${label}從 ${m} 掉到 ${n}，少超過三成，沒有覆蓋`); return false }
    const text = JSON.stringify(data);
    await io.write(name, text);
    log(`  寫好 ${name}，${n} ${label}，${Math.round(Buffer.byteLength(text) / 1024)} KB，壓縮後 ${Math.round(gzipSync(text).length / 1024)} KB`);
    done.push(name);
    return true;
  };
  const countRuns = p => Object.keys(p.runs).length;
  const note = s => { const t = [s.unmatched && `${s.unmatched} 筆對不到路線`, s.partial && `${s.partial} 班中途發車沒收`, s.unknownDir && `${s.unknownDir} 筆方向不明`].filter(Boolean).join('，'); if (t) log('  班表略過：' + t) };
  const saveSched = async (city, box, rows, stopsOf) => {
    const { runs, stats } = packRuns(rows, stopsOf);
    note(stats);
    await save(`sched-${city}.json`, { v: 2, at: now(), city, box, runs }, countRuns, '條班表');
  };

  async function openCity(city) {
    const packed = await io.read(`bus-${city}.json`);
    if (!packed) throw new Error(`沒有 bus-${city}.json，請先執行 node tools/bake.mjs --bus`);
    const rows = await fetchRows(pathOf('Schedule', city), SELECT.open);
    const stopsOf = byOpen(packed), ids = new Set(packed.routes.map(r => String(r[0])));
    const have = rows.filter(r => ids.has(String(r.RouteID))).length;
    if (!rows.length) throw new Error('班表是空的');
    if (have < rows.length / 2) throw new Error(`${rows.length} 筆班表只有 ${have} 筆對得到站牌檔的路線代碼，不正常，沒有寫檔`);
    const all = packed.routes.flatMap(r => [...r[2], ...r[3]].map(s => [s[2], s[3]]));
    await saveSched(city, boxOf(all), rows, stopsOf);
  }
  async function county(city) {
    const subs = readStops(await fetchRows(pathOf('StopOfRoute', city), SELECT.stops));
    const inter = city === 'InterCity';
    if (!subs.size) {
      if (inter) throw new Error('公路客運沒有任何站牌，不正常');
      if (await io.read(`bus-${city}.json`)) throw new Error('TDX 回傳的站牌是空的，舊檔保留');
      return log('  TDX 沒有站牌資料，跳過');
    }
    let groups = new Map([[city, [...subs.values()]]]);
    if (inter) {
      const split = splitInterCity(subs);
      groups = new Map([...split.groups].map(([c, v]) => ['InterCity-' + c, v]));
      if (split.guessed) log(`  ${split.guessed} 條路線的起站沒有認得的縣市代碼，用位置判斷`);
    }
    const ok = [];
    for (const [id, list] of groups) {
      const p = packBus(list, id, now());
      if (await save(`bus-${id}.json`, p, countStops, '個站牌')) ok.push([id, list, p.box]);
    }
    // 站牌寫好了才做班表，兩邊的站序才會一致。班表抓不到時，站牌照樣保留
    const rows = await fetchRows(pathOf('Schedule', city), SELECT.sched);
    const stopsOf = bySub(subs), fileOf = new Map(), perFile = new Map(ok.map(([id]) => [id, []]));
    for (const [id, list] of groups) for (const o of list) fileOf.set(o.sub, id);
    let lost = 0;
    for (const r of rows) {
      const hit = stopsOf(r, 0), sub = hit?.key.slice(0, -2);
      if (!hit) lost++; else perFile.get(fileOf.get(sub))?.push(r);
    }
    if (lost) log(`  班表略過：${lost} 筆對不到路線`);
    for (const [id, list, box] of ok) await saveSched(id, box, perFile.get(id), bySub(new Map(list.map(o => [o.sub, o]))));
  }

  const queue = await inOrder(want, io.read, fresh ? now() - fresh : Infinity);
  for (const city of queue) {
    if (stopped) { left.push(city); continue }
    const before = spent();
    log(city);
    try { await (OPEN.includes(city) ? openCity : county)(city) }
    catch (e) {
      if (e instanceof OverBudget) { stopped = true; left.push(city) }
      else { failed.push(`${city}：${e.message}`); log('  失敗：' + e.message) }
    }
    const s = spent();
    log(`  ${s.calls - before.calls} 次，${((s.bytes - before.bytes) / 1e6).toFixed(2)} MB；累計 ${points(s).toFixed(3)} 點`);
  }
  const total = spent();
  log(`這一輪共 ${total.calls} 次，${(total.bytes / 1e6).toFixed(2)} MB，約 ${points(total).toFixed(3)} 點`);
  if (stopped) log(`快到上限 ${max} 點，先停下。還沒做完的：node tools/bake-bus.mjs ${left.join(' ')}`);
  else if (points(total) > max) log(`注意：這一輪超過上限 ${max} 點`);
  for (const f of failed) log('失敗：' + f);
  return { done, failed, left, stopped, ...total, points: points(total) };
}

export function readArgs(argv) {
  const o = { want: [], max: 1, raw: false };
  for (const a of argv) {
    if (a === '--raw') o.raw = true;
    else if (a.startsWith('--max-points=')) { o.max = Number(a.slice(13)); if (!(o.max > 0)) throw new Error('--max-points 要是大於 0 的數字') }
    else if (ALL.includes(a)) o.want.push(a);
    else throw new Error(`看不懂的參數：${a}。可以用的代碼：${ALL.join(' ')}`);
  }
  if (!o.want.length) o.want = ALL;
  return o;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const { want, max, raw } = readArgs(process.argv.slice(2));
    if (!raw && !hasKey()) throw new Error('沒有 TDX 金鑰，請先設定環境變數 TDX_ID 和 TDX_SECRET');
    const r = await bake({ want, max, fresh: want === ALL ? FRESH : 0, get: raw ? cached(tdx) : tdx });
    if (r.failed.length || r.stopped) process.exitCode = 1;
  } catch (e) { console.error('失敗：' + e.message); process.exitCode = 1 }
}
