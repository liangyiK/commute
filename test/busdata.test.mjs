import test from 'node:test'; import assert from 'node:assert/strict';
import { packStops, openStops, readEta, countStops } from '../public/js/busdata.js';
const stop = (Id, routeId, seqNo, goBack, nameZh, latitude = '25.01', longitude = '121.56') => ({ Id, routeId, seqNo, goBack, nameZh, latitude, longitude });
test('站牌打包再展開，順序、方向和座標都對', () => {
  const p = packStops([stop(3, 9, 2, '0', '丙'), stop(1, 9, 0, '0', '甲', '25.012345'), stop(2, 9, 1, '0', '乙'), stop(4, 9, 0, '1', '丙'), stop(5, 9, 1, '1', '甲'), stop(6, 8, 0, '0', '沒名字的路線'), stop(7, 9, 3, '0', '壞座標', '0')], [{ Id: 9, nameZh: '669' }, { Id: 9, nameZh: '669' }], 'Taipei', 5);
  assert.equal(countStops(p), 5); assert.deepEqual(p.names, ['甲', '丙', '乙'].sort((a, b) => p.names.indexOf(a) - p.names.indexOf(b)));
  const o = openStops(JSON.parse(JSON.stringify(p))), [go, back] = o.byName.get('669');
  assert.deepEqual(go.stops.map(s => s.id + s.name), ['1甲', '2乙', '3丙']); assert.deepEqual(back.stops.map(s => s.id + s.name), ['4丙', '5甲']);
  assert.equal(go.dir, 0); assert.equal(back.dir, 1); assert.ok(Math.abs(go.stops[0].lat - 25.012345) < 1e-5);
});
test('到站時間的五種狀態，還有還沒發車的預定時間', () => {
  const B = (StopID, EstimateTime, GoBack) => ({ RouteID: 1, StopID, EstimateTime, GoBack }), { at, rows } = readEta({ EssentialInfo: { UpdateTime: '2026/12/25 20:12:00' }, BusInfo: [B(1, '428', '1'), B(2, '4151', '2'), B(3, '-1', '0'), B(4, '-2', '0'), B(5, '-3', '3'), B(6, '-4', '2'), B(7, '', '0')] });
  assert.equal(at, Date.parse('2026-12-25T12:12:00Z')); assert.deepEqual([1, 2, 3, 4, 5, 6].map(i => rows.get(i).st), [0, 1, 1, 2, 3, 4]);
  assert.equal(rows.get(1).t, at + 428000); assert.equal(rows.get(3).t, null); assert.equal(rows.has(7), false);
});
test('只留需要的站；格式不對要丟出錯誤', () => {
  const j = { EssentialInfo: { UpdateTime: '2026/12/25 20:12:00' }, BusInfo: [{ StopID: 1, EstimateTime: '5' }, { StopID: 2, EstimateTime: '5' }] };
  assert.deepEqual([...readEta(j, new Set([2])).rows.keys()], [2]); assert.throws(() => readEta({})); assert.throws(() => readEta(null));
});
