// 驗證前端事件綁定和內建資料，不代替真實瀏覽器的排版、觸控或地圖測試。
import test from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
const file=name=>readFileSync(new URL('../public/'+name,import.meta.url),'utf8');
const html=file('index.html');
const text=el=>el.innerHTML.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();

function element(id) {
  const attrs={},handlers={};
  return { id, value:'', innerHTML:'', textContent:'', open:false, hidden:false, children:[], dataset:{}, attrs,
    setAttribute:(k,v)=>{attrs[k]=String(v)}, addEventListener:(k,fn)=>{handlers[k]=fn},
    querySelector:()=>element('child'),querySelectorAll:()=>[],focus(){},blur(){},scrollTo(){},
    showModal(){ this.open=true },close(){ if(this.open){this.open=false;handlers.close?.()} },
  };
}
async function screen(t,route) {
  const parts=Object.fromEntries([...html.matchAll(/\sid="([^"]+)"/g)].map(([,k])=>[k,element(k)]));
  const storage=new Map(), listeners={}, paths=[];
  if(route)storage.set('commute-1',JSON.stringify(route));
  globalThis.document={body:element('body'),hidden:true,head:{append:script=>queueMicrotask(()=>script.onerror())},
    querySelectorAll:()=>[],querySelector:()=>null,
    getElementById:id=>{assert.ok(parts[id],'缺少元素 '+id);return parts[id]},
    createElement:element,addEventListener:(name,fn)=>(listeners[name]||=[]).push(fn)};
  globalThis.window={};
  globalThis.localStorage={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
  t.after(()=>{delete globalThis.window;delete globalThis.document;delete globalThis.localStorage});
  t.mock.method(Date,'now',()=>Date.parse('2027-01-01T01:30:00+08:00'));
  t.mock.method(globalThis,'setInterval',()=>0);
  t.mock.method(globalThis,'fetch',async path=>{
    paths.push(path);
    if(!/^data\/[\w-]+\.json$/.test(path)) throw Error('測試不連外');
    return new Response(file(path));
  });
  await import('../public/js/app.js?screen='+encodeURIComponent(t.name));
  const click=async(dataset,key='')=>{
    const target={dataset,closest:name=>name==='button'?target:key?{dataset:{key}}:null};
    return parts.results.onclick({target});
  };
  return {e:parts,click,paths,get:()=>JSON.parse(storage.get('commute-1')),listeners};
}

test('無地圖仍可查車站，無效新輸入不採用之前選點，取消返回原查詢',async t=>{
  const {e,get,paths}=await screen(t);
  assert.match(e.mapsay.textContent,/地圖載不出來/);
  e.from.onclick();e.sq.value='板橋浮洲';e.sq.oninput();
  assert.match(text(e.places),/浮洲/);
  const choose=()=>e.places.onclick({target:{closest:()=>({dataset:{choice:'0'}})}});
  choose();assert.equal(e.save.disabled,false);
  e.sq.value='不存在QA-X';e.sq.oninput();
  assert.equal(e.save.disabled,true);e.save.onclick();assert.equal(get().from,null);
  e.sq.value='板橋浮洲';e.sq.oninput();choose();e.save.onclick();
  assert.equal(get().from.n,'浮洲');
  e.dest.onclick();e.sq.value='松山站';e.sq.oninput();assert.match(text(e.places),/捷運.*臺鐵/);
  e.cancel.onclick();assert.equal(get().from.n,'浮洲');assert.equal(get().to,null);
  assert.ok(paths.every(x=>x.startsWith('data/')));
});

test('兩次快速試用只採用最後指定的行程，重複操作不累加鍵盤事件',async t=>{
  const {e,click,get,listeners}=await screen(t);
  const a=click({try:'2'}),b=click({try:'0'});
  await Promise.all([a,b]);
  assert.equal(get().from.n,'府中');assert.equal(get().to.n,'松山');
  for(let i=0;i<9;i++)await click({all:''});
  assert.equal(listeners.keydown.length,2);
  e.swap.onclick();assert.equal(get().from.n,'松山');
  e.swap.onclick();assert.equal(get().from.n,'府中');
});

test('指定時間能並排比較、回原路線和放大地圖，不觸發額外查詢',async t=>{
  const {e,click,paths}=await screen(t);
  await click({try:'0'});
  e.when.onclick();e.departure.value='2027-01-04T08:55';e.timeForm.onsubmit({preventDefault(){}});
  assert.equal(e.compare.disabled,false);e.compare.onclick();
  assert.equal(e.compareDialog.open,true);
  assert.match(text(e.compareBody),/全程.*轉乘.*步行合計.*候車含緩衝/);
  e.viewA.onclick();assert.equal(e.compareDialog.open,false);
  assert.match(text(e.list),/在地圖上看/);
  e.expandMap.onclick();assert.equal(document.body.dataset.sheet,'map');
  assert.match(e.mapReturn.textContent,/回到.*詳情/);
  e.mapReturn.onclick();assert.equal(document.body.dataset.sheet,'split');
  assert.match(text(e.list),/在地圖上看/);
  assert.ok(!paths.some(x=>x.startsWith('api/')));
});

test('移除目前最後一條常搭時立即回到全部並保留原查詢',async t=>{
  const {e,click,get}=await screen(t);
  await click({try:'0'});
  e.when.onclick();e.departure.value='2027-01-04T08:55';e.timeForm.onsubmit({preventDefault(){}});
  e.compare.onclick();
  const key=e.pairA.value;
  assert.ok(key);
  await click({pin:''},key);
  e.mode.onchange({target:{value:'pin'}});
  assert.equal(get().show,'pin');
  assert.equal(e.count.textContent,'1 種走法');
  await click({pin:''},key);
  assert.equal(get().show,'all');
  assert.equal(get().pin.length,0);
  assert.equal(get().from.n,'府中');
  assert.equal(e.empty.hidden,true);
  assert.equal(e.compare.disabled,false);
});

test('常搭還有別條可看時保留篩選，換一趟不刪收藏和偏好',async t=>{
  const {e,click,get}=await screen(t);
  await click({try:'0'});
  e.when.onclick();e.departure.value='2027-01-04T08:55';e.timeForm.onsubmit({preventDefault(){}});
  e.compare.onclick();
  const a=e.pairA.value,b=e.pairB.value;
  assert.ok(a&&b&&a!==b);
  await click({pin:''},a);await click({pin:''},b);
  e.mode.onchange({target:{value:'pin'}});await click({pin:''},a);
  assert.equal(get().show,'pin');
  assert.equal(get().pin.length,1);
  const before=get();
  assert.equal(e.again.hidden,false);
  e.again.onclick();
  assert.equal(get().from,null);assert.equal(get().to,null);
  assert.equal(get().departure,null);assert.equal(get().show,'all');
  assert.equal(e.intro.hidden,false);assert.equal(e.again.hidden,true);
  assert.deepEqual(get().pin,before.pin);assert.deepEqual(get().spots,before.spots);
});

test('高雄站牌搜尋可預覽方向與範圍，不自動選站或保存', async t=>{
  const {e,get}=await screen(t);
  const {stopPreview}=await import('../public/js/journey.js');
  const box=[22.4,120.1,23.3,120.9];
  const index=[{kind:'bus',id:'Kaohsiung',box}];
  const stops=[{lat:22.63,lng:120.30,n:'郵政總局',kind:'bus',detail:'26A 往高醫'},
    {lat:22.631,lng:120.301,n:'郵政總局',kind:'bus',detail:'26A 往瑞豐站'}];
  assert.equal(stopPreview(index,'',stops),null);
  assert.deepEqual(stopPreview(index,'Kaohsiung',[]).bounds,[[22.4,120.1],[23.3,120.9]]);
  assert.deepEqual(stopPreview(index,'Kaohsiung',[...stops,{kind:'rail',lat:25,lng:121}]).bounds,stops.map(s=>[s.lat,s.lng]));
  e.from.onclick();e.stopCity.value='Kaohsiung';await e.stopCity.onchange();
  e.sq.value='郵政總局';e.sq.oninput();
  assert.match(text(e.places),/往高醫/);assert.match(text(e.places),/往瑞豐/);
  assert.equal(e.save.disabled,true);assert.equal(get().from,null);
  e.cancel.onclick();assert.equal(get().from,null);
});

test('比較視窗的導覽與兩個操作按鈕位於可捲動明細之外',()=>{
  const css=file('style.css');
  assert.match(html,/id="compareScroll"[^>]*>[\s\S]+id="compareBody"[\s\S]*?<\/p>\s*<\/div>\s*<div class="actions"><button[^>]+id="viewA"/);
  assert.match(css,/#compareScroll\s*\{[^}]*overflow-y:\s*auto/);
});

test('地圖站牌方向不互相攔截，無可用空位時仍由清單選擇',async()=>{
  const {stopMarkerPoint}=await import('../public/js/map.js');
  const size={x:390,y:246}, used=[];
  for(const point of [{x:205,y:123},{x:186,y:130},{x:205,y:123}]) {
    const at=stopMarkerPoint(point,used,size);
    assert.ok(at);
    assert.ok(Math.hypot(at.x-point.x,at.y-point.y)<=70);
    assert.ok(used.every(p=>Math.abs(p.x-at.x)>=44 || Math.abs(p.y-at.y)>=44));
    used.push(at);
  }
  assert.deepEqual(used[0],{x:205,y:123});
  assert.equal(stopMarkerPoint({x:205,y:123},[],{x:40,y:38}),null);
  assert.deepEqual(stopMarkerPoint({x:94,y:111},used,size),{x:94,y:111});
});

test('首頁直接開啟到站與誤點，確認前不查詢受保護資料',async t=>{
  const {e,paths}=await screen(t);
  assert.match(html,/id="introLive"[^>]*>開啟即時到站與誤點/);
  assert.equal(e.introLive.hidden,false);
  e.introLive.onclick();
  assert.equal(e.dk.open,true);
  assert.equal(paths.some(p=>p.startsWith('api/')),false);
});

test('臺鐵面板改搭、展開、收合和地圖返回都保留車次，重查才清除',async t=>{
  const {e,click,paths,get}=await screen(t);
  await click({try:'1'});
  const date=[JSON.parse(file('data/tra.json')).from,'2027-01-04'].sort().at(-1);
  e.when.onclick();e.departure.value=date+'T08:00';e.timeForm.onsubmit({preventDefault(){}});
  const decode=s=>s.replace(/&#(\d+);/g,(_,n)=>String.fromCharCode(+n));
  const rail=()=>e.list.innerHTML.split('<li class="tripCard').find(x=>x.includes('data-later') && x.includes('直達'));
  const key=decode(rail().match(/data-key="([^"]+)"/)[1]);
  await click({later:''},key);
  const rows=()=>[...rail().matchAll(/data-train="([^"]+)" aria-pressed="(true|false)"/g)];
  const first=rows();
  assert.equal(first.length,4);
  assert.equal(first[0][2],'true');
  const departure=get().departure;
  await click({train:decode(first[1][1])},key);
  assert.equal(rows()[1][2],'true');
  assert.equal(get().departure,departure);
  await click({more:''},key);assert.ok(rows().length>first.length);
  await click({map:''},key);e.mapReturn.onclick();
  assert.equal(rows()[1][2],'true');
  await click({later:''},key);assert.equal(rows().length,0);
  await click({later:''},key);assert.equal(rows()[1][2],'true');
  e.again.onclick();await click({try:'1'});
  e.when.onclick();e.departure.value=date+'T08:00';e.timeForm.onsubmit({preventDefault(){}});
  await click({later:''},key);
  assert.equal(rows()[0][2],'true');
  assert.equal(paths.some(p=>p.startsWith('api/')),false);
});
