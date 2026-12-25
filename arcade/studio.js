'use strict';
// A take contains only piano note numbers, start times and durations, in seconds.
// It never records the microphone, album audio or the player's other keystrokes.
const pianoStudio = (() => {
  const takes = new Map();
  const lit = new Set();
  const learned = new Set();
  const rendered = new WeakMap();
  const limit = 60;
  // Three octaves, C3..C6. The accompaniment in `duet` may go lower; it has no keys.
  const playable=n=>Number.isInteger(n) && n>=-12 && n<=24;
  const melody = [
    [0,1],[4,1],[7,1],[11,2],[9,1],[7,2],
    [2,1],[5,1],[9,1],[12,2],[11,1],[7,2],
    [4,1],[7,1],[9,2],[5,1],[4,1],[2,2],
    [0,1],[4,1],[7,1],[5,1],[2,1],[0,3]
  ];
  let beat = 0;
  const demo = melody.map(([n,beats])=>{
    const note = {n,start:beat*.34,duration:beats*.30};
    beat += beats;
    return note;
  });

  // The guided melody is always playable on the middle octave. The
  // reward adds a quiet left hand and an upper octave on the second pass.
  const duet=[];
  for(const [pass,bass] of [[0,[-12,-15,-22,-17,-15,-22,-19,-12]],[1,[-12,-20,-22,-17,-15,-22,-19,-12]]]) {
    const start=pass*beat*.34;
    for(const a of demo) duet.push({...a,start:start+a.start,n:a.n+12,velocity:pass ? .74 : .67});
    for(let i=0;i<bass.length;i++) {
      const t=start+i*4*.34;
      const root=bass[i];
      const last=pass===1 && i===7;
      const third=[4,3,3,4,3,3,4,4][i];
      const pattern=last?[0,7,12,16,19,24]:[0,7,12,12+third];
      pattern.forEach((v,j)=>{
        if(pass===0 && j%2) return;
        duet.push({n:root+v,start:t+j*(last ? .26 : .34),duration:last?2.3:1.02,velocity:j===0 ? .37 : .25});
      });
    }
  }
  duet.sort((a,b)=>a.start-b.start);

  // Songs for the piano stage. A part is [semitones above C4, beats]; `null` is a rest.
  function line(part,beatLength,velocity) {
    const out=[];
    let at=0;
    for(const [n,beats] of part) {
      if(n!==null) out.push({n,start:at*beatLength,duration:beats*beatLength*.92,...(velocity && {velocity})});
      at+=beats;
    }
    return out;
  }
  // `notes` is the melody to follow; `backing` only sounds when the song is played for you.
  function song(id,title,beatLength,part,backing=[]) {
    const notes=line(part,beatLength);
    const all=[...notes,...line(backing,beatLength,.32)].sort((a,b)=>a.start-b.start);
    return Object.freeze({id,title,notes,all});
  }
  const quarters=list=>list.map(n=>[n,1]);
  const SONGS=Object.freeze([
    Object.freeze({id:'window',title:'窗边的晨光',notes:demo,all:demo}),
    // Beethoven, "Ode to Joy".
    song('ode','欢乐颂',.42,[
      ...quarters([4,4,5,7,7,5,4,2,0,0,2,4]),[4,1.5],[2,.5],[2,2],
      ...quarters([4,4,5,7,7,5,4,2,0,0,2,4]),[2,1.5],[0,.5],[0,2],
    ]),
    // Chinese folk song "Jasmine Flower".
    song('jasmine','茉莉花',.52,(()=>{
      const open=[[4,1],[4,.5],[7,.5],[9,.5],[12,.5],[12,.5],[9,.5],[7,1],[7,.5],[9,.5],[7,2]];
      return [...open,...open,
        [7,1],[7,1],[7,1],[4,.5],[7,.5],[9,1],[9,1],[7,2],
        [4,1],[2,.5],[4,.5],[7,1],[4,.5],[2,.5],[0,1],[0,.5],[2,.5],[0,2],
        [4,.5],[2,.5],[0,.5],[4,.5],[2,1.5],[4,.5],[7,1],[9,.5],[12,.5],[7,2],
        [2,1],[4,.5],[7,.5],[2,.5],[4,.5],[0,.5],[-3,.5],[-5,2],[-3,1],[0,1],[2,1.5],[4,.5],[0,.5],[2,.5],[0,.5],[-3,.5],[-5,4]];
    })()),
    // Pachelbel's Canon in D, simplified and moved to C.
    song('canon','卡农',.44,[
      ...[16,14,12,11,9,7,9,11].map(n=>[n,2]),
      ...[12,11,9,7,5,4,5,2].map(n=>[n,2]),
      ...quarters([0,4,7,5,4,0,4,2,0,-3,0,7,5,9,7,5]),
      ...quarters([4,0,2,11,12,16,19,7,9,5,7,4,0,12]),[12,1],[11,1],[12,4],
    ],[0,1,2].flatMap(()=>[0,-5,-3,-8,-7,-12,-7,-5].map(n=>[n,2]))),
  ]);

  // One instrument for live notes, the demo, replay and offline WAV export.
  function strike(ctx,n,t=ctx.currentTime,velocity=1) {
    const damper=ctx.createGain();
    damper.connect(ctx.destination);
    // Short, brighter overtones disappear before the fundamental.
    for(const [ratio,peak,decay] of [[1,.116,2.7],[2,.043,1.3],[3.002,.022,.73],[4.006,.009,.38]]) {
      const o=ctx.createOscillator(), envelope=ctx.createGain();
      o.frequency.value=261.625565*2**(n/12)*ratio;
      envelope.gain.setValueAtTime(0,t);
      envelope.gain.linearRampToValueAtTime(peak*velocity,t+.007);
      envelope.gain.exponentialRampToValueAtTime(.00001,t+decay);
      o.connect(envelope).connect(damper);
      o.start(t);
      o.stop(t+decay+.02);
    }
    return damper;
  }

  async function scoreBuffer(notes) {
    if(rendered.has(notes)) return rendered.get(notes);
    const rate=44100;
    const end=Math.max(...notes.map(a=>a.start+a.duration))+.5;
    const ctx=new OfflineAudioContext(1,Math.ceil(rate*end),rate);
    for(const a of notes) {
      strike(ctx,a.n,a.start,a.velocity).gain.setTargetAtTime(0,a.start+a.duration,.055);
    }
    const buffer=await ctx.startRendering();
    rendered.set(notes,buffer);
    return buffer;
  }
  async function render(notes) {
    const buffer=await scoreBuffer(notes);
    const rate=buffer.sampleRate;
    const samples=buffer.getChannelData(0);
    const bytes=new ArrayBuffer(44+samples.length*2), data=new DataView(bytes);
    const text=(at,s)=>[...s].forEach((ch,i)=>data.setUint8(at+i,ch.charCodeAt(0)));
    const u32=(i,x)=>data.setUint32(i,x,true);
    const u16=(i,x)=>data.setUint16(i,x,true);
    text(0,'RIFF'); u32(4,bytes.byteLength-8); text(8,'WAVEfmt ');
    u32(16,16); u16(20,1); u16(22,1); u32(24,rate);
    u32(28,rate*2); u16(32,2); u16(34,16);
    text(36,'data'); u32(40,samples.length*2);
    let peak=.25;
    for(const x of samples) peak=Math.max(peak,Math.abs(x));
    for(let i=0;i<samples.length;i++) data.setInt16(44+i*2,Math.round(samples[i]*30000/peak),true);
    return new Blob([bytes],{type:'audio/wav'});
  }

  /* The instrument's memory without any markup: which song, guided play, listening, recording and
     export. `isAlive` says whether the piano is still being played; `onChange` follows every change.
     State: { song, mode: free | guide | listen | replay | duet, step, recording, line }. */
  function session({isAlive=()=>true,onChange=()=>{}}={}) {
    const id=(typeof world!=='undefined' && world?.id)||'default';
    let chosen=SONGS[0], mode='free', step=-1, recording=null, busy=false, message='';
    let tick=0, timer=0, generation=0, frameId=0, silence=null, started=0;
    const pending=new Map();
    const idle=()=>takes.has(id)?'录音留在本页，刷新前请导出 WAV。':'《'+chosen.title+'》 · 试听后，跟着亮起的琴键弹。';
    const say=text=>{message=text;onChange();};
    const clock=()=>(typeof performance!=='undefined'?performance.now():Date.now());
    function hint() {
      if(step===chosen.notes.length) {
        step=-1;
        mode='free';
        if(chosen.id==='window') {
          learned.add(id);
          say('双手版已解锁！看看钢琴上多了谁。');
        } else say('《'+chosen.title+'》弹完了，真好听。');
      } else say('《'+chosen.title+'》  '+(step+1)+' / '+chosen.notes.length);
    }
    function stop() {
      clearTimeout(timer);
      clearInterval(tick);
      generation++;
      if(frameId) cancelAnimationFrame(frameId);
      frameId=0;
      silence?.();
      silence=null;
      lit.clear();
      mode='free';
      step=-1;
      if(recording) {
        for(const n of [...pending.keys()]) up(n);
        if(recording.notes.length) {
          const offset=recording.notes[0].start;
          for(const a of recording.notes) a.start-=offset;
          takes.set(id,recording.notes);
        }
        recording=null;
      }
      say(idle());
    }
    // Render the same score used for export once. Browser audio keeps its own
    // clock even if drawing a frame or opening another window stalls the UI.
    async function play(notes,kind,label) {
      const already=mode===kind;
      stop();
      if(already||!notes?.length||busy) return;
      const token=++generation;
      mode=kind;
      started=null;
      say('正在准备琴声…');
      try {
        synth ||= new AudioContext();
        await synth.resume();
        if(token!==generation) return;
        const buffer=await scoreBuffer(notes);
        if(token!==generation || !isAlive()) return;
        const player=synth.createBufferSource(), level=synth.createGain();
        player.buffer=buffer;
        player.connect(level).connect(synth.destination);
        started=synth.currentTime+.03;
        player.onended=()=>{
          player.disconnect();
          level.disconnect();
          if(token===generation) stop();
        };
        player.start(started);
        silence=()=>{
          level.gain.setTargetAtTime(0,synth.currentTime,.012);
          player.stop(synth.currentTime+.07);
        };
        say(label);
        let index=0;
        const ends=new Map();
        const frame=()=>{
          if(token!==generation) return;
          if(!isAlive()) return stop();
          const elapsed=synth.currentTime-started;
          let changed=false;
          while(index<notes.length && notes[index].start<=elapsed) {
            const a=notes[index++];
            // The keys follow the lead of the two-handed version, not its accompaniment.
            if(kind==='duet' && a.velocity<.5) continue;
            const key=kind==='duet'?a.n-12:a.n;
            if(!playable(key)) continue;
            ends.set(key,Math.max(ends.get(key)||0,a.start+a.duration));
          }
          for(const [n,end] of ends) {
            const on=elapsed<end;
            if(on!==lit.has(n)) changed=true;
            if(on) lit.add(n);
            else {lit.delete(n);ends.delete(n);}
          }
          if(changed) onChange();
          frameId=requestAnimationFrame(frame);
        };
        frame();
      } catch {
        if(token===generation) {
          stop();
          say('播放未成功，请检查浏览器声音权限。');
        }
      }
    }
    function record() {
      if(busy) return;
      if(recording) return stop();
      if(takes.has(id) && !confirm('录下新曲会替换本页上一段录音。继续吗？')) return;
      stop();
      recording={start:clock(),notes:[]};
      const count=()=>say('录制琴键中　'+Math.floor((clock()-recording.start)/1000)+' / 60 秒 · 不使用麦克风');
      tick=setInterval(count,500);
      timer=setTimeout(stop,limit*1000);
      count();
    }
    function down(n) {
      if(!playable(n)) return;
      if (typeof window !== 'undefined') window.houseNet?.sendPianoNote?.(n, 0.9);
      if(step>=0 && chosen.notes[step].n===n) {step++;hint();}
      if(!recording) return;
      const start=(clock()-recording.start)/1000;
      if(start>=limit || recording.notes.length>=1000) return stop();
      const a={n,start,duration:.04};
      pending.set(n,a);
      recording.notes.push(a);
    }
    function up(n) {
      const a=pending.get(n);
      if(!a) return;
      a.duration=Math.max(.04,Math.min(limit,(clock()-recording.start)/1000)-a.start);
      pending.delete(n);
    }
    // The last take as a WAV blob, or null.
    async function exportWav() {
      stop();
      if(!takes.has(id)) return null;
      busy=true;
      say('正在生成 WAV…');
      try {
        const audio=await render(takes.get(id));
        busy=false;
        if(!isAlive()) return null;
        say('已生成 WAV。');
        return audio;
      } catch {
        busy=false;
        say('未能生成 WAV，录音仍在本页。');
        return null;
      }
    }
    message=idle();
    return Object.freeze({
      state:()=>({song:chosen,mode,step,recording:!!recording,line:message,busy,hasTake:takes.has(id),learned:learned.has(id),
        next:step>=0?chosen.notes[step].n:null}),
      // Seconds into what is playing or being recorded.
      elapsed:()=>recording?(clock()-recording.start)/1000
        :(mode==='listen'||mode==='replay'||mode==='duet') && started!==null && synth?Math.max(0,synth.currentTime-started):0,
      score:()=>mode==='replay'?takes.get(id)||[]:chosen.notes,
      select(songId) {
        const next=SONGS.find(x=>x.id===songId);
        if(!next) return;
        stop();
        chosen=next;
        say(idle());
      },
      listen:()=>play(chosen.all,'listen','《'+chosen.title+'》 · 试听中'),
      replay:()=>play(takes.get(id),'replay','正在回放你的演奏'),
      duet:()=>learned.has(id)?play(duet,'duet','《窗边的晨光》 · 双手版'):undefined,
      guide() {
        const leaving=step>=0;
        stop();
        if(!leaving) {mode='guide';step=0;hint();}
      },
      record, down, up, stop, exportWav,
    });
  }
  // A friend's note from the relay: sound it (only if audio is already allowed),
  // light the key in their shirt colour, and let Tuanzi bob along.
  const friendGlow=new Map(), friends=new Map();
  // Who is holding down a key from afar: { color, name } or null.
  function friend(n) {
    const f=friends.get(n);
    if(f && Date.now()<f.until) return f;
    friends.delete(n);
    return null;
  }
  function playRemoteNote(n,shirt,name,velocity=.9) {
    if(!playable(n)) return false;
    const color=/^#[0-9a-f]{6}$/i.test(shirt)?shirt:'#ffd23f';
    const vel=Number.isFinite(velocity)?Math.max(.1,Math.min(1,velocity)):.9;
    let sounded=false;
    try {
      const AC = typeof AudioContext === 'function' ? AudioContext : (typeof webkitAudioContext === 'function' ? webkitAudioContext : null);
      if (AC) {
        let ac = (typeof synth !== 'undefined' && synth) ? synth : null;
        if (!ac) {
          ac = new AC();
          try { synth = ac; } catch {}
        }
        const sound = () => {
          if (ac.state !== 'running') return;
          const damper = strike(ac, n, ac.currentTime, vel);
          damper.gain.setTargetAtTime(0, ac.currentTime + .32, .055);
        };
        if (ac.state === 'running') { sound(); sounded = true; }
        else if (ac.state === 'suspended') ac.resume().then(sound, () => {});
      }
    } catch {}
    friends.set(n,{color,name:String(name||'').slice(0,24),until:Date.now()+260});
    if(typeof housePiano!=='undefined') housePiano.pressRemoteKey?.(n);
    if(typeof setTimeout==='function') {
      const ownLit=friendGlow.has(n) || !lit.has(n);
      if(ownLit) lit.add(n);
      if(typeof clearTimeout==='function') clearTimeout(friendGlow.get(n));
      friendGlow.set(n,setTimeout(()=>{
        friendGlow.delete(n);
        if(ownLit) lit.delete(n);
      },260));
    }
    if(typeof companion!=='undefined') companion?.onNote?.(n);
    return sounded;
  }
  return {strike,lit,SONGS,session,friend,playRemoteNote,learnedHere:id=>learned.has(id),renderDuet:()=>render(duet)};
})();
