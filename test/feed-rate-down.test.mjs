// 要跑比較久，自己一個檔，可以和別的測試同時跑
import test from 'node:test'; import assert from 'node:assert/strict';
import { busiest } from '../dev/world.mjs';

test('穩定狀態每分鐘 TDX 呼叫不超過 2.5 次（公開檔掛掉）', async t => {
  const worst = await busiest(true);
  t.diagnostic('最多每分鐘 ' + worst.toFixed(2) + ' 次');
  assert.ok(worst > 0 && worst <= 2.5, String(worst));
});
