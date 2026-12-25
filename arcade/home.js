'use strict';
const desk = document.getElementById('desk');
const scenes = ['大厅','回忆馆','日记室','编程室','音乐室','花园','影院','网络房'];
const rooms = ['游戏室','照片厅', ...scenes.slice(1,-2)];
let scene = '大厅';
// Display name only: '日记室' remains the scene, save and network key.
const roomTitle = name => name==='日记室' ? '书房' : name;
const colors = ['#a44b32','#327275','#91633f','#704e71','#3a587c','#b36a31','#56713d'];
const panels = rooms.map((name,i) => paint(384,128,(c,w,h) =>
  label(c,w,h,[[roomTitle(name),65,68]],colors[i])));
function drawScene(scene) {
  const media=typeof mediaRooms!=='undefined' && mediaRooms.engine(scene);
  if(media) {
    media.drawRoom();
    if(roofShown(areaIds[scene]+'-ceil')) inGroup(areaIds[scene]+'-ceil',media.drawCeiling);
    return;
  }
  // Fractional hour (sky.js): 16:30-16:59 is dusk for the sky, windows and garden alike.
  const hour=houseSky.hourNow();
  if(scene==='花园') return houseMagic.garden(hour);
  if(typeof houseIndoorVilla!=='undefined' && ['音乐室','编程室','日记室','回忆馆'].includes(scene)) {
    houseIndoorVilla.drawRoomShell(scene,areaIds[scene],hour);
    if(scene==='音乐室') {
      visitor(scene);
      houseIndoorVilla.drawMusicSalon(hour,heldNotes,typeof pianoStudio!=='undefined' ? pianoStudio.lit : null,
        typeof housePiano!=='undefined' ? housePiano.keyState : null);
    } else if(scene==='编程室') {
      houseIndoorVilla.drawMakerLoft(hour,codingBench.textures());
    } else if(scene==='日记室') {
      visitor(scene);
      houseIndoorVilla.drawFiresideStudy(hour);
    } else {
      memoryWall.drawWall();
      houseIndoorVilla.drawGalleryExtras(hour);
    }
    return;
  }
  // Wall groups for the cut-away: floor, back wall and ceiling of this room.
  const id=areaIds[scene], north=fn=>inGroup(id+'-north',fn);
  inGroup(id+'-floor',()=>{
    for(let i=-6;i<6;i++) box(i*2+1,-.1,0,2,.2,12,i%2 ? '#ba8557':'#ca9766');
  });
  north(()=>box(0,2.7,-5.3,24,5.4,.4,'#f1dab0'));
  box(0,.01,1,7,.02,5,'#fed597');
  box(0,.025,1,6.6,.02,4.6,world?.rug || '#974433');
  if(roofShown(id+'-ceil')) inGroup(id+'-ceil',()=>ceiling(-12,12,-6,6,'#fcdfb6'));
  if(scene==='回忆馆') return memoryWall.drawWall();
  {
    // Wall lamps and long, low bookcases leave the walking area clear.
    north(()=>{
      for(const x of [-10.8,10.8]) {
        box(x,3,-4.65,.16,1.1,.24,'#93572f');
        box(x,3.55,-4.52,.42,.55,.42,'#ffe2a1',1);
      }
    });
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
  north(()=>{
    sign(panels[i],0,3.6,-5,4,1.33);
    for(const x of [-7,7]) windowView(x,hour);
  });
  if(scene==='音乐室'||scene==='日记室') visitor(scene);
  if(scene==='音乐室') return upright();
  if(scene==='日记室') readingCorner();
  if(scene==='编程室') return codingBench.draw();
  box(.15,.024,-2.68,3.85,.02,1.7,'#916644');
  box(0,1,-2.8,3.5,.18,1.4,'#613c31');
  for(const x of [-1.4,1.4]) box(x,.5,-2.8,.22,1,1,'#774636');
  box(0,1.75,-3,2,1.3,.15,'#352e36');
  box(0,1.75,-2.9,1.85,1.12,.06,colors[i],.8);
  box(0,1.15,-2.42,1.4,.08,.42,'#fff3da');
}
const chairX=-6.5, chairZ=-2.65;
const inReadingCorner=(x,z)=>x>chairX-2.25 && x<chairX+1.55 && z<chairZ+1.35;
const readingChair=()=>typeof houseIndoorVilla!=='undefined' ? houseIndoorVilla.chairSpot() : {x:chairX,z:chairZ,range:2.7};
const byChair=()=>{
  if(scene!=='日记室') return false;
  const c=readingChair();
  return Math.hypot(kid.x-c.x,kid.z-c.z)<c.range;
};
function readingCorner() {
  const x=chairX,z=chairZ;
  box(x-.55,.014,z,3.8,.025,2.55,'#895638');
  box(x-.55,.03,z,3.56,.015,2.33,'#daa365');
  box(x,.05,z,2.27,.02,1.66,'#855137');
  for(const side of [-1,1]) {
    box(x+side*.76,.22,z,.16,.4,1.2,'#59352c');
    box(x+side*.89,.72,z,.36,.78,1.55,'#225457');
    box(x+side*.89,1.12,z,.37,.09,1.56,'#48817b');
  }
  box(x,.49,z,1.54,.4,1.55,'#34726f');
  box(x,1.19,z-.58,1.72,1.48,.45,'#296361');
  box(x,1.25,z-.34,1.45,1.16,.22,'#458682');
  box(x+.29,1.02,z-.1,.69,.66,.29,'#eda14d');
  // Open book with a ribbon, no journal text on display.
  for(const side of [-1,1]) {
    box(x+side*.2,.71,z+.39,.41,.06,.5,'#803630');
    box(x+side*.2,.76,z+.39,.37,.05,.46,'#fff2cb');
  }
  box(x,.8,z+.47,.04,.02,.48,'#bd4637');
  const lamp=x-1.6;
  box(lamp,.11,z,.58,.14,.58,'#573433');
  box(lamp,1.3,z,.085,2.5,.085,'#a86d31');
  box(lamp,2.32,z,.9,.16,.9,'#ffcb71',1);
  box(lamp,2.66,z,.76,.55,.76,'#ffe7a6',1);
}
// Live seats and props (indoor-interactions.js); home.js lends it the page.
const indoorApi=()=>typeof houseIndoorInteractions!=='undefined' ? houseIndoorInteractions : null;
let toastTimer=0;
function indoorToast(message) {
  let el=document.getElementById('indoorToast');
  if(!el) {
    el=element('div','',document.body);
    el.id='indoorToast';
    el.setAttribute('role','status');
  }
  el.textContent=message;
  el.hidden=false;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>{ el.hidden=true; },2600);
}
const indoorCtx=()=>({
  kid, scene, firstPerson, cameraRig, element, toast:indoorToast,
  sheet:title=>{ sheet(title); return desk; },
  reducedMotion:()=>typeof reducedMotion==='function' && reducedMotion(),
  stereoPlaying:()=>typeof houseStereo!=='undefined' && !!houseStereo.isPlaying?.(),
});
function indoorTick(dt) { indoorApi()?.tick(dt,indoorCtx()); }
// What E would do here, or null when a door, the stereo, a lantern, the piano,
// the study desk or the reading chair has the better claim.
function indoorFocus() {
  const api=indoorApi();
  if(!api) return null;
  if(kid.seated) {
    const seat=api.seatedSpot(kid);
    return seat && {seat,target:seat.pair ? api.spot(seat.pair) : null};
  }
  if(typeof nearbyDoor==='function' && nearbyDoor() || byChair()) return null;
  if(typeof houseStereo!=='undefined' && houseStereo.action?.()) return null;
  if(typeof houseLanterns!=='undefined' && houseLanterns.action?.()) return null;
  if(typeof mediaRooms!=='undefined' && (mediaRooms.engine(scene) ||
    scene==='大厅' && mediaRooms.nearbyPortal(kid.x,kid.z))) return null;
  const by=([x0,x1,z0,z1])=>Math.hypot(Math.max(x0-kid.x,0,kid.x-x1),Math.max(z0-kid.z,0,kid.z-z1))<=1.2;
  const layout=typeof houseIndoorVilla!=='undefined' ? houseIndoorVilla.LAYOUT?.footprints[scene] : null;
  if(layout && (scene==='音乐室' && (by(layout.piano) || by(layout.bench)) || scene==='日记室' && by(layout.desk))) return null;
  const target=api.nearest({scene,level:kid.level,x:kid.x,z:kid.z,face:kid.face});
  return target && {seat:null,target};
}
function indoorPrompt() {
  const at=indoorFocus();
  if(!at) return '';
  if(at.seat) return at.target ? `已坐下 · E ${at.target.verb}（${at.target.name}）· 移动起身` : '已坐下 · 移动或 E 起身';
  const t=at.target;
  return t.kind==='seat' ? `${t.name} · E / Enter 坐下` : `${t.name} · E / Enter ${t.verb}`;
}
function indoorUse() {
  const at=indoorFocus();
  if(!at) return false;
  if(at.target) return indoorApi().activate(at.target,indoorCtx());
  if(typeof houseCinema!=='undefined' && houseCinema.standUp) houseCinema.standUp(); else kid.seated=null;
  return true;
}
// A click on a seat or prop: answer it when in reach, else walk over.
function indoorClick(id) {
  const api=indoorApi(), t=api?.spot(id);
  if(!t) return;
  const seat=api.seatedSpot(kid);
  if(seat && seat.pair===id || !kid.seated && api.reaches(t,{scene,level:kid.level,x:kid.x,z:kid.z}))
    api.activate(t,indoorCtx());
  else if(seat!==t) destination=scene==='大厅' ? {x:t.stand[0],y:t.y,z:t.stand[1],level:t.level} : {x:t.stand[0],y:0,z:t.stand[1]};
}
// The free seat of the study's game table within reach, or null.
const chessSeat=()=>scene==='日记室' && !kid.seated && typeof houseChess!=='undefined' ? houseChess.nearSeat(kid.x,kid.z) : null;
function scenePrompt() {
  buttons.hidden = true;
  near = focus = null;
  const live=indoorPrompt();
  if(live) { prompt_.textContent=live; return; }
  const media=typeof mediaRooms!=='undefined' && mediaRooms.engine(scene);
  if(media) { prompt_.textContent=media.prompt(kid); return; }
  const portal=scene==='大厅' && typeof mediaRooms!=='undefined' && mediaRooms.nearbyPortal(kid.x,kid.z);
  if(portal) { prompt_.textContent=portal.name+' · E / Enter 进入'; return; }
  const hifi=typeof houseStereo!=='undefined' && houseStereo.action();
  if(hifi) { prompt_.textContent=hifi.prompt; return; }
  if(scene==='回忆馆') { prompt_.textContent=memoryWall.hint(); return; }
  if(scene==='花园') { prompt_.textContent='花园 · E / Enter 种花或玩露珠花圃'; return; }
  if(chessSeat()) { prompt_.textContent='对弈桌 · E / Enter 坐下对弈'; return; }
  if(byChair()) { prompt_.textContent='炉边阅读 · E / Enter 读日记'; return; }
  if(scene==='日记室') { prompt_.textContent='书房 · E / Enter 打开阅读屏（微信读书 · 本地书架 · 日记）'; return; }
  if(scene==='编程室') { prompt_.textContent='编程室 · E / Enter 写笔记 · 点击右屏画图'; return; }
  if(scene==='音乐室') { prompt_.textContent='音乐室 · E / Enter 弹琴'; return; }
  prompt_.textContent = scene==='大厅' ? '中央大厅 · 走近门按 E 或点击门 · M 地图' :
    scene+' · Enter 使用桌面';
}
function useScene() {
  if(indoorUse()) return;
  const media=typeof mediaRooms!=='undefined' && mediaRooms.engine(scene);
  if(media) return media.use(kid);
  const portal=scene==='大厅' && typeof mediaRooms!=='undefined' && mediaRooms.nearbyPortal(kid.x,kid.z);
  if(portal) return travel(portal.name);
  if(chessSeat()) return void houseChess.open(chessSeat());
  if(byChair()) return readDiary();
  if(scene==='大厅') houseMap();
  else workstation();
}
async function travel(name, index=-1, photo=-1) {
  if(switching) return; if(typeof houseNet!=='undefined' && !houseNet.canEnterRoom(name)) { houseNet.notifyRoomLocked?.(); return; }
  desk.close();
  if(typeof housePiano!=='undefined') housePiano.close();
  if(typeof houseStudy!=='undefined') houseStudy.leave();
  if(typeof houseChess!=='undefined') houseChess.close();
  clearJump();
  indoorApi()?.dispose();
  if(typeof mediaRooms!=='undefined' && scene && scene!==name) mediaRooms.leave(scene);
  switching = true;
  clearKeys();
  try {
    // Only the photo rooms read the albums (never a guest's own); other rooms leave the wall alone.
    if((name==='照片厅' || name==='回忆馆' || index>=0) && !window.houseGalleryRemote?.()) await ensureGalleryLoaded();
    if(name==='照片厅' || index>=0 || place>=0) await arrange(index,photo<0 ? 0 : Math.floor(photo/PER_PAGE));
    scene = (typeof houseNet!=='undefined' && !houseNet.canEnterRoom(name)) ? '大厅' : (scenes.includes(name) ? name : '');
    Object.assign(kid,{x:name==='照片厅'?WALL+5:0,z:name==='大厅'?15:2,face:Math.PI,moving:false});
    cameraRig.resetHistory();
    cameraRig.setYaw(0);                 // a jump arrives facing the room's front wall
    if(photo>=0) show(photo);
  } catch { alert('无法打开房间'); }
  finally { switching=false; if(typeof window!=='undefined' && window.__mpRelocate) { window.__mpRelocate=false; if(typeof houseWarm!=='undefined') houseWarm.flush('relocate'); const cur=typeof currentRoomName==='function'?currentRoomName():(scene||''); if(typeof houseNet!=='undefined' && houseNet.isGuest() && !houseNet.canEnterRoom(cur)) setTimeout(()=>travel('大厅'),0); } }
  savePosition();
}
function sheet(title) {
  clearKeys();
  desk.replaceChildren();
  desk.classList?.remove('manor-map');
  // A notebook replaces this handler with a discard check. Do not leave a
  // second listener that closes the dialog before that check runs.
  const exit = element('button','关闭 ×',desk);
  exit.onclick=()=>desk.close();
  exit.style.float='right';
  element('h2',title,desk);
  if(!desk.open) desk.showModal();
}
const action = (name,fn) => element('button',name,desk,fn);
// ---------------------------------------------------------------- the illustrated manor & town map (M)
// A pure map: no teleporting. World x runs right and world z runs down, so north is up.
const houseMapView = (() => {
  const INK = '#2b1d17', PAPER = '#f4e7cd', BRASS = '#c9a24a', FLOOR = '#e8d3a8', ROOM = '#fbf2dc';
  const SERIF = '"Songti SC","STSong",Georgia,serif';
  const BOUNDS = [{ x0: -58, x1: 58, z0: -39, z1: 99 }, { x0: -31, x1: 31, z0: -31, z1: 24 }];
  // The hall's own floor on each storey [x0, x1, z0, z1] (house-levels.js).
  const HALL = [
    [[-10, 10, -11, 11], [-6.5, 6.5, 11, 21], [-18, -10, -8, 1], [10, 18, -8, 1], [-4.5, 4.5, -19, -11], [-7, 7, -23, -19]],
    [[-10, 10, -11, -8], [-10, 10, 8, 11], [-10, -6.6, -8, 8], [6.6, 10, -8, 8], [-6.5, 6.5, 11, 21], [-3, 3, -19, -11], [-15, 15, -23, -19]],
  ];
  // room, label, storey, and the door it hangs from (houseWings overrides the anchor when present).
  const ROOMS = [
    ['游戏室', '游戏室', 0, 'W', -18, -3.5], ['网络房', '网络房', 0, 'E', 18, -3.5], ['影院', '影院', 0, 'W', -10, 9],
    ['照片厅', '照片厅', 0, 'E', 10, 9], ['花园', '北侧花园', 0, 'N', 0, -23],
    ['音乐室', '音乐室', 1, 'W', -15, -21], ['日记室', '书房', 1, 'E', 15, -21], ['回忆馆', '回忆馆', 1, 'W', -10, 9],
    ['编程室', '编程室', 1, 'E', 10, 9],
  ];
  const VENUES = { 'sunset-circuit': 'HAPPY RACE', 'liars-tavern': '骗子酒馆', 'splash-dash': '向前冲', 'fire-ice': '冰火柴人',
    'starlight-arena': '砂城行动' };
  const ZONES = [['postal-arcade', '燕归邮廊', -26, 25], ['citrus-market', '金橘花市', 26, 25], ['swallow-lock', '燕尾水闸', -43, 40.5],
    ['glass-orchard', '月光暖房', 36, 55.5], ['firefly-marsh', '萤灯芦洲', -42, 77], ['skyship-yard', '云帆船坞', 36, 76.5],
    ['star-post', '星辰邮局', 0, 77.5]];
  const clampTo = (v, a, b) => Math.max(a, Math.min(b, v));
  let open = null;                         // the map on screen

  function rooms() {
    const wings = window.houseWings?.wings?.() || [];
    return ROOMS.map(([name, label, level, dir, dx, dz]) => {
      const w = wings.find(r => r.name === name);
      if (w) { dir = w.dir; dx = w.dx; dz = w.dz; }
      const rect = dir === 'W' ? [dx - 12, dx, dz - 6, dz + 6] : dir === 'E' ? [dx, dx + 12, dz - 6, dz + 6] : [dx - 10, dx + 10, dz - 12, dz];
      return { name, label, level, rect, door: [dx, dz] };
    });
  }
  // A position inside a room is local to that room: move it to the world and keep it in the drawn walls.
  function inWorld(room, x, z, centred) {
    const [x0, x1, z0, z1] = room.rect, at = !centred && window.houseWings?.roomOrigin?.(room.name);
    if (!at) return [(x0 + x1) / 2, (z0 + z1) / 2];
    return [clampTo(at.x + x, x0 + .8, x1 - .8), clampTo(at.z + z, z0 + .8, z1 - .8)];
  }
  function you(list) {
    const album = typeof inRoom === 'function' && inRoom();
    const area = album ? '照片厅' : scene || (kid.x > WALL ? '照片厅' : '游戏室');
    const room = list.find(r => r.name === area);
    if (!room) {
      const level = kid.level === 1 ? 1 : 0, town = !level && kid.z > 21.5;
      return { x: kid.x, z: kid.z, level, where: town ? '晚霞小镇' : `中央大厅 ${level + 1}F` };
    }
    const [x, z] = inWorld(room, kid.x, kid.z, album);
    return { x, z, level: room.level, where: `${room.label} ${room.level + 1}F` };
  }
  function friends(list) {
    const never = window.houseNetProtocol?.NEVER_SHARED || ['日记室', '编程室'];
    return (window.houseNet?.mapFriends?.() || []).map(f => {
      if (!f || never.includes(f.room)) return null;
      const room = list.find(r => r.name === f.room);
      if (!room && f.room !== '大厅') return null;
      const [x, z] = room ? inWorld(room, f.x, f.z, f.room === '照片厅' && f.sub >= 0) : [f.x, f.z];
      return { ...f, x, z, level: room ? room.level : f.y > 2.7 ? 1 : 0, where: room ? room.label : z > 21.5 ? '晚霞小镇' : '中央大厅' };
    }).filter(Boolean);
  }

  // ------------------------------------------------------------ drawing
  function paint(t) {
    const m = open, canvas = m.canvas, g = canvas.getContext('2d');
    if (!g) return;
    const W = canvas.clientWidth || 880, H = canvas.clientHeight || 500, dpr = Math.min(3, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(W * dpr)) canvas.width = Math.round(W * dpr);
    if (canvas.height !== Math.round(H * dpr)) canvas.height = Math.round(H * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const b = BOUNDS[m.floor], v = m.view;
    // An illustrated map may widen a little to fill its sheet; it never stretches past 1.6 : 1.
    const bz = Math.min(H / (b.z1 - b.z0), W / (b.x1 - b.x0)), sx = Math.min(W / (b.x1 - b.x0), bz * 1.6) * v.zoom, sz = bz * v.zoom;
    const X = x => W / 2 + v.x + (x - (b.x0 + b.x1) / 2) * sx, Z = z => H / 2 + v.y + (z - (b.z0 + b.z1) / 2) * sz;
    const items = m.items = [];
    const box = ([x0, x1, z0, z1], fill, stroke, width = 1) => {
      if (fill) { g.fillStyle = fill; g.fillRect(X(x0), Z(z0), (x1 - x0) * sx, (z1 - z0) * sz); }
      if (stroke) { g.strokeStyle = stroke; g.lineWidth = width; g.strokeRect(X(x0), Z(z0), (x1 - x0) * sx, (z1 - z0) * sz); }
    };
    const disc = (x, y, r, fill, stroke, width = 1) => {
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
      if (fill) { g.fillStyle = fill; g.fill(); }
      if (stroke) { g.strokeStyle = stroke; g.lineWidth = width; g.stroke(); }
    };
    const line = (points, color, width) => {
      g.beginPath();
      points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.strokeStyle = color; g.lineWidth = width; g.stroke();
    };
    const text = (value, x, y, size = 12, color = INK, align = 'center') => {
      g.font = `600 ${size}px ${SERIF}`; g.textAlign = align; g.textBaseline = 'middle';
      g.lineWidth = 3; g.strokeStyle = 'rgba(244,231,205,.9)'; g.strokeText(value, x, y);
      g.fillStyle = color; g.fillText(value, x, y);
    };
    const hotRect = (label, [x0, x1, z0, z1]) => items.push({ label, rect: [X(x0), X(x1), Z(z0), Z(z1)] });
    const hotPoint = (label, x, y, r = 11) => items.push({ label, x, y, r });

    g.lineJoin = g.lineCap = 'round';
    g.fillStyle = PAPER; g.fillRect(0, 0, W, H);
    for (let x = 24; x < W; x += 24) line([[x, 0], [x, H]], 'rgba(43,29,23,.05)', 1);
    for (let y = 24; y < H; y += 24) line([[0, y], [W, y]], 'rgba(43,29,23,.05)', 1);
    g.strokeStyle = BRASS; g.lineWidth = 1.5; g.strokeRect(7, 7, W - 14, H - 14);

    const list = rooms();
    if (m.floor === 0) town(g, { X, Z, sx, sz, box, disc, line, text, hotRect, hotPoint });
    // The villa: one walnut outline round the whole hall, then its floor.
    for (const r of HALL[m.floor]) box(r, null, INK, 5);
    for (const r of HALL[m.floor]) { box(r, FLOOR); hotRect(m.floor ? '二层回廊' : '中央大厅', r); }
    for (const side of [-1, 1]) {
      const stair = side < 0 ? [-7, -4.5, -19, -10] : [4.5, 7, -19, -10];
      box(stair, '#d9bd8b', INK, 1);
      for (let z = -18; z < -10; z += 1.2) line([[X(stair[0]), Z(z)], [X(stair[1]), Z(z)]], 'rgba(43,29,23,.55)', 1);
      hotRect('大楼梯', stair);
    }
    if (m.floor === 1) {
      const atrium = [-6.6, 6.6, -8, 8];
      box(atrium, 'rgba(43,29,23,.14)');
      g.setLineDash?.([5, 4]); box(atrium, null, BRASS, 1.5); g.setLineDash?.([]);
      line([[X(-6.6), Z(-8)], [X(6.6), Z(8)]], 'rgba(43,29,23,.16)', 1);
      line([[X(6.6), Z(-8)], [X(-6.6), Z(8)]], 'rgba(43,29,23,.16)', 1);
      text('中庭 · 俯瞰一层', X(0), Z(0), 12);
      hotRect('中庭（俯瞰 1F）', atrium);
      text('回廊', X(0), Z(14.5), 13);
    } else text('中央大厅', X(0), Z(0), 14);
    for (const room of list) {
      if (room.level !== m.floor) continue;
      const [x0, x1, z0, z1] = room.rect, [dx, dz] = room.door;
      box(room.rect, ROOM, INK, 2.5);
      box([x0 + .7, x1 - .7, z0 + .7, z1 - .7], null, 'rgba(201,162,74,.7)', 1);
      const along = room.rect[0] === dx || room.rect[1] === dx;
      line(along ? [[X(dx), Z(dz - 1.6)], [X(dx), Z(dz + 1.6)]] : [[X(dx - 1.6), Z(dz)], [X(dx + 1.6), Z(dz)]], BRASS, 4);
      text(room.label, X((x0 + x1) / 2), Z((z0 + z1) / 2), 12);
      hotRect(room.label, room.rect);
    }

    // Friends are dots in their shirt colour; their names are in the tooltip, never on the paper.
    for (const f of friends(list)) {
      if (f.level !== m.floor) continue;
      const x = X(f.x), y = Z(f.z);
      if (f.speaking) disc(x, y, 11 + (m.still ? 0 : Math.sin(t / 220) * 1.5), 'rgba(201,162,74,.3)');
      disc(x, y, 6.5, PAPER, INK, 1);
      disc(x, y, 4.5, /^#[0-9a-f]{3,8}$/i.test(f.shirt) ? f.shirt : BRASS);
      hotPoint(`${f.name} · ${f.where}`, x, y);
    }
    const me = you(list);
    m.where.textContent = '当前：' + me.where;
    if (me.level === m.floor) {
      const x = X(me.x), y = Z(me.z), a = Math.atan2(Math.cos(kid.face || 0) * sz, Math.sin(kid.face || 0) * sx);
      disc(x, y, 13 + (m.still ? 0 : Math.sin(t / 320) * 2.5), 'rgba(224,99,78,.2)', 'rgba(201,162,74,.8)', 1);
      g.beginPath();
      [[11, 0], [-7, -7.5], [-3, 0], [-7, 7.5]].forEach(([px, py], i) => {
        const c = Math.cos(a), s = Math.sin(a);
        g[i ? 'lineTo' : 'moveTo'](x + px * c - py * s, y + px * s + py * c);
      });
      g.closePath();
      g.fillStyle = '#e0634e'; g.fill();
      g.strokeStyle = INK; g.lineWidth = 1.5; g.stroke();
      hotPoint('你的位置 · ' + me.where, x, y);
    }
    // North.
    line([[30, 48], [30, 22]], INK, 1.5);
    line([[25, 29], [30, 21], [35, 29]], INK, 1.5);
    text('北', 30, 58, 11);
  }

  function town(g, { X, Z, sx, sz, box, disc, line, text, hotRect, hotPoint }) {
    const plan = typeof houseTownPlan !== 'undefined' ? houseTownPlan.PLAN : null;
    box([-54, 54, 22, 96], '#d5d3a8', 'rgba(43,29,23,.45)', 1.5);
    // The western canal, its arched bridge and the marsh lake.
    box([-54, -34, 46, 62], '#a5c4c0', '#5f8a89', 1);
    for (let z = 49; z < 61; z += 4) line([[X(-52), Z(z)], [X(-49), Z(z - .8)], [X(-46), Z(z)]], 'rgba(255,255,255,.7)', 1);
    g.save(); g.translate(X(-44), Z(86)); g.scale(sx * 8, sz * 6); disc(0, 0, 1, '#a5c4c0'); g.restore();
    hotRect('燕尾运河', [-54, -34, 46, 62]);
    hotRect('萤灯湖', [-52, -36, 80, 92]);
    const path = points => points.map(([x, z]) => [X(x), Z(z)]);
    for (const [, width, points] of plan?.streets || []) line(path(points), 'rgba(138,104,64,.55)', width * sz + 2.5);
    for (const [, width, points] of plan?.streets || []) line(path(points), '#efdcb2', width * sz);
    for (const [, x0, x1, z0, z1] of plan?.courts || []) box([x0, x1, z0, z1], '#efdcb2', 'rgba(138,104,64,.55)', 1);
    for (const [, x, z, outer, inner] of plan?.rounds || []) {
      g.save(); g.translate(X(x), Z(z)); g.scale(sx, sz);
      disc(0, 0, outer, '#efdcb2');
      if (inner) disc(0, 0, inner, '#cbd09c');
      g.restore();
    }
    for (const [kind, x, z] of plan?.trees || []) disc(X(x), Z(z), Math.max(2, .8 * sz), kind === 'blossom' ? '#dc9f96' : '#8ea56a');
    box([-45.2, -40.8, 42, 66], '#c7a878', INK, 1);
    hotRect('燕尾拱桥', [-45.2, -40.8, 42, 66]);
    // The path out of the south gate.
    box([-2, 2, 21, 24.4], '#efdcb2');
    line([[X(-3), Z(22.6)], [X(-3), Z(20.6)], [X(3), Z(20.6)], [X(3), Z(22.6)]], BRASS, 3);
    hotRect('南门', [-3.5, 3.5, 20, 23]);
    text('南门', X(7.5), Z(21.6), 11);
    // Compass plaza and the windmill on its ring.
    disc(X(0), Z(33), 5, BRASS, INK, 1);
    text('罗盘广场', X(0), Z(33) + 14, 11);
    hotPoint('罗盘广场', X(0), Z(33), 14);
    const wx = X(0), wy = Z(52);
    disc(wx, wy, 5, '#b8503c', INK, 1);
    for (const [dx, dy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) line([[wx, wy], [wx + dx * 11, wy + dy * 11]], INK, 2.5);
    text('风车环岛', wx, wy + 21, 11);
    hotPoint('风车环岛', wx, wy, 14);
    const stamped = new Set(typeof houseTownZones !== 'undefined' ? houseTownZones.stats?.().seals || [] : []);
    for (const [id, name, x, z] of ZONES) {
      const px = X(x), py = Z(z);
      line([[px, py - 5], [px + 5, py], [px, py + 5], [px - 5, py], [px, py - 5]], stamped.has(id) ? '#b8503c' : BRASS, 2.5);
      text(name, px, py + 14, 11, '#5d4636');
      hotPoint(stamped.has(id) ? name + ' · 已盖邮印' : name, px, py, 13);
    }
    const games = typeof houseTownGames !== 'undefined' ? houseTownGames.MANIFEST : [];
    for (const game of games) {
      const x = X(game.door.x), y = Z(game.door.z), label = VENUES[game.id] || game.title, west = game.door.x < 0;
      disc(x, y, 10, INK, BRASS, 2);
      icon(game.id, x, y, line, disc);
      text(label, x + (west ? -15 : 15), y, 12, INK, west ? 'right' : 'left');
      hotPoint(label, x, y, 14);
    }
    text('晚 霞 小 镇', X(0), Z(91), 16, '#5d4636');
  }
  // One small brass line drawing per venue.
  function icon(id, x, y, line, disc) {
    const draw = (points, width = 1.8) => line(points.map(([a, b]) => [x + a, y + b]), PAPER, width);
    if (id === 'sunset-circuit') {                                   // chequered flag
      draw([[-4, 6], [-4, -6]]); draw([[-4, -5], [5, -5], [5, 1], [-4, 1]]); draw([[-.5, -5], [-.5, -2], [5, -2]], 1.2);
    } else if (id === 'liars-tavern') {                              // candle
      draw([[0, 6], [0, -1]], 3.5); disc(x, y - 4, 2.2, BRASS);
    } else if (id === 'splash-dash') {                               // waves
      for (const dy of [-3, 2]) draw([[-6, dy + 1], [-3, dy - 1], [0, dy + 1], [3, dy - 1], [6, dy + 1]]);
    } else if (id === 'fire-ice') {                                  // flame
      draw([[0, -6], [4, 0], [3, 4], [0, 6], [-3, 4], [-4, 0], [0, -6]]);
    } else {                                                         // sights
      disc(x, y, 4.5, null, PAPER, 1.4); draw([[-7, 0], [-2, 0]]); draw([[2, 0], [7, 0]]); draw([[0, -7], [0, -2]]); draw([[0, 2], [0, 7]]);
    }
  }

  function hit(x, y) {
    if (!open) return null;
    for (let i = open.items.length - 1; i >= 0; i--) {
      const it = open.items[i];
      if (it.rect ? x >= it.rect[0] && x <= it.rect[1] && y >= it.rect[2] && y <= it.rect[3] : Math.hypot(x - it.x, y - it.y) <= it.r) return it.label;
    }
    return null;
  }

  // ------------------------------------------------------------ the sheet
  function close() {
    if (!open) return false;
    const { keys: onKey } = open;
    open = null;
    window.removeEventListener?.('keydown', onKey, true);
    desk.classList?.remove('manor-map');
    desk.onclick = desk.onpointerdown = null;
    if (desk.open) desk.close();
    window.houseImmersion?.relock?.();                   // still inside the key press or click that closed it
    return true;
  }
  function show() {
    clearKeys();
    desk.replaceChildren();
    desk.oncancel = null;
    desk.classList?.add('manor-map');
    const part = (tag, cls, parent, text = '', fn) => { const node = element(tag, text, parent, fn); node.className = cls; return node; };
    const head = part('div', 'mm-head', desk);
    element('h2', '我的小屋 · 全景地图', head);
    const where = part('span', 'mm-where', head);
    const floors = part('div', 'mm-floors', head);
    const tabs = ['1F & 小镇', '2F 回廊'].map((label, i) => part('button', '', floors, label, () => setFloor(i)));
    part('button', 'mm-close', head, '✕ (M / Esc)', close);
    const stage = part('div', 'mm-stage', desk);
    const canvas = part('canvas', '', stage);
    const tip = part('div', 'mm-tip', stage);
    tip.hidden = true;
    const legend = part('div', 'mm-legend', desk);
    for (const [cls, label] of [['mm-you', '你的位置'], ['mm-friend', '联机好友（悬停看名字）'], ['', '滚轮缩放 / 拖动平移'], ['', 'M / Esc 关闭']]) {
      part('span', cls, legend, label);
    }
    part('button', 'mm-wear', legend, '换装与地毯', () => { close(); decorate(); });

    const m = open = { canvas, tip, where, items: [], floor: 0, view: { zoom: 1, x: 0, y: 0 },
      still: typeof reducedMotion === 'function' && !!reducedMotion() };
    const redraw = () => { if (open === m) paint(performance.now()); };
    function setFloor(n) {
      m.floor = n;
      m.view = { zoom: 1, x: 0, y: 0 };
      tabs.forEach((b, i) => b.setAttribute('aria-pressed', String(i === n)));
      tip.hidden = true;
      redraw();
    }
    const at = e => [e.offsetX, e.offsetY];
    let drag = null;
    canvas.onwheel = e => {
      e.preventDefault();
      const zoom = clampTo(m.view.zoom * Math.exp(-e.deltaY * (e.deltaMode ? 40 : 1) * .0015), .85, 2.2), k = zoom / m.view.zoom;
      const [x, y] = at(e), cx = (canvas.clientWidth || 880) / 2, cy = (canvas.clientHeight || 500) / 2;
      m.view = { zoom, x: x - cx - (x - cx - m.view.x) * k, y: y - cy - (y - cy - m.view.y) * k };
      redraw();
    };
    canvas.onpointerdown = e => { drag = at(e); canvas.setPointerCapture?.(e.pointerId); };
    canvas.onpointerup = canvas.onpointercancel = () => { drag = null; };
    canvas.onpointerleave = () => { tip.hidden = true; };
    canvas.onpointermove = e => {
      const [x, y] = at(e);
      if (drag) {
        const w = (canvas.clientWidth || 880) * m.view.zoom / 2, h = (canvas.clientHeight || 500) * m.view.zoom / 2;
        m.view.x = clampTo(m.view.x + x - drag[0], -w, w);
        m.view.y = clampTo(m.view.y + y - drag[1], -h, h);
        drag = [x, y];
        tip.hidden = true;
        return redraw();
      }
      const label = hit(x, y);
      tip.hidden = !label;
      if (!label) return;
      tip.textContent = label;
      tip.style.left = x + 'px';
      tip.style.top = y + 'px';
    };
    canvas.ondblclick = () => { m.view = { zoom: 1, x: 0, y: 0 }; redraw(); };
    // M or Esc closes; capture, so the house behind never sees the key.
    m.keys = e => {
      if (e.code !== 'KeyM' && e.code !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation?.();
      if (!e.repeat) close();
    };
    window.addEventListener?.('keydown', m.keys, true);
    let backdrop = false;
    desk.onpointerdown = e => { backdrop = e.target === desk; };
    desk.onclick = e => { if (backdrop && e.target === desk) close(); };
    desk.addEventListener?.('close', () => { if (open === m && !desk.open) close(); }, { once: true });
    if (!desk.open) desk.showModal();
    const me = you(rooms());
    setFloor(me.level);
    const frame = () => {
      if (open !== m) return;
      if (!desk.open) return void close();
      paint(performance.now());
      requestAnimationFrame(frame);
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(frame);
  }
  return Object.freeze({ show, close, hit, get isOpen() { return !!open; },
    debug: () => open && { floor: open.floor, zoom: open.view.zoom, items: open.items } });
})();
// Opens the map; a second call closes it.
function houseMap() {
  if(houseMapView.isOpen) return void houseMapView.close();
  if(menuOpen || switching || shown>=0 || playing || desk.open || (typeof mediaRooms!=='undefined' && mediaRooms.overlayOpen())) return;
  houseMapView.show();
}
document.getElementById('homeButton').onclick=houseMap;
const lobbyButton = document.getElementById('lobbyButton');
lobbyButton.onclick = () => {
  if (!menuOpen && !playing && shown < 0 && !switching) travel('大厅');
};

function changeWorld(changes) {
  const next = {...world,...changes,played:Date.now()};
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
function notebook(initialDay) {
  const key=scene==='日记室'?'journal':'projects';
  const entries=world[key]||{};
  const date=element('input','',desk);
  date.type='date';
  date.setAttribute('aria-label','记录日期');
  date.value=initialDay||localDate(new Date());
  const note=element('textarea','',desk);
  note.setAttribute('aria-label',key==='journal'?'日记正文':'编程笔记');
  note.placeholder=key==='journal'?'今天发生了什么？':'项目名称、代码位置、遇到的问题和解决方法…';
  let current=date.value;
  const dirty=()=>note.value!==(entries[current]||'');
  const discard=()=>!dirty()||confirm('放弃未保存的文字？');
  const select=value=>{
    if(value && discard()) { current=value; note.value=entries[value]||''; }
    date.value=current;
    update();
  };
  note.value=entries[current]||'';
  date.onchange=()=>select(date.value);
  desk.oncancel=e=>{ if(!discard()) e.preventDefault(); };
  desk.firstChild.onclick=()=>{ if(discard()) desk.close(); };
  if(key==='journal') {
    const back=action('‹ 回书房',()=>{
      if(!discard()) return;
      desk.oncancel=null;
      desk.close();
      houseStudy.open();
    });
    desk.insertBefore(back,date);
  }
  if(key==='projects') {
    const draw=action('画笔实验室',()=>{
      if(!discard()) return;
      desk.oncancel=null;
      plotter.open();
    });
    draw.className='openPlotter';
    desk.insertBefore(draw,date);
  }
  const save=action('保存',()=>{
    if(changeWorld({[key]:{...entries,[current]:note.value}})) desk.close();
  });
  const state=element('small','',desk);
  const update=()=>{state.textContent=Array.from(note.value).length+' 字 · '+(dirty()?'未保存':'与存档一致');};
  note.oninput=update;
  note.onkeydown=e=>{
    if((e.metaKey||e.ctrlKey)&&e.code==='KeyS'&&!e.isComposing) {
      e.preventDefault();
      save.click();
    }
  };
  update();
  element('hr','',desk);
  for(const day of Object.keys(entries).sort().reverse()) action(day,()=>select(day));
}
const heldNotes=new Map();
function upright() {
  const wood='#39232a', gold='#dba955';
  box(0,.015,-3.35,4,.02,2.95,'#895737');
  box(0,1.31,-4,3.8,2.62,1,wood);
  box(0,2.64,-4,3.96,.1,1.12,'#603834');
  box(0,2.53,-3.48,3.8,.035,.05,gold);
  box(0,1.14,-3.13,3.8,.16,.84,wood);
  box(0,1.07,-2.7,3.78,.035,.04,gold);
  for(const side of [-1,1]) {
    box(side*1.79,.72,-2.9,.2,1.44,.42,wood);
    box(side*1.79,.09,-2.9,.25,.12,.46,gold);
    box(side*.73,.3,-2.19,.12,.6,.44,wood);
    // Open score on the music stand.
    box(side*.34,1.94,-3.41,.66,.77,.07,'#fff0c8');
    for(let i=0;i<5;i++) box(side*.34,1.84+i*.055,-3.365,.54,.016,.02,wood);
    for(let i=0;i<3;i++) box(side*(.17+i*.16),1.85+((i+side+1)%3)*.07,-3.34,.064,.06,.03,wood);
  }
  box(0,1.53,-3.4,1.56,.065,.24,gold);
  for(const x of [-.22,0,.22]) box(x,.14,-3.29,.12,.07,.45,gold);
  box(0,.58,-2.19,1.8,.21,.6,'#7a3535');
  box(0,.45,-2.19,1.78,.055,.58,wood);
  // Crimson felt and octave ticks, then C3..C6: the same 22 + 15 layout as the
  // baby grand (houseIndoorVilla.keyLayout), twice the size.
  const pitch=.152, left=-11*pitch;
  box(0,1.37,-3.48,22*pitch,.06,.05,'#a3182c');
  for(const w of [0,7,14,21]) box(left+w*pitch+.02,1.415,-3.48,.04,.03,.06,gold);
  for(let n=-12;n<=24;n++) {
    const down=heldNotes.has(n)||pianoStudio.lit.has(n), w=pianoWhiteIndex(n);
    if([1,3,6,8,10].includes((n+12)%12))
      box(left+(w+1)*pitch,down?1.33:1.37,-3.21,.084,.08,.5,down?gold:'#15110f');
    else box(left+(w+.5)*pitch,down?1.25:1.28,-3.11,.132,.12,.8,down?gold:'#fff6e3');
  }
}
let synth;
// White keys to the left of note n, counting from C3 (n=-12).
const pianoWhiteIndex=n=>7*Math.floor((n+12)/12)+[0,0,1,1,2,3,3,4,4,5,5,6][(n+12)%12];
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
function workstation() {
  if(scene==='回忆馆') return timeline();
  // The study reads on its wall screen; the diary opens from its shelf.
  if(scene==='日记室') return void houseStudy.open();
  // The piano is played in the room itself, never in a dialog.
  if(scene==='音乐室') return void housePiano.open();
  sheet(scene);
  if(scene==='花园') houseMagic.open();
  else notebook();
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
// A tap that was not a door: act on the closest thing the eye can see (house.js).
function clickWorld(e) {
  const hit=pickScene(e);
  if(!hit) return;
  const {type,target,point}=hit;
  if(type==='door') toggleDoor(target);
  else if(type==='indoor') indoorClick(target);
  else if(type==='portal') travel(target);
  else if(type==='media') mediaRooms.engine(scene)?.open(target);
  else if(type==='tuanzi') companion.poke();
  else if(type==='townGame') {
    // In reach: use it. Farther off: walk to the spot just in front.
    const near=houseTownGames.nearest(kid.x,kid.z);
    if(near?.id===target) houseTownGames.activate(target);
    else {
      const stand=houseTownGames.debug().spots.find(s=>s.id===target)?.stand;
      if(stand) destination={x:stand[0],y:houseLevels.floorY(stand[0],stand[1],0),z:stand[1],level:0};
    }
  }
  else if(type==='lanternStand') houseLanterns.openDesk();
  else if(type==='lantern') houseLanterns.openRead(target);
  else if(type==='stereo') houseStereo.openDesk();
  else if(type==='stereoScreen') houseStereo.openMusicScreen();
  else if(type==='machine') {
    if(target.game) open(target);
    else {
      const [x,z]=cabinetGeom.stand(target);
      destination={x,y:0,z};
    }
  } else if(type==='exhibit') { clearKeys(); focus=target; galleryEnter(); }
  else if(type==='frame') memoryWall.click(point);
  else if(type==='screen') plotter.open();
  else if(type==='seat') readDiary();
  else if(type==='desk') workstation();
  else if(type==='chess') houseChess.approach(point);
}

// Canvas gestures, tracked per pointerId (B1a).
//   one pointer: a tap walks / clicks; a drag looks around. First person: dx turns,
//     dy pitches. Third person: dx orbits the full circle, dy changes the elevation.
//   two canvas fingers: pinch zoom (third person). The joystick finger never
//     reaches the canvas, so stick + one canvas finger is still a drag.
// A tap is only a tap if the pointer never went further than its slop during the
// whole gesture (6 px mouse / pen, 12 px touch) and was never part of a pinch.
// Touch drags have a 12 px dead band per axis: small wobble on the other axis
// is ignored (main-axis lock), and both axes run freely once past it.
addEventListener('blur',resetPointers);
addEventListener('pagehide',resetPointers);
document.addEventListener('visibilitychange',resetPointers);
// Capture can fail in Safari. A release outside the canvas must still end the gesture.
for(const type of ['pointerup','pointercancel']) {
  addEventListener(type,e=>{if(e.target!==canvas) cancelPointer(e);},true);
}

const pointers=new Map();
let drag=null, pinch=null;
const TAP_SLOP={mouse:6,pen:6,touch:12}, TOUCH_BAND=12, TURN_PER_PX=.006;
const cameraInput=()=>!menuOpen && !switching && shown<0 && !playing && !desk.open && !(typeof mediaRooms!=='undefined' && mediaRooms.overlayOpen()) && !(typeof houseStereo!=='undefined' && houseStereo.isOpen?.()) && !(typeof housePiano!=='undefined' && housePiano.isOpen()) && !(typeof houseStudy!=='undefined' && houseStudy.isOpen()) && !(typeof houseChess!=='undefined' && houseChess.isOpen());
const band=v=>Math.sign(v)*Math.max(0,Math.abs(v)-TOUCH_BAND);
const fingerSpan=()=>{
  const [a,b]=[...pointers.values()];
  return Math.max(1,Math.hypot(a.x-b.x,a.y-b.y));
};
function anchor(p) {
  Object.assign(p,{sx:p.x,sy:p.y,face:kid.face,looked:0,turned:0});
}
function releaseCapture(id) {
  try { canvas.releasePointerCapture(id); } catch {}
}
function resetPointers() {
  const ids=[...pointers.keys()];
  pointers.clear();
  drag=pinch=null;
  for(const id of ids) releaseCapture(id);
}
function resumeGesture() {
  drag=pinch=null;
  if(pointers.size===1) {
    // The remaining finger looks from its current position without a jump.
    drag=pointers.values().next().value;
    anchor(drag);
  } else if(pointers.size===2) pinch={span:fingerSpan(),arm:cameraRig.arm};
}
canvas.onpointerdown=e=>{
  if(!cameraInput() || e.button!==0) return;
  const now=Date.now();
  let pruned=false;
  for(const [id,p] of pointers) {
    if(id!==e.pointerId && now-p.lastSeen<=8000) continue;
    pointers.delete(id);
    if(id!==e.pointerId) releaseCapture(id);
    pruned=true;
  }
  if(pruned) resumeGesture();
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  const p={x:e.clientX,y:e.clientY,max:0,tap:true,touch:e.pointerType==='touch',
    lastSeen:now,slop:TAP_SLOP[e.pointerType]||6};
  anchor(p);
  pointers.set(e.pointerId,p);
  if(pointers.size===1) { drag=p; return; }
  // A second (or third) finger: no taps from anyone in this gesture.
  for(const q of pointers.values()) q.tap=false;
  resumeGesture();
};
canvas.onpointermove=e=>{
  const p=pointers.get(e.pointerId);
  if(!p) return;
  p.lastSeen=Date.now();
  p.x=e.clientX; p.y=e.clientY;
  p.max=Math.max(p.max,Math.hypot(p.x-p.sx,p.y-p.sy));
  if(!cameraInput()) return;
  if(pinch && pointers.size===2) {
    // Seated in the cinema the pinch sizes the screen instead.
    const span=fingerSpan(), grow=span/(pinch.last || pinch.span);
    pinch.last=span;
    if(typeof houseCinema!=='undefined' && houseCinema.seatWheel?.(-Math.log(grow)/.0011)) return;
    if(!firstPerson) cameraRig.setArm(pinch.arm*pinch.span/fingerSpan());
    return;
  }
  if(drag!==p) return;
  let dx=p.x-p.sx, dy=p.y-p.sy;
  if(p.touch) { dx=band(dx); dy=band(dy); }
  if(firstPerson) kid.face=p.face-dx*TURN_PER_PX;
  else {
    // Drag right = turn right, as through the eyes. Added step by step onto the
    // live yaw, so a fresh anchor (or X mid-drag) never makes the view jump.
    const turn=-dx*TURN_PER_PX;
    cameraRig.turn(turn-p.turned);
    p.turned=turn;
  }
  // Drag up = look up, the same way the mouse already turned left / right.
  const look=-dy*cameraRig.DRAG_LOOK;
  cameraRig.lookUp(look-p.looked,firstPerson);
  p.looked=look;
};
function liftPointer(e) {
  const p=pointers.get(e.pointerId);
  if(pointers.delete(e.pointerId)) resumeGesture();
  return p;
}
function cancelPointer(e) {
  if(!pointers.has(e.pointerId)) return;
  if(pointers.size>2) resetPointers();
  else {
    liftPointer(e);
    releaseCapture(e.pointerId);
  }
}
canvas.onpointercancel=cancelPointer;
canvas.addEventListener('lostpointercapture',cancelPointer);
canvas.addEventListener('wheel',e=>{
  if(e.ctrlKey || e.metaKey || !cameraInput()) return;     // Ctrl+wheel stays the browser's zoom
  e.preventDefault();
  const cinema=typeof houseCinema!=='undefined' ? houseCinema : null;
  const seatDy=e.deltaMode===1?e.deltaY*40:e.deltaMode===2?e.deltaY*400:e.deltaY;
  if(cinema?.seatWheel?.(clamp(seatDy,-240,240))) return;
  if(firstPerson) return;
  const dy=e.deltaMode===1?e.deltaY*16:e.deltaMode===2?e.deltaY*400:e.deltaY;
  cameraRig.zoomBy(Math.exp(clamp(dy,-240,240)*.0015));
},{passive:false});
canvas.onpointerup=e=>{
  const start=liftPointer(e);
  if(start) releaseCapture(e.pointerId);
  if(start) start.max=Math.max(start.max,Math.hypot(e.clientX-start.sx,e.clientY-start.sy));
  if(!start || !start.tap || start.max>start.slop || !cameraInput() || !projection) return;
  clickWorld(e);
};
if(typeof window!=='undefined') window.addEventListener('house:net-welcome',()=>{
  const cur = typeof currentRoomName === 'function' ? currentRoomName() : (scene || '');
  if(typeof houseNet!=='undefined' && houseNet.isGuest() && !houseNet.canEnterRoom(cur)) {
    if(typeof houseWarm!=='undefined') houseWarm.flush('relocate');
    if(switching) window.__mpRelocate = true;
    else travel('大厅');
  }
});
if (typeof houseWarm !== 'undefined') houseWarm.begin();
requestAnimationFrame(loop);
// The opening opens its doors as soon as the first 3D hall frame is on screen.
if (typeof window !== 'undefined' && window.__houseOpening) {
  const whenBuilt = () => {
    // One painted hall frame is enough: the town behind the glass door keeps building after the doors open.
    if (typeof houseWarm !== 'undefined' && !houseWarm.stats().frames && !houseWarm.core()) requestAnimationFrame(whenBuilt);
    else window.__houseOpening.ready();
  };
  requestAnimationFrame(() => requestAnimationFrame(whenBuilt));
}

// ---------------------------------------------------------------- iPad Safari: never stay zoomed
// The viewport meta forbids user zoom, but Safari still honours its own gesture events, and
// closing the onscreen keyboard can leave the page scrolled / half-cropped. Photo lightbox
// (#viewer) keeps its own pinch.
(()=>{
  if(typeof window==='undefined' || typeof document==='undefined') return;
  const FIELD=/^(INPUT|TEXTAREA|SELECT)$/;
  const viewerEl=()=>document.getElementById('viewer');
  const viewerOpen=()=>{ const v=viewerEl(); return !!(v && !v.hidden); };
  const inViewer=t=>{
    const v=viewerEl();
    return !!(v && t && typeof t==='object' && 'nodeType' in t && v.contains(t));
  };
  for(const type of ['gesturestart','gesturechange','gestureend']) {
    document.addEventListener(type,e=>{ if(!inViewer(e.target)) e.preventDefault(); },{passive:false});
  }
  const coarse=()=>!!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  let settleTimer=0, keyboardWasOpen=false;
  function settle(fromKeyboard) {
    if(!coarse() || viewerOpen()) return;
    clearTimeout(settleTimer);
    settleTimer=setTimeout(()=>{
      if(viewerOpen()) return;
      // Still typing (focus moved to the next field): let Safari keep the field in view.
      const a=document.activeElement;
      if(a && FIELD.test(a.tagName)) return;
      const vv=window.visualViewport;
      const drifted=window.scrollY!==0 || window.scrollX!==0 || (vv && ((vv.offsetTop||0)!==0 || (vv.scale||1)>1.02));
      if(!fromKeyboard && !keyboardWasOpen && !drifted) return;
      keyboardWasOpen=false;
      window.scrollTo(0,0);
      if(document.scrollingElement) document.scrollingElement.scrollTop=0;
      document.body.scrollTop=0;
      // One layout tick: the canvas and every overlay re-measure against the real viewport.
      window.dispatchEvent(new Event('resize'));
    },80);
  }
  window.addEventListener('focusin',e=>{ if(coarse() && e.target && FIELD.test(e.target.tagName||'')) keyboardWasOpen=true; });
  window.addEventListener('focusout',e=>{ if(e.target && FIELD.test(e.target.tagName||'')) settle(true); });
  if(window.visualViewport) window.visualViewport.addEventListener('resize',()=>settle(false));
})();

// ---------------------------------------------------------------- mouse-look (pointer lock)
// Desktop mouse only; touch is untouched. Click empty floor / wall to lock the mouse, then
// moving it turns and tilts the camera like a PC 3D game; the center dot aims, a click uses
// what it aims at, Esc shows the cursor again. Browsers use the Pointer Lock API; the Mac app
// (WKWebView) does it natively and streams deltas into window.housePointerMove.
(()=>{
  if(typeof window==='undefined' || typeof document==='undefined' || !canvas) return;
  const LOOK_PER_PX=.0025, ESC_GRACE_MS=300, MAX_STEP_PX=400;
  const LOOK_HINT='点击画面锁鼠标转视角 · 锁定后左键出拳 · 按住 Alt / ⌘ 临时用鼠标 · Esc 显示鼠标 · V 切换第一人称';
  const dot=document.getElementById('lookDot');
  const nativeLock=()=>!!(window.houseDesktop && window.houseDesktop.native && window.houseDesktop.pointerLock
    && typeof window.houseDesktop.postMessage==='function');
  const browserLock=()=>typeof canvas.requestPointerLock==='function' && typeof document.exitPointerLock==='function';
  const lockable=()=>nativeLock() || browserLock();
  const hasMouse=()=>!window.matchMedia || window.matchMedia('(any-pointer: fine)').matches;
  const IDLE_MS=20000, STILL_MS=2000;
  let locked=false, mode='', lockId=0, browserExitAt=0, selfExit=false, watching=false, lastMove=0;

  // The player may switch the aim dot off (Esc menu); remembered, on by default.
  const DOT_KEY='house-center-dot';
  let dotWanted=true;
  try { dotWanted=localStorage.getItem(DOT_KEY)!=='0'; } catch { /* private mode: on */ }

  // The green aim dot fades after 20 s without mouse movement and wakes at once on the next move.
  function wake() { lastMove=performance.now(); if(dot) dot.classList.remove('idle'); }
  function show() {
    if(document.body) document.body.classList.toggle('mouse-locked', locked);
    if(dot) { dot.hidden=!locked || !dotWanted; if(!locked) dot.classList.remove('idle'); }
  }
  window.houseCenterDot=Object.freeze({
    isOn:()=>dotWanted,
    set(on) {
      dotWanted=!!on;
      try { localStorage.setItem(DOT_KEY,dotWanted ? '1' : '0'); } catch { /* this visit only */ }
      if(dotWanted) wake();
      show();
      return dotWanted;
    },
  });
  function lockedStateOff() { locked=false; mode=''; show(); }

  // Only what really needs the cursor ends mouse-look: the menu, the desk, a game, the photo
  // viewer, a cinema / web-room overlay or docked screen, the multiplayer panels, a focused
  // text field, fullscreen and a hidden tab. Walking through a door, travel() and the gallery's
  // page turns (switching) keep an existing lock; they only pause looking and clicking.
  const cursorNeeded=()=>menuOpen || shown>=0 || playing || desk.open || !!document.querySelector?.('dialog[open]') ||
    (typeof housePiano!=='undefined' && housePiano.isOpen()) ||
    (typeof houseStudy!=='undefined' && houseStudy.isOpen()) ||
    (typeof mediaRooms!=='undefined' && mediaRooms.overlayOpen());
  function mpBlocking() {
    const panel=document.getElementById('mpPanel'), knock=document.getElementById('mpKnock');
    return !!(panel && !panel.hidden || knock && !knock.hidden);
  }
  function editable() {
    const a=document.activeElement;
    return !!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a && a.isContentEditable);
  }
  // Whole-page fullscreen (documentElement) stays immersed for browser play; only a sub-element
  // (such as a cinema <video> going fullscreen) takes the cursor away from the house.
  const fsEl=()=>document.fullscreenElement || document.webkitFullscreenElement || null;
  const subFullscreen=()=>{ const el=fsEl(); return !!(el && el!==document.documentElement); };
  // Something on screen that wants the cursor; blocked() adds a hidden tab and the Esc hub.
  const surface=()=>cursorNeeded() || mpBlocking() || editable() || subFullscreen();
  function blocked() {
    return surface() || document.hidden || !!window.houseImmersion?.hubOpen;
  }
  // Looking and center clicks wait while a room is switching; the lock itself stays.
  const lookPaused=()=>switching || !cameraInput();
  function watch() {
    if(!locked) { watching=false; return; }
    if(mode==='browser' && document.pointerLockElement!==canvas) { watching=false; lockedStateOff(); return; }
    if(blocked()) { watching=false; unlock(); return; }
    if(dot && !dot.classList.contains('idle') && performance.now()-lastMove>=IDLE_MS) dot.classList.add('idle');
    if(dot) dot.classList.toggle('still', performance.now()-lastMove>=STILL_MS);
    requestAnimationFrame(watch);
  }
  function startWatch() { if(!watching) { watching=true; requestAnimationFrame(watch); } }

  function lock() {
    // While Alt / Command lends the cursor (immersion.js), a click on the floor must not take it back.
    if(locked || blocked() || !hasMouse() || window.houseImmersion?.holding) return false;
    if(nativeLock()) {
      const id=++lockId;
      locked=true; mode='native';
      resetPointers();
      try { window.houseDesktop.postMessage({action:'lockPointer',id}); } catch { lockedStateOff(); return false; }
      wake(); show(); startWatch();
      return true;
    } else if(browserLock()) {
      try {
        const p=canvas.requestPointerLock();
        if(p && typeof p.catch==='function') p.catch(()=>{});
        return true;
      } catch { return false; }
      // The lock lands in pointerlockchange.
    }
    return false;
  }
  function unlock() {
    if(!locked) return;
    const was=mode;
    lockedStateOff();
    if(was==='native') {
      try { window.houseDesktop.postMessage({action:'unlockPointer'}); } catch {}
    } else if(was==='browser' && document.pointerLockElement===canvas) {
      selfExit=true;
      try { document.exitPointerLock(); } catch { selfExit=false; }
    }
  }

  document.addEventListener('pointerlockchange',()=>{
    if(document.pointerLockElement===canvas) {
      if(blocked()) { selfExit=true; try { document.exitPointerLock(); } catch {} return; }
      locked=true; mode='browser';
      resetPointers(); wake(); show(); startWatch();
    } else {
      // The browser itself let go (its own Esc handling): swallow that Esc for a moment.
      const byBrowser=mode==='browser' && !selfExit;
      if(byBrowser) browserExitAt=Date.now();
      selfExit=false;
      if(mode==='browser') lockedStateOff();
      // Esc (the browser keeps that key to itself) or the window losing focus.
      if(byBrowser) window.houseImmersion?.lost(blocked() ? 'blur' : 'escape');
    }
  });
  document.addEventListener('pointerlockerror',()=>{ if(mode!=='native') lockedStateOff(); });
  const onFsChange=()=>{ if(subFullscreen()) unlock(); };
  document.addEventListener('fullscreenchange',onFsChange);
  document.addEventListener('webkitfullscreenchange',onFsChange);

  function look(dx,dy) {
    if(!locked) return;
    dx=Number(dx); dy=Number(dy);
    if(!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    if(dx || dy) wake();
    dx=clamp(dx,-MAX_STEP_PX,MAX_STEP_PX); dy=clamp(dy,-MAX_STEP_PX,MAX_STEP_PX);
    // Gliding through the memory tunnel the mouse turns the traveller's head, not the room's camera (gallery.js).
    if(typeof galleryTransitionLook==='function' && galleryTransitionLook(dx,dy)) return;
    // At the game table the mouse turns the seated player's head (study-chess.js).
    if(typeof houseChess!=='undefined' && houseChess.look(dx,dy)) return;
    if(lookPaused()) return;
    // Mouse right = turn right, mouse up = look up (same sense as a drag).
    if(firstPerson) kid.face-=dx*LOOK_PER_PX;
    else cameraRig.turn(-dx*LOOK_PER_PX);
    cameraRig.lookUp(-dy*LOOK_PER_PX,firstPerson);
  }
  document.addEventListener('mousemove',e=>{
    if(mode==='browser' && document.pointerLockElement===canvas) look(e.movementX||0,e.movementY||0);
  });

  function centerClick() {
    if(locked && typeof houseChess!=='undefined' && houseChess.isOpen()) return void houseChess.clickCenter();
    if(!locked || lookPaused() || !projection) return;
    // Aiming at a door, seat or exhibit uses it; a click at anything else is a punch.
    const aim={clientX:canvas.clientWidth/2,clientY:canvas.clientHeight/2};
    const hit=typeof kidPunch==='function' ? pickScene(aim) : null;
    if(typeof kidPunch==='function' && (!hit || hit.type==='floor')) kidPunch();
    else clickWorld(aim);
    // A click that opened a dialog, overlay or docked screen frees the cursor at once.
    if(blocked()) unlock();
  }

  // Click while locked: use whatever the center dot aims at. Dialogs it opens free the cursor.
  const baseDown=canvas.onpointerdown, baseUp=canvas.onpointerup;
  canvas.onpointerdown=e=>{
    if(locked && e.pointerType==='mouse') {
      e.preventDefault();
      if(e.button!==0) return;
      centerClick();
      return;
    }
    return baseDown.call(canvas,e);
  };
  // Click while free: a chair / door / screen / exhibit still answers directly;
  // empty floor, wall or sky locks the mouse instead. Drags keep looking around as before.
  canvas.onpointerup=e=>{
    if(locked && e.pointerType==='mouse') return;
    if(e.pointerType!=='mouse' || e.button!==0 || !lockable() || !hasMouse() || blocked()) return baseUp.call(canvas,e);
    const p=pointers.get(e.pointerId);
    const tap=!!p && p.tap && Math.max(p.max,Math.hypot(e.clientX-p.sx,e.clientY-p.sy))<=p.slop;
    if(!tap || !cameraInput() || !projection) return baseUp.call(canvas,e);
    const hit=pickScene(e);
    if(hit && hit.type!=='floor') return baseUp.call(canvas,e);
    if(!lock()) return baseUp.call(canvas,e);
    liftPointer(e);
    releaseCapture(e.pointerId);
  };

  addEventListener('blur',unlock);
  addEventListener('pagehide',unlock);
  document.addEventListener('visibilitychange',()=>{ if(document.hidden) unlock(); });

  // A cabinet game borrows the native lock: its own id, not subject to blocked().
  let game=null;
  const native=message=>{ try { window.houseDesktop.postMessage(message); return true; } catch { return false; } };
  window.houseGamePointer=Object.freeze({
    native:()=>!!nativeLock(),
    acquire(onEvent) {
      if(!nativeLock()) return false;
      unlock();
      const id=++lockId;
      game={id,send:onEvent};
      if(!native({action:'lockPointer',id,game:true})) { game=null; return false; }
      onEvent({type:'state',locked:true});
      return true;
    },
    release() {
      if(!game) return;
      game=null;
      native({action:'unlockPointer'});
    },
  });
  window.housePointerButton=(b,down)=>{ game?.send({type:'button',b,down:!!down}); };
  window.housePointerWheel=d=>{ game?.send({type:'wheel',d}); };
  window.housePointerMove=(dx,dy)=>{ if(game) game.send({type:'move',dx,dy}); else if(mode==='native') look(dx,dy); };
  window.housePointerClick=()=>{ if(mode==='native') centerClick(); };
  // reason: 'escape' (the app's Esc monitor), 'blur' (the window lost focus) or none.
  window.housePointerUnlocked=(id,reason)=>{
    if(game && (id==null || id===game.id)) { const held=game; game=null; held.send({type:'state',locked:false}); }
    else if(mode==='native' && (id==null || id===lockId)) { lockedStateOff(); window.houseImmersion?.lost(reason); }
  };
  window.houseIsPointerLocked=()=>locked || Date.now()-browserExitAt<ESC_GRACE_MS;
  window.houseUnlockPointer=()=>{ browserExitAt=0; unlock(); };
  window.houseLook=Object.freeze({lock,unlock,blocked,surface,locked:()=>locked,native:nativeLock,lockable});

  // One extra line in the view hint, only where a mouse can actually lock.
  if(typeof describeView==='function' && typeof viewHint!=='undefined' && viewHint) {
    const baseDescribe=describeView;
    describeView=function() {
      baseDescribe();
      if(lockable() && hasMouse()) viewHint.textContent+='\n'+LOOK_HINT;
    };
    describeView();
  }
})();
