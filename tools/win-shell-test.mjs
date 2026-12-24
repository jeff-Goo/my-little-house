#!/usr/bin/env node
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WIN = path.join(ROOT, 'desktop', 'win');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('1. C++20 portable core suite compiles cleanly (-Wall -Wextra -Werror) and passes all checks', () => {
  const bin = path.join(os.tmpdir(), `win-core-test-${process.pid}`);
  try {
    execFileSync('clang++', [
      '-std=c++20', '-O2', '-Wall', '-Wextra', '-Werror',
      '-I', path.join(WIN, 'src'),
      path.join(WIN, 'tests', 'win_core_test.cpp'),
      '-o', bin,
    ], { stdio: 'pipe' });
    const out = execFileSync(bin, [], { encoding: 'utf8' });
    assert.match(out, /0 failed/);
    assert.match(out, /ok\s+wall_stage_dsp: matches the Swift original/);
    assert.match(out, /ok\s+homography/);
    assert.match(out, /ok\s+http_proto: WebSocket frames/);
  } finally {
    try { fs.unlinkSync(bin); } catch {}
  }
});

test('2. Every window.houseDesktop action and callback contract is wired in desktop/win/src/', () => {
  const dcomp = read('desktop/win/src/dcomp_shell.cpp');
  const scripts = read('desktop/win/src/wall_scripts.hpp');
  const wasapi = read('desktop/win/src/wasapi_stage.cpp');
  const mainCpp = read('desktop/win/src/main.cpp');

  const actions = [
    'splashPainted', 'startTvShare', 'stopTvShare', 'tvQuality',
    'lockPointer', 'unlockPointer', 'stereo', 'audioStage', 'reading',
    'open', 'navigate', 'park', 'quad', 'fill', 'rect', 'close',
    'back', 'forward', 'reload', 'key', 'syncMedia', 'syncStereo',
  ];
  for (const a of actions) {
    assert.ok(dcomp.includes(`"${a}"`), `Missing action handler in dcomp_shell.cpp: ${a}`);
  }

  const callbacks = [
    'window.housePointerMove', 'window.housePointerClick', 'window.housePointerButton',
    'window.housePointerWheel', 'window.housePointerUnlocked', 'window.houseCheckGl',
    'window.houseImmersion?.relock', 'window.houseStereo?.onWebVinylState',
    'window.houseStereo?.onNativeStatus', 'window.houseAudioStage?.onNativeTap',
    'house:tv-native-stopped', 'house:tv-audio-status', 'nativeState',
  ];
  for (const cb of callbacks) {
    assert.ok(dcomp.includes(cb) || scripts.includes(cb), `Missing callback in Windows shell: ${cb}`);
  }

  // Bridge injects platform: 'windows' and uses window.chrome.webview.postMessage
  assert.ok(scripts.includes("platform: 'windows'"));
  assert.ok(scripts.includes('window.chrome.webview.postMessage'));

  // Blind-audit hardening checks
  assert.ok(dcomp.includes('ensure_stage()'), 'Crash-mute startup repair missing');
  assert.ok(dcomp.includes('set_house_pid('), 'House WebView2 PID tracking missing');
  assert.ok(wasapi.includes('unmute_house()'), 'House msedgewebview2 unmute guard missing');
  assert.ok(mainCpp.includes('47831'), 'Stable first-run port missing');
});

test('3. Windows-aware UI labels keep macOS copy intact while adapting for Windows', () => {
  const stage = read('arcade/audio-stage.js');
  const net = read('arcade/net.js');
  const study = read('arcade/study-screen.js');
  const cinema = read('arcade/cinema.js');

  assert.ok(stage.includes("platform === 'windows'") && stage.includes('需要 Windows 11'));
  assert.ok(stage.includes('需要 macOS 14.2 或更新'));
  assert.ok(net.includes("platform === 'windows'") && net.includes('Windows 小屋') && net.includes('Mac 小屋'));
  assert.ok(study.includes("platform !== 'windows'"));
  assert.ok(cinema.includes("platform === 'windows'") && cinema.includes('Windows 桌面端'));
});

test('4. make-icon.mjs writes a valid 6-size PNG-in-ICO and house.rc/manifest/workflow are sound', () => {
  const icoPath = path.join(os.tmpdir(), `house-test-${process.pid}.ico`);
  try {
    execFileSync('node', [path.join(WIN, 'make-icon.mjs'), icoPath], { stdio: 'pipe' });
    const buf = fs.readFileSync(icoPath);
    assert.equal(buf.readUInt16LE(0), 0);
    assert.equal(buf.readUInt16LE(2), 1); // ICO type
    const count = buf.readUInt16LE(4);
    assert.equal(count, 6, 'Expected 6 icon sizes');
    for (let i = 0; i < count; i++) {
      const off = buf.readUInt32LE(6 + i * 16 + 12);
      assert.deepEqual(buf.subarray(off, off + 4), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    }
  } finally {
    try { fs.unlinkSync(icoPath); } catch {}
  }

  const rc = read('desktop/win/house.rc');
  assert.ok(rc.includes('code_page(65001)'), 'house.rc must declare UTF-8 code page 65001');
  assert.ok(rc.includes('1 ICON "house.ico"'), 'house.rc must embed icon at resource ID 1');

  const manifest = read('desktop/win/app.manifest');
  assert.ok(manifest.includes('PerMonitorV2'));
  assert.ok(manifest.includes('UTF-8'));

  const wf = read('.github/workflows/build-windows.yml');
  assert.ok(wf.includes('windows-latest'));
  assert.ok(wf.includes('desktop/win/build-win.ps1'));
  assert.ok(wf.includes('upload-artifact'));
});

test('5. bundle-arcade.mjs stages and bundles arcade/ cleanly under 2 MB per chunk', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'house-win-bundle-'));
  try {
    execFileSync('node', [path.join(WIN, 'bundle-arcade.mjs'), path.join(ROOT, 'arcade'), tmp], { stdio: 'pipe' });
    const p1 = fs.statSync(path.join(tmp, 'house-part1.js')).size;
    const p2 = fs.statSync(path.join(tmp, 'house-part2.js')).size;
    const css = fs.statSync(path.join(tmp, 'house-bundle.css')).size;
    assert.ok(p1 > 100_000 && p1 < 2 * 1024 * 1024, `house-part1.js out of bounds: ${p1}`);
    assert.ok(p2 > 100_000 && p2 < 2 * 1024 * 1024, `house-part2.js out of bounds: ${p2}`);
    assert.ok(css > 10_000 && css < 512 * 1024, `house-bundle.css out of bounds: ${css}`);
    const html = fs.readFileSync(path.join(tmp, 'index.html'), 'utf8');
    assert.ok(html.includes('house-part1.js') && html.includes('house-part2.js') && html.includes('house-bundle.css'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
