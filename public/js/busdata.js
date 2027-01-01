// 公車公開檔：打包站牌、展開站牌、讀到站時間。網站和打包工具共用，不碰畫面。
const DIR = { Taipei: 'blobbus', NewTaipei: 'ntpcbus' };
export const openUrl = (city, file) => `https://tcgbusfs.blob.core.windows.net/${DIR[city]}/${file}.gz`;
const E5 = 1e5;

// 站牌檔和路線檔 → 給網站用的精簡格式：{ at, city, names, routes: [[路線代碼, 路線名, 去程, 返程]] }，每站是 [站牌代碼, 站名索引, 緯度, 經度]
export function packStops(stopRows, routeRows, city, at) {
  const label = new Map(), names = [], seen = new Map(), routes = new Map();
  for (const r of routeRows) if (!label.has(r.Id)) label.set(r.Id, String(r.nameZh ?? '').trim());
  const nameNo = n => { if (!seen.has(n)) { seen.set(n, names.length); names.push(n) } return seen.get(n) };
  for (const s of [...stopRows].sort((a, b) => a.routeId - b.routeId || a.seqNo - b.seqNo)) {
    const lat = Number(s.latitude), lng = Number(s.longitude), dir = Number(s.goBack);
    if (!label.get(s.routeId) || !(lat > 21 && lat < 27 && lng > 118 && lng < 123) || dir !== 0 && dir !== 1) continue;
    if (!routes.has(s.routeId)) routes.set(s.routeId, [s.routeId, label.get(s.routeId), [], []]);
    routes.get(s.routeId)[2 + dir].push([s.Id, nameNo(String(s.nameZh ?? '').trim()), Math.round(lat * E5), Math.round(lng * E5)]);
  }
  return { at, city, names, routes: [...routes.values()] };
}
export const countStops = p => p.routes.reduce((total,r) =>
  total + r.slice(p.v===2 ? 4 : 2).reduce((n,direction)=>n+direction.length,0),0);

// 展開成每個方向一條路線，另外依路線名做索引。
// 全台的檔案（v 是 2）每列是 [RouteUID, 路線名, SubRouteUID, 支線名, 去程, 返程]，站牌代碼是 StopUID。
// city 是這份檔案的代號，公路客運是 InterCity-縣市
export function openStops(p, city = p.city) {
  const routes = [], byName = new Map(), v2 = p.v === 2;
  const index = (k, r) => { if (!byName.has(k)) byName.set(k, []); byName.get(k).push(r) };
  for (const row of p.routes) {
    const [route, base] = row, sub = v2 ? row[2] : undefined, name = v2 && row[3] || base;
    row.slice(v2 ? 4 : 2).forEach((list, dir) => {
      if (list.length < 2) return;
      // 展開時記下站牌邊界，換起訖點時先排除整條都走不到的路線。
      let south=90, west=180, north=-90, east=-180;
      const stops=list.map(([id,n,y,x])=>{
        const lat=y/E5,lng=x/E5;
        if (lat<south) south=lat;
        if (lat>north) north=lat;
        if (lng<west) west=lng;
        if (lng>east) east=lng;
        return {id,name:p.names[n],lat,lng};
      });
      const r = {route,name,dir,city,stops,south,west,north,east};
      if (v2) r.sub = sub;
      routes.push(r); index(name, r); if (base !== name) index(base, r);
    });
  }
  return { at: p.at, city, routes, byName };
}

// 到站時間：Map(站牌代碼 → { st, at, t })。st 0 有倒數、1 還沒發車、2 交管不停、3 末班已過、4 今天沒開
// 檔案裡的 GoBack 是發車狀態（2 是還沒發車），不是方向，所以只用站牌代碼對。want 有給就只留那些站
// 延誤和倒數只接受數值或數字字串。空字串、布林值都不能當作零。
export const validNumber = value => (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) && Number.isFinite(Number(value));
export function readEta(json, want) {
  const m = /^(\d{4})\/(\d\d)\/(\d\d) (\d\d:\d\d:\d\d)$/.exec(json?.EssentialInfo?.UpdateTime || '');
  if (!m || !Array.isArray(json.BusInfo)) throw new Error('公車檔的格式和預期不同');
  const at = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}+08:00`), rows = new Map();
  for (const r of json.BusInfo) {
    if (want && !want.has(r.StopID)) continue;
    const s = Number(r.EstimateTime);
    if (!validNumber(r.EstimateTime)) continue;
    rows.set(r.StopID, s >= 0 ? { st: String(r.GoBack) === '2' ? 1 : 0, at, t: at + s * 1000 } : { st: s >= -4 ? -s : 4, at, t: null });
  }
  return { at, rows };
}
