// 打包工具共用：帶金鑰向 TDX 要資料。金鑰只從環境變數 TDX_ID、TDX_SECRET 讀，不寫進檔案，也不印出來。
const HOST = 'https://tdx.transportdata.tw', AUTH = HOST + '/auth/realms/TDXConnect/protocol/openid-connect/token';
const GAP = 12500; // 免費會員每分鐘 5 次
export const used = { calls: 0, bytes: 0 }; // 這一輪用了幾次、多少流量，工具結束前要印出來
let token = null, last = 0;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// 貼金鑰常見的失誤：多了空白、引號或「Client Id:」這類標題，或是兩格貼反（Secret 是一整串 UUID，Id 不是）
const clean = v => String(v || '').replace(/^\s*["']?\s*client[\s_-]*(id|secret)["']?\s*[:=：]?\s*/i, '').replace(/["'\s]/g, '');
export function keys(env = process.env) {
  const id = clean(env.TDX_ID), secret = clean(env.TDX_SECRET);
  return UUID.test(id) && !UUID.test(secret) ? { id: secret, secret: id } : { id, secret };
}
// 只說格式，不能帶出金鑰內容：執行紀錄是公開的
export function shape(env = process.env) {
  const { id, secret } = keys(env), out = [];
  if (UUID.test(id)) out.push('兩格都是 Secret 的格式，少了 Client Id');
  else if (id.includes('@')) out.push('Client Id 填成信箱了');
  else if (!/-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}$/i.test(id)) out.push('Client Id 的格式和一般的不同');
  if (!UUID.test(secret)) out.push('Client Secret 的格式和一般的不同');
  return out.join('；') || '兩格的格式都對，可能是金鑰已停用、還沒生效，或貼到不同組的';
}
export const hasKey = (env = process.env) => !!(env.TDX_ID?.trim() && env.TDX_SECRET?.trim());

// tdx('/api/basic/v2/Bus/StopOfRoute/City/Kaohsiung', { $select: 'RouteUID,Stops' }) → 解析好的 JSON
export async function tdx(path, query = {}, { env = process.env, go = fetch, sleep = ms => new Promise(f => setTimeout(f, ms)), now = Date.now } = {}) {
  if (!hasKey(env)) throw new Error('沒有 TDX 金鑰，請先設定環境變數 TDX_ID 和 TDX_SECRET');
  const url = new URL(HOST + path);
  for (const [k, v] of Object.entries({ ...query, $format: 'JSON' })) url.searchParams.set(k, v);
  for (let n = 1; ; n++) {
    if (!token || token.until < now()) {
      const k = keys(env), r = await go(AUTH, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'client_credentials', client_id: k.id, client_secret: k.secret }), signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(`TDX 不收這組金鑰，代碼 ${r.status}（${shape(env)}）`);
      const j = await r.json();
      token = { v: j.access_token, until: now() + (Math.max(120, j.expires_in || 3600) - 60) * 1000 };
    }
    const wait = last + GAP - now();
    if (wait > 0) await sleep(wait);
    last = now(); used.calls++;
    let r = null, text = '';
    try { r = await go(url.toString().replace(/\+/g, '%20'), { headers: { authorization: 'Bearer ' + token.v, accept: 'application/json' }, signal: AbortSignal.timeout(120000) }); text = await r.text() } catch (e) { if (n >= 3) throw new Error(`${path} 連不上：${e.message}`) }
    used.bytes += Number(r?.headers.get('content-length')) || Buffer.byteLength(text);
    if (r?.ok) return JSON.parse(text.replace(/^\uFEFF/, ''));
    if (r?.status === 401 && n < 3) { token = null; continue }
    if (n >= 3 || r && r.status !== 429 && r.status < 500) throw new Error(`${path} 失敗，代碼 ${r?.status}`);
    await sleep(60000);
  }
}
