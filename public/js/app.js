import { esc, hm, by, bare, dist, clock, Data, plan, needs, network, foundFor, busAreas, CITY, LASTS } from './core.js';
import { ask, openEta, load, loadPacks, save, wipe, refreshStops, getPass, setPass } from './api.js';
import { feeder } from './feed.js';
import { paint } from './scene.js';

const $ = i => document.getElementById(i), KEY = 'commute-1', ROUTES = 'commute-routes';
const fresh = () => ({ from: 'home', to: 'work', loc: null, asked: false, max: 15, buf: 2, om: true, ob: true, ot: true, pin: [], walk: {}, open: '', spots: { home: null, work: null }, tmp: null });
let S = fresh(), mode = 'from', me = null, more = false, tell = '', editing = null;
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
function hero(v, c, A) {
  const say = (big, why) => { set('big', big); set('why', why); paint($('scene'), '') };
  const miss = [S.from, S.to].find(i => i !== 'loc' && !place(i).at);
  if (miss) return say(`先選${NAME[miss] || '地點'}的位置`, `<button class="pri" data-do="${miss}">在地圖上選</button>`);
  if (!A) return say('正在找你的位置', '<span>找不到的話，可以改從「家」出發。</span>');
  const o = v.best;
  if (!o) {
    if (F.waiting()) return say('正在抓班次', '<span>第一次查這條路線會久一點。</span>');
    return say(v.all.length ? '沒有符合設定的走法' : '附近找不到車', `<span>${v.none.length ? '現在沒有搭得到的班次。' : v.all.length ? '到設定放寬走路時間，或多開一種車。' : '到設定把「走到站最多」調大試試。'}</span>`);
  }
  $('hd').style.setProperty('--field', o.legs[0]?.c || '#0067ae'); paint($('scene'), o.kind);
  const g = o.leave - c.now;
  set('big', `<span class="n">${hm(o.arr)}</span>到${esc(place(S.to).n)}`);
  set('why', `<span class="cd${g <= 2 ? ' now' : ''}">${g <= 0 ? '現在就出門' : g + ' 分鐘後出門'}</span><span>${o.legs.length ? esc(by(o.nm)) : '用走的'}</span>` + (o !== v.ok[0] ? `<span class="sub" style="color:inherit">比最早的晚 ${o.arr - v.ok[0].arr} 分鐘，但時間比較準</span>` : ''));
}
function item(o, v, c) {
  const op = S.open === o.key, late = o.arr - v.ok[0].arr, col = o.legs[0]?.c || '#51666f';
  const seg = (m, cls, i, k) => `<span class="n ${cls}" style="flex:${Math.max(1, m)} 1 40px${k ? ';--c:' + k : ''}">${ic(i)}${m}</span>`;
  const segs = seg(o.w, '', 'walk') + (o.legs.length ? (S.buf ? seg(S.buf, '', 'clock') : '') + o.legs.map((l, i) => (i ? seg(l.tr, '', 'clock') : '') + seg(l.d, 'go', lic[l.k], l.c)).join('') + seg(o.e, '', 'walk') : '');
  const steps = o.legs.length ? [[o.leave, `出門，走 ${o.w} 分鐘到${esc(o.legs[0].x)}`]] : [[c.now, `走 ${o.w} 分鐘`]];
  const change = (p, l) => p.y === l.x || l.k !== 'bus' && bare(p.y) === bare(l.x) ? '轉乘和等車，' : `走到${esc(l.k === 'metro' ? '捷運' + l.x.replace(/站$/, '') + '站' : l.x)}轉車，連等車`; // 不在同一個地方上車時，要寫去哪裡搭；公車站牌常有好幾支，名字照寫
  o.legs.forEach((l, i) => { if (i) steps.push([l.at - l.tr, `${change(o.legs[i - 1], l)}約 ${l.tr} 分鐘`]); steps.push([l.at, `${esc(by(l.nm))}${l.note ? `（${esc(l.note)}）` : ''}到${esc(l.y)}，${l.d} 分鐘`, l.c]) });
  if (o.legs.length) steps.push([o.off, `下車，走 ${o.e} 分鐘`]);
  steps.push([o.arr, `到${esc(place(S.to).n)}`]);
  const dot = { 即時: '', 推算: ' est', 時刻表: ' tt' }[o.live], inn = o.board - c.now, miss = o.legs.length && o.board !== o.next && o.next < o.board;
  const foot = !o.legs.length ? '不用等車' : `<span class="dot${dot}"></span>${inn <= 0 ? '現在進站' : (o.wait ? '約 ' : '') + inn + ' 分後進站'}，${o.live}${miss ? `<br><span class="sub">${o.next - c.now <= 0 ? '正在進站' : o.next - c.now + ' 分後'}那班趕不上</span>` : ''}${o.pm ? `<br><span class="sub">看路況，約 ${hm(o.arr - o.pm)} 到 ${hm(o.arr + o.pm)} 抵達</span>` : ''}`;
  return `<li class="${o === v.best ? 'best' : ''}" style="--c:${col}"><button class="head" data-open="${esc(o.key)}" aria-expanded="${op}"><span class="ic">${ic(mic[o.kind])}</span><span><h3>${esc(o.nm)}${o === v.best ? '<span class="tag">建議</span>' : ''}</h3><span class="sub">${o.leave <= c.now ? '現在就出門' : hm(o.leave) + ' 前出門'}</span></span><span class="n">${hm(o.arr)}<small>${late ? '晚 ' + late + ' 分' : '最早到'}</small></span></button>
<div class="segs${o.legs.length > 2 ? ' many' : ''}" role="img" aria-label="走 ${o.w} 分鐘${o.legs.length ? `，搭車 ${o.ride} 分鐘，再走 ${o.e} 分鐘` : ''}">${segs}</div>
<div class="foot"><p>${foot}</p><button class="pin" data-pin="${esc(o.kind + o.nm)}" aria-pressed="${o.pinned}" aria-label="${o.pinned ? '取消釘選' : '釘在最上面'}">${ic('pin')}</button></div>
${op ? `<ol class="steps">${steps.map(s => `<li${s[2] ? ` class="r" style="--c:${s[2]}"` : ''}><b class="n">${hm(s[0])}</b><span>${s[1]}</span></li>`).join('')}</ol>${o.wk ? `<div class="adj"><span>你走到站要幾分鐘</span><span class="num"><button data-w="${esc(o.wk)}" data-v="${o.w - 1}" aria-label="減少">−</button><output class="n">${o.w} 分</output><button data-w="${esc(o.wk)}" data-v="${o.w + 1}" aria-label="增加">+</button></span></div>` : ''}` : ''}</li>`;
}
function draw() {
  const c = clock(), A = place(S.from), B = place(S.to), can = A.at && B.at;
  const v = can ? plan(D, S, A.at, B.at, fromKey(), c) : { all: [], ok: [], far: [], none: [], off: 0 };
  const nr = S.from === 'loc' && me ? station(me) : '';
  set('from', `<small>從</small><b>${esc(A.n)}${nr ? `（${esc(nr)}附近）` : ''}</b>`);
  set('dest', `<small>到</small><b>${esc(B.n)}</b>`);
  const ids = Object.keys(S.spots); if (!ids.includes(S.to)) ids.push(S.to);
  set('to', ids.map(i => `<button data-to="${esc(i)}" aria-pressed="${i === S.to}">${ic(pic(i))}${esc(place(i).n)}</button>`).join(''));
  hero(v, c, A.at);
  $('ask').hidden = S.asked;
  const note = notice(); $('tell').hidden = !note; set('tell', note);
  const rows = [...v.ok.filter(o => o.pinned), ...v.ok.filter(o => !o.pinned)], top = more ? rows : rows.slice(0, 5);
  if (v.best && !top.includes(v.best)) top.push(v.best);
  set('list', top.map(o => item(o, v, c)).join(''));
  $('more').hidden = rows.length <= top.length; $('more').textContent = `再看 ${rows.length - top.length} 種走法`;
  finder(A.at, B.at);
  const m = [], lack = can && !F.stop && !F.noapi ? needs(D, S, A.at, B.at, c).filter(n => LASTS(n.q) && !D.row(n.q, n.p)?.v).length : 0;
  if (lack) m.push(`還有 ${lack} 項資料在抓，TDX 每分鐘限 5 次，先用手邊的算。`);
  if (v.none.length) m.push(v.none.slice(0, 4).map(o => `${o.nm}：${o.why}`).join('；') + '。');
  if (v.far.length) m.push(`${v.far.map(o => o.nm).join('、')}要走超過 ${S.max} 分鐘，沒有列出來。`);
  if (v.off) m.push(`你關掉的車種有 ${v.off} 種走法沒有列出來。`);
  const at = Math.max(0, ...[...D.m].filter(([k]) => /^(metro-live|bus-eta)/.test(k)).map(([, r]) => r.v ? r.at : 0), ...Object.values(D.eta).map(e => e.at));
  if (at && c.ms - at < 36e5) m.push(`即時資料 ${hm(clock(at).min)} 更新。`);
  $('msg').textContent = m.join('');
  for (const i of ['om', 'ob', 'ot']) $(i).checked = S[i];
  $('oloc').checked = S.loc === true; $('vmax').textContent = S.max + ' 分'; $('vbuf').textContent = S.buf + ' 分';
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
  S.open = ''; more = false; if ($('dp').open) $('dp').close(); redo();
}

/* ---- 地圖 ---- */
let map = null, spot = null, lib = null;
const center = () => map ? (({ lat, lng }) => ({ lat, lng }))(map.getCenter()) : spot;
const show = () => { const p = center(), n = p && station(p); $('where').textContent = p ? n ? `圖釘在${n.replace(/站$/, "")}站附近，直線 ${Math.round(dist(p, stations().find(s => s.name === n)))} 公尺` : '拖動地圖，把圖釘對準位置' : '' };
const move = (p, z) => { spot = p; map?.setView([p.lat, p.lng], z || 17); show() };
const getLib = () => lib ||= new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'vendor/leaflet.js'; s.onload = ok; s.onerror = () => { lib = null; no() }; document.head.append(s) });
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
      map = window.L.map('map', { zoomControl: true, attributionControl: true });
      map.attributionControl.setPrefix(false);
      let layer = 'EMAP';
      const tiles = window.L.tileLayer('https://wmts.nlsc.gov.tw/wmts/{layer}/default/GoogleMapsCompatible/{z}/{y}/{x}', { layer, maxZoom: 19, attribution: '地圖：國土測繪中心' }).addTo(map);
      tiles.on('tileerror', () => { if (layer === 'EMAP') { layer = tiles.options.layer = 'EMAP5_OPENDATA'; tiles.redraw() } else $('where').textContent = '地圖載不出來，可以改用現在的位置或車站名。' });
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
$('swap').onclick = () => { const a = S.from === 'loc' ? other(S.to) : S.from; S.from = S.to; S.to = a; S.open = ''; redo() };
$('yes').onclick = () => { locOn(); draw() }; $('no').onclick = () => { locOff(); redo() };
$('why').onclick = $('tell').onclick = e => { const d = e.target.closest('[data-do]')?.dataset.do; if (d === 'pass') askPass(false); else if (d) edit(d) };
$('find').onclick = () => { if (F.stop === 'pass') return askPass(false); const A = place(S.from).at, B = place(S.to).at; if (A && B) F.find(A, B) };
$('more').onclick = () => { more = true; draw() };
$('to').onclick = e => { const b = e.target.closest('button'); if (b) { mode = 'to'; choose(b.dataset.to) } };
$('list').onclick = e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if (d.open) S.open = S.open === d.open ? '' : d.open;
  if (d.pin) S.pin = S.pin.includes(d.pin) ? S.pin.filter(x => x !== d.pin) : [...S.pin, d.pin];
  if (d.w) S.walk[d.w] = Math.min(30, Math.max(1, +d.v));
  draw();
  const q = d.open ? `[data-open="${CSS.escape(d.open)}"]` : d.pin ? `[data-pin="${CSS.escape(d.pin)}"]` : `[data-w="${CSS.escape(d.w)}"][aria-label="${b.getAttribute('aria-label')}"]`;
  $('list').querySelector(q)?.focus({ preventScroll: true });
};
$('places').onclick = e => { const b = e.target.closest('button'); if (!b) return; b.dataset.edit ? edit(b.dataset.edit) : choose(b.dataset.p) };
$('sq').oninput = e => { const v = bare(e.target.value.trim()), s = v && stations().find(x => [v, v.replace(/站$/, ''), v.replace(/(火車|車)站$/, '')].includes(bare(x.name))); if (s) move({ lat: s.lat, lng: s.lng }, 17) };
$('here').onclick = async () => { $('where').textContent = '正在找你的位置'; try { move(await where(), 18) } catch { $('where').textContent = '抓不到現在的位置，可以拖動地圖或輸入車站名。' } };
$('save').onclick = store;
$('kill').onclick = () => { const id = editing; delete S.spots[id]; if (S.to === id) S.to = S.from === 'work' ? 'home' : 'work'; if (S.from === id) S.from = other(S.to); $('dm').close(); if ($('dp').open) rowsFor(); redo() };
$('oloc').onchange = e => { e.target.checked ? locOn() : locOff(); redo() };
for (const i of ['om', 'ob', 'ot']) $(i).onchange = e => { S[i] = e.target.checked; redo() };
$('ds').addEventListener('click', e => { const b = e.target.closest('[data-n]'); if (!b) return; const n = b.dataset.n; S[n] = Math.min(n === 'max' ? 30 : 10, Math.max(n === 'max' ? 3 : 0, S[n] + +b.dataset.d)); redo() });
$('reset').onclick = async () => { if (!confirm('家、公司和所有設定都會清掉，確定嗎？')) return; S = fresh(); me = null; tell = ''; F.ready = false; F.reset(); try { localStorage.removeItem(ROUTES) } catch {} await wipe(); await load(D); F.ready = true; $('ds').close(); redo(); scrollTo(0, 0) };
for (const d of [$('dp'), $('ds'), $('dm'), $('dk')]) d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-x]')) d.close() });

/* ---- 開始 ---- */
try { const s = JSON.parse(localStorage.getItem(KEY)); if (s?.spots) S = { ...fresh(), ...s, open: '', spots: { home: null, work: null, ...s.spots } } } catch {}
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
