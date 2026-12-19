// Skyhaven Ring Run — world data: the island of Skyhaven, its runway,
// harbour town, three ring missions and every colour the renderer paints.
// Pure data + analytic terrain; no DOM, no network, no dependencies.
import { makeRng, rngRange, rngPick } from './rng.js';

export const WORLD = {
  islandRadius: 2500,      // metres from centre to shoreline
  seaLevel: 0,
  ceiling: 780,            // soft altitude ceiling (m)
  runway: { x: -880, z0: 620, z1: 1580, width: 64, headingDeg: 360 },
  town: { x: 520, z: 760, radius: 520 },
  harbour: { x: 1180, z: 1180 },
  lighthouse: { x: 1680, z: -980 },
};

export const PALETTE = {
  skyTop: '#2b6fd6', skyMid: '#6db7ef', skyLow: '#cdeffd',
  seaDeep: '#1466a8', seaLight: '#2fa3c7', foam: '#eafcff',
  sand: '#f2d492', grassLow: '#57b24a', grassHigh: '#2e7d46',
  forest: '#1f6b3d', rock: '#8a7f72', snow: '#ffffff',
  fieldA: '#e8c85a', fieldB: '#9ccb4e', fieldC: '#d98e4a',
  roofA: '#d9534f', roofB: '#e8833a', roofC: '#7a5fd0', roofD: '#2a9d8f',
  wallA: '#fff3d6', wallB: '#ffd9c2', wallC: '#d6ecff', wallD: '#ffe9f2',
  ringNext: '#ffd23f', ringFuture: '#39d5e8', ringDone: '#59e07a',
  planeBody: '#ffcf3f', planeStripe: '#e63b2e', planeWing: '#2470c9',
  hudInk: '#eaf7ff', hudDim: '#9fd0e8', hudWarn: '#ff5a4e', hudGold: '#ffd23f',
};

// Analytic island height (metres). Rolling hills, a snow-capped summit in
// the north-west, a river valley running to the harbour, and flattened pads
// for the runway and the town so landing and rooftops sit level.
const PEAKS = [
  { x: -1150, z: -1250, h: 430, r: 760 },  // Mount Skyhaven (snow cap)
  { x: 950, z: -1350, h: 300, r: 680 },
  { x: -1750, z: -250, h: 240, r: 620 },
  { x: 1500, z: 150, h: 210, r: 580 },
  { x: -250, z: -650, h: 165, r: 720 },
  { x: 250, z: 250, h: 90, r: 800 },
];
function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
export function heightAt(x, z) {
  const d = Math.hypot(x, z);
  if (d > WORLD.islandRadius + 260) return -14;
  let h = 16 + 22 * Math.sin(x * 0.0016 + 1.7) * Math.cos(z * 0.0014 - 0.6)
        + 12 * Math.sin(x * 0.0042) * Math.sin(z * 0.0036 + 2.1);
  for (const p of PEAKS) {
    const pd = Math.hypot(x - p.x, z - p.z);
    if (pd < p.r) { const t = 1 - pd / p.r; h += p.h * t * t * (0.72 + 0.28 * Math.cos(Math.atan2(z - p.z, x - p.x) * 3)); }
  }
  // River valley: a carved channel from the central hills to the harbour.
  const riverT = Math.min(1, Math.max(0, (z + 500) / 1900));
  const riverX = 120 + 900 * riverT * riverT + 180 * Math.sin(riverT * 5.2);
  const riverD = Math.abs(x - riverX);
  if (z > -560 && riverD < 190) h = Math.min(h, 4 + riverD * 0.16);
  // Shoreline falloff into the sea.
  h *= 1 - smoothstep(WORLD.islandRadius - 420, WORLD.islandRadius + 180, d);
  h -= smoothstep(WORLD.islandRadius - 60, WORLD.islandRadius + 260, d) * 16;
  // Flatten runway pad and town pad.
  const rw = WORLD.runway;
  const rwD = Math.max(Math.abs(x - rw.x) - rw.width * 1.7,
                       Math.max(rw.z0 - 130 - z, z - (rw.z1 + 130)));
  if (rwD < 260) h = h * smoothstep(0, 260, Math.max(0, rwD)) + 9 * (1 - smoothstep(0, 260, Math.max(0, rwD)));
  const townD = Math.hypot(x - WORLD.town.x, z - WORLD.town.z);
  if (townD < 640) { const t = smoothstep(430, 640, townD); h = h * t + 13 * (1 - t); }
  return h;
}
export function isWater(x, z) { return heightAt(x, z) < 1.2; }

// Three missions: same island, longer/tighter ring courses, less time.
export const MISSIONS = [
  { id: 1, name: 'Dawn Patrol', sub: 'A gentle lap of the bay', rings: 8, ringR: 62, time: 240, wind: 0,
    blurb: 'Thread 8 golden rings over the harbour, then land on runway 36.' },
  { id: 2, name: 'Harbour Slalom', sub: 'Low over rooftops & river', rings: 12, ringR: 54, time: 275, wind: 3,
    blurb: '12 rings, a crosswind off the sea, and a landing to finish.' },
  { id: 3, name: 'Summit Circuit', sub: 'Around Mount Skyhaven', rings: 14, ringR: 46, time: 305, wind: 4.5,
    blurb: '14 tight rings over the snowline. Gusts included. Good luck, pilot.' },
];

// Ring course: a flowing loop that visits town, river, lighthouse, summit
// and back over the runway, altitudes swinging so the HUD keeps moving.
const COURSE = [
  [-880, 210, 250], [-420, 250, -180], [180, 210, -420], [760, 180, -160],
  [1180, 170, 420], [760, 150, 900], [240, 190, 1180], [-380, 230, 1080],
  [-980, 300, 420], [-1420, 380, -420], [-980, 470, -1180], [-260, 420, -1420],
  [560, 360, -1180], [1320, 280, -760],
];
export function courseFor(mission) {
  return COURSE.slice(0, mission.rings).map(([x, y, z], i) => ({
    x, y, z, r: mission.ringR, index: i,
  }));
}

// Seeded set dressing: pine forest, harbour town, clouds, boats, turbines.
export function buildScenery(seed) {
  const rng = makeRng(seed * 7919 + 13);
  const trees = [];
  for (let i = 0; i < 900 && trees.length < 520; i++) {
    const a = rng() * Math.PI * 2, d = Math.sqrt(rng()) * (WORLD.islandRadius - 180);
    const x = Math.cos(a) * d, z = Math.sin(a) * d, h = heightAt(x, z);
    if (h < 6 || h > 300) continue;
    if (Math.hypot(x - WORLD.town.x, z - WORLD.town.z) < 470) continue;
    if (Math.abs(x - WORLD.runway.x) < 190 && z > 420 && z < 1780) continue;
    trees.push({ x, z, h, s: rngRange(rng, 0.75, 1.5), tone: rng() });
  }
  const buildings = [];
  for (let i = 0; i < 130 && buildings.length < 86; i++) {
    const a = rng() * Math.PI * 2, d = Math.sqrt(rng()) * 430;
    const x = WORLD.town.x + Math.cos(a) * d, z = WORLD.town.z + Math.sin(a) * d * 0.82;
    if (Math.hypot(x - WORLD.town.x, z - WORLD.town.z) < 60) continue; // plaza
    buildings.push({
      x, z, h: heightAt(x, z), w: rngRange(rng, 34, 62), d: rngRange(rng, 34, 58),
      tall: rngRange(rng, 26, 92) * (1.25 - d / 520), rot: Math.round(rng() * 3) * Math.PI / 2 + rngRange(rng, -0.12, 0.12),
      wall: rngPick(rng, [PALETTE.wallA, PALETTE.wallB, PALETTE.wallC, PALETTE.wallD]),
      roof: rngPick(rng, [PALETTE.roofA, PALETTE.roofB, PALETTE.roofC, PALETTE.roofD]),
      seed: rng(),
    });
  }
  const clouds = [];
  for (let i = 0; i < 46; i++) {
    const a = rng() * Math.PI * 2, d = rngRange(rng, 500, 4200);
    clouds.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, y: rngRange(rng, 520, 860),
                  s: rngRange(rng, 130, 340), puffs: 4 + Math.floor(rng() * 4), seed: rng() });
  }
  const boats = [];
  for (let i = 0; i < 9; i++) {
    const a = rng() * Math.PI * 2, d = rngRange(rng, 2750, 3600);
    boats.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, rot: rng() * Math.PI * 2,
                 hull: rngPick(rng, ['#e63b2e', '#2470c9', '#f2f2f2', '#2a9d8f']) });
  }
  const turbines = [[-1980, 520], [-2060, 900], [1880, -420], [1960, -60]]
    .map(([x, z]) => ({ x, z, h: Math.max(10, heightAt(x, z)), phase: rng() * 6 }));
  return { trees, buildings, clouds, boats, turbines };
}
