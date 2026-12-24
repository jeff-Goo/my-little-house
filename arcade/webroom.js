'use strict';

const houseWebRoom = (() => {
  const sites=Object.freeze({
    youtube:'https://www.youtube.com/',
    github:'https://github.com/',
    bilibili:'https://www.bilibili.com/',
  });
  const names={youtube:'YouTube',github:'GitHub',bilibili:'Bilibili',custom:'网址 / 书签'};
  const colors=['#c34339','#353642','#4094ac','#b07b4e'];
  const ids=[...Object.keys(sites),'custom'];
  const screen={id:'screen',group:'webroom-north',dims:[0,1.95,-4.99,5.6,2.8,.09]};
  // Two side columns keep the centre wide open: outer pair near the north
  // corners, inner pair forward. Nothing stands between a centre viewer and
  // the eye-level screen (tools/b6-sightline-test.mjs).
  const spots=[[-5.475,-2.62],[-4.1,-.35],[4.1,-.35],[5.475,-2.62]];
  const pedestals=ids.map((id,i)=>({
    id,dims:[spots[i][0],.78,spots[i][1],1.56,1.56,1.42],
  }));
  const obstacles=Object.freeze(pedestals.map(p=>Object.freeze([...p.dims])));
  const part=(x,y,z,w,h,d,color,glow=0,rz=0,ry=0)=>({x,y,z,w,h,d,color,glow,rz,ry});
  const W={walnut:'#3d2a20',walnutHi:'#5c4035',oak:'#c9a27a',brass:'#c9984f',brassHi:'#e0b45a',
    charcoal:'#262c2e',ivory:'#f3e5d0',glow:'#fff6df',warm:'#ffe0ab'};
  // Pedestals and emblems stay under y = 1.56 and outside |x| < 3.3, so no centre
  // viewer's line of sight to the eye-level wall screen crosses them.
  function pedestalParts() {
    const parts=[];
    for(const [i,p] of pedestals.entries()) {
      const [x,,z]=p.dims, color=colors[i], f=z+.05;
      parts.push(part(x,.04,z,1.4,.08,1.26,W.walnut),                         // foot
        part(x,.38,z,1.2,.6,1.06,W.walnut),                                   // fluted body
        part(x,.7,z,1.32,.08,1.18,W.brass,.3),part(x,.755,z,1.42,.03,1.28,W.brassHi,.45),  // collar
        part(x,.8,z,1.56,.06,1.42,W.oak),                                     // oak top (to y .83)
        part(x,.47,z+.568,1.19,.41,.012,W.brass,.3));                         // nameplate bezel
      for(let k=0;k<8;k++) {
        const fx=x-.525+k*.15;
        parts.push(part(fx,.38,z+.545,.07,.52,.04,W.walnutHi),part(x+(k<4?-.615:.615),.38,z-.4+(k%4)*.27,.04,.52,.07,W.walnutHi));
      }
      if(p.id==='youtube') {
        parts.push(part(x,.88,f,.5,.1,.26,W.brass,.3),
          part(x,1.2,f,1.0,.62,.16,'#c4302b',.35),part(x,1.2,f,1.08,.5,.15,'#c4302b',.35),   // rounded badge
          part(x,1.2,f,.92,.68,.15,'#c4302b',.35));
        for(const [cx,cy] of [[-.5,.3],[.5,.3],[-.5,-.3],[.5,-.3]])
          parts.push(part(x+cx*.98,1.2+cy*.9,f,.11,.11,.15,'#c4302b',.35,Math.PI/4));
        parts.push(part(x,1.2,f+.085,.82,.46,.02,'#8e1f1b'));
        for(let j=0;j<6;j++) parts.push(part(x-.13+j*.052,1.2,f+.11,.056,.34-j*.058,.03,W.glow,1));
      } else if(p.id==='github') {
        parts.push(part(x,.88,f,.86,.08,.5,'#4b52b8',.6),part(x,.93,f,.6,.04,.36,'#3a3f55'),  // indigo ring
          part(x,1.2,f,.72,.48,.3,'#3a3f55'),part(x,1.16,f,.82,.34,.28,'#3a3f55'),
          part(x,1.455,f,.5,.04,.26,'#3a3f55'),                                // brow
          part(x,.98,f,.4,.07,.22,'#3a3f55'));                                 // collar
        for(const s of [-1,1]) parts.push(
          part(x+s*.25,1.43,f,.18,.18,.24,'#3a3f55',0,-s*.35),                // ears
          part(x+s*.25,1.42,f+.125,.08,.08,.01,W.ivory,.5,-s*.35),
          part(x+s*.12,1.18,f+.175,.07,.1,.02,'#bff6ff',1),                    // eyes
          part(x+s*.34,1.11,f+.16,.16,.015,.02,W.ivory,.5,s*.15),              // whiskers
          part(x+s*.34,1.07,f+.16,.16,.015,.02,W.ivory,.5,-s*.12));
        parts.push(part(x,1.13,f+.16,.56,.3,.02,W.ivory,.5),part(x,1.075,f+.175,.06,.035,.02,'#3a3f55'));
      } else if(p.id==='bilibili') {
        parts.push(part(x,1.13,f,1.0,.56,.3,'#4fb6d8',.35),part(x,1.13,f,1.06,.48,.28,'#4fb6d8',.35),
          part(x,1.15,f+.155,.86,.44,.02,'#2b6e80'),
          part(x,1.17,f+.165,.72,.32,.02,'#123c44',.25));                      // CRT glass
        for(const s of [-1,1]) parts.push(
          part(x+s*.14,1.455,f,.03,.17,.03,'#d0d8dc',.5,s*.5),                 // antennas (top 1.53)
          part(x+s*.181,1.53,f,.04,.04,.04,W.glow,1),
          part(x+s*.35,.86,f,.12,.04,.2,'#2b6e80'),                            // feet
          part(x+s*.17+s*.025,1.205,f+.18,.1,.026,.012,'#bff6ff',1,-s*.6),    // > <
          part(x+s*.17+s*.025,1.155,f+.18,.1,.026,.012,'#bff6ff',1,s*.6),
          part(x+.27+s*.06,.935,f+.17,.05,.05,.03,'#d0d8dc',.5,Math.PI/4));   // tuning knobs
        for(let k=0;k<4;k++) parts.push(part(x-.32+k*.06,.935,f+.168,.03,.05,.02,'#123c44',.25));
        parts.push(part(x,1.14,f+.18,.08,.02,.01,'#bff6ff',1));                // little mouth
      } else {
        parts.push(part(x,.88,f,.62,.1,.3,W.brass,.3),
          part(x,1.2,f,1.0,.58,.05,'#8a5a32'),                                // cover
          part(x-.235,1.2,f+.04,.44,.52,.03,'#fff1d6',.55),part(x+.235,1.2,f+.04,.44,.52,.03,'#fff1d6',.55),
          part(x,1.2,f+.06,.03,.54,.03,W.walnutHi),                            // spine
          part(x+.06,.86,f+.07,.05,.2,.012,'#b3263a',.4));                    // ribbon bookmark
        for(let k=0;k<4;k++) parts.push(part(x-.235,1.36-k*.08,f+.058,.3,.014,.01,'#c9a27a'));
        parts.push(part(x+.22,1.22,f+.06,.24,.24,.02,W.brass,.5),part(x+.22,1.22,f+.06,.24,.24,.02,W.brass,.5,Math.PI/4),
          part(x+.22,1.22,f+.075,.17,.17,.01,'#fff1d6',.55,Math.PI/4),
          part(x+.22,1.22,f+.085,.025,.2,.01,'#b3263a',.4,.6),                // compass needle
          part(x+.43,1.5,f+.06,.1,.02,.01,W.glow,1),part(x+.43,1.5,f+.06,.02,.1,.01,W.glow,1));
      }
    }
    // Layered woven geometric rug framing the four pedestals.
    parts.push(part(0,.01,-1.1,15.2,.02,6.6,'#6a3d2c'),part(0,.02,-1.1,14.6,.028,6.0,'#c49a6c'),   // 14 mm a layer
      part(0,.027,-1.1,13.8,.042,5.2,'#a87650'),part(0,.055,1.15,7.2,.014,.06,W.brassHi,.45));
    for(let x=-6.6;x<=6.61;x+=.6) for(const z of [-4.1,1.9])
      parts.push(part(x,.041,z,.24,.014,.24,'#2f5f66',0,0,Math.PI/4));
    for(let z=-3.6;z<=1.41;z+=.6) for(const x of [-7.3,7.3])
      parts.push(part(x,.041,z,.24,.014,.24,'#2f5f66',0,0,Math.PI/4));
    for(let x=-5.4;x<=5.41;x+=1.8) parts.push(part(x,.055,.75,.5,.014,.5,W.oak,0,0,Math.PI/4),
      part(x,.069,.75,.22,.014,.22,'#2f5f66',0,0,Math.PI/4));
    return parts;
  }

  // North: charcoal & brass bezel, backlit fluted walnut slats. The screen sits
  // at eye level (y .55-3.35); only a flush bezel lives in its margin
  // (|x| < 2.95, .49 < y < 3.42) and the low media ledge stays below y .53.
  function northParts() {
    const parts=[
      part(-2.875,1.95,-5.0,.15,2.96,.09,W.charcoal),part(2.875,1.95,-5.0,.15,2.96,.09,W.charcoal),
      part(0,3.385,-5.0,5.9,.06,.09,W.charcoal),part(0,.53,-5.0,5.9,.08,.09,W.charcoal),
      part(-2.93,1.95,-4.985,.025,2.9,.09,W.brassHi,.45),part(2.93,1.95,-4.985,.025,2.9,.09,W.brassHi,.45),
      part(-3.08,1.95,-4.93,.26,3.8,.14,W.charcoal),part(3.08,1.95,-4.93,.26,3.8,.14,W.charcoal),
      part(-2.98,1.95,-4.855,.03,3.7,.02,W.brass,.3),part(2.98,1.95,-4.855,.03,3.7,.02,W.brass,.3),
      part(0,3.9,-4.93,6.42,.08,.14,W.charcoal),                              // header cap
      part(0,.44,-4.86,6.46,.18,.2,W.walnut),                                // low media ledge
      part(0,.535,-4.755,6.42,.025,.025,W.brassHi,.45),
      part(0,.34,-4.755,5.6,.03,.02,W.warm,1),                                  // under-ledge glow
    ];
    for(const s of [-1,1]) {
      parts.push(part(s*5.35,2.5,-5.135,4.06,4.7,.02,'#ffcf86',.38),           // backlit cove
        part(s*5.35,4.86,-5.0,4.2,.06,.22,W.brass,.3),part(s*5.35,.12,-5.0,4.2,.24,.24,W.walnut));
      for(let k=0;k<21;k++) {
        const x=s*(3.35+k*.2);
        parts.push(part(x,2.5,-5.06,.1,4.6,.14,k%2?W.walnutHi:'#6a4a3a'));
        if(k%4===2) parts.push(part(x+s*.1,2.5,-5.1,.022,4.6,.06,W.brassHi,.45));
      }
      parts.push(part(s*9.6,2.5,-5.12,4.4,4.9,.04,'#8f6f58'),                // corner panel
        part(s*9.6,2.6,-5.07,1.7,2.3,.06,W.walnut));
    }
    return parts;
  }

  // East / west: floating walnut bookshelves, a framed print, globe sconces.
  function sideParts(s) {
    const parts=[], X=v=>s*v, books=['#c34339','#4094ac','#e0b45a','#7d5aa6','#f0e2c8'];
    for(const y of [1.7,2.5,3.3]) {
      parts.push(part(X(11.7),y,-1.6,.35,.05,3.2,W.walnutHi),part(X(11.518),y+.018,-1.6,.02,.06,3.17,W.brassHi,.45));
      let z=-3.05;
      for(let k=0;z<-.4;k++) {
        const h=.2+((k*7+y*10)%5)*.035, d=.06+(k%3)*.025, lean=k%9===5 ? .25 : 0;
        parts.push(part(X(11.72),y+.025+h/2,z+d/2,.22,h,d,books[(k+Math.round(y*3))%books.length],0,0,0));
        if(lean) Object.assign(parts[parts.length-1],{rx:lean,x:X(11.705)});
        z+=d+.012;
      }
      parts.push(part(X(11.68),y+.1,-.1,.18,.15,.18,'#b5643e'),                // pot
        part(X(11.63),y+.22,-.1,.2,.14,.24,'#4f7d44'),
        part(X(11.6),y-.04,-.12,.06,.3,.06,'#4f7d44'),part(X(11.6),y-.12,-.055,.05,.42,.05,'#4f7d44'));
    }
    for(const z of [-3.15,-.05]) parts.push(part(X(11.78),1.2,z,.18,.08,.04,W.brass,.3),
      part(X(11.84),2.5,z,.04,2.0,.04,W.brass,.3));
    // Print frame (canvas art drawn on top).
    parts.push(part(X(11.83),2.6,2.4,.08,1.7,1.4,W.walnut),part(X(11.8),2.6,2.4,.04,1.56,1.26,W.brass,.3));
    for(const z of [.75,4.2]) parts.push(part(X(11.84),2.9,z,.05,.3,.16,W.brass,.3),
      part(X(11.76),2.9,z,.12,.04,.04,W.brass,.3),
      part(X(11.65),2.92,z,.2,.2,.2,'#ffe3b0',1),part(X(11.65),2.92,z,.15,.26,.15,'#ffe3b0',1),
      part(X(11.65),2.92,z,.26,.15,.15,'#ffe3b0',1));
    parts.push(part(X(11.82),1.0,0,.06,.05,11.6,W.walnutHi));
    return parts;
  }

  function ceilingParts() {
    const parts=[part(0,5.1,0,24,.2,12,'#b69173')];
    for(const z of [-2.4,2.8]) parts.push(part(0,4.9,z,9.6,.2,.3,W.oak));
    for(const x of [-4.65,4.65]) parts.push(part(x,4.9,.2,.3,.2,5.5,W.oak));
    for(let x=-4.05;x<=4.06;x+=.45) parts.push(part(x,4.93,.2,.07,.12,4.9,'#d9b48a'));
    for(const x of [-8.6,8.6]) parts.push(part(x,4.9,.55,.3,.2,10.5,'#a57c58'),
      part(x,4.93,-1.6,1.8,.14,.4,W.warm,1),part(x,4.93,2.8,1.8,.14,.4,W.warm,1));
    for(let z=-2.5;z<=5.6;z+=3.1) parts.push(part(0,4.95,z,23.6,.1,.14,'#a57c58'));
    return parts;
  }

  // Skylight diffuser follows the house clock: noon blue, golden dusk, deep night.
  function skyGlow() {
    const hour=typeof houseSky!=='undefined' && houseSky && typeof houseSky.hourNow==='function' ? Number(houseSky.hourNow()) : 12;
    if(!(hour>=0)) return ['#f4ead6',.85];
    if(hour>=7 && hour<16) return ['#d9ecf5',.9];
    if(hour>=16 && hour<19) return ['#ffc98e',.85];
    if(hour>=5 && hour<7) return ['#f9d6b4',.75];
    return ['#4a5890',.55];
  }

  const atlasArt=[
    ['WEB ATLAS','#1b2a3a',(c,w,h)=>{
      c.strokeStyle='#e0b45a'; c.lineWidth=1.5;
      for(let r=30;r<=100;r+=24) { c.beginPath(); c.arc(w/2,h/2-10,r,0,7); c.stroke(); }
      const nodes=[[128,150],[60,110],[196,96],[90,224],[180,214],[128,60],[220,170],[40,180]];
      c.strokeStyle='rgba(159,216,255,.7)';
      nodes.forEach(([x,y],i)=>nodes.slice(i+1).forEach(([u,v],j)=>{ if((i+j)%3===0) { c.beginPath(); c.moveTo(x,y); c.lineTo(u,v); c.stroke(); } }));
      nodes.forEach(([x,y],i)=>{ c.fillStyle=['#ff6b6b','#ffd76a','#9fd8ff','#c3a6ff'][i%4]; c.beginPath(); c.arc(x,y,7,0,7); c.fill(); });
    }],
    ['HYPERTEXT GARDEN','#2a1e2e',(c,w,h)=>{
      const cols=['#c34339','#e0b45a','#4094ac','#5b7a4a','#f0e2c8'];
      for(let i=0;i<5;i++) for(let j=0;j<5;j++) {
        c.fillStyle=cols[(i+j*2)%5]; c.globalAlpha=.85;
        if((i+j)%2) { c.beginPath(); c.arc(36+i*46,46+j*46,18,0,7); c.fill(); }
        else c.fillRect(20+i*46,30+j*46,32,32);
      }
      c.globalAlpha=1;
    }],
  ];
  function paintAtlas([title,bg,art]) {
    return paint(256,320,(c,w,h)=>{
      c.fillStyle=bg; c.fillRect(0,0,w,h);
      art(c,w,270);
      c.fillStyle='#f3e5d0'; c.fillRect(0,272,w,48);
      c.fillStyle='#3d2a20'; c.textAlign='center'; c.textBaseline='middle';
      c.font='bold 20px "Trebuchet MS",sans-serif'; c.fillText(title,w/2,296,w-24);
    });
  }
  function paintNameplate(id,i) {
    return paint(256,96,(c,w,h)=>{
      const g=c.createLinearGradient(0,0,0,h);
      g.addColorStop(0,'#2a1c15'); g.addColorStop(1,'#120c09');
      c.fillStyle=g; c.fillRect(0,0,w,h);
      c.strokeStyle='#e0b45a'; c.lineWidth=5; c.strokeRect(4,4,w-8,h-8);
      c.fillStyle=colors[i]; c.fillRect(14,h-20,w-28,5);
      c.textAlign='center'; c.textBaseline='middle';
      c.shadowColor='rgba(255,220,150,.8)'; c.shadowBlur=8;
      c.fillStyle='#fff3da'; c.font='bold 40px "PingFang SC","Trebuchet MS",sans-serif';
      c.fillText(names[id],w/2,h/2-6,w-36);
    });
  }
  let scenery, labels, prints;
  function drawRoom() {
    if(typeof box!=='function' || typeof mediaRooms==='undefined') return;
    scenery ||= mediaRooms.sceneryCache();
    mediaRooms.drawShell('webroom',{floor:'#86634d',wall:'#ad8a6e',north:'#544940'});
    const canPaint=typeof paint==='function' && typeof draw==='function' && typeof QUAD!=='undefined';
    mediaRooms.group('webroom-north',()=>{
      box(0,1.95,-5.072,6.04,3.14,.15,'#262c2e');
      box(...screen.dims, (wallDocked || wallParked) ? '#11191c' : '#6d9d9a', (wallDocked || wallParked) ? 0.12 : .65);
      scenery('north',northParts,{layer:'upper'});
    });
    if(canPaint) prints ||= atlasArt.map(paintAtlas);
    for(const s of [-1,1]) mediaRooms.group(s<0?'webroom-west':'webroom-east',()=>{
      scenery(s<0?'west':'east',()=>sideParts(s),{layer:'upper'});
      if(prints) draw(QUAD,chain(translate(s*11.762,2.6,2.4),rotY(-s*Math.PI/2),scale(1.2,1.5,1)),null,prints[s<0?0:1],1);
    });
    if (wallDocked) drawCeiling();
    if (typeof addLight === 'function' && typeof QUAD !== 'undefined' && typeof rgb === 'function') {
      if (wallDocked || wallParked) mediaRooms.group('webroom-north',()=>
        addLight(QUAD, chain(translate(0, 0.04, -3.1), rotX(-Math.PI / 2), scale(7.2, 3.2, 1)), rgb('#b5e3de'), 0.12));
      for(const s of [-1,1]) mediaRooms.group(s<0?'webroom-west':'webroom-east',()=>{
        for(const z of [.75,4.2]) addLight(QUAD,chain(translate(s*11.79,2.9,z),rotY(-s*Math.PI/2),scale(1.3,1.6,1)),rgb('#ffd9a0'),.09);
      });
      mediaRooms.group('webroom-north',()=>addLight(QUAD,chain(translate(0,.3,-4.6),rotX(-Math.PI/2.6),scale(5.6,.5,1)),rgb('#ffe0ab'),.08));
    }
    scenery('studio',pedestalParts);
    if(!canPaint) return;
    labels ||= ids.map(paintNameplate);
    const plate=(tex,x,y,z,w,h)=>typeof sign==='function' ? sign(tex,x,y,z,w,h)
      : draw(QUAD,chain(translate(x,y,z),scale(w,h,1)),null,tex,1);
    pedestals.forEach(({dims:[x,,z]},i)=>plate(labels[i],x,.47,z+.588,1.13,.35));
  }
  function drawCeiling() {
    if(typeof box!=='function' || typeof mediaRooms==='undefined') return;
    scenery ||= mediaRooms.sceneryCache();
    const [sky,glow]=skyGlow();
    box(0,4.985,.2,9.0,.02,4.9,sky,glow);
    scenery('ceil',ceilingParts);
  }
  const hit=ray=>typeof mediaRooms==='undefined' ? null : mediaRooms.hitTargets(ray,[screen,...pedestals]);
  const nearest=k=>pedestals.find(p=>Math.hypot(k.x-p.dims[0],k.z-p.dims[2])<1.75)?.id;
  const atScreen=k=>k.z< -2.2 && Math.abs(k.x)<3.4;
  const prompt=k=>{
    const id=nearest(k);
    if(id) return names[id]+' · E / Enter 打开';
    return atScreen(k) ? '网络房 · E / Enter 上网' : '网络房 · 走近屏幕或展台';
  };
  const verb=k=>!k || k.seated ? null : nearest(k) ? '打开' : atScreen(k) ? '上网' : null;
  const use=k=>{
    if(!verb(k)) return;
    open(nearest(k) || 'screen');
  };
  // Arrow keys on the wall page: scroll, page, swipe or seek, parked or docked.
  function wallKey(code) {
    if(!/^Arrow(Left|Right|Up|Down)$/.test(code) || !(wallParked || wallDocked) || !bridge || !nativeOpened) return false;
    if(typeof scene==='undefined' || scene!=='网络房') return false;
    bridge.postMessage({ owner:'webroom', action:'key', url:current, key:code });
    return true;
  }

  function normalizeURL(value) {
    const text=String(value ?? '').trim();
    if(!text || /[\s\\]/.test(text)) return null;
    const hostPort=/^(?:localhost|[\w.-]+\.[a-z]+|(?:\d+\.){3}\d+):\d+(?:[/?#]|$)/i;
    const explicit=/^[a-z][a-z\d+.-]*:/i.test(text) && !hostPort.test(text);
    try {
      const url=new URL(explicit ? text : text.startsWith('//') ? 'https:'+text : 'https://'+text);
      if(!['https:','http:'].includes(url.protocol) || !url.hostname || url.username || url.password) return null;
      return url.href;
    } catch { return null; }
  }

  function embedURL(value) {
    const normalized=normalizeURL(value);
    if(!normalized) return null;
    const url=new URL(normalized), host=url.hostname.replace(/\.$/,'');
    const youtube=['youtube.com','www.youtube.com','m.youtube.com','youtube-nocookie.com','www.youtube-nocookie.com'].includes(host);
    const videoID=host==='youtu.be' ? url.pathname.split('/')[1] : youtube
      ? (url.pathname==='/watch' ? url.searchParams.get('v') : /^\/(?:embed|shorts|live)\/([^/]+)\/?$/.exec(url.pathname)?.[1]) : null;
    if(/^[\w-]{11}$/.test(videoID || '')) return 'https://www.youtube.com/embed/'+videoID;
    if(['bilibili.com','www.bilibili.com','m.bilibili.com','player.bilibili.com'].includes(host)) {
      const bvid=/^\/video\/(BV[\da-zA-Z]+)\/?$/.exec(url.pathname)?.[1] ||
        (host==='player.bilibili.com' ? url.searchParams.get('bvid') : '');
      const aid=/^\/video\/av(\d+)\/?$/.exec(url.pathname)?.[1] ||
        (host==='player.bilibili.com' ? url.searchParams.get('aid') : '');
      const page=url.searchParams.get('p') || url.searchParams.get('page');
      const pArg=/^\d+$/.test(page || '') ? '&page='+page : '';
      if(/^BV[0-9A-Za-z]{10}$/.test(bvid || '')) {
        return 'https://player.bilibili.com/player.html?bvid='+bvid+'&autoplay=0'+pArg;
      }
      if(/^\d+$/.test(aid || '')) {
        return 'https://player.bilibili.com/player.html?aid='+aid+'&high_quality=1&autoplay=0'+pArg;
      }
    }
    return null;
  }

  const storageKey='house-webroom-bookmarks';
  function loadBookmarks() {
    try {
      const stored=JSON.parse(localStorage.getItem(storageKey));
      return Array.isArray(stored) ? [...new Set(stored.map(normalizeURL).filter(Boolean))].slice(0,100) : [];
    } catch { return []; }
  }

  let ui, observer, bridge, history=[], cursor=-1, current='', focusBefore, bookmarks;
  let wallDocked=false, wallParked=false, keepAudio=true, wallFill=false, wallOpenSent=false, nativeOpened=false, lastWallRect=null, lastQuad=null;
  let liveStream=null, liveStage=null, liveVideo=null, lastLiveQuad='', nativeTitle='';
  const LIVE_BASE_W = 1120, LIVE_BASE_H = 560;
  let lastVP=null, lastVW=0, lastVH=0;
  const DOCK_EYE = { x: 0, y: 1.95, z: 0.10 };
  const DOCK_TARGET = { x: 0, y: 1.95, z: -4.94 };
  const DOCK_FOV = 0.85;
  const isOpen=()=>!!ui?.dialog.open || wallDocked;
  const isWallDocked=()=>wallDocked;
  const canUseWallMode=()=>typeof projection!=='undefined' && !!projection && typeof scene!=='undefined' && scene==='网络房' && !!document.getElementById('webWallBar');

  function sendRect(action, rect, url=current, extra) {
    if(!bridge) return;
    // open / navigate put this screen on the wall.
    if((action==='open' || action==='navigate') && typeof houseStudy!=='undefined') houseStudy.releaseWall();
    bridge.postMessage(Object.assign({owner:'webroom',action,url,rect}, extra || {}));
  }
  function send(action,url=current) {
    if(!bridge) return;
    if(wallDocked && lastWallRect) {
      sendRect(action, lastWallRect, url);
      return;
    }
    const {x,y,width,height}=ui.frame.getBoundingClientRect();
    sendRect(action, {x,y,width,height,viewportHeight:window.innerHeight}, url);
  }
  function resize() { if(ui?.dialog.open) send('resize'); }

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
    if (!wallDocked || typeof scene === 'undefined' || scene !== '网络房') return cam;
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
    if (typeof cutaway === 'function' && cutaway()?.hiddenGroups?.has('webroom-north')) return null;
    const hw = (screen.dims[3] - 0.08) / 2 + bleed, hh = (screen.dims[4] - 0.08) / 2 + bleed;
    const cy = screen.dims[1], z = -4.936;
    const bl = projectPoint(vp, -hw, cy - hh, z, vw, vh);
    const br = projectPoint(vp,  hw, cy - hh, z, vw, vh);
    const tr = projectPoint(vp,  hw, cy + hh, z, vw, vh);
    const tl = projectPoint(vp, -hw, cy + hh, z, vw, vh);
    if (!bl || !br || !tr || !tl) return null;
    // Front-face check in top-left CSS coords: (br - bl) x (tl - bl) < 0 means facing camera.
    const cross = (br.x - bl.x) * (tl.y - bl.y) - (br.y - bl.y) * (tl.x - bl.x);
    if (!(cross < -400) || !isValidWallHomography(bl, br, tr, tl)) return null;
    return {
      blx: bl.x, bly: bl.y, brx: br.x, bry: br.y,
      trx: tr.x, try: tr.y, tlx: tl.x, tly: tl.y,
      viewportHeight: vh,
    };
  }

  function projectWallRect(vp, vw, vh) {
    const q = projectWallQuad(vp, vw, vh);
    if (!q) return null;
    const minX = Math.min(q.blx, q.brx, q.trx, q.tlx);
    const maxX = Math.max(q.blx, q.brx, q.trx, q.tlx);
    const minY = Math.min(q.bly, q.bry, q.try, q.tly);
    const maxY = Math.max(q.bly, q.bry, q.try, q.tly);
    const x = Math.round(minX), y = Math.round(minY);
    const width = Math.round(maxX - minX), height = Math.round(maxY - minY);
    if (width < 40 || height < 40) return null;
    return { x, y, width, height, viewportHeight: vh };
  }

  // A parked quad is re-sent once it is 0.2 px from the last one SENT (so error never builds up),
  // and once more, exactly, after 100 ms without movement.
  let seenQuad = null, stillSince = 0;
  function quadChanged(next, sent) {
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
    else bridge.postMessage({ owner:'webroom', action: 'quad', quad });
  }
  function flushWallQuad() {
    const quad = pendingQuad;
    pendingQuad = null;
    // Dropped if the wall was closed, unparked or re-parked in between.
    if (quad && wallParked && bridge && quad === lastQuad) bridge.postMessage({ owner:'webroom', action: 'quad', quad });
  }

  function matrix3dForQuad(w, h, q) {
    const pts = [[0, 0, q.tlx, q.tly], [w, 0, q.trx, q.try], [w, h, q.brx, q.bry], [0, h, q.blx, q.bly]];
    const A = [];
    for (const [x, y, u, v] of pts) {
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
    }
    for (let i = 0; i < 8; i++) {
      let piv = i;
      for (let r = i + 1; r < 8; r++) if (Math.abs(A[r][i]) > Math.abs(A[piv][i])) piv = r;
      if (Math.abs(A[piv][i]) < 1e-10) return null;
      [A[i], A[piv]] = [A[piv], A[i]];
      const f = A[i][i];
      for (let c = i; c < 9; c++) A[i][c] /= f;
      for (let r = 0; r < 8; r++) {
        if (r === i) continue;
        const g = A[r][i];
        for (let c = i; c < 9; c++) A[r][c] -= g * A[i][c];
      }
    }
    const [a, b, c, d, e, f, g, hh] = A.map(r => r[8]);
    return `matrix3d(${a},${d},0,${g},${b},${e},0,${hh},0,0,1,0,${c},${f},0,1)`;
  }

  function ensureLiveStage() {
    if (liveStage || typeof document === 'undefined' || !document.body) return liveStage;
    liveStage = document.createElement('div');
    liveStage.id = 'webRoomLiveStage';
    liveStage.className = 'web-live-stage';
    liveStage.hidden = true;
    liveVideo = document.createElement('video');
    liveVideo.autoplay = true;
    liveVideo.playsInline = true;
    liveStage.appendChild(liveVideo);
    document.body.appendChild(liveStage);
    return liveStage;
  }

  function openLiveStream(stream) {
    if (!stream || typeof document === 'undefined') return false;
    // Suspend any open modal/docked/parked browser so live projection is never covered or competing in audio.
    if (isOpen() || wallParked) close();
    ensureLiveStage();
    if (!liveVideo) return false;
    if (liveStream === stream) return true;
    liveStream = stream;
    lastLiveQuad = '';
    liveVideo.muted = false;
    try { liveVideo.srcObject = stream; } catch { liveStream = null; return false; }
    const p = liveVideo.play?.();
    if (p && p.catch) p.catch(() => {
      if (liveStream !== stream) return;
      liveVideo.muted = true;
      liveVideo.play?.()?.catch?.(() => {});
      if (typeof document !== 'undefined' && document.addEventListener) {
        const unlock = () => {
          for (const ev of ['pointerdown', 'keydown', 'touchend']) document.removeEventListener(ev, unlock, true);
          if (liveStream !== stream || !liveVideo) return;
          liveVideo.muted = false;
          liveVideo.play?.()?.catch?.(() => {});
        };
        for (const ev of ['pointerdown', 'keydown', 'touchend']) document.addEventListener(ev, unlock, true);
      }
    });
    return true;
  }

  function unmuteLive() {
    if (!liveVideo) return false;
    liveVideo.muted = false;
    const p = liveVideo.play?.();
    if (p && p.catch) p.catch(() => {});
    return !liveVideo.muted;
  }

  const isLiveMuted = () => !!(liveStream && liveVideo && liveVideo.muted);

  function closeLiveStream() {
    if (!liveStream) return false;
    liveStream = null;
    lastLiveQuad = '';
    if (liveVideo) {
      try { liveVideo.pause(); } catch {}
      try { liveVideo.srcObject = null; } catch {}
    }
    if (liveStage) liveStage.hidden = true;
    return true;
  }

  const isLiveStreaming = () => !!liveStream;

  function syncWallViewport(vp, vw, vh) {
    if (typeof scene !== 'undefined' && scene === '网络房') comeBack(); else holdAway();
    if (typeof scene === 'undefined' || scene !== '网络房') {
      if (liveStage && !liveStage.hidden) liveStage.hidden = true;
      if (wallParked && bridge && lastQuad) {
        lastQuad = null;
        bridge.postMessage({ owner:'webroom', action: 'quad', quad: null });
      }
      return null;
    }
    lastVP = vp; lastVW = vw; lastVH = vh;
    if (liveStream && liveStage && !wallDocked) {
      const quad = projectWallQuad(vp, vw, vh, WALL_CUTOUT_BLEED);
      const m = quad ? matrix3dForQuad(LIVE_BASE_W, LIVE_BASE_H, quad) : null;
      if (!m) { liveStage.hidden = true; return null; }
      if (m !== lastLiveQuad || liveStage.hidden) {
        lastLiveQuad = m;
        liveStage.style.left = '0px';
        liveStage.style.top = '0px';
        liveStage.style.width = LIVE_BASE_W + 'px';
        liveStage.style.height = LIVE_BASE_H + 'px';
        liveStage.style.transform = m;
        liveStage.hidden = false;
      }
      return wallAperture();
    }
    if (liveStage && !liveStage.hidden) liveStage.hidden = true;
    if (wallDocked && ui?.wallBar) {
      const rect = projectWallRect(vp, vw, vh);
      if (!rect) return null;
      const topBar = Math.max(12, Math.round(rect.y - 58));
      if (ui.wallBar.style.top !== topBar + 'px') ui.wallBar.style.top = topBar + 'px';
      const changed = !lastWallRect ||
        Math.abs(rect.x - lastWallRect.x) >= 2 ||
        Math.abs(rect.y - lastWallRect.y) >= 2 ||
        Math.abs(rect.width - lastWallRect.width) >= 2 ||
        Math.abs(rect.height - lastWallRect.height) >= 2;
      if (!wallOpenSent) {
        wallOpenSent = true;
        lastWallRect = rect;
        if (bridge) {
          nativeOpened = true;
          sendRect('open', rect, current, { fillVideo: wallFill });
        }
      } else if (changed) {
        lastWallRect = rect;
        if (bridge) sendRect('resize', rect, current);
      }
      return null;
    }
    if (wallParked && bridge) {
      if (!nativeOpened) return null;
      const canCut = !!bridge.cutout;
      const quad = projectWallQuad(vp, vw, vh, canCut ? WALL_CUTOUT_BLEED : 0);
      if (quadChanged(quad, lastQuad)) {
        lastQuad = quad;
        postParkedQuad(quad);
      }
      return canCut && quad ? wallAperture() : null;
    }
    return null;
  }

  function parkWall() {
    if (!wallDocked) return;
    if (bridge && !nativeOpened) { close(); return; }
    wallDocked = false;
    wallOpenSent = false;
    wallParked = true;
    lastWallRect = null;
    const bleed = bridge?.cutout ? WALL_CUTOUT_BLEED : 0;
    const immediateQuad = projectWallQuad(lastVP, lastVW, lastVH, bleed);
    lastQuad = immediateQuad;
    if (ui?.wallBar) ui.wallBar.hidden = true;
    // 墙幕满屏 OFF keeps the whole page on the 3D wall; ON shows only the video.
    if (bridge) bridge.postMessage({ owner:'webroom', action: 'park', keepAudio, fillVideo: wallFill, baseWidth: 1120, baseHeight: 560, quad: immediateQuad });
    if (typeof clearKeys === 'function') clearKeys();
  }

  function expandToModal() {
    if (!wallDocked || !ui) return;
    wallDocked = false;
    wallOpenSent = false;
    lastWallRect = null;
    if (ui.wallBar) ui.wallBar.hidden = true;
    if (ui.dockBtn) ui.dockBtn.hidden = false;
    ui.card.hidden = !!bridge;
    ui.dialog.showModal();
    if (bridge) {
      const { x, y, width, height } = ui.frame.getBoundingClientRect();
      sendRect('resize', { x, y, width, height, viewportHeight: window.innerHeight }, current);
      if (typeof ResizeObserver === 'function') {
        observer ||= new ResizeObserver(resize);
        observer.observe(ui.frame);
      }
      ui.dialog.addEventListener('scroll', resize);
      window.addEventListener('resize', resize);
      window.visualViewport?.addEventListener('resize', resize);
    }
  }

  function dockBackToWall() {
    if (!ui?.dialog.open || !bridge || !canUseWallMode()) return;
    observer?.disconnect();
    ui.dialog.removeEventListener('scroll', resize);
    window.removeEventListener('resize', resize);
    window.visualViewport?.removeEventListener('resize', resize);
    ui.dialog.close();
    wallDocked = true;
    wallParked = false;
    wallOpenSent = false;
    lastWallRect = null;
    lastQuad = null;
    if (ui.wallBar) ui.wallBar.hidden = false;
  }

  function handleEscape() {
    if (wallDocked) { parkWall(); return; }
    close();
  }
  function browseInWindow() {
    if (!current) return;
    const realOpen = typeof window !== 'undefined' && typeof window.open === 'function'
      && !String(window.open).includes('machine.game');
    if (realOpen) {
      window.open(current, '_blank', 'popup,noopener,noreferrer,width=1060,height=760');
    } else if (typeof document !== 'undefined' && document.createElement) {
      const a = document.createElement('a');
      a.href = current;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
    }
  }
  function syncHistory() {
    ui.back.disabled=cursor<=0;
    ui.forward.disabled=cursor>=history.length-1;
  }
  function renderFallback(customFrame=false) {
    ui.iframe.removeAttribute('src');
    ui.iframe.hidden=true;
    ui.card.hidden=false;
    ui.frame.classList.remove('has-embed');
    const embed=current && embedURL(current);
    if(embed || (customFrame && current)) {
      ui.iframe.src=embed || current;
      ui.iframe.hidden=false;
      ui.frame.classList.add('has-embed');
    }
    ui.site.textContent=current ? new URL(current).hostname : '网址 / 书签';
    ui.message.textContent=embed
      ? '如果播放器受站点或浏览器限制，可以用独立窗口打开视频。'
      : current ? '网站可能通过 X-Frame-Options 或 CSP 禁止嵌入。可以在独立窗口打开，或用桌面版在屏幕内浏览。'
        : '输入 HTTP(S) 网址，或选择一个站点或书签。';
    const knownSite=Object.values(sites).some(site=>new URL(site).hostname===ui.site.textContent);
    ui.tryFrame.hidden=!current || !!embed || customFrame || knownSite;
    ui.cardPopup.hidden=!current;
  }
  function setLocation(url) {
    current=url;
    ui.url.value=url;
    if(ui.wallUrl) ui.wallUrl.value=url;
    ui.popup.disabled=ui.star.disabled=!url;
  }
  function navigate(value,action='navigate',fromRemote=false) {
    const url=normalizeURL(value);
    if(!url) {
      ui.status.textContent='请输入有效的 HTTP(S) 网址';
      return false;
    }
    ui.status.textContent='';
    setLocation(url);
    if(bridge) send(action);
    else {
      if(history[cursor]!==url) {
        history.splice(cursor+1,history.length,url);
        cursor=history.length-1;
      }
      syncHistory();
      renderFallback();
    }
    if (!fromRemote && typeof window !== 'undefined' && action === 'share') {
      window.houseNet?.sendWebRoomState?.(url, ui.status?.textContent || '');
    }
    return true;
  }
  function shareCurrentPage() {
    if (!current || typeof window === 'undefined' || !window.houseNet?.sendWebRoomState) return false;
    const ok = window.houseNet.sendWebRoomState(current, ui?.status?.textContent || new URL(current).hostname);
    if (ok && ui?.status) ui.status.textContent = '已向网络房里的朋友同步当前页面';
    return ok;
  }
  function openRemoteUrl(rawUrl, title) {
    const url = normalizeURL(rawUrl);
    if (!url || typeof document === 'undefined') return false;
    if (liveStream) return false;
    if (!ui) init();
    if (!ui) return false;
    bookmarks ||= loadBookmarks();
    refreshBookmarks();
    bridge = typeof window !== 'undefined' && window.houseDesktop?.native &&
      typeof window.houseDesktop.postMessage === 'function' ? window.houseDesktop : null;
    if (bridge && canUseWallMode()) {
      wallDocked = true;
      wallParked = false;
      wallOpenSent = false;
      lastWallRect = null;
      setLocation(url);
      if (ui.wallBar) ui.wallBar.hidden = false;
      return true;
    }
    if (!ui.dialog.open) {
      ui.frame.classList.remove('has-embed');
      ui.card.hidden = !!bridge;
      ui.dialog.showModal();
    }
    navigate(url, 'navigate', true);
    if (title && ui.status) ui.status.textContent = `房主同步：${title}`;
    return true;
  }
  function move(delta) {
    if(bridge) return send(delta<0?'back':'forward');
    const index=cursor+delta;
    if(index<0 || index>=history.length) return;
    cursor=index;
    setLocation(history[index]);
    syncHistory();
    renderFallback();
  }
  function nativeState(state) {
    if((!isOpen() && !wallParked) || !bridge || !state) return;
    const url=normalizeURL(state.url);
    if(url && url!==current) {
      setLocation(url);
    }
    ui.back.disabled=!state.canGoBack;
    ui.forward.disabled=!state.canGoForward;
    if(ui.wallBack) ui.wallBack.disabled=!state.canGoBack;
    if(ui.wallForward) ui.wallForward.disabled=!state.canGoForward;
    if(typeof state.title==='string' && state.title) nativeTitle=state.title.replace(/[\u0000-\u001f\u007f]+/g,' ').trim().slice(0,200);
    ui.status.textContent=state.error || (state.loading?'加载中…':state.title || '');
  }
  // Mac app: the native screen shows a real page (docked wall, parked wall or the modal browser).
  const hasNativeScreen=()=>!away && !!bridge && nativeOpened && (wallDocked || wallParked || !!ui?.dialog.open);
  function currentStreamTitle() {
    if(!hasNativeScreen()) return '';
    if(nativeTitle) return nativeTitle;
    try { return current ? new URL(current).hostname : ''; } catch { return ''; }
  }
  function refreshBookmarks() {
    ui.bookmarks.replaceChildren();
    const placeholder=document.createElement('option');
    placeholder.value='';
    placeholder.textContent='书签';
    ui.bookmarks.append(placeholder);
    for(const url of bookmarks) {
      const option=document.createElement('option');
      option.value=url;
      option.textContent=url;
      ui.bookmarks.append(option);
    }
  }
  function bookmark() {
    if(!current) return;
    bookmarks=[current,...bookmarks.filter(url=>url!==current)].slice(0,100);
    try { localStorage.setItem(storageKey,JSON.stringify(bookmarks)); }
    catch { ui.status.textContent='书签仅在当前会话保留'; refreshBookmarks(); return; }
    refreshBookmarks();
    ui.status.textContent='已添加书签';
  }
  function close() {
    const wasOpen = isOpen() || wallParked;
    if(!wasOpen) return;
    away=false;
    wallDocked=false;
    wallParked=false;
    wallOpenSent=false;
    nativeOpened=false;
    nativeTitle='';
    lastWallRect=null;
    lastQuad=null;
    if(ui?.wallBar) ui.wallBar.hidden=true;
    send('close');
    bridge=undefined;
    observer?.disconnect();
    ui.dialog.removeEventListener('scroll',resize);
    window.removeEventListener('resize',resize);
    window.visualViewport?.removeEventListener('resize',resize);
    ui.iframe.removeAttribute('src');
    ui.iframe.hidden=true;
    if(ui.dialog.open) ui.dialog.close();
    if(typeof clearKeys==='function') clearKeys();
    if(focusBefore && focusBefore!==document.body) focusBefore.focus();
    else document.getElementById('homeButton')?.focus();
    focusBefore=undefined;
  }

  // Walking out parks the page and holds its sound; walking back in resumes where it stopped. Without
  // the Mac app's wall there is nothing to hold, so the screen closes.
  let away=false;
  function leaveRoom() {
    if(wallDocked) parkWall();
    if(wallParked && bridge) holdAway(); else close();
  }
  function holdAway() {
    if(away || !wallParked || !bridge) return;
    away=true;
    bridge.postMessage({ owner:'webroom', action:'park', suspend:true });
  }
  function comeBack() {
    if(!away) return;
    away=false;
    if(!wallParked || !bridge) return;
    if(typeof houseStudy!=='undefined') houseStudy.releaseWall();
    lastQuad=null;                                   // the next frame places it
    bridge.postMessage({ owner:'webroom', action:'park', keepAudio, fillVideo: wallFill, baseWidth: 1120, baseHeight: 560, quad: null });
  }

  function init() {
    const get=id=>document.getElementById('webRoom'+id);
    const wget=id=>document.getElementById('webWall'+id);
    ui={dialog:get('Overlay'),frame:get('Frame'),iframe:get('Browser'),card:get('Card'),site:get('Site'),
      message:get('Message'),tryFrame:get('TryFrame'),url:get('URL'),popup:get('Popup'),cardPopup:get('CardPopup'),
      bookmarks:get('Bookmarks'),back:get('Back'),forward:get('Forward'),star:get('Star'),status:get('Status'),
      dockBtn:get('DockBtn'),wallBar:wget('Bar'),wallUrl:wget('URL'),wallBack:wget('Back'),wallForward:wget('Forward'),
      wallAudio:wget('Audio'),wallFill:wget('Fill')};
    ui.dialog.addEventListener('cancel',e=>{ e.preventDefault(); close(); });
    ui.dialog.addEventListener('keydown',e=>{ if(e.code==='Escape') { e.preventDefault(); e.stopPropagation?.(); close(); } });
    get('Form').addEventListener('submit',e=>{ e.preventDefault(); navigate(ui.url.value); });
    get('Sites').addEventListener('click',e=>{
      const id=e.target.closest('button')?.dataset.site;
      if(id==='custom') { ui.url.focus(); ui.url.select(); }
      else if(Object.hasOwn(sites,id)) navigate(sites[id]);
    });
    ui.bookmarks.addEventListener('change',()=>{
      if(ui.bookmarks.value) navigate(ui.bookmarks.value);
      ui.bookmarks.value='';
    });
    ui.back.addEventListener('click',()=>move(-1));
    ui.forward.addEventListener('click',()=>move(1));
    get('Reload').addEventListener('click',()=>{
      if(bridge) send('reload');
      else if(current) renderFallback(ui.frame.classList.contains('has-embed'));
    });
    ui.star.addEventListener('click',bookmark);
    ui.popup.addEventListener('click',browseInWindow);
    ui.cardPopup.addEventListener('click',browseInWindow);
    ui.tryFrame.addEventListener('click',()=>renderFallback(true));
    get('Close').addEventListener('click',close);
    if(ui.dockBtn) ui.dockBtn.addEventListener('click',dockBackToWall);
    if(ui.wallBar) {
      wget('Sites')?.addEventListener('click',e=>{
        const id=e.target.closest('button')?.dataset.site;
        if(Object.hasOwn(sites,id)) navigate(sites[id]);
      });
      wget('Form')?.addEventListener('submit',e=>{ e.preventDefault(); navigate(ui.wallUrl.value); });
      ui.wallBack?.addEventListener('click',()=>move(-1));
      ui.wallForward?.addEventListener('click',()=>move(1));
      wget('Reload')?.addEventListener('click',()=>{ if(bridge) send('reload'); });
      ui.wallAudio?.addEventListener('click',()=>{
        keepAudio=!keepAudio;
        ui.wallAudio.setAttribute('aria-pressed',String(keepAudio));
        ui.wallAudio.textContent=keepAudio?'♪ 留声':'♪ 静音';
      });
      ui.wallFill?.addEventListener('click',()=>{
        wallFill=!wallFill;
        ui.wallFill.setAttribute('aria-pressed',String(wallFill));
        ui.wallFill.textContent=wallFill?'📺 退出满屏':'📺 墙幕满屏';
        if(bridge) bridge.postMessage({ owner:'webroom', action: 'fill', fillVideo: wallFill });
      });
      wget('Expand')?.addEventListener('click',expandToModal);
      wget('Park')?.addEventListener('click',parkWall);
      wget('Close')?.addEventListener('click',close);
      ui.wallBar.addEventListener('keydown',e=>{ if(e.code==='Escape'){ e.preventDefault(); parkWall(); } });
    }
    window.addEventListener('keydown',e=>{
      if(wallDocked && e.code==='Escape' && !e.defaultPrevented && !ui.dialog.open) { e.preventDefault(); parkWall(); }
    });
    window.addEventListener('pagehide',close);
  }
  function open(id='screen') {
    if(typeof document==='undefined' || isOpen() || !document.getElementById('webRoomOverlay')) return;
    if(!ui) init();
    bridge=window.houseDesktop?.native && typeof window.houseDesktop.postMessage==='function' ? window.houseDesktop : undefined;
    away=false;
    if(bridge && typeof houseStereo!=='undefined') houseStereo?.pauseLocal?.();
    if(bridge && typeof houseStudy!=='undefined') houseStudy.releaseWall();
    focusBefore=document.activeElement;
    if(typeof clearKeys==='function') clearKeys();
    ui.status.textContent='';
    bookmarks ||= loadBookmarks();
    refreshBookmarks();
    const targetUrl=Object.hasOwn(sites,id) ? sites[id] : (id==='screen' ? (current || sites.youtube) : '');

    // In the native Mac desktop app inside the 3D Network Room, dock directly into the 3D wall screen!
    if(bridge && canUseWallMode()) {
      wallDocked=true;
      wallParked=false;
      wallOpenSent=false;
      lastWallRect=null;
      setLocation(targetUrl || current || sites.youtube);
      if(ui.wallBar) ui.wallBar.hidden=false;
      if(id==='custom' && ui.wallUrl) { ui.wallUrl.focus(); ui.wallUrl.select(); }
      return;
    }

    history=[];
    cursor=-1;
    setLocation('');
    syncHistory();
    ui.frame.classList.remove('has-embed');
    ui.card.hidden=!!bridge;
    if(ui.dockBtn) ui.dockBtn.hidden=!(bridge && canUseWallMode());
    ui.dialog.showModal();
    const url=Object.hasOwn(sites,id) ? sites[id] : id==='screen' ? sites.youtube : '';
    if(url) { if(bridge) nativeOpened=true; navigate(url,'open'); }
    else if(bridge) { nativeOpened=true; send('open',''); }
    else renderFallback();
    if(bridge) {
      if(typeof ResizeObserver==='function') {
        observer ||= new ResizeObserver(resize);
        observer.observe(ui.frame);
      }
      ui.dialog.addEventListener('scroll',resize);
      window.addEventListener('resize',resize);
      window.visualViewport?.addEventListener('resize',resize);
    }
    if(id==='custom') ui.url.focus();
    else document.getElementById('webRoomClose').focus();
  }

  return Object.freeze({leaveRoom,drawRoom,drawCeiling,hit,obstacles,prompt,verb,use,wallKey,open,close,isOpen,isWallDocked,isWallParked:()=>wallParked,dockCamera,syncWallViewport,flushWallQuad,parkWall,handleEscape,normalizeURL,embedURL,nativeState,hasNativeScreen,currentStreamTitle,shareCurrentPage,openRemoteUrl,openLiveStream,closeLiveStream,isLiveStreaming,isLiveMuted,unmuteLive});
})();
if(typeof window!=='undefined') window.houseWebRoom=houseWebRoom;
