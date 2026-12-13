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
  return name===hall.name ? hall : wings.find(r=>r.name===name);
}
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
  if(inRoom()) return;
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
function clickDoor(e) {
  // Follow the moving leaf. A ray through the empty opening should reach the floor.
  const area=currentArea();
  const inverse=new DOMMatrix(projection).inverse();
  const x=2*e.clientX/canvas.clientWidth-1, y=1-2*e.clientY/canvas.clientHeight;
  function rayPoint(z) {
    const p=inverse.transformPoint({x,y,z,w:1});
    return {x:p.x/p.w+area.x,y:p.y/p.w,z:p.z/p.w+area.z};
  }
  const start=rayPoint(-1), end=rayPoint(1);
  for(const r of wings) {
    if(area!==hall && area!==r) continue;
    const c=Math.cos(r.angle), s=Math.sin(r.angle);
    function local(p) {
      const [u,v]=doorway(r,p.x,p.z);
      return {along:(u+1.6)*c+v*s, across:v*c-(u+1.6)*s};
    }
    const a=local(start), b=local(end);
    const t=a.across/(a.across-b.across);
    if(!(t>0 && t<1)) continue;
    const along=mix(a.along,b.along,t), height=mix(start.y,end.y,t);
    if(along>=0 && along<=3.2 && height>=0 && height<=3.9) {
      toggleDoor(r);
      return true;
    }
  }
  return false;
}

function drawEntrance(r,cut=false) {
  // Map the same door model onto either side wall or the garden end.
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
  if(s && !firstPerson) {
    sign(tex,s*5.87,4.32,r.row+.2,2.55,.85);
  } else {
    const turn=s?-s*Math.PI/2:0;
    for(const side of [-1,1]) draw(QUAD,chain(translate(s*7-s*side*.21,4.53,s?r.row:-23+side*.21),
      rotY(turn+(side<0?Math.PI:0)),scale(2.5,.82,1)),null,tex,1);
  }
}
function drawHall(xEye,zEye) {
  const cutGarden=!firstPerson && zEye< -22.45;
  const cutSide=s=>!firstPerson && Math.abs(xEye-s*7)<.85;
  for(let i=0;i<14;i++) box(i-6.5,-.11,-1,1,.22,44,i%2?'#dca978':'#d5a171');
  box(0,.01,-1,5,.02,40,'#ffdea3');
  box(0,.025,-1,4.72,.02,39.7,world?.rug || '#42736c');
  for(const x of [-2.14,2.14]) box(x,.04,-1,.04,.01,39.3,'#f1cb92');
  for(const s of [-1,1]) {
    let start=-23;
    for(const end of [...wings.filter(r=>r.side===s).map(r=>r.row-1.84),21]) {
      const z=(start+end)/2,d=end-start;
      if(cutSide(s) && start>zEye) {start=end+3.68;continue;}
      box(s*7,2.5,z,.36,5,d,'#ffeace');
      box(s*6.79,.19,z,.1,.38,d,'#895737');
      box(s*6.79,4.84,z,.14,.32,d,'#ae774c');
      box(s*6.65,3,z,.22,1,.44,'#ffd895',1);
      for(const y of [2.46,3.54]) box(s*6.65,y,z,.32,.1,.54,'#986239');
      start=end+3.68;
    }
    if(!cutGarden) box(s*4.42,2.5,-23,5.16,5,.36,'#fce0b9');
    for(const z of [-21,-8,6,18]) {
      const x=s*5.6;
      box(x,.43,z,.85,.86,.85,'#ad6245');
      box(x,.84,z,.98,.14,.98,'#d79063');
      for(let j=0;j<4;j++) box(x+.25*Math.sin(j*2),1.25+j*.24,z+.24*Math.cos(j*2),
        .73,.72,.72,j%2?'#62874c':'#416845');
    }
  }
  if(firstPerson) {
    ceiling(-7,7,-23,21,'#ffeace');
    box(0,2.5,21,14,5,.36,'#ffeace');
  }
  for(const r of wings) {
    if(r.side || !cutGarden) drawEntrance(r,r.side && cutSide(r.side) && Math.abs(zEye-r.row)<1.8);
    else box(0,.04,-23,3.2,.08,.54,'#efbb63');
  }
  houseMagic.hall(houseCore.clock.hours());
}
function drawHouse() {
  const a=currentArea();
  const base=mul(projection,translate(-a.x,0,-a.z));
  gl.uniformMatrix4fv(U.viewProj,false,base);
  drawHall(kid.x+a.x,kid.z+a.z);
  for(const r of wings) {
    // The third-person camera looks north. Sibling rooms on the same side sit
    // behind solid walls (and 音乐室's south wall at z=-11 pokes into 游戏室).
    if(!firstPerson && a.side && r.side===a.side && r!==a) continue;
    if(firstPerson && r!==a && !r.angle) continue;
    if(!firstPerson && a===hall && !r.angle && r.side && Math.abs(kid.x-r.side*7)>5) continue;
    if(!firstPerson && Math.abs(kid.z+a.z-r.z)>29 && r!==a) continue;
    gl.uniformMatrix4fv(U.viewProj,false,mul(base,translate(r.x,0,r.z)));
    if(r.name==='游戏室') {
      drawRoom();
      machines.forEach(drawMachine);
      if(firstPerson) typeof gameRoomDecor!=='undefined' ? gameRoomDecor.drawCeiling() : ceiling(-WALL,WALL,BACK,6,'#6874ac');
    } else if(r.name==='照片厅') {
      drawGallery();
      if(firstPerson) drawIndoors();
      continue;
    } else {
      drawScene(r.name);
      for(const side of [-1,1]) if(side!==-r.side || !r.side)
        box(side*12,2.5,0,.25,5,12,'#e1ba91');
      if(!r.side) continue;
    }
    const half=r.name==='游戏室'?WALL:12;
    if(firstPerson || kid.z+a.z>r.z+6.4) box(0,2.5,6,2*half,5,.24,'#e6c399');
  }
  gl.uniformMatrix4fv(U.viewProj,false,projection);
}
