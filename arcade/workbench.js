// 编程小书桌 · cozy coding desk for the offline 3D house (classic JS, no imports).
// Assumes box() takes centre coordinates. Textures are painted once on first draw.
const codingBench=(()=>{
  const WOOD='#b97a45',DARK='#8a5a33',BEZEL='#23262f',CREAM='#efe6d2';
  // Static parts: [x,y,z,w,h,d,colour,glow]. Desk spans x±1.82, z -3.57..-2.11, top y 0.65 before lift.
  const parts=[
    [0,0.62,-2.84,3.64,0.06,1.46,WOOD,0],            // desktop
    [0,0.38,-3.50,3.40,0.40,0.03,DARK,0],            // modesty panel
    [-1.72,0.295,-2.20,0.08,0.59,0.08,DARK,0],[1.72,0.295,-2.20,0.08,0.59,0.08,DARK,0],
    [-1.72,0.295,-3.48,0.08,0.59,0.08,DARK,0],[1.72,0.295,-3.48,0.08,0.59,0.08,DARK,0],
    // two monitors: bezel, neck, foot (top edge y 1.675)
    [-0.78,1.20,-3.25,1.46,0.95,0.06,BEZEL,0],[-0.78,0.85,-3.31,0.10,0.40,0.06,'#3a3f4c',0],[-0.78,0.665,-3.25,0.44,0.03,0.26,'#3a3f4c',0],
    [0.78,1.20,-3.25,1.46,0.95,0.06,BEZEL,0],[0.78,0.85,-3.31,0.10,0.40,0.06,'#3a3f4c',0],[0.78,0.665,-3.25,0.44,0.03,0.26,'#3a3f4c',0],
    // keyboard: tray, key rows with gaps, accent Esc + Enter
    [-0.10,0.67,-2.50,1.10,0.04,0.38,'#4a4f5c',0],
    [-0.06,0.705,-2.64,0.94,0.03,0.065,CREAM,0],[-0.10,0.705,-2.55,1.00,0.03,0.065,CREAM,0],
    [-0.14,0.705,-2.46,0.92,0.03,0.065,CREAM,0],[0.41,0.705,-2.505,0.12,0.03,0.155,'#f2a65a',0],
    [-0.57,0.705,-2.64,0.10,0.03,0.065,'#e86a5c',0],
    [-0.47,0.705,-2.37,0.30,0.03,0.065,'#d8cfbb',0],[-0.10,0.705,-2.37,0.40,0.03,0.065,'#7cc6b8',0],[0.29,0.705,-2.37,0.32,0.03,0.065,'#d8cfbb',0],
    // mouse: pad, body, wheel, cable
    [0.85,0.655,-2.48,0.44,0.01,0.36,'#3b6e8f',0],[0.85,0.68,-2.45,0.11,0.04,0.17,'#f4efe6',0],
    [0.85,0.705,-2.50,0.02,0.015,0.04,'#d9534f',0],[0.85,0.66,-2.76,0.012,0.01,0.40,'#2b2b33',0],
    // cactus in clay pot
    [-1.50,0.74,-2.50,0.20,0.18,0.20,'#c8693f',0],[-1.50,0.84,-2.50,0.23,0.04,0.23,'#d77d4f',0],
    [-1.50,0.862,-2.50,0.19,0.01,0.19,'#4a3426',0],[-1.50,1.00,-2.50,0.09,0.28,0.09,'#4caf50',0],
    [-1.575,0.99,-2.50,0.06,0.04,0.05,'#43a047',0],[-1.615,1.04,-2.50,0.045,0.12,0.045,'#43a047',0],
    [-1.425,1.04,-2.50,0.06,0.04,0.05,'#43a047',0],[-1.385,1.08,-2.50,0.045,0.10,0.045,'#43a047',0],
    [-1.50,1.155,-2.50,0.05,0.03,0.05,'#ff7fae',0.3]
  ];
  const CODE=[ // pseudo-code lines as [text,colour] segments (original, no user data)
    [['函数 ','#c792ea'],['种花','#82aaff'],['(花瓣数) {','#e8e6f0']],
    [['  让 ','#c792ea'],['角度 = ','#e8e6f0'],['0','#f78c6c']],
    [['  重复 ','#c792ea'],['花瓣数','#ffcb6b'],[' 次 {','#e8e6f0']],
    [['    画弧线','#82aaff'],['(角度, ','#e8e6f0'],['半径','#ffcb6b'],[')','#e8e6f0']],
    [['    角度 += ','#e8e6f0'],['360','#f78c6c'],[' / 花瓣数','#e8e6f0']],
    [['  }','#e8e6f0']],
    [['  如果 ','#c792ea'],['阳光 > ','#e8e6f0'],['3','#f78c6c'],[' {','#e8e6f0']],
    [['    开花','#82aaff'],['()  ','#e8e6f0'],['// 真好看!','#6a9955']],
    [['  }','#e8e6f0']],[['}','#e8e6f0']]
  ];
  const paintCode=(ctx,w,h)=>{
    ctx.fillStyle='#1b1f2e';ctx.fillRect(0,0,w,h);
    ctx.fillStyle='#2a3048';ctx.fillRect(0,0,w,28);
    ['#ff6b6b','#ffd166','#06d6a0'].forEach((c,i)=>{ctx.fillStyle=c;ctx.beginPath();ctx.arc(16+i*18,14,5,0,7);ctx.fill();});
    ctx.font='15px monospace';ctx.fillStyle='#e8e6f0';ctx.fillText('花园.码',72,19);
    ctx.fillStyle='#232842';ctx.fillRect(0,28,34,h-28);
    ctx.fillStyle='rgba(130,170,255,0.10)';ctx.fillRect(34,28+2*27+8,w-34,4*27);   // loop block
    ctx.fillStyle='rgba(255,203,107,0.10)';ctx.fillRect(34,28+6*27+8,w-34,3*27);   // if block
    ctx.fillStyle='#82aaff';ctx.fillRect(34,28+2*27+8,4,4*27);
    ctx.fillStyle='#ffcb6b';ctx.fillRect(34,28+6*27+8,4,3*27);
    ctx.font='bold 17px monospace';ctx.textBaseline='middle';
    CODE.forEach((line,i)=>{
      const y=50+i*27;ctx.fillStyle='#5c6688';ctx.fillText(String(i+1),i<9?12:6,y);
      let x=46;line.forEach(([t,c])=>{ctx.fillStyle=c;ctx.fillText(t,x,y);x+=ctx.measureText(t).width;});
    });
  };
  const paintPlot=(ctx,w,h)=>{
    ctx.fillStyle='#0b3a3c';ctx.fillRect(0,0,w,h);
    for(let s=16;s<w;s+=16){ctx.strokeStyle=s%64?'rgba(140,230,220,0.12)':'rgba(140,230,220,0.30)';
      ctx.beginPath();ctx.moveTo(s+0.5,0);ctx.lineTo(s+0.5,h);if(s<h){ctx.moveTo(0,s+0.5);ctx.lineTo(w,s+0.5);}ctx.stroke();}
    ctx.strokeStyle='rgba(180,255,240,0.5)';ctx.strokeRect(8.5,8.5,w-17,h-17);
    const cx=w/2,cy=h/2+6;ctx.globalCompositeOperation='lighter';ctx.lineWidth=1.6;
    [[4,118,'#7ef9e0',0],[4,118,'#ff9ad5',Math.PI/8],[6,70,'#ffe28a',0],[5,44,'#9db8ff',0.3]].forEach(([k,R,c,rot])=>{
      ctx.strokeStyle=c;ctx.shadowColor=c;ctx.shadowBlur=10;ctx.beginPath();
      for(let a=0;a<=6.2832;a+=0.01){const r=R*Math.cos(k*a);ctx.lineTo(cx+r*Math.cos(a+rot),cy+r*Math.sin(a+rot));}
      ctx.closePath();ctx.stroke();
    });
    ctx.strokeStyle='#ffe28a';[12,22].forEach(r=>{ctx.beginPath();ctx.arc(cx,cy,r,0,7);ctx.stroke();});
    ctx.shadowBlur=0;ctx.globalCompositeOperation='source-over';
    ctx.strokeStyle='rgba(180,255,240,0.45)';ctx.setLineDash([4,4]);
    ctx.beginPath();ctx.moveTo(cx-140,cy);ctx.lineTo(cx+140,cy);ctx.moveTo(cx,cy-130);ctx.lineTo(cx,cy+130);ctx.stroke();
    ctx.setLineDash([]);ctx.fillStyle='rgba(200,255,245,0.8)';ctx.font='13px monospace';ctx.fillText('笔绘 · 花 №7',20,30);
  };
  // Match the height of the neighbouring desks while keeping feet on the floor.
  const lift=.38;
  for(const part of parts) {
    const isLeg=part[1]-part[4]/2<.001;
    part[1]+=isLeg?lift/2:lift;
    if(isLeg) part[4]+=lift;
  }
  const motion=typeof matchMedia==='function'?matchMedia('(prefers-reduced-motion: reduce)'):null;
  let codeTex=null,plotTex=null;
  // The same two canvases, for monitors placed elsewhere (indoor-villa.js).
  function textures(){
    if(!codeTex && typeof paint==='function'){codeTex=paint(512,320,paintCode);plotTex=paint(512,320,paintPlot);} // once only
    return {codeTex,plotTex};
  }
  function draw(){
    textures();
    for(let i=0;i<parts.length;i++){const b=parts[i];box(b[0],b[1],b[2],b[3],b[4],b[5],b[6],b[7]);}
    sign(codeTex,-0.78,1.20+lift,-3.198,1.36,0.85);
    sign(plotTex,0.78,1.20+lift,-3.198,1.36,0.85);
    const still=motion&&motion.matches;
    box(1.42,0.75+lift,-3.20,0.03,0.03,0.01,'#5cf2b0',still?0.8:0.55+0.45*Math.sin(clock*2.4)); // power light
  }
  return {draw,textures};
})();
