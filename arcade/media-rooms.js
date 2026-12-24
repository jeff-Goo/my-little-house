'use strict';
// Dedicated interiors keep room-local coordinates (cinema.js and webroom.js never
// change). Both are real 1F rooms behind real doors in the manor's walls. 影院
// is west of the rotunda (origin (-22, 9), its door at local x = +12, through the
// 暗光廊道, cinema-foyer.js); 网络房 ends the east wing (origin (30, -3.5), its
// door at local x = -12, a woven mat and a DIGITAL ATELIER transom inside).
// The old floating wall portals are gone: nearbyPortal / hitPortal answer null.
const mediaRooms = (() => {
  const areas = Object.freeze({
    影院: Object.freeze({name:'影院', id:'cinema', x:-22, y:0, z:9, side:-1, row:9, door:12, dx:-10, dz:9}),
    网络房: Object.freeze({name:'网络房', id:'webroom', x:30, y:0, z:-3.5, side:1, row:-3.5, door:-12, dx:18, dz:-3.5}),
  });
  const DOOR_HALF = 1.84;
  const shell = Object.freeze([
    ['floor', 0,-.1,0,24,.2,12],
    ['north', 0,2.5,-5.3,24,5,.3],
    ['south', 0,2.5,6,24,5,.24],
    ['west', -12,2.5,0,.25,5,12],
    ['east', 12,2.5,0,.25,5,12],
    ['ceil', 0,5,0,24,.2,12],
  ].map(Object.freeze));
  const engine = name => name==='影院' && typeof houseCinema!=='undefined' ? houseCinema
    : name==='网络房' && typeof houseWebRoom!=='undefined' ? houseWebRoom : null;
  // The hall-side wall of each room, split round its door (the hall's door frame
  // fills the gap): 影院 east, 网络房 west.
  const doorSide = name => name==='影院' ? 'east' : name==='网络房' ? 'west' : null;
  function shellFor(name) {
    const side=doorSide(name);
    if(!side) return shell;
    const x=side==='east' ? 12 : -12, half=(6-DOOR_HALF)/2, mid=DOOR_HALF+half;
    return Object.freeze(shell.flatMap(entry=>entry[0]!==side ? [entry]
      : [Object.freeze([side,x,2.5,-mid,.25,5,2*half]), Object.freeze([side,x,2.5,mid,.25,5,2*half])]));
  }
  const nameOfId = id => id==='cinema' ? '影院' : id==='webroom' ? '网络房' : null;
  // Walls the rooms add round their doors (cinema-foyer.js), for colliders.js.
  function extraWalls(name) {
    if(name!=='影院' || typeof cinemaFoyer==='undefined') return [];
    return [...cinemaFoyer.WALLS.slice(0,4).map(d=>['east',...d]),['ceil',...cinemaFoyer.WALLS[4]],['ceil',...cinemaFoyer.CEILING]];
  }

  // The room's own dressing of its door wall would hang across the doorway
  // (cinema.js east posters and sconces, webroom.js west bookshelves). Drawn in
  // its place: the cinema foyer, and the web room's threshold. Once per drawRoom.
  let swapped=new Set();
  const swaps={
    'cinema-east':()=>{ if(typeof cinemaFoyer!=='undefined') cinemaFoyer.draw(); },
    'webroom-west':()=>drawThreshold(),
  };
  const group = (name,draw) => {
    if(swaps[name]) {
      if(swapped.has(name)) return;
      swapped.add(name);
      return typeof inGroup==='function' ? inGroup(name,swaps[name]) : swaps[name]();
    }
    return typeof inGroup==='function' ? inGroup(name,draw) : draw();
  };

  function drawShell(id, palette) {
    swapped=new Set();
    if(typeof box!=='function') return;
    for(const [side,...dims] of shellFor(nameOfId(id))) {
      if(side==='ceil') continue;
      (typeof inGroup==='function' ? inGroup : (_g,fn)=>fn())(id+'-'+side,()=>box(...dims,palette[side] || palette.wall));
    }
  }

  // Static parts become one VBO per wall group (one draw per material). Without
  // GL batching (structure logs, bare VMs) every part is drawn on its own, and
  // rotated parts (rx / ry / rz, same order as createStaticBatch) keep their tilt.
  const rotZ = a => new Float32Array([Math.cos(a),Math.sin(a),0,0, -Math.sin(a),Math.cos(a),0,0, 0,0,1,0, 0,0,0,1]);
  function drawPart(p, opts) {
    if(!(p.rx || p.ry || p.rz) || typeof draw!=='function' || typeof CUBE==='undefined')
      return box(p.x,p.y,p.z,p.w,p.h,p.d,p.color,p.glow,opts);
    draw(CUBE,chain(translate(p.x,p.y,p.z),rotZ(p.rz || 0),rotY(p.ry || 0),rotX(p.rx || 0),scale(p.w,p.h,p.d)),
      rgb(p.color),null,p.glow || 0,opts);
  }
  function staticScenery(factory, opts) {
    let batch;
    return () => {
      if(typeof drawBatch==='function' && typeof createStaticBatch==='function' &&
        (typeof structureLog==='undefined' || !structureLog)) {
        batch ||= createStaticBatch(factory);
        if(batch) { drawBatch(batch); return; }
      }
      if(typeof box==='function') for(const p of factory) drawPart(p, opts);
    };
  }
  // Lazily built, cached static batches by key (e.g. 'west-dim').
  function sceneryCache() {
    const cache=new Map();
    return (key,build,opts) => {
      if(!cache.has(key)) cache.set(key,staticScenery(build(),opts));
      cache.get(key)();
    };
  }

  function walkable(name,x,z) {
    // East of the seats the cinema is its entrance corridor (cinema-foyer.js).
    if(name==='影院' && typeof cinemaFoyer!=='undefined') {
      const foyer=cinemaFoyer.walkable(x,z);
      if(foyer!==null) return foyer;
    }
    return Math.abs(x)<=11.45 && z>=-4.65 && z<=5.4 &&
      !engine(name)?.obstacles.some(([cx,,cz,w,,d])=>
        Math.abs(x-cx)<w/2+.38 && Math.abs(z-cz)<d/2+.38);
  }

  function hitTargets(ray, targets) {
    if(!ray?.origin || !ray.direction) return null;
    let closest=null;
    for(const {id,group,dims:[x,y,z,w,h,d]} of targets) {
      if(group && typeof cutaway==='function' && cutaway()?.hiddenGroups.has(group)) continue;
      const min={x:x-w/2,y:y-h/2,z:z-d/2}, max={x:x+w/2,y:y+h/2,z:z+d/2};
      const t=typeof rayEnter==='function' ? rayEnter(ray.origin,ray.direction,min,max)
        : typeof houseColliders!=='undefined' ? houseColliders.rayBox(ray.origin,ray.direction,{min,max})?.tMin : null;
      if(t>0 && t<1 && (!closest || t<closest.t)) closest={id,t};
    }
    return closest;
  }

  const part = (x,y,z,w,h,d,color,glow=0) => ({x,y,z,w,h,d,color,glow});
  // 网络房 threshold, room-local: the west wall either side of the door in walnut
  // panels with short floating shelves and globe sconces, a woven entrance mat on
  // the floor and a glowing DIGITAL ATELIER transom over the door, inside.
  function thresholdParts() {
    const X=-11.86, walnut='#5a3a2a', walnutHi='#7a5238', brass='#d7ad72', warm='#ffe3b0', teal='#2f6f73';
    const books=['#c34339','#4094ac','#e0b45a','#7d5aa6','#f0e2c8'];
    const p=[];
    for(const f of [-1,1]) {
      const zc=f*(DOOR_HALF+(6-DOOR_HALF)/2), dz=6-DOOR_HALF;
      p.push(part(X+.02,1.0,zc,.06,.05,dz-.1,walnutHi), part(X+.03,.5,zc,.04,.9,dz-.1,walnut));
      for(const y of [1.8,2.6]) {
        p.push(part(X+.17,y,f*3.6,.3,.05,2.2,walnutHi), part(X+.33,y+.005,f*3.6,.02,.06,2.2,brass,.45));
        for(let k=0;k<11;k++) p.push(part(X+.17,y+.14+(k%3)*.03,f*3.6-1+k*.19,.2,.24+(k%3)*.06,.1,books[(k+Math.round(y*3))%5]));
      }
      p.push(part(X+.04,2.9,f*2.25,.05,.3,.16,brass,.3), part(X+.2,2.92,f*2.25,.2,.2,.2,warm,1));
      p.push(part(X+.035,2.5,f*(DOOR_HALF+.08),.06,5,.12,walnutHi));
    }
    // Woven mat, teal and walnut, just inside the door.
    p.push(part(-10.9,.012,0,1.6,.016,2.6,'#86634d'), part(-10.9,.027,0,1.44,.014,2.44,teal));
    for(let k=0;k<6;k++) p.push(part(-10.9,.041,-1.05+k*.42,1.3,.014,.06,'#e0b45a',.2));
    // Transom glow over the door (lettering on top).
    p.push(part(X+.04,4.45,0,.06,.62,2.9,walnut), part(X+.08,4.45,0,.02,.5,2.7,'#1f3436'));
    return p;
  }
  let thresholdScenery, transomTex;
  function drawThreshold() {
    if(typeof box!=='function') return;
    thresholdScenery ||= sceneryCache();
    thresholdScenery('threshold',thresholdParts,{layer:'upper'});
    if(typeof paint!=='function' || typeof draw!=='function' || typeof QUAD==='undefined') return;
    transomTex ||= paint(512,96,(c,w,h)=>{
      c.fillStyle='#1f3436'; c.fillRect(0,0,w,h);
      c.textAlign='center'; c.textBaseline='middle';
      c.shadowColor='rgba(120,240,230,.85)'; c.shadowBlur=14;
      c.fillStyle='#bff6ff'; c.font='bold 44px "Trebuchet MS",sans-serif';
      c.fillText('DIGITAL ATELIER',w/2,h/2+2,w-30);
    });
    draw(QUAD,chain(translate(-11.72,4.45,0),rotY(Math.PI/2),scale(2.6,.48,1)),null,transomTex,1);
  }

  // The floating wall portals are gone (real doors in house.js): kept as no-ops so
  // older callers (home.js scenePrompt / useScene) find nothing to walk into.
  const drawPortals = () => {};
  const hitPortal = () => null;
  const nearbyPortal = () => null;
  const overlayOpen = () => !!(engine('影院')?.isOpen() || engine('网络房')?.isOpen() ||
    (typeof houseStereo !== 'undefined' && houseStereo.isOpen?.()));
  // Parks and holds the room's screen (cinema.js / webroom.js leaveRoom); a film survives the walk.
  const leave = name => {
    if (name !== '影院' && name !== '网络房') return;
    const screen = engine(name);
    if (screen?.leaveRoom) screen.leaveRoom(); else screen?.close?.();
  };

  return Object.freeze({areas,shell,shellFor,extraWalls,doorSide,DOOR_HALF,engine,group,drawShell,staticScenery,sceneryCache,
    walkable,hitTargets,drawPortals,drawThreshold,hitPortal,nearbyPortal,overlayOpen,leave});
})();
