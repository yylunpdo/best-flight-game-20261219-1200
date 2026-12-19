// Skyhaven Ring Run — flight model and mission rules. Pure logic (no DOM),
// stepped by main.js in the browser and by the headless tests in Node:
// throttle/pitch/roll flight with stall, wind, ring threading, terrain and
// water collision, runway landing judgement, scoring and grades.
import { WORLD, MISSIONS, courseFor, heightAt } from './data.js';

export const DEG = Math.PI / 180;
export function headingDeg(h) { return ((h / DEG) % 360 + 360) % 360; }
export function compass(deg) {
  return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];
}

export function createGame(missionIndex = 0, seed = 7) {
  const mission = MISSIONS[missionIndex % MISSIONS.length];
  return {
    mission, missionIndex, seed,
    rings: courseFor(mission), nextRing: 0,
    // Start airborne south of the island, lined up on runway 36 heading.
    pos: { x: WORLD.runway.x, y: 235, z: 2150 },
    heading: 0, pitch: 0.02, roll: 0, speed: 74, throttle: 0.72,
    timeLeft: mission.time, elapsed: 0, score: 0, fuel: 100,
    state: 'flying', // flying | won | lost
    message: 'Thread the golden ring!', messageT: 4,
    stall: false, lastRingQuality: null, landing: null, crashReason: '',
    events: [], windPhase: seed * 1.37,
  };
}

// input: { pitch:-1..1, roll:-1..1, throttleDelta, boost, brake }
export function step(g, input, dt) {
  if (g.state !== 'flying') return g;
  dt = Math.min(dt, 0.05);
  g.elapsed += dt; g.timeLeft -= dt;
  if (g.messageT > 0) g.messageT -= dt;
  if (g.timeLeft <= 0) return lose(g, 'Out of time — the harbour lights came on without you.');

  g.throttle = clamp(g.throttle + (input.throttleDelta || 0) * dt, 0, 1);
  const targetSpeed = 26 + g.throttle * 92 + (input.boost ? 26 : 0) - (input.brake ? 30 : 0)
                      - Math.sin(g.pitch) * 34;               // climb bleeds speed
  g.speed += (targetSpeed - g.speed) * Math.min(1, dt * 0.55);
  g.speed = clamp(g.speed, 12, 168);
  g.fuel = Math.max(0, g.fuel - dt * (0.22 + g.throttle * 0.55));
  if (g.fuel <= 0) g.throttle = Math.max(0, g.throttle - dt * 0.4);

  // Pitch and roll ease toward the pilot's input; roll turns the aircraft.
  const authority = clamp(g.speed / 70, 0.35, 1.25);
  g.pitch += ((input.pitch || 0) * 0.52 - g.pitch) * Math.min(1, dt * 2.6 * authority);
  g.roll += ((input.roll || 0) * 1.05 - g.roll) * Math.min(1, dt * 3.2 * authority);
  g.stall = g.speed < 34;
  if (g.stall) g.pitch -= dt * 0.55;                            // nose drops
  g.heading += Math.sin(g.roll) * 0.62 * authority * dt * (74 / Math.max(38, g.speed));

  // Crosswind with gusts on the harder missions.
  const gust = g.mission.wind * (0.6 + 0.4 * Math.sin(g.elapsed * 0.7 + g.windPhase));
  const vx = Math.sin(g.heading) * Math.cos(g.pitch) * g.speed + gust;
  const vz = -Math.cos(g.heading) * Math.cos(g.pitch) * g.speed + gust * 0.35;
  const vy = Math.sin(g.pitch) * g.speed - (g.stall ? 13 : 0) - Math.abs(Math.sin(g.roll)) * 3.2;
  g.pos.x += vx * dt; g.pos.z += vz * dt; g.pos.y += vy * dt;
  if (g.pos.y > WORLD.ceiling) { g.pos.y = WORLD.ceiling; g.pitch = Math.min(g.pitch, 0); }
  const range = Math.hypot(g.pos.x, g.pos.z);
  if (range > 4300) { // gentle turn-back instead of an invisible wall
    g.message = 'Turn back — Skyhaven is behind you!'; g.messageT = 1.2;
    g.heading += dt * 0.5;
  }

  checkRing(g);
  checkGround(g, vy);
  return g;
}

function checkRing(g) {
  const ring = g.rings[g.nextRing];
  if (!ring) return;
  const d = Math.hypot(g.pos.x - ring.x, g.pos.y - ring.y, g.pos.z - ring.z);
  if (d < ring.r) {
    const quality = Math.max(0, 1 - d / ring.r);              // centre = perfect
    const points = Math.round(400 + quality * 600 + g.speed * 2);
    g.score += points; g.lastRingQuality = quality;
    g.events.push({ type: 'ring', points, quality, index: g.nextRing });
    g.nextRing += 1;
    if (g.nextRing >= g.rings.length) {
      g.message = 'All rings clear — land on runway 36!'; g.messageT = 5;
      g.events.push({ type: 'rings-done' });
    } else {
      g.message = quality > 0.72 ? `Dead centre! +${points}` : `Ring ${g.nextRing} clear! +${points}`;
      g.messageT = 2.6;
    }
  }
}

function onRunway(g) {
  const rw = WORLD.runway;
  return Math.abs(g.pos.x - rw.x) < rw.width / 2 + 14 && g.pos.z > rw.z0 - 40 && g.pos.z < rw.z1 + 40;
}
function checkGround(g, vy) {
  const ground = Math.max(0, heightAt(g.pos.x, g.pos.z));
  // Ground-effect capture: a settled, aligned pass a few metres over the
  // strip counts as touchdown instead of floating past the far threshold.
  const hdg0 = headingDeg(g.heading);
  const aligned0 = hdg0 < 34 || hdg0 > 326 || Math.abs(hdg0 - 180) < 34;
  if (onRunway(g) && aligned0 && vy < 2.5 && vy > -16 && Math.abs(g.roll) < 0.5
      && g.speed < 110 && g.pos.y < ground + 17) {
    g.pos.y = ground + 4.2;
  } else if (g.pos.y > ground + 4.2) return;
  const hdg = headingDeg(g.heading);
  const aligned = hdg < 34 || hdg > 326 || Math.abs(hdg - 180) < 34;
  const gentle = vy > -16 && Math.abs(g.roll) < 0.5 && g.speed < 110;
  if (onRunway(g) && aligned && gentle) {
    if (g.nextRing >= g.rings.length) {
      const timeBonus = Math.round(g.timeLeft) * 12;
      const landingBonus = Math.round(600 + Math.max(0, 60 - Math.abs(g.speed - 52)) * 9
                                      + (1 - Math.abs(g.pos.x - WORLD.runway.x) / 38) * 300);
      g.score += timeBonus + landingBonus;
      g.landing = { timeBonus, landingBonus, speed: g.speed, centre: Math.abs(g.pos.x - WORLD.runway.x) };
      g.state = 'won'; g.events.push({ type: 'win' });
      g.pos.y = ground + 3.2; g.pitch = 0; g.roll = 0;
    } else {
      g.pos.y = ground + 9; g.pitch = Math.max(g.pitch, 0.14); // touch-and-go bounce
      g.score += 150; g.message = 'Touch-and-go! +150 — rings first, hero.'; g.messageT = 2.6;
      g.events.push({ type: 'touchgo' });
    }
    return;
  }
  if (ground <= 0.5) return lose(g, 'You ditched in the bay. The harbour ferry sends its regards.');
  if (onRunway(g) && !aligned) return lose(g, 'Sideways onto runway 36 — the windsock is not impressed.');
  if (onRunway(g) && !gentle) return lose(g, 'Too hot and too steep — the runway ran out of forgiveness.');
  return lose(g, 'You met the island the hard way. Skyhaven keeps the pieces.');
}
function lose(g, reason) {
  g.state = 'lost'; g.crashReason = reason;
  g.pos.y = Math.max(2, Math.min(g.pos.y, Math.max(0, heightAt(g.pos.x, g.pos.z)) + 2));
  g.events.push({ type: 'crash' });
  return g;
}

export function grade(g) {
  const max = g.rings.length * 1150 + 2600;
  const r = g.score / max;
  return r > 0.82 ? 'S' : r > 0.66 ? 'A' : r > 0.5 ? 'B' : r > 0.36 ? 'C' : 'D';
}
export function nextTarget(g) {
  const ring = g.rings[g.nextRing];
  if (ring) return { x: ring.x, y: ring.y, z: ring.z, label: `RING ${g.nextRing + 1}` };
  return { x: WORLD.runway.x, y: 40, z: (WORLD.runway.z0 + WORLD.runway.z1) / 2, label: 'RUNWAY 36' };
}
export function distanceTo(g, t) {
  return Math.hypot(g.pos.x - t.x, g.pos.y - t.y, g.pos.z - t.z);
}
function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
