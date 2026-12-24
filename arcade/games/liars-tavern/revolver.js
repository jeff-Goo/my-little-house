/* The brass six-chamber revolver. It rests on the felt until someone loses a challenge: then it is
   picked up, spun, levelled at the player for one uneasy moment and turned back on its holder.
   The sequence ends where the host's trigger timer (TIMING.trigger) fires the shot. */
(() => {
  'use strict';
  // Seconds after arm(): when each beat happens. Suspense focuses squarely on the loser pulling the trigger.
  const BEATS = Object.freeze({ lift: 0.42, spin: 0.52, raise: 1.52, hush: 1.88, cock: 2.05, shot: 3.6,
    selfSpin: 0.58, selfRaise: 1.55, selfHush: 1.88, selfCock: 2.05 });

  function create(stage, { audio } = {}) {
    const { kit, scene, TABLE_Y } = stage;
    const { THREE, shapes: S, tween } = kit;
    const HALF = Math.PI / 2, SIZE = 1.12;
    const root = new THREE.Group(), lying = new THREE.Group();
    // Modelled upright (barrel +x, grip down -y), then laid on its side.
    const body = kit.baker();
    body.add(S.cyl(0.024, 0.024, 0.2, 8), '#c9a24e', { p: [0.17, 0.028, 0], r: [0, 0, HALF] }, 'metal');
    body.add(S.cyl(0.03, 0.03, 0.022, 8), '#e2c16a', { p: [0.265, 0.028, 0], r: [0, 0, HALF] }, 'metal');
    body.add(S.cyl(0.012, 0.012, 0.004, 8), '#140d08', { p: [0.278, 0.028, 0], r: [0, 0, HALF] }, 'wood');
    body.add(S.box(0.2, 0.014, 0.014), '#b08a3e', { p: [0.16, -0.004, 0] }, 'metal');
    body.add(S.box(0.012, 0.022, 0.008), '#e2c16a', { p: [0.255, 0.064, 0] }, 'metal');
    body.add(S.box(0.13, 0.018, 0.042), '#b08a3e', { p: [0.022, 0.056, 0] }, 'metal');
    body.add(S.box(0.13, 0.02, 0.034), '#b08a3e', { p: [0.022, -0.042, 0] }, 'metal');
    body.add(S.box(0.04, 0.105, 0.05), '#b08a3e', { p: [-0.056, 0.004, 0] }, 'metal');
    body.add(S.torus(0.034, 0.006, 16), '#a9833a', { p: [-0.012, -0.076, 0] }, 'metal');
    body.add(S.box(0.008, 0.036, 0.008), '#e2c16a', { p: [-0.012, -0.066, 0], r: [0, 0, 0.3] }, 'metal');
    body.add(S.box(0.062, 0.13, 0.048), '#6a3a1c', { p: [-0.105, -0.07, 0], r: [0, 0, -0.52] }, 'wood');
    body.add(S.box(0.072, 0.05, 0.052), '#54290f', { p: [-0.14, -0.132, 0], r: [0, 0, -0.52] }, 'wood');
    for (const z of [-0.027, 0.027]) body.add(S.cyl(0.011, 0.011, 0.004, 10), '#e2c16a', { p: [-0.11, -0.075, z], r: [HALF, 0, 0] }, 'metal');
    lying.add(body.build({ cast: true }));

    const c = kit.baker();
    c.add(S.cyl(0.052, 0.052, 0.085, 18), '#d4ac52', { r: [0, 0, HALF] }, 'metal');
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2;
      c.add(S.box(0.062, 0.012, 0.014), '#6f5220', { p: [0, Math.cos(a) * 0.051, Math.sin(a) * 0.051], r: [a, 0, 0] }, 'metal');
      const b = a + Math.PI / 6;
      c.add(S.cyl(0.012, 0.012, 0.088, 8), '#171008', { p: [0, Math.cos(b) * 0.033, Math.sin(b) * 0.033], r: [0, 0, HALF] });
    }
    const cylinder = c.build();
    cylinder.position.set(0.018, 0.008, 0);
    lying.add(cylinder);

    const h = kit.baker();
    h.add(S.box(0.022, 0.055, 0.018), '#e2c16a', { p: [0, 0.026, 0] }, 'metal');
    h.add(S.box(0.044, 0.014, 0.02), '#e2c16a', { p: [-0.02, 0.054, 0], r: [0, 0, 0.25] }, 'metal');
    const hammer = h.build();
    hammer.position.set(-0.062, 0.042, 0);
    lying.add(hammer);

    lying.rotation.x = -HALF;                 // on its side, flat on the table
    root.add(lying);
    root.scale.setScalar(SIZE);
    scene.add(root);

    const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
    const REST = V(0.43, TABLE_Y + 0.036, 0.1), REST_YAW = -0.5;
    const GRIP = V(-0.11, -0.075, 0), MUZZLE = V(0.29, 0.03, 0), CYLINDER = V(0.018, 0.008, 0);
    const X = V(1, 0, 0), UP = V(0, 1, 0);
    const pose = () => ({ p: V(), q: new THREE.Quaternion(), tilt: 0 });
    const from = pose(), rest = pose(), table = pose(), held = pose();
    const dir = V(), up = V(), across = V(), point = V(), aimAt = V(), base = V(), grip = V(), basis = new THREE.Matrix4();
    let generation = 0, actor = null, holder = null, jobs = [];

    // A contact shadow that stays under the gun and shrinks as it is lifted.
    const under = stage.contactShadow?.(0.1);
    if (under) scene.add(under);
    function ground() {
      if (!under) return;
      const lifted = Math.max(0, root.position.y - (TABLE_Y + 0.036));
      under.visible = lifted < 0.3;
      under.position.set(root.position.x, TABLE_Y + 0.004, root.position.z);
      const size = 0.3 * Math.max(0.2, 1 - lifted * 2.5);
      under.scale.set(size, 1, size);
    }
    // Where the hand is: the characters follow this vector.
    function follow() {
      ground();
      grip.copy(GRIP).applyAxisAngle(X, lying.rotation.x).multiplyScalar(SIZE).applyQuaternion(root.quaternion).add(root.position);
    }
    // Lying flat on the felt.
    function flat(position, yaw, out) {
      out.p.copy(position);
      out.q.setFromAxisAngle(UP, yaw);
      out.tilt = -HALF;
      return out;
    }
    // Upright in a hand at `hand`, barrel toward `target`.
    function aimed(hand, target, out) {
      dir.subVectors(target, hand).normalize();
      up.copy(UP).addScaledVector(dir, -dir.y).normalize();
      across.crossVectors(dir, up);
      out.q.setFromRotationMatrix(basis.makeBasis(dir, up, across));
      out.p.copy(GRIP).multiplyScalar(SIZE).applyQuaternion(out.q).negate().add(hand);
      out.tilt = 0;
      return out;
    }
    function take() {
      from.p.copy(root.position);
      from.q.copy(root.quaternion);
      from.tilt = lying.rotation.x;
    }
    function move(to, seconds, done) {
      const goal = pose();
      goal.p.copy(to.p); goal.q.copy(to.q); goal.tilt = to.tilt;
      let started = false;
      jobs.push(tween(seconds, k => {
        if (!started) { started = true; take(); }
        root.position.lerpVectors(from.p, goal.p, k);
        root.quaternion.slerpQuaternions(from.q, goal.q, k);
        lying.rotation.x = from.tilt + (goal.tilt - from.tilt) * k;
        follow();
      }, { done }));
    }
    function at(seconds, fn) {
      const gen = generation;
      jobs.push(kit.after(seconds, () => { if (gen === generation) fn(); }));
    }
    function halt() {
      generation++;
      for (const job of jobs) kit.cancel(job);
      jobs = [];
      audio?.stop('revolver-spin', 180);
    }
    function release() {
      if (holder !== null) actor?.holdGun(holder, null);
      holder = null;
    }
    function spin(seconds) {
      audio?.play('revolver-spin');
      const start = cylinder.rotation.x;
      jobs.push(tween(seconds, k => { cylinder.rotation.x = start + k * Math.PI * (stage.isStill() ? 0.33 : 5); }, { ease: kit.easeOut }));
    }
    // The hammer comes back, the room closes in and the hand trembles with a hesitant dip before the shot.
    function cock(focus) {
      audio?.play('metal-cock');
      audio?.heartbeat(true);
      jobs.push(tween(0.18, k => { hammer.rotation.z = k * 0.75; }));
      stage.focus(focus, 0.06, 0.85);
      if (stage.isStill()) return;
      base.copy(root.position);
      jobs.push(tween(4, (_, k) => {
        const s = k * 4;
        // Brief suspenseful hesitation dip around 0.45s..1.05s after cocking, then steadies.
        const dip = s > 0.4 && s < 1.1 ? Math.sin(((s - 0.4) / 0.7) * Math.PI) * 0.022 : 0;
        const jitter = s > 0.35 && s < 1.15 ? 1.45 : 1;
        root.position.set(
          base.x + Math.sin(s * 57) * 0.0032 * jitter,
          base.y - dip + Math.sin(s * 43) * 0.0026 * jitter,
          base.z + Math.cos(s * 51) * 0.0022 * jitter
        );
        follow();
      }, { ease: k => k }));
    }

    // An opponent: reach, lift in front of chest, spin cylinder, then slowly raise OUTSIDE their temple (zero head clipping!).
    function armOther(local, focus) {
      const pointing = (x, y, z, target, seconds, phase) => {
        actor.seatPoint(local, x, y, z, point);
        actor.holdGun(local, grip, phase);
        move(aimed(point, target, held), seconds);
      };
      move(table, 0.38);
      follow();
      actor.holdGun(local, grip, 'reach');
      at(BEATS.lift, () => pointing(0.38, 1.04, 0.44, actor.seatPoint(local, 0.62, 1.38, 0.40, aimAt), 0.36, 'reach'));
      at(BEATS.spin, () => spin(BEATS.raise - BEATS.spin));
      // Grip cleanly outside the right shoulder/head (x=0.92), barrel (0.45m) stops safely clear of mask/cheek!
      at(BEATS.raise, () => pointing(0.92, 1.42, 0.22, actor.seatPoint(local, 0.26, 1.44, 0.14, aimAt), 0.42, 'self'));
      at(BEATS.hush, () => audio?.stop('revolver-spin', 180));
      at(BEATS.cock, () => cock(focus));
    }
    // You: comfortable arm's-length lower-right FPS pickup & spin, then slowly turns inward toward your face.
    function armSelf(focus) {
      const still = stage.isStill();
      move(table, 0.22, () => {
        point.copy(stage.anchor(0.28, -0.20, 0.96).position);
        aimAt.copy(stage.anchor(-0.22, -0.04, 0.94).position);
        aimed(point, aimAt, held);
        actor.holdGun(0, grip, 'reach');
        move(held, still ? 0.15 : 0.42);
      });
      at(BEATS.selfSpin, () => spin(BEATS.selfRaise - BEATS.selfSpin));
      at(BEATS.selfRaise, () => {
        point.copy(stage.anchor(0.24, -0.14, 0.90).position);
        aimAt.copy(stage.camera.position);
        aimAt.x += 0.06;
        aimAt.y -= 0.04;
        aimed(point, aimAt, held);
        actor.holdGun(0, grip, 'self');
        move(held, still ? 0.15 : 0.42);
      });
      at(BEATS.selfHush, () => audio?.stop('revolver-spin', 180));
      at(BEATS.selfCock, () => cock(focus));
    }

    flat(REST, REST_YAW, rest);
    root.position.copy(rest.p);
    root.quaternion.copy(rest.q);
    follow();

    return {
      // `local` is the seat on this screen (0 is you), `chair` its position, `folk` the characters.
      arm(local, chair, folk, focus = chair) {
        halt();
        release();
        actor = folk;
        holder = local;
        hammer.rotation.z = 0;
        audio?.duck(true);
        point.copy(chair).setY(0).normalize();
        const yaw = Math.atan2(point.x, point.z);                   // lies across the line to the chair
        flat(point.multiplyScalar(local ? 0.64 : 0.6).setY(TABLE_Y + 0.036), yaw, table);
        if (local) armOther(local, focus);
        else armSelf(focus);
      },
      fire(live) {
        const shooter = holder;
        halt();
        audio?.heartbeat(false);
        jobs.push(tween(0.06, k => { hammer.rotation.z = 0.75 * (1 - k); }));
        cylinder.rotation.x += Math.PI / 3;
        root.updateWorldMatrix(true, true);
        const muzzle = lying.localToWorld(MUZZLE.clone());
        base.copy(root.position);
        const still = stage.isStill();
        if (live) {
          audio?.play('revolver-bang');
          stage.flash(muzzle);
          stage.shake(shooter === 0 ? 0.55 : 0.25);
          stage.puff(muzzle);
        } else audio?.dryClick();
        // Recoil, or the small flinch of an empty chamber.
        const kick = still ? 0 : live ? 0.07 : 0.012;
        jobs.push(tween(live ? 0.3 : 0.14, (_, k) => {
          root.position.copy(base);
          root.position.y += Math.sin(Math.PI * k) * kick;
          follow();
        }));
        at(live ? 0.4 : 0.95, () => {
          move(table, live ? 0.3 : 0.6, release);
        });
      },
      rest() {
        halt();
        release();
        audio?.heartbeat(false);
        audio?.duck(false);
        hammer.rotation.z = 0;
        move(rest, stage.isStill() ? 0.15 : 0.6);
      },
      // Unit vector along the barrel, for tests and debugging.
      barrel: out => out.set(1, 0, 0).applyAxisAngle(X, lying.rotation.x).applyQuaternion(root.quaternion),
      muzzle: out => {
        root.updateWorldMatrix(true, true);
        return (out || new THREE.Vector3()).copy(MUZZLE).applyMatrix4(lying.matrixWorld);
      },
      debug: () => ({ position: root.position.toArray(), holder, cylinder: CYLINDER.clone().applyQuaternion(root.quaternion).toArray() }),
    };
  }

  globalThis.TavernRevolver = Object.freeze({ create, BEATS });
})();
