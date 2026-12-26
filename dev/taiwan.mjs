// 全台版的假資料，照 docs/全台分工.md 的格式，只給測試和本機看畫面用。站名和座標大致照實際位置，班次全是編的。
// 不要存到 public/data。
import { readFileSync } from 'node:fs';

const E5 = 1e5, at = Date.parse('2026-12-23T00:00:00+08:00'), int = v => Math.round(v * E5);
const boxOf = points => [Math.min(...points.map(p => p[0])), Math.min(...points.map(p => p[1])), Math.max(...points.map(p => p[0])), Math.max(...points.map(p => p[1]))];
const every = (a, b, step) => Array.from({ length: Math.floor((b - a) / step) + 1 }, (_, i) => a + i * step);
export const WEEK = 31, WEEKEND = 96 | 128, ALL = 255;

// routes：[路線代碼, 路線名, 支線代碼, 支線名, 去程 [[站名, 緯度, 經度]], 返程]。返程沒給就把去程倒過來
export function busPack(city, routes) {
  const names = [], points = [];
  const no = n => { if (!names.includes(n)) names.push(n); return names.indexOf(n) };
  const rows = routes.map(([uid, name, sub, subName, go, back = [...go].reverse()]) => [uid, name, sub, subName,
    ...[go, back].map((list, dir) => list.map(([n, lat, lng], i) => { points.push([lat, lng]); return [`${uid}-${dir}-${i}`, no(n), int(lat), int(lng)] }))]);
  return { v: 2, at, city, box: boxOf(points), names, routes: rows };
}
export const schedPack = (city, box, runs) => ({ v: 2, at, city, box, runs });
export function metroPack(sys, lines, stations, seqs, more = {}) {
  const { live = true, frequency = [], timetable = [] } = more;
  return { at, sys, box: boxOf(stations.map(s => [s[2], s[3]])), lines, live, items: [
    { q: 'metro-station', v: stations.map(([id, name, lat, lng]) => ({ id, name, lat, lng })) },
    { q: 'metro-s2s', v: seqs.map(([line, ids]) => ({ line, ids, run: ids.slice(1).map(() => 110), stop: ids.slice(1).map(() => 25) })) },
    { q: 'metro-transfer', v: [] }, { q: 'metro-frequency', v: frequency }, { q: 'metro-timetable', v: timetable },
  ] };
}

/* ---- 高雄 ---- */
const RED = [['R9', '中央公園', 22.6248, 120.3010], ['R10', '美麗島', 22.6314, 120.3020], ['R11', '高雄車站', 22.6394, 120.3025], ['R12', '後驛', 22.6485, 120.3032], ['R13', '凹子底', 22.6566, 120.3032], ['R14', '巨蛋', 22.6660, 120.3033], ['R15', '生態園區', 22.6766, 120.3065], ['R16', '左營', 22.6874, 120.3092]];
const everyDay = {};
const redTimes = RED.flatMap(([id]) => [['R9', '中央公園'], ['R16', '左營']].map(([dest, destName]) => ({ id, line: 'R', dest, destName, day: everyDay, times: every(360, 1430, 6) })));
const krtc = metroPack('KRTC', { R: ['紅線', '#c8102e'] }, RED, [['R', RED.map(s => s[0])]], { timetable: redTimes });

const KHH = [22.6394, 120.3025], PT = [22.6690, 120.4865];
const kaohsiung = busPack('Kaohsiung', [
  // 從鳳山一帶到高雄車站，走得到紅線
  ['KHH60', '60', 'KHH60', '', [['文山里', 22.6400, 120.3450], ['正義路口', 22.6402, 120.3300], ['建國一路口', 22.6398, 120.3150], ['高雄車站', 22.6391, 120.3030]]],
  // 同一路線的支線，只開假日
  ['KHH60', '60', 'KHH60A', '60副', [['文山里', 22.6400, 120.3450], ['高雄車站', 22.6391, 120.3030]]],
]);
const kaohsiungRuns = schedPack('Kaohsiung', kaohsiung.box, {
  'KHH60|0': { t: [[WEEK, every(360, 1320, 12)], [WEEKEND, every(360, 1320, 20)]], m: [0, 4, 9, 14] },
  'KHH60|1': { f: [[ALL, 360, 1320, 10, 14]], m: [0, 5, 10, 14] },
  'KHH60A|0': { t: [[WEEKEND, every(360, 1320, 30)]] },
});
const interCity = busPack('InterCity-Kaohsiung', [
  ['THB9117', '9117', 'THB911701', '9117', [['高雄車站', 22.6390, 120.3020], ['鳳山', 22.6300, 120.3560], ['九曲堂', 22.6560, 120.4200], ['屏東轉運站', 22.6693, 120.4860]]],
]);
const interRuns = schedPack('InterCity-Kaohsiung', interCity.box, {
  'THB911701|0': { t: [[ALL, every(370, 1300, 30)]], m: [0, 18, 36, 55] },
  'THB911701|1': { t: [[ALL, every(370, 1300, 30)]], m: [0, 19, 37, 55] },
});
const pingtung = busPack('PingtungCounty', [['PIF1', '1', 'PIF1', '', [['屏東轉運站', 22.6692, 120.4862], ['屏東公園', 22.6760, 120.4890], ['大武路口', 22.6840, 120.4950]]]]);
const pingtungRuns = schedPack('PingtungCounty', pingtung.box, { 'PIF1|0': { t: [[ALL, every(360, 1260, 20)]] } });

/* ---- 台中：綠線只有班距，沒有時刻表也沒有倒數 ---- */
const GREEN = [['G0', '北屯總站', 24.1893, 120.7087], ['G3', '松竹', 24.1800, 120.7027], ['G4', '四維國小', 24.1717, 120.6935], ['G5', '文心崇德', 24.1722, 120.6850], ['G6', '文心中清', 24.1744, 120.6700], ['G7', '文華高中', 24.1718, 120.6605], ['G8', '文心櫻花', 24.1682, 120.6535], ['G9', '市政府', 24.1622, 120.6488]];
const tmrt = metroPack('TMRT', { G: ['綠線', '#00704a'] }, GREEN, [['G', GREEN.map(s => s[0])]], {
  live: false, frequency: [{ line: 'G', day: everyDay, open: 360, shut: 1440, heads: [{ a: 360, b: 1440, m: 8 }] }],
});
const taichung = busPack('Taichung', [
  ['TXG27', '27', 'TXG27', '', [['太原路口', 24.1650, 120.7100], ['北屯路口', 24.1780, 120.7040], ['捷運松竹站', 24.1797, 120.7030]]],
  ['TXG300', '300', 'TXG300', '', [['太原路口', 24.1652, 120.7102], ['中清路口', 24.1650, 120.6800], ['市政府', 24.1620, 120.6480]]],
]);
const taichungRuns = schedPack('Taichung', taichung.box, {
  'TXG27|0': { t: [[ALL, every(365, 1320, 10)]] }, 'TXG300|0': { t: [[ALL, every(360, 1320, 30)]], m: [0, 25, 50] },
});

/* ---- 臺東：只有公車和臺鐵 ---- */
const taitung = busPack('TaitungCounty', [
  ['TTT8101', '鼎東海線', 'TTT8101', '', [['臺東轉運站', 22.7522, 121.1500], ['更生路口', 22.7700, 121.1400], ['臺東車站', 22.7935, 121.1235]]],
]);
const taitungRuns = schedPack('TaitungCounty', taitung.box, { 'TTT8101|0': { t: [[ALL, every(360, 1200, 40)]] }, 'TTT8101|1': { t: [[ALL, every(380, 1220, 40)]] } });

/* ---- 臺鐵 ---- */
const TRA = [['4400', '高雄', ...KHH], ['4470', '鳳山', 22.6313, 120.3575], ['5000', '屏東', ...PT], ['6000', '臺東', 22.7937, 121.1232], ['6050', '關山', 23.0455, 121.1640]];
const DAYS = '1'.repeat(30);
const run = (no, type, days, stops) => [no, type, days, stops.map(([id, t]) => [id, t, t + 1])];
const trains = [
  ...every(375, 1335, 30).map((t, i) => run(String(3000 + i), '1131', DAYS, [['4400', t - 1], ['4470', t + 9], ['5000', t + 24]])),
  ...every(400, 1300, 60).map((t, i) => run(String(3500 + i), '1131', DAYS, [['5000', t - 1], ['4470', t + 14], ['4400', t + 23]])),
  ...every(390, 1290, 90).map((t, i) => run(String(4000 + i), '1131', DAYS, [['6000', t - 1], ['6050', t + 45]])),
  run('402', '1102', DAYS, [['4400', 489], ['5000', 500]]), // 太魯閣要訂位，不能列
  run('999', '1131', '0'.repeat(30), [['4400', 490], ['5000', 501]]), // 這段期間沒開
];
const tra = { at, from: '2026-12-23', n: 30, box: boxOf(TRA.map(s => [s[2], s[3]])), stations: TRA.map(([id, name, lat, lng]) => [id, name, int(lat), int(lng)]), types: { 1131: '區間', 1102: '太魯閣' }, trains };

export const PACKS = {
  'bus-Kaohsiung': kaohsiung, 'sched-Kaohsiung': kaohsiungRuns, 'bus-InterCity-Kaohsiung': interCity, 'sched-InterCity-Kaohsiung': interRuns,
  'bus-PingtungCounty': pingtung, 'sched-PingtungCounty': pingtungRuns, 'metro-KRTC': krtc, 'metro-TMRT': tmrt,
  'bus-Taichung': taichung, 'sched-Taichung': taichungRuns, 'bus-TaitungCounty': taitung, 'sched-TaitungCounty': taitungRuns, tra,
};
const entry = ([f, p]) => ({ f, kind: f.split('-')[0], id: p.sys || (f === 'tra' ? 'tra' : f.slice(f.indexOf('-') + 1)), at, box: p.box, kb: 1 });
// 雙北沿用內建的公車檔，目錄裡的範圍從站牌算
const taipei = ['Taipei', 'NewTaipei'].map(id => ({ f: 'bus-' + id, kind: 'bus', id, at, box: id === 'Taipei' ? [24.96, 121.45, 25.21, 121.67] : [24.67, 121.28, 25.30, 122.01], kb: 900 }));
export const INDEX = { at, packs: [...taipei, ...Object.entries(PACKS).map(entry)] };

// 網站要 data/名稱.json 時給什麼：假資料，沒有的才讀內建檔
export function dataFile(name) {
  if (name === 'index') return JSON.stringify(INDEX);
  if (Object.hasOwn(PACKS, name)) return JSON.stringify(PACKS[name]);
  try { return readFileSync(new URL(`../public/data/${name}.json`, import.meta.url), 'utf8') } catch { return null }
}
// 測試和示範用的地點
export const PLACES = {
  文山里: { lat: 22.6405, lng: 120.3452 }, 左營: { lat: 22.6878, lng: 120.3095 }, 高雄車站前: { lat: 22.6398, lng: 120.3020 }, 屏東車站前: { lat: 22.6688, lng: 120.4868 },
  太原路: { lat: 24.1648, lng: 120.7098 }, 台中市政府: { lat: 24.1620, lng: 120.6482 },
  臺東轉運站: { lat: 22.7520, lng: 121.1502 }, 關山: { lat: 23.0458, lng: 121.1642 }, 臺東車站: { lat: 22.7930, lng: 121.1238 },
};
