// Skyhaven Ring Run — renderer. A hand-rolled perspective painter on a 2D
// canvas: gradient sky and sea, a height-shaded island mesh (snow summit,
// pine forest, patchwork fields, river, harbour town), sorted 3D-ish
// buildings/trees/turbines/boats, glowing target rings, the runway with
// threshold markings and edge lights, a detailed chase-view aircraft (or a
// lit cockpit on C), and a full flight HUD. No images, no network.
import { WORLD, PALETTE, heightAt } from './data.js';
import { headingDeg, compass, nextTarget, distanceTo, grade } from './engine.js';
import { hash2 } from './rng.js';

const TAU = Math.PI * 2;
function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }
function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const r = clamp(Math.round((n >> 16) * f), 0, 255);
  const g = clamp(Math.round(((n >> 8) & 255) * f), 0, 255);
  const b = clamp(Math.round((n & 255) * f), 0, 255);
  return `rgb(${r},${g},${b})`;
}

// ---- camera -------------------------------------------------------------
export function makeCamera(g, view) {
  const back = view === 'cockpit' ? 0 : 42, up = view === 'cockpit' ? 3.4 : 15;
  return {
    x: g.pos.x - Math.sin(g.heading) * back,
    y: g.pos.y + up,
    z: g.pos.z + Math.cos(g.heading) * back,
    yaw: g.heading,
    pitch: g.pitch * 0.55 - (view === 'cockpit' ? 0.01 : 0.075),
    roll: g.roll * (view === 'cockpit' ? 0.92 : 0.72),
  };
}
function projector(cam, W, H) {
  const f = H * 0.98, cx = W / 2, cy = H * 0.52;
  const sy = Math.sin(cam.yaw), cyaw = Math.cos(cam.yaw);
  const sp = Math.sin(cam.pitch), cp = Math.cos(cam.pitch);
  const cr = Math.cos(-cam.roll), sr = Math.sin(-cam.roll);
  function raw(x, y, z) {
    const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z;
    const camX = dx * cyaw + dz * sy;          // right
    const camZ0 = dx * sy - dz * cyaw;         // forward
    return { camX, camY: dy * cp - camZ0 * sp, camZ: camZ0 * cp + dy * sp };
  }
  function toScreen(r) {
    let sx = cx + (r.camX / r.camZ) * f, syy = cy - (r.camY / r.camZ) * f;
    const ox = sx - cx, oy = syy - cy;
    sx = cx + ox * cr - oy * sr; syy = cy + ox * sr + oy * cr;
    return { x: sx, y: syy, depth: r.camZ, scale: f / r.camZ };
  }
  function project(x, y, z) {
    const r = raw(x, y, z);
    return r.camZ < 4 ? null : toScreen(r);
  }
  // Clip a world polygon against the near plane so foreground terrain and
  // the runway strip still paint when a corner passes behind the camera.
  project.clip = (worldPts) => {
    let pts = worldPts.map(([x, y, z]) => raw(x, y, z));
    const clipped = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      if (a.camZ >= 6) clipped.push(a);
      if ((a.camZ >= 6) !== (b.camZ >= 6)) {
        const t = (6 - a.camZ) / (b.camZ - a.camZ);
        clipped.push({ camX: lerp(a.camX, b.camX, t), camY: lerp(a.camY, b.camY, t), camZ: 6 });
      }
    }
    pts = clipped;
    return pts.length >= 3 ? pts.map(toScreen) : null;
  };
  return project;
}

// ---- terrain mesh (built once) ------------------------------------------
let terrainCells = null;
function buildTerrain() {
  const step = 125, cells = [];
  for (let gx = -22; gx < 22; gx++) for (let gz = -22; gz < 22; gz++) {
    const x = gx * step, z = gz * step;
    if (Math.hypot(x + step / 2, z + step / 2) > 2850) continue;
    const corners = [[x, z], [x + step, z], [x + step, z + step], [x, z + step]]
      .map(([px, pz]) => [px, heightAt(px, pz), pz]);
    const avg = corners.reduce((s, c) => s + c[1], 0) / 4;
    cells.push({ corners, avg, gx, gz, cx: x + step / 2, cz: z + step / 2 });
  }
  return cells;
}
function cellColour(c) {
  const h = c.avg, n = hash2(c.gx * 3 + 40, c.gz * 3 - 17);
  if (h < 1.0) return n > 0.5 ? PALETTE.seaLight : '#2596bd';           // river / shallows
  if (h < 5) return PALETTE.sand;
  // Patchwork farm fields on the flat south-east plain.
  if (h < 42 && c.cx > -350 && c.cz > 150 && Math.hypot(c.cx - WORLD.town.x, c.cz - WORLD.town.z) > 560) {
    const block = hash2(Math.floor(c.gx / 2) + 90, Math.floor(c.gz / 2) - 31);
    return block < 0.34 ? PALETTE.fieldA : block < 0.67 ? PALETTE.fieldB : PALETTE.fieldC;
  }
  if (h > 315) return PALETTE.snow;
  if (h > 235) return n > 0.45 ? PALETTE.rock : '#77695c';
  if (h > 130) return n > 0.5 ? PALETTE.forest : '#27683c';
  if (h > 55) return n > 0.5 ? PALETTE.grassHigh : '#35904c';
  return n > 0.5 ? PALETTE.grassLow : '#64bd52';
}

// ---- main draw ------------------------------------------------------------
export function drawScene(ctx, W, H, g, scenery, ui) {
  const cam = makeCamera(g, ui.view);
  const project = projector(cam, W, H);
  drawSky(ctx, W, H, cam, ui.time);
  drawSea(ctx, W, H, cam, project, ui.time);
  drawTerrain(ctx, W, H, project);
  drawRunway(ctx, project, ui.time);
  drawRoads(ctx, project);
  drawObjects(ctx, W, H, g, scenery, project, ui);
  drawRings(ctx, g, project, ui.time);
  drawParticles(ctx, project, ui.particles);
  if (ui.view === 'cockpit') drawCockpit(ctx, W, H, g, ui.time);
  else drawAircraft(ctx, W, H, g, ui.time);
  drawHud(ctx, W, H, g, project, ui);
  if (ui.screen === 'title') drawTitle(ctx, W, H, g, ui);
  if (ui.screen === 'won') drawEnd(ctx, W, H, g, true);
  if (ui.screen === 'lost') drawEnd(ctx, W, H, g, false);
  if (ui.paused) banner(ctx, W, H, 'PAUSED', 'P to resume · R to restart');
}

function drawSky(ctx, W, H, cam, time) {
  const grad = ctx.createLinearGradient(0, 0, 0, H * 0.72);
  grad.addColorStop(0, PALETTE.skyTop); grad.addColorStop(0.55, PALETTE.skyMid);
  grad.addColorStop(1, PALETTE.skyLow);
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  // Sun with a warm halo, fixed in the south-east sky.
  const sunA = Math.atan2(Math.sin(2.35 - cam.yaw), Math.cos(2.35 - cam.yaw));
  if (Math.abs(sunA) < 1.25) {
    const sx = W / 2 + Math.tan(sunA) * H * 0.98, syy = H * 0.16 + cam.pitch * H * 0.6;
    const halo = ctx.createRadialGradient(sx, syy, 8, sx, syy, 190);
    halo.addColorStop(0, 'rgba(255,244,190,0.95)'); halo.addColorStop(0.25, 'rgba(255,220,130,0.45)');
    halo.addColorStop(1, 'rgba(255,220,130,0)');
    ctx.fillStyle = halo; ctx.fillRect(sx - 200, syy - 200, 400, 400);
    ctx.fillStyle = '#fff7d6'; ctx.beginPath(); ctx.arc(sx, syy, 34, 0, TAU); ctx.fill();
  }
  // A few high birds drifting (pure decoration, deterministic in time).
  ctx.strokeStyle = 'rgba(20,50,80,0.55)'; ctx.lineWidth = 2;
  for (let i = 0; i < 5; i++) {
    const bx = ((i * 317 + time * (14 + i * 3)) % (W + 160)) - 80;
    const by = 70 + i * 34 + Math.sin(time * 1.4 + i * 2) * 7;
    const flap = Math.sin(time * 7 + i * 1.7) * 5;
    ctx.beginPath();
    ctx.moveTo(bx - 11, by + flap); ctx.quadraticCurveTo(bx - 3, by - 4, bx, by);
    ctx.quadraticCurveTo(bx + 3, by - 4, bx + 11, by + flap); ctx.stroke();
  }
}

function drawSea(ctx, W, H, cam, project, time) {
  const horizon = H * 0.52 + Math.tan(cam.pitch) * H * 0.98;
  ctx.save();
  ctx.translate(W / 2, H * 0.52); ctx.rotate(-cam.roll); ctx.translate(-W / 2, -H * 0.52);
  const grad = ctx.createLinearGradient(0, horizon, 0, H * 1.25);
  grad.addColorStop(0, '#7fd0e8'); grad.addColorStop(0.18, PALETTE.seaLight);
  grad.addColorStop(1, PALETTE.seaDeep);
  ctx.fillStyle = grad; ctx.fillRect(-W * 0.4, horizon, W * 1.8, H * 1.3);
  // Sun glitter lanes on the water.
  ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 2;
  for (let i = 0; i < 42; i++) {
    const yy = horizon + 14 + hash2(i, 7) * H * 0.55;
    const xx = hash2(i, 21) * W * 1.5 - W * 0.25 + Math.sin(time * 0.9 + i) * 9;
    const len = 16 + hash2(i, 3) * 54 * ((yy - horizon) / (H * 0.6) + 0.3);
    ctx.beginPath(); ctx.moveTo(xx, yy); ctx.lineTo(xx + len, yy); ctx.stroke();
  }
  ctx.restore();
}

function drawTerrain(ctx, W, H, project) {
  if (!terrainCells) terrainCells = buildTerrain();
  const visible = [];
  for (const c of terrainCells) {
    const pts = project.clip(c.corners);
    if (!pts) continue;
    const depth = pts.reduce((s, p) => s + p.depth, 0) / pts.length;
    if (depth > 5600) continue;
    if (pts.every(p => p.x < -160 || p.x > W + 160 || p.y < -220 || p.y > H + 160)) continue;
    visible.push({ c, pts, depth });
  }
  visible.sort((a, b) => b.depth - a.depth);
  for (const { c, pts } of visible) {
    ctx.fillStyle = cellColour(c);
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath(); ctx.fill();
    // Sun-side shading: a translucent warm wash on south-east slopes.
    const slope = (c.corners[1][1] + c.corners[2][1]) - (c.corners[0][1] + c.corners[3][1]);
    if (Math.abs(slope) > 9) {
      ctx.fillStyle = slope > 0 ? 'rgba(255,240,200,0.13)' : 'rgba(10,40,70,0.15)';
      ctx.fill();
    }
  }
}

function poly(ctx, pts, fill) {
  if (pts.some(p => !p)) return false;
  ctx.fillStyle = fill; ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath(); ctx.fill(); return true;
}
function strip(ctx, project, x0, z0, x1, z1, halfW, y, fill) {
  const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz) || 1;
  const nx = -dz / len * halfW, nz = dx / len * halfW;
  const pts = project.clip([
    [x0 + nx, y, z0 + nz], [x1 + nx, y, z1 + nz],
    [x1 - nx, y, z1 - nz], [x0 - nx, y, z0 - nz]]);
  return pts ? poly(ctx, pts, fill) : false;
}

function drawRunway(ctx, project, time) {
  const rw = WORLD.runway, y = 10.2;
  strip(ctx, project, rw.x, rw.z0 - 70, rw.x, rw.z1 + 70, rw.width / 2 + 15, y - 0.4, '#cbb98a');
  strip(ctx, project, rw.x, rw.z0, rw.x, rw.z1, rw.width / 2, y, '#3c4652');
  strip(ctx, project, rw.x, rw.z0, rw.x, rw.z1, rw.width / 2 - 3, y + 0.15, '#46525f');
  // Centreline dashes, threshold piano keys, big 36 numbers, edge lights.
  for (let z = rw.z0 + 46; z < rw.z1 - 30; z += 92)
    strip(ctx, project, rw.x, z, rw.x, z + 44, 1.7, y + 0.5, '#ffffff');
  for (const zEnd of [rw.z0 + 8, rw.z1 - 64])
    for (let i = -3; i <= 3; i++)
      strip(ctx, project, rw.x + i * 8.4, zEnd, rw.x + i * 8.4, zEnd + 56, 2.4, y + 0.5, '#ffffff');
  const num = project(rw.x, y + 1, rw.z1 - 150);
  if (num && num.depth < 2600) {
    ctx.save(); ctx.translate(num.x, num.y); ctx.scale(num.scale * 2.4, num.scale * 3.4);
    ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.font = 'bold 15px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.fillText('36', 0, 0); ctx.restore();
  }
  const blink = 0.55 + 0.45 * Math.sin(time * 4);
  for (let z = rw.z0; z <= rw.z1; z += 120) for (const side of [-1, 1]) {
    const p = project(rw.x + side * (rw.width / 2 + 5), y + 2.5, z);
    if (!p || p.depth > 3400) continue;
    const r = clamp(2.6 * p.scale, 1.4, 6);
    ctx.fillStyle = `rgba(255,214,90,${blink})`;
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, TAU); ctx.fill();
  }
  // Approach chevrons pointing pilots home.
  for (let i = 0; i < 4; i++) {
    const z = rw.z1 + 110 + i * 95, wdt = 30 - i * 4;
    strip(ctx, project, rw.x - wdt, z + 34, rw.x, z, 3.4, 9.6, 'rgba(255,255,255,0.85)');
    strip(ctx, project, rw.x, z, rw.x + wdt, z + 34, 3.4, 9.6, 'rgba(255,255,255,0.85)');
  }
}

function drawRoads(ctx, project) {
  const road = '#8d8578';
  strip(ctx, project, WORLD.runway.x + 70, 1120, WORLD.town.x - 380, 880, 11, 13.5, road);
  strip(ctx, project, WORLD.town.x - 380, 880, WORLD.town.x + 420, 700, 11, 14.5, road);
  strip(ctx, project, WORLD.town.x + 80, 1010, WORLD.harbour.x, WORLD.harbour.z, 10, 12, road);
  strip(ctx, project, WORLD.town.x, 430, 240, -420, 9, 30, road);
}

function drawBox(ctx, project, x, y, z, w, d, tall, rot, wall, roof) {
  const c = Math.cos(rot), s = Math.sin(rot);
  const corner = (lx, lz, ly) => project(x + lx * c - lz * s, y + ly, z + lx * s + lz * c);
  const hw = w / 2, hd = d / 2;
  const b = [corner(-hw, -hd, 0), corner(hw, -hd, 0), corner(hw, hd, 0), corner(-hw, hd, 0)];
  const t = [corner(-hw, -hd, tall), corner(hw, -hd, tall), corner(hw, hd, tall), corner(-hw, hd, tall)];
  if ([...b, ...t].some(p => !p)) return;
  const depth = t[0].depth;
  poly(ctx, [b[1], b[2], t[2], t[1]], shade(wall, 0.78));
  poly(ctx, [b[2], b[3], t[3], t[2]], shade(wall, 0.94));
  poly(ctx, [b[3], b[0], t[0], t[3]], shade(wall, 0.86));
  poly(ctx, [b[0], b[1], t[1], t[0]], shade(wall, 0.68));
  // Pitched roof ridge along the long axis.
  const r0 = corner(-hw * 1.06, 0, tall + tall * 0.34), r1 = corner(hw * 1.06, 0, tall + tall * 0.34);
  const e = [corner(-hw * 1.06, -hd * 1.08, tall), corner(hw * 1.06, -hd * 1.08, tall),
             corner(hw * 1.06, hd * 1.08, tall), corner(-hw * 1.06, hd * 1.08, tall)];
  if (r0 && r1 && e.every(p => p)) {
    poly(ctx, [e[0], e[1], r1, r0], shade(roof, 0.82));
    poly(ctx, [e[2], e[3], r0, r1], shade(roof, 1.08));
    poly(ctx, [e[1], e[2], r1], shade(roof, 0.95));
    poly(ctx, [e[3], e[0], r0], shade(roof, 0.9));
  }
  // Lit windows on the two sun faces when close enough to read.
  if (depth < 1500) {
    ctx.fillStyle = 'rgba(255,224,140,0.9)';
    const rows = Math.max(1, Math.floor(tall / 17)), cols = Math.max(2, Math.floor(w / 15));
    for (let r = 0; r < rows; r++) for (let col = 0; col < cols; col++) {
      if (hash2(Math.round(x) + col * 7, Math.round(z) + r * 13) < 0.35) continue;
      const lx = -hw + (col + 0.5) * (w / cols), ly = 8 + r * 17;
      const p = corner(lx, hd + 0.6, ly);
      if (p) { const s2 = clamp(3.4 * p.scale, 1, 5); ctx.fillRect(p.x - s2 / 2, p.y - s2 / 2, s2, s2 * 1.3); }
    }
  }
}

function drawObjects(ctx, W, H, g, scenery, project, ui) {
  const items = [];
  const push = (x, y, z, draw) => {
    const p = project(x, y, z);
    if (p && p.depth < 5200 && p.x > -260 && p.x < W + 260 && p.y > -320 && p.y < H + 260)
      items.push({ depth: p.depth, p, draw });
  };
  for (const t of scenery.trees) push(t.x, t.h, t.z, (p) => {
    const hgt = 30 * t.s * p.scale; if (hgt < 2.5) return;
    ctx.fillStyle = '#6b4a2b'; ctx.fillRect(p.x - hgt * 0.03, p.y - hgt * 0.22, hgt * 0.06, hgt * 0.22);
    ctx.fillStyle = t.tone > 0.5 ? '#1f6b3d' : '#2a7d46';
    for (let i = 0; i < 3; i++) {
      const wdt = hgt * (0.52 - i * 0.13), yy = p.y - hgt * (0.16 + i * 0.27);
      ctx.beginPath(); ctx.moveTo(p.x - wdt / 2, yy); ctx.lineTo(p.x + wdt / 2, yy);
      ctx.lineTo(p.x, yy - hgt * 0.42); ctx.closePath(); ctx.fill();
    }
  });
  for (const b of scenery.buildings)
    push(b.x, b.h, b.z, () => drawBox(ctx, project, b.x, b.h - 2, b.z, b.w, b.d, b.tall, b.rot, b.wall, b.roof));
  // Airfield: two hangars, control tower with lit cab, windsock.
  const rw = WORLD.runway;
  push(rw.x + 150, 12, 760, () => drawBox(ctx, project, rw.x + 150, 10, 760, 110, 80, 34, 0, '#cfd8e2', '#2470c9'));
  push(rw.x + 150, 12, 920, () => drawBox(ctx, project, rw.x + 150, 10, 920, 110, 80, 34, 0, '#e8e2d2', '#e63b2e'));
  push(rw.x + 120, 12, 1280, (p) => {
    drawBox(ctx, project, rw.x + 120, 10, 1280, 30, 30, 78, 0, '#f4f6f8', '#3c4652');
    const cab = project(rw.x + 120, 96, 1280);
    if (cab) {
      const s = clamp(26 * cab.scale, 3, 42);
      ctx.fillStyle = '#173a52'; ctx.fillRect(cab.x - s / 2, cab.y - s * 0.42, s, s * 0.42);
      ctx.fillStyle = 'rgba(140,230,255,0.95)';
      for (let i = 0; i < 4; i++) ctx.fillRect(cab.x - s / 2 + 2 + i * s / 4, cab.y - s * 0.38, s / 5, s * 0.3);
      ctx.fillStyle = (Math.sin(ui.time * 3) > 0) ? '#ff5a4e' : '#7a2018';
      ctx.beginPath(); ctx.arc(cab.x, cab.y - s * 0.52, clamp(3 * cab.scale, 1.5, 5), 0, TAU); ctx.fill();
    }
  });
  push(rw.x + 62, 12, 1500, (p) => {
    const top = project(rw.x + 62, 40, 1500); if (!top) return;
    ctx.strokeStyle = '#e8eef4'; ctx.lineWidth = clamp(2.4 * p.scale, 1, 4);
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(top.x, top.y); ctx.stroke();
    const flap = Math.sin(ui.time * 5) * 0.18, len = clamp(30 * p.scale, 6, 60);
    ctx.fillStyle = '#ff7a2e';
    ctx.beginPath(); ctx.moveTo(top.x, top.y - len * 0.16);
    ctx.lineTo(top.x + len, top.y + Math.sin(flap) * len * 0.4);
    ctx.lineTo(top.x, top.y + len * 0.16); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.moveTo(top.x + len * 0.36, top.y - len * 0.1);
    ctx.lineTo(top.x + len * 0.62, top.y + Math.sin(flap) * len * 0.25);
    ctx.lineTo(top.x + len * 0.36, top.y + len * 0.1); ctx.closePath(); ctx.fill();
  });
  // Lighthouse on the point, striped, lamp sweeping.
  const lh = WORLD.lighthouse;
  push(lh.x, 8, lh.z, (p) => {
    const top = project(lh.x, 118, lh.z); if (!top) return;
    const wdt = clamp(20 * p.scale, 3, 46);
    for (let i = 0; i < 5; i++) {
      const y0 = lerp(p.y, top.y, i / 5), y1 = lerp(p.y, top.y, (i + 1) / 5);
      ctx.fillStyle = i % 2 ? '#e63b2e' : '#ffffff';
      ctx.beginPath();
      ctx.moveTo(p.x - wdt / 2 * (1 - i * 0.07), y0); ctx.lineTo(p.x + wdt / 2 * (1 - i * 0.07), y0);
      ctx.lineTo(p.x + wdt / 2 * (1 - (i + 1) * 0.07), y1); ctx.lineTo(p.x - wdt / 2 * (1 - (i + 1) * 0.07), y1);
      ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = '#ffe98a'; ctx.beginPath(); ctx.arc(top.x, top.y, clamp(7 * p.scale, 2, 13), 0, TAU); ctx.fill();
  });
  for (const t of scenery.turbines) push(t.x, t.h, t.z, (p) => {
    const top = project(t.x, t.h + 92, t.z); if (!top) return;
    ctx.strokeStyle = '#eef4f8'; ctx.lineWidth = clamp(3.4 * p.scale, 1.2, 6);
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(top.x, top.y); ctx.stroke();
    const blade = clamp(52 * p.scale, 6, 110), a0 = ui.time * 1.9 + t.phase;
    ctx.lineWidth = clamp(3 * p.scale, 1, 5);
    for (let i = 0; i < 3; i++) {
      const a = a0 + i * TAU / 3;
      ctx.beginPath(); ctx.moveTo(top.x, top.y);
      ctx.lineTo(top.x + Math.cos(a) * blade, top.y + Math.sin(a) * blade); ctx.stroke();
    }
  });
  for (const b of scenery.boats) push(b.x, 2, b.z, (p) => {
    const s = clamp(46 * p.scale, 4, 90);
    ctx.fillStyle = b.hull;
    ctx.beginPath(); ctx.moveTo(p.x - s / 2, p.y); ctx.lineTo(p.x + s / 2, p.y);
    ctx.lineTo(p.x + s * 0.34, p.y + s * 0.2); ctx.lineTo(p.x - s * 0.34, p.y + s * 0.2);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#5a4632'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x, p.y - s * 0.95); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.beginPath(); ctx.moveTo(p.x + 2, p.y - s * 0.92); ctx.lineTo(p.x + 2, p.y - s * 0.12);
    ctx.lineTo(p.x + s * 0.42, p.y - s * 0.12); ctx.closePath(); ctx.fill();
  });
  for (const c of scenery.clouds) push(c.x, c.y, c.z, (p) => {
    const s = c.s * p.scale; if (s < 14) return;
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    for (let i = 0; i < c.puffs; i++) {
      const off = (hash2(Math.round(c.seed * 997), i) - 0.5) * s * 1.5;
      const r = s * (0.24 + hash2(i, Math.round(c.seed * 613)) * 0.2);
      ctx.beginPath(); ctx.ellipse(p.x + off, p.y + Math.sin(i * 2.1) * r * 0.3, r * 1.5, r * 0.62, 0, 0, TAU); ctx.fill();
    }
    ctx.fillStyle = 'rgba(190,220,245,0.5)';
    ctx.beginPath(); ctx.ellipse(p.x, p.y + s * 0.12, s * 0.85, s * 0.16, 0, 0, TAU); ctx.fill();
  });
  items.sort((a, b) => b.depth - a.depth);
  for (const it of items) it.draw(it.p);
  // Aircraft ground shadow so height reads at a glance.
  const gy = Math.max(0, heightAt(g.pos.x, g.pos.z));
  const sh = project(g.pos.x + 26, gy + 1.5, g.pos.z + 18);
  if (sh && g.pos.y - gy < 520) {
    const s = clamp(52 * sh.scale, 5, 120) * (1 - (g.pos.y - gy) / 900);
    ctx.fillStyle = 'rgba(8,30,50,0.32)';
    ctx.beginPath(); ctx.ellipse(sh.x, sh.y, s, s * 0.24, 0, 0, TAU); ctx.fill();
  }
}

function drawRings(ctx, g, project, time) {
  const drawn = [];
  g.rings.forEach((ring, i) => {
    const p = project(ring.x, ring.y, ring.z);
    if (p) drawn.push({ ring, i, p });
  });
  drawn.sort((a, b) => b.p.depth - a.p.depth);
  for (const { ring, i, p } of drawn) {
    const R = ring.r * p.scale;
    if (R < 3) continue;
    const isNext = i === g.nextRing, done = i < g.nextRing;
    const colour = done ? PALETTE.ringDone : isNext ? PALETTE.ringNext : PALETTE.ringFuture;
    const pulse = isNext ? 1 + Math.sin(time * 4.2) * 0.045 : 1;
    ctx.save(); ctx.translate(p.x, p.y);
    if (isNext) {
      const glow = ctx.createRadialGradient(0, 0, R * 0.6, 0, 0, R * 1.45);
      glow.addColorStop(0, 'rgba(255,210,63,0.20)'); glow.addColorStop(1, 'rgba(255,210,63,0)');
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(0, 0, R * 1.45, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,210,63,0.10)';
      ctx.beginPath(); ctx.arc(0, 0, R * pulse, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = done ? 0.4 : isNext ? 1 : 0.55;
    ctx.strokeStyle = colour; ctx.lineWidth = clamp(R * 0.13, 2.5, 17);
    ctx.beginPath(); ctx.arc(0, 0, R * pulse, 0, TAU); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = clamp(R * 0.045, 1.2, 6);
    ctx.setLineDash([R * 0.34, R * 0.22]); ctx.lineDashOffset = -time * R * 0.55;
    ctx.beginPath(); ctx.arc(0, 0, R * pulse, 0, TAU); ctx.stroke();
    ctx.setLineDash([]);
    // Orbiting light orbs on the live ring.
    if (isNext && R > 22) for (let k = 0; k < 8; k++) {
      const a = time * 1.7 + k * TAU / 8;
      ctx.fillStyle = k % 2 ? '#ffffff' : '#ff8a3d';
      ctx.beginPath(); ctx.arc(Math.cos(a) * R * pulse, Math.sin(a) * R * pulse, clamp(R * 0.075, 2, 9), 0, TAU); ctx.fill();
    }
    if (R > 30) {
      ctx.globalAlpha = 1; ctx.fillStyle = colour;
      ctx.font = `900 ${clamp(R * 0.52, 15, 54)}px system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(10,35,60,0.75)';
      const label = done ? '✓' : String(i + 1);
      ctx.strokeText(label, 0, 0); ctx.fillText(label, 0, 0);
    }
    ctx.restore();
  }
}

function drawParticles(ctx, project, particles) {
  for (const pt of particles || []) {
    const p = project(pt.x, pt.y, pt.z); if (!p) continue;
    const r = clamp(pt.size * p.scale, 1.2, 26) * (pt.life / pt.maxLife);
    ctx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1) * 0.92;
    ctx.fillStyle = pt.colour;
    ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(0.8, r), 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// Chase-view aircraft, seen from behind and slightly above: spinning prop
// disc at the nose, sun-yellow fuselage with a red cheatline, blue wings
// with roundels and blinking nav lights, striped tail. Banks with roll.
function drawAircraft(ctx, W, H, g, time) {
  const s = Math.min(W, H) / 800;
  const cx = W / 2, cy = H * 0.67 - g.pitch * H * 0.1;
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(g.roll * 0.88); ctx.scale(s, s);
  // Propeller blur disc + blades at the nose (top of frame).
  ctx.fillStyle = 'rgba(30,40,55,0.20)';
  ctx.beginPath(); ctx.ellipse(0, -118, 86, 30, 0, 0, TAU); ctx.fill();
  ctx.strokeStyle = 'rgba(30,40,55,0.55)'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.ellipse(0, -118, 86, 30, 0, 0, TAU); ctx.stroke();
  const pa = time * (18 + g.throttle * 46);
  ctx.strokeStyle = 'rgba(25,32,44,0.8)'; ctx.lineWidth = 9; ctx.lineCap = 'round';
  for (const off of [0, Math.PI]) {
    ctx.beginPath(); ctx.moveTo(0, -118);
    ctx.lineTo(Math.cos(pa + off) * 82, -118 + Math.sin(pa + off) * 28); ctx.stroke();
  }
  // Main wing (behind fuselage), blue with yellow tips and roundels.
  const wing = (side) => {
    ctx.fillStyle = PALETTE.planeWing;
    ctx.beginPath();
    ctx.moveTo(side * 16, -34); ctx.lineTo(side * 238, 6); ctx.lineTo(side * 252, 30);
    ctx.lineTo(side * 228, 48); ctx.lineTo(side * 18, 26); ctx.closePath(); ctx.fill();
    ctx.fillStyle = PALETTE.planeBody;
    ctx.beginPath();
    ctx.moveTo(side * 206, -2); ctx.lineTo(side * 238, 6); ctx.lineTo(side * 252, 30);
    ctx.lineTo(side * 222, 42); ctx.lineTo(side * 200, 34); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.ellipse(side * 150, 14, 25, 13, side * 0.1, 0, TAU); ctx.fill();
    ctx.fillStyle = PALETTE.planeStripe;
    ctx.beginPath(); ctx.ellipse(side * 150, 14, 15, 8, side * 0.1, 0, TAU); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.ellipse(side * 150, 14, 6.5, 3.6, side * 0.1, 0, TAU); ctx.fill();
    // Aileron hinge line.
    ctx.strokeStyle = 'rgba(10,40,80,0.5)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(side * 60, 22); ctx.lineTo(side * 220, 44); ctx.stroke();
  };
  wing(-1); wing(1);
  // Tailplane.
  for (const side of [-1, 1]) {
    ctx.fillStyle = PALETTE.planeStripe;
    ctx.beginPath();
    ctx.moveTo(side * 10, 108); ctx.lineTo(side * 104, 132); ctx.lineTo(side * 108, 150);
    ctx.lineTo(side * 12, 140); ctx.closePath(); ctx.fill();
  }
  // Fuselage: nose (top) tapering to tail (bottom).
  const body = ctx.createLinearGradient(-46, 0, 46, 0);
  body.addColorStop(0, '#e8a91c'); body.addColorStop(0.38, '#ffd94d');
  body.addColorStop(0.62, '#ffcf3f'); body.addColorStop(1, '#d99413');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(0, -132);
  ctx.bezierCurveTo(34, -126, 46, -88, 44, -40);
  ctx.bezierCurveTo(42, 30, 30, 96, 15, 148);
  ctx.lineTo(-15, 148);
  ctx.bezierCurveTo(-30, 96, -42, 30, -44, -40);
  ctx.bezierCurveTo(-46, -88, -34, -126, 0, -132);
  ctx.closePath(); ctx.fill();
  // Red cheatlines down both flanks.
  ctx.strokeStyle = PALETTE.planeStripe; ctx.lineWidth = 9;
  for (const side of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(side * 38, -72);
    ctx.bezierCurveTo(side * 40, 0, side * 30, 84, side * 14, 140); ctx.stroke();
  }
  // Engine cowling + exhausts.
  ctx.fillStyle = '#c73e2e';
  ctx.beginPath(); ctx.ellipse(0, -112, 30, 24, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = '#8f2a1e';
  ctx.beginPath(); ctx.ellipse(0, -118, 13, 10, 0, 0, TAU); ctx.fill();
  // Bubble canopy with sky glint and pilot silhouette.
  const canopy = ctx.createLinearGradient(0, -86, 0, 6);
  canopy.addColorStop(0, '#bfeaff'); canopy.addColorStop(0.6, '#4aa8dd'); canopy.addColorStop(1, '#2470a8');
  ctx.fillStyle = canopy;
  ctx.beginPath(); ctx.ellipse(0, -42, 27, 52, 0, 0, TAU); ctx.fill();
  ctx.strokeStyle = 'rgba(20,60,100,0.65)'; ctx.lineWidth = 4; ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.beginPath(); ctx.ellipse(-10, -68, 8, 22, -0.25, 0, TAU); ctx.fill();
  ctx.fillStyle = 'rgba(24,44,66,0.85)';
  ctx.beginPath(); ctx.arc(0, -34, 11, 0, TAU); ctx.fill();           // helmet
  ctx.fillStyle = '#ff8a3d'; ctx.fillRect(-11, -40, 22, 6);          // scarf band
  // Fin with sun badge.
  ctx.fillStyle = PALETTE.planeStripe;
  ctx.beginPath(); ctx.moveTo(-6, 92); ctx.lineTo(0, 152); ctx.lineTo(16, 152);
  ctx.lineTo(10, 100); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffd23f';
  ctx.beginPath(); ctx.arc(3, 128, 8, 0, TAU); ctx.fill();
  // Nav lights: red left, green right, white tail strobe.
  const strobe = (Math.sin(time * 6) > 0.82);
  ctx.fillStyle = '#ff3b30'; ctx.beginPath(); ctx.arc(-250, 28, 7, 0, TAU); ctx.fill();
  ctx.fillStyle = '#35e065'; ctx.beginPath(); ctx.arc(250, 28, 7, 0, TAU); ctx.fill();
  if (strobe) { ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(0, 152, 7, 0, TAU); ctx.fill(); }
  ctx.restore();
}

// Cockpit view (C): nose and prop ahead, canopy pillars, and a lit
// instrument panel — altimeter, airspeed, heading, throttle, fuel.
function drawCockpit(ctx, W, H, g, time) {
  const s = Math.min(W, H) / 720;
  // Nose + prop disc.
  ctx.save(); ctx.translate(W / 2, H * 0.66); ctx.scale(s, s);
  ctx.fillStyle = 'rgba(30,40,55,0.16)';
  ctx.beginPath(); ctx.ellipse(0, -150, 210, 62, 0, 0, TAU); ctx.fill();
  ctx.strokeStyle = 'rgba(30,40,55,0.4)'; ctx.lineWidth = 6;
  ctx.beginPath(); ctx.ellipse(0, -150, 210, 62, 0, 0, TAU); ctx.stroke();
  const nose = ctx.createLinearGradient(-90, 0, 90, 0);
  nose.addColorStop(0, '#e8a91c'); nose.addColorStop(0.5, '#ffd94d'); nose.addColorStop(1, '#d99413');
  ctx.fillStyle = nose;
  ctx.beginPath(); ctx.moveTo(-88, 60); ctx.quadraticCurveTo(-70, -120, 0, -158);
  ctx.quadraticCurveTo(70, -120, 88, 60); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#c73e2e';
  ctx.beginPath(); ctx.ellipse(0, -146, 34, 22, 0, 0, TAU); ctx.fill();
  ctx.restore();
  // Canopy pillars.
  ctx.fillStyle = 'rgba(24,36,50,0.92)';
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(W * 0.075, 0); ctx.lineTo(W * 0.16, H * 0.78); ctx.lineTo(0, H * 0.78); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(W, 0); ctx.lineTo(W * 0.925, 0); ctx.lineTo(W * 0.84, H * 0.78); ctx.lineTo(W, H * 0.78); ctx.closePath(); ctx.fill();
  // Instrument panel.
  const panelY = H * 0.76;
  const panel = ctx.createLinearGradient(0, panelY, 0, H);
  panel.addColorStop(0, '#2b3a4a'); panel.addColorStop(1, '#141e2a');
  ctx.fillStyle = panel;
  ctx.beginPath(); ctx.moveTo(0, H); ctx.lineTo(0, panelY + 26);
  ctx.quadraticCurveTo(W / 2, panelY - 34, W, panelY + 26); ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(140,200,240,0.35)'; ctx.lineWidth = 2; ctx.stroke();
  const knots = Math.round(g.speed * 1.944), feet = Math.round(g.pos.y * 3.281);
  const hdg = Math.round(headingDeg(g.heading));
  dial(ctx, W * 0.30, H * 0.885, H * 0.082, 'KNOTS', knots, knots / 320, '#39d5e8');
  dial(ctx, W * 0.50, H * 0.875, H * 0.092, 'ALT FT', feet, (feet % 1000) / 1000, '#ffd23f');
  dial(ctx, W * 0.70, H * 0.885, H * 0.082, 'HEADING', hdg, hdg / 360, '#59e07a');
  // Throttle + fuel sliders with lamps.
  slider(ctx, W * 0.115, H * 0.83, W * 0.09, 'THROTTLE', g.throttle, '#ff8a3d');
  slider(ctx, W * 0.795, H * 0.83, W * 0.09, 'FUEL', g.fuel / 100, g.fuel < 22 ? '#ff5a4e' : '#59e07a');
  ctx.fillStyle = g.stall && Math.sin(time * 9) > 0 ? '#ff5a4e' : '#3a2a2a';
  ctx.beginPath(); ctx.arc(W * 0.5, H * 0.795, 9, 0, TAU); ctx.fill();
  ctx.fillStyle = '#eaf7ff'; ctx.font = `700 ${Math.max(11, H * 0.018)}px system-ui, sans-serif`;
  ctx.textAlign = 'center'; ctx.fillText('STALL', W * 0.5, H * 0.795 - 16);
}
function dial(ctx, x, y, r, label, value, frac, colour) {
  ctx.fillStyle = '#0d1622'; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
  ctx.strokeStyle = 'rgba(170,220,250,0.7)'; ctx.lineWidth = 2.5; ctx.stroke();
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * TAU - Math.PI / 2;
    ctx.strokeStyle = 'rgba(220,240,255,0.75)'; ctx.lineWidth = i % 3 ? 1.5 : 3;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * r * 0.8, y + Math.sin(a) * r * 0.8);
    ctx.lineTo(x + Math.cos(a) * r * 0.94, y + Math.sin(a) * r * 0.94); ctx.stroke();
  }
  const a = frac * TAU - Math.PI / 2;
  ctx.strokeStyle = colour; ctx.lineWidth = 4; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * r * 0.78, y + Math.sin(a) * r * 0.78); ctx.stroke();
  ctx.fillStyle = '#eaf7ff'; ctx.textAlign = 'center';
  ctx.font = `900 ${r * 0.42}px system-ui, sans-serif`;
  ctx.fillText(String(value), x, y + r * 0.52);
  ctx.font = `700 ${r * 0.24}px system-ui, sans-serif`; ctx.fillStyle = '#9fd0e8';
  ctx.fillText(label, x, y + r * 0.82);
}
function slider(ctx, x, y, w, label, frac, colour) {
  ctx.fillStyle = '#9fd0e8'; ctx.font = '700 12px system-ui, sans-serif'; ctx.textAlign = 'left';
  ctx.fillText(label, x, y - 8);
  ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.fillRect(x, y, w, 12);
  ctx.fillStyle = colour; ctx.fillRect(x, y, w * clamp(frac, 0, 1), 12);
}

// ---- HUD ------------------------------------------------------------------
function panel(ctx, x, y, w, h, r = 12) {
  ctx.fillStyle = 'rgba(8,28,48,0.62)';
  ctx.strokeStyle = 'rgba(150,215,250,0.45)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill(); ctx.stroke();
}
function fmtTime(sec) {
  sec = Math.max(0, Math.ceil(sec));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}
function drawHud(ctx, W, H, g, project, ui) {
  if (ui.screen === 'title') return;
  const knots = Math.round(g.speed * 1.944);
  const feet = Math.round(g.pos.y * 3.281);
  const hdg = headingDeg(g.heading);
  const target = nextTarget(g), dist = Math.round(distanceTo(g, target));
  ctx.textBaseline = 'alphabetic';
  // Top-left: mission, score, timer.
  panel(ctx, 16, 14, 252, 84);
  ctx.textAlign = 'left'; ctx.fillStyle = PALETTE.hudGold;
  ctx.font = '900 19px system-ui, sans-serif';
  ctx.fillText(`✈ ${g.mission.name.toUpperCase()}`, 30, 42);
  ctx.fillStyle = PALETTE.hudInk; ctx.font = '800 21px system-ui, sans-serif';
  ctx.fillText(`SCORE ${g.score.toLocaleString('en-US')}`, 30, 70);
  ctx.fillStyle = g.timeLeft < 30 ? PALETTE.hudWarn : PALETTE.hudDim;
  ctx.font = '800 19px system-ui, sans-serif'; ctx.textAlign = 'right';
  ctx.fillText(`⏱ ${fmtTime(g.timeLeft)}`, 254, 70);
  // Top-centre compass tape.
  const cw = 380, cx0 = W / 2 - cw / 2;
  panel(ctx, cx0, 14, cw, 52);
  ctx.save(); ctx.beginPath(); ctx.roundRect(cx0 + 4, 18, cw - 8, 44, 9); ctx.clip();
  ctx.textAlign = 'center';
  for (let d = -45; d <= 45; d += 15) {
    const deg = ((Math.round(hdg / 15) * 15 + d) % 360 + 360) % 360;
    const x = W / 2 + (d - (hdg - Math.round(hdg / 15) * 15)) * (cw / 130);
    ctx.strokeStyle = 'rgba(220,245,255,0.8)'; ctx.lineWidth = deg % 45 ? 1.5 : 3;
    ctx.beginPath(); ctx.moveTo(x, 48); ctx.lineTo(x, deg % 45 ? 56 : 60); ctx.stroke();
    if (deg % 45 === 0) {
      ctx.fillStyle = deg === 0 ? PALETTE.hudGold : PALETTE.hudInk;
      ctx.font = '900 19px system-ui, sans-serif';
      ctx.fillText(compass(deg), x, 42);
    } else if (deg % 30 === 0) {
      ctx.fillStyle = PALETTE.hudDim; ctx.font = '700 13px system-ui, sans-serif';
      ctx.fillText(String(deg / 10).padStart(2, '0'), x, 42);
    }
  }
  ctx.restore();
  ctx.fillStyle = PALETTE.hudGold;
  ctx.beginPath(); ctx.moveTo(W / 2 - 8, 14); ctx.lineTo(W / 2 + 8, 14); ctx.lineTo(W / 2, 26); ctx.closePath(); ctx.fill();
  ctx.font = '900 17px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(`${String(Math.round(hdg)).padStart(3, '0')}° ${compass(hdg)}`, W / 2, 88);
  // Top-right: ring progress pips.
  const pw = 34 + g.rings.length * 21;
  panel(ctx, W - pw - 16, 14, pw, 84);
  ctx.fillStyle = PALETTE.hudInk; ctx.font = '900 18px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(g.nextRing >= g.rings.length ? 'LAND ON RUNWAY 36' : `RING ${g.nextRing + 1} / ${g.rings.length}`,
               W - pw / 2 - 16, 42);
  g.rings.forEach((_, i) => {
    const x = W - pw + 4 + i * 21, y = 68;
    ctx.fillStyle = i < g.nextRing ? PALETTE.ringDone : i === g.nextRing ? PALETTE.ringNext : 'rgba(255,255,255,0.25)';
    ctx.beginPath(); ctx.arc(x, y, i === g.nextRing ? 8.5 : 7, 0, TAU); ctx.fill();
    ctx.fillStyle = '#0a2c48'; ctx.font = '900 10px system-ui, sans-serif';
    ctx.fillText(i < g.nextRing ? '✓' : String(i + 1), x, y + 3.5);
  });
  // Left altitude tape, right speed tape.
  tape(ctx, 16, H * 0.30, 104, H * 0.34, 'ALTITUDE', `${feet.toLocaleString('en-US')} FT`,
       feet, 250, '#ffd23f');
  tape(ctx, W - 120, H * 0.30, 104, H * 0.34, 'SPEED', `${knots} KT`, knots, 20, '#39d5e8');
  // Bottom-left throttle / fuel.
  if (ui.view !== 'cockpit') {
    panel(ctx, 16, H - 96, 226, 80);
    slider(ctx, 32, H - 62, 150, 'THROTTLE  R / F', g.throttle, '#ff8a3d');
    ctx.fillStyle = '#eaf7ff'; ctx.font = '800 15px system-ui, sans-serif'; ctx.textAlign = 'left';
    ctx.fillText(`${Math.round(g.throttle * 100)}%`, 190, H - 51);
    slider(ctx, 32, H - 34, 150, 'FUEL', g.fuel / 100, g.fuel < 22 ? '#ff5a4e' : '#59e07a');
    ctx.fillStyle = '#eaf7ff'; ctx.fillText(`${Math.round(g.fuel)}%`, 190, H - 23);
  }
  drawMinimap(ctx, W, H, g);
  // Centre reticle + target guidance arrow.
  const tp = project(target.x, target.y, target.z);
  ctx.strokeStyle = 'rgba(234,247,255,0.85)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(W / 2, H * 0.46, 17, 0, TAU); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(W / 2 - 30, H * 0.46); ctx.lineTo(W / 2 - 20, H * 0.46);
  ctx.moveTo(W / 2 + 20, H * 0.46); ctx.lineTo(W / 2 + 30, H * 0.46); ctx.stroke();
  let ax = W / 2, ay = H * 0.46, off = false;
  if (tp) {
    ax = clamp(tp.x, 90, W - 90); ay = clamp(tp.y, 110, H - 150);
    off = ax !== tp.x || ay !== tp.y;
  } else {
    // Target behind: point the arrow by relative bearing.
    const bearing = Math.atan2(target.x - g.pos.x, -(target.z - g.pos.z));
    let rel = bearing - g.heading;
    rel = Math.atan2(Math.sin(rel), Math.cos(rel));
    ax = W / 2 + Math.sin(rel) * W * 0.34; ay = H * 0.46 - Math.cos(rel) * H * 0.2; off = true;
  }
  if (off) {
    const ang = Math.atan2(ay - H * 0.46, ax - W / 2);
    ctx.save(); ctx.translate(ax, ay); ctx.rotate(ang);
    ctx.fillStyle = PALETTE.hudGold;
    ctx.beginPath(); ctx.moveTo(20, 0); ctx.lineTo(-12, -13); ctx.lineTo(-5, 0); ctx.lineTo(-12, 13);
    ctx.closePath(); ctx.fill(); ctx.restore();
  }
  ctx.fillStyle = 'rgba(8,28,48,0.66)';
  const label = `${target.label} · ${dist.toLocaleString('en-US')} m`;
  ctx.font = '900 18px system-ui, sans-serif';
  const tw = ctx.measureText(label).width + 30;
  ctx.beginPath(); ctx.roundRect(ax - tw / 2, ay + 26, tw, 32, 9); ctx.fill();
  ctx.strokeStyle = 'rgba(255,210,63,0.7)'; ctx.stroke();
  ctx.fillStyle = PALETTE.hudGold; ctx.textAlign = 'center';
  ctx.fillText(label, ax, ay + 48);
  // Message banner + stall warning + controls hint.
  if (g.messageT > 0 && ui.screen === 'flying') {
    ctx.font = '900 27px system-ui, sans-serif';
    const mw = ctx.measureText(g.message).width + 48;
    ctx.fillStyle = 'rgba(8,28,48,0.68)';
    ctx.beginPath(); ctx.roundRect(W / 2 - mw / 2, 108, mw, 46, 13); ctx.fill();
    ctx.strokeStyle = 'rgba(255,210,63,0.75)'; ctx.stroke();
    ctx.fillStyle = '#fff3c4'; ctx.textAlign = 'center';
    ctx.fillText(g.message, W / 2, 140);
  }
  if (g.stall && ui.screen === 'flying' && Math.sin(ui.time * 9) > -0.2) {
    ctx.fillStyle = 'rgba(180,25,18,0.88)';
    ctx.beginPath(); ctx.roundRect(W / 2 - 118, H * 0.60, 236, 44, 11); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.font = '900 25px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('⚠ STALL — NOSE DOWN', W / 2, H * 0.60 + 31);
  }
  ctx.fillStyle = 'rgba(234,247,255,0.78)'; ctx.font = '700 14.5px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('WASD / arrows / mouse steer · R/F throttle · SHIFT boost · SPACE brake · C cockpit · P pause · M mute',
               W / 2, H - 14);
}
function tape(ctx, x, y, w, h, label, value, num, step, colour) {
  panel(ctx, x, y, w, h);
  ctx.save(); ctx.beginPath(); ctx.roundRect(x + 3, y + 3, w - 6, h - 6, 10); ctx.clip();
  const midY = y + h / 2, pxPer = h / (step * 4.4);
  ctx.textAlign = 'right'; ctx.font = '700 13px system-ui, sans-serif';
  const base = Math.round(num / step) * step;
  for (let d = -3; d <= 3; d++) {
    const v = base + d * step, yy = midY - (v - num) * pxPer;
    if (yy < y + 30 || yy > y + h - 14 || v < 0) continue;
    ctx.strokeStyle = 'rgba(220,245,255,0.75)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x + w - 26, yy); ctx.lineTo(x + w - 8, yy); ctx.stroke();
    ctx.fillStyle = PALETTE.hudDim;
    ctx.fillText(v.toLocaleString('en-US'), x + w - 32, yy + 4.5);
  }
  ctx.restore();
  ctx.fillStyle = colour;
  ctx.beginPath(); ctx.moveTo(x + w - 2, midY - 11); ctx.lineTo(x + w - 2, midY + 11);
  ctx.lineTo(x + w - 18, midY); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(8,28,48,0.9)';
  ctx.beginPath(); ctx.roundRect(x + 7, midY - 21, w - 30, 42, 8); ctx.fill();
  ctx.strokeStyle = colour; ctx.stroke();
  ctx.fillStyle = '#ffffff'; ctx.font = '900 19px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(value, x + (w - 16) / 2, midY + 7);
  ctx.fillStyle = PALETTE.hudDim; ctx.font = '800 12.5px system-ui, sans-serif';
  ctx.fillText(label, x + w / 2, y + 21);
}
function drawMinimap(ctx, W, H, g) {
  const r = 86, cx = W - r - 24, cy = H - r - 42;
  ctx.fillStyle = 'rgba(10,60,105,0.72)';
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.fill();
  ctx.strokeStyle = 'rgba(150,215,250,0.6)'; ctx.lineWidth = 2; ctx.stroke();
  const map = (x, z) => [cx + x / 3000 * r, cy + z / 3000 * r];
  // Island blob.
  ctx.fillStyle = '#3f9e4d'; ctx.beginPath();
  for (let i = 0; i <= 28; i++) {
    const a = i / 28 * TAU, d = WORLD.islandRadius * (0.92 + 0.08 * Math.sin(a * 3 + 1));
    const [mx, my] = map(Math.cos(a) * d, Math.sin(a) * d);
    i ? ctx.lineTo(mx, my) : ctx.moveTo(mx, my);
  }
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#e8f4ff';
  const [px, py] = map(-1150, -1250);
  ctx.beginPath(); ctx.arc(px, py, 9, 0, TAU); ctx.fill();          // summit
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 4;
  const [r0x, r0y] = map(WORLD.runway.x, WORLD.runway.z0);
  const [r1x, r1y] = map(WORLD.runway.x, WORLD.runway.z1);
  ctx.beginPath(); ctx.moveTo(r0x, r0y); ctx.lineTo(r1x, r1y); ctx.stroke();
  g.rings.forEach((ring, i) => {
    const [mx, my] = map(ring.x, ring.z);
    ctx.fillStyle = i < g.nextRing ? PALETTE.ringDone : i === g.nextRing ? PALETTE.ringNext : 'rgba(57,213,232,0.8)';
    ctx.beginPath(); ctx.arc(mx, my, i === g.nextRing ? 6 : 4, 0, TAU); ctx.fill();
  });
  const [ax, ay] = map(g.pos.x, g.pos.z);
  ctx.save(); ctx.translate(ax, ay); ctx.rotate(g.heading);
  ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#c73e2e'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(8, 8); ctx.lineTo(0, 4); ctx.lineTo(-8, 8);
  ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
  ctx.fillStyle = PALETTE.hudInk; ctx.font = '900 14px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('N', cx, cy - r + 17);
  ctx.font = '800 12px system-ui, sans-serif'; ctx.fillStyle = PALETTE.hudDim;
  ctx.fillText('SKYHAVEN', cx, cy + r + 20);
}

// ---- screens ---------------------------------------------------------------
export function titleLayout(W, H) {
  const cardW = Math.min(330, W * 0.27), gap = 18;
  const total = cardW * 3 + gap * 2, x0 = W / 2 - total / 2, y = H * 0.548;
  return {
    cards: [0, 1, 2].map(i => ({ x: x0 + i * (cardW + gap), y, w: cardW, h: H * 0.228 })),
    start: { x: W / 2 - 170, y: H * 0.815, w: 340, h: 58 },
  };
}
function drawTitle(ctx, W, H, g, ui) {
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, 'rgba(6,30,64,0.34)'); grad.addColorStop(0.55, 'rgba(6,30,64,0.10)');
  grad.addColorStop(1, 'rgba(6,30,64,0.52)');
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.font = `900 ${Math.min(88, W * 0.068)}px system-ui, sans-serif`;
  ctx.lineWidth = 10; ctx.strokeStyle = 'rgba(8,40,80,0.85)';
  ctx.strokeText('SKYHAVEN RING RUN', W / 2, H * 0.155);
  const titleGrad = ctx.createLinearGradient(0, H * 0.06, 0, H * 0.17);
  titleGrad.addColorStop(0, '#fff6c9'); titleGrad.addColorStop(0.55, '#ffd23f'); titleGrad.addColorStop(1, '#ff8a3d');
  ctx.fillStyle = titleGrad; ctx.fillText('SKYHAVEN RING RUN', W / 2, H * 0.155);
  ctx.font = '800 23px system-ui, sans-serif'; ctx.fillStyle = '#eaf7ff';
  ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(8,40,80,0.7)';
  const sub = 'Thread the golden rings over the island — then land on runway 36';
  ctx.strokeText(sub, W / 2, H * 0.205); ctx.fillText(sub, W / 2, H * 0.205);
  // How-to strip.
  panel(ctx, W / 2 - 470, H * 0.228, 940, 132);
  ctx.textAlign = 'left'; ctx.font = '800 19px system-ui, sans-serif'; ctx.fillStyle = PALETTE.hudGold;
  ctx.fillText('HOW TO FLY', W / 2 - 438, H * 0.235 + 36);
  ctx.fillStyle = PALETTE.hudInk; ctx.font = '650 18.5px system-ui, sans-serif';
  const lines = [
    '🖱 Mouse or WASD / arrows — pitch & bank      R / F or wheel — throttle',
    'SHIFT boost · SPACE air-brake · C cockpit view · P pause · M mute',
    'Centre each ring for bonus points. Watch the stall, mind the summit,',
    'and touch down gently on runway 36 to win.',
  ];
  lines.slice(0, 2).forEach((l, i) => ctx.fillText(l, W / 2 - 438, H * 0.235 + 66 + i * 27));
  ctx.fillStyle = PALETTE.hudDim; ctx.font = '600 16.5px system-ui, sans-serif';
  ctx.fillText(lines[2] + ' ' + lines[3], W / 2 - 438, H * 0.235 + 66 + 2 * 27);
  const layout = titleLayout(W, H);
  const missions = ui.missions;
  layout.cards.forEach((card, i) => {
    const m = missions[i], selected = i === ui.missionIndex;
    ctx.fillStyle = selected ? 'rgba(255,210,63,0.94)' : 'rgba(8,32,58,0.78)';
    ctx.strokeStyle = selected ? '#ffffff' : 'rgba(150,215,250,0.55)'; ctx.lineWidth = selected ? 3.5 : 1.8;
    ctx.beginPath(); ctx.roundRect(card.x, card.y, card.w, card.h, 16); ctx.fill(); ctx.stroke();
    const ink = selected ? '#173a52' : '#eaf7ff';
    const dim = selected ? '#5a4a18' : '#9fd0e8';
    ctx.textAlign = 'left'; ctx.fillStyle = dim; ctx.font = '900 15px system-ui, sans-serif';
    ctx.fillText(`MISSION ${m.id}  ·  ${m.rings} RINGS  ·  ${fmtTime(m.time)}`, card.x + 20, card.y + 34);
    ctx.fillStyle = ink; ctx.font = '900 27px system-ui, sans-serif';
    ctx.fillText(m.name, card.x + 20, card.y + 66);
    ctx.fillStyle = dim; ctx.font = '750 16.5px system-ui, sans-serif';
    ctx.fillText(m.sub, card.x + 20, card.y + 90);
    ctx.fillStyle = ink; ctx.font = '600 15.5px system-ui, sans-serif';
    wrapText(ctx, m.blurb, card.x + 20, card.y + 112, card.w - 40, 20);
    ctx.font = '900 20px system-ui, sans-serif'; ctx.fillStyle = selected ? '#c73e2e' : PALETTE.hudGold;
    ctx.fillText('◎'.repeat(Math.min(5, 2 + i)) + (m.wind ? `  wind ${m.wind} m/s` : '  calm air'),
                 card.x + 20, card.y + card.h - 18);
  });
  const btn = layout.start;
  ctx.fillStyle = '#e63b2e'; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.roundRect(btn.x, btn.y, btn.w, btn.h, 16); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#ffffff'; ctx.font = '900 27px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('✈  TAKE OFF  (ENTER)', W / 2, btn.y + 39);
  ctx.font = '700 15px system-ui, sans-serif'; ctx.fillStyle = 'rgba(234,247,255,0.85)';
  ctx.fillText('1 / 2 / 3 choose mission · click a card · seeded island with ?seed=<n>', W / 2, H - 18);
}
function wrapText(ctx, text, x, y, maxW, lineH) {
  const words = text.split(' '); let line = '', yy = y;
  for (const word of words) {
    const test = line ? line + ' ' + word : word;
    if (ctx.measureText(test).width > maxW && line) { ctx.fillText(line, x, yy); line = word; yy += lineH; }
    else line = test;
  }
  if (line) ctx.fillText(line, x, yy);
}
function banner(ctx, W, H, big, small) {
  ctx.fillStyle = 'rgba(6,24,46,0.55)'; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center'; ctx.fillStyle = '#ffffff';
  ctx.font = '900 64px system-ui, sans-serif'; ctx.fillText(big, W / 2, H * 0.48);
  ctx.font = '750 22px system-ui, sans-serif'; ctx.fillStyle = PALETTE.hudDim;
  ctx.fillText(small, W / 2, H * 0.48 + 44);
}
function drawEnd(ctx, W, H, g, won) {
  ctx.fillStyle = won ? 'rgba(10,50,30,0.34)' : 'rgba(50,12,10,0.42)';
  ctx.fillRect(0, 0, W, H);
  const pw = Math.min(680, W * 0.56), ph = H * 0.72, x = W / 2 - pw / 2, y = H * 0.14;
  ctx.fillStyle = 'rgba(8,30,54,0.88)'; ctx.strokeStyle = won ? PALETTE.ringDone : PALETTE.hudWarn;
  ctx.lineWidth = 3.5;
  ctx.beginPath(); ctx.roundRect(x, y, pw, ph, 22); ctx.fill(); ctx.stroke();
  ctx.textAlign = 'center';
  ctx.font = '900 54px system-ui, sans-serif';
  ctx.fillStyle = won ? '#8ff0a8' : '#ff8a7a';
  ctx.fillText(won ? '🏆 TOUCHDOWN!' : '💥 DOWN IN SKYHAVEN', W / 2, y + 74);
  ctx.font = '800 22px system-ui, sans-serif'; ctx.fillStyle = PALETTE.hudInk;
  ctx.fillText(won ? `${g.mission.name} complete — the harbour band plays you in.`
                   : g.crashReason, W / 2, y + 112);
  // Grade badge.
  if (won) {
    ctx.fillStyle = PALETTE.hudGold; ctx.beginPath();
    ctx.arc(W / 2, y + 196, 52, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 4; ctx.stroke();
    ctx.fillStyle = '#173a52'; ctx.font = '900 58px system-ui, sans-serif';
    ctx.fillText(grade(g), W / 2, y + 216);
    ctx.font = '800 16px system-ui, sans-serif'; ctx.fillStyle = PALETTE.hudDim;
    ctx.fillText('PILOT GRADE', W / 2, y + 272);
  }
  const rows = won ? [
    ['Rings threaded', `${g.nextRing} / ${g.rings.length}`],
    ['Landing bonus', `+${g.landing ? g.landing.landingBonus.toLocaleString('en-US') : 0}`],
    ['Time bonus', `+${g.landing ? g.landing.timeBonus.toLocaleString('en-US') : 0}  (${fmtTime(g.timeLeft)} left)`],
    ['Touchdown speed', `${Math.round((g.landing ? g.landing.speed : g.speed) * 1.944)} kt`],
    ['FINAL SCORE', g.score.toLocaleString('en-US')],
  ] : [
    ['Rings threaded', `${g.nextRing} / ${g.rings.length}`],
    ['Time flown', fmtTime(g.elapsed)],
    ['FINAL SCORE', g.score.toLocaleString('en-US')],
  ];
  let ry = y + (won ? 306 : 196);
  ctx.font = '750 21px system-ui, sans-serif';
  for (const [label, value] of rows) {
    const last = label === 'FINAL SCORE';
    ctx.textAlign = 'left'; ctx.fillStyle = last ? PALETTE.hudGold : PALETTE.hudDim;
    ctx.font = `${last ? '900' : '750'} ${last ? 25 : 21}px system-ui, sans-serif`;
    ctx.fillText(label, x + 64, ry);
    ctx.textAlign = 'right'; ctx.fillStyle = last ? PALETTE.hudGold : '#ffffff';
    ctx.fillText(value, x + pw - 64, ry);
    ry += last ? 42 : 36;
  }
  ctx.textAlign = 'center'; ctx.fillStyle = '#ffffff'; ctx.font = '900 23px system-ui, sans-serif';
  ctx.fillText(won ? 'ENTER — next mission      R — fly it again' : 'ENTER / R — try again      ESC — missions',
               W / 2, y + ph - 34);
}
