// 只在本機啟動。網站入口與 Worker 均沿用原專案。所有 TDX 回應只取自示範資料。
// node dev/acceptance.mjs basic，輸入 fresh、stale、zeros、fail、badpack、badindex、badmap、empty 可換情境。輸入 stop 關閉。
import { readFileSync } from 'node:fs';
import { start, env } from './server.mjs';
import { fakeTdx } from './fake.mjs';
import { clock } from '../public/js/core.js';

import { pathToFileURL } from 'node:url';

const modes = ['basic','fresh','stale','fail','zeros','badpack','badmap','badindex','empty'];
// 測試程序才裝入模擬資料。從網頁和重播工具共用同一組回覆。
export function installScenario(initial='basic') {
  let scenario = initial;
  if (!modes.includes(scenario)) throw Error('請選擇 ' + modes.join(' / '));
  const orig = env.ASSETS.fetch;
  const pack = file => JSON.parse(readFileSync(new URL('../public/data/'+file+'.json',import.meta.url)));
  const route = pack('bus-Kaohsiung').routes.find(r=>r[1]==='26A');
  const json = d => new Response(JSON.stringify(d),{headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
  const missing = () => new Response('測試載入失敗',{status:503});
  const withTrains = () => {
    const tra = pack('tra'), today = clock().now;
    for (const [id,shift] of [['QA01',12],['QA02',30],['QA03',46]]) {
      const t = today+shift, stop=(id,a,b=a)=>[id,(t+a)%1440,(t+b)%1440];
      tra.trains.push([id,'1131','1'.repeat(tra.n),[stop('1030',0),stop('1020',4,5),stop('1000',13,14),stop('0990',24,25)]]);
    }
    return tra;
  };
  env.ASSETS.fetch = async req => {
    const name = new URL(req.url).pathname;
    if (scenario==='badmap' && name==='/vendor/leaflet.js') return missing();
    if (scenario==='badpack' && name.startsWith('/data/') && name.includes('Kaohsiung')) return missing();
    if (scenario==='badindex' && name==='/data/index.json') return missing();
    if (name==='/data/tra.json' && ['fresh','stale','fail','zeros'].includes(scenario)) return json(withTrains());
    const frame = /^\/test\/(320x568|390x844|430x932|844x390|1280x800)$/.exec(name);
    if (frame) {
      const [w,h] = frame[1].split('x');
      return new Response('<!DOCTYPE html><html lang="zh-Hant"><meta charset="UTF-8"><title>測試尺寸 ' + frame[1] + '</title><style>body{margin:0;background:#dde4e7}iframe{border:none;display:block;background:white}</style><iframe src="/" width="' + w + '" height="' + h + '" title="通勤地圖"></iframe></html>', {headers:{'content-type':'text/html; charset=utf-8'}});
    }
    const response = await orig(req);
    if (!['/','/index.html','/check.html'].includes(name)) return response;
    const html = (await response.text()).replace('通勤地圖</div>','通勤地圖 <small>測試</small></div>').replace('<p id="lead">','<p id="lead">本機測試，TDX 為模擬資料。');
    return new Response(html,{headers:response.headers});
  };
  globalThis.fetch = async u => {
    if (!String(u).startsWith('https://tdx.transportdata.tw/')) throw Error('只允許模擬資料');
    const url = new URL(u), p = url.pathname, now = Date.now(), age = scenario==='stale' ? 90:0;
    const stamp = new Date(now-age*60000).toISOString();
    if (scenario==='fail' && !p.endsWith('/token')) throw Error('測試連線中斷');
    if (p.endsWith('/TrainLiveBoard')) return json({TrainLiveBoards:scenario==='empty'?[]:[{TrainNo:'QA01',DelayTime:7,SrcUpdateTime:stamp,UpdateTime:stamp}]});
    if (p.endsWith('/City/Kaohsiung')) {
      const picked = route && (url.searchParams.get('$filter')||'').includes(route[0]);
      return json(picked && scenario!=='empty' ? [20,21,22].map(i=>({RouteUID:route[0],SubRouteUID:route[2],Direction:0,StopUID:route[4][i][0],StopStatus:0,EstimateTime:60*(8+2*(i-20)),SrcUpdateTime:stamp})) : []);
    }
    if (p.includes('/Metro/LiveBoard/')) {
      const o = await fakeTdx(u,now-age*60000).json();
      const mins = scenario==='empty' ? [] : scenario==='zeros' ? [0] : [1,4,11,19,27,35,47];
      o.LiveBoards = o.LiveBoards.flatMap(e=>mins.map(EstimateTime=>({...e,EstimateTime})));
      return json(o);
    }
    return fakeTdx(u,now);
  };
  return {
    get mode() { return scenario },
    use(next) {
      if (!modes.includes(next)) throw Error('未知情境');
      scenario = next;
    }
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const fixture=installScenario(process.argv[2]||'basic');
  const server = await start(0);
  console.log('Local preview http://127.0.0.1:'+server.address().port+'/', fixture.mode, 'TDX 示範資料');
  server.on('request',(req,res)=>{
    const url = new URL(req.url,'http://127.0.0.1');
    if (url.pathname.startsWith('/api/')) res.on('finish',()=>console.log(new Date().toISOString().slice(11,19),url.pathname,url.searchParams.get('sys')||url.searchParams.get('city')||'',res.statusCode,fixture.mode));
  });
  const done = () => { server.closeAllConnections(); server.close(); process.exit(0) };
  process.stdin.on('data',d=>{
    const key = d.toString().trim();
    if (key==='stop') done();
    if (modes.includes(key)) { fixture.use(key); console.log('LOCAL QA ONLY',fixture.mode) }
  });
}
