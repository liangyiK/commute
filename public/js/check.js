// 檢查頁：逐項拿一次資料，用跟正式畫面同一套程式讀，說明能不能用、不能用時網站會怎麼辦
import { PARSE, routeAsk, clock, esc, CITY, timely, trainUpdates } from './core.js';
import { ask, verifyPass, local, openEta } from './api.js';
import { localTime } from './journey.js';
import { openStops, countStops, readEta } from './busdata.js';
const $ = i => document.getElementById(i), sleep = ms => new Promise(f => setTimeout(f, ms));
const HUB = { lat: 25.0478, lng: 121.5170 }, CITYHALL = { lat: 25.0411, lng: 121.5652 };
const G = 'good', W = 'warn', B = 'bad', NAME = { Taipei: '臺北市', NewTaipei: '新北市' };
let stop = '';

async function get(q, p, raws) {
  if (stop) throw Error(stop);
  for (let n = 0; n < 8; n++) {
    const r = await ask(q, p);
    if (r.error === 'busy') { for (let s = Math.max(3, r.wait || 20); s > 0; s--) { $('msg').textContent = `TDX 每分鐘限 5 次，等 ${s} 秒再繼續。`; await sleep(1000) } $('msg').textContent = '檢查中'; continue }
    if (['pass', 'nopass', 'nokey', 'key'].includes(r.error)) { stop = r.msg; $('kf').hidden = r.error !== 'pass'; throw Error(r.msg) }
    if (r.error) throw Error(r.msg + (r.status ? '（代碼 ' + r.status + '）' : ''));
    raws.push([q, r.raw, r.at]);
    try { return PARSE[q](r.raw, p) } catch (e) { throw Error('資料拿到了，但格式和預期不同：' + e.message) }
  }
  throw Error('TDX 一直忙線');
}

const day = ms => localTime(ms).slice(0,10);
const stamp = ms => Number.isFinite(ms) ? localTime(ms).replace('T',' ') : '時間不明';
async function builtin() {
  const [rail,tra,index] = await Promise.all(['rail','tra','index'].map(f => local(f).catch(()=>null)));
  const count = q => rail?.items?.filter(x => x.q === q).reduce((n,x) => n+x.v.length,0) || 0;
  const say = [], issues = [];
  if (count('tra-station') && count('metro-station')) say.push('基礎路網（' + day(rail.at) + '）含捷運 ' + count('metro-station') + ' 筆車站及臺鐵 ' + count('tra-station') + ' 站');
  else issues.push('基礎路網不完整');
  if (tra?.from && tra.n) {
    const until = day(Date.parse(tra.from+'T00:00:00+08:00') + 86400000 * (tra.n-1));
    say.push('臺鐵班表 ' + tra.from + ' 至 ' + until);
    if (clock().date < tra.from || clock().date > until) issues.push('目前營運日不在臺鐵班表範圍內');
  } else issues.push('臺鐵班表無法讀取');
  for (const c of CITY) {
    const p = await local('bus-' + c).catch(()=>null);
    if (p?.routes?.length) say.push(NAME[c] + '公車（' + day(p.at) + '）有 ' + p.routes.length + ' 條路線、' + countStops(p) + ' 個站牌');
    else issues.push(NAME[c] + '站牌無法讀取');
  }
  if (index?.packs?.length) {
    const n = k => index.packs.filter(p => p.kind === k).length;
    say.push('全台目錄（' + day(index.at) + '）含公車站牌 ' + n('bus') + ' 份、公車班表 ' + n('sched') + ' 份、捷運 ' + n('metro') + ' 份、臺鐵時刻 ' + n('tra') + ' 份');
  } else issues.push('全台資料目錄缺失，部分地區無法載入');
  return [!say.length ? B : issues.length ? W : G, [...issues,...say].join('。') + '。'];
}
async function bus(city, raws) {
  const json = await openEta(city), { at, rows } = readEta(json), mine = new Set(openStops(await local('bus-' + city)).routes.flatMap(r => r.stops.map(s => s.id)));
  raws.push(['公車公開檔', json.BusInfo]);
  const hit = [...rows].filter(([id]) => mine.has(id));
  if (!hit.length) return [B, '拿到了，但和內建站牌對不上。'];
  const now = Date.now(), fresh = timely(at,now);
  const n = fresh ? hit.filter(([,e])=>e.st===0 && e.t!=null && e.t>=now).length : 0;
  const waiting = hit.filter(([,e])=>e.st===1).length;
  return [n ? G : W, NAME[city] + '公開檔於 ' + stamp(at) + ' 更新。' + hit.length + ' 個站牌對得上，其中 ' + n +
    ' 筆有效倒數、' + waiting + ' 筆尚未發車。' + (fresh ? '' : '資料已過期或時間異常，停用倒數。')];
}

async function metro(raws) {
  const {rows,dead} = await get('metro-live', {sys:'TRTC'}, raws);
  if (!rows.length) return [W, '目前無即時倒數。北捷 LiveBoard 未回傳班次，無法據此判定收班。'];
  if (dead) return [W, '目前無即時倒數。北捷 LiveBoard 全為零或缺值，請參考可用班表。'];
  const entries = rows.filter(x=>x.st === 0 && Number.isFinite(x.min) && x.min > 0);
  const fresh = entries.filter(x=>x.at+x.min*60000 >= Date.now() && timely(x.at,Date.now(),4) && timely(raws.at(-1)[2],Date.now(),4));
  if (!fresh.length) return [W, entries.length ? '目前無即時倒數。TDX 捷運資料已過期或時間異常。' : '目前無即時倒數，請參考可用班表。'];
  return [W, 'TDX 北捷 LiveBoard 有 ' + fresh.length + ' 筆近期正值，僅憑此欄無法確認為下一班倒數。最新來源時間 ' + stamp(Math.max(...fresh.map(x=>x.at))) + '。'];
}
async function rail(raws) {
  const stations = (await local('rail')).items.find(x => x.q === 'tra-station')?.v || [];
  const find = name => stations.find(s => s.name.replace('台','臺') === name)?.id;
  const o = find('板橋'), d = find('臺北');
  if (!o || !d) return [B,'找不到板橋或臺北站。'];
  const trains = await get('tra-od',{o,d,date:clock().date},raws);
  const delays = await get('tra-live',{},raws);
  const [,raw,at] = raws.at(-1), updates = trainUpdates(raw,at);
  const ids = Object.keys(delays), now = Date.now();
  const fresh = ids.filter(no=>timely(updates[no],now) && timely(at,now));
  const summary = '板橋到臺北本營運日有 ' + trains.length + ' 班可臨時搭乘。';
  return [trains.length && fresh.length ? G : W, summary + (fresh.length
    ? 'TDX 全線 ' + fresh.length + ' 班有有效的誤點資訊，資料接收於 ' + stamp(at) + '。'
    : ids.length ? 'TDX 誤點資訊已過期或時間異常，沿用班表。' : '查無誤點資料，沿用班表。')];
}
async function kaohsiung(raws) {
  const p = await local('bus-Kaohsiung');
  const route = p.routes.find(r=>r[1]==='26A');
  if (!route) return [W,'內建資料沒有 26A，未發出即時查詢。'];
  const ids = new Set(route[4].map(s=>s[0]));
  const data = await get('bus-eta', {city:'Kaohsiung',routes:route[0]},raws);
  const hit = data.filter(x=>x.route===route[0] && (!x.sub || x.sub===route[2]) && ids.has(x.uid));
  const fresh = hit.filter(x=>timely(x.at,Date.now()) && timely(raws.at(-1)[2],Date.now()));
  const n = fresh.filter(x=>x.st===0 && x.t!=null && x.t>=Date.now()).length;
  if (!hit.length) return [W,'沒有符合 26A 站牌的資料，無法認定停駛。'];
  if (!fresh.length) return [W,'26A 資料已過期或時間異常，停用倒數。'];
  return [n ? G : W,'TDX 高雄公車 ' + fresh.length + ' 筆對上 26A 站牌，其中 ' + n + ' 筆有到站倒數。最新來源時間 ' + stamp(Math.max(...fresh.map(x=>x.at))) + '。僅檢查到站資料。'];
}
const LIST = [
  ['內建資料',builtin,'部分路線可能無法顯示，請重試。'],
  ['臺北市公車到站',r=>bus('Taipei',r),'稍後重試公開檔，能讀到時刻表時先顯示班表。'],
  ['新北市公車到站',r=>bus('NewTaipei',r),'稍後重試公開檔，能讀到時刻表時先顯示班表。'],
  ['捷運倒數',metro,'目前無即時倒數。有內建班表時仍可查班次。'],
  ['臺鐵時刻和誤點',rail,'涵蓋該營運日的內建臺鐵班表仍可使用。'],
];
const KH = [['高雄公車 26A',kaohsiung,'無法確認高雄公車實際到站時間。']];
// 找路線另外按，免得每次檢查都花點數
const ROUTE = [['找路線', async r => { const v = await get('route', routeAsk(HUB, CITYHALL, clock()), r); return v.length ? [G, `找到 ${v.length} 種走法，例如「${v[0].legs.map(l => l.nm).join('轉')}」。`] : [W, '服務有回應，但沒有讀到走法。網站仍會用自己找的捷運、直達公車和臺鐵。'] }, '網站仍會用自己找的捷運、直達公車和臺鐵。']];

const WORD = { good:'可以用', warn:'要注意', bad:'不能用', skip:'未檢查', run:'檢查中', wait:'還沒試' };
let done = [], routed = [], kh = [];
const show = (box, list, got, now) => { $(box).innerHTML = list.map(([n], i) => { const d = got[i], k = d?.k || (i === now ? 'run' : 'wait'); return `<li class="${k}"><h3>${n}<span>${WORD[k]}</span></h3>${d ? `<p>${esc(d.say)}</p>${d.raw ? `<details><summary>看原始資料</summary><pre>${esc(d.raw)}</pre></details>` : ''}` : ''}</li>` }).join('') };
const first = x => { const a = Array.isArray(x) ? x : Object.values(x || {}).find(Array.isArray) || [x]; return JSON.stringify(a.slice(0, 2), null, 1).slice(0, 1600) };

async function check(box, list, got) {
  $('go').disabled = $('route').disabled = $('kh').disabled = true;
  stop = ''; $('kf').hidden = true; $('msg').textContent = '檢查中';
  for (const [i, [, run, else_]] of list.entries()) {
    if (stop) { got[i] = { k:'skip', say:'前一項存取未通過，未發出本項查詢。' + else_ }; continue }
    show(box, list, got, i); const raws = [];
    try { const [k, say] = await run(raws); got[i] = { k, say } } catch (e) { got[i] = { k: 'bad', say: e.message.slice(0, 300) + '。' + else_ } }
    got[i].raw = raws.map(([q, x]) => q + '\n' + first(x)).join('\n\n');
  }
  show(box, list, got, -1);
  $('go').disabled = $('route').disabled = $('kh').disabled = false;
  $('copy').hidden = false;
  const n = k => got.filter(d => d?.k === k).length;
  $('msg').textContent = '本次檢查有 ' + n(G) + ' 項可以用，' + n(W) + ' 項要注意，' + n(B) + ' 項不能用，' + n('skip') + ' 項未檢查。';
}
let again = () => $('go').click();
$('go').onclick = async () => { again = () => $('go').click(); done = []; await check('out', LIST, done); $('go').textContent = '再檢查一次' };
$('route').onclick = () => { again = () => $('route').click(); routed = []; return check('rout', ROUTE, routed) };
$('kh').onclick = () => { again = () => $('kh').click(); kh = []; return check('khout', KH, kh) };
$('kf').onsubmit = async e => {
  e.preventDefault();
  const pass = $('ki').value.trim();
  if (!pass) return;
  const button = $('passBtn');
  button.disabled = true;
  const error = await verifyPass(pass, () => !$('kf').hidden);
  button.disabled = false;
  $('ki').value = '';
  if (error) { $('msg').textContent = error; return }
  return again();
};
$('copy').onclick = async () => {
  const text = (list, got) => list.map(([n], i) => got[i] ? n + ' ' + WORD[got[i].k] + '。' + got[i].say : n + ' 還沒試').join('\n\n');
  try { await navigator.clipboard.writeText([text(LIST,done),text(KH,kh),text(ROUTE,routed)].join('\n\n')); $('msg').textContent = '已複製摘要，不含通行碼與原始資料。' } catch { $('msg').textContent = '瀏覽器未允許複製，可自行選取摘要。' }
};
show('out', LIST, done, -1); show('khout', KH, kh, -1); show('rout', ROUTE, routed, -1);
