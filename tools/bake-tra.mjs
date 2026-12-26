// 臺鐵時刻打包：抓從今天（臺灣時間）起 30 天的每日時刻表，壓成 public/data/tra.json。不用金鑰。
// 用法：node tools/bake-tra.mjs
// 來源是臺鐵開放資料（瀏覽器不能跨網域直接抓，所以要先打包）。格式見 docs/全台分工.md。
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

export const LIST = 'https://ods.railway.gov.tw/tra-ods-web/ods/download/dataResource/railway_schedule/JSON/list';
const E5 = 1e5, DAYS = 30, MIN_DAYS = 14, MIN_TRAINS = 500, MIN_STATIONS = 200;

// 時刻表只給車種代碼，名稱照下面對照。網站靠名稱排除要訂位的車（太魯閣、普悠瑪、3000）。
// 這張表查不到官方現行版本，是照交通部舊版標準文件和公開專案整理的。2026-12-26 用真實時刻表的備註核對過：
// 1101、1107、110G、110H、110K、110M 都註明「非持本班次車票旅客，請勿搭乘」；1106 是環島之星，要買套裝行程。
// 表裡沒有的代碼會寫成「車種XXXX」，網站不列出來（多半是加開或觀光列車，1130、1150 就是這樣）。
// 1101、1102 兩種來源說法不同，兩個都當太魯閣（寧可少列一班，不要列出坐不到的車）。
const TYPES = {
  1100: '自強', 1101: '自強(太魯閣)', 1102: '自強(太魯閣)', 1103: '自強', 1104: '自強', 1106: '觀光列車', 1107: '自強(普悠瑪)', 1108: '自強',
  1109: '自強', '110A': '自強', '110B': '自強', '110C': '自強', '110D': '自強', '110E': '自強', '110F': '自強',
  '110G': '自強(3000)', '110H': '自強(3000)', '110K': '自強(3000)', '110M': '自強(3000)', 1110: '莒光', 1111: '莒光', 1112: '莒光', 1114: '莒光', 1115: '莒光',
  1120: '復興', 1131: '區間', 1132: '區間快', 1140: '普快',
};
export const typeName = code => TYPES[code] || '車種' + code;

export const taiwanDay = (now, i = 0) => new Date(now + 288e5 + i * 864e5).toISOString().slice(0, 10);

// 清單頁 → Map('YYYY-MM-DD' → 下載網址)。一列一個檔案，檔名是 YYYYMMDD.json；只收臺鐵自己網域的連結
export function parseList(text, base = LIST) {
  const out = new Map(), rows = text.match(/<(tr|li)\b[\s\S]*?<\/\1>/gi) || [], links = text.match(/<a\b[\s\S]*?<\/a>/gi) || [];
  for (const part of [...rows, ...links]) {
    const d = /(?<![0-9A-Za-z])(20\d\d)(\d\d)(\d\d)\.json/i.exec(part), hrefs = [...part.matchAll(/href\s*=\s*["']([^"']+)["']/gi)];
    if (!d || hrefs.length !== 1) continue;
    const day = `${d[1]}-${d[2]}-${d[3]}`, url = new URL(hrefs[0][1].replaceAll('&amp;', '&'), base);
    if (url.protocol === 'https:' && url.host === new URL(base).host && !out.has(day)) out.set(day, url.href);
  }
  return out;
}

const minutes = s => { const m = /^(\d\d?):(\d\d)/.exec(s || ''); return m ? m[1] * 60 + +m[2] : null };

// 一天的時刻表 → [{ no, type, stops: [[站碼, 到, 開]] }]。過了午夜時間繼續加
export function parseDay(raw) {
  if (!Array.isArray(raw?.TrainInfos)) throw new Error('時刻表格式和預期不同：沒有 TrainInfos');
  return raw.TrainInfos.map(t => {
    let last = 0, shift = 0;
    const next = v => { let m = v + shift; if (m < last - 720) { shift += 1440; m += 1440 } return last = Math.max(last, m) };
    const stops = [];
    for (const s of [...(t.TimeInfos || [])].sort((a, b) => a.Order - b.Order)) {
      const a = minutes(s.ARRTime), d = minutes(s.DEPTime);
      if (a === null && d === null) continue;
      const arr = next(a ?? d);
      stops.push([String(s.Station), arr, next(d ?? a)]);
    }
    return { no: String(t.Train ?? ''), type: String(t.CarClass ?? ''), stops };
  }).filter(t => t.no && t.type);
}

// days 是從 from 起連續幾天的 parseDay 結果；stations 是 TDX 車站原始檔。同車次同時刻的日子併成一筆
export function pack(days, stations, from, at) {
  const known = new Map();
  for (const s of stations.Stations || []) {
    const lat = s.StationPosition?.PositionLat, lng = s.StationPosition?.PositionLon;
    if (lat && lng) known.set(s.StationID, [s.StationID, s.StationName.Zh_tw, Math.round(lat * E5), Math.round(lng * E5)]);
  }
  const trains = new Map(), used = new Set(), lost = new Set(), types = {}, counts = [];
  days.forEach((list, i) => {
    let count = 0;
    for (const t of list) {
      const stops = t.stops.filter(s => known.has(s[0]) || !lost.add(s[0]));
      if (stops.length < 2) continue;
      const key = JSON.stringify([t.no, t.type, stops]);
      if (!trains.has(key)) trains.set(key, { t, stops, on: Array(days.length).fill('0') });
      trains.get(key).on[i] = '1'; count++;
      types[t.type] = typeName(t.type); for (const s of stops) used.add(s[0]);
    }
    counts.push(count);
  });
  const list = [...used].sort().map(id => known.get(id)), lats = list.map(s => s[2]), lngs = list.map(s => s[3]);
  const data = {
    at, from, n: days.length,
    box: list.length ? [Math.min(...lats), Math.min(...lngs), Math.max(...lats), Math.max(...lngs)].map(v => v / E5) : [0, 0, 0, 0],
    stations: list, types, trains: [...trains.values()].map(x => [x.t.no, x.t.type, x.on.join(''), x.stops]),
  };
  return { data, counts, lost: [...lost].sort() };
}

// 車次或站數少得不正常就丟錯誤，呼叫端不覆蓋舊檔
export function check({ data, counts }, old) {
  const low = counts.findIndex(n => n < MIN_TRAINS);
  if (low >= 0) throw new Error(`第 ${low + 1} 天只有 ${counts[low]} 班車，不正常，沒有覆蓋舊檔`);
  if (data.stations.length < MIN_STATIONS) throw new Error(`只有 ${data.stations.length} 站，不正常，沒有覆蓋舊檔`);
  if (!old?.n) return;
  const daily = d => d.trains.reduce((n, t) => n + t[2].split('1').length - 1, 0) / d.n;
  if (data.stations.length < old.stations.length * 0.9 || daily(data) < daily(old) * 0.7) throw new Error('車次或站數比舊檔少很多，不正常，沒有覆蓋舊檔');
}

export async function bake({ go = fetch, now = Date.now(), out = new URL('../public/data/tra.json', import.meta.url), stations, sleep = ms => new Promise(f => setTimeout(f, ms)), log = console.log } = {}) {
  stations ??= JSON.parse(await readFile(new URL('raw/tra-station.json', import.meta.url), 'utf8'));
  const get = async url => {
    for (let n = 1; ; n++) {
      try {
        const r = await go(url, { signal: AbortSignal.timeout(60000) });
        if (!r.ok) throw new Error('代碼 ' + r.status);
        return (await r.text()).replace(/^\uFEFF/, '');
      } catch (e) {
        if (n >= 3) throw new Error(`下載失敗（${e.cause?.code || e.message}）：${url}`);
        await sleep(n * 3000);
      }
    }
  };
  const page = await get(LIST), files = parseList(page), from = taiwanDay(now), dates = [];
  while (dates.length < DAYS && files.has(taiwanDay(now, dates.length))) dates.push(taiwanDay(now, dates.length));
  if (dates.length < MIN_DAYS) throw new Error(`清單上從 ${from} 起只有連續 ${dates.length} 天（清單認出 ${files.size} 個檔案），沒有覆蓋舊檔。清單開頭：${page.slice(0, 200)}`);
  if (dates.length < DAYS) log(`清單只有 ${dates.length} 天，就做這些天`);
  const days = [];
  for (const d of dates) { days.push(parseDay(JSON.parse(await get(files.get(d))))); await sleep(500) } // 一次抓一檔
  const result = pack(days, stations, from, now);
  let old = null;
  try { old = JSON.parse(await readFile(out, 'utf8')) } catch (e) { if (e.code !== 'ENOENT') log('舊檔讀不出來，不拿來比較') }
  check(result, old);
  const { data, counts, lost } = result, s = JSON.stringify(data), tmp = new URL(out.href + '.tmp');
  await mkdir(new URL('.', out), { recursive: true });
  await writeFile(tmp, s); await rename(tmp, out);
  if (lost.length) log(`這些站碼查不到座標，已略過：${lost.join('、')}`);
  const unknown = Object.keys(data.types).filter(c => !TYPES[c]);
  if (unknown.length) log(`對照表沒有的車種代碼，請核對：${unknown.join('、')}`);
  log('各車種的車次筆數：' + Object.entries(data.types).map(([c, name]) => `${c} ${name} ${data.trains.filter(t => t[1] === c).length}`).join('、'));
  log(`寫好 tra.json：${data.n} 天，每天 ${Math.min(...counts)} 到 ${Math.max(...counts)} 班，${data.trains.length} 筆車次，${data.stations.length} 站，${Math.round(Buffer.byteLength(s) / 1024)} KB，gzip 後 ${Math.round(gzipSync(s).length / 1024)} KB`);
  return result;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) bake().catch(e => { console.error('失敗：' + e.message); process.exitCode = 1 });
