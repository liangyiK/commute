import { esc, hm, tdxCity, CITY } from './core.js';
import { localTime, minutesOnFoot, transfers, lastTrainDay, SYSTEMS, CITIES } from './journey.js';

export const icon = name => '<svg class="i" aria-hidden="true"><use href="#i-' + name + '"/></svg>';
const palette = ['#007165','#98441a','#68449c','#2462ac','#99346c','#4d6e25','#8a5300','#116c81'];
export function color(l) {
  if (l?.k === 'bus') return palette[[...l.nm].reduce((n,x) => n * 31 + x.charCodeAt(0) >>> 0,7) % palette.length];
  return /^#[0-9a-f]{6}$/i.test(l?.c) ? l.c : '#52667b';
}
export const boarding = o => {
  const l = o.legs[0];
  return !l ? '' : l.k === 'metro' ? '捷運' + l.x.replace(/站$/, '') + '站' : l.k === 'rail' ? l.x.replace(/(車站|站)$/, '') + '車站' : l.x;
};
export const when = (t,c) => !Number.isFinite(t) ? '未確認' : (t >= 1440 && c.now < 1440 ? '隔日 ' : '') + hm(t);
export function countdown(t,c) {
  if (!Number.isFinite(t)) return '待確認';
  if (c.scheduled || t - c.now >= 60) return when(t,c);
  return t <= c.now ? '進站中' : (t - c.now) + ' 分後';
}
const source = l => {
  if (l.k === 'bus') return l.city === 'Taipei' ? '臺北市公車' : l.city === 'NewTaipei' ? '新北市公車' : 'TDX 公車';
  if (l.k === 'rail') return l.src === '即時' ? 'TDX 臺鐵' : '臺鐵';
  return l.src === '即時' ? 'TDX 捷運' : '捷運';
};
const issues = { stale:'即時資料已過期', zero:'倒數全為零', missing:'未取得即時班次', failed:'連線失敗', unchecked:'尚未查詢即時資料' };
const problem = l => ['stale','zero','failed'].includes(l.issue) || l.issue==='missing' && l.k!=='bus';
const report = l => !problem(l) ? '' : l.k==='rail' && l.issue==='missing' ? '未取得本班誤點，依班表估算' : (l.k === 'metro' && l.src !== '即時' && l.src !== '時刻表' ? '目前無即時倒數，' : '') + issues[l.issue] + (l.src && l.src!=='即時' ? '，改用'+l.src : !l.src ? '，後班待確認' : '，保留上次有效資料');
const badge = (l,leg=l) => (leg?.sys === 'TRTC' && l.src === '即時' ? '北捷即時看板推估' : leg?.k === 'metro' && l.src === '時刻表' ? '依班表估算' : leg?.k === 'metro' && l.src === '推算' ? '依班距估算' : l.src || '未確認') + (l.updated ? ' · ' + localTime(l.updated).slice(11) + (l.receivedOnly ? ' 接收' : ' 更新') : '');
function origin(legs,d) {
  if (!d) return '';
  const facts=new Set(), day=t=>localTime(t).slice(0,10);
  for (const l of legs) {
    if (l.k==='metro') {
      const row=d.row('metro-timetable',{sys:l.sys}) || d.row('metro-station',{sys:l.sys});
      if (row?.at) facts.add((SYSTEMS[l.sys]||'捷運')+'資料 '+day(row.at));
    } else if (l.k==='rail' && d.trains) {
      facts.add('臺鐵內建班表 '+d.trains.from+' 至 '+lastTrainDay(d.trains));
    } else if (l.k==='bus') {
      const schedule=l.src==='時刻表' && d.sched[l.city]?.at;
      const at=schedule || d.bus[l.city]?.at;
      if (at) facts.add((CITIES[l.city]||'客運')+(schedule?'班表 ':'站牌 ')+day(at));
    }
  }
  return facts.size ? '<p class="muted sourceDate">'+esc([...facts].join(' · '))+'</p>' : '';
}
export function legTitle(l) {
  if (l.k!=='bus') return l.nm;
  const city = CITIES[l.city];
  return city ? city+' '+l.nm : l.city?.startsWith('InterCity') ? '客運 '+l.nm : l.nm;
}
function route(o) {
  if (!o.legs.length) return '<span class="line foot">' + icon('walk') + '全程步行</span>';
  return o.legs.map(l => '<span class="line" style="--line:' + color(l) + '">' + icon(l.k) + esc(legTitle(l)) + '</span>').join('<span class="arrow">›</span>');
}
function trainPanel(o,c,others,expanded) {
  if (o.legs[0]?.k!=='rail') return '';
  const toggle = '<button type="button" class="trainToggle" data-later aria-expanded="'+!!o.trains+'">'+
    (o.trains ? '收合後續班次' : '趕不上？看後續班次')+icon('arrow')+'</button>';
  if (!o.trains) return toggle;
  const rows = o.trains.map(x=>{
    const action = x.current ? '已選' : x.arr==null ? '待確認' : '改搭';
    const time = when(x.t,c)+' 發 → '+(x.arr==null ? '轉乘待確認' : '約 '+when(x.arr,c)+' 到');
    const info = x.src==='即時' ? 'TDX '+badge(x)+(x.issue==='failed'?' · 更新失敗':'') : c.scheduled ? '時刻表' :
      (x.issue==='stale' ? '誤點資料已過期' : x.issue==='failed' ? '連線失敗' : '未取得誤點')+' · 依班表估算';
    const note = esc(x.note)+(x.delay>0 ? '（原訂 '+when(x.scheduledAt,c)+'）' : '');
    return '<li><button class="trainChoice" data-train="'+esc(x.trainId)+'" aria-pressed="'+x.current+'"'+(x.arr==null?' disabled':'')+'>'+
      '<span><b>'+time+'</b><small'+(x.delay>0?' class="warn"':'')+'>'+note+'</small><small>'+esc(info)+'</small></span><strong>'+action+'</strong></button></li>';
  }).join('');
  const picked = o.trains.find(x=>x.current);
  const more = o.moreTrains ? '<button class="trainMore" data-more>再看 '+Math.min(5,o.moreTrains)+' 班</button>' : '';
  const last = !more && !o.trains.some(x=>x.t>o.board) ?
    '<p class="muted">'+(picked ? '本營運日查無更晚的班次。' : '目前查無可搭班次。')+'<button data-time>更改時間</button></p>' : '';
  const alt = others.filter(r=>r.arr!=null && r.key!==o.key && (!picked || r.legs[0]?.k!=='rail' || r.board>picked.t));
  const alternatives = alt.slice(0,expanded ? alt.length : 2).map(r=>{
    const legs = r.legs.map(legTitle).join(' → ') || '全程步行';
    const first = r.legs.length ? esc(boarding(r))+' '+when(r.board,c)+' 發 · ' : '';
    return '<li><b>'+esc(legs)+'</b> · 約 '+when(r.arr,c)+' 到<small>'+first+'步行約 '+minutesOnFoot(r)+' 分 · 轉乘 '+transfers(r)+' 次</small></li>';
  }).join('');
  return toggle+'<section class="trainPanel"><h4>'+esc(boarding(o))+'發車 → 預計抵達終點</h4>'+
    '<ul>'+rows+'</ul>'+more+last+
    (alt.length ? '<h4>同一起點的其他走法</h4><ul class="otherTrips">'+alternatives+'</ul>'+
      (alt.length>2 ? '<button class="trainMore" data-others aria-expanded="'+expanded+'">'+(expanded?'收合其他走法':'看全部 '+alt.length+' 種其他走法')+'</button>' : '') : '')+
    '</section>';
}
function details(o,c,s,d) {
  const legs = o.legs;
  const btn = '<button class="sec" data-map>' + icon('map') + '在地圖上看</button>';
  if (!legs.length) return '<div class="details"><p>步行約 ' + o.w + ' 分鐘，依兩點直線距離估算。虛線僅示意方向，請依現場道路通行。</p>' + btn + '</div>';
  const info = legs[0].k==='rail' ? '' : o.times.map(t => {
    const note = t.note && t.note !== t.src ? esc(t.note) + ' · ' : '';
    const arrival = !t.catchable ? '<em>可能趕不上</em>' : Number.isFinite(t.arr) ? '約 ' + when(t.arr,c) + ' 到' : t.t === o.board ? '行程採用' : '';
    return '<li><b>' + when(t.t,c) + '</b><span>' + note + esc(badge(t,legs[0])) + '</span><span>' + arrival + '</span></li>';
  }).join('');
  let timeline = '';
  if (o.arr != null) {
    const steps = [];
    const add = (time,text,paint='#7e8e99') => steps.push('<li style="--line:' + paint + '"><time>' + when(time,c) + '</time><div>' + text + '</div></li>');
    const wait = Math.max(0, o.board - c.now - o.w);
    add(c.now, '步行約 ' + o.w + ' 分至' + esc(boarding(o)) + (wait ? '，候車含緩衝 ' + wait + ' 分' : ''));
    legs.forEach((l,i) => {
      if (i) {
        const walk = Math.min(l.tr, l.xw || 0);
        const place = legs[i-1].y === l.x ? esc(l.x) : esc(legs[i-1].y) + ' → ' + esc(l.x);
        add(l.at-l.tr, place + '轉乘 ' + l.tr + ' 分<small>移動約 ' + walk + ' 分，候車約 ' + Math.max(0,l.tr-walk) + ' 分</small>');
      }
      const note = l.note && l.note !== l.src ? ' · ' + esc(l.note) : '';
      const direction = l.toward || l.r?.stops.at(-1)?.name;
      const dest = direction ? '（往' + esc(direction) + '）' : '';
      const issue = issues[l.issue] ? ' · ' + issues[l.issue] : '';
      add(l.at, '<b>' + esc(l.x) + ' → ' + esc(l.y) + '</b><small>' + esc(legTitle(l)) + dest + note + ' · 搭 ' + l.d + ' 分</small><small>' + source(l) + ' · ' + esc(badge(l)) + issue + '</small>', color(l));
    });
    add(o.off, '下車後步行約 ' + o.e + ' 分');
    add(o.arr, '<b>預計抵達' + esc(s.to?.n || '終點') + '</b>','#006d61');
    timeline = '<ol class="timeline">' + steps.join('') + '</ol>';
  } else {
    timeline = '<p class="warn">' + (o.trains && !o.trains.length ? '目前沒有能確認的後續車次，可改查其他時間或走法。' : o.state === 'missed' ? '依步行和緩衝時間，這班可能趕不上。尚無下一班時間。' : '後續轉乘班次待確認，暫不估算抵達時間。') + '</p>';
  }
  return '<div class="details">' + timeline + origin(legs,d) + (info ? '<h4>上車站接下來的班次</h4><ul class="departures">' + info + '</ul>' : '') +
    '<div class="adjust"><span>步行到站</span><div><button data-walk="-1" aria-label="減少步行時間">−</button><output>' + o.w + ' 分</output><button data-walk="1" aria-label="增加步行時間">+</button></div></div>' +
    '<div class="actions"><button class="sec" data-pin aria-pressed="' + o.pinned + '">' + icon('star') + (o.pinned ? '取消常搭' : '設成常搭') + '</button>' + btn + '</div></div>';
}
export function card(o,c,open,s,d,others=[],expanded=false) {
  const walk = !o.legs.length, next = o.times[0];
  const arrival = Number.isFinite(o.arr) ? '<strong>' + (o.arr - c.now) + '<small> 分</small></strong><b>約 ' + when(o.arr,c) + ' 到</b>' : '<b class="warn">抵達待確認</b>';
  const via = transfers(o) ? '轉 ' + transfers(o) + ' 次 · ' + esc(o.legs.slice(1).map(l => l.x).join('、')) : '直達';
  const amount = walk ? '免候車 · 距離估算' : via + ' · 步行估算 ' + minutesOnFoot(o) + ' 分（末段 ' + o.e + ' 分）';
  const info = o.legs.find(problem);
  // 首班若趕不上，這裡只呈現算入行程的那一班臺鐵。
  const updates = o.legs.filter(l=>l.k==='rail' && l.note && (l.src==='時刻表' || l.src==='即時' && Number.isFinite(l.delay)))
    .map(l=>'<span class="railUpdate'+(l.delay>0?' delayed':'')+'">'+(o.picked && o.legs[0]===l ? '已選 ' : '可搭 ')+when(l.at,c)+' · '+esc(l.note)+'</span>').join('');
  const noDelay = !c.scheduled && o.legs[0]?.k==='rail' && o.legs[0].src==='時刻表';
  const issue = info ? '<span class="warn">' + esc((o.legs.length > 1 ? info.nm+' · ' : '') + report(info)) + '</span>'
    : noDelay ? '<span class="muted">尚無本班誤點資訊，依班表估算</span>' : '';
  let eta = '';
  if (!walk) {
    const lead = o.legs[0], missed = next && !next.catchable;
    eta = '<span class="boarding">' + esc(boarding(o)) + ' · 約走 ' + o.w + ' 分</span>';
    if (lead.k==='rail' && lead.note && o.board!=null) {
      // 來不及的班次只標時間；動態時間戳、倒數和誤點都屬於實際採用的車次。
      if (missed) eta += '<span class="warn">'+when(next.t,c)+' 可能趕不上</span>';
      const minutes = o.board-c.now;
      const wait = o.incomplete ? '轉乘待確認' : !c.scheduled && minutes>0 && minutes<60 ? minutes+' 分後發車' : '';
      eta += '<span class="timing"><span class="stamp">'+esc(badge(lead))+'</span>'+(wait ? '<b>'+wait+'</b>' : '')+'</span>';
    } else {
      const first = next ? (next.src !== '即時' && next.t <= c.now ? when(next.t,c) : countdown(next.t,c)) : o.every ? '約每 ' + o.every + ' 分' : when(o.board,c);
      const live = next ? badge(next,lead) : lead.src ? badge(lead) : '待確認';
      eta += '<span class="timing"><span class="stamp">' + esc(live) + '</span> ' +
        (missed ? '<span class="warn">' + first + ' 可能趕不上</span> ' + (o.board != null ? '<b>可搭 ' + (lead.src && lead.src !== next.src ? esc(lead.src)+' ' : '') + when(o.board,c) + '</b>' : '後班未知')
        : o.incomplete ? '轉乘待確認' : '<b>' + first + '</b>') + '</span>';
    }
  }
  return '<li class="tripCard' + (open ? ' active' : '') + '" data-key="' + esc(o.key) + '">' +
    '<button class="cardHead" aria-expanded="' + open + '" data-open>' +
    '<span class="headline">' + arrival + (o.pinned ? icon('star') : '') + icon('arrow') + '</span>' +
    '<span class="routes">' + route(o) + '</span><span class="via">' + amount + '</span>' + eta + updates + issue +
    '</button>' + trainPanel(o,c,others,expanded) + (open ? details(o,c,s,d) : '') + '</li>';
}

const names = { zero:'倒數全為零', closed:'已收班或今日停駛', skipped:'不停靠本站', failed:'查詢失敗', stale:'資料已過期', unchecked:'尚未查詢', missing:'資料不足', 'no-direct':'沒有直達班次' };
export function unavailable(rows,s,locked) {
  const groups = new Map();
  for (const o of rows) {
    const state = names[o.state] ? o.state : 'missing';
    if (!groups.has(state)) groups.set(state, []);
    groups.get(state).push(o);
  }
  const warnings = new Set();
  if (!s.departure && rows.some(o => o.legs.some(l => l.k === 'metro' && (problem(l) || !l.src)))) warnings.add('捷運目前無即時倒數');
  for (const o of rows) for (const l of o.legs) {
    if (l.issue && l.issue!==o.state && problem(l)) warnings.add(source(l) + ' · ' + issues[l.issue]);
  }
  const warning = warnings.size ? '<p class="warn">' + esc([...warnings].join('。')) + '。班表狀態另列於下方。</p>' : '';
  return warning + [...groups].map(([state, items]) => {
    const lines = items.map(o => {
      const r = o.legs[0]?.r;
      let action = '';
      if (state === 'unchecked' && r && !CITY.includes(r.city) && !locked && !s.departure) {
        const city = tdxCity(r.city), chosen = s.priority?.[city] === r.route;
        action = '<button aria-label="' + esc((chosen ? '取消優先查詢 ' : '優先查詢 ')+o.nm) + '" data-priority="' + esc(r.route) + '" data-city="' + esc(city) + '" aria-pressed="' + chosen + '">' + (chosen ? '下次優先查' : '優先查詢') + '</button>';
      }
      return '<li><span><b>' + esc(r ? legTitle({...o.legs[0],nm:o.nm}) : o.nm) + '</b><small>' + esc(o.why) + '</small></span>' + action + '</li>';
    }).join('');
    const hint = state === 'unchecked' ? '<p>' + (locked ? '部分縣市須先開啟即時資料。' : '每批最多 24 條。指定優先查詢後會在下一次更新時納入。') + '</p>' : '';
    return '<details data-group="' + state + '"><summary>' + names[state] + '（' + items.length + '）</summary>' + hint + '<ul>' + lines + '</ul></details>';
  }).join('');
}

// 同一班車可能銜接數個不同後段，在地圖上僅顯示一次。
export function boardingLabel(rows,c,{showSource=false}={}) {
  const items = [...new Set(rows.map(o => {
    const l = o.legs[0];
    const estimate = showSource && l.k === 'metro' && (['時刻表','推算'].includes(l.src) || l.sys==='TRTC' && l.src==='即時');
    const time = o.board == null ? (o.state === 'missed' ? '後班未定' : '待確認')
      : estimate && l.src==='即時' ? '看板推估 ' + countdown(o.board,c)
      : estimate ? badge(l) + ' ' + when(o.board,c) : countdown(o.board,c);
    return legTitle(l) + ' ' + time;
  }))];
  return items.slice(0,2).join(' · ') + (items.length > 2 ? ' +' + (items.length-2) : '');
}
// 同名車站在比較視窗中仍保留運具與站碼，地圖選點不顯示座標。
export const stationTitle = p => /^(?:臺鐵|.+捷運|.+輕軌) [A-Z0-9-]+$/.test(p.detail)
  ? p.n + '（' + p.detail + '）' : p.n;
export function comparison(rows,keys) {
  const ranked = [...rows].sort((a,b)=>(a.arr ?? Infinity)-(b.arr ?? Infinity));
  const first = rows.find(x=>x.key===keys[0]) || ranked[0];
  if (!first) return [];
  const others = ranked.filter(x=>x.key!==first.key);
  const second = others.find(x=>x.key===keys[1])
    || others.find(x=>x.arr != null && !!transfers(x) !== !!transfers(first) && x.legs.length)
    || others[0];
  return [first,second].filter(Boolean);
}
function difference([a,b]) {
  if (!a || !b) return '';
  const timed = Number.isFinite(a.arr) && Number.isFinite(b.arr);
  const span = a.arr-b.arr, foot = minutesOnFoot(a)-minutesOnFoot(b), changes = transfers(a)-transfers(b);
  const when = !timed ? '抵達時間待確認，無法比較抵達時間差' : span ? 'A 比 B '+(span>0?'晚 ':'早 ')+Math.abs(span)+' 分' : 'A、B 同時抵達';
  const walk = foot ? (foot>0?'多走 ':'少走 ')+Math.abs(foot)+' 分' : '步行時間相同';
  const transfer = changes ? (changes>0?'多轉 ':'少轉 ')+Math.abs(changes)+' 次' : '轉乘次數相同';
  return '<p class="tradeoff"><strong>'+when+'</strong>'+(timed ? ' · ' : '。A 相較於 B，')+walk+' · '+transfer+'</p>';
}
export function compareTable(pair,c) {
  const cell = (title,render,cls='') => '<tr class="'+cls+'"><th scope="row">'+title+'</th>' +
    pair.map(o=>'<td>'+esc(render(o))+'</td>').join('')+'</tr>';
  const time = (o,n) => Number.isFinite(n) ? n + ' 分' : '待確認';
  const waiting = o => o.arr != null ? o.arr-c.now-minutesOnFoot(o)-o.legs.reduce((n,l)=>n+l.d,0) : null;
  const changes = o => !o.legs.length ? '全程步行' : transfers(o) ? transfers(o)+' 次 · '+o.legs.slice(1).map(l=>l.x).join('、') : '直達';
  return difference(pair)+'<table class="compareTable"><thead><tr><th scope="col">項目</th>' +
    pair.map((o,i)=>'<th scope="col">'+String.fromCharCode(65+i)+' · '+esc(o.legs.map(legTitle).join(' → ') || '步行')+'</th>').join('') +
    '</tr></thead><tbody>' +
    cell('全程',o=>time(o,o.arr == null ? null : o.arr-c.now),'diff') +
    cell('約抵達',o=>when(o.arr,c)) +
    cell('轉乘',changes) +
    cell('步行合計（估算）',o=>time(o,minutesOnFoot(o))) +
    cell('末段步行',o=>o.legs.length ? time(o,o.e) : '—') +
    cell('候車含緩衝',o=>time(o,waiting(o))) +
    cell('上車站',o=>boarding(o)||'—') +
    cell('可搭時間',o=>o.legs.length ? when(o.board,c) : '—') +
    (pair.some(o=>o.legs.some(l=>l.k==='rail' && l.src==='即時')) ? cell('臺鐵動態',o=>o.legs.filter(l=>l.k==='rail' && l.src==='即時').map(l=>l.note).join('、') || '—') : '') +
    cell('資料',o=>[...new Set(o.legs.map(l=>badge(l)+(problem(l)?'（'+issues[l.issue]+'）':'')))].join(' → ') || '距離估算') +
    '</tbody></table>';
}
