'use strict';

const houseCinema = (() => {
  const screen={id:'screen',group:'cinema-north',dims:[0,2.67,-4.99,7.44,4.22,.09]};
  // Private screening lounge: six sittable velvet seats on three tiers, so
  // every eye clears the row in front (tools/b6-sightline-test.mjs). Seat (x, z)
  // is the cushion centre where the kid sits facing the screen (-z); y is the
  // cushion top; stand spots are on open floor.
  //   Row A  floor        low-back recliners   cushion .52  eye 1.44
  //   Row B  +.45 riser   velvet armchairs     cushion .99  eye 1.91
  //   Row C  +.85 riser   loveseat             cushion 1.37 eye 2.29
  const RISER_B=.45, RISER_C=.85, FRONT_TOP=.52, FLANK_TOP=RISER_B+.54, SOFA_TOP=RISER_C+.52;
  const FRONT_Z=-.2, FLANK_Z=1.5, SOFA_Z=3.2;
  const seat=(i,label,x,z,y,standX,standZ,hitDims)=>Object.freeze({id:'seat-'+i,label,x,z,y,eyeY:+(y+.92).toFixed(2),
    standX,standZ,hitDims:Object.freeze(hitDims)});
  const seats=Object.freeze([
    seat(0,'前排左座',-2.2,FRONT_Z,FRONT_TOP,-1.0,FRONT_Z,[-2.2,.6,-.43,1.35,1.2,1.6]),
    seat(1,'前排右座',2.2,FRONT_Z,FRONT_TOP,1.0,FRONT_Z,[2.2,.6,-.43,1.35,1.2,1.6]),
    seat(2,'侧畔左座',-3.6,FLANK_Z,FLANK_TOP,-2.25,FLANK_Z,[-3.6,1.05,1.65,1.3,1.2,1.0]),
    seat(3,'侧畔右座',3.6,FLANK_Z,FLANK_TOP,2.25,FLANK_Z,[3.6,1.05,1.65,1.3,1.2,1.0]),
    seat(4,'双人沙发左',-.68,SOFA_Z,SOFA_TOP,-.68,1.85,[-.775,1.41,3.33,1.55,1.1,.95]),
    seat(5,'双人沙发右',.68,SOFA_Z,SOFA_TOP,.68,1.85,[.775,1.41,3.33,1.55,1.1,.95]),
  ]);
  const seatTargets=seats.map(s=>Object.freeze({id:s.id,dims:s.hitDims}));
  // Footprints: front recliners (with ottoman), side tables, the Row B riser
  // (it also covers the old flank spot (-4.1, 1.15)), floor lamps and the Row C
  // riser. The centre aisle |x| < 1.3 stays clear from the stage to z = 1.5,
  // and the arrival spots (0, 2) and (0, 1.2) stay walkable.
  const obstacles=Object.freeze([
    [-2.2,.65,-.475,1.35,1.3,1.65],[2.2,.65,-.475,1.35,1.3,1.65],
    [-3.55,.5,-.2,.62,1.0,.62],[3.55,.5,-.2,.62,1.0,.62],
    [-3.8,.95,1.5,2.1,1.9,1.5],[3.8,.95,1.5,2.1,1.9,1.5],
    [-5.3,.8,2.6,.44,1.6,.44],[5.3,.8,2.6,.44,1.6,.44],
    [0,.425,3.2,3.9,.85,1.5],[0,1.3,3.28,3.0,.9,.9],[0,2.0,3.64,3.0,.5,.25],  // Row C riser, loveseat, back
    [-6.06,.96,-4.62,.98,1.92,.5],[6.06,.96,-4.62,.98,1.92,.5],                // floorstanding speaker + subwoofer
  ].map(Object.freeze));
  const part=(x,y,z,w,h,d,color,glow=0,rz=0,ry=0)=>({x,y,z,w,h,d,color,glow,rz,ry});
  const C={velvet:'#6e1b28',velvetDeep:'#521420',velvetHi:'#8a2634',walnut:'#4a2a1e',walnutHi:'#6b4029',
    brass:'#c9984f',brassHi:'#e8c27a',amber:'#ffc27a',cushion:'#7a2433',tuft:'#561620',riser:'#2e1a20',
    gold:'#b8863a',base:'#24121a',pillow:'#d9a441',cream:'#f4efe2',red:'#c8372d',shade:'#ffd9a0'};
  // Light-emitting materials share one glow so they merge into few draws; dim
  // variants are separate cached batches, so dimming costs no extra draw.
  const shine=(dim,on,off=on*.3)=>dim?off:on;
  const medallion=(x,y,z)=>({...part(x,y,z,.014,.15,.15,C.brassHi,.6),rx:Math.PI/4});

  // A tufted velvet armchair facing the screen; cushion centre (x, z), top y,
  // standing on a floor or riser at height b. lowBack keeps the headrest at
  // top + .78 so the tier behind sees over it.
  function armchair(parts,x,z,top,w,ottoman,b=0,lowBack=false) {
    const half=w/2, arm=half-.08;
    const back=lowBack ? [top+.33,.66,top+.33,.5,top+.705] : [top+.36,.84,top+.38,.62,top+.84];
    parts.push(
      part(x,b+.07,z+.06,w-.12,.14,.84,C.base),                             // kick plinth
      part(x,(b+.14+top-.12)/2,z+.04,w-.2,top-.26-b,.8,C.velvetDeep),       // seat body
      part(x,top-.06,z,w-.36,.12,.68,C.cushion),                            // plush cushion
      part(x,top-.15,z-.36,w-.3,.16,.1,C.velvetHi),                         // front roll
      part(x,back[0],z+.44,w-.16,back[1],.2,C.velvetDeep),                  // backrest shell
      part(x,back[2],z+.315,w-.44,back[3],.07,C.velvetHi),                  // tufted back panel
      part(x,back[4],z+.44,w-.26,.15,.26,C.cushion),                        // headrest roll
      part(x,top+.2,z+.278,w-.5,.02,.012,C.tuft),part(x,top+(lowBack?.44:.52),z+.278,w-.5,.02,.012,C.tuft));
    for(const k of [-1,0,1]) parts.push(part(x+k*(w-.6)/3,top+(lowBack?.33:.37),z+.276,.035,.035,.012,C.brass,.35),
      part(x+k*(w-.6)/3,top+.003,z,.04,.006,.04,C.tuft));
    for(const s of [-1,1]) {
      const ax=x+s*arm;
      parts.push(part(ax,(b+.14+top+.2)/2,z+.04,.16,top+.06-b,.88,C.velvetDeep),  // velvet arm
        part(ax,top+.22,z+.02,.2,.05,.94,C.walnutHi),                       // walnut cap
        part(ax,top+.1,z-.43,.19,.2,.09,C.walnut),                          // rolled scroll
        medallion(ax+s*.085,top-.02,z-.12));
      for(const fz of [-.34,.44]) parts.push(part(x+s*(half-.12),b+.025,z+fz,.08,.05,.08,C.brass,.35));
    }
    if(ottoman) {                                                           // rolled footrest pouf
      const oz=z-.88;
      parts.push(part(x,b+.2,oz,w-.34,.34,.44,C.velvetDeep),
        part(x,b+.4,oz,w-.4,.07,.4,C.cushion),
        part(x,b+.25,oz-.224,w-.36,.025,.01,C.brass,.35),
        part(x,b+.44,oz,.05,.006,.05,C.tuft));
    }
  }
  // Octagonal walnut & brass side table with treats and a little lamp.
  function sideTable(parts,x,z,popcorn) {
    for(const ry of [0,Math.PI/4]) parts.push(part(x,.6,z,.56,.04,.56,C.walnutHi,0,0,ry),
      part(x,.575,z,.58,.02,.58,C.brass,.35,0,ry),part(x,.04,z,.36,.06,.36,C.walnut,0,0,ry));
    parts.push(part(x,.32,z,.08,.52,.08,C.walnut),part(x,.08,z,.14,.03,.14,C.brass,.35));
    const inner=x<0 ? 1 : -1, tx=x+inner*.1;
    if(popcorn) {                                                           // striped voxel bucket
      parts.push(part(tx,.745,z-.08,.2,.25,.2,C.cream));
      for(const k of [-1,0,1]) parts.push(part(tx+k*.067,.745,z-.08,.034,.252,.204,C.red),
        part(tx,.745,z-.08+k*.067,.204,.252,.034,C.red));
      [[-.05,-.04],[.04,.03],[0,0],[-.03,.05],[.05,-.05],[.02,-.02]].forEach(([dx,dz],i)=>
        parts.push(part(tx+dx,.885+(i%3)*.02,z-.08+dz,.06,.06,.06,i%2?'#ffe08a':'#fff1c4')));
    } else {
      for(const k of [-1,1]) parts.push(part(tx+k*.07,.7,z-.1,.08,.16,.08,C.red),  // drink cups
        part(tx+k*.07,.785,z-.1,.09,.015,.09,C.cream),part(tx+k*.07+.015,.84,z-.1,.012,.1,.012,C.cream,0,.15));
    }
    // Glowing brass mini lamp at the back of each table.
    const lx=x-inner*.12, lz=z+.14;
    parts.push(part(lx,.635,lz,.12,.03,.12,C.brass,.35),part(lx,.73,lz,.025,.18,.025,C.brassHi,.6),
      part(lx,.87,lz,.16,.12,.16,C.shade,1),part(lx,.94,lz,.1,.02,.1,C.brassHi,.6));
  }
  function floorLamp(parts,x,z) {
    parts.push(part(x,.03,z,.34,.06,.34,C.brass,.35),part(x,.8,z,.05,1.5,.05,C.walnut),
      part(x,1.0,z,.08,.04,.08,C.brassHi,.6),part(x,1.6,z,.38,.3,.38,C.shade,1),
      part(x,1.75,z,.4,.025,.4,C.brassHi,.6),part(x,1.45,z,.4,.025,.4,C.brassHi,.6));
  }

  // A carpeted stadium riser with a brass nose and an amber step light on each
  // open edge: x/z ranges, height, and which edges face the room.
  function riser(parts,x0,x1,z0,z1,h,edges) {
    const cx=(x0+x1)/2, cz=(z0+z1)/2, w=x1-x0, d=z1-z0;
    parts.push(part(cx,h/2,cz,w,h,d,C.riser),part(cx,h+.006,cz,w-.1,.012,d-.1,'#3a1c26'));
    for(const e of edges) {
      if(e==='front') parts.push(part(cx,h-.015,z0-.005,w+.02,.03,.03,C.brass,.35),
        part(cx,h-.1,z0-.012,w-.3,.04,.02,C.amber,1));
      else {
        const ex=e==='left' ? x0 : x1, o=e==='left' ? -1 : 1;
        parts.push(part(ex+o*.005,h-.015,cz,.03,.03,d+.02,C.brass,.35),
          part(ex+o*.012,h-.1,cz,.02,.04,Math.max(d-.3,d*.6),C.amber,1));
      }
    }
  }

  // Floor: woven lounge carpet, three seating tiers and the stage apron.
  function floorParts() {
    const parts=[];
    // Burgundy-and-gold woven carpet x ∈ [-5.6, 5.6], z ∈ [-3.6, 4.6].
    parts.push(part(0,.012,.5,11.2,.024,8.2,'#4e1520'),
      part(0,.02,.5,10.6,.016,7.6,C.cushion));
    for(const [inset,color,glow] of [[.12,C.brass,.35],[.4,C.gold,.2]]) {
      parts.push(part(0,.03,-3.6+inset,11.2-2*inset,.012,.04,color,glow),part(0,.03,4.6-inset,11.2-2*inset,.012,.04,color,glow),
        part(-5.6+inset,.03,.5,.04,.012,8.2-2*inset,color,glow),part(5.6-inset,.03,.5,.04,.012,8.2-2*inset,color,glow));
    }
    for(let x=-4.4;x<=4.41;x+=1.1) for(let z=-2.7;z<=1.3;z+=1.3)            // woven diamond lattice
      parts.push(part(x,.03,z,.22,.01,.22,C.gold,.2,0,Math.PI/4),part(x,.034,z,.08,.01,.08,'#4e1520',0,0,Math.PI/4));
    for(const z of [-3.3,-2.2,-1.1,0,1.1]) for(const s of [-1,1])           // low aisle step lights
      parts.push(part(s*1.3,.04,z,.06,.02,.14,C.amber,1));
    for(const [x,z] of [[-5.45,-3.45],[5.45,-3.45],[-5.45,4.45],[5.45,4.45]]) parts.push(part(x,.04,z,.1,.02,.1,C.amber,1));
    for(const s of [-1,1]) {
      // Row A: low-back recliners with ottomans and side tables on the floor.
      armchair(parts,s*2.2,FRONT_Z,FRONT_TOP,1.35,true,0,true);
      sideTable(parts,s*3.55,FRONT_Z,s<0);
      // Row B: velvet armchairs on brass-edged side risers.
      riser(parts,s<0?-4.85:2.75,s<0?-2.75:4.85,.75,2.25,RISER_B,['front',s<0?'right':'left']);
      armchair(parts,s*3.6,FLANK_Z,FLANK_TOP,1.3,false,RISER_B);
      floorLamp(parts,s*5.3,2.6);
    }
    // Row C: two-step stadium riser with a wide velvet loveseat.
    riser(parts,-1.95,1.95,2.45,2.75,RISER_C/2,['front','left','right']);
    riser(parts,-1.95,1.95,2.75,3.95,RISER_C,['front','left','right']);
    const top=SOFA_TOP, z=SOFA_Z, b=RISER_C;
    parts.push(part(0,b+.06,z+.08,3.0,.12,.86,C.base),
      part(0,b+.26,z+.06,2.7,.28,.82,C.velvetDeep),
      part(0,b+.36,z-.36,2.76,.16,.1,C.velvetHi),                              // front roll
      part(0,top+.38,z+.44,3.0,.84,.22,C.velvetDeep),                         // backrest shell
      part(0,top+.84,z+.44,2.9,.15,.27,C.cushion));                           // headrest roll
    for(const s of [-1,1]) {
      const cx=s*.69, ax=s*1.47;
      parts.push(part(cx,top-.06,z,1.3,.12,.66,C.cushion),                    // seat cushion
        part(cx,top+.4,z+.31,1.28,.6,.08,C.velvetHi),                        // back cushion
        part(cx,top+.22,z+.268,1.16,.02,.012,C.tuft),part(cx,top+.5,z+.268,1.16,.02,.012,C.tuft),
        part(ax,b+.42,z+.04,.26,.6,.9,C.velvetDeep),                          // rolled arm
        part(ax,b+.745,z+.02,.3,.05,.96,C.walnutHi),
        part(ax,b+.64,z-.43,.28,.2,.09,C.walnut),
        medallion(ax+s*.136,b+.5,z-.12),
        part(s*1.2,top+.18,z+.22,.32,.32,.1,C.pillow,0,s*.28),               // golden throw pillow
        part(s*1.2,top+.18,z+.214,.06,.06,.1,C.brassHi,.6,s*.28));
      for(const k of [-1,0,1]) parts.push(part(cx+k*.36,top+.36,z+.267,.035,.035,.012,C.brass,.35),
        part(cx+k*.36,top+.003,z,.04,.006,.04,C.tuft));
      for(const fz of [-.34,.44]) parts.push(part(s*1.42,b+.025,z+fz,.08,.05,.08,C.brass,.35));
    }
    // Stage apron under the screen: shallow, top at y .50 below the opening.
    parts.push(part(0,.25,-4.97,11.4,.5,.36,'#2a141c'),
      part(0,.485,-4.79,11.4,.03,.05,C.brass,.35),
      part(0,.25,-4.785,11.0,.04,.02,C.amber,1));
    return parts;
  }

  // North: proscenium hugging the 7.36 × 4.14 m aperture (|x| < 3.68, .60 < y < 4.74).
  // Nothing stands in front of the opening; the inner bevel sits flush behind its glass.
  // The screen leaves no room above for a valance: one brass light strip sits on the header.
  function northParts(dim) {
    const B=shine(dim,.35,.15);
    const parts=[
      part(-3.83,2.67,-5.0,.2,4.3,.09,C.brass,B),                              // flush inner bevel
      part(3.83,2.67,-5.0,.2,4.3,.09,C.brass,B),
      part(0,4.80,-5.0,7.86,.05,.09,C.brass,B),
      part(0,.53,-5.0,7.86,.06,.09,C.brass,B),
      part(-4.08,2.69,-4.93,.26,4.36,.2,C.walnut),part(4.08,2.69,-4.93,.26,4.36,.2,C.walnut),
      part(0,4.87,-4.93,8.42,.08,.2,C.walnut),part(0,.50,-4.93,8.42,.06,.2,C.walnut),
      part(-3.95,2.69,-4.83,.03,4.28,.03,C.brassHi,shine(dim,.6)),part(3.95,2.69,-4.83,.03,4.28,.03,C.brassHi,shine(dim,.6)),
      part(0,4.87,-4.82,3.2,.025,.02,C.brassHi,shine(dim,.9,.5)),             // header light strip
    ];
    for(const s of [-1,1]) {
      // Pleated curtains: alternating depth and tone read as deep folds.
      for(let i=0;i<9;i++) {
        const x=s*(4.33+i*.13), deep=i%2;
        parts.push(part(x,2.455,deep?-4.9:-4.98,.15,4.91,deep?.22:.16,i%3===1?C.velvetHi:deep?C.velvet:C.velvetDeep));
      }
      parts.push(part(s*4.85,1.3,-4.78,1.18,.11,.06,C.brass,shine(dim,.5,.2)),      // tieback
        part(s*5.39,1.17,-4.76,.08,.28,.08,C.brassHi,shine(dim,.6)),
        part(s*5.39,.99,-4.76,.12,.1,.1,C.brass,shine(dim,.5,.2)));
      // Art-deco sunburst beside each curtain.
      parts.push(part(s*5.9,3.4,-5.08,.45,.45,.06,C.walnut,0,Math.PI/4));
      for(const a of [-.9,-.45,0,.45,.9]) parts.push(part(s*5.9+Math.sin(a)*.135,3.4+Math.cos(a)*.135,-5.04,.03,.27,.03,C.brassHi,shine(dim,.6),-a));
      parts.push(part(s*5.9,3.4,-5.03,.105,.105,.04,C.amber,shine(dim,1,.6),Math.PI/4));
      // Poster frame + picture light.
      parts.push(...posterFrame(s*7.2,2.12,-5.1,0,dim));
      tower(parts,s*5.82,-4.62,dim);
      subwoofer(parts,s*6.30,-4.62,dim);
    }
    centreBar(parts,dim);
    return parts;
  }

  // The 7.1.4 array you can see; audio-stage.js places the sound at the same spots. Fronts face +z and every
  // layer stands at least 9 mm proud of the one behind it.
  // An octagon facing z: four bars through one centre, all in one plane and one paint.
  function driver(parts,x,y,front,size,color,glow=0) {
    for(let k=0;k<4;k++) parts.push(part(x,y,front-.014,size,size*.4142,.028,color,glow,k*Math.PI/4));
  }
  function woofer(parts,x,y,front,size,dim) {
    driver(parts,x,y,front+.015,size,C.brass,shine(dim,.35,.15));
    driver(parts,x,y,front+.030,size*.8,'#15100f');
    driver(parts,x,y,front+.041,size*.26,'#33262a');
  }
  // A 3-way mastering monitor, 1.92 m tall, its ribbon at the ear height of the front row (1.44).
  function tower(parts,x,z,dim) {
    const f=z+.235, ring=shine(dim,.35,.15);                                 // f: face of the baffle
    parts.push(part(x,.03,z,.46,.06,.50,C.walnut),part(x,.085,z,.44,.05,.46,C.brass,ring),  // stepped plinth
      part(x,1.005,z,.42,1.79,.42,C.walnutHi),part(x,1.90,z,.38,.04,.38,C.walnut),         // enclosure and its stepped crown
      part(x-.205,1.0,z,.03,1.60,.36,C.walnut),part(x+.205,1.0,z,.03,1.60,.36,C.walnut),   // sculpted cheeks
      part(x,1.01,f-.02,.36,1.69,.04,'#1b1416'));                             // acoustic baffle
    woofer(parts,x,.47,f,.28,dim);
    woofer(parts,x,.80,f,.28,dim);
    driver(parts,x,1.10,f+.015,.20,C.brassHi,shine(dim,.6));                  // golden midrange
    driver(parts,x,1.10,f+.030,.15,'#15100f');
    driver(parts,x,1.10,f+.041,.06,C.brass,ring);
    parts.push(part(x,1.44,f,.21,.30,.03,C.brass,ring),                       // ribbon tweeter in its waveguide
      part(x,1.44,f+.010,.15,.24,.03,'#15100f'),
      part(x,1.44,f+.020,.04,.19,.03,C.brassHi,shine(dim,.6)),
      part(x,1.72,f,.16,.02,.03,C.brass,ring),                                // maker's bar
      part(x,.25,f,.03,.03,.03,C.amber,shine(dim,.9,.35)));                   // power light
  }
  // x 6.30, not further out: the entrance corridor's velvet wall (cinema-foyer.js) starts at x 6.55.
  function subwoofer(parts,x,z,dim) {
    parts.push(part(x,.30,z,.48,.52,.46,C.walnutHi));
    for(const a of [-1,1]) for(const b of [-1,1]) parts.push(part(x+a*.18,.025,z+b*.17,.06,.05,.06,C.brass,shine(dim,.35,.15)));
    woofer(parts,x,.35,z+.23,.36,dim);
    parts.push(part(x,.095,z+.23,.30,.034,.024,'#15100f'));                   // bass port
  }
  // On two feet in front of the apron, top at .49: under its brass nose and well under the picture.
  function centreBar(parts,dim) {
    const z=-4.62, f=z+.12;
    for(const s of [-1,1]) parts.push(part(s*.9,.18,z,.12,.36,.16,C.walnut),
      ...[.25,.86].map(x=>part(s*x,.42,f+.004,.28,.084,.03,C.brass,shine(dim,.35,.15))),
      ...[.25,.86].map(x=>part(s*x,.42,f+.014,.24,.056,.03,'#15100f')));
    parts.push(part(0,.42,z,2.56,.14,.24,C.walnutHi),part(0,.42,f-.005,2.46,.104,.03,'#1b1416'),
      part(1.12,.42,f+.004,.02,.02,.03,C.amber,shine(dim,.9,.35)));
    for(const x of [-.55,0,.55]) {                                            // three golden drivers
      driver(parts,x,.42,f+.019,.096,C.brassHi,shine(dim,.6));
      driver(parts,x,.42,f+.029,.07,'#15100f');
      driver(parts,x,.42,f+.039,.026,C.brass,shine(dim,.35,.15));
    }
  }
  // A wall-hung surround facing the seats; `back` is the x of its rear panel on side s.
  function surround(s,back,dim) {
    const z=1.74, at=o=>s*(back-o);                                          // between the poster (z 1.31) and the sconce (z 2.2)
    return [part(at(0),2.45,z,.16,.12,.12,C.brass,shine(dim,.35,.15)),part(at(.12),2.45,z,.22,.64,.38,C.walnutHi),
      part(at(.235),2.45,z,.03,.58,.32,C.brass,shine(dim,.35,.15)),part(at(.246),2.45,z,.03,.52,.27,'#1b1416'),
      part(at(.256),2.24,z,.03,.02,.02,C.amber,shine(dim,.9,.35))];
  }
  // Lb / Rb on the south wall, facing the screen, well outside the booth window (|x| < 1.36).
  function rearSurround(x,dim) {
    const y=2.55, z=5.66;
    return [part(x,y,5.83,.12,.12,.16,C.brass,shine(dim,.35,.15)),part(x,y,z,.38,.64,.22,C.walnutHi),
      part(x,y,z-.115,.32,.58,.03,C.brass,shine(dim,.35,.15)),part(x,y,z-.126,.27,.52,.03,'#1b1416'),
      part(x,y-.21,z-.136,.02,.02,.03,C.amber,shine(dim,.9,.35))];
  }
  // A height speaker hung in its coffer, firing down; its lowest point is y 4.787.
  function heightSpeaker(x,z,dim) {
    return [part(x,4.985,z,.30,.05,.30,C.brass,shine(dim,.5,.2)),part(x,4.90,z,.42,.16,.42,C.walnutHi),
      part(x,4.822,z,.36,.03,.36,C.brass,shine(dim,.5,.2)),part(x,4.812,z,.30,.03,.30,'#1b1416'),
      part(x,4.802,z+.11,.025,.03,.025,C.amber,shine(dim,.85,.22))];
  }
  // Walnut slats of two depths on a dark-backed panel: a mastering room's diffuser. `back`: x of the panel, 50 mm thick.
  function diffuser(s,back,z,w,dim) {
    const at=o=>s*(back-o), n=Math.floor(w/.14), parts=[part(at(0),2.6,z,.05,2.6,w,C.walnut)];
    for(let i=0;i<n;i++) parts.push(part(at(i%2 ? .042 : .03),2.6,z+(i-(n-1)/2)*.14,.05,2.5,.07,C.walnutHi));
    for(const y of [1.29,3.91]) parts.push(part(at(.035),y,z,.07,.04,w+.03,C.brass,shine(dim,.35,.15)));
    return parts;
  }
  const DIFFUSERS=[[-2.325,1.3],[3.2,1.2]];                                    // between the sconces and the posters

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
      part(s*11.804,1.03,0,.04,.015,11.6,C.brass,shine(dim,.35,.15)),
      ...surround(s,11.80,dim),                                              // Ls / Rs
      ...DIFFUSERS.flatMap(([z,w])=>diffuser(s,11.84,z,w,dim)));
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
    for(const x of [-3.4,3.4]) parts.push(...rearSurround(x,dim));              // Lb / Rb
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
    for(const x of [-4.1,4.1]) for(const z of [-1.6,2.0]) parts.push(...heightSpeaker(x,z,dim));   // Tfl / Tfr / Trl / Trr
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
  const posterSpots=[[-7.2,2.12,-5.035,0,'cinema-north'],[7.2,2.12,-5.035,0,'cinema-north'],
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
      box(0,2.67,-5.074,7.84,4.5,.15,'#85583f');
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
    // The real house hangs the entrance corridor in place of the east wall: the right surround and its
    // diffusers go on that wall's near face (their panels stand 20 mm proud of its velvet pleats).
    if(typeof cinemaFoyer!=='undefined') {
      const hang=()=>scenery('surround-east'+tag,()=>[...surround(1,cinemaFoyer.W1-.08,dimmed),
        ...DIFFUSERS.flatMap(([z,w])=>diffuser(1,cinemaFoyer.W1-.03,z,w,dimmed))],{layer:'upper'});
      if(typeof inGroup==='function') inGroup('cinema-east',hang); else hang();
    }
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
      if ((wallDocked || wallParked) && hasActiveMedia()) {
        mediaRooms.group('cinema-north',()=>
          addLight(QUAD, chain(translate(0, 0.04, -2.2), rotX(-Math.PI / 2), scale(8.6, 4.6, 1)), rgb('#d6e3f5'), 0.14));
        // Projector beam: two crossed soft planes from the booth lens to the screen.
        if (!hidden?.has('cinema-south') && !hidden?.has('cinema-north')) {
          const sy=screen.dims[1], tilt=Math.atan2(3.36-sy,5.69+4.94), length=Math.hypot(3.36-sy,5.69+4.94);
          addLight(QUAD, chain(translate(0, (3.36 + sy) / 2, 0.375), rotX(Math.PI / 2 - tilt), scale(1.1, length, 1)), rgb('#ffdca0'), 0.045);
          addLight(QUAD, chain(translate(0, (3.36 + sy) / 2, 0.375), rotX(-tilt), rotY(Math.PI / 2), scale(length, 0.9, 1)), rgb('#ffdca0'), 0.04);
          addLight(QUAD, chain(translate(0, 0.05, 1.2), rotX(-Math.PI / 2), scale(1.9, 7.4, 1)), rgb('#ffd8a8'), 0.06);
        }
      }
      if (!dimmed) mediaRooms.group('cinema-north',()=>
        addLight(QUAD, chain(translate(0, 0.05, -4.1), rotX(-Math.PI / 2), scale(8, 1.2, 1)), rgb('#ffc27a'), 0.08));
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
  const seatedNow=()=>typeof kid!=='undefined' && !!kid?.seated;
  // While seated the screen is not a click target: a stray click must not open the panel mid-film.
  const hit=ray=>typeof mediaRooms==='undefined' ? null
    : mediaRooms.hitTargets(ray,seatedNow() ? seatTargets : [screen,...seatTargets]);
  const near=k=>Math.abs(k.x)<4.2 && k.z< -1.8;
  const hasKid=()=>typeof kid!=='undefined' && !!kid;
  const nearSeat=k=>{
    if(!k) return null;
    let best=null, bestD=1.45;
    for(const s of seats) {
      const d=Math.hypot(k.x-s.x,k.z-s.z);
      if(d<bestD) { best=s; bestD=d; }
    }
    return best;
  };
  function seatCoords(id) {
    const s = seats.find(seat => seat.id === id);
    if (!s) return null;
    return { x: s.x, y: s.y, z: s.z, face: Math.atan2(-s.x, -4.94 - s.z) };
  }
  function currentTitle() {
    return (active >= 0 && files[active]?.name) ? files[active].name : '';
  }
  // Sit the kid on a seat: room.js lowers the eye and bends the legs.
  function sitIn(id) {
    const s=seats.find(seat=>seat.id===id);
    if(!s || !hasKid()) return false;
    const net = typeof window !== 'undefined' ? window.houseNet : null;
    if (net?.claimSeat && !net.claimSeat(s.id)) return false;
    localClear();
    const faceToScreen = Math.atan2(-s.x, -4.94 - s.z);
    Object.assign(kid,{x:s.x,z:s.z,face:faceToScreen,moving:false,
      seated:{id:s.id,y:s.y,eyeY:s.eyeY,standX:s.standX,standZ:s.standZ}});
    if(typeof destination!=='undefined') destination=null;
    enterSeatView(s);
    return true;
  }
  function standUp(keepDestination=false) {
    if(!hasKid() || !kid.seated) return false;
    if (typeof window !== 'undefined') window.houseNet?.releaseSeat?.();
    const {standX,standZ}=kid.seated;
    if(Number.isFinite(standX) && Number.isFinite(standZ)) { kid.x=standX; kid.z=standZ; }
    kid.seated=null;
    leaveSeatView();
    if(!keepDestination && typeof destination!=='undefined') destination=null;
    return true;
  }
  const prompt=k=>{
    if(k?.seated) return '';
    const s=nearSeat(k);
    if(s) return '影院 · '+s.label+' · 点击或按 E 坐下';
    return k && near(k) ? '影院 · E / Enter 打开银幕' : '影院 · 走近银幕放片 · 走近丝绒座椅入座';
  };
  // The short word for what use() does from here; null means E does nothing.
  const verb=k=>!k || k.seated ? null : nearSeat(k) ? '坐下' : near(k) ? '放映' : null;
  const use=k=>{
    if(!k || k.seated) return;
    const s=nearSeat(k);
    if(s) return sitIn(s.id);
    if(near(k)) open('screen');
  };

  // ------------------------------------------------------------ seated IMAX framing
  const FILL_KEY='house-cinema-fill', FILL_MIN=.58, FILL_MAX=.88, FILL_DEFAULT=.72;
  const validFill=v=>Number.isFinite(v) && v>=FILL_MIN && v<=FILL_MAX;
  let fill=FILL_DEFAULT;
  try { const saved=Number.parseFloat(localStorage.getItem(FILL_KEY)); if(validFill(saved)) fill=saved; } catch {}
  let rememberedView=null, rememberedPitch=null, seatEase=null, fillTimer=0, hintTimer=0, readoutTimer=0, hintEl=null;
  const SEAT_HINT='滚轮 调巨幕大小 · 空格/移动 起身 · Esc 遥控放映';
  const later=(fn,ms)=>typeof setTimeout==='function' ? setTimeout(fn,ms) : 0;
  const cancel=id=>{ if(id && typeof clearTimeout==='function') clearTimeout(id); };

  function hintNode() {
    if(typeof document==='undefined' || !document.body || typeof document.createElement!=='function') return null;
    if(!hintEl) {
      hintEl=document.createElement('div');
      hintEl.id='cinemaSeatHint';
      hintEl.setAttribute?.('role','status');
      hintEl.hidden=true;
      document.body.appendChild(hintEl);
    }
    return hintEl;
  }
  function showSeatText(text,ms) {
    const el=hintNode();
    if(!el) return;
    cancel(hintTimer); cancel(readoutTimer);
    el.textContent=text;
    el.hidden=false;
    el.classList?.remove('gone');
    hintTimer=later(()=>{ el.classList?.add('gone'); readoutTimer=later(()=>{ el.hidden=true; },400); },ms);
  }
  function hideSeatText() {
    cancel(hintTimer); cancel(readoutTimer);
    if(hintEl) hintEl.hidden=true;
  }

  // Where the viewer's eye sits: leaned toward the centre line and raised toward the screen.
  // Only the camera moves; the body, the seat and the network pose stay put.
  const SCREEN_Z=-4.936;
  function leanEye(s) {
    const cy=screen.dims[1];
    return { x:s.x*.25, z:s.z, y:s.eyeY+.45*(cy-s.eyeY) };
  }
  // The vertical half-angle tangent that makes the mean width of the screen `share` of the viewport,
  // never cropping a corner.
  function solveTanHalf(eye,aspect,share) {
    const cy=screen.dims[1], hw=(screen.dims[3]-.08)/2, hh=(screen.dims[4]-.08)/2;
    let fx=-eye.x, fy=cy-eye.y, fz=SCREEN_Z-eye.z;
    const fl=Math.hypot(fx,fy,fz); fx/=fl; fy/=fl; fz/=fl;
    const rl=Math.hypot(fx,fz), rx=-fz/rl, rz=fx/rl;
    const ux=-rz*fy, uy=rz*fx-rx*fz, uz=rx*fy;
    const at=(sx,sy)=>{
      const dx=sx*hw-eye.x, dy=cy+sy*hh-eye.y, dz=SCREEN_Z-eye.z, depth=dx*fx+dy*fy+dz*fz;
      return [(dx*rx+dz*rz)/depth,(dx*ux+dy*uy+dz*uz)/depth];
    };
    const bl=at(-1,-1), br=at(1,-1), tr=at(1,1), tl=at(-1,1), all=[bl,br,tr,tl];
    const meanW=(tr[0]-tl[0]+br[0]-bl[0])/4;
    return Math.max(meanW/(aspect*share),
      Math.max(...all.map(p=>Math.abs(p[0])))/(aspect*.98),
      Math.max(...all.map(p=>Math.abs(p[1])))/.98);
  }
  function enterSeatView(s) {
    seatEase=null;
    if(typeof firstPerson!=='undefined') {
      if(rememberedView===null) {
        rememberedView=firstPerson;
        rememberedPitch=typeof cameraRig!=='undefined' ? cameraRig.pitch : null;
      }
      firstPerson=true;                                        // never written to gameroom-view
      if(typeof describeView==='function' && typeof viewHint!=='undefined' && viewHint) describeView();
    }
    const eye=leanEye(s);
    if(typeof cameraRig!=='undefined') cameraRig.setPitch?.(Math.atan2(screen.dims[1]-eye.y, Math.hypot(eye.x, SCREEN_Z-eye.z)));
    showSeatText(SEAT_HINT,2800);
  }
  function leaveSeatView() {
    seatEase=null;
    hideSeatText();
    if(rememberedView!==null && typeof firstPerson!=='undefined') {
      firstPerson=rememberedView;
      if(typeof describeView==='function' && typeof viewHint!=='undefined' && viewHint) describeView();
      if(rememberedPitch!==null && typeof cameraRig!=='undefined') cameraRig.setPitch?.(rememberedPitch);
    }
    rememberedView=rememberedPitch=null;
  }
  // X in here: look straight at the middle of the screen, from wherever this player stands or sits. Standing, the
  // view is level; a seat has its own lens, framed for looking at the screen's centre, so it gets that pitch back.
  function faceScreen() {
    if(!hasKid() || typeof scene==='undefined' || scene!=='影院') return false;
    const s=seatOfKid(), at=s || kid;
    kid.face=Math.atan2(-at.x, SCREEN_Z-at.z);
    if(kid.posture===2) kid.posture=0;                          // a crawler gets up: X no longer does that here
    if(typeof cameraRig!=='undefined') {
      const eye=s ? leanEye(s) : null;
      cameraRig.setPitch?.(eye ? Math.atan2(screen.dims[1]-eye.y, Math.hypot(eye.x, SCREEN_Z-eye.z)) : 0);
      cameraRig.setElevation?.(0);
      cameraRig.setYaw?.(kid.face-Math.PI);                     // third person: from behind, toward the screen
    }
    return true;
  }
  // V while seated is the viewer's own choice: nothing to restore afterwards.
  function forgetView() { if(seatedNow()) rememberedView=rememberedPitch=null; }
  const seatOfKid=()=>seatedNow() && typeof scene!=='undefined' && scene==='影院'
    ? seats.find(s=>s.id===kid.seated.id) || null : null;
  // Called every frame by room.js. Null unless a viewer is seated here in first person.
  function seatView(aspect,dt) {
    if(!seatedNow() && rememberedView!==null) leaveSeatView();   // stood up by another path
    const s=seatOfKid();
    if(!s || (typeof firstPerson!=='undefined' && !firstPerson) || !(aspect>0)) { seatEase=null; return null; }
    const eye=leanEye(s);
    const yaw=(x,z)=>Math.atan2(-x,SCREEN_Z-z);
    const turn=Math.atan2(Math.sin(yaw(eye.x,eye.z)-yaw(s.x,s.z)), Math.cos(yaw(eye.x,eye.z)-yaw(s.x,s.z)));
    const goal={ x:eye.x, z:eye.z, eyeY:eye.y, turn, logT:Math.log(solveTanHalf(eye,aspect,fill)) };
    const reduced=typeof cameraRig!=='undefined' && cameraRig.reducedMotion;
    if(!seatEase || seatEase.id!==s.id) {
      const fov=typeof cameraRig!=='undefined' && cameraRig.firstPersonFov ? cameraRig.firstPersonFov(aspect) : 1.1;
      seatEase={ id:s.id, x:s.x, z:s.z, eyeY:s.eyeY, turn:0, logT:Math.log(Math.tan(fov/2)) };
    }
    const k=reduced ? 1 : 1-Math.exp(-(Number.isFinite(dt) ? Math.max(0,dt) : 0)/.28);
    for(const key of Object.keys(goal)) seatEase[key]+=(goal[key]-seatEase[key])*k;
    return { x:seatEase.x, z:seatEase.z, eyeY:seatEase.eyeY, turn:seatEase.turn, tanHalf:Math.exp(seatEase.logT) };
  }
  // The wheel (and pinch) resize the screen for a seated viewer. True = the event is spent.
  function seatWheel(deltaPx) {
    if(!seatOfKid() || wallDocked || (typeof firstPerson!=='undefined' && !firstPerson) || !Number.isFinite(deltaPx)) return false;
    fill=Math.max(FILL_MIN,Math.min(FILL_MAX,fill*Math.exp(-deltaPx*.0011)));
    cancel(fillTimer);
    fillTimer=later(()=>{ try { localStorage.setItem(FILL_KEY,fill.toFixed(3)); } catch {} },300);
    const end=fill<=FILL_MIN+.001 ? ' · 影院氛围' : fill>=FILL_MAX-.001 ? ' · 巨幕沉浸' : '';
    showSeatText(Math.round(fill*100)+'%'+end,700);
    return true;
  }

  // ------------------------------------------------------------ arrow keys as a remote
  let osdEl=null, osdTimer=0;
  function osd(text) {
    if(typeof document==='undefined' || !document.body) return;
    if(!osdEl) { osdEl=document.createElement('div'); osdEl.id='cinemaOsd'; document.body.appendChild(osdEl); }
    cancel(osdTimer);
    osdEl.textContent=text;
    osdEl.hidden=false;
    osdTimer=later(()=>{ osdEl.hidden=true; },900);
  }
  // True when the screen took the key: a parked film, or the native site (parked or docked).
  function wallKey(code) {
    if(!ARROWS.has(code) || (!wallParked && !wallDocked)) return false;
    if(typeof scene==='undefined' || scene!=='影院') return false;
    noteAction();
    if(streamMode && streamBridge) {
      if(!streamNativeOpened) return false;
      streamBridge.postMessage({ owner: 'cinema', action:'key', url:streamURL, key:code });
      return true;
    }
    if(streamMode && (siteEmbedKind==='youtube' || siteEmbedKind==='vimeo') && (code==='ArrowLeft' || code==='ArrowRight')) {
      const at=siteEmbedTime(), step=code==='ArrowLeft' ? -5 : 5;
      if(at===null || !controlSiteEmbed('seekTo',[Math.max(0,at+step),true])) return false;
      osd(step<0 ? '« 5 秒' : '5 秒 »');
      window.houseCinemaSync?.updateSiteMedia?.(streamURL,streamTitle,{t:Math.max(0,at+step),paused:siteEmbedPlaying()===false,rate:1});
      return true;
    }
    if(wallDocked || !ui?.video || !hasVideo()) return false;   // docked film: keyboard() has it
    const video=ui.video;
    if(code==='ArrowLeft' || code==='ArrowRight') {
      if(!Number.isFinite(video.duration)) return false;
      const step=code==='ArrowLeft' ? -5 : 5;
      video.currentTime=Math.max(0,Math.min(video.duration,video.currentTime+step));
      osd(step<0 ? '« 5 秒' : '5 秒 »');
    } else {
      video.volume=Math.max(0,Math.min(1,video.volume+(code==='ArrowUp' ? .1 : -.1)));
      if(code==='ArrowUp') video.muted=false;
      osd('音量 '+Math.round(video.volume*100)+'%');
      syncDock();
    }
    return true;
  }

  const noteAction=()=>{ if(typeof window!=='undefined') window.houseCinemaSync?.onLocalAction?.(); };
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

  const streamSites = Object.freeze({
    youtube:  Object.freeze({ name: 'YouTube', url: 'https://www.youtube.com/' }),
    bilibili: Object.freeze({ name: 'Bilibili', url: 'https://www.bilibili.com/' }),
    netflix:  Object.freeze({ name: 'Netflix', url: 'https://www.netflix.com/' }),
    iqiyi:    Object.freeze({ name: '爱奇艺', url: 'https://www.iqiyi.com/' }),
    douyin:   Object.freeze({ name: '抖音', url: 'https://www.douyin.com/' }),
  });
  function normalizeStreamURL(value) {
    const text = String(value ?? '').trim();
    if (!text || /[\s\\]/.test(text)) return null;
    const hostPort = /^(?:localhost|[\w.-]+\.[a-z]+|(?:\d+\.){3}\d+):\d+(?:[/?#]|$)/i;
    const explicit = /^[a-z][a-z\d+.-]*:/i.test(text) && !hostPort.test(text);
    const candidate = explicit ? text : 'https://' + text.replace(/^\/+/, '');
    try {
      const url = new URL(candidate);
      if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password || !url.hostname) return null;
      return url.href;
    } catch { return null; }
  }

  let ui, files=[], active=-1, videoURL, subtitleURL, track, subtitleTicket=0, session=0, focusBefore;
  let wallDocked=false, wallParked=false, lightsDim=true, lastDockKey='', lastQuadKey='';
  let streamMode=false, streamBridge=null, streamURL='', streamTitle='', streamFill=false, streamOpenSent=false, streamNativeOpened=false;
  // Latest native playback report { t, paused, rate } for the page on the wall (null until one arrives).
  let streamLastMedia=null;
  let lastStreamRect=null, lastStreamQuad=null, lastVP=null, lastVW=0, lastVH=0;
  // Site opened by the multiplayer host (never echoed back), and the in-page YouTube/Bilibili embed state.
  let streamFromRemote=false, parkAfterOpen=false, siteEmbedMuted=false, siteEmbedKind='', siteClock=null, ytListening=false;
  const ARROWS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);
  const YT_ORIGIN = 'https://www.youtube.com';
  const YT_ORIGINS = new Set([YT_ORIGIN, 'https://www.youtube-nocookie.com']);
  const VIMEO_ORIGIN = 'https://player.vimeo.com';
  const YT_COMMANDS = new Set(['playVideo', 'pauseVideo', 'seekTo', 'mute', 'unMute', 'setPlaybackRate']);
  // Live WebRTC screen share from the host (multiplayer). Lives in #cinemaVideo.srcObject.
  let liveStream=null, liveTitle='', liveMutedBefore=false, liveHandle=null;
  const DOCK_EYE = { x: 0, y: 2.67, z: 1.05 };
  const DOCK_TARGET = { x: 0, y: 2.67, z: -4.94 };
  const DOCK_FOV = 0.85;
  const FRAME_TOP = 4.91;   // walnut header bar over the screen (northParts)
  const WALL_BASE_W = 1280, WALL_BASE_H = 720;  // = inner screen 7.36 × 4.14 m (16:9, no stretch)
  const WALL_FILL_BASE_W = WALL_BASE_W, WALL_FILL_BASE_H = WALL_BASE_H;
  const paintDocked=()=>{ if(typeof document!=='undefined') document.body?.classList?.toggle?.('cinema-docked',!!wallDocked); };
  const isOpen=()=>!!ui?.dialog.open || wallDocked;
  const isWallDocked=()=>wallDocked;
  const hasVideo=()=>!!videoURL || !!liveStream;
  const isWallProjecting=()=>wallParked && (hasVideo() || (streamMode && !!streamURL));
  const hasActiveMedia=()=>hasVideo() || (streamMode && !!streamURL);
  function openExternalUrl(url) {
    if (!url || typeof document === 'undefined' || !document.createElement) return;
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.click();
  }
  function streamEmbedURL(rawUrl, startSeconds = 0, opts = {}) {
    const normalized = normalizeStreamURL(rawUrl);
    if (!normalized) return null;
    const u = new URL(normalized), host = u.hostname.toLowerCase().replace(/^(www|m)\./, '');
    const start = Number.isFinite(startSeconds) && startSeconds > 0 ? Math.floor(startSeconds) : 0;
    if (['youtube.com', 'youtu.be', 'youtube-nocookie.com', 'music.youtube.com'].includes(host)) {
      const id = host === 'youtu.be' ? u.pathname.split('/')[1]
        : (u.pathname === '/watch' ? u.searchParams.get('v') : /^\/(?:embed|shorts|live)\/([^/]+)\/?$/.exec(u.pathname)?.[1]);
      if (/^[\w-]{6,20}$/.test(id || '')) {
        const origin = typeof location !== 'undefined' && /^https?:$/.test(location.protocol || '') ? location.origin : '';
        return `${YT_ORIGIN}/embed/${id}?autoplay=1&rel=0&enablejsapi=1&playsinline=1`
          + (opts?.muted ? '&mute=1' : '') + (start ? `&start=${start}` : '')
          + (origin ? `&origin=${encodeURIComponent(origin)}` : '');
      }
    }
    if (host === 'bilibili.com' || host === 'player.bilibili.com') {
      const bvid = /^\/video\/(BV[0-9A-Za-z]+)/.exec(u.pathname)?.[1]
        || (host === 'player.bilibili.com' ? u.searchParams.get('bvid') : '');
      const aid = /^\/video\/av(\d+)/.exec(u.pathname)?.[1]
        || (host === 'player.bilibili.com' ? u.searchParams.get('aid') : '');
      const page = u.searchParams.get('p') || u.searchParams.get('page');
      const pArg = /^\d+$/.test(page || '') && Number(page) > 1 ? `&page=${page}` : '';
      const tArg = start ? `&t=${start}` : '';
      if (/^BV[0-9A-Za-z]{8,14}$/.test(bvid || '')) {
        return `https://player.bilibili.com/player.html?bvid=${bvid}&high_quality=1&danmaku=0&autoplay=1${pArg}${tArg}`;
      }
      if (/^\d+$/.test(aid || '')) {
        return `https://player.bilibili.com/player.html?aid=${aid}&high_quality=1&danmaku=0&autoplay=1${pArg}${tArg}`;
      }
    }
    const douyin = douyinVideoId(u);
    if (douyin) return `https://open.douyin.com/player/video?vid=${douyin}&autoplay=1`;
    const vimeo = vimeoVideoId(u);
    if (vimeo) return `https://player.vimeo.com/video/${vimeo}?autoplay=1&muted=1` + (start ? `#t=${start}s` : '');
    return null;
  }
  // HTTPS only, standard port, exact hosts, strict numeric ids.
  function douyinVideoId(u) {
    if (u.protocol !== 'https:' || (u.port && u.port !== '443')) return '';
    const host = u.hostname.toLowerCase(), path = u.pathname;
    let id = '';
    if (host === 'open.douyin.com') id = path === '/player/video' ? u.searchParams.get('vid') : '';
    else if (host === 'iesdouyin.com' || host === 'www.iesdouyin.com') id = /^\/share\/video\/(\d+)\/?$/.exec(path)?.[1];
    else if (host === 'douyin.com' || host === 'www.douyin.com') {
      id = /^\/video\/(\d+)\/?$/.exec(path)?.[1] || u.searchParams.get('modal_id');
    }
    return /^\d{15,22}$/.test(id || '') ? id : '';
  }
  function vimeoVideoId(u) {
    if (u.protocol !== 'https:' || (u.port && u.port !== '443')) return '';
    const host = u.hostname.toLowerCase();
    const id = host === 'player.vimeo.com' ? /^\/video\/(\d+)\/?$/.exec(u.pathname)?.[1]
      : (host === 'vimeo.com' || host === 'www.vimeo.com') ? /^\/(\d+)\/?$/.exec(u.pathname)?.[1] : '';
    return /^\d{5,15}$/.test(id || '') ? id : '';
  }
  // A Douyin home / feed page (no /video/ and no modal_id): the playing clip only shows up as a vid.
  function isDouyinFeed(url) {
    try {
      const u = new URL(url);
      const host = u.hostname.toLowerCase();
      return u.protocol === 'https:' && (!u.port || u.port === '443')
        && (host === 'douyin.com' || host === 'www.douyin.com')
        && !/^\/video\//.test(u.pathname) && !u.searchParams.has('modal_id');
    } catch { return false; }
  }
  function clearBrowserEmbed() {
    if (ui?.embedFrame) { ui.embedFrame.removeAttribute('src'); ui.embedFrame.hidden = true; }
    if (ui?.embedCard) ui.embedCard.hidden = true;
    if (ui?.wallEmbed) ui.wallEmbed.hidden = true;
    if (ui?.video) ui.video.hidden = false;
  }
  function resetSiteEmbed() {
    siteEmbedMuted = false;
    siteEmbedKind = '';
    siteClock = null;
    streamFromRemote = false;
    parkAfterOpen = false;
  }
  function embedKind(embed) {
    if (!embed) return '';
    if (embed.startsWith(YT_ORIGIN + '/')) return 'youtube';
    if (embed.startsWith('https://player.bilibili.com/')) return 'bilibili';
    if (embed.startsWith('https://open.douyin.com/player/video?')) return 'douyin';
    if (embed.startsWith('https://player.vimeo.com/video/')) return 'vimeo';
    return '';
  }
  // YouTube IFrame API (postMessage only, no external script): "listening" makes the player
  // report infoDelivery { currentTime, playerState, muted } back to this page.
  function listenSiteEmbed() {
    if (ytListening || typeof window === 'undefined' || !window.addEventListener || !ui?.embedFrame) return;
    ytListening = true;
    ui.embedFrame.addEventListener('load', () => {
      if (siteEmbedKind !== 'youtube') return;
      try {
        ui.embedFrame.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 'house-cinema', channel: 'widget' }), YT_ORIGIN);
      } catch {}
    });
    window.addEventListener('message', e => {
      if (!YT_ORIGINS.has(e.origin) || siteEmbedKind !== 'youtube' || !ui?.embedFrame || e.source !== ui.embedFrame.contentWindow) return;
      if (typeof e.data !== 'string' || e.data.length > 20000) return;
      let data;
      try { data = JSON.parse(e.data); } catch { return; }
      const info = data && (data.event === 'infoDelivery' || data.event === 'initialDelivery') && data.info;
      if (!info || typeof info !== 'object') return;
      const clock = siteClock || { t: 0, at: Date.now(), playing: null, rate: 1 };
      const now = Date.now();
      if (Number.isFinite(info.currentTime) && info.currentTime >= 0) { clock.t = info.currentTime; clock.at = now; }
      else if (clock.playing) { clock.t += (now - clock.at) / 1000 * clock.rate; clock.at = now; }
      if (Number.isFinite(info.playbackRate)) clock.rate = Math.max(0.5, Math.min(2, info.playbackRate));
      if (Number.isInteger(info.playerState)) clock.playing = info.playerState === 1 || info.playerState === 3;
      if (info.muted === false) siteEmbedMuted = false;
      siteClock = clock;
      // A host watching in a plain browser shares the real embed position too.
      if (streamMode && !streamBridge && (!streamFromRemote || window.houseNet?.canControlCinema?.()) && clock.playing !== null) {
        window.houseCinemaSync?.updateSiteMedia?.(streamURL, streamTitle,
          { t: clock.t, paused: !clock.playing, rate: clock.rate });
      }
    });
  }
  function siteEmbedTime() {
    const kind = currentSiteKind();
    if (!siteClock || (kind !== 'youtube' && kind !== 'vimeo' && kind !== 'native')) return null;
    const elapsed = siteClock.playing === false ? 0 : (Date.now() - siteClock.at) / 1000 * siteClock.rate;
    return Math.max(0, siteClock.t + elapsed);
  }
  const siteEmbedPlaying = () => {
    const kind = currentSiteKind();
    return siteClock && (kind === 'youtube' || kind === 'vimeo' || kind === 'native') ? siteClock.playing : null;
  };
  function controlSiteEmbed(func, args = []) {
    if (!YT_COMMANDS.has(func) || !Array.isArray(args)) return false;
    if (!args.every(a => typeof a === 'boolean' || Number.isFinite(a))) return false;
    if (streamMode && streamBridge) {
      streamBridge.postMessage({ owner: 'cinema', action: 'syncMedia', func, value: typeof args[0] === 'number' ? args[0] : 0 });
      return true;
    }
    if (siteEmbedKind !== 'youtube' && siteEmbedKind !== 'vimeo') return false;
    const target = ui?.embedFrame && !ui.embedFrame.hidden ? ui.embedFrame.contentWindow : null;
    if (!target) return false;
    try {
      if (siteEmbedKind === 'vimeo') {
        const post = (method, value) => target.postMessage(
          JSON.stringify(value === undefined ? { method } : { method, value }), VIMEO_ORIGIN);
        if (func === 'playVideo') post('play');
        else if (func === 'pauseVideo') post('pause');
        else if (func === 'seekTo') post('setCurrentTime', Math.max(0, args[0]));
        else if (func === 'setPlaybackRate') post('setPlaybackRate', Math.max(0.5, Math.min(2, args[0])));
        else if (func === 'unMute') { post('setMuted', false); post('setVolume', 1); }
        else if (func === 'mute') post('setMuted', true);
      } else {
        target.postMessage(JSON.stringify({ event: 'command', func, args }), YT_ORIGIN);
      }
    } catch { return false; }
    const now = Date.now();
    const clock = siteClock || (siteClock = { t: 0, at: now, playing: null, rate: 1 });
    if (func === 'seekTo') { clock.t = Math.max(0, args[0]); clock.at = now; }
    else if (func === 'playVideo' || func === 'pauseVideo') {
      clock.t = siteEmbedTime() ?? clock.t; clock.at = now; clock.playing = func === 'playVideo';
    } else if (func === 'setPlaybackRate') {
      clock.t = siteEmbedTime() ?? clock.t; clock.at = now; clock.rate = Math.max(0.5, Math.min(2, args[0]));
    } else if (func === 'unMute') siteEmbedMuted = false;
    else if (func === 'mute') siteEmbedMuted = true;
    return true;
  }
  function unmuteSiteEmbed(shouldPlay = true) {
    if (!isSiteEmbedMuted()) return false;
    const ok = controlSiteEmbed('unMute');
    if (shouldPlay !== false) controlSiteEmbed('playVideo');
    if (ok) siteEmbedMuted = false;
    syncDock();
    return ok;
  }
  const isSiteEmbedMuted = () => !!(streamMode && !streamBridge && siteEmbedMuted && ui?.embedFrame && !ui.embedFrame.hidden);
  const isSiteOnWall = () => !!(streamMode && !!streamURL && (wallParked || wallDocked));
  const currentSiteKind = () => (streamMode ? (streamBridge ? 'native' : siteEmbedKind) : '');
  // Mac app: a real web page is on the native TV screen (docked or parked), even a homepage.
  const hasNativeStream = () => !!(!away && streamMode && !!streamBridge && (wallDocked || wallParked));
  // True while the page on the wall was opened by following a friend, not by this player.
  const isRemoteStream = () => !!(streamMode && streamFromRemote);
  const currentStreamTitle = () => (streamMode ? String(streamTitle || '') : '');
  // Read-only views for the host's hybrid LIVE ⇄ DIRECT switch (net.js).
  const isStreamFilled = () => !!(streamMode && streamFill);
  const currentStreamUrl = () => (streamMode ? (streamURL || '') : '');
  const currentStreamMedia = () => (streamMode && streamLastMedia ? { ...streamLastMedia } : null);
  function renderBrowserEmbed(url, title, startSeconds = 0, opts = {}) {
    if (!ui?.wallEmbed) return;
    const embed = streamEmbedURL(url, startSeconds, opts);
    siteEmbedKind = embedKind(embed);
    siteEmbedMuted = !!(siteEmbedKind === 'vimeo' || (opts?.muted && siteEmbedKind === 'youtube'));
    siteClock = (siteEmbedKind === 'youtube' || siteEmbedKind === 'vimeo')
      ? { t: Number.isFinite(startSeconds) && startSeconds > 0 ? Math.floor(startSeconds) : 0, at: Date.now(), playing: null, rate: 1 }
      : null;
    if (siteEmbedKind === 'youtube') listenSiteEmbed();
    ui.wallEmbed.hidden = false;
    if (ui.wallEmpty) ui.wallEmpty.hidden = true;
    if (ui.video) ui.video.hidden = true;
    if (embed) {
      if (ui.embedCard) ui.embedCard.hidden = true;
      if (ui.embedFrame) {
        ui.embedFrame.src = embed;
        ui.embedFrame.hidden = false;
      }
    } else {
      if (ui.embedFrame) { ui.embedFrame.removeAttribute('src'); ui.embedFrame.hidden = true; }
      if (ui.embedSite) ui.embedSite.textContent = `${title || '在线影源'} · 浏览器内嵌模式`;
      if (ui.embedMsg) {
        ui.embedMsg.textContent = '普通浏览器受站点安全策略（X-Frame-Options）限制无法直接内嵌主页。直接在下方粘贴任意 B 站 BV / YouTube 视频链接即可在本 3D 银幕播放；使用 Mac 独立版「我的小屋.app」可直接把整个主页嵌在 3D 墙屏中浏览。';
      }
      if (ui.embedInput) ui.embedInput.value = '';
      if (ui.embedCard) ui.embedCard.hidden = false;
    }
  }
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

  const WALL_CUTOUT_BLEED = 0.048;
  function wallAperture() {
    return { x: 0, y: screen.dims[1], z: -4.936, w: screen.dims[3] - 0.08, h: screen.dims[4] - 0.08 };
  }
  function isValidWallHomography(bl, br, tr, tl) {
    const dx1 = br.x - tr.x, dy1 = tr.y - br.y;
    const dx2 = tl.x - tr.x, dy2 = tr.y - tl.y;
    const sx = bl.x - br.x + tr.x - tl.x;
    const sy = -bl.y + br.y - tr.y + tl.y;
    const det = dx1 * dy2 - dx2 * dy1;
    if (!Number.isFinite(det) || Math.abs(det) <= 1e-6) return false;
    const g = (sx * dy2 - sy * dx2) / det;
    const h = (dx1 * sy - dy1 * sx) / det;
    return Number.isFinite(g) && Number.isFinite(h) && (1 + g > 0.05) && (1 + h > 0.05) && (1 + g + h > 0.05);
  }
  function projectWallQuad(vp, vw, vh, bleed = 0) {
    if (!vp || !(vw > 0 && vh > 0)) return null;
    if (typeof cutaway === 'function' && cutaway()?.hiddenGroups?.has('cinema-north')) return null;
    const hw = (screen.dims[3] - 0.08) / 2 + bleed, hh = (screen.dims[4] - 0.08) / 2 + bleed;
    const cy = screen.dims[1], z = -4.936;
    const bl = projectPoint(vp, -hw, cy - hh, z, vw, vh);
    const br = projectPoint(vp,  hw, cy - hh, z, vw, vh);
    const tr = projectPoint(vp,  hw, cy + hh, z, vw, vh);
    const tl = projectPoint(vp, -hw, cy + hh, z, vw, vh);
    if (!bl || !br || !tr || !tl) return null;
    const cross = (br.x - bl.x) * (tl.y - bl.y) - (br.y - bl.y) * (tl.x - bl.x);
    if (!(cross < -400) || !isValidWallHomography(bl, br, tr, tl)) return null;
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

  function streamQuadFrom(q, vh) {
    if (!q) return null;
    return {
      blx: q.bl.x, bly: q.bl.y, brx: q.br.x, bry: q.br.y,
      trx: q.tr.x, try: q.tr.y, tlx: q.tl.x, tly: q.tl.y,
      viewportHeight: vh,
    };
  }
  // A parked quad is re-sent once it is 0.2 px from the last one SENT (so error never builds up),
  // and once more, exactly, after 100 ms without movement.
  let seenQuad = null, stillSince = 0;
  function streamQuadChanged(next, sent) {
    const at = typeof performance !== 'undefined' ? performance.now() : Date.now(), seen = seenQuad;
    seenQuad = next;
    if (!next || !sent) return !!next !== !!sent;
    const apart = (from, min) => ['blx','bly','brx','bry','trx','try','tlx','tly','viewportHeight'].some(k => Math.abs(next[k] - from[k]) >= min);
    if (!seen || apart(seen, 0.001)) stillSince = at;
    return apart(sent, 0.2 - 1e-9) || (at - stillSince >= 100 && apart(sent, 0.001));
  }
  // With __houseDeferWallQuad the room calls flushWallQuad() after gl.flush(), so the page moves with
  // its cutout, not ahead of it. Hiding (null) is never deferred.
  let pendingQuad = null;
  function postParkedQuad(quad) {
    pendingQuad = null;
    if (quad && typeof window !== 'undefined' && window.__houseDeferWallQuad) pendingQuad = quad;
    else streamBridge.postMessage({ owner: 'cinema', action: 'quad', quad });
  }
  function flushWallQuad() {
    const quad = pendingQuad;
    pendingQuad = null;
    // Dropped if the wall was closed, unparked or re-parked in between.
    if (quad && wallParked && streamBridge && quad === lastStreamQuad) streamBridge.postMessage({ owner: 'cinema', action: 'quad', quad });
  }
  function positionWallBar(vp, y, vw, vh) {
    if (!ui?.wallBar) return;
    const frameTop = projectPoint(vp, 0, FRAME_TOP, -4.83, vw, vh)?.y ?? y - 56;
    const barH = ui.wallBar.offsetHeight || 40;
    const topBar = Math.max(12, Math.round(frameTop - barH - 6));
    if (ui.wallBar.style.top !== topBar + 'px') ui.wallBar.style.top = topBar + 'px';
  }
  function syncWallViewport(vp, vw, vh) {
    if (!ui?.wallStage) return null;
    lastVP = vp; lastVW = vw; lastVH = vh;
    if (typeof scene !== 'undefined' && scene === '影院') comeBack(); else holdAway();
    if (typeof scene === 'undefined' || scene !== '影院' || (!wallDocked && !isWallProjecting())) {
      if (!ui.wallStage.hidden) ui.wallStage.hidden = true;
      if (ui.wallBar && !ui.wallBar.hidden) ui.wallBar.hidden = true;
      if (streamMode && streamBridge && wallParked && lastStreamQuad) {
        lastStreamQuad = null;
        streamBridge.postMessage({ owner: 'cinema', action: 'quad', quad: null });
      }
      return null;
    }
    if (streamMode && streamBridge) {
      if (!ui.wallStage.hidden) ui.wallStage.hidden = true;
      if (parkAfterOpen && wallDocked && streamOpenSent && streamNativeOpened) {
        parkAfterOpen = false;
        parkWall(AUTO_REMOTE_PARK);
      }
      if (wallDocked) {
        const q = projectWallQuad(vp, vw, vh, 0);
        if (!q) return null;
        const minX = Math.min(q.bl.x, q.br.x, q.tr.x, q.tl.x);
        const maxX = Math.max(q.bl.x, q.br.x, q.tr.x, q.tl.x);
        const minY = Math.min(q.bl.y, q.br.y, q.tr.y, q.tl.y);
        const maxY = Math.max(q.bl.y, q.br.y, q.tr.y, q.tl.y);
        const rect = { x: Math.round(minX), y: Math.round(minY), width: Math.round(maxX - minX), height: Math.round(maxY - minY), viewportHeight: vh };
        if (rect.width < 40 || rect.height < 40) return null;
        positionWallBar(vp, rect.y, vw, vh);
        const changed = !lastStreamRect ||
          Math.abs(rect.x - lastStreamRect.x) >= 2 ||
          Math.abs(rect.y - lastStreamRect.y) >= 2 ||
          Math.abs(rect.width - lastStreamRect.width) >= 2 ||
          Math.abs(rect.height - lastStreamRect.height) >= 2;
        if (!streamOpenSent) {
          streamOpenSent = true;
          streamNativeOpened = true;
          lastStreamRect = rect;
          if (typeof houseStudy !== 'undefined') houseStudy.releaseWall();
          streamBridge.postMessage({ owner: 'cinema', action: 'open', url: streamURL, rect, fillVideo: streamFill });
        } else if (changed) {
          lastStreamRect = rect;
          streamBridge.postMessage({ owner: 'cinema', action: 'resize', url: streamURL, rect });
        }
        return null;
      }
      if (wallParked) {
        if (!streamNativeOpened) return null;
        const canCut = !!streamBridge.cutout;
        const q = projectWallQuad(vp, vw, vh, canCut ? WALL_CUTOUT_BLEED : 0);
        const sq = streamQuadFrom(q, vh);
        if (streamQuadChanged(sq, lastStreamQuad)) {
          lastStreamQuad = sq;
          postParkedQuad(sq);
        }
        return canCut && q ? wallAperture() : null;
      }
      return null;
    }
    if (document.fullscreenElement || ui.video?.webkitDisplayingFullscreen) {
      if (ui.wallStage.style.transform) ui.wallStage.style.transform = '';
      return null;
    }
    if (wallDocked) {
      const q = projectWallQuad(vp, vw, vh, 0);
      if (!q) { ui.wallStage.hidden = true; return null; }
      const minX = Math.min(q.bl.x, q.br.x, q.tr.x, q.tl.x);
      const maxX = Math.max(q.bl.x, q.br.x, q.tr.x, q.tl.x);
      const minY = Math.min(q.bl.y, q.br.y, q.tr.y, q.tl.y);
      const maxY = Math.max(q.bl.y, q.br.y, q.tr.y, q.tl.y);
      const x = Math.round(minX), y = Math.round(minY);
      const width = Math.round(maxX - minX), height = Math.round(maxY - minY);
      if (width < 40 || height < 40) { ui.wallStage.hidden = true; return null; }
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
        positionWallBar(vp, y, vw, vh);
      }
      return null;
    }
    if (wallParked && (hasVideo() || (streamMode && !streamBridge && !!streamURL))) {
      const q = projectWallQuad(vp, vw, vh, WALL_CUTOUT_BLEED);
      const m = q ? matrix3dForQuad(WALL_BASE_W, WALL_BASE_H, q) : null;
      if (!m) { ui.wallStage.hidden = true; return null; }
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
      return wallAperture();
    }
    return null;
  }

  function mountVideoToWall() {
    if (!ui?.wallStage || !ui.video) return;
    if (ui.video.parentElement !== ui.wallStage) ui.wallStage.append(ui.video);
    ui.wallStage.classList[!hasVideo() ? 'add' : 'remove']('empty');
    if (ui.wallEmpty) ui.wallEmpty.hidden = hasVideo();
  }

  function mountVideoToDialog() {
    if (!ui?.dialogScreen || !ui.video) return;
    if (ui.video.parentElement !== ui.dialogScreen) ui.dialogScreen.append(ui.video);
    ui.video.controls = true;
  }

  // ------------------------------------------------------------ acoustics (audio-stage.js)
  let acousticOpen=false, acousticTimer=0, acousticOff=null, filmStaged=null;
  const audioStage=()=>typeof window!=='undefined' ? window.houseAudioStage : null;
  // Only a film from this computer: a web page or a friend's live share never passes through here.
  function stageFilm() {
    const stage=audioStage();
    if(!stage || !videoURL || liveStream) return;
    filmStaged=!!stage.attachMedia?.(ui.video,'cinema');
    stage.setRoom?.('cinema');
    syncAcoustic();
  }
  let sweepStep=null;                                                          // the speaker being checked just now
  function onSweep(step) {
    sweepStep=step.active ? step : null;
    ui?.sweep?.setAttribute?.('aria-pressed',String(step.active));
    syncAcoustic(); acousticLevels();
  }
  function acousticNote(state) {
    if(sweepStep) return `正在巡检：${sweepStep.label} (${sweepStep.index}/${sweepStep.total})`;
    if(streamMode && streamURL) return audioStage()?.webStatus?.().live
      ? '在线音轨经本机实时处理 · 头部追踪已开启' : (window.houseDesktop?.platform === 'windows' ? '在线网页音轨由 Windows 桌面端接管；本地影片始终可用 7.1.4 声场' : '在线网页音轨由 Mac 桌面端接管；本地影片始终可用 7.1.4 声场');
    if(liveStream) return liveHandle ? '远端直播串流 · 7.1.4 虚拟全景声实时声场' : '远端直播串流 · 系统原声';
    if(!videoURL) return '播放本地影片后，声场自动生效';
    if(filmStaged===false) return '这部影片正以原声播放（声场暂不可用）';
    if(state.mode==='speakers') return '外放澄澈 · 不经过 HRTF 与混响';
    if(state.mode==='bypass') return '原声直通 · 未作任何处理';
    return (state.channels>=6 ? '5.1 原生多声道' : state.preset==='studio' ? '7.1.4 录音棚监听' : '7.1.4 虚拟全景声')+' · 头部追踪已开启';
  }
  // The web page on the native wall is this room's sound source from the moment it opens until it closes.
  function syncWebSound() {
    audioStage()?.setWebSource?.('cinema',streamMode && !!streamBridge && !!streamURL && (wallDocked || wallParked));
  }
  function syncAcoustic() {
    const stage=audioStage(), panel=ui?.acoustic;
    if(!acousticOpen || !stage || !panel) return;
    const state=stage.getState();
    for(const b of panel.querySelectorAll?.('button[data-mode]') || []) b.setAttribute('aria-pressed',String(b.dataset.mode===state.mode));
    for(const b of panel.querySelectorAll?.('button[data-preset]') || []) b.setAttribute('aria-pressed',String(b.dataset.preset===state.preset));
    for(const b of panel.querySelectorAll?.('button[data-device]') || []) b.setAttribute('aria-pressed',String(b.dataset.device===state.device));
    for(const b of panel.querySelectorAll?.('button[data-depth]') || []) b.setAttribute('aria-pressed',String(b.dataset.depth===state.depth));
    if(ui.acousticNote) ui.acousticNote.textContent=acousticNote(state);
    const web=stage.webStatus?.();
    if(ui.acousticWeb) ui.acousticWeb.hidden=!web || !(streamMode && streamURL);
    if(web && ui.webTap) { ui.webTap.disabled=!web.supported; ui.webTap.setAttribute?.('aria-pressed',String(web.supported && web.enabled)); }
    if(web && ui.webTapState) {
      ui.webTapState.textContent=web.label;
      ui.webTapState.classList[web.live ? 'add' : 'remove']('live');
    }
    panel.classList[wallDocked ? 'remove' : 'add']('over-dock');
  }
  function acousticLevels() {
    const stage=audioStage();
    if(!acousticOpen || !stage) return;
    const film=!!videoURL && !!filmStaged && !ui.video.paused || streamMode && !!stage.webStatus?.().live;
    const levels=film ? stage.getChannelLevels() : null;
    for(const dot of ui.acoustic.querySelectorAll?.('[data-channel]') || []) {
      const v=sweepStep ? Number(dot.dataset.channel===sweepStep.id) : levels?.[dot.dataset.channel] || 0;
      dot.style.opacity=(.28+.72*v).toFixed(2);
      dot.classList[v>.06 ? 'add' : 'remove']('lit');
    }
  }
  function toggleAcoustic(on=!acousticOpen) {
    const stage=audioStage();
    if(!ui?.acoustic || on===acousticOpen || on && !stage) return false;
    acousticOpen=on;
    ui.acoustic.hidden=!on;
    for(const b of [ui.wallAcoustic,ui.dockAcoustic]) b?.setAttribute?.('aria-expanded',String(on));
    if(acousticTimer) { clearInterval(acousticTimer); acousticTimer=0; }
    acousticOff?.(); acousticOff=null;
    stage?.watchLevels?.(on);
    if(!on) stage?.stopChannelSweep?.();
    if(on) {
      acousticOff=stage.onChange(syncAcoustic);
      acousticTimer=setInterval(acousticLevels,90);
      syncAcoustic(); acousticLevels();
    }
    return true;
  }

  function syncDock() {
    syncWebSound();
    if (!ui) return;
    const streaming = streamMode && !!streamURL;
    const showDock = wallParked && hasActiveMedia() && !wallDocked && !ui.dialog.open;
    if (acousticOpen) { if (wallDocked || showDock) syncAcoustic(); else toggleAcoustic(false); }
    if (ui.dock) ui.dock.hidden = !showDock;
    if (ui.wallBtn) ui.wallBtn.disabled = !hasVideo();
    if (ui.wallLocalGroup) ui.wallLocalGroup.hidden = streamMode;
    if (ui.wallStreamGroup) ui.wallStreamGroup.hidden = !streamMode;
    if (ui.wallStage && !streamMode) {
      ui.wallStage.classList[!hasVideo() ? 'add' : 'remove']('empty');
      if (ui.wallEmpty) ui.wallEmpty.hidden = hasVideo();
    }
    const paused = !!ui.video?.paused;
    const muted = !!ui.video?.muted;
    const hudText = ui.hud?.textContent || '';
    if (ui.wallPlay) ui.wallPlay.textContent = paused ? '▶' : '⏸';
    if (ui.wallMute) ui.wallMute.textContent = muted ? '🔇' : '🔊';
    if (ui.wallHud) ui.wallHud.textContent = hudText;
    if (ui.wallPlaylist) ui.wallPlaylist.hidden = files.length === 0;
    if (ui.streamFill) {
      ui.streamFill.setAttribute?.('aria-pressed', String(streamFill));
      ui.streamFill.textContent = streamFill ? '📺 退满屏' : '📺 满屏';
    }
    if (ui.wallDim) {
      ui.wallDim.setAttribute?.('aria-pressed', String(lightsDim));
      ui.wallDim.textContent = lightsDim ? '💡 暗场' : '💡 开灯';
    }
    if (!showDock) return;
    for (const el of [ui.dockPlay, ui.dockBack, ui.dockFwd, ui.dockMute, ui.dockFull]) {
      if (el) el.hidden = streaming;
    }
    if (liveStream && !videoURL) {
      for (const el of [ui.dockPlay, ui.dockBack, ui.dockFwd]) { if (el) el.hidden = true; }
      if (ui.dockTitle) ui.dockTitle.textContent = '📡 ' + (liveTitle || '房主实时投屏');
      if (ui.dockHud) ui.dockHud.textContent = '实时投屏';
      if (ui.dockMute) ui.dockMute.textContent = muted ? '🔇' : '🔊';
      return;
    }
    if (streaming) {
      if (ui.dockTitle) ui.dockTitle.textContent = '🌐 ' + (streamTitle || '在线影院');
      if (ui.dockHud) ui.dockHud.textContent = '60fps 3D 墙幕';
      return;
    }
    const f = files[active];
    if (ui.dockTitle) ui.dockTitle.textContent = f ? f.name : '3D 墙幕放映中';
    if (ui.dockHud) ui.dockHud.textContent = hudText;
    if (ui.dockPlay) ui.dockPlay.textContent = paused ? '▶' : '⏸';
    if (ui.dockMute) ui.dockMute.textContent = muted ? '🔇' : '🔊';
  }
  function openStream(siteOrUrl = 'youtube', opts = {}) {
    const preset = Object.hasOwn(streamSites, siteOrUrl) ? streamSites[siteOrUrl] : null;
    const url = preset ? preset.url : normalizeStreamURL(siteOrUrl);
    if (!url) return false;
    if (!opts.fromRemote) noteAction();
    if (!ui && typeof document !== 'undefined' && document.getElementById('cinemaOverlay')) init();
    const native = typeof window !== 'undefined' && window.houseDesktop?.native &&
      typeof window.houseDesktop.postMessage === 'function' ? window.houseDesktop : null;
    if (!native) {
      if (liveStream) closeLiveStream();
      if (videoURL || ui?.video?.src) releaseVideo();
      streamBridge = null;
      streamMode = true;
      streamFromRemote = !!opts.fromRemote;
      if (streamURL !== url) streamLastMedia = null;
      streamURL = url;
      streamTitle = opts.title || (preset ? preset.name : new URL(url).hostname);
      if (ui?.streamURL) ui.streamURL.value = url;
      if (ui?.dialog?.open) ui.dialog.close();
      wallDocked = true;
      paintDocked();
      wallParked = false;
      lastDockKey = '';
      lastQuadKey = '';
      if (ui?.wallStage) {
        ui.wallStage.classList.remove('parked', 'empty');
        ui.wallStage.hidden = false;
      }
      if (ui?.wallBar) ui.wallBar.hidden = false;
      if (ui?.dock) ui.dock.hidden = true;
      renderBrowserEmbed(url, streamTitle, opts.startSeconds || 0);
      localClear();
      syncDock();
      if (!opts.fromRemote && typeof window !== 'undefined') {
        if (window.houseRtc?.state?.()?.shareKind === 'film') window.houseRtc.stopScreenShare();
        window.houseCinemaSync?.broadcastSite?.(url, streamTitle);
      }
      return true;
    }
    if (away && !opts.fromRemote) away = null;
    // A friend changes the film while the screen is held: remember it, and load it on the way back.
    if (away && streamMode && streamNativeOpened) {
      if (streamURL !== url) { streamLastMedia = null; away.url = url; }
      streamFromRemote = true;
      streamURL = url;
      streamTitle = opts.title || (preset ? preset.name : new URL(url).hostname);
      if (ui?.streamURL) ui.streamURL.value = url;
      return true;
    }
    if (liveStream) closeLiveStream();
    if (videoURL || ui?.video?.src) releaseVideo();
    if (native && typeof houseStereo !== 'undefined') houseStereo?.pauseLocal?.();
    if (native && !opts.fromRemote && typeof houseStudy !== 'undefined') houseStudy.releaseWall();
    streamBridge = native;
    streamMode = true;
    streamFromRemote = !!opts.fromRemote;
    if (streamURL !== url) streamLastMedia = null;
    streamURL = url;
    streamTitle = opts.title || (preset ? preset.name : new URL(url).hostname);
    if (ui?.streamURL) ui.streamURL.value = url;
    if (wallDocked) {
      if (streamOpenSent) {
        if (typeof houseStudy !== 'undefined') houseStudy.releaseWall();
        streamBridge.postMessage({ owner: 'cinema', action: 'navigate', url, rect: lastStreamRect || undefined });
      } else {
        lastStreamRect = null;
      }
    } else {
      wallDocked = true;
      paintDocked();
      wallParked = false;
      streamOpenSent = false;
      lastStreamRect = null;
      lastStreamQuad = null;
    }
    if (ui?.wallStage) ui.wallStage.hidden = true;
    if (ui?.wallBar) ui.wallBar.hidden = false;
    if (ui?.dock) ui.dock.hidden = true;
    localClear();
    syncDock();
    if (!opts.fromRemote && typeof window !== 'undefined') {
      if (window.houseRtc?.state?.()?.shareKind === 'film') window.houseRtc.stopScreenShare();
      window.houseCinemaSync?.broadcastSite?.(url, streamTitle);
    }
    return true;
  }
  function openRemoteSite(rawUrl, startSeconds = 0, opts = {}) {
    const base = normalizeStreamURL(rawUrl);
    if (!base) return false;
    // Host switched LIVE -> DIRECT: drop the WebRTC picture first so two soundtracks never overlap.
    if (liveStream) closeLiveStream();
    const title = typeof opts?.title === 'string' ? opts.title.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 120) : '';
    const native = typeof window !== 'undefined' && window.houseDesktop?.native &&
      typeof window.houseDesktop.postMessage === 'function';
    if (!native) {
      if (!ui && typeof document !== 'undefined' && document.getElementById('cinemaOverlay')) init();
      const inCinema = typeof scene !== 'undefined' && scene === '影院';
      const park = opts?.park !== false && inCinema;
      // Auto-parking needs a real embed; a link that cannot be embedded waits for the guest's click.
      if (!streamEmbedURL(base)) return park ? false : openStream(base, { fromRemote: true, startSeconds, title });
      if (!park) return openStream(base, { fromRemote: true, startSeconds, title });
      if (liveStream) closeLiveStream();
      if (videoURL || ui?.video?.src) releaseVideo();
      streamBridge = null;
      streamMode = true;
      streamURL = base;
      streamTitle = title || new URL(base).hostname;
      if (ui?.streamURL) ui.streamURL.value = base;
      if (ui?.dialog?.open) ui.dialog.close();
      // Stay in 3D roaming: the film appears on the cinema wall with depth occlusion.
      wallDocked = false;
      paintDocked();
      wallParked = true;
      lastDockKey = '';
      lastQuadKey = '';
      if (ui?.wallStage) {
        ui.wallStage.classList.remove('empty');
        ui.wallStage.classList.add('parked');
        ui.wallStage.hidden = false;
      }
      if (ui?.wallBar) ui.wallBar.hidden = true;
      renderBrowserEmbed(base, streamTitle, startSeconds, { muted: true });
      streamFromRemote = true;
      syncDock();
      return true;
    }
    let target = base;
    if (Number.isFinite(startSeconds) && startSeconds > 0) {
      try {
        const u = new URL(base);
        u.searchParams.set('t', String(Math.floor(startSeconds)));
        target = u.href;
      } catch {}
    }
    const inCinema = typeof scene !== 'undefined' && scene === '影院';
    const ok = openStream(target, { fromRemote: true, startSeconds, title });
    // Native wall: the page must be opened once before it can be parked on the 3D wall.
    if (ok) parkAfterOpen = opts?.park !== false && inCinema;
    return ok;
  }
  function switchToLocal() {
    away = null;
    clearBrowserEmbed();
    resetSiteEmbed();
    if (streamMode && streamBridge) closeNative();
    streamMode = false;
    streamURL = ''; streamLastMedia = null;
    streamTitle = '';
    streamOpenSent = false;
    streamNativeOpened = false;
    lastStreamRect = null;
    lastStreamQuad = null;
    lastDockKey = '';
    lastQuadKey = '';
    if (ui?.wallStage) {
      mountVideoToWall();
      ui.wallStage.classList.remove('parked');
      ui.video.controls = true;
    }
    syncDock();
  }
  function nativeState(state) {
    if (!streamMode || (!wallDocked && !wallParked) || !streamBridge || !state) return;
    const u = normalizeStreamURL(state.url);
    const urlChanged = !!u && u !== streamURL;
    if (urlChanged) {
      streamURL = u;
      if (ui?.streamURL) ui.streamURL.value = u;
    }
    if (state.title && typeof state.title === 'string') {
      streamTitle = state.title.replace(/^\(\d+\)\s*/, '')
        .replace(/(?:\s+-\s+YouTube|_哔哩哔哩_bilibili|\s*[-–—]\s*抖音|\s+on\s+Vimeo)$/i, '').trim().slice(0, 200)
        || streamTitle;
    }
    // Clear stale telemetry on URL change BEFORE accepting new media so video A never contaminates video B.
    if (urlChanged) {
      siteClock = null;
      streamLastMedia = null;
    }
    const m = state.media;
    const media = !urlChanged && m && typeof m === 'object' && Number.isFinite(m.t) && m.t >= 0 && typeof m.paused === 'boolean'
      ? { t: m.t, paused: m.paused, rate: Number.isFinite(m.rate) ? Math.max(0.5, Math.min(2, m.rate)) : 1 } : null;
    if (media) {
      siteClock = { t: media.t, at: Date.now(), playing: !media.paused, rate: media.rate };
      streamLastMedia = media;
    }
    if (u && typeof window !== 'undefined' && (!streamFromRemote || window.houseNet?.canControlCinema?.())) {
      // Douyin feed: the address bar never changes while scrolling, so share the playing clip's own link.
      const vid = m && typeof m === 'object' && typeof m.vid === 'string' && /^\d{15,22}$/.test(m.vid) ? m.vid : '';
      const shared = vid && isDouyinFeed(u) ? 'https://www.douyin.com/video/' + vid : u;
      const sync = window.houseCinemaSync;
      if (urlChanged) sync?.broadcastSite?.(shared, streamTitle, media);
      else sync?.updateSiteMedia?.(shared, streamTitle, media);
    }
    if (ui?.streamBack) ui.streamBack.disabled = !state.canGoBack;
    if (ui?.streamFwd) ui.streamFwd.disabled = !state.canGoForward;
    syncDock();
  }
  // Project a live MediaStream (host's WebRTC screen share) onto the 3D wall screen.
  // Replaces any local file / native site stream on this screen; never broadcasts.
  function openLiveStream(stream, title) {
    if (!stream || typeof document === 'undefined') return false;
    if (!ui && document.getElementById('cinemaOverlay')) init();
    if (!ui?.video) return false;
    const label = String(title ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 120);
    if (liveStream === stream) { liveTitle = label; stageLive(); syncDock(); return true; }
    resetSiteEmbed();
    if (streamMode) {
      clearBrowserEmbed();
      if (streamBridge) closeNative();
      streamMode = false; streamURL = ''; streamLastMedia = null; streamTitle = '';
      streamOpenSent = false; streamNativeOpened = false;
      lastStreamRect = null; lastStreamQuad = null;
    }
    if (videoURL || liveStream) {
      ++session;
      active = -1;
      releaseVideo();
      files = [];
      ui.playlist.replaceChildren();
      ui.wallPlaylist?.replaceChildren();
      ui.hud.textContent = ui.status.textContent = '';
    }
    liveMutedBefore = !!ui.video.muted;
    liveStream = stream;
    liveTitle = label;
    try { ui.video.srcObject = stream; } catch { liveStream = null; return false; }
    ui.video.playsInline = true;
    if (!wallDocked) wallParked = true;
    lastDockKey = '';
    lastQuadKey = '';
    if (ui.wallStage) {
      if (ui.dialog.open) ui.dialog.close();
      mountVideoToWall();
      if (!wallDocked) {
        ui.wallStage.classList.add('parked');
        ui.video.controls = false;
      }
    }
    // Autoplay with sound may be blocked: try unmuted first, fall back to muted and auto-unmute on next gesture.
    ui.video.muted = false;
    const p = ui.video.play?.();
    if (p && p.catch) p.catch(() => {
      if (liveStream !== stream) return;
      ui.video.muted = true;
      ui.video.play?.()?.catch?.(() => {});
      if (typeof document !== 'undefined' && document.addEventListener) {
        const unlock = () => {
          for (const ev of ['pointerdown', 'keydown', 'touchend']) document.removeEventListener(ev, unlock, true);
          if (liveStream !== stream || !ui?.video) return;
          ui.video.muted = false;
          ui.video.play?.()?.catch?.(() => {});
          stageLive();
          syncDock();
        };
        for (const ev of ['pointerdown', 'keydown', 'touchend']) document.addEventListener(ev, unlock, true);
      }
      syncDock();
    });
    stageLive();
    syncDock();
    return true;
  }
  // The friend's copy of the host's sound goes through the room's speakers. The element stays muted while it
  // does; with no running WebAudio it simply plays as it always did.
  function stageLive() {
    if (!liveStream || liveHandle || !ui?.video || !liveStream.getAudioTracks?.().length) return;
    const handle = audioStage()?.attachStream?.(liveStream, 'cinema');
    if (!handle) return;
    liveHandle = { ...handle, muted: false };
    ui.video.muted = true;
    audioStage()?.setRoom?.('cinema');
    ui.video.addEventListener?.('volumechange', stageVolume);
    stageVolume();
    syncAcoustic();
  }
  function stageVolume() {
    if (!liveHandle || !ui?.video) return;
    if (!ui.video.muted) { liveHandle.muted = false; ui.video.muted = true; }      // an "unmute" press
    liveHandle.setVolume(liveHandle.muted ? 0 : ui.video.volume ?? 1);
  }
  const isLiveStaged = () => !!liveHandle;
  function closeLiveStream() {
    if (!liveStream) return false;
    try { ui.video.pause(); } catch {}
    detachLive();
    try { ui.video.load(); } catch {}
    if (!videoURL && !(streamMode && streamURL)) {
      wallParked = false;
      lastDockKey = '';
      lastQuadKey = '';
      if (ui.dock) ui.dock.hidden = true;
      if (ui.wallStage) {
        if (!wallDocked) ui.wallStage.hidden = true;
        ui.wallStage.classList.remove('parked');
        ui.video.controls = true;
      }
    }
    syncDock();
    return true;
  }
  const isLiveStreaming = () => !!liveStream;
  function releaseSubtitle() {
    ++subtitleTicket;
    track?.remove();
    track=undefined;
    if(subtitleURL) URL.revokeObjectURL(subtitleURL);
    subtitleURL=undefined;
  }
  function detachLive() {
    if (!liveStream) return;
    liveStream=null;
    liveTitle='';
    if (liveHandle) {
      ui?.video?.removeEventListener?.('volumechange', stageVolume);
      liveHandle.detach();
      liveHandle=null;
    }
    if (ui?.video) {
      try { ui.video.srcObject=null; } catch {}
      ui.video.muted=liveMutedBefore;
    }
  }
  function releaseVideo() {
    const video=ui.video;
    releaseSubtitle();
    video.pause();
    detachLive();
    video.removeAttribute('src');
    video.load();
    if(videoURL) URL.revokeObjectURL(videoURL);
    videoURL=undefined;
  }
  // Passed only by the guest-side auto-park of a host's site; buttons pass DOM events instead.
  const AUTO_REMOTE_PARK = Object.freeze({ autoRemote: true });
  function parkWall(reason) {
    if (!wallDocked) return;
    // 满屏 OFF keeps the whole page on the 3D TV; only an auto-parked remote site fills with video.
    const fillVideo = (reason === AUTO_REMOTE_PARK && streamFromRemote) ? true : streamFill;
    if (!hasActiveMedia() || (streamMode && !streamBridge && !streamEmbedURL(streamURL))) { closeScreen(); return; }
    wallDocked = false;
    paintDocked();
    wallParked = true;
    lastDockKey = '';
    lastQuadKey = '';
    if (ui?.wallBar) ui.wallBar.hidden = true;
    if (streamMode && streamBridge) {
      if (!streamNativeOpened) { closeScreen(); return; }
      streamOpenSent = false;
      lastStreamRect = null;
      const immediateQuad = streamQuadFrom(projectWallQuad(lastVP, lastVW, lastVH, streamBridge.cutout ? WALL_CUTOUT_BLEED : 0), lastVH);
      lastStreamQuad = immediateQuad;
      streamBridge.postMessage({
        owner: 'cinema', action: 'park', keepAudio: true, fillVideo,
        baseWidth: fillVideo ? WALL_FILL_BASE_W : WALL_BASE_W,
        baseHeight: fillVideo ? WALL_FILL_BASE_H : WALL_BASE_H, quad: immediateQuad,
      });
    } else {
      if (ui?.wallStage) ui.wallStage.classList.add('parked');
      if (ui?.video) ui.video.controls = false;
    }
    localClear();
    syncDock();
  }
  function projectToWall() {
    if (!hasVideo() || !ui) return;
    if (wallDocked) { parkWall(); return; }
    wallParked = true;
    wallDocked = false;
    paintDocked();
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
  // Closes the cinema's own page only: the other screens keep theirs.
  function closeNative() {
    streamBridge?.postMessage({ owner: 'cinema', action: 'close' });
  }
  function stopWallProjection() {
    away = null;
    clearBrowserEmbed();
    resetSiteEmbed();
    if (liveStream) closeLiveStream();
    if (streamMode && streamBridge) closeNative();
    streamMode = false;
    streamURL = ''; streamLastMedia = null;
    streamTitle = '';
    streamOpenSent = false;
    streamNativeOpened = false;
    lastStreamRect = null;
    lastStreamQuad = null;
    wallParked = false;
    wallDocked = false;
    paintDocked();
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
    if (typeof window !== 'undefined') window.houseCinemaSync?.broadcastStop?.();
  }
  function closeScreen() {
    away = null;
    clearBrowserEmbed();
    resetSiteEmbed();
    const wasActive = isOpen() || wallParked || streamMode;
    if (streamMode && streamBridge) closeNative();
    streamMode = false;
    streamURL = ''; streamLastMedia = null;
    streamTitle = '';
    streamOpenSent = false;
    streamNativeOpened = false;
    lastStreamRect = null;
    lastStreamQuad = null;
    wallDocked = false;
    paintDocked();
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
    if (typeof window !== 'undefined') window.houseCinemaSync?.broadcastStop?.();
  }
  // Leaving the cinema never leaves kid.seated dangling.
  function leaveSeat() {
    if (hasKid() && kid.seated) {
      if (typeof window !== 'undefined') window.houseNet?.releaseSeat?.();
      kid.seated = null;
    }
    leaveSeatView();
  }
  function close() {
    closeScreen();
    leaveSeat();
  }
  // ------------------------------------------------------------ out of the room and back
  let away = null;   // { resume } while the player is elsewhere and the screen is held
  // Walking out (mediaRooms.leave): the film is parked and held, not closed. A screen that cannot be
  // silenced (a browser embed without a player API) still closes.
  function leaveRoom() {
    leaveSeat();
    if (liveStream) closeLiveStream();
    if (wallDocked) parkWall();
    else if (videoURL && ui?.dialog?.open) projectToWall();
    const holdable = wallParked && (!!videoURL || (streamMode && (!!streamBridge || siteEmbedKind === 'youtube' || siteEmbedKind === 'vimeo')));
    if (holdable) holdAway(); else closeScreen();
  }
  function holdAway() {
    if (away || !wallParked) return;
    away = { resume: false };
    if (streamMode && streamBridge) {
      if (streamLastMedia) streamLastMedia = { ...streamLastMedia, paused: true };
      if (siteClock) siteClock = { t: siteEmbedTime() ?? siteClock.t, at: Date.now(), playing: false, rate: siteClock.rate };
      streamBridge.postMessage({ owner: 'cinema', action: 'park', suspend: true });
      // Friends watching along pause too.
      if (!streamFromRemote && typeof window !== 'undefined') window.houseCinemaSync?.updateSiteMedia?.(streamURL, streamTitle, streamLastMedia);
    } else if (streamMode) {
      away.resume = siteEmbedPlaying() !== false;
      controlSiteEmbed('pauseVideo');
    } else if (videoURL && ui?.video && !ui.video.paused) {
      away.resume = true;
      ui.video.pause();
    }
  }
  function comeBack() {
    const held = away;
    away = null;
    if (!held || !wallParked) return;
    if (streamMode && streamBridge) {
      if (typeof houseStudy !== 'undefined') houseStudy.releaseWall();
      lastStreamQuad = null;                       // the next frame places it
      streamBridge.postMessage({ owner: 'cinema', action: 'park', keepAudio: true, fillVideo: streamFill,
        baseWidth: streamFill ? WALL_FILL_BASE_W : WALL_BASE_W, baseHeight: streamFill ? WALL_FILL_BASE_H : WALL_BASE_H, quad: null });
      if (held.url) streamBridge.postMessage({ owner: 'cinema', action: 'navigate', url: held.url, rect: lastStreamRect || undefined });
    } else if (held.resume) {
      if (streamMode) controlSiteEmbed('playVideo');
      else ui?.video?.play?.()?.catch?.(() => {});
    }
  }
  function handleEscape() {
    if (toggleAcoustic(false)) return;                   // Esc puts the acoustic panel away first
    if (wallDocked) { parkWall(); return; }
    closeScreen();
  }
  let codec='';
  function updateHUD() {
    const {video,hud}=ui;
    const size=resolutionBadge(video.videoWidth,video.videoHeight);
    hud.textContent=size ? size+' · '+(codec || '编码未知') : '';
    syncDock();
  }
  async function select(index, autoPlay=false) {
    noteAction();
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
        event.stopPropagation?.();
        if (toggleAcoustic(false)) return;
        if (wallDocked) parkWall();
        else closeScreen();
      }
      return;
    }
    if(event.ctrlKey || event.metaKey || event.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(target?.tagName || '')) return;
    if(code==='Space' && target?.tagName==='BUTTON') return;
    if(!['Space','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','KeyM','KeyF'].includes(code)) return;
    event.preventDefault();
    noteAction();
    if(code==='KeyM' && !event.repeat && liveHandle) { liveHandle.muted=!liveHandle.muted; stageVolume(); return; }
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
      dockPlay:get('DockPlay'),dockBack:get('DockBack'),dockFwd:get('DockFwd'),
      dockMute:get('DockMute'),dockFull:get('DockFull'),
      wallStage:wget('Stage'),wallEmpty:wget('Empty'),wallEmptyLocal:wget('EmptyLocal'),
      wallEmbed:wget('Embed'),embedFrame:get('EmbedFrame'),embedCard:get('EmbedCard'),
      embedSite:get('EmbedSite'),embedMsg:get('EmbedMsg'),embedForm:get('EmbedForm'),
      embedInput:get('EmbedInput'),embedExternal:get('EmbedExternal'),embedBack:get('EmbedBack'),
      emptyStreams:get('EmptyStreams'),wallBar:wget('Bar'),
      wallLocalGroup:wget('LocalGroup'),wallStreamGroup:wget('StreamGroup'),
      wallPlaylist:wget('Playlist'),wallPlay:wget('Play'),wallSpeed:wget('Speed'),
      wallMute:wget('Mute'),wallHud:wget('Hud'),wallDim:wget('Dim'),
      streamSites:get('StreamSites'),streamURL:get('StreamURL'),streamForm:get('StreamForm'),
      streamBack:get('StreamBack'),streamFwd:get('StreamFwd'),streamFill:get('StreamFill'),
      acoustic:get('Acoustic'),acousticNote:get('AcousticNote'),wallAcoustic:wget('Acoustic'),dockAcoustic:get('DockAcoustic'),
      acousticWeb:get('AcousticWeb'),webTap:get('WebTap'),webTapState:get('WebTapState'),sweep:get('Sweep')};
    ui.video.addEventListener('play',stageFilm);
    button('cinemaWallAcoustic',()=>toggleAcoustic());
    button('cinemaDockAcoustic',()=>toggleAcoustic());
    button('cinemaAcousticClose',()=>toggleAcoustic(false));
    ui.webTap?.addEventListener?.('click',()=>{ const stage=audioStage(); stage?.setWebTap?.(!stage.webStatus().enabled); });
    ui.sweep?.addEventListener?.('click',()=>audioStage()?.runChannelSweep?.('cinema',onSweep));
    ui.acoustic?.addEventListener('click',e=>{
      const pick=e.target?.closest?.('button')?.dataset, stage=audioStage();
      if(pick?.mode) stage?.setMode(pick.mode);
      else if(pick?.preset) stage?.setPreset(pick.preset);
      else if(pick?.device) stage?.setDevice?.(pick.device);
      else if(pick?.depth) stage?.setDepth?.(pick.depth);
    });
    ui.dialog.addEventListener('cancel',e=>{ e.preventDefault(); closeScreen(); });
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
    button('cinemaClose',closeScreen);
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
    if (ui.wallEmptyLocal) {
      ui.wallEmptyLocal.addEventListener('click',pick);
      ui.wallEmptyLocal.addEventListener('keydown',e=>{ if (e.code==='Enter' || e.code==='Space') { e.preventDefault(); pick(); } });
    }
    if (ui.emptyStreams) {
      ui.emptyStreams.addEventListener('click',e=>{
        const id=e.target.closest('button')?.dataset.stream;
        if(id) { e.stopPropagation(); openStream(id); }
      });
    }
    if (ui.wallBar) {
      ui.wallBar.addEventListener('dragover',e=>e.preventDefault());
      ui.wallBar.addEventListener('drop',handleDrop);
      button('cinemaWallPick',pick);
      button('cinemaWallToStream',()=>openStream(streamURL || 'youtube'));
      button('cinemaWallToLocal',switchToLocal);
      ui.streamSites?.addEventListener('click',e=>{
        const id=e.target.closest('button')?.dataset.stream;
        if(id) openStream(id);
      });
      ui.streamForm?.addEventListener('submit',e=>{
        e.preventDefault();
        if(ui.streamURL?.value) openStream(ui.streamURL.value);
      });
      ui.embedForm?.addEventListener('submit',e=>{
        e.preventDefault();
        if(ui.embedInput?.value) openStream(ui.embedInput.value);
      });
      ui.embedExternal?.addEventListener('click',()=>{ if(streamURL) openExternalUrl(streamURL); });
      ui.embedBack?.addEventListener('click',switchToLocal);
      button('cinemaStreamBack',()=>{ if(streamBridge) streamBridge.postMessage({ owner: 'cinema', action: 'back' }); });
      button('cinemaStreamFwd',()=>{ if(streamBridge) streamBridge.postMessage({ owner: 'cinema', action: 'forward' }); });
      button('cinemaStreamReload',()=>{
        if(streamBridge) streamBridge.postMessage({ owner: 'cinema', action: 'reload' });
        else if(streamMode && streamURL) renderBrowserEmbed(streamURL, streamTitle);
      });
      button('cinemaStreamFill',()=>{
        streamFill=!streamFill;
        if(streamBridge) streamBridge.postMessage({ owner: 'cinema', action: 'fill', fillVideo: streamFill });
        syncDock();
      });
      ui.wallPlaylist?.addEventListener('change',()=>select(Number(ui.wallPlaylist.value), true));
      button('cinemaWallSubBtn',()=>ui.subtitles?.click());
      button('cinemaWallPlay',()=>{
        if(!videoURL && !liveStream) { pick(); return; }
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
      button('cinemaWallClose',closeScreen);
    }
    button('cinemaDockPlay',()=>{
      if(!videoURL && !liveStream) return;
      noteAction();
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
      // room.js may already have spent this Esc.
      if(wallDocked && !ui.dialog.open) { if(!(e.code==='Escape' && e.defaultPrevented)) keyboard(e); return; }
      if(!isWallProjecting() || isOpen()) return;
      if(e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target?.tagName || '')) return;
      if(e.code==='KeyF' && !e.repeat) { e.preventDefault(); fullscreen(); }
    });
    window.addEventListener('pagehide',close);
    const resetStage=()=>{ lastDockKey=''; lastQuadKey=''; };
    document.addEventListener?.('fullscreenchange',resetStage);
    ui.video.addEventListener('webkitendfullscreen',resetStage);
  }
  // open('seat-N') sits down; open() / open('screen') docks the 4K wall screen.
  // Sitting survives the screen: Esc parks the movie and the kid keeps watching.
  function open(target) {
    if(typeof target==='string' && target.startsWith('seat-')) { sitIn(target); return; }
    if(typeof document==='undefined' || isOpen() || !document.getElementById('cinemaOverlay')) return;
    if(!ui) init();
    focusBefore=document.activeElement;
    localClear();
    ++session;
    if(canUseWallMode()) {
      wallDocked=true;
      paintDocked();
      wallParked=false;
      lastDockKey='';
      lastQuadKey='';
      streamOpenSent=false;
      lastStreamRect=null;
      if (streamMode && streamBridge) {
        if (ui.wallStage) ui.wallStage.hidden=true;
      } else {
        mountVideoToWall();
        ui.wallStage.classList.remove('parked');
        ui.video.controls=true;
      }
      if(ui.wallBar) ui.wallBar.hidden=false;
      if(ui.dock) ui.dock.hidden=true;
      syncDock();
      if(streamMode) ui.streamURL?.focus();
      else if(videoURL) ui.video.focus();
      else ui.wallEmptyLocal?.focus();
      return;
    }
    mountVideoToDialog();
    if(ui.dock) ui.dock.hidden=true;
    ui.dialog.showModal();
    syncDock();
    ui.video.focus();
  }

  return Object.freeze({seatView,seatWheel,forgetView,wallKey,leaveRoom,isHeld:()=>!!away,drawRoom,drawCeiling,hit,obstacles,seats,seatCoords,currentTitle,sitIn,standUp,prompt,verb,use,open,openStream,openRemoteSite,controlSiteEmbed,unmuteSiteEmbed,isSiteEmbedMuted,isSiteOnWall,hasNativeStream,isRemoteStream,faceScreen,currentStreamTitle,siteEmbedTime,siteEmbedPlaying,currentSiteKind,openLiveStream,closeLiveStream,isLiveStreaming,isLiveStaged,isStreamFilled,currentStreamUrl,currentStreamMedia,nativeState,close,isOpen,isWallDocked,isWallProjecting,dockCamera,syncWallViewport,flushWallQuad,parkWall,handleEscape,projectToWall,stopWallProjection,srtToVtt,resolutionBadge,movieCodec});
})();
if(typeof window!=='undefined') window.houseCinema=houseCinema;
