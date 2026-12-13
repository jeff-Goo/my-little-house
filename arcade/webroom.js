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
  const screen={id:'screen',group:'webroom-north',dims:[0,3.18,-4.99,6.8,3.55,.09]};
  const pedestals=ids.map((id,i)=>({
    id,dims:[(i-1.5)*3.65,1.05,-2.62,1.56,2.1,1.42],
  }));
  const obstacles=Object.freeze(pedestals.map(p=>Object.freeze([...p.dims])));
  const part=(x,y,z,w,h,d,color,glow=0,rz=0)=>({x,y,z,w,h,d,color,glow,rz});
  const parts=[];
  for(const [i,p] of pedestals.entries()) {
    const [x,,z]=p.dims, color=colors[i], face=z+.24;
    parts.push(part(x,.56,z,1.25,1.12,1.14,'#5c4035'),part(x,1.12,z,1.51,.17,1.39,'#aa7854'),
      part(x,1.65,z,1.42,.84,.42,color,.4));
    if(p.id==='youtube') {
      // The play triangle is stepped so it reads on a rectangular voxel badge.
      for(let j=0;j<5;j++) parts.push(part(x-.18+j*.075,1.65,face,.082,.43-j*.077,.045,'#fff6df',1));
    } else if(p.id==='github') {
      parts.push(part(x,1.65,face,.68,.44,.05,'#f3e5d0',.7),
        part(x-.23,1.87,face,.24,.25,.05,'#f3e5d0',.7,.3),
        part(x+.23,1.87,face,.24,.25,.05,'#f3e5d0',.7,-.3),
        part(x,1.41,face,.29,.12,.05,'#f3e5d0',.7));
      for(const side of [-1,1]) parts.push(part(x+side*.145,1.67,face+.033,.065,.09,.04,'#353642'));
    } else if(p.id==='bilibili') {
      parts.push(part(x,1.65,face,.92,.49,.05,'#d7f0ef',.85),
        part(x,1.66,face+.04,.76,.32,.05,color,.6));
      for(const side of [-1,1]) parts.push(part(x+side*.19,2.01,face,.065,.24,.07,'#d7f0ef',.85,side*.6),
        part(x+side*.18,1.7,face+.07,.056,.12,.04,'#d7f0ef',1,-side*.6));
    } else {
      parts.push(part(x,1.68,face,.47,.59,.05,'#fce4ab',.8),
        part(x-.13,1.4,face+.018,.25,.13,.06,color,.6,-.36),
        part(x+.13,1.4,face+.018,.25,.13,.06,color,.6,.36));
    }
  }
  parts.push(part(0,.015,1.6,14,.03,4.2,'#b48461'));
  let drawStudio, labels, snapTex, snapUrl, pendingSnapImg;
  function clearSnapshot() {
    snapUrl = undefined;
    pendingSnapImg = undefined;
    if (snapTex && typeof gl !== 'undefined' && gl && typeof gl.deleteTexture === 'function') {
      gl.deleteTexture(snapTex);
    }
    snapTex = undefined;
  }
  function applySnapshot(dataUrl) {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return;
    snapUrl = dataUrl;
    if (typeof Image === 'undefined') return;
    const img = new Image();
    img.onload = () => {
      if (snapUrl !== dataUrl) return;
      pendingSnapImg = img;
    };
    img.src = dataUrl;
  }
  function syncSnapshotTexture() {
    if (!pendingSnapImg || typeof gl === 'undefined' || !gl || typeof gl.createTexture !== 'function') return snapTex || null;
    const img = pendingSnapImg;
    pendingSnapImg = undefined;
    if (!snapTex) {
      snapTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, snapTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, snapTex);
    }
    try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img); } catch {}
    if (typeof resetGlCache === 'function') resetGlCache();
    return snapTex;
  }
  function drawRoom() {
    if(typeof box!=='function' || typeof mediaRooms==='undefined') return;
    mediaRooms.drawShell('webroom',{floor:'#86634d',wall:'#ad8a6e',north:'#544940'});
    const sTex = syncSnapshotTexture();
    mediaRooms.group('webroom-north',()=>{
      box(0,3.18,-5.072,7.24,3.88,.15,'#262c2e');
      if (sTex && typeof draw === 'function' && typeof QUAD !== 'undefined') {
        box(...screen.dims,'#0e1417',0);
        draw(QUAD, chain(translate(0, 3.18, -4.936), scale(screen.dims[3] - 0.08, screen.dims[4] - 0.08, 1)), null, sTex, 1);
      } else {
        box(...screen.dims, wallDocked ? '#11191c' : '#6d9d9a', wallDocked ? 0.12 : .65);
      }
      for(const x of [-5.8,5.8]) for(let i=0;i<5;i++)
        box(x+i*.24-.48,2.5,-5.07,.095,3.8,.14,'#ae805e');
    });
    if (wallDocked) drawCeiling();
    if ((snapTex || wallDocked) && typeof addLight === 'function' && typeof QUAD !== 'undefined' && typeof rgb === 'function') {
      addLight(QUAD, chain(translate(0, 0.04, -3.1), rotX(-Math.PI / 2), scale(7.2, 3.2, 1)), rgb('#b5e3de'), 0.12);
    }
    drawStudio ||= mediaRooms.staticScenery(parts);
    drawStudio();
    if(typeof paint!=='function' || typeof label!=='function' || typeof sign!=='function') return;
    labels ||= ids.map((id,i)=>paint(256,96,(ctx,w,h)=>label(ctx,w,h,[[names[id],49,36]],colors[i])));
    pedestals.forEach(({dims:[x,,z]},i)=>sign(labels[i],x,.73,z+.576,1.13,.37));
  }
  function drawCeiling() {
    if(typeof box!=='function') return;
    box(0,5.1,0,24,.2,12,'#b69173');
    for(const x of [-8,0,8]) box(x,4.93,0,2.32,.14,.42,'#ffe0ab',1);
  }
  const hit=ray=>typeof mediaRooms==='undefined' ? null : mediaRooms.hitTargets(ray,[screen,...pedestals]);
  const nearest=k=>pedestals.find(p=>Math.hypot(k.x-p.dims[0],k.z-p.dims[2])<2)?.id;
  const prompt=k=>{
    const id=nearest(k);
    return id ? names[id]+' · E / Enter 打开 · Esc 回大厅' : '网络房 · 点击屏幕或展台 · E 打开 · Esc 回大厅';
  };
  const use=k=>open(nearest(k) || 'screen');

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
      if(/^BV[0-9A-Za-z]{10}$/.test(bvid || '')) {
        const page=url.searchParams.get('p') || url.searchParams.get('page');
        return 'https://player.bilibili.com/player.html?bvid='+bvid+'&autoplay=0'+(/^\d+$/.test(page || '')?'&page='+page:'');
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
  let wallDocked=false, wallParked=false, keepAudio=true, dockT=0, wallOpenSent=false, lastWallRect=null;
  let dockAnchor=null;
  const DOCK_EYE = { x: 0, y: 3.12, z: 1.15 };
  const DOCK_TARGET = { x: 0, y: 3.12, z: -4.94 };
  const DOCK_FOV = 0.85;
  const isOpen=()=>!!ui?.dialog.open || wallDocked;
  const isWallDocked=()=>wallDocked || dockT > 0.01;
  const canUseWallMode=()=>typeof projection!=='undefined' && !!projection && typeof scene!=='undefined' && scene==='网络房' && !!document.getElementById('webWallBar');

  function sendRect(action, rect, url=current, extra) {
    if(!bridge) return;
    bridge.postMessage(Object.assign({action,url,rect}, extra || {}));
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

  function dockCamera(cam, aspect, dt) {
    if (typeof scene === 'undefined' || scene !== '网络房') { dockT = 0; dockAnchor = null; return cam; }
    const goal = wallDocked ? 1 : 0;
    if (dockT === goal && goal === 0) { dockAnchor = null; return cam; }
    if (wallDocked && !dockAnchor) {
      dockAnchor = {
        eye: cam.eyeLocal || cam.eyeWorld || { x: 0, y: 3.5, z: 8 },
        target: cam.target || { x: 0, y: 1.4, z: 0 },
        fov: cam.fov || DOCK_FOV,
      };
    }
    const step = (typeof reducedMotion === 'function' && reducedMotion()) ? 1 : Math.min(1, (dt || 0.016) / 0.22);
    dockT = goal > dockT ? Math.min(1, dockT + step) : Math.max(0, dockT - step);
    if (dockT <= 0.001) { dockT = 0; dockAnchor = null; return cam; }
    const s = dockT >= 1 ? 1 : dockT * dockT * (3 - 2 * dockT);
    const srcEye = wallDocked && dockAnchor ? dockAnchor.eye : (cam.eyeLocal || cam.eyeWorld || { x: 0, y: 3.5, z: 8 });
    const srcTarget = wallDocked && dockAnchor ? dockAnchor.target : (cam.target || { x: 0, y: 1.4, z: 0 });
    const srcFov = wallDocked && dockAnchor ? dockAnchor.fov : (cam.fov || DOCK_FOV);
    const eye = s === 1 ? DOCK_EYE : {
      x: srcEye.x + (DOCK_EYE.x - srcEye.x) * s,
      y: srcEye.y + (DOCK_EYE.y - srcEye.y) * s,
      z: srcEye.z + (DOCK_EYE.z - srcEye.z) * s,
    };
    const target = s === 1 ? DOCK_TARGET : {
      x: srcTarget.x + (DOCK_TARGET.x - srcTarget.x) * s,
      y: srcTarget.y + (DOCK_TARGET.y - srcTarget.y) * s,
      z: srcTarget.z + (DOCK_TARGET.z - srcTarget.z) * s,
    };
    const fov = s === 1 ? DOCK_FOV : srcFov + (DOCK_FOV - srcFov) * s;
    if (typeof perspective !== 'function' || typeof mul !== 'function') return cam;
    const view = lookAtMatrix(eye, target);
    const proj = perspective(fov, aspect, 0.25, 120);
    const viewProj = mul(proj, view);
    const cameraRotation = new Float32Array([
      view[0], view[4], view[8],
      view[1], view[5], view[9],
      view[2], view[6], view[10],
    ]);
    return Object.assign({}, cam, {
      view, proj, viewProj, fov, tanHalfFov: Math.tan(fov / 2), aspect,
      cameraRotation, eyeLocal: eye, eyeWorld: eye, target,
    });
  }

  function projectWallRect(vp, vw, vh) {
    if (!vp || !(vw > 0 && vh > 0)) return null;
    const hw = (screen.dims[3] - 0.08) / 2, hh = (screen.dims[4] - 0.08) / 2;
    const cy = screen.dims[1], z = -4.936;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const sx of [-hw, hw]) for (const sy of [-hh, hh]) {
      const y = cy + sy;
      const cx = vp[0] * sx + vp[4] * y + vp[8] * z + vp[12];
      const cyc = vp[1] * sx + vp[5] * y + vp[9] * z + vp[13];
      const cw = vp[3] * sx + vp[7] * y + vp[11] * z + vp[15];
      if (!(cw > 0.01)) return null;
      const px = (cx / cw * 0.5 + 0.5) * vw;
      const py = (0.5 - cyc / cw * 0.5) * vh;
      minX = Math.min(minX, px); maxX = Math.max(maxX, px);
      minY = Math.min(minY, py); maxY = Math.max(maxY, py);
    }
    const x = Math.round(minX), y = Math.round(minY);
    const width = Math.round(maxX - minX), height = Math.round(maxY - minY);
    if (width < 40 || height < 40) return null;
    return { x, y, width, height, viewportHeight: vh };
  }

  function finalWallRect(vw, vh) {
    if (typeof perspective !== 'function' || typeof mul !== 'function' || !(vw > 0 && vh > 0)) return null;
    const vp = mul(perspective(DOCK_FOV, vw / vh, 0.25, 120), lookAtMatrix(DOCK_EYE, DOCK_TARGET));
    return projectWallRect(vp, vw, vh);
  }

  function syncWallViewport(vp, vw, vh) {
    if (!wallDocked || !ui?.wallBar) return;
    const settledRect = finalWallRect(vw, vh);
    if (settledRect) {
      const topBar = Math.max(12, Math.round(settledRect.y - 58));
      if (ui.wallBar.style.top !== topBar + 'px') ui.wallBar.style.top = topBar + 'px';
    }
    if (dockT < 1) return;
    const rect = projectWallRect(vp, vw, vh) || settledRect;
    if (!rect) return;
    const changed = !lastWallRect ||
      Math.abs(rect.x - lastWallRect.x) >= 2 ||
      Math.abs(rect.y - lastWallRect.y) >= 2 ||
      Math.abs(rect.width - lastWallRect.width) >= 2 ||
      Math.abs(rect.height - lastWallRect.height) >= 2;
    if (!wallOpenSent) {
      wallOpenSent = true;
      lastWallRect = rect;
      if (bridge) sendRect('open', rect, current);
    } else if (changed) {
      lastWallRect = rect;
      if (bridge) sendRect('resize', rect, current);
    }
  }

  function parkWall() {
    if (!wallDocked) return;
    wallDocked = false;
    wallOpenSent = false;
    wallParked = true;
    dockAnchor = null;
    lastWallRect = null;
    if (ui?.wallBar) ui.wallBar.hidden = true;
    if (bridge) bridge.postMessage({ action: 'park', keepAudio });
    if (typeof clearKeys === 'function') clearKeys();
  }

  function expandToModal() {
    if (!wallDocked || !ui) return;
    wallDocked = false;
    wallOpenSent = false;
    lastWallRect = null;
    dockT = 0;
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
    dockT = 1;
    if (ui.wallBar) ui.wallBar.hidden = false;
  }

  function handleEscape() {
    if (wallDocked) { parkWall(); return; }
    close();
  }
  function browseInWindow() {
    if(current) window.open(current,'_blank','popup,noopener,noreferrer,width=1060,height=760');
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
  function navigate(value,action='navigate') {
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
    ui.status.textContent=state.error || (state.loading?'加载中…':state.title || '');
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
    wallDocked=false;
    wallParked=false;
    wallOpenSent=false;
    lastWallRect=null;
    dockT=0;
    if(ui?.wallBar) ui.wallBar.hidden=true;
    clearSnapshot();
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

  function init() {
    const get=id=>document.getElementById('webRoom'+id);
    const wget=id=>document.getElementById('webWall'+id);
    ui={dialog:get('Overlay'),frame:get('Frame'),iframe:get('Browser'),card:get('Card'),site:get('Site'),
      message:get('Message'),tryFrame:get('TryFrame'),url:get('URL'),popup:get('Popup'),cardPopup:get('CardPopup'),
      bookmarks:get('Bookmarks'),back:get('Back'),forward:get('Forward'),star:get('Star'),status:get('Status'),
      dockBtn:get('DockBtn'),wallBar:wget('Bar'),wallUrl:wget('URL'),wallBack:wget('Back'),wallForward:wget('Forward'),
      wallAudio:wget('Audio')};
    ui.dialog.addEventListener('cancel',e=>{ e.preventDefault(); close(); });
    ui.dialog.addEventListener('keydown',e=>{ if(e.code==='Escape') { e.preventDefault(); close(); } });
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
      wget('Expand')?.addEventListener('click',expandToModal);
      wget('Park')?.addEventListener('click',parkWall);
      wget('Close')?.addEventListener('click',close);
      ui.wallBar.addEventListener('keydown',e=>{ if(e.code==='Escape'){ e.preventDefault(); parkWall(); } });
    }
    window.addEventListener('keydown',e=>{
      if(wallDocked && e.code==='Escape' && !ui.dialog.open) { e.preventDefault(); parkWall(); }
    });
    window.addEventListener('pagehide',close);
  }
  function open(id='screen') {
    if(typeof document==='undefined' || isOpen() || !document.getElementById('webRoomOverlay')) return;
    if(!ui) init();
    bridge=window.houseDesktop?.native && typeof window.houseDesktop.postMessage==='function' ? window.houseDesktop : undefined;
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
    if(url) navigate(url,'open');
    else if(bridge) send('open','');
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

  return Object.freeze({drawRoom,drawCeiling,hit,obstacles,prompt,use,open,close,isOpen,isWallDocked,dockCamera,syncWallViewport,parkWall,handleEscape,applySnapshot,normalizeURL,embedURL,nativeState});
})();
if(typeof window!=='undefined') window.houseWebRoom=houseWebRoom;
