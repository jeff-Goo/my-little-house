// 触控操作层：仅在粗指针（触屏）设备上出现；桌面端不创建任何元素。
// 提供 refresh()（每帧调用）、held(code)（摇杆方向）、reset()（释放全部输入）。
const touchPad=(()=>{
  const mq=window.matchMedia?window.matchMedia('(any-pointer: coarse)'):null;
  const coarse=()=>!!(mq&&mq.matches)||(navigator.maxTouchPoints||0)>0;
  const KEYS={KeyW:false,KeyA:false,KeyS:false,KeyD:false};
  const DEAD=0.28;   // 死区：摇杆偏移小于半径的 28% 时不移动
  const AXIS=0.383;  // sin(22.5°)：把方向划为八个扇区，支持斜向
  let root=null,stick=null,knob=null,actBtn=null,viewBtn=null,centerBtn=null;
  let pid=null,originX=0,originY=0,rad=1,visible=false,label='';

  // 任一界面占用时隐藏；若某全局尚未就绪，宁可隐藏也不让渲染循环抛错
  function blocked(){
    try{return !!(menuOpen||playing||switching||shown>=0||(desk&&desk.open)||(typeof housePiano!=='undefined'&&housePiano.isOpen())||(typeof houseStudy!=='undefined'&&houseStudy.isOpen())||(typeof houseChess!=='undefined'&&houseChess.isOpen())||(typeof mediaRooms!=='undefined'&&mediaRooms.overlayOpen()));}
    catch(err){return true;}
  }
  function clearKeys(){for(const k in KEYS)KEYS[k]=false;}
  function setKnob(x,y){if(knob)knob.style.transform='translate('+x+'px,'+y+'px)';}

  function release(){
    const released=pid;
    pid=null;clearKeys();setKnob(0,0);
    if(stick){
      stick.classList.remove('active');
      stick.style.transform='';
      if(released!==null){
        try{if(stick.hasPointerCapture(released))stick.releasePointerCapture(released);}catch{}
      }
    }
  }
  function reset(){release();}

  function aim(e){
    let dx=e.clientX-originX,dy=e.clientY-originY;
    const m=Math.hypot(dx,dy);
    if(m>rad){dx*=rad/m;dy*=rad/m;}
    setKnob(dx,dy);clearKeys();
    if(m/rad<DEAD)return;
    const len=Math.min(m,rad),ux=dx/len,uy=dy/len;
    KEYS.KeyW=uy<-AXIS;KEYS.KeyS=uy>AXIS;
    KEYS.KeyA=ux<-AXIS;KEYS.KeyD=ux>AXIS;
  }

  function down(e){
    if(e.button!==0||pid!==null||!visible||blocked())return;
    if(!stick.contains(e.target)){
      if(e.pointerType!=='touch'||e.target?.id!=='room')return;
      if(e.clientX>=root.clientWidth*.44||e.clientY<root.clientHeight*.32)return;
    }
    e.preventDefault();e.stopPropagation();
    pid=e.pointerId;
    originX=e.clientX;originY=e.clientY;
    const halfW=stick.offsetWidth/2,halfH=stick.offsetHeight/2;
    const center=(point,half,size)=>Math.min(size-half-8,Math.max(half+8,point));
    const x=center(originX,halfW,root.clientWidth)-stick.offsetLeft-halfW;
    const y=center(originY,halfH,root.clientHeight)-stick.offsetTop-halfH;
    rad=Math.max(12,halfW-knob.offsetWidth/2);
    stick.classList.add('active');
    stick.style.transform='translate('+x+'px,'+y+'px)';
    try{stick.setPointerCapture(pid);}catch{}
    if(typeof destination!=='undefined')destination=null; // 取消点击行走的目标
    aim(e);
  }
  function move(e){
    if(e.pointerId!==pid)return;
    e.preventDefault();e.stopPropagation();aim(e);
  }
  function end(e){if(e.pointerId===pid)release();}

  function actionLabel(){
    const d=nearbyDoor();
    if(d)return d.open?'关门':'开门';
    const wish=typeof houseLanterns!=='undefined'?houseLanterns?.action?.():null;
    if(wish)return wish.label;
    const hifi=typeof houseStereo!=='undefined'?houseStereo?.action?.():null;
    if(hifi)return hifi.label;
    const live=typeof indoorFocus==='function'?indoorFocus():null;
    if(live)return !live.target?'起身':live.target.kind==='seat'&&!live.seat?'坐下':'互动';
    if(scene==='日记室')return typeof houseChess!=='undefined'&&houseChess.nearSeat(kid.x,kid.z)?'对弈':byChair()?'阅读':'日记';
    if(scene==='音乐室')return '弹琴';
    if(scene==='回忆馆')return '相册';
    if(scene==='编程室')return '笔记';
    if(scene==='花园')return '花台';
    if(typeof mediaRooms!=='undefined'){
      if(mediaRooms.engine(scene))return '打开屏幕';
      if(scene==='大厅'&&mediaRooms.nearbyPortal(kid.x,kid.z))return '进入';
    }
    if(scene==='大厅')return '去处';
    if(near?.game)return '游玩';
    if(!focus)return inRoom()?'返回':'去处';
    if(focus.type==='photo')return '查看';
    if(focus.type==='story')return '阅读';
    if(focus.type==='easel'||focus.to===null)return '添加';
    return focus.to<0?'返回':'进入';
  }
  function runAction(){
    if(!visible||blocked())return;
    const door=nearbyDoor();
    if(door)toggleDoor(door);
    else if(typeof houseLanterns!=='undefined'&&houseLanterns?.action?.())houseLanterns.performAction();
    else if(typeof houseStereo!=='undefined'&&houseStereo?.action?.())houseStereo.openDesk();
    else if(typeof indoorUse==='function'&&indoorUse())return;
    else if(typeof scene==='string'&&scene)useScene();
    else if(near?.game)open(near);
    else if(focus)galleryEnter();
    else if(inRoom())galleryEscape();
    else houseMap();
  }

  function build(){
    root=element('div','',document.body);
    root.id='touchPad';root.hidden=true;
    stick=element('div','',root);stick.id='touchStick';
    stick.setAttribute('aria-label','移动摇杆');
    knob=element('div','',stick);knob.id='touchKnob';
    actBtn=element('button','',root,()=>{runAction();actBtn.blur();});
    actBtn.id='touchAction';actBtn.type='button';
    viewBtn=element('button','V',root,()=>{if(visible&&!blocked())toggleView();viewBtn.blur();});
    viewBtn.id='touchView';viewBtn.type='button';
    viewBtn.setAttribute('aria-label','切换视角');
    // ◎ 视角回中：第一人称回到平视，第三人称回到默认仰角与距离
    centerBtn=element('button','◎',root,()=>{
      if(visible&&!blocked()&&typeof cameraRig!=='undefined')cameraRig.recenter(firstPerson);
      centerBtn.blur();
    });
    centerBtn.id='touchRecenter';centerBtn.type='button';
    centerBtn.setAttribute('aria-label','视角回中');
    document.addEventListener('pointerdown',down,true);
    document.addEventListener('pointermove',move,true);
    document.addEventListener('pointerup',end,true);
    document.addEventListener('pointercancel',end,true);
    stick.addEventListener('lostpointercapture',end);
    for(const b of [actBtn,viewBtn,centerBtn])b.addEventListener('pointerdown',e=>e.stopPropagation());
    root.addEventListener('contextmenu',e=>e.preventDefault());
    document.addEventListener('visibilitychange',()=>{if(document.hidden)reset();});
    window.addEventListener('blur',reset);
    window.addEventListener('pagehide',reset);
    window.addEventListener('orientationchange',reset);
  }

  function refresh(){
    const touch=coarse();
    if(!root){if(!touch)return;build();}
    const want=touch&&!blocked();
    if(want!==visible){
      visible=want;root.hidden=!want;
      document.body.classList.toggle('touchActive',want);
      if(!want){reset();label='';}
    }
    if(!want)return;
    const t=actionLabel();
    if(t!==label){label=t;actBtn.textContent=t;actBtn.setAttribute('aria-label',t);}
  }

  function held(code){
    return visible&&pid!==null&&KEYS[code]===true;
  }

  return {refresh,held,reset};
})();
