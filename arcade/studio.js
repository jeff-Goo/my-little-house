'use strict';
// A take contains only piano note numbers, start times and durations, in seconds.
// It never records the microphone, album audio or the player's other keystrokes.
const pianoStudio = (() => {
  const takes = new Map();
  const lit = new Set();
  const learned = new Set();
  const rendered = new WeakMap();
  const limit = 60;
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

  // The guided melody is always playable with the 13 visible keys. The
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

  // Keys of the piano panel that is open right now (null when closed).
  let mounted=null;

  function mount(board,keys) {
    const id=world.id;
    mounted={keys};
    const panel=element('div','',desk);
    panel.className='studio';
    desk.insertBefore(panel,board);
    const bar=element('div','',panel);
    bar.className='studioBar';
    const control=(label,fn)=>element('button',label,bar,fn);
    const example=control('试听',()=>play(demo,example));
    const guide=control('跟弹',()=>{const exit=step>=0;stop();if(!exit){step=0;hint();}});
    const record=control('● 录制',recordTake);
    const replay=control('回放',()=>play(takes.get(id),replay));
    const save=control('导出 WAV',saveTake);
    const reward=control('双手版',()=>play(duet,reward));
    reward.hidden=!learned.has(id);
    const line=element('div','',panel);
    line.className='studioLine';
    line.setAttribute('role','status');
    const strip=element('div','',panel);
    strip.className='scoreStrip';
    const markers=demo.map(({n})=>{
      const mark=element('span',pianoLetters[n],strip);
      mark.style.setProperty('--pitch',n);
      return mark;
    });
    let step=-1, recording=null, active=null, tick=0, timer=0, busy=false;
    const pending=new Map();
    let generation=0, frameId=0, silence=null;
    function refresh() {
      record.textContent=recording?'■ 停止':'● 录制';
      record.classList.toggle('recording',!!recording);
      example.textContent=active===example?'停止':'试听';
      replay.textContent=active===replay?'停止':'回放';
      guide.textContent=step<0?'跟弹':'退出';
      reward.textContent=active===reward?'停止':'双手版';
      replay.disabled=save.disabled=!takes.has(id)||!!recording||busy;
      example.disabled=guide.disabled=reward.disabled=!!recording||busy;
      record.disabled=busy;
      markers.forEach((m,i)=>{
        m.classList.toggle('passed',i<step);
        m.classList.toggle('now',i===step);
      });
      keys.forEach((b,i)=>b.classList.toggle('hint',step>=0 && demo[step]?.n===i));
    }
    function ready() {
      line.textContent=takes.has(id)?'录音留在本页，刷新前请导出 WAV。':'《窗边的晨光》 · 试听后，跟着亮起的琴键弹。';
      refresh();
    }
    function hint() {
      if(step===demo.length) {
        step=-1;
        learned.add(id);
        reward.hidden=false;
        line.textContent='双手版已解锁！看看钢琴上多了谁。';
      } else {
        line.textContent='《窗边的晨光》  '+(step+1)+' / '+demo.length+'　下一键 '+pianoLetters[demo[step].n];
      }
      refresh();
    }
    function stop() {
      clearTimeout(timer);
      clearInterval(tick);
      generation++;
      cancelAnimationFrame(frameId);
      silence?.();
      silence=null;
      for(const n of lit) keys[n].classList.remove('sounding');
      lit.clear();
      active=null;
      step=-1;
      if(recording) {
        for(const n of pending.keys()) up(n);
        if(recording.notes.length) {
          const offset=recording.notes[0].start;
          for(const a of recording.notes) a.start-=offset;
          takes.set(id,recording.notes);
        }
        recording=null;
      }
      ready();
    }
    // Render the same score used for export once. Browser audio keeps its own
    // clock even if drawing a frame or opening another window stalls the UI.
    async function play(notes,source) {
      const already=active===source;
      stop();
      if(already||!notes?.length) return;
      const token=++generation;
      active=source;
      line.textContent='正在准备琴声…';
      refresh();
      try {
        synth ||= new AudioContext();
        await synth.resume();
        if(token!==generation) return;
        const buffer=await scoreBuffer(notes);
        if(token!==generation || !desk.open) return;
        const player=synth.createBufferSource(), level=synth.createGain();
        player.buffer=buffer;
        player.connect(level).connect(synth.destination);
        const start=synth.currentTime+.03;
        player.onended=()=>{
          player.disconnect();
          level.disconnect();
          if(token===generation) stop();
        };
        player.start(start);
        silence=()=>{
          level.gain.setTargetAtTime(0,synth.currentTime,.012);
          player.stop(synth.currentTime+.07);
        };
        line.textContent=source===example?'《窗边的晨光》 · 试听中':
          source===reward?'《窗边的晨光》 · 双手版':'正在回放你的演奏';
        let index=0;
        const ends=new Map();
        function frame() {
          if(token!==generation) return;
          const elapsed=synth.currentTime-start;
          while(index<notes.length && notes[index].start<=elapsed) {
            const a=notes[index++];
            // The score strip tracks the lead, not the accompaniment.
            if(source===reward && a.velocity<.5) continue;
            const key=source===reward?a.n-12:a.n;
            ends.set(key,Math.max(ends.get(key)||0,a.start+a.duration));
          }
          for(const [n,end] of ends) {
            const on=elapsed<end;
            keys[n].classList.toggle('sounding',on);
            if(on) lit.add(n);
            else {lit.delete(n);ends.delete(n);}
          }
          if(source===example||source===reward) {
            const position=elapsed%(beat*.34);
            markers.forEach((m,i)=>m.classList.toggle('now',position>=demo[i].start &&
              position<(demo[i+1]?.start??beat*.34) && elapsed<(source===reward?2:1)*beat*.34));
          }
          frameId=requestAnimationFrame(frame);
        }
        frame();
      } catch {
        if(token===generation) {
          stop();
          line.textContent='播放未成功，请检查浏览器声音权限。';
        }
      }
    }
    function recordTake() {
      if(recording) return stop();
      if(takes.has(id) && !confirm('录下新曲会替换本页上一段录音。继续吗？')) return;
      stop();
      recording={start:performance.now(),notes:[]};
      const count=()=>{line.textContent='录制琴键中　'+Math.floor((performance.now()-recording.start)/1000)+' / 60 秒 · 不使用麦克风';};
      count();
      tick=setInterval(count,500);
      timer=setTimeout(stop,limit*1000);
      refresh();
    }
    function down(n) {
      if (typeof window !== 'undefined') window.houseNet?.sendPianoNote?.(n, 0.9);
      if(step>=0 && demo[step].n===n) {step++;hint();}
      if(!recording) return;
      const start=(performance.now()-recording.start)/1000;
      if(start>=limit || recording.notes.length>=1000) return stop();
      const a={n,start,duration:.04};
      pending.set(n,a);
      recording.notes.push(a);
    }
    function up(n) {
      const a=pending.get(n);
      if(!a) return;
      a.duration=Math.max(.04,Math.min(limit,(performance.now()-recording.start)/1000)-a.start);
      pending.delete(n);
    }
    async function saveTake() {
      stop();
      busy=true;
      refresh();
      line.textContent='正在生成 WAV…';
      try {
        const audio=await render(takes.get(id));
        if(!panel.isConnected || !desk.open) return;
        const link=element('a','下载我的演奏.wav',line);
        link.href=localURL(audio);
        link.download='Piano-'+Date.now()+'.wav';
        line.firstChild.textContent='已生成　';
        link.click();
      } catch {
        line.textContent='未能生成 WAV，录音仍在本页。';
      } finally {busy=false;refresh();}
    }
    ready();
    return {down,up,stop};
  }
  // A friend's note from the relay: sound it (only if audio is already allowed),
  // light the key in their shirt colour, and let Tuanzi bob along.
  const friendGlow=new Map();
  function playRemoteNote(n,shirt,name,velocity=.9) {
    if(!Number.isInteger(n) || n<0 || n>12) return false;
    const color=/^#[0-9a-f]{6}$/i.test(shirt)?shirt:'#ffd23f';
    const vel=Number.isFinite(velocity)?Math.max(.1,Math.min(1,velocity)):.9;
    let sounded=false;
    try {
      if(typeof synth!=='undefined' && typeof AudioContext==='function') {
        const sound=()=>{
          if(synth.state!=='running') return;
          const damper=strike(synth,n,synth.currentTime,vel);
          damper.gain.setTargetAtTime(0,synth.currentTime+.32,.055);
        };
        if(synth && synth.state==='running') {sound();sounded=true;}
        else if(synth && synth.state==='suspended') synth.resume().then(sound,()=>{});
      }
    } catch {}
    const ownLit=friendGlow.has(n) || !lit.has(n);
    const key=mounted?.keys?.[n];
    if(typeof setTimeout==='function') {
      if(ownLit) lit.add(n);
      if(key && key.isConnected) {
        key.style.boxShadow='0 0 16px 5px '+color;
        key.style.outline='3px solid '+color;
        key.dataset.friend=String(name||'').slice(0,24);
      }
      if(typeof clearTimeout==='function') clearTimeout(friendGlow.get(n));
      friendGlow.set(n,setTimeout(()=>{
        friendGlow.delete(n);
        if(ownLit) lit.delete(n);
        if(key) {key.style.boxShadow='';key.style.outline='';delete key.dataset.friend;}
      },260));
    }
    if(typeof companion!=='undefined') companion?.onNote?.(n);
    return sounded;
  }
  return {mount,strike,lit,playRemoteNote,learnedHere:id=>learned.has(id),renderDuet:()=>render(duet)};
})();
