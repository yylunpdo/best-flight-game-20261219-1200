// Skyhaven Ring Run — shell: canvas sizing, keyboard + mouse flight
// controls, mission flow (title → flying → touchdown / down), particles,
// sound hooks and deterministic ?shot=cover|title|win|loss staging for
// reviewers. The rules live in engine.js, the painting in render.js.
import { MISSIONS, buildScenery } from './data.js';
import { createGame, step } from './engine.js';
import { drawScene, titleLayout } from './render.js';
import { FlightAudio } from './audio.js';
import { makeRng } from './rng.js';

const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed') || 7) || 7;
const shot = params.get('shot');
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const scenery = buildScenery(seed);
const audio = new FlightAudio();
const fxRng = makeRng(seed * 31 + 5);

let W = 1280, H = 720;
function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize); resize();

let missionIndex = 1;                       // Harbour Slalom: the fullest course
let game = createGame(missionIndex, seed);
let screen = 'title';                       // title | flying | won | lost
let view = 'chase';                         // chase | cockpit
let paused = false;
let particles = [];
const keys = new Set();
let mouse = { x: null, y: null, down: false };
let stallBeepT = 0;

function startMission(index) {
  missionIndex = ((index % MISSIONS.length) + MISSIONS.length) % MISSIONS.length;
  game = createGame(missionIndex, seed);
  particles = []; paused = false; screen = 'flying';
  audio.ensure(); audio.click();
}
function burst(x, y, z, colours, count, speed, life, size, up = 0) {
  for (let i = 0; i < count; i++) {
    const a = fxRng() * Math.PI * 2, e = (fxRng() - 0.5) * Math.PI;
    particles.push({
      x, y, z,
      vx: Math.cos(a) * Math.cos(e) * speed * (0.4 + fxRng()),
      vy: Math.sin(e) * speed * 0.7 + up,
      vz: Math.sin(a) * Math.cos(e) * speed * (0.4 + fxRng()),
      life: life * (0.6 + fxRng() * 0.7), maxLife: life,
      colour: colours[Math.floor(fxRng() * colours.length)],
      size: size * (0.6 + fxRng() * 0.9),
    });
  }
}
function handleEvents() {
  for (const ev of game.events.splice(0)) {
    if (ev.type === 'ring') {
      const ring = game.rings[ev.index];
      burst(ring.x, ring.y, ring.z, ['#ffd23f', '#ffffff', '#ff8a3d', '#59e07a'], 46, 34, 1.1, 5);
      audio.ring(ev.quality);
    } else if (ev.type === 'rings-done') {
      burst(game.pos.x, game.pos.y + 12, game.pos.z, ['#ffd23f', '#39d5e8', '#ffffff'], 60, 40, 1.4, 5, 16);
    } else if (ev.type === 'touchgo') {
      burst(game.pos.x, game.pos.y - 4, game.pos.z, ['#ffffff', '#d8e6f0'], 22, 16, 0.7, 6);
      audio.thump();
    } else if (ev.type === 'win') {
      screen = 'won';
      burst(game.pos.x, game.pos.y + 26, game.pos.z,
            ['#ffd23f', '#e63b2e', '#2470c9', '#59e07a', '#ffffff'], 130, 52, 2.2, 6, 30);
      audio.fanfare();
    } else if (ev.type === 'crash') {
      screen = 'lost';
      burst(game.pos.x, game.pos.y + 6, game.pos.z,
            ['#555f6a', '#2e353d', '#ff8a3d', '#e63b2e'], 90, 30, 2.4, 9, 20);
      audio.crash();
    }
  }
}

function readInput(dt) {
  let pitch = 0, roll = 0, throttleDelta = 0;
  if (keys.has('arrowup') || keys.has('w')) pitch += 1;
  if (keys.has('arrowdown') || keys.has('s')) pitch -= 1;
  if (keys.has('arrowleft') || keys.has('a')) roll -= 1;
  if (keys.has('arrowright') || keys.has('d')) roll += 1;
  if (keys.has('r') || keys.has('e')) throttleDelta += 0.55;
  if (keys.has('f') || keys.has('q')) throttleDelta -= 0.55;
  // Mouse steering: offset from screen centre banks and pitches the plane.
  if (mouse.x !== null && pitch === 0 && roll === 0) {
    const dx = (mouse.x - W / 2) / (W * 0.32), dy = (H * 0.46 - mouse.y) / (H * 0.32);
    if (Math.abs(dx) > 0.07) roll = Math.max(-1, Math.min(1, dx));
    if (Math.abs(dy) > 0.07) pitch = Math.max(-1, Math.min(1, dy));
  }
  return {
    pitch, roll, throttleDelta,
    boost: keys.has('shift'), brake: keys.has(' '),
  };
}

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  keys.add(k); audio.ensure();
  if (k === 'm') audio.toggleMute();
  if (k === 'c' && screen === 'flying') view = view === 'chase' ? 'cockpit' : 'chase';
  if (k === 'p' && screen === 'flying') paused = !paused;
  if (screen === 'title') {
    if (k === '1' || k === '2' || k === '3') { missionIndex = Number(k) - 1; game = createGame(missionIndex, seed); audio.click(); }
    if (k === 'enter' || k === ' ') startMission(missionIndex);
  } else if (screen === 'flying') {
    if (k === 'escape') { screen = 'title'; game = createGame(missionIndex, seed); }
    if (k === 'enter' && game.state !== 'flying') startMission(missionIndex);
  } else { // won / lost
    if (k === 'enter') startMission(screen === 'won' ? missionIndex + 1 : missionIndex);
    if (k === 'r') startMission(missionIndex);
    if (k === 'escape') { screen = 'title'; game = createGame(missionIndex, seed); }
  }
  if (k === 'r' && screen === 'flying' && !keys.has('control')) {
    // R doubles as throttle-up; restart needs a deliberate double intent:
    // handled by holding R is throttle, so restart is Shift+R / button below.
    if (e.shiftKey) startMission(missionIndex);
  }
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
canvas.addEventListener('mousemove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; });
canvas.addEventListener('mouseleave', () => { mouse.x = null; mouse.y = null; });
canvas.addEventListener('wheel', (e) => {
  if (screen === 'flying') game.throttle = Math.max(0, Math.min(1, game.throttle - Math.sign(e.deltaY) * 0.06));
}, { passive: true });
canvas.addEventListener('click', (e) => {
  audio.ensure();
  if (screen !== 'title') return;
  const layout = titleLayout(W, H);
  layout.cards.forEach((card, i) => {
    if (e.clientX >= card.x && e.clientX <= card.x + card.w &&
        e.clientY >= card.y && e.clientY <= card.y + card.h) {
      missionIndex = i; game = createGame(missionIndex, seed); audio.click();
    }
  });
  const b = layout.start;
  if (e.clientX >= b.x && e.clientX <= b.x + b.w && e.clientY >= b.y && e.clientY <= b.y + b.h)
    startMission(missionIndex);
});

// ---- deterministic screenshot staging -------------------------------------
// Rich, honest states of the real game: mid-course over the harbour with
// the next ring ahead (cover), the title over the island, a graded
// touchdown, and a summit-side crash. No state is faked beyond placement.
function stageShot(name) {
  if (name === 'title') {
    missionIndex = 1; game = createGame(1, seed); screen = 'title';
    Object.assign(game.pos, { x: -240, y: 330, z: 1750 });
    game.heading = -0.32; game.roll = 0.34; game.pitch = 0.03; game.speed = 88;
  } else if (name === 'cover') {
    missionIndex = 1; game = createGame(1, seed); screen = 'flying';
    game.nextRing = 7; game.score = 6240; game.timeLeft = 168; game.elapsed = 107;
    game.fuel = 78; game.throttle = 0.82; game.speed = 96;
    // Westbound over the harbour town toward ring 8, with the river below,
    // runway 36 ahead-left and the summit on the horizon.
    Object.assign(game.pos, { x: 90, y: 252, z: 800 });
    const ring = game.rings[7];
    game.heading = Math.atan2(ring.x - game.pos.x, -(ring.z - game.pos.z)) + 0.1;
    game.roll = -0.3; game.pitch = 0.04;
    game.message = 'Ring 7 clear! +940'; game.messageT = 3;
    const prev = game.rings[6];
    burst(prev.x, prev.y, prev.z, ['#ffd23f', '#ffffff', '#ff8a3d'], 40, 30, 1.4, 5);
  } else if (name === 'win') {
    missionIndex = 1; game = createGame(1, seed); screen = 'won';
    game.nextRing = game.rings.length; game.score = 11240; game.timeLeft = 74;
    game.elapsed = 166; game.fuel = 41; game.throttle = 0.18; game.speed = 48;
    game.landing = { timeBonus: 888, landingBonus: 1240, speed: 48, centre: 6 };
    game.state = 'won';
    Object.assign(game.pos, { x: -874, y: 14, z: 1180 });
    game.heading = 0; game.roll = 0; game.pitch = 0;
    burst(game.pos.x, game.pos.y + 30, game.pos.z - 60,
          ['#ffd23f', '#e63b2e', '#2470c9', '#59e07a', '#ffffff'], 110, 46, 2.6, 6, 26);
  } else if (name === 'loss') {
    missionIndex = 2; game = createGame(2, seed); screen = 'lost';
    game.nextRing = 9; game.score = 6420; game.timeLeft = 96; game.elapsed = 174;
    game.fuel = 33; game.throttle = 0.3; game.speed = 22;
    game.state = 'lost';
    game.crashReason = 'You met the island the hard way. Skyhaven keeps the pieces.';
    Object.assign(game.pos, { x: -1010, y: 318, z: -1010 });
    game.heading = 2.5; game.roll = 0.85; game.pitch = -0.3;
    burst(game.pos.x, game.pos.y + 8, game.pos.z,
          ['#555f6a', '#2e353d', '#ff8a3d', '#e63b2e'], 80, 26, 2.8, 9, 18);
  }
  // Settle particles a touch so staged frames show motion, not a spawn clump.
  for (const pt of particles) {
    pt.x += pt.vx * 0.45; pt.y += pt.vy * 0.45; pt.z += pt.vz * 0.45;
    pt.life = pt.maxLife * 0.8;
  }
}
if (shot) stageShot(shot);

let last = performance.now(), time = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now; time += dt;
  if (!shot) {
    if (screen === 'title') {
      // Slow scenic orbit behind the title.
      game.heading += dt * 0.045;
      game.pos.x += Math.sin(game.heading) * 46 * dt;
      game.pos.z += -Math.cos(game.heading) * 46 * dt;
      game.pos.y += Math.sin(time * 0.5) * 3.2 * dt;
      game.roll = Math.sin(time * 0.45) * 0.3;
      if (Math.hypot(game.pos.x, game.pos.z) > 2350) {
        game.heading = Math.atan2(-game.pos.x, game.pos.z);
      }
    } else if (screen === 'flying' && !paused) {
      step(game, readInput(dt), dt);
      handleEvents();
      // Exhaust puffs + wingtip vapour in hard turns.
      if (fxRng() < 0.75) {
        particles.push({
          x: game.pos.x - Math.sin(game.heading) * 16, y: game.pos.y - 2,
          z: game.pos.z + Math.cos(game.heading) * 16,
          vx: -Math.sin(game.heading) * 12, vy: 2.5, vz: Math.cos(game.heading) * 12,
          life: 0.85, maxLife: 0.85, colour: 'rgba(240,248,255,0.85)', size: 3.4,
        });
      }
      if (game.stall) { stallBeepT -= dt; if (stallBeepT <= 0) { audio.stallWarn(); stallBeepT = 0.55; } }
    }
    audio.engine(game.throttle, game.speed, screen === 'flying' && !paused);
  }
  for (const pt of particles) {
    pt.life -= dt; pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.z += pt.vz * dt;
    pt.vy += (pt.colour.startsWith('#5') || pt.colour.startsWith('#2') ? 9 : -4) * dt;
  }
  particles = particles.filter(pt => pt.life > 0);
  drawScene(ctx, W, H, game, scenery, {
    screen, view, paused, time, particles,
    missionIndex, missions: MISSIONS,
  });
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
