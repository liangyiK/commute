// 打包工具共用：帶金鑰向 TDX 要資料。金鑰只從環境變數 TDX_ID、TDX_SECRET 讀，不寫進檔案，也不印出來。
const HOST = 'https://tdx.transportdata.tw', AUTH = HOST + '/auth/realms/TDXConnect/protocol/openid-connect/token';
const GAP = 12500; // 免費會員每分鐘 5 次
export const used = { calls: 0, bytes: 0 }; // 這一輪用了幾次、多少流量，工具結束前要印出來
let token = null, last = 0;
export const hasKey = (env = process.env) => !!(env.TDX_ID?.trim() && env.TDX_SECRET?.trim());

// tdx('/api/basic/v2/Bus/StopOfRoute/City/Kaohsiung', { $select: 'RouteUID,Stops' }) → 解析好的 JSON
export async function tdx(path, query = {}, { env = process.env, go = fetch, sleep = ms => new Promise(f => setTimeout(f, ms)), now = Date.now } = {}) {
  if (!hasKey(env)) throw new Error('沒有 TDX 金鑰，請先設定環境變數 TDX_ID 和 TDX_SECRET');
  const url = new URL(HOST + path);
  for (const [k, v] of Object.entries({ ...query, $format: 'JSON' })) url.searchParams.set(k, v);
  for (let n = 1; ; n++) {
    if (!token || token.until < now()) {
      const r = await go(AUTH, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'client_credentials', client_id: env.TDX_ID.trim(), client_secret: env.TDX_SECRET.trim() }), signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error('TDX 不收這組金鑰，代碼 ' + r.status);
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
