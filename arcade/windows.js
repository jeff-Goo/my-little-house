'use strict';
// Two small procedural panoramas. Uploaded only when the time palette changes.
const windowView=(()=>{
  const skies=[
    ['#5bacc9','#f8eaca','#fff9c3','#91b8bd','#688f94','#477463','#f1c891','#d36a49'],
    ['#7873a0','#ffc48c','#ffe8a0','#b78589','#855f74','#514865','#ffd594','#91414b'],
    ['#151c43','#67749d','#fff3c9','#444879','#323555','#202943','#9e7590','#533650']
  ];
  let palette=-1, pictures=[];
  function landscape(mode,right) {
    return paint(512,384,(c,w,h)=>{
      const [top,bottom,sun,far,near,trees,house,roof]=skies[mode];
      const sky=c.createLinearGradient(0,0,0,300);
      sky.addColorStop(0,top);sky.addColorStop(1,bottom);
      c.fillStyle=sky;c.fillRect(0,0,w,h);
      const disk=(x,y,r,color)=>{
        c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fillStyle=color;c.fill();
      };
      const poly=(color,...points)=>{
        c.beginPath();
        for(const [x,y] of points)c.lineTo(x,y);
        c.closePath();c.fillStyle=color;c.fill();
      };
      if(mode===2) {
        for(let i=0;i<60;i++) disk((i*177)%w,(i*i*23)%208,i%4===0?2.3:1.2,'#fff4c9');
      } else {
        for(let i=0;i<3;i++) {
          const x=(right?56:10)+i*174, y=54+(i*83)%78;
          c.fillStyle='#fff5de77';
          c.beginPath();c.ellipse(x,y,65,10,0,0,2*Math.PI);c.fill();
        }
      }
      if(right) {
        const y=mode===1?138:85;
        c.shadowBlur=32;c.shadowColor=sun;disk(367,y,37,sun);c.shadowBlur=0;
      }
      for(let i=-1;i<4;i++) {
        const x=i*164+(right?20:95);
        const y=117+(i%2===0?31:0);
        poly(far,[x-180,310],[x,y],[x+192,310]);
        poly('#ffffff88',[x-33,y+35],[x,y],[x+44,y+44],[x+6,y+26],[x-8,y+33]);
      }
      c.beginPath();c.moveTo(0,h);c.lineTo(0,219);
      c.bezierCurveTo(150,right?146:310,310,210,512,right?237:177);
      c.lineTo(512,h);c.fillStyle=near;c.fill();
      for(let i=0;i<6;i++) {
        const x=i*102-40,y=270-((i*39+(right?32:0))%50);
        c.fillStyle=house;c.fillRect(x,y,84,86);
        poly(roof,[x-9,y],[x+42,y-39],[x+93,y]);
        for(let j=0;j<3;j++) {
          c.fillStyle=(j+i)%3 && mode>0?'#ffe9a8':'#473e4c';
          c.fillRect(x+10+24*j,y+12,14,24);
        }
      }
      for(let i=0;i<18;i++) {
        const x=i*33-10,y=202+(i*73%132);
        poly(trees,[x-42,373],[x,y],[x+44,373]);
      }
      c.fillStyle=trees;c.fillRect(0,360,512,24);
    });
  }
  // Time of day comes from houseSky (sky.js), the same table magic.js uses, so the
  // window and the garden agree at 16:00-17:00. The fallback is that same table.
  const phaseOf=h=>typeof houseSky!=='undefined'&&houseSky.phase ? houseSky.phase(h)
    : h<6||h>=19?'night':h<8||h>=16.5?'dusk':'day';
  return function drawWindow(x,hour) {
    if(typeof hour!=='number') hour=typeof houseSky!=='undefined'&&houseSky.hourNow ? houseSky.hourNow()
      : houseCore.clock.hours();
    const mode={day:0,dusk:1,night:2}[phaseOf(hour)];
    if(mode!==palette) {
      pictures.forEach(t=>gl.deleteTexture(t));
      pictures=[landscape(mode,false),landscape(mode,true)];
      palette=mode;
    }
    box(x,2.7,-4.97,4.24,3.2,.1,'#98613f');
    sign(pictures[x>0?1:0],x,2.7,-4.88,4,3);
    box(x,2.7,-4.8,.11,3,.12,'#fff0ce');
    box(x,2.7,-4.8,4,.11,.12,'#fff0ce');
    box(x,1.22,-4.73,4.45,.14,.49,'#b67a50');
  };
})();

// A small visitor perches on the piano after the guided piece. The same bird
// sits on the bookcase in the diary room, but only in the world that earned it.
const visitor=(()=>{
  const rotZ=a=>{
    const c=Math.cos(a),s=Math.sin(a);
    return new Float32Array([c,s,0,0,-s,c,0,0,0,0,1,0,0,0,0,1]);
  };
  const still=matchMedia('(prefers-reduced-motion: reduce)');
  return function drawVisitor(room) {
    if(!world || !pianoStudio.learnedHere(world.id)) return;
    const music=room==='音乐室';
    const t=still.matches?0:clock;
    const hop=Math.max(0,Math.sin(t*1.7)-.87);
    const x=music?-1.27:5.86,y=music?2.69:1.3,z=music?-3.8:-4.46;
    const base=chain(translate(x,y+hop,z),rotY(music ? .36 : -.42));
    const part=(matrix,x,y,z,w,h,d,c)=>draw(CUBE,chain(matrix,translate(x,y,z),scale(w,h,d)),rgb(c));
    for(const s of [-1,1]) {
      part(base,s*.105,.05,.04,.055,.12,.06,'#c58131');
      part(base,s*.105,.022,.09,.08,.04,.19,'#efa845');
    }
    const body=chain(base,translate(0,.29,0),rotX(.07*Math.sin(t*3)));
    part(body,0,0,0,.4,.37,.45,'#346582');
    part(body,0,-.045,.16,.34,.28,.18,'#f8bc6a');
    part(body,0,.02,-.31,.28,.115,.32,'#18394e');
    for(const s of [-1,1]) {
      const wing=chain(body,translate(s*.2,.125,0),rotZ(s*(.12+hop*7)));
      part(wing,0,-.12,-.05,.11,.26,.38,'#204864');
      part(wing,0,-.18,.025,.115,.045,.19,'#89cccd');
    }
    const head=chain(body,translate(0,.235,.12),rotY(.45*Math.sin(t*1.31)),rotZ(.12*Math.sin(t*2)));
    part(head,0,0,0,.38,.35,.33,'#28556f');
    for(const s of [-1,1]) {
      part(head,s*.114,-.01,.167,.126,.14,.025,'#fff2d6');
      part(head,s*.113,.006,.187,.066,t%4.3>4.18 ? .012 : .087,.018,'#1b2532');
    }
    part(head,0,-.067,.21,.103,.08,.123,'#ffb03d');
  };
})();
