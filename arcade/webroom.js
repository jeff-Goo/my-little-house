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
  const screen={id:'screen',group:'webroom-north',dims:[0,3.2,-4.99,10,2.95,.09]};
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
  let drawStudio, labels;
  function drawRoom() {
    if(typeof box!=='function' || typeof mediaRooms==='undefined') return;
    mediaRooms.drawShell('webroom',{floor:'#86634d',wall:'#ad8a6e',north:'#544940'});
    mediaRooms.group('webroom-north',()=>{
      box(0,3.2,-5.072,10.43,3.28,.15,'#2d3233');
      box(...screen.dims,'#6d9d9a',.65);
      for(const x of [-7.2,7.2]) for(let i=0;i<5;i++)
        box(x+i*.24-.48,2.5,-5.07,.095,3.8,.14,'#ae805e');
    });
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
  const isOpen=()=>!!ui?.dialog.open;
  function send(action,url=current) {
    if(!bridge) return;
    const {x,y,width,height}=ui.frame.getBoundingClientRect();
    bridge.postMessage({action,url,rect:{x,y,width,height,viewportHeight:window.innerHeight}});
  }
  function resize() { if(isOpen()) send('resize'); }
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
    if(!isOpen() || !bridge || !state) return;
    const url=normalizeURL(state.url);
    if(url && url!==current) {
      setLocation(url);
    }
    ui.back.disabled=!state.canGoBack;
    ui.forward.disabled=!state.canGoForward;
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
    if(!isOpen()) return;
    send('close');
    bridge=undefined;
    observer?.disconnect();
    ui.dialog.removeEventListener('scroll',resize);
    window.removeEventListener('resize',resize);
    window.visualViewport?.removeEventListener('resize',resize);
    ui.iframe.removeAttribute('src');
    ui.iframe.hidden=true;
    ui.dialog.close();
    if(typeof clearKeys==='function') clearKeys();
    if(focusBefore && focusBefore!==document.body) focusBefore.focus();
    else document.getElementById('homeButton')?.focus();
    focusBefore=undefined;
  }

  function init() {
    const get=id=>document.getElementById('webRoom'+id);
    ui={dialog:get('Overlay'),frame:get('Frame'),iframe:get('Browser'),card:get('Card'),site:get('Site'),
      message:get('Message'),tryFrame:get('TryFrame'),url:get('URL'),popup:get('Popup'),cardPopup:get('CardPopup'),
      bookmarks:get('Bookmarks'),back:get('Back'),forward:get('Forward'),star:get('Star'),status:get('Status')};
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
    window.addEventListener('pagehide',close);
  }
  function open(id='screen') {
    if(typeof document==='undefined' || isOpen() || !document.getElementById('webRoomOverlay')) return;
    if(!ui) init();
    bridge=window.houseDesktop?.native && typeof window.houseDesktop.postMessage==='function' ? window.houseDesktop : undefined;
    focusBefore=document.activeElement;
    if(typeof clearKeys==='function') clearKeys();
    ui.status.textContent='';
    history=[];
    cursor=-1;
    setLocation('');
    syncHistory();
    bookmarks ||= loadBookmarks();
    refreshBookmarks();
    ui.frame.classList.remove('has-embed');
    ui.card.hidden=!!bridge;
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

  return Object.freeze({drawRoom,drawCeiling,hit,obstacles,prompt,use,open,close,isOpen,normalizeURL,embedURL,nativeState});
})();
if(typeof window!=='undefined') window.houseWebRoom=houseWebRoom;
