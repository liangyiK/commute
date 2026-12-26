import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildIndex } from '../tools/index.mjs';

async function folder(t, files) {
  const dir = await mkdtemp(join(tmpdir(), 'idx-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [f, v] of Object.entries(files)) await writeFile(join(dir, f), typeof v === 'string' ? v : JSON.stringify(v));
  return pathToFileURL(dir + '/');
}

test('舊站牌檔從站牌算範圍，新格式用自己的，班表沒有就借站牌檔', async t => {
  const dir = await folder(t, {
    'bus-Taipei.json': { at: 5, city: 'Taipei', names: [], routes: [['1', 'a', [['s', 0, 2500000, 12150000]], [['t', 0, 2510000, 12140000], ['z', 0, 0, 0]]]] },
    'bus-Kaohsiung.json': { v: 2, at: 9, box: [22.4, 120.2, 23.4, 120.9], routes: [] },
    'sched-Taipei.json': { v: 2, at: 7, runs: {} },
    'metro-KRTC.json': { at: 3, sys: 'KRTC', box: [22.5, 120.2, 22.8, 120.4] },
    'tra.json': { at: 4, box: [22, 120, 25, 122] },
    'sched-Nowhere.json': { at: 99, runs: {} },
    'rail.json': { at: 100 }, 'days.json': { at: 100 }, 'index.json': '壞掉的舊目錄', 'x.tmp': '',
  });
  const logs = [], idx = await buildIndex(dir, s => logs.push(s));
  assert.deepEqual(JSON.parse(await readFile(new URL('index.json', dir), 'utf8')), idx);
  assert.deepEqual(idx.packs.map(p => [p.f, p.kind, p.id]), [['bus-Kaohsiung', 'bus', 'Kaohsiung'], ['bus-Taipei', 'bus', 'Taipei'], ['metro-KRTC', 'metro', 'KRTC'], ['sched-Taipei', 'sched', 'Taipei'], ['tra', 'tra', 'TRA']]);
  assert.equal(idx.at, 9);
  assert.deepEqual(idx.packs[1].box, [25, 121.4, 25.1, 121.5]);
  assert.deepEqual(idx.packs[3].box, idx.packs[1].box);
  assert.ok(logs.some(s => s.startsWith('sched-Nowhere')));
});

test('壞掉的資料檔不寫目錄', async t => {
  const dir = await folder(t, { 'tra.json': '{', 'index.json': '舊' });
  await assert.rejects(buildIndex(dir, () => {}), /tra\.json/);
  assert.equal(await readFile(new URL('index.json', dir), 'utf8'), '舊');
});

test('現有的雙北站牌檔算得出合理範圍', async t => {
  const dir = await folder(t, {});
  for (const f of ['bus-Taipei.json', 'bus-NewTaipei.json']) await copyFile(new URL('../public/data/' + f, import.meta.url), new URL(f, dir));
  const idx = await buildIndex(dir, () => {});
  assert.equal(idx.packs.length, 2);
  for (const { box: [s, w, n, e], kb } of idx.packs) { assert.ok(s > 24 && n < 26 && w > 120.5 && e < 122.5); assert.ok(kb > 500) }
});
