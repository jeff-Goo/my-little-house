// B3 visual check: real headless Chrome (SwiftShader) shots of the hall.
//   node tools/b3-shots.mjs <outDir> [shotName ...]
// Uses b0-baseline's deterministic page (fixed Date / RNG / rAF), with the local
// hour of each shot set through the fixed Date. Prints __perf draws per shot.
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { injectedSource, FIXED } from './b0-baseline.mjs';

const wait = ms => new Promise(ok => setTimeout(ok, ms));
const deg = d => d * Math.PI / 180;

// name, hour, view, kid spot, camera, extra setup
export const SHOTS = [
  { name: 'day-3p-south', hour: 10.5, fp: false, at: [0, 15] },
  { name: 'day-3p-mid', hour: 12, fp: false, at: [0, 0] },
  { name: 'day-3p-north', hour: 10.5, fp: false, at: [0, -18] },
  { name: 'dusk-3p-mid', hour: 18.4, fp: false, at: [0, 1] },
  { name: 'night-3p-mid', hour: 22, fp: false, at: [0, 1] },
  { name: 'morning-3p-mid', hour: 7.2, fp: false, at: [0, 1] },
  { name: 'day-1p-skylight', hour: 12, fp: true, at: [0, 4], face: Math.PI, pitch: 45 },
  { name: 'dusk-1p-skylight', hour: 18.4, fp: true, at: [0, 4], face: Math.PI, pitch: 45 },
  { name: 'night-1p-skylight', hour: 22, fp: true, at: [0, 4], face: Math.PI, pitch: 45 },
  { name: 'day-1p-north', hour: 11, fp: true, at: [0, 12], face: Math.PI, pitch: 8 },
  { name: 'day-1p-south', hour: 11, fp: true, at: [0, 2], face: 0, pitch: 6 },
  { name: 'day-top', hour: 12, fp: false, at: [0, -1], elevation: 70, arm: 13 },
  { name: 'night-top', hour: 22, fp: false, at: [0, -1], elevation: 70, arm: 13 },
  { name: 'day-3p-low', hour: 11, fp: false, at: [0, 0], elevation: 15, arm: 6 },
  { name: 'day-3p-orbit-north', hour: 11, fp: false, at: [0, 1], yaw: 180, elevation: 35 },
  { name: 'day-3p-orbit-east', hour: 11, fp: false, at: [0, 1], yaw: 90, elevation: 40 },
  { name: 'day-outside-south', hour: 11, fp: false, at: [0, 19], yaw: 180, elevation: 22, arm: 9 },
  { name: 'visited-top', hour: 15, fp: false, at: [0, -1], elevation: 70, arm: 13, visit: true },
  { name: 'base-plaque', hour: 11, fp: false, at: [0, 20.4], elevation: 15, arm: 13 },
];

async function main() {
  const [outDir, ...only] = process.argv.slice(2);
  if (!outDir) { console.error('usage: node tools/b3-shots.mjs <outDir> [shot ...]'); process.exit(2); }
  const out = resolve(outDir);
  await mkdir(out, { recursive: true });
  const list = only.length ? SHOTS.filter(s => only.includes(s.name)) : SHOTS;
  const profile = await mkdtemp(join(tmpdir(), 'house-b3-shots-'));
  const args = ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    '--window-size=1280,850', '--force-device-scale-factor=1', '--hide-scrollbars',
    '--disable-background-networking', '--no-default-browser-check', '--no-first-run',
    '--disable-features=Translate,MediaRouter', '--mute-audio', '--font-render-hinting=none'];
  if (process.env.B0_GPU !== '1') args.push('--use-angle=swiftshader', '--enable-unsafe-swiftshader');
  const chrome = spawn(process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    [...args, 'about:blank'], { stdio: 'ignore' });
  let socket, serial = 0;
  const replies = new Map(), errors = [];
  const send = (method, params = {}) => {
    const id = ++serial;
    return new Promise((ok, no) => {
      const timer = setTimeout(() => no(Error(method + ' timeout')), 60000);
      replies.set(id, msg => { clearTimeout(timer); msg.error ? no(Error(msg.error.message)) : ok(msg.result); });
      socket.send(JSON.stringify({ id, method, params }));
    });
  };
  const run = async expression => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  const report = [];
  try {
    let port;
    for (let i = 0; i < 100 && !port; i++) {
      await wait(100);
      try { port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch {}
    }
    if (!port) throw Error('Chrome failed to start');
    const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    socket = new WebSocket(pages.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((ok, no) => { socket.onopen = ok; socket.onerror = no; });
    socket.onmessage = ({ data }) => {
      const msg = JSON.parse(data);
      if (msg.id) { replies.get(msg.id)?.(msg); replies.delete(msg.id); }
      if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push('console.error ' + JSON.stringify(msg.params.args.map(a => a.value ?? a.description)));
      if (msg.method === 'Page.javascriptDialogOpening') {
        errors.push(`dialog ${msg.params.type}: ${msg.params.message}`);
        send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
      }
    };
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setTimezoneOverride', { timezoneId: FIXED.timezone });
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 850, deviceScaleFactor: 1, mobile: false });
    let loadedHour = null;
    for (const shot of list) {
      if (shot.hour !== loadedHour) {
        // A fresh page per hour: the fixed Date carries the hour.
        const h = Math.floor(shot.hour), m = Math.round((shot.hour - h) * 60);
        const source = injectedSource({ ...FIXED, local: [2026, 11, 13, h, m, 0] });
        const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source });
        await send('Page.navigate', { url: new URL('../arcade/index.html', import.meta.url).href });
        let ready = false;
        for (let i = 0; i < 150 && !ready; i++) {
          await wait(100);
          ready = await run("typeof enterWorld==='function' && typeof scene!=='undefined' && ensureGalleryArranged().then(()=>galleryLoaded)").catch(() => false);
        }
        if (!ready) throw Error('house did not load');
        await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
        await run(`(async()=>{ await enterWorld({id:'b3-shots',name:'光庭',created:Date.now(),played:Date.now(),room:null,games:{}},true); return true; })()`);
        loadedHour = shot.hour;
      }
      const view = shot.fp ? 'true' : 'false';
      await run(`(async()=>{
        if(document.getElementById('desk').open) desk.close();
        if(firstPerson!==${view}) toggleView();
        await travel('大厅');
        resetDoors();
        Object.assign(kid,{x:${shot.at[0]},z:${shot.at[1]},face:${shot.face ?? Math.PI},moving:false,walk:0});
        clearKeys(); clock=0;
        cameraRig.resetHistory();
        ${shot.yaw !== undefined ? `cameraRig.setYaw(${deg(shot.yaw)});` : ''}
        ${shot.elevation !== undefined ? `cameraRig.setElevation(${deg(shot.elevation)});` : ''}
        ${shot.arm !== undefined ? `cameraRig.setArm(${shot.arm});` : ''}
        ${shot.pitch !== undefined ? `cameraRig.setPitch(${deg(shot.pitch)});` : ''}
        ${shot.visit ? `if(typeof hallCourt!=='undefined') for(const n of ['音乐室','花园','照片厅','编程室']) hallCourt.markVisited(n);` : ''}
        return true; })()`);
      await run(`__b0.step(8, ${FIXED.frameMs})`);
      await wait(150);
      const { data } = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
      await writeFile(join(out, shot.name + '.png'), Buffer.from(data, 'base64'));
      const info = await run(`({ draws: __perf.draws, tris: __perf.tris, house: __perf.phases.house.draws,
        hidden: houseDebug.cutawayState()?.hiddenGroups ?? null, hour: houseSky.hourNow() })`);
      report.push({ name: shot.name, ...info });
      console.log(`  ${shot.name.padEnd(22)} hour=${info.hour.toFixed(2)} draws=${info.draws} house=${info.house} hidden=${(info.hidden || []).join(',')}`);
      if (errors.length) throw Error('page errors: ' + errors.join('\n'));
    }
  } finally {
    await writeFile(join(out, 'report.json'), JSON.stringify({ report, errors }, null, 1));
    try { socket?.close(); } catch {}
    chrome.kill();
    await wait(300);
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  }
  if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
}
main().catch(e => { console.error(e); process.exit(1); });
