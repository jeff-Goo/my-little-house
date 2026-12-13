'use strict';
// Dedicated interiors share room-local coordinates. Hall portals are wall-mounted
// scene switchers, independent of the seven physical wing doors.
const mediaRooms = (() => {
  const areas = Object.freeze({
    影院: Object.freeze({name:'影院', id:'cinema', x:0, z:0}),
    网络房: Object.freeze({name:'网络房', id:'webroom', x:0, z:0}),
  });
  const portals = Object.freeze([
    Object.freeze({name:'影院', side:-1, z:15.12, color:'#864b43'}),
    Object.freeze({name:'网络房', side:1, z:15.12, color:'#326364'}),
  ]);
  const shell = Object.freeze([
    ['floor', 0,-.1,0,24,.2,12],
    ['north', 0,2.5,-5.3,24,5,.3],
    ['south', 0,2.5,6,24,5,.24],
    ['west', -12,2.5,0,.25,5,12],
    ['east', 12,2.5,0,.25,5,12],
    ['ceil', 0,5.1,0,24,.2,12],
  ].map(Object.freeze));
  const engine = name => name==='影院' && typeof houseCinema!=='undefined' ? houseCinema
    : name==='网络房' && typeof houseWebRoom!=='undefined' ? houseWebRoom : null;

  const group = (name,draw) => typeof inGroup==='function' ? inGroup(name,draw) : draw();

  function drawShell(id, palette) {
    if(typeof box!=='function') return;
    for(const [side,...dims] of shell) {
      if(side==='ceil') continue;
      group(id+'-'+side,()=>box(...dims,palette[side] || palette.wall));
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

  const portalGroup = p => 'hall-'+(p.side<0?'west':'east');
  const portalDims = p => [p.side*6.73,2.23,p.z,.12,2.55,1.56];
  const part = (x,y,z,w,h,d,color,glow=0) => ({x,y,z,w,h,d,color,glow});
  // One portal = a stepped walnut-and-brass marquee doorway on the hall wall
  // (front face never past |x| = 6.55, so the walk lane stays clear).
  function portalParts(p) {
    const s=p.side, z=p.z, X=v=>s*v, brass='#d7ad72', bright='#e5bf7d', bulb='#ffe3a3', wood='#4e2f22';
    const parts=[
      part(...portalDims(p),p.color),
      part(X(6.78),2.36,z,.08,2.9,1.98,wood),                     // outer architrave
      part(X(6.75),3.72,z,.1,.12,2.1,wood),                       // crown step 1
      part(X(6.72),3.84,z,.12,.1,1.86,brass,.4),                  // crown step 2
      part(X(6.69),4.03,z,.1,.3,.86,p.color),                     // marquee crest
      part(X(6.66),4.2,z,.08,.05,.96,bright,.65),
      part(X(6.66),3.86,z,.08,.04,.96,bright,.65),
      part(X(6.646),3.62,z,.07,.07,1.56,bright,.65),               // lintel bead
      part(X(6.644),1.02,z,.07,.07,1.42,bright,.65),
      part(X(6.7),.06,z,.16,.12,1.98,wood),                       // plinth blocks
      part(X(6.52),.012,z,.24,.024,1.5,bulb,1),                 // glowing threshold strip
    ];
    for(const k of [-2,-1,0,1,2]) parts.push(part(X(6.63),4.03,z+k*.15,.04,.07,.07,bulb,1));
    for(const dz of [-.7,.7]) parts.push(part(X(6.646),2.23,z+dz,.07,2.39,.06,brass,.4),
      part(X(6.68),2.3,z+dz*1.21,.06,2.6,.06,brass,.4));          // stepped fillet
    for(const dz of [-1.22,1.22]) parts.push(                     // twin brass sconces
      part(X(6.74),2.66,z+dz,.1,.34,.16,brass,.4),
      part(X(6.66),2.6,z+dz,.12,.05,.05,brass,.4),
      part(X(6.6),2.74,z+dz,.1,.16,.1,bulb,1),
      part(X(6.6),2.85,z+dz,.13,.04,.13,bright,.65));
    return parts;
  }
  const subtitle={影院:'PRIVATE CINEMA',网络房:'DIGITAL ATELIER'};
  function paintPlaque(p) {
    return paint(256,128,(c,w,h)=>{
      const g=c.createLinearGradient(0,0,0,h);
      g.addColorStop(0,'#2b1a14'); g.addColorStop(.5,p.color); g.addColorStop(1,'#1f130e');
      c.fillStyle=g; c.fillRect(0,0,w,h);
      c.strokeStyle='#e5bf7d'; c.lineWidth=6; c.strokeRect(4,4,w-8,h-8);
      c.strokeStyle='#8a6232'; c.lineWidth=2; c.strokeRect(13,13,w-26,h-26);
      c.fillStyle='#f6d58e';
      for(const [x,y] of [[13,13],[w-13,13],[13,h-13],[w-13,h-13]]) c.fillRect(x-4,y-4,8,8);
      c.textAlign='center'; c.textBaseline='middle';
      c.shadowColor='rgba(255,214,140,.75)'; c.shadowBlur=10;
      c.fillStyle='#fff4dc'; c.font='bold 50px "PingFang SC","Trebuchet MS",sans-serif';
      c.fillText(p.name,w/2-14,52,w-80);
      c.shadowBlur=0; c.fillStyle='#f0c987'; c.font='bold 15px "Trebuchet MS",sans-serif';
      c.fillText(subtitle[p.name] || '',w/2,96,w-40);
      c.font='bold 26px "Trebuchet MS",sans-serif'; c.fillText('↵',w-46,52);
    });
  }
  let signs, portalScenery;
  function drawPortals() {
    signs ||= new Map();
    portalScenery ||= sceneryCache();
    for(const p of portals) group(portalGroup(p),()=>{
      portalScenery(p.name,()=>portalParts(p),{layer:'upper'});
      if(typeof paint!=='function' || typeof draw!=='function') return;
      if(!signs.has(p.name)) signs.set(p.name,paintPlaque(p));
      draw(QUAD,chain(translate(p.side*6.596,2.37,p.z),rotY(-p.side*Math.PI/2),scale(1.3,.65,1)),
        null,signs.get(p.name),1);
    });
  }

  function hitPortal(ray) {
    return hitTargets(ray,portals.map(p=>{
      const dims=portalDims(p);
      dims[0]=p.side*6.65;
      dims[3]=.14;
      return {id:p.name,group:portalGroup(p),dims};
    }));
  }

  const nearbyPortal = (x,z) => portals.find(p=>Math.abs(x-p.side*6.65)<1.9 && Math.abs(z-p.z)<.92);
  const overlayOpen = () => !!(engine('影院')?.isOpen() || engine('网络房')?.isOpen());
  const leave = name => {
    if (name === '影院') engine('影院')?.close();
    if (name === '网络房') engine('网络房')?.close();
  };

  return Object.freeze({areas,shell,engine,group,drawShell,staticScenery,sceneryCache,walkable,hitTargets,drawPortals,
    hitPortal,nearbyPortal,overlayOpen,leave});
})();
