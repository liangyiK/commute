// 在自己電腦上看畫面：node dev/server.mjs，打開 http://127.0.0.1:8788，通行碼 demo。
// 用真的 _worker.js 配假的 TDX 回應；公車到站由瀏覽器抓真的公開檔。
// 加上 taiwan 參數（node dev/server.mjs taiwan）會多給高雄、屏東、台中、臺東的假資料檔，看全台版的畫面。
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { extname, join, resolve, sep } from 'node:path';
import worker from '../public/_worker.js';
import { fakeTdx } from './fake.mjs';
import { dataFile } from './taiwan.mjs';

const ROOT = fileURLToPath(new URL('../public/', import.meta.url));
const TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' };

async function file(request) {
  let path;
  try { path = decodeURIComponent(new URL(request.url).pathname) } catch { return new Response('網址不對', { status: 400 }) }
  const full = resolve(join(ROOT, path.endsWith('/') ? path + 'index.html' : path));
  if (!full.startsWith(resolve(ROOT) + sep) || path === '/_worker.js') return new Response('沒有這個檔案', { status: 404 });
  const data = env.taiwan && /^\/data\/([\w-]+)\.json$/.exec(path);
  if (data) { const s = dataFile(data[1]); return s ? new Response(s, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } }) : new Response('沒有這個檔案', { status: 404 }) }
  try { return new Response(await readFile(full), { headers: { 'content-type': (TYPE[extname(full)] || 'application/octet-stream') + '; charset=utf-8', 'cache-control': 'no-store' } }) } catch { return new Response('沒有這個檔案', { status: 404 }) }
}
export const env = { TDX_ID: 'demo', TDX_SECRET: 'demo', SITE_PASS: 'demo', ASSETS: { fetch: file } };

export function start(port = 8788) {
  const server = createServer(async (req, res) => {
    const r = await worker.fetch(new Request(new URL(req.url, 'http://127.0.0.1:' + port), { method: req.method, headers: req.headers }), env);
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  });
  return new Promise((ok, no) => server.once('error', no).listen(port, '127.0.0.1', () => ok(server)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const real = globalThis.fetch;
  globalThis.fetch = async (input, init) => String(input).startsWith('https://tdx.transportdata.tw/') ? fakeTdx(input) : real(input, init);
  env.taiwan = process.argv.includes('taiwan');
  await start();
  console.log('打開 http://127.0.0.1:8788，通行碼 demo');
}
