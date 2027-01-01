import { dist, esc, bare } from './core.js';
import { loadPacks } from './api.js';
import { Pick, stations, matchPlaces, nearbyStops, choose, CITIES, stopPacks, stopPreview } from './journey.js';
import { icon } from './cards.js';

const $ = id => document.getElementById(id);
const places = { home:'家', work:'公司' };
const kind = (p,id) => id === 'home' || id === 'work' ? id : p?.kind || 'place';
const title = (p,id) => places[id] || p?.n || '常用地點';
export const shortcut = (p,id,edit=false) => '<button data-place="' + esc(id) + '">' + icon(kind(p,id)) +
  '<span><b>' + esc(title(p,id)) + '</b><small>' + esc(p?.detail || (p ? '地圖選點' : '設定位置')) + '</small></span>' +
  (edit ? '<span class="modify">' + (p ? '編輯' : '新增') + '</span>' : icon('arrow')) + '</button>';

export function placePicker({ d, state, refresh, changed, leave, retryBase, warm, showSettings }) {
  let session = null, trainCache, busCache, results = [];
  $('stopCity').innerHTML += Object.entries(CITIES).map(([id,name])=>'<option value="'+id+'">'+name+'</option>').join('');
  async function loadCity(retry = false) {
    if (!session) return;
    const active = session, area = $('stopCity').value;
    const revision = ++active.cityRevision;
    active.city = area; active.limit = 20; active.busFailed = false;
    active.busLoading = !!area;
    active.draft.search($('sq').value);
    search(); update();
    if (!area) return;
    await (retry === true ? retryBase() : warm());
    if (session !== active || revision !== active.cityRevision) return;
    const files = stopPacks(d,area);
    if (files.length) await loadPacks(d,files);
    if (session !== active || revision !== active.cityRevision) return;
    active.busFailed = files.some(k=>d.failed.has(k.f)) || !d.bus[area];
    active.busLoading = false;
    busCache = null;
    if (!active.draft.point) { search(); refresh() }
  }
  $('stopCity').onchange = () => loadCity();
  const rail = () => {
    const key = [d.get('tra-station'), ...Object.values(d.meta)];
    if (!trainCache || key.length !== trainCache.key.length || key.some((p,i)=>trainCache.key[i] !== p))
      trainCache = {key, rows:stations(d)};
    return trainCache.rows;
  };
  const buses = () => {
    const key = [session.city,...Object.values(d.bus)];
    if (!busCache || key.length !== busCache.key.length || key.some((p,i)=>busCache.key[i] !== p))
      busCache = { key,rows:nearbyStops(d,session.city) };
    return busCache.rows;
  };
  function update() {
    if (!session) return;
    const {draft, id} = session, p = draft.point;
    $('pointName').textContent = p?.n || '尚未選擇地點';
    $('where').textContent = p ? p.detail || '已選定地圖上的位置' : '選搜尋結果或點地圖';
    $('save').disabled = !p;
    $('area').hidden = !!p;
    $('pickName').hidden = !p || !!places[id] || !!p.ref && !id;
    $('kill').hidden = !id || !!places[id];
    refresh();
  }
  function search() {
    if (!session) return;
    const q = $('sq').value.trim();
    const warning = (session.railFailed ? '<button id="retryPlaces">部分車站資料載入失敗，重試</button>' : '') +
      (session.busFailed ? '<button id="retryCity">部分公車站牌載入失敗，請重試</button>' : '');
    if (!q) {
      results = [];
      $('matchText').textContent = session.busLoading ? '正在載入站牌…' : session.city ? '輸入站牌名稱，也可以選車站或點地圖。' :
        session.id ? '可輸入站名或直接在地圖上選擇。' : '常用地點';
      $('places').innerHTML = warning + (session.id ? '' : Object.entries(state().spots).map(([id,p])=>shortcut(p,id)).join(''));
      return;
    }
    const trains = matchPlaces(rail(),q);
    const stops = !session.busLoading && (q.length >= 2 || session.city) ? matchPlaces(buses(),q) : [];
    results = session.city ? [...stops,...trains] : [...trains,...stops];
    // 所有結果均可透過「顯示更多」取用；此處不預選同名車站。
    const count = Math.min(results.length,session.limit);
    $('matchText').textContent = session.busLoading ? '正在載入站牌…' : results.length ? '找到 ' + results.length + ' 個地點，請選擇站別' :
      session.loading ? '正在載入車站資料…' : warning ? '部分資料尚未載入，可重試或改點地圖。' : '查無相符車站。可縮短站名、選擇公車縣市或改點地圖。';
    $('places').innerHTML = warning + results.slice(0,count).map((p,i) =>
      '<button data-choice="' + i + '">' + (p.kind === 'bus' && session.city && stops.length <= 20 ? '<span class="stopIndex" aria-hidden="true">'+(i+1)+'</span>' : icon(p.kind)) + '<span><b>' + esc(p.n) + '</b><small>' + esc(p.detail) +
      '</small></span>' + icon('arrow') + '</button>').join('') +
      (count < results.length ? '<button id="morePlaces">顯示更多地點</button>' : '');
  }
  async function prepare(retry=false) {
    const current = session;
    current.loading = true;
    await (retry ? retryBase() : warm());
    if (current !== session) return;
    const list = (d.index || []).filter(k => (k.kind === 'metro' || k.kind === 'tra') && !d.loaded.has(k.f));
    if (list.length) await loadPacks(d,list);
    if (session !== current) return;
    trainCache = null;
    current.railFailed = ['index','rail'].some(k=>d.failed.has(k)) || list.some(k => d.failed.has(k.f));
    current.loading = false;
    if (!current.draft.point) { search(); refresh() }
    if (retry && current.city && current.busFailed && d.index && !current.draft.point) loadCity();
  }
  function select(p) {
    if (!session) return;
    session.draft.select(p);
    $('sq').value = p.n;
    $('matchText').textContent = '已選擇' + p.n;
    $('places').innerHTML = '<button id="reselect">' + icon('back') + '重新選擇地點</button>';
    $('options').scrollTop = 0;
    $('sq').blur();
    update();
  }
  function mapPoint(p) {
    if (!session) return;
    let at, best = 850;
    for (const s of rail()) {
      const m = dist(s,p);
      if (m < best) { best = m; at = s }
    }
    const desc = p.lat.toFixed(5) + '，' + p.lng.toFixed(5);
    select({ ...p, n:at ? at.n + '附近' : '地圖選點', detail: (at ? '距' + at.n + '約 ' + Math.round(best) + ' 公尺 · ' : '') + desc });
  }
  function start(side, point, id='', settings=false) {
    const s = state();
    session = { side, draft:new Pick(), id, settings, limit:20, city:'', cityRevision:0 };
    $('stopCity').value = '';
    $('pickTitle').textContent = id ? '設定' + title(s.spots[id],id) : side === 'from' ? '選擇起點' : '選擇終點';
    $('save').textContent = id && settings ? '儲存' : '用這裡';
    $('sq').value = '';
    $('nm').value = id && !places[id] ? s.spots[id]?.n || '' : '';
    $('nm').placeholder = id ? '常用地點名稱' : '存成常用地點（名稱選填）';
    $('routesHead').hidden = $('results').hidden = $('toolbar').hidden = true;
    $('pickHead').hidden = $('picker').hidden = false;
    document.body.dataset.stage = 'picking';
    document.body.dataset.sheet = 'split';
    $('options').scrollTop = 0;
    search(); update();
    prepare();
    if (point) mapPoint(point);
    else if (id && s.spots[id]) select(s.spots[id]);
    else $('sq').focus({ preventScroll:true });
  }
  function close(modified=false) {
    if (!session) return;
    const {side,settings} = session;
    session = null;
    $('pickHead').hidden = $('picker').hidden = true;
    $('routesHead').hidden = $('results').hidden = false;
    if (modified) changed(); else leave();
    if (settings) showSettings();
    else $(side === 'from' ? 'from' : 'dest').focus({preventScroll:true});
  }
  $('sq').oninput = () => {
    if (!session) return;
    session.limit = 20;
    session.draft.search($('sq').value);
    if (!session.id) $('nm').value = '';
    $('options').scrollTop = 0;
    search(); update();
  };
  $('sq').onkeydown = e => {
    if (e.isComposing || e.key !== 'Enter' || !session) return;
    e.preventDefault();
    const first = $('places').querySelector('[data-choice]');
    const matches = results.filter(p => bare(p.n) === bare($('sq').value));
    if (first && (matches.length === 1 || results.length === 1)) select(matches[0] || results[0]);
    else first?.focus();
  };
  $('places').onclick = e => {
    const b = e.target.closest('button'); if (!b || !session) return;
    if (b.id === 'retryCity') { b.disabled = true; loadCity(true); return }
    if (b.id === 'retryPlaces') { b.disabled = true; prepare(true); return }
    if (b.id === 'morePlaces') { session.limit += 20; search(); return }
    if (b.id === 'reselect') {
      $('sq').value = ''; $('sq').oninput(); $('sq').focus(); return;
    }
    const {choice,place} = b.dataset;
    if (choice != null) return select(results[+choice]);
    if (!place) return;
    const s = state();
    if (!s.spots[place]) return start(session.side,null,place);
    choose(s,session.side,s.spots[place]); close(true);
  };
  $('save').onclick = () => {
    if (!session?.draft.point) return;
    const s = state(), {side,settings} = session;
    let p = session.draft.point, id = session.id;
    const name = $('nm').value.trim();
    if (!id && name) id = 'u' + Date.now();
    if (id) {
      const n = places[id] || name || p.n;
      p = { ...p, n, detail:p.gps ? '已儲存的位置' : p.n === n ? p.detail : p.n + (p.detail ? ' · ' + p.detail : ''), ref:id, gps:false };
      s.spots[id] = p;
      for (const k of ['from','to']) if (s[k]?.ref === id) choose(s,k,p);
    }
    if (!settings) choose(s,side,p);
    close(true);
  };
  $('kill').onclick = () => {
    const id = session?.id, s = state();
    if (!id || places[id] || !confirm('移除這個常用地點？本次行程的座標會保留。')) return;
    delete s.spots[id];
    for (const k of ['from','to']) if (s[k]?.ref === id) s[k].ref = '';
    close(true);
  };
  $('cancel').onclick = () => close();
  document.addEventListener('keydown',e => { if (session && e.key === 'Escape' && !e.isComposing) close() });
  $('here').onclick = () => {
    if (!session) return;
    const {draft} = session, revision = draft.search('');
    $('sq').value = ''; search(); update();
    $('where').textContent = '定位中…';
    const fail = () => {
      if (session?.draft === draft && revision === draft.revision) $('where').textContent = '無法定位，可輸入車站或點地圖。';
    };
    if (!navigator.geolocation) return fail();
    navigator.geolocation.getCurrentPosition(p => {
      if (session?.draft !== draft || revision !== draft.revision) return;
      select({n:'目前位置',lat:p.coords.latitude,lng:p.coords.longitude,detail:'定位快照 · 本次使用',gps:true});
    },fail,{enableHighAccuracy:true,timeout:12000,maximumAge:30000});
  };
  return { start, mapPoint,
    get preview() { return session && !session.draft.point ? stopPreview(d.index,session.city,results) : null },
    previewStop:i=>{ const p=session && !session.draft.point && results[i]; if(p?.kind==='bus') select(p) },
    get active() { return session !== null }, get point() { return session?.draft.point } };
}
