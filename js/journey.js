// 起終點是獨立座標快照。記住「家」等捷徑和選擇這次的行程，是兩個不同的動作。
import { bare, clock, network, plan, wantPacks } from './core.js';

export const SORTS = { arrival:'最早抵達', walk:'步行最少', transfer:'轉乘最少', soon:'最近到站' };
export const MODES = { all:'全部', pin:'常搭', metro:'捷運', rail:'臺鐵', bus:'公車', mix:'公車轉乘', walk:'步行' };
export const SYSTEMS = {
  TRTC:'台北捷運', NTMC:'新北捷運', KRTC:'高雄捷運', KLRT:'高雄輕軌', TYMC:'桃園捷運',
  TMRT:'台中捷運', NTDLRT:'淡海輕軌', NTALRT:'安坑輕軌', NTRT:'新北捷運', TRTCMG:'貓空纜車'
};
const number = (v, min, max, fallback) => Number.isInteger(v) && v >= min && v <= max ? v : fallback;
const point = p => p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180
  ? { lat: p.lat, lng: p.lng, n: String(p.n || '地圖選點'), detail: String(p.detail || ''), ref: p.ref || '', gps: !!p.gps } : null;
const oldPin = key => key !== '走路走路' && !key.startsWith('[[');
export const legacyPins = s => s.pin.filter(oldPin);
export function restore(saved = {}) {
  const s = saved && typeof saved === 'object' ? saved : {};
  const spots = { home: null, work: null };
  for (const [id, p] of Object.entries(s.spots || {})) {
    if (/^(home|work|u\d+)$/.test(id) && point(p)) spots[id] = { ...point(p), ref:id };
  }
  const read = k => {
    const value = s[k], p = typeof value === 'string' ? value === 'tmp' ? s.tmp : spots[value] : value;
    return p?.gps ? null : point(p);
  };
  const pin=Array.isArray(s.pin) ? s.pin.filter(x=>typeof x==='string') : [];
  const walk={};
  for (const [key,minutes] of Object.entries(s.walk || {})) {
    if (!number(minutes,1,30,0) || !key.includes('|')) continue;
    const first=key.split('|')[0];
    if (first==='tmp' || first==='loc' || first.startsWith('gps:')) continue;
    const previous=Object.hasOwn(spots,first) && spots[first];
    walk[previous ? pointKey(previous)+key.slice(first.length) : key]=minutes;
  }
  const show = s.show==='pin' && pin.every(oldPin) ? 'all' : s.show;
  return { from:read('from'), to:read('to'), spots, buf:number(s.buf, 0, 10, 2), max:number(s.max, 3, 30, 15),
    walk,pin,show:Object.hasOwn(MODES, show) ? show : 'all', order:Object.hasOwn(SORTS, s.order) ? s.order : 'arrival',
    departure:Number.isFinite(s.departure) && s.departure<253402185600000 ? s.departure : null,
    om:true, ot:true, ob:true, priority:{}, publicBusOnly:true };
}
export function savedState(s) {
  const walk=Object.fromEntries(Object.entries(s.walk).filter(([k])=>!k.startsWith('gps:')));
  return { ...s, walk, from:s.from?.gps ? null : s.from, to:s.to?.gps ? null : s.to, priority:{} };
}
export function choose(s, side, p) {
  if (side !== 'from' && side !== 'to') return;
  s[side] = point(p);
  s.show = 'all'; s.priority = {};
}
export function reverse(s) {
  [s.from, s.to] = [s.to, s.from];
  s.show = 'all'; s.priority = {};
}
export const pointKey = p => p ? (p.gps?'gps:':'') + p.lat.toFixed(5) + ',' + p.lng.toFixed(5) : 'none';

// 只接受當前這一輪互動的結果。地圖動畫、尚未完成的定位與舊搜尋均無權回寫。
export class Pick {
  revision = 0;
  point = null;
  search(value) { this.query = value; this.point = null; return ++this.revision }
  select(p) { this.point = point(p); this.revision++ }
  accept(p, revision) {
    if (revision !== this.revision) return false;
    this.select(p); return true;
  }
}

const compact = s => String(s).normalize('NFKC').toLowerCase().replace(/臺/g, '台').replace(/[\s，,、]/g, '');
const clean = s => bare(compact(s)).replace(/^台鐵/, '');
export function stations(d) {
  const out = [], seen = new Set();
  const add = (s, kind, detail) => {
    const n = s.name, id = [kind, detail, n, s.lat.toFixed(4), s.lng.toFixed(4)].join('|');
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ n, lat:s.lat, lng:s.lng, kind, detail, key:clean(n), find:compact(detail + n) });
  };
  for (const s of network(d).all) add(s, 'metro', (SYSTEMS[s.sys] || s.sys) + ' ' + s.code);
  for (const s of d.get('tra-station') || []) add(s, 'rail', '臺鐵 ' + s.id);
  return out;
}
export const CITIES = {
  Taipei:'臺北市', NewTaipei:'新北市', Keelung:'基隆市', Taoyuan:'桃園市', Hsinchu:'新竹市', HsinchuCounty:'新竹縣',
  MiaoliCounty:'苗栗縣', Taichung:'臺中市', ChanghuaCounty:'彰化縣', NantouCounty:'南投縣', YunlinCounty:'雲林縣',
  Chiayi:'嘉義市', ChiayiCounty:'嘉義縣', Tainan:'臺南市', Kaohsiung:'高雄市', PingtungCounty:'屏東縣',
  YilanCounty:'宜蘭縣', HualienCounty:'花蓮縣', TaitungCounty:'臺東縣', PenghuCounty:'澎湖縣', KinmenCounty:'金門縣', LienchiangCounty:'連江縣'
};
export function stopPacks(d,city) {
  if (!Object.hasOwn(CITIES,city)) return [];
  return (d.index||[]).filter(k=>k.kind==='bus' && [city,'InterCity-'+city].includes(k.id) && !d.loaded.has(k.f));
}
// 搜尋地圖只預覽站牌，絕不代替使用者確認方向或改寫行程。
export function stopPreview(index, city, matches) {
  if (!Object.hasOwn(CITIES,city)) return null;
  const stops = matches.filter(p=>p.kind==='bus' && Number.isFinite(p.lat) && Number.isFinite(p.lng));
  if (stops.length && stops.length <= 20)
    return {bounds:stops.map(p=>[p.lat,p.lng]),stops};
  const b = index?.find(k=>k.kind==='bus' && k.id===city)?.box;
  if (!Array.isArray(b) || b.length!==4 || !b.every(Number.isFinite)) return null;
  return {bounds:[[b[0],b[1]],[b[2],b[3]]],stops:[]};
}
// 按縣市搜尋，輸入內容不會傳給外部服務。
export function nearbyStops(d,city='') {
  const map = new Map();
  for (const [name,area] of Object.entries(d.bus)) {
    const region = name.replace(/^InterCity-/,'');
    if (city && city!==region) continue;
    for (const route of area.routes) {
      if (/測試路線/.test(route.name)) continue;
      for (const s of route.stops) {
        const id = s.name + '|' + s.lat.toFixed(4) + '|' + s.lng.toFixed(4);
        if (!map.has(id)) map.set(id, { lat:s.lat, lng:s.lng, n:s.name, kind:'bus', detail:(CITIES[region] || '') + (name.startsWith('InterCity') ? '客運 · ' : '公車 · ') + route.name + ' 往' + route.stops.at(-1).name, key:clean(s.name), find:compact(s.name) });
      }
    }
  }
  return [...map.values()];
}
export function matchPlaces(items, query) {
  const raw = compact(query), q = clean(query);
  if (!q) return [];
  const rail = /^台鐵/.test(raw) || /(火車|鐵路)站$/.test(raw);
  const metro = /^捷運/.test(raw);
  const ranked = [[], [], [], [], []];
  for (const p of items) {
    if (rail && p.kind !== 'rail' || metro && p.kind !== 'metro' || !p.key) continue;
    const k = p.key === q ? 0 : p.key.startsWith(q) ? 1 : p.key.includes(q) || p.find.includes(raw) ? 2
      : p.key.length >= 2 && q.endsWith(p.key) ? 3 : -1;
    if (k < 0) continue;
    ranked[p.kind === 'bus' ? 4 : k].push(p);
  }
  return ranked.flat();
}
export const localTime = ms => new Date(ms + 28800000).toISOString().slice(0, 16);
export function atTaipei(value) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const ms = Date.parse(value + ':00+08:00');
  return Number.isFinite(ms) && localTime(ms) === value ? ms : null;
}
export const tripClock = (s, now = Date.now()) => s.departure > now ? { ...clock(s.departure), scheduled:true } : clock(now);
export const lastTrainDay = t => t?.from && t.n>0 ? new Date(Date.parse(t.from)+(t.n-1)*864e5).toISOString().slice(0,10) : '';
export function coverage(d, trips, c) {
  const legs = (trips.all || []).flatMap(o=>o.legs);
  const warnings = [];
  if (d.days && (c.date>d.days.to || c.date<d.days.from))
    warnings.push('這天超出假日資料範圍，班表按星期推算。');
  if (d.trains && legs.some(l=>l.k==='rail'&&!l.src) && (c.date<d.trains.from || c.date>lastTrainDay(d.trains)))
    warnings.push('內建臺鐵班表涵蓋 '+d.trains.from+' 至 '+lastTrainDay(d.trains)+'，查詢日期超出範圍。');
  const areas = new Set(legs.filter(l=>l.k==='bus' && CITIES[l.city]).map(l=>l.city));
  for (const city of areas) {
    const runs=d.sched[city]?.runs;
    if (runs && !Object.keys(runs).length && !legs.some(l=>l.city===city && l.src==='即時'))
      warnings.push(CITIES[city]+'公車沒有內建班表，須有可用的即時到站資料才能估算。');
  }
  return warnings;
}
export const failedPacks = (d, points, scheduled) => wantPacks(d, points, scheduled).filter(k => d.failed.has(k.f));
export const minutesOnFoot = o => o.w + o.e + o.legs.reduce((m, l) => m + (l.xw || 0), 0);
export const transfers = o => Math.max(0, o.legs.length - 1);
export function orderRows(rows, order) {
  const arrival = o => o.arr ?? Infinity;
  const key = { arrival, walk:minutesOnFoot, transfer:transfers, soon:o => o.soon }[order] || arrival;
  return [...rows].sort((a,b) => +(a.arr == null) - +(b.arr == null)
    || key(a) - key(b) || arrival(a) - arrival(b) || +b.pinned - +a.pinned);
}
export function firstService(d, s, a, b, c) {
  const at = { ...clock(c.day0 + 27 * 3600000), scheduled:true };
  const rows = plan(d, s, a, b, pointKey(a), at).ok.filter(o => o.board != null && o.arr != null && o.legs.length && o.legs[0].src === '時刻表' && !o.wait);
  const first = rows.sort((x,y) => x.board - y.board)[0];
  return first && { date:at.date, board:first.board, title:first.nm, time:at.day0 + Math.max(180, first.board - first.w - s.buf) * 60000 };
}
