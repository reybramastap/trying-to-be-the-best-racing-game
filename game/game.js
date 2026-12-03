'use strict';
// Turbo Oval Racing — original top-down racing game.
// No external assets. All drawing is Canvas 2D. Sound is WebAudio only.

var canvas = document.getElementById('game');
var ctx = canvas.getContext('2d');
var W = 960, H = 640;

// ---- Track: an ellipse loop, sampled as 720 centreline points ----
var CX = 480, CY = 320, RX = 360, RY = 230, ROAD_W = 84, ROAD_HALF = ROAD_W / 2;
var NPTS = 720;
var START_ANGLE = -Math.PI / 2; // top of the oval = start/finish
var pts = [];
for (var i = 0; i < NPTS; i++) {
  var a = START_ANGLE + (i / NPTS) * Math.PI * 2;
  pts.push({ x: CX + RX * Math.cos(a), y: CY + RY * Math.sin(a), angle: a });
}
function trackPoint(i) { return pts[((i % NPTS) + NPTS) % NPTS]; }
function nearestOnTrack(x, y) {
  var best = 0, bestD = Infinity;
  for (var i = 0; i < NPTS; i++) {
    var dx = x - pts[i].x, dy = y - pts[i].y, d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = i; }
  }
  return { idx: best, dist: Math.sqrt(bestD) };
}

// Checkpoints at 0%, 25%, 50%, 75% of the loop. A lap only counts
// when they are passed in order, so cutting across the grass cannot cheat a lap.
var CP_IDX = [0, 180, 360, 540];
var TOTAL_LAPS = 3;

// ---- Deterministic decorations (seeded, so every load looks the same) ----
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
var rand = mulberry32(20261202);
var trees = [], speckles = [], cones = [];
for (var s = 0; s < 260; s++) speckles.push({ x: rand() * W, y: rand() * H, r: 1 + rand() * 2 });
for (var t = 0; t < 48; t++) {
  var tx = 20 + rand() * (W - 40), ty = 20 + rand() * (H - 40);
  if (nearestOnTrack(tx, ty).dist > 105) trees.push({ x: tx, y: ty, r: 12 + rand() * 10 });
}
for (var c = 0; c < 10; c++) {
  var p = trackPoint(Math.floor(rand() * NPTS));
  var off = (rand() > 0.5 ? 1 : -1) * (ROAD_HALF + 16);
  cones.push({ x: p.x, y: p.y + off * 0.4, r: 6 });
}

// ---- Car / race state ----
var car = { x: pts[0].x, y: pts[0].y, angle: 0, speed: 0 };
var keys = {};
var state = 'menu'; // menu | countdown | racing | finished
var lap = 1, nextCp = 1, lapStart = 0, raceStart = 0, bestLap = null;
var lastLapMs = null, totalMs = 0, offTrack = false;
var particles = [];
var countdownEnd = 0, countdownShown = '';
var muted = false, audioCtx = null, engineOsc = null, engineGain = null;

var lapEl = document.getElementById('lap');
var timeEl = document.getElementById('time');
var lapTimeEl = document.getElementById('lapTime');
var bestLapEl = document.getElementById('bestLap');
var speedEl = document.getElementById('speed');
var menuEl = document.getElementById('menu');
var cdEl = document.getElementById('countdown');
var finishEl = document.getElementById('finish');
var muteBtn = document.getElementById('muteBtn');

function fmt(ms) {
  if (ms === null || ms === undefined || isNaN(ms)) return '--:--.-';
  var m = Math.floor(ms / 60000), s = Math.floor((ms % 60000) / 1000), t = Math.floor((ms % 1000) / 100);
  return (m < 10 ? '0' + m : '' + m) + ':' + (s < 10 ? '0' + s : '' + s) + '.' + t;
}
function showPanel(name) {
  menuEl.classList.toggle('hidden', name !== 'menu');
  cdEl.classList.toggle('hidden', name !== 'countdown');
  finishEl.classList.toggle('hidden', name !== 'finish');
}

// ---- Sound (WebAudio, no files) ----
function ensureAudio() {
  if (audioCtx) return;
  try {
    var AC = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AC();
    engineOsc = audioCtx.createOscillator();
    engineGain = audioCtx.createGain();
    engineOsc.type = 'sawtooth';
    engineOsc.frequency.value = 60;
    engineGain.gain.value = 0;
    var filter = audioCtx.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 900;
    engineOsc.connect(filter); filter.connect(engineGain); engineGain.connect(audioCtx.destination);
    engineOsc.start();
  } catch (e) { audioCtx = null; }
}
function beep(freq, dur) {
  if (!audioCtx || muted) return;
  try {
    var o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = 'sine'; o.frequency.value = freq;
    g.gain.setValueAtTime(0.12, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
    o.connect(g); g.connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + dur);
  } catch (e) {}
}
function updateEngineSound() {
  if (!audioCtx || !engineGain) return;
  var target = (state === 'racing' && !muted) ? 0.035 : 0;
  engineGain.gain.value = target;
  if (engineOsc) engineOsc.frequency.value = 55 + Math.abs(car.speed) * 0.45;
}
function toggleMute() {
  muted = !muted;
  muteBtn.textContent = muted ? '🔇 Sound: Off' : '🔊 Sound: On';
  updateEngineSound();
}

// ---- Race control ----
function resetCar() {
  car.x = pts[0].x; car.y = pts[0].y; car.angle = 0; car.speed = 0;
  lap = 1; nextCp = 1; bestLap = null; lastLapMs = null; totalMs = 0;
  particles = [];
}
function startRace() {
  ensureAudio();
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  resetCar();
  state = 'countdown';
  countdownEnd = performance.now() + 3100;
  countdownShown = '';
  showPanel('countdown');
  beep(440, 0.15);
}
function finishRace() {
  state = 'finished';
  totalMs = performance.now() - raceStart;
  document.getElementById('finishStats').textContent =
    'Total time: ' + fmt(totalMs) + '  ·  Laps: ' + TOTAL_LAPS + '  ·  Top speed reached, all checkpoints cleared.';
  document.getElementById('finishBest').textContent = 'Best lap: ' + fmt(bestLap);
  showPanel('finish');
  beep(880, 0.4);
  for (var i = 0; i < 80; i++) {
    particles.push({ x: car.x, y: car.y, vx: (Math.random() - 0.5) * 300, vy: (Math.random() - 0.5) * 300, life: 1.2, color: ['#ffd23f', '#e63946', '#2ec4b6', '#ffffff'][i % 4], size: 3 + Math.random() * 4 });
  }
  updateEngineSound();
}
function completeLap(now) {
  var lapMs = now - lapStart;
  lastLapMs = lapMs;
  if (bestLap === null || lapMs < bestLap) bestLap = lapMs;
  beep(660, 0.25);
  if (lap >= TOTAL_LAPS) { finishRace(); return; }
  lap++;
  lapStart = now;
  nextCp = 1;
}

// ---- Input ----
window.addEventListener('keydown', function (e) {
  var k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].indexOf(k) !== -1) e.preventDefault();
  keys[k] = true;
  if (k === ' ' || k === 'enter') {
    if (state === 'menu' || state === 'finished') startRace();
  }
  if (k === 'm') toggleMute();
});
window.addEventListener('keyup', function (e) { keys[e.key.toLowerCase()] = false; });
document.getElementById('startBtn').addEventListener('click', startRace);
document.getElementById('restartBtn').addEventListener('click', startRace);
muteBtn.addEventListener('click', toggleMute);

// ---- Physics / progress ----
function update(dt) {
  if (state !== 'racing') return;
  var up = keys['arrowup'] || keys['w'];
  var down = keys['arrowdown'] || keys['s'];
  var left = keys['arrowleft'] || keys['a'];
  var right = keys['arrowright'] || keys['d'];

  var near = nearestOnTrack(car.x, car.y);
  offTrack = near.dist > ROAD_HALF + 8;
  var maxSpeed = offTrack ? 150 : 385;
  var accel = 300, brake = 520;

  if (up) car.speed += accel * dt;
  else if (down) { car.speed -= (car.speed > 5 ? brake : 180) * dt; }
  else { // drag / rolling resistance
    car.speed -= car.speed * (offTrack ? 1.6 : 0.45) * dt;
    if (Math.abs(car.speed) < 4) car.speed = 0;
  }
  if (offTrack) car.speed -= car.speed * 0.9 * dt;
  if (car.speed > maxSpeed) car.speed = maxSpeed;
  if (car.speed < -90) car.speed = -90;

  var steerInput = (left ? -1 : 0) + (right ? 1 : 0);
  if (steerInput !== 0 && Math.abs(car.speed) > 5) {
    var dir = car.speed >= 0 ? 1 : -1;
    var grip = Math.min(1, Math.abs(car.speed) / 170);
    car.angle += steerInput * 2.7 * grip * dir * dt;
    if (Math.abs(car.speed) > 240 && Math.random() < 0.35) {
      particles.push({ x: car.x - Math.cos(car.angle) * 14, y: car.y - Math.sin(car.angle) * 14, vx: (Math.random() - 0.5) * 40, vy: (Math.random() - 0.5) * 40, life: 0.5, color: '#cfd6de', size: 3 });
    }
  }

  car.x += Math.cos(car.angle) * car.speed * dt;
  car.y += Math.sin(car.angle) * car.speed * dt;
  if (car.x < 16) { car.x = 16; car.speed *= 0.5; }
  if (car.x > W - 16) { car.x = W - 16; car.speed *= 0.5; }
  if (car.y < 16) { car.y = 16; car.speed *= 0.5; }
  if (car.y > H - 16) { car.y = H - 16; car.speed *= 0.5; }

  if (offTrack && Math.abs(car.speed) > 40 && Math.random() < 0.5) {
    particles.push({ x: car.x, y: car.y, vx: (Math.random() - 0.5) * 50, vy: (Math.random() - 0.5) * 50, life: 0.7, color: '#8a6d3b', size: 4 });
  }

  // Checkpoints in order
  var cp = trackPoint(CP_IDX[nextCp]);
  var cdx = car.x - cp.x, cdy = car.y - cp.y;
  if (cdx * cdx + cdy * cdy < 90 * 90) {
    if (nextCp === 0) { // crossed start/finish after all checkpoints
      completeLap(performance.now());
    } else {
      nextCp++;
      if (nextCp >= CP_IDX.length) nextCp = 0;
      beep(520, 0.08);
    }
  }
}

// ---- Drawing ----
function drawTrack() {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (var i = 1; i < NPTS; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.strokeStyle = '#d9c27a'; ctx.lineWidth = ROAD_W + 20; ctx.stroke(); // sand border
  ctx.strokeStyle = '#f1f1f1'; ctx.lineWidth = ROAD_W + 8; ctx.stroke();  // white edge
  ctx.strokeStyle = '#3a3f4a'; ctx.lineWidth = ROAD_W; ctx.stroke();       // asphalt
  ctx.strokeStyle = '#454b59'; ctx.lineWidth = ROAD_W - 14; ctx.stroke(); // inner asphalt
  ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 3;
  ctx.setLineDash([18, 18]); ctx.stroke();
  ctx.setLineDash([]);
}
function drawStartLine() {
  // Chequered line across the road at the top (start point = pts[0]).
  for (var r = 0; r < 11; r++) {
    for (var c = 0; c < 2; c++) {
      ctx.fillStyle = ((r + c) % 2 === 0) ? '#ffffff' : '#111111';
      ctx.fillRect(472 + c * 8, 48 + r * 8, 8, 8);
    }
  }
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 13px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('START / FINISH', 480, 38);
}
function drawCar() {
  ctx.save();
  ctx.translate(car.x, car.y);
  ctx.rotate(car.angle);
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(-16, -9, 38, 22);
  ctx.fillStyle = '#111111'; // wheels
  ctx.fillRect(-12, -13, 9, 6); ctx.fillRect(6, -13, 9, 6);
  ctx.fillRect(-12, 7, 9, 6); ctx.fillRect(6, 7, 9, 6);
  ctx.fillStyle = '#e63946'; // body — bright red, unmistakable on grey
  ctx.beginPath();
  ctx.roundRect(-18, -10, 36, 20, 6);
  ctx.fill();
  ctx.fillStyle = '#ffd23f'; // racing stripe
  ctx.fillRect(-4, -10, 8, 20);
  ctx.fillStyle = '#bde0fe'; // windshield + rear window
  ctx.fillRect(6, -7, 6, 14);
  ctx.fillRect(-14, -7, 4, 14);
  ctx.fillStyle = '#ffe66d'; // headlights
  ctx.fillRect(16, -8, 3, 4); ctx.fillRect(16, 4, 3, 4);
  ctx.restore();
}
function draw() {
  // Grass
  ctx.fillStyle = '#2f9e44';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(0,0,0,0.08)';
  for (var i = 0; i < speckles.length; i++) {
    ctx.beginPath(); ctx.arc(speckles[i].x, speckles[i].y, speckles[i].r, 0, Math.PI * 2); ctx.fill();
  }
  // Infield: lighter green + a small lake / sand patch for visual identity
  ctx.fillStyle = '#37b24d';
  ctx.beginPath(); ctx.ellipse(CX, CY, RX - 95, RY - 85, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#4cc9f0';
  ctx.beginPath(); ctx.ellipse(CX - 110, CY + 40, 62, 34, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 22px Arial, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('TURBO OVAL', CX + 90, CY - 10);
  ctx.font = '14px Arial, sans-serif';
  ctx.fillText('3 laps  •  stay on the road', CX + 90, CY + 14);

  drawTrack();
  drawStartLine();

  // Trees and cones
  for (var ti = 0; ti < trees.length; ti++) {
    ctx.fillStyle = '#7a4a21'; ctx.fillRect(trees[ti].x - 2, trees[ti].y - 2, 4, 6);
    ctx.fillStyle = '#1b7a2e';
    ctx.beginPath(); ctx.arc(trees[ti].x, trees[ti].y - 8, trees[ti].r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#2b9e44';
    ctx.beginPath(); ctx.arc(trees[ti].x - 5, trees[ti].y - 12, trees[ti].r * 0.6, 0, Math.PI * 2); ctx.fill();
  }
  for (var ci = 0; ci < cones.length; ci++) {
    ctx.fillStyle = '#ff6d00';
    ctx.beginPath(); ctx.moveTo(cones[ci].x, cones[ci].y - 8); ctx.lineTo(cones[ci].x - 6, cones[ci].y + 5); ctx.lineTo(cones[ci].x + 6, cones[ci].y + 5); ctx.closePath(); ctx.fill();
  }
  // Next-checkpoint arrow hint
  if (state === 'racing') {
    var cp = trackPoint(CP_IDX[nextCp]);
    ctx.fillStyle = '#ffd23f';
    ctx.font = 'bold 13px Arial, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(nextCp === 0 ? '▼ FINISH' : '▼ CHECKPOINT ' + nextCp, cp.x, cp.y - ROAD_HALF - 12);
  }
  // Particles
  for (var pi = 0; pi < particles.length; pi++) {
    var p = particles[pi];
    ctx.globalAlpha = Math.max(0, p.life);
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
  }
  ctx.globalAlpha = 1;

  drawCar();

  if (state === 'racing' && offTrack) {
    ctx.fillStyle = '#ffd23f';
    ctx.font = 'bold 20px Arial, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('⚠ OFF TRACK — SLOW!', 480, 610);
  }
}

// ---- HUD + main loop ----
function updateHUD(now) {
  lapEl.textContent = Math.min(lap, TOTAL_LAPS) + ' / ' + TOTAL_LAPS;
  speedEl.textContent = Math.round(Math.abs(car.speed) * 0.45) + ' km/h';
  if (state === 'racing' || state === 'finished') {
    timeEl.textContent = fmt(now - raceStart);
    lapTimeEl.textContent = fmt(now - lapStart);
  } else if (state === 'menu') {
    timeEl.textContent = '00:00.0'; lapTimeEl.textContent = '00:00.0';
  }
  bestLapEl.textContent = fmt(bestLap);
}
var last = performance.now();
function loop(now) {
  var dt = Math.min(0.033, (now - last) / 1000);
  last = now;

  if (state === 'countdown') {
    var remain = countdownEnd - now;
    var label = remain > 2100 ? '3' : remain > 1100 ? '2' : remain > 100 ? '1' : 'GO!';
    if (label !== countdownShown) {
      countdownShown = label;
      cdEl.textContent = label;
      beep(label === 'GO!' ? 880 : 440, 0.15);
    }
    if (remain <= 0) {
      state = 'racing';
      raceStart = now; lapStart = now;
      showPanel('none');
    }
  }
  update(dt);
  for (var i = particles.length - 1; i >= 0; i--) {
    var p = particles[i];
    p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt;
    if (p.life <= 0) particles.splice(i, 1);
  }
  draw();
  updateHUD(now);
  updateEngineSound();
  requestAnimationFrame(loop);
}
// Debug / test hook only — lets a harness read car + track state.
// Harmless in normal play; nothing in the game reads it.
if (typeof window !== 'undefined') {
  window.__turbo = { car: car, pts: pts, nearestOnTrack: nearestOnTrack };
}

showPanel('menu');
requestAnimationFrame(loop);
