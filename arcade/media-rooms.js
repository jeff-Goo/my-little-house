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

  function staticScenery(factory) {
    let batch;
    return () => {
      if(typeof drawBatch==='function' && typeof createStaticBatch==='function' &&
        (typeof structureLog==='undefined' || !structureLog)) {
        batch ||= createStaticBatch(factory);
        if(batch) { drawBatch(batch); return; }
      }
      if(typeof box==='function') for(const p of factory) box(p.x,p.y,p.z,p.w,p.h,p.d,p.color,p.glow);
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
  let signs;
  function drawPortals() {
    signs ||= new Map();
    for(const p of portals) inGroup(portalGroup(p),()=>{
      box(...portalDims(p),p.color);
      for(const z of [-.7,.7]) box(p.side*6.646,2.23,p.z+z,.07,2.39,.06,'#d7ad72',.4);
      box(p.side*6.643,3.38,p.z,.07,.07,1.42,'#e5bf7d',.65);
      box(p.side*6.644,1.02,p.z,.07,.07,1.42,'#e5bf7d',.65);
      if(!signs.has(p.name)) signs.set(p.name,paint(256,128,(c,w,h)=>{
        label(c,w,h,[[p.name,64,47],['↵',103,24]],p.color);
      }));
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

  return Object.freeze({areas,shell,engine,group,drawShell,staticScenery,walkable,hitTargets,drawPortals,
    hitPortal,nearbyPortal,overlayOpen,leave});
})();
