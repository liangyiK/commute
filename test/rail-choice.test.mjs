import test from 'node:test';
import assert from 'node:assert/strict';
import { clock, Data, plan } from '../public/js/core.js';
import { card, compareTable } from '../public/js/cards.js';

const c=clock(Date.parse('2027-01-04T08:00:00+08:00'));
const A={id:'A',name:'甲',lat:25,lng:121}, B={id:'B',name:'乙',lat:25,lng:121.1}, C={id:'C',name:'丙',lat:25,lng:121.2};
const s={max:15,buf:2,om:true,ot:true,ob:true,pin:[],walk:{},to:{n:'終點'}};
function setup(transfer=false) {
  const d=new Data();
  d.keep('tra-station',{},[A,B,C],c.ms);
  const timetable=(o,dest,rows)=>d.keep('tra-od',{o,d:dest,date:c.date},rows.map(([no,dep,arr])=>({no,dep,arr,type:'區間'})),c.ms);
  timetable('A','B',[['01',481,495],['02',485,495],['03',490,500],['04',490,504],['05',500,509],['06',520,531],['07',530,540]]);
  if (transfer) {
    timetable('B','C',[['11',499,509],['12',512,522]]);
    d.saved=[{a:A,b:C,v:[{w:1,e:3,legs:[{k:'rail',from:A,to:B,d:10,xw:0},{k:'rail',from:B,to:C,d:10,xw:3}]}]}];
  }
  const get=(opts={},at=c,settings=s)=>plan(d,settings,A,transfer ? C : B,'home',at,opts).all.find(r=>r.legs.length===(transfer ? 2 : 1));
  const inspect=get().key;
  const check=(id,at=c,settings=s,limit=4)=>get({inspect,trains:new Map([[inspect,id]]),limit},at,settings);
  const delay=(no,n,age=0)=>d.put('tra-live',{}, {TrainLiveBoards:[{TrainDate:c.date,TrainNo:no,DelayTime:n,SrcUpdateTime:new Date(c.ms-age*60000).toISOString()}]},c.ms);
  return {check,delay,get,html:r=>card(r,c,true,s,d)};
}
test('後班從走得到的第一班列起，同分鐘不同車次能逐一選擇，繼續展開至末班',()=>{
  const {check,html}=setup();
  const row=check();
  assert.deepEqual(row.trains.map(x=>x.t),[485,490,490,500]);
  assert.equal(row.moreTrains,2);
  assert.equal(new Set(row.trains.map(x=>x.trainId)).size,4);
  const chosen=check(row.trains[2].trainId);
  assert.equal(chosen.board,490);
  assert.equal(chosen.off,504);
  assert.equal(chosen.times[0].note,'區間04');
  assert.equal(chosen.soon,490);
  assert.match(html(chosen),/已選 08:10 · 區間04/);
  const all=check(null,c,s,9);
  assert.equal(all.trains.length,6);
  assert.match(html(check(all.trains.at(-1).trainId)),/本營運日查無更晚/);
});
test('實際車次誤點換序仍選對車，倒數、抵達、比較和資料時間一起重算',()=>{
  const {check,delay,html}=setup();
  const id=check().trains[1].trainId;
  delay('03',13);
  const r=check(id);
  assert.equal(r.board,503);assert.equal(r.off,513);
  assert.equal(r.trains.find(x=>x.current).t,503);
  assert.equal(r.times[0].delay,13);assert.equal(r.live,'即時');
  assert.match(html(r),/誤點 13 分（原訂 08:10）/);
  assert.match(html(r),/08:00 更新/);
  assert.match(compareTable([r,r],c),/區間03，誤點 13 分/);
  delay('03',0);assert.match(html(check(id)),/區間03，準點/);
});
test('過期或指定時間只列班表，缺少誤點不可當作準點',()=>{
  const {check,delay,html}=setup();
  const id=check().trains[1].trainId;
  delay('03',7,10);
  const r=check(id);
  assert.equal(r.board,490);
  assert.match(html(r),/誤點資料已過期/);
  assert.doesNotMatch(html(r),/準點|誤點 7 分/);
  delay('03',7);
  const schedule=check(id,{...c,scheduled:true});
  assert.equal(schedule.board,490);
  assert.doesNotMatch(card(schedule,{...c,scheduled:true},true,s),/準點|誤點 7 分|即時/);
});
test('改搭時按新班次實際抵達時間重算接駁，轉不上不捏造到站時間',()=>{
  const {check,html}=setup(true);
  const r=check(), later=check(r.trains[1].trainId);
  assert.equal(r.arr,512);assert.equal(later.arr,525);
  assert.equal(later.legs[1].at,512);
  assert.equal(later.legs[1].tr,12);
  assert.equal(r.trains[1].arr,525);
  const all=check(null,c,s,9);
  assert.equal(all.trains.at(-1).arr,undefined);
  assert.match(html(all),/aria-pressed="false" disabled>.*轉乘待確認/);
});
test('誤點更正、步行變慢或時間過去時解除原班，末班後保留面板提示',()=>{
  const {check,delay,html}=setup();
  delay('01',6);
  const id=check().trains.find(x=>x.note.includes('區間01')).trainId;
  delay('01',0);
  assert.ok(check(id).expired);
  const row=check(), pick=row.trains[0].trainId;
  assert.equal(check(pick,c,{...s,walk:{[row.wk]:5}}).board,490);
  const end=check(pick,clock(c.ms+60*60000));
  assert.ok(end.expired);
  assert.equal(end.arr,undefined);
  assert.match(html(end),/目前查無可搭班次/);
});
test('只有點選的路段改搭，不影響其他查詢或把選擇寫進設定',()=>{
  const {check,get,html}=setup();
  const id=check().trains[3].trainId;
  assert.equal(check(id).board,500);
  assert.equal(get().board,485);
  assert.equal(get({trains:new Map([['另一段',id]])}).board,485);
  assert.match(html(get()),/趕不上？看後續班次/);
  assert.equal(get().trains,undefined);
});

test('趕不上首班時只顯示一次可搭時間，倒數和更新時刻屬於真正可搭的班次',()=>{
  const {get,delay}=setup();
  delay('02',2);
  const summary=card(get(),c,false,s).replace(/<[^>]+>/g,' ');
  assert.equal(summary.match(/可搭 08:07/g)?.length,1);
  assert.match(summary,/08:01 可能趕不上.*即時 · 08:00 更新.*7 分後發車.*區間02，誤點 2 分/);
  delay('01',0);
  const freshMissed=card(get(),c,false,s).replace(/<[^>]+>/g,' ');
  assert.doesNotMatch(freshMissed,/準點|即時 · 08:00 更新/);
  assert.match(freshMissed,/時刻表.*5 分後發車.*可搭 08:05/);
});
