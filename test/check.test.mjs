import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fakeTdx } from '../dev/fake.mjs';

const pack = name => JSON.parse(readFileSync(new URL('../public/data/'+name+'.json', import.meta.url)));
const demo = (s,at=Date.now()) => new Response(JSON.stringify(s), {headers:{'content-type':'application/json','x-at':String(at)}});
function fixtures(t, scenario) {
  const elements = {}, requests = [], saved = new Map();
  const at = new Date(Date.now() - (scenario === 'old' ? 900000 : 0)).toISOString();
  globalThis.document = {getElementById:id => elements[id] ??= {click(){ return this.onclick() }}};
  globalThis.localStorage = {getItem:k => saved.get(k), setItem:(k,v) => saved.set(k,v)};
  t.mock.method(globalThis,'fetch',async (input, opts) => {
    const url = new URL(input,'http://127.0.0.1/');
    const q = url.pathname.split('/').at(-1);
    if (url.pathname.startsWith('/data/')) return demo(pack(q.slice(0,-5)));
    if (scenario==='stops' && url.hostname==='tcgbusfs.blob.core.windows.net') {
      const city=url.pathname.includes('ntpcbus')?'NewTaipei':'Taipei';
      const p=pack('bus-'+city);
      const id=p.routes[0][p.v===2?4:2][0][0];
      const UpdateTime=new Date(Date.now()+28800000).toISOString().slice(0,19).replace('T',' ').replaceAll('-','/');
      const BusInfo=[{StopID:id,EstimateTime:'90',GoBack:city==='Taipei'?'2':'0'}];
      return new Response(gzipSync(JSON.stringify({EssentialInfo:{UpdateTime},BusInfo})));
    }
    if (url.host !== '127.0.0.1') throw Error('測試不連到外部服務');
    requests.push(q);
    if (q === 'status') return demo({pass:true, key:true, right:opts.headers['x-pass']==='demo'});
    if (scenario === 'gate') return new Response(JSON.stringify({error:'pass',msg:'通行碼不對'}),{status:401});
    if (q === 'metro-live') return demo({LiveBoards:Array.from({length:30},()=>({LineID:'BL',StationID:'BL06',EstimateTime:3,SrcUpdateTime:at}))},scenario==='cache' ? Date.now()-600000:Date.now());
    if (q === 'tra-od') return fakeTdx('https://tdx.transportdata.tw/api/basic/v3/Rail/TRA/DailyTrainTimetable/OD/1020/to/1000/2027-01-01');
    if (q === 'tra-live') return demo({TrainLiveBoards:[{TrainNo:'1134', DelayTime:4, SrcUpdateTime:at}]});
    if (q === 'bus-eta') {
      const r=pack('bus-Kaohsiung').routes.find(x=>x[1]==='26A');
      assert.equal(url.searchParams.get('city'),'Kaohsiung');
      assert.equal(url.searchParams.get('routes'),r[0]);
      return demo([{StopUID:r[4][20][0],RouteUID:r[0],SubRouteUID:r[2],Direction:0,StopStatus:0,EstimateTime:600,SrcUpdateTime:at}],scenario==='cache' ? Date.now()-600000:Date.now());
    }
    throw Error('不應有其他請求');
  });
  return {elements,requests,saved};
}

test('捷運存取遭拒時，未執行的臺鐵檢查另列，亦不改寫原本的通行碼',async t=>{
  const {elements:e,requests,saved}=fixtures(t,'gate');
  await import('../public/js/check.js?blocked');
  saved.set('commute-pass','demo');
  await e.go.onclick();
  assert.deepEqual(requests,['metro-live']);
  assert.match(e.out.innerHTML,/臺鐵時刻和誤點<span>未檢查/);
  assert.match(e.msg.textContent,/1 項未檢查/);
  assert.doesNotMatch(e.out.innerHTML,/改向 TDX 問公車|臺鐵走法會排不出來/);
  const input = document.getElementById('ki');
  input.value='old-value';
  await e.kf.onsubmit({preventDefault(){}});
  assert.equal(saved.get('commute-pass'),'demo');
  assert.equal(requests.filter(q=>q==='metro-live').length,1);
});
test('過期的捷運倒數與臺鐵誤點在檢查頁也必須降級，額外測試均需另按',async t=>{
  const {elements:e,requests}=fixtures(t,'old');
  await import('../public/js/check.js?old');
  await e.go.onclick();
  assert.deepEqual(requests,['metro-live','tra-od','tra-live']);
  assert.match(e.out.innerHTML,/捷運倒數<span>要注意/);
  assert.match(e.out.innerHTML,/臺鐵時刻和誤點<span>要注意/);
  assert.equal((e.out.innerHTML.match(/已過期/g)||[]).length,2);
  await e.kh.onclick();
  assert.equal(requests.at(-1),'bus-eta');
  assert.match(e.khout.innerHTML,/已過期/);
  assert.doesNotMatch(e.khout.innerHTML,/可以用/);
});
test('高雄公車 26A 可個別檢查站牌與新鮮度，不連帶查詢路徑或其他縣市',async t=>{
  const {elements:e,requests}=fixtures(t,'fresh');
  await import('../public/js/check.js?kh');
  await e.kh.onclick();
  assert.deepEqual(requests,['bus-eta']);
  assert.match(e.khout.innerHTML,/26A<span>可以用/);
  assert.match(e.khout.innerHTML,/1 筆有到站倒數/);
});

test('檢查頁拒用代理回傳的過期捷運和公車快取',async t=>{
  const {elements:e}=fixtures(t,'cache');
  await import('../public/js/check.js?expired-cache');
  await e.go.onclick(); await e.kh.onclick();
  assert.match(e.out.innerHTML,/捷運倒數<span>要注意/);
  assert.match(e.khout.innerHTML,/26A<span>要注意/);
  assert.match(e.khout.innerHTML,/過期/);
});

test('雙北檢查把尚未發車與有效倒數分開，不能只憑有數字就顯示可用',async t=>{
  const {elements:e}=fixtures(t,'stops');
  await import('../public/js/check.js?public');
  await e.go.onclick();
  assert.match(e.out.innerHTML,/臺北市公車到站<span>要注意/);
  assert.match(e.out.innerHTML,/新北市公車到站<span>可以用/);
  assert.match(e.out.innerHTML,/0 筆有效倒數/);
  assert.match(e.out.innerHTML,/1 筆尚未發車/);
});
