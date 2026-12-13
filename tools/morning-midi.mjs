// Rebuild the two-track MIDI gift from the exact notes used by the offline piano.
// Node only, no dependencies. The sandboxed source is the local studio module.
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
const source=await readFile(new URL('../arcade/studio.js',import.meta.url),'utf8');
const marker='  return {mount,strike,lit,';
assert.ok(source.includes(marker));
const notes=runInNewContext(source.slice(0,source.indexOf(marker))+'  return duet;})();pianoStudio;',{}, {timeout:1000});
const ticks=480;
const us=680000; // each half-beat lasts 340 ms
const tick=t=>Math.round(t*ticks*1e6/us);
const long=n=>[n>>>24,n>>>16&255,n>>>8&255,n&255];
const word=n=>[n>>>8&255,n&255];
function vlq(value) {
  const result=[value&127];
  while((value>>>=7)) result.unshift((value&127)|128);
  return result;
}
function track(channel,name,notes) {
  const events=[];
  for(const a of notes) {
    const pitch=a.n+60;
    const velocity=Math.round(127*Math.sqrt(a.velocity));
    assert(pitch>=0&&pitch<128&&velocity>0&&velocity<128);
    events.push({t:tick(a.start),bytes:[0x90+channel,pitch,velocity]},
                {t:tick(a.start+a.duration),bytes:[0x80+channel,pitch,0]});
  }
  events.sort((a,b)=>a.t-b.t||a.bytes[0]-b.bytes[0]);
  const data=[0,255,3,name.length,...Buffer.from(name)];
  if(channel===0) data.push(0,255,81,3,...long(us).slice(1),0,255,88,4,4,2,24,8);
  data.push(0,192+channel,0);
  let t=0;
  for(const e of events) {
    data.push(...vlq(e.t-t),...e.bytes);
    t=e.t;
  }
  data.push(...vlq(tick(24.5)-t),255,47,0);
  return [...Buffer.from('MTrk'),...long(data.length),...data];
}
const right=notes.filter(x=>x.velocity>=.5), left=notes.filter(x=>x.velocity<.5);
assert.equal(right.length,48);
assert.equal(left.length,50);
const file=Buffer.from([...Buffer.from('MThd'),...long(6),...word(1),...word(2),...word(ticks),
  ...track(0,'Morning - melody',right),...track(1,'Morning - left hand',left)]);
const out=new URL('../output/audio/',import.meta.url);
await mkdir(out,{recursive:true});
await writeFile(new URL('morning-at-the-window.mid',out),file);
console.log('MIDI format 1 | '+right.length+' melody and '+left.length+' accompaniment notes');
