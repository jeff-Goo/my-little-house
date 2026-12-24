// Local offline UI checks. Requires Node 22+ and Chrome. No existing browser profile is used.
import {spawn} from 'node:child_process';
import {mkdtemp, mkdir, writeFile, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import assert from 'node:assert/strict';

const output=resolve(process.argv[2]||'.cowork-runs/test-'+Date.now());
await mkdir(output,{recursive:true});
const profile=await mkdtemp(join(tmpdir(),'house-synthetic-'));
const chrome=spawn(process.env.CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',[
  '--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,
  '--window-size=1280,920','--disable-background-networking','--no-default-browser-check',
  '--no-first-run','--autoplay-policy=no-user-gesture-required','about:blank'
],{stdio:'ignore'});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
let socket,serial=0;
const replies=new Map(),errors=[],passes=[];
function send(method,params={}) {
  const id=++serial;
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error(method+' timeout')),18000);
    replies.set(id,(msg)=>{
      clearTimeout(timer);
      if(msg.error) reject(Error(msg.error.message));
      else resolve(msg.result);
    });
    socket.send(JSON.stringify({id,method,params}));
  });
}
async function run(expression) {
  const {result,exceptionDetails}=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
  if(exceptionDetails) throw Error(exceptionDetails.exception?.description||exceptionDetails.text);
  return result.value;
}
async function check(label,expression,expected=true) {
  const value=await run(expression);
  assert.deepEqual(value,expected,label+' '+JSON.stringify(value));
  console.log('PASS',label);
  passes.push(label);
}
async function view(width=1280,height=850) {
  await send('Emulation.setDeviceMetricsOverride',{width,height,mobile:false,deviceScaleFactor:1});
  await wait(220);
}
async function shot(name) {
  await wait(250);
  const {data}=await send('Page.captureScreenshot');
  await writeFile(join(output,name+'.png'),Buffer.from(data,'base64'));
}
async function key(code,down=true) {
  await send('Input.dispatchKeyEvent',{type:down?'keyDown':'keyUp',code,key:code.startsWith('Key')?code.slice(3).toLowerCase():code,windowsVirtualKeyCode:code==='Escape'?27:0});
}
async function tap(code) {await key(code);await wait(55);await key(code,false);}
async function openPage() {
  await send('Page.navigate',{url:new URL('../arcade/index.html',import.meta.url).href});
  for(let i=0;i<60;i++) {
    await wait(120);
    // Albums load on demand now, so ask for them.
    if(await run("typeof ensureGalleryLoaded==='function' && typeof desk!=='undefined' && ensureGalleryArranged().then(()=>galleryLoaded)")) return;
  }
  throw Error('House did not load');
}
async function setup() {
  let port;
  for(let i=0;i<80 && !port;i++){
    await wait(100);
    try {port=(await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0];} catch {}
  }
  assert(port,'Chrome failed to start');
  const pages=await (await fetch('http://127.0.0.1:'+port+'/json')).json();
  socket=new WebSocket(pages.find(t=>t.type==='page').webSocketDebuggerUrl);
  await new Promise((ok,no)=>{socket.onopen=ok;socket.onerror=no;});
  socket.onmessage=({data})=>{
    const msg=JSON.parse(data);
    if(msg.id) { replies.get(msg.id)?.(msg); replies.delete(msg.id); }
    if(msg.method==='Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description);
    if(msg.method==='Network.requestWillBeSent' && /^https?:/.test(msg.params.request.url)) errors.push('Unexpected remote request');
    if(msg.method==='Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog',{accept:true});
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Network.enable');
  await send('Browser.setDownloadBehavior',{behavior:'deny'});
  await view();
  await openPage();
}
async function recovery() {
  await run(`
  window.askCount=0;
  window.confirm=m=>{if(m.startsWith('恢复小屋'))return true;askCount++;return false};
  window.prefix='gameroom-pre-restore-v1-';
  window.historyKeys=()=>Object.keys(localStorage).filter(k=>k.startsWith(prefix));
  window.makeHouse=(played,journal,x=0)=>{
    writeSaves([{name:'窗边小屋',id:'alpha',created:1,played,games:{},journal,
      room:{x,z:2,face:Math.PI,page:0,scene:'日记室',album:null}}]);
    return packHouse();
  };
  window.one={'2026-12-10':'松果'};
  window.two={...one,'2026-12-11':'晨光'};
  window.a=makeHouse(10,one);
  window.b=makeHouse(20,two);
  window.stale=makeHouse(50,one);
  window.c=makeHouse(30,{...two,'2026-12-12':'书签'});
  window.moveOnly=makeHouse(11,one,1);
  window.noTime=makeHouse(undefined,two);
  window.withoutTime=makeHouse(undefined,one);
  window.zero=makeHouse(0,one);
  window.fresh=async file=>{world=null;writeSaves([]);await backupAction(file);askCount=0};
  void 0;`);
  for(const [name,first,next] of [['reverse','b','a'],['unknown-source','b','withoutTime'],['unknown-base','noTime','a'],['zero-source','b','zero']]){
    await check(name,`(async()=>{await fresh(${first});await backupAction(${next});return [askCount,Object.keys(readSaves()[0].journal).length]})()`,[1,2]);
  }
  await check('stale device later clock missing date asks',`(async()=>{await fresh(b);await backupAction(stale);return [askCount,Object.keys(readSaves()[0].journal).length]})()`,[1,2]);
  await check('legacy zero marker',`(async()=>{await fresh(b);writeSaves([{...readSaves()[0],restoredAt:0}]);await backupAction(c);return askCount})()`,1);
  await check('position only',`(async()=>{await fresh(a);await backupAction(moveOnly);return [historyKeys().length,readSaves()[0].room.x]})()`,[0,1]);
  await check('two updates under denied downloads',`(async()=>{await fresh(a);await backupAction(b);await backupAction(c);
    return [historyKeys().length,Object.keys(readSaves()[0].journal).length,!menuNote.textContent.includes('已下载')]})()`,[2,3,true]);
  await check('identical file adds nothing',`backupAction(c).then(()=>[historyKeys().length,readSaves().length])`,[2,1]);
  await send('Page.reload',{ignoreCache:true});await wait(1100);
  await check('recovery menu after reload',"document.getElementById('recoveryButton')?.textContent.includes('2')");
  await run("document.getElementById('recoveryButton').click()");
  await shot('recovery');
  await check('newest old version appends',`document.querySelector('.recoveryRow button').click();readSaves().map(w=>Object.keys(w.journal).length)`,[3,2]);
  await check('recovery idempotent',`document.getElementById('recoveryButton').click();document.querySelector('.recoveryRow button').click();readSaves().length`,2);
  await check('second batch appends',`document.getElementById('recoveryButton').click();document.querySelectorAll('.recoveryRow')[1].querySelector('button').click();readSaves().map(w=>Object.keys(w.journal).length)`,[3,2,1]);
  await run(`window.prefix='gameroom-pre-restore-v1-';window.good=readSaves()[0];
    window.put=Storage.prototype.setItem;
    window.input=packHouse();
    window.attempt=async()=>{
      const initial=readSaves()[0];
      writeSaves([{...initial,played:100,journal:{...initial.journal,'2026-12-10':'old'}}]);
      const next=packHouse();
      writeSaves([initial]);
      await backupAction(next);
    };
    window.confirm=()=>true;
    localStorage.setItem(prefix+'broken','{');
    localStorage.setItem(prefix+'mixed',JSON.stringify({app:'gameroom',version:1,key:SAVE_KEY,at:1,worlds:[good,null]}));
    showMenu();document.getElementById('recoveryButton').click()`);
  await check('damaged and mixed batches non-importable',"[...document.querySelectorAll('.recoveryRow')].filter(row=>row.textContent.includes('损坏')&&row.children.length===2).length",2);
  await check('cancel shelf removal preserves all batches',`window.confirm=()=>false;
    window.validRow=[...document.querySelectorAll('.recoveryRow')].find(row=>row.children.length===4);
    validRow.lastChild.click();window.confirm=()=>true;
    Object.keys(localStorage).filter(k=>k.startsWith(prefix)).length`,4);
  await check('export requests download only',`validRow.querySelectorAll('button')[1].click();menuNote.textContent.includes('已请求')`);
  await check('quota failure blocks replacement',`(async()=>{
    const initial=readSaves()[0];
    writeSaves([{...initial,played:100,journal:{...initial.journal,other:"synthetic"}}]);const next=packHouse();writeSaves([initial]);
    Storage.prototype.setItem=function(k,v){if(k.startsWith(prefix))throw Error('quota');return put.call(this,k,v)};
    try {await backupAction(next);} finally {Storage.prototype.setItem=put;}
    return [Object.keys(readSaves()[0].journal).length,menuNote.textContent.includes('停止')];
  })()`,[3,true]);
  await check('world write failure keeps original and recovery',`(async()=>{
    const initial=readSaves()[0];
    writeSaves([{...initial,played:100,journal:{...initial.journal,other:'test'}}]);const next=packHouse();writeSaves([initial]);
    Storage.prototype.setItem=function(k,v){if(k===SAVE_KEY)throw Error('quota');return put.call(this,k,v)};
    try {await backupAction(next);} finally {Storage.prototype.setItem=put;}
    return [Object.keys(readSaves()[0].journal).length,Object.keys(localStorage).filter(k=>k.startsWith(prefix)).length];
  })()`,[3,5]);
  await check('album failure rolls back',`(async()=>{const commit=commitAlbums;
    commitAlbums=async()=>{throw Error('simulated')};
    try {await attempt();}finally{commitAlbums=commit;}
    return [Object.keys(readSaves()[0].journal).length,menuNote.textContent.includes('已还原')&&readSaves()[0].journal['2026-12-10']==='松果',localStorage.getItem(prefix+'broken')];
  })()`,[3,true,'{']);
  await check('failed rollback reported',`(async()=>{const commit=commitAlbums;
    commitAlbums=async()=>{Storage.prototype.setItem=function(){throw Error('quota')}; throw Error('simulated')};
    try {await attempt();}finally{commitAlbums=commit;Storage.prototype.setItem=put;}
    return menuNote.textContent.includes('无法确认') && !!document.getElementById('recoveryButton');
  })()`);
  await check('stale menu item refused',`document.getElementById('recoveryButton').click();
    window.firstRow=document.querySelector('.recoveryRow button');
    for(const k of Object.keys(localStorage)) if(k.startsWith(prefix)) localStorage.setItem(k,'bad');
    firstRow.click();readSaves().length`,1);
}
async function studio() {
  await run("writeSaves([good]);enterWorld(good)");
  await run("travel('音乐室')");
  await wait(280);await shot('upright');
  await tap('KeyE');
  await check('13 piano keys',"document.querySelectorAll('.keyboard button').length",13);
  await run("window.controls=document.querySelectorAll('.studioBar button');controls[1].click()");
  await tap('KeyA');await tap('KeyD');
  await check('guided next key',"document.querySelector('.keyboard .hint small').textContent",'G');
  await shot('guide');
  await view(390,844);await shot('mobile');
  await check('mobile width','desk.scrollWidth<=desk.clientWidth');
  await view();
  await run('controls[2].click()');
  for(const k of ['KeyA','KeyD','KeyG']) await key(k);
  await wait(300);
  await check('chord','heldNotes.size',3);
  for(const k of ['KeyA','KeyD','KeyG']) await key(k,false);
  await run('controls[2].click();controls[3].click()');
  await wait(150);
  await check('replay chord','pianoStudio.lit.size',3);
  await wait(500);
  await check('release after replay','pianoStudio.lit.size',0);
  await run('controls[4].click()');
  await wait(700);
  await check('WAV bytes',`(async()=>{const blob=await (await fetch(document.querySelector('.studioLine a').href)).blob();
    const buf=await blob.arrayBuffer();const d=new DataView(buf);
    const decoded=await synth.decodeAudioData(buf.slice(0));
    return [await blob.slice(0,4).text(),d.getUint32(24,true),d.getUint32(40,true)===blob.size-44,decoded.getChannelData(0).some(x=>Math.abs(x)>.01)]
  })()`,['RIFF',44100,true,true]);
  await run('controls[0].click()');await wait(300);
  await tap('Escape');await wait(400);
  await check('close silences keyboard','!desk.open && heldNotes.size===0 && pianoStudio.lit.size===0');
  await tap('KeyE');
  await check('take kept in current world',"!document.querySelectorAll('.studioBar button')[3].disabled");
  await tap('Escape');await wait(400);
}
async function reading() {
  await run("travel('日记室')");
  await run(`changeWorld({journal:{
    '2024-02-29':'闰日的雪 <b>不会变成标签</b>',
    '2026-11-28':'玻璃上的霜花',
    '2026-12-01':'第一场雪',
    '2026-12-04':'松果落在门廊上。',
    '2026-12-07':'一条云像小船。',
    '2026-12-10':'旧书里夹着枫叶。',
    '2026-12-11':'暖灯亮了，窗外下起雪。',
    '2026-12-12':'早上试了新曲子的前三个音。\\n\\n弹到第三个音时，窗台上的小鸟也跟着叫了一声。\\n\\n明天再试一次。'
  }})`);
  await shot('chair');
  await run("readDiary()");
  await check('calendar latest day',"document.querySelector('.monthGrid [aria-current]').textContent",'12');
  await shot('book');
  await check('month jump',"document.querySelector('.monthBar button').click();document.querySelector('.journalPage').textContent",'玻璃上的霜花');
  await check('leap day safely rendered',"document.querySelector('.monthBar button').click();document.querySelector('.journalPage').textContent.includes('<b>') && !document.querySelector('.journalPage b')");
  await check('search across months',`window.findDiary=q=>{const s=desk.querySelector('input');s.value=q;s.oninput()};findDiary('雪');desk.querySelector('article small').textContent`,'第 1 篇　/　共 3 篇');
  await check('search next match',"desk.querySelectorAll('.readingNav button')[1].click();desk.querySelector('.journalPage').textContent",'第一场雪');
  await check('no match cannot edit',"findDiary('xyz123');desk.querySelector('.readingNav button:last-child').disabled");
  await check('date search',"findDiary('2026-12-10');desk.querySelector('.journalPage').textContent",'旧书里夹着枫叶。');
  await view(390,844);
  await check('reading mobile width','desk.scrollWidth<=desk.clientWidth');
  await shot('mobilebook');
  await view();
  await check('edit selected date',"desk.querySelector('.readingNav button:last-child').click();desk.querySelector('input').value",'2026-12-10');
  await check('cancel discard keeps draft',`window.confirm=()=>false;desk.querySelector('textarea').value='草稿';desk.firstChild.click();desk.open`);
  await check('save edited day',`desk.querySelectorAll('button')[1].click();readSaves()[0].journal['2026-12-10']`,'草稿');
  await wait(140);
  await check('resume on selected day',"readDiary();desk.querySelector('.journalPage').textContent",'草稿');
  await run("desk.close()");await wait(100);
  await run("window.savedDate=Date;window.Date=class extends savedDate{getHours(){return 22;}}");
  await shot('night');
  await run('toggleView();kid.z=.30;kid.x=-6.65;kid.face=Math.PI');
  await shot('lamp');
  await run('toggleView();kid.x=0;kid.z=2');
  await run("window.Date=class extends savedDate{getHours(){return 10;}}");
  await shot('morning');
  await run("window.Date=savedDate");
}
async function albumChecks() {
  await run(`showMenu();world=null;
    window.synthetic=async color=>{
      const c=document.createElement('canvas');c.width=48;c.height=32;
      const ctx=c.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,48,32);
      return new Promise(ok=>c.toBlob(ok,'image/jpeg'));
    };
    window.makeDoor=async color=>{
      const pic=await synthetic(color);
      return {name:'Lake',wall:{'sky.jpg':1000},typed:{'sky.jpg':'clouds'},story:'test',
        photos:[{name:'sky.jpg',taken:1000,caption:'text',blob:pic,thumb:pic}]};
    };
    window.restoreDialogs=[];
    window.confirm=message=>{restoreDialogs.push(message);return true};
    (async()=>{
      await commitAlbums([await makeDoor('#3a70a2')]);
      writeSaves([{...good,room:{...good.room,album:'Lake',scene:''}}]);
      window.lake=packHouse();
      await commitAlbums([await makeDoor('#d45335')]);
      writeSaves([]);
    })()`);
  await check('changed album prompts and preserves original',`backupAction(lake).then(()=>[albums.map(a=>a.name),restoreDialogs.length,readSaves()[0].room.album])`,[['Lake','Lake (2)'],2,'Lake (2)']);
  await check('repeat renamed album no third copy',`restoreDialogs=[];backupAction(lake).then(()=>[albums.length,restoreDialogs.length])`,[2,0]);
  await check('captions and stars round trip',`[wallPhotos().length,captionOf(albums[1],albums[1].photos[0]),albums[1].story]`,[2,'clouds','test']);
  await check('changed image same time loses star',`(async()=>{const a=await makeDoor('#068327');return [await carryStars([a],false),onWall(a,a.photos[0])]})()`,[1,false]);
  await check('identical image retains star',`(async()=>{const a=await makeDoor('#d45335');return [await carryStars([a],false),onWall(a,a.photos[0])]})()`,[0,true]);
  await check('album conflict skip',`(async()=>{await commitAlbums([albums[0]]);writeSaves([]);window.confirm=m=>!m.startsWith('相册');await backupAction(lake);return [albums.length,readSaves()[0].room.album]})()`,[1,'Lake']);
  await check('truncated archive rejected',`(async()=>{const old=localStorage.getItem(SAVE_KEY);await backupAction(lake.slice(0,lake.size-3));return [menuNote.textContent.includes('失败'),localStorage.getItem(SAVE_KEY)===old,albums.length]})()`,[true,true,1]);
  await check('no writes if save changes during prompt',`(async()=>{
    window.confirm=m=>{if(m.startsWith('相册')) writeSaves([{...good,shirt:'#abcdef'}]);return true};
    await backupAction(lake);
    return [readSaves()[0].shirt,albums.length,menuNote.textContent.includes('别处')];
  })()`,['#abcdef',1,true]);
  await check('door cap counts additions only',`(async()=>{
    const source=albums[0]; const full=Array.from({length:20},(_,i)=>({...source,name:i?'Door'+i:'Lake'}));
    await commitAlbums(full);const file=packHouse();window.confirm=()=>true;
    await backupAction(file);return [albums.length,menuNote.textContent.includes('已经')];
  })()`,[20,true]);
  await check('21st door blocks safely',`backupAction(lake).then(()=>[albums.length,menuNote.textContent.includes('20')])`,[20,true]);
  await send('Page.reload',{ignoreCache:true});await wait(1500);
  await check('album persistence after reload','albums.length===20 && wallPhotos().length===20');
}
async function musicDetails() {
  await run("workstation();window.controls=document.querySelectorAll('.studioBar button');");
  await check('new take can be replaced without affecting saves',`world.journal!=null && !('recording' in world)`);
  await check('missed keyup retrigger',`window.hit=(code,kind='keydown',key=code)=>window.dispatchEvent(new KeyboardEvent(kind,{code,key}));
    hit('KeyA');window.firstVoice=heldNotes.get(0);hit('KeyA');heldNotes.get(0)!==firstVoice`);
  await check('modifier key releases keyboard',`hit('MetaLeft','keydown','Meta');heldNotes.size`,0);
  await run(`window.pkey=desk.querySelector('.keyboard button');window.buttonRect=pkey.getBoundingClientRect()`);
  const pos=await run('({x:buttonRect.x+10,y:buttonRect.bottom-12})');
  await send('Input.dispatchMouseEvent',{...pos,type:'mousePressed',button:'left',clickCount:1});
  await check('modifier leaves pointer down',`hit('KeyA');hit('MetaLeft','keydown','Meta');heldNotes.size`,1);
  await send('Input.dispatchMouseEvent',{...pos,type:'mouseReleased',button:'left',clickCount:1});
  await check('pointer up damps shared voice','heldNotes.size',0);
  await send('Input.dispatchMouseEvent',{...pos,type:'mousePressed',button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{...pos,x:pos.x+82,type:'mouseMoved',button:'left',buttons:1});
  await check('glissando moves to second white key',"[...heldNotes.keys()]",[2]);
  await send('Input.dispatchMouseEvent',{...pos,type:'mouseReleased',button:'left',clickCount:1});
  await check('glissando releases key','heldNotes.size',0);
  await check('guide ignores wrong notes',`controls[1].click();hit('KeyK');hit('KeyK','keyup');desk.querySelector('.hint small').textContent`,'A');
  await check('all 24 notes reveal duet',`for(const c of 'ADGJHG SFHKJG DGHFDS ADGFSA'.replaceAll(' ','')){
    hit('Key'+c);hit('Key'+c,'keyup');
  };!controls[5].hidden`);
  await shot('reward');
  await run(`window.nativeResume=synth.resume.bind(synth);
    window.started=0;window.baseStart=AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start=function(...args){started++;window.playedBuffer=this.buffer;return baseStart.apply(this,args)};
    synth.resume=()=>new Promise(ok=>window.wake=ok);controls[5].click();controls[5].click();wake();synth.resume=nativeResume`);
  await wait(250);
  await check('cancel while audio waking','started===0 && pianoStudio.lit.size===0');
  await run(`controls[5].click()`);await wait(700);
  await check('duet plays in one scheduled buffer','started===1 && playedBuffer.duration>22');
  await run('controls[5].click();window.confirm=()=>true;controls[2].click()');
  for(let i=0;i<4;i++){await tap('KeyA');await wait(70);}
  await run('controls[2].click();controls[3].click()');await wait(90);
  await check('repeated notes preserve four onsets through UI stall',`
    (()=>{const before=synth.currentTime;const t=performance.now();
    while(performance.now()-t<530) {}
    const samples=playedBuffer.getChannelData(0);
    let above=false,count=0;
    for(let i=0;i<samples.length;i+=441) {
      let peak=0;for(let j=i;j<Math.min(i+441,samples.length);j++)peak=Math.max(peak,Math.abs(samples[j]));
      if(peak>.115&&!above){count++;above=true;}
      if(peak<.075)above=false;
    }
    return [started,count,synth.currentTime-before>.3]})()`,[2,4,true]);
  await check('no volume jump after 1.4s hold',`(async()=>{
    const ctx=new OfflineAudioContext(1,88200,44100);
    pianoStudio.strike(ctx,0,0).gain.setTargetAtTime(0,1.4,.055);
    const data=(await ctx.startRendering()).getChannelData(0);
    const peak=t=>Math.max(...data.slice(Math.round(44100*t),Math.round(44100*(t+.02))).map(Math.abs));
    return peak(1.4)<=peak(1.38)*1.02 && peak(1.53)<peak(1.38)*.1
  })()`);
  await run("desk.close()");await wait(180);
  await check('other world has no take or reward',`
    window.originalWorld=world;world={...world,id:'different'};workstation();
    [desk.querySelectorAll('.studioBar button')[3].disabled,desk.querySelectorAll('.studioBar button')[5].hidden]`,[true,true]);
  await run('desk.close();world=originalWorld');await wait(120);
  await run('toggleView();kid.z=.38;kid.x=-.40;kid.face=Math.PI');
  await shot('visitor');
  await run('kid.z=-.42;kid.x=-2.2;kid.face=Math.PI-.19');
  await shot('perch');
  await run('toggleView()');
  const wav=await run(`(async()=>{const blob=await pianoStudio.renderDuet();
      return new Promise(ok=>{const reader=new FileReader();reader.onload=()=>ok(reader.result.split(',')[1]);reader.readAsDataURL(blob);});
    })()`);
  await writeFile(join(output,'morning.wav'),Buffer.from(wav,'base64'));
}
try {
  await setup();
  if(process.argv.includes('--mobile-editor') || process.argv.includes('--draft')) {
    await run("enterWorld({name:'测试',id:'mobile-editor',created:1,played:1,games:{}})");
    await run("travel('编程室')");
    await run('plotter.open()');
    const test=process.argv.includes('--draft')
      ? (await import('./draft-check.mjs')).draftCheck
      : (await import('./mobile-check.mjs')).mobileCheck;
    await test({run,check,wait,view,shot});
  } else if(process.argv.includes('--proofs')) {
    const {proofs}=await import('./plotter-proofs.mjs');
    await proofs({run,check,wait,send,output,passes});
  } else if(process.argv.includes('--touch')) {
    await run("enterWorld({name:'touch',id:'phone',created:1,played:1,games:{}})");
    const {touchChecks}=await import('./touch-check.mjs');
    await touchChecks({run,check,wait,shot,send,view});
  } else if(process.argv.includes('--extended')) {
    const {extended}=await import('./round3-check.mjs');
    await extended({run,check,wait,view,shot,key,tap,send,output});
  } else {
    await recovery();
    await studio();
    await musicDetails();
    await reading();
    await albumChecks();
  }
  assert.deepEqual(errors,[]);
  console.log(passes.length+' checks passed');
} finally {
  await writeFile(join(output,'results.json'),JSON.stringify({passes,errors},null,2));
  socket?.close();chrome.kill();
  if(chrome.exitCode===null && !chrome.signalCode) await Promise.race([new Promise(r=>chrome.once('exit',r)),wait(2500)]);
  await rm(profile,{recursive:true,force:true,maxRetries:3});
}
