import test from 'node:test';
import assert from 'node:assert/strict';
import { clock, plan, network } from '../public/js/core.js';
import { sample } from '../dev/fake.mjs';
import { restore } from '../public/js/journey.js';
import * as view from '../public/js/cards.js';
const c = clock(Date.parse('2027-01-04T08:55:00+08:00')), d = sample({bus:false});
const get = id => network(d).st.get('TRTC:' + id);
const s = restore({}); s.from = {...get('BL06'), n:'府中'}; s.to = {...get('G19'), n:'松山'};
const options = plan(d,s,s.from,s.to,'home',c).ok.filter(o => o.cat === 'metro');
const label = html => (html || '').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
const card = (o, open=false) => view.card(o,c,open,s);
test('未展開的兩卡已能比較門到門時間、抵達、後段步行及轉乘', () => {
  const [x,y] = options.map(o => label(card(o)));
  assert.match(x,/35\s*分/); assert.match(x,/09:30/); assert.match(x,/西門/);
  assert.match(x,/轉\s*1\s*次/); assert.match(y,/45\s*分/); assert.match(y,/09:40/);
  assert.match(y,/直達/); assert.match(y,/13\s*分/);
});
test('第一班趕不上，卡片標出提醒與可以搭的班次', () => {
  const x = label(card(options[0]));
  assert.match(x,/趕不上/); assert.match(x,/08:59/);
});
test('已知倒數但不可能趕上時不出現假的到達或壞掉的時刻', () => {
  const o = { ...options[0], arr:undefined, board:undefined, times:[options[0].times[0]], state:'missed' };
  const x = label(card(o,true)); assert.match(x,/趕不上/); assert.match(x,/後班|下一班/);
  assert.doesNotMatch(x,/NaN|undefined|09:30|抵達\s*00:00/);
});
test('步行卡也可以展開查看估算依據及地圖', () => {
  const o = { key:'walk', nm:'走路', cat:'walk', legs:[], w:16, e:0, arr:551, times:[] };
  const x = label(card(o,true)); assert.match(x,/09:11/); assert.match(x,/估算/); assert.match(x,/地圖/);
});
test('到站失敗和確認收班不可合併，未查詢路線可指定優先順序', () => {
  const rows = ['closed','stale','unchecked','failed','missing'].map((state,i) => ({
    nm:'公車'+i, state, why:'班次資料', legs:[{ r:{ city:'Kaohsiung', route:'KHH'+i } }]
  }));
  const html = view.unavailable(rows,s,false);
  assert.match(label(html),/收班/); assert.match(label(html),/過期/);
  assert.match(label(html),/未查詢/); assert.match(label(html),/優先/); assert.match(label(html),/失敗/);
  assert.doesNotMatch(html,/現在沒有車的 5/);
});
test('路線與站名中的符號會當文字顯示', () => {
  const o = { ...options[1], legs:options[1].legs.map(l=>({...l, nm:'A & B', x:'<svg onload=1>'})) };
  const html = card(o,true); assert.match(html,/(&(lt|#60);)svg onload=1(&(gt|#62);)/); assert.doesNotMatch(html,/<svg onload/);
});
test('地圖摘要只列可搭的上車時刻，重疊路線不重複同一班',()=>{
  assert.equal(view.boardingLabel(options,c),'板南線 4 分後');
  const label = view.boardingLabel(options,{...c,scheduled:true});
  assert.equal(label,'板南線 08:59');
  assert.equal(view.boardingLabel([{...options[0],board:null,state:'missed'}],c),'板南線 後班未定');
});
test('並排比較保留自選路線，預設讓轉乘與直達看得見',()=>{
  const third = {...options[0],key:'third',arr:options[0].arr+2};
  const rows = [third,options[1],options[0]];
  const pair = view.comparison(rows,[]);
  assert.deepEqual(pair.map(x=>x.key),[options[0].key,options[1].key]);
  assert.deepEqual(view.comparison(rows,[third.key,options[1].key]),[third,options[1]]);
  assert.deepEqual(view.comparison([third],[]),[third]);
  const table = label(view.compareTable(pair,c));
  for (const q of ['35 分','45 分','09:30','09:40','西門','直達','末段步行','13 分','候車','4 分']) assert.ok(table.includes(q),q);
  assert.ok(!table.includes('推薦'));
});
test('上班表與前班倒數來源不同時，提醒和可搭班次都各有標示',()=>{
  const row = structuredClone(options[0]);
  row.times[0].src='即時'; row.times[0].updated=c.ms;
  const html = label(card(row));
  assert.match(html,/即時.*1 分後.*可能趕不上.*時刻表.*08:59/);
});

test('無倒數的夜間清單也說明異常來源，一個原因只列一次',()=>{
  const rows=[...options].map(o=>({...o,legs:o.legs.map(l=>({...l,issue:'zero'})),state:'closed',why:'已收班'}));
  const body=label(view.unavailable(rows,s,false));
  assert.match(body,/收班/);
  assert.match(body,/倒數全為零/);
  assert.match(body,/捷運/);
  assert.equal((body.match(/倒數全為零/g)||[]).length,1);
});
test('比較時相同班表只標一次，過期警告說清楚改用的時間依據',()=>{
  const o=structuredClone(options[0]); o.legs[0].issue='stale';
  assert.match(label(card(o)),/即時資料已過期，改用時刻表/);
  assert.doesNotMatch(label(view.compareTable([o,options[1]],c)),/時刻表 → 時刻表/);
  assert.match(label(view.compareTable([o,options[1]],c)),/過期/);
});
test('缺乏後段班次時仍保留上車來源與查詢失敗原因',()=>{
  const o=structuredClone(options[0]);
  o.arr=undefined; o.incomplete=true;
  Object.assign(o.legs[1],{issue:'failed',src:undefined,at:undefined});
  assert.match(label(card(o,true)),/後續轉乘班次待確認/);
  assert.match(label(card(o,true)),/連線失敗/);
  assert.match(label(view.compareTable([o,options[1]],c)),/連線失敗/);
});

test('展開行程提供班表日期，即時時間分開標示為更新或接收',()=>{
  const o=structuredClone(options[0]);
  const info=label(view.card(o,c,true,s,d));
  assert.match(info,/台北捷運.*20\d\d-\d\d-\d\d/);
  const live={...o,times:[{...o.times[0],src:'即時',updated:c.ms}]};
  assert.match(label(card(live)),/08:55 更新/);
  live.times[0].receivedOnly=true;
  assert.match(label(card(live)),/08:55 接收/);
});

test('比較摘要直接列出省下的時間、步行差和轉乘代價，切換 A B 同步反轉',()=>{
  const [via,direct]=options;
  const note=(a,b)=>label(view.compareTable([a,b],c));
  assert.match(note(via,direct),/A 比 B 早 10 分.*少走 10 分.*多轉 1 次/);
  assert.match(note(direct,via),/A 比 B 晚 10 分.*多走 10 分.*少轉 1 次/);
  assert.match(note(via,{...direct,arr:via.arr}),/同時抵達/);
  const unknown=note(via,{...direct,arr:null});
  assert.match(unknown,/無法比較抵達時間差/);
  assert.doesNotMatch(unknown,/NaN|Infinity|早 \d+ 分|晚 \d+ 分/);
});
test('不同城市的同名公車在卡片與比較表都有縣市名稱',()=>{
  const row=city=>({...options[1],legs:[{...options[1].legs[0],k:'bus',city,nm:'紅1'}]});
  const a=row('Kaohsiung'),b=row('PingtungCounty');
  assert.match(label(card(a)),/高雄市.*紅1/);
  assert.match(label(view.compareTable([a,b],c)),/高雄市.*紅1.*屏東縣.*紅1/);
});
