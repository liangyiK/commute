// 打包捷運和輕軌：每個系統一個 public/data/metro-{系統}.json，格式見 docs/全台分工.md。
// 用法：node tools/bake-metro.mjs（九個系統）、node tools/bake-metro.mjs KRTC TMRT（只做這幾個）
//       加上 --fresh 會不看 tools/raw，全部重新向 TDX 要（每月更新時用得到）
// tools/raw 有原始回應就用原始回應，沒有才向 TDX 要（要金鑰）。抓回來的原始回應不存檔。
// 沒有金鑰、原始檔又不齊的系統會跳過，舊檔不動。
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PARSE, dist } from '../public/js/core.js';
import { tdx, used, hasKey } from './tdx.mjs';

export const SYSTEMS = ['TRTC', 'NTMC', 'KRTC', 'KLRT', 'TYMC', 'TMRT', 'NTDLRT', 'NTALRT', 'TRTCMG']; // NTRT 是淡海加安坑輕軌的合併版，一起收會重複
// 各端點支援哪些系統（TDX 官方定義，2026-12-25）。路網轉乘沒有列出來，每個系統都問，沒有就留空
const HAS = {
  s2s: ['TRTC', 'KRTC', 'TYMC', 'KLRT', 'TMRT', 'NTMC'],
  timetable: ['TRTC', 'KRTC', 'TYMC', 'KLRT', 'NTDLRT', 'NTALRT', 'NTMC', 'NTRT'],
  frequency: ['TRTC', 'TYMC', 'TMRT', 'NTMC', 'KRTC'],
};
const LIVE = HAS.timetable; // 有 LiveBoard 的系統和有時刻表的相同
const API = { station: 'Station', s2s: 'S2STravelTime', transfer: 'LineTransfer', frequency: 'Frequency', timetable: 'StationTimeTable', stationofroute: 'StationOfRoute' };
// 只拿用得到的欄位，省流量。欄位名稱各系統萬一不同，TDX 會回 400，那時改拿全部
const SELECT = {
  station: 'StationID,StationName,StationPosition',
  s2s: 'LineID,RouteID,TrainType,TravelTimes',
  transfer: 'FromStationID,FromLineID,FromLineName,ToStationID,TransferTime',
  frequency: 'LineID,RouteID,TrainType,ServiceDay,OperationTime,Headways',
  timetable: 'LineID,StationID,DestinationStaionID,DestinationStationName,ServiceDay,Timetables',
  stationofroute: 'LineID,RouteID,Stations',
};

/* ---- 路線名稱和顏色 ---- */
// 查不到官方色碼的一律用中性色（和 core.js 找不到路線時一樣），不猜。
// TRTC、NTMC：名稱和 TDX LineTransfer 回應裡的路線名稱一致；顏色沿用 public/js/core.js 現在用的
//   （為了白字看得清楚，比官方標準色深，沒有逐一對過官方色碼）。
// KRTC 紅、橘線：維基百科「Template:高雄捷運顏色」，該頁寫明取自高雄捷運公司官網的色碼。
// TYMC：維基百科「Template:桃園捷運顏色」，該頁寫明機場線取自桃園捷運公司指定的色票。
//   以上兩項只看到搜尋結果的摘要，沒有打開官網核對。
// 其他：名稱是通稱，官方色碼查不到。
export const NEUTRAL = '#51666f';
const LINES = {
  TRTC: { BL: ['板南線', '#0067ae'], R: ['淡水信義線', '#c8102e'], G: ['松山新店線', '#00704a'], O: ['中和新蘆線', '#a85f00'], BR: ['文湖線', '#8a5a16'] },
  NTMC: { Y: ['環狀線', '#7a6200'], LB: ['三鶯線', '#2f7fa8'] },
  KRTC: { R: ['紅線', '#e20b65'], O: ['橘線', '#faa73f'] },
  TYMC: { A: ['機場線', '#8246af'] },
};
const SOLE = { KLRT: '環狀輕軌', TYMC: '機場線', TMRT: '綠線', NTDLRT: '淡海輕軌', NTALRT: '安坑輕軌', TRTCMG: '貓空纜車' }; // 只有一條線的系統

// 估站間時間用的速度（公尺／分鐘，直線距離）。捷運和 core.js 的 extend() 一樣用 550，輕軌和纜車比較慢
const SPEED = { KLRT: 300, NTDLRT: 330, NTALRT: 330, TRTCMG: 300 };
const seconds = (sys, a, b) => Math.max(20, Math.round(dist(a, b) / (SPEED[sys] || 550) * 60)); // 不到 15 會被 PARSE 當成分鐘
const DWELL = 25;

const rows = (raw, k) => Array.isArray(raw) ? raw : raw?.[k] || [];
// 機場捷運的直達車只停幾站，網站分不出哪班是直達車，會把它當成每站都停。所以只留普通車（TrainType 2 是直達車）
const local = a => a.filter(x => x.TrainType !== 2);
const commuter = {
  s2s: raw => local(rows(raw, 'S2STravelTimes')),
  frequency: raw => local(rows(raw, 'Frequencies')),
  timetable: raw => local(rows(raw, 'StationTimeTables')).map(r => ({ ...r, Timetables: local(r.Timetables || []) })).filter(r => r.Timetables.length),
};

/* ---- 缺站 ---- */
const code = id => /^([A-Z]+)(\d+)$/.exec(id || '');
const uncovered = (stations, seqs) => { const on = new Set(seqs.flatMap(q => q.ids)); return stations.filter(s => !on.has(s.id)) };
// 有位置卻不在任何路段裡、代碼剛好接在某段頭尾外側的車站（和 core.js 的 extend() 同一條規則）接上去，回傳新的路段
function extendEnds(sys, stations, seqs) {
  const st = new Map(stations.map(s => [s.id, s])), out = [...seqs];
  for (const s of uncovered(stations, seqs)) {
    const me = code(s.id);
    if (me) out.forEach((q, n) => {
      for (const head of [true, false]) {
        q = out[n];
        const end = code(q.ids.at(head ? 0 : -1)), next = code(q.ids.at(head ? 1 : -2)), from = st.get(end?.[0]);
        if (!from || !next || end[1] !== me[1] || next[1] !== me[1] || +me[2] !== +end[2] + Math.sign(end[2] - next[2])) continue;
        const add = (a, v) => head ? [v, ...a] : [...a, v];
        out[n] = { line: q.line, ids: add(q.ids, s.id), run: add(q.run, seconds(sys, from, s)), stop: add(q.stop, DWELL) };
      }
    });
  }
  return out;
}

// 用站序和距離估站間時間。做成 TDX 站間時間的樣子，交給同一個 PARSE
export function estimate(sys, stations, routes) {
  const st = new Map(stations.map(s => [s.id, s]));
  const raw = rows(routes, 'StationOfRoutes').map(r => {
    const ids = [...rows(r.Stations)].sort((a, b) => a.Sequence - b.Sequence).map(s => s.StationID).filter(id => st.has(id)); // 沒有座標的站跳過
    return { LineID: r.LineID, TravelTimes: ids.slice(1).map((to, i) => ({ Sequence: i + 1, FromStationID: ids[i], ToStationID: to, RunTime: seconds(sys, st.get(ids[i]), st.get(to)), StopTime: DWELL })) };
  });
  return PARSE['metro-s2s'](raw);
}

// 站序裡漏掉的中間站：代碼剛好夾在相鄰兩站之間就插進去
function insertGaps(sys, stations, seqs) {
  const st = new Map(stations.map(s => [s.id, s]));
  const missing = new Map(uncovered(stations, seqs).filter(s => code(s.id)).map(s => [s.id.replace(/\d+$/, '') + '|' + Number(code(s.id)[2]), s.id]));
  return seqs.map(q => {
    const out = { line: q.line, ids: [q.ids[0]], run: [], stop: [] };
    q.run.forEach((run, i) => {
      const a = code(q.ids[i]), b = code(q.ids[i + 1]), mid = [];
      if (a && b && a[1] === b[1]) for (let n = +a[2] + Math.sign(b[2] - a[2]); n !== +b[2]; n += Math.sign(b[2] - a[2])) { const id = missing.get(a[1] + '|' + n); if (!id) { mid.length = 0; break } mid.push(id) }
      let from = q.ids[i];
      for (const id of [...mid, q.ids[i + 1]]) { out.ids.push(id); out.run.push(mid.length ? seconds(sys, st.get(from), st.get(id)) : run); out.stop.push(q.stop[i]); from = id }
    });
    return out;
  });
}

// 有站間時間、但有些站接不上：只從站序裡取缺的那一小段（前後各帶一個已知的站），免得估的時間蓋過實際的
function patches(stations, seqs, estimated) {
  const gone = new Set(uncovered(stations, extendEnds('', stations, seqs)).map(s => s.id)), out = [], seen = new Set();
  for (const q of estimated) {
    const at = q.ids.map((id, i) => gone.has(id) && !seen.has(id) ? i : -1).filter(i => i >= 0);
    if (!at.length) continue;
    const a = Math.max(0, at[0] - 1), b = Math.min(q.ids.length - 1, at.at(-1) + 1);
    out.push({ line: q.line, ids: q.ids.slice(a, b + 1), run: q.run.slice(a, b), stop: q.stop.slice(a, b) });
    for (const id of q.ids.slice(a, b + 1)) seen.add(id);
  }
  return out;
}

// 高雄輕軌、機場捷運的站間時間列的是任兩站，不是只有相鄰站。相鄰關係改用官方站序，時間用 TDX 給的，沒給的才用估的
// 只停部分車站的路線（直達車）不收，不然會被當成每站都停
export function fromPairs(seqs, order) {
  const time = new Map(), sets = order.map(q => new Set(q.ids));
  for (const q of seqs) q.run.forEach((run, i) => { for (const k of [q.ids[i] + '|' + q.ids[i + 1], q.ids[i + 1] + '|' + q.ids[i]]) if (!(time.get(k)?.run <= run)) time.set(k, { run, stop: q.stop[i] }) });
  return order.filter((q, i) => !order.some((p, j) => p.line === q.line && sets[j].size > sets[i].size && q.ids.every(id => sets[j].has(id))))
    .map(q => { const at = q.run.map((_, i) => time.get(q.ids[i] + '|' + q.ids[i + 1])); return { line: q.line, ids: q.ids, run: q.run.map((r, i) => at[i]?.run ?? r), stop: q.stop.map((v, i) => at[i]?.stop ?? v) } });
}

// 這些系統的站間時間不準（2026 年 12 月：高雄橘線多了一半、輕軌 C1 到 C2 寫 87 分鐘）或只是用距離估的，但時刻表是準的。
// 改用同一班車在相鄰兩站的時間差。班次太密（間隔不到車程的兩倍）認不出同一班車，所以北捷不適用
const RETIME = ['KRTC', 'KLRT', 'TYMC', 'NTDLRT', 'NTALRT'];
export function retime(sys, stations, seqs, timetable) {
  const st = new Map(stations.map(s => [s.id, s])), at = new Map(), median = a => [...a].sort((x, y) => x - y)[a.length >> 1];
  for (const t of timetable) { const k = [t.line, t.dest, JSON.stringify(t.day)].join('|'); if (!at.has(t.id)) at.set(t.id, new Map()); at.get(t.id).set(k, [...new Set([...(at.get(t.id).get(k) || []), ...t.times])].sort((x, y) => x - y)) }
  const gaps = (a, b, toward) => { // toward(終點) 說明往那個終點的車是不是從 a 開到 b
    const out = [];
    for (const [k, A] of at.get(a) || []) {
      const B = at.get(b)?.get(k), d = [];
      if (!B || A.length < 5 || !toward(k.split('|')[1])) continue;
      for (const x of A) { const y = B.find(y => y > x); if (y) d.push(y - x) }
      if (d.length < 5) continue;
      const m = median(d); // 前後相差超過 1 分鐘的多半配到別班車
      if (median(A.slice(1).map((x, i) => x - A[i])) >= m * 2) out.push(...d.filter(x => Math.abs(x - m) <= 1));
    }
    return out;
  };
  return seqs.map(q => {
    const ring = q.ids[0] === q.ids.at(-1), pos = d => q.ids.indexOf(d); // 環狀線兩個方向都看，靠班距篩掉配錯的；其他的終點不在這段就分不出方向，不用
    const run = [...q.run], stop = q.stop.map(v => Math.min(v || DWELL, 40));
    q.run.forEach((old, i) => {
      const [a, b] = [q.ids[i], q.ids[i + 1]], guess = seconds(sys, st.get(a), st.get(b)), fine = v => v >= guess * .25 && v <= guess * 2.5 + 60;
      const d = [...gaps(a, b, x => ring || pos(x) > i), ...gaps(b, a, x => ring || pos(x) >= 0 && pos(x) <= i)], mean = d.length ? Math.round(d.reduce((x, y) => x + y, 0) / d.length * 60) : 0;
      run[i] = mean && fine(mean) ? Math.max(20, mean - stop[i]) : fine(old) ? old : guess;
    });
    return { line: q.line, ids: q.ids, run, stop };
  });
}

// 環狀線：網站用陣列裡的前後位置算車程，跨過接縫會繞遠路。多放一份從半圈處起頭的路段
function loops(sys, stations, seqs) {
  const st = new Map(stations.map(s => [s.id, s]));
  return seqs.flatMap(q => {
    const a = st.get(q.ids[0]), z = st.get(q.ids.at(-1));
    // 高雄環狀輕軌已經成圓。資料沒寫最後接回第一站的那一段時補上
    if (sys === 'KLRT' && a && z && a !== z && new Set(q.ids).size >= stations.length * .9 && dist(a, z) < 1500) q = { line: q.line, ids: [...q.ids, a.id], run: [...q.run, seconds(sys, z, a)], stop: [...q.stop, DWELL] };
    const n = q.ids.length - 1;
    if (n < 3 || q.ids[0] !== q.ids[n]) return [q];
    const h = n >> 1, turn = x => [...x.slice(h), ...x.slice(0, h)];
    return [q, { line: q.line, ids: [...turn(q.ids.slice(0, n)), q.ids[h]], run: turn(q.run), stop: turn(q.stop) }];
  });
}

/* ---- 打包一個系統 ---- */
// read(kind) 回傳原始回應；拿不到（沒有原始檔也沒有金鑰）回傳 null。回傳 { pack, notes }，缺資料回傳 { skip }
export async function bakeSystem(sys, read, now = Date.now()) {
  const notes = [], lack = [];
  const get = async (kind, q = 'metro-' + kind) => {
    const raw = await read(kind);
    if (raw === null) { lack.push(kind); return [] }
    return PARSE[q](sys === 'TYMC' && commuter[kind] ? commuter[kind](raw) : raw, {});
  };
  const stationRaw = await read('station');
  if (stationRaw === null) return { skip: '沒有車站資料' };
  const station = PARSE['metro-station'](stationRaw);
  if (!station.length) return { skip: 'TDX 沒有回任何車站' };
  let s2s = HAS.s2s.includes(sys) ? await get('s2s') : [];
  const transferRaw = await read('transfer');
  if (transferRaw === null) lack.push('transfer');
  const transfer = transferRaw === null ? [] : PARSE['metro-transfer'](transferRaw);
  const frequency = HAS.frequency.includes(sys) ? await get('frequency') : [];
  const timetable = HAS.timetable.includes(sys) ? await get('timetable') : [];
  if (lack.length) return { skip: '缺 ' + lack.join('、') };

  if (s2s.length > station.length) {
    const routes = await read('stationofroute');
    s2s = fromPairs(s2s, routes === null ? [] : estimate(sys, station, routes));
    if (!s2s.length) throw new Error('站間時間列的是任兩站，又沒有站序可以對照');
    notes.push('站間時間原本是任兩站的，已用站序挑出相鄰站');
  }
  if (!s2s.length || uncovered(station, extendEnds(sys, station, s2s)).length) {
    const routes = await read('stationofroute'), estimated = routes === null ? [] : estimate(sys, station, routes);
    if (!s2s.length) {
      if (!estimated.length) return { skip: '沒有站間時間，也沒有站序可以估' };
      s2s = extendEnds(sys, station, insertGaps(sys, station, estimated));
      notes.push('站間時間是用站序和距離估的');
    } else {
      const more = patches(station, s2s, estimated);
      if (more.length) { s2s = [...s2s, ...more]; notes.push(`${more.length} 段缺站用站序和距離估`) }
    }
    const left = uncovered(station, extendEnds(sys, station, s2s));
    if (left.length) notes.push('這些站不在任何路段裡：' + left.map(s => s.id).join('、'));
  }
  s2s = loops(sys, station, s2s);
  if (RETIME.includes(sys) && timetable.length) { s2s = retime(sys, station, s2s, timetable); notes.push('站間時間用時刻表推算') }
  if (s2s.length > station.length) throw new Error(`路段（${s2s.length}）比車站（${station.length}）還多，不正常`);

  const named = new Map(rows(transferRaw, 'LineTransfers').map(r => [r.FromLineID, r.FromLineName?.Zh_tw]));
  const lines = {};
  for (const id of [...new Set([...s2s, ...timetable].map(x => x.line))].filter(Boolean))
    lines[id] = LINES[sys]?.[id] || [SOLE[sys] || named.get(id) || id + '線', NEUTRAL];
  const range = k => { const a = station.map(s => s[k]); return [Math.min(...a), Math.max(...a)] };
  const [s, n] = range('lat'), [w, e] = range('lng');
  const v = { station, s2s, transfer, frequency, timetable };
  return { pack: { at: now, sys, box: [s, w, n, e], lines, live: LIVE.includes(sys), items: Object.entries(v).map(([k, v]) => ({ q: 'metro-' + k, v })) }, notes };
}

// 新資料明顯比舊檔少就不覆蓋
export function worse(pack, old) {
  for (const { q, v } of old?.items || []) {
    const n = pack.items.find(i => i.q === q)?.v.length || 0;
    if (v.length && !n) return `${q} 變成空的`;
    if (q === 'metro-station' && n < v.length * .7) return `車站從 ${v.length} 站變成 ${n} 站`;
  }
  return null;
}

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const json = async file => { try { return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')) } catch (e) { if (e.code === 'ENOENT') return null; throw e } };

export async function run(args = [], { rawDir = join(ROOT, 'tools/raw'), outDir = join(ROOT, 'public/data'), env = process.env, ask = tdx, log = console.log, now = Date.now() } = {}) {
  const fresh = args.includes('--fresh'), want = args.filter(a => a !== '--fresh'), wrong = want.filter(a => !SYSTEMS.includes(a));
  if (wrong.length) throw new Error(`不認得 ${wrong.join('、')}。可以用的：${SYSTEMS.join(' ')}`);
  const done = [], skipped = [], failed = [];
  await mkdir(outDir, { recursive: true });
  for (const sys of want.length ? want : SYSTEMS) {
    const before = { ...used };
    const read = async kind => {
      const raw = fresh ? null : await json(join(rawDir, `metro-${kind}.${sys}.json`));
      if (raw !== null) return raw;
      if (!hasKey(env)) return null;
      const path = `/api/basic/v2/Rail/Metro/${API[kind]}/${sys}`;
      try {
        try { return await ask(path, { $select: SELECT[kind] }) } catch (e) { if (!/代碼 400/.test(e.message)) throw e; return await ask(path) }
      } catch (e) {
        if ((kind === 'transfer' || kind === 'stationofroute') && /代碼 (400|404)/.test(e.message)) return []; // 這個系統沒有這項資料
        throw e;
      }
    };
    try {
      const { pack, notes, skip } = await bakeSystem(sys, read, now);
      if (skip) { skipped.push(sys); log(`${sys}：跳過，${skip}${hasKey(env) ? '' : '（沒有 TDX 金鑰）'}`); continue }
      const file = join(outDir, `metro-${sys}.json`), bad = worse(pack, await json(file));
      if (bad) throw new Error(`${bad}，沒有覆蓋舊檔`);
      const text = JSON.stringify(pack);
      await writeFile(file + '.tmp', text); await rename(file + '.tmp', file);
      done.push(sys);
      log(`${sys}：寫好，${pack.items[0].v.length} 站、${pack.items[1].v.length} 段路段，${Math.round(Buffer.byteLength(text) / 1024)} KB` + notes.map(n => '；' + n).join(''));
    } catch (e) { failed.push(sys); log(`${sys}：失敗，${e.message}`) }
    if (used.calls > before.calls) log(`${sys}：向 TDX 要了 ${used.calls - before.calls} 次，${((used.bytes - before.bytes) / 1048576).toFixed(2)} MB`);
  }
  log(`完成 ${done.length} 個、跳過 ${skipped.length} 個、失敗 ${failed.length} 個。TDX 共 ${used.calls} 次、${(used.bytes / 1048576).toFixed(2)} MB，約 ${(used.calls / 1500 + used.bytes / 157286400).toFixed(3)} 點`);
  return { done, skipped, failed };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2)).then(r => { if (r.failed.length) process.exitCode = 1 }, e => { console.error('失敗：' + e.message); process.exitCode = 1 });
}
