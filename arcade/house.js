'use strict';
// The hall is the world origin. Local coordinates keep old saves and furniture intact.
// 小屋 2.0 「七色光庭 · 回廊」: a two-storey atrium villa. 楼下热闹相聚，楼上安静心事:
//   1F (y 0)    游戏室 (W row 0), 网络房 (E row 0, annex), 影院 (W row 12, annex,
//               through the 暗光廊道), 照片厅 (E row 12), 花园 (north), and the
//               automatic glass door to the storybook town (south)
//   2F (y 5.4)  音乐室 (W row -17), 日记室 (E row -17), 回忆馆 (W row 12), 编程室 (E row 12)
// Each wing keeps its own room-local coordinates with y = 0 at its floor; wing.y lifts
// it into the world. In the hall kid.y / kid.level follow houseLevels (house-levels.js).
const hall = {name:'大厅',x:0,z:0};
const Y2 = typeof houseLevels!=='undefined' ? houseLevels.Y2 : 5.4;
const wings = [
  ['音乐室',-1,-17,Y2],['日记室',1,-17,Y2],
  ['游戏室',-1,0,0],['网络房',1,0,0],
  ['影院',-1,12,0],['照片厅',1,12,0],
  ['回忆馆',-1,12,Y2],['编程室',1,12,Y2],['花园',0,-23,0]
].map(([name,side,row,y])=>{
  const x = name==='游戏室' ? -7-WALL : name==='照片厅' ? 7-WALL : side*19;
  // 影院 and 网络房 are annexes: their rooms are mediaRooms', and their doors only
  // open for someone who may enter. angle is every door's travel: 0 shut .. PI/2 open.
  const annex = name==='影院' || name==='网络房';
  return {name,side,row,x,y,z:side?row:-29,angle:0,open:false,annex,swing:annex?-1:1,idle:0,hold:0,manual:null,reversals:0};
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
  return r.side ? [z-r.row,r.side*x-7] : [x,-23-z];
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
  return a===hall ? wingLevel(r)===kidLevel(a) : r===a || !a.annex && wingLevel(r)===kidLevel(a) && !r.annex;
}
function nearbyDoor() {
  if(inRoom()) return;
  const a=currentArea();
  if(mediaArea(a.name) && !a.side) return;
  return wings.find(r=>{
    if(!reachableDoor(r,a)) return false;
    const [u,v]=pointAtDoor(r);
    return Math.abs(u)<2 && Math.abs(v)<2.9;
  });
}
function toggleDoor(r) {
  destination=null;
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
  }
  updateCurtains(dt,people);
  const r=nearbyDoor();
  if(r) prompt_.textContent=r.name+' · 自动门 · E / Enter '+(r.open?'关门':'开门')+' · 方向键行走';
}
// 影院's velvet curtains follow everyone inside, and anyone at its open door.
function updateCurtains(dt,people) {
  if(typeof cinemaFoyer==='undefined' || !cinemaFoyer.update) return;
  const cin=wings.find(r=>r.name==='影院');
  cinemaFoyer.update(dt,people.filter(p=>p.room===cin.name ||
    p.room===hall.name && p.level===0 && cin.angle>.2 && Math.hypot(p.x-cin.side*7,p.z-cin.row)<2.5)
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
  const inDoor=wings.some(r=>wingLevel(r)===lv && (()=>{ const [u,v]=doorway(r,kid.x,kid.z); return Math.abs(u)<1.1 && Math.abs(v)<=.6; })());
  const y=L.floorY(kid.x,kid.z,lv);
  if(!Number.isFinite(kid.y) || !inDoor && !L.walkable(kid.x,kid.z,lv) || Math.abs(y-kid.y)>L.MAX_STEP) {
    const settled=L.settle({x:kid.x,z:kid.z,level:lv});
    kid.level=settled.level; kid.y=settled.y;
  }
}
function interior(area,x,z) {
  if(area===hall) return ![-21,-8,6,18].some(row=>Math.abs(z-row)<.85 && Math.abs(Math.abs(x)-5.6)<.85) &&
    Math.abs(x)<=6.45 && z>=-22.45 && z<=20.45;
  if(area.name==='日记室' && inReadingCorner(x,z)) return false;
  if(area.name==='游戏室') return x>=-WALL+.6 && x<=WALL-.55 &&
    z>=BACK+.8 && z<=5.4 && !machineBlocks(x,z) &&
    !(typeof gameRoomDecor!=='undefined' && gameRoomDecor.blocks(x,z));
  if(area.name==='照片厅') return x>=WALL+.55 && x<=galleryEnd()-.5 &&
    z>=GZ+.8 && z<=5.4 && !(Math.abs(x-EASEL.x)<.9 && Math.abs(z-EASEL.z)<.6);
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
    } else if(!interior(area,x-area.x,z-area.z)) return;
  }
  if(area!==old) {
    if(!canEnter(area.name)) { if(typeof houseNet!=='undefined') houseNet.notifyRoomLocked?.(); return; }
    near=focus=null;
    // Walking out of 影院 / 网络房 closes its screen and parked wall (like travel()).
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
  if(inRoom()) { kid.y=0; kid.level=0; return x>=WALL+.5 && x<=galleryEnd()-.5 && z>=GZ+.8 && z<=5.5; }
  const area=currentArea(x), L=levels();
  if(area.name==='影院' && typeof cinemaFoyer!=='undefined') cinemaFoyer.snapOpenAt?.(x,z);
  if(mediaArea(area.name)) return settle(area,mediaRooms.walkable(area.name,x,z));
  const hint=lv===1 ? 1 : lv===0 ? 0 : undefined;
  const level=area===hall ? (L ? L.infer(x,z,hint) : 0) : wingLevel(area);
  for(const r of wings) {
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
const roomProps={
  音乐室:()=>[['desk',[-2,0,-4.55],[2,2.7,-2.65]],['desk',[-.95,0,-2.52],[.95,.72,-1.87]]],
  编程室:()=>[['screen',[.05,1.1,-3.29],[1.51,2.06,-3.19]],table(),['desk',[-1.55,1,-3.29],[-.05,2.1,-3.19]]],
  日记室:()=>[['seat',[chairX-1.12,0,chairZ-.85],[chairX+1.12,2,chairZ+.8]],table(),['desk',[-1.05,1,-3.1],[1.05,2.45,-2.85]]],
  花园:()=>[table(1.85,1.4)],
  回忆馆:()=>[table()],
};
// The floor mat shown in front of a doorway whose wall is cut away, on the kid's
// side of the door. World space.
const MAT=1.8;
function matSpot(r,a) {
  const v=a===r ? 1.1 : -1.1;
  return r.side ? {x:r.side*(7+v),z:r.row,y:wingY(r)} : {x:0,z:-23-v,y:0};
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
      // The name board over the door, both faces.
      const s7=r.side*7;
      offerDoor(rayEnter(from,dir,
        r.side?{x:s7-.22,y:4.12+ry,z:r.row-1.84}:{x:-1.84,y:4.12,z:-23.22},
        r.side?{x:s7+.22,y:5+ry,z:r.row+1.84}:{x:1.84,y:5,z:-22.78}));
      if(bladeShown(r)) offerDoor(plane('z',r.row+.2,
        h=>Math.abs(h.x-r.side*5.87)<=1.28 && Math.abs(h.y-4.32-ry)<=.43));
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
    machines.forEach((m,i)=>local('machine',i,[m.x-1.1,0,m.z-.66],[m.x+1.1,3.12,m.z+.86],{target:m}));

  const inGallery=typeof scene!=='undefined' && !scene && (album || kid.x>WALL);
  if(inGallery && typeof items!=='undefined') items.forEach((it,i)=>{
    if(it.type==='easel')
      local('exhibit',i,[it.x-.75,0,EASEL.z-.1],[it.x+.75,2.25,EASEL.z+.15],{target:it});
    else if(!hidden('gallery-north')) {
      // Photos answer only on their frame; doors and the story fill their slot.
      const f=it.type==='photo' ? photoFrame(it) : {y:2.1,width:3.3,height:4.2};
      local('exhibit',i,[it.x-f.width/2,f.y-f.height/2,GZ],[it.x+f.width/2,f.y+f.height/2,GZ+.3],{target:it});
    }
  });

  const room=typeof scene!=='undefined' && !album ? scene : '';
  (roomProps[room]?.()||[]).forEach(([type,min,max],i)=>local(type,i,min,max));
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
    flat(0,h=>Math.abs(h.x)<=7 && h.z>=-23 && h.z<=L.RAMP.z0 && !L.onStair(h.x,h.z),0);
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
const areaIds = {大厅:'hall',游戏室:'game',照片厅:'gallery',回忆馆:'memory',日记室:'diary',编程室:'code',音乐室:'music',花园:'garden',影院:'cinema',网络房:'webroom'};
const inGroup = (group,fn) => typeof cutGroup==='function' ? cutGroup(group,fn) : fn();
const drawingAt = (x,z,y=0) => { if(typeof setDrawOrigin==='function') setDrawOrigin(x,z,y); };
const cutaway = () => typeof getCutawayState==='function' ? getCutawayState() : null;
// Ceilings: always through the kid's eyes; from behind only when the cut keeps them.
const roofShown = group => firstPerson || !!cutaway() && !cutaway().hiddenGroups.has(group);

// Which wings are on screen while the kid stands in area a. Only the kid's floor
// shows; an annex shows from the hall only through its open door (and 网络房
// never to someone it is locked for).
function roomShown(r,a) {
  if(r.annex && r!==a && !(a===hall && r.angle>0 && canEnter(r.name))) return false;
  if(typeof houseColliders!=='undefined' && !houseColliders.areaVisible(areaIds[r.name],areaIds[a.name])) return false;
  if(r!==a && wingLevel(r)!==kidLevel(a)) return false;
  if(firstPerson) return r===a || !!r.angle;
  // The third-person camera looks north. Sibling rooms on the same side sit
  // behind solid walls.
  if(a.side && r.side===a.side && r!==a) return false;
  if(a===hall && !r.angle && r.side && Math.abs(kid.x-r.side*7)>5) return false;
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

  // Orbiting can carry the eye behind a wall that is not between it and the kid
  // (it sees over the top), and that wall would fill the foreground. A wall the
  // eye has gone behind comes down, as on any dollhouse.
  function wallsBehind(eye,a,album) {
    // Outdoors in the storybook town: never dollhouse-cut the villa facade or automatic door.
    if(!album && a===hall && kid.z>21) return [];
    let x0=-7,x1=7,z0=-23,z1=21, names=['hall-west','hall-east','hall-north','hall-south'];
    if(a!==hall) {
      const id=album ? 'gallery' : areaIds[a.name], [u0,u1,v0,v1]=footprint(a);
      x0=a.x+u0; x1=a.x+u1; z0=a.z+(v0===-6 ? -5.3 : v0+.4); z1=a.z+v1;
      names=['west','east','north','south'].map(side=>id+'-'+side);
      // The wall shared with the hall belongs to the hall (an annex keeps its own too).
      if(!album && a.side && !a.annex) names[a.side<0?1:0]=doorGroup(a);
      if(!album && !a.side && !mediaArea(a.name)) names[3]='hall-north';
    }
    const behind=[eye.x<x0,eye.x>x1,eye.z<z0,eye.z>z1];
    const out=names.filter((_,i)=>behind[i]);
    if(!album && a.annex && behind[a.side<0?1:0]) out.push(doorGroup(a));
    // Upstairs, the hall's 2F walls are the ones the eye goes behind.
    if(!album && a===hall && kidLevel(a)===1) {
      if(eye.x<x0) out.push('hall-west2');
      if(eye.x>x1) out.push('hall-east2');
    }
    return out;
  }

  // The hall's arches (B3) stand across the walkway. One with the eye on one side
  // and the kid on the other comes down to its plinths, like a wall in between:
  // arches beyond the kid frame the view, never the one the camera looks through.
  function archesBetween(eye,target,album) {
    const plan=!album && !mediaArea(currentArea().name) && houseColliders.hallPlan ? houseColliders.hallPlan() : null;
    return plan ? Object.keys(plan.arches).filter(g=>(eye.z-plan.arches[g])*(target.z-plan.arches[g])<0) : [];
  }

  // One frame's solution. prior = the previous frame's {cut, arm}, or null.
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
    const asked=C.solveCutaway(wanted,target,person,{...settings,previous:prior?.cut});
    for(const group of [...wallsBehind(wanted,a,album),...archesBetween(wanted,target,album)]) asked.hiddenGroups.add(group);
    const keepFloorSlabs=!album && a===hall && (kidLevel(a)===1 || !!levels()?.onStair(kid.x,kid.z));
    const FLOOR_SLABS=['hall-balc-w','hall-balc-e','hall-bridge-n','hall-bridge-s','hall-stair-w','hall-stair-e'];
    if(keepFloorSlabs) for(const g of FLOOR_SLABS) asked.hiddenGroups.delete(g);
    const dir={x:wanted.x-target.x,y:wanted.y-target.y,z:wanted.z-target.z};
    const safe=C.solveSpringArm(target,dir,cam.armLength,asked.hiddenGroups,settings);
    const arm=C.stepSpringArm(prior?.arm,safe,dt,{reducedMotion:cam.reduced});
    const out=cameraRig.withArm(cam,arm);
    const eye=at(out.eyeWorld);
    // Check again from the eye that is really used, and keep both cuts.
    const cut=C.solveCutaway(eye,target,person,{...settings,previous:asked,dt:0});
    for(const group of asked.hiddenGroups) cut.hiddenGroups.add(group);
    // Seen from above the house has no roofs: each roof goes once the eye rises past
    // its own room's ceiling (wings: floor + 5 m; the hall: its 10.6 m roof line), so
    // walking the 2F balcony never strips the hall's roof.
    const hiddenGroups=new Set(cut.hiddenGroups);
    if(keepFloorSlabs) for(const g of FLOOR_SLABS) hiddenGroups.delete(g);
    const floorOf=new Map(layout.areas.map(area=>[area.id,area.y || 0]));
    const roofLine=typeof houseLevels!=='undefined' ? houseLevels.HALL_TOP-.2 : 5;
    for(const b of layout.boxes) if(b.group.endsWith('-ceil')) {
      const line=b.area==='hall' ? roofLine : (floorOf.get(b.area) || 0)+5;
      if(eye.y>=line) hiddenGroups.add(b.group);
    }
    return {cam:out,history:{cut,arm},state:{...base,hiddenGroups,nearHidden:cut.nearHidden,
      furnitureOccluded:cut.furnitureOccluded,desiredArm:cam.armLength,effectiveArm:arm,eye,target}};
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
const doorGroup = r => 'hall-'+(r.side<0?'west':r.side>0?'east':'north')+(wingY(r)>0 ? '2' : '');
function drawEntrance(r,cut=false) {
  inGroup(doorGroup(r),()=>entrance(r,cut));
}
// The hanging board is seen from the front or back; near edge-on it would only
// slice across the lintel, and right in front of the eye it would fill the screen.
function bladeShown(r) {
  if(!r.side || firstPerson || Math.abs(Math.cos(cameraRig.yaw))<.8) return false;
  const eye=cutaway()?.eye;
  return !eye || Math.hypot(eye.x-r.side*5.87,eye.y-4.32-wingY(r),eye.z-r.row-.2)>4.5;
}
// Name boards of the two annexes (the seven rooms have theirs in home.js).
const annexColors={影院:'#864b43',网络房:'#326364'};
let annexPanels;
function panelOf(r) {
  if(!r.annex) return panels[rooms.indexOf(r.name)];
  annexPanels ||= new Map();
  if(!annexPanels.has(r.name)) annexPanels.set(r.name,paint(384,128,(c,w,h)=>
    label(c,w,h,[[r.name,65,58],[r.name==='影院'?'PRIVATE CINEMA':'DIGITAL ATELIER',20,104]],annexColors[r.name])));
  return annexPanels.get(r.name);
}
// Door styles: the seven rooms' warm oak, 影院's oxblood padded leather with brass
// studs, 网络房's teal and walnut.
const DOOR_STYLE={
  影院:{wood:'#3e2418',panel:'#7a2232',inset:'#5a1622',studs:'#e8c27a'},
  网络房:{wood:'#5a3a2a',panel:'#3f8f8a',inset:'#2f6f73',studs:null},
};
function entrance(r,cut) {
  // Map the same door model onto either side wall or the garden end.
  // Frame, leaf, handles and label go down with the wall they sit in.
  const s=r.side, style=DOOR_STYLE[r.name];
  const frame=s ? new Float32Array([0,0,1,0, 0,1,0,0, s,0,0,0, s*7,wingY(r),r.row,1])
                : chain(translate(0,0,-23),scale(1,1,-1));
  const part=(base,u,y,v,w,h,d,color,light=0)=>
    draw(CUBE,chain(base,translate(u,y,v),scale(w,h,d)),rgb(color),null,light);
  const wood=style ? style.wood : '#865736', brass='#efbb63';
  for(const u of (cut?[-1.72]:[-1.72,1.72])) part(frame,u,2,0,.24,4,.54,wood);
  if(!cut) part(frame,0,4.03,0,3.68,.22,.55,wood);
  if(!cut) part(frame,0,4.56,0,3.68,.88,.36,'#ffe7c4');
  part(frame,0,.015,0,3.2,.03,.56,brass);
  if(!cut) {
    part(frame,0,3.89,0,3.24,.06,.16,brass,.25);
    // Through-lintel motion sensor visible on both faces: red = locked, green = open, amber = ready.
    const led=r.annex && !canEnter(r.name) ? '#ef4444' : r.open || r.angle>.03 ? '#34d399' : '#ffb547';
    part(frame,0,4.03,0,.34,.12,.61,brass,.25);
    part(frame,0,4.03,0,.14,.045,.63,led,1);
  }
  // Two leaves slide into the walls. Whatever passes the jamb (|u| = 1.60) is clipped.
  // Through-leaf relief cuts draw count in half while matching on both hall and room faces.
  const slide=doorSlide(r), visW=Math.max(0,1.6-slide);
  if(visW>.02) for(const s2 of [-1,1]) {
    part(frame,s2*(slide+visW/2),1.93,0,visW,3.86,.13,wood);
    // A strip of the leaf between two distances from the middle of the doorway.
    const strip=(u0,u1,y,h,d,color)=>{ if(u1-u0>.04) part(frame,s2*(u0+u1)/2,y,0,u1-u0,h,d,color); };
    strip(slide+.1,1.54,1.95,3.55,.165,style ? style.panel : '#d7a674');
    for(const y of [1,2.9]) {
      strip(slide+.18,1.46,y,1.46,.188,style ? style.inset : s?'#ba8052':'#749c8b');
      // Padded leather: a diamond of brass studs that rides with the leaf.
      if(style?.studs) for(const [du,dy] of [[.37,0],[.82,-.5],[.82,.5],[1.27,0]])
        if(slide+du<=1.5) part(frame,s2*(slide+du),y+dy,0,.05,.05,.21,style.studs,.5);
    }
    if(visW>=.16) part(frame,s2*(slide+.11),1.5,0,.035,.85,.235,brass,.6);
  }
  const tex=panelOf(r);
  const blade=bladeShown(r);
  if(blade) {
    // A hanging board reaching into the hall, lettered on both faces.
    part(IDENTITY,s*5.87,4.32+wingY(r),r.row+.2,2.63,.93,.04,wood);
    for(const face of [0,1]) draw(QUAD,chain(translate(s*5.87,4.32+wingY(r),r.row+.2+(face?-.025:.025)),
      rotY(face*Math.PI),scale(2.55,.85,1)),null,tex,1);
  }
  // Lettering on both faces of the lintel. The hanging board covers the front
  // view; as the camera swings round, these take over.
  if(!blade || Math.abs(Math.sin(cameraRig.yaw))>.35) {
    const turn=s?-s*Math.PI/2:0;
    for(const side of [-1,1]) draw(QUAD,chain(translate(s*7-s*side*.21,4.53+wingY(r),s?r.row:-23+side*.21),
      rotY(turn+(side<0?Math.PI:0)),scale(2.5,.82,1)),null,tex,1);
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
function drawBase(x0,x1,z0,z1) {
  for(const [lip,top,bottom,color] of [[.42,-.25,-.4,'#c9925c'],[.28,-.4,-1.02,'#865736'],[.46,-1.02,-1.2,'#5e3b27']])
    box((x0+x1)/2,(top+bottom)/2,(z0+z1)/2,x1-x0+2*lip,top-bottom,z1-z0+2*lip,color);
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
  return [-12,12,-6,6];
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
// Upstairs wings with nothing beneath stand on a stone-and-timber undercroft.
const UNDERCROFT=new Set(['音乐室','日记室']);
function drawHall(xEye,zEye) {
  // With a cut state the walls come down in layers (groups). Without one, keep
  // the old whole-piece culling.
  const cut=cutaway();
  const cutGarden=!cut && !firstPerson && zEye< -22.45;
  const cutSide=s=>!cut && !firstPerson && Math.abs(xEye-s*7)<.85;
  inGroup('hall-floor',()=>{
    for(let i=0;i<14;i++) box(i-6.5,-.11,-1,1,.22,44,i%2?'#dca978':'#d5a171');
    box(0,.01,-1,5,.02,40,'#ffdea3');
    box(0,.025,-1,4.72,.02,39.7,world?.rug || '#42736c');
    // The court medallion (hall-court.js) carries these lines across 光之庭 itself.
    const spans=typeof hallCourt!=='undefined' ? [[-20.65,-8],[6,18.65]] : [[-20.65,18.65]];
    for(const x of [-2.14,2.14]) for(const [z0,z1] of spans) box(x,.04,(z0+z1)/2,.04,.01,z1-z0,'#f1cb92');
  });
  for(const s of [-1,1]) {
    const side=s<0?'hall-west':'hall-east';
    let start=-23;
    for(const end of [...wings.filter(r=>r.side===s && !wingY(r)).map(r=>r.row-1.84),21]) {
      const z=(start+end)/2,d=end-start;
      if(cutSide(s) && start>zEye) {start=end+3.68;continue;}
      inGroup(side,()=>{
        box(s*7,2.5,z,.36,5,d,'#ffeace');
        box(s*6.79,.19,z,.1,.38,d,'#895737');
        box(s*6.79,4.84,z,.14,.32,d,'#ae774c');
      });
      start=end+3.68;
    }
    if(!cutGarden) inGroup('hall-north',()=>box(s*4.42,2.5,-23,5.16,5,.36,'#fce0b9'));
    for(const z of [-21,-8,6,18]) {
      const x=s*5.6;
      box(x,.43,z,.85,.86,.85,'#ad6245');
      box(x,.84,z,.98,.14,.98,'#d79063');
      for(let j=0;j<4;j++) box(x+.25*Math.sin(j*2),1.25+j*.24,z+.24*Math.cos(j*2),
        .73,.72,.72,j%2?'#62874c':'#416845');
    }
  }
  // B3 「七色光庭」: arches, ceilings, lantern and the oculus wall come from the
  // shared plan (colliders.js), so they are drawn exactly where they collide.
  // Without it (bare VM) the old flat ceiling and plain south wall stand in.
  const plan=typeof houseColliders!=='undefined' && houseColliders.hallPlan ? houseColliders.hallPlan() : null;
  if(plan) for(const [group,row] of Object.entries(plan.arches)) {
    // No cut state: arches between the camera (south) and the kid stay out.
    if(cut || firstPerson || row<zEye-1) inGroup(group,()=>drawParts(plan.byGroup[group]));
  }
  if(firstPerson || cut) {
    if(roofShown('hall-ceil')) inGroup('hall-ceil',()=>plan ? drawParts(plan.byGroup['hall-ceil']) : ceiling(-7,7,-23,21,'#ffeace'));
    inGroup('hall-south',()=>plan ? drawParts(plan.byGroup['hall-south']) : box(0,2.5,21,14,5,.36,'#ffeace'));
    // The automatic glass door and the two-storey south facade (entry-door.js).
    if(typeof houseEntry!=='undefined') { houseEntry.draw(); houseEntry.drawFacade(); }
  }
  // 小屋 2.0: 2F walls, the 回廊 balcony ring and bridges, the twin oak staircases.
  if(plan?.upperGroups) for(const group of [...plan.upperGroups,'hall-north']) {
    const parts=plan.byGroup[group];
    if(!parts) continue;
    if(group==='hall-north' && cutGarden) continue;
    inGroup(group,()=>drawParts(parts));
  }
  for(const r of wings) {
    if(r.side || !cutGarden) drawEntrance(r,r.side && cutSide(r.side) && Math.abs(zEye-r.row)<1.8);
    else inGroup('hall-north',()=>box(0,.04,-23,3.2,.08,.54,'#efbb63'));
  }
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
  drawHall(kid.x+a.x,kid.z+a.z);
  drawBase(-7,7,-23,21);
  if(typeof hallCourt!=='undefined') hallCourt.plaque();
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
  const outHour=typeof houseSky!=='undefined' && houseSky.hourNow ? houseSky.hourNow() : 12;
  const outdoors=typeof beginOutdoor==='function' && beginOutdoor(base,outHour);
  try {
    if(typeof houseTown!=='undefined') houseTown.draw();
    if(typeof houseTownZones!=='undefined') houseTownZones.draw();
  } finally {
    if(outdoors) endOutdoor(base,outHour);
  }
  if(typeof setSkyTint==='function') setSkyTint(1,1,1,1,1,1);
  if(typeof houseLanterns!=='undefined') houseLanterns.draw();
  if(typeof houseStereo!=='undefined') houseStereo.draw();
  for(const r of wings) {
    if(!roomShown(r,a) || sealedOff(r,a)) continue;
    const id=areaIds[r.name];
    gl.uniformMatrix4fv(U.viewProj,false,mul(base,translate(r.x,wingY(r),r.z)));
    drawingAt(r.x,r.z,wingY(r));
    if(r.annex) { drawAnnex(r,a); continue; }
    drawBase(...footprint(r));
    if(UNDERCROFT.has(r.name)) drawUndercroft();
    if(r.name==='游戏室') {
      drawRoom();
      machines.forEach(drawMachine);
      if(roofShown('game-ceil')) inGroup('game-ceil',()=>typeof gameRoomDecor!=='undefined' ? gameRoomDecor.drawCeiling() : ceiling(-WALL,WALL,BACK,6,'#6874ac'));
    } else if(r.name==='照片厅') {
      drawGallery();
      if(firstPerson || cut) drawIndoors();
      continue;
    } else {
      drawScene(r.name);
      // The garden arch's name board, readable from behind too.
      if(r.name==='花园') inGroup('garden-arch',()=>draw(QUAD,chain(translate(0,3.6,-4.42),
        rotY(Math.PI),scale(2.8,.93,1)),null,panels[rooms.indexOf(r.name)],1));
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
  wings:()=>wings.map(({name,side,row,x,y,z,annex,angle,open})=>({name,side,row,x,y,z,annex,angle,open})),
  kidLevel,syncLevel,avatarsWorld,
})});
