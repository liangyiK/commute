import test from 'node:test'; import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Data, clock, plan } from '../public/js/core.js';
import { packDays, pickFile, readText } from '../tools/days.mjs';
import { sample } from '../dev/fake.mjs';

/* ---- 辦公日曆 → 假日表 ---- */
// 照官方格式排一整年：週末放假，其他照給的改
function year(y, change = {}) {
  const out = ['西元日期,星期,是否放假,備註'];
  for (let t = Date.UTC(y, 0); t < Date.UTC(y + 1, 0); t += 864e5) { const d = new Date(t), k = d.toISOString().slice(0, 10).replaceAll('-', ''), w = d.getUTCDay(); out.push([k, '日一二三四五六'[w], ...change[k] || [w % 6 ? 0 : 2, '']].join()) }
  return out.join('\r\n') + '\r\n';
}
const Y2025 = year(2025, { 20250101: [2, '開國紀念日'], 20250127: [2, '調整放假'], 20250208: [0, '補行上班'], 20250403: [2, '補假'], 20250503: [2, '某個星期六的節日'], 20250903: [0, '軍人節'] });
test('打包辦公日曆：放假和補班分開記，一般週末和上班日不記', () => {
  const p = packDays({ 2025: Y2025, 2026: year(2026) }, 5);
  assert.deepEqual(p, { at: 5, from: '2025-01-01', to: '2026-12-31', off: { '2025-01-01': '開國紀念日', '2025-01-27': '調整放假', '2025-04-03': '補假', '2025-05-03': '某個星期六的節日' }, work: { '2025-02-08': '補行上班' } });
});
test('辦公日曆少幾天、代碼不認得、年份跳號，都不打包', () => {
  assert.throws(() => packDays({ 2025: Y2025.split('\r\n').slice(0, 300).join('\n') }, 0), /不正常/);
  assert.throws(() => packDays({ 2025: year(2025, { 20250101: [1, ''] }) }, 0), /格式/);
  assert.throws(() => packDays({ 2025: Y2025, 2027: year(2027) }, 0), /不連續/); assert.throws(() => packDays({}, 0));
});
test('同一年有更正版就用更正版，不拿 Google 行事曆版；Big5 也讀得懂', () => {
  const f = (resourceDescription, resourceDownloadUrl) => ({ resourceDescription, resourceDownloadUrl });
  const list = [f('114年中華民國政府行政機關辦公日曆表', 'a'), f('114年中華民國政府行政機關辦公日曆表(1141020更新)', 'b'), f('114年中華民國政府行政機關辦公日曆表_Google行事曆專用(修正版)', 'c'), f('115年中華民國政府行政機關辦公日曆表', 'd')];
  assert.equal(pickFile(list, 2025), 'b'); assert.equal(pickFile(list, 2026), 'd'); assert.equal(pickFile(list, 2027), undefined);
  assert.equal(readText(Buffer.from([0xb8, 0xc9, 0xb0, 0xb2])), '補假'); assert.equal(readText(Buffer.from('\ufeff補假')), '補假');
});
test('網站內建的假日表：每一年的固定節日都在，日期都在範圍內', () => {
  const p = JSON.parse(readFileSync(new URL('../public/data/days.json', import.meta.url), 'utf8'));
  for (let y = +p.from.slice(0, 4); y <= +p.to.slice(0, 4); y++) for (const d of ['01-01', '02-28', '05-01', '10-10', '12-25']) assert.ok(p.off[y + '-' + d], y + '-' + d);
  for (const d of [...Object.keys(p.off), ...Object.keys(p.work)]) assert.ok(d >= p.from && d <= p.to, d);
  for (const d of Object.keys(p.work)) assert.ok([0, 6].includes(new Date(d).getUTCDay()), '補班一定在週末：' + d);
});

/* ---- 時刻表和班距照哪一天 ---- */
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday', 'NationalHolidays'];
const days = s => Object.fromEntries(DAYS.map((d, i) => [d, s[i] === '1']));
const S = { max: 15, buf: 0, om: true, ob: false, ot: false, pin: [], walk: {} }, A = { lat: 25, lng: 121.5 }, B = { lat: 25, lng: 121.55 };
// 跟真的一樣分成平日、只有週六、週日加假日。甲線有時刻表，乙線只有班距
function rail(line, calendar) {
  const D = new Data(), at = Date.now(), put = (q, v) => D.keep(q, { sys: 'TRTC' }, v, at);
  put('metro-station', [{ id: 'R05', name: '頭', ...A }, { id: 'R06', name: '尾', ...B }]);
  put('metro-s2s', [{ line: 'R', ids: ['R05', 'R06'], run: [600], stop: [25] }]);
  put('metro-timetable', line === '甲' ? [['11111000', 485, 1450], ['00000100', 490, 1455], ['00000011', 495, 1460]].map(([d, ...times]) => ({ id: 'R05', line: 'R', dest: 'R06', destName: '尾', day: days(d), times })) : []);
  put('metro-frequency', [['11111000', 4], ['00000111', 10]].map(([d, m]) => ({ line: 'R', day: days(d), heads: [{ a: 360, b: 1440, m }] })));
  if (calendar) D.calendar(calendar);
  return t => { const o = plan(D, S, A, B, 'x', clock(Date.parse(t + ':00+08:00'))).ok.find(o => o.kind === '捷運'); return o.legs[0].at - 481 }; // 481 是 08:01，走一分鐘到站
}
const real = packDays({ 2026: year(2026, { 20260101: [2, '開國紀念日'], 20260220: [2, '補假'], 20260228: [2, '和平紀念日'], 20261225: [2, '行憲紀念日'] }) }, 0); // 日期照 115 年的辦公日曆
test('國定假日當天看假日時刻，前後照星期幾', () => {
  const at = rail('甲', real), WEEKDAY = 4, SAT = 9, SUN = 14;
  assert.equal(at('2026-12-24T08:00'), WEEKDAY);
  assert.equal(at('2026-12-25T08:00'), SUN, '星期五的國定假日');
  assert.equal(at('2026-12-26T08:00'), SAT, '一般週六'); assert.equal(at('2026-12-27T08:00'), SUN);
  assert.equal(at('2026-02-20T08:00'), SUN, '補假'); assert.equal(at('2026-02-28T08:00'), SUN, '國定假日碰到星期六，看假日不看週六');
});
test('假日過了半夜還是看同一天的班次', () => {
  const at = rail('甲', real);
  assert.equal(at('2026-12-26T00:05') + 481, 1460, '12/25 假日的末班'); assert.equal(at('2026-12-25T00:05') + 481, 1450, '12/24 平日的末班');
});
test('補班的星期六看平日時刻，調整放假的平日看假日時刻', () => {
  const at = rail('甲', packDays({ 2025: Y2025 }, 0));
  assert.equal(at('2025-02-08T08:00'), 4); assert.equal(at('2025-02-15T08:00'), 9, '沒補班的星期六'); assert.equal(at('2025-01-27T08:00'), 14);
});
test('日期表過期、沒載到，照星期幾算', () => {
  for (const at of [rail('甲', real), rail('甲', null)]) { assert.equal(at('2028-01-01T08:00'), 9); assert.equal(at('2028-10-10T08:00'), 4); assert.equal(at('2028-01-02T08:00'), 14) }
  assert.equal(rail('甲', null)('2026-12-25T08:00'), 4);
});
test('班距跟時刻表用同一種日子', () => {
  const at = rail('乙', real); // 沒有時刻表時，等車時間抓班距的一半
  assert.equal(at('2026-12-24T08:00'), 2); assert.equal(at('2026-12-25T08:00'), 5); assert.equal(at('2026-12-26T08:00'), 5);
  assert.equal(rail('乙', packDays({ 2025: Y2025 }, 0))('2025-02-08T08:00'), 2, '補班');
});
test('真的時刻表：行憲紀念日和星期日的班次一樣，和前後的平日不同', () => {
  const D = sample({ bus: false }); D.calendar(real);
  const P = { lat: 25.0143, lng: 121.4635 }, Q = { lat: 25.0330, lng: 121.5637 };
  const rides = date => [6, 8, 12, 18, 23].map(h => plan(D, S, P, Q, 'x', clock(Date.parse(`${date}T${String(h).padStart(2, '0')}:10:00+08:00`))).ok.filter(o => o.kind === '捷運').map(o => o.legs.map(l => l.at).join()).join('|')).join('/');
  assert.equal(rides('2026-12-25'), rides('2026-12-27')); assert.notEqual(rides('2026-12-25'), rides('2026-12-24'));
});
