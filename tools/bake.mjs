// 先把不常變的資料整理好，放進 public/data，跟網站一起上傳。
// 用法：node tools/bake.mjs（全部）、--bus（只做公車）、--rail（只做捷運和臺鐵）
// 公車直接從公開檔下載，不用金鑰。捷運和臺鐵讀 tools/raw 裡的 TDX 原始回應。
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { packStops, countStops, openUrl } from '../public/js/busdata.js';
import { PARSE } from '../public/js/core.js';
const at = p => new URL('../' + p, import.meta.url), want = process.argv.slice(2);
const save = async (name, o) => { const to = at('public/data/' + name), tmp = at('public/data/' + name + '.tmp'), s = JSON.stringify(o); await writeFile(tmp, s); await rename(tmp, to); console.log(`寫好 ${name}，${Math.round(s.length / 1024)} KB`) };
const pull = async (city, file) => {
  const r = await fetch(openUrl(city, file), { signal: AbortSignal.timeout(45000) });
  if (!r.ok) throw new Error(`${city} ${file} 下載失敗，代碼 ${r.status}`);
  return JSON.parse(gunzipSync(Buffer.from(await r.arrayBuffer())).toString()).BusInfo;
};
async function bus(city) {
  const [stops, routes] = await Promise.all([pull(city, 'GetStop'), pull(city, 'GetRoute')]), p = packStops(stops, routes, city, Date.now()), n = countStops(p);
  if (n < 10000) throw new Error(`${city} 只有 ${n} 個站牌，不正常，沒有覆蓋舊檔`);
  console.log(`${city}：${p.routes.length} 條路線，${n} 個站牌，略過 ${stops.length - n} 筆`);
  await save(`bus-${city}.json`, p);
}
async function rail() {
  const items = [], lack = [];
  const add = async (q, sys) => {
    const name = sys ? `${q}.${sys}` : q; let raw;
    try { raw = JSON.parse(await readFile(at(`tools/raw/${name}.json`), 'utf8')) } catch (e) { if (e.code !== 'ENOENT') throw e; return lack.push(name) }
    items.push({ q, p: sys ? { sys } : {}, v: PARSE[q](raw, {}) });
  };
  for (const sys of ['TRTC', 'NTMC']) for (const q of ['station', 's2s', 'transfer', 'frequency', 'timetable']) await add('metro-' + q, sys);
  await add('tra-station');
  const n = items.find(i => i.q === 'metro-station' && i.p.sys === 'TRTC')?.v.length || 0;
  if (n < 100) throw new Error(`北捷只有 ${n} 站，不正常，沒有覆蓋舊檔`);
  if (lack.length) console.log('缺這些檔，先跳過：' + lack.join('、'));
  await save('rail.json', { at: Date.now(), items });
}
await mkdir(at('public/data/'), { recursive: true });
const all = !want.length, jobs = [];
if (all || want.includes('--bus')) jobs.push(bus('Taipei'), bus('NewTaipei'));
if (all || want.includes('--rail')) jobs.push(rail());
for (const r of await Promise.allSettled(jobs)) if (r.status === 'rejected') { console.error('失敗：' + r.reason.message); process.exitCode = 1 }
