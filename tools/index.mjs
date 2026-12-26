// 掃描 public/data，寫出網站用的資料目錄 index.json。
// 用法：node tools/index.mjs
// kb 是檔案本身（未壓縮）的大小。at 取各檔最新的時間，資料沒變，目錄內容就不變。
import { readFile, writeFile, rename, readdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const E5 = 1e5, SKIP = ['index.json', 'rail.json', 'days.json'];
const okBox = b => Array.isArray(b) && b.length === 4 && b.every(Number.isFinite) && b[0] <= b[2] && b[1] <= b[3] && b.some(v => v);

// 舊的公車站牌檔沒有 box，從站牌算。每條路線最後兩格是去程和返程
function stopBox(pack) {
  let s = Infinity, w = Infinity, n = -Infinity, e = -Infinity;
  for (const r of pack.routes || []) for (const [, , lat, lng] of r.slice(-2).flat()) {
    if (!lat || !lng) continue;
    s = Math.min(s, lat); n = Math.max(n, lat); w = Math.min(w, lng); e = Math.max(e, lng);
  }
  return s <= n ? [s, w, n, e].map(v => v / E5) : null;
}

export async function buildIndex(dir = new URL('../public/data/', import.meta.url), log = console.log) {
  const packs = [];
  for (const file of (await readdir(dir)).sort()) {
    const m = /^((bus|sched|metro)-(.+)|tra)\.json$/.exec(file);
    if (!m || SKIP.includes(file)) continue;
    const text = await readFile(new URL(file, dir), 'utf8');
    let p;
    try { p = JSON.parse(text) } catch { throw new Error(file + ' 不是正確的 JSON，沒有寫目錄') }
    const pack = { f: m[1], kind: m[2] || 'tra', id: m[3] || 'TRA', at: p.at || 0, box: okBox(p.box) ? p.box : m[2] === 'bus' ? stopBox(p) : null, kb: Math.round(Buffer.byteLength(text) / 1024) };
    packs.push(pack);
  }
  // 班表檔沒有 box 時，借同一個代號的站牌檔
  for (const p of packs) if (!p.box && p.kind === 'sched') p.box = packs.find(b => b.kind === 'bus' && b.id === p.id)?.box || null;
  for (const p of packs.filter(p => !p.box)) log(p.f + ' 算不出範圍，沒有列入');
  const listed = packs.filter(p => p.box), index = { at: Math.max(0, ...listed.map(p => p.at)), packs: listed };
  await writeFile(new URL('index.json.tmp', dir), JSON.stringify(index));
  await rename(new URL('index.json.tmp', dir), new URL('index.json', dir));
  log(`寫好 index.json，${listed.length} 個檔案`);
  return index;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) buildIndex().catch(e => { console.error('失敗：' + e.message); process.exitCode = 1 });
