'use strict';
// The hall is the world origin. Local coordinates keep old saves and furniture intact.
// The south bay (z 16..21) stays clear for future stairs.
const hall = {name:'大厅',x:0,z:0};
const wings = [
  ['音乐室',-1,-17],['日记室',1,-17],
  ['游戏室',-1,0],['编程室',1,0],
  ['照片厅',1,12],['回忆馆',-1,12],['花园',0,-23]
].map(([name,side,row])=>{
  const x = name==='游戏室' ? -7-WALL : name==='照片厅' ? 7-WALL : side*19;
  return {name,side,row,x,z:side?row:-29,angle:0,open:false};
});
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
function pointAtDoor(r) {
  const area=currentArea();
  return doorway(r,kid.x+area.x,kid.z+area.z);
}
function nearbyDoor() {
  if(inRoom() || mediaArea(currentArea().name)) return;
  return wings.find(r=>{
    const [u,v]=pointAtDoor(r);
    return Math.abs(u)<2 && Math.abs(v)<2.9;
  });
}
function toggleDoor(r) {
  destination=null;
  r.open=!r.open;
}
function resetDoors() {
  for(const r of wings) {r.open=false;r.angle=0;}
}
function updateDoors(dt) {
  if(mediaArea(currentArea().name)) return;
  for(const r of wings) {
    const next=clamp(r.angle+(r.open?1:-1)*dt*2.6,0,Math.PI/2);
    if(next===r.angle) continue;
    const [u,v]=pointAtDoor(r);
    if(leafDistance(u,v,next)>.53) r.angle=next;
    else if(!r.open) r.open=true;
  }
  const r=nearbyDoor();
  if(r) prompt_.textContent=r.name+' · E / Enter '+(r.open?'关门':'推开门')+' · 方向键行走';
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
  return Math.abs(x)<=11.45 && z>=-4 && z<=5.45 && !(Math.abs(x)<2.1 && z< -1.6);
}
function walkHouse(dx,dz) {
  const old=currentArea();
  if(mediaArea(old.name)) {
    const x=kid.x+dx,z=kid.z+dz;
    if(mediaRooms.walkable(old.name,x,z)) Object.assign(kid,{x,z});
    return;
  }
  const x=kid.x+old.x+dx,z=kid.z+old.z+dz;
  let area=old, passage=false;
  for(const r of wings) {
    if(old!==hall && r!==old) continue;
    const [u,v]=doorway(r,x,z);
    if(Math.abs(u)>2.2 || v<-.6 || v>3.8) continue;
    if(leafDistance(u,v,r.angle)<.52) return;
    if(Math.abs(v)<=.56 && Math.abs(u)<1.07) {
      area=v>0?r:hall;
      passage=true;
    }
  }
  if(!passage && !interior(area,x-area.x,z-area.z)) return;
  if(area!==old) {
    if(typeof houseNet!=='undefined' && !houseNet.canEnterRoom(area.name)) { houseNet.notifyRoomLocked?.(); return; }
    near=focus=null;
    scene=scenes.includes(area.name)?area.name:'';
    if(typeof companion!=='undefined') companion.enterRoom(area.name, old.name);
    if(destination) {destination.x+=old.x-area.x; destination.z+=old.z-area.z;}
  }
  kid.x=x-area.x;
  kid.z=z-area.z;
}
function restorePosition({x,z,face}) {
  if(![x,z,face].every(Number.isFinite)) return false;
  if(inRoom()) return x>=WALL+.5 && x<=galleryEnd()-.5 && z>=GZ+.8 && z<=5.5;
  const area=currentArea(x);
  if(mediaArea(area.name)) return mediaRooms.walkable(area.name,x,z);
  for(const r of wings) {
    if(area!==hall && area!==r) continue;
    const [u,v]=doorway(r,x+area.x,z+area.z);
    if(Math.abs(v)<=.56 && Math.abs(u)<1.1 && (area===hall?v<=0:v>=0)) {
      r.open=true;r.angle=Math.PI/2;
      return true;
    }
  }
  return interior(area,x,z);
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
  return r.side ? {x:r.side*(7+v),z:r.row} : {x:0,z:-23-v};
}
const matShown = r => !firstPerson && !!cutaway()?.hiddenGroups.has(doorGroup(r));

function pickScene(e) {
  const inverse=new DOMMatrix(projection).inverse();
  const x=2*e.clientX/canvas.clientWidth-1, y=1-2*e.clientY/canvas.clientHeight;
  const a=currentArea(), album=inRoom();
  function rayPoint(z) {
    const p=inverse.transformPoint({x,y,z,w:1});
    return {x:p.x/p.w+a.x,y:p.y/p.w,z:p.z/p.w+a.z};
  }
  const from=rayPoint(-1), to=rayPoint(1);
  const dir={x:to.x-from.x,y:to.y-from.y,z:to.z-from.z};
  const at=t=>({x:from.x+dir.x*t,y:from.y+dir.y*t,z:from.z+dir.z*t});
  const hidden=group=>!!cutaway()?.hiddenGroups.has(group);
  const found=[];
  const offer=(type,id,t,more)=>{ if(t!==null && t>0 && t<1) found.push({type,id,t,...more}); };
  // A box in the current area's own coordinates.
  const local=(type,id,min,max,more)=>offer(type,id,rayEnter(from,dir,
    {x:min[0]+a.x,y:min[1],z:min[2]+a.z},{x:max[0]+a.x,y:max[1],z:max[2]+a.z}),more);
  // A flat rectangle: the plane axis=value, checked against the other two ranges.
  const plane=(axis,value,inside)=>{
    const t=(value-from[axis])/dir[axis];
    return t>0 && t<1 && inside(at(t)) ? t : null;
  };

  if(!album) for(const r of wings) {
    if(a!==hall && a!==r) continue;
    const c=Math.cos(r.angle), s=Math.sin(r.angle);
    const onLeaf=p=>{
      const [u,v]=doorway(r,p.x,p.z);
      return {along:(u+1.6)*c+v*s, across:v*c-(u+1.6)*s};
    };
    const more={target:r,door:areaIds[r.name]};
    const offerDoor=t=>offer('door',r.name,t,more);
    const p=onLeaf(from), q=onLeaf(to), t=p.across/(p.across-q.across);
    // A cut door is only its stump: clicks above it reach the floor behind.
    const cut=hidden(doorGroup(r));
    if(t>0 && t<1) {
      const along=mix(p.along,q.along,t), height=mix(from.y,to.y,t);
      if(along>=0 && along<=3.2 && height>=0 && height<=(cut?.45:3.9)) offerDoor(t);
    }
    if(matShown(r)) {
      const m=matSpot(r,a);
      offerDoor(plane('y',.045,h=>Math.abs(h.x-m.x)<=MAT/2 && Math.abs(h.z-m.z)<=MAT/2));
    }
    if(!cut) {
      // The name board over the door, both faces.
      const s7=r.side*7;
      offerDoor(rayEnter(from,dir,
        r.side?{x:s7-.22,y:4.12,z:r.row-1.84}:{x:-1.84,y:4.12,z:-23.22},
        r.side?{x:s7+.22,y:5,z:r.row+1.84}:{x:1.84,y:5,z:-22.78}));
      if(bladeShown(r)) offerDoor(plane('z',r.row+.2,
        h=>Math.abs(h.x-r.side*5.87)<=1.28 && Math.abs(h.y-4.32)<=.43));
    }
  }

  if(typeof mediaRooms!=='undefined' && !album) {
    const ray={origin:{x:from.x-a.x,y:from.y,z:from.z-a.z},direction:dir};
    const annex=mediaRooms.engine(a.name)?.hit(ray);
    if(annex) offer('media',annex.id,annex.t,{target:annex.id});
    const portal=a===hall && mediaRooms.hitPortal(ray);
    if(portal) offer('portal',portal.id,portal.t,{target:portal.id});
  }

  const cat=!album && !mediaArea(a.name) && typeof companion!=='undefined' && companion.spot?.();
  if(cat) local('tuanzi','团子',[cat.x-.45,cat.y,cat.z-.45],[cat.x+.45,cat.y+.8,cat.z+.45]);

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

  offer('floor',a.name,plane('y',0,()=>true));
  found.sort((p,q)=>p.t-q.t);

  const solids=houseCutaway.solids();
  const blocked=c=>solids.some(b=>{
    if(c.door && b.door===c.door) return false;
    // Flat trim on the floor hides nothing; furniture never stops a walk.
    if(b.max.y<=.05 || c.type==='floor' && b.kind!=='structure') return false;
    const t=rayEnter(from,dir,b.min,b.max);
    return t!==null && t<c.t-1e-5;
  });
  const hit=found.find(c=>!blocked(c));
  if(!hit) return null;
  const p=at(hit.t);
  return {type:hit.type,id:hit.id,target:hit.target,
    distance:hit.t*Math.hypot(dir.x,dir.y,dir.z),
    point:{x:p.x-a.x,y:p.y,z:p.z-a.z}};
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
const drawingAt = (x,z) => { if(typeof setDrawOrigin==='function') setDrawOrigin(x,z); };
const cutaway = () => typeof getCutawayState==='function' ? getCutawayState() : null;
// Ceilings: always through the kid's eyes; from behind only when the cut keeps them.
const roofShown = group => firstPerson || !!cutaway() && !cutaway().hiddenGroups.has(group);

// Which wings are on screen while the kid stands in area a.
function roomShown(r,a) {
  if(typeof houseColliders!=='undefined' && !houseColliders.areaVisible(areaIds[r.name],areaIds[a.name])) return false;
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
  return !firstPerson && a===hall && !r.angle && !!cut?.eye && cut.eye.y<5 &&
    !cut.hiddenGroups.has(doorGroup(r));
}

// Cut-away and spring arm for each frame (room.js calls apply() before drawing).
const houseCutaway = (() => {
  let cache=null, history=null, last=null;

  // Collision and occlusion see exactly the areas that are drawn.
  function layoutFor(a,album) {
    const shown=new Set(album ? ['gallery'] : mediaArea(a.name) ? [a.id]
      : ['hall',...wings.filter(r=>roomShown(r,a)).map(r=>areaIds[r.name])]);
    const exhibits=typeof items!=='undefined' ? items : null;
    const key=[album,[...shown],wings.map(r=>r.angle),
      exhibits && [exhibits.length,typeof place!=='undefined' && place,typeof page!=='undefined' && page]].join('|');
    if(!cache || cache.key!==key || cache.exhibits!==exhibits) {
      const all=houseColliders.buildLayout();
      cache={key,exhibits,layout:{areas:all.areas,portals:all.portals,boxes:all.boxes.filter(b=>shown.has(b.area))}};
    }
    return cache.layout;
  }

  // Orbiting can carry the eye behind a wall that is not between it and the kid
  // (it sees over the top), and that wall would fill the foreground. A wall the
  // eye has gone behind comes down, as on any dollhouse.
  function wallsBehind(eye,a,album) {
    let x0=-7,x1=7,z0=-23,z1=21, names=['hall-west','hall-east','hall-north','hall-south'];
    if(a!==hall) {
      const id=album ? 'gallery' : areaIds[a.name], [u0,u1,v0,v1]=footprint(a);
      x0=a.x+u0; x1=a.x+u1; z0=a.z+(v0===-6 ? -5.3 : v0+.4); z1=a.z+v1;
      names=['west','east','north','south'].map(side=>id+'-'+side);
      // The wall shared with the hall belongs to the hall.
      if(!album && a.side) names[a.side<0?1:0]=doorGroup(a);
      if(!album && !a.side && !mediaArea(a.name)) names[3]='hall-north';
    }
    return names.filter((_,i)=>[eye.x<x0,eye.x>x1,eye.z<z0,eye.z>z1][i]);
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
    const person={x:kid.x+a.x,z:kid.z+a.z,face:kid.face,bob:kid.moving?Math.abs(Math.sin(kid.walk))*.06:0};
    const base={activeArea:area,hiddenGroups:new Set(),nearHidden:false,furnitureOccluded:false,desiredArm:0,effectiveArm:0};
    if(cam.mode!=='third')
      return {cam,history:null,state:{...base,eye:at(cam.eyeWorld),target:null}};
    const layout=layoutFor(a,album);
    const settings={layout,area,dt,aspect:cam.aspect,fov:cam.fov,near:cam.near};
    const target=at(cam.target), wanted=at(cam.eyeWorld);
    const asked=C.solveCutaway(wanted,target,person,{...settings,previous:prior?.cut});
    for(const group of [...wallsBehind(wanted,a,album),...archesBetween(wanted,target,album)]) asked.hiddenGroups.add(group);
    const dir={x:wanted.x-target.x,y:wanted.y-target.y,z:wanted.z-target.z};
    const safe=C.solveSpringArm(target,dir,cam.armLength,asked.hiddenGroups,settings);
    const arm=C.stepSpringArm(prior?.arm,safe,dt,{reducedMotion:cam.reduced});
    const out=cameraRig.withArm(cam,arm);
    const eye=at(out.eyeWorld);
    // Check again from the eye that is really used, and keep both cuts.
    const cut=C.solveCutaway(eye,target,person,{...settings,previous:asked,dt:0});
    for(const group of asked.hiddenGroups) cut.hiddenGroups.add(group);
    // Seen from above the house has no roofs.
    const hiddenGroups=new Set(cut.hiddenGroups);
    if(eye.y>=5) for(const b of layout.boxes) if(b.group.endsWith('-ceil')) hiddenGroups.add(b.group);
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
const doorGroup = r => 'hall-'+(r.side<0?'west':r.side>0?'east':'north');
function drawEntrance(r,cut=false) {
  inGroup(doorGroup(r),()=>entrance(r,cut));
}
// The hanging board is seen from the front or back; near edge-on it would only
// slice across the lintel, and right in front of the eye it would fill the screen.
function bladeShown(r) {
  if(!r.side || firstPerson || Math.abs(Math.cos(cameraRig.yaw))<.8) return false;
  const eye=cutaway()?.eye;
  return !eye || Math.hypot(eye.x-r.side*5.87,eye.y-4.32,eye.z-r.row-.2)>4.5;
}
function entrance(r,cut) {
  // Map the same door model onto either side wall or the garden end.
  // Frame, leaf, handles and label go down with the wall they sit in.
  const s=r.side;
  const frame=s ? new Float32Array([0,0,1,0, 0,1,0,0, s,0,0,0, s*7,0,r.row,1])
                : chain(translate(0,0,-23),scale(1,1,-1));
  const part=(base,u,y,v,w,h,d,color,light=0)=>
    draw(CUBE,chain(base,translate(u,y,v),scale(w,h,d)),rgb(color),null,light);
  const wood='#865736', brass='#efbb63';
  for(const u of (cut?[-1.72]:[-1.72,1.72])) part(frame,u,2,0,.24,4,.54,wood);
  if(!cut) part(frame,0,4.03,0,3.68,.22,.55,wood);
  if(!cut) part(frame,0,4.56,0,3.68,.88,.36,'#ffe7c4');
  part(frame,0,.015,0,3.2,.03,.56,brass);
  const leaf=chain(frame,translate(-1.6,0,0),rotY(-r.angle));
  part(leaf,1.6,1.95,0,3.18,3.9,.13,wood);
  for(const side of [-1,1]) {
    for(const y of [1,2.9]) {
      part(leaf,1.6,y,.075*side,2.78,1.65,.04,'#d7a674');
      part(leaf,1.6,y,.1*side,2.59,1.46,.025,s?'#ba8052':'#749c8b');
    }
    part(leaf,2.88,1.62,.17*side,.14,.42,.18,brass,.55);
    part(leaf,2.74,1.68,.29*side,.41,.09,.09,brass,.7);
  }
  const tex=panels[rooms.indexOf(r.name)];
  const blade=bladeShown(r);
  if(blade) {
    // A hanging board reaching into the hall, lettered on both faces.
    part(IDENTITY,s*5.87,4.32,r.row+.2,2.63,.93,.04,wood);
    for(const face of [0,1]) draw(QUAD,chain(translate(s*5.87,4.32,r.row+.2+(face?-.025:.025)),
      rotY(face*Math.PI),scale(2.55,.85,1)),null,tex,1);
  }
  // Lettering on both faces of the lintel. The hanging board covers the front
  // view; as the camera swings round, these take over.
  if(!blade || Math.abs(Math.sin(cameraRig.yaw))>.35) {
    const turn=s?-s*Math.PI/2:0;
    for(const side of [-1,1]) draw(QUAD,chain(translate(s*7-s*side*.21,4.53,s?r.row:-23+side*.21),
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
    draw(QUAD,chain(translate(m.x,.045,m.z),rotY(turn),rotX(-quarter),scale(MAT,MAT,1)),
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
    if(!p.ry && !p.rz) box(p.x,p.y,p.z,p.w,p.h,p.d,color,p.glow);
    else draw(CUBE,chain(translate(p.x,p.y,p.z),p.ry ? rotY(p.ry) : turnZ(p.rz),scale(p.w,p.h,p.d)),rgb(color),null,p.glow);
  }
}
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
    for(const end of [...wings.filter(r=>r.side===s).map(r=>r.row-1.84),21]) {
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
  }
  for(const r of wings) {
    if(r.side || !cutGarden) drawEntrance(r,r.side && cutSide(r.side) && Math.abs(zEye-r.row)<1.8);
    else inGroup('hall-north',()=>box(0,.04,-23,3.2,.08,.54,'#efbb63'));
  }
  drawMats();
  if(typeof hallCourt!=='undefined') hallCourt.draw(xEye,zEye);
  if(typeof mediaRooms!=='undefined') mediaRooms.drawPortals();
  houseMagic.hall(houseSky.hourNow());
}
function drawHouse() {
  const a=currentArea();
  if(mediaArea(a.name)) {
    drawingAt(0,0);
    if(typeof setLightView==='function') setLightView(projection);
    drawBase(-12,12,-6,6);
    drawScene(a.name);
    return;
  }
  const base=mul(projection,translate(-a.x,0,-a.z));
  if(typeof setLightView==='function') setLightView(base);
  const cut=cutaway();
  gl.uniformMatrix4fv(U.viewProj,false,base);
  drawingAt(0,0);
  drawHall(kid.x+a.x,kid.z+a.z);
  drawBase(-7,7,-23,21);
  if(typeof hallCourt!=='undefined') hallCourt.plaque();
  if(typeof houseTown!=='undefined') houseTown.draw();
  for(const r of wings) {
    if(!roomShown(r,a) || sealedOff(r,a)) continue;
    const id=areaIds[r.name];
    gl.uniformMatrix4fv(U.viewProj,false,mul(base,translate(r.x,0,r.z)));
    drawingAt(r.x,r.z);
    drawBase(...footprint(r));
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
