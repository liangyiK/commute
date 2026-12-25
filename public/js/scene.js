// 上方的臺北街景插畫，車子跟著建議的走法換
const rnd=i=>{const x=Math.sin(i*127.1)*43758.5;return x-Math.floor(x)};
function city(){
  let far='',near='',x=-10,i=0;
  while(x<1610){const w=34+rnd(i)*40,h=34+rnd(i+50)*62;far+=`<rect x="${x.toFixed(0)}" y="${(190-h).toFixed(0)}" width="${w.toFixed(0)}" height="${h.toFixed(0)}"/>`;x+=w+2;i++}
  x=-20;let win='';
  while(x<1610){const w=52+rnd(i)*46,h=30+rnd(i+90)*46,y=196-h;if(x+w<812||x>900)near+=`<rect x="${x.toFixed(0)}" y="${y.toFixed(0)}" width="${w.toFixed(0)}" height="${h.toFixed(0)}" rx="3"/>`;
    if(x+w<812||x>900)for(let a=x+9;a<x+w-10;a+=14)for(let b=y+9;b<176;b+=14)if(rnd(a*3+b)>.45)win+=`<rect x="${a.toFixed(0)}" y="${b.toFixed(0)}" width="6" height="7"/>`;
    x+=w+6;i++}
  let t='';for(let k=0;k<8;k++){const y=172-k*13;t+=`<path fill="var(--tw)" d="M${838-0} ${y}h36l4-13h-44z"/><path fill="var(--tw2)" d="M856 ${y}h18l4-13h-22z"/>`}
  t=`<path fill="var(--tw)" d="M832 196h48l-6-24h-36z"/><path fill="var(--tw2)" d="M856 196h24l-6-24h-18z"/>${t}<path fill="var(--tw)" d="M844 68h24l-3-12h-18z"/><path fill="var(--tw2)" d="M856 68h12l-3-12h-9zM854.500 56h3V30h-3z"/>`;
  let piers='';for(let p=40;p<1600;p+=150)piers+=`<path fill="var(--via2)" d="M${p} 190h22v32h-22z"/><path fill="var(--via)" d="M${p-12} 186h46l-10 12h-26z"/>`;
  let dash='';for(let p=0;p<1600;p+=54)dash+=`<rect x="${p}" y="238" width="28" height="3" fill="var(--via)" opacity=".7"/>`;
  return `<circle cx="690" cy="86" r="30" fill="var(--sun)"/><path fill="var(--m1)" d="M0 176Q180 70 360 140T700 118 1010 142 1300 92 1600 150V200H0z"/><path fill="var(--m2)" d="M0 190Q220 118 460 168T900 160 1240 150 1600 176V210H0z"/><g fill="var(--b1)">${far}</g>${t}<g fill="var(--b2)">${near}</g><g fill="var(--win)" opacity=".85">${win}</g><rect y="196" width="1600" height="64" fill="var(--via2)"/>${piers}<rect y="220" width="1600" height="40" fill="var(--road)"/>${dash}`}
function vehicle(kind){
  const c='var(--field)';
  if(kind==='公車'){let w='';for(let k=0;k<5;k++)w+=`<rect x="${716+k*29}" y="170" width="25" height="19" rx="3"/>`;
    return `<rect x="704" y="160" width="186" height="60" rx="9" fill="var(--body)"/><path d="M704 196h186v15a9 9 0 0 1-9 9H713a9 9 0 0 1-9-9z" fill="${c}"/><g fill="var(--glass)">${w}<path d="M865 170h22a3 3 0 0 1 3 3v24h-25z"/></g><circle cx="884" cy="208" r="4" fill="#ffd23f"/><g fill="#17262f"><circle cx="742" cy="221" r="12"/><circle cx="850" cy="221" r="12"/></g><g fill="#c9d4d9"><circle cx="742" cy="221" r="5"/><circle cx="850" cy="221" r="5"/></g>`}
  const y=kind==='捷運'?134:168,x0=kind==='捷運'?0:0;let s='';
  for(let k=0;k<4;k++){const x=318+k*150+x0;let w='';for(let j=0;j<4;j++)w+=`<rect x="${x+12+j*34}" y="${y+9}" width="25" height="16" rx="3"/>`;
    s+=k<3?`<rect x="${x}" y="${y}" width="147" height="44" rx="5" fill="var(--body)"/><rect x="${x}" y="${y+30}" width="147" height="7" fill="${c}"/><g fill="var(--glass)">${w}</g>`
     :`<path d="M${x} ${y+5}a5 5 0 0 1 5-5h98q28 0 40 26 5 18-7 18H${x+5}a5 5 0 0 1-5-5z" fill="var(--body)"/><path d="M${x} ${y+30}h144l1 7H${x}z" fill="${c}"/><g fill="var(--glass)"><rect x="${x+12}" y="${y+9}" width="25" height="16" rx="3"/><rect x="${x+46}" y="${y+9}" width="25" height="16" rx="3"/><path d="M${x+84} ${y+7}h20q18 1 28 19h-48z"/></g><circle cx="${x+139}" cy="${y+33}" r="3.500" fill="#ffd23f"/>`}
  return s}
const deck='<rect y="178" width="1600" height="10" fill="var(--via)"/><rect y="188" width="1600" height="4" fill="var(--via2)"/>',track='<rect y="212" width="1600" height="8" fill="var(--via)"/>';
let shownVeh=null;
export function paint(box,kind){if(kind===shownVeh)return;shownVeh=kind;const v=kind?`<g class="veh">${vehicle(kind)}</g>`:'';box.innerHTML=city()+(kind==='捷運'?v+deck:deck+(kind==='臺鐵'?track:'')+v)}

