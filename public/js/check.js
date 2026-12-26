// 檢查頁：逐項拿一次資料，用跟正式畫面同一套程式讀，說明能不能用、不能用時網站會怎麼辦
import { PARSE, routeAsk, clock, esc, CITY } from './core.js';
import { ask, setPass, local, openEta } from './api.js';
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
    if (r.error) throw Error(r.msg + (r.status ? `（代碼 ${r.status}）` : '') + (r.detail ? '：' + r.detail : ''));
    raws.push([q, r.raw]);
    try { return PARSE[q](r.raw, p) } catch (e) { throw Error('資料拿到了，但格式和預期不同：' + e.message) }
  }
  throw Error('TDX 一直忙線');
}

const day = ms => clock(ms).date;
async function builtin() {
  const rail = await local('rail'), say = [`捷運和臺鐵（${day(rail.at)}）：${rail.items.reduce((n, x) => n + x.v.length, 0)} 筆`];
  for (const c of CITY) { const p = await local('bus-' + c); say.push(`${NAME[c]}公車（${day(p.at)}）：${p.routes.length} 條路線、${countStops(p)} 個站牌`) }
  const index = await local('index').catch(() => null);
  if (index?.packs) { const n = k => index.packs.filter(p => p.kind === k).length; say.push(`全台資料目錄（${day(index.at)}）：公車站牌 ${n('bus')} 份、公車班表 ${n('sched')} 份、捷運 ${n('metro')} 份、臺鐵時刻 ${n('tra')} 份`) }
  else say.push('沒有全台資料目錄，只有雙北');
  return [G, say.join('；') + '。'];
}
async function bus(city, raws) {
  const json = await openEta(city), { at, rows } = readEta(json), mine = new Set(openStops(await local('bus-' + city)).routes.flatMap(r => r.stops.map(s => s.id)));
  raws.push(['公車公開檔', json.BusInfo]);
  const hit = [...rows].filter(([id]) => mine.has(id)), n = hit.filter(([, e]) => e.t != null).length, old = Math.round((Date.now() - at) / 60000);
  if (!hit.length) return [B, '拿到了，但和內建站牌對不上。'];
  return [n && old < 5 ? G : W, `${hit.length} 個站牌對得上，其中 ${n} 筆有到站倒數，${old} 分鐘前更新。`];
}

const LIST = [
  ['內建資料', builtin, '公車站牌會改從公開資料更新，捷運和臺鐵車站會向 TDX 要。'],
  ['臺北市公車到站', r => bus('Taipei', r), '網站會改向 TDX 問公車到站。'],
  ['新北市公車到站', r => bus('NewTaipei', r), '網站會改向 TDX 問公車到站。'],
  ['捷運倒數', async r => { const v = await get('metro-live', { sys: 'TRTC' }, r), n = v.rows.filter(x => x.min > 0), L = [...new Set(n.map(x => x.line))]; return !v.rows.length ? [W, '現在沒有任何一筆，可能是收班了，營運時間再試一次。'] : v.dead ? [W, `${v.rows.length} 筆全部是 0，不是真的倒數。網站會改看時刻表。`] : [n.length ? G : W, `${v.rows.length} 筆，其中 ${n.length} 筆大於 0 分鐘${L.length ? '，有倒數的路線：' + L.join('、') : ''}。`] }, '網站會改看時刻表。'],
  ['臺鐵時刻和誤點', async r => { const T = (await local('rail')).items.find(x => x.q === 'tra-station')?.v || [], id = n => T.find(s => s.name.replace('台', '臺') === n)?.id, o = id('板橋'), d = id('臺北'); if (!o || !d) return [B, '找不到板橋或臺北站。']; const v = await get('tra-od', { o, d, date: clock().date }, r), L = await get('tra-live', {}, r); return [v.length ? G : W, `板橋到臺北今天 ${v.length} 班可以臨時搭，現在有 ${Object.keys(L).length} 班車的即時狀態。`] }, '臺鐵走法會排不出來。'],
];
// 找路線另外按，免得每次檢查都花點數
const ROUTE = [['找路線', async r => { const v = await get('route', routeAsk(HUB, CITYHALL, clock()), r); return v.length ? [G, `找到 ${v.length} 種走法，例如「${v[0].legs.map(l => l.nm).join('轉')}」。`] : [W, '服務有回應，但沒有讀到走法。網站仍會用自己找的捷運、直達公車和臺鐵。'] }, '網站仍會用自己找的捷運、直達公車和臺鐵。']];

const WORD = { good: '可以用', warn: '要注意', bad: '不能用', run: '檢查中', wait: '還沒試' };
let done = [], routed = [];
const show = (box, list, got, now) => { $(box).innerHTML = list.map(([n], i) => { const d = got[i], k = d?.k || (i === now ? 'run' : 'wait'); return `<li class="${k}"><h3>${n}<span>${WORD[k]}</span></h3>${d ? `<p>${esc(d.say)}</p>${d.raw ? `<details><summary>看原始資料</summary><pre>${esc(d.raw)}</pre></details>` : ''}` : ''}</li>` }).join('') };
const first = x => { const a = Array.isArray(x) ? x : Object.values(x || {}).find(Array.isArray) || [x]; return JSON.stringify(a.slice(0, 2), null, 1).slice(0, 1600) };

async function check(box, list, got) {
  $('go').disabled = $('route').disabled = true; stop = ''; $('kf').hidden = true; $('msg').textContent = '檢查中';
  for (const [i, [, run, else_]] of list.entries()) {
    show(box, list, got, i); const raws = [];
    try { const [k, say] = await run(raws); got[i] = { k, say } } catch (e) { got[i] = { k: 'bad', say: e.message.slice(0, 300) + '。' + else_ } }
    got[i].raw = raws.map(([q, x]) => q + '\n' + first(x)).join('\n\n');
  }
  show(box, list, got, -1); $('go').disabled = $('route').disabled = false; $('copy').hidden = false;
  const n = k => got.filter(d => d?.k === k).length;
  $('msg').textContent = `檢查完了：${n(G)} 項可以用，${n(W)} 項要注意，${n(B)} 項不能用。`;
}
let again = () => $('go').click();
$('go').onclick = async () => { again = () => $('go').click(); done = []; await check('out', LIST, done); $('go').textContent = '再檢查一次' };
$('route').onclick = () => { again = () => $('route').click(); routed = []; check('rout', ROUTE, routed) };
$('kf').onsubmit = e => { e.preventDefault(); if (!$('ki').value.trim()) return; setPass($('ki').value.trim()); $('ki').value = ''; again() };
$('copy').onclick = async () => {
  const text = (list, got) => list.map(([n], i) => got[i] ? `${n}：${WORD[got[i].k]}。${got[i].say}\n${got[i].raw || ''}` : `${n}：還沒試`).join('\n\n');
  try { await navigator.clipboard.writeText(text(LIST, done) + '\n\n' + text(ROUTE, routed)); $('msg').textContent = '複製好了，可以貼回對話裡一起看。' } catch { $('msg').textContent = '瀏覽器不讓網頁複製，可以打開各項的原始資料自己選取。' }
};
show('out', LIST, done, -1); show('rout', ROUTE, routed, -1);
