// 只重播基準提交 d70a848 的固定資料。用 node dev/replay.mjs 手動驗收，不加入每週更新的通用測試。
// 啟動本機 Worker，TDX 內容為模擬。只讀內建檔，不讀瀏覽器、系統定位、帳號或金鑰。
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { installScenario } from './acceptance.mjs';
import { start,env } from './server.mjs';
import { load,loadPacks,ask } from '../public/js/api.js';
import { Data,clock,network,plan,needs,wantPacks,hm } from '../public/js/core.js';
import { restore,pointKey,firstService,minutesOnFoot,transfers,matchPlaces,stations } from '../public/js/journey.js';
import { card,compareTable,unavailable } from '../public/js/cards.js';

const peer=globalThis.fetch, actual=Date.now;
const scenario=installScenario('basic');
const stub=globalThis.fetch;
const server=await start(0);
const root='http://127.0.0.1:'+server.address().port+'/';
const out=[],requests=[];
const at=t=>Date.parse(t+':00+08:00');
let now=at('2027-01-01T01:25');
Date.now=()=>now;
const set=(mode)=>{
  now+=120000;
  scenario.use(mode);
  console.log('模式',mode);
};
const path=async (url,opts)=>{
  const target=new URL(url,root);
  assert.equal(target.origin,new URL(root).origin);
  if(target.pathname.startsWith('/api/'))requests.push(target.pathname);
  return peer(target,opts);
};
globalThis.fetch=(input,opts)=>String(input).startsWith('https://tdx.transportdata.tw/') ? stub(input,opts) : path(input,opts);
globalThis.localStorage={getItem: k=>k==='commute-pass'?env.SITE_PASS:null};
const candidate=async(d,from,to,stamp=null,settings={})=>{
  const state={...restore({}),...settings}, c=stamp ? {...clock(at(stamp)), scheduled:true} : clock(now);
  const list=wantPacks(d,[from,to],!!c.scheduled);
  await loadPacks(d,list);
  const p=plan(d,state,from,to,pointKey(from),c);
  if(stamp)assert.deepEqual(needs(d,state,from,to,c),[]);
  for(const o of p.ok){
    const html=card(o,c,true,{...state,to:{n:to.name||to.n}});
    assert.doesNotMatch(html,/NaN|undefined|Infinity/);
    if(o.arr==null) {assert.match(html,/待確認/); continue}
    const foot=minutesOnFoot(o), ride=o.legs.reduce((m,l)=>m+l.d,0);
    let wait=0;
    if(o.legs.length){
      assert.ok(o.board>=c.now+o.w+state.buf,o.nm+' 首段不能趕不上');
      wait=o.board-c.now-o.w;
      for (const [i,l] of o.legs.entries()){
        if(i) {
          const prev=o.legs[i-1];
          assert.ok(l.at>=prev.at+prev.d+l.xw,o.nm+' 轉乘需留步行');
          wait+=l.at-prev.at-prev.d-l.xw;
        }
      }
      assert.equal(o.off+o.e,o.arr);
    }
    assert.equal(foot+ride+wait,o.arr-c.now,o.nm+' 步行、搭車、候車應等於全程');
    for(const t of o.times) if(!t.catchable) assert.equal(t.arr,null);
  }
  return {...p,c};
};
const show=(id,o,c)=>{
  const item={id,mode:o.nm,depart:hm(c.now),board:hm(o.board),arrival:hm(o.arr),minutes:o.arr-c.now,walk:minutesOnFoot(o),changes:transfers(o),source:o.legs.map(l=>l.src),issue:o.legs.map(l=>l.issue||'-')};
  console.log(JSON.stringify(item));out.push(item);
};
const db=async (cities=[])=>{
  const d=new Data();await load(d);
  const files=d.index.filter(k=>k.kind==='tra'||k.kind==='metro'&&cities.includes(k.id));
  await loadPacks(d,files);
  return d;
};
const api=async(d,q,p={})=>{
  const response=await ask(q,p);
  assert.ok(response.raw,q+' '+response.error);
  d.put(q,p,response.raw,response.at,now);
};
try {
  const home=await path('/'),checks=await path('check.html');
  assert.equal(home.status,200);assert.equal(checks.status,200);
  assert.match(await home.text(),/通勤地圖 <small>測試/);
  assert.match(await checks.text(),/本機測試/);
  const status=await (await path('api/status')).json();
  assert.equal(status.right,false);
  assert.equal((await path('api/metro-live?sys=TRTC')).status,401);
  const index=Buffer.from(await (await path('data/index.json')).arrayBuffer());
  const hash=createHash('sha256').update(index).digest('hex');
  assert.equal(hash,'7c1e7eff1f6a21388b3ea3d9bcd53a3c9b32e21b5dee6830649a939705fffbb3','班表已更新。請在 d70a848 加上此次修正後重播固定數字');
  console.log('入口、檢查頁及通行碼防護正常。基準目錄 SHA-256',hash);
  const d=await db(['TRTC','KRTC']);
  const st=id=>network(d).st.get(id), z=st('TRTC:BL06'),m=st('TRTC:G19'),k=st('KRTC:R10'),h=st('KRTC:R11');
  const all=stations(d),f=matchPlaces(all,'板橋浮洲')[0];
  assert.equal(f.n,'浮洲');
  assert.deepEqual(matchPlaces(all,'松山站').filter(p=>p.n==='松山').map(p=>p.kind).sort(),['metro','rail']);
  const count=requests.length;
  const morning=await candidate(d,z,m,'2027-01-04T08:55');
  console.log('府中到松山可比較行程',morning.ok.length);
  const pick=(name)=>morning.ok.find(o=>o.nm===name);
  const [via,direct,rail]=[pick('板南線轉松山新店線'),pick('板南線'),pick('臺鐵')];
  for (const [label,o,t] of [['轉乘',via,35],['捷運直達',direct,45],['臺鐵直達',rail,50]]){
    assert.equal(o.arr-morning.c.now,t);show(label,o,morning.c);
  }
  assert.ok(morning.ok.some(x=>x.cat==='mix'));
  assert.match(compareTable([via,rail],morning.c),/35 分.*50 分/);
  const diff=compareTable([via,rail],morning.c).split('</p>')[0].replace(/<[^>]*>/g,'');
  assert.match(diff,/早 15 分.*少走 13 分.*多轉 1 次/);
  console.log('兩案差異',diff);
  assert.equal(via.times[0].catchable,false);
  assert.equal(via.legs[1].x,'西門');
  for (const [a,b,t,label] of [[f,m,47,'浮洲到松山'],[m,f,46,'松山到浮洲']]){
    const q=await candidate(d,a,b,'2027-01-01T08:00');
    const o=q.ok.find(x=>x.nm==='臺鐵');
    assert.equal(o.arr-q.c.now,t);show(label,o,q.c);
  }
  const night=await candidate(d,f,m,'2027-01-01T01:30');
  const first=firstService(d,restore({}),f,m,night.c);
  assert.equal(night.ok.length,0);assert.equal(hm(first.board),'05:09');
  assert.equal(requests.length,count);
  console.log('夜間首班',first.date,hm(first.board),'指定時間即時要求數',requests.length-count);
  for(const mode of ['fresh','stale','zeros','empty','fail']){
    set(mode);
    const w=await db(['TRTC','KRTC']);
    await candidate(w,k,h);
    const target=needs(w,restore({}),k,h,clock(now)).find(n=>n.q==='bus-eta'&&n.p.city==='Kaohsiung');
    assert.ok(target);assert.ok(target.p.routes.split(',').length<=24);
    if(mode==='fail'){
      const r=await ask(target.q,target.p);
      assert.equal(r.error,'down');console.log('服務中斷',r.error);continue;
    }
    await api(w,'metro-live',{sys:'TRTC'});
    const metro=await candidate(w,z,m);
    if(mode==='zeros'){
      assert.match(unavailable(metro.none,restore({}),false),/倒數全為零/);
      assert.ok(!metro.ok.some(o=>o.legs.some(l=>l.k==='metro'&&l.src==='即時')));
      console.log('捷運全零已停用');continue;
    }
    await api(w,target.q,target.p);
    const kh=await candidate(w,k,h);
    const bus=kh.all.find(o=>o.nm==='26A');
    if(mode==='empty'){
      assert.equal(bus.state,'missing');console.log('26A 無資料，分類',bus.state);continue;
    }
    await api(w,'tra-live');
    const train=await candidate(w,f,m);
    const row=train.ok.find(o=>o.nm==='臺鐵');
    if(mode==='fresh'){
      assert.equal(bus.board-kh.c.now,8);
      show('高雄 26A',bus,kh.c);
      const slow=await candidate(w,k,h,null,{walk:{[bus.wk]:11}});
      const missed=slow.ok.find(o=>o.nm==='26A');
      assert.equal(missed.state,'missed');assert.ok(missed.arr==null);
      const cross=metro.ok.find(o=>o.nm==='板南線轉松山新店線');
      assert.ok(cross.legs.every(l=>l.src==='即時'));show('兩段捷運',cross,metro.c);
      assert.equal(row.board-train.c.now,19);assert.match(row.legs[0].note,/誤點 7/);
      console.log('高雄步行 11 分已不估抵達');
    }else{
      assert.equal(bus.state,'stale');assert.ok(bus.arr==null);
      assert.equal(row.board-train.c.now,12);assert.equal(row.legs[0].issue,'stale');
      assert.doesNotMatch(row.legs[0].note,/誤點 7/);
      console.log('高雄及臺鐵拒用 90 分前資料');
    }
    show('臺鐵模擬 '+mode,row,train.c);
  }
  set('badindex');
  const data=new Data();await load(data);assert.ok(data.failed.has('index'));
  set('basic');await load(data,{retry:true});assert.ok(data.index&&!data.failed.has('index'));
  set('badpack');
  const ks=data.index.filter(x=>x.id==='Kaohsiung'&&x.kind==='bus');
  await loadPacks(data,ks);assert.ok(ks.length&&data.failed.has(ks[0].f));
  set('basic');await loadPacks(data,ks);assert.ok(!data.failed.has(ks[0].f));
  set('badmap');assert.equal((await path('vendor/leaflet.js')).status,503);
  set('basic');assert.equal((await path('vendor/leaflet.js')).status,200);
  assert.equal(requests.filter(x=>x==='/api/route').length,0);
  console.log('通過。固定行程',out.length,'組，地區目錄、縣市站牌、地圖檔皆恢復，未自動觸發 /api/route。');
}finally{
  Date.now=actual;
  globalThis.fetch=peer;
  delete globalThis.localStorage;
  server.closeAllConnections();
  server.close();
}
