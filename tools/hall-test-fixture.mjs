import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export const read = name => readFileSync(new URL('../arcade/' + name, import.meta.url), 'utf8');

// ------------------------------------------------------------------ fake GL
function makeGl() {
  const st = { model: null, useTex: 0, glow: 0, color: null, tex: null, blend: false, func: null, alpha: 1 };
  const draws = [], uploads = [];
  let ids = 0;
  const known = {
    getShaderParameter: () => true, getProgramParameter: () => true,
    getUniformLocation: (p, name) => name, getAttribLocation: () => 0,
    createBuffer: () => ({ id: ++ids }), createShader: () => ({}), createProgram: () => ({}),
    createTexture: () => ({ tex: ++ids }), createFramebuffer: () => ({}), createRenderbuffer: () => ({}),
    checkFramebufferStatus: () => 'FRAMEBUFFER_COMPLETE',
    bufferData: (_, data) => uploads.push({ mesh: st.mesh, data }),
    bindBuffer: (t, b) => { st.mesh = b; }, bindTexture: (t, tex) => { st.tex = tex; },
    enable: f => { if (f === 'BLEND') st.blend = true; }, disable: f => { if (f === 'BLEND') st.blend = false; },
    blendFuncSeparate: (...f) => { st.func = f.join(','); }, blendColor: (r, g, b, a) => { st.alpha = a; },
    uniform1f: (name, v) => { st[name] = v; }, uniform3fv: (name, v) => { st.color = [...v]; },
    uniformMatrix4fv: (name, t, m) => { if (name === 'model' || name === 'viewProj') st[name] = [...m]; },
    drawArrays: (mode, first, count) => draws.push({ model: st.model, viewProj: st.viewProj, count, glow: st.glow,
      color: st.useTex ? null : st.color, tex: st.useTex ? st.tex : null, mesh: st.mesh,
      blend: st.blend ? st.func : null, alpha: st.alpha }),
  };
  const gl = new Proxy(known, { get: (t, k) => k in t ? t[k] : /^[A-Z0-9_]+$/.test(k) ? k : () => {} });
  return { gl, st, draws, uploads };
}

export function load({ hour = 12, court = true, colliders = true, town = false, withCompanion = false, motion = { matches: false } } = {}) {
  const sim = makeGl();
  const texts = [], fills = [];
  const ctx2d = new Proxy({ fillText: s => texts.push(String(s)) }, {
    get: (t, k) => k in t ? t[k] : () => ({ addColorStop() {} }),
    set: (t, k, v) => { if (k === 'fillStyle') fills.push(v); t[k] = v; return true; } });
  const el = () => ({ textContent: '', hidden: false, addEventListener() {}, getContext: () => ctx2d });
  const canvas = { width: 1280, height: 850, clientWidth: 1280, clientHeight: 850, getContext: () => sim.gl };
  const env = vm.createContext({
    console, performance: { now: () => 0 }, devicePixelRatio: 1, addEventListener() {},
    matchMedia: () => motion,
    localStorage: { getItem: () => null, setItem() {} },
    document: { getElementById: id => id === 'room' ? canvas : el(),
      createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }) },
  });
  env.window = env;
  const run = (code, filename = 'b3-fixture') => vm.runInContext(code, env, { filename });
  for (const f of ['games.js', 'world-core.js', 'sky.js', 'camera-rig.js', 'colliders.js', 'room.js', 'view.js']) if (colliders || f !== 'colliders.js') run(read(f), f);
  run(`houseCore.clock.setFixedTime(new Date(2026, 11, 13, ${Math.floor(hour)}, ${Math.round(hour % 1 * 60)}, 0))`);
  run(`
    const WALL = 13.2, GZ = -5, EASEL = {x: WALL + 2.4, z: -3.2};
    let place = -1, page = 0, items = [], world = {id: 'w1', name: '光庭小屋', shirt: '#e52521', rug: '#704e71'};
    const inRoom = () => place >= 0, galleryEnd = () => WALL + 16;
    const sign = (tex, x, y, z, w, h) => draw(QUAD, mul(translate(x, y, z), scale(w, h, 1)), null, tex, 1);
    const roomSign = null, COLORS = [];
    const windowView = x => box(x, 2.7, -4.97, 4.24, 3.2, .1, '#98613f');
    const visitor = () => {}, codingBench = {draw() {}}, fit = () => [2, 1], isFirst = () => firstPerson;
    const upright = () => {}, readingCorner = () => {};
    ${withCompanion ? '' : 'const companion = {draw() {}, enterRoom() {}};'}
  `);
  const home = read('home.js');
  run(home.slice(0, home.indexOf('const chairX')), 'home.js');
  run(read('memories.js'), 'memories.js');
  const gallery = read('gallery.js');
  run(gallery.slice(gallery.indexOf('function floorStrip('), gallery.indexOf('function sign(')) +
    gallery.slice(gallery.indexOf('function drawGallery()'), gallery.indexOf('// ---------------------------------------------------------------- walking')), 'gallery.js');
  run(read('magic.js'), 'magic.js');
  run(read('gameroom-decor.js'), 'gameroom-decor.js');
  run(read('house.js'), 'house.js');
  if (town) for (const f of ['town-kit.js', 'town-landmarks.js', 'town-plan.js']) run(read(f), f);
  if (court) run(read('hall-court.js'), 'hall-court.js');
  if (town) run(read('town.js'), 'town.js');
  if (withCompanion) run(read('companion.js'), 'companion.js');
  run('menuOpen = false');
  const drawsOf = code => {
    sim.draws.length = 0;
    run(code);
    return sim.draws.map(d => {
      if (!d.model) return d;
      const m = d.model, half = i => (Math.abs(m[i]) + Math.abs(m[4 + i]) + Math.abs(m[8 + i])) / 2;
      return { ...d, x: m[12], y: m[13], z: m[14], low: m[13] - half(1), high: m[13] + half(1),
        minX: m[12] - half(0), maxX: m[12] + half(0), minZ: m[14] - half(2), maxZ: m[14] + half(2) };
    });
  };
  const frame = (firstPerson = false, dt = 1 / 60) => run(`(() => {
    firstPerson = ${firstPerson};
    const cam = cameraRig.frame({firstPerson, x: kid.x, z: kid.z, face: kid.face,
      area: inRoom() ? null : currentArea(), aspect: 1280 / 850, dt: ${dt}});
    const out = houseCutaway.apply(cam, ${dt});
    projection = out.viewProj;
    return out;
  })()`);
  const at = (x, z, { yaw = 0, elevation, arm, pitch } = {}) => run(`scene = '大厅';
    Object.assign(kid, {x: ${x}, z: ${z}, face: Math.PI, moving: false});
    cameraRig.reset(); cameraRig.setYaw(${yaw});
    ${elevation !== undefined ? `cameraRig.setElevation(${elevation});` : ''}
    ${arm !== undefined ? `cameraRig.setArm(${arm});` : ''}
    ${pitch !== undefined ? `cameraRig.setPitch(${pitch});` : ''}`);
  // One whole frame as the loop draws it: scenery, characters, then the light pass.
  const fullFrame = () => drawsOf(`lightQueue.length = 0; lightView = null; drawScenery(); drawCharacters(); drawLight();`);
  return { sim, env, run, drawsOf, frame, at, fullFrame, texts, fills };
}

