// 通勤建議網站的後端。瀏覽器只跟這裡要資料，由這裡帶金鑰去問 TDX。
// 金鑰和通行碼放在 Cloudflare 的加密設定（TDX_ID、TDX_SECRET、SITE_PASS），不寫在程式裡。
const HOST = 'https://tdx.transportdata.tw';
const AUTH = HOST + '/auth/realms/TDXConnect/protocol/openid-connect/token';
const DAY = 86400, LIVE = 20;

class Bad extends Error {}
const bad = m => { throw new Bad(m) };
const one = (v, list) => list.includes(v) ? v : bad('參數不對');
const ids = (v, max) => {
  const a = String(v || '').split(',').filter(Boolean);
  return a.length && a.length <= max && a.every(x => /^[A-Za-z0-9_-]{1,24}$/.test(x)) ? a : bad('代碼不對');
};
const num = (v, lo, hi) => { const n = Number(v); return v && n >= lo && n <= hi ? n : bad('數字不對') };
const point = v => { const [a, b] = String(v || '').split(','); return num(a, 21, 26.5).toFixed(4) + ',' + num(b, 118, 123).toFixed(4) };
const anyOf = (f, a) => a.map(x => `${f} eq '${x}'`).join(' or ');
const SYSTEMS = ['TRTC', 'NTMC', 'KRTC', 'KLRT', 'TYMC', 'TMRT', 'NTDLRT', 'NTALRT', 'NTRT', 'TRTCMG'];
const COUNTIES = ['Taipei', 'NewTaipei', 'Taoyuan', 'Taichung', 'Tainan', 'Kaohsiung', 'Keelung', 'Hsinchu', 'HsinchuCounty', 'MiaoliCounty', 'ChanghuaCounty', 'NantouCounty', 'YunlinCounty', 'ChiayiCounty', 'Chiayi', 'PingtungCounty', 'YilanCounty', 'HualienCounty', 'TaitungCounty', 'KinmenCounty', 'PenghuCounty', 'LienchiangCounty'];
const sys = p => one(p.sys, SYSTEMS);
// 公路客運是另一個端點。兩種路徑都是從白名單組出來的，網址裡的字不會直接放進路徑
const buses = p => { const c = one(p.city, [...COUNTIES, 'InterCity']); return c === 'InterCity' ? c : 'City/' + c };

// 只開放這幾種查詢，其他路徑一律拒絕，免得別人拿這個網址當成通用的 TDX 入口
const metro = (name, ttl) => p => ({ path: `/api/basic/v2/Rail/Metro/${name}/${sys(p)}`, ttl });
export const QUERIES = {
  'metro-station': metro('Station', 7 * DAY),
  'metro-s2s': metro('S2STravelTime', 7 * DAY),
  'metro-transfer': metro('LineTransfer', 7 * DAY),
  'metro-frequency': metro('Frequency', 7 * DAY),
  'metro-timetable': p => ({ ...metro('StationTimeTable', DAY)(p), q: { $filter: anyOf('StationID', ids(p.ids, 12)) } }),
  'metro-live': p => ({ ...metro('LiveBoard', LIVE)(p), select: 'LineID,StationID,StationName,TripHeadSign,DestinationStationID,DestinationStationName,ServiceStatus,EstimateTime,SrcUpdateTime,UpdateTime' }),
  'bus-eta': p => ({ path: `/api/basic/v2/Bus/EstimatedTimeOfArrival/${buses(p)}`, ttl: LIVE, q: { $filter: anyOf('RouteUID', ids(p.routes, 24)) }, select: 'StopUID,RouteUID,SubRouteUID,Direction,EstimateTime,StopStatus,NextBusTime,SrcTransTime,SrcUpdateTime,UpdateTime' }),
  'tra-station': () => ({ path: '/api/basic/v3/Rail/TRA/Station', ttl: 7 * DAY }),
  'tra-od': p => ({ path: `/api/basic/v3/Rail/TRA/DailyTrainTimetable/OD/${ids(p.o, 1)[0]}/to/${ids(p.d, 1)[0]}/${/^\d{4}-\d\d-\d\d$/.test(p.date || '') ? p.date : bad('日期不對')}`, ttl: DAY / 4 }),
  'tra-live': () => ({ path: '/api/basic/v3/Rail/TRA/TrainLiveBoard', ttl: LIVE }),
  // TDX 的找路線服務：出發時間要比現在晚，gc=1 表示重視時間，不收先轉乘上限（帶 0 會查無資料）
  'route': p => ({ path: '/api/maas/routing', ttl: 240, raw: 1, q: { origin: point(p.o), destination: point(p.d), gc: '1', top: '5', transit: '4,5,6,7', depart: /^\d{4}-\d\d-\d\dT\d\d:\d\d:00$/.test(p.t || '') ? p.t : bad('時間不對'), first_mile_mode: '0', last_mile_mode: '0' } }),
};

let token = null, asking = null, calls = [];
const plain = new Set(); // 不接受 $select 的查詢，記下來就不再試
export const forget = () => { token = null; asking = null; calls = []; plain.clear() };

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const fail = (status, error, msg, more) => json({ error, msg, ...more }, status);

async function sameText(a, b) {
  const h = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([h(a), h(b)]);
  return x.reduce((d, v, i) => d | (v ^ y[i]), 0) === 0;
}

async function getToken(env) {
  if (token && token.until > Date.now()) return token.v;
  asking ||= (async () => {
    const r = await fetch(AUTH, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'client_credentials', client_id: env.TDX_ID.trim(), client_secret: env.TDX_SECRET.trim() }) });
    if (!r.ok) throw Object.assign(new Error('token'), { status: r.status });
    const j = await r.json();
    token = { v: j.access_token, until: Date.now() + (Math.max(120, j.expires_in || 3600) - 60) * 1000 };
    return token.v;
  })().finally(() => { asking = null });
  return asking;
}

// 基礎會員每分鐘 5 次。這裡先擋，比被 TDX 擋下來好
function wait(env) {
  const now = Date.now(), max = Number(env.TDX_PER_MIN) || 5;
  calls = calls.filter(t => now - t < 60000);
  if (calls.length >= max) return Math.ceil((60000 - (now - calls[calls.length - max])) / 1000);
  calls.push(now);
  return 0;
}

async function ask(name, def, env) {
  const url = select => {
    const u = new URL(HOST + def.path);
    for (const [k, v] of Object.entries(def.q || {})) u.searchParams.set(k, v);
    if (!def.raw) u.searchParams.set('$format', 'JSON');
    if (select) u.searchParams.set('$select', def.select);
    return u.toString().replace(/\+/g, '%20');
  };
  const go = async select => {
    const s = wait(env);
    if (s) return Object.assign(fail(429, 'busy', 'TDX 每分鐘的次數用完了，稍等一下', { wait: s }), { own: true });
    return fetch(url(select), { headers: { authorization: 'Bearer ' + await getToken(env), accept: 'application/json' } });
  };
  const sel = !!def.select && !plain.has(name);
  let r = await go(sel);
  if (r.status === 401) { token = null; r = await go(sel) }
  if (r.status === 400 && sel) { r = await go(false); if (r.ok) plain.add(name) }
  return r;
}

async function api(request, env, ctx) {
  const url = new URL(request.url), name = url.pathname.slice(5), has = k => !!(env[k] || '').trim();
  const right = has('SITE_PASS') && await sameText(request.headers.get('x-pass') || '', encodeURIComponent(env.SITE_PASS.trim()));
  if (name === 'status') return json({ pass: has('SITE_PASS'), key: has('TDX_ID') && has('TDX_SECRET'), right });
  if (!has('SITE_PASS')) return fail(503, 'nopass', '網站還沒設定通行碼');
  if (!right) { await new Promise(f => setTimeout(f, 400)); return fail(401, 'pass', '通行碼不對') }
  if (!has('TDX_ID') || !has('TDX_SECRET')) return fail(503, 'nokey', '網站還沒放 TDX 金鑰');
  const make = Object.hasOwn(QUERIES, name) && QUERIES[name];
  if (!make || request.method !== 'GET') return fail(404, 'what', '沒有這種查詢');

  const p = Object.fromEntries(url.searchParams), def = make(p);
  const key = new Request(`${url.origin}/api/_cache/${name}?${new URLSearchParams(Object.entries(p).sort())}`);
  const store = globalThis.caches?.default, old = await store?.match(key);
  const out = (body, at, hit) => new Response(body, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-at': at, 'x-hit': hit } });
  if (old) return out(old.body, old.headers.get('x-at'), '1');

  let r;
  try { r = await ask(name, def, env) } catch (e) {
    if (e.message === 'token') return e.status === 429 ? fail(429, 'busy', 'TDX 忙線中', { wait: 20 }) : fail(502, 'key', 'TDX 不收這組金鑰', { status: e.status });
    return fail(502, 'down', '連不上 TDX');
  }
  if (r.own) return r;
  if (r.status === 429) return fail(429, 'busy', 'TDX 忙線中', { wait: Math.min(60, Number(r.headers.get('retry-after')) || 20) });
  if (!r.ok) return fail(502, 'tdx', 'TDX 回了錯誤', { status: r.status, detail: (await r.text()).slice(0, 300) });
  const at = String(Date.now()), [a, b] = r.body.tee();
  const keep = store?.put(key, new Response(b, { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${def.ttl}`, 'x-at': at } }));
  if (keep) ctx?.waitUntil ? ctx.waitUntil(keep) : await keep; else b.cancel();
  return out(a, at, '0');
}

export default {
  async fetch(request, env, ctx) {
    if (!new URL(request.url).pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try { return await api(request, env, ctx) } catch (e) {
      return e instanceof Bad ? fail(400, 'param', e.message) : fail(500, 'oops', '後端出錯了');
    }
  },
};
