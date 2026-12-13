'use strict';

const houseCinema = (() => {
  const screen={id:'screen',group:'cinema-north',dims:[0,2.92,-4.99,9.25,3.65,.09]};
  const rows=[-.95,1.15,3.25];
  const obstacles=Object.freeze(rows.flatMap((z,row)=>{
    const height=1.375+row*.16;
    return [-1,1].map(side=>Object.freeze([side*4.12,height/2,z,5.75,height,1.38]));
  }));
  const part=(x,y,z,w,h,d,color,glow=0,rz=0,ry=0)=>({x,y,z,w,h,d,color,glow,rz,ry});
  const C={velvet:'#6e1b28',velvetDeep:'#521420',velvetHi:'#8a2634',walnut:'#4a2a1e',walnutHi:'#6b4029',
    brass:'#c9984f',brassHi:'#e8c27a',amber:'#ffc27a',cushion:'#7a2433',tuft:'#561620',riser:'#2e1a20'};
  // Light-emitting materials share one glow so they merge into few draws; dim
  // variants are separate cached batches, so dimming costs no extra draw.
  const shine=(dim,on,off=on*.3)=>dim?off:on;

  // Floor: tiered velvet seats, woven aisle runner and the low stage apron.
  function floorParts() {
    const parts=[];
    for(const [row,z] of rows.entries()) {
      const riser=.12+row*.16;
      for(const side of [-1,1]) {
        parts.push(part(side*4.12,riser/2,z,5.75,riser,1.38,C.riser),
          part(side*4.12,riser+.006,z-.06,5.6,.012,1.18,'#3a1c26'),            // carpet tread
          part(side*4.12,riser-.015,z-.675,5.75,.03,.03,C.brass,.35));        // brass nosing
        for(let seat=0;seat<4;seat++) {
          const x=side*(2.03+seat*1.35), y=riser;
          parts.push(
            part(x,y+.11,z+.06,.86,.22,.66,'#24121a'),                        // plinth
            part(x,y+.33,z-.02,1.05,.2,.82,C.cushion),                        // seat cushion
            part(x,y+.31,z-.42,1.03,.16,.08,C.velvetHi),                      // front roll
            part(x,y+.44,z-.04,.88,.04,.66,C.velvetHi),                       // tufted top
            part(x,y+.78,z+.37,1.08,.8,.2,C.velvetDeep),                      // backrest shell
            part(x,y+.8,z+.255,.88,.66,.04,C.velvetHi),                       // tufted panel
            part(x,y+.64,z+.232,.84,.022,.012,C.tuft),
            part(x,y+.88,z+.232,.84,.022,.012,C.tuft),
            part(x,y+1.185,z+.37,.94,.13,.22,C.cushion),                      // stepped headrest
            part(x,y+1.17,z+.25,.7,.07,.02,C.velvetHi));
          for(const k of [-1,0,1]) parts.push(part(x+k*.27,y+.76,z+.231,.035,.035,.012,C.brass,.35));
          const arm=x+side*.6;                                                // outer armrest
          parts.push(part(arm,y+.38,z,.13,.3,.78,C.walnut),part(arm,y+.55,z-.02,.17,.04,.84,C.walnutHi));
          if(seat===0) {                                                      // aisle-end arm + medallion
            const inner=x-side*.6;
            parts.push(part(inner,y+.38,z,.13,.3,.78,C.walnut),part(inner,y+.55,z-.02,.17,.04,.84,C.walnutHi),
              part(inner-side*.072,y+.36,z-.1,.014,.16,.16,C.brassHi,.6,Math.PI/4));
          }
        }
        parts.push(part(side*1.31,riser*.5,z-.69,.1,.05,.02,C.amber,1));      // aisle step light
      }
    }
    // Woven burgundy-and-gold runner with brass edges and diamond medallions.
    parts.push(part(0,.012,.55,2.2,.024,10.5,'#4e1520'),
      part(0,.02,.55,1.9,.016,10.3,C.cushion));
    for(const s of [-1,1]) parts.push(part(s*.9,.026,.55,.05,.012,10.3,'#b8863a',.2),
      part(s*1.11,.028,.55,.025,.02,10.5,C.brass,.35));
    for(let z=-4.2;z<=5.4;z+=.8) parts.push(part(0,.03,z,.3,.01,.3,'#b8863a',.2,0,Math.PI/4),
      part(0,.034,z,.12,.01,.12,'#4e1520',0,0,Math.PI/4));
    for(let z=-4.3;z<=5.5;z+=1.4) for(const s of [-1,1]) parts.push(part(s*1.11,.04,z,.05,.02,.05,C.amber,1));
    // Stage apron under the screen: shallow, below the screen opening.
    parts.push(part(0,.29,-4.97,10.6,.58,.36,'#2a141c'),
      part(0,.585,-4.79,10.6,.03,.05,C.brass,.35),
      part(0,.3,-4.785,10.2,.04,.02,C.amber,1));
    return parts;
  }

  // North: proscenium. Nothing may stand in front of the screen opening
  // (|x| < 4.86, .93 < y < 4.91); the inner bevel sits flush behind its glass.
  function northParts(dim) {
    const parts=[
      part(-4.74,2.92,-5.0,.2,3.95,.09,C.brass,shine(dim,.35,.15)),            // flush inner bevel
      part(4.74,2.92,-5.0,.2,3.95,.09,C.brass,shine(dim,.35,.15)),
      part(0,4.83,-5.0,9.68,.12,.09,C.brass,shine(dim,.35,.15)),
      part(0,1.01,-5.0,9.68,.14,.09,C.brass,shine(dim,.35,.15)),
      part(-5.0,2.9,-4.93,.26,4.1,.2,C.walnut),part(5.0,2.9,-4.93,.26,4.1,.2,C.walnut),
      part(0,4.955,-4.93,10.26,.08,.2,C.walnut),part(0,.86,-4.93,10.26,.14,.2,C.walnut),
      part(-4.88,2.9,-4.83,.03,4.0,.03,C.brassHi,shine(dim,.6)),part(4.88,2.9,-4.83,.03,4.0,.03,C.brassHi,shine(dim,.6)),
      part(0,4.955,-4.77,10.6,.075,.14,C.velvetDeep),                          // valance band
      part(0,4.955,-4.69,3.2,.05,.02,C.brassHi,shine(dim,.9,.5)),             // marquee strip
    ];
    for(const s of [-1,1]) {
      // Pleated curtains: alternating depth and tone read as deep folds.
      for(let i=0;i<9;i++) {
        const x=s*(5.2+i*.13), deep=i%2;
        parts.push(part(x,2.33,deep?-4.9:-4.98,.15,4.55,deep?.22:.16,i%3===1?C.velvetHi:deep?C.velvet:C.velvetDeep));
      }
      parts.push(part(s*5.72,1.55,-4.78,1.18,.11,.06,C.brass,shine(dim,.5,.2)),     // tieback
        part(s*6.26,1.42,-4.76,.08,.28,.08,C.brassHi,shine(dim,.6)),
        part(s*6.26,1.24,-4.76,.12,.1,.1,C.brass,shine(dim,.5,.2)));
      // Stepped scalloped pelmet over each curtain.
      [[.36,5.08],[.52,5.38],[.66,5.68],[.52,5.98],[.36,6.24]].forEach(([h,x])=>{
        parts.push(part(s*x,5-h/2,-4.76,.3,h,.16,C.velvetDeep),
          part(s*x,5-h-.015,-4.68,.28,.03,.02,C.brassHi,shine(dim,.6)));
      });
      // Art-deco sunburst crest in each upper corner.
      parts.push(part(s*6.75,4.5,-5.08,.6,.6,.06,C.walnut,0,Math.PI/4));
      for(const a of [-.9,-.45,0,.45,.9]) parts.push(part(s*6.75+Math.sin(a)*.18,4.5+Math.cos(a)*.18,-5.04,.04,.36,.03,C.brassHi,shine(dim,.6),-a));
      parts.push(part(s*6.75,4.5,-5.03,.14,.14,.04,C.amber,shine(dim,1,.6),Math.PI/4));
      // Poster frame + picture light.
      parts.push(...posterFrame(s*7.8,2.6,-5.1,0,dim));
    }
    return parts;
  }

  // A brass-trimmed walnut poster frame; facing +z (north) or ±x (side walls).
  function posterFrame(x,y,z,side,dim) {
    const ry=side ? -side*Math.PI/2 : 0, out=side ? [-side,0] : [0,1];
    const at=(o)=>side ? [x+out[0]*o,z] : [x,z+o];
    const [fx,fz]=at(0), [bx,bz]=at(.03), [lx,lz]=at(.26), [ax,az]=at(.12);
    return [
      part(fx,y,fz,1.62,2.27,.1,C.walnut,0,0,ry),
      part(bx,y,bz,1.46,2.11,.06,C.brass,shine(dim,.35,.15),0,ry),
      part(ax,y+1.3,az,.06,.06,.26,C.brass,shine(dim,.35,.15),0,ry),
      part(lx,y+1.26,lz,.72,.09,.14,C.brass,shine(dim,.35,.15),0,ry),
      part(lx,y+1.2,lz,.64,.03,.1,'#ffe0a0',shine(dim,1,.45),0,ry),
    ];
  }

  // Side walls: posters and art-deco fan sconces that dim with the house lights.
  function sideParts(s,dim) {
    const parts=posterFrame(s*11.83,2.6,.5,s,dim);
    for(const z of [-3.3,-1.35,2.35,4.4]) {
      parts.push(part(s*11.84,2.9,z,.05,.56,.24,C.brass,shine(dim,.35,.15)),
        part(s*11.78,2.72,z,.08,.06,.3,C.walnut),
        part(s*11.73,2.98,z,.1,.4,.26,'#ffd9a0',shine(dim,1,.25)),            // frosted glass fan
        part(s*11.72,3.2,z,.12,.05,.3,C.brassHi,shine(dim,.6,.2)),
        part(s*11.72,2.76,z,.12,.05,.22,C.brassHi,shine(dim,.6,.2)));
    }
    parts.push(part(s*11.82,1.0,0,.06,.05,11.6,C.walnutHi),                    // chair rail
      part(s*11.804,1.03,0,.04,.015,11.6,C.brass,shine(dim,.35,.15)));
    return parts;
  }

  // South: vintage projection booth window with film reels and a brass plaque.
  function southParts(dim) {
    const parts=[
      part(0,3.6,5.8,2.5,1.6,.12,C.walnut),
      part(0,3.6,5.74,2.2,1.3,.04,'#2a1810'),
      part(0,3.65,5.715,1.8,.94,.02,'#ffb45a',shine(dim,.85,.7)),
      part(0,3.05,5.7,2.3,.1,.26,C.walnutHi),
      part(0,4.37,5.74,2.6,.1,.12,C.brass,shine(dim,.35,.15)),
      part(0,2.72,5.83,1.0,.26,.04,C.brass,shine(dim,.5,.3)),
      part(0,3.36,5.69,.14,.14,.02,'#fff1c4',1,Math.PI/4),                     // lens port
    ];
    for(const rx of [-.42,.42]) {
      parts.push(part(rx,3.74,5.7,.48,.48,.012,'#2a1810',0,0),part(rx,3.74,5.7,.48,.48,.012,'#2a1810',0,Math.PI/4));
      for(const a of [0,Math.PI/3,2*Math.PI/3]) parts.push(part(rx,3.74,5.694,.04,.4,.01,'#4a2a1e',0,a));
      parts.push(part(rx,3.74,5.69,.08,.08,.01,C.brassHi,.6,Math.PI/4));
    }
    for(const x of [-1.32,1.32]) parts.push(part(x,3.6,5.76,.08,1.66,.16,C.brass,shine(dim,.35,.15)));
    return parts;
  }

  // Ceiling: velvet coffers, gold cove light, and starlight when the house dims.
  function ceilingParts(dim) {
    const parts=[part(0,5.1,0,24,.2,12,dim?'#160d15':'#2b1a24')];
    const rib=dim?'#2a1620':'#3e2430';
    for(let x=-9;x<=9;x+=3) parts.push(part(x,4.955,.55,.16,.09,10.5,rib));
    for(const z of [-3,0,3]) parts.push(part(0,4.955,z,23.7,.09,.16,rib));
    for(let x=-9;x<=9;x+=3) for(const z of [0,3]) parts.push(part(x,4.87,z,.14,.03,.14,C.brass,shine(dim,.5,.2),0,Math.PI/4));
    for(const s of [-1,1]) parts.push(part(s*11.6,4.93,0,.1,.06,11.4,C.amber,shine(dim,.85,.22)),
      part(s*11.68,4.97,0,.18,.04,11.6,C.walnut));
    parts.push(part(0,4.93,5.6,22.8,.06,.1,C.amber,shine(dim,.85,.22)));
    if(dim) for(let i=0;i<64;i++) {
      const x=Math.sin(i*12.9898)*43758.5453%1, z=Math.sin(i*78.233)*12543.17%1;
      const size=i%5===0 ? .05 : .03;
      parts.push(part(x*11.2,4.996,.3+z*5.0,size,.006,size,i%7===0?'#ffe0a6':'#fff6e4',1));
    }
    return parts;
  }

  const posterArt=[
    ['七色光庭','THE SEVEN-HUED COURT',(c,w,h)=>{
      sky(c,h,['#14123a','#2f2464','#5a3a6e']);
      const rain=['#ff6b6b','#ffa94d','#ffe066','#69db7c','#4dabf7','#748ffc','#da77f2'];
      rain.forEach((color,i)=>{
        c.globalAlpha=.55; c.fillStyle=color; c.beginPath();
        c.moveTo(w/2-14+i*4,98); c.lineTo(18+i*34,300); c.lineTo(48+i*34,300); c.closePath(); c.fill();
      });
      c.globalAlpha=1; poly(c,w/2,86,46,8,'#ffd76a'); poly(c,w/2,86,30,8,'#fff3c4');
      c.fillStyle='#2a1d3e'; c.fillRect(0,292,w,20);
      stars(c,w,70,22);
    }],
    ['山脚风车','WINDMILL AT THE FOOTHILL',(c,w,h)=>{
      sky(c,h,['#2c2456','#8a4f7d','#f29e6b']);
      stars(c,w,110,26);
      c.fillStyle='#f7d9a0'; c.beginPath(); c.arc(196,108,18,0,7); c.fill();
      hill(c,w,250,'#3e2f55'); hill(c,w,280,'#2a2140');
      c.fillStyle='#c8372d'; c.beginPath(); c.moveTo(112,284); c.lineTo(122,176); c.lineTo(142,176); c.lineTo(152,284); c.fill();
      c.fillStyle='#ffd27a'; c.fillRect(126,236,12,16);
      c.save(); c.translate(132,172); c.fillStyle='#f5e6c8';
      for(let i=0;i<4;i++) { c.rotate(Math.PI/2+.3*(i?0:1)); c.fillRect(-6,-88,12,82); }
      c.restore(); c.fillStyle='#7a1f1a'; c.beginPath(); c.arc(132,172,8,0,7); c.fill();
    }],
    ['露珠花圃','DEWDROP GARDEN',(c,w,h)=>{
      sky(c,h,['#0b1530','#14284a','#1f3a4c']);
      stars(c,w,180,40);
      c.fillStyle='#1d3a2a'; c.fillRect(0,250,w,62);
      [['#ff8fb1',60,200],['#ffd76a',128,172],['#9be7ff',196,210],['#c3a6ff',92,232],['#ffb38a',168,240]].forEach(([color,x,y])=>{
        c.strokeStyle='#4e9a5c'; c.lineWidth=4; c.beginPath(); c.moveTo(x,y); c.lineTo(x+4,300); c.stroke();
        c.shadowColor=color; c.shadowBlur=18; c.fillStyle=color;
        for(let k=0;k<6;k++) { c.beginPath(); c.arc(x+Math.cos(k)*13,y+Math.sin(k)*13,10,0,7); c.fill(); }
        c.fillStyle='#fff8dc'; c.beginPath(); c.arc(x,y,7,0,7); c.fill(); c.shadowBlur=0;
      });
      c.fillStyle='#e8fbff'; for(let i=0;i<14;i++) { c.beginPath(); c.arc(20+i*17,262+(i*37)%40,2.5,0,7); c.fill(); }
    }],
    ['晚安钢琴','GOODNIGHT, PIANO',(c,w,h)=>{
      sky(c,h,['#0d0f2a','#1f2352','#3a3466']);
      stars(c,w,160,30);
      c.shadowColor='#fff2c4'; c.shadowBlur=30; c.fillStyle='#fff2c4';
      c.beginPath(); c.arc(170,92,40,0,7); c.fill(); c.shadowBlur=0;
      c.fillStyle='#1f2352'; c.beginPath(); c.arc(186,82,36,0,7); c.fill();
      c.fillStyle='#f4efe2'; c.fillRect(14,236,w-28,64);
      c.fillStyle='#1a1424';
      for(let i=1;i<14;i++) c.fillRect(14+i*16.3,236,1.5,64);
      for(const i of [1,2,4,5,6,8,9,11,12,13]) c.fillRect(14+i*16.3-5,236,10,38);
      c.fillStyle='#ffe7a8'; c.font='bold 34px serif'; c.textAlign='center';
      [['♪',60,190],['♫',110,150],['♩',196,180],['♬',60,120]].forEach(([n,x,y])=>c.fillText(n,x,y));
    }],
  ];
  function sky(c,h,colors) {
    const g=c.createLinearGradient(0,0,0,h);
    colors.forEach((color,i)=>g.addColorStop(i/(colors.length-1),color));
    c.fillStyle=g; c.fillRect(0,0,256,h);
  }
  function stars(c,w,maxY,n) {
    c.fillStyle='#fff6dc';
    for(let i=0;i<n;i++) c.fillRect((i*97)%w,14+(i*53)%maxY,i%4?1.5:2.5,i%4?1.5:2.5);
  }
  function hill(c,w,y,color) {
    c.fillStyle=color; c.beginPath(); c.moveTo(0,312);
    for(let x=0;x<=w;x+=16) c.lineTo(x,y-Math.sin(x/40+y)*18);
    c.lineTo(w,312); c.closePath(); c.fill();
  }
  function poly(c,x,y,r,n,color) {
    c.fillStyle=color; c.beginPath();
    for(let i=0;i<n;i++) c.lineTo(x+r*Math.cos(i*2*Math.PI/n+Math.PI/n),y+r*Math.sin(i*2*Math.PI/n+Math.PI/n));
    c.closePath(); c.fill();
  }
  function paintPoster([title,english,art]) {
    return paint(256,384,(c,w,h)=>{
      c.fillStyle='#120c10'; c.fillRect(0,0,w,h);
      art(c,w,312);
      c.fillStyle='#1b1016'; c.fillRect(0,300,w,84);
      c.strokeStyle='#d9ad62'; c.lineWidth=5; c.strokeRect(6,6,w-12,h-12);
      c.strokeStyle='#7a5a2e'; c.lineWidth=1.5; c.strokeRect(14,14,w-28,h-28);
      c.textAlign='center'; c.textBaseline='middle';
      c.fillStyle='#f6d58e'; c.font='bold 38px "PingFang SC","Songti SC",serif';
      c.fillText(title,w/2,334,w-36);
      c.fillStyle='#c99a5a'; c.font='bold 12px "Trebuchet MS",sans-serif';
      c.fillText(english+'  ·  七扇门影业',w/2,366,w-36);
    });
  }
  // [x, y, z, facing side (0 = north wall), group]
  const posterSpots=[[-7.8,2.6,-5.035,0,'cinema-north'],[7.8,2.6,-5.035,0,'cinema-north'],
    [-11.765,2.6,.5,-1,'cinema-west'],[11.765,2.6,.5,1,'cinema-east']];
  let posters, scenery;
  function drawPoster(i,dimmed) {
    const [x,y,z,side]=posterSpots[i];
    const model=chain(translate(x,y,z),rotY(side ? -side*Math.PI/2 : 0),scale(1.3,1.95,1));
    draw(QUAD,model,null,posters[i],dimmed ? .55 : 1);
    if(typeof addLight==='function' && typeof rgb==='function')
      addLight(QUAD,chain(translate(side ? x-side*.012 : x,y+.35,side ? z : z+.012),rotY(side ? -side*Math.PI/2 : 0),scale(1.5,1.4,1)),
        rgb('#ffcf8a'),dimmed ? .05 : .1);
  }
  function drawRoom() {
    if(typeof box!=='function' || typeof mediaRooms==='undefined') return;
    const dimmed = (wallDocked || wallParked) && lightsDim;
    const lit = dimmed ? 0.52 : 1, tag = dimmed ? '-dim' : '';
    scenery ||= mediaRooms.sceneryCache();
    const canPaint = typeof paint==='function' && typeof draw==='function' && typeof QUAD!=='undefined';
    if(canPaint) posters ||= posterArt.map(paintPoster);
    mediaRooms.drawShell('cinema',{
      floor: dimmed ? '#161118' : '#282128',
      wall: dimmed ? '#1e121b' : '#35212d',
      north: dimmed ? '#120e16' : '#241d26',
    });
    mediaRooms.group('cinema-north',()=>{
      box(0,2.92,-5.074,9.65,3.98,.15,'#85583f');
      if (wallDocked || wallParked) {
        box(...screen.dims,'#09070b',0);
      } else {
        box(...screen.dims,'#c8d7e5',.94 * lit);
      }
      scenery('north'+tag,()=>northParts(dimmed),{layer:'upper'});
      if(posters) { drawPoster(0,dimmed); drawPoster(1,dimmed); }
    });
    for(const s of [-1,1]) mediaRooms.group(s<0?'cinema-west':'cinema-east',()=>{
      scenery((s<0?'west':'east')+tag,()=>sideParts(s,dimmed),{layer:'upper'});
      if(posters) drawPoster(s<0?2:3,dimmed);
    });
    mediaRooms.group('cinema-south',()=>{
      scenery('south'+tag,()=>southParts(dimmed),{layer:'upper'});
      if(canPaint) {
        boothPlaque ||= paint(256,64,(c,w,h)=>{
          c.fillStyle='#c9984f'; c.fillRect(0,0,w,h);
          c.strokeStyle='#5a3a1a'; c.lineWidth=4; c.strokeRect(5,5,w-10,h-10);
          c.fillStyle='#3a2410'; c.textAlign='center'; c.textBaseline='middle';
          c.font='bold 26px "PingFang SC","Trebuchet MS",sans-serif'; c.fillText('放映室 · PROJECTION',w/2,h/2+1,w-24);
        });
        draw(QUAD,chain(translate(0,2.72,5.805),rotY(Math.PI),scale(.92,.23,1)),null,boothPlaque,dimmed ? .6 : .9);
      }
    });
    if (wallDocked) drawCeiling();
    if (typeof addLight === 'function' && typeof QUAD !== 'undefined' && typeof rgb === 'function') {
      const hidden = typeof cutaway === 'function' ? cutaway()?.hiddenGroups : null;
      if ((wallDocked || wallParked) && videoURL) {
        mediaRooms.group('cinema-north',()=>
          addLight(QUAD, chain(translate(0, 0.04, -2.2), rotX(-Math.PI / 2), scale(8.6, 4.6, 1)), rgb('#d6e3f5'), 0.14));
        // Projector beam: two crossed soft planes from the booth lens to the screen.
        if (!hidden?.has('cinema-south') && !hidden?.has('cinema-north')) {
          const tilt=Math.atan2(3.36-2.92,5.69+4.94), length=Math.hypot(3.36-2.92,5.69+4.94);
          addLight(QUAD, chain(translate(0, 3.14, 0.375), rotX(Math.PI / 2 - tilt), scale(1.1, length, 1)), rgb('#ffdca0'), 0.045);
          addLight(QUAD, chain(translate(0, 3.14, 0.375), rotX(-tilt), rotY(Math.PI / 2), scale(length, 0.9, 1)), rgb('#ffdca0'), 0.04);
          addLight(QUAD, chain(translate(0, 0.05, 1.2), rotX(-Math.PI / 2), scale(1.9, 7.4, 1)), rgb('#ffd8a8'), 0.06);
        }
      }
      if (!dimmed) mediaRooms.group('cinema-north',()=>
        addLight(QUAD, chain(translate(0, 0.05, -4.1), rotX(-Math.PI / 2), scale(10, 1.2, 1)), rgb('#ffc27a'), 0.08));
    }
    scenery('floor',floorParts);
  }
  let boothPlaque;
  function drawCeiling() {
    if(typeof box!=='function' || typeof mediaRooms==='undefined') return;
    const dimmed = (wallDocked || wallParked) && lightsDim;
    scenery ||= mediaRooms.sceneryCache();
    scenery('ceil'+(dimmed?'-dim':''),()=>ceilingParts(dimmed));
  }
  const hit=ray=>typeof mediaRooms==='undefined' ? null : mediaRooms.hitTargets(ray,[screen]);
  const near=k=>Math.abs(k.x)<5 && k.z< -1.6;
  const prompt=k=>near(k) ? '影院 · E / Enter 打开银幕 · Esc 回大厅'
    : '影院 · 点击银幕或走到前排 · Esc 回大厅';
  const use=k=>{ if(near(k)) open(); };

  function resolutionBadge(width,height) {
    if(!(width>0 && height>0)) return '';
    const tier=width>=7680 && height>=4320?'8K UHD':width>=3840 && height>=2160?'4K UHD'
      :width>=2048 && height>=1080?'2K':height===1080?'1080p':height===720?'720p':'';
    return [tier,`${width}×${height}`].filter(Boolean).join(' ');
  }

  function srtToVtt(text) {
    const cues=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim().split(/\n[ \t]*\n/);
    const stamp=value=>value.replace(',', '.').padStart(12,'0');
    const timings=/^(\d{1,}:\d{2}:\d{2}[,.]\d{3})\s*-->\s*(\d{1,}:\d{2}:\d{2}[,.]\d{3})(?:\s.*)?$/;
    return 'WEBVTT\n\n'+cues.flatMap(cue=>{
      const lines=cue.split('\n');
      if(/^\d+$/.test(lines[0].trim())) lines.shift();
      const match=timings.exec(lines.shift()?.trim());
      return match && lines.length ? [`${stamp(match[1])} --> ${stamp(match[2])}\n${lines.join('\n')}`] : [];
    }).join('\n\n')+'\n';
  }

  const codecs={avc1:'H.264 / AVC',avc3:'H.264 / AVC',hvc1:'H.265 / HEVC',hev1:'H.265 / HEVC',
    av01:'AV1',vp09:'VP9',vp08:'VP8',mp4v:'MPEG-4 Visual',apch:'Apple ProRes',apcn:'Apple ProRes',
    'V_VP8':'VP8','V_VP9':'VP9','V_AV1':'AV1','V_MPEG4/ISO/AVC':'H.264 / AVC','V_MPEGH/ISO/HEVC':'H.265 / HEVC'};
  const ascii=(view,offset,length)=>String.fromCharCode(...new Uint8Array(view.buffer,view.byteOffset+offset,length));
  const read=(file,offset,size)=>file.slice(offset,offset+size).arrayBuffer().then(buffer=>new DataView(buffer));

  // ISO BMFF/QuickTime atoms can sit after a multi-GB mdat. Follow header sizes
  // with small random reads and inspect only the video sample descriptions.
  async function movieCodec(file) {
    const mimeCodec=/codecs\s*=\s*"?([\w]+)/i.exec(file.type)?.[1];
    if(mimeCodec && Object.hasOwn(codecs,mimeCodec)) return codecs[mimeCodec];
    if(/\.(webm|mkv)$/i.test(file.name)) {
      const prefix=new Uint8Array(await file.slice(0,128*1024).arrayBuffer());
      // EBML CodecID (0x86), followed by the string's VINT byte length.
      const decoder=new TextDecoder();
      for(let i=0;i<prefix.length-2;i++) {
        if(prefix[i]!==0x86 || !(prefix[i+1]&0x80)) continue;
        const size=prefix[i+1]&0x7f;
        if(size<4 || size>24) continue;
        const id=decoder.decode(prefix.subarray(i+2,i+2+size));
        if(id.startsWith('V_') && Object.hasOwn(codecs,id)) return codecs[id];
      }
      return '';
    }
    if(!/\.(mp4|mov|m4v)$/i.test(file.name) && !/video\/(mp4|quicktime)/i.test(file.type)) return '';
    let remaining=160;
    const atomTypes=new Set(['moov','trak','mdia','minf','stbl','stsd']);
    async function atom(start,end,path) {
      for(let offset=start;offset+8<=end && remaining-->0;) {
        const header=await read(file,offset,Math.min(16,end-offset));
        let size=header.getUint32(0), skip=8;
        if(size===1 && header.byteLength===16) { size=Number(header.getBigUint64(8)); skip=16; }
        if(size===0) size=end-offset;
        if(size<skip || size>end-offset || !Number.isSafeInteger(size)) return '';
        const type=ascii(header,4,4);
        const childPath=path+'/'+type;
        if(childPath==='/moov/trak/mdia/minf/stbl/stsd' && size>=skip+16) {
          const entry=await read(file,offset+skip+8,8);
          const format=ascii(entry,4,4);
          if(Object.hasOwn(codecs,format)) return codecs[format];
        } else if(atomTypes.has(type) && type!=='stsd') {
          const format=await atom(offset+skip,offset+size,childPath);
          if(format) return format;
        }
        offset+=size;
      }
      return '';
    }
    return atom(0,file.size,'');
  }

  let ui, files=[], active=-1, videoURL, subtitleURL, track, subtitleTicket=0, session=0, focusBefore;
  let wallDocked=false, wallParked=false, lightsDim=true, lastDockKey='', lastQuadKey='';
  const DOCK_EYE = { x: 0, y: 2.86, z: 2.45 };
  const DOCK_TARGET = { x: 0, y: 2.86, z: -4.94 };
  const DOCK_FOV = 0.85;
  const WALL_BASE_W = 1280, WALL_BASE_H = 498;
  const isOpen=()=>!!ui?.dialog.open || wallDocked;
  const isWallDocked=()=>wallDocked;
  const isWallProjecting=()=>wallParked && !!videoURL;
  const canUseWallMode=()=>typeof projection!=='undefined' && !!projection && typeof scene!=='undefined' && scene==='影院' &&
    !!document.getElementById('cinemaWallStage') && !!document.getElementById('cinemaWallBar');
  const button=(id,fn)=>{ const el=document.getElementById(id); if(el) el.addEventListener('click',fn); };
  const localClear=()=>{ if(typeof clearKeys==='function') clearKeys(); };

  function lookAtMatrix(eye, target) {
    let fx = target.x - eye.x, fy = target.y - eye.y, fz = target.z - eye.z;
    const fl = Math.hypot(fx, fy, fz) || 1;
    fx /= fl; fy /= fl; fz /= fl;
    let rx = -fz, ry = 0, rz = fx;
    const rl = Math.hypot(rx, ry, rz) || 1;
    rx /= rl; rz /= rl;
    const ux = ry * fz - rz * fy, uy = rz * fx - rx * fz, uz = rx * fy - ry * fx;
    return new Float32Array([
      rx, ux, -fx, 0,
      ry, uy, -fy, 0,
      rz, uz, -fz, 0,
      -(rx * eye.x + ry * eye.y + rz * eye.z),
      -(ux * eye.x + uy * eye.y + uz * eye.z),
      (fx * eye.x + fy * eye.y + fz * eye.z),
      1,
    ]);
  }

  function dockCamera(cam, aspect) {
    if (!wallDocked || typeof scene === 'undefined' || scene !== '影院') return cam;
    if (typeof perspective !== 'function' || typeof mul !== 'function') return cam;
    const view = lookAtMatrix(DOCK_EYE, DOCK_TARGET);
    const proj = perspective(DOCK_FOV, aspect, 0.25, 120);
    const viewProj = mul(proj, view);
    const cameraRotation = new Float32Array([
      view[0], view[4], view[8],
      view[1], view[5], view[9],
      view[2], view[6], view[10],
    ]);
    return Object.assign({}, cam, {
      view, proj, viewProj, fov: DOCK_FOV, tanHalfFov: Math.tan(DOCK_FOV / 2), aspect,
      cameraRotation, eyeLocal: DOCK_EYE, eyeWorld: DOCK_EYE, target: DOCK_TARGET,
    });
  }

  function projectPoint(vp, x, y, z, vw, vh) {
    const cx = vp[0] * x + vp[4] * y + vp[8] * z + vp[12];
    const cy = vp[1] * x + vp[5] * y + vp[9] * z + vp[13];
    const cw = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
    if (!(cw > 0.15)) return null;
    return { x: (cx / cw * 0.5 + 0.5) * vw, y: (0.5 - cy / cw * 0.5) * vh };
  }

  function projectWallQuad(vp, vw, vh) {
    if (!vp || !(vw > 0 && vh > 0)) return null;
    if (typeof cutaway === 'function' && cutaway()?.hiddenGroups?.has('cinema-north')) return null;
    const hw = (screen.dims[3] - 0.08) / 2, hh = (screen.dims[4] - 0.08) / 2;
    const cy = screen.dims[1], z = -4.936;
    const bl = projectPoint(vp, -hw, cy - hh, z, vw, vh);
    const br = projectPoint(vp,  hw, cy - hh, z, vw, vh);
    const tr = projectPoint(vp,  hw, cy + hh, z, vw, vh);
    const tl = projectPoint(vp, -hw, cy + hh, z, vw, vh);
    if (!bl || !br || !tr || !tl) return null;
    const cross = (br.x - bl.x) * (tl.y - bl.y) - (br.y - bl.y) * (tl.x - bl.x);
    if (!(cross < -400)) return null;
    return { bl, br, tr, tl };
  }

  function matrix3dForQuad(W, H, { tl, tr, br, bl }) {
    const dx1 = tr.x - br.x, dy1 = tr.y - br.y;
    const dx2 = bl.x - br.x, dy2 = bl.y - br.y;
    const sx = tl.x - tr.x + br.x - bl.x;
    const sy = tl.y - tr.y + br.y - bl.y;
    const det = dx1 * dy2 - dx2 * dy1;
    if (!Number.isFinite(det) || Math.abs(det) < 1e-6) return null;
    const g = (sx * dy2 - sy * dx2) / det;
    const h = (dx1 * sy - dy1 * sx) / det;
    if (!Number.isFinite(g) || !Number.isFinite(h) || !(1 + g > 0.05 && 1 + h > 0.05 && 1 + g + h > 0.05)) return null;
    const a = (tr.x - tl.x + g * tr.x) / W;
    const b = (bl.x - tl.x + h * bl.x) / H;
    const c = tl.x;
    const d = (tr.y - tl.y + g * tr.y) / W;
    const e = (bl.y - tl.y + h * bl.y) / H;
    const f = tl.y;
    const gW = g / W, hH = h / H;
    if (![a, b, c, d, e, f, gW, hH].every(Number.isFinite)) return null;
    return `matrix3d(${a},${d},0,${gW},${b},${e},0,${hH},0,0,1,0,${c},${f},0,1)`;
  }

  function syncWallViewport(vp, vw, vh) {
    if (!ui?.wallStage) return;
    if (typeof scene === 'undefined' || scene !== '影院' || (!wallDocked && !(wallParked && videoURL))) {
      if (!ui.wallStage.hidden) ui.wallStage.hidden = true;
      if (ui.wallBar && !ui.wallBar.hidden) ui.wallBar.hidden = true;
      return;
    }
    if (document.fullscreenElement || ui.video?.webkitDisplayingFullscreen) {
      if (ui.wallStage.style.transform) ui.wallStage.style.transform = '';
      return;
    }
    const q = projectWallQuad(vp, vw, vh);
    if (!q) {
      ui.wallStage.hidden = true;
      return;
    }
    if (wallDocked) {
      const minX = Math.min(q.bl.x, q.br.x, q.tr.x, q.tl.x);
      const maxX = Math.max(q.bl.x, q.br.x, q.tr.x, q.tl.x);
      const minY = Math.min(q.bl.y, q.br.y, q.tr.y, q.tl.y);
      const maxY = Math.max(q.bl.y, q.br.y, q.tr.y, q.tl.y);
      const x = Math.round(minX), y = Math.round(minY);
      const width = Math.round(maxX - minX), height = Math.round(maxY - minY);
      if (width < 40 || height < 40) { ui.wallStage.hidden = true; return; }
      const key = `${x},${y},${width},${height}`;
      if (key !== lastDockKey || ui.wallStage.hidden) {
        lastDockKey = key;
        lastQuadKey = '';
        ui.wallStage.style.left = x + 'px';
        ui.wallStage.style.top = y + 'px';
        ui.wallStage.style.width = width + 'px';
        ui.wallStage.style.height = height + 'px';
        ui.wallStage.style.transform = 'none';
        ui.wallStage.hidden = false;
        if (ui.wallBar) {
          const topBar = Math.max(12, Math.round(y - 68));
          ui.wallBar.style.top = topBar + 'px';
        }
      }
      return;
    }
    if (wallParked && videoURL) {
      const m = matrix3dForQuad(WALL_BASE_W, WALL_BASE_H, q);
      if (!m) { ui.wallStage.hidden = true; return; }
      if (m !== lastQuadKey || ui.wallStage.hidden) {
        lastQuadKey = m;
        lastDockKey = '';
        ui.wallStage.style.left = '0px';
        ui.wallStage.style.top = '0px';
        ui.wallStage.style.width = WALL_BASE_W + 'px';
        ui.wallStage.style.height = WALL_BASE_H + 'px';
        ui.wallStage.style.transform = m;
        ui.wallStage.hidden = false;
      }
    }
  }

  function mountVideoToWall() {
    if (!ui?.wallStage || !ui.video) return;
    if (ui.video.parentElement !== ui.wallStage) ui.wallStage.append(ui.video);
    ui.wallStage.classList[!videoURL ? 'add' : 'remove']('empty');
    if (ui.wallEmpty) ui.wallEmpty.hidden = !!videoURL;
  }

  function mountVideoToDialog() {
    if (!ui?.dialogScreen || !ui.video) return;
    if (ui.video.parentElement !== ui.dialogScreen) ui.dialogScreen.append(ui.video);
    ui.video.controls = true;
  }

  function syncDock() {
    if (!ui) return;
    const showDock = wallParked && !!videoURL && !wallDocked && !ui.dialog.open;
    if (ui.dock) ui.dock.hidden = !showDock;
    if (ui.wallBtn) ui.wallBtn.disabled = !videoURL;
    if (ui.wallStage) {
      ui.wallStage.classList[!videoURL ? 'add' : 'remove']('empty');
      if (ui.wallEmpty) ui.wallEmpty.hidden = !!videoURL;
    }
    const paused = !!ui.video?.paused;
    const muted = !!ui.video?.muted;
    const hudText = ui.hud?.textContent || '';
    if (ui.wallPlay) ui.wallPlay.textContent = paused ? '▶' : '⏸';
    if (ui.wallMute) ui.wallMute.textContent = muted ? '🔇' : '🔊';
    if (ui.wallHud) ui.wallHud.textContent = hudText;
    if (ui.wallPlaylist) ui.wallPlaylist.hidden = files.length === 0;
    if (ui.wallDim) {
      ui.wallDim.setAttribute?.('aria-pressed', String(lightsDim));
      ui.wallDim.textContent = lightsDim ? '💡 暗场' : '💡 开灯';
    }
    if (!showDock) return;
    const f = files[active];
    if (ui.dockTitle) ui.dockTitle.textContent = f ? f.name : '3D 墙幕放映中';
    if (ui.dockHud) ui.dockHud.textContent = hudText;
    if (ui.dockPlay) ui.dockPlay.textContent = paused ? '▶' : '⏸';
    if (ui.dockMute) ui.dockMute.textContent = muted ? '🔇' : '🔊';
  }
  function releaseSubtitle() {
    ++subtitleTicket;
    track?.remove();
    track=undefined;
    if(subtitleURL) URL.revokeObjectURL(subtitleURL);
    subtitleURL=undefined;
  }
  function releaseVideo() {
    const video=ui.video;
    releaseSubtitle();
    video.pause();
    video.removeAttribute('src');
    video.load();
    if(videoURL) URL.revokeObjectURL(videoURL);
    videoURL=undefined;
  }
  function parkWall() {
    if (!wallDocked) return;
    if (!videoURL) { close(); return; }
    wallDocked = false;
    wallParked = true;
    lastDockKey = '';
    lastQuadKey = '';
    if (ui?.wallBar) ui.wallBar.hidden = true;
    if (ui?.wallStage) ui.wallStage.classList.add('parked');
    if (ui?.video) ui.video.controls = false;
    localClear();
    syncDock();
  }
  function projectToWall() {
    if (!videoURL || !ui) return;
    if (wallDocked) { parkWall(); return; }
    wallParked = true;
    wallDocked = false;
    lastDockKey = '';
    lastQuadKey = '';
    if (ui.dialog.open) ui.dialog.close();
    if (ui.wallStage) {
      mountVideoToWall();
      ui.wallStage.classList.add('parked');
      ui.video.controls = false;
    }
    if (ui.video.paused) ui.video.play().catch(()=>{});
    localClear();
    syncDock();
  }
  function stopWallProjection() {
    wallParked = false;
    wallDocked = false;
    lastDockKey = '';
    lastQuadKey = '';
    if (ui?.dock) ui.dock.hidden = true;
    if (ui?.wallBar) ui.wallBar.hidden = true;
    if (ui?.wallStage) {
      ui.wallStage.hidden = true;
      ui.wallStage.classList.remove('parked');
    }
    if (ui && !ui.dialog.open && videoURL) {
      ++session;
      active = -1;
      releaseVideo();
      files = [];
      ui.playlist.replaceChildren();
      ui.wallPlaylist?.replaceChildren();
      ui.picker.value = ui.subtitles.value = ui.hud.textContent = ui.status.textContent = '';
    }
    syncDock();
  }
  function close() {
    const wasActive = isOpen() || wallParked;
    wallDocked = false;
    wallParked = false;
    lastDockKey = '';
    lastQuadKey = '';
    if (ui?.dock) ui.dock.hidden = true;
    if (ui?.wallBar) ui.wallBar.hidden = true;
    if (ui?.wallStage) {
      ui.wallStage.hidden = true;
      ui.wallStage.classList.remove('parked');
    }
    if (!wasActive) {
      if (ui && videoURL) {
        ++session; active = -1; releaseVideo(); files = [];
        ui.playlist.replaceChildren();
        ui.wallPlaylist?.replaceChildren();
        ui.picker.value = ui.subtitles.value = ui.hud.textContent = ui.status.textContent = '';
      }
      return;
    }
    ++session;
    active = -1;
    releaseVideo();
    files = [];
    ui.playlist.replaceChildren();
    ui.wallPlaylist?.replaceChildren();
    ui.picker.value = ui.subtitles.value = ui.hud.textContent = ui.status.textContent = '';
    if (document.fullscreenElement && (ui.dialog.contains(document.fullscreenElement) || ui.wallStage?.contains(document.fullscreenElement))) {
      document.exitFullscreen().catch(()=>{});
    }
    if (ui.dialog.open) ui.dialog.close();
    localClear();
    if (focusBefore && focusBefore !== document.body) focusBefore.focus();
    else document.getElementById('homeButton')?.focus();
    focusBefore = undefined;
    syncDock();
  }
  function handleEscape() {
    if (wallDocked) { parkWall(); return; }
    close();
  }
  let codec='';
  function updateHUD() {
    const {video,hud}=ui;
    const size=resolutionBadge(video.videoWidth,video.videoHeight);
    hud.textContent=size ? size+' · '+(codec || '编码未知') : '';
    syncDock();
  }
  async function select(index, autoPlay=false) {
    const file=files[index];
    if(!file) return;
    releaseVideo();
    active=index;
    ui.playlist.value=String(index);
    if (ui.wallPlaylist) ui.wallPlaylist.value=String(index);
    ui.subtitles.value='';
    ui.hud.textContent=ui.status.textContent='';
    codec='';
    const current=videoURL=URL.createObjectURL(file);
    ui.video.src=current;
    ui.video.playbackRate=Number(ui.speed.value);
    if (autoPlay && wallDocked) ui.video.play?.().catch?.(()=>{});
    syncDock();
    const identified=await movieCodec(file).catch(()=>'');
    if(current!==videoURL) return;
    codec=identified;
    updateHUD();
  }
  function enqueue(picked) {
    if(!isOpen() || !picked.length) return;
    const start=files.length;
    for(const file of picked) {
      const option=document.createElement('option');
      option.textContent=file.name;
      option.value=String(files.length);
      files.push(file);
      ui.playlist.append(option);
      if (ui.wallPlaylist) {
        const opt2=document.createElement('option');
        opt2.textContent=file.name;
        opt2.value=option.value;
        ui.wallPlaylist.append(opt2);
      }
    }
    select(start, wallDocked);
    ui.video.focus();
  }
  async function subtitle(file) {
    if(!file || active<0) return;
    releaseSubtitle();
    const ticket=subtitleTicket;
    try {
      const blob=/\.srt$/i.test(file.name)
        ? new Blob([srtToVtt(await file.text())],{type:'text/vtt'}) : file.slice(0,file.size,'text/vtt');
      if(ticket!==subtitleTicket) return;
      subtitleURL=URL.createObjectURL(blob);
      track=document.createElement('track');
      Object.assign(track,{kind:'subtitles',label:file.name,srclang:'und',src:subtitleURL,default:true});
      ui.video.append(track);
      track.track.mode='showing';
      ui.status.textContent='字幕 · '+file.name;
    } catch { if(ticket===subtitleTicket) ui.status.textContent='无法读取字幕'; }
  }
  async function pick() {
    const opened=session;
    if(typeof showOpenFilePicker==='function') {
      try {
        const handles=await showOpenFilePicker({multiple:true,types:[{description:'视频',
          accept:{'video/*':['.mp4','.mov','.m4v','.webm','.mkv']}}]});
        const chosen=await Promise.all(handles.map(handle=>handle.getFile()));
        if(opened===session) enqueue(chosen);
        return;
      } catch(error) { if(error.name==='AbortError') return; }
    }
    if(opened===session && isOpen()) ui.picker.click();
  }
  function fullscreen() {
    const video=ui.video;
    if(document.fullscreenElement) return document.exitFullscreen().catch(()=>{});
    if(video.requestFullscreen) video.requestFullscreen().catch(()=>{
      if(video.webkitSupportsFullscreen) video.webkitEnterFullscreen();
    });
    else if(video.webkitSupportsFullscreen) video.webkitEnterFullscreen();
  }
  function keyboard(event) {
    const {code,target}=event, video=ui.video;
    if(code==='Escape') {
      if(!document.fullscreenElement) {
        event.preventDefault();
        if (wallDocked) parkWall();
        else close();
      }
      return;
    }
    if(event.ctrlKey || event.metaKey || event.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(target?.tagName || '')) return;
    if(code==='Space' && target?.tagName==='BUTTON') return;
    if(!['Space','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','KeyM','KeyF'].includes(code)) return;
    event.preventDefault();
    if(code==='Space' && !event.repeat && videoURL) {
      if(video.paused) video.play().catch(()=>{ui.status.textContent='无法播放此视频';});
      else video.pause();
    }
    if(Number.isFinite(video.duration) && (code==='ArrowLeft' || code==='ArrowRight'))
      video.currentTime=Math.max(0,Math.min(video.duration,video.currentTime+(code==='ArrowLeft'?-10:10)));
    if(code==='ArrowUp' || code==='ArrowDown') video.volume=Math.max(0,Math.min(1,video.volume+(code==='ArrowUp'?.05:-.05)));
    if(code==='KeyM' && !event.repeat) video.muted=!video.muted;
    if(code==='KeyF' && !event.repeat) fullscreen();
  }
  function handleDrop(e) {
    e.preventDefault();
    ui.wallStage?.classList.remove('dragover');
    const dropped=[...(e.dataTransfer?.files || [])];
    const isSubtitle=file=>/\.(srt|vtt)$/i.test(file.name);
    enqueue(dropped.filter(file=>file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv)$/i.test(file.name)));
    subtitle(dropped.find(isSubtitle));
  }
  function init() {
    const get=id=>document.getElementById('cinema'+id);
    const wget=id=>document.getElementById('cinemaWall'+id);
    ui={dialog:get('Overlay'),dialogScreen:get('Overlay')?.querySelector?.('.cinema-screen'),
      video:get('Video'),picker:get('Files'),subtitles:get('Subtitles'),
      playlist:get('Playlist'),speed:get('Speed'),hud:get('Hud'),status:get('Status'),
      wallBtn:get('WallBtn'),dock:get('Dock'),dockTitle:get('DockTitle'),dockHud:get('DockHud'),
      dockPlay:get('DockPlay'),dockMute:get('DockMute'),
      wallStage:wget('Stage'),wallEmpty:wget('Empty'),wallBar:wget('Bar'),
      wallPlaylist:wget('Playlist'),wallPlay:wget('Play'),wallSpeed:wget('Speed'),
      wallMute:wget('Mute'),wallHud:wget('Hud'),wallDim:wget('Dim')};
    ui.dialog.addEventListener('cancel',e=>{ e.preventDefault(); close(); });
    ui.dialog.addEventListener('keydown',keyboard);
    ui.picker.addEventListener('change',()=>{ enqueue([...ui.picker.files]); ui.picker.value=''; });
    ui.subtitles.addEventListener('change',()=>subtitle(ui.subtitles.files[0]));
    ui.playlist.addEventListener('change',()=>select(Number(ui.playlist.value), wallDocked));
    ui.speed.addEventListener('change',()=>{
      ui.video.playbackRate=Number(ui.speed.value);
      if (ui.wallSpeed) ui.wallSpeed.value=ui.speed.value;
    });
    for(const name of ['loadedmetadata','resize','play','pause','volumechange']) ui.video.addEventListener(name,updateHUD);
    ui.video.addEventListener('error',()=>{
      if(videoURL) ui.status.textContent='无法播放 · 此浏览器可能不支持该容器或视频编码';
    });
    ui.dialog.addEventListener('dragover',e=>e.preventDefault());
    ui.dialog.addEventListener('drop',handleDrop);
    button('cinemaClose',close);
    button('cinemaPick',pick);
    button('cinemaWallBtn',projectToWall);
    button('cinemaFullscreen',fullscreen);
    button('cinemaDim',event=>{
      const dim=ui.dialog.classList.toggle('dim');
      event.currentTarget.setAttribute('aria-pressed',String(dim));
    });
    if (ui.wallStage) {
      ui.wallStage.addEventListener('dragover',e=>{ e.preventDefault(); ui.wallStage.classList.add('dragover'); });
      ui.wallStage.addEventListener('dragleave',()=>ui.wallStage.classList.remove('dragover'));
      ui.wallStage.addEventListener('drop',handleDrop);
    }
    if (ui.wallEmpty) {
      ui.wallEmpty.addEventListener('click',pick);
      ui.wallEmpty.addEventListener('keydown',e=>{ if (e.code==='Enter' || e.code==='Space') { e.preventDefault(); pick(); } });
    }
    if (ui.wallBar) {
      ui.wallBar.addEventListener('dragover',e=>e.preventDefault());
      ui.wallBar.addEventListener('drop',handleDrop);
      button('cinemaWallPick',pick);
      ui.wallPlaylist?.addEventListener('change',()=>select(Number(ui.wallPlaylist.value), true));
      button('cinemaWallSubBtn',()=>ui.subtitles?.click());
      button('cinemaWallPlay',()=>{
        if(!videoURL) { pick(); return; }
        if(ui.video.paused) ui.video.play().catch(()=>{}); else ui.video.pause();
        syncDock();
      });
      button('cinemaWallBack',()=>{ if(Number.isFinite(ui.video.duration)) ui.video.currentTime=Math.max(0,ui.video.currentTime-10); });
      button('cinemaWallFwd',()=>{ if(Number.isFinite(ui.video.duration)) ui.video.currentTime=Math.min(ui.video.duration,ui.video.currentTime+10); });
      ui.wallSpeed?.addEventListener('change',()=>{
        ui.speed.value=ui.wallSpeed.value;
        ui.video.playbackRate=Number(ui.wallSpeed.value);
      });
      button('cinemaWallMute',()=>{ ui.video.muted=!ui.video.muted; syncDock(); });
      button('cinemaWallDim',()=>{ lightsDim=!lightsDim; syncDock(); });
      button('cinemaWallFull',fullscreen);
      button('cinemaWallPark',parkWall);
      button('cinemaWallClose',close);
    }
    button('cinemaDockPlay',()=>{
      if(!videoURL) return;
      if(ui.video.paused) ui.video.play().catch(()=>{}); else ui.video.pause();
      syncDock();
    });
    button('cinemaDockBack',()=>{ if(Number.isFinite(ui.video.duration)) ui.video.currentTime=Math.max(0,ui.video.currentTime-10); });
    button('cinemaDockFwd',()=>{ if(Number.isFinite(ui.video.duration)) ui.video.currentTime=Math.min(ui.video.duration,ui.video.currentTime+10); });
    button('cinemaDockMute',()=>{ ui.video.muted=!ui.video.muted; syncDock(); });
    button('cinemaDockFull',fullscreen);
    button('cinemaDockConsole',()=>open());
    button('cinemaDockStop',stopWallProjection);
    window.addEventListener('keydown',e=>{
      if(wallDocked && !ui.dialog.open) { keyboard(e); return; }
      if(!isWallProjecting() || isOpen()) return;
      if(e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target?.tagName || '')) return;
      if(e.code==='KeyF' && !e.repeat) { e.preventDefault(); fullscreen(); }
    });
    window.addEventListener('pagehide',close);
    const resetStage=()=>{ lastDockKey=''; lastQuadKey=''; };
    document.addEventListener?.('fullscreenchange',resetStage);
    ui.video.addEventListener('webkitendfullscreen',resetStage);
  }
  function open() {
    if(typeof document==='undefined' || isOpen() || !document.getElementById('cinemaOverlay')) return;
    if(!ui) init();
    focusBefore=document.activeElement;
    localClear();
    ++session;
    if(canUseWallMode()) {
      wallDocked=true;
      wallParked=false;
      lastDockKey='';
      lastQuadKey='';
      mountVideoToWall();
      ui.wallStage.classList.remove('parked');
      ui.video.controls=true;
      if(ui.wallBar) ui.wallBar.hidden=false;
      if(ui.dock) ui.dock.hidden=true;
      syncDock();
      if(videoURL) ui.video.focus();
      else ui.wallEmpty?.focus();
      return;
    }
    mountVideoToDialog();
    if(ui.dock) ui.dock.hidden=true;
    ui.dialog.showModal();
    syncDock();
    ui.video.focus();
  }

  return Object.freeze({drawRoom,drawCeiling,hit,obstacles,prompt,use,open,close,isOpen,isWallDocked,isWallProjecting,dockCamera,syncWallViewport,parkWall,handleEscape,projectToWall,stopWallProjection,srtToVtt,resolutionBadge,movieCodec});
})();
if(typeof window!=='undefined') window.houseCinema=houseCinema;
