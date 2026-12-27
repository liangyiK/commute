import { esc, hm, by, bare, dist, clock, Data, plan, shape, needs, network, foundFor, busAreas, CITY, LASTS } from './core.js';
import { ask, openEta, load, loadPacks, save, wipe, refreshStops, getPass, setPass } from './api.js';
import { feeder } from './feed.js';

const $ = i => document.getElementById(i), KEY = 'commute-1', ROUTES = 'commute-routes';
const fresh = () => ({ from: 'home', to: 'work', loc: null, asked: false, max: 15, buf: 2, om: true, ob: true, ot: true, pin: [], walk: {}, open: '', show: 'all', map: false, spots: { home: null, work: null }, tmp: null });
let S = fresh(), mode = 'from', me = null, more = false, only = '', tell = '', editing = null; // only 是只看某一個上車站
const D = new Data(), html = new Map();

/* ---- 小工具 ---- */
const set = (id, h) => { if (html.get(id) !== h) { html.set(id, h); $(id).innerHTML = h } }; // 內容沒變就不重畫，免得手指按到一半跳掉
const ic = k => `<svg class="i" aria-hidden="true"><use href="#i-${k}"/></svg>`;
const pic = id => ({ loc: 'loc', home: 'home', work: 'work' })[id] || 'place';
const mic = { 捷運: 'metro', 公車: 'bus', 臺鐵: 'rail', 走路: 'walk' }, lic = { metro: 'metro', bus: 'bus', rail: 'rail' };
const NAME = { home: '家', work: '公司', loc: '目前位置' };
const place = id => { const p = id === 'loc' ? me : id === 'tmp' ? S.tmp : S.spots[id]; return { id, n: NAME[id] || p?.n || '地圖上的位置', at: p && Number.isFinite(p.lat) ? { lat: p.lat, lng: p.lng } : null } };
// 捷運站加上臺鐵站；同名的只留捷運站
const stations = () => { const M = network(D).all, had = new Set(M.map(s => bare(s.name))); return [...M, ...(D.get('tra-station') || []).filter(s => !had.has(bare(s.name)))] };
const station = p => { let b = null; for (const s of stations()) { const m = dist(p, s); if (m < (b?.m ?? 1500)) b = { m, n: s.name } } return b ? b.n : '' };
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(S)) } catch {} };
const fromKey = () => S.from === 'loc' && me ? me.lat.toFixed(3) + ',' + me.lng.toFixed(3) : S.from;

/* ---- 抓資料：什麼時候抓什麼寫在 feed.js ---- */
const F = feeder({
  D, ask, openEta, save,
  loadPacks: (d, list, at) => loadPacks(d, list, at).then(() => { refreshStops(d).then(draw) }),
  look: () => ({ S, A: place(S.from).at, B: place(S.to).at, hidden: document.hidden }),
  changed: () => draw(),
  keepRoutes: v => { try { localStorage.setItem(ROUTES, JSON.stringify(v)) } catch {} },
  locked: why => { if (why === 'pass') askPass(!!getPass()) },
});

/* ---- 畫面 ---- */
const STOP = { nopass: '網站還沒設定通行碼，到 Cloudflare 加上 SITE_PASS，再重新部署一次。', nokey: '網站還沒放 TDX 金鑰，到 Cloudflare 加上 TDX_ID 和 TDX_SECRET，再重新部署一次。', key: 'TDX 不收這組金鑰，檢查 TDX_ID 和 TDX_SECRET 有沒有貼錯。', pass: '還沒輸入正確的通行碼。', noapi: '網站後端沒有回應，晚一點會再試。' };
// TDX 用不了時，說清楚少了什麼。公車到站和內建的時刻表不受影響
function notice() {
  const why = STOP[F.stop || (F.noapi ? 'noapi' : '')], out = [tell, F.tell].filter(Boolean).map(esc);
  const far = busAreas(D).some(c => !CITY.includes(c)) ? '雙北以外的公車看時刻表。' : '';
  const lost = D.trains ? '少了捷運倒數、臺鐵誤點和「找更多走法」。臺鐵班次看時刻表。' : '少了捷運倒數、臺鐵班次和「找更多走法」。';
  if (why) out.push(esc(why) + (D.get('metro-timetable', { sys: 'TRTC' }) ? '公車到站和捷運時刻表照常顯示，' + lost + far : '公車到站照常顯示，捷運和臺鐵暫時沒有。' + far));
  if (F.stop === 'pass') out.push('<button class="pri" data-do="pass">輸入通行碼</button>');
  return out.join('<br>');
}
const SHOW = { all: '全部', pin: '常搭', bus: '公車', metro: '捷運', rail: '臺鐵', mix: '公車轉乘' };
const fits = (o, k) => k === 'all' || (k === 'pin' ? o.pinned : o.cat === k);
// 公車每條路線固定一種顏色，清單和地圖才對得起來；捷運用官方的線色
const PAINT = ['#006d64', '#b0490f', '#6b4fb3', '#2b6cb0', '#a0307a', '#567300', '#8a5a00', '#0b7285'];
const color = l => l?.k === 'bus' ? PAINT[[...l.nm].reduce((h, x) => h * 31 + x.charCodeAt() >>> 0, 7) % 8] : l?.c || '#51666f';
const stop = l => l.k === 'metro' ? '捷運' + l.x.replace(/站$/, '') + '站' : l.k === 'rail' ? l.x.replace(/(車站|站)$/, '') + '車站' : l.x;
const from = o => o.legs.length ? stop(o.legs[0]) : '';
const left = (t, c) => t <= c.now ? '進站中' : t - c.now < 60 ? t - c.now + ' 分' : hm(t);
const BIG = /(\d[\d:]*)/;

// 還不能列清單時說明原因；能列就只寫有幾種
function head(v, seen, A) {
  const say = (big, why = '') => { set('big', big); set('why', why); $('why').hidden = !why };
  const miss = [S.from, S.to].find(i => i !== 'loc' && !place(i).at);
  if (miss) return say(`先選${NAME[miss] || '地點'}的位置`, `<button class="pri" data-do="${miss}">在地圖上選</button>`);
  if (!A) return say('正在找你的位置', '<span>找不到的話，可以改從「家」出發。</span>');
  if (!v.ok.length) return F.waiting() ? say('正在抓班次', '<span>第一次查這條路線會久一點。</span>') : say('現在沒有車', `<span>${v.none.length ? '附近的路線現在都沒有車。' : '到設定把「走到站最多」調大試試。'}</span>`);
  if (!seen.length) return say(S.show === 'pin' ? '這段路沒有你常搭的車' : '這段路沒有' + SHOW[S.show], '<button class="pri" data-do="all">看全部</button>');
  say(`${seen.length} 種走法`);
}
function item(o, c) {
  const op = S.open === o.key, l = o.legs[0], [x, ...later] = o.times, col = color(l);
  if (!l) return `<li style="--c:${col}"><div class="head"><span class="ic">${ic('walk')}</span><span class="mid"><h3>走路</h3><span class="sub">不用等車</span></span><span class="cd"><span><b class="n">${o.w}</b> 分</span></span></div></li>`;
  const big = x ? left(x.t, c).replace(BIG, '<b class="n">$1</b>') : o.every ? `<small>約每</small> <b class="n">${o.every}</b> 分` : `<b class="n">${hm(o.board)}</b>`;
  const near = later.every(y => y.t - c.now < 60), next = later.length ? '再來 ' + (near ? later.map(y => y.t - c.now).join('、') + ' 分' : later.map(y => left(y.t, c)).join('、')) : x && o.every ? `再來約每 ${o.every} 分` : x ? '後面還不知道' : '看班距估的';
  const dot = { 即時: '', 推算: ' est', 時刻表: ' tt' }[x?.src || '推算'];
  return `<li style="--c:${col}"><button class="head" data-open="${esc(o.key)}" aria-expanded="${op}"><span class="ic">${ic(mic[o.kind])}</span><span class="mid"><h3>${esc(o.nm)}</h3><span class="sub">${esc(from(o))}<br>走 ${o.w} 分，${o.legs.length > 1 ? '含轉車' : '搭'} ${o.ride} 分</span></span><span class="cd"><span><i class="dot${dot}"></i>${big}</span><small>${next}</small></span></button>${op ? more1(o, c, col) : ''}</li>`;
}
function more1(o, c, col) {
  const cars = o.legs.length === 1 && o.times.length ? `<ul class="cars">${o.times.map(x => `<li><b class="n">${hm(x.t)}</b><span>${x.t <= c.now ? '進站中' : x.t - c.now + ' 分後'}，${esc(x.note && x.note !== x.src ? x.note + '，' + x.src : x.src)}</span><span>約 <b class="n">${hm(x.arr)}</b> 到</span></li>`).join('')}</ul>` : '';
  const steps = [], change = (p, l) => p.y === l.x || l.k !== 'bus' && bare(p.y) === bare(l.x) ? '轉乘和等車，' : `走到${esc(stop(l))}轉車，連等車`; // 不在同一個地方上車時，要寫去哪裡搭
  o.legs.forEach((l, i) => { if (i) steps.push([l.at - l.tr, `${change(o.legs[i - 1], l)}約 ${l.tr} 分鐘`]); steps.push([l.at, `在${esc(stop(l))}搭${esc(by(l.nm).replace(/^搭/, ''))}${l.note && l.note !== l.src ? `（${esc(l.note)}）` : ''}到${esc(l.y)}，${l.d} 分鐘${l.src ? '' : '，等車先抓 8 分鐘'}`, color(l)]) });
  steps.push([o.off, `下車，走 ${o.e} 分鐘`], [o.arr, `到${esc(place(S.to).n)}`]);
  return `<div class="det">${cars}<ol class="steps">${steps.map(s => `<li${s[2] ? ` class="r" style="--c:${s[2]}"` : ''}><b class="n">${hm(s[0])}</b><span>${s[1]}</span></li>`).join('')}</ol><div class="btns"><button class="sec" data-pin="${esc(o.kind + o.nm)}" aria-pressed="${o.pinned}">${ic('pin')}${o.pinned ? '取消常搭' : '設成常搭'}</button><button class="sec see" data-see="1">在地圖上看</button></div>${o.wk ? `<div class="adj"><span>你走到站要幾分鐘</span><span class="num"><button data-w="${esc(o.wk)}" data-v="${o.w - 1}" aria-label="減少">−</button><output class="n">${o.w} 分</output><button data-w="${esc(o.wk)}" data-v="${o.w + 1}" aria-label="增加">+</button></span></div>` : ''}</div>`;
}
function draw() {
  const c = clock(), A = place(S.from), B = place(S.to), can = A.at && B.at;
  const v = can ? plan(D, S, A.at, B.at, fromKey(), c) : { all: [], ok: [], far: [], none: [] };
  const nr = S.from === 'loc' && me ? station(me) : '';
  set('from', `<small>從</small><b>${esc(A.n)}${nr ? `（${esc(nr)}附近）` : ''}</b>`);
  set('dest', `<small>到</small><b>${esc(B.n)}</b>`);
  const ids = Object.keys(S.spots); if (!ids.includes(S.to)) ids.push(S.to);
  set('to', ids.map(i => `<button data-to="${esc(i)}" aria-pressed="${i === S.to}">${ic(pic(i))}${esc(place(i).n)}</button>`).join(''));
  $('ask').hidden = S.asked;
  const note = notice(); $('tell').hidden = !note; set('tell', note);
  // 快來的排前面，常搭的再往前。要挑哪一班由你決定，走過去來不及的也照列
  const rows = [...v.ok].sort((a, b) => b.pinned - a.pinned || a.soon - b.soon || a.arr - b.arr);
  if (only && !rows.some(o => from(o) === only)) only = '';
  const seen = rows.filter(o => fits(o, S.show) && (!only || from(o) === only)), direct = seen.filter(o => o.cat !== 'mix'), mix = seen.filter(o => o.cat === 'mix');
  head(v, seen, A.at);
  $('show').hidden = !rows.length;
  set('show', (only ? `<button data-only="" aria-pressed="true">只看${esc(only)} ✕</button>` : '') + Object.keys(SHOW).map(k => [k, rows.filter(o => fits(o, k)).length]).filter(([k, n]) => n || k === S.show).map(([k, n]) => `<button data-show="${k}" aria-pressed="${k === S.show}">${SHOW[k]} <span class="n">${n}</span></button>`).join(''));
  set('list', direct.map(o => item(o, c)).join('') + (mix.length && direct.length ? '<li class="gap"><h2>公車轉乘</h2></li>' : '') + mix.map(o => item(o, c)).join(''));
  $('more').hidden = !v.none.length; $('more').textContent = more ? '收起來' : `現在沒有車的 ${v.none.length} 條路線`; $('more').setAttribute('aria-expanded', more);
  $('nones').hidden = !more || !v.none.length; set('nones', more ? v.none.map(o => `<li><b>${esc(o.nm)}</b><span>${esc(o.why || '')}</span></li>`).join('') : '');
  finder(A.at, B.at);
  const m = [], lack = can && !F.stop && !F.noapi ? needs(D, S, A.at, B.at, c).filter(n => LASTS(n.q) && !D.row(n.q, n.p)?.v).length : 0;
  if (lack) m.push(`還有 ${lack} 項資料在抓，TDX 每分鐘限 5 次，先用手邊的算。`);
  if (v.far.length) m.push(`${v.far.map(o => o.nm).join('、')}要走超過 ${S.max} 分鐘，沒有列出來。`);
  const at = Math.max(0, ...[...D.m].filter(([k]) => /^(metro-live|bus-eta)/.test(k)).map(([, r]) => r.v ? r.at : 0), ...Object.values(D.eta).map(e => e.at));
  if (at && c.ms - at < 36e5) m.push(`即時資料 ${hm(clock(at).min)} 更新。`);
  $('msg').textContent = m.join(''); $('key').hidden = !seen.length;
  $('oloc').checked = S.loc === true; $('vmax').textContent = S.max + ' 分'; $('vbuf').textContent = S.buf + ' 分';
  $('mapb').hidden = !rows.length; $('mapb').textContent = S.map ? '收起地圖' : '看地圖';
  chart(seen, can ? A.at : null, B.at, c);
  keep();
}
// 「找更多走法」：只有按了才查
function finder(A, B) {
  const b = $('find'), off = !A || !B || F.stop && F.stop !== 'pass';
  b.hidden = $('findsay').hidden = !!off;
  if (off) return;
  const f = F.finding && dist(F.finding.a, A) < 150 && dist(F.finding.b, B) < 150 ? F.finding : null;
  b.disabled = F.finding?.state === 'busy';
  b.textContent = { busy: '查詢中', none: '查不到別的走法，再找一次', fail: '沒查成功，再找一次' }[f?.state] || (foundFor(D.saved, A, B) ? '重新找走法' : '找更多走法');
  $('findsay').textContent = f?.msg || '會用到 TDX 點數，每組起訖點查一次就會記住';
}
const redo = () => { draw(); F.pump() };

/* ---- 走法地圖：清單上有的全部畫出來 ---- */
const wide = matchMedia('(min-width:960px)');
let chartMap = null, ink = null, drawn = '', framed = '', whole = false, last = null;
const xy = p => [p.lat, p.lng];
async function chart(rows, A, B, c) {
  const on = !!(A && B && rows.length) && (wide.matches || S.map);
  $('pane').hidden = !on; last = on ? rows : null;
  if (!on) return;
  try { await getLib() } catch { return set('mapsay', '地圖載不出來，清單照常可以用。') }
  if (last !== rows) return; // 等地圖程式的時候又重畫過了
  const L = window.L;
  if (!chartMap) { chartMap = base('live', () => set('mapsay', '地圖底圖載不出來。')); ink = L.layerGroup().addTo(chartMap); chartMap.setView(xy(A), 15); chartMap.on('zoomend', () => { drawn = ''; if (last) draw() }) }
  chartMap.invalidateSize({ pan: false });
  const sel = rows.find(o => o.key === S.open), stops = new Map();
  for (const o of rows) if (o.legs.length) { const n = from(o), p = shape(D, o.legs[0])[0]; if (p) { if (!stops.has(n)) stops.set(n, { n, p, rows: [] }); stops.get(n).rows.push(o) } }
  // 點了某一種就看它的全程；沒點時先看附近的上車站
  const frame = [xy(A), xy(B), S.show, only, S.open, whole, wide.matches].join();
  if (frame !== framed) {
    framed = frame;
    const pts = sel ? [A, ...sel.legs.flatMap(l => shape(D, l)), B] : whole ? [A, ...rows.flatMap(o => o.legs.flatMap(l => shape(D, l))), B] : [A, ...[...stops.values()].map(s => s.p)];
    chartMap.fitBounds(pts.map(xy), { paddingTopLeft: [84, 130], paddingBottomRight: [84, 34], maxZoom: 17, animate: false });
  }
  $('whole').hidden = !!sel; $('whole').textContent = whole ? '看上車站' : '看全程';
  const list = [...stops.values()].map(s => ({ ...s, t: s.rows.map(o => [o.legs[0].nm, o.times[0] ? left(o.times[0].t, c) : o.every ? `約每 ${o.every} 分` : hm(o.board)]).filter((x, i, a) => a.findIndex(y => y[0] === x[0]) === i) }));
  const sig = frame + JSON.stringify([rows.map(o => o.key), list.map(s => [s.n, s.t])]);
  if (sig === drawn) return;
  drawn = sig; ink.clearLayers();
  const line = (pts, o) => L.polyline(pts.map(xy), { interactive: false, ...o }).addTo(ink);
  for (const o of [...rows].reverse()) for (const l of o.legs) {
    if (sel && o !== sel) continue;
    const pts = shape(D, l); if (pts.length < 2) continue;
    line(pts, { color: '#fff', weight: sel ? 10 : 7, opacity: .8 });
    line(pts, { color: color(l), weight: sel ? 6 : 4, opacity: .9, dashArray: l.k === 'rail' ? '10 8' : null, interactive: true }).on('click', () => { S.open = o.key; draw(); $('list').querySelector('[aria-expanded=true]')?.scrollIntoView({ block: 'nearest' }) });
  }
  if (sel) { let p = A; for (const l of sel.legs) { const q = shape(D, l); if (!q.length) continue; line([p, q[0]], { color: '#0c2b3d', weight: 4, dashArray: '1 8' }); p = q.at(-1) } line([p, B], { color: '#0c2b3d', weight: 4, dashArray: '1 8' }) }
  const mark = (p, html, cls, z = 0) => L.marker(xy(p), { icon: L.divIcon({ html, className: cls, iconSize: null }), zIndexOffset: z, keyboard: false });
  mark(A, ic(pic(S.from)), 'end', 500).addTo(ink); mark(B, ic(pic(S.to)), 'end', 500).addTo(ink); // 站牌標籤要疊在這兩個上面
  // 站牌擠在一起時，標籤會互相蓋住：快來的先放，放不下的只留一個點，放大地圖就會出現
  const taken = [];
  for (const s of list) {
    if (sel && !s.rows.includes(sel)) continue;
    const t = sel ? s.t.filter(x => x[0] === sel.legs[0].nm) : s.t, few = t.slice(0, 4), { x, y } = chartMap.latLngToContainerPoint(xy(s.p)), h = 34 + few.length * 20 + (t.length > 4 ? 18 : 0), box = [x - 78, y - h - 12, x + 78, y + 8];
    const free = !taken.some(b => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1]);
    if (free) taken.push(box);
    mark(s.p, free ? `<div class="flag"><strong>${esc(s.n)}</strong>${few.map(r => `<span><b>${esc(r[0])}</b><i>${esc(r[1])}</i></span>`).join('')}${t.length > 4 ? `<em>還有 ${t.length - 4} 條</em>` : ''}</div>` : `<div class="spot">${t.length}</div>`, 'at', free ? 2000 : 0).on('click', () => { only = only === s.n ? '' : s.n; S.open = ''; draw() }).addTo(ink);
  }
}

/* ---- 目前位置 ---- */
const other = id => id === 'home' ? 'work' : 'home';
const locOff = () => { S.loc = false; S.asked = true; if (S.from === 'loc') S.from = other(S.to) };
const locOn = () => { S.loc = true; S.asked = true; S.from = 'loc'; locate() };
const where = () => new Promise((ok, no) => navigator.geolocation ? navigator.geolocation.getCurrentPosition(p => ok({ lat: p.coords.latitude, lng: p.coords.longitude }), no, { enableHighAccuracy: true, timeout: 12e3, maximumAge: 3e4 }) : no({}));
async function locate() {
  try { const p = await where(); if (!me || dist(me, p) > 80) me = p; tell = '' } catch (e) {
    if (e.code === 1) { locOff(); tell = '瀏覽器沒有給定位權限，先從「家」出發。要用目前位置，請到瀏覽器設定允許定位。' }
    else if (!me) tell = '現在抓不到你的位置，可以點上面的起點改選地方。';
  }
  redo();
}

/* ---- 選地點 ---- */
function rowsFor() {
  $('dpt').textContent = mode === 'from' ? '從哪裡出發' : '要去哪裡';
  const L = mode === 'from' ? [['loc', me && S.loc ? (station(me) || '已定位') + (station(me) ? '附近' : '') : '點一下就允許']] : [];
  for (const i of Object.keys(S.spots)) { const p = place(i).at, n = p && station(p); L.push([i, p ? n ? n + '附近' : '' : '還沒設定', p ? '改位置' : '設定']) }
  $('places').innerHTML = L.map(r => `<div><button data-p="${esc(r[0])}"><span class="ic">${ic(pic(r[0]))}</span><b>${esc(place(r[0]).n)}</b><span>${esc(r[1])}</span></button>${r[2] ? `<button data-edit="${esc(r[0])}" aria-label="${esc(place(r[0]).n)}${r[2]}">${r[2]}</button>` : ''}</div>`).join('') + `<div><button data-edit="new"><span class="ic">${ic('place')}</span><b>在地圖上選別的地方</b></button></div>`;
}
const pick = m => { mode = m; rowsFor(); $('dp').showModal() };
function choose(id) {
  if (id === 'loc') { $('dp').close(); S.open = ''; if (S.to === 'loc') S.to = 'work'; S.from = 'loc'; return locOn(), draw() }
  if (!place(id).at) return edit(id);
  if (mode === 'from') { if (id === S.to) S.to = S.from === 'loc' ? other(id) : S.from; S.from = id }
  else { if (id === S.from) S.from = S.loc ? 'loc' : S.to; S.to = id }
  S.open = ''; more = false; only = ''; if ($('dp').open) $('dp').close(); redo();
}

/* ---- 地圖 ---- */
let map = null, spot = null, lib = null;
const center = () => map ? (({ lat, lng }) => ({ lat, lng }))(map.getCenter()) : spot;
const show = () => { const p = center(), n = p && station(p); $('where').textContent = p ? n ? `圖釘在${n.replace(/站$/, "")}站附近，直線 ${Math.round(dist(p, stations().find(s => s.name === n)))} 公尺` : '拖動地圖，把圖釘對準位置' : '' };
const move = (p, z) => { spot = p; map?.setView([p.lat, p.lng], z || 17); show() };
const getLib = () => lib ||= new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'vendor/leaflet.js'; s.onload = ok; s.onerror = () => { lib = null; no() }; document.head.append(s) });
function base(id, fail) {
  const m = window.L.map(id, { zoomControl: true, attributionControl: true });
  m.attributionControl.setPrefix(false);
  let layer = 'EMAP';
  const tiles = window.L.tileLayer('https://wmts.nlsc.gov.tw/wmts/{layer}/default/GoogleMapsCompatible/{z}/{y}/{x}', { layer, maxZoom: 19, attribution: '地圖：國土測繪中心' }).addTo(m);
  tiles.on('tileerror', () => { if (layer === 'EMAP') { layer = tiles.options.layer = 'EMAP5_OPENDATA'; tiles.redraw() } else fail() });
  return m;
}
async function edit(id) {
  editing = id;
  const isNew = id === 'new', own = !isNew && id !== 'home' && id !== 'work', p = isNew ? null : place(id).at;
  $('dmt').textContent = isNew ? '選一個地方' : place(id).n + '在哪裡';
  $('nmbox').hidden = !(isNew || own); $('nm').value = own ? place(id).n : ''; $('kill').hidden = !own; $('sq').value = '';
  const names = () => { $('sts').innerHTML = [...new Set(stations().map(s => s.name))].map(n => `<option value="${esc(n)}">`).join('') };
  names();
  // 要能跳到任何一個車站，選地點時把全部的捷運檔和臺鐵檔都載進來
  const lack = (D.index || []).filter(k => (k.kind === 'metro' || k.kind === 'tra') && !D.loaded.has(k.f));
  if (lack.length) loadPacks(D, lack).then(() => { names(); show() });
  spot = p || me || place('home').at || place('work').at || { lat: 25.0478, lng: 121.5170 };
  $('dm').showModal(); show();
  try {
    await getLib();
    if (!map) {
      map = base('map', () => { $('where').textContent = '地圖載不出來，可以改用現在的位置或車站名。' });
      map.on('moveend', show);
    }
    map.invalidateSize(); move(spot, p ? 17 : 15);
  } catch { $('where').textContent = '地圖載不出來，可以改用現在的位置或車站名。' }
}
function store() {
  const p = center(), n = $('nm').value.trim(); if (!p) return;
  let id = editing;
  if (id === 'new') { if (n) { id = 'u' + Date.now(); S.spots[id] = { n, ...p } } else { id = 'tmp'; S.tmp = { n: '地圖上的位置', ...p } } }
  else S.spots[id] = { n: NAME[id] || n || place(id).n, ...p };
  const was = editing; editing = null; $('dm').close();
  if (was === 'new' || !$('dp').open) { if (was === 'new') choose(id); else redo() } else { rowsFor(); redo() }
}

/* ---- 通行碼 ---- */
function askPass(wrong) { $('kerr').textContent = wrong ? '通行碼不對，再試一次。' : '就是你在 Cloudflare 設定的 SITE_PASS。'; if (!$('dk').open) $('dk').showModal() }
$('kf').onsubmit = e => { e.preventDefault(); const v = $('ki').value.trim(); if (!v) return; setPass(v); $('ki').value = ''; $('dk').close(); F.unlock(); redo() };

/* ---- 按鈕 ---- */
$('from').onclick = () => pick('from'); $('dest').onclick = () => pick('to'); $('set').onclick = () => $('ds').showModal();
$('swap').onclick = () => { const a = S.from === 'loc' ? other(S.to) : S.from; S.from = S.to; S.to = a; S.open = ''; only = ''; redo() };
$('yes').onclick = () => { locOn(); draw() }; $('no').onclick = () => { locOff(); redo() };
$('why').onclick = $('tell').onclick = e => { const d = e.target.closest('[data-do]')?.dataset.do; if (d === 'pass') askPass(false); else if (d === 'all') { S.show = 'all'; only = ''; draw() } else if (d) edit(d) };
$('find').onclick = () => { if (F.stop === 'pass') return askPass(false); const A = place(S.from).at, B = place(S.to).at; if (A && B) F.find(A, B) };
$('more').onclick = () => { more = !more; draw() };
$('show').onclick = e => { const d = e.target.closest('button')?.dataset; if (!d) return; if (d.show) S.show = d.show; else only = ''; S.open = ''; draw() };
$('mapb').onclick = () => { S.map = !S.map; draw() };
$('whole').onclick = () => { whole = !whole; draw() };
wide.onchange = () => draw();
$('to').onclick = e => { const b = e.target.closest('button'); if (b) { mode = 'to'; choose(b.dataset.to) } };
$('list').onclick = e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if (d.open) S.open = S.open === d.open ? '' : d.open;
  if (d.pin) S.pin = S.pin.includes(d.pin) ? S.pin.filter(x => x !== d.pin) : [...S.pin, d.pin];
  if (d.see) { S.map = true; scrollTo({ top: 0, behavior: 'smooth' }) }
  if (d.w) S.walk[d.w] = Math.min(30, Math.max(1, +d.v));
  draw();
  const q = d.open ? `[data-open="${CSS.escape(d.open)}"]` : d.see ? '[data-see]' : d.pin ? `[data-pin="${CSS.escape(d.pin)}"]` : `[data-w="${CSS.escape(d.w)}"][aria-label="${b.getAttribute('aria-label')}"]`;
  $('list').querySelector(q)?.focus({ preventScroll: true });
};
$('places').onclick = e => { const b = e.target.closest('button'); if (!b) return; b.dataset.edit ? edit(b.dataset.edit) : choose(b.dataset.p) };
$('sq').oninput = e => { const v = bare(e.target.value.trim()), s = v && stations().find(x => [v, v.replace(/站$/, ''), v.replace(/(火車|車)站$/, '')].includes(bare(x.name))); if (s) move({ lat: s.lat, lng: s.lng }, 17) };
$('here').onclick = async () => { $('where').textContent = '正在找你的位置'; try { move(await where(), 18) } catch { $('where').textContent = '抓不到現在的位置，可以拖動地圖或輸入車站名。' } };
$('save').onclick = store;
$('kill').onclick = () => { const id = editing; delete S.spots[id]; if (S.to === id) S.to = S.from === 'work' ? 'home' : 'work'; if (S.from === id) S.from = other(S.to); $('dm').close(); if ($('dp').open) rowsFor(); redo() };
$('oloc').onchange = e => { e.target.checked ? locOn() : locOff(); redo() };
$('ds').addEventListener('click', e => { const b = e.target.closest('[data-n]'); if (!b) return; const n = b.dataset.n; S[n] = Math.min(n === 'max' ? 30 : 10, Math.max(n === 'max' ? 3 : 0, S[n] + +b.dataset.d)); redo() });
$('reset').onclick = async () => { if (!confirm('家、公司和所有設定都會清掉，確定嗎？')) return; S = fresh(); me = null; tell = ''; F.ready = false; F.reset(); try { localStorage.removeItem(ROUTES) } catch {} await wipe(); await load(D); F.ready = true; $('ds').close(); redo(); scrollTo(0, 0) };
for (const d of [$('dp'), $('ds'), $('dm'), $('dk')]) d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-x]')) d.close() });

/* ---- 開始 ---- */
try { const s = JSON.parse(localStorage.getItem(KEY)); if (s?.spots) S = { ...fresh(), ...s, om: true, ob: true, ot: true, open: '', show: SHOW[s.show] ? s.show : 'all', spots: { home: null, work: null, ...s.spots } } } catch {}
try { const s = JSON.parse(localStorage.getItem(ROUTES)); if (Array.isArray(s)) D.saved = s } catch {}
if (S.from === 'tmp' && !S.tmp) S.from = 'home'; if (S.to === 'tmp' && !S.tmp || S.to === 'loc') S.to = 'work';
draw();
await load(D);
F.ready = true;
if (S.loc && S.from === 'loc') locate();
redo();
const renew = () => refreshStops(D).then(draw); // 站牌太舊就在背景更新
renew();
let beat = 0;
setInterval(() => { if (document.hidden) return; if (++beat % 60 === 0 && S.loc && S.from === 'loc') locate(); if (beat % 5 === 0) redo(); if (beat % 3600 === 0) renew() }, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (S.loc && S.from === 'loc') locate(); redo() } });
