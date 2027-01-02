import { Data, CITY, dist, esc, hm, plan, network } from './core.js';
import { load, loadPacks, ask, openEta, getPass, setPass, verifyPass, save, refreshStops, wipe } from './api.js';
import { feeder } from './feed.js';
import { restore, legacyPins, coverage, savedState, reverse, choose, pointKey, tripClock, atTaipei, localTime, failedPacks, orderRows, firstService, MODES, SORTS, SYSTEMS, CITIES } from './journey.js';
import { boarding, legTitle, card, icon, unavailable, comparison, compareTable, stationTitle } from './cards.js';
import { travelMap } from './map.js';
import { placePicker, shortcut } from './picker.js';

const $ = id => document.getElementById(id);
const KEY = 'commute-1', ROUTES = 'commute-routes';
const read = (key,fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback } catch { return fallback } };
const write = (key,value) => { try { localStorage.setItem(key,JSON.stringify(value)) } catch {} };
const set = (id,html) => {
  const box = $(id);
  if (memory.get(id) === html) return;
  memory.set(id,html); box.innerHTML = html;
};
const memory = new Map(), d = new Data();
let s = restore(read(KEY,{})), selected = '', only = '', notice = '', visible = [], tomorrow = null;
let access = getPass() ? '' : 'pass', picker, map, warm, beforePick = '', lastSoon = {};
let scrollTop = null, pairKeys = [], exampleRevision=0, authRevision=0, coverageNotes=[];
// 改搭只影響本次查詢，不變更出發時間或啟動新的即時請求。
const trains = new Map();
let inspect = '', limit = 4, allOthers = false, returnLevel = 1, returnTop = 0;
const routes = read(ROUTES,[]);
if (Array.isArray(routes)) d.saved = routes;
if (s.departure && s.departure <= Date.now()) s.departure = null;
const persist = () => write(KEY,savedState(s));
const feed = feeder({
  D:d, ask, openEta, save,
  loadPacks:async (data,list,at) => { await loadPacks(data,list,at); refreshStops(data).then(draw) },
  look:() => ({S:s, A:s.from, B:s.to, hidden:document.hidden || !!picker?.active}),
  changed:draw, keepRoutes:v=>write(ROUTES,v),
  locked:why=>{ access = why; draw() }
});
if (access) feed.stop = access;
const examples = [
  ['府中','松山','TRTC:BL06','TRTC:G19','轉乘與直達','metro'],
  ['浮洲','松山','1030','TRTC:G19','臺鐵與捷運','rail'],
  ['美麗島','高雄車站','KRTC:R10','KRTC:R11','公車與步行','bus']
];
$('examples').innerHTML = examples.map(([a,b,,,hint,k],i) =>
  '<button data-try="' + i + '"><span class="exampleIcon ' + k + '">' + icon(k) + '</span><span>' + a + ' <i>→</i> ' + b +
  '</span><small>' + hint + '</small>' + icon('arrow') + '</button>').join('');
$('sort').innerHTML = Object.entries(SORTS).map(([id,n])=>'<option value="' + id + '">' + n + '</option>').join('');
function header() {
  for (const [id,p,word] of [['from',s.from,'起點'],['dest',s.to,'終點']]) {
    set(id,'<span class="pointDot"></span><span class="fieldName">' + word + '</span><span class="value' +
      (p ? '' : ' hint') + '">' + (p ? esc(p.n) : '搜尋或在地圖上選') + '</span>' + (p ? '<small>' + esc(p.detail) + '</small>' : icon('search')));
    $(id).setAttribute('aria-label', p ? word + ' ' + p.n + (p.detail ? ' ' + p.detail : '') : '選擇' + word);
  }
  $('swap').disabled = !(s.from || s.to);
  $('again').hidden = $('swap').disabled;
  $('brandName').hidden = !$('again').hidden;
  $('dateText').textContent = s.departure ? localTime(s.departure).slice(5).replace('-','/').replace('T',' ') : '現在出發';
  $('access').textContent = access === 'pass' ? '開啟即時資料' : '即時資料設定';
  $('sort').value = s.order;
}
function intro() {
  const word = !s.from ? '起點' : '終點';
  $('introLive').hidden = access !== 'pass' || !!s.departure;
  $('introTitle').textContent = !s.from ? '這趟從哪裡出發？' : '這趟要去哪裡？';
  $('introHelp').textContent = '搜尋' + word + '或直接點地圖，不需要開啟定位。';
  const buttons = Object.entries(s.spots).map(([id,p])=>'<button data-short="' + esc(id) + '">' +
    icon(id === 'home' || id === 'work' ? id : 'place') + esc(p?.n || (id === 'home' ? '設定家' : '設定公司')) + '</button>').join('');
  set('shortcuts',buttons);
}
const packTitle = k => {
  const regional = k.id?.startsWith('InterCity-');
  const name = CITIES[k.id] || SYSTEMS[k.id] || (regional ? (CITIES[k.id.slice(10)] || '')+'客運' : k.id || '');
  return k.kind === 'tra' ? '臺鐵班表' : name + ({ bus:regional?'路線':'公車路線',sched:regional?'班表':'公車班表',metro:'路網' }[k.kind] || '');
};
const baseErrors = () => ['index','days','rail'].filter(k=>d.failed.has(k));
function retryBase() {
  if (baseErrors().length) warm = warm.then(()=>load(d,{retry:true}));
  return warm;
}
function notices(c) {
  const notes = [];
  if (notice) notes.push(esc(notice));
  const errors = failedPacks(d,[s.from,s.to],c.scheduled);
  const titles = [...errors.map(packTitle), ...baseErrors().map(k=>({index:'地區資料目錄',days:'假日資料',rail:'軌道路網'})[k])];
  if (titles.length) {
    const effect = s.from && s.to ? '部分方案未列出。' : '部分地點可能搜尋不到。';
    notes.push(esc(titles.join('、')) + '載入失敗，' + effect + '<button data-retry>重試</button>');
  }
  if (s.from && s.to) {
    if (c.scheduled) {
      notes.push('指定時間 · 僅用班表及推算 <button data-now>回到現在</button>');
    } else {
      const why = feed.stop || (feed.noapi && 'noapi');
      if (why === 'pass') notes.push('班表及雙北公車公開資料 <button data-auth>開啟即時到站與誤點</button>');
      else if (why) notes.push('即時服務暫時無法使用，先看班表及雙北公開資料。');
      if (feed.tell) notes.push(esc(feed.tell));
      else if (feed.hold > Date.now() && !feed.noapi) notes.push('服務忙碌，稍後自動重試。');
      const bad = CITY.filter(k=>d.open[k]?.fails && d.bus[k] && !d.open[k].busy);
      if (bad.length && d.index?.some(k => bad.includes(k.id) && k.box && [s.from,s.to].some(p=>p.lat >= k.box[0] && p.lat <= k.box[2] && p.lng >= k.box[1] && p.lng <= k.box[3])))
        notes.push('雙北公車公開資料更新失敗，會自動重試。');
    }
    if (coverageNotes.length) notes.push(coverageNotes.map(esc).join(' '));
  }
  set('notices',notes.map(x=>'<p>' + x + '</p>').join(''));
}
// 觸控期間暫緩重排，避免資料在按下與放開之間換掉按鈕。
let pressed = null, pending = false, clicked = null;
$('list').addEventListener('pointerdown',e=>{
  if (e.isPrimary && e.target.closest('button')) pressed = e.pointerId;
});
function released(e) {
  if (pressed==null || e.pointerId!==pressed && e.type!=='visibilitychange') return;
  pressed = null;
  if (pending) setTimeout(()=>{ if (pending) draw() },0);
}
for (const type of ['pointerup','pointercancel','visibilitychange']) document.addEventListener(type,released,true);
// 點開卡片、換班或背景換序時，保持正在看的按鈕相對於清單的位置。
function rememberPosition() {
  const box = $('results'), rect = box.getBoundingClientRect?.();
  if (!rect?.height || scrollTop!=null) return;
  // Safari 點按按鈕不一定取得鍵盤焦點。
  const focused = clicked?.isConnected ? clicked : document.activeElement;
  const inside = x => {
    const r = x.getBoundingClientRect();
    return r.bottom>rect.top && r.top<rect.bottom;
  };
  const focus = focused?.closest('[data-key]') && inside(focused) ? focused : null;
  const target = focus || (box.scrollTop && [...$('list').children].find(inside));
  if (!target) return;
  const row = target.closest('[data-key]'), key = row.dataset.key;
  const attr = focus && Object.keys(focus.dataset)[0];
  const top = item=>item.getBoundingClientRect().top;
  const y = top(target), rowY = top(row);
  return () => {
    const next = findRow(key);
    if (!next) return;
    const control = attr && [...next.querySelectorAll('button')].find(el=>el.dataset[attr]===focus.dataset[attr]);
    // 「再看」會移到新班次下方，讓追加的班次出現在原按鈕的位置。
    const adding = attr==='more' || attr==='others' && focus.getAttribute('aria-expanded')==='false';
    const ref = adding || !control ? next : control;
    box.scrollTop += top(ref) - (ref===next ? rowY : y);
    if (focus && (control || !focus.isConnected) && document.activeElement!==control)
      (control || next.querySelector('[data-open]'))?.focus({preventScroll:true});
  };
}
const rowHTML = new WeakMap();
function renderRows(rows) {
  const list = $('list');
  if (!list.insertBefore) return set('list',rows.map(r=>r.html).join(''));
  const prior = new Map([...list.children].map(el=>[el.dataset.key,el]));
  const template = document.createElement('template');
  for (const [i,{key,html}] of rows.entries()) {
    let node = prior.get(key);
    prior.delete(key);
    if (!node || rowHTML.get(node)!==html) {
      template.innerHTML = html;
      const fresh = template.content.firstElementChild;
      node?.replaceWith(fresh);
      node = fresh;
      rowHTML.set(node,html);
    }
    if (list.children[i]!==node) list.insertBefore(node,list.children[i] || null);
  }
  for (const el of prior.values()) el.remove();
}
function showRows(rows,c,others) {
  const active = rows.find(o => o.key === selected);
  if (!active) selected = '';
  if (inspect!==selected) inspect = '';
  $('mapReturn').textContent = active ? '回到 ' + (active.arr == null ? '' : (active.arr-c.now)+' 分 · ') + active.nm + ' 詳情' : '返回行程清單';
  if ($('compareDialog').open) showCompare(c);
  renderRows(rows.map(o=>({key:o.key,html:card(o,c,o.key===selected,s,d,others,allOthers)})));
}
const findRow = key => [...$('list').children].find(node=>node.dataset.key===key);
function showCompare(c) {
  const lost = pairKeys.some(k=>!visible.some(o=>o.key===k));
  for (const id of ['viewA','viewB','pairA','pairB']) $(id).disabled = lost;
  if (lost) {
    set('compareBody','<p class="warn">班次已更新，原行程暫時無法比較。請關閉後重選。</p>');
    return;
  }
  const pair = comparison(visible,pairKeys);
  if (pair.length < 2) return;
  pairKeys = pair.map(o=>o.key);
  $('compareIntro').textContent = (stationTitle(s.from) + ' → ' + stationTitle(s.to)) + ' · ' + hm(c.now) + ' 出發';
  for (const [i,id] of ['pairA','pairB'].entries()) {
    set(id,visible.map(o=>{
      const t = o.arr == null ? '待確認' : (o.arr - c.now) + ' 分';
      const legs = o.legs.map(legTitle).join(' → ') || '步行';
      const suffix = o.legs.length > 1 ? '（' + o.legs.slice(1).map(l=>l.x).join('、') + '轉乘）' : o.legs.length ? '（直達）' : '';
      return '<option value="'+esc(o.key)+'"'+(o.key===pairKeys[1-i]?' disabled':'')+'>'+esc(t+' · '+legs+suffix)+'</option>';
    }).join(''));
    $(id).value = pairKeys[i];
  }
  set('compareBody',compareTable(pair,c));
  if (!$('compareDialog').open) {
    $('compareScroll').scrollTop = 0;
    $('compareDialog').showModal();
  }
}
$('compare').onclick = () => {
  pairKeys = selected ? [selected] : [];
  showCompare(tripClock(s));
};
for (const [i,side] of ['A','B'].entries()) {
  $('pair'+side).onchange = e=>{ pairKeys[i] = e.target.value; showCompare(tripClock(s)) };
  $('view'+side).onclick = () => {
    const key = pairKeys[i];
    $('compareDialog').close();
    openTrip(key,true);
  };
}
function viewMap() {
  returnLevel = level() || 1;
  returnTop = $('results').scrollTop;
  sheet(0); map.fit(); $('mapReturn').focus({preventScroll:true});
}
$('mapReturn').onclick = () => {
  sheet(returnLevel);
  $('results').scrollTop = returnTop;
  findRow(selected)?.querySelector('[data-map]')?.focus({preventScroll:true});
};
function limits(none,far,c) {
  const opened = new Set([...$('unavailable').querySelectorAll('details[open]')].map(el=>el.dataset.group));
  set('unavailable',unavailable(none,s,!!feed.stop));
  for (const el of $('unavailable').querySelectorAll('details')) if (opened.has(el.dataset.group)) el.open = true;
  $('far').hidden = !far.length;
  $('far').textContent = far.length ? far.map(o=>o.nm).join('、') + '超過 ' + s.max + ' 分鐘步行上限，可到設定調整。' : '';
  $('extras').hidden = !!c.scheduled || !s.from || !s.to || !!feed.stop && feed.stop !== 'pass';
  const f = feed.finding && dist(feed.finding.a,s.from)<150 && dist(feed.finding.b,s.to)<150 ? feed.finding : null;
  $('find').disabled = feed.finding?.state === 'busy';
  $('find').textContent = ({busy:'查詢中…',none:'暫無其他走法，再試一次',fail:'查詢失敗，再試一次'})[f?.state] || '找更多走法';
  $('findsay').textContent = f?.msg || '手動查詢會將起終點傳給 TDX 並使用點數。'+(s.from?.gps||s.to?.gps ? '定位查詢結果只留在本次頁面。' : '結果保留在此裝置。');
}
function routeMap() {
  map?.draw({a:s.from,b:s.to,rows:picker?.active ? [] : visible,selected,c:tripClock(s),
    editing:picker?.active,point:picker?.point,preview:picker?.preview});
}
function draw() {
  if (pressed!=null) { pending = true; return }
  pending = false;
  if (picker?.active) return;
  const restorePosition = rememberPosition();
  const {from:a,to:b} = s, can = !!a && !!b, same = can && dist(a,b) < 12;
  if (s.departure && s.departure <= Date.now()) { s.departure = null; persist() }
  const c = tripClock(s);
  document.body.dataset.stage = can ? 'results' : 'empty';
  header();
  $('intro').hidden = can;
  if (!can) intro();
  const v = can && !same ? plan(d,s,a,b,pointKey(a),c,{trains,inspect,limit}) : {ok:[],none:[],far:[]};
  for (const row of v.all || []) if (row.expired) {
    trains.delete(row.key);
    notice = row.board==null ? '原選車次已無法搭乘，尚無可確認的後班。' : '原選車次已無法搭乘，已改列目前可搭的班次。';
  }
  coverageNotes=can&&!same?coverage(d,v,c):[];
  notices(c);
  const rows = orderRows(v.ok,s.order);
  const fits = (o,id) => id === 'all' || (id === 'pin' ? o.pinned : o.cat === id);
  if (only && !rows.some(o=>boarding(o)===only)) only='';
  const byStop = rows.filter(o=>!only || boarding(o)===only);
  const choices = Object.entries(MODES).map(([k,n])=>[k,n,byStop.filter(o=>fits(o,k)).length]);
  set('mode', choices.filter(([k,,n])=>k==='all'|| k===s.show || n || k==='pin' && s.pin.length).map(([k,n,m]) =>
    '<option value="' + k + '">' + n + ' ' + m + '</option>').join(''));
  $('mode').value = s.show;
  visible = byStop.filter(o=>fits(o,s.show));
  $('toolbar').hidden = !can;
  $('compare').disabled = visible.length < 2;
  $('count').textContent = visible.length > 1 ? '比較 ' + visible.length + ' 種' : visible.length ? '1 種走法' : '行程';
  $('mode').hidden = $('sort').hidden = !rows.length;
  $('only').hidden = !only;
  $('only').textContent = '只看' + only + ' ×';
  $('empty').hidden = !can || visible.length > 0;
  if (can && !visible.length) {
    const pending = feed.waiting(), uncertain = v.none.some(o=>!['closed','skipped','no-direct'].includes(o.state));
    const noResults = uncertain || failedPacks(d,[a,b],c.scheduled).length || baseErrors().length || !c.scheduled && (feed.tell || feed.hold > Date.now());
    const [title,msg,button] = same ? ['起終點非常接近','兩個地點相距不到 12 公尺，請確認位置。','<button class="sec" data-dest>重選終點</button>']
      : rows.length ? ['沒有符合的走法','可清除交通方式與站牌限制。','<button class="sec" data-all>看全部</button>']
      : pending ? ['正在比對班次','取得資料後會自動更新。','']
      : noResults ? ['暫時無法確認班次','部分資料不完整，可查看下方原因或選擇其他時間。','<button class="sec" data-time>更改時間</button>']
      : v.none.length ? ['本時段沒有可搭班次','可以查看其他日期或下方各路線狀態。','<button class="sec" data-time>更改時間</button>']
      : ['附近未找到銜接路線','試試調整步行上限，或在地圖上移動起終點。','<button class="sec" data-settings>調整步行上限</button>'];
    $('big').textContent = title; $('why').textContent = msg;
    let next = '';
    if (!same && !pending && !rows.length && (c.now >= 1260 || v.none.some(o=>o.state==='closed'))) {
      const k = [d.v,pointKey(a),pointKey(b),c.date,s.buf,s.max].join('|');
      if (lastSoon.k !== k) lastSoon = { k, value:firstService(d,s,a,b,c) };
      tomorrow = lastSoon.value;
      if (tomorrow) next = '<button class="pri" data-next>查看 ' + tomorrow.date.slice(5).replace('-','/') + ' 首班 ' + hm(tomorrow.board) + ' · ' + esc(tomorrow.title) + '</button>';
    }
    set('emptyActions',button+next);
  }
  showRows(visible,c,v.ok);
  if (can && !same) limits(v.none,v.far,c);
  else { set('unavailable',''); $('extras').hidden = $('far').hidden = true }
  routeMap();
  if (scrollTop != null) { $('results').scrollTop = scrollTop; scrollTop = null }
  else restorePosition?.();
}

function redraw() { persist(); draw(); feed.pump() }
function sheet(level) {
  const levels = ['map','split','list'];
  const i = Math.max(0,Math.min(2,level));
  document.body.dataset.sheet = levels[i];
  $('grip').setAttribute('aria-valuenow',i);
  $('grip').setAttribute('aria-valuetext',['放大地圖','地圖與清單','展開清單'][i]);
  $('mapReturn').hidden = i!==0;
  $('mapb').setAttribute('aria-label',i === 2 ? '顯示地圖' : '展開清單');
  $('mapb').innerHTML = icon(i === 2 ? 'map' : 'list');
}
const level = () => ['map','split','list'].indexOf(document.body.dataset.sheet);
function changed() {
  exampleRevision++;
  trains.clear(); inspect = '';
  selected = ''; only = ''; notice = ''; lastSoon = {};
  scrollTop = 0;
  sheet(1); redraw();
}
function begin(side,point=null,id='',settings=false) {
  exampleRevision++;
  beforePick = level();
  picker.start(side,point,id,settings);
  sheet(1);
}
function showSettings() {
  $('vmax').textContent = s.max + ' 分';
  $('vbuf').textContent = s.buf + ' 分';
  $('savedPlaces').innerHTML = Object.entries(s.spots).map(([id,p])=>shortcut(p,id,true)).join('');
  const old=legacyPins(s);
  $('legacyPins').hidden=!old.length;
  $('legacyPins').textContent=old.length ? '舊版常搭僅記錄名稱（'+old.join('、')+'）。請在對應路段重新按「設成常搭」，以區分上下車站。' : '';
  $('authSettings').textContent = access === 'pass' ? '開啟即時資料' : '更新通行碼';
  if (!$('ds').open) $('ds').showModal();
}
function openTrip(key,fromMap=false) {
  selected = !fromMap && key===selected ? '' : key;
  if (fromMap) sheet(1);
  draw();
  const block = findRow(key);
  if (fromMap && block) {
    $('results').scrollTo({top:Math.max(0,block.offsetTop - 5)});
    block.querySelector('[data-open]')?.focus({preventScroll:true});
  }
}
function filterStop(name) {
  only = only === name ? '' : name; selected = ''; s.show = 'all';
  scrollTop = 0; sheet(1); redraw();
}
function samplePoint(x,k) {
  return {n:x.name,lat:x.lat,lng:x.lng,detail:k.includes(':') ? (SYSTEMS[x.sys] || x.sys)+' '+x.code : '臺鐵 '+x.id};
}
async function example(index) {
  const request=++exampleRevision;
  const button = $('examples').querySelector('[data-try="' + index + '"]');
  button.disabled = true;
  try {
    await warm;
    if (request!==exampleRevision) return;
    const [,,start,end] = examples[index];
    const ids = [start,end].filter(id=>id.includes(':')).map(id=>id.split(':')[0]);
    await loadPacks(d,(d.index || []).filter(k=>(k.kind==='metro' && ids.includes(k.id) || k.kind==='tra' && !start.includes(':')) && !d.loaded.has(k.f)));
    if (request!==exampleRevision) return;
    const get = k => k.includes(':') ? network(d).st.get(k) : d.get('tra-station')?.find(x=>x.id===k);
    const a = get(start), b = get(end);
    if (!a || !b) { notice = '部分車站尚未載入，請再試一次。'; draw(); return }
    if (picker.active) return;
    choose(s,'from',samplePoint(a,start)); choose(s,'to',samplePoint(b,end));
    changed();
  } finally { button.disabled = false }
}
function timeDialog() {
  const now = Date.now();
  $('departure').min = localTime(now);
  $('departure').value = localTime(s.departure || (now+900000));
  $('dateError').textContent = '';
  $('timeDialog').showModal();
}
function setTime(value) {
  s.departure = value; s.show = 'all';
  $('timeDialog').close(); changed();
}
$('timeForm').onsubmit = event => {
  event.preventDefault();
  const ms = atTaipei($('departure').value);
  if (!ms || ms < Date.now()-60000) { $('dateError').textContent = '請選擇現在或之後的時間。'; return }
  setTime(ms > Date.now() ? ms : null);
};
$('now').onclick = () => setTime(null);
$('when').onclick = timeDialog;
$('again').onclick = () => {
  choose(s,'from',null); choose(s,'to',null);
  s.departure = null;
  changed();
  $('from').focus({preventScroll:true});
};
$('set').onclick = showSettings;
$('from').onclick = () => begin('from');
$('dest').onclick = () => begin('to');
$('swap').onclick = () => { reverse(s); changed() };
$('ds').onclick = e => {
  const button = e.target.closest('button');
  if (!button) return;
  const {n,d:delta,place} = button.dataset;
  if (n) {
    s[n] = Math.max(n === 'max' ? 3 : 0,Math.min(n === 'max' ? 30 : 10,s[n]+Number(delta)));
    lastSoon = {}; redraw(); showSettings();
  }
  if (place) { $('ds').close(); begin(null,null,place,true) }
};
$('reset').onclick = async () => {
  if (!confirm('要清除這台裝置的常用地點、行程、通行碼與設定嗎？')) return;
  s = restore({}); feed.ready = false; feed.reset();
  try { localStorage.removeItem(KEY); localStorage.removeItem(ROUTES); setPass('') } catch {}
  feed.stop = access = 'pass';
  $('ds').close();
  await wipe();
  warm = load(d); await warm; feed.ready = true;
  changed();
};
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('click',e=>{ if (e.target === dialog || e.target.closest('[data-x]')) dialog.close() });
}
function askPass() {
  authRevision++;
  $('ds').close();
  $('ki').value = '';
  $('kerr').textContent = '這台裝置會記住通行碼。指定時間只查班表，請選「現在出發」查看即時資料。';
  $('dk').showModal();
}
$('introLive').onclick = $('access').onclick = $('authSettings').onclick = askPass;
$('kf').onsubmit = async e => {
  e.preventDefault();
  const pass = $('ki').value.trim();
  if (!pass) return;
  const submit = $('kf').querySelector('.pri');
  const request=++authRevision;
  const current=()=>$('dk').open && request===authRevision && $('ki').value.trim()===pass;
  submit.disabled = true; $('ki').readOnly=true; $('kerr').textContent = '確認中…';
  try {
    const error = await verifyPass(pass, current);
    if (!current()) return;
    if (error) { $('kerr').textContent = error; return }
    $('dk').close(); feed.unlock(); access = ''; notice = s.departure ? '通行碼已確認。回到現在可查即時資料。' : '通行碼已確認。即時資料依各班次提供。';
    redraw();
  } finally { submit.disabled = false; $('ki').readOnly=false }
};
$('dk').addEventListener('close',()=>{ authRevision++; $('ki').value = '' });
$('mode').onchange = e => { notice = ''; s.show = e.target.value; selected = ''; scrollTop = 0; redraw() };
$('sort').onchange = e => { s.order = e.target.value; scrollTop = 0; redraw() };
$('only').onclick = () => filterStop(only);
$('find').onclick = () => {
  if (feed.stop === 'pass') return askPass();
  if (s.from && s.to && !s.departure) feed.find(s.from,s.to);
};
document.addEventListener('keydown',e=>{
  if (e.key !== 'Escape' || e.isComposing || picker.active || document.querySelector('dialog[open]')) return;
  if (level() !== 1) sheet(1);
  else if (selected) openTrip(selected);
  else if (only) filterStop(only);
});
$('results').onclick = async e => {
  const button = e.target.closest('button');
  if (!button) return;
  const data = button.dataset, key = button.closest('[data-key]')?.dataset.key;
  const row = visible.find(o=>o.key===key);
  if (row) { clicked = button; queueMicrotask(()=>{ clicked = null }) }
  if (data.open != null && row) return openTrip(key);
  if (data.later!=null && row?.legs[0]?.k==='rail') {
    selected = key;
    inspect = inspect===key ? '' : key;
    limit = 4; allOthers = false;
    draw(); return;
  }
  if (row?.trains && key===inspect) {
    if (data.more!=null) { limit = row.trains.length+5; draw(); return }
    if (data.others!=null) { allOthers = !allOthers; draw(); return }
    if (data.train && row.trains.some(x=>x.trainId===data.train && x.arr!=null)) {
      trains.set(key,data.train);
      notice = '';
      draw(); return;
    }
  }
  if (data.map != null && row) return viewMap();
  if (data.pin != null && row) {
    const removing = s.pin.includes(row.pinKey);
    s.pin = removing ? s.pin.filter(k => k !== row.pinKey) : [...s.pin.filter(k=>k!==row.kind+row.nm),row.pinKey];
    if (removing && s.show === 'pin' && !visible.some(o=>s.pin.includes(o.pinKey))) {
      s.show = 'all'; scrollTop = 0;
      notice = '已取消這個範圍最後一筆常搭，改為顯示全部交通方式。';
    } else notice = '';
    redraw(); return;
  }
  if (data.walk != null && row?.wk) {
    s.walk[row.wk] = Math.min(30,Math.max(1,row.w + Number(data.walk)));
    lastSoon = {}; redraw(); return;
  }
  if (data.priority) {
    const was = s.priority[data.city] === data.priority;
    s.priority[data.city] = was ? '' : data.priority; draw(); return;
  }
  if (data.auth != null) return askPass();
  if (data.all != null) {
    s.show = 'all'; only = ''; selected = ''; notice = ''; scrollTop = 0;
    redraw(); return;
  }
  if (data.settings != null) return showSettings();
  if (data.time != null) return timeDialog();
  if (data.dest != null) return begin('to');
  if (data.now != null) return setTime(null);
  if (data.next != null && tomorrow) return setTime(tomorrow.time);
  if (data.retry != null) {
    button.disabled = true;
    for (const k of failedPacks(d,[s.from,s.to],!!s.departure)) d.failed.delete(k.f);
    notice = '';
    await retryBase();
    button.disabled = false; redraw(); return;
  }
  if (data.try != null) return example(+data.try);
  if (data.short) {
    const field = s.from ? 'to' : 'from';
    if (!s.spots[data.short]) return begin(field,null,data.short);
    choose(s,field,s.spots[data.short]); changed();
  }
};

// 拖移和鍵盤都能調整清單，直接按按鈕也能回到地圖。
let startY;
const grip = $('grip');
grip.onpointerdown = e => { startY = e.clientY; grip.setPointerCapture(e.pointerId) };
grip.onpointerup = e => {
  const dy = e.clientY - startY;
  sheet(Math.abs(dy) > 22 ? level() + (dy < 0 ? 1 : -1) : (level()+1)%3);
};
grip.onkeydown = e => {
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); sheet(level() + (e.key === 'ArrowUp' ? 1 : -1)) }
  if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); sheet(e.key==='Home' ? 0 : 2) }
};
$('expandMap').onclick = viewMap;
$('mapb').onclick = () => sheet(level() === 2 ? 1 : 2);
map = travelMap(d,{
  pick:p=>picker.active ? picker.mapPoint(p) : begin(s.from ? 'to' : 'from',p),
  open:key=>openTrip(key,true), filter:filterStop, change:begin, previewStop:i=>picker.previewStop(i)
});
picker = placePicker({d,state:()=>s,refresh:routeMap,changed,showSettings,retryBase,warm:()=>warm,
  leave:()=>{ sheet(beforePick); draw(); feed.pump() }});
warm = load(d);
draw();
await warm;
feed.ready = true;
redraw();
const renew = () => refreshStops(d).then(draw);
renew();
setInterval(()=>{ if (!document.hidden && !picker.active) { draw(); feed.pump() } },5000);
setInterval(()=>{ if (!document.hidden) renew() },3600000);
document.addEventListener('visibilitychange',()=>{ if (!document.hidden) { draw(); feed.pump() } });
