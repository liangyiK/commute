// 什麼時候抓什麼資料：公車公開檔、TDX、按按鈕找走法。不碰畫面，抓資料的函式由外面給，方便測試。
import { needs, busCities, wantPacks, foundWays, remember, routeAsk, clock, keyOf, LASTS, PARSE } from './core.js';
import { readEta } from './busdata.js';

const LOCKED = ['pass', 'nopass', 'nokey', 'key']; // 這幾種不改設定就不會好，不要一直問
const EVERY = 5e4, REST = 3e5, NOAPI = 6e5;

export function feeder({ D, ask, openEta, loadPacks, look, save = () => {}, changed = () => {}, keepRoutes = () => {}, locked = () => {}, now = Date.now }) {
  const fly = new Set(), loading = new Set();
  const F = { fly, loading, ready: false, stop: '', hold: 0, tell: '', noapi: false, finding: null };

  // 雙北公車直接抓公開檔。網頁連續失敗兩次就先看班表，五分鐘後再試公開檔。
  async function open(city, o) {
    try { D.eta[city] = readEta(await openEta(city)); o.fails = 0 } catch { if (++o.fails >= 2) o.next = now() + REST }
    o.busy = false; changed(); pump();
  }
  // 起點終點附近還沒載的檔。剛剛沒載成的過一分鐘再試
  const lacking = (A, B) => loadPacks ? wantPacks(D, [A, B], look().S.departure > now(), now()).filter(k => !loading.has(k.f) && !(now() - D.failed.get(k.f) < 6e4)) : [];
  async function packs(list) {
    for (const k of list) loading.add(k.f);
    try { await loadPacks(D, list, now()) } finally { for (const k of list) loading.delete(k.f); changed(); pump() }
  }
  function pump() {
    const { S, A, B, hidden } = look();
    if (!F.ready || hidden) return;
    const more = lacking(A, B);
    if (more.length) packs(more);
    if (loading.size || S.departure > now()) return; // 檔案載完再決定要抓什麼，免得向 TDX 要手邊就有的東西
    for (const city of busCities(D, S, A, B)) {
      const o = D.open[city] ||= { fails: 0, next: 0, busy: false };
      if (o.busy || now() < o.next) continue;
      o.busy = true; o.next = now() + EVERY; open(city, o);
    }
    if (F.stop || now() < F.hold) return;
    for (const n of needs(D, S, A, B, clock(now()))) {
      if (fly.size >= (F.noapi ? 1 : 3)) break; // 後端沒回應時，一次只探一件
      const k = n.q === 'bus-eta' ? n.q + n.p.city : keyOf(n.q, n.p); // 公車一個城市一次一件
      if (!fly.has(k)) { fly.add(k); get(n, k) }
    }
  }
  // 不是某一項資料的問題，是整個 TDX 或後端的問題
  function trouble(r) {
    if (r.error === 'busy') F.hold = Math.max(F.hold, now() + Math.max(3, r.wait || 20) * 1000);
    else if (LOCKED.includes(r.error)) { if (!F.stop) { F.stop = r.error; locked(r.error) } }
    else if (r.error === 'noapi') { F.noapi = true; F.hold = now() + NOAPI }
    else if (r.error === 'offline' || r.error === 'down') { F.hold = Math.max(F.hold, now() + 15e3); F.tell = r.msg + '，稍後自動重試。' }
    else return false;
    return true;
  }
  async function get(n, k) {
    const r = await ask(n.q, n.p), t = now();
    fly.delete(k);
    if (r.raw) {
      if (now() >= F.hold) { F.tell = ''; F.noapi = false }
      try { D.put(n.q, n.p, r.raw, r.at, t); if (LASTS(n.q)) save(n.q, n.p, r.raw, r.at) } catch { D.miss(n.q, n.p, t, 6e5, '格式和預期不同') }
    } else if (!trouble(r)) D.miss(n.q, n.p, t, LASTS(n.q) ? 6e5 : 12e4, r.msg);
    changed(); pump();
  }

  // 只有按按鈕才會找走法。查到的記起來，同一組起訖點不再花點數
  const done = (f, state, msg) => { if (F.finding !== f) return; F.finding = state ? { ...f, state, msg } : null; changed(); pump() };
  async function find(A, B) {
    if (F.finding?.state === 'busy') return;
    const f = F.finding = { a: { lat: A.lat, lng: A.lng }, b: { lat: B.lat, lng: B.lng }, transient:!!(A.gps || B.gps), state: 'busy' };
    const left = () => Math.ceil((F.hold - now()) / 1000);
    if (F.stop) return done(f, 'fail');
    if (left() > 0) return done(f, 'fail', F.noapi ? '' : `${left()} 秒後再按一次。`);
    changed();
    const r = await ask('route', routeAsk(A, B, clock(now())));
    if (F.finding !== f) return; // 中途按了全部清除
    if (!r.raw) return trouble(r) ? done(f, 'fail', r.error === 'busy' ? `${left()} 秒後再按一次。` : '') : done(f, r.status === 404 ? 'none' : 'fail');
    let v;
    try { v = PARSE.route(r.raw) } catch { return done(f, 'fail') }
    if (!v.length) return done(f, 'none');
    D.saved = remember(D.saved, { a:f.a, b:f.b, at:now(), v, transient:f.transient }); D.v++;
    if (!f.transient) keepRoutes(D.saved.filter(x=>!x.transient));
    done(f, foundWays(D, A, B).length ? '' : 'none');
  }

  const unlock = () => { F.stop = ''; F.hold = 0; F.tell = ''; F.noapi = false };
  const reset = () => { unlock(); F.finding = null; D.clear() };
  // 還在等第一批資料嗎
  const waiting = () => {
    const { S, A, B } = look();
    if (!F.ready || loading.size > 0 || lacking(A, B).length > 0) return true;
    return !(S.departure > now()) && (Object.values(D.open).some(o => o.busy)
      || !F.stop && !F.noapi && (fly.size > 0 || now() >= F.hold && needs(D, S, A, B, clock(now())).length > 0));
  };
  return Object.assign(F, { pump, find, unlock, reset, waiting });
}
