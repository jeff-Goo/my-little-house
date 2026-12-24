'use strict';
// B1a camera rig: the one place that turns "where is the kid, which view" into
// matrices. Classic script, pure logic: no DOM, no GL, no storage, no timers.
// Safe to run inside a bare Node vm (tools/b1a-test.mjs does exactly that).
//
// Names and signs are frozen (joint plan, contract 1):
//   first person   pitch      + = look UP        range [-55deg, +45deg], default +0.07
//   third person   elevation  + = camera HIGHER  range [ 15deg,  70deg], default 0.55
//                  yaw (psi)  0 = camera south of the kid, looking north
//                  arm        zoom setting, desktop default = the old camera's real arm
//
// Third-person pose, in WORLD floor coordinates (contract 3):
//   C = T + L * (sin(psi) cos(theta), sin(theta), cos(psi) cos(theta))
//   view = rotX(theta) * rotY(-psi) * translate(-Cl)      Cl = C - areaOffset
// First-person view:
//   view = rotX(-pitch) * rotY(PI - face) * translate(-x, -EYE, -z)   (area-local)
// Every matrix handed out is area-LOCAL, so `projection` keeps its old meaning
// for hitPlane / clickDoor / round3-check. Smoothing runs in world space, so a
// normal walk through a door never jumps; travel / load / album switch call
// resetHistory(), and any teleport-sized jump snaps by itself.
const cameraRig = (() => {
  const deg = d => d * Math.PI / 180;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const finite = v => typeof v === 'number' && isFinite(v);

  // ------------------------------------------------------------ constants
  const EYE = 1.7;
  const DEFAULT_PITCH = 0.07, PITCH_MIN = -deg(55), PITCH_MAX = deg(45);
  // Zelda-style third-person defaults: closer over-the-shoulder distance (5.6 m),
  // relaxed 18 deg horizon angle, and negative elevation down to -26 deg to look UP
  // at the sky, windmill, airship and floating island with automatic ground-slide.
  const DEFAULT_ELEVATION = deg(18), ELEVATION_MIN = -deg(26), ELEVATION_MAX = deg(70);
  const LEGACY_FLAT = 9, LEGACY_ASPECT = 1.6;
  const LEGACY_ARM = 9.5625 / Math.cos(0.55);                     // 11.21667... (narrow-screen FOV fit reference)
  const DEFAULT_ARM = 5.6;
  const ARM_MIN = 2.2, ARM_MAX = 13;
  const PIVOT_Y = 1.42;                                           // shoulder/head focus height above floor
  const MIN_EYE_Y = 0.42;                                         // Zelda ground-slide floor clearance when looking up
  const PIVOT_K = 0;
  const FOV_3P = 0.94, MAX_FOV_3P = 1.25, NEAR = 0.1, FAR_3P = 150, FAR_1P = 100;
  const LOOK_SPEED = 1.4;           // rad/s for held Q / Z
  const DRAG_LOOK = 0.005;          // rad per pixel of vertical drag
  const LEVEL_DELAY = 1.2;          // s without pitch input before first person levels
  const LEVEL_TAU = 0.8, LEVEL_MAX_RATE = 0.6;   // gentle: <= 0.6 rad/s
  const EASE_TAU = 0.12;            // recenter easing
  const FOLLOW_TAU = 0.08;          // third-person follow lag (world space)
  const SNAP_DIST = 1.5;            // m; a bigger jump in one frame is a teleport
  // Optical telephoto (first person only): tan(fov / 2) is multiplied by the scale.
  // 1 = no zoom and bit-identical matrices; 0.55 = the longest lens.
  const FOV_SCALE_MIN = 0.55, FOV_TAU = 0.28;

  // ------------------------------------------------------------ matrices (same as room.js)
  const mul = (a, b) => {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++)
      for (let r = 0; r < 4; r++)
        for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    return o;
  };
  const translate = (x, y, z) => new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1]);
  const rotX = a => new Float32Array([1,0,0,0, 0,Math.cos(a),Math.sin(a),0, 0,-Math.sin(a),Math.cos(a),0, 0,0,0,1]);
  const rotY = a => new Float32Array([Math.cos(a),0,-Math.sin(a),0, 0,1,0,0, Math.sin(a),0,Math.cos(a),0, 0,0,0,1]);
  const rotZ = a => new Float32Array([Math.cos(a),Math.sin(a),0,0, -Math.sin(a),Math.cos(a),0,0, 0,0,1,0, 0,0,0,1]);
  const chain = (...m) => m.reduce(mul);
  function perspective(fov, aspect, near, far) {
    const f = 1 / Math.tan(fov / 2), d = near - far;
    return new Float32Array([f / aspect,0,0,0, 0,f,0,0, 0,0,(far + near) / d,-1, 0,0,2 * far * near / d,0]);
  }
  // View-to-world rotation (3x3, column-major, columns = camera right / up / back
  // in world space). It is the transpose of the view rotation, built straight
  // from the angles (no inverse of viewProj). The sky shader needs nothing else.
  function rotationOf(viewRot) {
    const m = new Float32Array(9);
    for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) m[c * 3 + r] = viewRot[r * 4 + c];
    return m;
  }
  const tidy = v => Math.abs(v) < 1e-12 ? 0 : v;
  const firstPersonRotation = (face, pitch) => mul(rotX(-pitch), rotY(Math.PI - face));
  const thirdPersonRotation = (yaw, elevation) => mul(rotX(elevation), rotY(-yaw));

  // ------------------------------------------------------------ composition (B0b)
  // Landscape keeps the old framing exactly. Narrower screens used to pull the
  // camera back (31 m on a phone in portrait); now the arm stops at the desktop
  // arm and the rest of the needed width comes from a wider vertical FOV, capped
  // at 1.25 rad. Continuous in aspect; effective arm <= ARM_MAX at any zoom.
  function composition(aspect, arm = DEFAULT_ARM) {
    if (!finite(aspect) || aspect <= 0) aspect = 1;
    arm = clamp(finite(arm) ? arm : DEFAULT_ARM, ARM_MIN, ARM_MAX);
    const fit = Math.max(1, LEGACY_ASPECT / aspect);
    const want = LEGACY_FLAT * fit / Math.cos(0.55);                // narrow-screen FOV fit reference
    const base = Math.min(want, LEGACY_ARM);
    const excess = want / base;
    let fov = FOV_3P, tanHalfFov = Math.tan(FOV_3P / 2);
    if (excess > 1 + 1e-9) {
      tanHalfFov = Math.min(tanHalfFov * excess, Math.tan(MAX_FOV_3P / 2));
      fov = 2 * Math.atan(tanHalfFov);
    }
    const L = arm * (base / LEGACY_ARM);
    return Object.freeze({ aspect, fov, tanHalfFov, arm: L, legacyArm: want });
  }
  const firstPersonFov = aspect => aspect < 1 ? 1.3 : 1.1;      // unchanged from view.js

  // Floor directions for "up" and "right" on the keys / stick, for a camera yaw.
  // yaw 0: forward = north (-z), right = east (+x).
  function moveBasis(yaw) {
    const s = Math.sin(yaw), c = Math.cos(yaw);
    return Object.freeze({
      forward: Object.freeze({ x: tidy(-s), z: tidy(-c) }),
      right: Object.freeze({ x: tidy(c), z: tidy(-s) }),
    });
  }

  // Pure poses (world space), used by frame() and by the tests. target.y is the
  // ground under the kid. When looking UP (elevation < 0), the boom slides smoothly
  // inward along the ground plane (Zelda BotW style) so eye.y never clips below floor + 0.42 m.
  function thirdPersonPose(target, yaw, elevation, L) {
    const gy = finite(target.y) ? target.y : 0;
    const ty = gy + PIVOT_Y;
    let effL = L;
    const s = Math.sin(elevation);
    if (s < -1e-4) {
      const maxL = (MIN_EYE_Y - PIVOT_Y) / s;
      if (maxL < effL) effL = Math.max(1.8, maxL);
    }
    const flat = effL * Math.cos(elevation);
    return Object.freeze({
      target: Object.freeze({ x: target.x, y: ty, z: target.z }),
      eye: Object.freeze({
        x: target.x + flat * Math.sin(yaw),
        y: ty + effL * s,
        z: target.z + flat * Math.cos(yaw),
      }),
      arm: effL,
    });
  }
  function firstPersonViewProj(x, z, face, aspect, pitch = DEFAULT_PITCH) {
    return mul(perspective(firstPersonFov(aspect), aspect, NEAR, FAR_1P),
      chain(rotX(-pitch), rotY(Math.PI - face), translate(-x, -EYE, -z)));
  }

  // ------------------------------------------------------------ state
  const st = {
    pitch: DEFAULT_PITCH, elevation: DEFAULT_ELEVATION, yaw: 0, arm: DEFAULT_ARM,
    eyeY: EYE,
    goal: null,          // {pitch?, elevation?, arm?} while easing back to center
    idle: Infinity,      // s since the last pitch input
    reduced: false,
    epoch: 0,            // counts history resets, for the spring arm's own history
    follow: null,        // smoothed third-person target, world space {x, y, z} (y = ground)
    last: null,          // last frame's raw target, world space
    fovScale: 1,         // current telephoto scale (first person)
    fovGoal: 1,          // where it is easing to
    bobPhase: 0, bobAmp: 0, breath: 0, landDip: 0, landVel: 0, motionActive: false,   // first-person walking feel
  };
  function resetMotion() {
    st.bobPhase = st.bobAmp = st.breath = st.landDip = st.landVel = 0; st.motionActive = false;
  }

  function setReduced(on) {
    st.reduced = !!on;
    if (st.reduced && st.goal) finishEase();
    if (st.reduced) { st.fovScale = st.fovGoal; resetMotion(); }
  }
  // Optional optical zoom: the scale eases there in update(dt) (at once with reduced motion
  // or snap). Anything that is not a finite number means "no zoom".
  function setFovScale(v, snap = false) {
    st.fovGoal = finite(v) ? clamp(v, FOV_SCALE_MIN, 1) : 1;
    if (snap || st.reduced) st.fovScale = st.fovGoal;
  }
  function easeFov(dt) {
    if (st.fovScale === st.fovGoal) return;
    if (st.reduced) { st.fovScale = st.fovGoal; return; }
    const next = st.fovScale + (st.fovGoal - st.fovScale) * (1 - Math.exp(-dt / FOV_TAU));
    st.fovScale = Math.abs(st.fovGoal - next) < 1e-4 ? st.fovGoal : next;
  }
  const zoomed = fov => (st.fovScale === 1 ? fov : 2 * Math.atan(Math.tan(fov / 2) * st.fovScale));
  function finishEase() {
    if (!st.goal) return;
    for (const k of Object.keys(st.goal)) st[k] = st.goal[k];
    st.goal = null;
  }
  const setPitch = v => { if (finite(v)) st.pitch = clamp(v, PITCH_MIN, PITCH_MAX); };
  const setEyeHeight = v => { st.eyeY = finite(v) ? clamp(v, 0.6, 2.5) : EYE; };      // 0.62 is a crawl
  const setElevation = v => { if (finite(v)) st.elevation = clamp(v, ELEVATION_MIN, ELEVATION_MAX); };
  // A direct arm (pinch) is user input: it cancels the arm part of a recenter ease.
  function setArm(v) {
    if (!finite(v)) return;
    if (st.goal) { delete st.goal.arm; if (!Object.keys(st.goal).length) st.goal = null; }
    st.arm = clamp(v, ARM_MIN, ARM_MAX);
  }
  // Third-person orbit, all the way round. Kept in (-PI, PI], so easing back to 0
  // always takes the short way. A direct yaw is user input: it cancels that ease.
  function setYaw(v) {
    if (!finite(v)) return;
    if (st.goal) { delete st.goal.yaw; if (!Object.keys(st.goal).length) st.goal = null; }
    st.yaw = Math.atan2(Math.sin(v), Math.cos(v));
  }
  const turn = delta => { if (finite(delta) && delta !== 0) setYaw(st.yaw + delta); };

  // One meaning for every input: "look up by delta radians".
  // First person raises the pitch; third person lowers the camera (less top-down).
  function lookUp(delta, firstPerson) {
    if (!finite(delta) || delta === 0) return;
    if (firstPerson) {
      if (st.goal) delete st.goal.pitch;
      setPitch(st.pitch + delta);
      st.idle = 0;
    } else {
      if (st.goal) delete st.goal.elevation;
      setElevation(st.elevation - delta);
    }
    if (st.goal && !Object.keys(st.goal).length) st.goal = null;
  }
  // factor < 1 moves closer. Third person only; first person has no zoom.
  function zoomBy(factor) {
    if (!finite(factor) || factor <= 0) return;
    setArm(st.arm * factor);
  }
  // X / Home / the touch button: back to the default look of the current view.
  function recenter(firstPerson) {
    st.goal = firstPerson ? { pitch: DEFAULT_PITCH }
      : { elevation: DEFAULT_ELEVATION, arm: DEFAULT_ARM };
    if (!firstPerson && st.yaw !== 0) st.goal.yaw = 0;
    if (firstPerson) st.idle = 0;
    if (st.reduced) finishEase();
  }
  function reset() {
    st.pitch = DEFAULT_PITCH; st.elevation = DEFAULT_ELEVATION; st.yaw = 0; st.arm = DEFAULT_ARM;
    st.goal = null; st.idle = Infinity;
    st.fovScale = st.fovGoal = 1;
    resetMotion();
    resetHistory();
  }
  function resetHistory() { st.follow = null; st.last = null; st.epoch++; resetMotion(); }

  // Per-frame time step: recenter easing and first-person auto-level.
  // Third person never re-centres by itself: the chosen elevation stays.
  function stepMotion(dt, o) {
    dt = Math.min(Math.max(dt || 0, 0), 0.05);
    if (!o.firstPerson || st.reduced) {
      st.bobAmp = 0; st.landDip = 0; st.landVel = 0; st.motionActive = false;
      return;
    }
    st.motionActive = true;
    if (finite(o.landed) && o.landed > 0) st.landVel = -Math.min(0.65, o.landed * 0.11);
    // critically damped spring (k = 190, c = 26), semi-implicit Euler
    st.landVel += (-190 * st.landDip - 26 * st.landVel) * dt;
    const nextDip = st.landDip + st.landVel * dt;
    if (nextDip < -0.026) { st.landDip = -0.026; if (st.landVel < 0) st.landVel = 0; }
    else if (nextDip > 0) { st.landDip = 0; if (st.landVel > 0) st.landVel = 0; }
    else st.landDip = nextDip;
    if (Math.abs(st.landDip) < 1e-5 && Math.abs(st.landVel) < 1e-4) { st.landDip = 0; st.landVel = 0; }
  }
  function update(dt, opts = {}) {
    const { firstPerson = false, moving = false } = opts;
    stepMotion(dt, opts || {});
    if (!finite(dt) || dt <= 0) return;
    st.idle += dt;
    easeFov(dt);
    if (st.goal) {
      if (st.reduced) finishEase();
      else {
        const k = 1 - Math.exp(-dt / EASE_TAU);
        let done = true;
        for (const key of Object.keys(st.goal)) {
          const to = st.goal[key], next = st[key] + (to - st[key]) * k;
          st[key] = Math.abs(to - next) < 1e-4 ? to : next;
          if (st[key] !== to) done = false;
        }
        if (done) st.goal = null;
      }
      return;
    }
    if (firstPerson && moving && !st.reduced && st.idle > LEVEL_DELAY && st.pitch !== DEFAULT_PITCH) {
      const gap = DEFAULT_PITCH - st.pitch;
      const step = clamp(gap * (1 - Math.exp(-dt / LEVEL_TAU)), -LEVEL_MAX_RATE * dt, LEVEL_MAX_RATE * dt);
      st.pitch = Math.abs(gap - step) < 1e-4 ? DEFAULT_PITCH : st.pitch + step;
    }
  }

  // The frame's camera. x / z / face are the kid in area-local coordinates,
  // area is the current area (anything with x / z and optionally y, or null for
  // the origin). y is the ground under the kid, area-local (default 0). With
  // y = 0 and no area.y every number is bit-identical to the single-floor rig.
  function frame({ firstPerson = false, x = 0, y = 0, z = 0, face = Math.PI, area = null, aspect = 1, dt = 1 / 60, eyeY, tanHalf } = {}) {
    if (!finite(aspect) || aspect <= 0) aspect = 1;
    if (!finite(y)) y = 0;
    const ax = area && finite(area.x) ? area.x : 0, az = area && finite(area.z) ? area.z : 0;
    const ay = area && finite(area.y) ? area.y : 0;
    const world = { x: x + ax, y: y + ay, z: z + az };
    const dist = (a, b) => a.y !== b.y ? Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) : Math.hypot(a.x - b.x, a.z - b.z);
    const jumped = !st.last || dist(world, { y: 0, ...st.last }) > SNAP_DIST;
    st.last = world;

    if (firstPerson) {
      st.follow = null;                               // no lag through the eyes
      // An explicit eyeY (a cinema seat) is area-local; otherwise stand on the ground.
      const ey = finite(eyeY) ? eyeY : y ? y + st.eyeY : st.eyeY;
      // An explicit tanHalf (a cinema seat) is the lens; otherwise the usual first-person one.
      const fov = finite(tanHalf) && tanHalf > 0 ? 2 * Math.atan(tanHalf) : zoomed(firstPersonFov(aspect));
      let rot = firstPersonRotation(face, st.pitch);
      let view, ex = x, eyFinal = ey, ez = z;
      if (st.reduced || !st.motionActive || Math.abs(st.landDip) < 1e-4) {
        view = mul(rot, translate(-x, -ey, -z));            // exact legacy path
      } else {
        eyFinal = ey + st.landDip;               // landing cushion only: walking is rock-steady
        view = mul(rot, translate(-ex, -eyFinal, -ez));
      }
      const proj = perspective(fov, aspect, NEAR, FAR_1P);
      return Object.freeze({
        mode: 'first', view, proj, viewProj: mul(proj, view),
        fov, tanHalfFov: Math.tan(fov / 2), aspect, near: NEAR, far: FAR_1P,
        cameraRotation: rotationOf(rot),
        eyeWorld: Object.freeze({ x: ex + ax, y: ay ? eyFinal + ay : eyFinal, z: ez + az }),
        eyeLocal: Object.freeze({ x: ex, y: eyFinal, z: ez }),
        pitch: st.pitch, elevation: st.elevation, yaw: st.yaw, arm: st.arm, reduced: st.reduced,
      });
    }

    st.fovScale = st.fovGoal = 1;                   // the telephoto is a first-person lens only
    // Follow in world space. Converged or snapped -> use the exact local target.
    let exact = true;
    if (jumped || st.reduced || !st.follow || !finite(dt) || dt <= 0) st.follow = { x: world.x, y: world.y, z: world.z };
    else {
      const k = 1 - Math.exp(-dt / FOLLOW_TAU);
      st.follow.x += (world.x - st.follow.x) * k;
      st.follow.z += (world.z - st.follow.z) * k;
      if (!finite(st.follow.y)) st.follow.y = world.y;
      else if (st.follow.y !== world.y) st.follow.y += (world.y - st.follow.y) * k;
      if (dist(world, st.follow) < 1e-4) st.follow = { x: world.x, y: world.y, z: world.z };
      else exact = false;
    }
    const c = composition(aspect, st.arm);
    const poseWorld = thirdPersonPose(st.follow, st.yaw, st.elevation, c.arm);
    // Local eye: exact arithmetic when following exactly (bit-stable with the old camera).
    const local = exact ? thirdPersonPose({ x, y, z }, st.yaw, st.elevation, c.arm).eye
      : { x: poseWorld.eye.x - ax, y: ay ? poseWorld.eye.y - ay : poseWorld.eye.y, z: poseWorld.eye.z - az };
    const rot = thirdPersonRotation(st.yaw, st.elevation);
    const view = mul(rot, translate(-local.x, -local.y, -local.z));
    const proj = perspective(c.fov, aspect, NEAR, FAR_3P);
    return Object.freeze({
      mode: 'third', view, proj, viewProj: mul(proj, view),
      fov: c.fov, tanHalfFov: c.tanHalfFov, aspect, near: NEAR, far: FAR_3P,
      cameraRotation: rotationOf(rot),
      eyeWorld: poseWorld.eye, eyeLocal: Object.freeze({ x: local.x, y: local.y, z: local.z }),
      target: poseWorld.target, armLength: poseWorld.arm, groundY: st.follow.y, areaY: ay,
      pitch: st.pitch, elevation: st.elevation, yaw: st.yaw, arm: st.arm, reduced: st.reduced,
    });
  }

  // A third-person frame as a screen of another aspect would compose it: same
  // zoom, yaw, elevation and followed spot. Pure; used for visibility sampling.
  function reframe(cam, aspect) {
    if (cam.mode !== 'third' || !finite(aspect) || aspect <= 0) return cam;
    const c = composition(aspect, cam.arm);
    // The pivot keeps its ground: the floor under the kid, not the arm's height.
    const ground = finite(cam.groundY) ? cam.groundY : 0;
    const pose = thirdPersonPose({ x: cam.target.x, y: ground, z: cam.target.z }, cam.yaw, cam.elevation, c.arm);
    const ay = finite(cam.areaY) ? cam.areaY : 0;
    const eyeLocal = Object.freeze({
      x: cam.eyeLocal.x + (pose.eye.x - cam.eyeWorld.x), y: ay ? pose.eye.y - ay : pose.eye.y,
      z: cam.eyeLocal.z + (pose.eye.z - cam.eyeWorld.z),
    });
    const view = mul(thirdPersonRotation(cam.yaw, cam.elevation), translate(-eyeLocal.x, -eyeLocal.y, -eyeLocal.z));
    const proj = perspective(c.fov, aspect, NEAR, FAR_3P);
    return Object.freeze({ ...cam, fov: c.fov, tanHalfFov: c.tanHalfFov, aspect, proj, view,
      viewProj: mul(proj, view), target: pose.target, eyeWorld: pose.eye, eyeLocal, armLength: pose.arm });
  }

  // The same third-person frame with the eye pulled in to `arm` metres from the
  // target (spring arm). The zoom setting, target and orientation do not change.
  function withArm(cam, arm) {
    if (cam.mode !== 'third' || !finite(arm) || !(arm < cam.armLength - 1e-9)) return cam;
    const k = Math.max(0, arm) / cam.armLength, t = cam.target, e = cam.eyeWorld;
    const eyeWorld = Object.freeze({ x: t.x + (e.x - t.x) * k, y: t.y + (e.y - t.y) * k, z: t.z + (e.z - t.z) * k });
    const eyeLocal = Object.freeze({
      x: cam.eyeLocal.x + (eyeWorld.x - e.x), y: cam.areaY ? eyeWorld.y - cam.areaY : eyeWorld.y, z: cam.eyeLocal.z + (eyeWorld.z - e.z),
    });
    const view = mul(thirdPersonRotation(cam.yaw, cam.elevation), translate(-eyeLocal.x, -eyeLocal.y, -eyeLocal.z));
    return Object.freeze({ ...cam, view, viewProj: mul(cam.proj, view), eyeWorld, eyeLocal, armLength: Math.max(0, arm) });
  }

  return Object.freeze({
    // constants
    EYE, DEFAULT_PITCH, PITCH_MIN, PITCH_MAX, DEFAULT_ELEVATION, ELEVATION_MIN, ELEVATION_MAX,
    DEFAULT_ARM, ARM_MIN, ARM_MAX, PIVOT_K, FOV_3P, MAX_FOV_3P, LOOK_SPEED, DRAG_LOOK, LEVEL_DELAY, FOV_SCALE_MIN,
    // live state (read-only views)
    get pitch() { return st.pitch; },
    get elevation() { return st.elevation; },
    get yaw() { return st.yaw; },
    get arm() { return st.arm; },
    get reducedMotion() { return st.reduced; },
    get fovScale() { return st.fovScale; },
    get fovScaleTarget() { return st.fovGoal; },
    get easing() { return !!st.goal; },
    get hasHistory() { return !!st.follow || !!st.last; },
    get historyEpoch() { return st.epoch; },
    // input
    lookUp, zoomBy, recenter, reset, resetHistory, setReducedMotion: setReduced,
    setPitch, setEyeHeight, setElevation, setArm, setYaw, turn, setFovScale,
    // per frame
    update, frame, withArm, reframe,
    // pure helpers
    composition, moveBasis, thirdPersonPose, firstPersonViewProj, firstPersonFov,
    firstPersonRotation: (face, pitch) => rotationOf(firstPersonRotation(face, pitch)),
    thirdPersonRotation: (yaw, elevation) => rotationOf(thirdPersonRotation(yaw, elevation)),
  });
})();
