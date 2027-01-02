// 單一底圖負責選點與檢視。選點只由點擊、明確按鈕或搜尋結果觸發，畫面縮放不改座標。
import { dist, esc, shape } from './core.js';
import { boarding, color, boardingLabel } from './cards.js';

const $ = id => document.getElementById(id);
const xy = p => [p.lat, p.lng];
const coords = p => ({ lat:p.lat, lng:p.lng });
const START = [25.0376, 121.5178];
const close = (a,b) => a && b && dist(a,b) < 35;
const html = s => '<span class="pinTitle">' + esc(s) + '</span>';
const FOOT = '#3f5165';
let library;
function getLibrary() {
  if (window.L) return Promise.resolve(window.L);
  return library ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'vendor/leaflet.js';
    s.onload = () => resolve(window.L);
    s.onerror = () => { library = null; reject(new Error('map')) };
    document.head.append(s);
  });
}

// 點擊區域為 42 px；相鄰／同座標站牌保留各自方向，放不下則從清單選。
export function stopMarkerPoint(origin, used, size) {
  const {x,y}=origin;
  const free = (a,b) => used.every(p=>Math.abs(p.x-a)>=44 || Math.abs(p.y-b)>=44);
  if (size.x < 44 || size.y < 44) return null;
  if (free(x,y)) return {x,y};
  for (const [dx,dy] of [[-48,0],[48,0],[0,-48],[0,48],[-48,-48],[48,-48],[-48,48],[48,48]]) {
    const a=x+dx,b=y+dy;
    if (a>=24 && a<=size.x-24 && b>=65 && b<=size.y-26 && free(a,b)) return {x:a,y:b};
  }
  return null;
}

export function travelMap(d, { pick, open, filter, change, previewStop }) {
  let L, map, ink, tiles, layer = '', signature = '', frame = '', view, boardOnly = false;
  let pending = null, busy = false;
  function error(msg) {
    $('mapError').hidden = !msg;
    $('mapsay').textContent = msg;
  }
  const hideOverlaps = () => {
    // 狹窄底圖上的控制列可擋住站牌。保留「選上車站」清單，隱藏被遮住而不能點擊的同名標記。
    if (!map || view?.editing) return;
    const ctrl=$('mapCtrl').getBoundingClientRect(), box=$('live').getBoundingClientRect();
    for (const el of $('live').querySelectorAll('.stationMark')) {
      const r=el.getBoundingClientRect();
      const covered = r.left<ctrl.right && r.right>ctrl.left && r.top<ctrl.bottom && r.bottom>ctrl.top;
      const clipped = r.top<box.top+2 || r.bottom>box.bottom-2 || r.left<box.left || r.right>box.right;
      el.style.visibility=covered||clipped?'hidden':'';
    }
  };
  function addTiles(id = 'EMAP') {
    layer = id;
    if (tiles) tiles.off().remove();
    tiles = L.tileLayer('https://wmts.nlsc.gov.tw/wmts/{layer}/default/GoogleMapsCompatible/{z}/{y}/{x}', {
      layer, maxZoom:19, attribution:'地圖 © 國土測繪中心', updateWhenIdle:true
    });
    tiles.on('tileerror', () => {
      if (layer === 'EMAP') addTiles('EMAP5_OPENDATA');
      else error('底圖載入失敗，仍可搜尋車站與查看清單。');
    });
    tiles.addTo(map);
  }
  async function start() {
    if (busy) return;
    busy = true; error('');
    try {
      L = await getLibrary();
      if (!map) {
        map = L.map('live',{zoomControl:false, attributionControl:true, zoomAnimation:false, fadeAnimation:false, minZoom:6, zoomSnap:.25}).setView(START,13);
        map.attributionControl.setPrefix(false);
        L.control.zoom({ position:'topright', zoomInTitle:'放大', zoomOutTitle:'縮小' }).addTo(map);
        ink = L.layerGroup().addTo(map);
        map.on('click', e => {
          if (!view || e.originalEvent?.target?.closest?.('.leaflet-marker-icon')) return;
          if (view.editing || !view.a || !view.b) return pick(coords(e.latlng));
          const box = document.createElement('div');
          box.className = 'pointActions';
          for (const [side,title] of [['from','設為起點'],['to','設為終點']]) {
            const button = document.createElement('button');
            button.textContent = title;
            button.onclick = () => { map.closePopup(); change(side,coords(e.latlng)) };
            box.append(button);
          }
          L.popup({closeButton:false}).setLatLng(e.latlng).setContent(box).openOn(map);
        });
        map.on('zoomend', () => { signature = ''; paint() });
        map.on('moveend',hideOverlaps);
        new ResizeObserver(() => {
          if (map && $('live').offsetHeight) {
            map.invalidateSize({pan:false, animate:false});
            if (!view?.editing) { frame = ''; paint() }
          }
        }).observe($('live'));
      }
      addTiles(); frame = ''; signature = '';
      if (pending) { center(pending); pending = null }
      paint();
    } catch { error('地圖載不出來，仍可搜尋車站或使用清單。') }
    finally { busy = false }
  }
  function center(p) {
    if (!map) { pending = p; return }
    map.stop();
    map.setView(xy(p), 16, { animate:false });
  }
  function marker(p, cls, inner, title, click, z = 500) {
    const label = cls.startsWith('stationMark') && !cls.includes('crowded');
    const size = !click ? 0 : label ? 44 : cls.includes('crowded') ? 28 : 42;
    const obj = L.marker(xy(p), { title, keyboard:!!click, interactive:!!click, autoPanOnFocus:false,
      bubblingMouseEvents:false, riseOnHover:true,
      icon:L.divIcon({html:inner, className:cls, iconSize:[size,size]}), zIndexOffset:z });
    obj.addTo(ink);
    const el = obj.getElement();
    if (el) {
      el.setAttribute('aria-label',title);
      if (label) {
        const {x,y} = map.latLngToContainerPoint(xy(p));
        const {x:width} = map.getSize();
        const child = el.firstElementChild;
        const w = child.offsetWidth, h = child.offsetHeight;
        el.style.width = w + 'px'; el.style.height = h + 'px';
        el.style.marginLeft = Math.round(Math.max(6-x,Math.min(-w/2,width-x-w-6))) + 'px';
        el.style.marginTop = (y < h+24 ? 20 : -h-20) + 'px';
      }
      if (click) {
        el.setAttribute('role','button');
        L.DomEvent.disableClickPropagation(el);
        el.addEventListener('click',event=>{ event.stopPropagation(); click() });
        el.addEventListener('keydown', event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault(); event.stopPropagation(); click();
          }
        });
      }
    }
  }
  function path(points, stroke, dash, key, width) {
    if (points.length < 2) return;
    const coords = points.map(xy);
    L.polyline(coords, { color:'#fff', weight:width+3, opacity:.84, interactive:false }).addTo(ink);
    const line = L.polyline(coords, { color:stroke, weight:width, dashArray:dash, lineCap:'round',
      opacity:.95, interactive:!!key, bubblingMouseEvents:false }).addTo(ink);
    if (key) line.on('click',() => open(key));
  }
  function paint() {
    if (!map || !view || !$('live').offsetHeight) return;
    const {a,b,rows,selected,c,editing,point,preview} = view;
    const whole = $('whole');
    $('pinCenter').hidden = !editing;
    $('sketch').hidden = !!editing || !rows.length;
    whole.hidden = !!editing || !(a && b);
    const riders = rows.filter(o => o.legs.length);
    whole.textContent = !riders.length ? '重設視野' : boardOnly ? '看全程' : '放大上車區';
    const active = rows.find(o => o.key === selected);
    const routes = active ? [active] : rows;
    const stops = new Map();
    for (const row of routes) if (row.legs.length) {
      const name = boarding(row), at = shape(d,row.legs[0])[0];
      if (!at) continue;
      const key = [name,at.lat,at.lng].join();
      if (!stops.has(key)) stops.set(key,{ name, at, trips:[] });
      stops.get(key).trips.push(row);
    }
    const f = JSON.stringify([a && xy(a),b && xy(b),boardOnly,selected,editing,point && xy(point),preview?.bounds,routes.map(o=>o.key).sort()]);
    if (frame !== f) {
      frame = f;
      map.closePopup();
      if (editing) {
        if (point) center(point);
        else if (preview) {
          const size = map.getSize();
          map.fitBounds(preview.bounds, {
            padding:[Math.min(40,size.x*.14),Math.min(58,size.y*.27)],maxZoom:preview.stops.length>1 ? 19 : 17,animate:false
          });
        }
      }
      else if (a && b) {
        const pts = boardOnly && stops.size ? [a,...[...stops.values()].map(s=>s.at)]
          : [a,b,...routes.flatMap(o => o.legs.flatMap(l=>shape(d,l)))];
        const size = map.getSize(), x = Math.min(74,size.x*.12), y = Math.min(74,size.y*.23);
        map.fitBounds(pts.map(xy), { paddingTopLeft:[x,y],paddingBottomRight:[x,y],maxZoom:16,animate:false });
      } else if (a || b) center(a || b);
      else map.setView(START,13,{animate:false});
    }
    const sig = f + map.getZoom() + JSON.stringify(preview?.stops.map(s=>[s.n,s.detail])) + JSON.stringify([...stops.values()].map(s=>boardingLabel(s.trips,c,{showSource:true})));
    if (sig === signature) return;
    signature = sig;
    ink.clearLayers();
    if (editing) {
      if (point) marker(point,'selectedPin','<i></i>','選定位置');
      else if (preview?.stops.length) {
        const used=[], size=map.getSize();
        for (const [i,p] of preview.stops.entries()) {
          const origin=map.latLngToContainerPoint(xy(p));
          const at=stopMarkerPoint(origin,used,size);
          if (!at) continue;
          used.push(at);
          let pin=p;
          if (at.x!==origin.x || at.y!==origin.y) {
            pin=coords(map.containerPointToLatLng([at.x,at.y]));
            path([p,pin],'#006252',null,null,2);
            L.circleMarker(xy(p),{radius:4,color:'#fff',fillColor:'#006252',fillOpacity:1,weight:2,interactive:false}).addTo(ink);
          }
          marker(pin,'stopPreview','<span>'+(i+1)+'</span>','地圖站牌 '+(i+1)+' '+p.n+' '+p.detail,()=>previewStop?.(i));
        }
      }
      return;
    }
    for (const o of [...routes].reverse()) {
      let last = a;
      if (!o.legs.length) path([a,b], FOOT, '2 7', o.key, 4);
      for (const leg of o.legs) {
        const points = shape(d,leg);
        if (points.length < 2) continue;
        if (active && !close(last,points[0])) path([last,points[0]],FOOT,'2 7',null,4);
        path(points, color(leg), null, o.key, active ? 6 : 4);
        last = points.at(-1);
      }
      if (active && o.legs.length && !close(last,b)) path([last,b],FOOT,'2 7',null,4);
    }
    const end = (p,cls,word,title,side) => {
      if (p) marker(p,'endpoint ' + cls,'<span>' + word + '</span>',title + ' ' + p.n,()=>change(side),1200);
    };
    end(a,'start','起','修改起點','from');
    end(b,'finish','終','修改終點','to');
    const taken = [];
    const endpoints = [a,b].filter(Boolean).map(p=>map.latLngToContainerPoint(xy(p)));
    for (const {at,name,trips} of stops.values()) {
      const {x,y} = map.latLngToContainerPoint(xy(at));
      const crowded = taken.some(p => Math.abs(p.x-x)<116 && Math.abs(p.y-y)<58);
      // 緊貼起終點的次要標記改由上車站清單提供，避免可見卻點不到。
      if (crowded && [...endpoints,...taken].some(p=>Math.abs(p.x-x)<37 && Math.abs(p.y-y)<37)) continue;
      taken.push({x,y});
      const body = crowded ? '<i class="tinyStop"></i>' : '<span class="stationLabel"><b>' + esc(name) + '</b>' +
        '<small>' + (active ? '上車' : esc(boardingLabel(trips,c,{showSource:true}))) + '</small></span>';
      marker(at,'stationMark' + (crowded ? ' crowded' : ''),body,'只看' + name,()=>filter(name),crowded ? 200 : 1000);
    }
    if (active?.legs.length) {
      const last = active.legs.at(-1), alight = shape(d,last).at(-1);
      if (alight) marker(alight,'endLabel',html(last.y + ' 下車'),'下車 ' + last.y,null,900);
      active.legs.slice(1).forEach((l,i) => {
        const station = shape(d,l)[0];
        if (station) marker(station,'transferMark','<i>' + (i+1) + '</i>' + html(l.x + ' 轉乘'),'轉乘 ' + l.x,null,1800);
      });
    }
    hideOverlaps();
  }
  let stopListHtml = '';
  $('stopsBtn').onclick = () => $('stopMenu').showModal();
  $('stopChoices').onclick = e => {
    const el = e.target.closest('button[data-stop]');
    if (!el) return;
    $('stopMenu').close(); filter(el.dataset.stop);
  };
  $('whole').onclick = () => {
    boardOnly = !boardOnly && view.rows.some(o=>o.legs.length);
    frame = ''; paint();
  };
  $('pinCenter').onclick = () => { if (map) pick(coords(map.getCenter())) };
  $('mapRetry').onclick = start;
  start();
  return {
    draw(next) {
      if (next.selected !== view?.selected || next.editing !== view?.editing || next.a !== view?.a || next.b !== view?.b) boardOnly = false;
      view = next;
      const groups = new Map();
      for (const o of next.rows) {
        const name = boarding(o);
        if (!name) continue;
        if (!groups.has(name)) groups.set(name,[]);
        groups.get(name).push(o);
      }
      $('stopsBtn').hidden = next.editing || groups.size < 2;
      $('stopsBtn').textContent = '選上車站 ' + groups.size;
      const items = [...groups].map(([name,trips]) => '<button data-stop="'+esc(name)+'"><span><b>'+esc(name)+'</b><small>' +
        esc(boardingLabel(trips,next.c,{showSource:true})) + '</small></span><span>' +trips.length+' 種</span></button>').join('');
      const countChanged = items !== stopListHtml;
      if (items !== stopListHtml) { stopListHtml = items; $('stopChoices').innerHTML = items }
      paint();
      if (countChanged) hideOverlaps();
    },
    fit() { boardOnly = false; frame = ''; paint() }
  };
}
