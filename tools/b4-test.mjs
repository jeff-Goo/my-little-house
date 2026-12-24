import assert from 'node:assert/strict';
import vm from 'node:vm';
import { load, read } from './hall-test-fixture.mjs';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('  ✓ ' + name);
}

const close = (a, b) => Math.abs(a - b) < 1e-5;
const atSpot = (draw, spot) => close(draw.x, spot.x) && close(draw.y, spot.y) && close(draw.z, spot.z);
const deg = d => d * Math.PI / 180;
const setHour = (app, h, m = 0) => app.run(`houseCore.clock.setFixedTime(new Date(2026, 11, 13, ${h}, ${m}))`);

test('classic script order, frozen global, and no storage, network or timers', () => {
  const index = read('index.html');
  assert.match(index, /<script src="hall-court\.js"><\/script>\s*<script src="town\.js"><\/script>/);
  assert.equal(index.match(/src="town\.js"/g).length, 1);
  const town = read('town.js');
  const app = load({ hour: 22 });
  const blocked = ['localStorage', 'sessionStorage', 'indexedDB', 'caches', 'fetch', 'XMLHttpRequest',
    'WebSocket', 'EventSource', 'sendBeacon', 'setTimeout', 'setInterval', 'requestAnimationFrame',
    'queueMicrotask', 'Image', 'navigator'];
  for (const name of blocked) {
    Object.defineProperty(app.env, name, { get() { assert.fail(`town accessed ${name}`); } });
  }
  assert.doesNotMatch(town, new RegExp(`\\b(?:${blocked.join('|')})\\b`));
  app.run(town, 'town.js');
  assert.equal(app.run('Object.isFrozen(houseTown)'), true);
  assert.ok(app.drawsOf('houseTown.draw()').length > 0);
  assert.equal(vm.runInNewContext(town + '\nhouseTown.draw()'), 0);
});

test('bare hall fallback and structure capture preserve the original hall', () => {
  const house = read('house.js');
  assert.match(house, /^const hall = \{name:'大厅',x:0,z:0\};$/m);
  assert.match(house, /const hall = [\s\S]*?\n\}\);\n/);
  assert.match(house, /function interior\(area,x,z\) \{\n  if\(area===hall\) return !\[-21,-8,6,18\].*\n    Math\.abs\(x\)<=6\.45 && z>=-22\.45 && z<=20\.45;/);
  const capture = town => {
    const app = load({ town });
    app.at(0, 12);
    app.frame(true);
    assert.ok(app.fullFrame().length > 100);
    const log = app.run('JSON.stringify(houseDebug.captureDrawnStructure())');
    assert.ok(JSON.parse(log).length > 100);
    if (!town) assert.equal(app.run('typeof houseTown'), 'undefined');
    return log;
  };
  assert.equal(capture(true), capture(false));
  const bare = load({ court: false, colliders: false });
  bare.at(0, 12);
  bare.frame(true);
  assert.ok(bare.fullFrame().length > 100);
});

test('uploaded town geometry clears the indoor footprint and the vane sits above the lantern', () => {
  const app = load({ town: true });
  app.frame(true);
  const before = app.sim.uploads.length;
  const draws = app.drawsOf('houseTown.draw()');
  const uploads = app.sim.uploads.slice(before);
  // Town, sails, vane, arrow, then the venues' colour packs and their one flame.
  // Then the town plan's packs: paving, lamps and trees, out to the perimeter groves.
  const venueBatches = 5 + app.run('houseTownLandmarks.PACKS.length');
  const batches = venueBatches + app.run('houseTownPlan.PACKS.length');
  assert.equal(uploads.length, batches);
  const bounds = app.run('houseTown.bounds()');
  assert.ok(bounds.minZ > 20.5 && bounds.items > 200);
  for (const [i, { data, mesh }] of uploads.entries()) {
    const model = draws.find(d => d.mesh === mesh).model;
    for (let j = 0; j < data.length; j += 8) {
      const [x, y, z] = data.subarray(j, j + 3);
      const worldY = model[1] * x + model[5] * y + model[9] * z + model[13];
      const worldZ = model[2] * x + model[6] * y + model[10] * z + model[14];
      if (i >= venueBatches) assert.ok(worldZ > 20.5 || Math.abs(x) > 18, 'the plan clears the house');
      else if (i < 2 || i > 3) assert.ok(worldZ >= bounds.minZ - 1e-5 && worldZ <= bounds.maxZ + 1e-5);
      else assert.ok(worldY > 9.5, 'finial clears the lantern roof');
    }
  }
  app.drawsOf('houseTown.draw()');
  assert.equal(app.sim.uploads.length, before + batches, 'batches upload once');
});

test('windmill hub is framed from 星之厅 and 南门厅, and both towers clear the far planes', () => {
  const app = load({ town: true });
  const { bounds, bell, windmill } = app.run('({bounds: houseTown.bounds(), bell: houseTown.BELL, windmill: houseTown.WINDMILL})');
  for (const [bay, z] of [['星之厅', 12], ['南门厅', 19.5]]) {
    app.at(0, z);
    const cam = app.frame(true);
    assert.equal(app.run(`houseTown.throughOculus(houseTown.WINDMILL, {x: 0, y: cameraRig.EYE, z: ${z}})`), true, bay);
    // Check the ray against the rendered wall strips and ring, including their depth.
    const wall = app.run('houseColliders.hallPlan().byGroup["hall-south"]');
    for (const p of wall) {
      if (Math.abs(p.x) > p.box.w / 2) continue;
      for (const dz of [-p.box.d / 2, p.box.d / 2]) {
        const y = cam.eyeWorld.y + (windmill.hubY - cam.eyeWorld.y) * (p.z + dz - z) / (windmill.hubZ - z);
        assert.ok(Math.abs(y - p.y) > p.box.h / 2, bay);
      }
    }
  }
  assert.equal(app.run('houseTown.throughOculus(houseTown.WINDMILL)'), true);
  assert.equal(app.run('houseTown.throughOculus(houseTown.WINDMILL, {x: 4, y: 1.7, z: 19.5})'), false);
  // Check forward depth to the back of the lawn from the north edge of the
  // hall, and a radial bound to both towers even when the camera turns.
  const hallNorth = -22.45;
  for (const fp of [true, false]) {
    app.at(0, hallNorth, { yaw: Math.PI, pitch: 0 });
    const cam = app.frame(fp), arm = fp ? 0 : app.run('cameraRig.ARM_MAX');
    assert.ok(bounds.maxZ - hallNorth + arm < cam.far);
    for (const landmark of [bell, windmill]) {
      const radius = Math.hypot(Math.abs(landmark.x) + 6.45 + 3, landmark.z - hallNorth + 3, bounds.maxY);
      assert.ok(radius + arm < cam.far);
    }
  }
});

test('town draws with the world matrix even from a wing', () => {
  const app = load({ town: true });
  app.at(0, 0);
  app.run("scene = '音乐室'");
  app.frame(false);
  const expected = [...app.run('mul(projection, translate(-currentArea().x, -(currentArea().y || 0), -currentArea().z))')];
  const draws = app.fullFrame();
  const sign = app.run('houseTown.BAKERY');
  const plank = draws.find(d => close(d.x, sign.x - sign.w / 2 - .63) && close(d.z, sign.z - .5));
  assert.ok(plank);
  assert.deepEqual(plank.viewProj, expected);
  const ground = draws.find(d => d.mesh === app.sim.uploads.find(u => u.data.length > 50000)?.mesh);
  assert.ok(ground);
  assert.deepEqual(ground.viewProj, expected);
});

test('streetlamps wake in sequence and all seven windows adopt their visited-room jewels', () => {
  const app = load({ town: true });
  app.at(0, 12);
  app.frame(true);
  const spots = app.run('houseTown.LAMPS.map(l => ({...l, y: houseTown.GROUND_Y + 2.7}))');
  const windows = app.run('houseTown.WINDOWS');
  const lampDraws = draws => spots.map(spot => draws.find(d => atSpot(d, spot)));
  const day = lampDraws(app.fullFrame());
  setHour(app, 18);
  const duskFrame = app.fullFrame(), dusk = lampDraws(duskFrame);
  setHour(app, 22);
  const nightFrame = app.fullFrame(), night = lampDraws(nightFrame);
  assert.ok(day.every(d => close(d.glow, .15)));
  assert.ok(dusk[0].glow > dusk.at(-1).glow && dusk[0].glow > day[0].glow);
  assert.ok(night.every(d => close(d.glow, 1)));
  const pools = draws => draws.filter(d => d.blend === 'CONSTANT_ALPHA,ONE,ZERO,ONE' &&
    spots.some(spot => close(d.x, spot.x) && close(d.z, spot.z)));
  assert.ok(pools(duskFrame).length > 0);
  assert.equal(pools(nightFrame).length, 6);
  // Before marking each room, only its own pane may change on that visit.
  let previous = nightFrame;
  const lit = new Set();
  for (const spot of windows) {
    assert.equal(app.run(`hallCourt.markVisited(${JSON.stringify(spot.room)})`), true);
    const current = app.fullFrame();
    for (const w of windows) {
      const before = previous.find(d => atSpot(d, w)), after = current.find(d => atSpot(d, w));
      assert.ok(before && after, w.room);
      assert.equal(JSON.stringify(before.color) !== JSON.stringify(after.color), w.room === spot.room, w.room);
      if (w.room === spot.room) {
        const jewel = app.run(`hallCourt.JEWEL[${JSON.stringify(w.room)}]`);
        const warm = [255, 240, 196];
        assert.deepEqual(after.color, warm.map((v, i) => {
          const channel = parseInt(jewel.slice(1 + i * 2, 3 + i * 2), 16);
          return Math.round(channel + (v - channel) * .45) / 255;
        }));
        assert.ok(after.glow >= before.glow);
        lit.add(after.color.join(','));
      }
    }
    previous = current;
  }
  assert.equal(lit.size, 7);
  app.run("world = {...world, id: 'new-world'}");
  assert.deepEqual(app.fullFrame().filter(d => windows.some(w => atSpot(d, w))).map(d => d.color),
    nightFrame.filter(d => windows.some(w => atSpot(d, w))).map(d => d.color));
});

test('reducedMotion freezes sail and weather vane models, and cutaway hides the finial', () => {
  const motion = { matches: false };
  const app = load({ town: true, motion });
  app.at(0, 4, { elevation: deg(70) });
  app.frame(true);
  function movingModels(t) {
    const draws = app.drawsOf(`clock = ${t}; houseTown.draw()`);
    const hubZ = app.run('houseTown.WINDMILL.hubZ');
    const sail = draws.find(d => close(d.z, hubZ) && close(d.y, 8.6));
    const arrow = draws.find(d => close(d.z, -1) && close(d.y, 12.8));
    assert.ok(sail && arrow);
    return [sail.model, arrow.model];
  }
  const moving = movingModels(0);
  movingModels(3).forEach((m, i) => assert.notDeepEqual(m, moving[i]));
  motion.matches = true;
  assert.equal(app.run('reducedMotion()'), true);
  assert.deepEqual(movingModels(3), movingModels(20));
  app.frame(false);
  assert.equal(app.run("roofShown('hall-ceil')"), false);
  assert.ok(!app.drawsOf('houseTown.draw()').some(d => close(d.z, -1) && close(d.y, 12.8)));
});

// The town limit was 45 while the venues were plain cottages; their five landmarks add up to
// 26 colour ranges (21 static, 4 glow, 1 flame) and two light pools. The town plan adds 22
// paving, lamp and tree colour ranges and one pool mesh, and replaces the old lanes, fences
// and cube trees. The hall total is unchanged.
test('Hall+Town draw budgets hold in day, dusk and night at x = 0 and ±4', () => {
  const peaks = { '1P': 0, '3P': 0, town: 0 };
  let frames = 0;
  for (const hour of [12, 18, 22]) {
    const app = load({ town: true, hour, withCompanion: true });
    app.run('Object.keys(hallCourt.JEWEL).forEach(hallCourt.markVisited)');
    for (const x of [-4, 0, 4]) for (const z of [-19, -5, 4, 12, 19.5]) for (const fp of [true, false]) {
      for (const yaw of [0, 90, 180, 270]) {
        app.at(x, z, { yaw: deg(yaw), pitch: deg(z === 4 ? 45 : 10), elevation: deg(z === 4 ? 70 : 15) });
        if (fp) app.run(`kid.face = ${Math.PI + deg(yaw)}`);
        app.env.budgetCamera = app.frame(fp);
        const draws = app.drawsOf(`
          companion.tick(1 / 60);
          perfBegin(); drawSky(budgetCamera); lightQueue.length = 0;
          drawScenery(); drawCharacters(); drawLight(); perfEnd(0)
        `);
        const { draws: total, groups } = app.run('__perf.snapshot()');
        const mode = fp ? '1P' : '3P', label = `${hour}h ${mode} (${x}, ${z}) yaw ${yaw}°`;
        assert.equal(total, draws.length, label);
        assert.ok(total < 950, `${label}: ${total} draws`);
        assert.ok(groups.town.draws > 0 && groups.town.draws <= 84, `${label}: ${groups.town.draws} town draws`);
        peaks[mode] = Math.max(peaks[mode], total);
        peaks.town = Math.max(peaks.town, groups.town.draws);
        frames++;
      }
    }
  }
  console.log(`    ${frames} frames, peak 1P ${peaks['1P']}, peak 3P ${peaks['3P']}, peak town ${peaks.town}`);
});

console.log(`b4-test: ${passed} passed`);
