// 瀏覽器這一側的存取：通行碼、向後端要資料、抓公開檔、讀內建資料、把不常變的資料留在手機裡
import { keyOf, CITY } from './core.js';
import { openUrl, packStops, countStops } from './busdata.js';
const PASS = 'commute-pass', BOX = 'commute-data-1', BUS = 'commute-bus-1', TRY = 'commute-bus-try';
const OLD = 30 * 864e5;
export const getPass = () => { try { return localStorage.getItem(PASS) || '' } catch { return '' } };
export const setPass = v => { try { localStorage.setItem(PASS, v) } catch {} };
const head = () => ({ 'x-pass': encodeURIComponent(getPass()) }); // 標頭只收英數字，中文通行碼先編碼

export async function verifyPass(pass,active = () => true) {
  try {
    const r = await fetch('api/status',{headers:{'x-pass':encodeURIComponent(pass)},cache:'no-store'});
    const status = await r.json();
    if (!r.ok || !status.pass || !status.key) return '網站即時服務尚未就緒。';
    if (!status.right) return '通行碼不正確，請再確認一次。';
    if (!active()) return '已取消驗證。';
    setPass(pass);
    return getPass() === pass ? '' : '瀏覽器無法儲存通行碼。';
  } catch { return '暫時無法確認，請稍後再試。' }
}

export async function ask(q, p = {}) {
  let r;
  try { r = await fetch('api/' + q + '?' + new URLSearchParams(p), { headers: head() }) } catch { return { error: 'offline', msg: '連不上網站' } }
  const j = await r.json().catch(() => null);
  if (!j) return { error: 'noapi', msg: '後端沒有回應', status: r.status }; // 回的不是資料，多半是後端沒架好
  if (!r.ok) return { error: j.error || 'oops', msg: j?.msg || '後端沒有回應', wait: j?.wait, status: j?.status, detail: j?.detail };
  return { raw: j, at: Number(r.headers.get('x-at')) || Date.now(), hit: r.headers.get('x-hit') === '1' };
}
const at = (q, p) => new Request(location.origin + '/_saved/' + encodeURIComponent(keyOf(q, p)));
export async function save(q, p, raw, when) { try { await (await caches.open(BOX)).put(at(q, p), new Response(JSON.stringify(raw), { headers: { 'x-at': String(when) } })) } catch {} }

// 雙北公車的公開檔是壓縮檔本身，要自己解開。不經過我們的後端，也不花 TDX 點數
export async function openFile(city, file, wait = 2e4) {
  const r = await fetch(openUrl(city, file), { cache: 'no-store', signal: AbortSignal.timeout(wait) });
  if (!r.ok) throw new Error('公車檔下載失敗，代碼 ' + r.status);
  return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json();
}
export const openEta = city => openFile(city, 'GetEstimateTime');

// 跟網站一起上傳的資料
export async function local(name) {
  const r = await fetch('data/' + name + '.json');
  if (!r.ok) throw new Error(name + ' 載不到');
  return r.json();
}
const busKey = city => new Request(location.origin + '/_bus/' + city);
// 手機裡存的雙北站牌比較新就蓋過內建的
async function savedStops(D, city) {
  try { const j = await (await (await caches.open(BUS)).match(busKey(city)))?.json(); if (j && j.at > (D.bus[city]?.at || 0)) D.stops(j) } catch {}
}
// 載目錄裡的幾個檔。載不到的記下時間，晚一點再試
export async function loadPacks(D, list, now = Date.now()) {
  await Promise.all(list.map(async k => {
    try {
      if (!/^[A-Za-z0-9_-]+$/.test(k.f)) throw new Error('檔名不對');
      D.pack(k, await local(k.f));
      if (k.kind === 'bus' && CITY.includes(k.id)) await savedStops(D, k.id);
      D.loaded.add(k.f); D.failed.delete(k.f);
    } catch { D.failed.set(k.f, now) }
  }));
}
// 開網頁時：先放內建資料，再把存過的放回來（超過三週的丟掉），手機裡比較新的站牌蓋過內建的
// 有目錄（index.json）時，公車、捷運、臺鐵的檔案等知道起點終點再載；沒有目錄就照舊載雙北的
export async function load(D, { retry = false } = {}) {
  let index = retry ? D.index : null;
  const read = async (file, store) => {
    if (retry && !D.failed.has(file)) return;
    try {
      const j = await local(file);
      store(j);
      D.failed.delete(file);
    } catch { D.failed.set(file,Date.now()) }
  };
  await Promise.all([
    read('rail', j => {
      for (const x of j.items) {
        if (D.meta[x.p?.sys] || x.q === 'tra-station' && D.trains) continue;
        D.keep(x.q,x.p,x.v,j.at);
      }
    }),
    read('days', j => D.calendar(j)),
    read('index', j => {
      if (!Array.isArray(j.packs) || !j.packs.length) throw new Error('缺少地區目錄');
      index = j.packs;
    }),
  ]);
  D.index = index;
  if (retry) return;
  if (!index) await Promise.all([
    ...CITY.map(c => local('bus-' + c).then(j => D.stops(j))),
    local('tra').then(j => D.rail(j)),
  ].map(x => x.catch(() => {})));
  try {
    const box = await caches.open(BOX);
    await Promise.all((await box.keys()).map(async r => {
      const [q, rest] = decodeURIComponent(new URL(r.url).pathname.slice(8)).split(/\?(.*)/s), x = await box.match(r), when = Number(x.headers.get('x-at')), p = Object.fromEntries(new URLSearchParams(rest));
      if (Date.now() - when > 21 * 864e5 || q === 'tra-od' && Date.now() - when > 864e5) return box.delete(r);
      if (D.row(q, p)?.keep) return;
      try { D.put(q, p, await x.json(), when) } catch { await box.delete(r) }
    }));
  } catch {}
  if (!index) for (const c of CITY) await savedStops(D, c);
}
// 站牌超過 30 天就在背景從公開檔更新，一天最多試一次，失敗就沿用舊的
let wiped = 0;
export async function refreshStops(D, now = Date.now()) {
  const old = CITY.filter(c => (!D.index || D.bus[c]) && now - (D.bus[c]?.at || 0) > OLD), before = wiped; // 有目錄時，沒用到的城市不更新
  if (!old.length) return;
  try { if (now - Number(localStorage.getItem(TRY)) < 864e5) return; localStorage.setItem(TRY, now) } catch { return }
  await Promise.all(old.map(async city => {
    try {
      const [stops, routes] = await Promise.all(['GetStop', 'GetRoute'].map(f => openFile(city, f, 45e3))), p = packStops(stops.BusInfo, routes.BusInfo, city, now);
      if (countStops(p) < 10000 || wiped !== before) return; // 少得不正常，或中途按了全部清除
      D.stops(p);
      await (await caches.open(BUS)).put(busKey(city), new Response(JSON.stringify(p)));
    } catch {}
  }));
}
export async function wipe() {
  wiped++;
  try { localStorage.removeItem(TRY) } catch {}
  for (const b of [BOX, BUS]) try { await caches.delete(b) } catch {}
}
