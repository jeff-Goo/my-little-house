'use strict';

const houseCinema = (() => {
  const part=(x,y,z,w,h,d,color,glow=0)=>({x,y,z,w,h,d,color,glow});
  const screen={id:'screen',group:'cinema-north',dims:[0,2.85,-4.99,9.25,2.95,.09]};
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
  let drawSeats, videoTex, lastVideoTime = -1;
  function updateVideoTexture() {
    if (!ui?.video || !videoURL || typeof gl === 'undefined' || !gl || typeof gl.createTexture !== 'function') return null;
    const v = ui.video;
    if (!(v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0)) return videoTex || null;
    if (!videoTex) {
      videoTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, videoTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, videoTex);
    }
    if (!v.paused || v.currentTime !== lastVideoTime) {
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, v);
        lastVideoTime = v.currentTime;
      } catch {}
      if (typeof resetGlCache === 'function') resetGlCache();
    }
    return videoTex;
  }
  function drawRoom() {
    if(typeof box!=='function' || typeof mediaRooms==='undefined') return;
    const lit = wallProjecting ? 0.55 : 1;
    mediaRooms.drawShell('cinema',{
      floor: wallProjecting ? '#18131a' : '#282128',
      wall: wallProjecting ? '#21141d' : '#35212d',
      north: wallProjecting ? '#141017' : '#241d26',
    });
    const tex = updateVideoTexture();
    mediaRooms.group('cinema-north',()=>{
      box(0,2.85,-5.074,9.65,3.28,.15,'#85583f');
      if (tex && typeof draw === 'function' && typeof QUAD !== 'undefined') {
        box(...screen.dims,'#0b0a0e',0);
        const vw = ui.video.videoWidth || 16, vh = ui.video.videoHeight || 9;
        const sw = screen.dims[3] - 0.08, sh = screen.dims[4] - 0.08;
        const aspect = vw / vh;
        let fw = sw, fh = sw / aspect;
        if (fh > sh) { fh = sh; fw = sh * aspect; }
        draw(QUAD, chain(translate(0, 2.85, -4.935), scale(fw, fh, 1)), null, tex, 1);
      } else {
        box(...screen.dims,'#c8d7e5',.94 * lit);
      }
      for(const x of [-7.2,7.2]) {
        box(x,2.72,-5.1,1.53,2.18,.16,'#a26e47');
        box(x,2.72,-4.995,1.38,2.02,.08,x<0?'#683b52':'#3e5a67',.22 * lit);
        box(x,2.29,-4.945,1.03,.12,.02,'#efd5a2',.65 * lit);
      }
    });
    if (wallProjecting && typeof addLight === 'function' && typeof QUAD !== 'undefined' && typeof rgb === 'function') {
      addLight(QUAD, chain(translate(0, 0.04, -2.2), rotX(-Math.PI / 2), scale(8.2, 4.4, 1)), rgb('#d6e3f5'), 0.14);
    }
    drawSeats ||= mediaRooms.staticScenery(parts);
    drawSeats();
  }
  function drawCeiling() {
    if(typeof box!=='function') return;
    box(0,5.1,0,24,.2,12,wallProjecting?'#1c131a':'#30232c');
    for(const x of [-10.5,10.5]) box(x,4.93,0,.1,.1,10.9,'#d28b53',wallProjecting?0.25:.85);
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

  let ui, files=[], active=-1, videoURL, subtitleURL, track, subtitleTicket=0, session=0, focusBefore, wallProjecting=false;
  const isOpen=()=>!!ui?.dialog.open;
  const isWallProjecting=()=>wallProjecting && !!videoURL;
  const button=(id,fn)=>{ const el=document.getElementById(id); if(el) el.addEventListener('click',fn); };
  const localClear=()=>{ if(typeof clearKeys==='function') clearKeys(); };

  function syncDock() {
    if (!ui?.dock) return;
    const show = wallProjecting && !!videoURL && !isOpen();
    ui.dock.hidden = !show;
    if (ui.wallBtn) ui.wallBtn.disabled = !videoURL;
    if (!show) return;
    const f = files[active];
    if (ui.dockTitle) ui.dockTitle.textContent = f ? f.name : '3D 墙幕放映中';
    if (ui.dockHud) ui.dockHud.textContent = ui.hud.textContent;
    if (ui.dockPlay) ui.dockPlay.textContent = ui.video.paused ? '▶' : '⏸';
    if (ui.dockMute) ui.dockMute.textContent = ui.video.muted ? '🔇' : '🔊';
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
    lastVideoTime=-1;
    if(videoTex && typeof gl!=='undefined' && gl && typeof gl.deleteTexture==='function') {
      gl.deleteTexture(videoTex);
      videoTex=undefined;
    }
  }
  function projectToWall() {
    if (!videoURL || !ui) return;
    wallProjecting = true;
    if (isOpen()) ui.dialog.close();
    if (ui.video.paused) ui.video.play().catch(()=>{});
    localClear();
    syncDock();
  }
  function stopWallProjection() {
    wallProjecting = false;
    if (ui?.dock) ui.dock.hidden = true;
    if (ui && !isOpen() && videoURL) {
      ++session;
      active = -1;
      releaseVideo();
      files = [];
      ui.playlist.replaceChildren();
      ui.picker.value = ui.subtitles.value = ui.hud.textContent = ui.status.textContent = '';
    }
    syncDock();
  }
  function close() {
    wallProjecting=false;
    if (ui?.dock) ui.dock.hidden=true;
    if(!isOpen()) {
      if(ui && videoURL) {
        ++session; active=-1; releaseVideo(); files=[];
        ui.playlist.replaceChildren();
        ui.picker.value=ui.subtitles.value=ui.hud.textContent=ui.status.textContent='';
      }
      return;
    }
    ++session;
    active=-1;
    releaseVideo();
    files=[];
    ui.playlist.replaceChildren();
    ui.picker.value=ui.subtitles.value=ui.hud.textContent=ui.status.textContent='';
    if(document.fullscreenElement && ui.dialog.contains(document.fullscreenElement)) document.exitFullscreen().catch(()=>{});
    ui.dialog.close();
    localClear();
    if(focusBefore && focusBefore!==document.body) focusBefore.focus();
    else document.getElementById('homeButton')?.focus();
    focusBefore=undefined;
    syncDock();
  }
  let codec='';
  function updateHUD() {
    const {video,hud}=ui;
    const size=resolutionBadge(video.videoWidth,video.videoHeight);
    hud.textContent=size ? size+' · '+(codec || '编码未知') : '';
    syncDock();
  }
  async function select(index) {
    const file=files[index];
    if(!file) return;
    releaseVideo();
    active=index;
    ui.playlist.value=String(index);
    ui.subtitles.value='';
    ui.hud.textContent=ui.status.textContent='';
    codec='';
    const current=videoURL=URL.createObjectURL(file);
    ui.video.src=current;
    ui.video.playbackRate=Number(ui.speed.value);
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
    }
    select(start);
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
      if(!document.fullscreenElement) { event.preventDefault(); close(); }
      return;
    }
    if(event.ctrlKey || event.metaKey || event.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
    if(code==='Space' && target.tagName==='BUTTON') return;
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
  function init() {
    const get=id=>document.getElementById('cinema'+id);
    ui={dialog:get('Overlay'),video:get('Video'),picker:get('Files'),subtitles:get('Subtitles'),
      playlist:get('Playlist'),speed:get('Speed'),hud:get('Hud'),status:get('Status'),
      wallBtn:get('WallBtn'),dock:get('Dock'),dockTitle:get('DockTitle'),dockHud:get('DockHud'),
      dockPlay:get('DockPlay'),dockMute:get('DockMute')};
    ui.dialog.addEventListener('cancel',e=>{ e.preventDefault(); close(); });
    ui.dialog.addEventListener('keydown',keyboard);
    ui.picker.addEventListener('change',()=>{ enqueue([...ui.picker.files]); ui.picker.value=''; });
    ui.subtitles.addEventListener('change',()=>subtitle(ui.subtitles.files[0]));
    ui.playlist.addEventListener('change',()=>select(Number(ui.playlist.value)));
    ui.speed.addEventListener('change',()=>{ui.video.playbackRate=Number(ui.speed.value);});
    for(const name of ['loadedmetadata','resize','play','pause','volumechange']) ui.video.addEventListener(name,updateHUD);
    ui.video.addEventListener('error',()=>{
      if(videoURL) ui.status.textContent='无法播放 · 此浏览器可能不支持该容器或视频编码';
    });
    ui.dialog.addEventListener('dragover',e=>e.preventDefault());
    ui.dialog.addEventListener('drop',e=>{
      e.preventDefault();
      const dropped=[...e.dataTransfer.files];
      const isSubtitle=file=>/\.(srt|vtt)$/i.test(file.name);
      enqueue(dropped.filter(file=>file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv)$/i.test(file.name)));
      subtitle(dropped.find(isSubtitle));
    });
    button('cinemaClose',close);
    button('cinemaPick',pick);
    button('cinemaWallBtn',projectToWall);
    button('cinemaFullscreen',fullscreen);
    button('cinemaDim',event=>{
      const dim=ui.dialog.classList.toggle('dim');
      event.currentTarget.setAttribute('aria-pressed',String(dim));
    });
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
      if(!isWallProjecting() || isOpen()) return;
      if(e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target?.tagName || '')) return;
      if(e.code==='KeyF' && !e.repeat) { e.preventDefault(); fullscreen(); }
    });
    window.addEventListener('pagehide',close);
  }
  function open() {
    if(typeof document==='undefined' || isOpen() || !document.getElementById('cinemaOverlay')) return;
    if(!ui) init();
    focusBefore=document.activeElement;
    localClear();
    ++session;
    if(ui.dock) ui.dock.hidden=true;
    ui.dialog.showModal();
    syncDock();
    ui.video.focus();
  }

  return Object.freeze({drawRoom,drawCeiling,hit,obstacles,prompt,use,open,close,isOpen,isWallProjecting,projectToWall,stopWallProjection,srtToVtt,resolutionBadge,movieCodec});
})();
if(typeof window!=='undefined') window.houseCinema=houseCinema;
