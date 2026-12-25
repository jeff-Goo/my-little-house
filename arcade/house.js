'use strict';
// The hall is the world origin. Local coordinates keep old saves and furniture intact.
// A multi-wing manor with its rooms scattered round a two-storey rotunda:
//   1F (y 0)    游戏室 (west wing end), 网络房 (east wing end, annex), 影院 (west,
//               annex, through the 暗光廊道), 照片厅 (east), 花园 (north), and the
//               automatic glass door to the storybook town (south)
//   2F (y 5.4)  音乐室 (NW), 日记室 (NE), 回忆馆 (west), 编程室 (east)
// plus six reserved rooms: a shut door each, for later.
// Each wing keeps its own room-local coordinates with y = 0 at its floor; wing.y lifts
// it into the world. In the hall kid.y / kid.level follow houseLevels (house-levels.js).
const hall = {name:'大厅',x:0,z:0};
const Y2 = typeof houseLevels!=='undefined' ? houseLevels.Y2 : 5.4;
// name, the way its door faces into the room, door anchor (dx, dz), floor, room origin.
const wings = [
  ['音乐室','W',-15,-21,Y2,-27,-21],['日记室','E',15,-21,Y2,27,-21],
  ['游戏室','W',-18,-3.5,0,-18-WALL,-3.5],['网络房','E',18,-3.5,0,30,-3.5],
  ['影院','W',-10,9,0,-22,9],['照片厅','E',10,9,0,10-WALL,9],
  ['回忆馆','W',-10,9,Y2,-22,9],['编程室','E',10,9,Y2,22,9],['花园','N',0,-23,0,0,-29],
  ['茶道花室','N',-14,-8,0,-14,-11,true],['手作工坊','N',14,-8,0,14,-11,true],
  ['温泉庭院','W',-7,-21,0,-11,-19,true],['私家书房','E',7,-21,0,11,-19,true],
  ['星空阁楼','W',-10,-3.5,Y2,-13.85,-3.5,true],['云端画室','S',11,-19,Y2,11,-15.5,true]
].map(([name,dir,dx,dz,y,x,z,reserved=false])=>{
  const side = dir==='W' ? -1 : dir==='E' ? 1 : 0;
  // 影院 and 网络房 are annexes: their rooms are mediaRooms', and their doors only
  // open for someone who may enter. angle is every door's travel: 0 shut .. PI/2 open.
  const annex = name==='影院' || name==='网络房';
  return {name,dir,dx,dz,side,row:dz,x,y,z,reserved,angle:0,open:false,annex,swing:annex?-1:1,idle:0,hold:0,manual:null,reversals:0};
});
const levels = () => typeof houseLevels!=='undefined' ? houseLevels : null;
const wingY = r => r && r.y || 0;
const wingLevel = r => wingY(r)>0 ? 1 : 0;
// The floor the kid stands on: the hall's level, or the wing's own floor.
function kidLevel(a=currentArea()) {
  if(typeof inRoom==='function' && inRoom()) return 0;
  return a===hall ? (kid.level===1 ? 1 : 0) : wingLevel(a);
}
const canEnter = name => typeof houseNet==='undefined' || houseNet.canEnterRoom(name);
function currentArea(x=kid.x) {
  const name=scene || (x>WALL?'照片厅':'游戏室');
  return name===hall.name ? hall : wings.find(r=>r.name===name) || mediaArea(name);
}
const mediaArea = name => typeof mediaRooms!=='undefined' ? mediaRooms.areas[name] : undefined;
// u runs across a doorway, v points into the room.
function doorway(r,x,z) {
  if(r.side) return [z-r.dz,r.side*(x-r.dx)];
  return [x-r.dx,r.dir==='S' ? z-r.dz : r.dz-z];
}
// The inverse: the world (x, z) of a doorway's (u, v).
function doorPoint(r,u,v) {
  if(r.side) return [r.dx+r.side*v,r.dz+u];
  return [r.dx+u,r.dz+(r.dir==='S' ? v : -v)];
}
function leafDistance(u,v,a) {
  const c=Math.cos(a),s=Math.sin(a);
  const t=clamp((u+1.6)*c+v*s,0,3.2);
  return Math.hypot(u+1.6-t*c,v-t*s);
}
// Swinging-door distance: the sliding doors no longer use it; kept for outside callers.
const leafDist = (r,u,v,a) => leafDistance(u,v*(r.swing||1),a);
// Every door is two leaves that slide apart into the walls: how far each has gone,
// and the half-width a body fits through.
const DOOR_MAX_SLIDE=1.52;
const doorEase = t => t*t*(3-2*t);
const doorSlide = r => doorEase(clamp(r.angle/(Math.PI/2),0,1))*DOOR_MAX_SLIDE;
const doorPassHalf = r => Math.max(0,Math.min(1.15,doorSlide(r)-.37));
function pointAtDoor(r) {
  const area=currentArea();
  return doorway(r,kid.x+area.x,kid.z+area.z);
}
// Doors the kid can reach: the ones on the kid's floor (from the hall), or the
// door of the wing the kid stands in.
function reachableDoor(r,a=currentArea()) {
  return a===hall ? wingLevel(r)===kidLevel(a) : r===a || !a.annex && !r.reserved && wingLevel(r)===kidLevel(a) && !r.annex;
}
function nearbyDoor() {
  if(inRoom()) return;
  const a=currentArea();
  if(mediaArea(a.name) && !a.side) return;
  return wings.find(r=>{
    if(!reachableDoor(r,a)) return false;
    const [u,v]=pointAtDoor(r);
    return Math.abs(u)<2 && Math.abs(v)<=1.8;
  });
}
// Reserved rooms: the door stays shut; it chimes and says what is coming.
const reservedPreview={
  茶道花室:'一席茶、一瓶花，慢下来的午后。',手作工坊:'木屑、毛线和还没做完的小东西。',
  温泉庭院:'热气、石头和一池安静的水。',私家书房:'一盏台灯，一整面墙的书。',
  星空阁楼:'躺着数星星的小阁楼。',云端画室:'朝着天空支起的画架。',
};
const reservedText = r => r.name+' · 敬请期待 · '+(reservedPreview[r.name]||'预留房间');
// Without a tap or key press the chime only sounds if audio is already running.
function chimeReserved(gesture) {
  try {
    if(typeof pianoStudio==='undefined' || typeof synth==='undefined') return;
    if(gesture) { synth ||= new AudioContext(); synth.resume(); }
    if(!synth || !gesture && synth.state!=='running') return;
    [4,7,12].forEach((n,i)=>pianoStudio.strike(synth,n,synth.currentTime+i*.14,.35));
  } catch {}
}
let chimedDoor=null;
function toggleDoor(r) {
  destination=null;
  if(r.reserved) { chimeReserved(true); prompt_.textContent=reservedText(r); return; }
  // 网络房 needs permission: a guest without it never opens (or peeks through) its door.
  if(!r.open && r.annex && !canEnter(r.name)) { if(typeof houseNet!=='undefined') houseNet.notifyRoomLocked?.(); return; }
  r.open=!r.open;
  r.manual=r.open ? 'open' : 'closed';
  r.hold=0;
  r.idle=0;
}
function resetDoors() {
  for(const r of wings) {r.open=false;r.angle=0;r.idle=0;r.hold=0;r.manual=null;r.reversals=0;}
  if(typeof cinemaFoyer!=='undefined') cinemaFoyer.reset?.(0);
}
// Everyone near a point, in world metres: the kid and every visible peer
// (houseAvatars), with the floor each stands on.
function avatarsWorld() {
  const out=[];
  if(!(typeof inRoom==='function' && inRoom())) {
    const a=currentArea();
    out.push({x:kid.x+a.x,z:kid.z+a.z,level:kidLevel(a),room:a.name,self:true});
  }
  const peers=typeof houseAvatars!=='undefined' && houseAvatars.peersIn;
  if(peers) for(const name of [hall.name,...wings.map(r=>r.name)]) {
    const a=name===hall.name ? hall : wings.find(r=>r.name===name);
    for(const p of houseAvatars.peersIn(name)) out.push({x:p.x+a.x,z:p.z+a.z,level:a===hall?(p.lv===1?1:0):wingLevel(a),room:name});
  }
  return out;
}
// Automatic doors: they open for anyone in the sense zone, shut DOOR_HOLD_S after
// the last one leaves, and never close on anyone in the safety zone. E / Enter or a
// click overrides that (r.manual) until everybody has left the doorway.
const DOOR_OPEN_S=.45, DOOR_HOLD_S=.9, DOOR_SENSE_U=2.2, DOOR_SENSE_V=2.8, DOOR_SAFE_U=1.9, DOOR_SAFE_V=.9;
function updateDoors(dt) {
  syncLevel();
  const people=avatarsWorld();
  if(typeof houseEntry!=='undefined')
    houseEntry.update(dt,people.filter(p=>p.room===hall.name && p.level===0));
  for(const r of wings) {
    if(r.reserved) continue;
    const spots=people.filter(p=>p.level===wingLevel(r) && (p.room===hall.name || p.room===r.name))
      .map(p=>doorway(r,p.x,p.z));
    const within=(du,dv)=>spots.some(([u,v])=>Math.abs(u)<du && Math.abs(v)<dv);
    const safety=within(DOOR_SAFE_U,DOOR_SAFE_V), sensed=within(DOOR_SENSE_U,DOOR_SENSE_V);
    if(r.annex && !canEnter(r.name)) { r.open=false; r.manual=null; r.hold=0; }
    else {
      if(!sensed && !safety) r.manual=null;
      if(r.manual==='closed') {
        r.open=false;
        // Shut by hand with someone between the leaves: let them out.
        if(within(1.55,.45)) { r.manual=null; r.open=true; r.hold=0; r.reversals++; }
      } else if(r.manual==='open') { r.open=true; r.hold=0; }
      else {
        if(!r.open && r.angle>0 && safety) r.reversals++;
        if(sensed || safety) { r.open=true; r.hold=0; }
        else if(r.open) { r.hold+=dt; if(r.hold>=DOOR_HOLD_S) { r.open=false; r.hold=0; } }
      }
    }
    r.angle=clamp(r.angle+(r.open?1:-1)*dt*(Math.PI/2)/DOOR_OPEN_S,0,Math.PI/2);
    // Walking up to 照片厅 or 回忆馆 starts loading albums during the 0.45 s door slide so entry feels instant.
    if((r.name==='照片厅' || r.name==='回忆馆') && (r.open || r.angle>.03) &&
       typeof ensureGalleryLoaded==='function' && !window.houseGalleryRemote?.()) {
      ensureGalleryLoaded();
    }
  }
  updateCurtains(dt,people);
  const r=nearbyDoor();
  if(r) prompt_.textContent=r.reserved ? reservedText(r) : (r.name==='日记室'?'书房':r.name)+' · 自动门 · E / Enter '+(r.open?'关门':'开门')+' · WASD 行走';
  if(r?.reserved && chimedDoor!==r) chimeReserved(false);
  chimedDoor=r?.reserved ? r : null;
}
// 影院's velvet curtains follow everyone inside, and anyone at its open door.
function updateCurtains(dt,people) {
  if(typeof cinemaFoyer==='undefined' || !cinemaFoyer.update) return;
  const cin=wings.find(r=>r.name==='影院');
  cinemaFoyer.update(dt,people.filter(p=>p.room===cin.name ||
    p.room===hall.name && p.level===0 && cin.angle>.2 && Math.hypot(p.x-cin.dx,p.z-cin.dz)<2.5)
    .map(p=>({x:p.x-cin.x,z:p.z-cin.z})));
}
// Keep kid.y / kid.level true to the floor after any teleport (travel, restore,
// relocation, album jumps). A normal stride already keeps them (walkHouse).
function syncLevel() {
  const a=currentArea(), L=levels();
  if(typeof inRoom==='function' && inRoom()) { kid.y=0; kid.level=0; return; }
  if(a!==hall) { kid.y=wingY(a); kid.level=wingLevel(a); return; }
  if(!L) { kid.y=0; kid.level=0; return; }
  const lv=kid.level===1 ? 1 : 0;
  const inDoor=wings.some(r=>!r.reserved && wingLevel(r)===lv && (()=>{ const [u,v]=doorway(r,kid.x,kid.z); return Math.abs(u)<1.1 && Math.abs(v)<=.6; })());
  const y=L.floorY(kid.x,kid.z,lv);
  if(!Number.isFinite(kid.y) || !inDoor && !L.walkable(kid.x,kid.z,lv) || Math.abs(y-kid.y)>L.MAX_STEP) {
    const settled=L.settle({x:kid.x,z:kid.z,level:lv});
    kid.level=settled.level; kid.y=settled.y;
  }
}
function interior(area,x,z) {
  const villa=typeof houseIndoorVilla!=='undefined' ? houseIndoorVilla : null;
  if(area===hall) return z<=20.45 && (typeof houseLevels!=='undefined' ? houseLevels.walkable(x,z,0)
    : Math.abs(x)<=6.05 && z>=-22.45) && !villa?.blocksHall(x,z,0) &&
    !(typeof houseChristmas!=='undefined' && houseChristmas.hallBlocks(x,z)) &&
    !(typeof houseWizardry!=='undefined' && houseWizardry.hallBlocks(x,z));
  if(villa && (area.name==='音乐室' || area.name==='编程室' || area.name==='日记室'))
    return Math.abs(x)<=11.45 && z>=-5.45 && z<=5.45 && !villa.blocksRoom(area.name,x,z);
  if(villa && area.name==='回忆馆')
    return Math.abs(x)<=11.45 && z>=-4 && z<=5.45 && !villa.blocksRoom(area.name,x,z);
  // The garden tea table (magic.js).
  if(area.name==='花园' && Math.hypot(x-8.2,z-2.6)<1.05) return false;
  if(area.name==='日记室' && inReadingCorner(x,z)) return false;
  if(area.name==='游戏室') return x>=-WALL+.6 && x<=WALL-.55 &&
    z>=BACK+.8 && z<=5.4 && !machineBlocks(x,z) &&
    !(typeof gameRoomDecor!=='undefined' && gameRoomDecor.blocks(x,z));
  if(area.name==='照片厅') return x>=WALL+.55 && x<=galleryEnd()-.5 &&
    z>=GZ+.8 && z<=-GZ-.6 && !(Math.abs(x-EASEL.x)<.9 && Math.abs(z-EASEL.z)<.6) &&
    !(typeof hallBlocked==='function' && hallBlocked(x,z));
  if(area.annex || typeof mediaArea==='function' && mediaArea(area.name))
    return typeof mediaRooms!=='undefined' && !!mediaRooms.walkable(area.name,x,z);
  return Math.abs(x)<=11.45 && z>=-4 && z<=5.45 && !(Math.abs(x)<2.1 && z< -1.6);
}
function walkHouse(dx,dz) {
  const old=currentArea(), L=levels();
  const lv=kidLevel(old);
  if(mediaArea(old.name) && !old.side) {
    const x=kid.x+dx,z=kid.z+dz;
    if(mediaRooms.walkable(old.name,x,z)) Object.assign(kid,{x,z});
    return;
  }
  const x=kid.x+old.x+dx,z=kid.z+old.z+dz;
  let area=old, passage=false, step=null;
  for(const r of wings) {
    // A reserved door is just wall: the hall's own outline keeps the kid out.
    if(r.reserved) continue;
    if(old!==hall && r!==old) continue;
    if(old===hall && wingLevel(r)!==lv) continue;
    const [u,v]=doorway(r,x,z), [,v0]=doorway(r,kid.x+old.x,kid.z+old.z);
    const crossesDoor=v0*v<=0 && Math.abs(v0-v)>0;
    if((Math.abs(v)<.52 || crossesDoor) && Math.abs(u)<1.85) {
      if(r.annex && !canEnter(r.name)) { destination=null; return; }
      const pass=doorPassHalf(r);
      const steppingAway=!crossesDoor && Math.abs(v)>Math.abs(v0)+1e-6;
      if(!steppingAway && (pass<=.05 || Math.abs(u)>=pass)) return;
    }
    if(Math.abs(v)<=.56 && Math.abs(u)<1.07) {
      area=v>0?r:hall;
      passage=true;
    }
  }
  if((old.name==='影院' || area.name==='影院') && typeof cinemaFoyer!=='undefined') {
    const cin=wings.find(r=>r.name==='影院');
    if(cinemaFoyer.blocked?.(kid.x+old.x-cin.x,kid.z+old.z-cin.z,x-cin.x,z-cin.z)) return;
  }
  if(!passage) {
    if(area===hall && L) {
      step=L.step({x:kid.x,z:kid.z,y:kid.y,level:lv},x,z);
      if(!step) return;
      // Villa furniture is solid; a kid already inside a footprint may still leave.
      if(typeof houseIndoorVilla!=='undefined' && houseIndoorVilla.blocksHall(x,z,step.level) &&
        !houseIndoorVilla.blocksHall(kid.x,kid.z,lv)) return;
      if(step.level===0 && typeof houseChristmas!=='undefined' && houseChristmas.hallBlocks(x,z)) return;
      // The wand's stand: solid too, but switching it on around someone never holds them.
      if(step.level===0 && typeof houseWizardry!=='undefined' && houseWizardry.hallBlocks(x,z) &&
        !houseWizardry.hallBlocks(kid.x,kid.z)) return;
    } else if(!interior(area,x-area.x,z-area.z)) return;
  }
  if(area!==old) {
    if(!canEnter(area.name)) { if(typeof houseNet!=='undefined') houseNet.notifyRoomLocked?.(); return; }
    near=focus=null;
    // Walking out of 影院 / 网络房 parks and silences its wall, keeping the page or film (like travel()).
    if(mediaArea(old.name) && typeof mediaRooms!=='undefined') mediaRooms.leave(old.name);
    scene=scenes.includes(area.name)?area.name:'';
    if(typeof companion!=='undefined') companion.enterRoom(area.name, old.name);
    if(destination) {destination.x+=old.x-area.x; destination.z+=old.z-area.z;}
  }
  kid.x=x-area.x;
  kid.z=z-area.z;
  if(area!==hall) { kid.y=wingY(area); kid.level=wingLevel(area); }
  else if(step) { kid.y=step.y; kid.level=step.level; }
  else { kid.level=lv; kid.y=L ? L.floorY(x,z,lv) : 0; }
}
// Legacy saves carry no level: it comes from the room (an upstairs wing is 2F)
// or from the floor that fits the spot (1F first). New saves add lv.
function restorePosition({x,z,face,lv}) {
  const settle=(area,ok,level)=>{
    if(area===hall) { kid.level=ok && level===1 ? 1 : 0; kid.y=levels() ? levels().floorY(x,z,kid.level) : 0; }
    else { kid.level=wingLevel(area); kid.y=wingY(area); }
    if(!ok) { kid.level=wingLevel(area); kid.y=wingY(area); }
    return ok;
  };
  if(![x,z,face].every(Number.isFinite)) return false;
  if(inRoom()) { kid.y=0; kid.level=0; return x>=WALL+.5 && x<=galleryEnd()-.5 && z>=GZ+.8 && z<=5.5 && !(typeof galleryBenchHit==='function' && galleryBenchHit(x,z)); }
  const area=currentArea(x), L=levels();
  if(area.name==='影院' && typeof cinemaFoyer!=='undefined') cinemaFoyer.snapOpenAt?.(x,z);
  if(mediaArea(area.name)) return settle(area,mediaRooms.walkable(area.name,x,z));
  const hint=lv===1 ? 1 : lv===0 ? 0 : undefined;
  const level=area===hall ? (L ? L.infer(x,z,hint) : 0) : wingLevel(area);
  for(const r of wings) {
    if(r.reserved) continue;
    if(area!==hall && area!==r) continue;
    if(area===hall && wingLevel(r)!==(hint ?? 0)) continue;
    const [u,v]=doorway(r,x+area.x,z+area.z);
    if(Math.abs(v)<=.56 && Math.abs(u)<1.1 && (area===hall?v<=0:v>=0)) {
      if(r.annex && !canEnter(r.name)) continue;
      r.open=true;r.angle=Math.PI/2;r.manual=null;r.hold=0;
      return settle(area,true,wingLevel(r));
    }
  }
  if(area===hall && L) return settle(area,level!==null,level);
  return settle(area,interior(area,x,z),0);
}
// ---------------------------------------------------------------- picking
// One ray for every tap: the same camera ray that drew the frame. Each thing that
// can be tapped offers its distance along it; the closest one no wall or prop is
// standing in front of wins. Cut-away walls are not there, only their plinths.

// Where the ray first enters a box, as a fraction of the ray, or null.
function rayEnter(o,d,min,max) {
  let near=0, far=1;
  for(const k of ['x','y','z']) {
    if(!d[k]) { if(o[k]<min[k] || o[k]>max[k]) return null; continue; }
    const a=(min[k]-o[k])/d[k], b=(max[k]-o[k])/d[k];
    near=Math.max(near,Math.min(a,b));
    far=Math.min(far,Math.max(a,b));
    if(far<near) return null;
  }
  return near;
}
// Clickable fittings of each room, area-local: [type, min, max].
const table=(half=1.9,top=1.15)=>['desk',[-half,0,-3.6],[half,top,-2.05]];
// The furnished wings read their hitboxes from the villa layout.
const villaProps=name=>typeof houseIndoorVilla!=='undefined' ? houseIndoorVilla.roomPropsFor(name) : null;
const roomProps={
  音乐室:()=>villaProps('音乐室') || [['desk',[-2,0,-4.55],[2,2.7,-2.65]],['desk',[-.95,0,-2.52],[.95,.72,-1.87]]],
  编程室:()=>villaProps('编程室') || [['screen',[.05,1.1,-3.29],[1.51,2.06,-3.19]],table(),['desk',[-1.55,1,-3.29],[-.05,2.1,-3.19]]],
  日记室:()=>villaProps('日记室') || [['seat',[chairX-1.12,0,chairZ-.85],[chairX+1.12,2,chairZ+.8]],table(),['desk',[-1.05,1,-3.1],[1.05,2.45,-2.85]]],
  花园:()=>[table(1.85,1.4)],
  回忆馆:()=>villaProps('回忆馆') || [table()],
};
// The floor mat shown in front of a doorway whose wall is cut away, on the kid's
// side of the door. World space.
const MAT=1.8;
function matSpot(r,a) {
  const [x,z]=doorPoint(r,0,a===r ? 1.1 : -1.1);
  return {x,z,y:wingY(r)};
}
const matShown = r => !firstPerson && !!cutaway()?.hiddenGroups.has(doorGroup(r));

function pickScene(e) {
  const inverse=new DOMMatrix(projection).inverse();
  const x=2*e.clientX/canvas.clientWidth-1, y=1-2*e.clientY/canvas.clientHeight;
  const a=currentArea(), album=inRoom(), ay=album ? 0 : wingY(a);
  // World space: the area's floor height lifts the ray like its x / z.
  function rayPoint(z) {
    const p=inverse.transformPoint({x,y,z,w:1});
    return {x:p.x/p.w+a.x,y:p.y/p.w+ay,z:p.z/p.w+a.z};
  }
  const from=rayPoint(-1), to=rayPoint(1);
  const dir={x:to.x-from.x,y:to.y-from.y,z:to.z-from.z};
  const at=t=>({x:from.x+dir.x*t,y:from.y+dir.y*t,z:from.z+dir.z*t});
  const hidden=group=>!!cutaway()?.hiddenGroups.has(group);
  const found=[];
  const offer=(type,id,t,more)=>{ if(t!==null && t>0 && t<1) found.push({type,id,t,...more}); };
  // A box in the current area's own coordinates.
  const local=(type,id,min,max,more)=>offer(type,id,rayEnter(from,dir,
    {x:min[0]+a.x,y:min[1]+ay,z:min[2]+a.z},{x:max[0]+a.x,y:max[1]+ay,z:max[2]+a.z}),more);
  // A flat rectangle: the plane axis=value, checked against the other two ranges.
  const plane=(axis,value,inside)=>{
    const t=(value-from[axis])/dir[axis];
    return t>0 && t<1 && inside(at(t)) ? t : null;
  };

  if(!album) for(const r of wings) {
    if(a!==hall && a!==r) continue;
    if(a===hall && wingLevel(r)!==kidLevel(a)) continue;
    const ry=wingY(r), slide=doorSlide(r);
    const more={target:r,door:areaIds[r.name]};
    const offerDoor=t=>offer('door',r.name,t,more);
    // The leaves slide in the door plane v = 0.
    const [u0,v0]=doorway(r,from.x,from.z), [u1,v1]=doorway(r,to.x,to.z), t=v0/(v0-v1);
    // A cut door is only its stump: clicks above it reach the floor behind.
    const cut=hidden(doorGroup(r));
    if(t>0 && t<1) {
      const uHit=Math.abs(mix(u0,u1,t)), height=mix(from.y,to.y,t)-ry;
      if(uHit>=slide && uHit<=1.6 && height>=0 && height<=(cut?.45:3.9)) offerDoor(t);
    }
    if(matShown(r)) {
      const m=matSpot(r,a);
      offerDoor(plane('y',.045+ry,h=>Math.abs(h.x-m.x)<=MAT/2 && Math.abs(h.z-m.z)<=MAT/2));
    }
    if(!cut) {
      // The lintel and its name plaques, both faces.
      const [ax,az]=doorPoint(r,-1.84,-.25), [bx,bz]=doorPoint(r,1.84,.25);
      offerDoor(rayEnter(from,dir,
        {x:Math.min(ax,bx),y:4.12+ry,z:Math.min(az,bz)},
        {x:Math.max(ax,bx),y:5+ry,z:Math.max(az,bz)}));
    }
  }

  if(typeof mediaRooms!=='undefined' && !album) {
    const ray={origin:{x:from.x-a.x,y:from.y-ay,z:from.z-a.z},direction:dir};
    const annex=mediaRooms.engine(a.name)?.hit(ray);
    if(annex) offer('media',annex.id,annex.t,{target:annex.id});
    const portal=a===hall && mediaRooms.hitPortal(ray);
    if(portal) offer('portal',portal.id,portal.t,{target:portal.id});
  }

  const cat=!album && !mediaArea(a.name) && typeof companion!=='undefined' && companion.spot?.();
  if(cat) local('tuanzi','团子',[cat.x-.45,cat.y,cat.z-.45],[cat.x+.45,cat.y+.8,cat.z+.45]);

  // The wish stand under the blossom tree, and every wish in sight (lanterns.js).
  if(a===hall && !album && typeof houseLanterns!=='undefined') {
    const {STAND,GROUND_Y}=houseLanterns;
    local('lanternStand','许愿灯树',[STAND.x-.55,GROUND_Y,STAND.z-.55],[STAND.x+.55,GROUND_Y+2.2,STAND.z+.55]);
    const wish=houseLanterns.pick(e,projection,canvas);
    if(wish) offer('lantern',wish.id,wish.t,{target:wish.item});
  }

  // The Hi-Fi console on the 1F east wall (stereo.js).
  if(a===hall && !album && kidLevel(a)===0 && typeof houseStereo!=='undefined' && houseStereo.BOX)
    local('stereo','大厅音响',houseStereo.BOX.min,houseStereo.BOX.max);

  // The giant overhead music screen (stereo.js): from 1F and 2F, from in front of its tilted plane.
  if(a===hall && !album && typeof houseStereo!=='undefined' && houseStereo.SCREEN_BOX && !hidden('hall-screen')) {
    const eye=from, c=houseStereo.SCREEN_CENTER;
    if((eye.z-c.z)*.99281-(eye.y-c.y)*.11971>0)
      local('stereoScreen','大厅顶部音乐大屏',houseStereo.SCREEN_BOX.min,houseStereo.SCREEN_BOX.max);
  }

  if(!album && a.name==='游戏室' && typeof machines!=='undefined')
    machines.forEach((m,i)=>{
      // The ray moves into cabinet space, so any turn uses the same box; t is unchanged.
      const [x,z]=cabinetGeom.toLocal(m,from.x-a.x,from.z-a.z);
      const [dx,dz]=cabinetGeom.toLocal({x:0,z:0,rot:m.rot},dir.x,dir.z);
      offer('machine',i,rayEnter({x,y:from.y-ay,z},{x:dx,y:dir.y,z:dz},
        {x:-1.1,y:0,z:-.66},{x:1.1,y:3.12,z:.86}),{target:m});
    });

  const inGallery=typeof scene!=='undefined' && !scene && (album || kid.x>WALL);
  if(inGallery && typeof items!=='undefined') items.forEach((it,i)=>{
    if(it.type==='easel')
      local('exhibit',i,[it.x-.75,0,EASEL.z-.1],[it.x+.75,2.25,EASEL.z+.15],{target:it});
    else if(it.type==='lift')
      local('exhibit',i,[it.x-1.1,0,LIFT_Z-1.1],[it.x+1.1,3.55,LIFT_Z+1.1],{target:it});
    else if(it.side==='S') {
      // A south door fills its slot on the south wall; cut away, its nameplate on the floor answers for it.
      if(!hallSideHidden('S')) local('exhibit',i,[it.x-1.65,0,-GZ-.3],[it.x+1.65,4.2,-GZ],{target:it});
      else local('exhibit',i,[it.x-1,0,FLOOR_PLAQUE_Z-.35],[it.x+1,.08,FLOOR_PLAQUE_Z+.35],{target:it});
    }
    else if(!hidden('gallery-north')) {
      // Photos answer only on their frame; doors and the story fill their slot.
      const f=it.type==='photo' ? photoFrame(it) : {y:2.1,width:3.3,height:4.2};
      local('exhibit',i,[it.x-f.width/2,f.y-f.height/2,GZ],[it.x+f.width/2,f.y+f.height/2,GZ+.3],{target:it});
    }
  });

  // Outdoor signpost, cottage game doorways and trophy plinth (town-games.js).
  if(a===hall && !album && kidLevel(a)===0 && typeof houseTownGames!=='undefined')
    houseTownGames.pickBoxes().forEach(([type,min,max,id])=>local(type,id,min,max,{target:id}));

  const room=typeof scene!=='undefined' && !album ? scene : '';
  (roomProps[room]?.()||[]).forEach(([type,min,max],i)=>local(type,i,min,max));
  // Live seats and props (indoor-interactions.js).
  if(!album && typeof houseIndoorInteractions!=='undefined')
    houseIndoorInteractions.pickBoxes(a.name,kidLevel(a)).forEach(([type,min,max,id])=>local(type,id,min,max,{target:id}));
  if(room==='回忆馆' && !hidden('memory-north')) [-8.6,-4.3,0,4.3,8.6].forEach((fx,i)=>
    local('frame',i,[fx-1.94,1.39,-5],[fx+1.94,4.45,-4.65]));

  // Floors: the hall offers every surface a foot can reach (1F, both flights, the
  // 2F balcony ring and bridges, the town steps and lawn), each with its level, so
  // a tap upstairs walks round by the stairs. Other areas: their own floor.
  const L=levels();
  if(a===hall && L && !album) {
    const slope=(k,b,inside,level)=>{
      const den=dir.y-k*dir.z;
      if(Math.abs(den)<1e-9) return;
      const t=(k*from.z+b-from.y)/den;
      if(t>0 && t<1 && inside(at(t))) offer('floor',a.name,t,{level:level(at(t))});
    };
    const flat=(y,inside,level)=>{ const t=plane('y',y,inside); if(t!==null) offer('floor',a.name,t,{level}); };
    const S=L.STAIR, k=-L.Y2/(S.zFoot-S.zTop);
    slope(k,-k*S.zFoot,h=>L.onStair(h.x,h.z),h=>h.y>L.Y2/2 ? 1 : 0);
    flat(0,h=>Math.abs(h.x)<=18 && h.z>=-23 && h.z<=L.RAMP.z0 && !L.onStair(h.x,h.z),0);
    flat(L.Y2,h=>L.walkable(h.x,h.z,1) && !L.onStair(h.x,h.z),1);
    const R=L.RAMP, kr=L.GROUND_Y/(R.z1-R.z0);
    slope(kr,-kr*R.z0,h=>Math.abs(h.x)<=R.half && h.z>R.z0 && h.z<R.z1,()=>0);
    flat(L.GROUND_Y,h=>Math.abs(h.x)<=L.TOWN.half && h.z<=L.TOWN.z1 && (h.z>=R.z1 || h.z>21.42 && Math.abs(h.x)>R.half),0);
  } else offer('floor',a.name,plane('y',ay,()=>true));
  found.sort((p,q)=>p.t-q.t);

  const solids=houseCutaway.solids();
  const blocked=c=>solids.some(b=>{
    if(c.door && b.door===c.door) return false;
    // Flat trim on the floor hides nothing; furniture never stops a walk. The
    // stairs' coarse step proxies and open balustrade proxies never hide floors.
    if(b.max.y<=.05+ay || c.type==='floor' && (b.kind!=='structure' || /^hall-stair/.test(b.group) ||
      (b.proxy && /^hall-(?:balc|bridge|rail)/.test(b.group)))) return false;
    const t=rayEnter(from,dir,b.min,b.max);
    return t!==null && t<c.t-1e-5;
  });
  const hit=found.find(c=>!blocked(c));
  if(!hit) return null;
  const p=at(hit.t);
  const out={type:hit.type,id:hit.id,target:hit.target,
    distance:hit.t*Math.hypot(dir.x,dir.y,dir.z),
    point:{x:p.x-a.x,y:p.y-ay,z:p.z-a.z}};
  if(hit.type==='floor' && hit.level!==undefined) out.point.level=hit.level;
  return out;
}
function clickDoor(e) {
  const hit=pickScene(e);
  if(hit?.type!=='door') return false;
  toggleDoor(hit.target);
  return true;
}

// ---------------------------------------------------------------- cut-away
// Wall groups are named '<area>-<side>' (colliders.js). These helpers fall back
// to plain drawing when room.js is not there (geometry verifier, bare VMs).
const areaIds = {大厅:'hall',游戏室:'game',照片厅:'gallery',回忆馆:'memory',日记室:'diary',编程室:'code',音乐室:'music',花园:'garden',影院:'cinema',网络房:'webroom',
  茶道花室:'tea',手作工坊:'craft',温泉庭院:'spa',私家书房:'study',星空阁楼:'loft',云端画室:'atelier'};
const inGroup = (group,fn) => typeof cutGroup==='function' ? cutGroup(group,fn) : fn();
const drawingAt = (x,z,y=0) => { if(typeof setDrawOrigin==='function') setDrawOrigin(x,z,y); };
const cutaway = () => typeof getCutawayState==='function' ? getCutawayState() : null;
// Ceilings: always through the kid's eyes; from behind only when the cut keeps them.
const roofShown = group => firstPerson || !!cutaway() && !cutaway().hiddenGroups.has(group);

// Which wings are on screen while the kid stands in area a. Only the kid's floor
// shows; an annex shows from the hall only through its open door (and 网络房
// never to someone it is locked for).
function roomShown(r,a) {
  if(r.reserved) return false;
  if(r.annex && r!==a && !(a===hall && r.angle>0 && canEnter(r.name))) return false;
  if(typeof houseColliders!=='undefined' && !houseColliders.areaVisible(areaIds[r.name],areaIds[a.name])) return false;
  if(r!==a && wingLevel(r)!==kidLevel(a)) return false;
  if(firstPerson) return r===a || !!r.angle;
  // The third-person camera looks north. Sibling rooms on the same side sit
  // behind solid walls.
  if(a.side && r.side===a.side && r!==a) return false;
  if(a===hall && !r.angle && r.side && Math.abs(kid.x-r.dx)>5) return false;
  return r===a || Math.abs(kid.z+a.z-r.z)<=29;
}

// Seen from the hall with the eye below the 5 m wall top, a shut wing behind a
// standing wall cannot show. Drawing only: collision and the spring arm keep
// roomShown(), so the cull never feeds back into which walls come down.
function sealedOff(r,a) {
  const cut=cutaway();
  if(firstPerson || a!==hall || r.angle || !cut?.eye) return false;
  // The hall wall stands 1F (to 5 m) + 2F (to 10.8 m): a wing behind both is sealed.
  const top=typeof houseLevels!=='undefined' ? houseLevels.HALL_TOP : 5;
  const upper=r.side ? doorGroup(r).replace(/2$/,'')+'2' : doorGroup(r);
  return cut.eye.y<top && !cut.hiddenGroups.has(doorGroup(r)) && !cut.hiddenGroups.has(upper);
}

// The wings drawHouse() would draw now; warmup.js releases them one per frame.
function visibleWings() {
  const a=currentArea();
  return wings.filter(r=>roomShown(r,a) && !sealedOff(r,a)).map(r=>r.name);
}

// A room's place in the world (the hall is the origin); null for an unknown name.
function roomOrigin(name) {
  if(name===hall.name) return {x:0,y:0,z:0};
  const r=wings.find(r=>r.name===name);
  return r ? {x:r.x,y:wingY(r),z:r.z} : null;
}
// How far a room's sliding door stands open, 0..1. The hall has no door of its own.
function doorOpenFactor(name) {
  if(name===hall.name) return 1;
  const r=wings.find(r=>r.name===name);
  return r ? clamp(r.angle/(Math.PI/2),0,1) : 0;
}
// The rooms whose occupants can be seen from here: the one the kid is in, and what an
// open door connects to it (never through a shut one, never an unrendered one).
function visibleRooms() {
  if(typeof inRoom==='function' && inRoom()) return ['照片厅'];
  const a=currentArea(), inHall=a===hall, out=[a.name];
  if(!inHall) {
    if(!(a.angle>0)) return out;
    out.push(hall.name);
  }
  for(const r of wings) if(r!==a && r.angle>0 && roomShown(r,a) && !sealedOff(r,a)) out.push(r.name);
  return out;
}

// Cut-away and spring arm for each frame (room.js calls apply() before drawing).
const houseCutaway = (() => {
  let cache=null, history=null, last=null;

  // Collision and occlusion see exactly the areas that are drawn.
  function layoutFor(a,album) {
    const shown=new Set(album ? ['gallery'] : mediaArea(a.name) ? (a.angle>0 ? ['hall',areaIds[a.name]] : [areaIds[a.name]])
      : ['hall',...wings.filter(r=>roomShown(r,a)).map(r=>areaIds[r.name])]);
    const exhibits=typeof items!=='undefined' ? items : null;
    const key=[album,[...shown],wings.map(r=>r.angle),
      exhibits && [exhibits.length,typeof place!=='undefined' && place,typeof page!=='undefined' && page]].join('|');
    if(!cache || cache.key!==key || cache.exhibits!==exhibits) {
      const all=houseColliders.buildLayout();
      const closedAnnex=!album && mediaArea(a.name) && !(a.angle>0) ? areaIds[a.name] : null;
      cache={key,exhibits,layout:{areas:all.areas,portals:all.portals,
        boxes:all.boxes.filter(b=>shown.has(b.area) || (closedAnnex && b.door===closedAnnex))}};
    }
    return cache.layout;
  }

  // The hall's arches (B3) stand across the walkway. One with the eye on one side
  // and the kid on the other comes down to its plinths: arches beyond the kid
  // frame the view, never the one the camera looks through.
  function archesBetween(eye,target,album) {
    const plan=!album && !mediaArea(currentArea().name) && houseColliders.hallPlan ? houseColliders.hallPlan() : null;
    return plan ? Object.keys(plan.arches).filter(g=>(eye.z-plan.arches[g])*(target.z-plan.arches[g])<0) : [];
  }

  // One frame's solution. prior = the previous frame's {arm}, or null.
  function solve(cam,dt,prior) {
    const C=houseColliders, album=inRoom(), a=currentArea();
    const area=album ? 'gallery' : areaIds[a.name];
    // The rig works in world space; album rooms are drawn (and framed) locally.
    const shift=album ? a : {x:0,z:0};
    const at=p=>({x:p.x+shift.x,y:p.y,z:p.z+shift.z});
    const ground=album ? 0 : a===hall ? (Number.isFinite(kid.y) ? kid.y : 0) : wingY(a);
    const person={x:kid.x+a.x,y:ground,z:kid.z+a.z,face:kid.face,bob:kid.moving?Math.abs(Math.sin(kid.walk))*.06:0};
    const base={activeArea:area,hiddenGroups:new Set(),nearHidden:false,furnitureOccluded:false,desiredArm:0,effectiveArm:0};
    if(cam.mode!=='third')
      return {cam,history:null,state:{...base,eye:at(cam.eyeWorld),target:null}};
    const layout=layoutFor(a,album);
    const settings={layout,area,dt,aspect:cam.aspect,fov:cam.fov,near:cam.near};
    const target=at(cam.target), wanted=at(cam.eyeWorld);
    // The arm is solved first, against every wall and ceiling: the eye stays in
    // the room with the kid, so no wall ever has to be cut away for it.
    const dir={x:wanted.x-target.x,y:wanted.y-target.y,z:wanted.z-target.z};
    const safe=C.solveSpringArm(target,dir,cam.armLength,new Set(),settings);
    // A villa seat backed by a wall leaves no room behind: look from the seat
    // instead of from inside the back of the kid's head.
    const cramped=Number.isFinite(kid.seated?.preX) && safe<1.6;
    const arm=cramped ? .15 : C.stepSpringArm(prior?.arm,safe,dt,{reducedMotion:cam.reduced});
    const out=cameraRig.withArm(cam,arm);
    const eye=at(out.eyeWorld);
    // Seen from above the house has no roofs: each roof goes once the eye rises past
    // its own room's ceiling (wings: floor + 5 m; the hall: its 10.6 m roof line), so
    // walking the 2F balcony never strips the hall's roof.
    const hiddenGroups=new Set(archesBetween(eye,target,album));
    const floorOf=new Map(layout.areas.map(area=>[area.id,area.y || 0]));
    const roofLine=typeof houseLevels!=='undefined' ? houseLevels.HALL_TOP-.2 : 5;
    for(const b of layout.boxes) if(b.group.endsWith('-ceil')) {
      const line=b.area==='hall' ? roofLine : (floorOf.get(b.area) || 0)+5;
      if(eye.y>=line) hiddenGroups.add(b.group);
    }
    const samples=C.kidSamples(person.x,person.z,person.face,person.bob,person.y);
    const furnitureOccluded=C.checkFurnitureOcclusion(eye,samples,{layout,area,hiddenGroups});
    // Backed tight against a wall, the kid steps out of the picture.
    return {cam:out,history:{arm},state:{...base,hiddenGroups,nearHidden:arm<.7,
      furnitureOccluded,desiredArm:cam.armLength,effectiveArm:arm,eye,target}};
  }

  function apply(cam,dt) {
    if(typeof houseColliders==='undefined') { setCutawayState(null); return cam; }
    // History belongs to one continuous walk in one view of one room.
    const a=currentArea(), x=kid.x+a.x, z=kid.z+a.z;
    const epoch=[cameraRig.historyEpoch,cam.mode,inRoom() ? [place,page].join() : ''].join('|');
    if(!last || last.epoch!==epoch || Math.hypot(x-last.x,z-last.z)>1.5) history=null;
    const solved=solve(cam,dt,history);
    history=solved.history;
    last={epoch,x,z,desired:cam,cam:solved.cam,state:solved.state};
    setCutawayState(solved.state);
    return solved.cam;
  }

  // ---- read-only hooks for browser checks (window.houseDebug)
  function cutawayState() {
    if(!last) return null;
    const s=last.state, point=p=>p && {x:p.x,y:p.y,z:p.z};
    return {activeArea:s.activeArea,hiddenGroups:[...s.hiddenGroups].sort(),
      desiredArm:s.desiredArm,effectiveArm:s.effectiveArm,nearHidden:s.nearHidden,
      furnitureOccluded:s.furnitureOccluded,eye:point(s.eye),target:point(s.target)};
  }

  function checkSize(width,height) {
    if(![width,height].every(n=>Number.isInteger(n) && n>0))
      throw new RangeError('offscreen size must be positive integers: '+width+' x '+height);
  }

  // Draws into a private framebuffer, then puts the screen and frame state back.
  function offscreen(width,height,cam,state,fn) {
    checkSize(width,height);
    const color=gl.createTexture(), depth=gl.createRenderbuffer(), frame=gl.createFramebuffer();
    const before={projection,state:cutaway()};
    try {
      gl.bindTexture(gl.TEXTURE_2D,color);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,width,height,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
      for(const k of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D,k,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
      gl.bindRenderbuffer(gl.RENDERBUFFER,depth);
      gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT16,width,height);
      gl.bindFramebuffer(gl.FRAMEBUFFER,frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,color,0);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,depth);
      const status=gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      if(status!==gl.FRAMEBUFFER_COMPLETE) throw new Error('offscreen framebuffer incomplete: '+status);
      // Untextured draws leave the unit as it is: the target must not stay bound.
      gl.bindTexture(gl.TEXTURE_2D,null);
      gl.viewport(0,0,width,height);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.clearColor(0,0,0,0);
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      setCutawayState(state);
      projection=cam.viewProj;
      gl.uniformMatrix4fv(U.viewProj,false,projection);
      return typeof withoutLights==='function' ? withoutLights(fn) : fn();
    } finally {
      projection=before.projection;
      setCutawayState(before.state);
      if(projection) gl.uniformMatrix4fv(U.viewProj,false,projection);
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      gl.viewport(0,0,canvas.width,canvas.height);
      gl.deleteFramebuffer(frame);
      gl.deleteRenderbuffer(depth);
      gl.deleteTexture(color);
    }
  }

  // Every wall-tagged box of the current frame, as drawn (world space).
  function captureDrawnStructure() {
    if(!last) return [];
    return offscreen(canvas.width,canvas.height,last.cam,last.state,()=>recordStructure(drawScenery));
  }

  // How much of the kid a width x height screen would show from this spot, with
  // the spring arm settled: pixels left after the scenery / pixels of the kid alone.
  function renderKidVisibility(width=160,height=106) {
    checkSize(width,height);
    if(!last) return null;
    const {cam,state}=solve(cameraRig.reframe(last.desired,width/height),0,null);
    const result={visibleRatio:0,headVisibleRatio:0,nearHidden:state.nearHidden,
      furnitureOccluded:state.furnitureOccluded};
    if(cam.mode!=='third' || state.nearHidden) return result;
    return offscreen(width,height,cam,state,()=>{
      const pixels=new Uint8Array(width*height*4);
      const count=(only,scenery)=>{
        gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
        if(scenery) {
          gl.colorMask(false,false,false,false);
          try {
            drawScenery();
            if(!inRoom() && !mediaArea(currentArea().name) && typeof companion!=='undefined') companion.draw();
          } finally { gl.colorMask(true,true,true,true); }
        }
        drawFlat([1,0,1],()=>drawKid(only));
        gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
        let n=0;
        for(let i=0;i<pixels.length;i+=4) if(pixels[i]>200 && pixels[i+1]<60 && pixels[i+2]>200) n++;
        return n;
      };
      for(const [key,only] of [['visibleRatio'],['headVisibleRatio','head']]) {
        const alone=count(only,false);
        result[key]=alone ? count(only,true)/alone : 0;
      }
      return result;
    });
  }

  // What is standing in the frame right now, for picking: walls that are up,
  // plinths of the ones that are down, and furniture.
  function solids() {
    if(typeof houseColliders==='undefined') return [];
    const a=currentArea(), hiddenGroups=cutaway()?.hiddenGroups;
    return layoutFor(a,inRoom()).boxes.filter(b=>b.kind!=='floor' &&
      houseColliders.isVisible(b,hiddenGroups,inRoom()?'gallery':areaIds[a.name]));
  }

  return Object.freeze({apply,cutawayState,captureDrawnStructure,renderKidVisibility,solids});
})();
if(typeof window!=='undefined') Object.defineProperty(window,'houseDebug',{enumerable:true,value:Object.freeze({
  cutawayState:houseCutaway.cutawayState,
  captureDrawnStructure:houseCutaway.captureDrawnStructure,
  renderKidVisibility:houseCutaway.renderKidVisibility,
})});

const IDENTITY = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
const doorGroup = r => 'hall-'+({W:'west',E:'east',N:'north',S:'south'})[r.dir]+(wingY(r)>0 ? '2' : '');
function drawEntrance(r,cut=false) {
  inGroup(doorGroup(r),()=>entrance(r,cut));
}
// No hanging boards reach into the hall: the flush lintel plaques name the doors.
function bladeShown(r) {
  return false;
}
// Name boards of the two annexes (the seven rooms have theirs in home.js).
const annexColors={影院:'#864b43',网络房:'#326364'};
let annexPanels;
function panelOf(r) {
  if(!r.annex && !r.reserved) return panels[rooms.indexOf(r.name)];
  annexPanels ||= new Map();
  if(!annexPanels.has(r.name)) annexPanels.set(r.name,paint(384,128,(c,w,h)=>
    label(c,w,h,[[r.name,65,58],[r.reserved?'敬请期待':r.name==='影院'?'PRIVATE CINEMA':'DIGITAL ATELIER',20,104]],
      r.reserved?'#7a5636':annexColors[r.name])));
  return annexPanels.get(r.name);
}
// Door styles: the seven rooms' warm oak, 影院's oxblood padded leather with brass
// studs, 网络房's teal and walnut.
const DOOR_STYLE={
  影院:{wood:'#3e2418',panel:'#7a2232',inset:'#5a1622',studs:'#e8c27a'},
  网络房:{wood:'#5a3a2a',panel:'#3f8f8a',inset:'#2f6f73',studs:null},
};
// Every box of one door in doorway space: u runs across the doorway, v into the room.
// moves: the leaves and the sensor light; everything else never changes.
function doorParts(r,cut) {
  const s=r.side, style=r.reserved ? {wood:'#6b4128',panel:'#8a5a34',inset:'#a8754a',studs:null} : DOOR_STYLE[r.name];
  const parts=[], frame=false, moves=true;
  const part=(moving,u,y,v,w,h,d,color,glow=0)=>parts.push({moving,u,y,v,w,h,d,color,glow});
  const wood=style ? style.wood : '#865736', brass='#efbb63';
  for(const u of (cut?[-1.72]:[-1.72,1.72])) part(frame,u,1.99,0,.24,4.02,.54,wood);          // 2 cm into the floor
  if(!cut) part(frame,0,4.03,0,3.68,.22,.55,wood);
  if(!cut) part(frame,0,4.56,0,3.68,.88,.36,'#ffe7c4');
  part(frame,0,.015,0,3.2,.03,.56,brass);
  if(!cut) {
    part(frame,0,3.89,0,3.24,.06,.16,brass,.25);
    // Through-lintel motion sensor visible on both faces: red = locked, green = open, amber = ready.
    const led=r.reserved ? '#ffb547' : r.annex && !canEnter(r.name) ? '#ef4444' : r.open || r.angle>.03 ? '#34d399' : '#ffb547';
    part(frame,0,4.03,0,.34,.12,.61,brass,.25);
    part(moves,0,4.03,0,.14,.045,.64,led,1);
  }
  // Two leaves slide into the walls. Whatever passes the jamb (|u| = 1.60) is clipped.
  // Through-leaf relief cuts draw count in half while matching on both hall and room faces.
  const slide=doorSlide(r), visW=Math.max(0,1.6-slide);
  if(visW>.02) for(const s2 of [-1,1]) {
    part(moves,s2*(slide+visW/2),1.9375,0,visW,3.845,.13,wood);   // foot inside the threshold plate
    // A strip of the leaf between two distances from the middle of the doorway.
    const strip=(u0,u1,y,h,d,color)=>{ if(u1-u0>.04) part(moves,s2*(u0+u1)/2,y,0,u1-u0,h,d,color); };
    strip(slide+.1,1.54,1.95,3.55,.165,style ? style.panel : '#d7a674');
    for(const y of [1,2.9]) {
      strip(slide+.18,1.46,y,1.46,.188,style ? style.inset : s?'#ba8052':'#749c8b');
      // Padded leather: a diamond of brass studs that rides with the leaf.
      if(style?.studs) for(const [du,dy] of [[.37,0],[.82,-.5],[.82,.5],[1.27,0]])
        if(slide+du<=1.5) part(moves,s2*(slide+du),y+dy,0,.05,.05,.21,style.studs,.5);
    }
    if(visW>=.18) part(moves,s2*(slide+.132),1.5,0,.035,.85,.235,brass,.6);
  }
  // A frosted amber transom, lit from behind: somebody is getting the room ready.
  if(r.reserved) {
    part(frame,0,3.77,0,2.9,.2,.2,'#f2b45c',.75);
    for(const u of [-.75,0,.75]) part(frame,u,3.77,0,.04,.22,.23,wood);
  }
  // A plaque flush on each face of the lintel: a 1.6 x .38 wooden plate; the name board
  // goes on top (drawPlaques).
  if(!cut) for(const side of [-1,1]) part(frame,0,4.35,-side*.21,1.6,.38,.06,wood);
  return parts;
}
function entrance(r,cut) {
  // Map the same door model onto a wall facing any of the four ways.
  // Frame, leaf, handles and label go down with the wall they sit in.
  const s=r.side, into=r.dir==='E' || r.dir==='S' ? 1 : -1;
  const frame=s ? new Float32Array([0,0,1,0, 0,1,0,0, into,0,0,0, r.dx,wingY(r),r.dz,1])
                : new Float32Array([1,0,0,0, 0,1,0,0, 0,0,into,0, r.dx,wingY(r),r.dz,1]);
  for(const p of doorParts(r,cut)) draw(CUBE,chain(frame,translate(p.u,p.y,p.v),scale(p.w,p.h,p.d)),rgb(p.color),null,p.glow);
  if(!cut) drawPlaques(r,[-1,1]);
}
// The name boards (3:1, so the lettering keeps its shape), just proud of their plates.
// side 1 faces the hall (v < 0), side -1 faces the room.
function drawPlaques(r,sides) {
  const tex=panelOf(r), turn={W:Math.PI/2,E:-Math.PI/2,N:0,S:Math.PI}[r.dir];
  for(const side of sides) {
    const [x,z]=doorPoint(r,0,-side*.255);
    draw(QUAD,chain(translate(x,4.35+wingY(r),z),
      rotY(turn+(side<0?Math.PI:0)),scale(1.08,.36,1)),null,tex,1);
  }
}

// ---------------------------------------------------------------- hall batches
// The hall's still geometry lives in a few vertex buffers. Box by box it took some 750 draw
// calls and thousands of small matrices a frame. A cut-away wall, a structure log or a bare
// VM still gets every box on its own.
const batching = () => typeof createStaticBatch==='function' && typeof drawBatch==='function' &&
  typeof structureLog!=='undefined' && !structureLog && typeof silhouetteColor!=='undefined' && !silhouetteColor;
const hallBatch = {};
// Draw a fixed list of boxes from one batch; false when it has to be drawn piece by piece.
function drawStill(key,items) {
  if(!batching()) return false;
  hallBatch[key] ||= createStaticBatch(items());
  if(!hallBatch[key]) return false;
  drawBatch(hallBatch[key]);
  return true;
}
// A door part in hall space.
function placedPart(r,p) {
  const into=r.dir==='E' || r.dir==='S' ? 1 : -1, y=p.y+wingY(r);
  return r.side ? {x:r.dx+into*p.v,y,z:r.dz+p.u,w:p.d,h:p.h,d:p.w,color:p.color,glow:p.glow}
    : {x:r.dx+p.u,y,z:r.dz+into*p.v,w:p.w,h:p.h,d:p.d,color:p.color,glow:p.glow};
}
// All frames are one batch, all shut doors' leaves another (rebuilt when one starts to
// move, a few kept), and a door on the move refills its own small buffer.
const shutLeaves=new Map(), leafBuffers=new Map(), SHUT_KEPT=8;
function drawDoors() {
  const cut=cutaway();
  if(!batching() || typeof createDynamicBatch!=='function' || cut && wings.some(r=>cut.hiddenGroups.has(doorGroup(r)))) {
    for(const r of wings) drawEntrance(r,false);
    return;
  }
  drawStill('frames',()=>wings.flatMap(r=>doorParts(r,false).filter(p=>!p.moving).map(p=>placedPart(r,p))));
  // Shut and amber: the resting look. The key names the doors that are not.
  const ready=r=>!r.open && !(r.angle>0);
  const locked=r=>!r.reserved && r.annex && !canEnter(r.name);
  let key='';
  for(const r of wings) key+=ready(r) ? locked(r) ? 'x' : '-' : 'o';
  let shut=shutLeaves.get(key);
  if(!shut) {
    const items=wings.filter(ready).flatMap(r=>doorParts(r,false).filter(p=>p.moving).map(p=>placedPart(r,p)));
    shut=items.length ? createStaticBatch(items) : null;
    if(shutLeaves.size>=SHUT_KEPT) {
      const [old,batch]=shutLeaves.entries().next().value;
      if(batch) gl.deleteBuffer?.(batch.buf);
      shutLeaves.delete(old);
    }
    shutLeaves.set(key,shut);
  }
  if(shut) drawBatch(shut);
  for(const r of wings) {
    if(!ready(r)) {
      let leaf=leafBuffers.get(r.name);
      if(!leaf) leafBuffers.set(r.name,leaf={batch:createDynamicBatch(),key:''});
      const now=r.angle+'|'+r.open+'|'+locked(r);
      if(leaf.key!==now) { updateDynamicBatch(leaf.batch,doorParts(r,false).filter(p=>p.moving).map(p=>placedPart(r,p))); leaf.key=now; }
      drawBatch(leaf.batch);
    }
    // The board over the room side shows only to someone who can see into the room.
    inGroup(doorGroup(r),()=>drawPlaques(r,r.reserved || ready(r) && currentArea()!==r ? [1] : [1,-1]));
  }
}
// The plan's groups that are never taken down share one batch; the roof and the two
// arches the camera may look through keep their own.
const ALONE=new Set(['hall-ceil','hall-arch1','hall-arch2']);
function drawPlan(plan,open) {
  const cut=cutaway(), groups=Object.entries(plan.byGroup);
  const whole=open && groups.every(([g,parts])=>ALONE.has(g) || !cut?.hiddenGroups.has(g) && !parts.some(p=>p.tint)) &&
    drawStill('plan',()=>groups.filter(([g])=>!ALONE.has(g)).flatMap(([,parts])=>parts.filter(p=>!p.proxy)));
  for(const [group,parts] of groups) {
    if(whole && !ALONE.has(group)) continue;
    if(group==='hall-ceil' && !(open && roofShown(group))) continue;
    // No cut state: the south walls would stand between the camera and the kid.
    if(!open && group.startsWith('hall-south')) continue;
    inGroup(group,()=>drawParts(parts));
  }
}

// ---------------------------------------------------------------- threshold mats
// When a doorway's wall is down its name goes with it, so the floor says it
// instead: a cream mat with a wooden edge. The lettering turns in quarter steps
// to stay the right way up for the camera.
let matTextures;
function matTexture(name) {
  matTextures ||= new Map();
  if(!matTextures.has(name)) matTextures.set(name,paint(256,256,(c,w,h)=>{
    c.fillStyle='#8a5a34'; c.fillRect(0,0,w,h);
    c.fillStyle='#fbf1de'; c.fillRect(14,14,w-28,h-28);
    c.strokeStyle='#d5a171'; c.lineWidth=5; c.strokeRect(27,27,w-54,h-54);
    c.fillStyle='#4a2c17'; c.textAlign='center'; c.textBaseline='middle';
    c.font='bold 64px "Trebuchet MS", "PingFang SC", sans-serif';
    c.fillText(name,w/2,h/2-10,w-64);
    c.fillStyle='#b9824f'; c.font='26px "Trebuchet MS", sans-serif';
    c.fillText('·  ·  ·',w/2,h/2+52);
  }));
  return matTextures.get(name);
}
function drawMats() {
  const a=currentArea(), quarter=Math.PI/2;
  const turn=Math.round(cameraRig.yaw/quarter)*quarter;
  for(const r of wings) {
    if(!matShown(r)) continue;
    const m=matSpot(r,a);
    draw(QUAD,chain(translate(m.x,.045+m.y,m.z),rotY(turn),rotX(-quarter),scale(MAT,MAT,1)),
      null,matTexture(r.name),.85);
  }
}

// ---------------------------------------------------------------- wooden base
// The house sits on a plinth, like a table-top model, so cut walls frame warm
// wood and not the dark. All of it is below the floors (y < -.24), outside every
// wall group and every collider: decoration only.
const baseBoxes=(x0,x1,z0,z1)=>[[.42,-.25,-.4,'#c9925c'],[.28,-.4,-1.02,'#865736'],[.46,-1.02,-1.2,'#5e3b27']]
  .map(([lip,top,bottom,color])=>({x:(x0+x1)/2,y:(top+bottom)/2,z:(z0+z1)/2,w:x1-x0+2*lip,h:top-bottom,d:z1-z0+2*lip,color}));
function drawBase(x0,x1,z0,z1) {
  for(const b of baseBoxes(x0,x1,z0,z1)) box(b.x,b.y,b.z,b.w,b.h,b.d,b.color);
}
// Under an upstairs wing (room-local): warm stone piers and timber posts down to the
// ground, with a lantern-lit arcade between them. Below the floor: no collider.
function drawUndercroft() {
  const G=-Y2-1.2+1.2, top=-1.2;
  box(0,(top+G-1.2)/2,0,24.4,top-G+1.2,.4,'#b98a5e');
  for(const x of [-11.6,-5.8,0,5.8,11.6]) for(const z of [-5.6,5.6]) {
    box(x,(top+G-1.2)/2,z,.7,top-G+1.2,.7,'#d8c2a0');
    box(x,top-.15,z,.9,.3,.9,'#8a5a34');
  }
  box(0,top-.1,-5.6,24.4,.2,.3,'#8a5a34');
  box(0,top-.1,5.6,24.4,.2,.3,'#8a5a34');
  for(const x of [-8.7,-2.9,2.9,8.7]) box(x,top-.6,5.65,.3,.36,.3,'#ffe2a1',1);
}
// Footprint of a wing in its own coordinates.
function footprint(r) {
  if(r.name==='游戏室') return [-WALL,WALL,BACK-.4,6];
  if(r.name==='照片厅') return [WALL,galleryEnd()+.4,GZ-.4,6];
  // An upstairs plinth hangs at the height of the hall's 1F cornice: its lip (.46) must
  // end inside the hall wall, not come out through it.
  const back=wingY(r)>0 ? .66 : 0;
  return [-12+(r.side>0 ? back : 0),12-(r.side<0 ? back : 0),-6,6];
}
// Parts of the hall plan. Turned parts go through draw(); their bounds are the
// plan's axis-aligned boxes. Proxies are colliders only (hall-court.js draws them).
const turnZ=a=>new Float32Array([Math.cos(a),Math.sin(a),0,0, -Math.sin(a),Math.cos(a),0,0, 0,0,1,0, 0,0,0,1]);
const hallBatches = new WeakMap();
function drawParts(parts) {
  const tint=typeof hallCourt!=='undefined' ? hallCourt.tint : null;
  // Visible plan groups share batches. Sliced walls and structure capture
  // still need the individual models.
  if(typeof createStaticBatch==='function' && typeof drawBatch==='function' &&
    typeof structureLog!=='undefined' && !structureLog && !cutaway()?.hiddenGroups.has(parts[0].group)) {
    let batches=hallBatches.get(parts);
    if(!batches) {
      const byTint=new Map();
      for(const p of parts) {
        if(p.proxy) continue;
        const key=p.tint ? p.color : null;
        if(!byTint.has(key)) byTint.set(key,[]);
        byTint.get(key).push(p);
      }
      const built=[...byTint].map(([color,items])=>({color,batch:createStaticBatch(items)}));
      if(built.every(entry=>entry.batch)) {
        batches=built;
        hallBatches.set(parts,batches);
      }
    }
    if(batches) {
      for(const {color,batch} of batches) {
        drawBatch(batch,undefined,0,color && tint ? {override:rgb(tint(color))} : undefined);
      }
      return;
    }
  }
  for(const p of parts) {
    if(p.proxy) continue;
    const color=p.tint && tint ? tint(p.color) : p.color;
    if(!p.rx && !p.ry && !p.rz) box(p.x,p.y,p.z,p.w,p.h,p.d,color,p.glow);
    else draw(CUBE,chain(translate(p.x,p.y,p.z),p.rx ? rotX(p.rx) : p.ry ? rotY(p.ry) : turnZ(p.rz),scale(p.w,p.h,p.d)),rgb(color),null,p.glow);
  }
}
// An annex seen from where the kid stands: its own room, or from the hall
// through the open door (the cinema's vestibule and curtain; the whole web room).
function drawAnnex(r,a) {
  if(r===a) {
    drawBase(-12,12,-6,6);
    drawScene(r.name);
  } else if(r.name==='影院') {
    if(typeof cinemaFoyer!=='undefined') cinemaFoyer.drawFromHall();
  } else drawScene(r.name);
}
// Steam and the turning record; never part of the recorded structure.
function drawIndoorEffects(name) {
  if(typeof houseIndoorInteractions==='undefined' || typeof structureLog!=='undefined' && structureLog) return;
  houseIndoorInteractions.drawEffects(name,box,typeof reducedMotion==='function' && reducedMotion());
}
// Upstairs wings with nothing beneath stand on a stone-and-timber undercroft.
const UNDERCROFT=new Set(['音乐室','日记室']);
function drawHall(xEye,zEye) {
  // Floors, walls, archways, ceilings, the cupola, 2F and the stairs come from
  // the shared plan (colliders.js), so they are drawn exactly where they collide.
  // Without it (bare VM) a plain floor, ceiling and south wall stand in.
  const cut=cutaway(), open=firstPerson || !!cut;
  const plan=typeof houseColliders!=='undefined' && houseColliders.hallPlan ? houseColliders.hallPlan() : null;
  // One-metre oak planks over each rectangle of the ground floor.
  const planks=()=>(plan?.floors[0] || [[-7,7,-23,21]]).flatMap(([x0,x1,z0,z1])=>{
    const row=[];
    for(let x=x0,i=Math.floor(x0);x<x1-1e-6;i++) {
      const w=Math.min(1,x1-x);
      row.push({x:x+w/2,y:-.11,z:(z0+z1)/2,w,h:.22,d:z1-z0,color:i&1?'#dca978':'#d5a171'});
      x+=w;
    }
    return row;
  });
  inGroup('hall-floor',()=>{
    if(!drawStill(plan ? 'floor' : 'plainFloor',planks)) for(const p of planks()) box(p.x,p.y,p.z,p.w,p.h,p.d,p.color);
  });
  if(plan) drawPlan(plan,open);
  else if(open) {
    if(roofShown('hall-ceil')) inGroup('hall-ceil',()=>ceiling(-7,7,-23,21,'#ffeace'));
    inGroup('hall-south',()=>box(0,2.5,21,14,5,.36,'#ffeace'));
  }
  // The automatic glass door and the two-storey south facade (entry-door.js).
  if(open && typeof houseEntry!=='undefined') { houseEntry.draw(); houseEntry.drawFacade(); }
  if(typeof houseIndoorVilla!=='undefined') {
    const hour=typeof houseSky!=='undefined' && houseSky.hourNow ? houseSky.hourNow() : 12;
    houseIndoorVilla.drawHall1F(hour);
    houseIndoorVilla.drawHall2F(hour);
  }
  drawDoors();
  drawMats();
  if(typeof hallCourt!=='undefined') hallCourt.draw(xEye,zEye);
  houseMagic.hall(houseSky.hourNow());
}
function drawHouse() {
  const a=currentArea();
  if(mediaArea(a.name) && !(a.angle>0)) {
    drawingAt(0,0);
    if(typeof setLightView==='function') setLightView(projection);
    drawBase(-12,12,-6,6);
    drawScene(a.name);
    // Keep the closed physical door leaf and frame solid from inside the annex.
    gl.uniformMatrix4fv(U.viewProj,false,mul(projection,translate(-a.x,-wingY(a),-a.z)));
    drawingAt(0,0);
    drawEntrance(a,false);
    gl.uniformMatrix4fv(U.viewProj,false,projection);
    drawingAt(0,0);
    return;
  }
  const base=mul(projection,translate(-a.x,-wingY(a),-a.z));
  if(typeof setLightView==='function') setLightView(base);
  const cut=cutaway();
  gl.uniformMatrix4fv(U.viewProj,false,base);
  drawingAt(0,0);
  const outHour=typeof houseSky!=='undefined' && houseSky.hourNow ? houseSky.hourNow() : 12;
  const hallLit=typeof beginIndoor==='function' && beginIndoor(outHour,'hall');
  try {
    drawHall(kid.x+a.x,kid.z+a.z);
    drawIndoorEffects('大厅');
    // The wooden plinth under every part of the hall; its lip ends where the
    // old one did at the south door.
    const rects=[[-10,10,-11,11],[-6.5,6.5,11,21],[-18,-10,-8,1],[10,18,-8,1],
      [-7,7,-23,-11],[-15,-7,-23,-19],[7,15,-23,-19]];
    if(!drawStill('base',()=>rects.flatMap(rect=>baseBoxes(...rect)))) for(const rect of rects) drawBase(...rect);
    if(typeof hallCourt!=='undefined') hallCourt.plaque();
    if(typeof houseChristmas!=='undefined') houseChristmas.drawHall(clock);
    if(typeof houseWizardry!=='undefined') houseWizardry.drawHall(clock);
  } finally {
    if(hallLit) endIndoor();
  }
  if(typeof setSkyTint==='function' && typeof houseSky!=='undefined' && houseSky.hourNow) {
    const h=houseSky.hourNow();
    const sm=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
    const dusk=Math.max(sm(16.8,18.4,h)*(1-sm(18.6,20.2,h)), sm(5.0,6.2,h)*(1-sm(6.4,7.8,h)));
    const night=h>=18.8 ? sm(18.8,20.6,h) : h<6.4 ? (1-sm(4.8,6.4,h)) : 0;
    const mix=(a,b,t)=>a+(b-a)*t;
    const dr=mix(1,1.02,dusk), dg=mix(1,0.85,dusk), db=mix(1,0.74,dusk);
    const r=mix(dr,0.33,night), g=mix(dg,0.38,night), b=mix(db,0.54,night);
    const w=Math.max(dusk,night);
    setSkyTint(r,g,b, mix(1,1.15,w), mix(1,1.04,w), mix(1,0.87,w));
  }
  // Start-up warm-up (warmup.js) holds back what is not built yet.
  const warm=typeof houseWarm!=='undefined' ? houseWarm : null;
  if(!warm || warm.outdoor(kid.x+a.x,kid.z+a.z)) {
    const outdoors=typeof beginOutdoor==='function' && beginOutdoor(base,outHour);
    try {
      if(typeof houseTown!=='undefined') houseTown.draw();
      if(typeof houseTownZones!=='undefined') houseTownZones.draw();
      if(typeof houseTownGames!=='undefined' && (!warm || warm.games())) houseTownGames.draw();
      if(typeof houseChristmas!=='undefined' && (!warm || warm.games())) {
        houseChristmas.drawOutdoor(clock);
        houseChristmas.drawSanta(clock);
      }
    } finally {
      if(outdoors) endOutdoor(base,outHour);
    }
  }
  if(typeof setSkyTint==='function') setSkyTint(1,1,1,1,1,1);
  if(typeof houseLanterns!=='undefined') houseLanterns.draw();
  if(typeof houseStereo!=='undefined') houseStereo.draw();
  for(const r of wings) {
    if(!roomShown(r,a) || sealedOff(r,a)) continue;
    if(warm && !warm.wing(r.name)) continue;
    const id=areaIds[r.name];
    gl.uniformMatrix4fv(U.viewProj,false,mul(base,translate(r.x,wingY(r),r.z)));
    drawingAt(r.x,r.z,wingY(r));
    if(r.annex) { drawAnnex(r,a); continue; }
    drawBase(...footprint(r));
    if(UNDERCROFT.has(r.name)) drawUndercroft();
    if(r.name==='游戏室') {
      drawRoom();
      const cabinets=warm ? warm.cabinets(machines.length) : machines.length;
      (cabinets<machines.length ? machines.slice(0,cabinets) : machines).forEach(drawMachine);
      if(roofShown('game-ceil')) inGroup('game-ceil',()=>typeof gameRoomDecor!=='undefined' ? gameRoomDecor.drawCeiling() : ceiling(-WALL,WALL,BACK,6,'#6874ac'));
    } else if(r.name==='照片厅') {
      drawGallery();
      if(firstPerson || cut) drawIndoors();
      continue;
    } else {
      // Villa rooms bring their own four cut-away walls and indoor light.
      const villa=typeof houseIndoorVilla!=='undefined' && !!houseIndoorVilla.roomPropsFor(r.name);
      const lit=villa && typeof beginIndoor==='function' && beginIndoor(outHour,id);
      try { drawScene(r.name); drawIndoorEffects(r.name); } finally { if(lit) endIndoor(); }
      if(villa) continue;
      for(const side of [-1,1]) if(side!==-r.side || !r.side)
        inGroup(id+(side<0?'-west':'-east'),()=>box(side*12,2.5,0,.25,5,12,'#e1ba91'));
      if(!r.side) continue;
    }
    const half=r.name==='游戏室'?WALL:12;
    if(firstPerson || cut || kid.z+a.z>r.z+6.4) inGroup(id+'-south',()=>box(0,2.5,6,2*half,5,.24,'#e6c399'));
  }
  drawingAt(0,0);
  gl.uniformMatrix4fv(U.viewProj,false,projection);
}
if(typeof window!=='undefined') Object.defineProperty(window,'houseWings',{enumerable:true,value:Object.freeze({
  wings:()=>wings.map(({name,side,row,x,y,z,dx,dz,dir,reserved,annex,angle,open})=>({name,side,row,x,y,z,dx,dz,dir,reserved,annex,angle,open})),
  kidLevel,syncLevel,avatarsWorld,
  roomOrigin,visibleRooms,doorOpenFactor,
})});
