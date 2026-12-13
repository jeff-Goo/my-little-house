'use strict';

const houseCinema = (() => {
  const part=(x,y,z,w,h,d,color,glow=0)=>({x,y,z,w,h,d,color,glow});
  const screen={id:'screen',group:'cinema-north',dims:[0,2.92,-4.99,9.25,3.65,.09]};
  const rows=[-.95,1.15,3.25];
  const obstacles=Object.freeze(rows.flatMap((z,row)=>{
    const height=1.375+row*.16;
    return [-1,1].map(side=>Object.freeze([side*4.12,height/2,z,5.75,height,1.38]));
  }));
  const parts=[];
  for(const [row,z] of rows.entries()) {
    const riser=.12+row*.16;
    for(const side of [-1,1]) {
      parts.push(part(side*4.12,riser/2,z,5.75,riser,1.38,'#352025'));
      for(let seat=0;seat<4;seat++) {
        const x=side*(2.03+seat*1.35);
        parts.push(part(x,riser+.28,z,1.13,.53,.88,'#642b36'),
          part(x,riser+.72,z+.38,1.15,1.07,.23,'#853949'),
          part(x+side*.56,riser+.49,z,.13,.2,.79,'#a25559'));
      }
      parts.push(part(side*1.28,riser*.54,z-.5,.075,.075,.32,'#f3ad65',1));
    }
  }
  parts.push(part(0,.015,0,2.43,.03,11.4,'#522d35'));
  let drawSeats;
  function drawRoom() {
    if(typeof box!=='function' || typeof mediaRooms==='undefined') return;
    const dimmed = (wallDocked || wallParked) && lightsDim;
    const lit = dimmed ? 0.52 : 1;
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
      for(const x of [-7.2,7.2]) {
        box(x,2.72,-5.1,1.53,2.18,.16,'#a26e47');
        box(x,2.72,-4.995,1.38,2.02,.08,x<0?'#683b52':'#3e5a67',.22 * lit);
        box(x,2.29,-4.945,1.03,.12,.02,'#efd5a2',.65 * lit);
      }
    });
    if (wallDocked) drawCeiling();
    if ((wallDocked || wallParked) && videoURL && typeof addLight === 'function' && typeof QUAD !== 'undefined' && typeof rgb === 'function') {
      addLight(QUAD, chain(translate(0, 0.04, -2.2), rotX(-Math.PI / 2), scale(8.6, 4.6, 1)), rgb('#d6e3f5'), 0.14);
    }
    drawSeats ||= mediaRooms.staticScenery(parts);
    drawSeats();
  }
  function drawCeiling() {
    if(typeof box!=='function') return;
    const dimmed = (wallDocked || wallParked) && lightsDim;
    box(0,5.1,0,24,.2,12,dimmed?'#181018':'#30232c');
    for(const x of [-10.5,10.5]) box(x,4.93,0,.1,.1,10.9,'#d28b53',dimmed?0.22:.85);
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
