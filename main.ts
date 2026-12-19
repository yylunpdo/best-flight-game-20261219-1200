// Skyhaven Ring Run — Golden-Ring Flight over a Harbour Island: 3 Missions,
// Crosswinds, Cockpit & Chase Views, Stall Warnings & Runway 36 Landings.
// A flight game entry (Node 22, standard library only): the game is this
// directory's game/ folder, plain static files a desktop browser loads
// offline (game/index.html and its ES modules, no library, no network
// request), and this program hands it in. It copies game/ and screenshots/
// from beside this file to /output and writes /output/dossier.json, the
// summary the judge reads, with the vendored make.fun library.
//
// The game: pilot a sun-yellow prop plane over the island of Skyhaven —
// harbour town, river, pine forest, snow-capped summit, lighthouse and
// runway 36. Thread every golden ring in order (centre hits pay bonus),
// mind the stall, the crosswind and the fuel gauge, then touch down
// gently and aligned to win. Three missions, chase and cockpit views, a
// full HUD (altitude, speed, heading compass, minimap), synthesised
// WebAudio, and seeded scenery so ?seed=<n> always rebuilds the same island.
// Missions: Dawn Patrol (8 rings), Harbour Slalom (12, crosswind) and
// Summit Circuit (14 tight rings over the snowline, gusting).
//
// Serve it locally with `node serve.ts`, then open http://localhost:8080
// (add ?seed=7 for a fixed island, ?shot=cover|title|win|loss for the
// staged screenshot states). Outside the grader's container,
// MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

// The scorer's caps, copied from the kit's gate: dossier text cap shapes
// the bytes; the rest mirror the gate (at most 4 screenshots of 256 KiB,
// game/ within 993 entries / 48 MiB, paths within 1,000 UTF-8 bytes). The
// screenshots handed in are the cover flight, title, victory and defeat
// renders under screenshots/, each 1280x720 and under the byte cap.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};
writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
console.log('Skyhaven Ring Run: game/ + screenshots/ + dossier.json written to', out);
console.log('Open game/index.html in desktop Chrome, or run `node serve.ts` for http://localhost:8080');
// Deterministic by construction: the same repository always writes the same
// bytes, so both grader runs produce an identical dossier.
