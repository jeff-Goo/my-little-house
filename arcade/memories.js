'use strict';

// The wall owns its textures. Gallery page changes release the gallery's own set.
const memoryWall = (() => {
  const positions = [-8.6, -4.3, 0, 4.3, 8.6];
  let source, entries = [], slots = [], pageIndex = 0;
  const pages = () => Math.max(1, Math.ceil(entries.length / positions.length));
  // 3D depth photos (photo-depth.js): colour + depth in one texture, a bigger cap keeps both sharp.
  const depthOfPhoto = photo => (photo && !photo.video && typeof housePhotoDepth !== 'undefined'
    ? housePhotoDepth.validDepth(photo.depth) : null);
  // 3D portal photos (photo-portal.js): the wall shows their cover, near frames open the real scene.
  const portalOfPhoto = photo => (photo && !photo.video && (photo.portal === 'ply' || photo.portal === 'splat') ? photo.portal : null);
  function markPortal(picture, photo) {
    const portal = portalOfPhoto(photo);
    if (!portal) return picture;
    const a = photo.portalAspect;
    picture.portal = portal;
    picture.portalAspect = typeof a === 'number' && a >= 0.5 && a <= 2.2 ? a : picture.w / picture.h;
    picture.portalBlob = photo.blob && photo.blob.type === 'application/x-house-3d' ? photo.blob : null;
    return picture;
  }
  const depthSize = max => Math.max(max, Math.min(typeof maxWallTexture === 'number' ? maxWallTexture : max, 2048));
  const placeholder = paint(256,192,c=>{
    c.fillStyle='#ded1b5';
    c.fillRect(0,0,256,192);
    c.textAlign='center';
    c.fillStyle='#997445';
    c.font='60px sans-serif';
    c.fillText('☆',128,116);
  });

  function fillPage() {
    for(const slot of slots) {
      if(slot.picture) gl.deleteTexture(slot.picture.tex);
    }
    const start=pageIndex*positions.length;
    const visible=entries.slice(start,start+positions.length);
    const first=Math.floor((positions.length-visible.length)/2);
    slots=positions.map((x,i)=>({x,entry:visible[i-first]}));
    loadPictures(slots,wallPhotoSize(visible.length));
  }

  async function loadPictures(page,max) {
    for(const slot of page) {
      if(slots!==page) return;
      if(!slot.entry) continue;
      const photo=slot.entry.photo;
      if(photo._remote && !photo.thumb && !photo.blob) {
        // A host photo on its way: keep the ☆ card, applyPhotoBlob() calls invalidate().
        window.housePhotoSync?.request?.(photo.id,'thumb');
        continue;
      }
      try {
        const depth=portalOfPhoto(photo) ? null : depthOfPhoto(photo);
        const picture=markPortal(await wallPhotoTexture(slot.entry.photo,depth ? depthSize(max) : max),photo);
        if(depth) picture.depth=depth;
        if(slots===page) slot.picture=picture;
        else gl.deleteTexture(picture.tex);
      } catch { slot.failed=true; }
    }
  }

  // The albums are read when the wall first needs them. Called every frame, so a failed read is
  // not repeated here; opening 照片厅 or the timeline tries again.
  let waiting=false, gaveUp=false;
  const loading=()=>typeof galleryLoaded!=='undefined' && !galleryLoaded && !window.houseGalleryRemote?.() &&
    typeof ensureGalleryLoaded==='function';
  function load() {
    if(waiting || gaveUp) return;
    waiting=true;
    ensureGalleryLoaded().then(()=>{
      waiting=false;
      gaveUp=loading();
      if(scene==='回忆馆') refresh();
    });
  }

  function refresh() {
    if(loading()) { load(); return; }
    // commitAlbums replaces the array after a successful save, including F.
    if(source===albums) return;
    source=albums;
    entries=wallPhotos();
    pageIndex=Math.min(pageIndex,pages()-1);
    fillPage();
  }

  // Albums swapped (guest mode) or left: always release GPU textures even when outside 回忆馆.
  function invalidate() {
    for(const slot of slots) {
      if(slot.picture) gl.deleteTexture(slot.picture.tex);
    }
    slots=[];
    entries=[];
    source=null;
    if(typeof housePhotoPortal!=='undefined' && housePhotoPortal.disposeCache) housePhotoPortal.disposeCache(gl);
    if(scene==='回忆馆') refresh();
  }

  // Targeted single-slot texture upgrade when one remote thumbnail/HD blob arrives (no full wall flash).
  async function updatePhoto(photoId) {
    if(!photoId || scene!=='回忆馆') return;
    const page=slots;
    const slot=page.find(s=>s.entry && s.entry.photo && s.entry.photo.id===photoId);
    if(!slot || slot.loading) return;
    const photo=slot.entry.photo;
    if(!photo.thumb && !photo.blob) return;
    slot.loading=true;
    try {
      const visibleCount=page.filter(s=>s.entry).length;
      const depth=portalOfPhoto(photo) ? null : depthOfPhoto(photo), size=wallPhotoSize(visibleCount);
      const picture=markPortal(await wallPhotoTexture(photo,depth ? depthSize(size) : size),photo);
      if(depth) picture.depth=depth;
      if(slots!==page) { gl.deleteTexture(picture.tex); return; }
      if(slot.picture) gl.deleteTexture(slot.picture.tex);
      slot.picture=picture;
      slot.failed=false;
    } catch { slot.failed=true; }
    finally { slot.loading=false; }
  }

  function turn(step) {
    refresh();
    if(pages()<2) return;
    pageIndex=(pageIndex+step+pages())%pages();
    fillPage();
  }

  function drawWall() {
    if(scene==='回忆馆') refresh();
    // Wall, frames and picture lamps are one cut-away group; the desk stands free.
    const inGroup=typeof cutGroup==='function' ? cutGroup : (group,fn)=>fn();
    inGroup('memory-north',()=>{
      box(0,2.52,-5.06,23.96,5.04,.12,'#38615e');
      box(0,.52,-4.95,23.96,1.04,.15,'#724532');
      box(0,1.08,-4.87,24,.1,.32,'#d59b60');
      box(0,4.96,-4.92,24,.12,.24,'#c38d56');
      positions.forEach((x,i)=>{
        const picture=scene==='回忆馆' && slots[i]?.picture;
        const [w,h]=picture ? fit(picture,3.32,2.48) : [2.4,1.8];
        const y=2.92;
        box(x,y,-4.88,3.88,3.06,.22,'#542f24');
        box(x,y,-4.75,3.72,2.9,.06,'#d2a363');
        if(picture && picture.portal) {
          // A 3D portal: a deep dark window box, brass lip and corner brackets; the glass is a stencil window.
          box(x,y,-4.7,3.62,2.8,.05,'#1c1410',.2);
          for(const [dx,dy,lw,lh] of [[0,h/2+.03,w+.12,.06],[0,-h/2-.03,w+.12,.06],[-w/2-.03,0,.06,h],[w/2+.03,0,.06,h]]) {
            box(x+dx,y+dy,-4.62,lw,lh,.05,'#b8954a',.35);
          }
          for(const sx of [-1,1]) for(const sy of [-1,1]) {
            box(x+sx*1.72,y+sy*1.31,-4.66,.16,.04,.03,'#c9a24a',.4);
            box(x+sx*1.72,y+sy*1.31,-4.66,.04,.16,.03,'#c9a24a',.4);
          }
          if(!(typeof queuePortalFrame==='function' && queuePortalFrame(picture.tex,picture.portalBlob,picture.portalBlob,x,y,-4.65,w,h,1))) sign(picture.tex,x,y,-4.65,w,h);
        } else if(picture && picture.depth) {
          // A 3D photo: a dark shadow-box liner and a brass lip; its face joins the depth batch.
          box(x,y,-4.7,3.62,2.8,.05,'#2a1c1a',.2);
          for(const [dx,dy,lw,lh] of [[0,h/2+.025,w+.1,.05],[0,-h/2-.025,w+.1,.05],[-w/2-.025,0,.05,h],[w/2+.025,0,.05,h]]) {
            box(x+dx,y+dy,-4.63,lw,lh,.04,'#c9a24a',.35);
          }
          if(!(typeof queueDepthFrame==='function' && queueDepthFrame(picture.tex,picture.w,picture.h,picture.depth,x,y,-4.65,w,h,1))) sign(picture.tex,x,y,-4.65,w,h);
        } else {
          box(x,y,-4.7,3.62,2.8,.05,'#fff2d6',.55);
          sign(picture ? picture.tex : placeholder,x,y,-4.65,w,h);
        }
        box(x,4.67,-4.72,.1,.12,.58,'#996336');
        box(x,4.61,-4.43,1.54,.13,.2,'#dba451');
        box(x,4.53,-4.43,1.4,.05,.17,'#ffe5ac',1);
      });
    });
    // All 3D frames of the wall in one program switch (a no-op without any).
    if(typeof flushDepthFrames==='function') flushDepthFrames();
    // Then the 3D portal windows, still before the characters (they stand in front of the glass).
    if(typeof flushPortalFrames==='function') flushPortalFrames();
    // The existing desk collision area now holds an open guest book.
    box(0,.95,-2.8,3.52,.17,1.4,'#653e2c');
    for(const side of [-1,1]) {
      box(side*1.42,.48,-2.8,.24,.96,1.08,'#895837');
      box(side*.48,1.1,-2.8,.94,.13,.9,'#fff1c8');
    }
  }

  function hint() {
    refresh();
    const remote=!!window.houseGalleryRemote?.();
    if(waiting && !remote) return '回忆馆 · 正在载入相册…';
    if(remote && !entries.length) return '回忆馆 · 房主还没有精选回忆 · Enter 时间轴';
    if(!entries.length) return '回忆馆 · 在照片厅打开照片按 F 标星 · Enter 时间轴';
    const pageText=pages()>1 ? ' · [ ] 翻页 '+(pageIndex+1)+' / '+pages() : '';
    if(remote) return '回忆馆 · 点击相框查看房主的精选回忆 · Enter 时间轴'+pageText;
    return '回忆馆 · 点击相框查看 · Enter 时间轴'+pageText+
      (slots.some(s=>s.failed)?' · 部分缩略图未能加载':'');
  }

  function click(point) {
    refresh();
    if(waiting && !window.houseGalleryRemote?.()) return false;
    if(!point ||Math.abs(point.y-2.92)>1.53) return false;
    const slot=slots.find(s=>Math.abs(s.x-point.x)<1.94);
    if(!slot) return false;
    if(slot.entry) {
      const {album,index}=slot.entry;
      // A guest with 回忆馆 but without 照片厅 opens the photo right here.
      if(window.houseNet?.isGuest?.() && !window.houseNet?.canEnterRoom?.('照片厅')) {
        window.houseGallerySync?.showMemoryPhoto?.(albums.indexOf(album),index);
      } else travel('照片厅',albums.indexOf(album),index);
    } else sheet(window.houseGalleryRemote?.() ? '房主还没有在这里挂照片' : '在照片厅打开照片，按 F 加入回忆馆');
    return true;
  }

  function controls() {
    refresh();
    if(pages()<2) return;
    for(const step of [-1,1]) action(step<0?'相框上一页':'相框下一页',()=>{
      turn(step);
      desk.close();
    });
  }
  return {drawWall,hint,turn,click,controls,invalidate,updatePhoto};
})();

addEventListener('keydown',e=>{
  if(scene!=='回忆馆' || menuOpen || switching || desk.open || shown>=0 ||
     e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
  if(e.code==='BracketLeft') memoryWall.turn(-1);
  if(e.code==='BracketRight') memoryWall.turn(1);
});
