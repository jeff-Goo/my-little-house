'use strict';
const desk = document.getElementById('desk');
const scenes = ['大厅','回忆馆','日记室','编程室','音乐室','花园','影院','网络房'];
const rooms = ['游戏室','照片厅', ...scenes.slice(1,-2)];
let scene = '大厅';
const colors = ['#a44b32','#327275','#91633f','#704e71','#3a587c','#b36a31','#56713d'];
const panels = rooms.map((name,i) => paint(384,128,(c,w,h) =>
  label(c,w,h,[[name,65,68]],colors[i])));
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
const byChair=()=>scene==='日记室' && Math.hypot(kid.x-chairX,kid.z-chairZ)<2.7;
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
function scenePrompt() {
  buttons.hidden = true;
  near = focus = null;
  const media=typeof mediaRooms!=='undefined' && mediaRooms.engine(scene);
  if(media) { prompt_.textContent=media.prompt(kid); return; }
  const portal=scene==='大厅' && typeof mediaRooms!=='undefined' && mediaRooms.nearbyPortal(kid.x,kid.z);
  if(portal) { prompt_.textContent=portal.name+' · E / Enter 进入'; return; }
  const hifi=typeof houseStereo!=='undefined' && houseStereo.action();
  if(hifi) { prompt_.textContent=hifi.prompt; return; }
  if(scene==='回忆馆') { prompt_.textContent=memoryWall.hint(); return; }
  if(scene==='花园') { prompt_.textContent='花园 · E / Enter 种花或玩露珠花圃 · Esc 回大厅'; return; }
  if(byChair()) { prompt_.textContent='窗边阅读 · E / Enter 读日记'; return; }
  if(scene==='日记室') { prompt_.textContent='日记室 · 点击窗边座椅读日记 · Enter 写日记'; return; }
  if(scene==='编程室') { prompt_.textContent='编程室 · E / Enter 写笔记 · 点击右屏画图'; return; }
  if(scene==='音乐室') { prompt_.textContent='音乐室 · E / Enter 弹琴 · Esc 回大厅'; return; }
  prompt_.textContent = scene==='大厅' ? '中央大厅 · 走近门按 E 或点击门 · H 地图' :
    scene+' · Enter 使用桌面   /   Esc 回大厅';
}
function useScene() {
  const media=typeof mediaRooms!=='undefined' && mediaRooms.engine(scene);
  if(media) return media.use(kid);
  const portal=scene==='大厅' && typeof mediaRooms!=='undefined' && mediaRooms.nearbyPortal(kid.x,kid.z);
  if(portal) return travel(portal.name);
  if(byChair()) return readDiary();
  if(scene==='大厅') houseMap();
  else workstation();
}
async function travel(name, index=-1, photo=-1) {
  if(switching) return; if(typeof houseNet!=='undefined' && !houseNet.canEnterRoom(name)) { houseNet.notifyRoomLocked?.(); return; }
  desk.close();
  clearJump();
  if(typeof mediaRooms!=='undefined' && scene && scene!==name) mediaRooms.leave(scene);
  switching = true;
  clearKeys();
  try {
    await arrange(index,photo<0 ? 0 : Math.floor(photo/PER_PAGE));
    scene = (typeof houseNet!=='undefined' && !houseNet.canEnterRoom(name)) ? '大厅' : (scenes.includes(name) ? name : '');
    Object.assign(kid,{x:name==='照片厅'?WALL+5:0,z:name==='大厅'?15:2,face:Math.PI,moving:false});
    cameraRig.resetHistory();
    cameraRig.setYaw(0);                 // a jump arrives facing the room's front wall
    if(photo>=0) show(photo);
  } catch { alert('无法打开房间'); }
  finally { switching=false; if(typeof window!=='undefined' && window.__mpRelocate) { window.__mpRelocate=false; const cur=typeof currentRoomName==='function'?currentRoomName():(scene||''); if(typeof houseNet!=='undefined' && houseNet.isGuest() && !houseNet.canEnterRoom(cur)) setTimeout(()=>travel('大厅'),0); } }
  savePosition();
}
function sheet(title) {
  clearKeys();
  desk.replaceChildren();
  // A notebook replaces this handler with a discard check. Do not leave a
  // second listener that closes the dialog before that check runs.
  const exit = element('button','关闭 ×',desk);
  exit.onclick=()=>desk.close();
  exit.style.float='right';
  element('h2',title,desk);
  if(!desk.open) desk.showModal();
}
const action = (name,fn) => element('button',name,desk,fn);
function houseMap() {
  if(menuOpen || switching || shown>=0 || playing || (typeof mediaRooms!=='undefined' && mediaRooms.overlayOpen())) return;
  sheet('我的小屋 · '+world.name);
  const here = scene || (kid.x>WALL?'照片厅':'游戏室');
  for(const name of ['大厅',...rooms]) action((name===here?'● ':'')+name,()=>travel(name));
  if(typeof mediaRooms!=='undefined') for(const name of Object.keys(mediaRooms.areas))
    action((name===here?'● ':'')+name,()=>travel(name));
  if(typeof houseTownZones!=='undefined') {
    const zStats = houseTownZones.stats();
    const stamped = new Set(zStats.seals || []);
    element('h3', `晚霞邮镇 · 七大邮区（邮印 ${stamped.size}/7）`, desk);
    const townStops = [
      ['postal-arcade', '燕归邮廊', -26, 25.0, -0.9],
      ['citrus-market', '金橘花市',  26, 25.0,  1.0],
      ['swallow-lock',  '燕尾水闸', -43, 40.5,  0.0],
      ['glass-orchard', '月光暖房',  36, 55.5,  1.2],
      ['firefly-marsh', '萤灯芦洲', -42, 77.0,  0.8],
      ['skyship-yard',  '云帆船坞',  36, 76.5,  0.0],
      ['star-post',     '星辰邮局',   0, 77.5,  0.0],
    ];
    for(const [id, labelTxt, tx, tz, tf] of townStops) {
      action((stamped.has(id) ? '✓ ' : '') + labelTxt, () => {
        desk.close();
        scene = '大厅';
        if(typeof mediaRooms!=='undefined' && mediaRooms.close) mediaRooms.close();
        kid.x = tx; kid.z = tz; kid.level = 0; kid.face = tf;
        kid.y = typeof houseLevels!=='undefined' ? houseLevels.floorY(tx, tz, 0) : -1.2;
        if(typeof cameraRig!=='undefined' && cameraRig.reset) cameraRig.reset();
      });
    }
    if(typeof houseCore!=='undefined' && houseCore.clock && houseCore.clock.setFixedTime) {
      element('h3', '天色时辰预览', desk);
      const setH = h => {
        if(h === null) houseCore.clock.setFixedTime(null);
        else {
          const d = new Date(); d.setHours(Math.floor(h), Math.round((h % 1) * 60), 0, 0);
          houseCore.clock.setFixedTime(d.getTime());
        }
        desk.close();
      };
      action('晨光 10:30', () => setH(10.5));
      action('晚霞 18:24', () => setH(18.4));
      action('星夜 22:30', () => setH(22.5));
      action('真实时间', () => setH(null));
    }
  }
  if(albums.length) {
    element('h3','相册直达',desk);
    albums.forEach((a,i)=>action(a.name,()=>travel('照片厅',i)));
  }
  element('hr','',desk);
  action('切换视角 V',()=>{ toggleView(); desk.close(); });
  action('互动 Enter',()=>{ desk.close(); if(scene) setTimeout(useScene,0); else if(near?.game) open(near); else galleryEnter(); });
  action('换装与地毯',decorate);
  element('p','空格跳跃 · 拖动画面 360° 环绕与抬头低头 · Q / Z 俯仰 · X 回中 · 滚轮或双指缩放 · M 存档和备份',desk);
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
const pianoLetters='AWSEDFTGYHUJK';
const whiteNotes=[0,2,4,5,7,9,11,12];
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
  let white=0;
  for(let n=0;n<13;n++) {
    const down=heldNotes.has(n)||pianoStudio.lit.has(n);
    if(whiteNotes.includes(n))
      box((white++-3.5)*.416,down?1.22:1.28,-3.11,.397,.12,.8,down?gold:'#fff9e6');
    else box((white-4)*.416,down?1.34:1.4,-3.25,.21,.14,.48,down?gold:'#171421');
  }
}
let synth;
function piano() {
  desk.classList.add('instrument');
  const board=element('div','',desk);
  board.className='keyboard';
  const buttons=[];
  const sources=new Map();
  function press(id,n) {
    if(sources.has(id)) return;
    sources.set(id,n);
    if(heldNotes.has(n)) return;
    buttons[n].classList.add('down');
    synth ||= new AudioContext();
    synth.resume();
    heldNotes.set(n,pianoStudio.strike(synth,n));
    studio.down(n);
    if (typeof companion !== 'undefined') companion.onNote();
  }
  function release(id) {
    const n=sources.get(id);
    if(!sources.delete(id) || [...sources.values()].includes(n)) return;
    buttons[n].classList.remove('down');
    const damper=heldNotes.get(n);
    heldNotes.delete(n);
    studio.up(n);
    if(damper) damper.gain.setTargetAtTime(0,synth.currentTime,.055);
  }
  let white=0;
  [...pianoLetters].forEach((letter,n)=>{
    const natural=whiteNotes.includes(n);
    const label=natural?['Do','Re','Mi','Fa','Sol','La','Si','Do↑'][white]:'♯';
    const b=element('button',label,board);
    buttons.push(b);
    b.dataset.pitch=n;
    b.setAttribute('aria-label',['Do','Do 升','Re','Re 升','Mi','Fa','Fa 升','Sol','Sol 升','La','La 升','Si','高音 Do'][n]+' · '+letter);
    b.style.left=(natural?white++:white-.32)*12.5+'%';
    if(!natural) b.className='sharp';
    element('small',letter,b);
    b.onpointerdown=e=>{
      if(e.button!==0) return;
      b.setPointerCapture(e.pointerId);
      press(e.pointerId,n);
    };
    b.onpointermove=e=>{
      if(!b.hasPointerCapture(e.pointerId)) return;
      const key=document.elementFromPoint(e.clientX,e.clientY)?.closest('button');
      const pitch=key && board.contains(key)?Number(key.dataset.pitch):undefined;
      if(pitch===sources.get(e.pointerId)) return;
      release(e.pointerId);
      if(pitch!==undefined) press(e.pointerId,pitch);
    };
    b.onlostpointercapture=b.onpointercancel=b.onpointerup=e=>release(e.pointerId);
    b.onclick=e=>{
      if(e.detail) return;
      const id=Symbol();
      press(id,n);
      setTimeout(()=>release(id),220);
    };
  });
  const studio=pianoStudio.mount(board,buttons);
  const events=new AbortController();
  const listen=(name,fn)=>window.addEventListener(name,fn,{signal:events.signal});
  // A modifier shortcut can consume the letter's keyup. Release keyboard
  // sources only. A pointer may still be holding the same note.
  const releaseKeyboard=()=>[...sources.keys()].filter(k=>typeof k==='string').forEach(release);
  listen('keydown',e=>{
    if(e.key==='Meta'||e.key==='Control'||e.key==='Alt') return releaseKeyboard();
    if(!desk.open || e.ctrlKey || e.metaKey || e.altKey || !e.code.startsWith('Key')) return;
    const n=pianoLetters.indexOf(e.code.slice(3));
    if(n>=0 && !e.repeat) {
      release(e.code);
      press(e.code,n);
    }
  });
  listen('keyup',e=>e.key==='Meta'?releaseKeyboard():release(e.code));
  const reset=()=>{ studio.stop(); [...sources.keys()].forEach(release); };
  listen('blur',reset);
  document.addEventListener('visibilitychange',()=>{if(document.hidden) reset();},{signal:events.signal});
  desk.addEventListener('close',()=>{
    events.abort();
    reset();
    desk.classList.remove('instrument');
  },{once:true});
  if(!albums.some(a=>a.music)) return;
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
function workstation() {
  if(scene==='回忆馆') return timeline();
  sheet(scene);
  if(scene==='音乐室') piano();
  else if(scene==='花园') houseMagic.open();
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
  else if(type==='portal') travel(target);
  else if(type==='media') mediaRooms.engine(scene)?.open(target);
  else if(type==='tuanzi') companion.poke();
  else if(type==='lanternStand') houseLanterns.openDesk();
  else if(type==='lantern') houseLanterns.openRead(target);
  else if(type==='stereo') houseStereo.openDesk();
  else if(type==='stereoScreen') houseStereo.openMusicScreen();
  else if(type==='machine') {
    if(target.game) open(target);
    else destination={x:target.x,y:0,z:target.z+1.6};
  } else if(type==='exhibit') { clearKeys(); focus=target; galleryEnter(); }
  else if(type==='frame') memoryWall.click(point);
  else if(type==='screen') plotter.open();
  else if(type==='seat') readDiary();
  else if(type==='desk') workstation();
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
const cameraInput=()=>!menuOpen && !switching && shown<0 && !playing && !desk.open && !(typeof mediaRooms!=='undefined' && mediaRooms.overlayOpen()) && !(typeof houseStereo!=='undefined' && houseStereo.isOpen?.());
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
    if(switching) window.__mpRelocate = true;
    else travel('大厅');
  }
});
requestAnimationFrame(loop);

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
  const LOOK_HINT='点击画面锁鼠标转视角 · Esc 显示鼠标 · V 切换第一人称';
  const dot=document.getElementById('lookDot');
  const nativeLock=()=>!!(window.houseDesktop && window.houseDesktop.native && window.houseDesktop.pointerLock
    && typeof window.houseDesktop.postMessage==='function');
  const browserLock=()=>typeof canvas.requestPointerLock==='function' && typeof document.exitPointerLock==='function';
  const lockable=()=>nativeLock() || browserLock();
  const hasMouse=()=>!window.matchMedia || window.matchMedia('(any-pointer: fine)').matches;
  const IDLE_MS=20000;
  let locked=false, mode='', lockId=0, browserExitAt=0, selfExit=false, watching=false, lastMove=0;

  // The green aim dot fades after 20 s without mouse movement and wakes at once on the next move.
  function wake() { lastMove=performance.now(); if(dot) dot.classList.remove('idle'); }
  function show() {
    if(document.body) document.body.classList.toggle('mouse-locked', locked);
    if(dot) { dot.hidden=!locked; if(!locked) dot.classList.remove('idle'); }
  }
  function lockedStateOff() { locked=false; mode=''; show(); }

  // Only what really needs the cursor ends mouse-look: the menu, the desk, a game, the photo
  // viewer, a cinema / web-room overlay or docked screen, the multiplayer panels, a focused
  // text field, fullscreen and a hidden tab. Walking through a door, travel() and the gallery's
  // page turns (switching) keep an existing lock; they only pause looking and clicking.
  const cursorNeeded=()=>menuOpen || shown>=0 || playing || desk.open ||
    (typeof mediaRooms!=='undefined' && mediaRooms.overlayOpen());
  function mpBlocking() {
    const panel=document.getElementById('mpPanel'), knock=document.getElementById('mpKnock');
    return !!(panel && !panel.hidden || knock && !knock.hidden);
  }
  function editable() {
    const a=document.activeElement;
    return !!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a && a.isContentEditable);
  }
  function blocked() {
    return cursorNeeded() || mpBlocking() || editable() || !!document.fullscreenElement || document.hidden;
  }
  // Looking and center clicks wait while a room is switching; the lock itself stays.
  const lookPaused=()=>switching || !cameraInput();
  function watch() {
    if(!locked) { watching=false; return; }
    if(blocked()) { watching=false; unlock(); return; }
    if(dot && !dot.classList.contains('idle') && performance.now()-lastMove>=IDLE_MS) dot.classList.add('idle');
    requestAnimationFrame(watch);
  }
  function startWatch() { if(!watching) { watching=true; requestAnimationFrame(watch); } }

  function lock() {
    if(locked || blocked() || !hasMouse()) return false;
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
      if(mode==='browser' && !selfExit) browserExitAt=Date.now();
      selfExit=false;
      if(mode==='browser') lockedStateOff();
    }
  });
  document.addEventListener('pointerlockerror',()=>{ if(mode!=='native') lockedStateOff(); });
  document.addEventListener('fullscreenchange',()=>{ if(document.fullscreenElement) unlock(); });

  function look(dx,dy) {
    if(!locked) return;
    dx=Number(dx); dy=Number(dy);
    if(!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    if(dx || dy) wake();
    if(lookPaused()) return;
    dx=clamp(dx,-MAX_STEP_PX,MAX_STEP_PX); dy=clamp(dy,-MAX_STEP_PX,MAX_STEP_PX);
    // Mouse right = turn right, mouse up = look up (same sense as a drag).
    if(firstPerson) kid.face-=dx*LOOK_PER_PX;
    else cameraRig.turn(-dx*LOOK_PER_PX);
    cameraRig.lookUp(-dy*LOOK_PER_PX,firstPerson);
  }
  document.addEventListener('mousemove',e=>{
    if(mode==='browser' && document.pointerLockElement===canvas) look(e.movementX||0,e.movementY||0);
  });

  function centerClick() {
    if(!locked || lookPaused() || !projection) return;
    clickWorld({clientX:canvas.clientWidth/2,clientY:canvas.clientHeight/2});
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

  window.housePointerMove=(dx,dy)=>{ if(mode==='native') look(dx,dy); };
  window.housePointerClick=()=>{ if(mode==='native') centerClick(); };
  window.housePointerUnlocked=id=>{ if(mode==='native' && (id==null || id===lockId)) lockedStateOff(); };
  window.houseIsPointerLocked=()=>locked || Date.now()-browserExitAt<ESC_GRACE_MS;
  window.houseUnlockPointer=()=>{ browserExitAt=0; unlock(); };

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
