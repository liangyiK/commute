import test from 'node:test';
import assert from 'node:assert/strict';
import { tdx, used, hasKey } from '../tools/tdx.mjs';
const env = { TDX_ID: 'a', TDX_SECRET: 'b' };
const world = replies => { let t = 1e6; const seen = []; return { seen, opt: { env, now: () => t, sleep: async ms => { t += ms }, go: async url => { url = String(url); if (url.includes('/auth/')) return new Response(JSON.stringify({ access_token: 'x', expires_in: 3600 })); seen.push([t, url]); const r = replies.shift(); return new Response(r[1], { status: r[0] }) } } } };

test('沒有金鑰就直接說明，不打外部網路', async () => {
  assert.equal(hasKey({}), false);
  await assert.rejects(tdx('/x', {}, { env: {}, go: () => assert.fail('不該呼叫') }), /沒有 TDX 金鑰/);
});
test('間隔至少 12.5 秒，忙線會重試，會累計次數和流量', async () => {
  const w = world([[200, '[1]'], [429, ''], [200, '\uFEFF[2]']]), before = { ...used };
  assert.deepEqual(await tdx('/api/a', { $select: 'A,B' }, w.opt), [1]);
  assert.deepEqual(await tdx('/api/b', {}, w.opt), [2]);
  assert.equal(used.calls - before.calls, 3); assert.ok(used.bytes > before.bytes);
  assert.ok(w.seen.every(([t], i) => !i || t - w.seen[i - 1][0] >= 12500));
  assert.match(w.seen[0][1], /select=A%2CB/);
});
test('參數錯不重試', async () => { const w = world([[400, '']]); await assert.rejects(tdx('/api/c', {}, w.opt), /代碼 400/); assert.equal(w.seen.length, 1) });
