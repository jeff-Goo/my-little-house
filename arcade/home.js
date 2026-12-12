'use strict';
const desk = document.getElementById('desk');
const scenes = ['大厅','回忆馆','日记室','编程室','音乐室','花园'];
const rooms = ['游戏室','照片厅', ...scenes.slice(1)];
let scene = '大厅';
const colors = ['#a44b32','#327275','#91633f','#704e71','#3a587c','#b36a31','#56713d'];
const panels = rooms.map((name,i) => paint(384,128,(c,w,h) =>
  label(c,w,h,[[name,65,68]],colors[i])));
function drawScene(scene) {
  const garden = scene === '花园';
  const night = new Date().getHours() < 7 || new Date().getHours() >= 18;
  for(let i=-6;i<6;i++) box(i*2+1,-.1,0,2,.2,12,garden ?
    (i%2 ? '#74974e':'#799f53') : (i%2 ? '#ba8557':'#ca9766'));
  box(0,2.7,-5.3,24,5.4,.4,garden ? (night?'#263055':'#96dafa') : '#f1dab0');
  if (!garden) {
    box(0,.01,1,7,.02,5,'#fed597');
    box(0,.025,1,6.6,.02,4.6,world?.rug || '#974433');
    if(firstPerson) ceiling(-12,12,-6,6,'#fcdfb6');
  }
  if(scene==='回忆馆') return memoryWall.drawWall();
  if (!garden) {
    // Wall lamps and long, low bookcases leave the walking area clear.
    for(const x of [-10.8,10.8]) {
      box(x,3,-4.65,.16,1.1,.24,'#93572f');
      box(x,3.55,-4.52,.42,.55,.42,'#ffe2a1',1);
    }
    for(const side of [-1,1]) {
      const x=side*7;
      box(x,.65,-4.68,4.4,1.3,.7,'#704530');
      box(x,.64,-4.31,4.1,1,.08,'#422a28');
      for(let j=0;j<16;j++) {
        const h=.55+.1*(j%4);
        box(x-1.88+j*.25,.16+h/2,-4.23,.22,h,.17,colors[(j*3)%7]);
      }
    }
  }
  const i = rooms.indexOf(scene);
  sign(panels[i],0,3.6,-5,4,1.33);
  for(const x of [-7,7]) {
    if(garden) {
      box(x,1.5,-4.8,.55,3,.5,'#815434');
      box(x,3.5,-4.8,3,2.4,1.1,'#426b41');
      box(x+.6,4.6,-4.8,1.6,1.1,1,'#639849');
    } else {
      box(x,2.7,-4.94,4,3,.15,night?'#283760':'#93ceeb',.8);
      box(x+.92,3.48,-4.8,.55,.55,.1,'#fff5b3',1);
      box(x,2.7,-4.7,.14,3,.2,'#87512e');
      box(x,2.7,-4.7,4,.14,.2,'#87512e');
    }
  }
  box(.15,.024,-2.68,3.85,.02,1.7,garden?'#557839':'#916644');
  box(0,1,-2.8,3.5,.18,1.4,'#613c31');
  for(const x of [-1.4,1.4]) box(x,.5,-2.8,.22,1,1,'#774636');
  if(scene==='音乐室') {
    for(let k=0;k<8;k++) box((k-3.5)*.4,1.2,-2.8,.37,.22,1,'#fffbe9');
    for(const k of [1,2,4,5,6]) box((k-4)*.4,1.38,-3,.16,.17,.6,'#251d29');
  } else if(garden) {
    for(let k=0;k<Math.min(24,world?.flowers||0);k++) {
      const x=(k%8-3.5)*.4, z=-3.3+Math.floor(k/8)*.45;
      box(x,1.32,z,.05,.5,.05,'#255535');
      box(x,1.6+.06*Math.sin(clock+k),z,.25,.25,.25,colors[k%7]);
    }
  } else {
    box(0,1.75,-3,2,1.3,.15,'#352e36');
    box(0,1.75,-2.9,1.85,1.12,.06,colors[i],.8);
    box(0,1.15,-2.42,1.4,.08,.42,'#fff3da');
  }
}
function scenePrompt() {
  buttons.hidden = true;
  near = focus = null;
  if(scene==='回忆馆') { prompt_.textContent=memoryWall.hint(); return; }
  prompt_.textContent = scene==='大厅' ? '中央大厅 · 走近门按 E 或点击门 · H 地图' :
    scene+' · Enter 使用桌面   /   Esc 回大厅';
}
function useScene() {
  if(scene==='大厅') houseMap();
  else workstation();
}
async function travel(name, index=-1, photo=-1) {
  if(switching) return;
  desk.close();
  switching = true;
  clearKeys();
  try {
    await arrange(index,photo<0 ? 0 : Math.floor(photo/PER_PAGE));
    scene = scenes.includes(name) ? name : '';
    Object.assign(kid,{x:name==='照片厅'?WALL+5:0,z:name==='大厅'?15:2,face:Math.PI,moving:false});
    if(photo>=0) show(photo);
  } catch { alert('无法打开房间'); }
  finally { switching=false; }
  savePosition();
}
function sheet(title) {
  clearKeys();
  desk.replaceChildren();
  const exit = element('button','关闭 ×',desk,()=>desk.close());
  exit.style.float='right';
  element('h2',title,desk);
  if(!desk.open) desk.showModal();
}
const action = (name,fn) => element('button',name,desk,fn);
function houseMap() {
  if(menuOpen || switching || shown>=0 || playing) return;
  sheet('我的小屋 · '+world.name);
  const here = scene || (kid.x>WALL?'照片厅':'游戏室');
  for(const name of ['大厅',...rooms]) action((name===here?'● ':'')+name,()=>travel(name));
  if(albums.length) {
    element('h3','相册直达',desk);
    albums.forEach((a,i)=>action(a.name,()=>travel('照片厅',i)));
  }
  element('hr','',desk);
  action('切换视角 V',()=>{ toggleView(); desk.close(); });
  action('互动 Enter',()=>{ desk.close(); if(scene) setTimeout(useScene,0); else if(near?.game) open(near); else galleryEnter(); });
  action('换装与地毯',decorate);
  element('p','点击地面走动 · 第一人称拖动转向 · M 存档和备份',desk);
}
document.getElementById('homeButton').onclick=houseMap;
const lobbyButton = document.getElementById('lobbyButton');
lobbyButton.onclick = () => {
  if (!menuOpen && !playing && shown < 0 && !switching) travel('大厅');
};

function changeWorld(changes) {
  const next = {...world,...changes};
  const saved=readSaves();
  if(!saved.some(w=>w.id===world.id) || !writeSaves(saved.map(w=>w.id===world.id?next:w))) {
    alert('保存失败，请检查浏览器空间。');
    return false;
  }
  world=next;
  return true;
}
function decorate() {
  sheet('配色');
  for(const [key,title] of [['shirt','上衣'],['rug','大厅地毯']]) {
    element('h3',title,desk);
    colors.forEach(color=>{
      const b=action(world[key]===color?'✓':'　',()=>{ if(changeWorld({[key]:color})) decorate(); });
      b.style.background=color;
      b.style.color='white';
      b.title=color;
    });
  }
}
const localDate = date => new Date(+date-date.getTimezoneOffset()*60000).toISOString().slice(0,10);
function notebook() {
  const key=scene==='日记室'?'journal':'projects';
  const entries=world[key]||{};
  const date=element('input','',desk);
  date.type='date';
  date.value=localDate(new Date());
  const note=element('textarea','',desk);
  note.placeholder=key==='journal'?'今天发生了什么？':'项目名称、代码位置、遇到的问题和解决方法…';
  let current=date.value;
  const dirty=()=>note.value!==(entries[current]||'');
  const discard=()=>!dirty()||confirm('放弃未保存的文字？');
  const select=value=>{
    if(value && discard()) { current=value; note.value=entries[value]||''; }
    date.value=current;
  };
  note.value=entries[current]||'';
  date.onchange=()=>select(date.value);
  desk.oncancel=e=>{ if(!discard()) e.preventDefault(); };
  desk.firstChild.onclick=()=>{ if(discard()) desk.close(); };
  action('保存',()=>{
    if(changeWorld({[key]:{...entries,[current]:note.value}})) desk.close();
  });
  for(const day of Object.keys(entries).sort().reverse()) action(day,()=>select(day));
}
let synth;
function piano() {
  element('p','点击琴键演奏，或播放相册里的音乐。',desk);
  ['Do','Re','Mi','Fa','Sol','La','Si','Do ↑'].forEach((label,i)=>action(label,()=>{
    synth ||= new AudioContext();
    synth.resume();
    const o=synth.createOscillator(), gain=synth.createGain(), t=synth.currentTime;
    o.frequency.value=261.63*2**([0,2,4,5,7,9,11,12][i]/12);
    gain.gain.setValueAtTime(0,t);
    gain.gain.linearRampToValueAtTime(.24,t+.012);
    gain.gain.exponentialRampToValueAtTime(.0001,t+1.4);
    o.connect(gain).connect(synth.destination);
    o.start(); o.stop(t+1.5);
  }));
  const audio=element('audio','',desk);
  audio.controls=true;
  audio.style.display='block';
  for(const a of albums) if(a.music) action(a.name,()=>{
    audio.src=localURL(a.music);
    audio.play().catch(()=>{});
  });
}
let urls=[];
function localURL(blob) {
  const url=URL.createObjectURL(blob);
  urls.push(url);
  return url;
}
desk.onclose=()=>{
  desk.querySelector('audio')?.pause();
  urls.forEach(url=>URL.revokeObjectURL(url));
  urls=[];
  desk.oncancel=null;
};
function timeline(today=false,offset=0) {
  urls.forEach(url=>URL.revokeObjectURL(url));
  urls=[];
  sheet(today?'那年今日':'回忆时间轴');
  memoryWall.controls();
  action(today?'全部':'那年今日',()=>timeline(!today));
  const now=localDate(new Date());
  const list=albums.flatMap((a,index)=>a.photos.map((p,i)=>({p,index,i,date:localDate(new Date(p.taken||0))})))
    .filter(r=>!today || (r.date<now && r.date.slice(5)===now.slice(5)))
    .sort((a,b)=>b.p.taken-a.p.taken);
  if(offset) action('上一页',()=>timeline(today,offset-12));
  if(offset+12<list.length) action('下一页',()=>timeline(today,offset+12));
  element('p',list.length+' 项 · 缺少拍摄时间时可能使用文件日期',desk);
  for(const {p,index,i,date} of list.slice(offset,offset+12)) {
    const b=action(date,()=>travel('照片厅',index,i));
    b.title=albums[index].name+' · '+p.name;
    element('img','',b).src=localURL(p.thumb);
  }
}
function workstation() {
  sheet(scene);
  if(scene==='回忆馆') timeline();
  else if(scene==='音乐室') piano();
  else if(scene==='花园') {
    element('p','花台 · '+(world?.flowers||0)+' / 24',desk);
    if(!(world.flowers>=24)) action('种一朵花',()=>{
      if(changeWorld({flowers:(world?.flowers||0)+1})) desk.close();
    });
  } else notebook();
}

// Intersect the pointer ray with a floor or wall using the active camera.
function hitPlane(e,axis,value) {
  const x=2*e.clientX/canvas.clientWidth-1, y=1-2*e.clientY/canvas.clientHeight;
  const inv=new DOMMatrix(projection).inverse();
  const point=z=>{
    const p=inv.transformPoint({x,y,z,w:1});
    return {x:p.x/p.w,y:p.y/p.w,z:p.z/p.w};
  };
  const a=point(-1), b=point(1);
  const t=(value-a[axis])/(b[axis]-a[axis]);
  if(!(t>0 && t<1)) return null;
  return {x:mix(a.x,b.x,t),y:mix(a.y,b.y,t),z:mix(a.z,b.z,t)};
}
let drag=null;
canvas.onpointerdown=e=>{
  if(menuOpen || switching || shown>=0 || e.button!==0) return;
  canvas.setPointerCapture(e.pointerId);
  drag={x:e.clientX,y:e.clientY,face:kid.face};
};
canvas.onpointermove=e=>{
  if(drag && firstPerson) kid.face=drag.face-(e.clientX-drag.x)*.006;
};
canvas.onpointercancel=()=>{drag=null;};
canvas.onpointerup=e=>{
  const start=drag;
  drag=null;
  if(!start || Math.hypot(start.x-e.clientX,start.y-e.clientY)>6 ||
    menuOpen || switching || shown>=0 || !projection) return;
  if(!inRoom() && clickDoor(e)) return;
  if(scene==='回忆馆' && memoryWall.click(hitPlane(e,'z',-4.65))) return;
  const wall=hitPlane(e,'z',GZ+.2);
  if(wall && wall.y>0 && wall.y<4.2) {
    if(!scene && (inRoom() || kid.x>WALL)) {
      const it=items.find(a=>Math.abs(a.x-wall.x)<1.65);
      if(it) { clearKeys(); focus=it; return galleryEnter(); }
    }
  }
  if(scene && scene!=='大厅') {
    const table=hitPlane(e,'z',-2.6);
    if(table && Math.abs(table.x)<2 && table.y>0 && table.y<2.6) return workstation();
  }
  const floor=hitPlane(e,'y',0);
  if(floor) destination=floor;
};
requestAnimationFrame(loop);
